// The Irrigation Sprayer: a hovering garden robot on the HOVER rig, a flying saucer with a watering can
// for a nose. A chalk enamel egg ringed in chrome between two chrome-lipped ducted fans whose rotors spin on the Fan
// bones, a glass water bubble on its back, a round head on the nose with one big lens eye, a grille mouth and twin
// antennae, two chrome landing legs on rubber balls, and as its person tool an oversized ochre watering cannon slung
// under the nose, flaring to a sprinkler rose: the brightest, most saturated part. Bones and their rest pose are
// RIGS.HOVER's; the client floats the whole machine (view/actors.ts); +z is forward.
//
// Nothing clips. Every joint is round about its bone's pivot: the head is a
// ball about its own centre seated in the egg's nose, so it turns to watch and nods without moving (only its eye and
// antennae swing, clear of the egg); the cannon hangs on a graphite trunnion drum about the Tool's axle, seated in the
// keel's chin, its barrel starting ahead of the egg so it lifts and sags clear of it; each leg swings on a chrome hip
// ball sunk in the keel's side, its strut outboard of the keel and the cannon (legs and cannon both swing about x, so
// they clear each other by lying apart along x).
import type { Frame } from "../../src/client/anim/clip";
import type { Blows, MachineClips } from "../../src/client/anim/machines/common";
import type { Vec3 } from "../core/types";
import type { MachinePart } from "./kit/geometry";
import type { ClipKit, GeometryKit, MachineGeometryOf } from "./kit/model";

const SIDES = [["L", 1], ["R", -1]] as const;
/** Rotor centres: RIGS.HOVER's Fan bones. */
const FAN = { x: 0.38, y: 0.8, outer: 0.2, inner: 0.155, depth: 0.12 } as const;
/** The egg's axis height and its centre along z. */
const EGG = { y: 0.82, z: -0.04 } as const;
/** RIGS.HOVER's pivots: the Sensor's at the head's centre, each Arm's at its hip ball, the Tool's on its trunnion's axle (along x). */
const HEAD: Vec3 = [0, 0.97, 0.2];
const HIP = { x: 0.13, y: 0.63, z: 0.1 } as const;
const TRUNNION: Vec3 = [0, 0.65, 0.22];
const NOZZLE_Y = TRUNNION[1];
/** The nozzle's mouth, where the water jet leaves. */
const MUZZLE: Vec3 = [0, NOZZLE_Y, 1.04];

