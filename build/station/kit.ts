// The kit every room shell is built from: an arcade shell cut from the layout's walls, bands, glazing,
// floor and ceiling. Architecture bevels are 0.15–0.30 m. Parts are in world space; faces nobody can see from inside
// the room (wall backs, the slab top and bottom) are left out.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh, withManifoldScope } from "../core/manifold";
import { concat, multiply, transform, type MeshData, type Paint, type Part } from "../core/mesh";
import { meshPart, PAINTS, GLASS } from "../core/paint";
import { bar, block, mix3, polygon, profileRun, ruled, slab } from "../core/primitives";
import { mapBand, type StripId } from "../core/trim";
import type { Mat4, Vec2, Vec3 } from "../core/types";
import { cupolaCorners, WALL_THICKNESS, type RoomLayout, type Side } from "../../src/shared/world";
import { alongOf, archSection, ARCH_SEGMENTS, crownOf, isOpen, toWorld, type ArcadeSpec, type Arch, type Bay, type Door, type WallFrame, type WallPlan } from "./wall-plan";

type Polyline = readonly Vec3[];

/** Points of an arc about (u, v) at radius r, from angle a0 to a1 (degrees), at w; ARCH_SEGMENTS per half turn. */
function arc(u: number, v: number, r: number, a0: number, a1: number, w: number): Vec3[] {
  const pieces = Math.round((Math.abs(a1 - a0) / 180) * ARCH_SEGMENTS);
  return Array.from({ length: pieces + 1 }, (_, i) => {
    const a = ((a0 + ((a1 - a0) * i) / pieces) * Math.PI) / 180;
    return [u + r * Math.cos(a), v + r * Math.sin(a), w] as Vec3;
  });
}

/**
 * One wall's room-facing surfaces, on the lattice, in the world: the face between openings, each arch's 45° chamfered
 * mouth and its reveals (through the wall where glazed, `recess` deep and backed where blind), each door's chamfer,
 * jambs and soffit to its `reveal` depth, and a transom's mouth and reveals over its door. Nothing behind the face is
 * built (no hidden faces). Every shared edge is one polyline, so neighbouring patches meet vertex for vertex.
 */
