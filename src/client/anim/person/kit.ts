// The toolkit a weapon model's `person` receives (build/weapons/kit/model.ts): the person's upper-body stance machinery and the
// building blocks of its shots. Each stance is authored as what the gun does (it climbs about the grip and drives back into the
// fist) and what the body does under it: the chest takes the push a frame or two later, the neck gives the head back so the
// helmet holds steady, the hips rock back on the planted feet and everything settles through a small dip. A shot is keyed as
// the turn from the stance's ready pose, so it plays over the aim wherever the aim turns, and a long gun's left fist follows
// its fore-grip (ik.ts supportHand). The holds are solved, not posed: every fist is put on its place by the arm IK when authored
// (ik.ts grip). Rig infrastructure only: no pose here belongs to a weapon, and nothing in it is keyed by an ability's id;
// each model file authors its own holds and clips with it.
import { ABSORB } from "../../beats";
import { effectOf } from "../../../shared/abilities";
import { CONTENT, type Ability } from "../../../shared/content";
import { PERSON_BONES } from "../../../shared/person";
import type { Stance } from "../animator";
import { bakedClip, defineClip, loop, sampled, type Clip, type Frame, type Key1, type Key3, type QuatKey } from "../clip";
import { Mixer, Pose } from "../pose";
import { add, conjugate, dot, fromEuler, multiply, nlerpAt, rotate, scale, sub, unit, type Euler, type Quat, type Vec3 } from "../quat";
import { act, ARMS as ACTING_ARMS, keyed, MAX_LAG, plus, timeline, upperBody, type Beat as ActingBeat } from "./acting";
import type { Hold } from "./holds";
import { ANKLE, bakePerson, frameOf, grip, PERSON_IK, type Grip, type Side } from "./ik";
import { fists, GROUNDED, idle, STAND } from "./locomotion";
import { smooth } from "./gait";

export {
  ABSORB, act, ACTING_ARMS, add, ANKLE, bakePerson, conjugate, defineClip, dot, effectOf, fists, fromEuler, frameOf, grip, GROUNDED, idle, keyed, loop,
  MAX_LAG, Mixer, multiply, nlerpAt, PERSON_BONES, PERSON_IK, plus, Pose, rotate, sampled, scale, smooth, STAND, sub, timeline, unit, upperBody,
};
export type { ActingBeat, Clip, Euler, Frame, Grip, Hold, Key3, Quat, QuatKey, Side, Stance, Vec3 };

/** The ability `id` as content authors it: a model reads its shot's timing (a burst's cadence, a channel's length) from it. */
export function ability(id: string): Ability {
  const found = CONTENT.abilities[id];
  if (!found) throw new RangeError(`a weapon model reads ability ${id}, which content/abilities.ts does not define`);
  return found;
}
/** A raked burst's timing as the ability authors it (`presentation.firstRound`, `presentation.shot.burst`): the clip's rounds and the trail's share one cadence. */
export function burstOf(id: string): { first: number; count: number; gap: number } {
  const { firstRound = 0, shot } = ability(id).presentation ?? {};
  if (!shot?.burst) throw new RangeError(`ability ${id}: a raked burst needs presentation.shot.burst`);
  return { first: firstRound, ...shot.burst };
}
/** The seconds a bare-hand blow takes to land, as the ability authors it (`presentation.firstRound`). */
export const firstRoundOf = (id: string): number => ability(id).presentation?.firstRound ?? 0;

