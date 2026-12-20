// The north wing's heavy pieces (Chapter Two): the Cargo Spine's conveyor and purge grilles, the Heavy Lift Bay's
// catwalk decks, gantry cranes, console deck and crane console, and the Reactor Heart's core cradle and coolant pumps.
// Same language as the Recovery Deck's hoist: ochre working steel, graphite structure, chalk shells, bare steel and
// rubber where the real thing is, brass deco strips, cyan only on screens and gauges, and the reactor's warm light where the Heart is.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { compose, concat, transform, type MeshData, type Paint, type Part } from "../core/mesh";
import type { Mat4, Vec2, Vec3 } from "../core/types";
import { consoleDeckTiers, WALL_THICKNESS, type PropSlot, type Side } from "../../src/shared/world";
import { revolve } from "../core/shapes";
import { AMBER_LIGHT, DECO_LIGHT, glow, lamp, made, meshPart, PAINTS, readout } from "../core/paint";
import { block, polygon, slab, yawQuat } from "../core/primitives";
import { type Arch } from "./wall-plan";
import { hatchStripes } from "./industry";
import {
  beam, boltedPlate, bolts, boxGirder, cableRun, gusset, handrail as guardRail, hazard, hookBlock, ram, Rig, rod, trolleyRail, warningPlate, yawFrame,
  type RigMaterial,
} from "./rigging";
import type { RoomContext } from "./room";
import { workPart } from "./props/kit";

const place = (slot: PropSlot, mesh: MeshData) => transform(mesh, compose(slot.at, yawQuat(slot.yaw)));
const cylinderX = (length: number, r: number, segments: number) => manifold().Manifold.cylinder(length, r, r, segments, true).rotate(0, 90, 0);
const cylinderY = (length: number, r: number, segments: number) => manifold().Manifold.cylinder(length, r, r, segments, true).rotate(90, 0, 0);

/** Grille wells and the crane's cables and slings: the darkest bare steel, one material. */
const DARK_STEEL: Paint = made("metal", "graphite", 0.22);
/** The eight corners of the box from `min` to `max`: hull them for a sharp-edged slat or brace, too slight to bevel. */
function corners(min: Vec3, max: Vec3): Vec3[] {
  return [0, 1, 2, 3, 4, 5, 6, 7].map(k => [k & 1 ? max[0] : min[0], k & 2 ? max[1] : min[1], k & 4 ? max[2] : min[2]]);
}
/** Walkable decks and treads: riveted deck plate in the deck ramp, lighter than the walls. */
export const DECK_PLATE: Paint = made("metal", "deck", 0.66);
/** The reactor's heat seen deeper in: glow between cooling fins and under the cradle's ring. */
export const HEAT_LIGHT: Paint = glow("heat");

/** Local (u, v) → the plane at height y facing up, (u, y, −v); the hatch's frame. */
export const floorPlane = (y: number): Mat4 => [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, y, 0, 1];
/** A flat ring from r0 to r1 about (x, z) at height y, facing up, `segments` round. */
export function floorRing(x: number, z: number, r0: number, r1: number, y: number, segments = 64): MeshData {
  const outer: Vec2[] = [], inner: Vec2[] = [];
  for (let k = 0; k < segments; k++) {
    const a = (k / segments) * Math.PI * 2;
    outer.push([x + Math.cos(a) * r1, -z + Math.sin(a) * r1]);
    inner.push([x + Math.cos(a) * r0, -z + Math.sin(a) * r0]);
  }
  return polygon([outer, inner.reverse()], floorPlane(y));
}

// ---- the Cargo Spine ----------------------------------------------------------------------------

/**
 * A belt conveyor running along the footprint's depth (z), its belt the footprint's flat top so a player can run along
 * it: ochre side stringers on graphite legs, a rubber belt between steel end drums, steel return rollers under it, a
 * panelled chalk drive housing at the +z end with brass deco slots, and ochre chevrons on the belt pointing the way it
 * runs (+z → −z). Nothing leaves the footprint.
 */
export const conveyor = (slot: PropSlot): Part[] => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const rail = 0.16, post = w / 2 - 0.2;
  const stringers = Manifold.union([-1, 1].map(s => block([s > 0 ? w / 2 - rail : -w / 2, h - 0.34, -d / 2], [s > 0 ? w / 2 : -w / 2 + rail, h, d / 2], 0.03)));
  const legs: Manifold[] = [], rollers: Manifold[] = [];
  const count = Math.max(2, Math.round(d / 2.2) + 1);
  for (let k = 0; k < count; k++) {
    const z = -d / 2 + 0.35 + ((d - 0.7) * k) / (count - 1);
    for (const s of [-1, 1]) legs.push(block([s * post - 0.07, 0.05, z - 0.07], [s * post + 0.07, h - 0.33, z + 0.07], 0.02),
      block([s * post - 0.15, 0, z - 0.15], [s * post + 0.15, 0.06, z + 0.15], 0.015));
    legs.push(block([-post, 0.16, z - 0.05], [post, 0.26, z + 0.05], 0.02));
  }
  for (let z = -d / 2 + 1; z < d / 2 - 1.6; z += 1.3) rollers.push(cylinderX(w - 2 * rail, 0.06, 10).translate(0, h - 0.5, z));
  const drums = [-1, 1].map(s => cylinderX(w - 2 * rail - 0.02, 0.13, 16).translate(0, h - 0.13, s * (d / 2 - 0.2)));
  const belt = block([-w / 2 + rail, h - 0.16, -d / 2 + 0.2], [w / 2 - rail, h, d / 2 - 0.2], 0.03);
  const drive = block([-w / 2 + rail + 0.04, 0.22, d / 2 - 1.5], [w / 2 - rail - 0.04, h - 0.2, d / 2 - 0.4], 0.05);
  const lights: MeshData[] = [-1, 1].map(s => toMesh(block([s * (w / 2 - rail - 0.04) - 0.012, 0.4, d / 2 - 1.3], [s * (w / 2 - rail - 0.04) + 0.012, 0.48, d / 2 - 0.6], 0.004)));
  // Chevrons 3 mm over the belt, every 2 m, pointing −z.
  const chevrons: MeshData[] = [];
  const half = (w - 2 * rail) / 2 - 0.12;
  for (let z = -d / 2 + 1.4; z < d / 2 - 1.8; z += 2) {
    const tip = -z + 0.35, back = -z - 0.1;
    chevrons.push(polygon([[[-half, back], [0, tip], [half, back], [half, back - 0.14], [0, tip - 0.14], [-half, back - 0.14]]], floorPlane(h + 0.003)));
  }
  return [
    meshPart(`${slot.id}-stringers`, place(slot, toMesh(stringers)), PAINTS.ochre),
    meshPart(`${slot.id}-legs`, place(slot, toMesh(Manifold.union(legs))), PAINTS.graphite),
    meshPart(`${slot.id}-rollers`, place(slot, toMesh(Manifold.union([...rollers, ...drums]))), PAINTS.steel),
    meshPart(`${slot.id}-belt`, place(slot, toMesh(belt)), PAINTS.rubber),
    meshPart(`${slot.id}-drive`, place(slot, toMesh(drive)), made("enamel", "chalk", 0.72)),
    meshPart(`${slot.id}-chevrons`, place(slot, concat(chevrons, `${slot.id}-chevrons`)), PAINTS.ochre),
    meshPart(`${slot.id}-lights`, place(slot, concat(lights, `${slot.id}-lights`)), DECO_LIGHT, false),
  ];
};

/**
 * A purge grille laid flush in the deck (15 mm at most, so it stays floor dressing): a dark well under bare steel slats
 * across its width, in a steel frame ringed by an ochre border. Its anchor (the recipe's) marks its centre.
 */
