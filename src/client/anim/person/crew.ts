// The station crew's acts on the person (crew-stories.ts `Act`): what each act does to the
// body, played over the crew member's walk by the schedule's weight (view/crew.ts). Each is a living loop or a timed
// gesture, never a held pose: the weight rocks, the chest breathes, the head looks. Hands that go to the body (on the
// hips, on the knees, at the helmet, palms up in a shrug, a wagging hand) are solved onto it here, as authored; hands that
// take hold of something in the world (a crate, the bot, the torch at the weld, the planter, the rail, a point at
// Earth) are solved onto it at run time over these bodies (crew.ts), through the person's hand sockets.
import type { Act } from "../../../shared/crew-stories";
import { defineClip, type Clip, type Frame } from "../clip";
import type { Pose } from "../pose";
import { add, rotate, type Vec3 } from "../quat";
import { act, ARMS, keyed, onBall, palm, timeline, type Beat, type Footing, type Plant } from "./acting";
import { smooth } from "./gait";
import { ANKLE, frameOf, grip, type Side } from "./ik";
import { fists, STAND } from "./locomotion";

const TAU = Math.PI * 2;
/** Toward each side's own outside, along the actor's x. */
const OUT = { L: 1, R: -1 } as const;
/** Point `p` in bone `name`'s frame, in the actor's. */
const point = (pose: Pose, name: string, p: Readonly<Vec3>): Vec3 => {
  const frame = frameOf(pose, name);
  return add(frame.t, rotate(frame.q, p));
};
/** Direction `v` in bone `name`'s frame, in the actor's. */
const along = (pose: Pose, name: string, v: Readonly<Vec3>): Vec3 => rotate(frameOf(pose, name).q, v);
/** The upper body of a frame: what a gesture over the standing idle keys (the idle's hips and legs go on under it). */
const upper = (frame: Frame): Frame => Object.fromEntries(Object.entries(frame).filter(([name]) =>
  /^(Spine|Chest|Neck|Head|Clavicle|UpperArm|Forearm|Hand|Fingers|Thumb)/.test(name)));
/** A share of `t` between `a` and `b`, eased. */
const ramp = (t: number, a: number, b: number) => smooth((t - a) / (b - a));

/**
 * How far a palm's surface lies from its hand socket, along the palm's facing (the mitten's half thickness): a hand
 * laid flat on something has its socket this far off the surface.
 */
export const PALM = 0.03;

/** A hand on its hip: the heel of the palm on the pelvis's side, the fingers forward and down, the elbow out and back. */
function onHip(pose: Pose, side: Side, weight: number): void {
  const x = OUT[side];
  grip(pose, side, {
    at: point(pose, "Hips", [0.2 * x, -0.03, 0.02]),
    q: palm(side, along(pose, "Hips", [-x, 0, 0.1]), along(pose, "Hips", [0, -0.5, 1])),
    pole: [x, -0.1, -0.8],
  }, weight);
}
/**
 * A hand on its knee: the palm on the thigh's front just above the knee's plate (which stands off the knee), fingers
 * down the thigh, the arm straight to take the chest's weight.
 */
function onKnee(pose: Pose, side: Side, weight: number): void {
  const x = OUT[side], thigh = `Thigh.${side}`;
  grip(pose, side, {
    at: point(pose, thigh, [0, -0.24, 0.13]),
    q: palm(side, along(pose, thigh, [0, 0, -1]), along(pose, thigh, [-0.45 * x, -1, 0])),
    pole: [x, 0.1, -0.6],
  }, weight);
}

// ---- down low: lifting, crouching, kneeling ------------------------------------------------------------------------

/** Seconds of the lift's loop. */
const LIFT = 2.4;
/** The lift's feet: wide and turned out, so the knees open round the load. */
const SQUAT_FEET: Readonly<Record<Side, Footing>> = {
  L: { at: [0.22, ANKLE, 0.03], sole: [0, 0.34, 0] },
  R: { at: [-0.22, ANKLE, -0.02], sole: [0, -0.34, 0] },
};
/**
 * Down to lift something off the floor (a crate's handles): a deep squat with the back flat and the hips back, the
 * chest over the knees and the head up to look along the load. It plays at the share the load still has to rise (crew.ts),
 * so the body comes up with it. The keyed hands reach for the floor ahead; the game puts them on the handles.
 */
