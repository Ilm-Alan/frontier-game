import type { Patrol } from "../../shared/content";
import { WALK_SPEED } from "../../shared/ground";
import type { Navigation } from "../../shared/navigation";
import type { Vec3 } from "../../shared/protocol/envelope";
import { quatYaw, yawQuat, type Entity } from "../../shared/protocol/entities";
import { samePose } from "./history";
import { patrolWalk, roundStop, WAKE_CHECK_MS, WAKE_RANGE } from "./patrol";

/**
 * A person turns at TURN rad/s (onto a stretch, to a stop's yaw, to a captain who talks to them), as a contact turns
 * to a talker (client view/actors.ts CONTACT_ATTENTION), and sets off down a stretch once facing within SET_OFF of it.
 */
const TURN = 3, SET_OFF = 0.3;
/** How long (ms) they stand past the last talk: a captain who closes the window and turns back finds them there. */
const HOLD_MS = 5000;

interface Walker {
  npc: string;
  entity: Entity;
  walk: Patrol;
  home: Vec3;
  yaw: number;
  /** The stop bound for (0 home, then the walk's stops), and until when they rest there once arrived (null: walking). */
  stop: number;
  restUntil: number | null;
  /** The walk to `stop`, and whether it is planned from where they stand (a talk mid-walk drops it). */
  path: Vec3[];
  planned: boolean;
  /** Until when a talk holds them. */
  heldUntil: number;
}
interface WalkHost {
  /** Where each captain stands who talks to `npc` now (their conversation or shop with them open). */
  talkers(npc: string): Iterable<Readonly<Vec3>>;
  /** Whether any captain stands within `range` m of `at` on the floor plane. */
  anyoneWithin(at: Readonly<Vec3>, range: number): boolean;
}

export class NpcWalks {
  private readonly walkers: Walker[] = [];
  constructor(private readonly navigation: Navigation, private readonly host: WalkHost) {}

  /** `entity` walks `walk` out of `home`, facing `yaw` there; a first rest there before setting out. */
  add(npc: string, entity: Entity, walk: Patrol, home: Vec3, yaw: number, now: number) {
    this.walkers.push({ npc, entity, walk, home, yaw, stop: 0, restUntil: now + walk.pause * 1000, path: [], planned: false, heldUntil: -Infinity });
  }
  tick(now: number, dt: number) {
    for (const w of this.walkers) {
      const e = w.entity, before = e.motion;
      e.motion = { ...before, velocity: [0, 0, 0] };
      this.step(w, now, dt);
      // Only a changed pose is news: a still person keeps their motion and its asOf.
      if (samePose(before, e.motion)) e.motion = before;
      else e.asOf = now;
    }
  }
  private step(w: Walker, now: number, dt: number) {
    const at = w.entity.motion.position;
    let talker: Readonly<Vec3> | undefined;
    for (const position of this.host.talkers(w.npc)) {
      talker = position;
      break;
    }
    if (talker) w.heldUntil = now + HOLD_MS;
    if (now < w.heldUntil) {
      if (talker) this.turn(w, Math.atan2(talker[0] - at[0], talker[2] - at[2]), dt, 0);
      if (w.restUntil === null) w.planned = false;
      return;
    }
    if (w.restUntil !== null) {
      const { yaw } = roundStop(w.walk, w.home, w.yaw, w.stop);
      if ((yaw !== undefined && !this.turn(w, yaw, dt, 0)) || now < w.restUntil) return;
      if (!this.host.anyoneWithin(at, WAKE_RANGE)) {
        w.restUntil = now + WAKE_CHECK_MS;
        return;
      }
      w.stop = (w.stop + 1) % (w.walk.stops.length + 1);
      w.restUntil = null;
      w.planned = false;
    }
    if (!w.planned) {
      const walk = patrolWalk(this.navigation, [...at], w.walk, w.home, w.yaw, w.stop);
      w.path = walk.path;
      w.stop = walk.bound;
      w.planned = true;
    }
    this.tread(w, dt);
    if (!w.path.length) w.restUntil = now + roundStop(w.walk, w.home, w.yaw, w.stop).rest * 1000;
  }
  /** Along the planned walk at WALK_SPEED once turned onto it, the feet on the floor under each step. */
  private tread(w: Walker, dt: number) {
    const e = w.entity, from = e.motion.position, next = w.path[0];
    if (!next || !(Math.hypot(next[0] - from[0], next[2] - from[2]) < 1e-6 ||
      this.turn(w, Math.atan2(next[0] - from[0], next[2] - from[2]), dt, SET_OFF))) return;
    let position: Vec3 = [...from], remaining = WALK_SPEED * dt;
    while (w.path.length && remaining > 1e-9) {
      const goal = w.path[0]!, span = Math.hypot(goal[0] - position[0], goal[1] - position[1], goal[2] - position[2]);
      if (span < 1e-6) {
        w.path.shift();
        continue;
      }
      const move = Math.min(span, remaining), step = position.map((v, i) => v + (goal[i]! - v) * move / span) as Vec3;
      step[1] = this.navigation.floorUnder(step);
      if (!Number.isFinite(step[1])) {
        w.path.length = 0;
        break;
      }
      position = step;
      remaining -= move;
      if (move === span) w.path.shift();
    }
    e.motion = { ...e.motion, position, velocity: position.map((v, i) => (v - from[i]!) / dt) as Vec3 };
  }
  /** Turns toward `yaw` by at most TURN × `dt`; whether they then face within `within` rad of it. */
  private turn(w: Walker, yaw: number, dt: number, within: number): boolean {
    const e = w.entity, from = quatYaw(e.motion.orientation), off = Math.atan2(Math.sin(yaw - from), Math.cos(yaw - from));
    const step = Math.min(Math.abs(off), TURN * dt);
    if (step > 0) e.motion = { ...e.motion, orientation: yawQuat(from + Math.sign(off) * step) };
    return Math.abs(off) - step <= within + 1e-9;
  }
}