export const vent = (slot: PropSlot): Part[] => {
  const [w, , d] = slot.footprint;
  const { Manifold } = manifold();
  const frame = Manifold.union([
    block([-w / 2, 0, -d / 2], [w / 2, 0.014, -d / 2 + 0.1], 0.004), block([-w / 2, 0, d / 2 - 0.1], [w / 2, 0.014, d / 2], 0.004),
    block([-w / 2, 0, -d / 2 + 0.1], [-w / 2 + 0.1, 0.014, d / 2 - 0.1], 0.004), block([w / 2 - 0.1, 0, -d / 2 + 0.1], [w / 2, 0.014, d / 2 - 0.1], 0.004),
  ]);
  const slats: Manifold[] = [];
  for (let x = -w / 2 + 0.2; x < w / 2 - 0.12; x += 0.13) slats.push(block([x - 0.03, 0.002, -d / 2 + 0.1], [x + 0.03, 0.012, d / 2 - 0.1], 0.003));
  const b = 0.07;
  const border: MeshData[] = [
    [-w / 2 - b, -d / 2 - b, w / 2 + b, -d / 2], [-w / 2 - b, d / 2, w / 2 + b, d / 2 + b],
    [-w / 2 - b, -d / 2, -w / 2, d / 2], [w / 2, -d / 2, w / 2 + b, d / 2],
  ].map(([x0, z0, x1, z1]) => slab(x0!, z0!, x1!, z1!, 0.004));
  return [
    meshPart(`${slot.id}-well`, place(slot, slab(-w / 2 + 0.1, -d / 2 + 0.1, w / 2 - 0.1, d / 2 - 0.1, 0.002)), DARK_STEEL),
    meshPart(`${slot.id}-frame`, place(slot, toMesh(Manifold.union([frame, ...slats]))), PAINTS.iron, false),
    meshPart(`${slot.id}-border`, place(slot, concat(border, `${slot.id}-border`)), PAINTS.ochre),
  ];
};

/** A louvre fills its blind arch from this far over the sill up to the spring, set this far in from each side. */
const LOUVRE = { over: 0.15, inset: 0.22, slat: 0.2, frame: 0.1 } as const;
interface Louvre { frame: MeshData; slats: MeshData; well: MeshData }

/**
 * An exhaust louvre in a blind arch (the Spine's purge, the Lift Bay's extract): angled slats in a frame over a dark
 * well at the recess's back, from just over the sill to the spring, in the wall frame `matrix` (u along, v up, w out).
 */
export function louvre(matrix: Mat4, { from, to, sill, spring }: Arch, recess: number): Louvre {
  const { Manifold } = manifold();
  const [u0, u1, v0, v1] = [from + LOUVRE.inset, to - LOUVRE.inset, sill + LOUVRE.over, spring - 0.1];
  const f = LOUVRE.frame, back = recess;
  const frame = Manifold.union([
    block([u0, v0, back - 0.12], [u1, v0 + f, back], 0.02), block([u0, v1 - f, back - 0.12], [u1, v1, back], 0.02),
    block([u0, v0, back - 0.12], [u0 + f, v1, back], 0.02), block([u1 - f, v0, back - 0.12], [u1, v1, back], 0.02),
  ]);
  const blades: Manifold[] = [];
  // A tall louvre spaces its blades wider, so every louvre shows about the same count.
  const pitch = Math.max(LOUVRE.slat, (v1 - v0) / 24);
  for (let v = v0 + f + 0.08; v < v1 - f - 0.06; v += pitch)
    blades.push(Manifold.hull([...corners([u0 + f, v - 0.02, back - 0.1], [u1 - f, v + 0.005, back - 0.07]), ...corners([u0 + f, v + 0.08, back - 0.03], [u1 - f, v + 0.105, back - 0.005])]));
  return {
    frame: transform(toMesh(frame), matrix),
    slats: transform(toMesh(Manifold.union(blades)), matrix),
    // The well runs 3 cm in under the frame, so its edges and the slats' ends (on the frame's inner faces) never
    // share a plane.
    well: transform(toMesh(block([u0 + f - 0.03, v0 + f - 0.03, back - 0.02], [u1 - f + 0.03, v1 - f + 0.03, back - 0.005], 0.004)), matrix),
  };
}

/** Louvres as parts: graphite frames, chalk slats and dark wells. */
export function louvreParts(name: string, made: readonly Louvre[]): Part[] {
  if (!made.length) return [];
  return [
    meshPart(`${name}-frames`, concat(made.map(entry => entry.frame), name), PAINTS.graphite),
    meshPart(`${name}-slats`, concat(made.map(entry => entry.slats), name), PAINTS.chalk),
    meshPart(`${name}-wells`, concat(made.map(entry => entry.well), name), DARK_STEEL, false),
  ];
}

// ---- the Heavy Lift Bay -------------------------------------------------------------------------

/**
 * A catwalk deck along a wall (its −z side), its top the footprint's: a riveted deck-plate walkway in steel edge
 * channels with an ochre nosing along the inner edge, joists and two stringers under it, and heavy graphite knee braces
 * back to the wall every few metres, all above a player's head. Downlights hang under every third joist, so the floor
 * the deck shades stays lit for whoever walks under it.
 */
export const catwalk = (slot: PropSlot): Part[] => {
  const [L, t, D] = slot.footprint;
  const { Manifold } = manifold();
  const plate = block([-L / 2, t - 0.05, -D / 2], [L / 2, t, D / 2 - 0.12], 0.015);
  const steel: Manifold[] = [
    block([-L / 2, 0, D / 2 - 0.12], [L / 2, t, D / 2], 0.02),
    ...[-D / 2 + 0.35, D / 2 - 0.45].map(z => block([-L / 2, -0.32, z - 0.09], [L / 2, t - 0.05, z + 0.09], 0.02)),
  ];
  // Joists: plain bars, too slight for a bevel to read, laid between the stringers rather than merged with them.
  const joists: number[] = [];
  for (let x = -L / 2 + 0.5; x < L / 2; x += 1.5) { joists.push(x); steel.push(Manifold.cube([0.1, t + 0.07, D - 0.12]).translate(x - 0.05, -0.12, -D / 2)); }
  // Under every third joist from the second, between the stringers: a graphite housing up into the joist, its face below.
  const housings: Manifold[] = [], faces: MeshData[] = [], mid = -0.05;
  joists.forEach((x, k) => {
    if (k % 3 !== 1) return;
    housings.push(block([x - 0.18, -0.17, mid - 0.18], [x + 0.18, -0.1, mid + 0.18], 0.01));
    faces.push(toMesh(Manifold.cylinder(0.015, 0.13, 0.13, 16).rotate(-90, 0, 0).translate(x, -0.18, mid)));
  });
  const braces: Manifold[] = [];
  const bays = Math.max(1, Math.round(L / 3));
  for (let k = 0; k <= bays; k++) {
    const x = Math.min(L / 2 - 0.15, Math.max(-L / 2 + 0.15, -L / 2 + (L * k) / bays));
    braces.push(Manifold.hull([...corners([x - 0.09, -1.5, -D / 2], [x + 0.09, -0.3, -D / 2 + 0.16]), ...corners([x - 0.09, -0.34, D / 2 - 0.6], [x + 0.09, -0.3, D / 2 - 0.35])]),
      Manifold.cube([0.32, 0.32, 0.08]).translate(x - 0.16, -1.62, -D / 2));
  }
  return [
    meshPart(`${slot.id}-deck`, place(slot, toMesh(plate)), DECK_PLATE),
    meshPart(`${slot.id}-steel`, place(slot, concat(steel.map(piece => toMesh(piece)), `${slot.id}-steel`)), PAINTS.iron),
    meshPart(`${slot.id}-braces`, place(slot, toMesh(Manifold.union(braces))), PAINTS.graphite),
    meshPart(`${slot.id}-nosing`, place(slot, slab(-L / 2, D / 2 - 0.36, L / 2, D / 2 - 0.12, t + 0.003)), PAINTS.ochre, false),
    ...(faces.length ? [
      meshPart(`${slot.id}-lamp-housings`, place(slot, toMesh(Manifold.union(housings))), PAINTS.graphite, false),
      lamp(`${slot.id}-lamps`, place(slot, concat(faces, `${slot.id}-lamps`)), "DOWNLIGHT"),
    ] : []),
  ];
};

