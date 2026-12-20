// Social actions keep the suit's helmet steady and its hands clear of the breastplate. Standing gestures are baked
// onto planted soles, with the body leading and the wrists following. The seated pose releases foot planting.
import { EMOTES, SEATED_HIPS, SEATS, type EmoteKind } from "../../../shared/emotes";
import type { Action } from "../animator";
import type { Frame } from "../clip";
import type { Pose } from "../pose";
import { act, ARMS, HOME, keyed, MAX_LAG, onBall, palm, placed, plus, timeline, type Beat } from "./acting";
import { smooth } from "./gait";
import { frameOf, grip, type Side } from "./ik";
import { fists, STAND } from "./locomotion";

const stand: Frame = { ...STAND, root: [0, 0, 0] };
const envelope = (t: number, end: number) => smooth(t / 0.3) * (1 - smooth((t - end + 0.55) / 0.35));

function shot(kind: EmoteKind, beats: readonly Beat[], arms?: (pose: Pose, t: number, weight: number) => void) {
  const seconds = EMOTES[kind].seconds;
  return act({ id: `person/${kind}`, rig: "PERSON", duration: seconds,
    ...keyed(seconds, timeline([[0, stand], ...beats, [seconds - MAX_LAG, stand, "hold"]])) }, {
    feet: side => ({ ...HOME[side] }), armBones: arms ? ARMS : [],
    arms: arms ? (pose, t) => arms(pose, t, envelope(t, seconds)) : undefined,
  });
}

const wave = shot("wave", [
  [0.4, plus(stand, { Chest: [-0.025, -0.08, 0], Head: [-0.03, -0.08, 0], ...fists(0.08) })],
  [1.7, plus(stand, { Chest: [-0.025, -0.08, 0], Head: [-0.03, -0.08, 0], ...fists(0.08) })],
], (pose, t, weight) => {
  const sway = Math.sin((t - 0.4) * Math.PI * 5);
  grip(pose, "R", { at: [-0.43 + sway * 0.07, 1.84, 0.14],
    q: palm("R", [0, 0, 1], [sway * 0.45, 1, 0]), pole: [-1, 0.2, 0] }, weight);
});

const cheer = shot("cheer", [
  [0.2, plus(stand, { $root: [0, -0.065, 0], Chest: [0.08, 0, 0], ...fists(1.15) })],
  [0.65, plus(stand, { $root: [0, 0.015, 0], Chest: [-0.1, 0, 0], Head: [-0.06, 0, 0], ...fists(1.15) })],
  [1.2, plus(stand, { Chest: [-0.07, 0, 0], ...fists(1.15) })],
], (pose, t, weight) => {
  for (const side of ["L", "R"] as const) {
    const sign = side === "L" ? 1 : -1;
    grip(pose, side, { at: [sign * 0.34, 1.9 + 0.06 * Math.sin(t * 10), 0.08],
      q: palm(side, [-sign, 0, 0], [0, 1, 0]), pole: [sign, 0.1, 0] }, weight);
  }
});

const bow = shot("bow", [
  [0.3, plus(stand, { Hips: [0.06, 0, 0], Spine: [0.06, 0, 0], ...fists(0.1) })],
  [0.75, plus(stand, { Hips: [0.3, 0, 0], Spine: [0.18, 0, 0], Chest: [0.12, 0, 0], Head: [0.08, 0, 0],
    "UpperArm.L": [0.35, 0, 0.05], "UpperArm.R": [0.35, 0, -0.05], ...fists(0.1), $root: [0, -0.04, -0.08] }), "hold"],
  [1.1, plus(stand, { Hips: [0.3, 0, 0], Spine: [0.18, 0, 0], Chest: [0.12, 0, 0], Head: [0.08, 0, 0],
    "UpperArm.L": [0.35, 0, 0.05], "UpperArm.R": [0.35, 0, -0.05], ...fists(0.1), $root: [0, -0.04, -0.08] }), "hold"],
]);

const point = shot("point", [
  [0.4, plus(stand, { Chest: [0, -0.13, 0], Head: [0, -0.1, 0], ...fists(0.08) })],
  [1.1, plus(stand, { Chest: [0, -0.13, 0], Head: [0, -0.1, 0], ...fists(0.08) }), "hold"],
], (pose, _t, weight) => grip(pose, "R", { at: [-0.2, 1.43, 0.59],
  q: palm("R", [0, -1, 0], [0, 0, 1]), pole: [-1, -0.2, 0] }, weight));

