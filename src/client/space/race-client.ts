// Beacon briefings, Interact's start and leave, flying starts, predicted gate progression, wayfinding and race results at the helm.
import type { Vec3 } from "../../shared/flight";
import type { ServerEvents, SpaceSession } from "../../shared/protocol";
import { gateCrossing, SOL_RACES, type Gate, type Race } from "../../shared/race";
import { SOL } from "../../shared/space";
import { regionOf } from "../../shared/deep-space";
import { REACH } from "../../shared/reach";
import { say } from "../../shared/copy";
import { raceClock, raceSplit } from "../../shared/format";
import { raceRefusal } from "../../shared/refusals";
import { boundaryDistance } from "../../shared/space-boundary";
import type { Action } from "../input/bindings";
import type { SceneContext } from "../scenes/context";
import type { MiningView } from "./mining-fx";
import {
  COURSE_SEEN, COURSE_VISIBLE_GATES, endedText, finishText, gateLook, gateName, RACE_LABELS, RaceRun,
  SOL_RACE_BEACONS, SOL_RACE_GUIDES, wingmateText, type CourseRings, type GateLook,
} from "./race";
import { createRaceFx } from "./race-fx";
import { createRaceHud } from "./race-hud";
import { racePromptShown } from "../visibility";

/** A frame's path longer than this (m) is a placement, not flight: it crosses nothing. */
const JUMP = 2000;

/** What the scene tells the race each frame. */
interface RaceFrame {
  view: MiningView;
  /** The predicted own ship's position, and server ms now. */
  ship: Vec3;
  now: number;
  /** Hand-flying your own ship at the helm, never aboard a flight-path ride. */
  flying: boolean;
  hudShown: boolean;
  /** Only authoritative place discovery reveals its race or enables inspection. */
  discovered: ReadonlySet<string>;
  /** Each watched quest's selected course in this region, independent of the active race. */
  questRings: readonly CourseRings[];
}
interface RaceClient {
  /** A new session's snapshot: the race under way and best times start from it; from then on only the shard's messages change them. */
  enter(session: SpaceSession): void;
  /** The race's HUD and Interact, at the helm or aboard; taking or leaving the helm keeps the race and bests. */
  show(on: boolean): void;
  frame(f: RaceFrame): void;
  /** Handles race events and the race commands' refusals; true when consumed. */
  message(op: string, d: unknown): boolean;
  /** Interact at a beacon in reach starts its race, or leaves it while it is the race under way; true when handled. */
  action(a: Action): boolean;
  rings(seconds?: number): void;
  /** A race is armed or running. */
  readonly racing: boolean;
  /** The armed/running race's identity, independent of watched quest courses. */
  readonly activeRaceId: string | null;
  /** Interact belongs to a beacon in reach or a race command under way rather than transport. */
  readonly interacting: boolean;
  readonly prompt: { text: string } | null;
  dispose(): void;
}