export function wallShell(plan: WallPlan, spec: ArcadeSpec, height: number): MeshData {
  const b = spec.bevel, T = spec.thickness, H = height;
  const patches: MeshData[] = [];
  const add = (a: Polyline, c: Polyline, toward: (p: Vec3) => Vec3) => patches.push(ruled(a, c, toward));
  const room = (): Vec3 => [0, 0, -1];
  /**
 * Toward the opening's axis: into the opening across reveals, and into the room too across the chamfer. The axis
 * runs from 1 mm over the sill to 1 mm under the head (`low` to `high`), so a sill faces up and a door's head down; an
 * arch whose sill stands over its spring (a clerestory) opens only in its head, over the sill.
   */
  const into = (centre: number, low: number, high: number, chamfer: boolean) => (p: Vec3): Vec3 =>
    [centre - p[0], Math.min(Math.max(high - 1e-3, low + 1e-3), Math.max(low + 1e-3, p[1])) - p[1], chamfer ? -1 : 0];

  // Each feature's left and right edge polylines on the face (w = 0), split wherever a neighbouring patch ends.
  interface Feature { a: number; c: number; edge: (u: number) => Vec3[] }
  const features: Feature[] = [];
  for (const { arch, window } of plan.bays) {
    const { from, to, sill, spring } = arch;
    // An arch run to the floor (a window to its foot) opens like a door: no face under it, no sill, its jambs from the floor.
    const floored = sill <= 0;
    const r = (to - from) / 2, centre = from + r, R = r + b, a = from - b, c = to + b, low = sill - b, top = spring + R;
    const depth = window ? T : spec.recess;
    features.push({ a, c, edge: u => floored ? [[u, 0, 0], [u, spring, 0], [u, top, 0], [u, H, 0]] : [[u, 0, 0], [u, low, 0], [u, spring, 0], [u, top, 0], [u, H, 0]] });
    // Face: under the sill, above the crown, and the two spandrels beside the head.
    if (!floored) add([[a, 0, 0], [c, 0, 0]], [[a, low, 0], [c, low, 0]], room);
    add([[a, top, 0], [centre, top, 0], [c, top, 0]], [[a, H, 0], [c, H, 0]], room);
    add(arc(centre, spring, R, 180, 90, 0), [[a, spring, 0], [a, top, 0], [centre, top, 0]], room);
    add(arc(centre, spring, R, 90, 0, 0), [[centre, top, 0], [c, top, 0], [c, spring, 0]], room);
    // Mouth (w 0 → b) and reveals (w b → depth), by side: left jamb, sill, right jamb, the two quarters of the head.
    const inward = (chamfer: boolean) => into(centre, sill, spring, chamfer);
    const sides: [(g: number, w: number) => Vec3[]][] = floored ? [
      [(g, w) => [[from - g, 0, w], [from - g, spring, w]]],
      [(g, w) => [[to + g, 0, w], [to + g, spring, w]]],
      [(g, w) => arc(centre, spring, r + g, 180, 90, w)],
      [(g, w) => arc(centre, spring, r + g, 90, 0, w)],
    ] : [
      [(g, w) => [[from - g, sill - g, w], [from - g, spring, w]]],
      [(g, w) => [[from - g, sill - g, w], [to + g, sill - g, w]]],
      [(g, w) => [[to + g, sill - g, w], [to + g, spring, w]]],
      [(g, w) => arc(centre, spring, r + g, 180, 90, w)],
      [(g, w) => arc(centre, spring, r + g, 90, 0, w)],
    ];
    for (const [line] of sides) {
      add(line(b, 0), line(0, b), inward(true));
      add(line(0, b), line(0, depth), inward(false));
    }
    if (!window) {
      add([[from, sill, depth], [to, sill, depth]], [[from, spring, depth], [centre, spring, depth], [to, spring, depth]], room);
      add([[from, spring, depth], [centre, spring, depth], [to, spring, depth]], arc(centre, spring, r, 180, 0, depth), room);
    }
  }
  for (const door of plan.doors) {
    const { from, to, height: h, reveal, transom, flush } = door;
    const a = from - b, c = to + b, centre = (from + to) / 2;
    // Above the door: the face to the ceiling, or to the transom's mouth, its mouth and reveals, and the face above.
    const top = transom ? transom.sill - b : H;
    features.push({ a, c, edge: u => transom
      ? [[u, 0, 0], [u, h + b, 0], [u, top, 0], [u, transom.head + b, 0], [u, H, 0]]
      : [[u, 0, 0], [u, h + b, 0], [u, H, 0]] });
    if (top - (h + b) > 1e-3) add([[a, h + b, 0], [c, h + b, 0]], [[a, top, 0], [c, top, 0]], room);
    // A jamb flush with the wall meeting this one is that wall's face: no mouth or reveal of its own.
    const sides: ((g: number, w: number) => Vec3[])[] = [
      ...(flush[0] ? [] : [(g: number, w: number): Vec3[] => [[from - g, 0, w], [from - g, h + g, w]]]),
      (g, w) => [[from - g, h + g, w], [to + g, h + g, w]],
      ...(flush[1] ? [] : [(g: number, w: number): Vec3[] => [[to + g, 0, w], [to + g, h + g, w]]]),
    ];
    for (const line of sides) {
      add(line(b, 0), line(0, b), into(centre, 0, h, true));
      if (reveal > b + 1e-3) add(line(0, b), line(0, reveal), into(centre, 0, h, false));
    }
    // On a solid wall into a neighbour, the meeting wall stops at w = 0. Carry a flush jamb squarely through
    // this mouth's depth to meet the neighbour's reveal; shared walls already have that return in their side face.
    if (reveal === 0) {
      for (const [u, closed] of [[from, flush[0]], [to, flush[1]]] as const)
        if (closed) add([[u, 0, 0], [u, h + b, 0]], [[u, 0, b], [u, h, b]], into(centre, 0, h, false));
    }
    if (!transom) continue;
    const { sill: s, head } = transom;
    add([[a, head + b, 0], [c, head + b, 0]], [[a, H, 0], [c, H, 0]], room);
    const frame: ((g: number, w: number) => Vec3[])[] = [
      ...(flush[0] ? [] : [(g: number, w: number): Vec3[] => [[from - g, s - g, w], [from - g, head + g, w]]]),
      (g, w) => [[from - g, s - g, w], [to + g, s - g, w]],
      ...(flush[1] ? [] : [(g: number, w: number): Vec3[] => [[to + g, s - g, w], [to + g, head + g, w]]]),
      (g, w) => [[from - g, head + g, w], [to + g, head + g, w]],
    ];
    for (const line of frame) {
      add(line(b, 0), line(0, b), into(centre, s, head, true));
      add(line(0, b), line(0, T), into(centre, s, head, false));
    }
  }
  // Face between features, from wall end to wall end; a door in the corner may reach past the end with its mouth.
  features.sort((x, y) => x.a - y.a);
  const wallEnd = (u: number): Vec3[] => [[u, 0, 0], [u, H, 0]];
  let left: Vec3[] = wallEnd(plan.frame.from);
  for (const feature of features) {
    if (feature.a - left[0]![0] > 1e-6) add(left, feature.edge(feature.a), room);
    left = feature.edge(feature.c);
  }
  if (plan.frame.to - left[0]![0] > 1e-6) add(left, wallEnd(plan.frame.to), room);
  return transform(concat(patches, `${plan.frame.side} wall`), plan.frame.matrix);
}

