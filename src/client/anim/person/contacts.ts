// The station's NPCs who work at their posts, a tool in hand or none (build/person/props.ts): each one's stance,
// an upper-body loop over the person's idle, so the legs keep the idle's weight and the turn-in-place footwork while
// the contact turns to face whoever comes to talk. The game plays nothing else for a contact (view/actors.ts: the
// attention turn and the stance), so there are no talk or greet clips.
//
// Each loop is a few key poses on a timeline (acting.ts: eased through, each bone trailing the hips). A contact at work
// (welding, watering, ticking a list, running a crane) works on without a break: its loop plays back to back, its own
// pauses inside it. A contact at ease makes one gesture, then stands quiet for `EASE_REST` seconds; breathing and the
// lower-body idle continue underneath. At ease, a tool is held the way a worker rests it between jobs (a long one on
// the shoulder, a small one hanging in a loose fist at the side), never a fist on the hip. The fists are solved onto
// their goals by the person's arm IK when authored (ik.ts `grip`), the held tool's grip axis (its hand socket's +y,
// build/person/props.ts) laid along `shaft` with the palm turned to `facing`; a hand left out of the business hangs as
// the stance holds it.
import type { Stance } from "../animator";
import type { Frame } from "../clip";
import type { Pose } from "../pose";
import { add, cross, dot, fromEuler, scale, sub, unit, type Euler, type Vec3 } from "../quat";
import { act, ARMS, keyed, palm, plus, TAU, timeline, type Beat } from "./acting";
import { grip, SIDES, type Side } from "./ik";
import { fists, STAND } from "./locomotion";

/** A fist's goal at one moment: the socket at `at`, the tool's grip axis along `shaft`, the palm to `facing`, the elbow toward `pole`. */
interface Hold { at: Vec3; shaft: Vec3; facing: Vec3; pole: Vec3 }
/**
 * A contact's loop: its seconds, whether it is work (played back to back) or a gesture at ease (followed by
 * `EASE_REST` quiet seconds), the body's beats (upper bones only) and each fist's goal at time t (absent: as keyed).
 */
interface Post { seconds: number; work: boolean; body: readonly Beat[]; hands: (t: number) => Partial<Record<Side, Hold>> }
/** The quiet seconds after an at-ease contact's gesture. */
const EASE_REST = 20;

/** The upper body of the person's stance: what a contact's beats turn further. */
const UPPER: Frame = Object.fromEntries(Object.entries(STAND).filter(([name]) => /^(Spine|Chest|Neck|Head|Clavicle\.[LR])$/.test(name)));
/** Each arm as the stance hangs it, eased off the body: a hand with no goal keeps it. */
const HANGING = Object.fromEntries(SIDES.map(side => [side, Object.fromEntries(Object.entries(STAND)
  .filter(([name]) => new RegExp(`^(UpperArm|Forearm|Hand)\\.${side}$`).test(name)))])) as Readonly<Record<Side, Frame>>;
const HIPS_TURN = fromEuler(STAND.Hips as Euler);
/** A beat: the stance's upper body turned further by `delta`, the fists curled `curl`, the `free` arm hanging. */
const pose = (delta: Readonly<Record<string, Euler>>, curl = 0.7, free?: Side): Frame =>
  ({ ...plus({ ...UPPER, ...(free ? HANGING[free] : {}) }, delta), ...fists(curl) });

/** Eases 0 → 1 over [a, b] and back to 0 over [c, d] (seconds). */
const bump = (t: number, a: number, b: number, c: number, d: number) => {
  const s = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  return s((t - a) / (b - a)) * (1 - s((t - c) / (d - c)));
};
const lerp3 = (a: Vec3, b: Vec3, w: number): Vec3 => [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w];

/**
 * Checking a list on a clipboard: the board up in the left fist at chest height, tipped to the visor, the right fist
 * working down the list (a tick at each line); over the middle the pen pauses above the board's right edge and the
 * board dips while the head comes up. An 8 s loop.
 */
