// The person's IK (RIGS.PERSON, src/shared/person.ts): two-bone legs Thigh → Shin → Foot with the knee hinged about its local
// x, and arms Clavicle → UpperArm → Forearm → Hand, both by the shared solve (../ik.ts solveLimb). A planted foot keeps
// the sole the clip gave it (flat on the floor in a stance, heel up over the ball on a push-off, the Toe bent back to the
// floor), only turned to where the foot was planted; the left fist closes on a long gun's fore-grip wherever the right
// carries it (holds.ts). The clips' legs and arms are keyed by the same solves when authored (`bakePerson`), so what the keys
// show is what the game plants.
import { PERSON_SIZE } from "../../../shared/person";
import { RIGS } from "../../../shared/rigs";
import { bakedClip, compileClip, defineClip, type Clip, type ClipDef, type Key3, type QuatKey } from "../clip";
import { limb, solveLimb, type Limb, type RigIk } from "../ik";
import { CURVE_SLOT, Mixer, Pose } from "../pose";
import { add, conjugate, fromEuler, multiply, multiplyAt, nlerpAt, rotate, rotateAt, scaleAt, sub, type Euler, type Quat, type Vec3 } from "../quat";
import { PERSON_HOLD } from "./holds";

export type Side = "L" | "R";
export const SIDES = ["L", "R"] as const;
const BONES = RIGS.PERSON.bones;
const INDEX = new Map(BONES.map((b, i) => [b.name, i]));
const ROOT = BONES.length;
const boneOf = (name: string) => BONES[INDEX.get(name)!]!;
const offset = (name: string): Vec3 => [...boneOf(name).position];
const quatOf = (pose: Pose, slot: number): Quat => [pose.rot[slot * 4]!, pose.rot[slot * 4 + 1]!, pose.rot[slot * 4 + 2]!, pose.rot[slot * 4 + 3]!];
const turnOf = (pose: Pose, name: string) => quatOf(pose, INDEX.get(name)!);
/** Blends bone `name` toward `q` by `weight`. */
const blendInto = (pose: Pose, name: string, q: Readonly<Quat>, weight: number) => nlerpAt(pose.rot, INDEX.get(name)! * 4, q, 0, weight);

/** A bone's turn and origin in the actor's frame. */
export interface Frame { q: Quat; t: Vec3 }
/** Bone `name`'s frame: down its parents from the model's offset and turn, each bone's rest turn and then its pose. */
export function frameOf(pose: Pose, name: string): Frame {
  const bone = boneOf(name);
  const parent: Frame = bone.parent ? frameOf(pose, bone.parent) : { q: quatOf(pose, ROOT), t: [pose.move[0]!, pose.move[1]!, pose.move[2]!] };
  return { q: multiply(multiply(parent.q, bone.rotation), turnOf(pose, name)), t: add(parent.t, rotate(parent.q, bone.position)) };
}

// ---- legs ----------------------------------------------------------------------------------------------------------

/** An ankle stands this high over the floor with the sole flat. */
export const ANKLE = PERSON_SIZE.ankle;
const LEGS = Object.fromEntries(SIDES.map(s => [s, limb(offset(`Thigh.${s}`), offset(`Shin.${s}`), offset(`Foot.${s}`))])) as Record<Side, Limb>;
const HIPS = offset("Hips");
/** The knees aim this far outward of the soles (radians): enough for crossing legs (strafes, diagonals) to pass clear. */
const KNEE_OUT = 0.1;

