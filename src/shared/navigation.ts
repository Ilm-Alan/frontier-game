import type { Vec3 } from "./protocol";
import { collisionTop, STEP_HEIGHT, type Box } from "./ground";
import type { BoxIndex } from "./collision";
import { onTerrain, standsOn, terrainHeight, terrainSlope, WALK_SLOPE, type Terrain } from "./terrain";

/** The body an enemy walks and paths as: its radius on the floor and its height. */
const ENEMY_BODY = { radius: 0.4, height: 1.4 } as const;
/** How many cells a floor may hold and still be searched whole for a way off it: a crate's top or a stone's, never a deck (`marooned`). */
const ISLAND = 64;
/**
 * Looking for the nearest spot to a goal no walk reaches, a search never goes more than this far (m) beyond the
 * nearest it has found: room to round a stone or a stack for its better side, without charting the ground all about.
 */
const DETOUR = 5;
/**
 * How many cells open ground's searches keep before they are dropped and found again from the ground's walks: a zone's
 * floor holds them by the million, and a search wants a few thousand.
 */
const CELLS_KEPT = 150_000;
/**
 * How near (m) a box's footprint may stand to a cell and still leave its walks to be worked out: a neighbour's centre
 * (0.5) and a body's reach from it (ENEMY_BODY's radius and the 0.02 it keeps clear), with slack.
 */
const BARE = 1;

/**
 * Open ground's walks, found ahead of play by the build (build/terrain/walks.ts) so no search in play works them out:
 * for each half-metre cell on a zone's grid, whether a body stands on the ground there and which of the eight cells
 * round it it walks straight on to. They are exactly what `footing` and `steps` find for the cell. A cell with a deck
 * or a prop's top over it, or beside one a walk steps on to, is left to them (not PLAIN).
 */
export interface GroundWalks {
  /** The first cell's column and row (half-metres), and how many cells stand each way. */
  readonly x0: number;
  readonly z0: number;
  readonly width: number;
  readonly depth: number;
  /** Per cell, a bit for each neighbour in `steps`' order (`edgeBit`): a walk from its ground straight on to that neighbour's ground. */
  readonly edges: Uint8Array;
  /** Per cell two bits, four cells a byte: PLAIN (this entry answers for the cell) and STANDS (a body stands on its ground). */
  readonly flags: Uint8Array;
}
const PLAIN = 1, STANDS = 2;
/** The bit of a neighbour (`dx`, `dz`) in a cell's edges: west to east, each north to south, the cell itself left out. */
const edgeBit = (dx: number, dz: number): number => {
  const k = (dx + 1) * 3 + dz + 1;
  return k < 4 ? k : k - 1;
};
/** The cells a grid's walks cover: every half-metre cell on it. */
function walksExtent(terrain: Terrain): { x0: number; z0: number; width: number; depth: number } {
  const x0 = Math.ceil(terrain.x0 * 2), z0 = Math.ceil(terrain.z0 * 2);
  return {
    x0, z0, width: Math.floor((terrain.x0 + (terrain.width - 1) * terrain.cell) * 2) - x0 + 1,
    depth: Math.floor((terrain.z0 + (terrain.depth - 1) * terrain.cell) * 2) - z0 + 1,
  };
}

/** Navigation caches and queries belong to one world, never to the process's current zone. */
export interface Navigation {
  walkable(position: Vec3, radius?: number, height?: number): boolean;
  floorUnder(position: Vec3): number;
  walkSegment(from: Vec3, to: Vec3): boolean;
  findPath(from: Vec3, to: Vec3, within?: number, maxNodes?: number): { path: Vec3[]; arrives: boolean };
  /** `findPath`'s walk where it is one straight leg (or none: `from` is within `within`), which costs no search; else null. */
  straightPath(from: Vec3, to: Vec3, within?: number): Vec3[] | null;
  /** How many cells its searches have come to, in all: a caller holds what it searches in one tick to a budget by it. */
  readonly searched: number;
  /** Finds every place a body can walk to from `from` and the walks between them now, so no walk planned in play pays for them. */
  chart(from: Vec3): void;
  /**
   * Open ground's walks, each cell worked out now from the grid and `boxes`, all that stands on it: the build's work
   * (build/terrain/walks.ts), minutes of it, never play's. Asked of a navigation made without walks.
   */
  groundWalks(boxes: readonly Box[]): GroundWalks;
  /** One cell's entry in the ground's walks, worked out now: its flags above its edges' byte. */
  walksAt(x: number, z: number): number;
}
/**
 * `terrain`: the zone's open ground, a floor wherever it is no steeper than a walker climbs (terrain.ts WALK_SLOPE);
 * over it a walk follows the ground's own rise and fall. `walks`: that ground's walks as the build found them, read
 * in place of working each cell out.
 */
