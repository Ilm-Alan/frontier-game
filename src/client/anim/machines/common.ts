// Building blocks for the machines' clips. Every telegraphed attack has its windup, which drives into its strike, and
// a release that holds the impact before it recovers, and a stagger when it is cut short. Each auto swings one of two
// whole-body variants on the shared strike clock (`swing`: a load, a strike landing on `strikeAt`, a held follow-through
// and an eased settle); in a fight a machine breathes in its ready loop; struck, it flinches away from the blow's side;
// and it collapses into its authored still wreck on the shared death clock. Geometry fitting only sets its height.
// Poses are whole frames on the machine's rig (bone → Euler about model axes, `$root` → model offset).
import { autoVerb, type EnemyAutoVerb } from "../../../shared/enemy-verbs";
import { RIGS } from "../../../shared/rigs";
import { CART_WHEEL, HEAVY_DRUM, HEAVY_SUPPORT } from "../../../shared/machine-dimensions";
import { MACHINE_DEATH, type MachineRig } from "../../view/machine-death";
import type { Action, AnimationSet, Stance } from "../animator";
import { bakedClip, curve, defineClip, deriveClip, loop, mirrored, sampled, seq, type Clip, type ClipDef, type Frame, type Key1, type Key3, type QuatKey } from "../clip";
import { limb, solveLimb } from "../ik";
import { Mixer, Pose } from "../pose";
import { add, conjugate, multiply, nlerpAt, rotate, sub, type Euler, type Quat, type Vec3 } from "../quat";
import { walkerSupport } from "./support";

/**
 * How far a walker's lifted boot follows its shin's turn: none until its sole is `from` (model metres) clear of the floor,
 * so a boot coming down meets it level, up to `share` at `full`.
 */
const FOOT_RELAX = { from: 0.05, full: 0.12, share: 0.5 } as const;

export const TAU = Math.PI * 2;
export const ease = (s: number) => s <= 0 ? 0 : s >= 1 ? 1 : s * s * (3 - 2 * s);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** Each name in `a` and `b`: a + share × b. */
export function plus(a: Frame, b: Frame, share = 1): Frame {
  const out: Record<string, Euler> = {};
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const [x, y, z] = a[name] ?? [0, 0, 0], [dx, dy, dz] = b[name] ?? [0, 0, 0];
    out[name] = [x + dx * share, y + dy * share, z + dz * share];
  }
  return out;
}
/** Every name in `pose` at zero. */
export const zero = (pose: Frame): Frame => Object.fromEntries(Object.keys(pose).map(name => [name, [0, 0, 0] as const]));

/**
 * A machine's windup, played stretched to the cast's length and held on its last frame until it lands: it loads to
 * 0.94 of the wind pose by 0.45 of the cast, creeps on toward (never past) the full wind pose until 0.82, then
 * accelerates onto the strike, its last frame, so the blow lands at full speed.
 */
export function windup(id: string, rig: MachineRig, rest: Frame, wind: Frame, strike: Frame, curves: ClipDef["curves"] = {}): Clip {
  const baked = bakedClip(id);
  if (baked) return baked;
  return defineClip({
    id, rig, duration: 1,
    ...sampled(60, u => {
      if (u < 0.45) return plus(rest, wind, 0.94 * ease(u / 0.45));
      if (u < 0.82) return plus(rest, wind, 0.94 + 0.06 * ease((u - 0.45) / 0.37));
      const s = (u - 0.82) / 0.18;
      return plus(plus(rest, wind, 1 - s * s), strike, s * s);
    }),
    curves: { lockAim: [[0, 1]], ...curves },
  });
}

/**
 * A move's dash (`<verb>:dash`), played stretched over the dash (`Animator.dash`) and held on its last frame until the
 * release recovers from it. It sets off from the strike (`rest` + `strike`, the windup's last frame) and drives
 * through `drive(u)`, a delta over it that is nothing at u = 0, so it leaves the windup without a jump; its aim held.
 */
export function dash(id: string, rig: MachineRig, rest: Frame, strike: Frame, drive: (u: number) => Frame, curves: ClipDef["curves"] = {}): Clip {
  const baked = bakedClip(id);
  if (baked) return baked;
  return defineClip({ id, rig, duration: 1, ...sampled(48, u => plus(plus(rest, strike), drive(u))), curves: { lockAim: [[0, 1]], ...curves } });
}