const FOOT_CHAINS = Object.fromEntries(SIDES.map(side => [side,
  ["Hips", `Thigh.${side}`, `Shin.${side}`, `Foot.${side}`].map(name => INDEX.get(name)!),
])) as Record<Side, number[]>;
const TOES = Object.fromEntries(SIDES.map(side => [side, offset(`Toe.${side}`)])) as Record<Side, Vec3>;
const footTurn = new Float64Array(4);
/** FK without a temporary frame tree; the heel and ball use the same contact geometry as gait.ts/course.ts. */
function footFrame(pose: Pose, side: Side, out: Vec3, turn?: Quat): number {
  for (let k = 0; k < 3; k++) out[k] = pose.move[k]!;
  for (let k = 0; k < 4; k++) footTurn[k] = pose.rot[ROOT * 4 + k]!;
  const chain = FOOT_CHAINS[side];
  for (let i = 0; i < chain.length; i++) {
    const slot = chain[i]!, bone = BONES[slot]!, vx = bone.position[0], vy = bone.position[1], vz = bone.position[2];
    const x = footTurn[0]!, y = footTurn[1]!, z = footTurn[2]!, w = footTurn[3]!;
    const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
    out[0] += vx + w * tx + y * tz - z * ty;
    out[1] += vy + w * ty + z * tx - x * tz;
    out[2] += vz + w * tz + x * ty - y * tx;
    multiplyAt(footTurn, 0, footTurn, 0, bone.rotation, 0);
    multiplyAt(footTurn, 0, footTurn, 0, pose.rot, slot * 4);
  }
  if (turn) for (let k = 0; k < 4; k++) turn[k] = footTurn[k]!;
  const x = footTurn[0]!, y = footTurn[1]!, z = footTurn[2]!, w = footTurn[3]!, toe = TOES[side];
  const yx = 2 * (x * y + w * z), yy = 1 - 2 * (x * x + z * z), yz = 2 * (y * z - w * x);
  return Math.min(out[1] - ANKLE, out[1] - ANKLE * yy - 0.045 * yz,
    out[1] + yx * toe[0] + yy * toe[1] + yz * toe[2] - (ANKLE + toe[1]));
}

// Shared synchronous solve scratch: neither the FK nor the limb solver calls back into the rig.
const legRoot: Quat = [0, 0, 0, 1], legHips: Quat = [0, 0, 0, 1], legBody: Quat = [0, 0, 0, 1];
const legInverse: Quat = [0, 0, 0, 1], legFoot: Quat = [0, 0, 0, 1];
const legTarget: Vec3 = [0, 0, 0], legPole: Vec3 = [0, 0, 0];
const HIPS_ROTATION = INDEX.get("Hips")! * 4;
const plantedAt: Vec3 = [0, 0, 0], plantedSole: Quat = [0, 0, 0, 1], plantedYaw: Quat = [0, 0, 0, 1];

/**
 * Solves `side`'s leg so its ankle lands on `goal` (the actor's frame) with the sole turned to `sole` (the actor's
 * frame), by `weight`. The knee bends toward where the sole points along the ground (its heading, the sole's twist
 * about the up axis, and `kneeOut` outward of it), so it tracks straight over the foot however far the heel lifts or
 * the toe points.
 */
function solveLeg(pose: Pose, side: Side, goal: Readonly<Vec3>, sole: Readonly<Quat>, weight: number, kneeOut = KNEE_OUT, kneeHinge?: Readonly<Vec3>): void {
  for (let k = 0; k < 4; k++) {
    legRoot[k] = pose.rot[ROOT * 4 + k]!;
    legHips[k] = pose.rot[HIPS_ROTATION + k]!;
    legInverse[k] = k < 3 ? -legRoot[k]! : legRoot[k]!;
  }
  multiplyAt(legBody, 0, legRoot, 0, legHips, 0);
  for (let k = 0; k < 3; k++) legTarget[k] = goal[k]! - pose.move[k]!;
  rotateAt(legTarget, 0, legInverse, 0, legTarget);
  for (let k = 0; k < 3; k++) legTarget[k] = legTarget[k]! - HIPS[k]!;
  for (let k = 0; k < 4; k++) legInverse[k] = k < 3 ? -legHips[k]! : legHips[k]!;
  rotateAt(legTarget, 0, legInverse, 0, legTarget);
  const heading = 2 * Math.atan2(sole[1], sole[3]) + (side === "L" ? kneeOut : -kneeOut);
  if (kneeHinge) {
    const root = LEGS[side].root, x = legTarget[0] - root[0], y = legTarget[1] - root[1], z = legTarget[2] - root[2];
    legPole[0] = y * kneeHinge[2] - z * kneeHinge[1];
    legPole[1] = z * kneeHinge[0] - x * kneeHinge[2];
    legPole[2] = x * kneeHinge[1] - y * kneeHinge[0];
  } else {
    legPole[0] = Math.sin(heading); legPole[1] = 0; legPole[2] = Math.cos(heading);
    for (let k = 0; k < 4; k++) legInverse[k] = k < 3 ? -legBody[k]! : legBody[k]!;
    rotateAt(legPole, 0, legInverse, 0, legPole);
  }
  const solved = solveLimb(LEGS[side], legTarget, legPole, -1), thigh = solved[0], shin = solved[1];
  multiplyAt(legFoot, 0, legBody, 0, thigh, 0);
  multiplyAt(legFoot, 0, legFoot, 0, shin, 0);
  for (let k = 0; k < 3; k++) legFoot[k] = -legFoot[k]!;
  multiplyAt(legFoot, 0, legFoot, 0, sole, 0);
  nlerpAt(pose.rot, KNEE_TURNS[side][0], thigh, 0, weight);
  nlerpAt(pose.rot, KNEE_TURNS[side][1], shin, 0, weight);
  nlerpAt(pose.rot, FOOT_CHAINS[side][3]! * 4, legFoot, 0, weight);
}

