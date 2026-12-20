// The Industrial Cutter and the heavy robot the Shears share, on the HEAVY rig: Gort's family on treads.
// A chalk enamel body over a graphite belly on two big rubber drums under round fenders (they roll on the Track
// bones), a drum head-cab with a chalk dome, one big lens eye, a grille mouth, chrome ears and antennae, a funnel
// hopper hung on its back, and as its person tool an oversized terracotta circular saw on a chrome-jointed boom raised over
// the head: the brightest, most saturated part. The named Shears carries a saw each side and a chrome crest. Bones
// and rest pose are RIGS.HEAVY's; +z forward.
//
// Nothing clips. The head-cab turns all the way round on its slew ring to
// watch whoever is nearest, so everything above the deck rides it: the hopper hangs from a hinge on the cab's back
// (it swings on the Hopper bone) and turns with it. Every boom joint turns about x, so its links clear each other by
// lying in planes apart along x: the upper boom's drop, then the forearm and the saw's spindle arm, then the blade,
// then its guard on the spindle's far end. Each joint's ball or axle is round about its own pivot.
import type { Manifold } from "manifold-3d";
import type { Frame } from "../../src/client/anim/clip";
import type { Blows, MachineClips } from "../../src/client/anim/machines/common";
import { HEAVY_DRUM as DRUM, HEAVY_TREAD } from "../../src/shared/machine-dimensions";
import type { Vec2, Vec3 } from "../core/types";
import type { MachinePart } from "./kit/geometry";
import type { ClipKit, GeometryKit, MachineGeometryOf } from "./kit/model";

/**
 * The boom, every joint on RIGS.HEAVY's pivot (y, z): shoulder on ArmUpper, a knuckle raised over the cab, the drop
 * slanting in to the elbow in the plane x = 0.23, the elbow's axle on ArmFore across to the forearm in the plane
 * x = `fore`, the wrist on ToolHead.
 */
const BOOM = { shoulder: [0.37, 0.96, 0.3], knuckle: [0.4, 1.34, 0.44], elbow: [0.23, 0.83, 0.62], fore: 0.37, wrist: [0.37, 0.69, 0.92] } as const;
/** Each blade spins on RIGS.HEAVY's Saw bone, whose axle runs along x through (0, centre y, centre z). */
const SAW = { centre: [0.5, 0.64, 1.04] as Vec3, radius: 0.36, teeth: 16, thickness: 0.05 } as const;
/** The front of the left saw's bite (before scale): where the sweep comes from. */
export const SAW_MOUTH: Vec3 = [-SAW.centre[0], SAW.centre[1], SAW.centre[2] + SAW.radius];
/** The left boom's wrist, and the Saw bone's own pivot on the machine's centre line (before scale): what a variant hangs another tool from. */
export const WRIST: Vec3 = [-BOOM.wrist[0], BOOM.wrist[1], BOOM.wrist[2]];
export const SAW_PIVOT: Vec3 = [0, SAW.centre[1], SAW.centre[2]];
/** The cab's centre, where heads and nameplates hang (before scale). */
export const CAB: Vec3 = [0, 1.02, 0.02];
/** The head-cab: a drum on the slew ring, its dome above. */
const HEAD = { y: 0.99, z: 0.04, radius: 0.34, height: 0.42 } as const;
/** The hopper's hinge pin across the cab's back at the funnel's front rim, on RIGS.HEAVY's Hopper bone. */
const HINGE: Vec3 = [0, 1.1, -0.345];

interface HeavyOptions {
  /** A saw on each side (the Shears), else only on the left (−x). */
  twin: boolean;
  /** The named machine's chrome crest along the dome. */
  crest: boolean;
}

/** A flat saw blade in the y–z plane: a toothed disc `thickness` thick along x, centred at `at`. */
function sawBlade({ cylinder, manifold, subtract }: GeometryKit, at: Vec3): Manifold {
  const { CrossSection } = manifold();
  const outline: Vec2[] = [];
  for (let i = 0; i < SAW.teeth; i++) {
    const a = (2 * Math.PI * i) / SAW.teeth, b = (2 * Math.PI * (i + 0.72)) / SAW.teeth;
    outline.push([Math.cos(a) * SAW.radius, Math.sin(a) * SAW.radius]);
    outline.push([Math.cos(b) * (SAW.radius - 0.06), Math.sin(b) * (SAW.radius - 0.06)]);
  }
  // Four cooling apertures leave a solid hub and tooth rim, breaking up the disc without moving its axle or bite.
  let blade = new CrossSection([outline]).extrude(SAW.thickness, 0, 0, [1, 1], true).rotate([0, 90, 0]).translate(at);
  for (const [y, z] of [[0.19, 0], [0, 0.19], [-0.19, 0], [0, -0.19]])
    blade = subtract(blade, cylinder(0.066, 0.12, 0.01, [at[0], at[1] + y!, at[2] + z!], "x", 12));
  return blade;
}

