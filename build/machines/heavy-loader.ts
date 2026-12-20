// The Heavy Loader: a big, slow lifting robot on the WALKER rig, Gort's heavy cousin. Two stocky legs
// (chalk thighs on chrome ball joints, black rubber bellows shins, graphite boots) carry a chalk enamel barrel body
// banded in chrome, a domed head with one big lens eye and a grille mouth, a rounded charge shield across its chest,
// and as its person tool two great ochre arms coming down in front to a fork hand with two long rounded tines. Its back
// is open machinery round a glowing power cell in a chrome cage: the plated front shrugs off fire, the glowing back
// invites the flank (Raking Fire). Bones and their rest pose are RIGS.WALKER's; +z is forward.
//
// What it is made of and how. A yard
// built it in the 1950s manner, as a locomotive is built: a pressed-steel barrel under white stove enamel, held
// by two chrome strap bands riveted every hand's breadth and drawn tight by a clamp buckle on each flank. Mechanics
// reach the gearbox through a hinged hatch on one rear quarter (two hinge barrels, a latch, a pull handle); the other
// quarter carries the oil filler's brass hex cap over its sight gauge. Two lifting eyes on the shoulders take the yard
// crane's hooks. The exhaust stack stands behind one shoulder in a finned heat sleeve under a flap cap, a breather pipe
// beside it. The radiator sits in the chest shield behind slanted slats in a chrome surround, the maker's brass plate
// riveted above it, the shield itself bolted on at its corners. The head wears a rain hood over its eye, a speaker
// cone in each ear and a whip aerial on a spring. The power cell's two brass posts feed heavy cables out of the cage
// and over its top into the body; cooling fins stand down both of the cage's sides. Each arm's lift ram (a dark
// cylinder, a polished rod) runs down its outer side on two pins, fed by a hose from the shoulder with a brass
// coupling at each end; a riveted steel wear plate takes the load's rub on the forearm's front. The fork carriage
// carries a load backrest of steel bars, and each tine is bolted on through a steel shoe. Sizes are real: bolts 2–3 cm
// across their flats, rivets 2.5 cm, hoses 3 cm, a hatch a mechanic's shoulders pass. Between these the enamel is calm.
//
// Nothing clips. Each leg joint's chrome ball is round about its bone's pivot
// and the link above it only kisses it, so the knee folds and the ankle flexes as far as the death takes them with
// every link clear of the next. The cab only turns on its waist ring, seated in the pelvis, everything else on it
// standing clear above the pelvis and the hip balls (every lean is the hips', `tilt` below). The mast and
// the fork turn about x, so their links lie in planes apart along x: the shield and its shoulder bosses inside the
// arms, the carriage and its backrest between the forearms on its wrist pins, each ram and its hose outside its arm
// and ahead of the mast's axle, where the mast's swing only carries them further from the body.
import type { Frame } from "../../src/client/anim/clip";
import type { Blows, MachineClips } from "../../src/client/anim/machines/common";
import type { Vec3 } from "../core/types";
import type { MachinePart, Site } from "./kit/geometry";
import type { ClipKit, GeometryKit, MachineGeometryOf } from "./kit/model";
import type { MachineSwatch } from "../../src/shared/machine-paint";

const SIDES = [["L", 1], ["R", -1]] as const;
const DEGREE = Math.PI / 180;
/** The joint balls' facets (the walkers' legs use the same, kit/geometry.ts `walkerLegs`). */
const BALL = { segments: 24 } as const;
/** The barrel: its lathe profile (radius, height above its foot at `y`) about the vertical through `z`. */
const BARREL = {
  y: 1.24, z: -0.04,
  profile: [[0.42, 0], [0.47, 0.02], [0.5, 0.06], [0.535, 0.14], [0.555, 0.22], [0.56, 0.3], [0.555, 0.4], [0.54, 0.5], [0.51, 0.59], [0.46, 0.66], [0.4, 0.71], [0.32, 0.74]],
} as const;
/** The barrel's radius at height `y`. */
function barrelRadius(y: number): number {
  const h = y - BARREL.y, at = BARREL.profile.findIndex(([, height]) => height >= h);
  if (at <= 0) return BARREL.profile[at < 0 ? BARREL.profile.length - 1 : 0]![0];
  const [r0, h0] = BARREL.profile[at - 1]!, [r1, h1] = BARREL.profile[at]!;
  return r0 + ((r1 - r0) * (h - h0)) / (h1 - h0);
}
/** A point `out` metres off the barrel's skin at height `y`, `theta` round from the front toward +x, and the way the skin faces there. */
function skin(theta: number, y: number, out = 0): Site {
  const r = barrelRadius(y) + out, s = Math.sin(theta), c = Math.cos(theta);
  return { at: [r * s, y, BARREL.z + r * c], normal: [s, 0, c] };
}
/** Where the fork tines meet the ground ahead: the slam's and the charge's point of contact. */
export const FORK_TIPS: Vec3 = [0, 0.42, 1.86];
/** The head: a drum and its dome on top of the barrel; the eye on its front. */
const HEAD = { y: 2.14, z: 0.02, radius: 0.35, height: 0.36 } as const;
export const FACE: Vec3 = [0, HEAD.y + 0.02, HEAD.z + HEAD.radius];
/** The mast's axle (RIGS.WALKER's Mast bone) and the fork's (its Tool bone), along x through (y, z). */
const MAST = { y: 1.4, z: 0.62 } as const;
const FORK = { y: 0.55, z: 0.86 } as const;

