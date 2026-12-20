// Old Hoist: the Reactor Heart's named crane robot, on the CRANE rig. The loader's family legs in ochre
// carry a slewing chalk enamel drum body under a dome with one big bright lens eye, chrome ear discs and a chrome crest
// (the named machine's mark), a beacon, a graphite counterweight and a chrome A-frame gantry behind, and as
// its person tool an ochre lattice boom raking up ahead to a chrome sheave, from which an ochre hook block and an open
// hook hang on the cable. The tallest machine on the station: its boom and hook read across the ring. Bones and their
// rest pose are RIGS.CRANE's; +z is forward.
//
// Nothing clips. The body only turns on its slew ring, seated in the pelvis,
// everything else on it standing clear above the pelvis and the hip balls (every lean is the hips',
// `tilt` below). The boom turns about x on its foot, a drum round about the foot pin against the body's
// front, below the eye and clear of it however high the boom rears. The cable hangs from the sheave's axle and swings
// about it, the sheave's cheek behind it out of the swing.
import type { Frame } from "../../src/client/anim/clip";
import type { Blows, MachineClips } from "../../src/client/anim/machines/common";
import type { Vec3 } from "../core/types";
import type { MachinePart } from "./kit/geometry";
import type { ClipKit, GeometryKit, MachineGeometryOf } from "./kit/model";

const SIDES = [["L", 1], ["R", -1]] as const;

/** The boom's foot pin (RIGS.CRANE's Mast bone): the boom turns about x through (y, z). */
const PIN = { y: 1.45, z: 0.4 } as const;
/** The boom's foot chord ends and the boom head (the sheave: RIGS.CRANE's Tool bone, before scale). */
const CHORD = { foot: [0.24, 1.5, 0.5] as Vec3, head: [0.1, 3.08, 1.46] as Vec3 };
const SHEAVE: Vec3 = [0, 3.1, 1.5];
/** The hook's throat: where its sweep and its slam come from. */
export const HOOK: Vec3 = [0, 1.14, 1.5];
/** The body drum on the slew ring; the eye on its front at the face. */
const BODY = { y: 1.62, z: -0.12, radius: 0.45, height: 0.72 } as const;
export const FACE: Vec3 = [0, 1.79, 0.31];

