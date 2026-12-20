// The person's ability actions (content/abilities.ts and the consumables in
// content/items/consumables.ts): what the body does as each lands. Weapon abilities are the stances' fire (the weapon model
// files, build/weapons/); these are the gestures that more than one weapon's abilities share (an ability names its gesture in
// `presentation.gesture`), and a weapon's own gestures are its model file's. A gesture is a combat poise: it plays with the
// weapon out (view/actors.ts), so these leave the stance its gun.
//
// Working an interactable (`interact`) is a stationary full-body loop with the feet planted. Everything else is an
// upper-body one-shot over whatever the legs are doing (a buff cast on the run must not stop the run): overclock,
// suit-tech use and the food sip.
// Redline's crouch-and-surge is additive, so the whole body tells it over the run. A one-shot owns the torso and its
// working hand; the other keeps its stance. Both consumable gestures free the left hand from a long gun's fore-grip.
import { PERSON_BONES, PERSON_SIP, personRestAt } from "../../../shared/person";
import { defineClip, deriveClip, type Frame } from "../clip";
import type { Pose } from "../pose";
import { add, conjugate, fromEuler, multiply, nlerpAt, rotate, scale, sub, type Quat, type Vec3 } from "../quat";
import { act, HOME, keyed, MAX_LAG, palm, plus, timeline, upperBody, type Beat } from "./acting";
import { GESTURE_STAND, upperShot } from "./kit";
import { smooth } from "./gait";
import { frameOf, grip } from "./ik";
import { fists } from "./locomotion";

const TAU = Math.PI * 2;
const stand = GESTURE_STAND;
/** Seconds into each gesture's clip that it tells: the overclock's fist driven down, the redline's surge as the rockets light, the palm slammed on the suit control and the flask meeting the jaw. */
export const MOMENT = { overclock: 0.27, redline: 0.33, use: 0.26, sip: 0.36 } as const;

// ---- the stationary channel ----------------------------------------------------------------------------------------

/** Seconds of the interact loop. */
export const INTERACT = { seconds: 2.4 } as const;
/**
 * Working a chest or interactable from interaction range: the feet settle, the left arm rests loose and the right
 * hand opens toward the object's real interaction point. The live solve below follows that point after the look
 * and body layers; a missing point leaves the hands relaxed instead of inventing an object to reach for.
 */
export const interact = (() => {
  const T = INTERACT.seconds;
  const body = (t: number): Frame => {
    const sway = Math.sin((TAU * t) / T);
    return plus(stand, {
      Hips: [0, -0.08, 0.01 * sway], Spine: [0.04, -0.06, 0], Chest: [0.05, 0.06, 0], Neck: [0.05, 0.09, 0], Head: [0.06, 0.07, 0],
      "Clavicle.R": [0, 0.06, 0], "Fingers.R": [0, 0, 0.18], "Thumb.R": [0.15, 0, 0.08],
      $root: [-0.012 + 0.004 * sway, -0.012, 0],
    });
  };
  return act({ id: "person/interact", rig: "PERSON", duration: T, loop: true, ...keyed(T, body, { loop: true }) },
    { feet: side => ({ ...HOME[side] }) });
})();

const shoulder = personRestAt("UpperArm.R"), elbow = personRestAt("Forearm.R"), wrist = personRestAt("Hand.R");
const wristReach = Math.hypot(...sub(elbow, shoulder)) + Math.hypot(...sub(wrist, elbow)) - 0.035;
const socket = PERSON_BONES.find(bone => bone.name === "Socket.Hand.R")!;
const palmOffset = rotate(conjugate(socket.rotation), socket.position);
// The palm faces the reach ray (socket +x), with the fingers upright. Account for the wrist behind that socket:
// |distance * ray - wristToSocket| = wristReach, not upper + lower + an incorrectly straightened hand.
const reach = palmOffset[0] + Math.sqrt(wristReach ** 2 - palmOffset[1] ** 2 - palmOffset[2] ** 2);
/**
 * The right palm toward an interaction point in the actor's frame, by the channel's fade weight. The target may be
 * metres away: no bone stretches, and a little elbow bend remains at full extension. Near, low or behind targets
 * stay in the shoulder's forward working cone rather than pulling the hand back through the wearer's own gear.
 * The left arm is never solved: it retains the clip's relaxed pose.
 */
