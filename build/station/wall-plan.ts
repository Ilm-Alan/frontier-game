// Wall coordinates, openings and arcade plans, without constructing a room shell.
import type { CrossSection } from "manifold-3d";
import { manifold } from "../core/manifold";
import type { Mat4, Vec2, Vec3 } from "../core/types";
import { WALL_THICKNESS, type Cupola, type RoomLayout, type Side, type WindowSpan } from "../../src/shared/world";

/**
 * Wall-local space: u along the wall (world x on north/south walls, z on east/west), v up from the floor, w outward
 * from the wall's room face (the collision box's inner face). `matrix` maps (u, v, w) to the world.
 */
export interface WallFrame { side: Side; matrix: Mat4; from: number; to: number }

export function wallFrame(layout: RoomLayout, side: Side): WallFrame {
  const { floor } = layout;
  const shared = layout.walls[side].kind === "shared" ? 0.5 : 0;
  const y = floor.y;
  switch (side) {
    case "north": return { side, from: floor.minX, to: floor.maxX, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, y, floor.minZ + shared, 1] };
    case "south": return { side, from: floor.minX, to: floor.maxX, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, y, floor.maxZ - shared, 1] };
    case "west": return { side, from: floor.minZ, to: floor.maxZ, matrix: [0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, floor.minX + shared, y, 0, 1] };
    case "east": return { side, from: floor.minZ, to: floor.maxZ, matrix: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, floor.maxX - shared, y, 0, 1] };
  }
}
/** World direction of wall-local +u (along the wall). */
export const alongOf = (frame: WallFrame): Vec3 => [frame.matrix[0], frame.matrix[1], frame.matrix[2]];
export function toWorld(frame: WallFrame, [u, v, w]: Vec3): Vec3 {
  const m = frame.matrix;
  return [m[0] * u + m[4] * v + m[8] * w + m[12], m[1] * u + m[5] * v + m[9] * w + m[13], m[2] * u + m[6] * v + m[10] * w + m[14]];
}
/** A world point in `frame`'s wall-local space: toWorld's inverse (a frame turns and moves, never scales). */
export function toWall(frame: WallFrame, [x, y, z]: Vec3): Vec3 {
  const m = frame.matrix, dx = x - m[12], dy = y - m[13], dz = z - m[14];
  return [m[0] * dx + m[1] * dy + m[2] * dz, m[4] * dx + m[5] * dy + m[6] * dz, m[8] * dx + m[9] * dy + m[10] * dz];
}

/** The shape of an arcade opening: a rectangle from the sill to the spring, under a semicircular head. Convex. */
export interface Arch { from: number; to: number; sill: number; spring: number }
export const crownOf = (arch: Arch) => arch.spring + (arch.to - arch.from) / 2;
/** Arch heads are drawn with this many segments per half circle. */
export const ARCH_SEGMENTS = 20;

export function archSection(arch: Arch, grow = 0): CrossSection {
  const { CrossSection } = manifold();
  const r = (arch.to - arch.from) / 2 + grow, centre = (arch.from + arch.to) / 2;
  const points: Vec2[] = [[centre - r, arch.sill - grow], [centre + r, arch.sill - grow]];
  for (let i = 0; i <= ARCH_SEGMENTS; i++) {
    const a = (Math.PI * i) / ARCH_SEGMENTS;
    points.push([centre + r * Math.cos(a), arch.spring + r * Math.sin(a)]);
  }
  return new CrossSection([points]);
}
/**
 * A doorway. `reveal` is how deep its jambs run into the wall behind the chamfered mouth: through the wall to space,
 * to the neighbour's face on a shared wall, or 0 where the neighbour draws the passage (a solid wall onto a room or a
 * link). `transom`: a window over the door, as wide as it. `flush`: whether each jamb lies on the face of the wall
 * meeting this one (a door in a corner); that wall's face is the jamb, so the door draws none there. `cupola`: the
 * glazed bay an opening to space hangs out of the wall (cupolaGlazing).
 */
export interface Door { from: number; to: number; height: number; reveal: number; transom: WindowSpan | null; flush: [boolean, boolean]; cupola: Cupola | null }
/**
 * A bay between two piers and the arch that fits it: glazed through the wall where a `window` covers it, blind
 * otherwise. A blind arch is cut only where it holds something (room.ts heldBays); an empty blind bay is plain wall.
 */
export interface Bay { arch: Arch; window: WindowSpan | null }
/** Where a wall's piers, arcade bays and doors fall, in wall-local u. An `open` wall is not drawn at all. */
export interface WallPlan { frame: WallFrame; bays: Bay[]; doors: Door[]; open: boolean }