const salute = shot("salute", [
  [0.4, plus(stand, { Chest: [-0.04, 0, 0], Head: [-0.025, 0, 0], ...fists(0.08) })],
  [1.35, plus(stand, { Chest: [-0.04, 0, 0], Head: [-0.025, 0, 0], ...fists(0.08) }), "hold"],
], (pose, _t, weight) => grip(pose, "R", { at: [-0.15, 1.73, 0.16],
  q: palm("R", [0, -1, 0], [1, 0, 0]), pole: [-1, 0, 0] }, weight));

const laugh = shot("laugh", Array.from({ length: 7 }, (_, i): Beat => [0.35 + i * 0.22,
  plus(stand, { Spine: [0.035 + (i % 2) * 0.055, 0, 0], Chest: [0.045 + (i % 2) * 0.04, 0, 0],
    Head: [-0.12 + (i % 2) * 0.025, 0, 0], ...fists(0.25) })]),
(pose, t, weight) => grip(pose, "L", { at: [0.12, 1.12 + Math.sin(t * 14) * 0.012, 0.25],
  q: palm("L", [0, 0, -1], [-0.3, 1, 0]), pole: [1, -0.3, 0] }, weight));

const dance = (() => {
  const seconds = EMOTES.dance.seconds;
  const body = (t: number): Frame => {
    const phase = t * Math.PI * 2 / seconds, sway = Math.sin(phase), bounce = Math.cos(phase * 2);
    return plus(stand, { $root: [sway * 0.075, -0.055 + bounce * 0.025, 0], Hips: [0, sway * 0.16, sway * -0.05],
      Spine: [0.025, -sway * 0.1, 0], Chest: [0.015, -sway * 0.12, 0], Head: [0, sway * 0.04, 0], ...fists(0.9) });
  };
  return act({ id: "person/dance", rig: "PERSON", duration: seconds, loop: true, ...keyed(seconds, body, { loop: true }) }, {
    feet: (side, t) => {
      const lift = Math.max(0, Math.sin(t * Math.PI * 2 / seconds + (side === "L" ? 0 : Math.PI)));
      const home = HOME[side];
      return { ...home, at: [home.at[0], home.at[1] + lift * 0.09, home.at[2] + lift * 0.07], plant: 1, support: undefined,
        ik: 1, ...(lift > 0.1 ? { plant: 0 } : {}) };
    },
    armBones: ARMS,
    arms: (pose, t) => {
      for (const side of ["L", "R"] as const) {
        const sign = side === "L" ? 1 : -1, pump = Math.sin(t * Math.PI * 2 / seconds) * sign;
        grip(pose, side, { at: [sign * (0.36 + pump * 0.04), 1.3 + pump * 0.15, 0.28],
          q: palm(side, [-sign, 0, 0], [0, 1, 0]), pole: [sign, -0.4, 0] }, 1);
      }
    },
  });
})();

const sit = (() => {
  const seconds = EMOTES.sit.seconds;
  const seated: Frame = { ...placed([-0.3, 0, 0], [0, 0.22, -0.3]), Hips: [0, 0, 0], Spine: [0.12, 0, 0], Chest: [0.08, 0, 0],
    Neck: [0.06, 0, 0], Head: [0.04, 0, 0], "Clavicle.L": [0, 0, 0], "Clavicle.R": [0, 0, 0],
    "Thigh.L": [-1.45, 0, 0.25], "Shin.L": [0.8, 0, 0], "Foot.L": [0.65, 0, 0],
    "Thigh.R": [-1.45, 0, -0.25], "Shin.R": [0.8, 0, 0], "Foot.R": [0.65, 0, 0], ...fists(0.15),
    };
  return act({ id: "person/sit", rig: "PERSON", duration: seconds,
    ...keyed(seconds, timeline([[0, stand], [0.45, plus(stand, { $root: [0, -0.3, -0.15], Hips: [0.2, 0, 0], Chest: [0.15, 0, 0] })],
      [seconds - MAX_LAG, seated, "hold"]])) }, { feet: (side: Side, t) => t < 0.35 ? { ...HOME[side], ik: 1 - smooth(t / 0.35) } : null, floor: true,
    armBones: ARMS,
    // Palms rest flat on the thighs just behind the knees, the arms reaching down to them as the body settles.
    arms: (pose, t) => {
      for (const side of ["L", "R"] as const) {
        const sign = side === "L" ? 1 : -1, hip = frameOf(pose, `Thigh.${side}`).t, knee = frameOf(pose, `Shin.${side}`).t;
        const rest = [hip[0] + (knee[0] - hip[0]) * 0.82, hip[1] + (knee[1] - hip[1]) * 0.82 + 0.147, hip[2] + (knee[2] - hip[2]) * 0.82] as const;
        grip(pose, side, { at: [rest[0] - sign * 0.01, rest[1], rest[2]], q: palm(side, [0, -1, 0], [0, 0, 1]), pole: [sign, -0.3, -0.5] },
          smooth((t - 0.3) / 0.8));
      }
    } });
})();