export const TAU = Math.PI * 2;
/** Shots are keyed at this rate (keys a second): every beat of a kick lands on a key. */
export const RATE = 60;
export const ARM_R = ["UpperArm.R", "Forearm.R", "Hand.R"] as const;
export const ARM_L = ["UpperArm.L", "Forearm.L", "Hand.L"] as const;
export const ARMS = [...ARM_R, ...ARM_L] as const;
export const goal = (hold: Hold): Grip => ({ at: hold.at, q: fromEuler(hold.gun), pole: hold.pole });
/** Every stance's share of the spine, chest, neck and head over the locomotion beneath: the stride's lean and twist show through. */
export const WEIGHTS: Readonly<Record<string, number>> = { Spine: 0.5, Chest: 0.8, Neck: 0.7, Head: 0.7 };
/** The standing idle's first moment: what a stance's carry blends over when the person stands. */
export const STANDING = readyOf(idle);
/**
 * At the ready, standing (Stance `stand`, in place of the idle): the feet staggered wider, the right a step back and
 * turned out, the knees soft under dropped hips turned toward the rear foot, the chest brought back over them, and
 * the weight easing between the feet.
 */
export const combatStand = bakePerson({
  id: "person/combat-stand", rig: "PERSON", duration: 4, loop: true,
  ...loop(16, u => {
    const sway = Math.sin(TAU * u);
    return {
      ...STAND,
      Hips: [0.06, -0.16, -0.015 + 0.01 * sway], Spine: [-0.02, 0.07, 0.02], Chest: [-0.03, 0.06, 0.01], Neck: [0.01, 0.02, 0], Head: [0, 0.01, 0],
      $root: [-0.01 + 0.008 * sway, -0.045, -0.02],
    };
  }),
  curves: GROUNDED,
}, {
  feet: side => side === "L" ? { at: [0.17, ANKLE, 0.12], sole: [0, 0.15, 0] } : { at: [-0.2, ANKLE, -0.18], sole: [0, -0.5, 0] },
  count: 16,
});
/** The ready stand's first moment: what a stance's ready states blend over. */
export const READY = readyOf(combatStand);
/**
 * `pose`'s torso as the game shows it standing over `under` (its hips and model offset, the stance's share of each
 * torso bone over its): the arms are solved on it, so the fists land on their holds and the gun points ahead.
 */
export function settle(pose: Pose, under = READY): void {
  for (const name of ["root", "Hips", "Spine", "Chest", "Neck", "Head"])
    nlerpAt(pose.rot, pose.slot(name) * 4, under.rot, under.slot(name) * 4, 1 - (WEIGHTS[name] ?? 0));
  for (let k = 0; k < 3; k++) pose.move[k] = under.move[k]!;
}
/** World chest frames on the same clock as each state's solved arms; charge hunch and breath are part of the hold. */
export function trackOf(aim: Clip, charge: Clip, charges: Readonly<Record<string, Clip>> = {}): NonNullable<Stance["track"]> {
  const pose = new Pose("PERSON"), mixer = new Mixer("PERSON");
  const carrier = (clip: Clip): Clip => {
    const id = `${clip.id}-carrier`, baked = bakedClip(id);
    if (baked) return baked;
    const keys: QuatKey[] = [];
    const count = Math.max(1, ...clip.rotations.map(channel => channel.times.length));
    for (let i = 0; i < count; i++) {
      const u = i / (clip.loop ? count : Math.max(1, count - 1));
      mixer.begin().add(clip, u * clip.duration, 1).apply(pose.reset());
      settle(pose);
      keys.push([u, ...frameOf(pose, "Chest").q]);
    }
    return defineClip({ id, rig: "PERSON", duration: clip.duration, loop: clip.loop, quats: { Chest: keys } });
  };
  const charged = Object.fromEntries(Object.values(charges).map(clip => [clip.id, carrier(clip)]));
  return {
    yaw: { Spine: 0.35, Chest: 0.65 }, pitch: { Chest: 1 },
    carrier: {
      bone: "Chest", weights: { Spine: 0.35, Chest: 0.65 }, aim: carrier(aim), charge: charged[charge.id] ?? carrier(charge),
      charges: charged,
    },
  };
}