export const squatLift = (() => {
  const body = (t: number): Frame => {
    const s = Math.sin(TAU * t / LIFT);
    return {
      ...STAND, Hips: [0.42, 0, 0], Spine: [0.12, 0, 0], Chest: [0.08 + 0.02 * s, 0, 0], Neck: [-0.32, 0, 0], Head: [-0.2 + 0.03 * s, 0, 0],
      "Clavicle.L": [0.1, -0.1, -0.06], "Clavicle.R": [0.1, 0.1, 0.06], ...fists(1.1), $root: [0, -0.44 + 0.01 * s, -0.05],
    };
  };
  const arms = (pose: Pose) => {
    for (const side of ["L", "R"] as const) {
      const x = OUT[side];
      grip(pose, side, { at: [0.17 * x, 0.42, 0.3], q: palm(side, [-x, 0, 0], [0, -0.3, 1]), pole: [x, -0.3, -0.4] }, 1);
    }
  };
  return act({ id: "person/crew-lift", rig: "PERSON", duration: LIFT, loop: true, ...keyed(LIFT, body, { loop: true }) },
    { feet: side => SQUAT_FEET[side], arms, armBones: ARMS, floor: true });
})();

/** Seconds of the crouch's loop. */
const CROUCH = 2;
/**
 * Down on the haunches beside something low (patting the drone): the left foot flat and forward, the right up on its
 * ball, the right forearm along the thigh and the chest leaning in over the left knee toward the hand that pats.
 */
const crouch = (() => {
  const feet: Record<Side, Plant> = {
    L: { at: [0.17, ANKLE, 0.2], sole: [0, 0.22, 0] },
    R: onBall({ at: [-0.16, ANKLE, -0.2], sole: [0, -0.3, 0] }, 0.85),
  };
  const body = (t: number): Frame => {
    const s = Math.sin(TAU * t / CROUCH);
    return {
      ...STAND, Hips: [0.3, 0.12, 0.04], Spine: [0.16, 0.06, 0.03], Chest: [0.14 + 0.02 * s, 0.08, 0.04], Neck: [0.12, 0.08, 0], Head: [0.18, 0.1 + 0.05 * s, 0.05],
      ...fists(0.3), $root: [0.02, -0.56 + 0.012 * s, 0.02],
    };
  };
  const arms = (pose: Pose) => {
    const thigh = point(pose, "Thigh.R", [-0.02, -0.24, 0.05]);
    grip(pose, "R", { at: [thigh[0] - 0.01, thigh[1] + 0.07, thigh[2]], q: palm("R", [0, -1, 0], along(pose, "Thigh.R", [0.5, -1, 0.4])), pole: [-1, 0.2, -0.3] }, 1);
    grip(pose, "L", { at: [0.05, 0.5, 0.56], q: palm("L", [0, -1, 0], [-0.2, 0, 1]), pole: [0.6, -0.3, -0.6] }, 1);
  };
  return act({ id: "person/crew-crouch", rig: "PERSON", duration: CROUCH, loop: true, ...keyed(CROUCH, body, { loop: true }) },
    { feet: side => feet[side], arms, armBones: ARMS, floor: true });
})();

/** Seconds of the kneel's loop. */
const KNEEL = 5.6;
/**
 * Down on the right knee to work low (a weld, a planter): the left foot flat ahead with its knee up, the right knee's
 * plate on the floor and the toes tucked under. The body rocks onto the work and back, breathing; with nothing in hand
 * the left hand rests on the raised knee and the right on its thigh.
 */