function parts(kit: GeometryKit): MachinePart[] {
  const { band, box, drum, dome, eye, lathe, ring, rod, rounded, roundedBox, sphere } = kit;
  const out: MachinePart[] = [];
  const add = (part: MachinePart) => out.push(part);

  // ---- body (Body): the egg, a chrome equator, a graphite keel, the water bubble and a grille mouth ----
  add({
    name: "egg", bone: "Body", paint: "chalk",
    solid: lathe([[0, -0.36], [0.12, -0.33], [0.19, -0.24], [0.22, -0.1], [0.22, 0.05], [0.19, 0.17], [0.12, 0.25], [0, 0.29]], [0, EGG.y, EGG.z], "z", 12),
  });
  add({ name: "equator", bone: "Body", paint: "chrome", on: "egg", solid: band(0.222, 0.016, [0, EGG.y, EGG.z - 0.02], "z", 12) });
  add({ name: "keel", bone: "Body", paint: "graphite", on: "egg", solid: roundedBox([0.22, 0.12, 0.46], 0.045, [0, 0.65, -0.04]) });
  add({ name: "bubble", bone: "Body", paint: "visor", on: "egg", solid: dome(0.15, 0.17, [0, 0.98, -0.13], "y", 12) });
  add({ name: "bubble-rim", bone: "Body", paint: "chrome", on: "bubble", solid: band(0.152, 0.016, [0, 0.985, -0.13], "y", 12) });
  add({ name: "filler", bone: "Body", paint: "chrome", on: "bubble", solid: drum(0.04, 0.05, 0.012, [0, 1.15, -0.13], "y", 12) });
  add({ name: "grille", bone: "Body", paint: "graphite", on: "egg", solid: roundedBox([0.16, 0.08, 0.08], 0.025, [0, 0.8, 0.2]) });
  for (let i = 0; i < 3; i++)
    add({ name: `grille-bar-${i}`, bone: "Body", paint: "chrome", on: "grille", solid: rod([-0.065, 0.78 + i * 0.022, 0.24], [0.065, 0.78 + i * 0.022, 0.24], 0.007, 8) });
  add({ name: "tail-fin", bone: "Body", paint: "ochre", on: "egg", solid: rounded([[0, 0.86, -0.3], [0, 1.02, -0.4], [0, 0.82, -0.42]], 0.02, 10) });

  // ---- fans (Body pylons and ducts, Fan rotors) ----
  for (const [side, dx] of SIDES) {
    const at: Vec3 = [dx * FAN.x, FAN.y, 0];
    add({ name: `pylon.${side}`, bone: "Body", paint: "chalk", on: "egg", solid: rounded([[dx * 0.12, FAN.y, -0.02], [dx * (FAN.x - FAN.outer), FAN.y, 0]], 0.04, 12) });
    add({ name: `duct.${side}`, bone: "Body", paint: "graphite", on: `pylon.${side}`, solid: ring(FAN.inner, FAN.outer, FAN.depth, 0.02, at, "y", 12) });
    add({ name: `lip.${side}`, bone: "Body", paint: "chrome", on: `duct.${side}`, solid: band(FAN.outer - 0.005, 0.018, [at[0], FAN.y + FAN.depth / 2, 0], "y", 12) });
    add({ name: `spar.${side}`, bone: "Body", paint: "graphite", on: `duct.${side}`, solid: box([2 * FAN.outer - 0.02, 0.03, 0.04], 0.01, [at[0], FAN.y - 0.03, 0]) });
    add({ name: `hub.${side}`, bone: `Fan.${side}`, paint: "chrome", on: `spar.${side}`, solid: dome(0.05, 0.05, [at[0], FAN.y - 0.02, 0], "y", 12) });
    add({ name: `blades.${side}`, bone: `Fan.${side}`, paint: "graphite", on: `hub.${side}`,
      solid: box([2 * FAN.inner - 0.03, 0.018, 0.055], 0.008, [at[0], FAN.y, 0], [0, 45, 0]).add(box([2 * FAN.inner - 0.03, 0.018, 0.055], 0.008, [at[0], FAN.y, 0], [0, -45, 0])) });
  }

  // ---- head (Sensor): a round head on the nose, one big eye, two antennae ----
  add({ name: "head", bone: "Sensor", paint: "chalk", on: "egg", solid: sphere(0.13, HEAD, 16) });
  out.push(...eye("eye", "Sensor", "head", [HEAD[0], HEAD[1] + 0.005, HEAD[2] + 0.108], 0.065, "z"));
  for (const [side, dx] of SIDES) {
    add({ name: `antenna.${side}`, bone: "Sensor", paint: "chrome", on: "head", solid: rod([dx * 0.06, HEAD[1] + 0.08, HEAD[2]], [dx * 0.12, HEAD[1] + 0.26, HEAD[2] - 0.05], 0.009, 8) });
    add({ name: `antenna-tip.${side}`, bone: "Sensor", paint: "ochre", on: `antenna.${side}`, solid: sphere(0.026, [dx * 0.12, HEAD[1] + 0.27, HEAD[2] - 0.05], 12) });
  }

  // ---- landing legs (Arm.L, Arm.R): chrome struts on rubber balls, each swinging on a hip ball in the keel's side ----
  for (const [side, dx] of SIDES) {
    add({ name: `hip.${side}`, bone: `Arm.${side}`, paint: "chrome", on: "keel", solid: sphere(0.032, [dx * HIP.x, HIP.y, HIP.z], 16) });
    add({ name: `leg.${side}`, bone: `Arm.${side}`, paint: "chrome", on: `hip.${side}`, solid: rod([dx * 0.142, 0.616, 0.117], [dx * 0.26, 0.47, 0.3], 0.018, 10) });
    add({ name: `foot.${side}`, bone: `Arm.${side}`, paint: "rubber", on: `leg.${side}`, solid: sphere(0.045, [dx * 0.27, 0.46, 0.31], 12) });
  }

  // ---- the watering cannon (Tool): a graphite trunnion drum, a tapering ochre barrel in chrome rings, the sprinkler rose ----
  add({ name: "breech", bone: "Tool", paint: "graphite", on: "keel", solid: drum(0.09, 0.2, 0.03, TRUNNION, "x") });
  add({ name: "barrel", bone: "Tool", paint: "ochre", on: "breech", solid: lathe([[0, 0], [0.09, 0], [0.085, 0.38], [0.075, 0.58], [0, 0.58]], [0, NOZZLE_Y, 0.3], "z", 12) });
  for (const [i, z] of [0.42, 0.62, 0.8].entries())
    add({ name: `ring-${i}`, bone: "Tool", paint: "chrome", on: "barrel", solid: band(0.088 - i * 0.006, 0.016, [0, NOZZLE_Y, z], "z", 12) });
  add({ name: "rose", bone: "Tool", paint: "ochre", on: "barrel", solid: lathe([[0, 0], [0.07, 0], [0.15, 0.12], [0.16, 0.15], [0, 0.15]], [0, NOZZLE_Y, 0.86], "z", 12) });
  add({ name: "rose-rim", bone: "Tool", paint: "chrome", on: "rose", solid: band(0.155, 0.014, [0, NOZZLE_Y, 1.0], "z", 12) });
  add({ name: "rose-face", bone: "Tool", paint: "graphite", on: "rose", solid: drum(0.135, 0.04, 0.012, [0, NOZZLE_Y, 1.01], "z", 12) });
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    add({ name: `jet-${i}`, bone: "Tool", paint: "chrome", on: "rose-face", solid: sphere(0.018, [Math.cos(a) * 0.085, NOZZLE_Y + Math.sin(a) * 0.085, 1.03], 8) });
  }
  add({ name: "jet-boss", bone: "Tool", paint: "chrome", on: "rose-face", solid: dome(0.04, 0.03, [0, NOZZLE_Y, 1.025], "z", 12) });
  return out;
}

