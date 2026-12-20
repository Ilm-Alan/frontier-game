// The helm's side of racing (Race), the pure parts: the run as the client predicts it (gates crossed
// along the predicted ship's path with the shared gate math, the clock from the start crossing, both corrected by
// the shard's `race_gate`), the times and splits as the HUD writes them, and how bright each gate is drawn.
// space/race-client.ts runs it at the helm; race-fx.ts draws the gates, race-hud.ts shows the rest.
import { copyTable, say, template, type Said } from "../../shared/copy";
import { amountWords, raceClock, raceSplitSeconds } from "../../shared/format";
import type { Vec3 } from "../../shared/flight";
import type { RaceEndReason, RaceMedal, ServerEvents } from "../../shared/protocol";
import { gateCrossing, raceGates, SOL_RACES, type Gate, type Race } from "../../shared/race";
import { SOL } from "../../shared/space";
import type { NavigationGuide } from "./markers";

/** Every Sol course's gates, computed once. */
export const SOL_GATES: ReadonlyMap<string, Gate[]> = new Map([...SOL_RACES.values()].map(r => [r.id, raceGates(r)]));

/** Independent idle buoys: zero-radius frames put their mast lens at the activation point, not a timed gate. */
export const SOL_RACE_BEACONS: ReadonlyMap<string, Gate> = new Map(
  [...SOL.waypoints.values()].flatMap(waypoint => waypoint.activities.flatMap(activity => activity.kind === "RACE" ? [[activity.raceId, {
    position: activity.position, normal: SOL_GATES.get(activity.raceId)![0]!.normal, radius: 0,
  }] as const] : [])),
);

/** One independently progressing course; shared physical gates may serve several objectives. */
export interface CourseRings { course: string; gates: readonly Gate[]; next: number }

export const SOL_RACE_GUIDES: ReadonlyMap<string, { beacon: NavigationGuide }> = new Map(
  [...SOL.waypoints.values()].flatMap(waypoint => waypoint.activities.flatMap(activity => activity.kind === "RACE" ? [[activity.raceId, {
    beacon: { id: activity.markerId, position: SOL_RACE_BEACONS.get(activity.raceId)!.position, label: activity.name, waypointId: waypoint.id, activityId: activity.id },
  }] as const] : [])),
);

/** A local crossing the shard has not confirmed within this long (ms) is taken back (the prediction missed). */
export const CONFIRM_MS = 1500;
/** A gate crossing the client predicted: which gate and at what server ms. */
interface Crossing { index: number; at: number }

/**
 * The gates from `next` on that the segment `from` → `to`, flown from server ms `t0` to `t1`, crosses in order (as
 * the shard counts them: each crossing leaves the rest of the segment for the next gate), with their sub-frame times.
 */
export function crossings(gates: readonly Gate[], next: number, from: Vec3, to: Vec3, t0: number, t1: number): Crossing[] {
  const out: Crossing[] = [];
  let done = 0;
  while (next < gates.length) {
    const rest: Vec3 = [from[0] + (to[0] - from[0]) * done, from[1] + (to[1] - from[1]) * done, from[2] + (to[2] - from[2]) * done];
    const f = gateCrossing(gates[next]!, rest, to);
    if (f === null) break;
    done += (1 - done) * f;
    out.push({ index: next++, at: t0 + done * (t1 - t0) });
  }
  return out;
}

/**
 * A race as the client flies it: the next gate and the clock predicted from its own ship, the shard's word taking
 * over as each `race_gate` arrives. Times are server ms (ctx.now).
 */
export class RaceRun {
  /** The next gate as predicted (what is drawn bright and pointed to). */
  next: number;
  /** The next gate as the shard has confirmed it. */
  confirmed: number;
  /** Server ms the clock started: predicted at the start crossing, corrected by each gate's `at`; null before the start. */
  startedAt: number | null;
  /** The finish time (ms) once crossed: predicted, then the shard's. */
  finished: number | null = null;
  /** Each locally predicted crossing's server ms, by gate. */
  private readonly crossedAt = new Map<number, number>();