/**
 * A catwalk's guard rail (RAILING, standing on its deck): an ochre top tube, a graphite mid rail and posts every
 * 1.5 m along the footprint's width, a steel toe board at its foot.
 */
export const handrail = (slot: PropSlot): Part[] => {
  const [w, h] = slot.footprint;
  const { Manifold } = manifold();
  const count = Math.max(1, Math.round(w / 1.5));
  const posts = Array.from({ length: count + 1 }, (_, k) => Math.min(w / 2 - 0.04, Math.max(-w / 2 + 0.04, -w / 2 + (w * k) / count)))
    .map(x => Manifold.cube([0.08, h - 0.05, 0.08]).translate(x - 0.04, 0, -0.04));
  // The toe board stands 5 mm clear of the deck and inside the end posts' outer faces, so it shares no plane with them.
  const toe = Manifold.cube([w - 0.01, 0.12, 0.06]).translate(-w / 2 + 0.005, 0.005, -0.03);
  return [
    // The tube stops 5 mm inside the end posts' outer faces, which would share its end caps' plane.
    meshPart(`${slot.id}-top`, place(slot, toMesh(cylinderX(w - 0.01, 0.05, 10).translate(0, h - 0.05, 0))), PAINTS.ochre),
    meshPart(`${slot.id}-posts`, place(slot, toMesh(Manifold.union([...posts, Manifold.cube([w, 0.05, 0.05]).translate(-w / 2, h * 0.5 - 0.025, -0.025)]))), PAINTS.graphite),
    meshPart(`${slot.id}-toe`, place(slot, toMesh(toe)), PAINTS.iron),
  ];
};

/** The load a crane carries: a panelled chalk cargo module banded in ochre, or a graphite ballast frame of enamelled cells. */
function craneLoad(kind: "container" | "cells", y: number): { chalk: Manifold[]; chalkPaint: Paint; ochre: Manifold[]; graphite: Manifold[] } {
  if (kind === "container") return {
    chalk: [block([-2.2, y - 2.3, -1.15], [2.2, y, 1.15], 0.08)], chalkPaint: made("enamel", "chalk", 0.72),
    ochre: [-1.4, 0, 1.4].map(x => block([x - 0.16, y - 2.34, -1.19], [x + 0.16, y + 0.04, 1.19], 0.03)),
    // The top frame, and a cast corner block at each bottom corner, proud of the panels.
    graphite: [block([-2.3, y - 0.12, -1.2], [2.3, y + 0.12, 1.2], 0.04),
      ...[-1, 1].flatMap(sx => [-1, 1].map(sz => block([sx * 2.2 - 0.12, y - 2.33, sz * 1.15 - 0.1], [sx * 2.2 + 0.12, y - 2.1, sz * 1.15 + 0.1], 0.02)))],
  };
  const cells = [-0.9, 0, 0.9].flatMap(x => [-0.5, 0.5].map(z => cylinderY(1.3, 0.34, 10).translate(x, y - 1.05, z)));
  // The corner posts stop 5 mm under the ochre frame's top, which would share theirs.
  return {
    chalk: cells, chalkPaint: PAINTS.shell,
    ochre: [block([-1.5, y - 0.2, -0.95], [1.5, y, 0.95], 0.04)],
    graphite: [block([-1.5, y - 1.95, -0.95], [1.5, y - 1.7, 0.95], 0.04), ...[-1, 1].flatMap(sx => [-1, 1].map(sz => block([sx * 1.45 - 0.06, y - 1.95, sz * 0.9 - 0.06], [sx * 1.45 + 0.06, y - 0.005, sz * 0.9 + 0.06], 0.015)))],
  };
}

/**
 * A gantry crane spanning the footprint's width (x) on runways the room draws along its long walls, in the Reactor
 * crane's parts (rigging.ts). At each end a truck straddles its runway rail: riveted side plates, steel wheels on stub
 * axles in greased bearing blocks with brass caps, rubber buffers faced in steel on hazard-edged brackets, and an
 * enamelled drive motor and gearbox. Between the trucks, two ochre box girders on iron flange plates, stiffened up both
 * faces and spliced in thirds with bolted plates, brass deco slots under them, cross ties between them clear of the
 * hook, the trolley's rails along their tops, a railed walkway on gussets with a toe board along the south side and
 * warning plates on the north girder. The festoon's messenger wire runs along the north side, the trolley's cable
 * looping from carriers along it. The trolley: a riveted frame on four wheels, hazard-edged, an enamelled drum with its
 * wound rope between graphite flanges and bearing stands, its finned motor, an amber beacon on a mast; two falls of rope
 * to the hook block, and the load hung from it on slings. Every crane is a `crane` anchor's children: the bridge along
 * the runways, the trolley with its hook (`<id>-trolley-*`, the hook block `<id>-trolley-hook-*`) across the bridge,
 * and the load (`<id>-load-*`) dropped off the hook, so the console's crane (the one whose runway passes nearest the
 * crane console) can be run by its quest; camera obstruction follows these same rendered instances and transforms.
 * The lower loads travel inside the catwalk ring.
 */
