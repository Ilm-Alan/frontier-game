// Clips as code: a clip is authored as per-bone keyframes on one rig (src/shared/rigs.ts) and
// compiled to splines the animator samples. Keys interpolate Catmull-Rom (Hermite with finite-difference tangents on
// non-uniform times); loops wrap, one-shots hold their first and last key.
//
// A rotation key is an Euler XYZ in radians about the MODEL's axes at the bone (view/actors.ts turns it into the bone's
// local rotation through its rest frame): on a rig whose bones rest unturned, that is simply the local rotation.
// Beside the rig's bones a clip may key:
// `root` rotation and move: the model's own turn and offset under the actor root (weight shift, a fall, a tip)
// `foot.L/R` moves: where each ankle belongs, in the actor's frame (the ground IK plants them)
// curves scalar channels (CURVES): contact weights, the support hand's reach, a nozzle's glow, a fan's spin
// events named moments (a footstep)
import { RIGS, type RigKind } from "../../shared/rigs";
import { eulerAt, normalizeAt, type Euler, type Vec3 } from "./quat";

export type Key3 = readonly [t: number, x: number, y: number, z: number];
export type QuatKey = readonly [t: number, x: number, y: number, z: number, w: number];
export type Key1 = readonly [t: number, value: number];

/** Model offset and ankle goals, in the actor's frame. */
export const MOVES = ["root", "foot.L", "foot.R"] as const;
export type MoveName = (typeof MOVES)[number];
/**
 * The scalar channels:
 * - `plant.L`, `plant.R`: how far each leg follows its ankle goal (the ground IK): 1 on the ground, 0 in the air or a fall.
 * - `support.L`, `support.R`: how far each foot bears weight (0 swings, 1 planted): a planted foot stays put in the world.
 * - `support`: how far the left hand closes on a two-handed weapon's front grip (the support-hand IK).
 * - `glow`: a machine tool's charge light (the sprayer's nozzle).
 * - `fan`, `saw`: a spinning part's rate over its authored rate (AnimationSet `spins`).
 * - `ground`: how far a wreck has come down onto the floor (its measured drop, view/actors.ts).
 * - `lockAim`: how far a windup holds its aim still.
 * - `sip`: the food flask is in the right hand; hides a carried weapon for the sip's duration.
 * - `flight`: how far a walker's gait carries both feet off the floor by design (a run's float), so its support lets
 *   the body ride above the floor rather than pulling it down onto the lower foot.
 */
export const CURVES = ["plant.L", "plant.R", "support.L", "support.R", "support", "glow", "fan", "saw", "ground", "lockAim", "sip", "flight"] as const;
export type CurveName = (typeof CURVES)[number];
type ClipEvent = "footstep";

export interface ClipDef {
  /** `<rig or set>/<name>`: "person/walk", "cart/lunge". */
  id: string;
  rig: RigKind;
  /** Seconds. */
  duration: number;
  loop?: boolean;
  /** Metres a second the cycle was authored for: locomotion plays it at the ground speed's share. */
  speed?: number;
  /** Keys are rotations about the model's axes turned onto the pose beneath (and moves added to it). */
  additive?: boolean;
  /** Bone (or `root`) → Euler keys; t is 0–1 of the duration. */
  bones?: Readonly<Record<string, readonly Key3[]>>;
  /** Bone → quaternion keys (solved when the clip is authored: person/ik.ts bakePerson, person/acting.ts). */
  quats?: Readonly<Record<string, readonly QuatKey[]>>;
  moves?: Readonly<Partial<Record<MoveName, readonly Key3[]>>>;
  curves?: Readonly<Partial<Record<CurveName, readonly Key1[]>>>;
  events?: readonly (readonly [t: number, event: ClipEvent])[];
}

/** Keys by slot: `times` ascending (0–1), `values` `width` per key. */
export interface Channel { readonly slot: number; readonly times: Float64Array; readonly values: Float64Array; readonly width: 1 | 3 | 4 }

