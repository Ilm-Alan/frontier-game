// What a traffic lane's legs are written with (content/traffic.ts, content/zones/*): a leaf, so zone content can use it
// without loading Sol.
import type { Vec3 } from "./flight";
import type { TrafficSegment } from "./traffic";

/** Endpoint velocities are metres/second: adjoining cubics share position and velocity, including a stationary berth. */
export function leg(seconds: number, from: Vec3, to: Vec3, leave: Vec3, arrive: Vec3): TrafficSegment {
  return { seconds, points: [from, from.map((n, k) => n + leave[k]! * seconds / 3) as Vec3, to.map((n, k) => n - arrive[k]! * seconds / 3) as Vec3, to] };
}
export const STOP: Vec3 = [0, 0, 0];