export interface ArcadeSpec {
  /** Pier centre spacing, 4–6 m. */
  every: number;
  /** Pier width. */
  pier: number;
  /** Height of every arch's spring line above the floor. */
  spring: number;
  /** Sill of a blind (unglazed) arch: the top of the solid base. */
  base: number;
  /** A blind arch's depth into the wall. */
  recess: number;
  /** Solid wall from the collision face outward; openings cut through it. */
  thickness: number;
  bevel: number;
}

/** Bays narrower than this stay plain wall. */
const MIN_BAY = 1.2;
/** The two walls a wall runs between, from its start (−u) to its end (+u). */
const ENDS: Readonly<Record<Side, readonly [Side, Side]>> = { north: ["west", "east"], south: ["west", "east"], west: ["north", "south"], east: ["north", "south"] };

/**
 * Whether an opening spans the whole wall: that side of a link runs straight into its room's door, whose mouth draws the
 * corners. A room's door keeps a jamb each side: its neighbour's door leaves that room's mouth to it, so a room side
 * left open would draw neither the mouth nor the face over it, and the station would show through its corners.
 */
export function isOpen(layout: RoomLayout, side: Side): boolean {
  const { floor } = layout;
  const [from, to] = side === "west" || side === "east" ? [floor.minZ, floor.maxZ] : [floor.minX, floor.maxX];
  const open = layout.walls[side].openings.some(o => o.along - o.width / 2 <= from + 1e-6 && o.along + o.width / 2 >= to - 1e-6);
  if (open && layout.kind !== "link") throw new Error(`${layout.id}: its ${side} door spans the whole wall; a room's door keeps a jamb each side`);
  return open;
}

/**
 * Splits a wall into runs at its openings; each run gets piers at `every` (a pier sits on each room corner and
 * beside each door jamb) and an arch in every bay between two piers, glazed where a window span covers it. Where the
 * wall meets an open side, it stops short by the neighbouring door's chamfer, which draws that corner.
 */
export function planWall(layout: RoomLayout, side: Side, spec: ArcadeSpec): WallPlan {
  const full = wallFrame(layout, side);
  const wall = layout.walls[side];
  if (isOpen(layout, side)) return { frame: full, bays: [], doors: [], open: true };
  const [startOpen, endOpen] = ENDS[side].map(end => isOpen(layout, end));
  const frame = { ...full, from: full.from + (startOpen ? spec.bevel : 0), to: full.to - (endOpen ? spec.bevel : 0) };
  // How far inside the floor the faces of the walls this one runs between stand: a shared wall's, a wall's thickness.
  const [startInset, endInset] = ENDS[side].map(end => (layout.walls[end].kind === "shared" ? WALL_THICKNESS : 0)) as [number, number];
  const doors: Door[] = wall.openings.map(o => {
    const from = o.along - o.width / 2, to = o.along + o.width / 2;
    const transom = wall.windows.find(span => Math.abs(span.from - from) < 1e-6 && Math.abs(span.to - to) < 1e-6) ?? null;
    const reveal = o.to === "SPACE" ? spec.thickness : wall.kind === "shared" ? WALL_THICKNESS - spec.bevel : 0;
    const flush: [boolean, boolean] = [!startOpen && Math.abs(from - full.from - startInset) < 1e-6, !endOpen && Math.abs(full.to - endInset - to) < 1e-6];
    return { from, to, height: o.height, reveal, transom, flush, cupola: o.cupola ?? null };
  }).sort((a, b) => a.from - b.from);
  const runs: { from: number; to: number; corners: [boolean, boolean] }[] = [];
  let cursor = frame.from, corner = !startOpen;
  for (const door of doors) {
    if (door.from - cursor > spec.pier) runs.push({ from: cursor, to: door.from, corners: [corner, false] });
    cursor = door.to;
    corner = false;
  }
  if (frame.to - cursor > spec.pier) runs.push({ from: cursor, to: frame.to, corners: [corner, !endOpen] });
  const bays: Bay[] = [];
  for (const run of runs) {
    const first = run.corners[0] ? run.from : run.from + spec.pier / 2;
    const last = run.corners[1] ? run.to : run.to - spec.pier / 2;
    const count = Math.max(1, Math.round((last - first) / spec.every));
    const pitch = (last - first) / count;
    for (let k = 0; k < count; k++) {
      const from = first + pitch * k + spec.pier / 2, to = first + pitch * (k + 1) - spec.pier / 2;
      if (to - from < MIN_BAY) continue;
      const window = wall.windows.find(span => span.from <= from + 1e-6 && to <= span.to + 1e-6) ?? null;
      // A clerestory, its sill over the arcade's spring (Observation's over the bay doors), crowns at its head: at the
      // arcade's spring its head left only a sliver over the sill glazed.
      const spring = window && window.sill > spec.spring ? Math.max(spec.spring, window.head - (to - from) / 2) : spec.spring;
      bays.push({ arch: { from, to, sill: window ? window.sill : spec.base, spring }, window });
    }
  }
  return { frame, bays, doors, open: false };
}