/** A damped response to a strike's load, for a part that swings on after it (a hook, a saw head). */
export const response = (u: number) => Math.exp(-u * 5.5) * (1 + 0.16 * Math.sin(u * Math.PI * 3)) * (1 - u ** 4);
/** The release from a windup's strike: held on its impact for its rig's `hold`, then an eased recovery with one small settle. */
export function release(id: string, rig: MachineRig, rest: Frame, strike: Frame, extra: (u: number) => Frame = () => ({}),
  curves: ClipDef["curves"] = {}): Clip {
  const baked = bakedClip(id);
  if (baked) return baked;
  const { hold, seconds } = RECOVERY[rig], h = hold / seconds;
  const weight = (u: number) => {
    if (u <= h) return 1;
    const r = (u - h) / (1 - h);
    return 1 - ease(Math.min(1, r / 0.75)) - 0.06 * Math.sin(Math.PI * clamp01((r - 0.5) / 0.5));
  };
  return defineClip({ id, rig, duration: seconds, ...sampled(Math.round(seconds * 60), u => plus(plus(rest, strike, weight(u)), extra(u))), curves });
}

/** An interrupted windup's stagger (additive): a damped wobble as the windup drops away. */
export const stagger = (id: string, rig: MachineRig, wobble: Frame) =>
  bakedClip(id) ?? defineClip({ id, rig, duration: 0.6, additive: true, ...sampled(12, u => plus(zero(wobble), wobble, (1 - u) ** 2 * Math.sin(u * TAU))) });

/** An additive kick: 0 → `peak` at a tenth of its length → 0 (a strike's follow-through). */
export const kick = (id: string, rig: MachineRig, seconds: number, peak: Frame) =>
  bakedClip(id) ?? defineClip({ id, rig, duration: seconds, additive: true, ...seq([[0, zero(peak)], [0.1, peak], [1, zero(peak)]]) });

/** A part turning a whole revolution each loop about each bone's axis (x, y or z, signed): a wheel, a fan, a saw. */
export function spin(id: string, rig: MachineRig, bones: Readonly<Record<string, readonly [number, number, number]>>, seconds: number, speed = 0): Clip {
  const baked = bakedClip(id);
  if (baked) return baked;
  return defineClip({
    id, rig, duration: seconds, loop: true, speed,
    ...loop(8, u => Object.fromEntries(Object.entries(bones).map(([name, [x, y, z]]) => [name, [x * TAU * u, y * TAU * u, z * TAU * u] as const]))),
  });
}

/**
 * Seconds each part trails its base through a move (a swing, a flinch, the ready's breath), so the body leads and the
 * tool's tip follows; by part name, its side dropped. `$`-moves, Chassis, Body and Hips lead at 0. Thigh must stay 0:
 * a hip tilt's counter-turned thighs then cancel it exactly and planted soles stay put. A swing's body lands its tip's
 * lag before the strike beat, so a tip trails the part that slews it (a cab, a turret) by at most 0.03 s: any more and
 * the blow visibly lands before its sound and number.
 */
export const MACHINE_LAGS: Readonly<Record<MachineRig, Readonly<Record<string, number>>>> = {
  CART: { BotTorso: 0.01, ToolUpper: 0.02, ToolFore: 0.03, BotHead: 0.04 },
  HOVER: { Arm: 0.02, Tool: 0.025, Sensor: 0.04 },
  HEAVY: { Turret: 0.01, ArmUpper: 0.02, ArmFore: 0.03, ToolHead: 0.04, Hopper: 0.04 },
  WALKER: { Cab: 0.01, Mast: 0.02, Tool: 0.035 },
  CRANE: { Cab: 0.01, Mast: 0.02, Tool: 0.04 },
};
/** A one-shot's tail past its body's motion: at least any part's lag, so every part comes home before it ends. */
export const MAX_MACHINE_LAG = 0.05;
const lagOf = (rig: MachineRig, name: string) => MACHINE_LAGS[rig][name.replace(/\.(L|R)$/, "")] ?? 0;

/** A frame of `names` at `t` seconds, each part's `value` read at its own trailing time τ (t less its lag). */
export function trailing(rig: MachineRig, names: readonly string[], value: (name: string, τ: number) => Euler): (t: number) => Frame {
  return t => Object.fromEntries(names.map(name => [name, value(name, t - lagOf(rig, name))]));
}

/**
 * Throws unless every additive frame stays on the rig's support: a grounded machine's root only moves along the floor
 * (`$root` x and z; its support sets the height), a wheeled or tracked machine rolling, a walker only carrying its
 * hips over its planted soles as it leans; a walker pitches its hips only through `tilt` (the thighs counter-turned the
 * same amount), never rolls or turns them, and never keys its shins or feet; a heavy's turret only slews; a hover
 * machine's tool and legs only swing about x.
 */