export function createNavigation(index: () => BoxIndex, terrain?: Terrain, walks?: GroundWalks): Navigation {
if (walks) {
  const extent = terrain && walksExtent(terrain);
  if (!extent || extent.x0 !== walks.x0 || extent.z0 !== walks.z0 || extent.width !== walks.width || extent.depth !== walks.depth)
    throw new Error("the ground's walks are another grid's");
}
/**
 * The whole footprint needs support, not only its centre. Sweep the footprint's bounding square over the union of
 * deck and fixture tops within one step of its footing. Adjacent boxes can support it together, including stairs;
 * an exposed edge or a gap cannot. The square is conservative at the body's rounded corners.
 */
function supported(boxes: readonly Box[], position: Vec3, floor: number, radius: number): boolean {
  const minX = position[0] - radius, maxX = position[0] + radius;
  const minZ = position[2] - radius, maxZ = position[2] + radius;
  let x = minX;
  while (x < maxX - 1e-6) {
    let nextX = maxX;
    for (const b of boxes) {
      if (b.kind !== "FLOOR" && b.kind !== "FIXTURE") continue;
      const top = b.center[1] + b.size[1] / 2;
      if (Math.abs(top - floor) > STEP_HEIGHT + 1e-6) continue;
      const left = b.center[0] - b.size[0] / 2, right = b.center[0] + b.size[0] / 2;
      if (left > x + 1e-6) nextX = Math.min(nextX, left);
      if (right > x + 1e-6) nextX = Math.min(nextX, right);
    }
    let z = minZ;
    while (z < maxZ - 1e-6) {
      let nextZ = z;
      for (const b of boxes) {
        if (b.kind !== "FLOOR" && b.kind !== "FIXTURE") continue;
        const top = b.center[1] + b.size[1] / 2;
        if (Math.abs(top - floor) > STEP_HEIGHT + 1e-6 ||
          b.center[0] - b.size[0] / 2 > x + 1e-6 || b.center[0] + b.size[0] / 2 < nextX - 1e-6 ||
          b.center[2] - b.size[2] / 2 > z + 1e-6) continue;
        nextZ = Math.max(nextZ, b.center[2] + b.size[2] / 2);
      }
      if (nextZ <= z + 1e-6) return false;
      z = nextZ;
    }
    x = nextX;
  }
  return true;
}
/** Whether a body of `radius` and `height` can stand at `position`: on a floor or a fixture's top, clear of every obstacle. */
function walkable(
  position: Vec3,
  radius: number = ENEMY_BODY.radius,
  height: number = ENEMY_BODY.height,
) {
  const boxes = index().near(position[0] - radius - 0.02, position[2] - radius - 0.02,
    position[0] + radius + 0.02, position[2] + radius + 0.02);
  const floor = floorAmong(boxes, position);
  if (!Number.isFinite(floor) || Math.abs(floor - position[1]) > STEP_HEIGHT + 1e-6) return false;
  // Open ground holds a body where it is no steeper than a walker climbs; a deck needs its whole footprint under it.
  if (onGround(position, floor) ? !standsOn(terrain!, position[0], position[2]) : !supported(boxes, position, floor, radius)) return false;
  return !boxes.some((b) => {
    // A riser within a step of the footing is climbed, not bumped: a body stands at the foot of a tier it can mount.
    const climbable = (b.kind === "FLOOR" || b.kind === "FIXTURE") &&
      b.center[1] + b.size[1] / 2 <= floor + STEP_HEIGHT + 1e-6;
    if (
      climbable ||
      b.center[1] - b.size[1] / 2 >= floor + height ||
      collisionTop(b) <= floor
    )
      return false;
    const dx = Math.max(0, Math.abs(position[0] - b.center[0]) - b.size[0] / 2);
    const dz = Math.max(0, Math.abs(position[2] - b.center[2]) - b.size[2] / 2);
    return dx * dx + dz * dz < (radius + 0.02) ** 2;
  });
}
/**
 * The floor a body at `position` stands on: the highest deck or fixture top under its point, up to a step above its
 * feet (−Infinity: none). A body between two floors on a step's leg (walkSegment) stands on the one under it.
 */
function floorUnder(position: Vec3): number {
  return floorAmong(index().near(position[0], position[2], position[0], position[2]), position);
}
/** `floorUnder` among `boxes`, the collision index's near `position`; open ground under it counts as a floor too. */
function floorAmong(boxes: readonly Box[], position: Vec3): number {
  let floor = -Infinity;
  for (const b of boxes) {
    // Machines climb whatever a step allows: a deck, or a fixture's top.
    if (b.kind !== "FLOOR" && b.kind !== "FIXTURE") continue;
    const top = b.center[1] + b.size[1] / 2;
    if (top <= position[1] + STEP_HEIGHT + 1e-6 &&
      Math.abs(position[0] - b.center[0]) <= b.size[0] / 2 &&
      Math.abs(position[2] - b.center[2]) <= b.size[2] / 2) floor = Math.max(floor, top);
  }
  if (terrain && onTerrain(terrain, position[0], position[2])) {
    const ground = terrainHeight(terrain, position[0], position[2]);
    if (ground <= position[1] + STEP_HEIGHT + 1e-6) floor = Math.max(floor, ground);
  }
  return floor;
}
/** Whether `floor` at `position` is open ground's own (no deck or top over it), and so needs no deck's support. */
const onGround = (position: Vec3, floor: number): boolean =>
  terrain !== undefined && onTerrain(terrain, position[0], position[2]) && Math.abs(terrainHeight(terrain, position[0], position[2]) - floor) < 1e-6;
/**
 * Whether a body walks straight from `from` to `to`, its footing easing between their heights (a step at a time). Its
 * start is where the body already stands, never judged: one standing where it could not (a few centimetres into a
 * corner the samples of an earlier leg straddled) walks out onto clear floor rather than being held there for good.
 */
function walkSegment(from: Vec3, to: Vec3) {
  if (terrain) return followSegment(from, to);
  const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) / 0.2));
  for (let i = 1; i <= n; i++)
    if (
      !walkable([
        from[0] + ((to[0] - from[0]) * i) / n,
        from[1] + ((to[1] - from[1]) * i) / n,
        from[2] + ((to[2] - from[2]) * i) / n,
      ])
    )
      return false;
  return true;
}
/**
 * `walkSegment` over open ground: each sample stands on the floor under it, a step at most from the last. Each ground
 * triangle the walk crosses gets a sample of its own where the even spacing leaves it none: a machine strolling in the
 * lava tube crossed 5 cm of a triangle's corner too steep to stand on between two samples, and stood on it for a tick.
 */