export interface Clip {
  readonly id: string;
  readonly rig: RigKind;
  readonly duration: number;
  readonly loop: boolean;
  readonly speed: number;
  readonly additive: boolean;
  /** Slot = the bone's index in RIGS[rig], or the rig's bone count for `root`. */
  readonly rotations: readonly Channel[];
  /** Slot = MOVES index. */
  readonly moves: readonly Channel[];
  /** Slot = CURVES index. */
  readonly curves: readonly Channel[];
  /** 1 on each rotation slot the clip keys. */
  readonly mask: Float32Array;
  readonly events: readonly { t: number; event: ClipEvent }[];
  readonly def: ClipDef;
}

const slotTables = new Map<RigKind, ReadonlyMap<string, number>>();
/** A rig's rotation slots by name: its bones in RIGS order, then `root`. */
export function rigSlots(rig: RigKind): ReadonlyMap<string, number> {
  let slots = slotTables.get(rig);
  if (!slots) {
    const names = [...RIGS[rig].bones.map(bone => bone.name), "root"];
    slotTables.set(rig, slots = new Map(names.map((name, i) => [name, i])));
  }
  return slots;
}

function channel(slot: number, keys: readonly (readonly number[])[], width: 1 | 3 | 4, write: (key: readonly number[], out: Float64Array, o: number) => void): Channel {
  const sorted = [...keys].sort((a, b) => a[0]! - b[0]!);
  if (!sorted.length) throw new Error("A channel needs a key");
  const times = new Float64Array(sorted.length), values = new Float64Array(sorted.length * width);
  sorted.forEach((key, i) => {
    if (!(key[0]! >= 0 && key[0]! <= 1)) throw new Error(`Key time ${key[0]} is outside 0–1`);
    times[i] = key[0]!;
    write(key, values, i * width);
  });
  // Neighbouring quaternion keys on one hemisphere, so the spline takes the short way.
  if (width === 4) for (let i = 4; i < values.length; i += 4) {
    const d = values[i]! * values[i - 4]! + values[i + 1]! * values[i - 3]! + values[i + 2]! * values[i - 2]! + values[i + 3]! * values[i - 1]!;
    if (d < 0) for (let k = 0; k < 4; k++) values[i + k] = -values[i + k]!;
  }
  return { slot, times, values, width };
}

/**
 * The baked bank (anim/bank.ts, written by build/clips/clips.ts): every clip the game plays, derived once at build time. A
 * client installs it at startup, before any clip is authored, and from then on each authoring entry point (`defineClip`,
 * `deriveClip`, and the person's `act`, `bakePerson`, `shot` and `trackOf`) hands out the baked clip of its id instead of
 * keying and solving it again; tools and tests install none and derive every clip as written.
 */
let bank: ReadonlyMap<string, Clip> | null = null;
let compiled = 0;
let recorded: Map<string, Clip[]> | null = null;

/** Installs the baked clips, by id. Throws when a clip has already been derived: the bank must come first, or it saves nothing. */
export function installClips(clips: ReadonlyMap<string, Clip>): void {
  if (compiled) throw new Error(`${compiled} clips were derived before the baked bank was installed`);
  bank = clips;
}

/** Starts collecting every clip the authoring entry points hand out from here on, by id (the build's bank is written from it). */
export function recordClips(): ReadonlyMap<string, readonly Clip[]> {
  return recorded ??= new Map();
}

/** The baked clip `id` where a bank is installed (it throws when the bank lacks one the code authors), else undefined. */
export function bakedClip(id: string): Clip | undefined {
  if (!bank) return undefined;
  const clip = bank.get(id);
  if (!clip) throw new Error(`clip ${id} is not in the baked bank`);
  return clip;
}

/** A clip authored from another clip's `def` (a mirror, a variation): `make` runs only where no bank supplies the clip. */
export function deriveClip(id: string, make: () => ClipDef): Clip {
  return bakedClip(id) ?? defineClip(make());
}

export function defineClip(def: ClipDef): Clip {
  const baked = bakedClip(def.id);
  if (baked) return baked;
  const clip = compileClip(def);
  if (recorded) (recorded.get(clip.id) ?? recorded.set(clip.id, []).get(clip.id)!).push(clip);
  return clip;
}