const slotQuat = (pose: Pose, name: string): Quat => {
  const o = pose.slot(name) * 4;
  return [pose.rot[o]!, pose.rot[o + 1]!, pose.rot[o + 2]!, pose.rot[o + 3]!];
};
/** Turns bone `name` by `q` about the model's axes over its pose, as the additive layer does. */
export function turn(pose: Pose, name: string, q: Readonly<Quat>): void {
  const turned = multiply(q, slotQuat(pose, name)), o = pose.slot(name) * 4;
  for (let k = 0; k < 4; k++) pose.rot[o + k] = turned[k]!;
}
/** Where `side`'s elbow points off the line from its shoulder to its wrist (the actor's frame): a re-solve keeps it there. */
export function elbowOf(pose: Pose, side: "L" | "R"): Vec3 {
  const shoulder = frameOf(pose, `UpperArm.${side}`).t, elbow = frameOf(pose, `Forearm.${side}`).t, wrist = frameOf(pose, `Hand.${side}`).t;
  const along = unit(sub(wrist, shoulder)), out = sub(elbow, shoulder);
  return sub(out, scale(along, dot(out, along)));
}

// ---- timing --------------------------------------------------------------------------------------------------------

/**
 * A kick's response `t` seconds in, starting `delay` late: up to 1 in `attack` (fast out of the start), then back
 * through a small dip below rest, a damped spring settling over about `settle`.
 */
export function kick(t: number, attack: number, settle: number, delay = 0): number {
  const s = t - delay;
  if (s <= 0) return 0;
  if (s < attack) return Math.sin((Math.PI / 2) * (s / attack));
  const r = s - attack;
  return Math.exp(-r / (0.5 * settle)) * Math.cos((Math.PI / 2) * (r / (0.6 * settle)));
}

// ---- shots ---------------------------------------------------------------------------------------------------------

/** What a moment of a shot does over the ready pose. */
export interface Beat {
  /**
 * The gun in the right fist: it climbs about the grip (`rise`, radians, muzzle up), drives back along the bore and up
 * (`back`, `lift`, metres), rolls (`roll`, + the top to the left) and swings (`swing`, + the muzzle to the left).
   */
  gun?: { rise?: number; back?: number; lift?: number; roll?: number; swing?: number };
  /** Turns over the ready pose, Euler about the model's axes (the hips, spine, chest, collarbones, neck, head). */
  body?: Readonly<Record<string, Euler>>;
  /** The model's offset: a rock back or a drive forward on the planted feet. */
  root?: Vec3;
}
/** `beat` at `w` of its size. */
export const scaled = (beat: Beat, w: number): Beat => ({
  gun: beat.gun && Object.fromEntries(Object.entries(beat.gun).map(([k, v]) => [k, v * w])),
  body: beat.body && Object.fromEntries(Object.entries(beat.body).map(([k, [x, y, z]]) => [k, [x * w, y * w, z * w] as const])),
  root: beat.root && scale(beat.root, w),
});

/** `base`'s pose at its start, alone. */
export function readyOf(base: Clip): Pose {
  const pose = new Pose("PERSON");
  new Mixer("PERSON").begin().add(base, 0, 1).apply(pose);
  return pose;
}

/** `beat` laid over the ready pose: the body turned, then the gun's fist re-solved where the beat puts it. */
export function posed(ready: Pose, beat: Beat, out: Pose): Pose {
  out.copy(ready);
  for (const [name, euler] of Object.entries(beat.body ?? {})) turn(out, name, fromEuler(euler));
  if (beat.gun) {
    // The gun rides the turned chest, then kicks in its own frame.
    const carried = frameOf(out, "Socket.Hand.R"), { rise = 0, back = 0, lift = 0, roll = 0, swing = 0 } = beat.gun;
    const q = multiply(carried.q, fromEuler([-rise, swing, roll]));
    grip(out, "R", { at: add(carried.t, rotate(carried.q, [0, lift, -back])), q, pole: elbowOf(out, "R") }, 1);
  }
  if (beat.root) for (let k = 0; k < 3; k++) out.move[k] = out.move[k]! + beat.root[k]!;
  return out;
}

/**
 * An additive shot over `base` (the stance's ready clip), `seconds` long: the beat at each moment keyed as the turn
 * from the ready pose, the last moment eased to nothing so the shot ends where the aim is.
 */
