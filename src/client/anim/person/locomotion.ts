import { bakedClip, curve, defineClip, loop, rigSlots, type Clip, type Frame, type Key1 } from "../clip";
import type { Pose } from "../pose";
import type { Euler, Vec3 } from "../quat";
import { hermite, smooth, stride, type Footing, type Stride } from "./gait";
import { ANKLE, bakePerson, SIDES, type Side } from "./ik";
import { RUN_SPEED, WALK_SPEED } from "../../../shared/ground";

const TAU = Math.PI * 2;
/** A cosine of share u peaking at `at`, `k` times a cycle. */
const wave = (u: number, at: number, k = 1) => Math.cos(TAU * k * (u - at));
/** `frame` with each named bone turned further by `delta`. */
export function plus(frame: Frame, delta: Readonly<Record<string, Euler>>): Frame {
  return { ...frame, ...Object.fromEntries(Object.entries(delta).map(([name, d]) => {
    const p = frame[name] ?? [0, 0, 0];
    return [name, [p[0] + d[0], p[1] + d[1], p[2] + d[2]] as Vec3];
  })) };
}

/** Loose fists (`curl` of the fingers, radians): the fingers rolled toward the palm, the thumb tucked across them. */
export const fists = (curl: number): Frame => ({
  "Fingers.L": [0, 0, -curl], "Thumb.L": [curl * 0.55, 0, -curl * 0.35],
  "Fingers.R": [0, 0, curl], "Thumb.R": [curl * 0.55, 0, curl * 0.35],
});

/**
 * The fingers' second joint follows the first: no clip keys `Fingertips`, so each posed frame turns it `share` of the
 * fingers' curl toward the palm (about the hand's z, as `fists` curls them), at most `max`, never back past straight.
 * A fist's fingers so wrap what it grips instead of standing off it as one block.
 */
const FINGERTIPS = { share: 1.9, max: 1.75 } as const;
const TIP_SLOTS = SIDES.map(side => {
  const slots = rigSlots("PERSON");
  return { fingers: slots.get(`Fingers.${side}`)! * 4, tips: slots.get(`Fingertips.${side}`)! * 4, toPalm: side === "L" ? -1 : 1 };
});
/** Sets a person pose's fingertips from its fingers (FINGERTIPS); call on every pose before it is drawn. */
export function curlFingertips(pose: Pose): void {
  if (pose.rig !== "PERSON") return;
  const r = pose.rot;
  for (const { fingers, tips, toPalm } of TIP_SLOTS) {
    const hemisphere = r[fingers + 3]! < 0 ? -1 : 1;
    const curl = toPalm * 2 * Math.atan2(r[fingers + 2]! * hemisphere, r[fingers + 3]! * hemisphere);
    const half = toPalm * Math.min(FINGERTIPS.max, Math.max(0, curl * FINGERTIPS.share)) / 2;
    r[tips] = 0; r[tips + 1] = 0; r[tips + 2] = Math.sin(half); r[tips + 3] = Math.cos(half);
  }
}

// ---- standing ------------------------------------------------------------------------------------------------------

/**
 * The person's stance: feet planted wide (the ankles 0.36 m apart, toes out 11°) so daylight shows between the knees and
 * the boots from the camera behind; the weight on the right leg, its hip hitched up and the left knee easy, the chest
 * up and the shoulders tilted against the hips, the arms held off the body (daylight between them and the torso, room
 * for the gear) with the elbows eased and the loose fists a little ahead of the thighs.
 */
export const STAND: Frame = {
  Hips: [0.02, -0.07, -0.045], Spine: [-0.02, 0.025, 0.028], Chest: [-0.045, 0.03, 0.022], Neck: [0.03, 0.005, -0.004], Head: [-0.005, 0.01, 0],
  "Clavicle.L": [0, 0, 0], "Clavicle.R": [0, 0, 0],
  "UpperArm.L": [-0.06, 0, 0.2], "Forearm.L": [-0.26, 0, 0], "Hand.L": [-0.05, 0.1, -0.08],
  "UpperArm.R": [-0.05, 0, -0.19], "Forearm.R": [-0.29, 0, 0], "Hand.R": [-0.05, -0.1, 0.08],
  ...fists(0.6),
  $root: [-0.034, -0.012, 0],
};
/** Each sole's toe-out in the stance (radians). */
const TOE_OUT = 0.19;
/** The feet of the stance: wide, the left a little ahead, the right under the weight. */
export const STANCE: Record<Side, Footing> = {
  L: { at: [0.18, ANKLE, 0.07], sole: [0, TOE_OUT, 0], toe: 0, support: 1 },
  R: { at: [-0.18, ANKLE, -0.035], sole: [0, -TOE_OUT, 0], toe: 0, support: 1 },
};
/** Both feet bear weight throughout: a standing clip's plant and support curves, so the ground IK holds its feet. */
export const GROUNDED = { "plant.L": [[0, 1]], "plant.R": [[0, 1]], "support.L": [[0, 1]], "support.R": [[0, 1]] } as const satisfies Record<string, Key1[]>;

