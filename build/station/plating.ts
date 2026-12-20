// The station's outside as its windows see it: every layout's walls, roof and deck edge are plated
// where they face space, so a room seen from another room's window reads as a module of hull, never an open box.
//
// Each layout's envelope stands WALL.thickness outside its floor edges (where its glazed arches and space doors open
// through the wall) and over its ceiling (where the skylight's curb comes up through the roof), down to the deck slab's
// underside. Over a plan grid cut at every envelope edge, each cell takes the tallest envelope covering it: that layout
// draws the cell's roof, and a wall down every edge where the cell stands above its neighbour or open space. So a face
// is drawn exactly once, by the asset that owns it, never inside a room and never coplanar with another. The layout's
// own glazed arches, transoms and space doors are cut through its faces on the reveals' outline, and graphite ribs and
// bands panel the plating. Plating and ribs share the ceiling's and the structure's materials: no new draw.
import type { CrossSection, Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { concat, transform, type MeshData, type Part } from "../core/mesh";
import type { Mat4, Vec2, Vec3 } from "../core/types";
import { STATION_KIT } from "../../src/shared/standards";
import { CONTENT } from "../../src/shared/content";
import { ZONE_LAYOUTS, zoneOfLayout, type RoomLayout, type Side } from "../../src/shared/world";
import { meshPart, PAINTS } from "../core/paint";
import { polygon } from "../core/primitives";
import { archSection, toWorld, type WallPlan } from "./wall-plan";
import { WALL } from "./wall";

/**
 * Ribs up the plating at every pier and wall end, bands along its foot and under its roof line, and between them a
 * grid of seams dividing a blind wall into plates at most `plate` across (local w: out of the face).
 */
const PANELS = {
  rib: { width: 0.5, proud: 0.16 }, band: { height: 0.4, proud: 0.1 }, seam: { width: 0.1, proud: 0.05 }, plate: [3, 2.2],
  clear: 0.12,
} as const;

interface Envelope { layout: RoomLayout; x0: number; x1: number; z0: number; z1: number; top: number; bottom: number }
interface Cell { owner: RoomLayout; top: number; bottom: number }

/** A wall plane's frame: local x along the wall, y up, z out of it; `at` its x or z. */
const PLANES: Readonly<Record<Side, { along: Vec3; normal: Vec3 }>> = {
  east: { along: [0, 0, -1], normal: [1, 0, 0] },
  west: { along: [0, 0, 1], normal: [-1, 0, 0] },
  south: { along: [1, 0, 0], normal: [0, 0, 1] },
  north: { along: [-1, 0, 0], normal: [0, 0, -1] },
};
const planeMatrix = (side: Side, at: number): Mat4 => {
  const { along, normal } = PLANES[side];
  return [...along, 0, 0, 1, 0, 0, ...normal, 0, Math.abs(normal[0]) * at, 0, Math.abs(normal[2]) * at, 1] as Mat4;
};
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Every layout of `zone`'s envelope, and the plan grid's cells with the tallest envelope over each. */
function grid(zone: string, thickness: number) {
  const envelopes: Envelope[] = ZONE_LAYOUTS[zone]!.map(layout => {
    const { floor } = layout;
    return {
      layout, x0: floor.minX - thickness, x1: floor.maxX + thickness, z0: floor.minZ - thickness, z1: floor.maxZ + thickness,
      top: floor.y + layout.ceiling + thickness, bottom: floor.y - STATION_KIT.slabThickness,
    };
  });
  const cuts = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);
  const xs = cuts(envelopes.flatMap(e => [e.x0, e.x1])), zs = cuts(envelopes.flatMap(e => [e.z0, e.z1]));
  const cells: (Cell | null)[][] = xs.slice(1).map((_, i) => zs.slice(1).map((_, j) => {
    const [x, z] = [(xs[i]! + xs[i + 1]!) / 2, (zs[j]! + zs[j + 1]!) / 2];
    const covering = envelopes.filter(e => x > e.x0 && x < e.x1 && z > e.z0 && z < e.z1);
    if (!covering.length) return null;
    // The tallest, and the first in world order of equals, so every asset agrees on the owner.
    const tallest = covering.reduce((best, e) => e.top > best.top ? e : best);
    return { owner: tallest.layout, top: tallest.top, bottom: Math.min(...covering.map(e => e.bottom)) };
  }));
  return { xs, zs, cells };
}