// ---- clips -------------------------------------------------------------------------------------------------------------
// The sprayer bobs in its hover, tilts into its travel and banks across it; in a fight it holds its nozzle up, the
// stabilisers breathing. Its SQUIRT auto either rears and snaps the nozzle down into the jet, or twists and fires from
// the hip. It tilts back and lifts its nozzle, glowing, then sprays and kicks back (SPRAY, which FLOOD plays too). A blow
// knocks it back or rolls it away from the side it lands on. Dying, its fans spin down and it drops onto its hull with
// one small landing response. It looks round (its idle, its aim) with its head, a ball turning about its own centre in
// its nose, and nods it dying. The legs and the nozzle only swing about x, on their hip balls and trunnion drum.
const RIG = "HOVER";
const P = "irrigation-sprayer";
/** Its hover height. */
const HOVER = 0.06;
const REST: Frame = { Body: [0, 0, 0], Sensor: [0, 0, 0], "Arm.L": [0, 0, 0], "Arm.R": [0, 0, 0], Tool: [0, 0, 0], $root: [0, HOVER, 0] };
/** The fans' idle spin, radians a second; winding up they run at 40. */
const FAN_SPIN = 19, FAN_WINDUP = 40 / FAN_SPIN;
const IDLING = { fan: [[0, 1]] } as const;