/** Seconds of the idle: three looks and their holds, and the breath (`breathe`) under it four times. */
const IDLE = 12;
/**
 * The idle: the stance alive. A slow look right and back, then left and back, the head leading and the chest coming
 * after it; the weight easing on the standing hip; the fists loosening and closing. Its beats wrap whole.
 */
export const idle = bakePerson({
  id: "person/idle", rig: "PERSON", duration: IDLE, loop: true,
  ...loop(48, u => {
    // The look: [share, yaw (+ left), pitch (+ up)], eased between holds.
    const look = [[0, 0, 0], [0.1, 0, 0], [0.19, -0.44, -0.04], [0.33, -0.4, -0.03], [0.43, 0, 0.02], [0.53, 0, 0.02],
      [0.62, 0.38, 0.05], [0.76, 0.42, 0.04], [0.86, 0, 0], [1, 0, 0]] as const;
    const at = (lag: number) => {
      const t = ((u - lag) % 1 + 1) % 1;
      for (let i = 1; i < look.length; i++) if (t <= look[i]![0]) {
        const [t0, y0, p0] = look[i - 1]!, [t1, y1, p1] = look[i]!, s = smooth((t - t0) / (t1 - t0));
        return [y0 + (y1 - y0) * s, p0 + (p1 - p0) * s];
      }
      return [0, 0];
    };
    const [yaw, pitch] = at(0), [chestYaw] = at(0.035), [spineYaw] = at(0.06);
    const sway = Math.sin(TAU * u * 2), ease = Math.sin(TAU * u * 3 + 0.8);
    const turned = 0.08 * spineYaw! + 0.2 * chestYaw!;
    return plus(STAND, {
      Hips: [0, 0.03 * spineYaw!, -0.012 * sway], Spine: [0, 0.08 * spineYaw!, 0.008 * sway], Chest: [0, 0.2 * chestYaw!, 0.004 * sway],
      Neck: [-0.4 * pitch!, 0.35 * (yaw! - turned), 0], Head: [-0.6 * pitch!, 0.65 * (yaw! - turned), -0.04 * yaw!],
      "UpperArm.L": [0.015 * ease, 0, 0], "UpperArm.R": [-0.012 * ease, 0, 0],
      "Fingers.L": [0, 0, 0.08 * ease], "Fingers.R": [0, 0, 0.06 * Math.sin(TAU * u * 2 + 2)],
      $root: [-0.006 * sway, 0, 0],
    });
  }),
  curves: GROUNDED,
}, { feet: side => STANCE[side], count: 8 });

/** Breathing under everything: the chest lifts and the collarbones rise on a quick breath in, the head holding level. */
export const breathe = defineClip({
  id: "person/breathe", rig: "PERSON", duration: 4, loop: true, additive: true,
  ...loop(12, u => {
    // In over the first 40 %, out over the rest.
    const b = u < 0.4 ? smooth(u / 0.4) : 1 - smooth((u - 0.4) / 0.6);
    return {
      Spine: [-0.008 * b, 0, 0], Chest: [-0.022 * b, 0, 0], Neck: [0.018 * b, 0, 0], Head: [0.012 * b, 0, 0],
      "Clavicle.L": [0, 0, 0.03 * b], "Clavicle.R": [0, 0, -0.03 * b],
      "UpperArm.L": [0, 0, -0.025 * b], "UpperArm.R": [0, 0, 0.025 * b],
    };
  }),
});

// ---- the cycles ----------------------------------------------------------------------------------------------------

/**
 * The walk: WALK_SPEED (src/shared/ground.ts), a brisk 3 steps a second of 0.83 m, heel to toe, the chest easy over
 * it. Each foot is down for 0.53 of the cycle (double support at each landing), the heel striking 31 cm ahead of the
 * hips and the ankle leaving 26 cm behind them before the roll off the ball. Longer steps would need a deeper vault
 * over each support leg (the pelvis drops to let the spread legs reach), and that reads as a bounce. Played slower
 * (a crowd's stroll, 0.55–0.9 of the pace) the same cycle plants the same way.
 */