/** The layout's openings through its wall on `side`, as outlines in that wall's plating plane. */
function openings(plan: WallPlan, thickness: number): Vec2[][] {
  const { along } = PLANES[plan.frame.side];
  const local = (u: number, v: number): Vec2 => {
    const p = toWorld(plan.frame, [u, v, thickness]);
    return [dot(p, along), p[1]];
  };
  const rect = (from: number, to: number, bottom: number, top: number) => [local(from, bottom), local(to, bottom), local(to, top), local(from, top)];
  return [
    ...plan.bays.filter(bay => bay.window).map(({ arch }) => archSection(arch).toPolygons()[0]!.map(([u, v]) => local(u, v))),
    // A cupola's back plate stands in this plane down to its foot under the deck (kit.ts cupolaGlazing).
    ...plan.doors.filter(door => door.reveal >= thickness).map(door => rect(door.from, door.to, door.cupola ? -door.cupola.drop - 0.5 : 0, door.height)),
    ...plan.doors.flatMap(door => door.transom ? [rect(door.from, door.to, door.transom.sill, door.transom.head)] : []),
  ];
}

/**
 * The plating `layout` owns (see the file comment), with its openings cut and its ribs and bands: `plans` are the
 * layout's drawn walls, `thickness` the wall depth its openings run through.
 */