const ledger: Post["hands"] = t => {
  const lowered = bump(t, 3.9, 4.4, 5.5, 6.3), line = t < 5 ? Math.min(1, t / 3.7) : 0;
  const board: Vec3 = [0.11, 1.17 - 0.06 * lowered, 0.27 - 0.03 * lowered];
  const face = unit([0, 0.86 - 0.3 * lowered, -0.5 + 0.2 * lowered]);
  const writing = 1 - bump(t, 3.7, 4.0, 5.9, 6.4);
  const pen: Vec3 = [-0.03 - 0.03 * line + 0.012 * Math.sin((t * TAU * 11) / 8), 1.37 - 0.09 * line, 0.405 - 0.14 * line];
  return {
    L: { at: board, shaft: unit(cross(face, [-1, 0, 0])), facing: face, pole: [1, -0.6, -0.2] },
    R: {
      // The knuckles lead in from the right, continuing the forearm onto the page, the palm toward it (reversing the
      // wrist on the way back to the list, or pointing the grip axis out over the board, folds the fingers into the sleeve).
      at: add(lerp3([-0.14, 1.26, 0.27], pen, writing), [-0.03 * Math.sin(Math.PI * writing), 0.03 * Math.sin(Math.PI * writing), 0]),
      shaft: [0.2, -0.4, -0.8], facing: [0.2, -0.9, 0.3], pole: [-1, 0, -0.2],
    },
  };
};

/**
 * The posts. Goals are in the actor's frame (x toward the contact's left, z ahead, y up from the floor), the hips where
 * the person's stance holds them.
 */