export function heavyParts(kit: GeometryKit, options: HeavyOptions): MachinePart[] {
  const { band, box, dome, drum, eye, lathe, ring, rod, rounded, roundedBox, sphere, subtract } = kit;
  const out: MachinePart[] = [];
  const add = (part: MachinePart) => out.push(part);

  // ---- body (Chassis): graphite belly, chalk enamel deck, a chrome bumper, rubber drums under round fenders ----
  add({ name: "belly", bone: "Chassis", paint: "graphite", solid: roundedBox([0.9, 0.32, 1.2], 0.1, [0, 0.43, 0]) });
  add({ name: "deck", bone: "Chassis", paint: "chalk", on: "belly", solid: roundedBox([0.98, 0.22, 1.2], 0.065, [0, 0.64, 0]) });
  add({ name: "deck-band", bone: "Chassis", paint: "chrome", on: "deck", solid: roundedBox([1.0, 0.04, 1.22], 0.018, [0, 0.55, 0]) });
  add({ name: "bumper", bone: "Chassis", paint: "chrome", on: "belly", solid: rounded([[-0.36, 0.42, 0.62], [0.36, 0.42, 0.62]], 0.06) });
  add({ name: "axle", bone: "Chassis", paint: "graphite", on: "belly", solid: drum(0.08, 2 * DRUM.x + 0.1, 0.02, [0, DRUM.y, 0], "x", 12) });
  for (const [side, dx] of [["L", 1], ["R", -1]] as const) {
    const bone = `Track.${side}`, at: Vec3 = [dx * DRUM.x, DRUM.y, 0];
    add({
      name: `fender.${side}`, bone: "Chassis", paint: "chalk", on: "deck",
      solid: drum(DRUM.radius + 0.07, DRUM.width + 0.08, 0.05, at, "x", 28).intersect(box([0.5, 0.5, 1.0], 0.02, [at[0], at[1] + 0.3, 0])),
    });
    // ---- drums (Track.L, Track.R): a rubber roller with chunky tread blocks and a chrome hubcap ----
    add({ name: `drum.${side}`, bone, paint: "rubber", on: "axle", solid: drum(DRUM.radius - 0.04, DRUM.width, 0.05, at, "x", 12) });
    add({ name: `hubcap.${side}`, bone, paint: "chrome", on: `drum.${side}`, solid: dome(0.15, 0.07, [at[0] + dx * (DRUM.width / 2 - 0.01), at[1], 0], dx > 0 ? "x" : "-x", 12) });
    for (let i = 0; i < DRUM.treads; i++) {
      const angle = (360 * i) / DRUM.treads, rad = (angle * Math.PI) / 180, r = DRUM.radius - HEAVY_TREAD.inset;
      add({
        name: `tread-${i}.${side}`, bone, paint: "rubber", on: `drum.${side}`,
        solid: box([DRUM.width + HEAVY_TREAD.overhang, HEAVY_TREAD.radial, HEAVY_TREAD.along], HEAVY_TREAD.round, [0, 0, 0], [angle, 0, 0]).translate([at[0], at[1] + Math.cos(rad) * r, Math.sin(rad) * r]),
      });
    }
  }

  // ---- head-cab (Turret): a slew ring round the turret's axis, the enamel drum and its dome, the one big eye, a grille mouth, ears ----
  add({ name: "ring", bone: "Turret", paint: "graphite", on: "deck", solid: drum(0.34, 0.12, 0.03, [0, 0.78, 0.03], "y", 12) });
  add({ name: "cab", bone: "Turret", paint: "chalk", on: "ring", solid: drum(HEAD.radius, HEAD.height, 0.08, [0, HEAD.y, HEAD.z], "y", 14) });
  add({ name: "cab-dome", bone: "Turret", paint: "chalk", on: "cab", solid: dome(HEAD.radius - 0.02, 0.2, [0, HEAD.y + HEAD.height / 2 - 0.03, HEAD.z], "y", 14) });
  add({ name: "cab-band", bone: "Turret", paint: "chrome", on: "cab", solid: band(HEAD.radius - 0.012, 0.022, [0, HEAD.y + HEAD.height / 2 - 0.03, HEAD.z], "y", 12) });
  add({ name: "cab-skirt", bone: "Turret", paint: "chrome", on: "cab", solid: band(HEAD.radius - 0.005, 0.02, [0, HEAD.y - HEAD.height / 2 + 0.06, HEAD.z], "y", 12) });
  out.push(...eye("eye", "Turret", "cab", [0, HEAD.y + 0.05, HEAD.z + HEAD.radius - 0.015], 0.11, "z"));
  add({ name: "grille", bone: "Turret", paint: "graphite", on: "cab", solid: roundedBox([0.26, 0.08, 0.08], 0.025, [0, HEAD.y - 0.12, HEAD.z + HEAD.radius - 0.02]) });
  for (let i = 0; i < 3; i++)
    add({ name: `grille-bar-${i}`, bone: "Turret", paint: "chrome", on: "grille", solid: rod([-0.11, HEAD.y - 0.142 + i * 0.022, HEAD.z + HEAD.radius + 0.018], [0.11, HEAD.y - 0.142 + i * 0.022, HEAD.z + HEAD.radius + 0.018], 0.008, 8) });
  for (const [side, dx] of [["L", 1], ["R", -1]] as const) {
    add({ name: `ear.${side}`, bone: "Turret", paint: "chrome", on: "cab", solid: drum(0.09, 0.08, 0.022, [dx * HEAD.radius, HEAD.y + 0.05, HEAD.z], "x", 12) });
    add({ name: `antenna.${side}`, bone: "Turret", paint: "chrome", on: `ear.${side}`, solid: rod([dx * 0.36, HEAD.y + 0.08, HEAD.z], [dx * 0.4, HEAD.y + 0.5, HEAD.z - 0.08], 0.013, 8) });
    add({ name: `antenna-tip.${side}`, bone: "Turret", paint: "terracotta", on: `antenna.${side}`, solid: sphere(0.038, [dx * 0.4, HEAD.y + 0.51, HEAD.z - 0.08], 12) });
  }
  // The named machine's chrome crest: a swept fin along the dome's crown.
  if (options.crest)
    add({ name: "crest", bone: "Turret", paint: "chrome", on: "cab-dome", solid: rounded([[0, 1.36, -0.22], [0, 1.47, 0.0], [0, 1.4, 0.2], [0, 1.3, 0.24]], 0.03, 12) });

  // ---- hopper (Hopper): a flared funnel, chrome-rimmed, hung by its front rim on a sleeve round the hinge pin across
  // the cab's back. It swings about the pin, so its rim stays where it hangs and its tapering body swings clear of the cab ----
  const [, hy, hz] = HINGE, hopper: Vec3 = [0, 0.86, -0.57];
  add({ name: "hinge", bone: "Turret", paint: "chrome", on: "cab", solid: rounded([[-0.1, hy, -0.27], [0.1, hy, -0.27], [-0.1, hy, hz], [0.1, hy, hz]], 0.02, 12) });
  add({ name: "hopper-sleeve", bone: "Hopper", paint: "chrome", on: "hinge", solid: ring(0.016, 0.034, 0.16, 0.005, HINGE, "x", 12) });
  add({
    name: "hopper", bone: "Hopper", paint: "chalk", on: "hopper-sleeve",
    solid: subtract(lathe([[0, 0], [0.11, 0], [0.2, 0.2], [0.2, 0.24], [0, 0.24]], hopper, "y", 12),
      lathe([[0, 0.04], [0.08, 0.04], [0.17, 0.22], [0.17, 0.32], [0, 0.32]], hopper, "y", 12)),
  });
  add({ name: "hopper-rim", bone: "Hopper", paint: "chrome", on: "hopper", solid: band(0.185, 0.016, [0, 1.1, hopper[2]], "y", 12) });

  // ---- boom and saw (ArmUpper, ArmFore, ToolHead, Saw), on the left, and on the right too when twin ----
  for (const [side, dx] of options.twin ? [["L", -1], ["R", 1]] as const : [["L", -1]] as const) {
    const p = (point: readonly [number, number, number]): Vec3 => [dx * point[0], point[1], point[2]];
    const [, cy, cz] = SAW.centre;
    add({ name: `shoulder-pod.${side}`, bone: "Turret", paint: "chalk", on: "cab", solid: rounded([p([0.2, 0.95, 0.12]), p([0.3, 0.96, 0.28])], 0.1, 12) });
    add({ name: `shoulder.${side}`, bone: "ArmUpper", paint: "chrome", on: `shoulder-pod.${side}`, solid: sphere(0.12, p(BOOM.shoulder), 12) });
    add({ name: `boom-rise.${side}`, bone: "ArmUpper", paint: "chalk", on: `shoulder.${side}`, solid: rounded([p(BOOM.shoulder), p(BOOM.knuckle)], 0.075, 12) });
    add({ name: `knuckle.${side}`, bone: "ArmUpper", paint: "chrome", on: `boom-rise.${side}`, solid: sphere(0.08, p(BOOM.knuckle), 12) });
    add({ name: `boom-drop.${side}`, bone: "ArmUpper", paint: "chalk", on: `knuckle.${side}`, solid: rounded([p(BOOM.knuckle), p(BOOM.elbow)], 0.07, 12) });
    // The elbow's axle runs across from the drop's plane to the forearm's.
    const [, ey, ez] = BOOM.elbow;
    add({ name: `elbow.${side}`, bone: "ArmFore", paint: "chrome", on: `boom-drop.${side}`, solid: drum(0.08, 0.22, 0.02, p([0.31, ey, ez]), "x", 12) });
    add({ name: `fore.${side}`, bone: "ArmFore", paint: "chalk", on: `elbow.${side}`, solid: rounded([p([BOOM.fore, ey, ez]), p(BOOM.wrist)], 0.065, 12) });
    add({ name: `fore-band.${side}`, bone: "ArmFore", paint: "chrome", on: `fore.${side}`, solid: band(0.07, 0.016, p([BOOM.fore, 0.735, 0.82]), "z", 12) });
    // The saw's spindle runs out from the wrist past the blade; the blade and its hub spin on it.
    add({ name: `wrist.${side}`, bone: "ToolHead", paint: "chrome", on: `fore.${side}`, solid: sphere(0.07, p(BOOM.wrist), 12) });
    add({ name: `arbor.${side}`, bone: "ToolHead", paint: "chalk", on: `wrist.${side}`, solid: rounded([p(BOOM.wrist), p([BOOM.fore, cy, cz])], 0.05, 12) });
    add({ name: `spindle.${side}`, bone: "ToolHead", paint: "chrome", on: `arbor.${side}`, solid: drum(0.035, 0.27, 0.01, p([0.465, cy, cz]), "x", 12) });
    add({ name: `saw-hub.${side}`, bone: "Saw", paint: "chrome", on: `spindle.${side}`, solid: drum(0.09, 0.11, 0.025, p([0.5, cy, cz]), "x", 12) });
    add({ name: `saw.${side}`, bone: "Saw", paint: "terracotta", on: `saw-hub.${side}`, solid: sawBlade(kit, p(SAW.centre)) });
    // A chalk guard hoods the blade's top and back above the deck (the turret swings the blade's back over it); the
    // front and bottom bite. A stay holds it from the spindle's far end, clear of the hub.
    add({ name: `guard-stay.${side}`, bone: "ToolHead", paint: "chrome", on: `spindle.${side}`, solid: rounded([p([0.5875, cy, cz]), p([0.5875, cy + 0.25, cz - 0.3])], 0.016, 10) });
    const at = p([0.5275, cy, cz]);
    add({
      name: `guard.${side}`, bone: "ToolHead", paint: "chalk", on: `guard-stay.${side}`,
      solid: ring(SAW.radius + 0.015, SAW.radius + 0.075, 0.145, 0.025, at, "x", 14).intersect(box([0.3, 0.6, 0.6], 0.02, [at[0], cy + 0.42, cz - 0.12])),
    });
  }
  return out;
}