  /** `gates` the course's in the system (a test passes its own). */
  constructor(readonly race: Race, next = 0, startedAt: number | null = null, readonly gates: readonly Gate[] = SOL_GATES.get(race.id)!) {
    this.next = this.confirmed = next;
    this.startedAt = startedAt;
  }
  get last(): number {
    return this.gates.length - 1;
  }
  /** The ship flew `from` → `to` over server ms `t0`–`t1`: the crossings it made (for the chimes), the clock started at the start's. */
  fly(from: Vec3, to: Vec3, t0: number, t1: number): Crossing[] {
    if (this.finished !== null) return [];
    const crossed = crossings(this.gates, this.next, from, to, t0, t1);
    for (const c of crossed) {
      this.crossedAt.set(c.index, c.at);
      if (c.index === 0 && this.startedAt === null) this.startedAt = c.at;
      if (c.index === this.last && this.startedAt !== null) this.finished = Math.round(c.at - this.startedAt);
      this.next = c.index + 1;
    }
    return crossed;
  }
  /**
 * The shard counted gate `index` (`at` ms since the start; null for the start), heard at server ms `now`. The clock
 * is re-based so the predicted crossing reads `at` (or, unpredicted, the crossing is taken as `now`). Returns
 * whether the client had not predicted it (so its chime is still owed).
 */
  confirm(index: number, at: number | null, now: number): boolean {
    const predicted = this.crossedAt.get(index);
    this.confirmed = Math.max(this.confirmed, index + 1);
    if (this.next < this.confirmed) this.next = this.confirmed;
    if (at === null) this.startedAt ??= predicted ?? now;
    else this.startedAt = (predicted ?? now) - at;
    if (index === this.last && at !== null) this.finished = at;
    return predicted === undefined;
  }
  /** Takes back predicted crossings the shard has not confirmed within CONFIRM_MS (the ship missed by a hair). */
  settle(now: number) {
    for (let i = this.confirmed; i < this.next; i++) {
      const at = this.crossedAt.get(i);
      if (at === undefined || now - at < CONFIRM_MS) continue;
      for (let j = i; j < this.next; j++) this.crossedAt.delete(j);
      if (i === 0) this.startedAt = null;
      this.next = i;
      this.finished = null;
      return;
    }
  }
  /** The clock (ms) at server ms `now`: 0 before the start, the finish time after it. */
  clock(now: number): number {
    if (this.finished !== null) return this.finished;
    return this.startedAt === null ? 0 : Math.max(0, now - this.startedAt);
  }
}

/** Labels the helm's race HUD shows: "START", "GATE 5", "FINISH", and Interact's race prompts. */
export const RACE_LABELS = copyTable("race labels", "control", {
  START: "START", FINISH: "FINISH", NO_MEDAL: "No medal", LEAVE_RACE: "Leave race",
  START_RACE: template((race: string) => `Start ${race}`, ["Faraday Loop"]),
  GATE: template((index: number) => `GATE ${index}`, [5]),
});
/** "Finished Faraday Loop in 0:39.512, Gold: 170 credits, 150 XP." with the finish's pay, as a turn-in's line names its rewards. */
const RACE_FINISH = copyTable("race finish", "chat", {
  LINE: template((course: string, clock: string, medal: string | null, pay: string) => `Finished ${course} in ${clock}${medal ? `, ${medal}` : ""}${pay ? `: ${pay}` : ""}.`,
    ["Faraday Loop", "0:39.512", "Gold", "170 credits, 150 XP"], ["Faraday Loop", "0:39.512", null, ""]),
});
const finished = (course: string, clock: string, medal: string | null, pay: string) => say(RACE_FINISH, "LINE", course, clock, medal, pay);
/** What the chat says as a race finishes or ends. */
const RACE_CHAT = copyTable("race chat", "chat", {
  FINISHED_FIRST: template((course: string, clock: string, medal: string | null, pay: string) => `${finished(course, clock, medal, pay)} First finish.`,
    ["Faraday Loop", "0:39.512", "Gold", "170 credits, 150 XP"], ["Faraday Loop", "0:39.512", null, ""]),
  FINISHED_BEST: template((course: string, clock: string, medal: string | null, pay: string, delta: string) => `${finished(course, clock, medal, pay)} New best ${delta}.`,
    ["Faraday Loop", "0:39.512", "Gold", "170 credits, 150 XP", "-4.59s"], ["Faraday Loop", "0:39.512", null, "", "-4.59s"]),
  FINISHED_SLOWER: template((course: string, clock: string, medal: string | null, pay: string, delta: string) => `${finished(course, clock, medal, pay)} vs best ${delta}.`,
    ["Faraday Loop", "0:39.512", "Gold", "170 credits, 150 XP", "+4.59s"], ["Faraday Loop", "0:39.512", null, "", "+4.59s"]),
  WINGMATE: template((pilot: string, course: string, clock: string, medal: string | null) => `${pilot} finished ${course} in ${clock}${medal ? `, ${medal}` : ""}.`, ["Ada", "Faraday Loop", "0:39.5", "Gold"], ["Ada", "Faraday Loop", "0:39.5", null]),
  OVER_COURSE: "Race over: Off course.", OVER_WARP: "Race over: Warp began.", OVER_TIME: "Race over: Out of time.", OVER_LOST: "Race over: Ship lost.",
});