const kneel = (() => {
  const feet: Record<Side, Plant> = {
    L: { at: [0.17, ANKLE, 0.36], sole: [0, 0.18, 0] },
    R: onBall({ at: [-0.15, ANKLE, -0.36], sole: [0, -0.12, 0] }, 1.05),
  };
  const body = (t: number): Frame => {
    const u = t / KNEEL, rock = Math.sin(TAU * u), breath = Math.sin(TAU * u * 4);
    const look = ramp(u, 0.45, 0.55) * (1 - ramp(u, 0.7, 0.8));
    return {
      ...STAND, Hips: [0.12 + 0.03 * rock, 0.06, 0.03], Spine: [0.14 + 0.02 * rock, 0.02, 0.02], Chest: [0.1 + 0.012 * breath, 0.03 + 0.08 * look, 0.01],
      Neck: [0.12, 0.12 * look, 0], Head: [0.14 - 0.12 * look, 0.2 * look, 0.03],
      ...fists(0.4), $root: [0.01, -0.62 + 0.006 * breath, 0.02 * rock],
    };
  };
  const arms = (pose: Pose) => {
    onKnee(pose, "L", 1);
    const thigh = point(pose, "Thigh.R", [0, -0.3, 0.05]);
    grip(pose, "R", { at: [thigh[0] - 0.02, thigh[1] + 0.07, thigh[2]], q: palm("R", [0, -1, 0], along(pose, "Thigh.R", [0, -1, 0.3])), pole: [-1, 0, -0.3] }, 1);
  };
  return act({ id: "person/crew-kneel", rig: "PERSON", duration: KNEEL, loop: true, ...keyed(KNEEL, body, { loop: true }) },
    { feet: side => feet[side], arms, armBones: ARMS, floor: true });
})();

// ---- under a load --------------------------------------------------------------------------------------------------

/** Seconds of the stumble: the knees give at once, the lowest at `low`, carrying again by the end. */
const STUMBLE = { seconds: 1, low: 0.32 } as const;
/**
 * A stumble under a load, from the start of its span: the knees buckle (the hips drop and the legs walking under them
 * fold to stay on their feet), the chest pitches over and twists, the head snaps down, and the body fights back up.
 * The walk's legs carry on under it; only the hips' height and the upper body are its own.
 */
const stumble = (() => {
  const level: Frame = { Hips: [0, 0, 0], Spine: [0, 0, 0], Chest: [0, 0, 0], Neck: [0, 0, 0], Head: [0, 0, 0], $root: [0, 0, 0] };
  const beats: Beat[] = [
    [0, level],
    [0.14, { Hips: [0.16, -0.05, 0.08], Spine: [0.12, -0.04, 0.06], Chest: [0.18, -0.08, 0.05], Neck: [0.1, 0, 0], Head: [0.2, -0.05, 0.08], $root: [0.02, -0.14, 0.04] }],
    [STUMBLE.low, { Hips: [0.22, -0.06, 0.1], Spine: [0.16, -0.05, 0.06], Chest: [0.24, -0.1, 0.06], Neck: [0.06, 0, 0], Head: [0.12, -0.06, 0.06], $root: [0.03, -0.2, 0.06] }],
    [0.62, { Hips: [0.06, 0.02, -0.02], Spine: [0.02, 0.02, -0.02], Chest: [-0.02, 0.03, -0.02], Neck: [-0.04, 0, 0], Head: [-0.06, 0.02, 0], $root: [0, -0.05, 0.01] }],
    [0.88, level, "hold"],
  ];
  const pose = timeline(beats);
  return defineClip({ id: "person/crew-stumble", rig: "PERSON", duration: STUMBLE.seconds, ...keyed(STUMBLE.seconds, pose) });
})();

/** Seconds of the breath's loop: four breaths, and a look up on the last. */
const BREATHE = 4.8;
/**
 * Getting the breath back: bent over with straight arms braced on the thighs above the knees, the back heaving with
 * quick deep breaths (the shoulders rising on each), the head hanging, then lifting once to look ahead.
 */