export const crane = (slot: PropSlot, ctx: RoomContext): Part[] => {
  const [span, , d] = slot.footprint;
  const { Manifold } = manifold();
  const random = ctx.rng(slot.id);
  const bridge = new Rig(), trolley = new Rig(), hook = new Rig(), load = new Rig();
  /** The girders' bottom and top, their centres off the bridge's middle, and the trucks' wheels' x (over the runway rails). */
  const G0 = 0.9, G1 = 2.2, gauge = d / 2 - 0.3, rail = span / 2 - 0.5, plate = 0.06;
  const girderEnd = rail - 0.36;

  // ---- the end trucks ----
  for (const s of [-1, 1]) {
    const x = s * rail;
    bridge.add("plate", block([x - 0.36, 0.42, -d / 2], [x + 0.36, G1 + 0.15, d / 2], 0.05));
    for (const p of [-1, 1]) bridge.add("plate", block([p > 0 ? x + 0.2 : x - 0.28, 0.02, -d / 2 + 0.25], [p > 0 ? x + 0.28 : x - 0.2, 0.46, d / 2 - 0.25], 0.015));
    for (const z of [-1, 1].map(sz => sz * (d / 2 - 0.55))) {
      bridge.add("steel", Manifold.cylinder(0.14, 0.25, 0.25, 24, true).rotate([0, 90, 0]).translate(x, 0.245, z));
      bridge.add("fittings", rod([x - 0.3, 0.245, z], [x + 0.3, 0.245, z], 0.04, 10));
      for (const p of [-1, 1]) {
        bridge.add("graphite", block([p > 0 ? x + 0.28 : x - 0.4, 0.13, z - 0.12], [p > 0 ? x + 0.4 : x - 0.28, 0.36, z + 0.12], 0.015));
        bridge.add("grease", Manifold.cylinder(0.02, 0.07, 0.07, 14).rotate([0, p * 90, 0]).translate(x + p * 0.4, 0.245, z));
        bridge.add("brass", Manifold.cylinder(0.02, 0.05, 0.05, 14).rotate([0, p * 90, 0]).translate(x + p * 0.42, 0.245, z));
      }
    }
    // Buffers at both ends of the truck, on hazard-edged brackets.
    for (const p of [-1, 1]) {
      hazard(bridge, [x - 0.3, 0.55, p > 0 ? d / 2 : -d / 2 - 0.18], [x + 0.3, 1.05, p > 0 ? d / 2 + 0.18 : -d / 2], 2, 0.1);
      bridge.add("rubber", Manifold.cylinder(0.2, 0.16, 0.16, 16).translate(x, 0.8, p > 0 ? d / 2 + 0.18 : -d / 2 - 0.38));
      bridge.add("steel", Manifold.cylinder(0.03, 0.17, 0.17, 16).translate(x, 0.8, p > 0 ? d / 2 + 0.38 : -d / 2 - 0.41));
    }
    // The drive on the truck's inner face, between the girders: gearbox, enamelled motor finned in graphite and banded
    // in brass, a warning plate.
    const o = x - s * 0.36;
    bridge.add("graphite", block([Math.min(o, o - s * 0.3), 0.55, -0.3], [Math.max(o, o - s * 0.3), 1.25, 0.25], 0.02));
    bridge.add("shell", Manifold.cylinder(0.6, 0.24, 0.24, 24).translate(o - s * 0.24, 0.9, 0.25));
    bridge.add("graphite", ...[0.45, 0.55, 0.65, 0.75].map(z => Manifold.cylinder(0.03, 0.27, 0.27, 24).translate(o - s * 0.24, 0.9, z)));
    bridge.add("brass", Manifold.cylinder(0.04, 0.255, 0.255, 24).translate(o - s * 0.24, 0.9, 0.3));
    warningPlate(bridge, [o - s * 0.3, 0.9, -0.05], [-s, 0, 0], 0.24);
    // The girders' end plates bolted to the truck.
    for (const v of [-gauge, gauge]) for (const p of [-1, 1])
      boltedPlate(bridge, "iron", [s > 0 ? x - 0.58 : x + 0.36, G0 + 0.08, p > 0 ? v + 0.25 : v - 0.27], [s > 0 ? x - 0.36 : x + 0.58, G1 - 0.08, p > 0 ? v + 0.27 : v - 0.25], [0, 0, p], 0.06);
  }

  // ---- the bridge ----
  const stiffeners = Array.from({ length: Math.floor((2 * girderEnd - 0.6) / 1.15) + 1 }, (_, k) => -girderEnd + 0.3 + k * 1.15);
  for (const v of [-gauge, gauge]) {
    boxGirder(bridge, [-girderEnd, girderEnd], v, [G0, G1], { web: 0.5, flange: 0.7, plate }, stiffeners, [-1, 1]);
    for (const u of [-girderEnd / 3, girderEnd / 3]) for (const p of [-1, 1])
      boltedPlate(bridge, "iron", [u - 0.3, G0 + 0.1, p > 0 ? v + 0.25 : v - 0.27], [u + 0.3, G1 - 0.1, p > 0 ? v + 0.27 : v - 0.25], [0, 0, p], 0.07);
    trolleyRail(bridge, [-girderEnd + 0.3, girderEnd - 0.3], G1 + plate, v);
  }
  // The walkway along the south (−z) side, and warning plates down the north girder's face.
  for (let k = 0; k <= 14; k++)
    bridge.add("iron", gusset([-girderEnd + 0.4 + (k * (2 * girderEnd - 0.8)) / 14, G1, -gauge - 0.25], [0, 0, -1], [0, -1, 0], 0.7, 0.45, 0.035));
  bridge.add("plate", block([-girderEnd + 0.3, G1 - 0.01, -gauge - 0.95], [girderEnd - 0.3, G1 + 0.05, -gauge - 0.36], 0.01));
  bridge.add("ochre", block([-girderEnd + 0.3, G1 + 0.05, -gauge - 0.95], [girderEnd - 0.3, G1 + 0.18, -gauge - 0.92], 0.008));
  guardRail(bridge, [[-girderEnd + 0.35, G1 + 0.05, -gauge - 0.88], [girderEnd - 0.35, G1 + 0.05, -gauge - 0.88]], 1.0, 1.5);
  for (const u of [-girderEnd * 0.6, 0, girderEnd * 0.6]) warningPlate(bridge, [u, (G0 + G1) / 2, gauge + 0.28], [0, 0, 1], 0.3);
  const trolleyX = (random() - 0.5) * span * 0.35;
  for (let u = -girderEnd + 1.6; u < girderEnd - 1; u += 3.2)
    if (Math.abs(u - trolleyX) > 1.2) bridge.add("iron", block([u - 0.08, G0 + 0.02, -gauge + 0.25], [u + 0.08, G0 + 0.18, gauge - 0.25], 0.01));
  // The festoon: a messenger wire on posts at the girder's ends along the north side, carriers bunched toward the
  // trolley, its cable looping between them.
  const wire = G1 + 0.95, fz = gauge + 0.55;
  for (const u of [-girderEnd + 0.2, girderEnd - 0.2]) {
    bridge.add("iron", block([u - 0.04, G1 - 0.1, gauge + 0.25], [u + 0.04, G1, fz + 0.05], 0.006));
    bridge.add("rods", rod([u, G1, fz], [u, wire + 0.04, fz], 0.035));
  }
  bridge.add("fittings", rod([-girderEnd + 0.2, wire, fz], [girderEnd - 0.2, wire, fz], 0.014, 6));
  const end = girderEnd - 0.4, carriers = Array.from({ length: 6 }, (_, k) => end - (k * (end - trolleyX - 1.3)) / 5);
  bridge.add("graphite", ...carriers.map(u => block([u - 0.05, wire - 0.09, fz - 0.05], [u + 0.05, wire + 0.01, fz + 0.05], 0.008)));
  bridge.addMesh("cable", cableRun(carriers.map(u => [u, wire - 0.1, fz] as Vec3), 0.032, 0.35),
    cableRun([[end, wire - 0.1, fz], [end + 0.1, G1 - 0.2, fz - 0.05], [end + 0.2, G0 + 0.3, gauge + 0.3]], 0.032));
  const slots: MeshData[] = [-gauge, gauge].map(v => toMesh(block([-span / 2 + 1.5, G0 - plate - 0.012, v - 0.06], [span / 2 - 1.5, G0 - plate + 0.004, v + 0.06], 0.003)));

  // ---- the trolley, its ropes and hook block, and the load ----
  const rt = G1 + plate + 0.05, deck = rt + 0.36, drumY = deck + 0.63;
  for (const u of [-0.85, 0.85]) for (const v of [-gauge, gauge]) {
    trolley.add("steel", Manifold.cylinder(0.1, 0.16, 0.16, 20, true).translate(u, rt + 0.155, v));
    trolley.add("graphite", block([u - 0.12, rt + 0.05, v > 0 ? v + 0.06 : v - 0.18], [u + 0.12, deck, v > 0 ? v + 0.18 : v - 0.06], 0.012));
    trolley.add("grease", Manifold.cylinder(0.02, 0.06, 0.06, 14).translate(u, rt + 0.155, v > 0 ? v + 0.18 : v - 0.2));
  }
  for (const v of [-1, 1]) hazard(trolley, [-1.202, deck - 0.2, v > 0 ? gauge + 0.18 : -gauge - 0.402], [1.202, deck, v > 0 ? gauge + 0.402 : -gauge - 0.18], 2, 0.14);
  for (const u of [-1, 1]) hazard(trolley, [u > 0 ? 1.0 : -1.202, deck - 0.2, -gauge - 0.18], [u > 0 ? 1.202 : -1.0, deck, gauge + 0.18], 0, 0.14);
  trolley.add("plate", block([-1.2, deck, -gauge - 0.4], [1.2, deck + 0.06, gauge + 0.4], 0.012).subtract(block([-0.7, deck - 0.1, -0.5], [0.26, deck + 0.2, 0.5], 0.01)));
  const alongX = (length: number, r: number, from: number) => Manifold.cylinder(length, r, r, 28).rotate([0, 90, 0]).translate(from, drumY, 0);
  trolley.add("shell", alongX(1.1, 0.42, -0.8), alongX(0.55, 0.32, 0.55), Manifold.sphere(0.32, 24).scale([0.3, 1, 1]).translate(1.1, drumY, 0));
  trolley.add("graphite", alongX(0.05, 0.55, -0.86), alongX(0.05, 0.55, 0.3),
    block([-1.02, deck + 0.03, -0.2], [-0.88, drumY + 0.16, 0.2], 0.015), block([0.36, deck + 0.03, -0.2], [0.5, drumY + 0.16, 0.2], 0.015),
    ...[0.75, 0.83, 0.91, 0.99].map(u => alongX(0.03, 0.35, u)));
  trolley.add("steel", ...Array.from({ length: 11 }, (_, k) => alongX(0.09, 0.44, -0.78 + k * 0.098)));
  trolley.add("fittings", rod([-1.05, drumY, 0], [0.55, drumY, 0], 0.07, 12));
  trolley.add("brass", alongX(0.035, 0.335, 0.565));
  for (const v of [-1, 1]) warningPlate(trolley, [0.8, drumY, v * 0.33], [0, 0, v], 0.2);
  trolley.add("fittings", rod([1.1, deck + 0.06, -gauge - 0.3], [1.1, deck + 1.2, -gauge - 0.3], 0.03));
  trolley.add("graphite", Manifold.cylinder(0.04, 0.1, 0.1, 14).rotate([-90, 0, 0]).translate(1.1, deck + 1.36, -gauge - 0.3));
  const beacon = toMesh(Manifold.cylinder(0.16, 0.08, 0.08, 14).rotate([-90, 0, 0]).translate(1.1, deck + 1.2, -gauge - 0.3));
  // The hook block hangs just under the girders, its hook's foot where the slings meet it; the ropes come down to it.
  const hookBottom = G0 - 2.65, scale = 1.3, H = hookBottom + 0.7 * scale;
  const { sheave } = hookBlock(hook, [0, H, 0], scale);
  for (const u of [-0.42, 0.1]) trolley.add("fittings", rod([u, drumY - 0.3, 0.3], [u * 0.3, H + sheave + 0.25, 0.06], 0.035));
  const loadTop = hookBottom - 0.65;
  const cargo = craneLoad(random() < 0.5 ? "container" : "cells", loadTop);
  load.add("ochre", ...cargo.ochre).add("graphite", ...cargo.graphite);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) load.add("rods", rod([0, hookBottom + 0.06, 0.06], [sx * 1.3, loadTop + 0.02, sz * 0.8], 0.03, 6));
  const shift: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, trolleyX, 0, 0, 1];
  ctx.anchors.push({
    name: `crane-${slot.id}`, position: slot.at, rotation: yawQuat(slot.yaw), extras: { anchor: "crane" },
    children: [
      ...bridge.parts(slot.id),
      meshPart(`${slot.id}-lights`, concat(slots, `${slot.id}-lights`), DECO_LIGHT, false),
      ...trolley.placed(shift, new Rig()).parts(`${slot.id}-trolley`),
      ...hook.placed(shift, new Rig()).parts(`${slot.id}-trolley-hook`),
      meshPart(`${slot.id}-trolley-light`, transform(beacon, shift), AMBER_LIGHT, false),
      ...load.placed(shift, new Rig()).parts(`${slot.id}-load`),
      meshPart(`${slot.id}-load-chalk`, toMesh(Manifold.union(cargo.chalk).translate(trolleyX, 0, 0)), cargo.chalkPaint),
    ],
  });
  return [];
};