const KNEE_TURNS: Record<Side, readonly [number, number]> = {
  L: [INDEX.get("Thigh.L")! * 4, INDEX.get("Shin.L")! * 4],
  R: [INDEX.get("Thigh.R")! * 4, INDEX.get("Shin.R")! * 4],
};
const kneeVector = new Float64Array(6);
const kneeAxes: Record<Side, Vec3> = { L: [0, 0, 0], R: [0, 0, 0] };
/** The current FK bend plane, not an independently blended pole channel. Degenerate bends use the sole. */
function kneeHingeOf(pose: Pose, side: Side): Vec3 | undefined {
  const turns = KNEE_TURNS[side], thigh = turns[0], shin = turns[1], leg = LEGS[side], a = leg.joint;
  rotateAt(kneeVector, 0, pose.rot, shin, leg.end);
  kneeVector[3] = a[1] * kneeVector[2]! - a[2] * kneeVector[1]!;
  kneeVector[4] = a[2] * kneeVector[0]! - a[0] * kneeVector[2]!;
  kneeVector[5] = a[0] * kneeVector[1]! - a[1] * kneeVector[0]!;
  const length = Math.hypot(kneeVector[3]!, kneeVector[4]!, kneeVector[5]!);
  if (length < 1e-6) return undefined;
  const axis = rotateAt(kneeAxes[side], 0, pose.rot, thigh, kneeVector, 3);
  for (let k = 0; k < 3; k++) axis[k] = axis[k]! / length;
  return axis;
}

/** Plants each foot on its goal, keeping the sole the pose gave it, turned by `yaw` about the up axis (where it was planted). */
function plantFeet(pose: Pose, goals: Readonly<Record<Side, Readonly<Vec3>>>, yaw: Readonly<Record<Side, number>>, weights: Readonly<Record<Side, number>>, preserveBend = true): void {
  for (let i = 0; i < SIDES.length; i++) {
    const side = SIDES[i]!, weight = Math.min(1, weights[side]);
    if (weight <= 0.001) continue;
    plantedYaw[1] = Math.sin(yaw[side] / 2); plantedYaw[3] = Math.cos(yaw[side] / 2);
    footFrame(pose, side, plantedAt, plantedSole);
    multiplyAt(plantedSole, 0, plantedYaw, 0, plantedSole, 0);
    solveLeg(pose, side, goals[side], plantedSole, weight, KNEE_OUT, preserveBend ? kneeHingeOf(pose, side) : undefined);
  }
}

// ---- arms ----------------------------------------------------------------------------------------------------------

const ARMS = Object.fromEntries(SIDES.map(s => [s, {
  root: offset(`UpperArm.${s}`), joint: offset(`Forearm.${s}`), wrist: offset(`Hand.${s}`), socket: offset(`Socket.Hand.${s}`),
  rest: boneOf(`Socket.Hand.${s}`).rotation as Readonly<Quat>,
}])) as Record<Side, { root: Vec3; joint: Vec3; wrist: Vec3; socket: Vec3; rest: Readonly<Quat> }>;

/** A fist's goal: its socket (a held item's mount) at `at`, turned to `q`, its elbow toward `pole`; all in the actor's frame. */
export interface Grip { at: Readonly<Vec3>; q: Readonly<Quat>; pole: Readonly<Vec3> }