const POSTS: Readonly<Record<string, Post>> = {
  // The shipwright at ease, as her portrait has her: the giant wrench on her right shoulder, the right fist on its grip
  // before her chest and the jaw back over the shoulder, the left arm easy. Partway through she hitches it (a shrug
  // that lifts it off the shoulder and lets it settle), then looks off to her left at the ships.
  MARA_ELLIS: {
    seconds: 7, work: false,
    body: [
      [0, pose({ Spine: [0, 0.03, -0.015], Chest: [-0.03, 0.04, -0.02], Neck: [0, -0.04, 0.02], Head: [0.02, -0.08, 0.02] }, 0.7, "L")],
      [2.2, pose({ Spine: [0.01, 0.04, -0.02], Chest: [-0.02, 0.05, -0.025], Neck: [0.03, -0.06, 0.02], Head: [0.05, -0.1, 0.02], "UpperArm.L": [0.03, 0, 0] }, 0.7, "L")],
      [2.75, pose({ Spine: [0, 0.03, -0.03], Chest: [-0.04, 0.04, -0.04], "Clavicle.R": [0, 0, -0.08], Neck: [0, -0.04, 0.03], Head: [0.02, -0.08, 0.03] }, 0.7, "L")],
      [3.4, pose({ Spine: [0, 0.03, -0.015], Chest: [-0.03, 0.04, -0.02], Neck: [0, -0.02, 0.02], Head: [0.02, -0.04, 0.02] }, 0.7, "L")],
      [4.6, pose({ Spine: [0, 0.05, -0.015], Chest: [-0.04, 0.08, -0.02], Neck: [-0.03, 0.18, 0.01], Head: [-0.02, 0.2, 0.02], "UpperArm.L": [-0.02, 0, 0] }, 0.7, "L"), "hold"],
      [6, pose({ Spine: [0, 0.03, -0.015], Chest: [-0.03, 0.04, -0.02], Neck: [0, -0.02, 0.02], Head: [0.02, -0.05, 0.02] }, 0.7, "L")],
      [7, pose({ Spine: [0, 0.03, -0.015], Chest: [-0.03, 0.04, -0.02], Neck: [0, -0.04, 0.02], Head: [0.02, -0.08, 0.02] }, 0.7, "L")],
    ],
    hands: t => {
      const hitch = bump(t, 2.4, 2.75, 2.85, 3.3);
      // The shaft runs from the fist over the top of the shoulder plate, lifted off it at the hitch.
      const fist: Vec3 = [-0.21, 1.35 + 0.05 * hitch, 0.35 + 0.02 * hitch], shoulder: Vec3 = [-0.27, 1.58 + 0.07 * hitch, -0.02];
      return { R: { at: fist, shaft: unit(sub(shoulder, fist)), facing: [1, -0.2, -0.3], pole: [-0.5, -1, 0.1] } };
    },
  },
  // Checking stock: the clipboard and pen (`ledger`), his head bowed to it; he looks up once, as if someone had asked for something.
  QUARTERMASTER: {
    seconds: 8, work: true,
    body: [
      [0, pose({ Spine: [0.05, 0.03, 0], Chest: [0.06, 0.04, 0], Neck: [0.22, -0.02, 0], Head: [0.18, -0.04, 0.02] })],
      [3.4, pose({ Spine: [0.05, 0.02, 0], Chest: [0.07, 0.03, 0], Neck: [0.24, 0.02, 0], Head: [0.2, 0.03, -0.02] })],
      [4.2, pose({ Spine: [0.02, 0, 0], Chest: [0.0, 0.0, 0], Neck: [-0.02, -0.05, 0], Head: [-0.04, -0.06, 0.03] }), "hold"],
      [5.6, pose({ Spine: [0.02, 0, 0], Chest: [0.0, 0.0, 0], Neck: [-0.02, -0.04, 0], Head: [-0.03, -0.05, 0.03] })],
      [6.4, pose({ Spine: [0.05, 0.03, 0], Chest: [0.06, 0.04, 0], Neck: [0.22, -0.02, 0], Head: [0.18, -0.04, 0.02] })],
      [8, pose({ Spine: [0.05, 0.03, 0], Chest: [0.06, 0.04, 0], Neck: [0.22, -0.02, 0], Head: [0.18, -0.04, 0.02] })],
    ],
    hands: ledger,
  },
  // At the beds: the watering lance stood up in her left fist like a staff, the rose high over her shoulder outside the
  // hat's brim, the right arm easy. She swings it forward and down to water the row ahead, sweeping the rose across it,
  // brings it back up, and looks along the beds.
  JUNO_PARK: {
    seconds: 7.5, work: true,
    body: [
      [0, pose({ Spine: [0, -0.05, 0], Chest: [0, -0.06, -0.01], Neck: [0.05, 0.08, 0], Head: [0.05, 0.1, 0.02] }, 0.7, "R")],
      [2.5, pose({ Spine: [0.04, -0.08, 0], Chest: [0.06, -0.1, -0.01], Neck: [0.18, 0.15, 0], Head: [0.15, 0.2, 0.02], "UpperArm.R": [-0.04, 0, 0] }, 0.7, "R")],
      [4.4, pose({ Spine: [0.04, -0.08, 0], Chest: [0.06, -0.1, -0.01], Neck: [0.16, 0.16, 0], Head: [0.14, 0.2, 0.02], "UpperArm.R": [-0.04, 0, 0] }, 0.7, "R"), "hold"],
      [5.6, pose({ Spine: [0, -0.04, 0], Chest: [0, -0.05, -0.01], Neck: [0, -0.15, 0], Head: [0, -0.2, 0.02] }, 0.7, "R")],
      [7.5, pose({ Spine: [0, -0.05, 0], Chest: [0, -0.06, -0.01], Neck: [0.05, 0.08, 0], Head: [0.05, 0.1, 0.02] }, 0.7, "R")],
    ],
    hands: t => {
      const water = bump(t, 1.6, 2.5, 4.3, 5.2), sweep = 0.16 * Math.sin(((t - 2.5) / 1.8) * Math.PI) * bump(t, 2.3, 2.6, 4.2, 4.5);
      return {
        L: {
          at: lerp3([0.3, 1.02, 0.12], [0.2, 1.06, 0.32], water), shaft: unit(lerp3([0.18, 0.98, 0.06], [0.05 + sweep, -0.25, 0.97], water)),
          facing: [-1, 0, 0.3], pole: [1, -0.3, -0.5],
        },
      };
    },
  },
  // At his bench's vise, welding the drone arm clamped in it: head bowed to the seam, the torch's tip down on it in his
  // right fist, working along it in a small weave. Then he lifts the torch off, straightens to look the bead over, and
  // bends back to it. The left arm easy.
  ADAM_SOL: {
    seconds: 8, work: true,
    body: [
      [0, pose({ Spine: [0.1, 0.02, 0], Chest: [0.12, 0.02, 0], Neck: [0.28, 0.04, 0], Head: [0.2, 0.05, 0] }, 0.7, "L")],
      [4.2, pose({ Spine: [0.1, 0.01, 0], Chest: [0.12, 0, 0], Neck: [0.3, -0.02, 0], Head: [0.22, -0.03, 0] }, 0.7, "L")],
      [5.0, pose({ Spine: [0.02, 0, 0], Chest: [0.02, 0, 0], Neck: [0.08, -0.06, 0], Head: [0.06, -0.08, 0.02] }, 0.7, "L"), "hold"],
      [6.4, pose({ Spine: [0.02, 0, 0], Chest: [0.02, 0, 0], Neck: [0.07, -0.04, 0], Head: [0.05, -0.05, 0.02] }, 0.7, "L")],
      [7.3, pose({ Spine: [0.1, 0.02, 0], Chest: [0.12, 0.02, 0], Neck: [0.28, 0.04, 0], Head: [0.2, 0.05, 0] }, 0.7, "L")],
      [8, pose({ Spine: [0.1, 0.02, 0], Chest: [0.12, 0.02, 0], Neck: [0.28, 0.04, 0], Head: [0.2, 0.05, 0] }, 0.7, "L")],
    ],
    hands: t => {
      const work = 1 - bump(t, 4.3, 5.0, 6.6, 7.4), weave = 0.035 * Math.sin((t * TAU * 7) / 8) * work;
      return {
        R: {
          at: add(lerp3([-0.2, 1.5, 0.4], [-0.14, 1.4, 0.55], work), [weave, 0, 0]),
          // The torch's neck bends down off its grip: a level grip lays the tip down and ahead onto the seam; tipped up,
          // the tip comes up level toward his eyes.
          shaft: unit(lerp3(unit([0.3, 0.5, 0.8]), unit([0.15, 0.08, 1]), work)),
          facing: unit([1, 0.25, 0.1]), pole: [-1, -0.4, -0.4],
        },
      };
    },
  },
  // Running the crane: the pendant remote in his left fist before his belt, its buttons turned up to him, the right arm
  // easy; his head up and round to his right, watching the load swing overhead, he glances down at the box (lifting it
  // a little) and back up.
  IKO_BRANDT: {
    seconds: 6.5, work: true,
    body: [
      [0, pose({ Spine: [-0.02, -0.04, 0], Chest: [-0.04, -0.05, 0], Neck: [-0.05, -0.08, 0], Head: [-0.06, -0.1, 0] }, 0.7, "R")],
      [2.2, pose({ Spine: [-0.02, -0.07, 0], Chest: [-0.05, -0.1, 0], Neck: [-0.08, -0.18, 0], Head: [-0.1, -0.2, 0] }, 0.7, "R"), "hold"],
      [3.1, pose({ Spine: [0.03, -0.02, 0], Chest: [0.04, -0.02, 0], Neck: [0.14, 0.0, 0], Head: [0.12, 0, 0] }, 0.7, "R"), "hold"],
      [4.3, pose({ Spine: [-0.02, -0.04, 0], Chest: [-0.04, -0.05, 0], Neck: [-0.05, -0.06, 0], Head: [-0.06, -0.08, 0] }, 0.7, "R")],
      [6.5, pose({ Spine: [-0.02, -0.04, 0], Chest: [-0.04, -0.05, 0], Neck: [-0.05, -0.08, 0], Head: [-0.06, -0.1, 0] }, 0.7, "R")],
    ],
    hands: t => {
      const glance = bump(t, 2.3, 3.0, 3.4, 4.2);
      return { L: { at: [0.07, 1.1 + 0.04 * glance, 0.27], shaft: unit([0, 0.95, 0.25]), facing: [-1, 0, 0], pole: [1, -0.5, -0.3] } };
    },
  },
  // Tuning a rack's receivers, no tool in hand: his right fist on a dial at chest height, working it back and forth,
  // head bent to it; he reaches up to a second dial and turns it slowly, looking up with it, flicks a switch below, and
  // goes back to the first. The left arm easy. His rounds take him between the receiver rack and the tape cabinet; at
  // each he stops and works (view/actors.ts lets it go while he walks).
  HIGHPORT_SHIPWRIGHT: {
    seconds: 8, work: true,
    body: [
      [0, pose({ Spine: [0.04, 0.02, 0], Chest: [0.05, 0.02, 0], Neck: [0.12, 0.03, 0], Head: [0.1, 0.04, 0] }, 0.7, "L")],
      [2.3, pose({ Spine: [0.04, 0.02, 0], Chest: [0.05, 0.02, 0], Neck: [0.13, 0.02, 0], Head: [0.11, 0.03, 0] }, 0.7, "L")],
      [3.0, pose({ Spine: [0.03, -0.01, 0], Chest: [0.03, -0.02, 0], Neck: [-0.02, -0.03, 0], Head: [-0.04, -0.04, 0] }, 0.7, "L"), "hold"],
      [5.2, pose({ Spine: [0.03, -0.01, 0], Chest: [0.03, -0.02, 0], Neck: [-0.03, -0.03, 0], Head: [-0.05, -0.04, 0] }, 0.7, "L")],
      [6.2, pose({ Spine: [0.06, 0.03, 0], Chest: [0.07, 0.03, 0], Neck: [0.22, 0.04, 0], Head: [0.16, 0.05, 0] }, 0.7, "L"), "hold"],
      [6.9, pose({ Spine: [0.06, 0.03, 0], Chest: [0.07, 0.03, 0], Neck: [0.22, 0.04, 0], Head: [0.16, 0.05, 0] }, 0.7, "L")],
      [8, pose({ Spine: [0.04, 0.02, 0], Chest: [0.05, 0.02, 0], Neck: [0.12, 0.03, 0], Head: [0.1, 0.04, 0] }, 0.7, "L")],
    ],
    hands: t => {
      const dial: Vec3 = [-0.1, 1.36, 0.5], upper: Vec3 = [0.02, 1.52, 0.52], toggle: Vec3 = [-0.14, 1.18, 0.48];
      const up = bump(t, 2.3, 3.0, 5.2, 5.9), down = bump(t, 5.6, 6.2, 6.9, 7.6);
      // The fist's grip axis stands on the dial and rolls about the line to the rack as he turns it; the switch is a
      // short flick of the wrist.
      const roll = 0.45 * Math.sin((t * TAU) / 1.1) * bump(t, 0, 0.3, 1.9, 2.3) + 0.25 * Math.sin((t * TAU) / 2.2) * bump(t, 3.0, 3.3, 4.9, 5.2);
      const flick = 0.5 * bump(t, 6.3, 6.45, 6.55, 6.8);
      return {
        R: {
          at: lerp3(lerp3(dial, upper, up), toggle, down),
          shaft: unit([Math.sin(roll), Math.cos(roll), 0.3 + flick]), facing: [1, 0, 1], pole: [-1, -0.6, -0.2],
        },
      };
    },
  },
};

