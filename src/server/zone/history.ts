// Recent poses of a moving body, so a cast resolves against where caster and target stood when it was pressed (the
// sender's latency), not where the server has them now.
import type { Vec3 } from "../../shared/protocol/envelope";
import type { Motion } from "../../shared/protocol/entities";
import { LEAD_CAP } from "../../shared/rules";
import { MAX_REWIND_MS, MOVING_SEND_MS } from "../../shared/rewind";

/** A pose with the server time it was accepted, and `sent`, when the client sent it on its own timeline (server ms). */
export type Sample = { at: number; motion: Motion; sent?: number };
/** How much history a body keeps (ms): as far back as a shard rewinds. */
const KEEP_MS = MAX_REWIND_MS;

/** Whether two motions hold the same pose (and are going the same way). */
export function samePose(a: Motion, b: Motion) {
  return a.locomotion === b.locomotion && a.position.every((v, i) => v === b.position[i]) &&
    a.orientation.every((v, i) => v === b.orientation[i]) && a.velocity.every((v, i) => v === b.velocity[i]);
}
/** Records `motion` at `now`, sharing the previous snapshot while the pose is unchanged. */
export function record(history: Sample[], motion: Motion, now: number, sent?: number) {
  if (history.at(-1)?.at === now) history.pop();
  const previous = history.at(-1)?.motion;
  history.push({ at: now, motion: previous && samePose(previous, motion) ? previous : structuredClone(motion), ...(sent ? { sent } : {}) });
  while (history.length > 2 && history[1]!.at < now - KEEP_MS) history.shift();
}
/**
 * Records a body sampled only when its pose changes: a pose held since before `heldAt` (the last tick) is first
 * sampled again there, so a lookup between the two reads it standing, not gliding toward the new pose.
 */
export function recordChange(history: Sample[], motion: Motion, now: number, heldAt: number) {
  const last = history.at(-1);
  if (last && last.at < heldAt) history.push({ at: heldAt, motion: last.motion });
  record(history, motion, now);
}

/** The pose at `at`, interpolated between samples (position and yaw); `fallback` with no history. */
export function pose(history: readonly Sample[], at: number, fallback: Motion): Motion {
  if (!history.length) return fallback;
  let a = history[0]!;
  for (const b of history) {
    if (b.at >= at) {
      const f = Math.max(0, Math.min(1, (at - a.at) / (b.at - a.at || 1)));
      const ay = 2 * Math.atan2(a.motion.orientation[1], a.motion.orientation[3]);
      let by = 2 * Math.atan2(b.motion.orientation[1], b.motion.orientation[3]);
      while (by - ay > Math.PI) by -= 2 * Math.PI;
      while (by - ay < -Math.PI) by += 2 * Math.PI;
      const yaw = ay + (by - ay) * f;
      return {
        ...b.motion,
        position: a.motion.position.map((v, i) => v + (b.motion.position[i]! - v) * f) as Vec3,
        orientation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
      };
    }
    a = b;
  }
  return a.motion;
}

/** The timeline a sample belongs to: the client's own when it stamped it, else when it was accepted. */
export const stampOf = (sample: Sample) => sample.sent ?? sample.at;
/**
 * How far back the lead fit looks (ms), the least samples and span it trusts, how far (m, RMS) a fitted path may stray
 * from the poses before it is called erratic, how sure a fit must be to lead at all, and how long without a new pose
 * (ms) says the target has stopped: a moving client sends one every `MOVING_SEND_MS`, a standing one far less often.
 */
export const LEAD_WINDOW_MS = 400, LEAD_MIN_SAMPLES = 3, LEAD_MIN_SPAN_MS = 100, LEAD_NOISE = 0.1, LEAD_SURE = 0.5,
  LEAD_STOPPED_MS = MOVING_SEND_MS * 1.5;
/** A pace slower than this (m/s) has no direction worth calling a reversal. */
const LEAD_STILL = 1;
export interface LeadFit { yaw: number; point: Vec3; confidence: number }
/** Least-squares line of `y` against `t` over `[from, to)`: its slope, and its value at `t` = 0. */
function line(t: readonly number[], y: readonly number[], from: number, to: number): { slope: number; at0: number } {
  let mt = 0, my = 0;
  for (let i = from; i < to; i++) { mt += t[i]!; my += y[i]!; }
  mt /= to - from; my /= to - from;
  let num = 0, den = 0;
  for (let i = from; i < to; i++) { num += (t[i]! - mt) * (y[i]! - my); den += (t[i]! - mt) ** 2; }
  const slope = den > 1e-12 ? num / den : 0;
  return { slope, at0: my - slope * mt };
}
const bearings: number[] = [], ranges: number[] = [], xs: number[] = [], zs: number[] = [], times: number[] = [];
/**
 * Where a telegraph aims, `impactAt` ms on, carried on from the target's latest sample (its own stamp, not now). Its
 * last `LEAD_WINDOW_MS` of accepted poses are fitted two ways, against their own timeline: circling the enemy (bearing
 * and range linear in time) and running a straight line (position linear in time); the one that strays least from the
 * poses runs on, its swing round the enemy capped at `LEAD_CAP`. A fit that strays, or reverses across the window, is
 * unsure; an unsure fit, a target whose poses stopped coming by `now` or too few samples aim at where it stands. A sure
 * one leads in full: the ground is on the captain or on their path, never between. Only accepted positions count, never
 * the velocity a client reports.
 */