/** Solves `side`'s arm so its hand socket lands on `goal`, the wrist turned to hold it, and blends it in by `weight`. */
export function grip(pose: Pose, side: Side, goal: Grip, weight: number): void {
  if (weight <= 0.001) return;
  const arm = ARMS[side], clavicle = frameOf(pose, `Clavicle.${side}`), inverse = conjugate(clavicle.q);
  const target = rotate(inverse, sub(goal.at, clavicle.t)), pole = rotate(inverse, goal.pole);
  const handTurn = multiply(goal.q, conjugate(arm.rest));
  // The wrist's turn moves the socket the solve must reach: a few rounds settle it (the socket sits 8 cm down the hand).
  let hand = turnOf(pose, `Hand.${side}`), upper: Quat = [0, 0, 0, 1], fore: Quat = [0, 0, 0, 1];
  for (let i = 0; i < 4; i++) {
    [upper, fore] = solveLimb(limb(arm.root, arm.joint, add(arm.wrist, rotate(hand, arm.socket))), target, pole);
    hand = multiply(conjugate(multiply(multiply(clavicle.q, upper), fore)), handTurn);
  }
  blendInto(pose, `UpperArm.${side}`, upper, weight);
  blendInto(pose, `Forearm.${side}`, fore, weight);
  blendInto(pose, `Hand.${side}`, hand, weight);
}

/**
 * A comfort budget, not the anatomical hard stops: 50° total hip-to-chest twist and 35° total bend. The gear reserve
 * comes from the complete shipped-motion union plus 5°, not from these comfort limits. The 35° is total bend,
 * stricter than allowing another 35° on top of the stride. Standing, the body turn absorbs aim past the torso's share
 * before this solve and the gun arm takes whatever is left, without rotating the hip sockets out from under the
 * authored legs. Under way (`moving` 1) the body keeps its facing, so the legs show the true strafe or backpedal, and the
 * stride's own twist leaves the torso less room: the arms carry the aim at most `carry` past the torso, further than
 * which a long gun's rear sinks into the gun-side chest as its burst rakes, and the gun points short of a target
 * further round.
 */
export const PERSON_AIM_BUDGET = { twist: 50 * Math.PI / 180, bend: 35 * Math.PI / 180, carry: 24 * Math.PI / 180 } as const;
export function budgetAim(pose: Pose, moving: number): void {
  const spine = turnOf(pose, "Spine"), chest = turnOf(pose, "Chest"), relative = multiply(spine, chest);
  const twist = 2 * Math.atan2(relative[1], relative[3]);
  const yaw = Math.atan2(Math.sin(twist), Math.cos(twist));
  const swing = multiply(relative, conjugate(fromEuler([0, yaw, 0])));
  const bend = 2 * Math.acos(Math.min(1, Math.abs(swing[3])));
  if (Math.abs(yaw) <= PERSON_AIM_BUDGET.twist && bend <= PERSON_AIM_BUDGET.bend) return;
  scaleAt(swing, 0, swing, 0, Math.min(1, PERSON_AIM_BUDGET.bend / Math.max(1e-9, bend)));
  const limited = multiply(swing, fromEuler([0, Math.max(-PERSON_AIM_BUDGET.twist, Math.min(PERSON_AIM_BUDGET.twist, yaw)), 0]));
  const gun = frameOf(pose, "Socket.Hand.R"), shoulder = frameOf(pose, "Clavicle.R");
  const upper = frameOf(pose, "UpperArm.R"), elbow = frameOf(pose, "Forearm.R");
  const left = frameOf(pose, "Socket.Hand.L"), leftUpper = frameOf(pose, "UpperArm.L"), leftElbow = frameOf(pose, "Forearm.L");
  const correction = multiply(limited, conjugate(relative));
  scaleAt(correction, 0, correction, 0, 0.35);
  const nextSpine = multiply(correction, spine);
  blendInto(pose, "Spine", nextSpine, 1);
  blendInto(pose, "Chest", multiply(conjugate(nextSpine), limited), 1);
  const excess = Math.abs(yaw) - PERSON_AIM_BUDGET.twist;
  const reach = excess > 0 ? 1 - moving * (1 - Math.min(1, PERSON_AIM_BUDGET.carry / excess)) : 1;
  // Keep the already aimed/recoiling barrel, translated with its shoulder, `reach` of the way from where the limited
  // chest carried it. Thus this does not silently clamp the target or erase an authored muzzle sweep. A supporting left
  // fist keeps its place by the gun likewise (a free one rides the chest); the support-hand pass then closes it on the gun.
  const carried = sub(frameOf(pose, "Clavicle.R").t, shoulder.t);
  grip(pose, "R", { at: add(gun.t, carried), q: gun.q, pole: sub(elbow.t, upper.t) }, reach);
  grip(pose, "L", { at: add(left.t, carried), q: left.q, pole: sub(leftElbow.t, leftUpper.t) }, reach * pose.curve[CURVE_SLOT.support]!);
}