/** Ceiling beams under plain ceilings of at least `minCeiling`. */
const CEILING_BEAMS = { width: 0.4, depth: 0.45, minCeiling: 6 } as const;
/**
 * A plain ceiling's beams, as boxes (their tops sunk 5 cm into the slab): graphite beams span it across its short side
 * about every `every` metres, like the ring beam they meet. Low ceilings (links, the Passage) and skylit ones have none.
 * Each beam's ends sink to the middle of the walls it meets (a shared wall stands inside the floor's edge, and its far
 * face is the neighbour's), or stop at an open side's soffit. Overhead rigging hangs from these (rigging.ts).
 */
export function ceilingBeams(layout: RoomLayout, spec: ArcadeSpec): { min: Vec3; max: Vec3 }[] {
  const { floor } = layout, H = floor.y + layout.ceiling, b = spec.bevel;
  if (layout.skylight || layout.ceiling < CEILING_BEAMS.minCeiling) return [];
  const [x0, x1, z0, z1] = [floor.minX + (isOpen(layout, "west") ? b : 0), floor.maxX - (isOpen(layout, "east") ? b : 0),
    floor.minZ + (isOpen(layout, "north") ? b : 0), floor.maxZ - (isOpen(layout, "south") ? b : 0)];
  const end = (side: Side, edge: number, out: 1 | -1) =>
    isOpen(layout, side) ? edge - out * b : edge + out * (layout.walls[side].kind === "solid" ? 1 : -1) * WALL_THICKNESS / 2;
  const [bx0, bx1, bz0, bz1] = [end("west", floor.minX, -1), end("east", floor.maxX, 1), end("north", floor.minZ, -1), end("south", floor.maxZ, 1)];
  const alongX = x1 - x0 >= z1 - z0, [from, to] = alongX ? [x0, x1] : [z0, z1];
  const count = Math.round((to - from) / spec.every), half = CEILING_BEAMS.width / 2, y0 = H - CEILING_BEAMS.depth;
  return Array.from({ length: Math.max(0, count - 1) }, (_, k) => {
    const s = from + ((to - from) * (k + 1)) / count;
    return alongX ? { min: [s - half, y0, bz0], max: [s + half, H + 0.05, bz1] } : { min: [bx0, y0, s - half], max: [bx1, H + 0.05, s + half] };
  });
}
/**
 * The ceiling, with the layout's skylight cut through it: the opening's mouth chamfered like every arch, its
 * curb up through the roof `thickness`, the pane near the top of the curb, and chunky ribs under the pane about
 * every `every` metres across its shorter span. All of it faces down into the room.
 */
export function roof(layout: RoomLayout, spec: ArcadeSpec, rib: { width: number; depth: number; bevel: number }, paint: Paint): Part[] {
  return withManifoldScope(() => roofParts(layout, spec, rib, paint));
}