/**
 * The crane console's deck (consoleDeckTiers): two riveted graphite tiers with deck-plate treads, each tread's front
 * edge hatched, so it reads as a raised station from across the bay.
 */
export const consoleDeck = (slot: PropSlot): Part[] => {
  const { Manifold } = manifold();
  const tiers = consoleDeckTiers(slot);
  const bodies = tiers.map(({ min, max }) => block([min[0], 0, min[2]], [max[0], max[1] - 0.04, max[2]], 0.04));
  const treads = tiers.map(({ min, max }) => block([min[0] + 0.02, max[1] - 0.06, min[2] + 0.02], [max[0] - 0.02, max[1], max[2] - 0.02], 0.02));
  // The front nosing of each tier (its +z edge) and the apron's ends, hatched 3 mm over the tread.
  const [apron, deck] = tiers as [typeof tiers[0], typeof tiers[0]];
  const low = hatchStripes([[apron.min[0] + 0.05, apron.max[2] - 0.35, apron.max[0] - 0.05, apron.max[2] - 0.05]], apron.max[1]);
  const high = hatchStripes([[deck.min[0] + 0.05, deck.max[2] - 0.3, deck.max[0] - 0.05, deck.max[2] - 0.05]], deck.max[1]);
  return [
    meshPart(`${slot.id}-body`, place(slot, toMesh(Manifold.union(bodies))), made("metal", "graphite", 0.5)),
    meshPart(`${slot.id}-treads`, place(slot, toMesh(Manifold.union(treads))), DECK_PLATE),
    meshPart(`${slot.id}-hatch-ochre`, place(slot, concat([low.ochre, high.ochre], `${slot.id}-hatch`)), PAINTS.ochre, false),
    meshPart(`${slot.id}-hatch-graphite`, place(slot, concat([low.graphite, high.graphite], `${slot.id}-hatch`)), PAINTS.graphite, false),
  ];
};

/**
 * The crane console, worked from its +z side: a panelled graphite pedestal under a wide enamelled chalk desk
 * tilted to the operator, two joysticks (steel shafts, ochre knobs), a row of cyan keys, a tall screen hood behind with
 * the crane's cyan display, and a warm beacon on a steel mast that says the crane is live. The joysticks are its work
 * part: locking the crane, they are pulled back to the operator and let go.
 */