function supported(id: string, rig: MachineRig, frames: readonly Frame[]): void {
  const off = (v: number) => Math.abs(v) > 1e-9;
  for (const frame of frames) {
    if (rig === "WALKER" || rig === "CRANE") {
      const [hx, hy, hz] = frame.Hips ?? [0, 0, 0];
      if (off(hy) || off(hz)) throw new Error(`${id}: walker hips only pitch`);
      for (const side of ["L", "R"]) {
        const [x, y, z] = frame[`Thigh.${side}`] ?? [0, 0, 0];
        if (off(x + hx) || off(y) || off(z)) throw new Error(`${id}: Thigh.${side} must counter-turn the hips' pitch exactly`);
      }
    }
    for (const [name, [x, y, z]] of Object.entries(frame)) {
      const rolls = rig !== "HOVER" && name === "$root" && !off(y);
      if (rig !== "HOVER" && name.startsWith("$") && !rolls) throw new Error(`${id}: ${name} moves a grounded machine off its support`);
      if ((rig === "WALKER" || rig === "CRANE") && /^(Shin|Foot)\./.test(name)) throw new Error(`${id}: ${name} is planted`);
      if (rig === "HEAVY" && name === "Turret" && (off(x) || off(z))) throw new Error(`${id}: the turret only slews`);
      if (rig === "HOVER" && (name === "Tool" || name === "Arm.L" || name === "Arm.R") && (off(y) || off(z)))
        throw new Error(`${id}: ${name} only swings about x`);
    }
  }
}

/** A blow's share at τ seconds: a fast throw onto it, held a moment, an eased rebound past rest, and a settle. */
function blowAt(τ: number): number {
  if (τ <= 0) return 0;
  if (τ < 0.06) return 1 - (1 - τ / 0.06) ** 2;
  if (τ < 0.1) return 1 - 0.05 * ease((τ - 0.06) / 0.04);
  if (τ < 0.22) return 0.95 - 1.2 * ease((τ - 0.1) / 0.12);
  if (τ < 0.33) return -0.25 + 0.31 * ease((τ - 0.22) / 0.11);
  if (τ < FLINCH) return 0.06 * (1 - ease((τ - 0.33) / (FLINCH - 0.33)));
  return 0;
}
/** Seconds a flinch's body takes to settle. */
const FLINCH = 0.45;
/** A flinch (additive): `blow` thrown on fast, rebounding and settling, each part trailing its base. */
function flinch(id: string, rig: MachineRig, blow: Frame): Clip {
  const baked = bakedClip(id);
  if (baked) return baked;
  supported(id, rig, [blow]);
  const duration = FLINCH + MAX_MACHINE_LAG;
  const at = trailing(rig, Object.keys(blow), (name, τ) => {
    const w = blowAt(τ), [x, y, z] = blow[name]!;
    return [x * w, y * w, z * w];
  });
  return defineClip({ id, rig, duration, additive: true, ...sampled(Math.round(duration * 60), u => at(u * duration)) });
}
/** A machine's blows: from ahead, from behind, and landing on its left (+x, as `hitSide` reads it). */
export interface Blows { front: Frame; back: Frame; left: Frame }
/** A machine's four flinches, each knocked away from where the blow lands; the right mirrors the left. */
export function flinches(prefix: string, rig: MachineRig, blows: Blows): MachineClips["hits"] {
  const left = flinch(`${prefix}/hit-left`, rig, blows.left);
  return {
    front: flinch(`${prefix}/hit`, rig, blows.front), back: flinch(`${prefix}/hit-back`, rig, blows.back),
    left, right: deriveClip(`${prefix}/hit-right`, () => mirrored(left.def, `${prefix}/hit-right`)),
  };
}

/** Body bones the ready never keys: its idle, its aim and the ground own them. */
const UNREADY: Readonly<Record<string, true>> = { Chassis: true, Hips: true, Body: true, Turret: true, Cab: true };
/**
 * A machine's stance at the ready, a loop of `seconds`: each part of `pose` (absolute) breathes by its `bob` once a
 * loop, trailing its base.
 */
export function ready(id: string, rig: MachineRig, seconds: number, pose: Frame, bob: Frame, curves: ClipDef["curves"] = {}): Clip {
  const baked = bakedClip(id);
  if (baked) return baked;
  for (const name of Object.keys(pose)) if (name.startsWith("$") || UNREADY[name]) throw new Error(`${id}: the ready never keys ${name}`);
  const at = trailing(rig, Object.keys(pose), (name, τ) => {
    const [x, y, z] = pose[name]!, [bx, by, bz] = bob[name] ?? [0, 0, 0], s = Math.sin(TAU * τ / seconds);
    return [x + bx * s, y + by * s, z + bz * s];
  });
  return defineClip({ id, rig, duration: seconds, loop: true, ...loop(Math.round(seconds * 30), u => at(u * seconds)), curves });
}

/** An auto's silhouettes, each a delta over the ready pose: the load at its fullest, the tool at the target, and past it. */
export interface SwingPoses { cock: Frame; contact: Frame; through: Frame }
/**
 * An auto's whole-body swing (additive) on its verb's clock: a fast load, a moment's anticipation that winds on a
 * little further, a strike accelerating onto the target as `tip` lands on the strike beat, a follow-through past it
 * held a beat, and an eased recovery with one small settle. Each part trails its base, so the body leads and the tip
 * lands last.
 */
