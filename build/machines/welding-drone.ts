// The Welding Drone: a small, fast hover drone, on the HOVER rig. A chalk enamel ball
// ringed in chrome under two rotors raised on chrome booms like ears, a dark welding-mask visor with one big lens eye
// (red: it is hostile), a whip antenna, twin terracotta gas bottles on its back, two little chrome grabs, and as its
// person tool an oversized ochre torch under the chin in chrome cooling rings, its tip glowing hot. Beside the
// sprayer's egg between side ducts it reads as a ball with ears. Bones and their rest pose are RIGS.HOVER's; the
// client floats it (view/actors.ts); +z is forward.
//
// Nothing clips. Its visor is wrapped on the ball, so it has no head of its
// own: the visor, eye and brow ride the Body, and the drone looks round by turning its whole body (its idle and aim, below).
// The torch hangs on a graphite hinge drum about the Tool's axle, seated under the chin, the torch itself starting ahead
// of the shell so it lifts and lunges clear of it; each grab swings on a chrome hip ball seated where the shell meets its
// belly pan, outboard of the torch (both swing about x, so they clear each other by lying apart along x).
import type { Frame } from "../../src/client/anim/clip";
import type { Blows, MachineClips } from "../../src/client/anim/machines/common";
import type { Vec3 } from "../core/types";
import type { MachinePart } from "./kit/geometry";
import type { ClipKit, GeometryKit, MachineGeometryOf } from "./kit/model";

const SIDES = [["L", 1], ["R", -1]] as const;
/** Rotor centres: on RIGS.HOVER's Fan axes (x ±0.38), raised above the shell. */
const FAN = { x: 0.38, y: 1.0, outer: 0.17, inner: 0.13, depth: 0.08 } as const;
const BALL: Vec3 = [0, 0.8, 0];
const RADIUS = 0.24;
/** RIGS.HOVER's pivots: each Arm's at its hip ball, the Tool's on its hinge drum's axle (along x). */
export const HIP = { x: 0.13, y: 0.63, z: 0.1 } as const;
export const HINGE: Vec3 = [0, 0.65, 0.22];
const TORCH_Y = HINGE[1];
/** The torch's tip, where the flame and the spark lunge come from. */
const MUZZLE: Vec3 = [0, TORCH_Y, 0.68];
const FACE: Vec3 = [0, 0.84, 0.25];