export function plating(layout: RoomLayout, plans: readonly WallPlan[], thickness: number): Part[] {
  if (thickness !== WALL.thickness) throw new Error(`${layout.id}: the plating stands WALL.thickness out; this wall is ${thickness} deep`);
  const { CrossSection, Manifold } = manifold();
  // Only a zone seen from its own station's window neighbourhood is plated; a depot's rooms are cut out of its model.
  const zone = zoneOfLayout(layout.id);
  if (CONTENT.zones[zone]!.windows?.exterior.model !== "STATION") return [];
  const { xs, zs, cells } = grid(zone, thickness);
  const roof: Vec2[][] = [], faces = new Map<Side, Vec2[][]>();
  let top = 0, bottom = 0;
  const face = (side: Side, a: Vec3, b: Vec3, y0: number, y1: number) => {
    const u = [dot(a, PLANES[side].along), dot(b, PLANES[side].along)].sort((p, q) => p - q) as [number, number];
    faces.set(side, [...(faces.get(side) ?? []), [[u[0], y0], [u[1], y0], [u[1], y1], [u[0], y1]]]);
  };
  cells.forEach((column, i) => column.forEach((cell, j) => {
    if (cell?.owner !== layout) return;
    ({ top, bottom } = cell);
    const [x0, x1, z0, z1] = [xs[i]!, xs[i + 1]!, zs[j]!, zs[j + 1]!];
    // Roof: local (x, −z), facing up.
    roof.push([[x0, -z0], [x1, -z0], [x1, -z1], [x0, -z1]]);
    const walls: [Side, Cell | null | undefined, Vec3, Vec3][] = [
      ["east", cells[i + 1]?.[j], [x1, 0, z0], [x1, 0, z1]], ["west", cells[i - 1]?.[j], [x0, 0, z0], [x0, 0, z1]],
      ["south", column[j + 1], [x0, 0, z1], [x1, 0, z1]], ["north", column[j - 1], [x0, 0, z0], [x1, 0, z0]],
    ];
    for (const [side, next, a, b] of walls)
      if (!next || next.top < cell.top) face(side, a, b, next ? Math.max(next.top, cell.bottom) : cell.bottom, cell.top);
  }));
  if (!roof.length) return [];

  const plates: MeshData[] = [], details: MeshData[] = [];
  let roofSection: CrossSection = CrossSection.union(roof.map(contour => new CrossSection([contour], "NonZero")));
  const light = layout.skylight;
  if (light) roofSection = roofSection.subtract(new CrossSection([[[light.minX, -light.minZ], [light.maxX, -light.minZ], [light.maxX, -light.maxZ], [light.minX, -light.maxZ]]], "NonZero"));
  plates.push(polygon(roofSection.toPolygons(), [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, top, 0, 1]));

  const { floor } = layout;
  for (const [side, rects] of faces) {
    const at = { east: floor.maxX + thickness, west: floor.minX - thickness, south: floor.maxZ + thickness, north: floor.minZ - thickness }[side];
    const plan = plans.find(candidate => candidate.frame.side === side);
    const holes = plan ? openings(plan, thickness) : [];
    const region = CrossSection.union(rects.map(contour => new CrossSection([contour], "NonZero")));
    const plated = holes.length ? region.subtract(new CrossSection(holes, "NonZero")) : region;
    const matrix = planeMatrix(side, at);
    plates.push(polygon(plated.toPolygons(), matrix));

    // Panelling: a rib at each pier between two arches and at each end of the plating, a band at its foot and under
    // the roof line, a grid of seams between, all clipped to the plating clear of its openings, and of its ends by the
    // deepest panel's depth: at an inside corner the next wall's panels stand there.
    const { along } = PLANES[side];
    const { min: [u0], max: [u1] } = region.bounds(), inset = PANELS.rib.proud;
    const ribs = [u0 + inset + PANELS.rib.width / 2, u1 - inset - PANELS.rib.width / 2];
    if (plan) for (let k = 1; k < plan.bays.length; k++) {
      const [left, right] = [plan.bays[k - 1]!.arch, plan.bays[k]!.arch];
      const u = (left.to + right.from) / 2;
      if (right.from - left.to <= WALL.pier + 1e-6) ribs.push(dot(toWorld(plan.frame, [u, 0, thickness]), along));
    }
    const { rib, band, seam, plate } = PANELS;
    const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const [columns, rows] = [Math.ceil((u1 - u0) / plate[0]), Math.ceil((top - bottom) / plate[1])];
    // A glazed wall reads by its arcade and its piers' ribs; a blind one is divided into plates.
    const seams = holes.length ? [] : [
      ...Array.from({ length: columns - 1 }, (_, k) => u0 + ((u1 - u0) * (k + 1)) / columns).map(u => rect(u - seam.width / 2, bottom, u + seam.width / 2, top)),
      ...Array.from({ length: rows - 1 }, (_, k) => bottom + ((top - bottom) * (k + 1)) / rows).map(y => rect(u0, y - seam.width / 2, u1, y + seam.width / 2)),
    ];
    // Mitred, so the clearance round an arch keeps the arch's own vertices.
    const ends = region.intersect(region.translate([inset, 0])).intersect(region.translate([-inset, 0]));
    const clear = holes.length ? ends.subtract(new CrossSection(holes, "NonZero").offset(PANELS.clear, "Miter")) : ends;
    // Each rib, band and seam clipped in 2D and extruded to its set's depth out of the face, a wall's all one solid:
    // apart, their faces would lie in one plane where two cross (two seams' fronts, a rib's and a band's backs), and let
    // into the face, a piece at the plating's edge would lie in the next wall's plane or the roof's (z-fighting).
    const sets: [Vec2[][], number][] = [
      [ribs.map(u => rect(u - rib.width / 2, bottom, u + rib.width / 2, top)), rib.proud],
      [[rect(u0, bottom, u1, bottom + band.height), rect(u0, top - band.height, u1, top)], band.proud],
      [seams, seam.proud],
    ];
    const pieces: Manifold[] = [];
    for (const [contours, proud] of sets)
      for (const contour of contours) {
        const shape = new CrossSection([contour], "NonZero").intersect(clear);
        if (!shape.isEmpty()) pieces.push(shape.extrude(proud));
      }
    if (pieces.length) details.push(transform(toMesh(Manifold.union(pieces)), matrix));
  }
  return [
    meshPart("plating", concat(plates, "plating"), PAINTS.ceiling, false),
    ...(details.length ? [meshPart("plating-ribs", concat(details, "plating ribs"), PAINTS.graphite, false)] : []),
  ];
}