export function solveInteract(pose: Pose, target: Readonly<Vec3>, weight: number): void {
  if (weight <= 0.001) return;
  const chest = frameOf(pose, "Chest"), origin = frameOf(pose, "UpperArm.R").t;
  const local = rotate(conjugate(chest.q), sub(target, origin));
  const yaw = Math.max(-0.9, Math.min(0.35, Math.atan2(local[0], local[2])));
  const pitch = Math.max(-0.65, Math.min(0.65, Math.atan2(local[1], Math.hypot(local[0], local[2]))));
  const direction = rotate(chest.q, [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)]);
  const distance = Math.max(reach * 0.85, Math.min(reach, Math.hypot(...local)));
  grip(pose, "R", {
    at: add(origin, scale(direction, distance)),
    q: palm("R", direction, rotate(chest.q, [0, 1, 0])),
    pole: rotate(chest.q, [-1, -0.5, -0.1]),
  }, weight);
}

// ---- the upper one-shots -------------------------------------------------------------------------------------------

const LENGTH = { overclock: 0.9, redline: 0.9 } as const;
/**
 * Opening the governor: the chest coils and the left fist cocks up by the shoulder, then drives down past the hip as the
 * chest comes up and open and the shoulders go back, held a beat, and eased off.
 */
export const overclock = upperShot("person/overclock", LENGTH.overclock, [
  [0, stand],
  [0.14, plus(stand, { Spine: [0.05, 0.04, 0], Chest: [0.1, 0.12, 0], Neck: [-0.06, -0.06, 0], Head: [-0.04, -0.05, 0], "Clavicle.L": [0, 0.05, 0.12],
    "UpperArm.L": [-0.55, 0, 0.55], "Forearm.L": [-2.0, 0, 0], ...fists(1.3) })],
  [MOMENT.overclock, plus(stand, { Spine: [-0.04, -0.03, 0], Chest: [-0.13, -0.08, 0], Neck: [0.06, 0.04, 0], Head: [-0.02, 0.03, 0], "Clavicle.L": [0, -0.08, -0.04], "Clavicle.R": [0, -0.05, 0.03],
    "UpperArm.L": [0.25, 0, 0.32], "Forearm.L": [-0.5, 0, 0], ...fists(1.3) })],
  [0.5, plus(stand, { Spine: [-0.03, -0.02, 0], Chest: [-0.1, -0.06, 0], Neck: [0.05, 0.03, 0], "Clavicle.L": [0, -0.06, -0.03], "Clavicle.R": [0, -0.04, 0.02],
    "UpperArm.L": [0.2, 0, 0.3], "Forearm.L": [-0.55, 0, 0], ...fists(1.3) })],
  [LENGTH.overclock - MAX_LAG, stand, "hold"],
]);

/**
 * Pushing the suit past its rating, as a full-body tell over whatever the body is doing (additive, so the run runs on
 * under it): the body drops into a crouch with the shoulders hunched and the chest crunched over, then surges up as the
 * rockets light, the chest thrown up and back, the shoulders and both arms swept back, the head up, and eases out.
 */
export const redline = (() => {
  const zero: Frame = {
    $root: [0, 0, 0], Hips: [0, 0, 0], Spine: [0, 0, 0], Chest: [0, 0, 0], Neck: [0, 0, 0], Head: [0, 0, 0], "Clavicle.L": [0, 0, 0], "Clavicle.R": [0, 0, 0],
    "UpperArm.L": [0, 0, 0], "UpperArm.R": [0, 0, 0], "Forearm.L": [0, 0, 0], "Forearm.R": [0, 0, 0],
  };
  const beats: Beat[] = [
    [0, zero],
    // The crouch: down on the knees, bowed over from the hips (the chest folding little over the spine, where the
    // breastplate's foot meets the lames), the shoulders hunched, the arms hanging forward clear of the belt.
    [0.17, { $root: [0, -0.11, -0.02], Hips: [0.22, 0, 0], Spine: [0.16, 0, 0], Chest: [0.14, 0, 0], Neck: [-0.16, 0, 0], Head: [-0.09, 0, 0],
      "Clavicle.L": [0, -0.08, -0.12], "Clavicle.R": [0, 0.08, 0.12], "UpperArm.L": [-0.2, 0, 0.16], "UpperArm.R": [-0.2, 0, -0.16], "Forearm.L": [-0.3, 0, 0], "Forearm.R": [-0.3, 0, 0] }],
    // The surge (MOMENT): up and open, the arms and shoulders thrown back.
    [MOMENT.redline, { $root: [0, 0.025, 0.04], Hips: [-0.08, 0, 0], Spine: [-0.1, 0, 0], Chest: [-0.3, 0, 0], Neck: [0.14, 0, 0], Head: [0.06, 0, 0],
      "Clavicle.L": [0, 0.16, 0.12], "Clavicle.R": [0, -0.16, -0.12], "UpperArm.L": [0.4, 0, 0.3], "UpperArm.R": [0.4, 0, -0.3], "Forearm.L": [-0.2, 0, 0], "Forearm.R": [-0.2, 0, 0] }],
    [0.55, { $root: [0, 0, 0.01], Chest: [-0.08, 0, 0], Neck: [0.04, 0, 0], "Clavicle.L": [0, 0.04, 0.03], "Clavicle.R": [0, -0.04, -0.03], "UpperArm.L": [0.05, 0, 0.06], "UpperArm.R": [0.05, 0, -0.06] }],
    [LENGTH.redline - MAX_LAG, zero, "hold"],
  ];
  return defineClip({ id: "person/redline", rig: "PERSON", duration: LENGTH.redline, additive: true, ...keyed(LENGTH.redline, timeline(beats)) });
})();

