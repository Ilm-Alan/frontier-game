import { expect, test } from "bun:test";
import { quat, vec3, type Quat, type Vec3 } from "../../src/engine/math";
import type { AssetDocument } from "../../build/core/mesh";
import { generateWeapons } from "../../build/weapons/kit/pack";
import { PERSON_SET } from "../../src/client/anim";
import { Animator, type AnimatorInput } from "../../src/client/anim/animator";
import { CURVES, type Clip } from "../../src/client/anim/clip";
import { PERSON_HOLD } from "../../src/client/anim/person/holds";
import { frameOf, PERSON_AIM_BUDGET, type Frame } from "../../src/client/anim/person/ik";
import { Mixer, Pose } from "../../src/client/anim/pose";
import { conjugate, fromEuler } from "../../src/client/anim/quat";
import { CONTENT } from "../../src/shared/content";
import { PERSON_COLLIDERS, PERSON_SIP } from "../../src/shared/person";
import { RUN_SPEED } from "../../src/shared/ground";
import { segmentDistance } from "../../tools/motion/gait-field";

const point = (frame: Frame, p: Readonly<Vec3>): Vec3 => vec3.add(frame.t, quat.rotate(frame.q, p));
/** The angle between two turns, radians. */
const apart = (a: Readonly<Quat>, b: Readonly<Quat>) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])));
const input = (extra: Partial<AnimatorInput> = {}): AnimatorInput => ({
  velocity: [0, 0], turn: 0, grounded: true, rise: 0, stance: "none", ready: false, charge: null, aim: null, brace: 1,
  at: [0, 0, 0], heading: 0, ...extra,
});
const anchor = (doc: AssetDocument, name: string) => doc.anchors!.find(a => a.extras.anchor === name)!.position as Vec3;
const DOCS = generateWeapons(), WEAPON = Object.fromEntries(Object.keys(CONTENT.weaponTypes).map((id, i) => [id, DOCS[i]!]));
const SMG = WEAPON.SMG!;
const AIMS = [[0, 0], [1.2, 0], [-1.2, 0], [0, 0.8], [0, -0.8], [1.2, 0.8], [1.2, -0.8], [-1.2, 0.8], [-1.2, -0.8], [0.6, -0.4]] as const;

/** An animator in `stance`, ready, aimed, moving at `speed` (m/s ahead), stepped `seconds` at 60 Hz; `each` sees every frame's pose. */
function play(stance: string, extra: Partial<AnimatorInput>, seconds: number, each?: (pose: Pose, t: number) => void, animator = new Animator(PERSON_SET)): Animator {
  const at: Vec3 = [0, 0, 0];
  for (let i = 1; i <= Math.round(seconds * 60); i++) {
    at[0] += (extra.velocity?.[0] ?? 0) / 60;
    at[2] += (extra.velocity?.[1] ?? 0) / 60;
    const pose = animator.update(1 / 60, input({ stance, ready: true, ...extra, at: [...at] }));
    each?.(pose, i / 60);
  }
  return animator;
}

/** How far the left fist's socket is from the weapon's `anchor:support`, and its turn off the hold's. */
function supportMiss(pose: Pose, weapon = SMG): { distance: number; turn: number } {
  const gun = frameOf(pose, "Socket.Hand.R"), left = frameOf(pose, "Socket.Hand.L");
  return {
    distance: vec3.distance(left.t, point(gun, anchor(weapon, "support"))),
    turn: apart(left.q, quat.multiply(gun.q, fromEuler(PERSON_HOLD.supportTurn))),
  };
}

test("every gun points where the aim does over yaw ±1.2 and pitch ±0.8", () => {
  for (const stance of ["PISTOL", "SMG", "ROCKET_LAUNCHER", "LIGHTNING_GUN"])
    for (const [yaw, pitch] of AIMS) {
      const { pose } = play(stance, { aim: { yaw, pitch } }, 1.5);
      const barrel = quat.rotate(frameOf(pose, "Socket.Hand.R").q, [0, 0, 1]);
      const wanted: Vec3 = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
      const off = Math.acos(Math.min(1, vec3.dot(barrel, wanted)));
      expect([stance, yaw, pitch, off < (yaw === 0 && pitch === 0 ? 0.05 : 0.1)]).toEqual([stance, yaw, pitch, true]);
    }
});

/** `clip` over its stance's aim at `seconds`, alone: the shot as the stance shows it. */
function overAim(aim: Clip, clip: Clip, seconds: number): Pose {
  const pose = new Pose("PERSON"), mixer = new Mixer("PERSON");
  mixer.begin().add(aim, 0, 1).apply(pose);
  mixer.additive(pose, clip, seconds, 1);
  return pose;
}