function roofParts(layout: RoomLayout, spec: ArcadeSpec, rib: { width: number; depth: number; bevel: number }, paint: Paint): Part[] {
  const { floor } = layout, H = floor.y + layout.ceiling, b = spec.bevel, T = spec.thickness;
  const down: Mat4 = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, H, 0, 1];
  // At an open side the room's door soffit carries on where the link's ceiling stops.
  const [x0, x1, z0, z1] = [floor.minX + (isOpen(layout, "west") ? b : 0), floor.maxX - (isOpen(layout, "east") ? b : 0),
    floor.minZ + (isOpen(layout, "north") ? b : 0), floor.maxZ - (isOpen(layout, "south") ? b : 0)];
  const outer: Vec2[] = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const light = layout.skylight;
  if (!light) {
    // A plain ceiling is in the top of most gameplay frames, crossed by its beams.
    const { Manifold } = manifold();
    const beams = ceilingBeams(layout, spec).map(({ min, max }) => block(min, max, rib.bevel));
    // One quad; the camera sees it only at the top of the frame.
    return [meshPart("ceiling", polygon([outer], down), paint),
      ...(beams.length ? [meshPart("ceiling-beams", toMesh(Manifold.union(beams)), PAINTS.graphite)] : [])];
  }
  const rect = (g: number, y: number): Vec3[] => [
    [light.minX - g, y, light.minZ - g], [light.maxX + g, y, light.minZ - g], [light.maxX + g, y, light.maxZ + g], [light.minX - g, y, light.maxZ + g],
  ];
  const centre: Vec3 = [(light.minX + light.maxX) / 2, H, (light.minZ + light.maxZ) / 2];
  const into = (chamfer: boolean) => (p: Vec3): Vec3 => [centre[0] - p[0], chamfer ? -1 : 0, centre[2] - p[2]];
  const patches: MeshData[] = [];
  for (let i = 0; i < 4; i++) {
    const edge = (g: number, y: number) => [rect(g, y)[i]!, rect(g, y)[(i + 1) % 4]!];
    patches.push(ruled(edge(b, H), edge(0, H + b), into(true)), ruled(edge(0, H + b), edge(0, H + T), into(false)));
  }
  const hole = rect(b, H).map(([x, , z]) => [x, z] as Vec2).reverse();
  const pane = polygon([rect(0, H + T - 0.1).map(([x, , z]) => [x, z] as Vec2)], [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, H + T - 0.1, 0, 1]);
  const { Manifold } = manifold();
  // A truss grid under the glass: deep ribs every half bay, running along the longer span, and lighter purlins
  // across them every bay.
  const bars: Manifold[] = [];
  const y1 = H + T - 0.1, longZ = light.maxZ - light.minZ >= light.maxX - light.minX;
  const runs: [boolean, number, number, number][] = [[longZ, rib.depth, rib.width, spec.every / 2], [!longZ, rib.depth * 0.5, rib.width * 0.6, spec.every]];
  for (const [alongZ, depth, width, every] of runs) {
    const [from, to] = alongZ ? [light.minX, light.maxX] : [light.minZ, light.maxZ];
    const count = Math.max(1, Math.round((to - from) / every));
    for (let k = 1; k < count; k++) {
      const s = from + ((to - from) * k) / count;
      bars.push(alongZ
        ? block([s - width / 2, y1 - depth, light.minZ - b], [s + width / 2, y1, light.maxZ + b], rib.bevel)
        : block([light.minX - b, y1 - depth, s - width / 2], [light.maxX + b, y1, s + width / 2], rib.bevel));
    }
  }
  return [
    meshPart("ceiling", concat([polygon([outer, hole], down), ...patches], "ceiling"), paint),
    meshPart("skylight-glass", pane, GLASS, false),
    ...(bars.length ? [meshPart("skylight-ribs", toMesh(Manifold.union(bars)), PAINTS.graphite)] : []),
  ];
}

export interface Glazing { glass: MeshData; frames: MeshData }
type Profile = { width: number; depth: number; bevel: number };
/** Transoms cross a glazed arch about this far apart. */
const TRANSOM_EVERY = 2.6;
/**
 * A glazed bay: the pane at `w` and, in front of it, a frame ring, mullions at the window's spacing up to the spring,
 * a transom on the spring and three spokes in the head. The frames stand wholly in front of the pane (their backs on
 * its plane): a pane cutting through them drew a line along every bar where the glass crossed its sides, one that
 * flickered as the jitter crossed it (the Garden's arch heads with the view standing still). A leaning window
 * (WindowSpan `lean`) is glazed so to its knee; under it, its panes are drawn upright, then sheared out to stand `out`
 * further out at the floor.
 */