/** The suit control a Jolt or Tonic is slammed home on: the palm's place on the chest plate, in the Chest's frame. */
const CONTROL: Vec3 = [0.27, 0.05, 0.25];
/**
 * A Jolt or Tonic slammed home, shared by both: the open left hand is drawn up before the collar, the elbow down at the
 * side and the chest coiled a little away; the palm slams flat on the chest plate's control as the chest turns into
 * it, the dose kicks the chest up and the shoulders back with the palm still on, and the hand comes back down before the
 * chest to the stance's grip. The helmet keeps on the fight.
 */
export const use = (() => {
  const seconds = 0.75, flat: Quat = [0, 0, 0, 1];
  /** The left hand open and flat. */
  const open = { "Fingers.L": [0, 0, 0.5], "Thumb.L": [-0.25, 0, 0.15] } satisfies Frame;
  // From and back to a hand ready before the chest, which a fore-grip or an empty side reaches in the layer's fade,
  // never by way of the hip.
  const ready = { at: [0.24, 1.16, 0.3], facing: [-0.6, 0, -0.8], fingers: [0, 1, 0], pole: [1, -0.6, -0.1] } satisfies Frame;
  const reach = timeline([
    [0, ready],
    // Drawn back up in front of the left shoulder, the forearm near upright and the elbow down at the side.
    [0.15, { at: [0.27, 1.48, 0.22], facing: [-0.25, -0.55, -0.8], fingers: [-0.1, 0.8, -0.5], pole: [1, -0.7, -0.2] }, "hold"],
    [0.18, { at: [0.27, 1.48, 0.23], facing: [-0.25, -0.55, -0.8], fingers: [-0.1, 0.8, -0.5], pole: [1, -0.7, -0.2] }],
    [MOMENT.use, { at: [0.24, 1.33, 0.27], facing: [0, 0, -1], fingers: [-0.3, 1, 0], pole: [1, -0.5, -0.15] }, "hold"],
    [0.5, { at: [0.24, 1.33, 0.27], facing: [0, 0, -1], fingers: [-0.3, 1, 0], pole: [1, -0.5, -0.15] }, "hold"],
    [0.6, ready, "hold"],
  ], { overlap: 0 });
  return upperShot("person/use", seconds, [
    [0, stand],
    // Drawn back: the chest coils a little away, the hand open.
    [0.15, plus(stand, { Spine: [-0.02, 0.04, 0], Chest: [-0.05, 0.12, 0.02], Neck: [0.02, -0.06, 0], Head: [0, -0.05, 0],
      "Clavicle.L": [0, 0.03, 0.05], ...open })],
    // The slam: the chest turns into the palm, hunched over it.
    [MOMENT.use, plus(stand, { Spine: [0.05, -0.05, 0], Chest: [0.11, -0.15, -0.03], Neck: [-0.04, 0.08, 0], Head: [-0.03, 0.07, 0],
      "Clavicle.L": [0, -0.07, -0.06], "Clavicle.R": [0, -0.03, 0], ...open })],
    // The dose kicks in: the chest jolts up and open, the shoulders back.
    [0.34, plus(stand, { Spine: [-0.05, -0.02, 0], Chest: [-0.22, -0.05, 0], Neck: [0.1, 0.02, 0], Head: [0.06, 0.02, 0],
      "Clavicle.L": [0, 0.14, 0.11], "Clavicle.R": [0, -0.14, -0.11], ...open })],
    [0.48, plus(stand, { Chest: [-0.08, -0.03, 0], Neck: [0.04, 0.01, 0], "Clavicle.L": [0, 0.05, 0.04], "Clavicle.R": [0, -0.05, -0.04], ...open })],
    [seconds - MAX_LAG, stand, "hold"],
  ], (pose, t) => {
    const { at, facing, fingers, pole } = reach(t);
    // On the plate the palm rides the chest, so the jolt carries it.
    const chest = frameOf(pose, "Chest"), contact = smooth((t - 0.21) / (MOMENT.use - 0.21)) * (1 - smooth((t - 0.5) / 0.08));
    const plate = add(chest.t, rotate(chest.q, CONTROL));
    const q = palm("L", facing!, fingers!), onPlate = palm("L", rotate(chest.q, [0, 0, -1]), rotate(chest.q, [-0.3, 1, 0]));
    for (let k = 0; k < 4; k++) flat[k] = q[k]!;
    nlerpAt(flat, 0, onPlate, 0, contact);
    const weight = smooth(t / 0.04);
    grip(pose, "L", { at: add(at!, scale(sub(plate, at!), contact)), q: flat, pole: pole! }, weight);
  });
})();