export const craneConsole = (slot: PropSlot, ctx: RoomContext): Part[] => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const deskY = h * 0.72;
  const pedestal = Manifold.union([block([-w / 2 + 0.15, 0, -d / 2 + 0.1], [w / 2 - 0.15, deskY - 0.1, d / 2 - 0.2], 0.05),
    block([-w / 2 + 0.05, h - 0.1, -d / 2], [w / 2 - 0.05, h, -d / 2 + 0.3], 0.03),
    block([-w / 2 + 0.05, deskY, -d / 2], [w / 2 - 0.05, h, -d / 2 + 0.12], 0.03)]);
  const mast = cylinderY(0.9, 0.035, 8).translate(w / 2 - 0.2, h + 0.45, -d / 2 + 0.15);
  const desk = Manifold.hull([block([-w / 2, deskY - 0.12, -d / 2 + 0.12], [w / 2, deskY, -d / 2 + 0.2], 0.02), block([-w / 2, deskY - 0.22, d / 2 - 0.06], [w / 2, deskY - 0.12, d / 2], 0.02)]);
  // The joysticks in the frame of their feet on the desk, where they pivot.
  const foot: Vec3 = [0, deskY - 0.07, d * 0.15];
  const shafts = Manifold.union([-0.55, 0.55].map(x => cylinderY(0.26, 0.025, 8).translate(x, 0.15, 0)));
  const knobs = Manifold.union([-0.55, 0.55].map(x => manifold().Manifold.sphere(0.06, 12).translate(x, 0.29, 0)));
  workPart(slot, ctx, foot, { turn: [0.4, 0, 0] }, [meshPart(`${slot.id}-shafts`, toMesh(shafts), PAINTS.steel), meshPart(`${slot.id}-sticks`, toMesh(knobs), PAINTS.ochre)]);
  const lights: MeshData[] = [toMesh(block([-w / 2 + 0.2, deskY + 0.12, -d / 2 + 0.12], [w / 2 - 0.2, h - 0.14, -d / 2 + 0.13], 0.003))];
  for (let k = 0; k < 6; k++) lights.push(toMesh(block([-0.3 + k * 0.12 - 0.035, deskY - 0.07, d * 0.05 - 0.035], [-0.3 + k * 0.12 + 0.035, deskY - 0.045, d * 0.05 + 0.035], 0.004)));
  return [
    meshPart(`${slot.id}-pedestal`, place(slot, toMesh(pedestal)), made("enamel", "graphite", 0.5)),
    meshPart(`${slot.id}-steel`, place(slot, toMesh(mast)), PAINTS.steel),
    meshPart(`${slot.id}-desk`, place(slot, toMesh(desk)), PAINTS.shell),
    readout(`${slot.id}-screens`, place(slot, concat(lights, `${slot.id}-screens`))),
    meshPart(`${slot.id}-beacon`, place(slot, toMesh(cylinderY(0.22, 0.09, 12).translate(w / 2 - 0.2, h + 1, -d / 2 + 0.15))), AMBER_LIGHT, false),
  ];
};

// ---- the Reactor Heart --------------------------------------------------------------------------

/** A ring about the vertical through the origin, from y0 to y1 between radii r0 (0: a disc) and r1. */
function ringY(y0: number, y1: number, r1: number, r0 = 0, segments = 48): Manifold {
  const { Manifold } = manifold();
  const disc = (r: number, grow: number) => Manifold.cylinder(y1 - y0 + 2 * grow, r, r, segments).rotate([-90, 0, 0]).translate(0, y0 - grow, 0);
  return r0 > 0 ? disc(r1, 0).subtract(disc(r0, 0.01)) : disc(r1, 0);
}
/** `count` points round a circle of `radius` at height y, the first `phase` of a step past +x. */
const circle = (radius: number, y: number, count: number, phase = 0.5): Vec3[] => Array.from({ length: count }, (_, k) => {
  const a = ((k + phase) / count) * Math.PI * 2;
  return [Math.cos(a) * radius, y, Math.sin(a) * radius];
});
/** Unit vectors square to unit `dir` (any two). */
function across(dir: Vec3): [Vec3, Vec3] {
  const u0: Vec3 = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const v: Vec3 = [dir[1] * u0[2] - dir[2] * u0[1], dir[2] * u0[0] - dir[0] * u0[2], dir[0] * u0[1] - dir[1] * u0[0]], l = Math.hypot(...v);
  const vn: Vec3 = [v[0] / l, v[1] / l, v[2] / l];
  return [[vn[1] * dir[2] - vn[2] * dir[1], vn[2] * dir[0] - vn[0] * dir[2], vn[0] * dir[1] - vn[1] * dir[0]], vn];
}
/** A bolted pipe flange: an iron disc `r` round, 6 cm thick, centred at `at` across unit `dir`, eight bolts on its `dir` face. */
function pipeFlange(rig: Rig, at: Vec3, dir: Vec3, r: number): void {
  const step = (p: Vec3, t: number): Vec3 => [p[0] + dir[0] * t, p[1] + dir[1] * t, p[2] + dir[2] * t];
  rig.add("iron", rod(step(at, -0.03), step(at, 0.03), r, 16));
  const [u, v] = across(dir), face = step(at, 0.03), b = r * 0.78;
  rig.add("fittings", ...bolts(Array.from({ length: 8 }, (_, k) => {
    const a = ((k + 0.5) / 8) * Math.PI * 2, c = Math.cos(a) * b, s = Math.sin(a) * b;
    return [face[0] + u[0] * c + v[0] * s, face[1] + u[1] * c + v[1] * s, face[2] + u[2] * c + v[2] * s] as Vec3;
  }), dir, 0.022, 0.02));
}
/**
 * A pipe of `material` through `points`, `r` round, a ball elbow at every bend, and at each `flanged` end a flange
 * `r` + 7 cm round whose outer face is the end.
 */
function pipe(rig: Rig, points: readonly Vec3[], r: number, material: RigMaterial = "iron", flanged: readonly boolean[] = [true, true]): void {
  const { Manifold } = manifold();
  for (let k = 0; k + 1 < points.length; k++) rig.add(material, rod(points[k]!, points[k + 1]!, r, 16));
  for (const p of points.slice(1, -1)) rig.add(material, Manifold.sphere(r, 16).translate(...p));
  const ends = [[points[0]!, points[1]!], [points[points.length - 1]!, points[points.length - 2]!]] as const;
  ends.forEach(([end, next], k) => {
    if (!flanged[k]) return;
    const d: Vec3 = [end[0] - next[0], end[1] - next[1], end[2] - next[2]], l = Math.hypot(...d);
    pipeFlange(rig, [end[0] - (d[0] / l) * 0.025, end[1] - (d[1] / l) * 0.025, end[2] - (d[2] / l) * 0.025], [d[0] / l, d[1] / l, d[2] / l], r + 0.07);
  });
}

/**
 * The Heart of the Ship in its cradle (the chapter's goal). The cradle: a riveted graphite foundation drum under a
 * bolted iron base flange, an enamelled chalk shell gusseted down to it and ringed in heat at its foot, and a graphite
 * collar under a bolted iron flange the Heart stands on. A chrome header rings the shell and runs a valved branch out
 * along each diagonal to its corner's pump, elbowing down into the deck where the coolant channel begins. Four clamp
 * arms (`core` anchors, so the finale can open them) pivot on brass pins between iron cheeks on the collar: graphite
 * side plates, a hazard-edged jaw with a rubber pad on the Heart's cage, and a ram from a bracket on the base flange.
 * The Heart, the cradle's work part (it strains up in the clamps while lifted): enamelled caps on bolted iron flanges,
 * a cage of steel bars banded in brass round a core of warm light, and an ochre lifting eye on its lug for the crane.
 */