/** The socket's turn for a hold: the grip axis (+y) along `shaft`, the palm as near `facing` as it can be across it. */
function turnOf(side: Side, { shaft, facing }: Hold) {
  const y = unit(shaft), toward = unit(sub(facing, scale(y, dot(facing, y))));
  const x = side === "L" ? scale(toward, -1) : toward;
  return palm(side, toward, cross(x, y));
}

/** Each working contact's stance, by contact id; every other contact plays the person's own idle (view/actors.ts). */
export const CONTACT_STANCES: Readonly<Record<string, Stance>> = Object.fromEntries(Object.entries(POSTS).map(([id, { seconds, work, body, hands }]) => {
  const beats = timeline(body, { loop: seconds });
  const arms = (posed: Pose, t: number) => {
    // Solved over the hips and root where the person's stance holds them, as the game plays the stance over the idle.
    posed.rot.set(HIPS_TURN, posed.slot("Hips") * 4);
    posed.move.set(STAND.$root!, 0);
    for (const [side, hold] of Object.entries(hands(t)) as [Side, Hold][]) grip(posed, side, { at: hold.at, q: turnOf(side, hold), pole: hold.pole }, 1);
  };
  const idle = act({ id: `person/contact/${id}`, rig: "PERSON", duration: seconds, loop: true, ...keyed(seconds, beats, { loop: true }) }, { arms, armBones: ARMS });
  // While the contact talks (view/actors.ts CONTACT_ATTENTION) its head lets go to meet the player level; one at work
  // stops working altogether, straightening and lowering its tool to stand easy (the fists keep their grip). One at
  // ease keeps its rest, the tool where it lies.
  return [id, { idle, ...(!work && { idleRest: EASE_REST }), braced: work ? [...Object.keys(UPPER), ...ARMS] : ["Neck", "Head"] }];
}));