const SUPPORT_TURN = fromEuler(PERSON_HOLD.supportTurn);
/** The left fist on a long gun's fore-grip, wherever the right fist carries it (`weight`: the pose's `support` curve). */
function supportHand(pose: Pose, weight: number): void {
  if (weight <= 0.001) return;
  let gun = frameOf(pose, "Socket.Hand.R");
  const chest = frameOf(pose, "Chest"), pole = rotate(chest.q, PERSON_HOLD.supportPole);
  for (let i = 0; i < 12; i++) {
    const target = add(gun.t, rotate(gun.q, PERSON_HOLD.support));
    grip(pose, "L", { at: target, q: multiply(gun.q, SUPPORT_TURN), pole }, weight);
    if (weight < 0.999 || i === 11) break;
    const miss = sub(frameOf(pose, "Socket.Hand.L").t, target);
    if (Math.hypot(...miss) < 0.001) break;
    // A limited torso can put the fore-grip just outside the support arm's reach. Bring the whole gun into the
    // common reach of both arms, rather than stretching a left arm or changing the barrel's target direction.
    const upper = frameOf(pose, "UpperArm.R"), elbow = frameOf(pose, "Forearm.R");
    grip(pose, "R", { at: add(gun.t, miss), q: gun.q, pole: sub(elbow.t, upper.t) }, 1);
    gun = frameOf(pose, "Socket.Hand.R");
  }
}

export const PERSON_IK: RigIk = { ankleHeight: ANKLE, footFrame, plantFeet, supportHand };

// ---- baking --------------------------------------------------------------------------------------------------------

/**
 * A foot at one moment: the ankle (the actor's frame), the sole's turn (Euler about the actor's axes: + pitch lifts the
 * heel), the Toe's bend, and how far outward of the sole the knee aims (radians; KNEE_OUT unless a clip says).
 */
export interface Step { at: Vec3; sole?: Euler; toe?: number; knee?: number }

/**
 * `def` with its legs keyed from foot paths (`feet`, which become the clip's `foot.L`/`foot.R` moves too, so the ground IK
 * plants what the keys show) and its arms from `arms` (any solve over the pose, on `armBones`), at `count` shares of it.
 */
export function bakePerson(def: ClipDef, { feet, arms, armBones = [], count = 24 }: {
  feet?: (side: Side, u: number) => Step;
  arms?: (pose: Pose, u: number) => void;
  armBones?: readonly string[];
  count?: number;
}): Clip {
  const baked = bakedClip(def.id);
  if (baked) return baked;
  const shares = Array.from({ length: def.loop ? count : count + 1 }, (_, i) => i / count);
  const legBones = feet ? SIDES.flatMap(s => [`Thigh.${s}`, `Shin.${s}`, `Foot.${s}`, `Toe.${s}`]) : [];
  const solvedBones = [...legBones, ...armBones];
  const moves: Record<string, Key3[]> = {};
  if (feet) for (const side of SIDES) moves[`foot.${side}`] = shares.map(u => [u, ...feet(side, u).at] as Key3);
  const unsolved: ClipDef = {
    ...def, moves: { ...def.moves, ...moves },
    bones: Object.fromEntries(Object.entries(def.bones ?? {}).filter(([name]) => !solvedBones.includes(name))),
  };
  const clip = compileClip(unsolved), pose = new Pose("PERSON"), mixer = new Mixer("PERSON");
  const keys: Record<string, QuatKey[]> = Object.fromEntries(solvedBones.map(name => [name, []]));
  for (const u of shares) {
    mixer.begin().add(clip, u * def.duration, 1).apply(pose.reset());
    if (feet) for (const side of SIDES) {
      const step = feet(side, u);
      solveLeg(pose, side, step.at, fromEuler(step.sole ?? [0, 0, 0]), 1, step.knee);
      blendInto(pose, `Toe.${side}`, fromEuler([step.toe ?? 0, 0, 0]), 1);
    }
    arms?.(pose, u);
    for (const name of solvedBones) {
      const o = pose.slot(name) * 4;
      keys[name]!.push([u, pose.rot[o]!, pose.rot[o + 1]!, pose.rot[o + 2]!, pose.rot[o + 3]!]);
    }
  }
  return defineClip({ ...unsolved, quats: { ...def.quats, ...keys } });
}