export const coreCradle = (slot: PropSlot, ctx: RoomContext): Part[] => {
  const [w, h] = slot.footprint;
  const { Manifold } = manifold();
  const r = w / 2 - 0.1;
  const cradle = new Rig();
  // The foundation drum and its bolted base flange; the chalk shell on it, gusseted to the flange all round.
  cradle.add("plate", ringY(0, 0.3, r));
  cradle.add("iron", ringY(0.3, 0.36, r + 0.05, r - 0.55));
  cradle.add("fittings", ...bolts(circle(r - 0.08, 0.36, 36), [0, 1, 0], 0.028, 0.025));
  cradle.add("shell", ringY(0.3, 0.7, r - 0.45));
  for (const [x, , z] of circle(1, 0, 16)) cradle.add("iron", gusset([x * (r - 0.45), 0.36, z * (r - 0.45)], [0, 1, 0], [x, 0, z], 0.28, 0.36, 0.035));
  // The collar the Heart stands on.
  cradle.add("graphite", ringY(0.7, 0.92, 1.6));
  cradle.add("iron", ringY(0.92, 1.0, 1.75, 1.12));
  cradle.add("fittings", ...bolts(circle(1.66, 1.0, 24, 0.25), [0, 1, 0], 0.024, 0.022));

  const header = 0.5, hr = 0.085, hx = r - 0.1;
  cradle.add("chrome", revolve(Array.from({ length: 12 }, (_, k) => [hx + Math.cos((k / 12) * Math.PI * 2) * hr, header + Math.sin((k / 12) * Math.PI * 2) * hr] as Vec2), 64));
  for (const [x, , z] of circle(hx, 0, 12, 0)) cradle.add("iron", block([x - 0.06, 0.36, z - 0.06], [x + 0.06, header - hr + 0.01, z + 0.06], 0.01));
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2, c = Math.cos(a), s = Math.sin(a), at = (t: number, y: number): Vec3 => [c * t, y, s * t];
    pipe(cradle, [at(hx, header), at(3.35, header), at(3.35, 0.06)], 0.1, "chrome", [false, true]);
    pipeFlange(cradle, at(2.7, header), [c, 0, s], 0.17);
    cradle.add("graphite", block([-0.13, header - 0.14, -0.13], [0.13, header + 0.26, 0.13], 0.02).translate(...at(2.95, 0)));
    cradle.add("fittings", rod(at(2.95, header + 0.26), at(2.95, header + 0.42), 0.022));
    cradle.add("ochre", Manifold.cylinder(0.04, 0.17, 0.17, 18, true).subtract(Manifold.cylinder(0.1, 0.12, 0.12, 18, true)).rotate([90, 0, 0]).translate(...at(2.95, header + 0.42)));
    cradle.add("iron", ringY(0, 0.04, 0.24).translate(...at(3.35, 0)));
    cradle.add("fittings", ...bolts(circle(0.2, 0.04, 6).map(([x, y, z]) => [x + c * 3.35, y, z + s * 3.35] as Vec3), [0, 1, 0], 0.022, 0.02));
  }
  // The clamp arms, each built out from its pivot with +x pointing away from the Heart, then turned onto its diagonal.
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2, c = Math.cos(a), s = Math.sin(a);
    const foot: Vec3 = [c * 1.6, 1, s * 1.6], turn = yawFrame([0, 0, 0], a);
    const arm = new Rig();
    for (const z of [-1, 1]) arm.add("plate", Manifold.hull([...[[-0.16, 0], [0.16, 0], [-0.16, 0.32], [0.16, 0.32], [-0.48, 0.78], [-0.22, 0.78], [-0.48, 1.0], [-0.22, 1.0]]
      .flatMap(([x, y]) => [[x!, y!, z * 0.1], [x!, y!, z * 0.155]] as Vec3[])]));
    arm.add("graphite", Manifold.hull([block([-0.1, 0.05, -0.1], [0.1, 0.3, 0.1], 0.01), block([-0.44, 0.74, -0.1], [-0.26, 0.96, 0.1], 0.01)]));
    hazard(arm, [-0.52, 0.95, -0.2], [-0.2, 1.25, 0.2], 2, 0.12);
    arm.add("rubber", block([-0.57, 0.98, -0.17], [-0.5, 1.22, 0.17], 0.015));
    arm.add("brass", rod([0, 0.12, -0.26], [0, 0.12, 0.26], 0.06, 14));
    ram(arm, [0.6, -0.26, 0], [-0.2, 0.55, 0], 0.07, { extended: 0.5, barrel: "graphite", pin: [0, 0, 1] });
    ctx.anchors.push({
      name: `heart-clamp-${k}`, position: [slot.at[0] + foot[0], slot.at[1] + foot[1], slot.at[2] + foot[2]],
      extras: { anchor: "core", index: k },
      children: arm.placed(turn, new Rig()).parts(`heart-clamp-arm-${k}`),
    });
    // The pivot's cheeks on the collar, and the ram's bracket on the base flange, both bolted.
    const fixed = new Rig();
    for (const z of [-1, 1]) fixed.add("iron", block([-0.22, -0.3, z > 0 ? 0.17 : -0.23], [0.2, 0.26, z > 0 ? 0.23 : -0.17], 0.015));
    fixed.add("iron", block([0.48, -0.64, -0.13], [0.7, -0.24, 0.13], 0.015));
    fixed.add("fittings", ...bolts([[0.53, -0.64, 0.09], [0.53, -0.64, -0.09]].map(([x, y, z]) => [x!, y! + 0.4, z!] as Vec3), [0, 1, 0], 0.024, 0.02));
    fixed.placed(yawFrame(foot, a), cradle);
  }
  // The compact Heart rests on the collar and clears the short clamps without leaving the gameplay view.
  const base = 1.0, height = 1.8, radius = 0.95;
  const heart = new Rig();
  heart.add("iron", ringY(0.31, 0.37, radius + 0.17, radius - 0.1), ringY(height - 0.37, height - 0.31, radius + 0.17, radius - 0.1));
  heart.add("fittings", ...bolts(circle(radius + 0.12, 0.37, 16), [0, 1, 0], 0.022, 0.02), ...bolts(circle(radius + 0.12, height - 0.37, 16), [0, -1, 0], 0.022, 0.02));
  heart.add("brass", ringY(0.82, 0.88, radius + 0.09, radius + 0.03), ringY(1.14, 1.2, radius + 0.09, radius + 0.03));
  const cage: Manifold[] = [];
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    cage.push(block([Math.cos(a) * radius - 0.06, 0.3, Math.sin(a) * radius - 0.06], [Math.cos(a) * radius + 0.06, height - 0.35, Math.sin(a) * radius + 0.06], 0.02));
  }
  const caps = Manifold.union([cylinderY(0.35, radius + 0.1, 32).translate(0, 0.175, 0), cylinderY(0.35, radius + 0.1, 32).translate(0, height - 0.175, 0),
    Manifold.cylinder(0.3, radius * 0.9, radius * 0.45, 32).rotate(-90, 0, 0).translate(0, height, 0)]);
  const eye = Manifold.cylinder(0.08, 0.26, 0.26, 20, true).subtract(Manifold.cylinder(0.2, 0.14, 0.14, 20, true)).translate(0, height + 0.52, 0)
    .add(block([-0.09, height + 0.22, -0.035], [0.09, height + 0.34, 0.035], 0.01));
  // The Heart is the cradle's work part: lifting it, it strains up out of the clamps and settles back.
  workPart(slot, ctx, [0, base, 0], { move: [0, 0.18, 0] }, [
    meshPart("heart-caps", toMesh(caps), PAINTS.shell),
    meshPart("heart-cage", toMesh(Manifold.union(cage)), PAINTS.iron),
    meshPart("heart-eye", toMesh(eye), PAINTS.ochre),
    ...heart.parts("heart"),
    // The wing's brightest light: it shines out through its cage every way, over the deck and up the walls. Its face
    // stays saturated ochre (the focal point); its spill is held to a warm pool about the cradle, so the chamber's
    // cool walls set it off rather than taking its colour.
    lamp("heart-core", toMesh(Manifold.union([cylinderY(height - 0.7, radius - 0.2, 28).translate(0, height / 2, 0)])), "CORE_GLOW"),
  ]);
  // The heat ringing the shell's foot is its own mesh (under a second `core` anchor that never moves), so the client
  // can dim it once the Heart has been lifted out, apart from the room's other heat.
  ctx.anchors.push({
    name: "core-cradle", position: [...slot.at], extras: { anchor: "core" },
    children: [meshPart("cradle-heat", toMesh(cylinderY(0.08, r - 0.43, 36).translate(0, 0.74, 0)), HEAT_LIGHT, false)],
  });
  if (h < 2) throw new Error(`${slot.id}: the clamps' jaws stand 2 m up the Heart`);
  return cradle.placed(compose(slot.at), new Rig()).parts(slot.id);
};