/** Compiles `def` and nothing else: the intermediate clips an authoring solve samples, which may share their result's id. */
export function compileClip(def: ClipDef): Clip {
  compiled++;
  if (!(def.duration > 0)) throw new Error(`${def.id}: duration must be positive`);
  const slots = rigSlots(def.rig);
  const slotOf = (name: string) => {
    const slot = slots.get(name);
    if (slot === undefined) throw new Error(`${def.id}: ${def.rig} has no bone ${name}`);
    return slot;
  };
  const rotations = [
    ...Object.entries(def.bones ?? {}).map(([name, keys]) =>
      channel(slotOf(name), keys, 4, (key, out, o) => eulerAt(out, o, key[1]!, key[2]!, key[3]!))),
    ...Object.entries(def.quats ?? {}).map(([name, keys]) =>
      channel(slotOf(name), keys, 4, (key, out, o) => { for (let k = 0; k < 4; k++) out[o + k] = key[k + 1]!; normalizeAt(out, o); })),
  ];
  const keyed = new Set<number>();
  for (const { slot } of rotations) {
    if (keyed.has(slot)) throw new Error(`${def.id}: a bone is keyed twice`);
    keyed.add(slot);
  }
  const mask = new Float32Array(slots.size);
  for (const slot of keyed) mask[slot] = 1;
  return {
    id: def.id, rig: def.rig, duration: def.duration, loop: !!def.loop, speed: def.speed ?? 0, additive: !!def.additive,
    rotations, mask,
    moves: Object.entries(def.moves ?? {}).map(([name, keys]) => {
      const slot = MOVES.indexOf(name as MoveName);
      if (slot < 0) throw new Error(`${def.id}: no move channel ${name}`);
      return channel(slot, keys!, 3, (key, out, o) => { out[o] = key[1]!; out[o + 1] = key[2]!; out[o + 2] = key[3]!; });
    }),
    curves: Object.entries(def.curves ?? {}).map(([name, keys]) =>
      channel(CURVES.indexOf(name as CurveName), keys!, 1, (key, out, o) => { out[o] = key[1]!; })),
    events: (def.events ?? []).map(([t, event]) => ({ t, event })).sort((a, b) => a.t - b.t),
    def,
  };
}

/**
 * Samples `ch` at `u` (0–1 of the clip) into out[o…o + width). Keys are addressed by a virtual index j: key j mod n
 * at time t[j mod n] + floor(j / n), so a loop's spline runs on through its wrap.
 */
export function sampleChannel(ch: Channel, u: number, loop: boolean, out: Float64Array, o: number): void {
  const { times: t, values: v, width: w } = ch, n = t.length;
  if (n === 1 || (!loop && u <= t[0]!)) { for (let k = 0; k < w; k++) out[o + k] = v[k]!; return; }
  if (!loop && u >= t[n - 1]!) { for (let k = 0; k < w; k++) out[o + k] = v[(n - 1) * w + k]!; return; }
  let j1: number;
  if (loop) {
    u -= Math.floor(u);
    j1 = n - 1;
    for (let i = 0; i < n; i++) if (t[i]! > u) { j1 = i - 1; break; }
  } else {
    j1 = 0;
    while (t[j1 + 1]! <= u) j1++;
  }
  const i1 = keyAt(j1, n), i2 = keyAt(j1 + 1, n), t1 = timeAt(t, j1, n), t2 = timeAt(t, j1 + 1, n);
  const h = t2 - t1, s = h > 0 ? (u - t1) / h : 0;
  const s2 = s * s, s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
  const e0 = loop || j1 - 1 >= 0, e3 = loop || j1 + 2 < n;
  const i0 = e0 ? keyAt(j1 - 1, n) : i1, i3 = e3 ? keyAt(j1 + 2, n) : i2;
  const t0 = e0 ? timeAt(t, j1 - 1, n) : t1, t3 = e3 ? timeAt(t, j1 + 2, n) : t2;
  // Quaternion neighbours on the segment start's hemisphere.
  const sA = w === 4 ? hemisphere(v, i1, i2) : 1, s0 = w === 4 ? hemisphere(v, i1, i0) : 1, sB = w === 4 ? hemisphere(v, i1, i3) : 1;
  for (let k = 0; k < w; k++) {
    const p1 = v[i1 * w + k]!, p2 = v[i2 * w + k]! * sA;
    const m1 = e0 ? (p2 - v[i0 * w + k]! * s0) / (t2 - t0) : 0;
    const m2 = e3 ? (v[i3 * w + k]! * sB - p1) / (t3 - t1) : 0;
    out[o + k] = h00 * p1 + h10 * h * m1 + h01 * p2 + h11 * h * m2;
  }
  if (w === 4) normalizeAt(out, o);
}
// sampleChannel's virtual-index helpers, at module level so a sample allocates nothing.
const keyAt = (j: number, n: number) => ((j % n) + n) % n;
const timeAt = (t: ArrayLike<number>, j: number, n: number) => t[keyAt(j, n)]! + Math.floor(j / n);
/** -1 when quaternion keys `a` and `b` of `v` lie on opposite hemispheres, else 1. */
function hemisphere(v: ArrayLike<number>, a: number, b: number): number {
  return v[a * 4]! * v[b * 4]! + v[a * 4 + 1]! * v[b * 4 + 1]! + v[a * 4 + 2]! * v[b * 4 + 2]! + v[a * 4 + 3]! * v[b * 4 + 3]! < 0 ? -1 : 1;
}