function followSegment(from: Vec3, to: Vec3) {
  const dx = to[0] - from[0], dz = to[2] - from[2];
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.2));
  const shares = Array.from({ length: n }, (_, i) => (i + 1) / n), edges = triangleEdges(from, dx, dz);
  for (let k = 1; k < edges.length; k++)
    if (Math.floor(edges[k - 1]! * n) + 1 >= edges[k]! * n) shares.push((edges[k - 1]! + edges[k]!) / 2);
  if (shares.length > n) shares.sort((a, b) => a - b);
  let y = from[1];
  for (const share of shares) {
    const x = from[0] + dx * share, z = from[2] + dz * share;
    const floor = floorUnder([x, y, z]);
    if (!Number.isFinite(floor) || Math.abs(floor - y) > STEP_HEIGHT + 1e-6 || !walkable([x, floor, z])) return false;
    y = floor;
  }
  return Math.abs(y - to[1]) <= STEP_HEIGHT + 1e-6;
}
/**
 * Where a walk from `from` by (`dx`, `dz`) crosses the edges of the ground's triangles (terrain.ts: each square's sides
 * and its north-west to south-east diagonal), as shares of the way in order, with its start (0) and end (1).
 */
function triangleEdges(from: Vec3, dx: number, dz: number): number[] {
  const { x0, z0, cell } = terrain!, gx = (from[0] - x0) / cell, gz = (from[2] - z0) / cell, ex = dx / cell, ez = dz / cell;
  const shares = [0, 1];
  for (const [g, d] of [[gx, ex], [gz, ez], [gx - gz, ex - ez]] as const) {
    if (Math.abs(d) < 1e-9) continue;
    for (let k = Math.floor(Math.min(g, g + d)) + 1; k < Math.max(g, g + d); k++) shares.push((k - g) / d);
  }
  return shares.sort((a, b) => a - b);
}