export const coolantPump = (slot: PropSlot, ctx: RoomContext): Part[] => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const { floor, walls } = ctx.layout;
  // Which walls the corner is between, and which way the room's middle lies (−sx, −sz).
  const sx = Math.sign(slot.at[0] - (floor.minX + floor.maxX) / 2), sz = Math.sign(slot.at[2] - (floor.minZ + floor.maxZ) / 2);
  // How far each wall's room face stands from the pump's middle (a shared wall's face a wall's thickness in).
  const inset = (side: Side) => walls[side].kind === "shared" ? WALL_THICKNESS : 0;
  const toWallX = sx > 0 ? floor.maxX - inset("east") - slot.at[0] : slot.at[0] - floor.minX - inset("west");
  const toWallZ = sz > 0 ? floor.maxZ - inset("south") - slot.at[2] : slot.at[2] - floor.minZ - inset("north");
  const r = Math.min(w, d) / 2 - 0.35;
  const pump = new Rig();
  pump.add("plate", block([-w / 2 + 0.05, 0, -d / 2 + 0.05], [w / 2 - 0.05, 0.22, d / 2 - 0.05], 0.05));
  for (const z of [-0.8, 0.8]) pump.add("iron", beam([-w / 2 + 0.2, 0.31, z], [w / 2 - 0.2, 0.31, z], { depth: 0.18, width: 0.16, flange: 0.03, web: 0.025 }));
  // The vessel: a bolted foot flange, the girth joint, a domed head and its manway.
  const top = h - 1.55;
  pump.add("iron", ringY(0.38, 0.46, r + 0.1), ringY(top - 0.5, top - 0.42, r + 0.08, r - 0.05));
  pump.add("fittings", ...bolts(circle(r + 0.05, 0.46, 24), [0, 1, 0], 0.026, 0.022), ...bolts(circle(r + 0.04, top - 0.42, 24), [0, 1, 0], 0.024, 0.02));
  pump.add("shell", ringY(0.46, top, r), Manifold.cylinder(0.35, r, r * 0.55, 32).rotate(-90, 0, 0).translate(0, top, 0));
  pump.add("graphite", ringY(1.0, 1.08, r + 0.03));
  // The coupling lantern: four rods from the head's flange to the motor's, the turning coupling inside its guard.
  const lantern = top + 0.35;
  pump.add("iron", ringY(lantern, lantern + 0.06, r * 0.62));
  pump.add("fittings", ...bolts(circle(r * 0.55, lantern + 0.06, 12), [0, 1, 0], 0.022, 0.02));
  for (const [x, , z] of circle(0.48, 0, 4)) pump.add("rods", rod([x, lantern + 0.06, z], [x, lantern + 0.44, z], 0.035, 8));
  hazard(pump, [-0.3, lantern + 0.1, -0.3], [0.3, lantern + 0.4, 0.3], 2, 0.1);
  // The motor: enamelled, finned, a brass band at its foot, a fan cowl over it, a terminal box on its wall side.
  const motor = [lantern + 0.44, h - 0.22] as const;
  pump.add("iron", ringY(motor[0], motor[0] + 0.06, 0.58));
  pump.add("shell", ringY(motor[0] + 0.06, motor[1], 0.5, 0, 32));
  pump.add("brass", ringY(motor[0] + 0.07, motor[0] + 0.11, 0.515, 0.49, 32));
  pump.add("graphite", ...[0.25, 0.37, 0.49, 0.61].map(y => ringY(motor[0] + y, motor[0] + y + 0.04, 0.55, 0.49, 32)),
    Manifold.cylinder(0.2, 0.5, 0.4, 32).rotate(-90, 0, 0).translate(0, motor[1], 0),
    block([sx * 0.46 - 0.12, motor[0] + 0.2, -0.14], [sx * 0.46 + 0.14, motor[0] + 0.44, 0.14], 0.015),
    block([sx * toWallX - 0.16, h + 0.75, -0.16], [sx * toWallX + 0.16, h + 1.15, 0.16], 0.015));
  pump.addMesh("cable", cableRun([[sx * 0.6, motor[0] + 0.32, 0], [sx * (toWallX - 0.06), motor[0] + 0.32, 0], [sx * (toWallX - 0.06), h + 0.75, 0]], 0.03));
  // Flanged nozzles off the vessel: elbows into both walls of the corner, and the outlet down into the deck toward
  // the core, where the coolant channel begins.
  const toCore: Vec3 = [-sx * Math.SQRT1_2, 0, -sz * Math.SQRT1_2];
  const out = (t: number, y: number): Vec3 => [toCore[0] * t, y, toCore[2] * t];
  pipe(pump, [[sx * (r - 0.1), 1.95, -0.35], [sx * 1.3, 1.95, -0.35], [sx * 1.3, top - 0.1, -0.35], [sx * (toWallX - 0.01), top - 0.1, -0.35]], 0.18, "iron", [false, true]);
  pipe(pump, [[0.35, 2.4, sz * (r - 0.1)], [0.35, 2.4, sz * (toWallZ - 0.01)]], 0.15, "iron", [false, true]);
  pipe(pump, [out(r - 0.1, 0.75), out(1.75, 0.75), out(1.75, 0.04)], 0.14, "iron", [false, true]);
  pipeFlange(pump, [sx * (r + 0.01), 1.95, -0.35], [sx, 0, 0], 0.25);
  pipeFlange(pump, [0.35, 2.4, sz * (r + 0.01)], [0, 0, sz], 0.22);
  pipeFlange(pump, out(r + 0.01, 0.75), toCore, 0.21);
  pump.add("iron", ringY(0, 0.04, 0.3).translate(...out(1.75, 0)));

  const yawDegrees = Math.atan2(toCore[0], toCore[2]) * 180 / Math.PI;
  pump.add("graphite", block([-0.16, 1.4, -0.06], [0.16, 1.7, 0.16], 0.02).rotate([0, yawDegrees, 0]).translate(...out(r - 0.02, 0)));
  pump.add("iron", rod(out(r + 0.14, 1.55), out(r + 0.31, 1.55), 0.05, 10));
  const wheel = Manifold.cylinder(0.06, 0.34, 0.34, 20, true).subtract(Manifold.cylinder(0.1, 0.26, 0.26, 20, true))
    .add(Manifold.union([0, 60, 120].map(a => block([-0.27, -0.025, -0.02], [0.27, 0.025, 0.02], 0.005).rotate([0, 0, a]))))
    .add(Manifold.cylinder(0.11, 0.065, 0.065, 16, true))
    .rotate([0, yawDegrees, 0]);
  workPart(slot, ctx, out(r + 0.35, 1.55), { spin: [toCore[0] * 2 * Math.PI, 0, toCore[2] * 2 * Math.PI] }, [meshPart(`${slot.id}-bleed-wheel`, toMesh(wheel), PAINTS.ochre)]);
  warningPlate(pump, out(r + 0.005, 1.0), toCore, 0.24);
  const gauge = toMesh(block([-0.07, 1.9, -0.02], [0.07, top - 0.6, 0.03], 0.01).rotate(0, yawDegrees, 0).translate(...out(r, 0)));
  // The pump turns with nothing: its frame is the room's, so `at` alone places it.
  const at = compose(slot.at);
  return [...pump.placed(at, new Rig()).parts(slot.id), readout(`${slot.id}-gauge`, transform(gauge, at))];
};
