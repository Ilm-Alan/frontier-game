// A pose on one rig, and the mixer that layers clips into it. The animator (animator.ts) and the crew (view/crew.ts)
// both build their poses here; nothing in this file allocates per frame.
import type { RigKind } from "../../shared/rigs";
import { CURVES, MOVES, rigSlots, sampleChannel, type Clip, type CurveName, type MoveName } from "./clip";
import { multiplyAt, nlerpAt, normalizeAt, scaleAt } from "./quat";

/** Each curve's slot in `Pose.curve`, by name. */
export const CURVE_SLOT = Object.fromEntries(CURVES.map((name, slot) => [name, slot])) as Readonly<Record<CurveName, number>>;

/**
 * Bone rotations (model-axis quaternions, the rig's bones then `root`), the moves (MOVES) and the curves (CURVES).
 * A pose starts at rest: identity rotations, the ankles on the floor under the hips, no curves.
 */
export class Pose {
  readonly slots: ReadonlyMap<string, number>;
  readonly rot: Float64Array;
  readonly move = new Float64Array(MOVES.length * 3);
  readonly curve = new Float64Array(CURVES.length);
  constructor(readonly rig: RigKind) {
    this.slots = rigSlots(rig);
    this.rot = new Float64Array(this.slots.size * 4);
    this.reset();
  }
  /** The `root` slot: the model's turn under the actor root. */
  get root(): number { return this.slots.size - 1; }
  reset(): this {
    this.rot.fill(0);
    for (let i = 3; i < this.rot.length; i += 4) this.rot[i] = 1;
    this.move.fill(0);
    this.curve.fill(0);
    return this;
  }
  copy(from: Pose): this {
    this.rot.set(from.rot);
    this.move.set(from.move);
    this.curve.set(from.curve);
    return this;
  }
  slot(name: string): number {
    const slot = this.slots.get(name);
    if (slot === undefined) throw new Error(`${this.rig} has no bone ${name}`);
    return slot;
  }
  moveOf(name: MoveName, out: [number, number, number]): [number, number, number] {
    const o = MOVES.indexOf(name) * 3;
    out[0] = this.move[o]!; out[1] = this.move[o + 1]!; out[2] = this.move[o + 2]!;
    return out;
  }
  curveOf(name: CurveName): number { return this.curve[CURVE_SLOT[name]]!; }
}

/**
 * Accumulates weighted clip samples, then lays them over a pose: each slot takes the weighted mean of what keyed it,
 * over the pose beneath by min(1, its total weight) × the layer's strength. A slot nothing keyed keeps the pose's.
 */