export const WALK = stride({
  speed: WALK_SPEED, duration: 0.66, width: 0.1, toeOut: 0.1,
  reach: 0.31, strike: -0.3, heel: 0.083, lift: -0.257, roll: 0.11, push: 1,
  swing: [[0.3, -0.257, 0.2, 0.3], [0.6, 0.073, 0.17, 0], [0.85, 0.31, 0.08, -0.2]], catch: 1,
});
/**
 * The sprint: RUN_SPEED (src/shared/world.ts) at 3.2 steps a second, each foot down for about 0.11 s, so the
 * body flies for well over half of every step. The leg is a strut: it lands under the knee with the shin near
 * vertical (21° of bend), gives to 40° as the weight comes over it, then drives the body up and on, the heel peeling
 * early so the leg straightens to 12° behind with the sole pitched up off the ball. The heel snaps up tight under
 * the seat, the knee drives up level with the hip (the thigh 73° up) and holds there folded, then the shin whips out
 * and claws back, still coming down (`drop`) as it lands at 0.75 of the ground's speed, so the knee bends through the
 * landing instead of locking into it: it never straightens past 12° or snaps through in a frame. The feet land 8.5 cm
 * either side of the centre line, inside the hip joints (9.8 cm), with the knees tracking straight over them.
 */
export const RUN = stride({
  speed: RUN_SPEED, duration: 0.625, width: 0.085, toeOut: 0.05,
  reach: 0.2, strike: 0, heel: 0, lift: -0.15, roll: 0.045, push: 0.85,
  swing: [[0.1, -0.4, 0.34, 1.25], [0.2, -0.31, 0.47, 1.35], [0.33, -0.2, 0.53, 1.25], [0.47, -0.02, 0.54, 1.05], [0.6, 0.14, 0.49, 0.75],
    [0.75, 0.19, 0.4, 0.45], [0.88, 0.36, 0.22, 0.1]],
  catch: 0.75, drop: 0.8,
});

/**
 * The walk's body over the cycle (the left foot lands at u = 0): the pelvis riding 5 cm low so the strides reach the
 * floor, vaulting 4.8 cm over each support leg (highest at mid-stance, lowest as the weight passes to the other foot,
 * the knee easing to about 20° there), the chest up. The arms swing ±0.42 rad from the shoulder against the legs,
 * the elbows 0.45–0.7 rad, the fists passing 0.1 m either side of the hip.
 */
export function walkBody(u: number): Frame {
  const hipsYaw = -0.075 * wave(u, 0.02), chestYaw = 0.05 * wave(u, 0.06), roll = 0.04 * wave(u, 0.27);
  const a = wave(u, 0.08), chestPitch = -0.03 - 0.008 * wave(u, 0.27, 2), lean = 0.01 + chestPitch;
  return {
    Hips: [0.01, hipsYaw, roll], Spine: [0, 0.45 * (chestYaw - hipsYaw), -0.5 * roll], Chest: [chestPitch, 0.55 * (chestYaw - hipsYaw), -0.4 * roll],
    Neck: [-0.5 * lean, -0.6 * chestYaw, 0], Head: [-0.5 * lean, -0.4 * chestYaw, -0.1 * roll],
    "Clavicle.L": [0, 0.03 * a, 0], "Clavicle.R": [0, 0.03 * a, 0],
    "UpperArm.L": [0.12 + 0.42 * a, 0, 0.12], "Forearm.L": [-0.45 - 0.25 * Math.max(0, -a), 0, 0], "Hand.L": [0, 0.1, 0],
    "UpperArm.R": [0.12 - 0.42 * a, 0, -0.12], "Forearm.R": [-0.45 - 0.25 * Math.max(0, a), 0, 0], "Hand.R": [0, -0.1, 0],
    ...fists(0.6),
    // Highest just after the hips pass over the planted ankle; a later peak strains the trailing leg as its heel peels.
    $root: [0.018 * wave(u, 0.27), -0.048 + 0.024 * wave(u, 0.22, 2), 0],
  };
}

/**
 * A cosine peaking at `at` squared off toward its ends: it drives fast through the middle and holds at each extreme,
 * where a sine would drift through (the sprint's turns and pump snap across and hit their poses).
 */
export const pump = (u: number, at: number, k = 1) => Math.tanh(k * wave(u, at)) / Math.tanh(k);
/**
 * The sprint's pelvis over each step, metres off the rest (the left foot lands at u = 0, the right at 0.5): down from
 * the flight onto the landing leg, sinking into the knee for a couple of frames, driven up through the push-off and
 * topping out early in the flight. Keyed round the loop so the curve wraps smooth.
 */