export function shot(id: string, base: Clip, seconds: number, beat: (t: number) => Beat): Clip {
  const baked = bakedClip(id);
  if (baked) return baked;
  const ready = readyOf(base), n = Math.max(4, Math.round(seconds * RATE)), pose = new Pose("PERSON");
  const turns: Map<string, Quat>[] = [], roots: Vec3[] = [];
  const names = new Set<string>();
  for (let i = 0; i <= n; i++) {
    // The last 20 % eases the beat to nothing; the last key is the ready pose itself.
    const u = i / n, b = scaled(beat(u * seconds), 1 - smooth((u - 0.8) / 0.2));
    posed(ready, b, pose);
    const frame = new Map<string, Quat>();
    for (const name of pose.slots.keys()) {
      if (name === "root") continue;
      const delta = multiply(slotQuat(pose, name), conjugate(slotQuat(ready, name)));
      frame.set(name, delta);
      if (1 - Math.abs(delta[3]) > 1e-7) names.add(name);
    }
    turns.push(frame);
    roots.push([pose.move[0]! - ready.move[0]!, pose.move[1]! - ready.move[1]!, pose.move[2]! - ready.move[2]!]);
  }
  const quats: Record<string, QuatKey[]> = {};
  for (const name of names) quats[name] = turns.map((frame, i) => [i / n, ...frame.get(name)!] as QuatKey);
  const moves = roots.some(r => Math.hypot(...r) > 1e-6) ? { root: roots.map((r, i) => [i / n, ...r] as Key3) } : {};
  return defineClip({ id, rig: "PERSON", duration: seconds, additive: true, quats, moves });
}

/** `count` shots in a row, `gap` seconds apart, each `beat` scaled by `scales[i]` (default 1). */
export const repeat = (beat: (t: number) => Beat, count: number, gap: number, scales: readonly number[] = []) => (t: number): Beat => {
  const parts = Array.from({ length: count }, (_, i) => scaled(beat(t - i * gap), (scales[i] ?? 1) * (t >= i * gap ? 1 : 0)));
  return parts.reduce(sum, {});
};
export function sum(a: Beat, b: Beat): Beat {
  const gun: Record<string, number> = { ...a.gun };
  for (const [k, v] of Object.entries(b.gun ?? {})) gun[k] = (gun[k] ?? 0) + v;
  const body: Record<string, Euler> = { ...a.body };
  for (const [k, [x, y, z]] of Object.entries(b.body ?? {})) {
    const p = body[k] ?? [0, 0, 0];
    body[k] = [p[0] + x, p[1] + y, p[2] + z];
  }
  return { gun, body, root: add(a.root ?? [0, 0, 0], b.root ?? [0, 0, 0]) };
}

/**
 * A gun's recoil: it climbs `rise` and drives `back` into the fist at once, the collarbone and the chest take the push
 * a beat later (`chest`, radians back), the neck gives the head most of it back, and the hips rock `rock` metres back
 * on the planted feet. Settles over `settle` seconds.
 */
export function recoil({ rise, back, lift = 0, roll = 0, chest, rock = 0, attack = 0.035, settle = 0.14, head = 0.8 }: {
  rise: number; back: number; lift?: number; roll?: number; chest: number; rock?: number; attack?: number; settle?: number; head?: number;
}) {
  return (t: number): Beat => {
    const g = kick(t, attack, settle), c = kick(t, attack * 1.4, settle * 1.15, 0.018), h = kick(t, attack * 1.6, settle * 1.3, 0.035);
    const r = kick(t, attack * 2, settle * 1.4, 0.03);
    return {
      gun: { rise: rise * g, back: back * g, lift: lift * g, roll: roll * g },
      body: {
        "Clavicle.R": [0, -0.6 * chest * c, 0],
        Chest: [-chest * c, -0.35 * chest * c, 0],
        Spine: [-0.35 * chest * r, 0, 0],
        // The neck gives back what the chest and spine took, a frame late: the helmet barely nods.
        Neck: [1.35 * chest * head * h, 0.35 * chest * head * h, 0],
      },
      root: [0, -0.25 * rock * r, -rock * r],
    };
  };
}