/** "START", "GATE 5", "FINISH". */
export function gateName(index: number, count: number): Said<"control"> {
  return index === 0 ? RACE_LABELS.START : index >= count - 1 ? RACE_LABELS.FINISH : say(RACE_LABELS, "GATE", index);
}
export const medalName = (medal: RaceMedal | null): string => medal === null ? RACE_LABELS.NO_MEDAL : medal[0] + medal.slice(1).toLowerCase();

/** The current aperture and its two previews share a rolling visibility window. */
export const COURSE_VISIBLE_GATES = 3;
export interface GateLook { role: "START" | "GATE" | "FINISH"; strength: number; ahead: 0 | 1 | 2 }
const GATE_LOOKS = new Map<GateLook["role"], readonly [GateLook, GateLook, GateLook]>(
  (["START", "GATE", "FINISH"] as const).map(role => [role, [
    { role, strength: 1, ahead: 0 }, { role, strength: 0.55, ahead: 1 }, { role, strength: 0.35, ahead: 2 },
  ]]),
);
/** Passed gates, gates beyond the previews and the completed course have no aperture. */
export function gateLook(index: number, count: number, next: number): GateLook | null {
  if (index < next || index >= count || index >= next + COURSE_VISIBLE_GATES) return null;
  const role = index === 0 ? "START" : index === count - 1 ? "FINISH" : "GATE";
  return GATE_LOOKS.get(role)![index - next]!;
}

/** Nearby idle beacons remain visible so pilots can find the course. */
export const COURSE_SEEN = 4000;

/** A finish report: time and medal, what it paid (base and any medal bonus together), and the previous-best comparison. */
export function finishText(done: Pick<ServerEvents["race_done"], "raceId" | "ms" | "medal" | "credits" | "xp" | "bonusCredits" | "bonusXp">, previousBest: number | null): Said<"chat"> {
  const name = SOL_RACES.get(done.raceId)?.name ?? done.raceId;
  const clock = raceClock(done.ms, 3), medal = done.medal ? medalName(done.medal) : null;
  const credits = done.credits + done.bonusCredits, xp = done.xp + done.bonusXp;
  const pay = [credits > 0 ? amountWords(credits, "CREDITS") : "", xp > 0 ? amountWords(xp, "XP") : ""].filter(Boolean).join(", ");
  if (previousBest === null) return say(RACE_CHAT, "FINISHED_FIRST", name, clock, medal, pay);
  const delta = raceSplitSeconds(done.ms - previousBest);
  return done.ms < previousBest ? say(RACE_CHAT, "FINISHED_BEST", name, clock, medal, pay, delta) : say(RACE_CHAT, "FINISHED_SLOWER", name, clock, medal, pay, delta);
}
/** A wingmate's finish names the pilot, course, time and medal. */
export function wingmateText(done: { raceId: string; ms: number; medal: RaceMedal | null; byName: string }): Said<"chat"> {
  const name = SOL_RACES.get(done.raceId)?.name ?? done.raceId;
  return say(RACE_CHAT, "WINGMATE", done.byName, name, raceClock(done.ms), done.medal ? medalName(done.medal) : null);
}
const ENDED = { INTERACTION: null, LEFT: "OVER_COURSE", FLIGHT_PATH: "OVER_WARP", TIMEOUT: "OVER_TIME", DESTROYED: "OVER_LOST" } as const satisfies Record<RaceEndReason, keyof typeof RACE_CHAT | null>;
/** Why a race ended unpaid; null when the racer ended it themselves. */
export const endedText = (reason: RaceEndReason): Said<"chat"> | null => {
  const key = ENDED[reason];
  return key === null ? null : RACE_CHAT[key];
};