/** The loader's parts, its arms, fork carriage and tines (the tool, its most saturated part) in `tool`. */
export function loaderParts(kit: GeometryKit, tool: MachineSwatch): MachinePart[] {
  const { band, bellows, box, cylinder, dome, drum, eye, hose, lathe, manifold, ram, ring, ringSites, rod, rounded, roundedBox, sphere, studs, subtract, walkerLegs } = kit;
  const { Manifold } = manifold();
  const out = walkerLegs("chalk");
  const add = (part: MachinePart) => out.push(part);

  // ---- body (Cab): the enamel barrel in riveted chrome bands on its waist ring, broad chrome-capped shoulders ----
  /** The barrel's shell `proud` metres outside its skin: what a plate lying on it is cut from. */
  const shell = (proud: number) => lathe([[0, 0], ...BARREL.profile.map(([r, h]): [number, number] => [r + proud, h]), [0, 0.74]], [0, BARREL.y, BARREL.z], "y", 32);
  add({ name: "waist", bone: "Cab", paint: "graphite", on: "pelvis", solid: drum(0.3, 0.12, 0.03, [0, 1.24, 0], "y", 24) });
  add({ name: "barrel", bone: "Cab", paint: "chalk", on: "waist", solid: shell(0) });
  for (const [name, y, r] of [["band-low", 1.32, 0.51], ["band-high", 1.82, 0.505]] as const) {
    add({ name, bone: "Cab", paint: "chrome", on: "barrel", solid: band(r, 0.024, [0, y, BARREL.z], "y", 32) });
    // A rivet every 18°, but where the shield, the cage and the shoulders lie over the band.
    const shown = ({ at: [x, , z] }: Site) => !(Math.abs(x) < 0.36 && z < -0.36) &&
      (name === "band-low" ? !(Math.abs(x) < 0.47 && z > 0.3) : !(Math.abs(x) > 0.38 && z > -0.26 && z < 0.18));
    add({ name: `${name}-rivets`, bone: "Cab", paint: "chrome", on: name, solid: studs(ringSites(r + 0.022, 20, [0, y, BARREL.z], "y", "out", Math.PI / 20).filter(shown), 0.026, 0.008, "rivet") });
  }
  for (const [side, dx] of SIDES) {
    add({ name: `band-buckle.${side}`, bone: "Cab", paint: "iron", on: "band-low", solid: box([0.05, 0.062, 0.07], 0.008, [dx * 0.54, 1.32, BARREL.z]) });
    add({ name: `band-bolt.${side}`, bone: "Cab", paint: "chrome", on: `band-buckle.${side}`, solid: rod([dx * 0.566, 1.32, BARREL.z - 0.05], [dx * 0.566, 1.32, BARREL.z + 0.05], 0.009, 8) });
    add({ name: `shoulder.${side}`, bone: "Cab", paint: "chalk", on: "barrel", solid: rounded([[dx * 0.42, 1.74, BARREL.z], [dx * 0.62, 1.7, BARREL.z]], 0.17, 16) });
    add({ name: `shoulder-cap.${side}`, bone: "Cab", paint: "chrome", on: `shoulder.${side}`, solid: dome(0.15, 0.08, [dx * 0.74, 1.7, BARREL.z], dx > 0 ? "x" : "-x", 18) });
    add({ name: `shoulder-nut.${side}`, bone: "Cab", paint: "iron", on: `shoulder-cap.${side}`, solid: studs([{ at: [dx * 0.818, 1.7, BARREL.z], normal: [dx, 0, 0] }], 0.06, 0.012) });
    add({ name: `lifting-eye.${side}`, bone: "Cab", paint: "iron", on: `shoulder.${side}`, solid: ring(0.026, 0.05, 0.024, 0.006, [dx * 0.56, 1.915, BARREL.z], "z", 14) });
  }

  // The service hatch on the left rear quarter: its frame and its door cut from the barrel's own shell, a step proud
  // each, hinged on the edge toward the flank, latched and pulled at the edge toward the cage.
  const HATCH = -124 * DEGREE;
  const quarter = (size: Vec3, round: number, theta: number) => roundedBox(size, round, [0, 1.52, 0.52]).rotate([0, theta / DEGREE, 0]).translate([0, 0, BARREL.z]);
  add({ name: "hatch-frame", bone: "Cab", paint: "chalk", on: "barrel", solid: shell(0.006).intersect(quarter([0.29, 0.31, 0.12], 0.045, HATCH)) });
  add({ name: "hatch", bone: "Cab", paint: "chalk", on: "hatch-frame", solid: shell(0.014).intersect(quarter([0.24, 0.26, 0.12], 0.03, HATCH)) });
  add({ name: "hatch-hinges", bone: "Cab", paint: "iron", on: "hatch-frame",
    solid: Manifold.union([1.45, 1.59].map(y => cylinder(0.013, 0.05, 0.003, skin(HATCH + 12.5 * DEGREE, y, 0.014).at, "y", 10))) });
  add({ name: "hatch-latch", bone: "Cab", paint: "iron", on: "hatch", solid: box([0.03, 0.06, 0.03], 0.006, skin(HATCH - 10 * DEGREE, 1.52, 0.02).at, [0, HATCH / DEGREE, 0]) });
  add({ name: "hatch-handle", bone: "Cab", paint: "chrome", on: "hatch",
    solid: hose([[1.585, 0.01], [1.57, 0.06], [1.47, 0.06], [1.455, 0.01]].map(([y, proud]) => skin(HATCH - 3 * DEGREE, y!, proud).at), 0.009, 6) });
  // The oil filler on the right rear quarter, a hexagon cap on its neck, over the sight gauge that shows its level.
  const FILLER = 124 * DEGREE;
  add({ name: "filler", bone: "Cab", paint: "brass", on: "barrel", solid: rod(skin(FILLER, 1.6, -0.02).at, skin(FILLER, 1.6, 0.045).at, 0.035, 12) });
  add({ name: "filler-cap", bone: "Cab", paint: "brass", on: "filler", solid: rod(skin(FILLER, 1.6, 0.035).at, skin(FILLER, 1.6, 0.065).at, 0.046, 6) });
  add({ name: "gauge-bezel", bone: "Cab", paint: "chrome", on: "barrel", solid: rod(skin(FILLER, 1.44, -0.01).at, skin(FILLER, 1.44, 0.022).at, 0.042, 14) });
  add({ name: "gauge", bone: "Cab", paint: "cyan", on: "gauge-bezel", solid: rod(skin(FILLER, 1.44, 0.012).at, skin(FILLER, 1.44, 0.028).at, 0.03, 14) });

  // ---- the open back (Cab): a graphite cage over the glowing cell, chrome bars across it, its cables and its fins ----
  add({ name: "cage", bone: "Cab", paint: "graphite", on: "barrel",
    solid: subtract(roundedBox([0.66, 0.54, 0.36], 0.08, [0, 1.52, -0.6]), roundedBox([0.52, 0.4, 0.3], 0.05, [0, 1.52, -0.72])) });
  add({ name: "cell", bone: "Cab", paint: { glow: "cell" }, on: "cage", solid: rounded([[-0.16, 1.52, -0.64], [0.16, 1.52, -0.64]], 0.11, 12) });
  for (let i = 0; i < 3; i++)
    add({ name: `cage-bar-${i}`, bone: "Cab", paint: "chrome", on: "cage", solid: rod([-0.31, 1.4 + i * 0.12, -0.76], [0.31, 1.4 + i * 0.12, -0.76], 0.018, 10) });
  add({ name: "cage-bolts", bone: "Cab", paint: "iron", on: "cage",
    solid: studs([-1, 1].flatMap(x => [-1, 1].map((y): Site => ({ at: [x * 0.295, 1.52 + y * 0.13, -0.766], normal: [x * 0.56, 0, -0.83] }))), 0.026, 0.009) });
  for (const [side, dx] of SIDES) {
    // A brass post on the cell, and its cable out of the cage's open back, over its top and into the body.
    add({ name: `cell-post.${side}`, bone: "Cab", paint: "brass", on: "cell", solid: rod([dx * 0.1, 1.6, -0.66], [dx * 0.1, 1.675, -0.66], 0.022, 10) });
    add({ name: `cell-cable.${side}`, bone: "Cab", paint: "rubber", on: `cell-post.${side}`,
      solid: hose([[dx * 0.1, 1.665, -0.66], [dx * 0.1, 1.705, -0.79], [dx * 0.12, 1.8, -0.8], [dx * 0.14, 1.865, -0.62], [dx * 0.14, 1.84, -0.47]], 0.02) });
    add({ name: `cage-fins.${side}`, bone: "Cab", paint: "iron", on: "cage",
      solid: Manifold.union(Array.from({ length: 5 }, (_, i) => box([0.06, 0.34, 0.012], 0.004, [dx * 0.35, 1.52, -0.5 - i * 0.06]))) });
  }

  // ---- the exhaust (Cab): the stack in its flashing collar and finned sleeve under a flap cap, the breather beside it ----
  const STACK: Vec3 = [0.3, 2, -0.32];
  add({ name: "exhaust", bone: "Cab", paint: "chrome", on: "barrel", solid: drum(0.06, 0.6, 0.02, STACK, "y", 16) });
  add({ name: "stack-collar", bone: "Cab", paint: "iron", on: "barrel", solid: lathe([[0, 0], [0.11, 0], [0.075, 0.09], [0, 0.09]], [STACK[0], 1.88, STACK[2]], "y", 16) });
  add({ name: "stack-fins", bone: "Cab", paint: "iron", on: "exhaust",
    solid: Manifold.union(Array.from({ length: 5 }, (_, i) => ring(0.055, 0.088, 0.018, 0.004, [STACK[0], 2.02 + i * 0.045, STACK[2]], "y", 10))) });
  add({ name: "rain-cap", bone: "Cab", paint: "chrome", on: "exhaust", solid: cylinder(0.072, 0.014, 0.004, [0, 0, 0], "y", 16).rotate([0, 0, 22]).translate([STACK[0], 2.318, STACK[2]]) });
  add({ name: "rain-cap-hinge", bone: "Cab", paint: "iron", on: "exhaust", solid: box([0.03, 0.05, 0.05], 0.006, [STACK[0] - 0.06, 2.28, STACK[2]]) });
  add({ name: "breather", bone: "Cab", paint: "chrome", on: "barrel", solid: rod([0.16, 1.9, -0.42], [0.16, 2.1, -0.42], 0.028, 12) });
  add({ name: "breather-cap", bone: "Cab", paint: "brass", on: "breather", solid: dome(0.042, 0.035, [0.16, 2.09, -0.42], "y", 12) });

  // ---- head (Cab): neck collar, the drum and dome, the one big eye under its hood, a grille mouth, speaker ears, the aerial ----
  add({ name: "neck", bone: "Cab", paint: "chrome", on: "barrel", solid: drum(0.22, 0.12, 0.03, [0, 1.98, HEAD.z], "y", 24) });
  add({ name: "head", bone: "Cab", paint: "chalk", on: "neck", solid: drum(HEAD.radius, HEAD.height, 0.08, [0, HEAD.y, HEAD.z], "y", 28) });
  const BROW = HEAD.y + HEAD.height / 2 - 0.03;
  add({ name: "head-dome", bone: "Cab", paint: "chalk", on: "head", solid: dome(HEAD.radius - 0.02, 0.18, [0, BROW, HEAD.z], "y", 28, 7) });
  add({ name: "head-band", bone: "Cab", paint: "chrome", on: "head", solid: band(HEAD.radius - 0.012, 0.02, [0, BROW, HEAD.z], "y", 28) });
  add({ name: "head-rivets", bone: "Cab", paint: "chrome", on: "head-band", solid: studs(ringSites(HEAD.radius + 0.006, 14, [0, BROW, HEAD.z], "y", "out", Math.PI / 14), 0.022, 0.007, "rivet") });
  out.push(...eye("eye", "Cab", "head", [FACE[0], FACE[1], FACE[2] - 0.015], 0.13, "z"));
  // The rain hood: the upper arc of a ring round the eye, standing as far off the face as the lens does.
  add({ name: "eye-hood", bone: "Cab", paint: "chalk", on: "head",
    solid: ring(0.186, 0.21, 0.16, 0.006, [0, FACE[1], FACE[2] - 0.02], "z", 28).intersect(box([0.5, 0.25, 0.3], 0.01, [0, FACE[1] + 0.17, FACE[2]])) });
  add({ name: "grille", bone: "Cab", paint: "graphite", on: "head", solid: roundedBox([0.24, 0.07, 0.08], 0.025, [0, HEAD.y - 0.11, HEAD.z + HEAD.radius - 0.02]) });
  for (let i = 0; i < 2; i++)
    add({ name: `grille-bar-${i}`, bone: "Cab", paint: "chrome", on: "grille", solid: rod([-0.1, HEAD.y - 0.122 + i * 0.024, HEAD.z + HEAD.radius + 0.018], [0.1, HEAD.y - 0.122 + i * 0.024, HEAD.z + HEAD.radius + 0.018], 0.008, 8) });
  for (const [side, dx] of SIDES) {
    add({ name: `ear.${side}`, bone: "Cab", paint: "chrome", on: "head", solid: drum(0.08, 0.08, 0.022, [dx * HEAD.radius, HEAD.y, HEAD.z], "x", 16) });
    add({ name: `ear-cone.${side}`, bone: "Cab", paint: "graphite", on: `ear.${side}`, solid: ring(0.03, 0.062, 0.016, 0.004, [dx * (HEAD.radius + 0.042), HEAD.y, HEAD.z], "x", 16) });
    add({ name: `ear-bolt.${side}`, bone: "Cab", paint: "iron", on: `ear.${side}`, solid: studs([{ at: [dx * (HEAD.radius + 0.042), HEAD.y, HEAD.z], normal: [dx, 0, 0] }], 0.03, 0.01) });
  }
  const AERIAL = [-0.2, -0.1] as const;
  add({ name: "aerial-base", bone: "Cab", paint: "chrome", on: "head-dome", solid: drum(0.032, 0.07, 0.01, [AERIAL[0], 2.43, AERIAL[1]], "y", 12) });
  add({ name: "aerial-spring", bone: "Cab", paint: "rubber", on: "aerial-base", solid: bellows([AERIAL[0], 2.455, AERIAL[1]], [AERIAL[0], 2.54, AERIAL[1]], 0.012, 0.022, 4) });
  add({ name: "aerial", bone: "Cab", paint: "chrome", on: "aerial-spring", solid: rod([AERIAL[0], 2.53, AERIAL[1]], [AERIAL[0], 3.02, AERIAL[1]], 0.008, 6) });
  add({ name: "aerial-tip", bone: "Cab", paint: tool, on: "aerial", solid: sphere(0.022, [AERIAL[0], 3.02, AERIAL[1]], 8) });

  // ---- the charge shield (Cab): a rounded enamel plate bolted across the chest, chrome-rimmed, the radiator behind
  // slanted slats in its chrome surround, the maker's plate over it, a hazard band at its foot ----
  add({ name: "shield", bone: "Cab", paint: "chalk", on: "barrel", solid: rounded([[-0.34, 1.36, 0.5], [0.34, 1.36, 0.5], [-0.36, 1.66, 0.46], [0.36, 1.66, 0.46]], 0.08, 16) });
  add({ name: "shield-rim", bone: "Cab", paint: "chrome", on: "shield", solid: rounded([[-0.36, 1.725, 0.5], [0.36, 1.725, 0.5]], 0.035, 12) });
  add({ name: "shield-bolts", bone: "Cab", paint: "iron", on: "shield", solid: studs([-1, 1].flatMap((x): Site[] =>
    [{ at: [x * 0.32, 1.39, 0.571], normal: [0, 0.13, 0.99] }, { at: [x * 0.34, 1.67, 0.537], normal: [0, 0.13, 0.99] }]), 0.028, 0.009) });
  add({ name: "radiator", bone: "Cab", paint: "graphite", on: "shield", solid: roundedBox([0.46, 0.2, 0.08], 0.03, [0, 1.48, 0.565]) });
  add({ name: "radiator-frame", bone: "Cab", paint: "chrome", on: "shield",
    solid: subtract(roundedBox([0.54, 0.27, 0.06], 0.025, [0, 1.48, 0.585]), roundedBox([0.44, 0.18, 0.2], 0.02, [0, 1.48, 0.6])) });
  add({ name: "radiator-slats", bone: "Cab", paint: "chrome", on: "radiator",
    solid: Manifold.union(Array.from({ length: 5 }, (_, i) => box([0.45, 0.012, 0.04], 0.003, [0, 1.41 + i * 0.035, 0.6], [-35, 0, 0]))) });
  add({ name: "maker-plate", bone: "Cab", paint: "brass", on: "shield", solid: box([0.16, 0.05, 0.016], 0.004, [0, 1.64, 0.546]) });
  add({ name: "maker-rivets", bone: "Cab", paint: "chrome", on: "maker-plate",
    solid: studs([-1, 1].map((x): Site => ({ at: [x * 0.065, 1.64, 0.554], normal: [0, 0, 1] })), 0.014, 0.005, "rivet") });
  add({ name: "shield-band", bone: "Cab", paint: "hazard", on: "shield", solid: rounded([[-0.36, 1.31, 0.5], [0.36, 1.31, 0.5]], 0.065, 12) });

  // ---- the arms (Mast) and fork hand (Tool): the person tool. Chrome bosses on the shield carry the mast's axle, on
  // whose ends turn the capped chrome shoulder balls; enamel upper arms, chrome elbows and great ochre forearms come
  // down to the fork's wrist pins, which carry the carriage between them. Each arm's lift ram hangs on two pins down
  // its outer side, its hose looping up into the shoulder ----
  for (const [side, dx] of SIDES) {
    const shoulder: Vec3 = [dx * 0.56, MAST.y, MAST.z], elbow: Vec3 = [dx * 0.58, 1.02, 0.76], wrist: Vec3 = [dx * 0.52, FORK.y, FORK.z];
    add({ name: `shoulder-boss.${side}`, bone: "Cab", paint: "chrome", on: "shield", solid: drum(0.08, 0.11, 0.02, [dx * 0.395, MAST.y, MAST.z], "x", 16) });
    add({ name: `arm-shoulder.${side}`, bone: "Mast", paint: "chrome", on: `shoulder-boss.${side}`, solid: sphere(0.125, shoulder, BALL.segments) });
    add({ name: `arm-cap.${side}`, bone: "Mast", paint: "chrome", on: `arm-shoulder.${side}`, solid: cylinder(0.07, 0.03, 0.006, [dx * 0.688, MAST.y, MAST.z], "x", 16) });
    add({ name: `arm-nut.${side}`, bone: "Mast", paint: "iron", on: `arm-cap.${side}`, solid: studs([{ at: [dx * 0.703, MAST.y, MAST.z], normal: [dx, 0, 0] }], 0.045, 0.01) });
    add({ name: `upper-arm.${side}`, bone: "Mast", paint: "chalk", on: `arm-shoulder.${side}`, solid: rounded([shoulder, elbow], 0.085, 16) });
    add({ name: `arm-band.${side}`, bone: "Mast", paint: "chrome", on: `upper-arm.${side}`, solid: band(0.085, 0.018, [dx * 0.57, 1.24, 0.68], "y", 16) });
    add({ name: `elbow.${side}`, bone: "Mast", paint: "chrome", on: `upper-arm.${side}`, solid: sphere(0.1, elbow, 16) });
    add({ name: `elbow-cap.${side}`, bone: "Mast", paint: "chrome", on: `elbow.${side}`, solid: cylinder(0.055, 0.024, 0.005, [dx * 0.68, elbow[1], elbow[2]], "x", 14) });
    add({ name: `arm.${side}`, bone: "Mast", paint: tool, on: `elbow.${side}`, solid: Manifold.hull([sphere(0.095, elbow, 16), sphere(0.11, wrist, BALL.segments)]) });

    // The wear plate: the forearm's own skin a centimetre proud down its front, where a load rubs, riveted at its corners.
    const down = (t: number): Vec3 => [elbow[0] + (wrist[0] - elbow[0]) * t, elbow[1] + (wrist[1] - elbow[1]) * t, elbow[2] + (wrist[2] - elbow[2]) * t];
    const lean = Math.atan2(wrist[2] - elbow[2], elbow[1] - wrist[1]), front: Vec3 = [0, Math.sin(lean), Math.cos(lean)], mid = down(0.525), girth = 0.095 + 0.015 * 0.525 + 0.012;
    add({ name: `arm-plate.${side}`, bone: "Mast", paint: "iron", on: `arm.${side}`,
      solid: Manifold.hull([sphere(0.095 + 0.015 * 0.25 + 0.012, down(0.25), 16), sphere(0.095 + 0.015 * 0.8 + 0.012, down(0.8), 16)])
        .intersect(box([0.09, 0.3, 0.08], 0.01, [mid[0], mid[1] + front[1] * 0.085, mid[2] + front[2] * 0.085], [-lean / DEGREE, 0, 0])) });
    add({ name: `arm-plate-rivets.${side}`, bone: "Mast", paint: "chrome", on: `arm-plate.${side}`,
      solid: studs([-1, 1].flatMap(u => [-1, 1].map((w): Site => ({
        at: [mid[0] + w * 0.028, mid[1] + front[1] * (girth - 0.004) + u * 0.12 * Math.cos(lean), mid[2] + front[2] * (girth - 0.004) - u * 0.12 * Math.sin(lean)], normal: front,
      }))), 0.022, 0.007, "rivet") });

    // The lift ram, on a pin through the upper arm and a pin through the forearm.
    const top: Vec3 = [dx * 0.735, 1.3, 0.66], foot: Vec3 = [dx * 0.72, 0.7, 0.83], lift = ram(top, foot, 0.032);
    add({ name: `ram-pin-top.${side}`, bone: "Mast", paint: "iron", on: `upper-arm.${side}`, solid: rod([dx * 0.61, top[1], top[2]], [dx * 0.78, top[1], top[2]], 0.02, 10) });
    add({ name: `ram.${side}`, bone: "Mast", paint: "graphite", on: `ram-pin-top.${side}`, solid: lift.barrel });
    add({ name: `ram-rod.${side}`, bone: "Mast", paint: "chrome", on: `ram.${side}`, solid: lift.rod });
    add({ name: `ram-pin-foot.${side}`, bone: "Mast", paint: "iron", on: `arm.${side}`, solid: rod([dx * 0.6, foot[1], foot[2]], [dx * 0.765, foot[1], foot[2]], 0.02, 10) });
    add({ name: `ram-hose.${side}`, bone: "Mast", paint: "rubber", on: `ram.${side}`,
      solid: hose([[dx * 0.733, 1.215, 0.704], [dx * 0.75, 1.3, 0.75], [dx * 0.7, 1.45, 0.74], [dx * 0.6, 1.49, 0.65]], 0.016) });
    add({ name: `ram-couplings.${side}`, bone: "Mast", paint: "brass", on: `ram-hose.${side}`,
      solid: studs([{ at: [dx * 0.735, 1.225, 0.71], normal: [dx * 0.2, 0.85, 0.46] }, { at: [dx * 0.63, 1.486, 0.678], normal: [-dx * 0.9, 0.1, -0.5] }], 0.044, 0.016) });
    add({ name: `wrist.${side}`, bone: "Tool", paint: "chrome", on: `arm.${side}`, solid: drum(0.06, 0.16, 0.015, [dx * 0.44, FORK.y, FORK.z], "x", 16) });
  }
  // The carriage: the tines bolted on through steel shoes, a load backrest of steel bars standing on its top.
  add({ name: "carriage", bone: "Tool", paint: tool, on: "wrist.L", solid: roundedBox([0.76, 0.3, 0.18], 0.07, [0, FORK.y, FORK.z + 0.01]) });
  add({ name: "backrest", bone: "Tool", paint: "iron", on: "carriage", solid: Manifold.union([
    ...[-0.3, 0.3].flatMap(x => [rod([x, 0.66, 0.9], [x, 1, 0.9], 0.02, 8), sphere(0.02, [x, 1, 0.9], 8)]),
    rod([-0.3, 1, 0.9], [0.3, 1, 0.9], 0.02, 8),
    ...[-0.15, 0, 0.15].map(x => rod([x, 0.66, 0.9], [x, 1, 0.9], 0.013, 6)),
  ]) });
  for (const [side, dx] of SIDES) {
    add({ name: `tine-shoe.${side}`, bone: "Tool", paint: "iron", on: "carriage", solid: box([0.2, 0.2, 0.03], 0.008, [dx * 0.24, 0.52, 0.968]) });
    add({ name: `tine-bolts.${side}`, bone: "Tool", paint: "chrome", on: `tine-shoe.${side}`,
      solid: studs([-1, 1].map((x): Site => ({ at: [dx * 0.24 + x * 0.065, 0.595, 0.983], normal: [0, 0, 1] })), 0.026, 0.009) });
    add({ name: `tine.${side}`, bone: "Tool", paint: tool, on: "carriage", solid: Manifold.hull([sphere(0.085, [dx * 0.24, 0.45, 0.95], 12), sphere(0.05, [dx * 0.24, 0.43, 1.78], 12)]) });
    add({ name: `tine-tip.${side}`, bone: "Tool", paint: "hazard", on: `tine.${side}`, solid: Manifold.hull([sphere(0.06, [dx * 0.24, 0.43, 1.66], 12), sphere(0.05, [dx * 0.24, 0.43, 1.81], 12)]) });
  }
  return out;
}