/** A hoist's parts: the named machine's, which a variant repaints and adds to (build/machines/trail-picker.ts). */
export function hoistParts(kit: GeometryKit): MachinePart[] {
  const { band, box, dome, drum, eye, ring, rod, rounded, roundedBox, sphere, subtract, walkerLegs } = kit;
  const out = walkerLegs("ochre");
  const add = (part: MachinePart) => out.push(part);

  // ---- body (Cab): a slewing ring, the enamel drum and dome, the bright eye, grille, crest, beacon, counterweight ----
  add({ name: "slew-ring", bone: "Cab", paint: "graphite", on: "pelvis", solid: drum(0.42, 0.14, 0.03, [0, 1.24, 0], "y", 14) });
  add({ name: "body", bone: "Cab", paint: "chalk", on: "slew-ring", solid: drum(BODY.radius, BODY.height, 0.1, [0, BODY.y, BODY.z], "y", 14) });
  add({ name: "dome", bone: "Cab", paint: "chalk", on: "body", solid: dome(BODY.radius - 0.02, 0.24, [0, BODY.y + BODY.height / 2 - 0.04, BODY.z], "y", 14) });
  add({ name: "dome-band", bone: "Cab", paint: "chrome", on: "body", solid: band(BODY.radius - 0.012, 0.024, [0, BODY.y + BODY.height / 2 - 0.04, BODY.z], "y", 12) });
  add({ name: "skirt-band", bone: "Cab", paint: "chrome", on: "body", solid: band(BODY.radius - 0.004, 0.022, [0, BODY.y - BODY.height / 2 + 0.04, BODY.z], "y", 12) });
  // The eye stands high on the drum, over the boom's foot, so the hook block hanging ahead never hides it.
  out.push(...eye("eye", "Cab", "body", [FACE[0], FACE[1], BODY.z + BODY.radius - 0.02], 0.135, "z"));
  add({ name: "crest", bone: "Cab", paint: "chrome", on: "dome", solid: rounded([[0, 2.12, -0.45], [0, 2.26, -0.2], [0, 2.2, 0.05], [0, 2.08, 0.14]], 0.035, 12) });
  add({ name: "beacon-base", bone: "Cab", paint: "chrome", on: "dome", solid: drum(0.07, 0.08, 0.02, [0.24, 2.08, -0.06], "y", 12) });
  add({ name: "beacon", bone: "Cab", paint: "terracotta", on: "beacon-base", solid: dome(0.075, 0.1, [0.24, 2.11, -0.06], "y", 12) });
  add({ name: "counterweight", bone: "Cab", paint: "graphite", on: "body", solid: roundedBox([1.1, 0.6, 0.44], 0.12, [0, 1.56, -0.72]) });
  add({ name: "weight-band", bone: "Cab", paint: "chrome", on: "counterweight", solid: roundedBox([1.12, 0.06, 0.46], 0.025, [0, 1.36, -0.72]) });
  for (const [side, dx] of SIDES) {
    add({ name: `ear.${side}`, bone: "Cab", paint: "chrome", on: "body", solid: drum(0.1, 0.08, 0.025, [dx * BODY.radius, 1.72, BODY.z], "x", 12) });
    add({ name: `gantry.${side}`, bone: "Cab", paint: "chrome", on: "dome", solid: rod([dx * 0.3, 1.96, -0.42], [dx * 0.08, 2.62, -0.2], 0.035, 12) });
  }
  add({ name: "apex", bone: "Cab", paint: "ochre", on: "gantry.L", solid: rounded([[-0.1, 2.64, -0.2], [0.1, 2.64, -0.2]], 0.06, 12) });

  // ---- the boom (Mast): an ochre lattice raking up ahead of the body, laced between its chords, to the sheave ----
  add({ name: "boom-foot", bone: "Mast", paint: "graphite", on: "body", solid: drum(0.13, 0.56, 0.04, [0, PIN.y, PIN.z], "x", 14) });
  add({ name: "boom-pin", bone: "Mast", paint: "chrome", on: "boom-foot", solid: drum(0.06, 0.7, 0.02, [0, PIN.y, PIN.z], "x", 12) });
  for (const [side, dx] of SIDES)
    add({ name: `chord.${side}`, bone: "Mast", paint: "ochre", on: "boom-foot",
      solid: rod([dx * CHORD.foot[0], CHORD.foot[1], CHORD.foot[2]], [dx * CHORD.head[0], CHORD.head[1], CHORD.head[2]], 0.06, 12) });
  const along = (t: number, dx: number): Vec3 => [dx * (CHORD.foot[0] + (CHORD.head[0] - CHORD.foot[0]) * t),
    CHORD.foot[1] + (CHORD.head[1] - CHORD.foot[1]) * t, CHORD.foot[2] + (CHORD.head[2] - CHORD.foot[2]) * t];
  [0.2, 0.45, 0.7].forEach((t, i) => {
    add({ name: `lacing-${i}`, bone: "Mast", paint: "graphite", on: "chord.L", solid: rod(along(t, 1), along(t, -1), 0.028, 8) });
    add({ name: `brace-${i}`, bone: "Mast", paint: "graphite", on: "chord.L", solid: rod(along(t, 1), along(t + 0.2, -1), 0.022, 8) });
  });
  add({ name: "sheave", bone: "Mast", paint: "chrome", on: "chord.L", solid: drum(0.16, 0.3, 0.05, SHEAVE, "x", 12) });
  add({ name: "sheave-cheek", bone: "Mast", paint: "ochre", on: "sheave", solid: roundedBox([0.34, 0.22, 0.2], 0.06, [0, SHEAVE[1] - 0.02, SHEAVE[2] - 0.15]) });
  add({ name: "boom-lamp", bone: "Mast", paint: "chrome", on: "sheave-cheek", solid: dome(0.06, 0.05, [0, SHEAVE[1] + 0.07, SHEAVE[2] - 0.15], "y", 12) });

  // ---- the hook (Tool): cable, hook block with chrome cheeks, and the open hook ----
  add({ name: "cable", bone: "Tool", paint: "graphite", on: "sheave", solid: drum(0.026, 1.3, 0.008, [0, 2.45, SHEAVE[2]], "y", 8) });
  add({ name: "block", bone: "Tool", paint: "ochre", on: "cable", solid: roundedBox([0.38, 0.4, 0.3], 0.1, [0, 1.7, SHEAVE[2]]) });
  for (const [side, dx] of SIDES)
    add({ name: `block-cheek.${side}`, bone: "Tool", paint: "chrome", on: "block", solid: dome(0.13, 0.04, [dx * 0.18, 1.7, SHEAVE[2]], dx > 0 ? "x" : "-x", 12) });
  add({ name: "block-band", bone: "Tool", paint: "hazard", on: "block", solid: roundedBox([0.39, 0.08, 0.31], 0.035, [0, 1.82, SHEAVE[2]]) });
  add({ name: "shank", bone: "Tool", paint: "chrome", on: "block", solid: drum(0.06, 0.34, 0.015, [0, 1.4, SHEAVE[2]], "y", 12) });
  add({ name: "shank-ball", bone: "Tool", paint: "chrome", on: "shank", solid: sphere(0.08, [0, 1.32, SHEAVE[2]], 12) });
  // The hook: a thick ring opened toward the front and the top, so it reads as a hook, not a loop.
  add({ name: "hook", bone: "Tool", paint: "ochre", on: "shank-ball",
    solid: subtract(ring(0.09, 0.19, 0.12, 0.03, HOOK, "x", 12), box([0.3, 0.2, 0.2], 0.02, [0, HOOK[1] + 0.1, HOOK[2] + 0.12])) });
  return out;
}