test("a shot kicks the gun at once and more than the helmet, and ends exactly on the aim it started from", () => {
  for (const stance of ["PISTOL", "SMG", "LIGHTNING_GUN"]) {
    const { aim, fire } = PERSON_SET.stances[stance]!;
    const rest = overAim(aim!, fire!.default!, 0), gunRest = frameOf(rest, "Socket.Hand.R").q, headRest = frameOf(rest, "Head").q;
    for (const clip of new Set(Object.values(fire!))) {
      let gunPeak = 0, headPeak = 0, firstMove = Infinity;
      for (let t = 0; t <= clip.duration + 1e-9; t += 1 / 120) {
        const pose = overAim(aim!, clip, t), gun = apart(frameOf(pose, "Socket.Hand.R").q, gunRest);
        gunPeak = Math.max(gunPeak, gun);
        headPeak = Math.max(headPeak, apart(frameOf(pose, "Head").q, headRest));
        if (gun > 0.03 && firstMove === Infinity) firstMove = t;
      }
      expect([clip.id, firstMove <= 0.07]).toEqual([clip.id, true]);
      expect([clip.id, headPeak < 0.7 * gunPeak]).toEqual([clip.id, true]);
      const start = overAim(aim!, clip, 0), end = overAim(aim!, clip, clip.duration);
      for (let i = 0; i < rest.rot.length; i++) {
        expect(Math.abs(start.rot[i]! - rest.rot[i]!)).toBeLessThan(1e-6);
        expect(Math.abs(end.rot[i]! - rest.rot[i]!)).toBeLessThan(1e-6);
      }
    }
  }
});

test("no fist or forearm passes through the body in any stance (ready ones aimed to the reach's ends standing and under way, the carry standing and running) or in any shot", () => {
  const torso = ["Hips", "Spine", "Chest", "Head"], through: string[] = [];
  const check = (pose: Pose, label: string) => {
    const capsules = PERSON_COLLIDERS.map(c => {
      const f = frameOf(pose, c.bone);
      return { bone: c.bone, a: point(f, c.a), b: point(f, c.b), r: c.r };
    });
    for (const limb of capsules.filter(c => /^(Forearm|Hand)\./.test(c.bone)))
      for (const body of capsules.filter(c => torso.includes(c.bone))) {
        const depth = limb.r + body.r - segmentDistance(limb.a, limb.b, body.a, body.b);
        if (depth >= 0.025) through.push(`${label}: ${limb.bone} ${depth.toFixed(3)} into ${body.bone}`);
      }
  };
  for (const stance of ["PISTOL", "SMG", "ROCKET_LAUNCHER", "LIGHTNING_GUN"]) {
    for (const state of [{}, { charge: { abilityId: "EXPLOSIVE_ROCKET", progress: 0.5 } }])
      for (const [yaw, pitch] of AIMS) check(play(stance, { ...state, aim: { yaw, pitch } }, 1).pose, `${stance} ${JSON.stringify(state)} ${yaw} ${pitch}`);
    for (const speed of [0, 1.5, RUN_SPEED]) play(stance, { ready: false, velocity: [0, speed] }, 1.5, (pose, t) => check(pose, `${stance} carry ${speed}@${t.toFixed(2)}`));
    // Under way the body keeps its facing, so a strafe's turned hips can leave the arms less room than standing.
    for (const velocity of [[0, RUN_SPEED], [RUN_SPEED, 0], [-RUN_SPEED, 0], [0, -RUN_SPEED]] as const) for (const yaw of [-1.2, -0.6, 0.6, 1.2])
      play(stance, { velocity, aim: { yaw, pitch: 0 } }, 1.5, (pose, t) => { if (t > 0.5) check(pose, `${stance} ${velocity} aimed ${yaw}@${t.toFixed(2)}`); });
    const { aim, fire } = PERSON_SET.stances[stance]!;
    for (const clip of new Set(Object.values(fire!))) for (let t = 0; t <= clip.duration; t += 1 / 30) check(overAim(aim!, clip, t), `${clip.id}@${t.toFixed(2)}`);
  }
  expect(through).toEqual([]);
});

/** Hip-relative swing/twist, the same frame used by the runtime budget and the gear clearance rules. */
function spineAngles(pose: Pose): { twist: number; bend: number } {
  const relative = quat.multiply(conjugate(frameOf(pose, "Hips").q), frameOf(pose, "Chest").q);
  const yaw = 2 * Math.atan2(relative[1], relative[3]);
  return {
    twist: Math.abs(Math.atan2(Math.sin(yaw), Math.cos(yaw))),
    bend: Math.acos(Math.max(-1, Math.min(1, quat.rotate(relative, [0, 1, 0])[1]))),
  };
}