/**
 * A place a body stands: half-metre cell (x, z) at footing `y`. The world is static, so the cells it walks straight on
 * to (`next`) are found once, the first time a search reaches it; `search`, `g` and `parent` are the last search's.
 * `plain` is its place in the ground's walks when they answer for it (the cell on open ground itself), else -1.
 */
interface Cell { x: number; z: number; y: number; plain: number; next: Cell[] | null; search: number; g: number; parent: Cell | null }
const footings = new Map<string, number | null>(), cells = new Map<string, Cell>(), plainCells = new Map<number, Cell>();
let cachedIndex = index(), searches = 0;
/** The cells every search so far has come to (`Navigation.searched`). */
let searchedCells = 0;
const key = (x: number, z: number, y: number) => `${x},${z},${y}`;
/** The most open ground rises or falls from one half-metre cell to the next a walker could reach: its diagonal at the steepest slope it climbs. */
const CELL_CLIMB = 0.5 * Math.SQRT2 * WALK_SLOPE + 1e-6;
/** Cell (x, z)'s place in the ground's walks when its entry answers for it (PLAIN), else -1. */
function plainAt(x: number, z: number): number {
  if (!walks) return -1;
  const column = x - walks.x0, row = z - walks.z0;
  if (column < 0 || row < 0 || column >= walks.width || row >= walks.depth) return -1;
  const i = row * walks.width + column;
  return (walks.flags[i >> 2]! >> ((i & 3) << 1)) & PLAIN ? i : -1;
}
/**
 * The footing at half-metre cell (x, z) for a body arriving at height `y`: the highest floor or step top within a
 * step of it, or open ground within a walker's climb of it over one cell's diagonal, where the body stands clear;
 * null where it cannot stand. Paths climb and descend tiers and slopes this way.
 */