// ---- clips -------------------------------------------------------------------------------------------------------------
// It walks its rounds and runs a chase, each gait authored at its enemy pace, the boom and the hook riding it; it steps
// round on the spot. In a fight it holds its boom a little raised, breathing. Its SWING either winds the cab and sweeps the
// hook across, or rears the boom and drops the hook onto the target; it flinches from the side a blow lands on. It winds its
// cab against the HOOK sweep and swings through, the hook lagging; its QUAKE rears the boom and stamps, and its
// MAGNETIC_HOOK rears the boom and throws the hook straight out. Dying, the knees buckle and the body folds forward onto its
// lowered support, without toppling.
//
// The cab only ever turns on its slew ring (seated in the pelvis, so any tilt would sink the ring into it): every lean,
// flinch and slump tilts the hips instead, the thighs turned back under them so the legs stand where they were (`tilt`). A
// release holds the windup's aim through its strike, so the cab never swings round while the hook is down among the legs.
const RIG = "CRANE";
const SCALE = 1.45;

const REST: Frame = {
  Hips: [0, 0, 0], "Thigh.L": [0, 0, 0], "Shin.L": [0, 0, 0], "Foot.L": [0, 0, 0], "Thigh.R": [0, 0, 0], "Shin.R": [0, 0, 0], "Foot.R": [0, 0, 0],
  Cab: [0, 0, 0], Mast: [0, 0, 0], Tool: [0, 0, 0], $root: [0, 0, 0],
};
/**
 * What the gait carries, at the run (radians, scaled with the pace): the boom reared `rear` against the lean and nodding
 * `mast` with the bob, the hook trailing `trail` and swinging `tool` after it, and swaying `swing` across.
 */
interface Carry { rear: number; mast: number; trail: number; tool: number; swing: number }

/**
 * A hoist's clips under the id prefix `P`, its gaits and its hips' leans keyed to its own `SCALE`. A smaller build of the
 * body runs and dashes on strides `stretch` times as long for its size, so its legs keep a cadence a captain can read at
 * the same enemy paces.
 */