// ---- clips -------------------------------------------------------------------------------------------------------------
// The heavy rig: the Industrial Cutter and Shears, a tracked chassis under a turret whose boom carries a saw. In a fight
// its turret follows its target (the aim), the boom raised and breathing, the saw turning over; its SNIP auto either
// slews the turret wide and cuts across, or rears the boom and chops it down, the chassis rocking into the blow. Its
// SWEEP winds the turret and boom round, then swings through the cone and unloads back toward centre. A blow rocks the
// chassis and flings up the boom from the side it lands on. Dying, it lists slightly on its tracks as the boom goes slack.
// The turret only ever turns on its slew ring (it sits in the deck, so any tilt would sink the ring into it): every
// flinch, kick and sag tilts the chassis, and the boom and the hopper swing on their own hinges.
const RIG = "HEAVY";
export const REST: Frame = {
  Chassis: [0, 0, 0], Turret: [0, 0, 0], ArmUpper: [-0.12, 0, 0], ArmFore: [-0.1, 0, 0], ToolHead: [0, 0, 0], Hopper: [0, 0, 0], $root: [0, 0, 0],
};
/** The saw's rate, radians a second, at the ready (`saw` curve 1 is its windup's 45). */
const SAW_RATE = 45;
export const SAW_READY = 4 / SAW_RATE;
export const SPINNING = { saw: [[0, SAW_READY], [0.3, 1]] } as const;
/** Through a dash the saw screams at its windup's rate. */
export const SCREAMING = { saw: [[0, 1]] } as const;
/** The cutter's head looks round: right, a hold, left, a hold, home. */
const LOOK = [[0, 0], [0.1, 0], [0.22, -0.13], [0.4, -0.12], [0.5, 0.01], [0.62, 0.13], [0.8, 0.12], [0.92, 0], [1, 0]] as const;

