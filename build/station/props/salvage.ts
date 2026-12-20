// What a container holds, and loose drone salvage. A container's contents rest on a heap that fills it from its floor:
// the heap's top is a low dome over the mouth, and every piece lies on the dome where it falls, tilted to the slope
// under it and sunk a little into it, so nothing hangs over the floor and nothing passes through a wall. Loose salvage
// lies the same way on a flat heap (no rise): the `salvage` pile the strays drop on the sorting belt.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import { meshPart, PAINTS } from "../../core/paint";
import { block } from "../../core/primitives";
import type { Part } from "../../core/mesh";
import type { Vec3 } from "../../core/types";
import type { PropSlot } from "../../../src/shared/world";
import { place, type PropBuilder } from "./kit";

/** A heap's top in its container's frame: over the mouth's half-extents `half` (x, z), `edge` high at the walls, rising to `crown` mid-mouth. */
export interface Heap { half: readonly [number, number]; edge: number; crown: number }

/** The heap's height at (x, z): a dome, level at its middle and steepest at the walls. */
export function heapAt({ half, edge, crown }: Heap, x: number, z: number): number {
  const u = Math.min(1, (x / half[0]) ** 2), v = Math.min(1, (z / half[1]) ** 2);
  return edge + (crown - edge) * (1 - u) * (1 - v);
}

/** The heap's rise per metre along x and along z at (x, z). */
function heapSlope({ half, edge, crown }: Heap, x: number, z: number): [number, number] {
  const u = x / half[0], v = z / half[1], rise = crown - edge;
  if (Math.abs(u) >= 1 || Math.abs(v) >= 1) return [0, 0];
  return [rise * (-2 * u / half[0]) * (1 - v * v), rise * (1 - u * u) * (-2 * v / half[1])];
}

/** The heap as a solid from `floor` up to its dome, reaching `into` past the mouth on every side so its sides stand inside the walls. */
export function heapFill(heap: Heap, floor: number, into: number): Manifold {
  const { Manifold } = manifold();
  const [hx, hz] = [heap.half[0] + into, heap.half[1] + into], n = 8, points: Vec3[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) points.push([sx * hx, floor, sz * hz]);
  for (let i = 0; i <= n; i++) for (let k = 0; k <= n; k++) {
    const x = -hx + (2 * hx * i) / n, z = -hz + (2 * hz * k) / n;
    points.push([x, heapAt(heap, x, z), z]);
  }
  return Manifold.hull(points);
}

/** A piece in its own frame, its solids by paint. */
export type Piece<P extends string> = readonly (readonly [P, Manifold])[];

function bounds(piece: Piece<string>): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const [, solid] of piece) {
    const box = solid.boundingBox();
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, box.min[k]!); max[k] = Math.max(max[k]!, box.max[k]!); }
  }
  return { min, max };
}

/** The pieces laid over a heap so far, each as its middle and half-extents in x and z, for later pieces to keep clear of. */
export type Laid = [number, number, number, number][];

/**
 * Up to `count` pieces from `make` (handed each one's index) laid over `heap` into `out`: each turned about its own up,
 * wholly over the mouth, tilted to the dome under its middle and sunk by `bury` of its height (a share drawn from that
 * range), and, given `laid`, clear of every piece in it (and added to it). The solids by paint.
 */
export function scatter<P extends string>(random: () => number, heap: Heap, count: number, make: (random: () => number, index: number) => Piece<P>,
  bury: readonly [number, number], laid: Laid | null, out = new Map<P, Manifold[]>()): Map<P, Manifold[]> {
  const DEG = 180 / Math.PI;
  for (let index = 0, tries = 0; index < count && tries < count * 16; tries++) {
    const turned = make(random, index).map(([paint, solid]) => [paint, solid.rotate([0, random() * 360, 0])] as const);
    const { min, max } = bounds(turned), tall = max[1] - min[1], hx = (max[0] - min[0]) / 2, hz = (max[2] - min[2]) / 2;
    // Tilting to the slope swings a piece's top out by about a quarter of its height.
    const roomX = heap.half[0] - hx - 0.015 - tall * 0.25, roomZ = heap.half[1] - hz - 0.015 - tall * 0.25;
    if (roomX < 0 || roomZ < 0) continue;
    const x = (random() * 2 - 1) * roomX, z = (random() * 2 - 1) * roomZ;
    const sunk = bury[0] + random() * (bury[1] - bury[0]);
    if (laid?.some(([ax, az, bx, bz]) => Math.abs(x - ax) < hx + bx + 0.01 && Math.abs(z - az) < hz + bz + 0.01)) continue;
    laid?.push([x, z, hx, hz]);
    const [sx, sz] = heapSlope(heap, x, z);
    const pivot: Vec3 = [-(min[0] + max[0]) / 2, -(min[1] + tall * sunk), -(min[2] + max[2]) / 2];
    for (const [paint, solid] of turned) {
      const laidDown = solid.translate(pivot).rotate([-Math.atan(sz) * DEG, 0, Math.atan(sx) * DEG]).translate(x, heapAt(heap, x, z), z);
      (out.get(paint) ?? out.set(paint, []).get(paint)!).push(laidDown);
    }
    index++;
  }
  return out;
}

export type SalvagePaint = "steel" | "brass" | "rubber" | "ochre";