const breathe = (() => {
  const feet: Record<Side, Footing> = { L: { at: [0.22, ANKLE, 0.05], sole: [0, 0.3, 0] }, R: { at: [-0.22, ANKLE, -0.02], sole: [0, -0.3, 0] } };
  const body = (t: number): Frame => {
    const u = t / BREATHE, inhale = Math.max(0, Math.sin(TAU * u * 4)) ** 2, heave = Math.sin(TAU * u * 4);
    const up = ramp(u, 0.68, 0.78) * (1 - ramp(u, 0.9, 1));
    return {
      ...STAND, Hips: [0.5, 0, 0], Spine: [0.24 - 0.03 * inhale, 0, 0], Chest: [0.12 - 0.05 * inhale, 0, 0],
      Neck: [0.1 - 0.4 * up, 0, 0], Head: [0.12 - 0.25 * up + 0.02 * heave, 0, 0],
      "Clavicle.L": [0, 0, 0.08 * inhale], "Clavicle.R": [0, 0, -0.08 * inhale],
      ...fists(0.15), $root: [0, -0.2 + 0.008 * inhale, -0.07],
    };
  };
  const arms = (pose: Pose) => {
    onKnee(pose, "L", 1);
    onKnee(pose, "R", 1);
  };
  return act({ id: "person/crew-breathe", rig: "PERSON", duration: BREATHE, loop: true, ...keyed(BREATHE, body, { loop: true }) },
    { feet: side => feet[side], arms, armBones: ARMS });
})();

/** Leaning back against a lifted load, the shoulders braced (over the walk, by how high the load is). */
export const carry = defineClip({
  id: "person/crew-carry", rig: "PERSON", duration: 1, additive: true,
  bones: {
    Spine: [[0, -0.05, 0, 0]], Chest: [[0, -0.08, 0, 0]], Neck: [[0, 0.07, 0, 0]], Head: [[0, 0.05, 0, 0]],
    "Clavicle.L": [[0, 0.06, 0, -0.05]], "Clavicle.R": [[0, 0.06, 0, 0.05]],
  },
});
/** Both hands closed on what they hold (a handle, the bot's tank), over whatever fists the body had. */
export const grasp = defineClip({
  id: "person/crew-grasp", rig: "PERSON", duration: 1, additive: true,
  bones: Object.fromEntries(Object.entries(fists(0.7)).map(([name, [x, y, z]]) => [name, [[0, x, y, z]]])),
});
/** The right fist closed on a tool's handle (the welder's torch), held all the time. */
export const tool = defineClip({
  id: "person/crew-tool", rig: "PERSON", duration: 1, additive: true,
  bones: Object.fromEntries(Object.entries(fists(0.8)).filter(([name]) => name.endsWith(".R")).map(([name, [x, y, z]]) => [name, [[0, x, y, z]]])),
});

// ---- at work -------------------------------------------------------------------------------------------------------

/** Seconds of the weld's rhythm: the torch runs along the seam and back, the head following it. */
export const WELD_SECONDS = 3.2;
/** Leaning in over a weld, the head down to the seam and following the torch along it. */
const weld = defineClip({
  id: "person/crew-weld", rig: "PERSON", duration: WELD_SECONDS, loop: true, additive: true,
  ...keyed(WELD_SECONDS, t => {
    const s = Math.sin(TAU * t / WELD_SECONDS);
    return { Spine: [0.06, -0.06, 0], Chest: [0.12, -0.1 - 0.04 * s, -0.04], Neck: [0.22, -0.06 * s, 0], Head: [0.24, -0.1 * s, 0] };
  }, { loop: true }),
});

/** Seconds of a dig into the planter's soil (the right hand's stroke, crew.ts, keeps time with the body's). */
export const TEND_SECONDS = 2.4;
/** Bent to the planter, the chest rocking into each stroke of the trowel hand and the head down to the soil. */
const tend = defineClip({
  id: "person/crew-tend", rig: "PERSON", duration: TEND_SECONDS, loop: true, additive: true,
  ...keyed(TEND_SECONDS, t => {
    const dig = Math.sin(TAU * t / TEND_SECONDS);
    return { Spine: [0.08 + 0.03 * dig, 0, 0], Chest: [0.1 + 0.04 * dig, -0.06, 0], Neck: [0.18, -0.04, 0], Head: [0.18 + 0.03 * dig, -0.05, 0] };
  }, { loop: true }),
});

// ---- gestures ------------------------------------------------------------------------------------------------------

/** Seconds of the stretch's loop. */
const STRETCH = 6;
/**
 * A stretch: hands on the hips and a lean back, then both arms reached out and up into a V just past level (from
 * behind, the helmet stands clear between them), a bend to the right and to the left under them, and the hands back
 * to the hips. Wide-footed and slow.
 */