export class Mixer {
  private readonly rot: Float64Array;
  private readonly rotWeight: Float64Array;
  private readonly move = new Float64Array(MOVES.length * 3);
  private readonly moveWeight = new Float64Array(MOVES.length);
  private readonly curve = new Float64Array(CURVES.length);
  private readonly curveWeight = new Float64Array(CURVES.length);
  private readonly sample = new Float64Array(4);
  constructor(readonly rig: RigKind) {
    const slots = rigSlots(rig).size;
    this.rot = new Float64Array(slots * 4);
    this.rotWeight = new Float64Array(slots);
  }
  begin(): this {
    this.rot.fill(0); this.rotWeight.fill(0);
    this.move.fill(0); this.moveWeight.fill(0);
    this.curve.fill(0); this.curveWeight.fill(0);
    return this;
  }
  /**
   * Adds `clip` at `seconds` with `weight`, each rotation slot scaled by `mask` (null: every slot it keys) and its moves
   * by `moves`; `mirror` (mirrorSlots) plays it across x = 0.
   */
  add(clip: Clip, seconds: number, weight: number, mask: Float32Array | null = null, mirror: Int16Array | null = null, moves = 1): this {
    if (weight <= 0) return this;
    const u = seconds / clip.duration, s = this.sample;
    for (const ch of clip.rotations) {
      const slot = mirror ? mirror[ch.slot]! : ch.slot, w = weight * (mask ? mask[slot]! : 1);
      if (w <= 0) continue;
      sampleChannel(ch, u, clip.loop, s, 0);
      if (mirror) { s[1] = -s[1]!; s[2] = -s[2]!; }
      const o = slot * 4, r = this.rot;
      const sign = r[o]! * s[0]! + r[o + 1]! * s[1]! + r[o + 2]! * s[2]! + r[o + 3]! * s[3]! < 0 ? -w : w;
      for (let k = 0; k < 4; k++) r[o + k] = r[o + k]! + s[k]! * sign;
      this.rotWeight[slot] = this.rotWeight[slot]! + w;
    }
    for (const ch of clip.moves) {
      sampleChannel(ch, u, clip.loop, s, 0);
      if (mirror) s[0] = -s[0]!;
      const slot = mirror ? MOVE_MIRROR[ch.slot]! : ch.slot;
      for (let k = 0; k < 3; k++) this.move[slot * 3 + k] = this.move[slot * 3 + k]! + s[k]! * weight * moves;
      this.moveWeight[slot] = this.moveWeight[slot]! + weight * moves;
    }
    for (const ch of clip.curves) {
      sampleChannel(ch, u, clip.loop, s, 0);
      const slot = mirror ? CURVE_MIRROR[ch.slot]! : ch.slot;
      this.curve[slot] = this.curve[slot]! + s[0]! * weight;
      this.curveWeight[slot] = this.curveWeight[slot]! + weight;
    }
    return this;
  }
  /** Lays what was added over `pose` at `strength`, its curves at `curves` (the same, unless given). */
  apply(pose: Pose, strength = 1, curves = strength): Pose {
    for (let slot = 0; slot < this.rotWeight.length; slot++) {
      const w = this.rotWeight[slot]!;
      if (w <= 1e-6) continue;
      normalizeAt(this.rot, slot * 4);
      nlerpAt(pose.rot, slot * 4, this.rot, slot * 4, Math.min(1, w) * strength);
    }
    for (let slot = 0; slot < this.moveWeight.length; slot++) {
      const w = this.moveWeight[slot]!, a = Math.min(1, w) * strength;
      if (w <= 1e-6) continue;
      for (let k = 0; k < 3; k++) pose.move[slot * 3 + k] = pose.move[slot * 3 + k]! + (this.move[slot * 3 + k]! / w - pose.move[slot * 3 + k]!) * a;
    }
    for (let slot = 0; slot < this.curveWeight.length; slot++) {
      const w = this.curveWeight[slot]!;
      if (w <= 1e-6) continue;
      pose.curve[slot] = pose.curve[slot]! + (this.curve[slot]! / w - pose.curve[slot]!) * Math.min(1, w) * curves;
    }
    return pose;
  }
  /**
   * Turns `pose` by an additive clip at `seconds`: each keyed rotation, scaled to `weight` of its angle (negative
   * turns it back), about the model's axes before the pose's own; moves and curves add. `mirror` plays it across x = 0.
   */
  additive(pose: Pose, clip: Clip, seconds: number, weight: number, mirror: Int16Array | null = null): Pose {
    if (Math.abs(weight) <= 1e-4) return pose;
    const u = seconds / clip.duration, s = this.sample;
    for (const ch of clip.rotations) {
      sampleChannel(ch, u, clip.loop, s, 0);
      if (mirror) { s[1] = -s[1]!; s[2] = -s[2]!; }
      scaleAt(s, 0, s, 0, weight);
      const o = (mirror ? mirror[ch.slot]! : ch.slot) * 4;
      multiplyAt(pose.rot, o, s, 0, pose.rot, o);
    }
    for (const ch of clip.moves) {
      sampleChannel(ch, u, clip.loop, s, 0);
      const slot = mirror ? MOVE_MIRROR[ch.slot]! : ch.slot;
      pose.move[slot * 3] = pose.move[slot * 3]! + s[0]! * weight * (mirror ? -1 : 1);
      pose.move[slot * 3 + 1] = pose.move[slot * 3 + 1]! + s[1]! * weight;
      pose.move[slot * 3 + 2] = pose.move[slot * 3 + 2]! + s[2]! * weight;
    }
    for (const ch of clip.curves) {
      sampleChannel(ch, u, clip.loop, s, 0);
      pose.curve[ch.slot] = pose.curve[ch.slot]! + s[0]! * weight;
    }
    return pose;
  }
}

const across = (name: string) => name.replace(/\.(L|R)$/, (_, side: string) => (side === "L" ? ".R" : ".L"));
/** Each move's and each curve's mirror across x = 0 (`foot.L`'s `foot.R`), by index. */
const MOVE_MIRROR = Int8Array.from(MOVES, name => MOVES.indexOf(across(name) as MoveName));
const CURVE_MIRROR = Int8Array.from(CURVES, name => CURVES.indexOf(across(name) as CurveName));
/** Each rotation slot's mirror across x = 0 (a `.L` bone's `.R`), for Mixer.add and Mixer.additive. */
export function mirrorSlots(rig: RigKind): Int16Array {
  const slots = rigSlots(rig);
  return Int16Array.from([...slots.keys()], name => slots.get(across(name)) ?? slots.get(name)!);
}