export function glazing(frame: WallFrame, bay: Bay, w: number, profile: Profile): Glazing {
  const { arch, window } = bay, lean = window?.lean;
  const upper = archPanes(lean ? { ...arch, sill: lean.knee } : arch, window?.mullion, w, profile);
  if (!lean) return { glass: transform(upper.pane, frame.matrix), frames: transform(toMesh(upper.frames), frame.matrix) };
  if (arch.sill > 0) throw new Error(`glazing: a leaning window runs to the floor; this one's sill is ${arch.sill}`);
  const lower = rectPanes(arch.from, arch.to, 0, lean.knee, window.mullion, w, profile);
  const sheared = multiply(frame.matrix, [1, 0, 0, 0, 0, 1, -lean.out / lean.knee, 0, 0, 0, 1, 0, 0, 0, lean.out, 1]);
  return {
    glass: concat([transform(upper.pane, frame.matrix), transform(lower.pane, sheared)], "leaning glass"),
    frames: concat([transform(toMesh(upper.frames), frame.matrix), transform(toMesh(lower.frames), sheared)], "leaning frames"),
  };
}

/**
 * The heights a glazed bay's transoms cross it at, lowest first (archPanes): about TRANSOM_EVERY apart from its sill (a
 * leaning window's knee) to 0.6 of the way up its head.
 */
export function transomHeights({ arch, window }: Bay): number[] {
  const sill = window?.lean ? window.lean.knee : arch.sill, top = arch.spring + (arch.to - arch.from) * 0.3;
  const rows = Math.max(1, Math.round((top - sill) / TRANSOM_EVERY));
  return Array.from({ length: rows }, (_, k) => sill + ((top - sill) * (k + 1)) / rows);
}

/** An arch's pane at `w`, wall-local, and its frames in front of it (glazing). */
function archPanes(arch: Arch, mullion: number | undefined, w: number, { width, depth, bevel }: Profile): { pane: MeshData; frames: Manifold } {
  const { Manifold, CrossSection } = manifold();
  const outline = archSection(arch);
  // The pane faces the room (local −w): a z mirror turns the polygon's +z face around (transform keeps winding true).
  const pane = polygon(outline.toPolygons(), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, w, 1]);
  const front = w - depth / 2;
  const ring = CrossSection.difference(outline, archSection(arch, -width)).extrude(depth, 0, 0, [1, 1]).translate(0, 0, w - depth);
  const span = arch.to - arch.from, centre = (arch.from + arch.to) / 2, r = span / 2;
  // An engineered grid, not a fanlight: mullions at the window's spacing run up into the head, transoms cross the
  // opening every TRANSOM_EVERY metres and at the spring; each bar is cut to the opening (the ring covers its ends).
  const headAt = (u: number) => arch.spring + Math.sqrt(Math.max(0, r * r - (u - centre) ** 2));
  const halfAt = (v: number) => (v <= arch.spring ? r : Math.sqrt(Math.max(0, r * r - (v - arch.spring) ** 2)));
  const panes = Math.max(1, Math.round(span / (mullion ?? span)));
  const pieces: Manifold[] = [ring];
  for (let k = 1; k < panes; k++) {
    const u = arch.from + (span * k) / panes;
    pieces.push(bar([u, arch.sill], [u, headAt(u)], width * 0.7, depth, front, bevel));
  }
  for (const v of transomHeights({ arch, window: null })) {
    const half = halfAt(v);
    if (half > width) pieces.push(bar([centre - half, v], [centre + half, v], width * 0.7, depth, front, bevel));
  }
  return { pane, frames: Manifold.union(pieces) };
}

/** A rectangle's pane at `w` from `sill` to `head`, wall-local, a frame ring and mullions at `mullion` in front of it (glazing). */
function rectPanes(from: number, to: number, sill: number, head: number, mullion: number, w: number, { width, depth, bevel }: Profile): { pane: MeshData; frames: Manifold } {
  const { Manifold } = manifold();
  const pane = polygon([[[from, sill], [to, sill], [to, head], [from, head]]], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, w, 1]);
  const half = width / 2, front = w - depth / 2;
  const pieces: Manifold[] = [
    bar([from, sill + half], [to, sill + half], width, depth, front, bevel), bar([from, head - half], [to, head - half], width, depth, front, bevel),
    bar([from + half, sill], [from + half, head], width, depth, front, bevel), bar([to - half, sill], [to - half, head], width, depth, front, bevel),
  ];
  const panes = Math.max(1, Math.round((to - from) / mullion));
  for (let k = 1; k < panes; k++) {
    const u = from + ((to - from) * k) / panes;
    pieces.push(bar([u, sill], [u, head], width * 0.7, depth, front, bevel));
  }
  return { pane, frames: Manifold.union(pieces) };
}