const stretch = (() => {
  const feet: Record<Side, Footing> = { L: { at: [0.2, ANKLE, 0.04], sole: [0, 0.22, 0] }, R: { at: [-0.2, ANKLE, -0.02], sole: [0, -0.22, 0] } };
  const tall: Frame = { ...STAND, Hips: [0, 0, 0], Spine: [0, 0, 0], Chest: [-0.03, 0, 0], Neck: [0, 0, 0], Head: [0, 0, 0], ...fists(0.2), $root: [0, 0, 0] };
  const overhead: Frame = {
    ...tall, Chest: [-0.1, 0, 0], Neck: [-0.08, 0, 0], Head: [-0.16, 0, 0], "Clavicle.L": [0, 0, 0.18], "Clavicle.R": [0, 0, -0.18], $root: [0, 0.015, 0],
  };
  const beats: Beat[] = [
    [0, tall],
    [1.1, { ...tall, Spine: [-0.14, 0, 0], Chest: [-0.2, 0, 0], Neck: [0.08, 0, 0], Head: [0.04, 0, 0], $root: [0, -0.01, 0.04] }, "hold"],
    [1.9, tall],
    [2.7, overhead],
    [3.5, { ...overhead, Spine: [-0.02, 0, 0.12], Chest: [-0.08, 0, 0.2], Neck: [-0.05, 0, -0.06], $root: [-0.03, 0.01, 0] }, "hold"],
    [4.3, { ...overhead, Spine: [-0.02, 0, -0.12], Chest: [-0.08, 0, -0.2], Neck: [-0.05, 0, 0.06], $root: [0.03, 0.01, 0] }, "hold"],
    [5.1, overhead],
    [6, tall],
  ];
  const pose = timeline(beats, { loop: STRETCH });
  const up = (t: number) => ramp(t, 1.95, 2.65) * (1 - ramp(t, 5.15, 5.85));
  const arms = (pose: Pose, t: number) => {
    onHip(pose, "L", 1);
    onHip(pose, "R", 1);
    const w = up(t);
    if (w <= 0) return;
    for (const side of ["L", "R"] as const) {
      const x = OUT[side];
      grip(pose, side, {
        at: point(pose, "Chest", [0.68 * x, 0.36, 0.06]),
        q: palm(side, along(pose, "Chest", [0, 0.4, 1]), along(pose, "Chest", [x, 0.35, 0.08])),
        pole: along(pose, "Chest", [0.3 * x, -0.4, -1]),
      }, w);
    }
  };
  return act({ id: "person/crew-stretch", rig: "PERSON", duration: STRETCH, loop: true, ...keyed(STRETCH, pose, { loop: true }) },
    { feet: side => feet[side], arms, armBones: ARMS });
})();

/** Seconds of the scratch's loop. */
const SCRATCH = 2.4;
/**
 * A puzzled scratch high on the side of the helmet: the right hand up past the collar to it, rubbing in small
 * quick circles, the elbow well bent and forward of the shoulder, the head tipped into it and the chest turned a
 * little, the left hand on its hip.
 */
const scratch = (() => {
  const body = (t: number): Frame => {
    const u = t / SCRATCH, sway = Math.sin(TAU * u);
    return upper({
      ...STAND, Spine: [0.02, -0.05, 0.02], Chest: [0.02, -0.08 + 0.02 * sway, 0.03], Neck: [0.06, 0.04, 0.06], Head: [0.1 + 0.03 * sway, 0.06, 0.12],
      "Clavicle.R": [0, 0, -0.05], ...fists(0.25),
    });
  };
  const arms = (pose: Pose, t: number) => {
    onHip(pose, "L", 1);
    const a = TAU * t / 0.3;
    grip(pose, "R", {
      at: point(pose, "Head", [-0.155, 0.185 + 0.012 * Math.sin(a), 0.05 + 0.012 * Math.cos(a)]),
      q: palm("R", along(pose, "Head", [0.7, -0.7, 0]), along(pose, "Head", [0.3, 0.6, -0.7])),
      pole: [-0.4, 0.1, 1],
    }, 1);
  };
  return act({ id: "person/crew-scratch", rig: "PERSON", duration: SCRATCH, loop: true, ...keyed(SCRATCH, body, { loop: true }) }, { arms, armBones: ARMS });
})();