function parts(kit: GeometryKit): MachinePart[] {
  const { band, box, dome, drum, eye, lathe, ring, rod, rounded, roundedBox, sphere } = kit;
  const out: MachinePart[] = [];
  const add = (part: MachinePart) => out.push(part);

  // ---- shell (Body): the enamel ball, a chrome equator, a graphite belly pan, the gas bottles and the antenna ----
  add({ name: "shell", bone: "Body", paint: "chalk", solid: sphere(RADIUS, BALL, 14) });
  add({ name: "equator", bone: "Body", paint: "chrome", on: "shell", solid: band(RADIUS, 0.016, [BALL[0], BALL[1] - 0.03, BALL[2]], "y", 12) });
  add({ name: "belly", bone: "Body", paint: "graphite", on: "shell", solid: dome(0.165, 0.08, [0, 0.62, 0], "-y", 12) });
  for (const [side, dx] of SIDES) {
    add({ name: `bottle.${side}`, bone: "Body", paint: "terracotta", on: "shell",
      solid: lathe([[0, 0], [0.055, 0.02], [0.07, 0.08], [0.07, 0.2], [0.05, 0.27], [0, 0.29]], [dx * 0.11, 0.66, -0.24], "y", 12) });
    add({ name: `bottle-cap.${side}`, bone: "Body", paint: "chrome", on: `bottle.${side}`, solid: drum(0.03, 0.06, 0.01, [dx * 0.11, 0.96, -0.24], "y", 12) });
    add({ name: `bottle-strap.${side}`, bone: "Body", paint: "chrome", on: `bottle.${side}`, solid: band(0.071, 0.01, [dx * 0.11, 0.8, -0.24], "y", 12) });
  }
  add({ name: "antenna", bone: "Body", paint: "chrome", on: "shell", solid: rod([0.05, 0.98, -0.1], [0.08, 1.3, -0.2], 0.009, 8) });
  add({ name: "antenna-tip", bone: "Body", paint: "terracotta", on: "antenna", solid: sphere(0.028, [0.08, 1.31, -0.2], 12) });

  // ---- rotors (Body booms and ducts, Fan hubs and blades): raised on chrome booms so the pair stands up like ears ----
  for (const [side, dx] of SIDES) {
    add({ name: `boom.${side}`, bone: "Body", paint: "chrome", on: "shell", solid: rod([dx * 0.12, 0.9, 0], [dx * (FAN.x - FAN.inner + 0.02), FAN.y - 0.02, 0], 0.022, 10) });
    add({ name: `duct.${side}`, bone: "Body", paint: "graphite", on: `boom.${side}`, solid: ring(FAN.inner, FAN.outer, FAN.depth, 0.015, [dx * FAN.x, FAN.y, 0], "y", 12) });
    add({ name: `lip.${side}`, bone: "Body", paint: "chrome", on: `duct.${side}`, solid: band(FAN.outer - 0.005, 0.014, [dx * FAN.x, FAN.y + FAN.depth / 2, 0], "y", 12) });
    add({ name: `spar.${side}`, bone: "Body", paint: "graphite", on: `duct.${side}`, solid: box([2 * FAN.outer - 0.02, 0.025, 0.035], 0.01, [dx * FAN.x, FAN.y - 0.02, 0]) });
    add({ name: `hub.${side}`, bone: `Fan.${side}`, paint: "chrome", on: `spar.${side}`, solid: dome(0.038, 0.04, [dx * FAN.x, FAN.y - 0.015, 0], "y", 12) });
    add({ name: `blades.${side}`, bone: `Fan.${side}`, paint: "graphite", on: `hub.${side}`,
      solid: box([2 * FAN.inner - 0.03, 0.014, 0.045], 0.006, [dx * FAN.x, FAN.y + 0.005, 0], [0, 45, 0])
        .add(box([2 * FAN.inner - 0.03, 0.014, 0.045], 0.006, [dx * FAN.x, FAN.y + 0.005, 0], [0, -45, 0])) });
  }

  // ---- the face (Body): a curved welding visor wrapped on the ball, the big red eye in it, a chrome brow ----
  add({ name: "mask", bone: "Body", paint: "visor", on: "shell",
    solid: sphere(RADIUS + 0.018, BALL, 32).intersect(roundedBox([0.38, 0.2, 0.3], 0.04, [0, FACE[1], 0.2])) });
  out.push(...eye("eye", "Body", "mask", [FACE[0], FACE[1], FACE[2] - 0.005], 0.07, "z"));
  add({ name: "brow", bone: "Body", paint: "chrome", on: "mask", solid: rounded([[-0.14, 0.95, 0.19], [0, 0.97, 0.22], [0.14, 0.95, 0.19]], 0.018, 10) });

  // ---- grabs (Arm.L, Arm.R): two short chrome arms with rubber-tipped fingers, each swinging on a hip ball under the shell ----
  for (const [side, dx] of SIDES) {
    add({ name: `hip.${side}`, bone: `Arm.${side}`, paint: "chrome", on: "shell", solid: sphere(0.034, [dx * HIP.x, HIP.y, HIP.z], 16) });
    add({ name: `claw.${side}`, bone: `Arm.${side}`, paint: "chrome", on: `hip.${side}`, solid: rod([dx * 0.137, 0.614, 0.12], [dx * 0.18, 0.52, 0.24], 0.018, 10) });
    add({ name: `claw-tip.${side}`, bone: `Arm.${side}`, paint: "rubber", on: `claw.${side}`, solid: rounded([[dx * 0.16, 0.52, 0.24], [dx * 0.19, 0.49, 0.3]], 0.026, 10) });
  }

  // ---- the torch (Tool): a graphite hinge drum, a fat ochre torch in chrome rings, a chrome nozzle and its hot tip ----
  add({ name: "torch-mount", bone: "Tool", paint: "graphite", on: "shell", solid: drum(0.06, 0.13, 0.02, HINGE, "x") });
  add({ name: "torch", bone: "Tool", paint: "ochre", on: "torch-mount", solid: lathe([[0, 0], [0.055, 0], [0.065, 0.1], [0.05, 0.31], [0, 0.31]], [0, TORCH_Y, 0.27], "z", 12) });
  for (const [i, z] of [0.34, 0.43, 0.52].entries())
    add({ name: `torch-ring-${i}`, bone: "Tool", paint: "chrome", on: "torch", solid: band(0.062 - i * 0.004, 0.012, [0, TORCH_Y, z], "z", 12) });
  add({ name: "nozzle", bone: "Tool", paint: "chrome", on: "torch", solid: lathe([[0, 0], [0.045, 0], [0.025, 0.1], [0, 0.1]], [0, TORCH_Y, 0.56], "z", 12) });
  add({ name: "flame", bone: "Tool", paint: { glow: "cell" }, on: "nozzle", solid: sphere(0.024, [0, TORCH_Y, 0.665], 12) });
  return out;
}