const built = new WeakMap<ClipKit, MachineClips>();
/** The cutter's clips, built once: a variant that extends them (build/machines/shears.ts) plays the very same clips it does not replace. */
export function cutterClips(kit: ClipKit): MachineClips {
  let clips = built.get(kit);
  if (!clips) built.set(kit, clips = author(kit));
  return clips;
}
function author(k: ClipKit): MachineClips {
  const { dash, defineClip, deaths, ease, ENEMY_SPEED, flinches, kick, lookAt, loop, plus, ready, release, response, spin, stagger, swing, TAU, windup } = k;
  const P = "industrial-cutter";

  const idle = defineClip({ id: `${P}/idle`, rig: RIG, duration: 14, loop: true, ...loop(28, u =>
    plus(REST, { Turret: [0, lookAt(u, LOOK), 0],
      Hopper: [Math.sin(TAU * u * 2 + 1.4) * 0.025, 0, 0] })) });
  /** Driving at `speed`: the chassis riding its treads, a jolt every `stride` metres, pitched `lean` into it. */
  const drive = (name: string, speed: number, stride: number, lean: number) => defineClip({
    id: `${P}/${name}`, rig: RIG, duration: stride / speed, loop: true, speed,
    ...loop(12, u => plus(REST, { Chassis: [lean, 0, 0], $root: [0, Math.abs(Math.sin(TAU * u)) * 0.006, 0] })) });
  const gaits = [drive("walk", ENEMY_SPEED.walk, 2.7, 0), drive("run", ENEMY_SPEED.run, 5.6, 0.025), drive("dash", ENEMY_SPEED.dash, 9, 0.05)];

  /**
   * The sweep: the turret wound 35° round with the boom drawn in and the saw flicked up, then swung through the other way,
   * the saw thrown out. The boom itself swings little: turned over the rear deck, it would sink into it.
   */
  const WIND: Frame = { Turret: [0, -35 * Math.PI / 180, 0], ArmUpper: [0.2, 0, 0], ArmFore: [0.08, 0, 0], ToolHead: [0.35, 0, 0], Chassis: [0.05, 0, 0] };
  const STRIKE: Frame = { Turret: [0, 35 * Math.PI / 180, 0], ArmUpper: [-0.1, 0, 0], ToolHead: [-0.35, 0, 0], Chassis: [-0.05, 0, 0.05] };
  /**
   * The sweep's dash: the tracks bite and rock the nose up, then it brakes and pitches down onto the target; the turret
   * carries on through, the boom is thrown out and comes back, and the saw head and the hopper swing after the lurch.
   */
  const sweepDash = dash(`${P}/sweep-dash`, RIG, REST, STRIKE, u => {
    const lurch = Math.sin(Math.PI * u) * (1 - u), settle = ease(u);
    return {
      Chassis: [0.18 * lurch - 0.1 * settle, 0, 0], Turret: [0, 0.3 * settle, 0], ArmUpper: [-0.25 * Math.sin(Math.PI * u), 0, 0],
      ToolHead: [0.35 * lurch - 0.1 * settle, 0, 0], Hopper: [0.25 * Math.sin(TAU * u) * (1 - u), 0, 0],
    };
  }, SCREAMING);

  /**
   * A snip slews the turret wide with the boom drawn in (+x draws the boom back toward the hull, −x throws it out), the
   * tracks rocking back, then lurches in and cuts the saw across the target, the chassis rolling into it. The boom only
   * swings a little either way: turned over the hull's rear deck, any lower and it would sink into it.
   */
  const snipCross = swing(`${P}/snip-cross`, RIG, "SNIP", "ToolHead", {
    cock: { $root: [0, 0, -0.04], Turret: [0, -1.05, 0], ArmUpper: [0.15, 0, 0], ArmFore: [0.08, 0, 0], ToolHead: [0.3, 0, 0], Chassis: [0.06, 0, -0.07], Hopper: [-0.12, 0, 0] },
    contact: { $root: [0, 0, 0.08], Turret: [0, 0.45, 0], ArmUpper: [-0.06, 0, 0], ArmFore: [-0.04, 0, 0], ToolHead: [-0.25, 0, 0], Chassis: [-0.05, 0, 0.06], Hopper: [0.1, 0, 0] },
    through: { $root: [0, 0, 0.24], Turret: [0, 1.05, 0], ArmUpper: [-0.1, 0, 0], ArmFore: [-0.06, 0, 0], ToolHead: [-0.4, 0, 0], Chassis: [-0.07, 0, 0.09], Hopper: [0.16, 0, 0] },
  });
  /** Or it rears back on its tracks with the saw flicked up, then lurches in and hacks the saw down onto the target. */
  const snipChop = swing(`${P}/snip-chop`, RIG, "SNIP", "ToolHead", {
    cock: { $root: [0, 0, -0.05], Turret: [0, 0.12, 0], ArmUpper: [0.3, 0, 0], ArmFore: [0.1, 0, 0], ToolHead: [0.5, 0, 0], Chassis: [0.09, 0, 0], Hopper: [-0.15, 0, 0] },
    contact: { $root: [0, 0, 0.1], Turret: [0, -0.06, 0], ArmUpper: [-0.1, 0, 0], ArmFore: [-0.05, 0, 0], ToolHead: [-0.35, 0, 0], Chassis: [-0.08, 0, 0], Hopper: [0.14, 0, 0] },
    through: { $root: [0, 0, 0.32], Turret: [0, -0.1, 0], ArmUpper: [-0.12, 0, 0], ArmFore: [-0.08, 0, 0], ToolHead: [-0.55, 0, 0], Chassis: [-0.1, 0, 0], Hopper: [0.2, 0, 0] },
  });
  /**
   * A blow from ahead knocks it back on its tracks, the boom flung in; one from behind shoves it on, the boom thrown out;
   * one on its left rolls it away and slews the turret round.
   */
  const BLOWS: Blows = {
    front: { $root: [0, 0, -0.1], Chassis: [0.12, 0, 0], ArmUpper: [0.1, 0, 0], ArmFore: [0.07, 0, 0], ToolHead: [0.33, 0, 0], Hopper: [0.2, 0, 0] },
    back: { $root: [0, 0, 0.1], Chassis: [-0.09, 0, 0], ArmUpper: [-0.16, 0, 0], ArmFore: [-0.1, 0, 0], ToolHead: [-0.2, 0, 0], Hopper: [-0.13, 0, 0] },
    left: { $root: [-0.09, 0, 0], Chassis: [0, 0, 0.21], Turret: [0, -0.26, 0], ArmUpper: [0.13, 0, 0], ToolHead: [0.16, 0, 0], Hopper: [0.13, 0, 0] },
  };

  const sweep = windup(`${P}/sweep`, RIG, REST, WIND, STRIKE, SPINNING);
  // The saw head lags the boom's unloading.
  const sweepRelease = release(`${P}/sweep-release`, RIG, REST, STRIKE, u => ({ ToolHead: [-response(u) * Math.sin(u * Math.PI) * 0.08, 0, 0] }), { saw: [[0, 1], [1, SAW_READY]] });
  const tracks = spin(`${P}/tracks`, RIG, { "Track.L": [1, 0, 0], "Track.R": [-1, 0, 0] }, 1, 13.66);
  const saw = spin(`${P}/saw`, RIG, { Saw: [1, 0, 0] }, TAU / SAW_RATE);

  return {
    idle, forward: gaits,
    // At the ready: the boom raised and breathing, the saw turning over.
    ready: ready(`${P}/ready`, RIG, 1.6,
      { ArmUpper: [-0.37, 0, 0], ArmFore: [-0.1, 0, 0], ToolHead: [0, 0, 0], Hopper: [0, 0, 0] },
      { ArmUpper: [-0.04, 0, 0], ArmFore: [-0.05, 0, 0], ToolHead: [0.08, 0, 0], Hopper: [0.05, 0, 0] },
      { saw: [[0, SAW_READY]] }),
    windups: { SWEEP: sweep, CUTTER_WHIRL: sweep },
    dashes: { SWEEP: sweepDash, CUTTER_WHIRL: sweepDash },
    releases: { SWEEP: sweepRelease, CUTTER_WHIRL: sweepRelease },
    swings: { SNIP: [snipCross, snipChop] },
    stagger: stagger(`${P}/stagger`, RIG, { Chassis: [0.04, 0, 0.07], ArmUpper: [0.12, 0, 0] }),
    hits: flinches(P, RIG, BLOWS),
    recoil: kick(`${P}/recoil`, RIG, 1 / 6, { Chassis: [0.05, 0, 0], ArmFore: [-0.55, 0, 0], ToolHead: [-0.22, 0, 0] }),
    death: deaths(P, RIG, REST, {
      blow: { ArmUpper: [-0.07, 0, 0] },
      // The saw droops to the floor and the hopper settles with the chassis, not a top-heavy roll onto its side. Drooped
      // further (ArmFore 0.2), the saw reached under the tracks on one side, and the wreck lay tipped 19° onto it.
      slump: { root: [0.04, 0, -0.1], Turret: [0, 0.35, 0], ArmFore: [0.05, 0, 0], ToolHead: [0.1, 0, 0], Hopper: [0.2, 0, 0] },
      impact: { ArmUpper: [-0.035, 0, 0], Hopper: [-0.035, 0, 0] },
    }),
    spins: [
      // The tracks turn a revolution every 13.7 m; the saw at its curve's share of 45 rad/s.
      { clip: tracks, per: "metre" },
      { clip: saw, per: "second", curve: "saw" },
    ],
    // The turret follows its target.
    aim: { yaw: { Turret: 1 }, limits: [Math.PI, 0] },
  };
}