/**
 * Food and drink share a right-hand swig: the flask comes up in front of the chest to the helmet's lower-right jaw
 * (never the visor), the elbow out at chest height; the head and chest tip back for two gulps, the flask tipping up
 * with them, then it comes back down before the chest to the stance's grip and the body comes forward again.
 */
export const sip = (() => {
  const seconds = 1.05, rotation: Quat = [0, 0, 0, 1];
  const free = fromEuler([-0.1, 0, -0.2]);
  // From and back to the hand ready before the chest, where a weapon's grip or an empty side reaches in the layer's fade.
  const ready = { at: [-0.24, 1.14, 0.3], pole: [-1, -0.4, 0.1] } satisfies Frame;
  const path = timeline([
    [0, ready],
    [0.24, { at: [-0.28, 1.32, 0.34], pole: [-1, -0.3, 0.1] }],
    [MOMENT.sip, { at: [-0.2, 1.42, 0.16], pole: [-1, -0.05, 0.1] }, "hold"],
    [0.8, { at: [-0.2, 1.42, 0.16], pole: [-1, -0.05, 0.1] }, "hold"],
    [0.92, ready, "hold"],
  ], { overlap: 0 });
  const back = (nod: number) => plus(stand, { Spine: [-0.06, 0.05, 0], Chest: [-0.19, 0.12, 0.02], Neck: [-0.16 - nod, -0.06, 0], Head: [-0.18 - nod * 0.6, -0.05, 0],
    "Clavicle.R": [0, 0.08, 0.06], ...fists(0.95) });
  // The keyed clip is a clip of its own, under another id: the sip curve is added to its def.
  const authored = () => upperShot("person/sip-keyed", seconds, [
    [0, stand],
    // Coming up: the chest dips over the flask, the right shoulder down.
    [0.12, plus(stand, { Spine: [0.04, 0.03, 0], Chest: [0.07, 0.06, 0.01], Neck: [-0.03, -0.03, 0], Head: [-0.02, -0.03, 0],
      "Clavicle.R": [0, -0.04, -0.03], ...fists(0.95) })],
    // At the jaw and tipped back, then two gulps, the head nodding back with each.
    [MOMENT.sip, plus(stand, { Spine: [-0.05, 0.05, 0], Chest: [-0.15, 0.12, 0.02], Neck: [-0.12, -0.06, 0], Head: [-0.14, -0.05, 0],
      "Clavicle.R": [0, 0.08, 0.06], ...fists(0.95) })],
    [0.5, back(0.06)],
    [0.58, back(0)],
    [0.66, back(0.06)],
    [0.76, back(0), "hold"],
    // Down and forward again, a little past and back.
    [0.86, plus(stand, { Spine: [0.03, 0, 0], Chest: [0.07, 0.02, 0], Neck: [0.03, 0, 0], Head: [0.02, 0, 0], "Clavicle.R": [0, -0.03, -0.02], ...fists(0.95) })],
    [seconds - MAX_LAG, stand, "hold"],
  ], (pose, t) => {
    const head = frameOf(pose, "Head"), contact = smooth((t - 0.26) / (MOMENT.sip - 0.26)) * (1 - smooth((t - 0.8) / 0.1));
    // The flask tips up as the head goes back, bottom up for the gulps.
    const tip = 0.25 * smooth((t - MOMENT.sip) / 0.2) * (1 - smooth((t - 0.76) / 0.08));
    const q = multiply(head.q, fromEuler([-0.55 - tip, 0, -0.55]));
    const jaw = add(head.t, rotate(head.q, PERSON_SIP.jaw)), goal = sub(jaw, rotate(q, PERSON_SIP.spout));
    for (let k = 0; k < 4; k++) rotation[k] = free[k]!;
    nlerpAt(rotation, 0, q, 0, contact);
    const { at, pole } = path(t);
    const weight = smooth(t / 0.04);
    grip(pose, "R", { at: add(at!, scale(sub(goal, at!), contact)), q: rotation, pole: pole! }, weight);
  }, "R", true);
  return upperBody(deriveClip("person/sip", () => {
    const { def } = authored();
    return { ...def, id: "person/sip", curves: { ...def.curves,
      sip: [[0, 0], [0.02 / seconds, 0], [0.08 / seconds, 1], [0.9 / seconds, 1], [0.96 / seconds, 0], [1, 0]],
    } };
  }));
})();