// ---- clips -------------------------------------------------------------------------------------------------------------
// The drone bobs in its hover, tilts into its travel and banks across it; in a fight it holds its torch up, the
// stabilisers breathing. Its SPATTER auto either lunges its torch in or sweeps it across. It cocks back and flares its
// torch out all round (SPARK). A blow knocks it back or rolls it away from the side it lands on. Dying, its fans spin
// down and it drops onto its hull with one small landing response. Its visor is wrapped on its ball, so it looks round
// by turning its whole body. The grabs and the torch only swing about x, on their hip balls and hinge drum.
const RIG = "HOVER";
const P = "welding-drone";
/** Its hover height. */
const HOVER = 0.06;
export const REST: Frame = { Body: [0, 0, 0], Sensor: [0, 0, 0], "Arm.L": [0, 0, 0], "Arm.R": [0, 0, 0], Tool: [0, 0, 0], $root: [0, HOVER, 0] };
/** The fans' idle spin, radians a second; winding up they run at 40. */
const FAN_SPIN = 19, FAN_WINDUP = 40 / FAN_SPIN;
const IDLING = { fan: [[0, 1]] } as const;
/** Through a windup the fans strain and the tool's glow comes up; through its release both fall back. */
export const CHARGED = { fan: [[0, 1], [0.3, FAN_WINDUP]], glow: [[0, 0], [0.4, 1]] } as const;
export const RELEASED = { fan: [[0, FAN_WINDUP], [1, 1]], glow: [[0, 1], [1, 0]] } as const;