function footing(x: number, z: number, y: number): number | null {
  const plain = plainAt(x, z);
  if (plain >= 0) {
    if (!((walks!.flags[plain >> 2]! >> ((plain & 3) << 1)) & STANDS)) return null;
    const ground = terrainHeight(terrain!, x / 2, z / 2);
    return Math.abs(ground - y) <= CELL_CLIMB ? ground : null;
  }
  const id = key(x, z, y);
  let value = footings.get(id);
  if (value === undefined) {
    value = null;
    for (const b of index().near(x / 2, z / 2, x / 2, z / 2)) {
      if (b.kind !== "FLOOR" && b.kind !== "FIXTURE") continue;
      const top = b.center[1] + b.size[1] / 2;
      if (Math.abs(top - y) <= STEP_HEIGHT + 1e-6 && Math.abs(x / 2 - b.center[0]) <= b.size[0] / 2 &&
        Math.abs(z / 2 - b.center[2]) <= b.size[2] / 2 && (value === null || top > value)) value = top;
    }
    if (terrain && onTerrain(terrain, x / 2, z / 2)) {
      const ground = terrainHeight(terrain, x / 2, z / 2);
      if (Math.abs(ground - y) <= CELL_CLIMB && (value === null || ground > value)) value = ground;
    }
    if (value !== null && !walkable([x / 2, value, z / 2])) value = null;
    footings.set(id, value);
  }
  return value;
}
/** The one cell (x, z) at footing `y`: every search that comes to the place comes to it. */
function cellAt(x: number, z: number, y: number): Cell {
  const plain = plainAt(x, z);
  if (plain >= 0 && y === terrainHeight(terrain!, x / 2, z / 2)) {
    let cell = plainCells.get(plain);
    if (!cell) plainCells.set(plain, (cell = { x, z, y, plain, next: null, search: 0, g: 0, parent: null }));
    return cell;
  }
  const id = key(x, z, y);
  let cell = cells.get(id);
  if (!cell) cells.set(id, (cell = { x, z, y, plain: -1, next: null, search: 0, g: 0, parent: null }));
  return cell;
}
/** The cells a body at `at` in `cell` (its centre, but where a walk starts) walks straight on to. */
function steps(cell: Cell, at: Vec3): Cell[] {
  const next: Cell[] = [];
  if (cell.plain >= 0) {
    // On open ground the build found them: each neighbour its bit names, on its own ground.
    const edges = walks!.edges[cell.plain]!;
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        if ((!dx && !dz) || !(edges >> edgeBit(dx, dz) & 1)) continue;
        const x = cell.x + dx, z = cell.z + dz;
        next.push(cellAt(x, z, terrainHeight(terrain!, x / 2, z / 2)));
      }
    return next;
  }
  for (let dx = -1; dx <= 1; dx++)
    for (let dz = -1; dz <= 1; dz++) {
      if (!dx && !dz) continue;
      const x = cell.x + dx, z = cell.z + dz, y = footing(x, z, cell.y);
      if (y === null || (dx && dz && (footing(x, cell.z, cell.y) === null || footing(cell.x, z, cell.y) === null))) continue;
      // Clear cells do not imply a clear leg: a thin support can stand between them.
      if (!walkSegment(at, [x / 2, y, z / 2])) continue;
      next.push(cellAt(x, z, y));
    }
  return next;
}
function forget() {
  footings.clear();
  cells.clear();
  plainCells.clear();
}
/** Drops what was learnt of a world whose collision has since been rebuilt, and of open ground once it is more than a search wants. */
function renew() {
  if (cachedIndex !== index()) {
    forget();
    cachedIndex = index();
  } else if (walks && plainCells.size + cells.size + footings.size > CELLS_KEPT) forget();
}
function chart(from: Vec3) {
  renew();
  const x = Math.round(from[0] * 2), z = Math.round(from[2] * 2), y = footing(x, z, from[1]);
  if (y === null) return;
  for (const open = [cellAt(x, z, y)]; open.length;) {
    const cell = open.pop()!;
    if (cell.next) continue;
    cell.next = steps(cell, [cell.x / 2, cell.y, cell.z / 2]);
    for (const next of cell.next) if (!next.next) open.push(next);
  }
}
function walksAt(x: number, z: number): number {
  const cx = x / 2, cz = z / 2;
  for (const b of index().near(cx, cz, cx, cz))
    if ((b.kind === "FLOOR" || b.kind === "FIXTURE") && Math.abs(cx - b.center[0]) <= b.size[0] / 2 && Math.abs(cz - b.center[2]) <= b.size[2] / 2) return 0;
  const ground = terrainHeight(terrain!, cx, cz);
  if (footing(x, z, ground) === null) return PLAIN << 8;
  let edges = 0;
  for (const to of steps({ x, z, y: ground, plain: -1, next: null, search: 0, g: 0, parent: null }, [cx, ground, cz])) {
    // A walk on to a deck or a prop's top is no walk over the ground: the cell is worked out in play.
    if (to.y !== terrainHeight(terrain!, to.x / 2, to.z / 2)) return 0;
    edges |= 1 << edgeBit(to.x - x, to.z - z);
  }
  return (PLAIN | STANDS) << 8 | edges;
}
/**
 * Most of open ground is bare and gentle, and such a cell's entry is known without working it out: with no box within
 * BARE of it and every triangle of ground within a cell of it one a body stands on, it stands and walks on to all
 * eight neighbours. The proof is `steps`' own: each neighbour is within a cell's climb (CELL_CLIMB is that distance at
 * the steepest slope stood on), each of a leg's samples is at most 0.2 m from the last, a rise under a step at that
 * slope, and nothing stands near enough to block a body or lift it. A bare cell on ground too steep to stand on
 * neither stands nor walks. Every other cell is worked out (`walksAt`).
 */