/** A door's transom: the pane at `w` facing the room, a frame ring and mullions at the window's spacing wholly in front of it (glazing). */
export function transomGlazing(frame: WallFrame, door: Door, w: number, profile: Profile): Glazing {
  const { from, to, transom } = door;
  if (!transom) throw new Error("transomGlazing: the door has no transom");
  const { pane, frames } = rectPanes(from, to, transom.sill, transom.head, transom.mullion, w, profile);
  return { glass: transform(pane, frame.matrix), frames: transform(toMesh(frames), frame.matrix) };
}

/**
 * A leaning window's toe past the wall's depth `T`, its panes at `w` (WindowSpan `lean`): the floor run on under them
 * to their foot, and each jamb's reveal carried out to them, the triangle between the wall's outer face, the floor and
 * the panes, facing into the opening.
 */
export function leanToe(frame: WallFrame, bay: Bay, w: number, T: number): { cheeks: MeshData; floor: MeshData } {
  const lean = bay.window?.lean;
  if (!lean) throw new Error("leanToe: the bay's window does not lean");
  const { from, to } = bay.arch, foot = w + lean.out;
  if (foot <= T) throw new Error(`leanToe: the panes' foot (${foot.toFixed(2)} m) stands inside the wall (${T} m)`);
  // Where the leaning panes cross the wall's outer face.
  const crossing = lean.knee * (1 - (T - w) / lean.out);
  // In the plane u (local x along w, y up), facing along ±u.
  const cheek = (u: number, facing: number) => polygon([[[T, 0], [foot, 0], [T, crossing]]], [0, 0, 1, 0, 0, 1, 0, 0, facing, 0, 0, 0, u, 0, 0, 1]);
  const p = toWorld(frame, [from, 0, 0]), q = toWorld(frame, [to, 0, foot]);
  return {
    cheeks: transform(concat([cheek(from, 1), cheek(to, -1)], "lean cheeks"), frame.matrix),
    floor: slab(Math.min(p[0], q[0]), Math.min(p[2], q[2]), Math.max(p[0], q[0]), Math.max(p[2], q[2]), p[1]),
  };
}