/**
 * A stream walked across the target (`sweep` radians each way, left to right): the torso leads and the wrists finish
 * the sweep, keeping the fore-grip within reach when the aim and stride already use the torso's turn budget.
 */
export function rake(lead: number, sweep: number, shots: number, gap: number, each: Parameters<typeof recoil>[0]) {
  const span = (shots - 1) * gap, chatter = repeat(recoil(each), shots, gap);
  return (t: number): Beat => {
    // Out to the left ahead of the first round, across to the right through the stream, and back to the middle.
    const across = t < lead ? smooth(t / lead) : t < lead + span ? 1 - 2 * smooth((t - lead) / span) : -1 + smooth((t - lead - span) / 0.18);
    const yaw = sweep * across;
    return sum(chatter(Math.max(0, t - lead)), {
      gun: { swing: 0.6 * yaw },
      body: { Spine: [0, 0.14 * yaw, 0], Chest: [0, 0.26 * yaw, 0], Neck: [0, -0.2 * yaw, 0], Head: [0, -0.08 * yaw, 0] },
    });
  };
}

/** A two-handed pose: `body` with the right fist on the grip at `hold` and the left closed on the fore-grip, as the game's support IK keeps it. */
export function twoHandHeld(id: string, body: (u: number) => Frame, hold: (u: number) => Grip, keys = 1, under = READY, seconds = 1, looping = true): Clip {
  return bakePerson({ id, rig: "PERSON", duration: seconds, loop: looping, ...(looping ? loop : sampled)(keys, body), curves: { support: [[0, 1]] } }, {
    arms: (pose, u) => { settle(pose, under); grip(pose, "R", hold(u), 1); PERSON_IK.supportHand(pose, 1); },
    armBones: ARMS, count: keys,
  });
}

// ---- the upper one-shots -------------------------------------------------------------------------------------------

const LEFT_ARM = ["UpperArm.L", "Forearm.L", "Hand.L"] as const;
const RIGHT_ARM = ["UpperArm.R", "Forearm.R", "Hand.R"] as const;
/** The left fist off the fore-grip while an upper one-shot plays (the stance's `support` comes back as it fades). */
const FREE_HAND: Readonly<Record<"support", Key1[]>> = { support: [[0, 0]] };
/** The standing frame a gesture's beats are laid over. */
export const GESTURE_STAND: Frame = { ...STAND, root: [0, 0, 0] };
/** A one-shot's upper body and working hand; the other hand keeps its stance unless `both` (it rests, as the beats pose it). */
const upper = (frame: Frame, side: "L" | "R", both: boolean): Frame => Object.fromEntries(Object.entries(frame).filter(([name]) =>
  /^(Spine|Chest|Neck|Head|Clavicle\.[LR])$/.test(name) || (both || name.endsWith(`.${side}`)) && /^(UpperArm|Forearm|Hand|Fingers|Thumb)\./.test(name)));
/**
 * An upper one-shot from beats, optionally solving its working hand at authoring time (a gesture over whatever the legs
 * are doing). `both`: the other hand comes off its stance too and rests as the beats pose it (a hand whose weapon is
 * put away for the gesture).
 */
export function upperShot(id: string, seconds: number, beats: readonly ActingBeat[], hand?: (pose: Pose, t: number) => void, side: "L" | "R" = "L", both = false) {
  const baked = bakedClip(id);
  if (baked) return baked;
  const def = { id, rig: "PERSON" as const, duration: seconds, ...keyed(seconds, timeline(beats.map(([t, pose, hold]) => [t, upper(pose, side, both), hold] as ActingBeat))), curves: FREE_HAND };
  return upperBody(hand ? act(def, { arms: hand, armBones: side === "L" ? LEFT_ARM : RIGHT_ARM }) : defineClip(def));
}