function groundWalks(boxes: readonly Box[]): GroundWalks {
  const grid = terrain!, extent = walksExtent(grid), { x0, z0, width, depth } = extent, count = width * depth;
  const edges = new Uint8Array(count), flags = new Uint8Array((count + 3) >> 2);
  // 1: a box stands within BARE of the cell. 2: ground within a cell of it is too steep to stand on, or ends.
  const hard = new Uint8Array(count);
  const mark = (west: number, north: number, east: number, south: number, bit: number) => {
    const a = Math.max(0, Math.ceil(west * 2) - x0), b = Math.min(width - 1, Math.floor(east * 2) - x0);
    if (a > b) return;
    for (let row = Math.max(0, Math.ceil(north * 2) - z0), last = Math.min(depth - 1, Math.floor(south * 2) - z0); row <= last; row++)
      for (let i = row * width + a, end = row * width + b; i <= end; i++) hard[i]! |= bit;
  };
  for (const b of boxes)
    mark(b.center[0] - b.size[0] / 2 - BARE, b.center[2] - b.size[2] / 2 - BARE, b.center[0] + b.size[0] / 2 + BARE, b.center[2] + b.size[2] / 2 + BARE, 1);
  const east = grid.x0 + (grid.width - 1) * grid.cell, south = grid.z0 + (grid.depth - 1) * grid.cell, reach = 0.5 + 1e-3;
  for (let row = 0; row < grid.depth - 1; row++)
    for (let column = 0; column < grid.width - 1; column++) {
      const x = grid.x0 + column * grid.cell, z = grid.z0 + row * grid.cell;
      if (terrainSlope(grid, x + grid.cell * 0.75, z + grid.cell * 0.25) > WALK_SLOPE - 1e-6 || terrainSlope(grid, x + grid.cell * 0.25, z + grid.cell * 0.75) > WALK_SLOPE - 1e-6)
        mark(x - reach, z - reach, x + grid.cell + reach, z + grid.cell + reach, 2);
    }
  mark(-Infinity, -Infinity, grid.x0 + reach, Infinity, 2);
  mark(east - reach, -Infinity, Infinity, Infinity, 2);
  mark(-Infinity, -Infinity, Infinity, grid.z0 + reach, 2);
  mark(-Infinity, south - reach, Infinity, Infinity, 2);
  for (let row = 0, i = 0; row < depth; row++)
    for (let column = 0; column < width; column++, i++) {
      const x = x0 + column, z = z0 + row;
      let entry = (PLAIN | STANDS) << 8 | 0xff;
      if (hard[i] === 2 && !standsOn(grid, x / 2, z / 2)) entry = PLAIN << 8;
      else if (hard[i]) {
        entry = walksAt(x, z);
        if (footings.size > 400_000) forget();
      }
      edges[i] = entry & 0xff;
      flags[i >> 2]! |= (entry >> 8) << ((i & 3) << 1);
    }
  forget();
  return { ...extent, edges, flags };
}
/**
 * Whether the floor that cell (x, z, y) stands on is an island no walk from the start cell (sx, sz, sy) comes to: every
 * cell walked to from it, fewer than ISLAND of them, and the start not among them (a crate's top, a stone's). A larger
 * floor is not searched to its end: false.
 */
function marooned(x: number, z: number, y: number, sx: number, sz: number, sy: number): boolean {
  const mark = ++searches, first = cellAt(x, z, y);
  first.search = mark;
  const open = [first];
  for (let i = 0; i < open.length; i++) {
    const cell = open[i]!;
    searchedCells++;
    if (cell.x === sx && cell.z === sz && Math.abs(cell.y - sy) <= STEP_HEIGHT + 1e-6) return false;
    for (const next of (cell.next ??= steps(cell, [cell.x / 2, cell.y, cell.z / 2]))) {
      if (next.search === mark) continue;
      if (open.length === ISLAND) return false;
      next.search = mark;
      open.push(next);
    }
  }
  return true;
}
type Reached = { cell: Cell; g: number; f: number };
/**
 * A walk from `from` over floors and the steps between them, simplified to straight legs. It `arrives` at `to` (its
 * cell, or where it has no footing the nearest cell that has), or at the first spot within `within` metres of it, feet
 * to feet. Failing that (no walk there within `maxNodes` cells) it goes to the reachable spot nearest `to`, feet to
 * feet: as near as the floors allow ([] when that is where it starts). A clear straight line walks it in one leg that
 * stops `within` short of `to`: a body closing on a target by a wall never needs the target's own spot to stand on.
 * Where `to` is known to be out of every walk's reach (no floor there to stand on, or an island's), the nearest spot
 * is looked for only within DETOUR of the nearest found so far, never over every cell the walk could come to.
 */