// ---- clips -------------------------------------------------------------------------------------------------------------
// It walks its rounds, runs a chase and bounds through a charge, each gait authored at its enemy pace, the fork mast riding
// it; it steps round on the spot. In a fight it holds its mast a little raised, breathing. Its SHOVE auto either draws the
// fork back and drives it in, or dips it and scoops up through the target; it flinches from the side a blow lands on. Its
// SLAM raises its fork mast and crashes it down; its CHARGE crouches behind its plate and drives forward. Dying, the knees
// buckle and the body folds forward onto its lowered support, without toppling.
//
// The cab only ever turns on its waist (seated in the pelvis, so any tilt would sink the ring into it): every lean, flinch
// and slump tilts the hips instead, the thighs turned back under them so the legs stand where they were (`tilt`). A
// release holds the windup's aim through its strike, so the cab never swings round while the fork is down among the legs.
const RIG = "WALKER";
const SCALE = 1.25;

const REST: Frame = {
  Hips: [0, 0, 0], "Thigh.L": [0, 0, 0], "Shin.L": [0, 0, 0], "Foot.L": [0, 0, 0], "Thigh.R": [0, 0, 0], "Shin.R": [0, 0, 0], "Foot.R": [0, 0, 0],
  Cab: [0, 0, 0], Mast: [0, 0, 0], Tool: [0, 0, 0], $root: [0, 0, 0],
};
/**
 * What the gait carries, at the run (radians, scaled with the pace): the mast reared `rear` against the lean and nodding
 * `mast` with the bob, the tool trailing `trail` and swinging `tool` after it, and swaying `swing` across.
 */