/** The part of convex planar polygon `points` where `dot(p, axis) ≤ limit`. */
function clipBelow(points: readonly Vec3[], axis: Vec3, limit: number): Vec3[] {
  const out: Vec3[] = [];
  const side = (p: Vec3) => p[0] * axis[0] + p[1] * axis[1] + p[2] * axis[2] - limit;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]!, sp = side(p), sq = side(q);
    if (sp <= 0) out.push(p);
    if (sp * sq < 0) out.push(mix3(p, q, sp / (sp - sq)));
  });
  return out;
}
const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function cupolaGlazing(frame: WallFrame, door: Door, T: number, { width, depth }: Profile): { glass: MeshData; frames: MeshData; roof: MeshData; back: MeshData | null; floor: MeshData | null } {
  const { Manifold } = manifold();
  const cupola = door.cupola;
  if (!cupola) throw new Error("cupolaGlazing: the door has no cupola");
  const opening = { along: (door.from + door.to) / 2, width: door.to - door.from, height: door.height, to: "SPACE" as const };
  const { mouth: [m0, m1, m2, m3], front: [f0, f1, f2, f3] } = cupolaCorners(opening, cupola, T);
  const corners = [m0!, m1!, m2!, m3!, f0!, f1!, f2!, f3!];
  const middle = corners.reduce((sum, p) => [sum[0] + p[0] / 8, sum[1] + p[1] / 8, sum[2] + p[2] / 8] as Vec3, [0, 0, 0] as Vec3);
  /** A face's unit normal into the bay. */
  const inward = (face: readonly Vec3[]): Vec3 => {
    const [p, q, r] = face as [Vec3, Vec3, Vec3];
    const e = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], f = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const n: Vec3 = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!];
    const length = Math.hypot(...n), sign = dot3(n, [middle[0] - p[0], middle[1] - p[1], middle[2] - p[2]]) < 0 ? -1 : 1;
    return [sign * n[0] / length, sign * n[1] / length, sign * n[2] / length];
  };
  /** Polygon `face` (in its plane) drawn facing `n`. */
  const drawn = (face: readonly Vec3[], n: Vec3): MeshData => {
    const p = face[0]!, q = face[1]!, d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    const x: Vec3 = [(q[0] - p[0]) / d, (q[1] - p[1]) / d, (q[2] - p[2]) / d];
    const y: Vec3 = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
    const local = face.map(s => [dot3([s[0] - p[0], s[1] - p[1], s[2] - p[2]], x), dot3([s[0] - p[0], s[1] - p[1], s[2] - p[2]], y)] as Vec2);
    return polygon([local], [...x, 0, ...y, 0, ...n, 0, ...p, 1] as Mat4);
  };
  /** A bar: the convex piece `piece` of a face, `thick` deep along its normal `n`. */
  const slabOf = (piece: readonly Vec3[], n: Vec3, thick: number) =>
    Manifold.hull([...piece, ...piece.map(p => [p[0] + n[0] * thick, p[1] + n[1] * thick, p[2] + n[2] * thick] as Vec3)]);
  const along: Vec3 = [1, 0, 0], up: Vec3 = [0, 1, 0];
  const [a, c] = [f0![0], f1![0]], mullions = Math.max(1, Math.round((c - a) / cupola.mullion));
  const rows = Math.max(1, Math.round((cupola.top - cupola.front) / TRANSOM_EVERY));
  const us = Array.from({ length: mullions - 1 }, (_, k) => a + ((c - a) * (k + 1)) / mullions);
  const vs = Array.from({ length: rows - 1 }, (_, k) => cupola.front + ((cupola.top - cupola.front) * (k + 1)) / rows);
  const standing = cupola.front === 0 && cupola.drop === 0, lower: Vec3[] = [m3!, m2!, f2!, f3!];
  const panes: [Vec3[], [Vec3, number[]][]][] = [
    [[f0!, f1!, f2!, f3!], [[along, us], [up, vs]]],
    ...standing ? [] : [[lower, [[along, us]]] as [Vec3[], [Vec3, number[]][]]],
    [[m0!, m3!, f3!, f0!], [[up, vs]]],
    [[m1!, f1!, f2!, m2!], [[up, vs]]],
  ];
  // The roof is framed like the panes, unglazed, its ribs deeper (beams carrying it), in line with the front's
  // mullions and once across its middle, so the bay overhead reads as one framed structure with its glazing.
  const roofFace = [m0!, m1!, f1!, f0!];
  const glass: MeshData[] = [], bars: Manifold[] = [];
  for (const [face, crossings, glazed] of [...panes.map(([face, crossings]) => [face, crossings, true] as const),
    [roofFace, [[along, us], [[0, 0, 1] as Vec3, [(m0![2] + f0![2]) / 2]]], false] as const]) {
    const n = inward(face), deep = glazed ? depth : depth * 1.8;
    if (glazed) glass.push(drawn(face, n));
    // The ring: along each edge, the face within `width` of it.
    const centre = face.reduce((sum, p) => [sum[0] + p[0] / face.length, sum[1] + p[1] / face.length, sum[2] + p[2] / face.length] as Vec3, [0, 0, 0] as Vec3);
    face.forEach((p, i) => {
      const q = face[(i + 1) % face.length]!, e: Vec3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
      const off: Vec3 = [e[1] * n[2] - e[2] * n[1], e[2] * n[0] - e[0] * n[2], e[0] * n[1] - e[1] * n[0]], length = Math.hypot(...off);
      // Into the face from the edge, toward its centre.
      const sign = dot3(off, [centre[0] - p[0], centre[1] - p[1], centre[2] - p[2]]) > 0 ? 1 : -1;
      const away: Vec3 = [sign * off[0] / length, sign * off[1] / length, sign * off[2] / length];
      bars.push(slabOf(clipBelow(face, away, dot3(p, away) + width), n, deep));
    });
    for (const [axis, values] of crossings) for (const value of values) {
      const band = clipBelow(clipBelow(face, axis, value + width * 0.35), [-axis[0], -axis[1], -axis[2]], -(value - width * 0.35));
      if (band.length >= 3) bars.push(slabOf(band, n, deep));
    }
  }
  const frames = Manifold.union(bars).intersect(Manifold.hull(corners));
  const roofIn = inward(roofFace), back: Vec3[] = [m3!, m2!, [m2![0], 0, T], [m3![0], 0, T]];
  return {
    glass: transform(concat(glass, "cupola glass"), frame.matrix),
    frames: transform(toMesh(frames), frame.matrix),
    roof: transform(toMesh(slabOf(roofFace, [-roofIn[0], -roofIn[1], -roofIn[2]], 0.18)), frame.matrix),
    back: standing ? null : transform(drawn(back, inward(back)), frame.matrix),
    floor: standing ? transform(toMesh(slabOf(lower, [0, -1, 0], 0.18)), frame.matrix) : null,
  };
}