export function hoistClips(kit: ClipKit, P: string, SCALE: number, stretch = 1): MachineClips {
  const {
    deaths, defineClip, deriveClip, ENEMY_SPEED, flinches, kick, loop, mirrored, plus, ready, release, response, RIGS, stagger, swing, TAU, walkerGaits, windup,
  } = kit;
  /** A leg's hip swing and knee lift, the foot kept level. */
  const leg = (side: "L" | "R", thigh: number, knee: number): Frame =>
    ({ [`Thigh.${side}`]: [thigh, 0, 0], [`Shin.${side}`]: [knee, 0, 0], [`Foot.${side}`]: [-thigh - knee, 0, 0] });
  /** The body leaning `pitch` forward and rolling `roll` toward its left on its hips, the thighs turned back under them. */
  const tilt = (pitch: number, roll = 0): Frame =>
    ({ Hips: [pitch, 0, roll], "Thigh.L": [-pitch, 0, -roll], "Thigh.R": [-pitch, 0, -roll] });
  /** A release holds the windup's aim through the strike, then turns back to its target as it recovers. */
  const AIM_HELD = { lockAim: [[0, 1], [0.35, 1], [1, 0]] } as const;
  /**
   * An additive lean (a swing's, a flinch's): `tilt`, the root carried so the hip joints, which sit below the hips' pivot,
   * stay over the planted soles rather than rocking them along the floor.
   */
  const HIP_DROP = -RIGS.WALKER.bones.find(bone => bone.name === "Thigh.L")!.position[1];
  const lean = (pitch: number): Frame => ({ ...tilt(pitch), $root: [0, 0, HIP_DROP * Math.sin(pitch) * SCALE] });
  /**
   * A blow from ahead pitches the body back with the boom and the hook flung up; one from behind pitches it forward, the
   * boom thrown down; one on its left slews the cab away.
   */
  const blows: Blows = {
    front: { ...lean(-0.14), Mast: [-0.35, 0, 0], Tool: [-0.39, 0, 0] },
    back: { ...lean(0.11), Mast: [0.17, 0, 0], Tool: [0.28, 0, 0] },
    left: { Cab: [0, -0.42, 0], Mast: [-0.14, 0, 0], Tool: [0, 0, 0.35] },
  };
  /**
   * Its gaits, one at each enemy pace, so none ever plays faster or slower than it was authored: `stride` model
   * metres a cycle, each foot down `duty` of it (the left's stance centred on u = 0, the right's on 0.5, so the gaits blend
   * in step) and lifted `lift` through its swing, `ease` setting how gently it leaves and meets the floor (2 eases it,
   * 1 drives it straight up and down, a run's tread). A sole travels only its stance's share of the stride under the
   * body (a run's float carries the rest), so the legs stay clear of the boom however fast it goes. A sole
   * leaves the floor at `leave` of the stance's backward speed and meets it at `land` of it (1 whole: a walk's soft plant
   * and lift; less keeps a run's swing from flinging the foot past its reach, the sole gripping as it lands and peeling
   * off as it goes). The body crouches `crouch` and bobs `bob` twice a cycle (+: highest over the
   * planted foot, a walk's vault; −: lowest, a run's spring), sways `sway` over the planted foot, leans `lean` into the
   * travel and twists `twist` with the stride, the cab turned back against it so its load rides steady.
   */
  const GAITS = [
    { name: "walk", speed: ENEMY_SPEED.walk, stride: 1.2, duty: 0.6, lift: 0.1, ease: 2, leave: 1, land: 1, crouch: 0.07, bob: 0.008, sway: 0.03, lean: 0.03, twist: 0.05 },
    { name: "run", speed: ENEMY_SPEED.run, stride: 2.6 * stretch, duty: 0.22, lift: 0.1, ease: 1, leave: 0.7, land: 0.45, crouch: 0.07, bob: -0.015, sway: 0.015, lean: 0.05, twist: 0.08 },
    { name: "dash", speed: ENEMY_SPEED.dash, stride: 4.2 * stretch, duty: 0.13, lift: 0.1, ease: 1, leave: 0.5, land: 0.2, crouch: 0.06, bob: -0.012, sway: 0.008, lean: 0.06, twist: 0.05 },
  ] as const;
  // Dying, the slump lifts the boom `mast` (radians, up) clear of the floor.
  const mast = -0.6;
  const carried: Carry = { rear: 0.04, mast: 0.015, trail: 0.14, tool: 0.06, swing: 0.08 };

  const idle = defineClip({ id: `${P}/idle`, rig: RIG, duration: 14, loop: true, ...loop(14, u => plus(REST, tilt(Math.sin(TAU * u * 2 + 1.4) * 0.015))) });
  const gaits = walkerGaits(P, RIG, SCALE, GAITS, REST);
  const carry = defineClip({ id: `${P}/carry`, rig: RIG, duration: 1, loop: true, additive: true, speed: ENEMY_SPEED.run, ...loop(24, u => ({
    Mast: [-carried.rear + carried.mast * Math.sin(2 * TAU * u - 1.2), 0, 0],
    Tool: [-carried.trail + carried.tool * Math.sin(2 * TAU * u - 2.2), 0, carried.swing * Math.sin(TAU * u - 1.4)],
  })) });
  /** Stepping round on the spot, toward the left: each foot lifted and set down in turn, the hips leading. 0.8 rad/s. */
  const turnLeft = defineClip({ id: `${P}/turn-left`, rig: RIG, duration: 1.2, loop: true, ...loop(16, u => {
    const liftL = Math.max(0, Math.sin(TAU * u)), liftR = Math.max(0, -Math.sin(TAU * u));
    return { ...plus(REST, { Hips: [0, 0.08, 0], Cab: [0, 0.05, 0], $root: [0, -0.02 * (liftL + liftR), 0] }),
      ...leg("L", -0.3 * liftL, 0.5 * liftL), ...leg("R", -0.3 * liftR, 0.5 * liftR) };
  }) });
  const turn = { left: turnLeft, right: deriveClip(`${P}/turn-right`, () => mirrored(turnLeft.def, `${P}/turn-right`)), rate: 0.8 };

  /** The hook sweep: the cab wound round against it, the hook swung out the other way, then swung through. */
  const HOOK_WIND: Frame = { Cab: [0, -0.75, 0], Mast: [-0.15, 0, 0], Tool: [0, 0, 0.375] };
  const HOOK_SWEEP: Frame = { Cab: [0, 0.75, 0], Tool: [0, 0, -0.375] };
  /**
   * The quake: the boom reared with the hook flung out ahead, then slammed down as it stamps, the hook swinging on to
   * hang about plumb, clear of the boom.
   */
  const QUAKE_WIND: Frame = { $root: [0, 0.14, 0], Mast: [-0.55, 0, 0], Tool: [-0.5, 0, 0] };
  const QUAKE: Frame = { $root: [0, -0.16, 0], ...plus(tilt(0.1), { "Thigh.L": [0, 0, 0.16], "Thigh.R": [0, 0, -0.16] }), Mast: [0.25, 0, 0], Tool: [-0.2, 0, 0] };
  /** The magnet's lash: the boom reared and the hook drawn back, then thrown straight out ahead. */
  const LASH_WIND: Frame = { $root: [0, 0.06, 0], Mast: [-0.5, 0, 0], Tool: [-0.4, 0, 0] };
  const LASH: Frame = { $root: [0, -0.04, 0.05], Mast: [0.22, 0, 0], Tool: [0.2, 0, 0] };
  /** A swing winds the cab right round, the hook swung out, then sweeps it across as the body leans in, the hook trailing. */
  const SWING_SWEEP = swing(`${P}/swing-sweep`, RIG, "SWING", "Tool", {
    cock: { ...lean(-0.07), Cab: [0, -1, 0], Mast: [-0.15, 0, 0], Tool: [0, 0, 0.5] },
    contact: { ...lean(0.06), Cab: [0, 0.55, 0], Mast: [0.02, 0, 0], Tool: [0, 0, -0.3] },
    through: { ...lean(0.09), Cab: [0, 1.05, 0], Mast: [0.06, 0, 0], Tool: [0, 0, -0.55] },
  });
  /** Or it rears the body and the boom with the hook drawn back, then leans in and drops the hook onto the target. */
  const SWING_DROP = swing(`${P}/swing-drop`, RIG, "SWING", "Tool", {
    cock: { ...lean(-0.05), Cab: [0, 0.15, 0], Mast: [-0.55, 0, 0], Tool: [-0.6, 0, 0] },
    contact: { ...lean(0.04), Cab: [0, -0.06, 0], Mast: [0.2, 0, 0], Tool: [-0.1, 0, 0] },
    through: { ...lean(0.12), Cab: [0, -0.1, 0], Mast: [0.3, 0, 0], Tool: [0.3, 0, 0] },
  });
  return {
    idle, forward: gaits, turn, carry,
    // Additive walker motion may pitch the hips only through `tilt`, the thighs counter-turned the same amount, so
    // planted soles stay put; it never rolls them, moves the root or keys the shins and feet.
    stagger: stagger(`${P}/stagger`, RIG, { Cab: [0, 0.08, 0], Mast: [-0.15, 0, 0], Tool: [-0.05, 0, 0] }),
    hits: flinches(P, RIG, blows),
    recoil: kick(`${P}/recoil`, RIG, 1 / 6, { Mast: [-0.05, 0, 0], Tool: [-0.05, 0, 0] }),
    // Dying, its boom rears short of the eye. Under way the boom rides back against the lean and the hook trails and
    // swings after the stride.
    death: deaths(P, RIG, REST, {
      blow: { Mast: [-0.05, 0, 0], Tool: [-0.06, 0, 0] },
      // Fold onto the bent legs, keeping the mast clear rather than rotating the entire wreck over the boom.
      slump: { ...plus(tilt(0.4), plus(leg("L", -0.5, 1.3), leg("R", -0.5, 1.3))), Cab: [0, 0.2, 0], Mast: [mast, 0, 0], Tool: [-0.2, 0, 0], $root: [0, -0.25, 0] },
      impact: { Mast: [-0.025, 0, 0], Tool: [-0.035, 0, 0] },
    }),
    aim: { yaw: { Cab: 0.6 }, limits: [1.2, 0] },
    // At the ready: the boom a little raised, the hook swaying.
    ready: ready(`${P}/ready`, RIG, 2.4, { Mast: [-0.06, 0, 0], Tool: [0, 0, 0] }, { Mast: [-0.03, 0, 0], Tool: [0, 0, 0.09] }),
    windups: {
      HOOK: windup(`${P}/hook`, RIG, REST, HOOK_WIND, HOOK_SWEEP),
      QUAKE: windup(`${P}/quake`, RIG, REST, QUAKE_WIND, QUAKE),
      MAGNETIC_HOOK: windup(`${P}/lash`, RIG, REST, LASH_WIND, LASH),
    },
    releases: {
      // The hook swings on after the cab, lagging and damping out.
      HOOK: release(`${P}/hook-release`, RIG, REST, HOOK_SWEEP, u => ({ Tool: [0, 0, Math.sin(u * TAU) * response(u) * 0.22] }), AIM_HELD),
      QUAKE: release(`${P}/quake-release`, RIG, REST, QUAKE, undefined, AIM_HELD),
      MAGNETIC_HOOK: release(`${P}/lash-release`, RIG, REST, LASH, u => ({ Tool: [Math.sin(u * TAU) * response(u) * 0.2, 0, 0] }), AIM_HELD),
    },
    swings: { SWING: [SWING_SWEEP, SWING_DROP] },
  };
}

/** Part pairs that touch by design (`*` any run of characters): joints seated in sockets, wheels under fenders. The clearance gate lets them sink no deeper than at rest. */
export const HOIST_CONTACTS: readonly (readonly [string, string])[] = [
  // The loader's legs: each joint's ball in its socket or kissed by the link above it.
  ["hip.*", "pelvis"], ["knee.*", "thigh.*"], ["ankle.*", "shin.*"],
  // The slew ring seated in the pelvis; the boom's foot drum turning on its pin against the body's front.
  ["slew-ring", "pelvis"], ["boom-foot", "body"],
  // The cable hangs from the sheave's axle, swinging about it.
  ["cable", "sheave"],
];

export const rig = RIG;
export const scale = SCALE;
export const contacts = HOIST_CONTACTS;
export const clips = (kit: ClipKit): MachineClips => hoistClips(kit, "old-hoist", SCALE);
export const geometry: MachineGeometryOf = kit => ({
  parts: () => hoistParts(kit),
  anchors: {
    muzzle: { bone: "Tool", at: HOOK },
    head: { bone: "Cab", at: FACE },
  },
});