/**
 * Sitting on a seat, the actor's origin the middle of its cushion's top and the floor `cushion` under it: the hips
 * SEATED_HIPS over the cushion and `back` behind its middle, the trunk leaning back `lean` (a helm seat's back reclines,
 * a chair's stands upright, a stool has none), the thighs along the cushion, the palms on the thighs. Where the feet go
 * is the seat's: on the floor under the knees for a chair (on the balls, heels raised, for a helm seat, which is high for
 * the leg), flat on the foot ring for a bar stool, whose cushion is too high for a foot to reach the floor. A held pose
 * with no way into it: whoever is drawn seated sat down before they were seen.
 */
function seatedOn(id: string, cushion: number, seat: { lean: number; back: number; thigh: number; shin: number; foot: readonly [lift: number, forward: number, pitch: number] }) {
  const frame: Frame = { ...STAND, ...placed([-seat.lean, 0, 0], [0, SEATED_HIPS, -seat.back]), Hips: [0, 0, 0], Spine: [0.02, 0, 0], Chest: [0.02, 0, 0],
    Neck: [0.05, 0, 0], Head: [0.05, 0, 0], "Clavicle.L": [0, 0, 0], "Clavicle.R": [0, 0, 0],
    "Thigh.L": [seat.thigh, 0, 0.1], "Shin.L": [seat.shin, 0, 0], "Foot.L": [0, 0, 0],
    "Thigh.R": [seat.thigh, 0, -0.1], "Shin.R": [seat.shin, 0, 0], "Foot.R": [0, 0, 0], ...fists(0.15) };
  const [lift, forward, pitch] = seat.foot;
  return act({ id, rig: "PERSON", duration: 1, ...keyed(1, () => frame) }, {
    feet: side => onBall({ at: [side === "L" ? 0.13 : -0.13, HOME[side].at[1] - cushion + lift, forward], sole: HOME[side].sole }, pitch),
    armBones: ARMS,
    arms: pose => {
      for (const side of ["L", "R"] as const) {
        const sign = side === "L" ? 1 : -1, hip = frameOf(pose, `Thigh.${side}`).t, knee = frameOf(pose, `Shin.${side}`).t;
        grip(pose, side, { at: [hip[0] + (knee[0] - hip[0]) * 0.5 - sign * 0.01, hip[1] + (knee[1] - hip[1]) * 0.5 + 0.147, hip[2] + (knee[2] - hip[2]) * 0.5],
          q: palm(side, [0, -1, 0], [0, 0, 1]), pole: [sign, -0.3, -0.5] }, 1);
      }
    } });
}
const seated = seatedOn("person/seated", SEATS.SEAT, { lean: 0.14, back: 0.14, thigh: -1.3, shin: 1.4, foot: [0, 0.3, 0.3] });
// A chair's back is upright a hand behind the cushion's middle (build/station/sundown-fittings.ts `clubChair`): the back meets it.
const seatedChair = seatedOn("person/seated-chair", SEATS.CHAIR, { lean: 0, back: 0.06, thigh: -1.4, shin: 1.45, foot: [0, 0.4, 0.08] });
// The stool's ring stands about a third of a metre off the floor round its post (build/station/sundown-fittings.ts `barStool`): the soles rest on it.
const seatedStool = seatedOn("person/seated-stool", SEATS.STOOL, { lean: 0, back: 0.04, thigh: -1.15, shin: 1.9, foot: [0.33, 0.1, 0] });

export const EMOTE_ACTIONS: Readonly<Record<string, Action>> = {
  wave: { clip: wave, layer: "full", override: true, fade: 0.15 },
  dance: { clip: dance, layer: "full", override: true, fade: 0.2 },
  sit: { clip: sit, layer: "full", hold: true, override: true, fade: 0.2 },
  seated: { clip: seated, layer: "full", hold: true, override: true, fade: 0 },
  "seated-chair": { clip: seatedChair, layer: "full", hold: true, override: true, fade: 0 },
  "seated-stool": { clip: seatedStool, layer: "full", hold: true, override: true, fade: 0 },
  cheer: { clip: cheer, layer: "full", override: true, fade: 0.15 },
  bow: { clip: bow, layer: "full", override: true, fade: 0.15 },
  point: { clip: point, layer: "full", override: true, fade: 0.15 },
  salute: { clip: salute, layer: "full", override: true, fade: 0.15 },
  laugh: { clip: laugh, layer: "full", override: true, fade: 0.15 },
};
export const EMOTE_CLIPS = Object.values(EMOTE_ACTIONS).map(action => action.clip);