interface Carry { rear: number; mast: number; trail: number; tool: number; swing: number }

/** The loader's clips at `scale` (its gaits keyed to it), their ids under `P`. */
export function loaderClips(kit: ClipKit, P: string, scale: number): MachineClips {
  const {
    dash, deaths, defineClip, deriveClip, ease, ENEMY_SPEED, flinches, kick, loop, mirrored, plus, ready, release, RIGS, stagger, swing, TAU, walkerGaits, windup,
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
  const lean = (pitch: number): Frame => ({ ...tilt(pitch), $root: [0, 0, HIP_DROP * Math.sin(pitch) * scale] });
  /**
   * A blow from ahead pitches the body back with the mast and the fork flung up; one from behind pitches it forward, the
   * mast thrown down; one on its left slews the cab away.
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
   * body (a run's float carries the rest), so the legs stay clear of the fork however fast it goes. A sole
   * leaves the floor at `leave` of the stance's backward speed and meets it at `land` of it (1 whole: a walk's soft plant
   * and lift; less keeps a run's swing from flinging the foot past its reach, the sole gripping as it lands and peeling
   * off as it goes). The body crouches `crouch` and bobs `bob` twice a cycle (+: highest over the
   * planted foot, a walk's vault; −: lowest, a run's spring), sways `sway` over the planted foot, leans `lean` into the
   * travel and twists `twist` with the stride, the cab turned back against it so its load rides steady.
   */
  const GAITS = [
    { name: "walk", speed: ENEMY_SPEED.walk, stride: 1.2, duty: 0.6, lift: 0.1, ease: 2, leave: 1, land: 1, crouch: 0.07, bob: 0.008, sway: 0.03, lean: 0.03, twist: 0.05 },
    { name: "run", speed: ENEMY_SPEED.run, stride: 2.6, duty: 0.22, lift: 0.1, ease: 1, leave: 0.7, land: 0.45, crouch: 0.07, bob: -0.015, sway: 0.015, lean: 0.05, twist: 0.08 },
    { name: "dash", speed: ENEMY_SPEED.dash, stride: 4.2, duty: 0.13, lift: 0.1, ease: 1, leave: 0.5, land: 0.2, crouch: 0.06, bob: -0.012, sway: 0.008, lean: 0.06, twist: 0.05 },
  ] as const;
  // Dying, the slump lifts the mast `mast` (radians, up) clear of the floor.
  const mast = -0.8;
  const carried: Carry = { rear: 0.03, mast: 0.02, trail: 0.02, tool: 0.03, swing: 0 };

  const idle = defineClip({ id: `${P}/idle`, rig: RIG, duration: 14, loop: true, ...loop(14, u => plus(REST, tilt(Math.sin(TAU * u * 2 + 1.4) * 0.015))) });
  const gaits = walkerGaits(P, RIG, scale, GAITS, REST);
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

  const SLAM_WIND: Frame = { $root: [0, -0.12, 0], ...tilt(-0.12), Mast: [-0.95, 0, 0], Tool: [0.3, 0, 0] };
  // The tine tips meet the deck at this mast angle while the cab leans into the strike.
  const SLAM: Frame = { ...tilt(0.18), Mast: [0.068, 0, 0] };
  // The rear step stays short enough that planting the crouch does not fold the shin into the level boot.
  const CHARGE_WIND: Frame = { $root: [0, -0.12, 0], ...plus(tilt(0.18), leg("R", 0.3, 0)), Mast: [-0.35, 0, 0] };
  const CHARGE: Frame = { $root: [0, 0, 0.15], ...tilt(0.18) };
  /**
   * The charge's dash: it settles in behind its plate, the fork mast raised a little as a ram and its fork tipped up, and
   * every footfall (three across the dash, the dash gait's) jolts the mast down and rocks the cab on its waist.
   */
  const CHARGE_DASH = dash(`${P}/charge-dash`, RIG, REST, CHARGE, u => {
    const settle = ease(Math.min(1, u / 0.25)), step = Math.sin(3 * Math.PI * u);
    return {
      Cab: [0, -0.13 * step, 0], Mast: [-0.3 * settle + 0.1 * Math.abs(step), 0, 0], Tool: [-0.2 * settle + 0.1 * Math.sin(3 * Math.PI * u - 0.8), 0, 0],
    };
  });
  /**
   * A shove rears the body back with the fork raised high and tipped back (−x raises the mast), the cab turned off, then
   * leans in and slams it down onto the target, the cab turning through.
   */
  const SHOVE_SLAM = swing(`${P}/shove-slam`, RIG, "SHOVE", "Tool", {
    cock: { ...lean(-0.06), Cab: [0, 0.3, 0], Mast: [-0.8, 0, 0], Tool: [-0.3, 0, 0] },
    contact: { ...lean(0.06), Cab: [0, -0.12, 0], Mast: [0.12, 0, 0], Tool: [0.1, 0, 0] },
    through: { ...lean(0.16), Cab: [0, -0.2, 0], Mast: [0.18, 0, 0], Tool: [0.15, 0, 0] },
  });
  /** Or it leans in with the fork dipped low, the cab turned off, and rears back scooping it up through the target. */
  const SHOVE_SCOOP = swing(`${P}/shove-scoop`, RIG, "SHOVE", "Tool", {
    cock: { ...lean(0.12), Cab: [0, -0.25, 0], Mast: [0.1, 0, 0], Tool: [0.15, 0, 0] },
    contact: { ...lean(-0.06), Cab: [0, 0.1, 0], Mast: [-0.6, 0, 0], Tool: [-0.35, 0, 0] },
    through: { ...lean(-0.12), Cab: [0, 0.18, 0], Mast: [-0.95, 0, 0], Tool: [-0.5, 0, 0] },
  });
  return {
    idle, forward: gaits, turn, carry,
    // Additive walker motion may pitch the hips only through `tilt`, the thighs counter-turned the same amount, so
    // planted soles stay put; it never rolls them, moves the root or keys the shins and feet.
    stagger: stagger(`${P}/stagger`, RIG, { Cab: [0, 0.08, 0], Mast: [-0.15, 0, 0], Tool: [-0.05, 0, 0] }),
    hits: flinches(P, RIG, blows),
    recoil: kick(`${P}/recoil`, RIG, 1 / 6, { Mast: [-0.05, 0, 0], Tool: [-0.05, 0, 0] }),
    // The knees buckle while the fork stays low and clear of the deck. Under way the fork mast nods on its stops.
    death: deaths(P, RIG, REST, {
      blow: { Mast: [-0.05, 0, 0], Tool: [-0.06, 0, 0] },
      // Fold onto the bent legs, keeping the mast clear rather than rotating the entire wreck over the boom.
      slump: { ...plus(tilt(0.4), plus(leg("L", -0.5, 1.3), leg("R", -0.5, 1.3))), Cab: [0, 0.2, 0], Mast: [mast, 0, 0], Tool: [-0.2, 0, 0], $root: [0, -0.25, 0] },
      impact: { Mast: [-0.025, 0, 0], Tool: [-0.035, 0, 0] },
    }),
    aim: { yaw: { Cab: 0.6 }, limits: [1.2, 0] },
    // At the ready: the fork a little raised, breathing.
    ready: ready(`${P}/ready`, RIG, 1.8, { Mast: [-0.12, 0, 0], Tool: [-0.06, 0, 0] }, { Mast: [-0.045, 0, 0], Tool: [-0.06, 0, 0] }),
    windups: {
      SLAM: windup(`${P}/slam`, RIG, REST, SLAM_WIND, SLAM),
      CHARGE: windup(`${P}/charge`, RIG, REST, CHARGE_WIND, CHARGE),
    },
    dashes: { CHARGE: CHARGE_DASH },
    releases: {
      SLAM: release(`${P}/slam-release`, RIG, REST, SLAM, undefined, AIM_HELD),
      CHARGE: release(`${P}/charge-release`, RIG, REST, CHARGE, undefined, AIM_HELD),
    },
    swings: { SHOVE: [SHOVE_SLAM, SHOVE_SCOOP] },
  };
}
export const clips = (kit: ClipKit): MachineClips => loaderClips(kit, "heavy-loader", SCALE);

/** Part pairs that touch by design (`*` any run of characters): joints seated in sockets, wheels under fenders. The clearance gate lets them sink no deeper than at rest. */
export const LOADER_CONTACTS: readonly (readonly [string, string])[] = [
  // Each leg joint's ball, round about its pivot: the hip ball in the pelvis's side, the knee and ankle balls kissed by
  // the thigh and the shin above them.
  ["hip.*", "pelvis"], ["knee.*", "thigh.*"], ["ankle.*", "shin.*"],
  // The waist ring seated in the pelvis, the cab turning on it.
  ["waist", "pelvis"],
  // The mast's shoulder balls turning on their bosses; the fork's wrist pins turning in the forearms' ends.
  ["arm-shoulder.*", "shoulder-boss.*"], ["wrist.*", "arm.*"],
];

export const rig = RIG;
export const scale = SCALE;
export const contacts = LOADER_CONTACTS;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => loaderParts(kit, "ochre"),
  anchors: {
    muzzle: { bone: "Tool", at: FORK_TIPS },
    head: { bone: "Cab", at: FACE },
  },
});