export function createRaceClient(ctx: SceneContext): RaceClient {
  const fx = createRaceFx(ctx);
  let run: RaceRun | null = null;
  let bests: Record<string, number> = {};
  let last: { ship: Vec3; now: number } | null = null;
  let beginSeq = 0, leaveSeq = 0;
  let nearby: Race | null = null;
  /** The beacon whose card shows: rebuilt only as the ship enters a beacon's reach, closed out of it. */
  let opened: string | null = null;
  let active = false;
  let discovered: ReadonlySet<string> | null = null;
  const known = (raceId: string) => {
    const guide = SOL_RACE_GUIDES.get(raceId);
    return !!guide?.beacon.waypointId && discovered?.has(guide.beacon.waypointId) === true;
  };
  const starts: Gate[] = [];
  const looks: GateLook[] = [];
  const gates: Gate[] = [];
  const gateIndices = new Map<Gate, number>();
  const courses: CourseRings[] = [];
  /** Last frame's due gates (each course's next) and their looks: one flown through flashes. */
  const due: Gate[] = [];
  const dueLooks: GateLook[] = [];
  const raceCourse: CourseRings = { course: "", gates: [], next: 0 };
  const prompt = { text: "" };
  /** The words for starting the beacon in reach, said again only when it changes. */
  const startSaid = { id: "", text: "" };
  const racing = () => !!run && run.finished === null;
  /** The beacon in reach is the race under way: Interact leaves it. */
  const leaving = () => !!nearby && racing() && run!.race.id === nearby.id;
  const hud = createRaceHud(ctx.layer);
  function card(race: Race | null) {
    if ((race?.id ?? null) === opened) return;
    opened = race?.id ?? null;
    hud.browse(race, race ? bests[race.id] ?? null : null);
  }
  return {
    rings(seconds) { fx.rings(seconds); },
    enter(session) {
      bests = { ...session.bests };
      const race = session.race ? SOL_RACES.get(session.race.raceId) : undefined;
      run = race && session.race ? new RaceRun(race, session.race.gate, session.race.startedAt) : null;
      beginSeq = leaveSeq = 0;
    },
    show(on) {
      active = on;
      if (!on) fx.hide();
      discovered = null;
      last = null;
      nearby = null;
      card(null);
      hud.show(on);
    },
    frame(f) {
      discovered = f.discovered;
      const from = last && Math.hypot(f.ship[0] - last.ship[0], f.ship[1] - last.ship[1], f.ship[2] - last.ship[2]) < JUMP ? last : null;
      if (run) {
        if (from && f.flying && (run.startedAt === null || from.now >= run.startedAt)) for (const c of run.fly(from.ship, f.ship, from.now, f.now)) {
          if (c.index === 0) ctx.audio.cue("race_start", { why: `${run.race.id} start` });
          else if (c.index < run.last) ctx.audio.cue("race_gate", { why: `${run.race.id} gate ${c.index}` });
        }
        run.settle(f.now);
      }
      last = { ship: f.ship, now: f.now };
      // Judged against what was drawn due, not progress, so a quest course's gate flashes as it is crossed, not when its quest counts it.
      if (from && f.flying) for (let k = 0; k < due.length; k++) if (gateCrossing(due[k]!, from.ship, f.ship) !== null) fx.pass(due[k]!, dueLooks[k]!);
      const region = regionOf(SOL, f.ship).id;
      // Each active course projects its current gate and two previews; every start beacon keeps its lamp.
      const flown = run && run.finished === null ? run : null;
      starts.length = 0;
      nearby = null;
      let nearest: number = REACH.race.metres;
      for (const [id, beacon] of SOL_RACE_BEACONS) {
        if (regionOf(SOL, beacon.position).id !== region) continue;
        const metres = boundaryDistance(f.ship, beacon.position, 0);
        if (metres <= COURSE_SEEN) starts.push(beacon);
        if (f.flying && known(id) && metres <= nearest) {
          nearest = metres;
          nearby = SOL_RACES.get(id)!;
        }
      }
      card(f.hudShown ? nearby : null);
      fx.beacons(f.view, starts);
      courses.length = 0;
      for (const course of f.questRings) courses.push(course);
      if (flown && regionOf(SOL, flown.gates[0]!.position).id === region) {
        raceCourse.course = flown.race.id;
        raceCourse.gates = flown.gates;
        raceCourse.next = flown.next;
        courses.push(raceCourse);
      }
      gates.length = looks.length = 0;
      gateIndices.clear();
      for (const course of courses) {
        for (let i = course.next; i < Math.min(course.next + COURSE_VISIBLE_GATES, course.gates.length); i++) {
          const gate = course.gates[i]!, look = gateLook(i, course.gates.length, course.next)!;
          const index = gateIndices.get(gate);
          if (index === undefined) {
            gateIndices.set(gate, gates.length);
            gates.push(gate);
            looks.push(look);
          } else if (look.strength > looks[index]!.strength || (look.strength === looks[index]!.strength && look.role === "FINISH")) {
            // A shared next gate stays due even when another objective only previews it.
            looks[index] = look;
          }
        }
      }
      due.length = dueLooks.length = 0;
      for (let k = 0; k < gates.length; k++) if (looks[k]!.ahead === 0) { due.push(gates[k]!); dueLooks.push(looks[k]!); }
      fx.draw(f.view, gates, looks);
      if (!f.hudShown) {
        hud.show(false);
        return;
      }
      hud.show(true);
      hud.update({ run: flown && known(flown.race.id) ? { clock: raceClock(flown.clock(f.now)), armed: flown.startedAt === null } : null });
    },
    message(op, d) {
      switch (op) {
        case "race_armed": {
          const armed = d as ServerEvents["race_armed"];
          const race = SOL_RACES.get(armed.raceId);
          if (!race) return true;
          run = new RaceRun(race, armed.gate, armed.startedAt);
          beginSeq = 0;
          last = null;
          bests = { ...bests };
          if (armed.best === null) delete bests[armed.raceId];
          else bests[armed.raceId] = armed.best;
          return true;
        }
        case "race_gate": {
          const gate = d as ServerEvents["race_gate"];
          if (!run || run.race.id !== gate.raceId) return true;
          const owed = run.confirm(gate.index, gate.at, ctx.now());
          if (owed && gate.index < run.last) ctx.audio.cue(gate.index === 0 ? "race_start" : "race_gate", { why: `${gate.raceId} gate ${gate.index} (late)` });
          // The finish report, coming with race_done, says the finish's time.
          if (gate.index < run.last && known(gate.raceId)) hud.flash(gateName(gate.index, run.gates.length), raceClock(gate.at ?? 0), gate.split === null ? null : raceSplit(gate.split));
          return true;
        }
        case "race_done": {
          const done = d as ServerEvents["race_done"];
          if (done.byName !== null) {
            if (!known(done.raceId)) return true;
            ctx.system(wingmateText({ ...done, byName: done.byName }));
            ctx.audio.cue("race_finish", { gainDb: -8, why: `${done.byName} finished ${done.raceId}` });
            return true;
          }
          if (known(done.raceId)) ctx.system(finishText(done, bests[done.raceId] ?? null));
          bests = { ...bests, [done.raceId]: done.best };
          run = null;
          // The card in reach shows the new best at once.
          if (opened === done.raceId && hud.browseOpen) hud.browse(SOL_RACES.get(done.raceId)!, done.best);
          ctx.audio.cue("race_finish", { why: `finished ${done.raceId}` });
          return true;
        }
        case "race_ended": {
          const ended = d as ServerEvents["race_ended"];
          if (run?.race.id === ended.raceId) run = null;
          const text = endedText(ended.reason);
          if (text) ctx.system(text);
          ctx.audio.cue("ui_close", { why: `race ended ${ended.reason}` });
          return true;
        }
        case "command_result": {
          const result = d as ServerEvents["command_result"];
          if (beginSeq && result.ack === beginSeq) {
            beginSeq = 0;
            if (result.status === "REJECTED") ctx.warn(raceRefusal(result.reason, "start"), String(result.reason));
            return true;
          }
          if (leaveSeq && result.ack === leaveSeq) {
            leaveSeq = 0;
            if (result.status === "REJECTED") ctx.warn(raceRefusal(result.reason, "leave"), String(result.reason));
            return true;
          }
          return false;
        }
      }
      return false;
    },
    action(a) {
      if (a !== "interact" || !active || !nearby) return false;
      if (leaving()) {
        if (!leaveSeq) leaveSeq = ctx.send("race_leave", {});
      } else if (!beginSeq) beginSeq = ctx.send("race_begin", { raceId: nearby.id });
      return true;
    },
    get racing() {
      return racing();
    },
    get activeRaceId() {
      return racing() ? run!.race.id : null;
    },
    get interacting() {
      return active && (!!nearby || !!beginSeq || !!leaveSeq);
    },
    get prompt() {
      if (!racePromptShown({ active, nearby: !!nearby, pending: !!beginSeq || !!leaveSeq })) return null;
      if (leaving()) prompt.text = RACE_LABELS.LEAVE_RACE;
      else {
        if (startSaid.id !== nearby!.id) { startSaid.id = nearby!.id; startSaid.text = say(RACE_LABELS, "START_RACE", nearby!.name); }
        prompt.text = startSaid.text;
      }
      return prompt;
    },
    dispose() {
      hud.dispose();
      fx.dispose();
    },
  };
}
