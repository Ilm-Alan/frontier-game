// A gate's frame: the axes of its plane (its ring's pose, race-fx.ts) and its start beacon's pose.
import { add, cross, lookRotation, normalize, scale, type Quat, type Vec3 } from "../../shared/flight";
import type { Gate } from "../../shared/race";

const axes = new WeakMap<Gate, { u: Vec3; v: Vec3 }>();

/** Two unit axes spanning the gate's plane, fixed per gate. */
export function ringAxes(gate: Gate): { u: Vec3; v: Vec3 } {
  let frame = axes.get(gate);
  if (frame) return frame;
  const u = normalize(Math.abs(gate.normal[1]) < 0.9 ? cross([0, 1, 0], gate.normal) : cross([1, 0, 0], gate.normal));
  frame = { u, v: cross(gate.normal, u) };
  axes.set(gate, frame);
  return frame;
}

/** build/space/beacon.ts: the start beacon's mast lens stands this far up its local y. */
const LENS_HEIGHT = 3.8;

/** A race's start beacon: its body off the activation point along the plane, its mast lens aimed back onto the point (where race-fx.ts draws its lamp). */
export function beaconPose(start: Gate): { position: Vec3; rotation: Quat } {
  const { v } = ringAxes(start);
  return { position: add(start.position, scale(v, LENS_HEIGHT)), rotation: lookRotation(start.normal, scale(v, -1)) };
}