export function swing(id: string, rig: MachineRig, verb: EnemyAutoVerb, tip: string, poses: SwingPoses): Clip {
  const baked = bakedClip(id);
  if (baked) return baked;
  const { strike: S, seconds: D } = autoVerb(verb)?.beat ?? (() => { throw new Error(`${id}: ${verb} is not an auto verb of ENEMY_VERBS`); })();
  const C = S - lagOf(rig, tip), loaded = 0.55 * C, coiled = 0.68 * C, followed = C + 0.45 * S, held = C + 0.8 * S;
  const end = D - MAX_MACHINE_LAG, wound = 1.06;
  if (end - held < 0.35) throw new Error(`${id}: recovery under 0.35 s`);
  const { cock, contact, through } = poses;
  supported(id, rig, [cock, contact, through]);
  const names = [...new Set([...Object.keys(cock), ...Object.keys(contact), ...Object.keys(through)])];
  const flat: Euler = [0, 0, 0];
  const at = trailing(rig, names, (name, τ): Euler => {
    const c = cock[name] ?? flat, k = contact[name] ?? flat, f = through[name] ?? flat;
    const mix = (a: Euler, b: Euler, s: number): Euler => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s];
    const times = (a: Euler, s: number): Euler => [a[0] * s, a[1] * s, a[2] * s];
    if (τ <= 0) return flat;
    if (τ < loaded) return times(c, ease(τ / loaded));
    if (τ < coiled) return times(c, 1 + (wound - 1) * ease((τ - loaded) / (coiled - loaded)));
    if (τ < C) { const s = (τ - coiled) / (C - coiled); return mix(times(c, wound), k, s * s); }
    if (τ < followed) { const s = (τ - C) / (followed - C); return mix(k, f, 1 - (1 - s) ** 2); }
    if (τ < held) return times(f, 1 - 0.03 * ease((τ - followed) / (held - followed)));
    if (τ < end) {
      const r = (τ - held) / (end - held);
      return times(f, 0.97 * (1 - ease(Math.min(1, r / 0.7))) - 0.1 * Math.sin(Math.PI * clamp01((r - 0.45) / 0.55)));
    }
    return flat;
  });
  // Keyed at 240 Hz: a coarser spline rounds off the strike's full-speed landing and shifts it early.
  return defineClip({ id, rig, duration: D, additive: true, ...sampled(Math.round(D * 240), u => at(u * D)) });
}

/** Small initial failure, authored collapse, then one local landing response; no oscillation or root bounce. */
interface DeathStages { blow: Frame; slump: Frame; impact: Frame }
interface Deaths { right: Clip; left: Clip }

/** Mirrored authored collapses. The ground curve closes clearance by the unchanged landing-effect time. */
export function deaths(prefix: string, rig: MachineRig, rest: Frame, stages: DeathStages, curves: ClipDef["curves"] = {}): Deaths {
  const bakedLeft = bakedClip(`${prefix}/death-left`), bakedRight = bakedClip(`${prefix}/death`);
  if (bakedLeft && bakedRight) return { left: bakedLeft, right: bakedRight };
  const { collapseFrom, land, settled } = MACHINE_DEATH.rigs[rig];
  const smooth = (s: number) => s * s * (3 - 2 * s);
  const down = (t: number) => smooth(Math.max(0, Math.min(1, (t - collapseFrom) / (land - collapseFrom))));
  const at = (t: number): Frame => {
    const jolt = t > 0 && t < MACHINE_DEATH.jolt ? Math.sin(Math.PI * t / MACHINE_DEATH.jolt) : 0;
    const s = Math.max(0, Math.min(1, (t - land) / (settled - land)));
    const impact = s < 0.3 ? smooth(s / 0.3) : 1 - smooth((s - 0.3) / 0.7);
    return plus(plus(plus(rest, stages.blow, jolt), stages.slump, down(t)), stages.impact, impact);
  };
  // Sample the local joint response finely; root channels have only their collapse endpoints so they cannot rebound.
  const count = Math.ceil(settled * 60), motion = sampled(count, u => at(u * settled));
  const final = plus(rest, stages.slump), flat: Euler = [0, 0, 0];
  const root = seq([
    [collapseFrom / settled, { root: rest.root ?? flat, $root: rest.$root ?? flat }],
    [land / settled, { root: final.root ?? flat, $root: final.$root ?? flat }],
  ]);
  const left: ClipDef = {
    id: `${prefix}/death-left`, rig, duration: settled,
    bones: { ...motion.bones, root: root.bones!.root! },
    moves: { ...motion.moves, root: root.moves!.root! },
    curves: { ground: [[collapseFrom / settled, 0], [land / settled, 1]], ...curves },
  };
  return { left: defineClip(left), right: deriveClip(`${prefix}/death`, () => mirrored(left, `${prefix}/death`)) };
}
/** A curve through MACHINE_DEATH's clock (for a part that fails with the body, as the sprayer's fans spin down). */
export function deathCurve(rig: MachineRig, value: (seconds: number) => number): Key1[] {
  const { settled } = MACHINE_DEATH.rigs[rig];
  return curve(24, u => value(u * settled));
}