function sprayerClips(k: ClipKit): MachineClips {
  const { deathCurve, deaths, defineClip, ENEMY_SPEED, flinches, kick, lookAt, loop, MACHINE_DEATH, plus, ready, release, spin, stagger, swing, TAU, windup } = k;

  const idle = defineClip({ id: `${P}/idle`, rig: RIG, duration: 14, loop: true, ...loop(28, u => {
    const bob = Math.sin(TAU * u * 3), settle = Math.sin(TAU * u * 2 + 1.4);
    return plus(REST, { Sensor: [settle * 0.025, lookAt(u, [[0, 0], [0.15, 0], [0.25, -0.14], [0.45, -0.12], [0.55, 0.02], [0.65, 0.14], [0.85, 0.12], [0.95, 0], [1, 0]]), 0], $root: [0, bob * 0.035, 0] });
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

  /** The windup: the body tilts back, the nozzle lifts and the stabilisers tuck in under the straining fans. */
  const WIND: Frame = { Body: [-0.3, 0, 0], Tool: [-0.4, 0, 0], "Arm.L": [-0.28, 0, 0], "Arm.R": [-0.28, 0, 0] };
  const CHARGED = { fan: [[0, 1], [0.3, FAN_WINDUP]], glow: [[0, 0], [0.4, 1]] } as const;
  /** The spray kicks it back. */
  const strike = (kick: number): Frame => ({ Body: [-kick, 0, 0], Tool: [0.12, 0, 0], $root: [0, 0, -kick] });
  const SPRAY = strike(0.12);
  const RELEASED = { fan: [[0, FAN_WINDUP], [1, 1]], glow: [[0, 1], [1, 0]] } as const;
  // The sprayer rears up and back, nozzle cocked high, then dives in nose-down and snaps the nozzle onto the target; the
  // discharge kicks the hull back. (Body −x tilts it back, Tool −x lifts the nozzle, `$root` z is ahead.)
  const squirts = [
    swing(`${P}/squirt-snap`, RIG, "SQUIRT", "Tool", {
      cock: { Body: [-0.48, 0, 0], Tool: [-0.45, 0, 0], "Arm.L": [-0.35, 0, 0], "Arm.R": [-0.35, 0, 0], $root: [0, 0.1, -0.06] },
      contact: { Body: [0.18, 0, 0], Tool: [0.35, 0, 0], "Arm.L": [0.15, 0, 0], "Arm.R": [0.15, 0, 0], $root: [0, -0.02, 0.06] },
      through: { Body: [-0.25, 0, 0], Tool: [0.2, 0, 0], "Arm.L": [0.32, 0, 0], "Arm.R": [0.32, 0, 0], $root: [0, 0.06, -0.3] },
    }),
    // Or it twists hard aside, nozzle low, and whips back across to fire from the hip, rolling into the turn.
    swing(`${P}/squirt-hip`, RIG, "SQUIRT", "Tool", {
      cock: { Body: [0.15, 0.6, -0.28], Tool: [0.35, 0, 0], "Arm.L": [0.25, 0, 0], "Arm.R": [-0.25, 0, 0], $root: [0.08, -0.03, -0.03] },
      contact: { Body: [-0.06, -0.1, 0.14], Tool: [-0.22, 0, 0], "Arm.L": [-0.05, 0, 0], "Arm.R": [0.05, 0, 0], $root: [-0.04, 0.03, 0.1] },
      through: { Body: [-0.2, -0.45, 0.32], Tool: [-0.38, 0, 0], "Arm.L": [-0.22, 0, 0], "Arm.R": [0.28, 0, 0], $root: [-0.16, 0.08, 0.04] },
    }),
  ];
  /**
   * A blow from ahead knocks it back and up, nozzle flung; one from behind pitches it forward and on; one on its left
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

  // FLOOD plays the spray's windup and release.
  const spray = windup(`${P}/spray`, RIG, REST, WIND, SPRAY, CHARGED);
  const sprayRelease = release(`${P}/spray-release`, RIG, REST, SPRAY, () => ({}), RELEASED);
  return {
    idle, forward, back, left, right,
    // At the ready: the nozzle held up, the stabilisers breathing against it (the fans keep the idle's rate).
    ready: ready(`${P}/ready`, RIG, 0.9,
      { Tool: [-0.12, 0, 0], "Arm.L": [-0.1, 0, 0], "Arm.R": [-0.1, 0, 0] },
      { Tool: [-0.08, 0, 0], "Arm.L": [0.08, 0, 0], "Arm.R": [0.08, 0, 0] }),
    windups: { SPRAY: spray, FLOOD: spray },
    releases: { SPRAY: sprayRelease, FLOOD: sprayRelease },
    swings: { SQUIRT: squirts },
    stagger: stagger(`${P}/stagger`, RIG, { $root: [0, -0.1, 0], Body: [0, 0, 0.15] }),
    hits: flinches(P, RIG, BLOWS),
    recoil: kick(`${P}/recoil`, RIG, 1 / 6, { Tool: [-0.16, 0, 0] }),
    // The stabilisers fold under the hull as it loses lift, then absorb one small landing response.
    death: deaths(P, RIG, REST, {
      blow: { Body: [-0.07, 0, 0], Sensor: [-0.06, 0, 0], Tool: [-0.08, 0, 0] },
      slump: { root: [0.06, 0, -0.06], Body: [0.1, 0, 0], Sensor: [0.35, 0, 0], "Arm.L": [-0.9, 0, 0], "Arm.R": [-0.9, 0, 0], Tool: [0.08, 0, 0], $root: [0, -0.54, 0] },
      impact: { Body: [-0.025, 0, 0], "Arm.L": [-0.04, 0, 0], "Arm.R": [-0.04, 0, 0] },
    }, { fan: fansDying }),
    spins: [{ clip: fans, per: "second", curve: "fan" }],
    aim: { yaw: { Sensor: 1 }, limits: [1.2, 0] },
  };
}

/** Part pairs that touch by design (`*` any run of characters): joints seated in sockets, wheels under fenders. The clearance gate lets them sink no deeper than at rest. */
const CONTACTS: readonly (readonly [string, string])[] = [
  // The head, a ball about its own centre, seated in the egg's nose.
  ["head", "egg"],
  // The cannon's trunnion drum turning in its seat in the keel's chin and the egg; each leg's hip ball in the keel's side.
  ["breech", "keel"], ["breech", "egg"], ["hip.*", "keel"],
  // The fan hubs turn on their spars.
  ["hub.*", "spar.*"],
];

export const rig = RIG;
export const scale = 1.4;
export const contacts = CONTACTS;
export const clips = sprayerClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => parts(kit),
  anchors: {
    muzzle: { bone: "Tool", at: MUZZLE },
    head: { bone: "Sensor", at: [0, 0.97, 0.22] },
  },
});
