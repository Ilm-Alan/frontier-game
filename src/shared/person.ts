// The person: the player character's rig, sockets and the body's volume. The suit
// (build/person/suit) is rigged to this table, the client (src/client/anim/person) poses it, so both read this one file.
// RIGS.PERSON (rigs.ts) is PERSON_BONES.
//
// Conventions: metres, +y up, +z the character's front, +x the character's LEFT. Bones are in
// parent-first order and rest UNTURNED (identity rest rotations), so a clip's Euler about the model's axes is the bone's
// local rotation, an elbow or knee hinges about its local x, and the IK reads limb lengths straight off the offsets.
// The rest pose is the modelled pose: standing straight, arms hanging 12° out from the body with the palms to the
// thighs, legs 3° apart, feet flat on y = 0.
import type { RigBone } from "./rigs";

type V3 = [number, number, number];
const bone = (name: string, parent: string | null, position: V3): RigBone => ({ name, parent, position, rotation: [0, 0, 0, 1] });
const SIDES = ["L", "R"] as const;
export type Side = (typeof SIDES)[number];
/** Mirrors a left-side offset across x = 0 for the right. */
const side = (s: Side, [x, y, z]: V3): V3 => [s === "L" ? x : -x, y, z];
/** Degrees to radians. */
const deg = (d: number) => (d * Math.PI) / 180;

/** Gameplay heights the body is built to (src/shared/ground.ts HEIGHT 1.85 and PELVIS_HEIGHT 1.0 stand unchanged). */
export const PERSON_SIZE = {
  /** The Hips bone (PELVIS_HEIGHT). */
  pelvis: 1.0,
  /** An ankle's joint over the floor in the rest pose (the boot's sole and heel under it). */
  ankle: 0.09,
} as const;

const HEAD_RADIUS = 0.11;
/** Shared anatomical head, not a helmet-size limit. Geometry scales uniformly about this Head-local centre. */
export const PERSON_HEAD = {
  radius: HEAD_RADIUS,
  scale: HEAD_RADIUS / 0.15,
  centre: [0, 0.085, -0.005] as const,
} as const;

/**
 * Food flask contact: the spout in Socket.Hand.R space; `jaw`, in Head space, where it stops just off the helmet's
 * lower-right jaw, below the visor.
 */
export const PERSON_SIP = {
  spout: [0, 0.14, 0.035] as const,
  jaw: [-0.075, -0.04, 0.115] as const,
} as const;

/**
 * The deforming body: spine, head, arms with clavicles, gloved hands (the four fingers bending at the knuckles and again
 * at `Fingertips`, which no clip keys: it curls with the fingers, anim/person/locomotion.ts curlFingertips; the thumb),
 * legs with toes.
 */
const BODY: RigBone[] = [
  bone("Hips", null, [0, PERSON_SIZE.pelvis, 0]),
  bone("Spine", "Hips", [0, 0.1, -0.005]),
  bone("Chest", "Spine", [0, 0.17, -0.01]),
  bone("Neck", "Chest", [0, 0.235, 0]),
  bone("Head", "Neck", [0, 0.085, 0.015]),
  ...SIDES.flatMap(s => [
    bone(`Clavicle.${s}`, "Chest", side(s, [0.035, 0.175, 0.025])),
    bone(`UpperArm.${s}`, `Clavicle.${s}`, side(s, [0.155, 0.015, -0.03])),
    bone(`Forearm.${s}`, `UpperArm.${s}`, side(s, [0.058, -0.274, 0])),
    bone(`Hand.${s}`, `Forearm.${s}`, side(s, [0.03, -0.246, 0.018])),
    bone(`Fingers.${s}`, `Hand.${s}`, side(s, [0.006, -0.088, 0.012])),
    bone(`Fingertips.${s}`, `Fingers.${s}`, side(s, [0.002, -0.045, 0.002])),
    bone(`Thumb.${s}`, `Hand.${s}`, side(s, [-0.016, -0.028, 0.03])),
  ]),
  ...SIDES.flatMap(s => [
    bone(`Thigh.${s}`, "Hips", side(s, [0.098, -0.06, 0])),
    bone(`Shin.${s}`, `Thigh.${s}`, side(s, [0.012, -0.44, 0.012])),
    bone(`Foot.${s}`, `Shin.${s}`, side(s, [0.006, -0.41, -0.022])),
    bone(`Toe.${s}`, `Foot.${s}`, side(s, [0.004, -0.058, 0.13])),
  ]),
];

/**
 * Sockets: weightless bones things hang from. A held or worn item is authored with its mount
 * at its origin, its front along +z and its grip running down −y. The head socket rests in the model's axes; the hand
 * sockets rest turned Rx(+90°), so an item's +z runs out of the fist past the knuckles (the hand's −y) and its grip back
 * along −z: a pistol in the hanging hand points at the floor, and with the arm raised forward and the wrist straight it
 * points level ahead. The animator never keys a socket, so every animated bone still rests unturned.
 */
const GRIP: RigBone["rotation"] = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
const SOCKETS: RigBone[] = [
  ...SIDES.map(s => ({ ...bone(`Socket.Hand.${s}`, `Hand.${s}`, side(s, [-0.008, -0.075, 0.012])), rotation: GRIP })),
  bone("Socket.Head", "Head", [0, 0.23, 0]),
];

export const PERSON_BONES: readonly RigBone[] = [...BODY, ...SOCKETS];
/** Bones that carry no vertices: sockets. */
export const PERSON_SOCKETS: readonly string[] = SOCKETS.map(b => b.name);