/** Each rig's telegraph release: the strike held `hold` seconds on its impact, then recovered over the rest of `seconds`. */
export const RECOVERY: Readonly<Record<MachineRig, { hold: number; seconds: number }>> = {
  CART: { hold: 0.1, seconds: 0.55 }, HOVER: { hold: 0.1, seconds: 0.6 }, HEAVY: { hold: 0.14, seconds: 0.86 },
  WALKER: { hold: 0.16, seconds: 0.98 }, CRANE: { hold: 0.16, seconds: 1.2 },
};

export interface MachineClips {
  idle: Clip;
  /** Its gait at each enemy pace it moves at (rules.ts ENEMY_SPEED), slowest first, each authored at its pace. */
  forward: readonly Clip[];
  back?: readonly Clip[];
  left?: readonly Clip[];
  right?: readonly Clip[];
  turn?: { left: Clip; right: Clip; rate: number };
  /** What its gait carries (AnimationSet `locomotion.carry`). */
  carry?: Clip;
  /** Its stance at the ready (`ready`), over the idle. */
  ready: Clip;
  /** Windups, their dashes (`dash`, for a move that dashes) and their releases by the cast's verb (the enemy's `attack.verb`). */
  windups: Readonly<Record<string, Clip>>;
  dashes?: Readonly<Record<string, Clip>>;
  releases: Readonly<Record<string, Clip>>;
  /** Its auto attack's swing variants (additive, `swing`), by the auto's verb (the enemy's `auto.verb`). */
  swings: Readonly<Record<string, readonly Clip[]>>;
  stagger: Clip;
  /** Its flinches (`flinches`) by the side the blow lands on. */
  hits: { front: Clip; back: Clip; left: Clip; right: Clip };
  recoil: Clip;
  death: Deaths;
  spins?: AnimationSet["spins"];
  aim?: AnimationSet["aim"];
}

/**
 * Ground goals for the rigid rigs, solved into their authored keys. The walkers use the shared two-link solve:
 * lowering a pelvis bends its legs, rather than pushing unbent soles through the deck. Their blended pose gets a
 * two-boot analytic support correction, never a render-time mesh scan. Carts and heavies rock on the support
 * dimensions shared with their generators. Upper-body ready clips and hovering/death clips retain their own scope.
 */