const built = new WeakMap<ClipKit, MachineClips>();
/** The welder's clips, built once: a variant that extends them (build/machines/claim-guard.ts) plays the very same clips it does not replace. */
export function welderClips(kit: ClipKit): MachineClips {
  let clips = built.get(kit);
  if (!clips) built.set(kit, clips = author(kit));
  return clips;
}
function author(k: ClipKit): MachineClips {
  const { deathCurve, deaths, defineClip, ENEMY_SPEED, flinches, kick, lookAt, loop, MACHINE_DEATH, plus, ready, release, spin, stagger, swing, TAU, windup } = k;

  const idle = defineClip({ id: `${P}/idle`, rig: RIG, duration: 14, loop: true, ...loop(28, u => {
    const bob = Math.sin(TAU * u * 3), settle = Math.sin(TAU * u * 2 + 1.4);
    return plus(REST, { Body: [settle * 0.025, lookAt(u, [[0, 0], [0.15, 0], [0.25, -0.14], [0.45, -0.12], [0.55, 0.02], [0.65, 0.14], [0.85, 0.12], [0.95, 0], [1, 0]]), 0], $root: [0, bob * 0.035, 0] });
  }), curves: IDLING });
  /**
   * Travelling at `speed`: tilted into the travel by `pitch` and banked across it by `roll` (per m/s), the legs swinging
   * once every `stride` metres.
   */
  const travel = (name: string, speed: number, stride: number, pitch: number, roll: number) => defineClip({
    id: `${P}/${name}-${speed}`, rig: RIG, duration: stride / speed, loop: true, speed,
    ...loop(12, u => {
      const sway = Math.sin(TAU * u);
      return plus(REST, { Body: [pitch * speed, 0, roll * speed], "Arm.L": [sway * 0.07, 0, 0], "Arm.R": [-sway * 0.07, 0, 0] });
    }),
    curves: IDLING,
  });
  /** A direction's travel at the walk and the run (hovering machines never dash). */
  const paces = (name: string, pitch: number, roll: number) =>
    [travel(name, ENEMY_SPEED.walk, 2.7, pitch, roll), travel(name, ENEMY_SPEED.run, 5.6, pitch, roll)];

  /** The windup: the body tilts back, the torch lifts and the stabilisers tuck in under the straining fans. */
  const WIND: Frame = { Body: [-0.3, 0, 0], Tool: [-0.4, 0, 0], "Arm.L": [-0.28, 0, 0], "Arm.R": [-0.28, 0, 0] };
  /** The drone's spark rises on its fans, stabilisers thrown wide, as the torch flares round it. */
  const SPARK: Frame = { Body: [0.04, 0, 0], Tool: [0.3, 0, 0], "Arm.L": [0.35, 0, 0], "Arm.R": [0.35, 0, 0], $root: [0, 0.16, 0] };
  // The welder rears with its torch drawn up and lunges in behind it, nose down, the stabilisers kicking back.
  const spatters = [
    swing(`${P}/spatter-lunge`, RIG, "SPATTER", "Tool", {
      cock: { Body: [-0.45, 0, 0], Tool: [-0.46, 0, 0], "Arm.L": [-0.4, 0, 0], "Arm.R": [-0.4, 0, 0], $root: [0, 0.1, -0.1] },
      contact: { Body: [0.4, 0, 0], Tool: [-0.05, 0, 0], "Arm.L": [0.25, 0, 0], "Arm.R": [0.25, 0, 0], $root: [0, -0.03, 0.15] },
      through: { Body: [0.52, 0, 0], Tool: [0.2, 0, 0], "Arm.L": [0.38, 0, 0], "Arm.R": [0.38, 0, 0], $root: [0, -0.05, 0.45] },
    }),
    // Or it winds right round and sweeps the torch across in front of it, banking through the sweep.
    swing(`${P}/spatter-sweep`, RIG, "SPATTER", "Tool", {
      cock: { Body: [-0.15, -0.65, -0.3], Tool: [-0.2, 0, 0], "Arm.L": [0.3, 0, 0], "Arm.R": [-0.3, 0, 0], $root: [-0.1, 0.05, -0.04] },
      contact: { Body: [0.15, 0.1, 0.12], Tool: [-0.1, 0, 0], $root: [0.02, -0.02, 0.08] },
      through: { Body: [0.22, 0.9, 0.38], Tool: [0.12, 0, 0], "Arm.L": [-0.32, 0, 0], "Arm.R": [0.32, 0, 0], $root: [0.24, -0.03, 0.15] },
    }),
  ];
  /**
   * A blow from ahead knocks it back and up, torch flung; one from behind pitches it forward and on; one on its left
   * rolls it away, pushed off to the right.
   */
  const BLOWS: Blows = {
    front: { Body: [-0.4, 0, 0], Tool: [-0.3, 0, 0], "Arm.L": [0.22, 0, 0], "Arm.R": [0.22, 0, 0], $root: [0, 0.05, -0.25] },
    back: { Body: [0.35, 0, 0], Tool: [0.2, 0, 0], "Arm.L": [-0.2, 0, 0], "Arm.R": [-0.2, 0, 0], $root: [0, 0.02, 0.22] },
    left: { Body: [0, -0.2, 0.38], "Arm.L": [0.18, 0, 0], "Arm.R": [-0.1, 0, 0], $root: [-0.2, 0.02, 0] },
  };
  /** Its fans die with it: they spin down as it drops and are still when it lands. */
  const fansDying = deathCurve(RIG, t => (1 - Math.min(1, t / MACHINE_DEATH.rigs.HOVER.land)) ** 2);

  // Tilted into the travel and banked across it in proportion to the pace.
  const forward = paces("forward", -0.017, 0), back = paces("back", 0.017, 0);
  const left = paces("left", 0, -0.022), right = paces("right", 0, 0.022);
  const fans = spin(`${P}/fans`, RIG, { "Fan.L": [0, 1, 0], "Fan.R": [0, -1, 0] }, TAU / FAN_SPIN);

  return {
    idle, forward, back, left, right,
    // At the ready: the torch held up, the stabilisers breathing against it (the fans keep the idle's rate).
    ready: ready(`${P}/ready`, RIG, 0.9,
      { Tool: [-0.12, 0, 0], "Arm.L": [-0.1, 0, 0], "Arm.R": [-0.1, 0, 0] },
      { Tool: [-0.08, 0, 0], "Arm.L": [0.08, 0, 0], "Arm.R": [0.08, 0, 0] }),
    windups: { SPARK: windup(`${P}/spark`, RIG, REST, WIND, SPARK, CHARGED) },
    releases: { SPARK: release(`${P}/spark-release`, RIG, REST, SPARK, () => ({}), RELEASED) },
    swings: { SPATTER: spatters },
    stagger: stagger(`${P}/stagger`, RIG, { $root: [0, -0.1, 0], Body: [0, 0, 0.15] }),
    hits: flinches(P, RIG, BLOWS),
    recoil: kick(`${P}/recoil`, RIG, 1 / 6, { Tool: [-0.16, 0, 0] }),
    // The stabilisers fold under the hull as it loses lift, then absorb one small landing response.
    death: deaths(P, RIG, REST, {
      blow: { Body: [-0.07, 0, 0], Tool: [-0.08, 0, 0] },
      slump: { root: [0.06, 0, -0.06], Body: [0.1, 0, 0], "Arm.L": [-0.9, 0, 0], "Arm.R": [-0.9, 0, 0], Tool: [0.08, 0, 0], $root: [0, -0.54, 0] },
      impact: { Body: [-0.025, 0, 0], "Arm.L": [-0.04, 0, 0], "Arm.R": [-0.04, 0, 0] },
    }, { fan: fansDying }),
    spins: [{ clip: fans, per: "second", curve: "fan" }],
    aim: { yaw: { Body: 1 }, limits: [1.2, 0] },
  };
}

/** Part pairs that touch by design (`*` any run of characters): joints seated in sockets, wheels under fenders. The clearance gate lets them sink no deeper than at rest. */
const CONTACTS: readonly (readonly [string, string])[] = [
  // The torch's hinge drum seated under the chin; each grab's hip ball in the seam of the shell and its belly pan.
  ["torch-mount", "shell"], ["hip.*", "shell"], ["hip.*", "belly"],
  // The fan hubs turn on their spars.
  ["hub.*", "spar.*"],
];

export const rig = RIG;
export const scale = 1.15;
export const contacts = CONTACTS;
export const clips = welderClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => parts(kit),
  anchors: {
    muzzle: { bone: "Tool", at: MUZZLE },
    head: { bone: "Body", at: FACE },
  },
});