// ---- authoring ------------------------------------------------------------------------------------------------------

/** A whole pose at one key: bone (or `root`) → Euler, `$root` / `$foot.L` / `$foot.R` → a move. */
export type Frame = Readonly<Record<string, Euler | Vec3>>;

/**
 * Key frames as whole poses → bone and move keys. Every name in any frame is keyed at every frame; a frame that omits
 * it holds the previous frame's value (the first frame's omissions take the next one that names it).
 */
export function seq(frames: readonly (readonly [t: number, pose: Frame])[]): Pick<ClipDef, "bones" | "moves"> {
  const names = new Set(frames.flatMap(([, pose]) => Object.keys(pose)));
  const bones: Record<string, Key3[]> = {}, moves: Partial<Record<MoveName, Key3[]>> = {};
  for (const name of names) {
    let last = frames.find(([, pose]) => pose[name])![1][name]!;
    const keys = frames.map(([t, pose]): Key3 => {
      last = pose[name] ?? last;
      return [t, last[0], last[1], last[2]];
    });
    if (name.startsWith("$")) moves[name.slice(1) as MoveName] = keys;
    else bones[name] = keys;
  }
  return { bones, moves };
}

/** A loop from a pose function of u (0–1), keyed `n` times (the keys wrap, so none at u = 1). */
export const loop = (n: number, pose: (u: number) => Frame) => seq(Array.from({ length: n }, (_, i) => [i / n, pose(i / n)] as const));
/** A one-shot from a pose function of u, keyed `n` + 1 times from 0 to 1. */
export const sampled = (n: number, pose: (u: number) => Frame) => seq(Array.from({ length: n + 1 }, (_, i) => [i / n, pose(i / n)] as const));
/** A scalar channel from a function of u, keyed `n` + 1 times from 0 to 1 (or `n` times round a loop). */
export const curve = (n: number, value: (u: number) => number, looped = false): Key1[] =>
  Array.from({ length: looped ? n : n + 1 }, (_, i) => [i / n, value(i / n)]);

/** A bone's name on the other side of the body: `.L` and `.R` swapped. */
export const other = (name: string) => name.replace(/\.(L|R)$/, (_, side: string) => (side === "L" ? ".R" : ".L"));
/** Mirror across x = 0: positions reflect x; rotations reflect y/z. */
export function mirrored(def: ClipDef, id: string): ClipDef {
  const rename = <T>(table: Readonly<Record<string, T>> | undefined, key: (value: T) => T) =>
    table && Object.fromEntries(Object.entries(table).map(([name, value]) => [other(name), key(value)]));
  return {
    ...def, id,
    bones: rename(def.bones, keys => keys.map(([t, x, y, z]): Key3 => [t, x, -y, -z])),
    quats: rename(def.quats, keys => keys.map(([t, x, y, z, w]): QuatKey => [t, x, -y, -z, w])),
    moves: rename(def.moves as Record<string, readonly Key3[]> | undefined, keys => keys.map(([t, x, y, z]): Key3 => [t, -x, y, z])),
    curves: rename(def.curves as Record<string, readonly Key1[]> | undefined, keys => keys),
  };
}