function groundedClip(source: Clip, scale: number, prefix: string): Clip {
  if (source.rig === "HOVER") return source;
  const id = source.id.replace(/^[^/]+/, prefix), baked = bakedClip(id);
  if (baked) return baked;
  // Additive walker reactions are authored above the planted gait; solving bind-pose legs here would add a second
  // stance to a moving stride. Additive walker motion may pitch the hips only through `tilt`, the thighs counter-turned
  // the same amount, so planted soles stay put; it never rolls them, moves the root or keys the shins and feet.
  if ((source.rig === "WALKER" || source.rig === "CRANE") && source.additive) return defineClip({ ...source.def, id });
  const rig = RIGS[source.rig], byName = Object.fromEntries(rig.bones.map(bone => [bone.name, bone]));
  const pose = new Pose(source.rig), mixer = new Mixer(source.rig);
  const turnOf = (name: string): Quat => {
    const o = pose.slot(name) * 4;
    return [pose.rot[o]!, pose.rot[o + 1]!, pose.rot[o + 2]!, pose.rot[o + 3]!];
  };
  const frameOf = (name: string): { q: Quat; t: Vec3 } => {
    const bone = byName[name]!;
    const parent = bone.parent ? frameOf(bone.parent)
      : { q: turnOf("root"), t: [pose.move[0]! / scale, pose.move[1]! / scale, pose.move[2]! / scale] as Vec3 };
    return { q: multiply(multiply(parent.q, bone.rotation), turnOf(name)), t: add(parent.t, rotate(parent.q, bone.position)) };
  };
  const sides = ["L", "R"] as const;
  const walker = source.rig === "WALKER" || source.rig === "CRANE";
  const legBones = walker ? sides.flatMap(side => [`Thigh.${side}`, `Shin.${side}`, `Foot.${side}`]) : [];
  const footGoals = sides.map((_, i) => source.moves.some(channel => channel.slot === i + 1));
  const ankle = walker ? frameOf("Foot.L").t[1] : 0;
  const legs = Object.fromEntries((walker ? sides : []).map(side => [side, limb(
    byName[`Thigh.${side}`]!.position, byName[`Shin.${side}`]!.position, byName[`Foot.${side}`]!.position,
  )]));
  const keys: Record<string, QuatKey[]> = Object.fromEntries(legBones.map(name => [name, []]));
  const roots: Key3[] = [];
  // Include the source's exact beats as well as dense shares, so a brief flinch retains its authored peak.
  const shares = new Set(Array.from({ length: source.loop ? 96 : 97 }, (_, i) => i / 96));
  for (const channel of [...source.rotations, ...source.moves]) for (const u of channel.times) shares.add(u);
  for (const u of [...shares].sort((a, b) => a - b)) {
    mixer.begin().add(source, u * source.duration, 1).apply(pose.reset());
    if (walker) {
      const feet = sides.map(side => frameOf(`Foot.${side}`).t);
      const low = Math.min(feet[0]![1], feet[1]![1]);
      const goals = feet.map((at, i): Vec3 => footGoals[i]
        ? [pose.move[(i + 1) * 3]! / scale, pose.move[(i + 1) * 3 + 1]! / scale, pose.move[(i + 1) * 3 + 2]! / scale]
        : [at[0], ankle + at[1] - low, at[2]]);
      // Keep every planted leg within its reach when the hips roll or bob over it.
      let lower = 0;
      for (let i = 0; i < sides.length; i++) {
        const hip = frameOf(`Thigh.${sides[i]}`).t, goal = goals[i]!, leg = legs[sides[i]!]!;
        const reach = leg.upper + leg.lower - 0.001, horizontal = Math.hypot(goal[0] - hip[0], goal[2] - hip[2]);
        lower = Math.max(lower, hip[1] - goal[1] - Math.sqrt(Math.max(0, reach * reach - horizontal * horizontal)));
      }
      pose.move[1] = pose.move[1]! - lower * scale;
      const root = turnOf("root"), hips = turnOf("Hips"), body = multiply(root, hips);
      const move: Vec3 = [pose.move[0]! / scale, pose.move[1]! / scale, pose.move[2]! / scale];
      for (let i = 0; i < sides.length; i++) {
        const side = sides[i]!, target = rotate(conjugate(hips), sub(rotate(conjugate(root), sub(goals[i]!, move)), byName.Hips!.position));
        const [thigh, shin] = solveLimb(legs[side]!, target, rotate(conjugate(body), [0, 0, 1]), -1);
        // A planted boot lies level; one lifted clear relaxes toward its shin, as an ankle does in a stride, so a high
        // knee never folds the shin into a level boot.
        const foot = conjugate(multiply(multiply(body, thigh), shin));
        nlerpAt(foot, 0, [0, 0, 0, 1], 0, FOOT_RELAX.share * ease((goals[i]![1] - ankle - FOOT_RELAX.from) / (FOOT_RELAX.full - FOOT_RELAX.from)));
        for (const [name, q] of [[`Thigh.${side}`, thigh], [`Shin.${side}`, shin], [`Foot.${side}`, foot]] as const)
          keys[name]!.push([u, ...q]);
      }
    } else {
      const chassis = frameOf("Chassis"), axle = rotate(chassis.q, [1, 0, 0]);
      let low = Infinity;
      if (source.rig === "CART") {
        for (const side of sides) for (const end of ["Front", "Rear"])
          low = Math.min(low, frameOf(`Wheel${end}.${side}`).t[1]
            - (CART_WHEEL.radius - CART_WHEEL.round) * Math.sqrt(Math.max(0, 1 - axle[1] ** 2))
            - (CART_WHEEL.width / 2 - CART_WHEEL.round) * Math.abs(axle[1]) - CART_WHEEL.round);
      } else {
        // The drums' tread blocks reach slightly beyond their nominal 0.3 m radius as they roll.
        for (const side of sides) {
          const centre = frameOf(`Track.${side}`).t;
          low = Math.min(low, centre[1] - HEAVY_SUPPORT.radius * Math.sqrt(Math.max(0, 1 - axle[1] ** 2)) - HEAVY_SUPPORT.halfWidth * Math.abs(axle[1]));
        }
      }
      // Additive kicks carry only their support change, not another copy of the resting clearance.
      const rest = source.rig === "CART" ? CART_WHEEL.y - CART_WHEEL.radius : HEAVY_DRUM.y - HEAVY_SUPPORT.radius;
      pose.move[1] = pose.move[1]! + ((source.additive ? rest : 0) - low) * scale;
    }
    roots.push([u, pose.move[0]!, pose.move[1]!, pose.move[2]!]);
  }
  return defineClip({
    ...source.def, id,
    bones: Object.fromEntries(Object.entries(source.def.bones ?? {}).filter(([name]) => !legBones.includes(name))),
    quats: { ...source.def.quats, ...keys },
    moves: { ...Object.fromEntries(Object.entries(source.def.moves ?? {}).filter(([name]) => !walker || name === "root")), root: roots },
  });
}
/** Seconds a release crossfades in from its windup's held strike and out to the stance at the ready. */
const RELEASE_FADE = 0.2;
/** What a walker's gait keeps under its full-body actions while it moves: the hips the legs hang from, and the legs. */
const WALKER_LEGS = ["Hips", "Thigh.L", "Shin.L", "Foot.L", "Thigh.R", "Shin.R", "Foot.R", "root"] as const;
/**
 * A machine's set: its locomotion, its one stance (its ready loop; any strike but an auto's swing kicks the tool as the
 * recoil), its auto's swing variants, its casts' windups and releases (by the verb of each attack it uses), its flinches
 * and its death. `scale` is its model's: the ground support is keyed at it. A clip authored once for two verbs (a
 * windup both use) is grounded once and shared.
 */