/**
 * Construction reserves from the shipped/runtime motion union plus 5°, rounded outward; radians.
 * These are not animation limits.
 * - `arm`: the upper arm's raise from hanging, measured in the chest's frame.
 * - `clavicle`: a clavicle's turn from rest (a shrug, or the shoulder drawn forward or back).
 * - `spine`: the chest's bend from the hips' up and its twist about it (a run off the facing turns the hips 0.85 rad
 * into the travel and the chest back to the front).
 * - `neck`: the head in the chest's frame: its nod (chin down), its tip back, its tilt to either side and its twist.
 */
export const PERSON_RANGE = {
  arm: { raise: deg(107.21) },
  clavicle: deg(19.596),
  spine: { bend: deg(41.079), twist: deg(55) },
  neck: { nod: deg(47.473), tipBack: deg(44.703), tilt: deg(24.692), twist: deg(89.039) },
} as const;

/**
 * The body's volume: capsules (`a`–`b`, radius `r`) in their bone's frame, a centimetre or two proud of the suit:
 * what a body down lies on (anim/person/acting.ts).
 */
interface PersonCollider { bone: string; a: V3; b: V3; r: number }
export const PERSON_COLLIDERS: readonly PersonCollider[] = [
  { bone: "Hips", a: [0.05, -0.03, -0.01], b: [-0.05, -0.03, -0.01], r: 0.135 },
  ...([[-0.02, 0.12, 0.045], [0.045, 0.12, 0.045], [0.11, 0.125, 0.045]] as const).map(([y, r, x]): PersonCollider => ({ bone: "Spine", a: [x, y, 0], b: [-x, y, 0], r })),
  { bone: "Chest", a: [0.09, 0.08, 0.0], b: [-0.09, 0.08, 0.0], r: 0.145 },
  { bone: "Neck", a: [0, -0.04, 0], b: [0, 0.05, 0.005], r: 0.065 },
  { bone: "Head", a: [0, PERSON_HEAD.centre[1] - 0.01 * PERSON_HEAD.scale, PERSON_HEAD.centre[2]], b: [0, PERSON_HEAD.centre[1] + 0.01 * PERSON_HEAD.scale, PERSON_HEAD.centre[2]], r: PERSON_HEAD.radius },
  ...SIDES.flatMap((s): PersonCollider[] => [
    { bone: `Clavicle.${s}`, a: side(s, [0.04, 0.0, 0]), b: side(s, [0.16, 0.0, -0.02]), r: 0.07 },
    { bone: `UpperArm.${s}`, a: side(s, [0.005, -0.025, 0]), b: side(s, [0.058, -0.274, 0]), r: 0.075 },
    { bone: `Forearm.${s}`, a: [0, 0, 0], b: side(s, [0.03, -0.246, 0.018]), r: 0.07 },
    { bone: `Forearm.${s}`, a: side(s, [0.0126, -0.103, 0.0076]), b: side(s, [0.0186, -0.1525, 0.0112]), r: 0.097 },
    { bone: `Hand.${s}`, a: [0, -0.02, 0.004], b: side(s, [0.006, -0.11, 0.016]), r: 0.06 },
    { bone: `Thumb.${s}`, a: [0, 0, 0], b: side(s, [-0.012, -0.052, 0.023]), r: 0.03 },
    ...[0.02, -0.02].map((z): PersonCollider => ({ bone: `Fingers.${s}`, a: [0, -0.005, z], b: side(s, [0.004, -0.08, z + 0.004]), r: 0.038 })),
    { bone: `Thigh.${s}`, a: [0, 0, 0], b: side(s, [0.012, -0.44, 0.012]), r: 0.1 },
    { bone: `Thigh.${s}`, a: side(s, [0.002, -0.07, 0.012]), b: side(s, [0.008, -0.27, 0.018]), r: 0.128 },
    { bone: `Shin.${s}`, a: [0, 0, 0], b: side(s, [0.006, -0.41, -0.022]), r: 0.08 },
    { bone: `Shin.${s}`, a: side(s, [0.001, -0.09, -0.011]), b: side(s, [0.003, -0.23, -0.018]), r: 0.108 },
    { bone: `Foot.${s}`, a: side(s, [0, -0.025, -0.035]), b: side(s, [0.004, -0.03, 0.14]), r: 0.06 },
    { bone: `Toe.${s}`, a: side(s, [0.002, 0.03, 0]), b: side(s, [0.015, 0.03, 0.06]), r: 0.06 },
    { bone: `Foot.${s}`, a: side(s, [-0.045, -0.055, -0.075]), b: side(s, [0.03, -0.055, -0.075]), r: 0.035 },
  ]),
];

/** A bone's origin in the model at rest (the rig rests unturned, so the offsets add). */
export function personRestAt(name: string): V3 {
  let at: V3 = [0, 0, 0];
  for (let b = PERSON_BONES.find(candidate => candidate.name === name); b; b = PERSON_BONES.find(candidate => candidate.name === b!.parent))
    at = [at[0] + b.position[0], at[1] + b.position[1], at[2] + b.position[2]];
  return at;
}
/** Fixed floor-to-head-socket standing span for creation and previews; equipment never changes figure scale. */
export const PERSON_STANDING_HEIGHT = personRestAt("Socket.Head")[1];

/** The pack's id and root, and the root of the suit's far version (build/person/far.ts). */
export const PERSON_PACK = "person";
export const PERSON_ROOT = "person";
export const PERSON_FAR_ROOT = "person:far";
