// Room-to-room interest sight sampled against each zone's own spaces and collision.
import type { Vec3 } from "../../shared/protocol/envelope";
import { lineOfSight } from "../../shared/rules";
import type { RoomLayout } from "../../shared/world";
import type { BoxIndex } from "../../shared/collision";
import type { Sight } from "../shard/interest";

export type ZoneSpace = Pick<RoomLayout, "floor"> & Partial<Pick<RoomLayout, "walls" | "props">>;

// Collision indices describe fixed geometry. Keep only the derived visibility bytes shared: each world still owns
// its players, navigation and interest state. Weak ownership lets an unloaded world's collision and tables go away.
const tables = new WeakMap<BoxIndex, Map<string, Uint8Array>>();
export function createSight(layouts: readonly ZoneSpace[], collisionIndex: BoxIndex) {
const SPACES = layouts.map(({ floor }) => floor);
const geometry = JSON.stringify(layouts.map(({ floor, walls }) => ({ floor, walls })));
/** Metres per side of `spaceAt`'s lookup squares. */
const LOOKUP_CELL = 2;
/** Over the floors' bounding box, per square: the spaces whose floor overlaps it, in layout order; none on open ground without rooms. */
const LOOKUP = (() => {
  if (!SPACES.length) return { minX: 0, minZ: 0, columns: 0, rows: 0, squares: [] as number[][] };
  const minX = Math.min(...SPACES.map((f) => f.minX)), minZ = Math.min(...SPACES.map((f) => f.minZ));
  const columns = Math.floor((Math.max(...SPACES.map((f) => f.maxX)) - minX) / LOOKUP_CELL) + 1;
  const rows = Math.floor((Math.max(...SPACES.map((f) => f.maxZ)) - minZ) / LOOKUP_CELL) + 1;
  const squares: number[][] = Array.from({ length: columns * rows }, () => []);
  SPACES.forEach((f, space) => {
    for (let i = Math.floor((f.minX - minX) / LOOKUP_CELL); i <= Math.floor((f.maxX - minX) / LOOKUP_CELL); i++)
      for (let j = Math.floor((f.minZ - minZ) / LOOKUP_CELL); j <= Math.floor((f.maxZ - minZ) / LOOKUP_CELL); j++)
        squares[j * columns + i]!.push(space);
  });
  return { minX, minZ, columns, rows, squares };
})();
/**
 * The index (into ROOM_LAYOUTS) of the first space whose floor holds the point, or -1 (a doorway, outside). Only the
 * spaces overlapping the point's lookup square are tested: interest asks this tens of thousands of times a tick.
 */
function spaceAt(point: Vec3): number {
  const x = point[0], z = point[2];
  const i = Math.floor((x - LOOKUP.minX) / LOOKUP_CELL), j = Math.floor((z - LOOKUP.minZ) / LOOKUP_CELL);
  if (!(i >= 0 && i < LOOKUP.columns && j >= 0 && j < LOOKUP.rows)) return -1;
  const square = LOOKUP.squares[j * LOOKUP.columns + i]!;
  for (let k = 0; k < square.length; k++) {
    const f = SPACES[square[k]!]!;
    if (x >= f.minX && x <= f.maxX && z >= f.minZ && z <= f.maxZ) return square[k]!;
  }
  return -1;
}
/** Samples per floor axis and per opening's line, their inset from the walls, and the heights a sightline runs between. */
const SIGHT_SAMPLES = { perAxis: 5, inset: 1, eye: 1.6, body: 1.2 } as const;
const table = buildTable();
/**
 * Which spaces can see into which: a line from an eye in one to a body in the other past the station's collision.
 * Long sightlines run through doorways, so besides a grid over each floor the samples stand on the line straight in
 * from each opening. Spaces that touch (through a door) always see each other.
 */
function buildTable(): Uint8Array {
  const cached = tables.get(collisionIndex)?.get(geometry);
  if (cached) return cached;
  const n = SPACES.length, count = SIGHT_SAMPLES.perAxis;
  const table = new Uint8Array(n * n);
  const across = (min: number, max: number) => {
    const from = min + SIGHT_SAMPLES.inset, to = Math.max(from, max - SIGHT_SAMPLES.inset);
    return Array.from({ length: count }, (_, i) => from + (to - from) * i / (count - 1));
  };
  const points = layouts.map(({ floor: f, walls }) => {
    const plan: [number, number][] = [];
    for (const x of across(f.minX, f.maxX)) for (const z of across(f.minZ, f.maxZ)) plan.push([x, z]);
    for (const side of ["north", "south", "east", "west"] as const)
      for (const { along, to } of walls?.[side].openings ?? []) {
        if (to === "SPACE") continue;
        if (side === "north" || side === "south") for (const z of across(f.minZ, f.maxZ)) plan.push([along, z]);
        else for (const x of across(f.minX, f.maxX)) plan.push([x, along]);
      }
    const seen = new Set<string>();
    return plan.filter(([x, z]) => !seen.has(`${x},${z}`) && !!seen.add(`${x},${z}`));
  });
  const inset = SIGHT_SAMPLES.inset;
  for (let a = 0; a < n; a++) {
    table[a * n + a] = 1;
    const A = SPACES[a]!, eyeY = A.y + SIGHT_SAMPLES.eye;
    for (let b = a + 1; b < n; b++) {
      const B = SPACES[b]!, bodyY = B.y + SIGHT_SAMPLES.body;
      const touching = A.minX <= B.maxX + inset && B.minX <= A.maxX + inset && A.minZ <= B.maxZ + inset && B.minZ <= A.maxZ + inset;
      const seen = touching || points[a]!.some(([ex, ez]) =>
        points[b]!.some(([bx, bz]) => lineOfSight([ex, eyeY, ez], [bx, bodyY, bz], collisionIndex)));
      table[a * n + b] = table[b * n + a] = seen ? 1 : 0;
    }
  }
  let byGeometry = tables.get(collisionIndex);
  if (!byGeometry) tables.set(collisionIndex, byGeometry = new Map());
  byGeometry.set(geometry, table);
  return table;
}

/** What an eye can see across the station, by space: anything off the floors (a doorway, outside) sees and is seen. */
const sight: Sight = {
  place: spaceAt,
  sees: (a, b) => a < 0 || b < 0 || table[a * SPACES.length + b] === 1,
};
return { spaceAt, sight };
}