export function animationSet(id: string, scale: number, rig: MachineRig, authored: MachineClips): AnimationSet {
  const done = new Map<Clip, Clip>();
  const grounded = (clip: Clip) => {
    let ground = done.get(clip);
    if (!ground) done.set(clip, ground = groundedClip(clip, scale, id));
    return ground;
  };
  const group = (clips: Readonly<Record<string, Clip>>) => Object.fromEntries(Object.entries(clips).map(([name, clip]) => [name, grounded(clip)]));
  const { hits } = authored;
  const clips: MachineClips = rig === "HOVER" ? authored : {
    ...authored, idle: grounded(authored.idle), forward: authored.forward.map(grounded),
    back: authored.back?.map(grounded), left: authored.left?.map(grounded), right: authored.right?.map(grounded),
    turn: authored.turn && { ...authored.turn, left: grounded(authored.turn.left), right: grounded(authored.turn.right) },
    windups: group(authored.windups), dashes: authored.dashes && group(authored.dashes), releases: group(authored.releases),
    swings: Object.fromEntries(Object.entries(authored.swings).map(([verb, variants]) => [verb, variants.map(grounded)])),
    stagger: grounded(authored.stagger), recoil: grounded(authored.recoil),
    hits: { front: grounded(hits.front), back: grounded(hits.back), left: grounded(hits.left), right: grounded(hits.right) },
  };
  const full = (clip: Clip, extra: Partial<Action> = {}): Action => ({ clip, layer: "full", fade: 0.08, ...extra });
  const dash = (clip: Clip): Action => full(clip, { hold: true });
  const none: Stance = { aim: clips.ready, fire: { default: clips.recoil } };
  return {
    id, rig,
    // The deadband sits under the slowest pace, including rounded and short arrival samples. A walker's gaits differ
    // in footfall, so it never blends them.
    locomotion: { idle: clips.idle, cycles: [clips.forward, clips.left, clips.back, clips.right], turn: clips.turn, moving: 0.1,
      ...(clips.carry ? { carry: clips.carry } : {}), ...((rig === "WALKER" || rig === "CRANE") ? { blend: false as const } : {}) },
    stances: { none },
    actions: {
      ...Object.fromEntries(Object.entries(clips.windups).map(([verb, clip]) => [verb, full(clip, { hold: true, fade: 0.12 })])),
      ...Object.fromEntries(Object.entries(clips.dashes ?? {}).map(([verb, clip]) => [`${verb}:dash`, dash(clip)])),
      ...Object.fromEntries(Object.entries(clips.releases).map(([verb, clip]) => [`${verb}:release`, full(clip, { fade: RELEASE_FADE })])),
      stagger: { clip: clips.stagger, layer: "additive" },
      hit: { clip: clips.hits.front, layer: "additive" },
      "hit:back": { clip: clips.hits.back, layer: "additive" },
      "hit:left": { clip: clips.hits.left, layer: "additive" },
      "hit:right": { clip: clips.hits.right, layer: "additive" },
      recoil: { clip: clips.recoil, layer: "additive" },
      death: full(clips.death.right, { hold: true, override: true, fade: 0.05 }),
      "death:left": full(clips.death.left, { hold: true, override: true, fade: 0.05 }),
    },
    swings: clips.swings,
    ...((rig === "WALKER" || rig === "CRANE") ? { ground: walkerSupport(rig, scale), legs: WALKER_LEGS } : {}),
    ...(clips.spins ? { spins: clips.spins } : {}),
    ...(clips.aim ? { aim: clips.aim } : {}),
  };
}

