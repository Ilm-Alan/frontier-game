// Offline FK-only clearance measurement: bun tools/motion/gait-field.ts (626,688 mixed poses).
// The rule tests use the same geometry and a small deterministic sample, not this dense scan.
import { quat, vec3, type Quat, type Vec3 } from "../../src/engine/math";
import { GAIT_FIELD } from "../../src/client/anim/person/directions";
import { Mixer, Pose } from "../../src/client/anim/pose";
import { PERSON_COLLIDERS } from "../../src/shared/person";
import { RIGS } from "../../src/shared/rigs";

export interface Frame { q: Quat; t: Vec3 }
const point = (frame: Frame, p: Readonly<Vec3>): Vec3 => vec3.add(frame.t, quat.rotate(frame.q, p));
const quatOf = (pose: Pose, slot: number): Quat => [pose.rot[slot * 4]!, pose.rot[slot * 4 + 1]!, pose.rot[slot * 4 + 2]!, pose.rot[slot * 4 + 3]!];
/** Forward kinematics on RIGS.PERSON as the model is drawn, without runtime IK. */
export function gaitFrames(pose: Pose): Map<string, Frame> {
  const frames = new Map<string, Frame>();
  const model: Frame = { q: quatOf(pose, pose.root), t: [pose.move[0]!, pose.move[1]!, pose.move[2]!] };
  for (const bone of RIGS.PERSON.bones) {
    const parent = bone.parent ? frames.get(bone.parent)! : model;
    frames.set(bone.name, { q: quat.multiply(quat.multiply(parent.q, bone.rotation), quatOf(pose, pose.slot(bone.name))), t: point(parent, bone.position) });
  }
  return frames;
}

/** The closest distance between segments p1–q1 and p2–q2. */
export function segmentDistance(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): number {
  const d1 = vec3.sub(q1, p1), d2 = vec3.sub(q2, p2), r = vec3.sub(p1, p2);
  const a = vec3.dot(d1, d1), e = vec3.dot(d2, d2), f = vec3.dot(d2, r), c = vec3.dot(d1, r), b = vec3.dot(d1, d2), den = a * e - b * b;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  let s = den > 1e-9 ? clamp((b * f - c * e) / den) : 0, t = (b * s + f) / e;
  if (t < 0) { t = 0; s = clamp(-c / a); } else if (t > 1) { t = 1; s = clamp((b - c) / a); }
  return vec3.distance(vec3.add(p1, vec3.scale(d1, s)), vec3.add(p2, vec3.scale(d2, t)));
}

// The first capsule on a bone is its anatomical contact volume; the later ones are inflated gear-search reserves.
const LEG_CONTACTS = PERSON_COLLIDERS.filter((c, i, all) =>
  /^(Thigh|Shin|Foot|Toe)\./.test(c.bone) && all.findIndex(other => other.bone === c.bone) === i);
export function legClearance(frames: ReadonlyMap<string, Frame>): { gap: number; thighs: number; pair: string } {
  const contacts = LEG_CONTACTS.map(c => {
    const frame = frames.get(c.bone)!;
    return { bone: c.bone, a: point(frame, c.a), b: point(frame, c.b), r: c.r };
  });
  let gap = Infinity, thighs = Infinity, pair = "";
  for (const l of contacts.filter(c => c.bone.endsWith(".L"))) for (const r of contacts.filter(c => c.bone.endsWith(".R"))) {
    const distance = segmentDistance(l.a, l.b, r.a, r.b) - l.r - r.r;
    if (l.bone.startsWith("Thigh") && r.bone.startsWith("Thigh")) thighs = Math.min(thighs, distance);
    else if (distance < gap) { gap = distance; pair = `${l.bone}/${r.bone}`; }
  }
  return { gap, thighs, pair };
}

interface Samples { phases: readonly number[]; paces: readonly number[]; shares: readonly number[] }
/** Every neighbour is checked; callers choose sampling density, not different collision rules. */
export function measureGaitField(samples: Samples = {
  phases: Array.from({ length: 256 }, (_, i) => i / 256),
  paces: Array.from({ length: 9 }, (_, i) => i / 8),
  shares: Array.from({ length: 17 }, (_, i) => i / 16),
}) {
  const mixer = new Mixer("PERSON"), pose = new Pose("PERSON");
  let gap = Infinity, thighs = Infinity, witness = "", poses = 0;
  for (let d = 0; d < GAIT_FIELD.length; d++) for (const s of samples.paces)
    for (const u of samples.phases) for (const t of samples.shares) {
      const a = GAIT_FIELD[d]!, b = GAIT_FIELD[(d + 1) % GAIT_FIELD.length]!;
      mixer.begin();
      for (let k = 0; k < 2; k++) {
        mixer.add(a[k]!, a[k]!.duration * u, (1 - t) * (k === 0 ? 1 - s : s));
        mixer.add(b[k]!, b[k]!.duration * u, t * (k === 0 ? 1 - s : s));
      }
      mixer.apply(pose);
      const next = legClearance(gaitFrames(pose));
      if (next.gap < gap) { gap = next.gap; witness = `${d}→${(d + 1) % GAIT_FIELD.length}, phase ${u}, blend ${t}, pace ${s}: ${next.pair}`; }
      thighs = Math.min(thighs, next.thighs);
      poses++;
    }
  return { poses, gap, thighs, witness };
}

if (import.meta.main) {
  const result = measureGaitField();
  console.log(JSON.stringify(result, null, 2));
  if (result.gap <= 0.005 || result.thighs <= -0.02) process.exitCode = 1;
}