function findPath(from: Vec3, to: Vec3, within = 0, maxNodes = 16000): { path: Vec3[]; arrives: boolean } {
  renew();
  const direct = straightPath(from, to, within);
  if (direct) return { path: direct, arrives: true };
  const sx = Math.round(from[0] * 2),
    sz = Math.round(from[2] * 2);
  let tx = Math.round(to[0] * 2),
    tz = Math.round(to[2] * 2),
    goalCell = true;
  if (footing(tx, tz, to[1]) === null) {
    const choices: [number, number][] = [];
    for (let x = tx - 4; x <= tx + 4; x++)
      for (let z = tz - 4; z <= tz + 4; z++)
        if (footing(x, z, to[1]) !== null) choices.push([x, z]);
    choices.sort(
      (a, b) =>
        Math.hypot(a[0] - tx, a[1] - tz) - Math.hypot(b[0] - tx, b[1] - tz),
    );
    if (choices.length) [tx, tz] = choices[0]!;
    else goalCell = false;
  }
  const hopeless = !goalCell || marooned(tx, tz, footing(tx, tz, to[1])!, sx, sz, from[1]);
  // Cells to the goal: to its cell, or to the edge of the circle `within` about `to` (in half-metre cells).
  const ox = to[0] * 2, oz = to[2] * 2, radius = within * 2;
  const estimate = (x: number, z: number) =>
    Math.min(goalCell ? Math.hypot(x - tx, z - tz) : Infinity, Math.max(0, Math.hypot(x - ox, z - oz) - radius));
  const heap: Reached[] = [];
  function push(n: Reached) {
    let i = heap.length;
    heap.push(n);
    while (i) {
      const p = (i - 1) >> 1;
      if (heap[p]!.f <= n.f) break;
      heap[i] = heap[p]!;
      i = p;
    }
    heap[i] = n;
  }
  function pop(): Reached {
    const root = heap[0]!,
      last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      while (i * 2 + 1 < heap.length) {
        let child = i * 2 + 1;
        if (child + 1 < heap.length && heap[child + 1]!.f < heap[child]!.f)
          child++;
        if (heap[child]!.f >= last.f) break;
        heap[i] = heap[child]!;
        i = child;
      }
      heap[i] = last;
    }
    return root;
  }
  /**
   * The walk to `cell`, its legs simplified to straight ones a body walks: each leg runs on to the furthest cell found
   * in a clear line by doubling the reach and then halving it, so a long walk costs a few sight checks a leg.
   */
  function walk(cell: Cell): Vec3[] {
    const path: Vec3[] = [];
    for (let c = cell; c.parent; c = c.parent) path.push([c.x / 2, c.y, c.z / 2]);
    path.reverse();
    const simplified: Vec3[] = [];
    let point = from;
    for (let i = 0; i < path.length; ) {
      let j = i, reach = 1;
      for (; j + reach < path.length && walkSegment(point, path[j + reach]!); reach *= 2) j += reach;
      for (reach >>= 1; reach >= 1; reach >>= 1) if (j + reach < path.length && walkSegment(point, path[j + reach]!)) j += reach;
      point = path[j]!;
      simplified.push(point);
      i = j + 1;
    }
    return simplified;
  }
  const search = ++searches, start: Cell = { x: sx, z: sz, y: from[1], plain: -1, next: null, search, g: 0, parent: null };
  push({ cell: start, g: 0, f: 0 });
  let nearest = start, nearestApart = Infinity;
  for (let count = 0; heap.length && count < maxNodes; count++) {
    const { cell, g: reached } = pop();
    searchedCells++;
    if (reached > cell.g) continue;
    const apart = Math.hypot(cell.x / 2 - to[0], cell.y - to[1], cell.z / 2 - to[2]);
    if (apart <= within || (goalCell && cell.x === tx && cell.z === tz && Math.abs(cell.y - to[1]) <= STEP_HEIGHT + 1e-6))
      return { path: walk(cell), arrives: true };
    if (apart < nearestApart) {
      nearest = cell;
      nearestApart = apart;
    }
    if (hopeless && Math.hypot(cell.x / 2 - to[0], cell.z / 2 - to[2]) > nearestApart + DETOUR) continue;
    for (const next of (cell.next ??= steps(cell, cell === start ? from : [cell.x / 2, cell.y, cell.z / 2]))) {
      const g = reached + Math.hypot(next.x - cell.x, next.z - cell.z);
      if (next.search === search && g >= next.g) continue;
      next.search = search;
      next.g = g;
      next.parent = cell;
      push({ cell: next, g, f: g + estimate(next.x, next.z) });
    }
  }
  return { path: walk(nearest), arrives: false };
}
function straightPath(from: Vec3, to: Vec3, within = 0): Vec3[] | null {
  const gap = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  if (gap <= within) return [];
  const short = 1 - within / gap, end: Vec3 = [from[0] + (to[0] - from[0]) * short, from[1] + (to[1] - from[1]) * short, from[2] + (to[2] - from[2]) * short];
  return walkSegment(from, end) ? [end] : null;
}
return { walkable, floorUnder, walkSegment, findPath, straightPath, chart, groundWalks, walksAt, get searched() { return searchedCells; } };
}