/** Part pairs that touch by design (`*` any run of characters): joints seated in sockets, wheels under fenders. The clearance gate lets them sink no deeper than at rest. */
export const CUTTER_CONTACTS: readonly (readonly [string, string])[] = [
  // The drums turn on the axle and under their fenders' hoods.
  ["axle", "drum.*"], ["drum.*", "fender.*"], ["tread-*", "fender.*"], ["hubcap.*", "fender.*"],
  // The slew ring seated in the deck; the hopper's sleeve on its hinge pin.
  ["ring", "deck"], ["hopper-sleeve", "hinge"],
  // The boom's joints: the shoulder ball in its pod, the elbow and the wrist balls, the saw turning on its spindle.
  ["shoulder.*", "shoulder-pod.*"], ["boom-rise.*", "shoulder-pod.*"], ["elbow.*", "boom-drop.*"], ["wrist.*", "fore.*"], ["arbor.*", "fore.*"],
  ["saw-hub.*", "spindle.*"], ["saw.*", "spindle.*"],
];

export const rig = RIG;
export const scale = 1;
export const contacts = CUTTER_CONTACTS;
export const clips = cutterClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => heavyParts(kit, { twin: false, crest: false }),
  anchors: {
    muzzle: { bone: "ToolHead", at: SAW_MOUTH },
    head: { bone: "Turret", at: CAB },
  },
});
