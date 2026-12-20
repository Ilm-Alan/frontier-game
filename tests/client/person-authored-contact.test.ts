import { expect, test } from "bun:test";
import type { Clip } from "../../src/client/anim/clip";
import { CONTACT_STANCES } from "../../src/client/anim/person/contacts";
import { idle } from "../../src/client/anim/person/locomotion";
import { getUp } from "../../src/client/anim/person/reactions";
import { Mixer, Pose } from "../../src/client/anim/pose";
import { quat, vec3, type Vec3 } from "../../src/engine/math";
import { PERSON_COLLIDERS } from "../../src/shared/person";
import { gaitFrames, legClearance, segmentDistance, type Frame } from "../../tools/motion/gait-field";

interface Capsule { bone: string; a: Vec3; b: Vec3; r: number }
const point = (frame: Frame, p: Readonly<Vec3>): Vec3 => vec3.add(frame.t, quat.rotate(frame.q, p));
// Forearm/thigh/shin duplicates reserve room for gear searches, not anatomical contact. Both finger strips are anatomy.
const CONTACTS = PERSON_COLLIDERS.filter((c, i, all) =>
  !/^(Forearm|Thigh|Shin)\./.test(c.bone) || all.findIndex(other => other.bone === c.bone) === i);
const capsules = (frames: ReadonlyMap<string, Frame>): Capsule[] => CONTACTS.map(c => {
  const frame = frames.get(c.bone)!;
  return { bone: c.bone, a: point(frame, c.a), b: point(frame, c.b), r: c.r };
});
const gap = (a: Capsule, b: Capsule) => segmentDistance(a.a, a.b, b.a, b.b) - a.r - b.r;
const toward = (from: Vec3, to: Vec3, distance: number): Vec3 =>
  vec3.add(from, vec3.scale(vec3.normalize(vec3.sub(to, from)), distance));
/** Sample authored keys, not a runtime collision correction or an exhaustive frame simulation. */
function sample(clip: Clip, seconds: number, upper = false): Pose {
  const pose = new Pose("PERSON"), mixer = new Mixer("PERSON");
  mixer.begin().add(idle, seconds, 1).apply(pose);
  mixer.begin().add(clip, seconds, 1, upper ? clip.mask : null).apply(pose);
  return pose;
}

function clearWrists(pose: Pose, label: string): void {
  const contacts = capsules(gaitFrames(pose));
  for (const side of ["L", "R"]) {
    const forearm = contacts.find(c => c.bone === `Forearm.${side}`)!;
    const hand = contacts.find(c => c.bone === `Hand.${side}`)!;
    // The wrist's two endpoint spheres inherently overlap. Remove that immediate join from the proximal segment,
    // by the sum of the actual radii, not by allowing penetration throughout the arm or skipping the whole pair.
    const proximal = { ...forearm, b: toward(forearm.b, forearm.a, forearm.r + hand.r) };
    for (const distal of contacts.filter(c => c.bone === hand.bone || c.bone === `Fingers.${side}`))
      expect(gap(proximal, distal), `${label}: ${forearm.bone}/${distal.bone}`).toBeGreaterThanOrEqual(0);
  }
}

test("every contact's post keeps its fists clear of its own sleeves round the whole loop", () => {
  for (const [id, stance] of Object.entries(CONTACT_STANCES)) {
    const clip = stance.idle!;
    for (let t = 0; t < clip.duration; t += 0.25) clearWrists(sample(clip, t, true), `${id} over idle@${t}`);
  }
});

function clearGetUp(pose: Pose, label: string): void {
  const frames = gaitFrames(pose), contacts = capsules(frames);
  // Thigh/thigh rest contact is inherent in this rig. Every other cross-leg contact must separate.
  expect(legClearance(frames).gap, `${label}: opposite legs`).toBeGreaterThanOrEqual(0);
  for (const side of ["L", "R"]) {
    const thigh = contacts.find(c => c.bone === `Thigh.${side}`)!;
    const shin = contacts.find(c => c.bone === `Shin.${side}`)!;
    // Keep the real capsule radii and remove only the immediate knee join, on both sides of the joint.
    const join = thigh.r + shin.r;
    const proximal = { ...thigh, b: toward(thigh.b, thigh.a, join) };
    const distal = { ...shin, a: toward(shin.a, shin.b, join) };
    expect(gap(proximal, distal), `${label}: ${thigh.bone}/${shin.bone} beyond knee`).toBeGreaterThanOrEqual(0);
    for (const foot of contacts.filter(c => c.bone === `Foot.${side}` || c.bone === `Toe.${side}`))
      expect(gap(thigh, foot), `${label}: ${thigh.bone}/${foot.bone}`).toBeGreaterThanOrEqual(0);
  }
}

test("get-up lifts the pelvis before crossing the boots throughout the shipped rise", () => {
  // Exact .255 s witness, the neighbouring worst gap at .285 s and the later crouch: no dense runtime sweep.
  for (const t of [0, 0.1, 0.2, 0.255, 0.285, 0.3, 0.4, 0.5, 0.6, 0.72, 0.735, 0.795]) {
    const pose = sample(getUp, t);
    clearGetUp(pose, `get-up@${t}`);
  }
});