const PELVIS = [[-0.22, -0.016], [0, -0.048], [0.04, -0.056], [0.16, -0.024], [0.28, -0.016], [0.5, -0.048], [0.54, -0.056]] as const;
const pelvisAt = (u: number) => hermite(PELVIS, ((u % 0.5) + 0.5) % 0.5, [0], [0])[0]!;

/**
 * The sprint's body (the left foot lands at u = 0). The pelvis rides 3–7 cm under the stance's, 4 cm of drive from
 * the landing's low to the flight's top. On the full-extension beat (the left knee up, the right leg straight behind,
 * u ≈ 0.76) the hips turn with the driving thigh and the chest turns hard against them, both squared off so they snap
 * across and hold; the shoulder line rocks with them, so it tilts and the shoulders read from behind. The arms pump
 * on the same beat from the shoulder, forward of the chest's line: the forward fist rises to the chin, the back one
 * drives past the hip with the elbow opening. The body leans 15–18° into the run from belt to collar. The neck takes
 * every turn, roll and pitch back out, so the head holds still. `arms` scales the pump (the start drives harder).
 */
export function runBody(u: number, arms = 1): Frame {
  const hipsYaw = -0.11 * pump(u, 0.76), chestYaw = 0.22 * pump(u, 0.78);
  // Roll: the hips drop to the swinging side. The leaning chest's turn tilts the shoulder line on its own (the shoulder
  // swinging back rides up); the counter-roll trims it to ±0.065 rad (±3.7°), so the shoulders' line rocks visibly
  // from behind without the shoulders see-sawing.
  const hipsRoll = 0.05 * wave(u, 0.08), chestRoll = -0.05 * wave(u, 0.8);
  // The chest pitches deeper as the pelvis rises, 0.02 rad a centimetre, so the head rides the bob out.
  const pelvis = pelvisAt(u), hipsPitch = 0.11 + 0.012 * wave(u, 0.3, 2), chestPitch = 0.14 + 2 * (pelvis + 0.04);
  const lean = hipsPitch + 0.14 + chestPitch, a = pump(u, 0.76, 1.2) * arms;
  return {
    Hips: [hipsPitch, hipsYaw, hipsRoll],
    Spine: [0.14, 0.45 * (chestYaw - hipsYaw), 0.45 * (chestRoll - hipsRoll)], Chest: [chestPitch, 0.55 * (chestYaw - hipsYaw), 0.55 * (chestRoll - hipsRoll)],
    Neck: [-0.55 * lean, -0.6 * chestYaw, -0.6 * chestRoll], Head: [-0.45 * lean, -0.4 * chestYaw, -0.4 * chestRoll],
    "Clavicle.L": [0, 0.07 * a, 0], "Clavicle.R": [0, 0.07 * a, 0],
    "UpperArm.L": [-0.3 + 0.9 * a, 0, 0.07 - 0.02 * Math.max(0, -a) + 0.1 * Math.max(0, a)], "Forearm.L": [-1.4 + 0.38 * a, 0, 0], "Hand.L": [0.1, 0, 0],
    "UpperArm.R": [-0.3 - 0.9 * a, 0, -0.07 + 0.02 * Math.max(0, a) - 0.1 * Math.max(0, -a)], "Forearm.R": [-1.4 - 0.38 * a, 0, 0], "Hand.R": [0.1, 0, 0],
    ...fists(1),
    $root: [0.012 * wave(u, 0.1), pelvis, 0],
  };
}

/** Keys a cycle's legs and contacts: dense enough that a foot's landing or lift-off bends only its neighbouring spans. */
const CYCLE_KEYS = 128;
const contacts = (path: Stride) => Object.fromEntries(SIDES.flatMap(side => [
  [`plant.${side}`, [[0, 1]]], [`support.${side}`, curve(CYCLE_KEYS, u => path.foot(side, u).support, true)],
])) as Record<string, Key1[]>;
function cycle(id: string, path: Stride, body: (u: number) => Frame): Clip {
  const baked = bakedClip(id);
  if (baked) return baked;
  return bakePerson({
    id, rig: "PERSON", duration: path.gait.duration, loop: true, speed: path.gait.speed,
    ...loop(24, body), curves: contacts(path), events: [[0, "footstep"], [0.5, "footstep"]],
  }, { feet: (side, u) => path.foot(side, u), count: CYCLE_KEYS });
}
export const walk = cycle("person/walk", WALK, walkBody);
export const run = cycle("person/run", RUN, runBody);