test("under way the body keeps its facing whatever the aim, so the legs show the true travel, and the feet plant", () => {
  for (const yaw of [0, -1.2, 1.2]) {
    const animator = new Animator(PERSON_SET), previous: Partial<Record<"L" | "R", { at: Vec3; planted: boolean }>> = {};
    let contacts = 0, drift = 0, turned = 0;
    // Travel along +X is a strafe to the left; these targets are ahead and 69° to either side of the facing.
    for (let i = 1; i <= 360; i++) {
      const at: Vec3 = [RUN_SPEED * i / 120, 0, 0];
      const pose = animator.update(1 / 120, input({
        stance: "SMG", ready: true, velocity: [RUN_SPEED, 0], aim: { yaw, pitch: 0 }, at,
      }));
      const root = pose.root * 4;
      if (i > 60) turned = Math.max(turned, Math.abs(2 * Math.atan2(pose.rot[root + 1]!, pose.rot[root + 3]!)));
      for (const side of ["L", "R"] as const) {
        const world = vec3.add(frameOf(pose, `Foot.${side}`).t, at);
        const planted = pose.curve[CURVES.indexOf(`plant.${side}`)]! > 0.99
          && pose.curve[CURVES.indexOf(`support.${side}`)]! > 0.99;
        if (i > 180 && planted && previous[side]?.planted) {
          drift = Math.max(drift, vec3.distance(world, previous[side]!.at));
          contacts++;
        }
        previous[side] = { at: world, planted };
      }
    }
    expect(turned, `yaw ${yaw} body turn under way`).toBeLessThan(0.01);
    expect(contacts, `yaw ${yaw}`).toBeGreaterThan(12);
    expect(drift, `yaw ${yaw} planted ankle motion/frame`).toBeLessThan(0.01);
  }
  const animator = new Animator(PERSON_SET);
  let previousYaw = 0, largestStep = 0, previousHipsYaw = 0, largestHipsStep = 0;
  for (let i = 1; i <= 720; i++) {
    const t = i / 120, yaw = t < 1 ? -1.2 : t < 3 ? 1.2 : -1.2;
    const pose = animator.update(1 / 120, input({
      stance: "SMG", ready: true, velocity: [4.5, 6], aim: { yaw, pitch: 0 }, at: [4.5 * t, 0, 6 * t],
    }));
    const root = pose.root * 4, bodyYaw = 2 * Math.atan2(pose.rot[root + 1]!, pose.rot[root + 3]!);
    largestStep = Math.max(largestStep, Math.abs(Math.atan2(Math.sin(bodyYaw - previousYaw), Math.cos(bodyYaw - previousYaw))));
    previousYaw = bodyYaw;
    const hips = frameOf(pose, "Hips").q, hipsYaw = 2 * Math.atan2(hips[1], hips[3]);
    largestHipsStep = Math.max(largestHipsStep, Math.abs(Math.atan2(Math.sin(hipsYaw - previousHipsYaw), Math.cos(hipsYaw - previousHipsYaw))));
    previousHipsYaw = hipsYaw;
    expect(spineAngles(pose).twist).toBeLessThanOrEqual(PERSON_AIM_BUDGET.twist + 1e-5);
    if (i > 120) expect(supportMiss(pose).distance).toBeLessThan(0.01);
  }
  expect(largestStep, "even a discontinuous target reversal must not snap the visual body").toBeLessThan(0.08);
  expect(largestHipsStep, "the travel hips must also turn continuously, not jump at the torso limit").toBeLessThan(0.15);
});

test("the food flask meets the lower-right jaw, below the visor, through a run and strafe with or without a gun", () => {
  for (const stance of ["none", "PISTOL", "SMG"]) for (const velocity of [[0, 0], [0, RUN_SPEED], [RUN_SPEED, 0]] as const) {
    const extra = { velocity, aim: stance === "none" ? null : { yaw: 0.4, pitch: 0.2 } };
    const animator = play(stance, extra, 1);
    animator.play("sip");
    for (let frame = 1; frame <= 90; frame++) {
      const t = frame / 120, at: Vec3 = [velocity[0] * (1 + t), 0, velocity[1] * (1 + t)];
      const pose = animator.update(1 / 120, input({ stance, ready: true, ...extra, at }));
      if (t < 0.5 || t > 0.7) continue;
      const hand = frameOf(pose, "Socket.Hand.R"), head = frameOf(pose, "Head");
      expect(vec3.distance(point(hand, PERSON_SIP.spout), point(head, PERSON_SIP.jaw)), `${stance} ${velocity} @${t}`).toBeLessThan(0.025);
      // Held up to the jaw from below, never raised to the visor: the hand stays under the jaw as the head tips back.
      expect(quat.rotate(conjugate(head.q), vec3.sub(hand.t, head.t))[1], `${stance} ${velocity} @${t}`).toBeLessThan(PERSON_SIP.jaw[1]);
      expect(vec3.distance(hand.t, head.t)).toBeGreaterThan(0.18);
      expect(pose.curveOf("sip")).toBeGreaterThan(0.9);
    }
  }
});