/** The head's look round, sampled at `u` (0–1): eased between the (time, angle) keys of `look`, 0 outside them. */
export function lookAt(u: number, look: readonly (readonly [number, number])[]): number {
  for (let i = 1; i < look.length; i++) if (u <= look[i]![0]) {
    const [t0, a] = look[i - 1]!, [t1, b] = look[i]!, s = (u - t0) / (t1 - t0);
    return a + (b - a) * s * s * (3 - 2 * s);
  }
  return 0;
}

/**
 * A two-legged gait's authored pace: `stride` model metres a cycle, each foot down `duty` of it (the left's stance centred
 * on u = 0, the right's on 0.5, so the gaits blend in step) and lifted `lift` through its swing, `ease` setting how gently
 * it leaves and meets the floor (2 eases it, 1 drives it straight up and down, a run's tread). A sole travels only its
 * stance's share of the stride under the body (a run's float carries the rest), so the legs stay clear of the fork and the
 * boom however fast it goes. A sole leaves the floor at `leave` of the stance's backward speed and meets it at `land` of it
 * (1 whole: a walk's soft plant and lift; less keeps a run's swing from flinging the foot past its reach, the sole
 * gripping as it lands and peeling off as it goes). The body crouches `crouch` and bobs `bob` twice a cycle (+: highest
 * over the planted foot, a walk's vault; −: lowest, a run's spring), sways `sway` over the planted foot, leans `lean` into
 * the travel and twists `twist` with the stride, the cab turned back against it so its load rides steady.
 */
export interface WalkerGait {
  name: string; speed: number; stride: number; duty: number; lift: number; ease: number; leave: number; land: number;
  crouch: number; bob: number; sway: number; lean: number; twist: number;
}

/**
 * A two-legged rig's gaits, one clip at each authored pace, so none ever plays faster or slower than it was authored: the
 * soles travel back at exactly the clip speed through stance (the knees solve around those goals, not vice versa), and with
 * both soles up (a run's float) the body rides its own bob, not dropped onto the lower foot. `rest` is the model's resting
 * frame; ids are `<prefix>/<gait name>`.
 */
export function walkerGaits(prefix: string, rig: "WALKER" | "CRANE", scale: number, gaits: readonly WalkerGait[], rest: Frame): Clip[] {
  const homes = (["L", "R"] as const).map(side =>
    ["Hips", `Thigh.${side}`, `Shin.${side}`, `Foot.${side}`].reduce<[number, number, number]>((at, name) => {
      const bone = RIGS[rig].bones.find(bone => bone.name === name)!;
      return [at[0] + bone.position[0], at[1] + bone.position[1], at[2] + bone.position[2]];
    }, [0, 0, 0]));
  const foot = ({ stride, duty, lift, ease, leave, land }: WalkerGait, u: number, side: number): Vec3 => {
    const p = (u + side * 0.5 + duty / 2) % 1, home = homes[side]!, travel = stride * duty;
    let z = travel / 2 - stride * p, y = 0;
    if (p > duty) {
      const s = (p - duty) / (1 - duty), back = stride * (1 - duty);
      // A Hermite path from −travel/2 to +travel/2, leaving and meeting the floor at its shares of the stance's speed.
      z = -travel / 2 + travel * s * s * (3 - 2 * s) - leave * back * (s * s * s - 2 * s * s + s) - land * back * (s * s * s - s * s);
      y = lift * Math.sin(Math.PI * s) ** ease;
    }
    return [home[0] * scale, (home[1] + y) * scale, (home[2] + z) * scale];
  };
  const off = (gait: WalkerGait, u: number) => Math.min(foot(gait, u, 0)[1], foot(gait, u, 1)[1]) / scale - homes[0]![1];
  return gaits.map(gait => bakedClip(`${prefix}/${gait.name}`) ?? defineClip({
    id: `${prefix}/${gait.name}`, rig, duration: gait.stride * scale / gait.speed, loop: true, speed: gait.speed,
    ...loop(120, u => {
      const over = Math.cos(TAU * u), twist = Math.sin(TAU * u) * gait.twist;
      return {
        ...rest, Hips: [gait.lean, twist, over * gait.sway * 0.5], Cab: [0, -twist * 0.8, 0],
        $root: [over * gait.sway * scale, (-gait.crouch + gait.bob * Math.cos(2 * TAU * u)) * scale, 0],
        "$foot.L": foot(gait, u, 0), "$foot.R": foot(gait, u, 1),
      };
    }),
    // Keyed densely: the float ends within a few milliseconds of touchdown, and a coarse key would start pulling early.
    curves: { flight: curve(480, u => Math.min(1, off(gait, u) / 0.002), true) },
    // Each sole comes down half its stance before its stance's middle (the left's at u = 0, the right's at 0.5).
    events: [[1 - gait.duty / 2, "footstep"], [0.5 - gait.duty / 2, "footstep"]],
  }));
}