/** Seconds of the shrug, from the start of its span: the shoulders up by `top`, held, eased off from `off`. */
const SHRUG = { seconds: 1.6, top: 0.38, off: 1.05 } as const;
/**
 * A shrug: a little dip, then the shoulders come up round the helmet as the forearms swing out with the palms up and
 * the head tips over; held a beat, and let go.
 */
const shrug = (() => {
  const { seconds, top, off } = SHRUG;
  const down: Frame = upper({ ...STAND, ...fists(0.2) });
  const beats: Beat[] = [
    [0, down],
    [0.14, { ...down, Chest: [0.03, 0.03, 0.02], "Clavicle.L": [0, 0, -0.04], "Clavicle.R": [0, 0, 0.04] }],
    [top, { ...down, Chest: [-0.06, 0.03, 0.02], Neck: [0, 0, 0.08], Head: [0.06, 0.06, 0.2], "Clavicle.L": [0, 0, 0.2], "Clavicle.R": [0, 0, -0.2] }],
    [off, { ...down, Chest: [-0.05, 0.03, 0.02], Neck: [0, 0, 0.1], Head: [0.08, 0.08, 0.24], "Clavicle.L": [0, 0, 0.18], "Clavicle.R": [0, 0, -0.18] }, "hold"],
    [seconds, { ...down, Head: [0.04, 0.04, 0.08] }, "hold"],
  ];
  const pose = timeline(beats);
  const out = (t: number) => ramp(t, 0.12, top) * (1 - ramp(t, off, seconds));
  const arms = (pose: Pose, t: number) => {
    const w = out(t);
    for (const side of ["L", "R"] as const) {
      const x = OUT[side];
      grip(pose, side, { at: [0.36 * x, 1.06 + 0.06 * w, 0.24], q: palm(side, [0.15 * x, 1, 0], [0.5 * x, 0, 1]), pole: [x, -1, -0.2] }, w);
    }
  };
  return act({ id: "person/crew-shrug", rig: "PERSON", duration: seconds, ...keyed(seconds, pose) }, { arms, armBones: ARMS });
})();

/** Seconds of the wag: two strokes each way. */
const WAG = 1;
/** A hand wagged at the bot, leaning over it: the right forearm up and the flat hand swinging no-no, the left on its hip. */
const wag = (() => {
  const body = (t: number): Frame => {
    const s = Math.sin(TAU * 2 * t / WAG);
    return upper({
      ...STAND, Spine: [0.1, 0.05, 0], Chest: [0.14, 0.06 + 0.02 * s, 0], Neck: [0.12, 0.02, 0], Head: [0.2, 0.03 * s, 0.03 * s], "Clavicle.R": [0, 0, -0.06], ...fists(0),
    });
  };
  const arms = (pose: Pose, t: number) => {
    onHip(pose, "L", 1);
    const a = 0.45 * Math.sin(TAU * 2 * t / WAG);
    grip(pose, "R", { at: [-0.14 + 0.03 * Math.sin(a), 1.3, 0.4], q: palm("R", [0.2, -0.1, 1], [-Math.sin(a), Math.cos(a), 0.1]), pole: [-1, -0.6, -0.2] }, 1);
  };
  return act({ id: "person/crew-wag", rig: "PERSON", duration: WAG, loop: true, ...keyed(WAG, body, { loop: true }) }, { arms, armBones: ARMS });
})();

/** Seconds of the point's loop. */
const POINT = 3;
/** Pointing out Earth: the chest up and open, the head lifted to it, the pointing hand flat (crew.ts aims the arm). */
const pointOut = defineClip({
  id: "person/crew-point", rig: "PERSON", duration: POINT, loop: true,
  ...keyed(POINT, t => {
    const s = Math.sin(TAU * t / POINT);
    return upper({ ...STAND, Spine: [-0.02, 0, 0], Chest: [-0.08, 0, 0], Neck: [-0.1, 0, 0], Head: [-0.14 + 0.03 * s, 0, 0.03 * s], ...fists(0.5), "Fingers.R": [0, 0, 0], "Thumb.R": [0.2, 0, 0] });
  }, { loop: true }),
});