// ---- the built file ---------------------------------------------------------------------------------------------

const WALKS_MAGIC = 0x4b4c5746; // "FWLK"
const WALKS_VERSION = 1, WALKS_HEADER = 24;

/** A ground's walks as their file: a little-endian header (magic, version, x0, z0, width, depth), each cell's edges, then the flags. */
export function writeGroundWalks(walks: GroundWalks): Uint8Array {
  const bytes = new Uint8Array(WALKS_HEADER + walks.edges.length + walks.flags.length), view = new DataView(bytes.buffer);
  view.setUint32(0, WALKS_MAGIC, true); view.setUint32(4, WALKS_VERSION, true);
  view.setInt32(8, walks.x0, true); view.setInt32(12, walks.z0, true); view.setUint32(16, walks.width, true); view.setUint32(20, walks.depth, true);
  bytes.set(walks.edges, WALKS_HEADER);
  bytes.set(walks.flags, WALKS_HEADER + walks.edges.length);
  return bytes;
}

/** The walks a file holds, read in place: the arrays are views of `bytes`. */
export function readGroundWalks(bytes: Uint8Array): GroundWalks {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < WALKS_HEADER || view.getUint32(0, true) !== WALKS_MAGIC || view.getUint32(4, true) !== WALKS_VERSION) throw new Error("not a ground walks file of this build");
  const width = view.getUint32(16, true), depth = view.getUint32(20, true), count = width * depth;
  if (bytes.byteLength !== WALKS_HEADER + count + ((count + 3) >> 2)) throw new Error("ground walks file is cut short");
  return { x0: view.getInt32(8, true), z0: view.getInt32(12, true), width, depth, edges: bytes.subarray(WALKS_HEADER, WALKS_HEADER + count), flags: bytes.subarray(WALKS_HEADER + count) };
}

// ---- each zone's walks -----------------------------------------------------------------------------------------

const provided = new Map<string, GroundWalks>();
/** Hands zone `zoneId` its ground's walks (the server at start, beside its grid: terrain.ts `provideTerrain`). */
export function provideGroundWalks(zoneId: string, walks: GroundWalks): void {
  provided.set(zoneId, walks);
}
/** Zone `zoneId`'s ground's walks, or undefined where none were provided: its searches then work each cell out. */
export const groundWalksOf = (zoneId: string): GroundWalks | undefined => provided.get(zoneId);