/** A disc of radius `r`, `t` thick, about the y axis through the origin. */
const disc = (r: number, t: number, segments: number) => manifold().Manifold.cylinder(t, r, r, segments, true).rotate([90, 0, 0]);

/**
 * The drone salvage the strays pull out, drawn life size and laid at `SALVAGE_SCALE` so it reads across the deck (the
 * parts board's tools are hung larger still): a brass gear, a wheel (rubber tyre, steel hub), a flanged pipe spool, a
 * steel angle bracket, a motor can with its brass end bell, an arm segment (an ochre box arm between steel joint drums).
 */
const SALVAGE_SCALE = 1.35;
const SALVAGE: readonly ((random: () => number) => Piece<SalvagePaint>)[] = [
  random => {
    const r = 0.09 + random() * 0.04, t = 0.04, teeth = 12, tooth = r * 0.24;
    const { Manifold } = manifold();
    const gear = Manifold.union([disc(r * 0.8, t, 28), ...Array.from({ length: teeth }, (_, k) =>
      block([r * 0.7, -t / 2, -tooth / 2], [r, t / 2, tooth / 2], 0.004).rotate([0, (k * 360) / teeth, 0]))]);
    return [["brass", gear.subtract(disc(r * 0.24, t + 0.02, 16))]];
  },
  random => {
    // The hub stands proud of the tyre on both faces: two faces of different paint a few mm apart read to the build's
    // plane check, at the station's coordinates, as one plane.
    const r = 0.11 + random() * 0.03;
    return [["rubber", disc(r, 0.07, 32).subtract(disc(r * 0.62, 0.09, 24))], ["steel", disc(r * 0.64, 0.1, 24).subtract(disc(0.02, 0.12, 12))]];
  },
  random => {
    const length = 0.24 + random() * 0.08, r = 0.05, flange = 0.075;
    const { Manifold } = manifold();
    const bore = disc(0.036, length + 0.04, 16);
    const spool = Manifold.union([disc(r, length, 20), ...[-1, 1].map(s => disc(flange, 0.02, 24).translate(0, s * (length / 2 - 0.01), 0))]);
    return [["steel", spool.subtract(bore).rotate([0, 0, 90])]];
  },
  () => [["steel", block([-0.12, 0, -0.06], [0.12, 0.02, 0.06], 0.004).add(block([-0.12, 0, 0.04], [0.12, 0.12, 0.06], 0.004))]],
  random => {
    const can = disc(0.07, 0.16, 24), bell = disc(0.076, 0.03, 24).translate(0, 0.09, 0), shaft = disc(0.012, 0.05, 10).translate(0, 0.12, 0);
    const lying = random() < 0.5 ? [0, 0, 90] as Vec3 : [0, 0, 0] as Vec3;
    return [["steel", can.add(shaft).rotate(lying)], ["brass", bell.rotate(lying)]];
  },
  () => {
    const { Manifold } = manifold();
    const joints = Manifold.union([-0.13, 0.13].map(x => disc(0.05, 0.07, 24).subtract(disc(0.016, 0.09, 12)).translate(x, 0, 0)));
    return [["steel", joints], ["ochre", block([-0.13, -0.018, -0.03], [0.13, 0.018, 0.03], 0.008)]];
  },
];

/**
 * Drone salvage over `heap`, sunk by `bury` of each piece's height: as many of the kit's pieces as lie apart over its
 * mouth, then up to `nuts` nuts in the gaps between them.
 */
export function salvageOver(random: () => number, heap: Heap, bury: readonly [number, number], nuts: number): Map<SalvagePaint, Manifold[]> {
  const laid: Laid = [], count = Math.max(1, Math.round((4 * heap.half[0] * heap.half[1]) / 0.14));
  const scaled = (piece: Piece<SalvagePaint>) => piece.map(([paint, solid]) => [paint, solid.scale(SALVAGE_SCALE)] as const);
  const out = scatter(random, heap, count, random => scaled(SALVAGE[Math.floor(random() * SALVAGE.length)]!(random)), bury, laid);
  // Hex nuts, dropped in the gaps between the bigger pieces.
  return scatter(random, heap, nuts, () => scaled([["steel", disc(0.026, 0.022, 6).subtract(disc(0.012, 0.03, 10))]]), [0.2, 0.4], laid, out);
}

/** Salvage as parts: steel, brass, rubber and ochre, each a mesh in the slot's frame. */
export function salvageParts(id: string, slot: PropSlot, pieces: Map<SalvagePaint, Manifold[]>): Part[] {
  const { Manifold } = manifold();
  const paints = { steel: PAINTS.steel, brass: PAINTS.brass, rubber: PAINTS.rubber, ochre: PAINTS.ochre } as const;
  return [...pieces].map(([paint, solids]) => meshPart(`${id}-${paint}`, place(slot, toMesh(Manifold.union(solids))), paints[paint]));
}

/** Loose drone salvage where the strays dropped it: the kit's pieces apart over the footprint, lying on the slot's base. */
export const salvage: PropBuilder = (slot, ctx) => {
  const [w, , d] = slot.footprint;
  return salvageParts(`${slot.id}-salvage`, slot, salvageOver(ctx.rng(slot.id), { half: [w / 2, d / 2], edge: 0, crown: 0 }, [0.04, 0.08], 3));
};