/** Seconds of the window leans' loops. */
const LEAN = 6;
/**
 * At the glass, looking out: the weight on the right leg with the hip out and the left knee easy, its heel up, the
 * chest leaning a little toward the view and the head up to it, swaying slowly (crew.ts lays the left palm on the rail
 * and raises the right to frame the view).
 */
const glass = (() => {
  const feet: Record<Side, Plant> = { L: onBall({ at: [0.2, ANKLE, 0.12], sole: [0, 0.35, 0] }, 0.3), R: { at: [-0.12, ANKLE, -0.02], sole: [0, -0.22, 0] } };
  const body = (t: number): Frame => {
    const s = Math.sin(TAU * t / LEAN);
    return {
      ...STAND, Hips: [0.02, 0.06, 0.07 + 0.02 * s], Spine: [0.04, -0.02, -0.05], Chest: [0.06, -0.03, -0.04 - 0.015 * s], Neck: [-0.06, 0, 0], Head: [-0.12, 0.04 * s, 0.03],
      ...fists(0.2), $root: [-0.05 - 0.01 * s, -0.025, 0.02],
    };
  };
  return act({ id: "person/crew-glass", rig: "PERSON", duration: LEAN, loop: true, ...keyed(LEAN, body, { loop: true }) }, { feet: side => feet[side] });
})();
/**
 * Leaning on the rail on both hands: the hips back, the chest over the rail and the head up to the view, the right
 * foot resting on its toe behind the left, the weight easing between the hands.
 */
const rail = (() => {
  const feet: Record<Side, Plant> = { L: { at: [0.13, ANKLE, -0.02], sole: [0, 0.2, 0] }, R: onBall({ at: [-0.06, ANKLE, -0.16], sole: [0, -0.4, 0] }, 0.6) };
  const body = (t: number): Frame => {
    const s = Math.sin(TAU * t / LEAN);
    return {
      ...STAND, Hips: [0.16, 0.04, 0.03 * s], Spine: [0.16, 0.02, -0.02 * s], Chest: [0.12, 0.02, -0.02 * s], Neck: [-0.18, 0, 0], Head: [-0.16, 0.06 * s, 0],
      ...fists(0.2), $root: [0.02 * s, -0.04, -0.08],
    };
  };
  return act({ id: "person/crew-rail", rig: "PERSON", duration: LEAN, loop: true, ...keyed(LEAN, body, { loop: true }) }, { feet: side => feet[side] });
})();

/**
 * Each act's clip and how it plays (crew.ts): a `full` act lays its body over the walk by the act's weight, an
 * `additive` one turns it on; `lead` acts start ahead of their span (the body readies for what the hands are about to
 * do); a `span` clock plays the clip from the start of its span (a one-shot), else on the member's own clock (a loop).
 * `hold` is the lift and the carry (crew.ts, by the load's height); `watch` and `cheer` move no body of their own.
 */
interface CrewAct { clip: Clip; layer: "full" | "additive"; lead?: true; clock?: "span" }
export const CREW_ACTS: Readonly<Partial<Record<Act, CrewAct>>> = {
  kneel: { clip: kneel, layer: "full" },
  pat: { clip: crouch, layer: "full" },
  stumble: { clip: stumble, layer: "full", clock: "span" },
  breathe: { clip: breathe, layer: "full" },
  stretch: { clip: stretch, layer: "full" },
  scratch: { clip: scratch, layer: "full" },
  shrug: { clip: shrug, layer: "full", clock: "span" },
  wag: { clip: wag, layer: "full" },
  point: { clip: pointOut, layer: "full", lead: true },
  glass: { clip: glass, layer: "full", lead: true },
  rail: { clip: rail, layer: "full", lead: true },
  weld: { clip: weld, layer: "additive", lead: true },
  tend: { clip: tend, layer: "additive", lead: true },
};

export const CREW_CLIPS: readonly Clip[] = [squatLift, carry, grasp, tool, ...new Set(Object.values(CREW_ACTS).map(({ clip }) => clip))];