/**
 * A chunky graphite surround on the room face of a glazed arch: it covers the chamfered mouth and reaches `reach`
 * beyond it, `proud` of the face, its outer edges chamfered by `bevel` at 45°.
 */
export function archSurround(frame: WallFrame, arch: Arch, mouth: number, reach: number, proud: number, bevel: number): MeshData {
  const { Manifold } = manifold();
  const outer = mouth + reach;
  const prism = (grow: number, w0: number, w1: number) => archSection(arch, grow).extrude(w1 - w0, 0, 0, [1, 1]).translate(0, 0, w0);
  const body = Manifold.union([
    Manifold.hull([prism(outer - bevel, -proud, -proud + 0.001), prism(outer, -proud + bevel, mouth)]),
  ]);
  const surround = body.subtract(prism(0, -proud - 1, mouth + 1));
  // An arch run to the floor stands its surround's legs on the floor (a millimetre up: their feet face down onto it).
  return transform(toMesh(arch.sill > 0 ? surround : surround.trimByPlane([0, 1, 0], 0.001)), frame.matrix);
}

/** A graphite pilaster on a pier face from the floor to `top`, `proud` of the face. */
export function pilaster(frame: WallFrame, u: number, width: number, top: number, proud: number): MeshData {
  return transform(toMesh(block([u - width / 2, 0, -proud], [u + width / 2, top, 0.05], Math.min(0.06, proud / 2 - 0.001))), frame.matrix);
}

/** The light strip let into the front of a pilaster `proud` of the face, from `from` to `to` up (room.ts lights it). */
export function pilasterStrip(frame: WallFrame, u: number, proud: number, from: number, to: number): MeshData {
  return transform(toMesh(block([u - 0.045, from, -proud - 0.012], [u + 0.045, to, -proud + 0.02], 0.01)), frame.matrix);
}

/**
 * One trim band along a wall face: a strip `proud` of the face from `from` to `to` in u, between heights v0 and v1
 * (the strip's own height: a band never stretches its strip), its edges chamfered, mapped once onto its strip recipe. A band
 * standing on the floor has no underside; ends that stop short of a corner are capped.
 */
export function band(frame: WallFrame, strip: StripId, from: number, to: number, v0: number, v1: number, proud: number, capped: [boolean, boolean]): MeshData {
  const c = Math.min(0.03, proud / 2);
  const profile: Vec2[] = [[0, v0], [-proud + c, v0], [-proud, v0 + c], [-proud, v1 - c], [-proud + c, v1], [0, v1]];
  const run = profileRun(v0 > 0 ? profile : profile.slice(1), from, to, { outline: profile, ends: capped });
  return mapBand(transform(run, frame.matrix), strip, alongOf(frame), [0, 1, 0]);
}

/** The u intervals of a wall face that no opening (with its chamfered mouth) crosses between heights v0 and v1. */
export function clearRuns(plan: WallPlan, v0: number, v1: number, bevel: number): [number, number][] {
  const blocked: [number, number][] = [
    ...plan.bays.filter(({ arch }) => arch.sill - bevel < v1 && crownOf(arch) + bevel > v0).map(({ arch }) => [arch.from - bevel, arch.to + bevel] as [number, number]),
    ...plan.doors.filter(({ height, transom }) => height + bevel > v0 || (transom && transom.sill - bevel < v1 && transom.head + bevel > v0))
      .map(door => [door.from - bevel, door.to + bevel] as [number, number]),
  ].sort((a, b) => a[0] - b[0]);
  const runs: [number, number][] = [];
  let cursor = plan.frame.from;
  for (const [from, to] of blocked) {
    if (from > cursor) runs.push([cursor, from]);
    cursor = Math.max(cursor, to);
  }
  if (plan.frame.to > cursor) runs.push([cursor, plan.frame.to]);
  return runs;
}