export function fitLead(history: readonly Sample[], enemy: Vec3, now: number, impactAt: number): LeadFit | null {
  const last = history.at(-1);
  if (!last) return null;
  const lastStamp = stampOf(last);
  let count = 0, previous = 0;
  for (const sample of history) {
    if (stampOf(sample) < lastStamp - LEAD_WINDOW_MS) continue;
    const [x, , z] = sample.motion.position, dx = x - enemy[0], dz = z - enemy[2];
    let bearing = Math.atan2(dx, dz);
    if (count) bearing += Math.round((previous - bearing) / (2 * Math.PI)) * 2 * Math.PI;
    previous = bearings[count] = bearing;
    ranges[count] = Math.hypot(dx, dz);
    xs[count] = x;
    zs[count] = z;
    times[count++] = (stampOf(sample) - lastStamp) / 1000;
  }
  const here = last.motion.position, lastBearing = bearings[count - 1] ?? 0;
  const base = { yaw: lastBearing, point: [...here] as Vec3, confidence: 0 };
  // A captain who stops sends that pose and then few more: the motion before it says nothing of where they will be.
  if (now - last.at > LEAD_STOPPED_MS) return base;
  if (count < LEAD_MIN_SAMPLES || -times[0]! * 1000 < LEAD_MIN_SPAN_MS) return base;
  const bearing = line(times, bearings, 0, count), range = line(times, ranges, 0, count);
  const x = line(times, xs, 0, count), z = line(times, zs, 0, count);
  let circlingError = 0, straightError = 0;
  for (let i = 0; i < count; i++) {
    const t = times[i]!, b = bearing.at0 + bearing.slope * t, r = range.at0 + range.slope * t;
    circlingError += (enemy[0] + Math.sin(b) * r - xs[i]!) ** 2 + (enemy[2] + Math.cos(b) * r - zs[i]!) ** 2;
    straightError += (x.at0 + x.slope * t - xs[i]!) ** 2 + (z.at0 + z.slope * t - zs[i]!) ** 2;
  }
  const circling = circlingError <= straightError, noise = Math.sqrt(Math.min(circlingError, straightError) / count);
  // A reversal: the first half of the window and the second run opposite ways.
  const half = count >> 1, early = Math.max(2, half), late = Math.min(count - 2, half);
  const ex = line(times, xs, 0, early).slope, ez = line(times, zs, 0, early).slope;
  const lx = line(times, xs, late, count).slope, lz = line(times, zs, late, count).slope;
  const reversed = Math.hypot(ex, ez) > LEAD_STILL && Math.hypot(lx, lz) > LEAD_STILL && ex * lx + ez * lz < 0;
  const confidence = reversed ? 0 : 1 / (1 + (noise / LEAD_NOISE) ** 2);
  if (confidence < LEAD_SURE) return { ...base, confidence };
  const horizon = Math.max(0, impactAt - lastStamp) / 1000;
  let ahead: number, reach: number;
  if (circling) {
    ahead = lastBearing + bearing.slope * horizon;
    reach = ranges[count - 1]! + range.slope * horizon;
  } else {
    const dx = here[0] + x.slope * horizon - enemy[0], dz = here[2] + z.slope * horizon - enemy[2];
    ahead = Math.atan2(dx, dz);
    ahead += Math.round((lastBearing - ahead) / (2 * Math.PI)) * 2 * Math.PI;
    reach = Math.hypot(dx, dz);
  }
  const yaw = lastBearing + Math.max(-LEAD_CAP, Math.min(LEAD_CAP, ahead - lastBearing)), out = Math.max(0, reach);
  return { yaw, point: [enemy[0] + Math.sin(yaw) * out, here[1], enemy[2] + Math.cos(yaw) * out], confidence };
}
/**
 * The position a body held at `stamp` on the timeline of its samples (their `sent` stamps, else their acceptance),
 * interpolated; null when its newest sample is older than `stamp`, which the caller may wait for.
 */
export function positionAtStamp(history: readonly Sample[], stamp: number): Vec3 | null {
  const last = history.at(-1);
  if (!last || stampOf(last) < stamp) return null;
  let a = history[0]!;
  for (const b of history) {
    if (stampOf(b) >= stamp) {
      const span = stampOf(b) - stampOf(a), f = span > 0 ? Math.max(0, Math.min(1, (stamp - stampOf(a)) / span)) : 1;
      return [0, 1, 2].map(i => a.motion.position[i]! + (b.motion.position[i]! - a.motion.position[i]!) * f) as Vec3;
    }
    a = b;
  }
  return [...a.motion.position] as Vec3;
}
