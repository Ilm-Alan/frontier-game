import type { Motion, Vec3 } from "./protocol";
import { BoxIndex } from "./collision";
import { onTerrain, standsOn, terrainHeight, terrainSlope, type Terrain } from "./terrain";

export const RUN_SPEED = 7;
/** Metres a second a player walks (the walk toggle, in every direction): the pace the person's walk cycle is authored for. */
export const WALK_SPEED = 2.5;
/** Metres a second a player runs backwards (S held, the back diagonals). */
export const BACK_SPEED = 5;
/** A body's radius on the floor (players, NPCs): what collision and reach measure from. */
export const RADIUS = 0.35;
/** Metres above the feet of the person rig's pelvis at rest: what sight lines aim at and how high a prop takes a camera box. */
export const PELVIS_HEIGHT = 1.0;
// Clearance keeps the chords between simulation substeps outside the capsule.
const COLLISION_SKIN = 0.01;
export const HEIGHT = 1.85;
export const STEP_HEIGHT = 0.3;
/** Standard gravity, m/s²: a station's and a cabin's. A world's surface may be lighter (a zone's `gravity`), never heavier. */
export const GRAVITY = 20;
/**
 * Metres a second a body slides across the ground (its descent follows the slope) on open ground too steep to stand
 * on, down the fall line, until it reaches ground that holds it.
 */
export const SLIDE_SPEED = 5;
/** The steepest fall line a slide's descent rate is taken from (rise over run): a cliff's face never throws a body down faster than this. */
const SLIDE_SLOPE = 4;
/** The fastest a slide descends, m/s. */
export const SLIDE_DESCENT = SLIDE_SLOPE * SLIDE_SPEED;
/** How far a straight line between two points of a walk may stand off open ground and still count as walked on it, metres. */
const FOLLOW = 0.1;
/**
 * A jump lifts the feet JUMP_HEIGHT: over the tallest climb a prop asks from the floor (a 1.55 m terminal, a 1.4 m
 * crate, a 1.2 m desk; a crate stack is climbed tier by tier) with room to spare, so a running jump lands without
 * scraping the edge. Lighter ground lifts them JUMP_HEIGHT over its share of standard gravity.
 */
export const JUMP_HEIGHT = 1.8;
/** The upward speed a jump leaves the floor at, m/s: what lifts the feet JUMP_HEIGHT under standard gravity. */
export const JUMP_SPEED = Math.sqrt(2 * GRAVITY * JUMP_HEIGHT);
/** Metres a jump lifts the feet under `gravity` (m/s²): JUMP_HEIGHT under standard gravity, more on lighter ground. */
export const jumpRise = (gravity: number): number => JUMP_HEIGHT * GRAVITY / gravity;
/**
 * Whether the head of a body at `at` is against `ceiling` (the frame's ceilingHeight there), to the wire's precision
 * (shared/protocol encodeMessage: 6 decimals): a jump's rise cut short there, its fall starting from rest. The client
 * keeps that point in its path, and the server restarts the arc from it.
 */
export const headBumped = (at: Readonly<Vec3>, ceiling: number): boolean => ceiling < at[1] + HEIGHT + 1e-5;

/**
 * FIXTURE: a prop's solid body (a crate, a desk, a planter, a rack); a player stands on its top and climbs from it to
 * the next, and a machine steps up it as up a deck. RAILING: a rail, stood on like a fixture but blocking a machine's
 * whole body. WALL: a wall, or a prop as tall as one (a tree's trunk, a lamp post, a gantry column), never stood on.
 * DOOR: blocks walking, not flight.
 */
export type BoxKind = "FLOOR" | "WALL" | "GLASS" | "CEILING" | "FIXTURE" | "RAILING" | "DOOR";

export interface Box {
  id: string;
  center: Vec3;
  size: Vec3;
  kind: BoxKind;
}

export function initialMotion(
  position: Vec3,
  orientation: Motion["orientation"] = [0, 1, 0, 0],
): Motion {
  return {
    position: [...position],
    velocity: [0, 0, 0],
    orientation: [...orientation],
    acceleration: [0, 0, 0],
    angularVelocity: [0, 0, 0],
    locomotion: "GROUNDED",
  };
}

/** Translation or an unfinished jump prevents stationary actions; turning in place does not. */
export function movingOnFoot(motion: Pick<Motion, "velocity" | "locomotion">): boolean {
  const [x, y, z] = motion.velocity;
  return motion.locomotion === "AIRBORNE" || x * x + y * y + z * z > 0.0001;
}

function footprintOverlaps(position: Vec3, box: Box, radius = RADIUS): boolean {
  const dx =
    position[0] -
    Math.max(
      box.center[0] - box.size[0] / 2,
      Math.min(position[0], box.center[0] + box.size[0] / 2),
    );
  const dz =
    position[2] -
    Math.max(
      box.center[2] - box.size[2] / 2,
      Math.min(position[2], box.center[2] + box.size[2] / 2),
    );
  return dx * dx + dz * dz < radius * radius - 1e-6;
}

/** How high a box blocks a machine's body (navigation.ts): its top, or a rail's full body height above its base. */
export function collisionTop(box: Box): number {
  return box.kind === "RAILING"
    ? box.center[1] - box.size[1] / 2 + 2.4
    : box.center[1] + box.size[1] / 2;
}

/** Whether a player may stand on a box's top: a deck, a prop's body or a rail; never a wall, a pane, a roof or a door. */
export const standable = (box: Box): boolean => box.kind === "FLOOR" || box.kind === "FIXTURE" || box.kind === "RAILING";

/**
 * A player's body meets a standable box up to its top, and every other box all the way up: anything a jump clears, a
 * player lands on, and nobody jumps over a wall or a window from a crate beside it.
 */
function overlapsHeight(position: Vec3, box: Box): boolean {
  return (
    (!standable(box) || position[1] < box.center[1] + box.size[1] / 2 - 0.001) &&
    position[1] + HEIGHT > box.center[1] - box.size[1] / 2 + 0.001
  );
}

export interface MoveInput {
  x: number;
  z: number;
  jump: boolean;
  yaw: number;
}
/** What a ground world is made over besides its boxes: open ground's height grid, and its gravity (m/s², standard when absent). */
export interface WorldOptions { terrain?: Terrain; gravity?: number }
/** Collision and movement over one immutable set of ground geometry. */
export interface GroundWorld {
  readonly index: BoxIndex;
  readonly boxes: readonly Box[];
  /** Its open ground, when it has any: the highest of it and the decks is the floor. */
  readonly terrain: Terrain | undefined;
  /** Gravity here, m/s²: what a jump rises against and a fall gathers, alike, so a jump comes down as fast as it rose. */
  readonly gravity: number;
  collides(position: Vec3): boolean;
  groundHeight(position: Vec3, ceiling?: number): number;
  /** Whether a body touching the ground at `at` is on open ground too steep to stand on: it slides, and is never supported there. */
  steep(at: Vec3): boolean;
  /** Whether the floor under `at` is open ground rather than a deck. */
  open(at: Vec3): boolean;
  /**
   * Whether a body walking or sliding straight from `from` to `to` keeps to open ground the whole way: the line
   * between them never stands off the ground by more than a hand's breadth, and where it rises the ground holds a walker.
   */
  follows(from: Vec3, to: Vec3): boolean;
  clearSweep(from: Vec3, to: Vec3): boolean;
  stuck(at: Vec3): boolean;
  freeSpot(at: Vec3): Vec3 | null;
  ceilingHeight(position: Vec3): number;
  stepMovement(state: Motion, input: MoveInput, dt: number, path?: Vec3[]): Motion;
}
export function createWorld(boxes: readonly Box[], { terrain, gravity = GRAVITY }: WorldOptions = {}): GroundWorld {
  const index = new BoxIndex(boxes, 2);
function collides(position: Vec3): boolean {
  return index.near(position[0] - RADIUS, position[2] - RADIUS, position[0] + RADIUS, position[2] + RADIUS).some(
    (box) =>
      box.kind !== "FLOOR" &&
      overlapsHeight(position, box) &&
      footprintOverlaps(position, box),
  );
}

// Highest standable surface under the feet: a deck, or a prop's top low enough to stand on, or open ground. Open
// ground has no underside: asked where the feet rest (no `ceiling`), a body below its surface is given the surface.
function groundHeight(
  position: Vec3,
  ceiling?: number,
): number {
  let height = deckHeight(position, ceiling ?? position[1] + 0.001);
  if (terrain) {
    const surface = terrainHeight(terrain, position[0], position[2]);
    if (ceiling === undefined || surface <= ceiling) height = Math.max(height, surface);
  }
  return height;
}
/** The highest deck or prop top under the feet at or below `ceiling`, -Infinity over none. */
function deckHeight(position: Vec3, ceiling: number): number {
  let height = -Infinity;
  for (const box of index.near(position[0] - RADIUS, position[2] - RADIUS, position[0] + RADIUS, position[2] + RADIUS)) {
    if (!standable(box)) continue;
    const top = box.center[1] + box.size[1] / 2;
    if (top <= ceiling && footprintOverlaps(position, box))
      height = Math.max(height, top);
  }
  return height;
}

/** Whether the floor under `position` is open ground: no deck stands as high there. */
function open(position: Vec3): boolean {
  if (!terrain) return false;
  const surface = terrainHeight(terrain, position[0], position[2]);
  return surface > deckHeight(position, Math.max(surface, position[1]) + 0.001);
}

/**
 * Whether the floor at `position` is open ground that cannot hold a body: too steep, or past the grid's edge. A solid
 * standing against the body's downhill side holds it there all the same: a slide that meets a rock comes to rest
 * against it, and the body walks or jumps on from there.
 */
const steep = (position: Vec3): boolean => open(position) && !standsOn(terrain!, position[0], position[2]) && !propped(position);
/** How far down the fall line a solid is looked for under a body on a face, metres: past the skin a slide keeps off it. */
const PROP = 0.05;
const down: [number, number] = [0, 0], below: Vec3 = [0, 0, 0];
function propped(position: Vec3): boolean {
  if (!boxes.length) return false;
  const slope = terrainSlope(terrain!, position[0], position[2], down);
  if (!(slope > 0)) return false;
  below[0] = position[0] - (down[0] / slope) * PROP; below[1] = position[1]; below[2] = position[2] - (down[1] / slope) * PROP;
  return collides(below);
}

/**
 * Whether the straight line from `from` to `to` keeps within `slack` metres of open ground all the way, and, where it
 * rises, over ground that holds a walker.
 */
function keepsTo(from: Vec3, to: Vec3, slack: number): boolean {
  if (!terrain) return false;
  const steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[2] - from[2]) / 0.5)), rises = to[1] > from[1] + 1e-6;
  for (let i = 0; i <= steps; i++) {
    const f = i / steps, x = from[0] + (to[0] - from[0]) * f, z = from[2] + (to[2] - from[2]) * f;
    if (Math.abs(terrainHeight(terrain, x, z) - (from[1] + (to[1] - from[1]) * f)) > slack) return false;
    if (rises && !standsOn(terrain, x, z)) return false;
  }
  return true;
}
// The step that draws a walk's path joins two points only where the line between them keeps to the ground within
// FOLLOW; whoever checks that path (the server) allows a millimetre more, the wire's rounding of both ends.
const follows = (from: Vec3, to: Vec3): boolean => keepsTo(from, to, FOLLOW + 1e-3);

/**
 * The underside of the lowest solid over a body at `position` (its head at or under it), Infinity in the open. A rising
 * head that meets it stops there and the body falls from it (stepMovement); the server dates that bump on the jump's
 * arc (shard/movement.ts, `headBumped`).
 */
function ceilingHeight(position: Vec3): number {
  let height = Infinity;
  for (const box of index.near(position[0] - RADIUS, position[2] - RADIUS, position[0] + RADIUS, position[2] + RADIUS)) {
    const bottom = box.center[1] - box.size[1] / 2;
    if (bottom >= position[1] + HEIGHT - 0.001 && footprintOverlaps(position, box)) height = Math.min(height, bottom);
  }
  return height;
}

function clearSweep(from: Vec3, to: Vec3): boolean {
  const steps = Math.max(
    1,
    Math.ceil(
      Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) / 0.025,
    ),
  );
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    if (
      collides([
        from[0] + (to[0] - from[0]) * f,
        from[1] + (to[1] - from[1]) * f,
        from[2] + (to[2] - from[2]) * f,
      ])
    )
      return false;
  }
  return true;
}

/** Whether a body at `at` is caught in the station: inside a solid, or over no deck at all (fallen out of it). */
const stuck = (at: Vec3): boolean => collides(at) || groundHeight(at) === -Infinity;

/** The safety net's search over a deck: the rings' spacing and how far out from the deck's nearest point they go, metres. */
const FREE = { step: 0.25, reach: 10 } as const;
/** Each deck's bounds and top, from the boxes once: a search only orders them by their distance from the body. */
const floors = boxes.filter(box => box.kind === "FLOOR").map(deck => ({
  x0: deck.center[0] - deck.size[0] / 2, x1: deck.center[0] + deck.size[0] / 2,
  z0: deck.center[2] - deck.size[2] / 2, z1: deck.center[2] + deck.size[2] / 2, top: deck.center[1] + deck.size[1] / 2,
}));
/**
 * Where a body caught at `at` is put to stand free (the shards' safety net, ShardBase `free`): the nearest point of
 * the station's decks where it stands clear of every solid, each deck searched in rings out from its point nearest
 * `at`, or the nearest open ground that holds a body when that is nearer; null when none has room. A deck or the
 * ground, never a prop's top: from there a body walks anywhere, where a top may be an island walled off from the deck.
 */
function freeSpot(at: Vec3): Vec3 | null {
  const ground = openSpot(at), deck = deckSpot(at);
  if (!ground || !deck) return ground ?? deck;
  const off = (spot: Vec3): number => Math.hypot(spot[0] - at[0], spot[1] - at[1], spot[2] - at[2]);
  return off(ground) <= off(deck) ? ground : deck;
}
/** The safety net's search over open ground: the rings' spacing and how far out they go, metres. */
const OPEN = { step: 1, reach: 60 } as const;
/** The nearest open ground to `at` that holds a body clear of every solid, in rings out from `at` (brought onto the grid). */
function openSpot(at: Vec3): Vec3 | null {
  if (!terrain) return null;
  const x = Math.max(terrain.x0, Math.min(at[0], terrain.x0 + (terrain.width - 1) * terrain.cell));
  const z = Math.max(terrain.z0, Math.min(at[2], terrain.z0 + (terrain.depth - 1) * terrain.cell));
  for (let r = 0; r <= OPEN.reach; r += OPEN.step) {
    const n = Math.max(1, Math.ceil((2 * Math.PI * r) / OPEN.step));
    for (let k = 0; k < n; k++) {
      const sx = x + r * Math.cos((2 * Math.PI * k) / n), sz = z + r * Math.sin((2 * Math.PI * k) / n);
      const spot: Vec3 = [sx, terrainHeight(terrain, sx, sz), sz];
      if (standsOn(terrain, sx, sz) && !collides(spot) && groundHeight(spot) === spot[1]) return spot;
    }
  }
  return null;
}
function deckSpot(at: Vec3): Vec3 | null {
  const decks = floors.map(({ x0, x1, z0, z1, top }) => {
    const x = Math.max(x0, Math.min(at[0], x1)), z = Math.max(z0, Math.min(at[2], z1));
    return { x0, x1, z0, z1, x, z, top, off: Math.hypot(x - at[0], z - at[2]), near: Math.hypot(x - at[0], top - at[1], z - at[2]) };
  }).sort((a, b) => a.near - b.near);
  let best: Vec3 | null = null, distance = Infinity;
  for (const { x0, x1, z0, z1, x, z, top, off, near } of decks) {
    if (near >= distance) break;
    // A ring r out lies at least r − off across from `at`: past that, no spot of this deck is nearer.
    for (let r = 0; r <= FREE.reach && r - off < distance; r += FREE.step) {
      const n = Math.max(1, Math.ceil((2 * Math.PI * r) / FREE.step));
      for (let k = 0; k < n; k++) {
        const spot: Vec3 = [x + r * Math.cos((2 * Math.PI * k) / n), top, z + r * Math.sin((2 * Math.PI * k) / n)];
        if (spot[0] <= x0 || spot[0] >= x1 || spot[2] <= z0 || spot[2] >= z1 || collides(spot) || groundHeight(spot) !== top) continue;
        const d = Math.hypot(spot[0] - at[0], top - at[1], spot[2] - at[2]);
        if (d < distance) [best, distance] = [spot, d];
      }
    }
  }
  return best;
}

// Move in small steps, then project out of overlapping boxes along the nearest
// surface normal. The same circle handles flat walls and rounded corners.
function slide(position: Vec3, dx: number, dz: number): Vec3 {
  const result: Vec3 = [position[0] + dx, position[1], position[2] + dz];
  const radius = RADIUS + COLLISION_SKIN;
  for (let pass = 0; pass < 3; pass++) {
    for (const box of index.near(result[0] - radius, result[2] - radius, result[0] + radius, result[2] + radius)) {
      if (box.kind === "FLOOR" || !overlapsHeight(result, box)) continue;
      const x =
        result[0] -
        Math.max(
          box.center[0] - box.size[0] / 2,
          Math.min(result[0], box.center[0] + box.size[0] / 2),
        );
      const z =
        result[2] -
        Math.max(
          box.center[2] - box.size[2] / 2,
          Math.min(result[2], box.center[2] + box.size[2] / 2),
        );
      const distance = Math.hypot(x, z);
      if (distance > 1e-8 && distance < radius) {
        const push = (radius - distance) / distance;
        result[0] += x * push;
        result[2] += z * push;
      }
    }
  }
  const travelled = Math.hypot(
    result[0] - position[0],
    result[2] - position[2],
  );
  const allowed = Math.hypot(dx, dz);
  if (travelled > allowed && travelled > 1e-8) {
    result[0] = position[0] + ((result[0] - position[0]) * allowed) / travelled;
    result[2] = position[2] + ((result[2] - position[2]) * allowed) / travelled;
  }
  // An unresolved overlap stays at the last legal point. Substeps are smaller
  // than the capsule radius, so ordinary movement cannot enter a box's core.
  if (collides(result)) return [...position];
  if (Math.hypot(result[0] - position[0], result[2] - position[2]) < 1e-8)
    return [...position];
  return result;
}

const rests = (position: Vec3): boolean => Math.abs(position[1] - groundHeight(position)) < 0.001;
/** A point as a path carries it to whoever checks it: to the millionth of a metre (protocol/envelope.ts `encodeMessage`). */
const carried = (position: Vec3): Vec3 => [Math.round(position[0] * 1e6) / 1e6, Math.round(position[1] * 1e6) / 1e6, Math.round(position[2] * 1e6) / 1e6];
function appendPath(path: Vec3[], origin: Vec3, moved: Vec3): void {
  // Every question below is asked of the points as they will be carried, so the one who checks the path asks it of
  // the same numbers: a sweep that clears an edge by less than the carrying rounds off is never left to chance.
  const last = path.at(-1) ?? carried(origin), position = carried(moved);
  if (!position.some((v, axis) => Math.abs(v - last[axis]!) > 1e-8)) return;
  // Retain the support before a rise or fall, and a head bump (where a rise was cut short), not just collision
  // corners. The server needs that height when a step and takeoff share one sample, and the bump to date the fall.
  // Open ground changes height all the way along a walk that never leaves it: there a point is kept only where the
  // straight line from the one before would stand off the ground, and that holds on its level stretches too (a climb
  // that levels out moves a hair's height a step, and its foot must stay a point). Where a body lands stays a point of
  // its own (the one before it is in the air): the server holds the arc to that height.
  const leavesSupport = rests(last) && (Math.abs(position[1] - last[1]) > 0.001 || !rests(position));
  const before = path.at(-2);
  const straight = before !== undefined && (leavesSupport || (rests(last) && open(last) && rests(before))
    ? rests(before) && rests(position) && keepsTo(before, position, FOLLOW) : true);
  if (straight && !headBumped(last, ceilingHeight(last)) && clearSweep(before!, position))
    path[path.length - 1] = [...position];
  else {
    // A substep slides across at its old height, then rises or falls (stepMovement). Where the straight line between
    // its ends would clip a solid that route skirts (a head rising out from under an edge), keep the corner, so every
    // segment the server sweeps is one the body took.
    if ((position[0] !== last[0] || position[2] !== last[2]) && position[1] !== last[1] && !clearSweep(last, position))
      path.push([position[0], last[1], position[2]]);
    path.push([...position]);
  }
}

function stepUp(
  position: Vec3,
  dx: number,
  dz: number,
  path?: Vec3[],
): Vec3 | undefined {
  const target: Vec3 = [position[0] + dx, position[1], position[2] + dz];
  const ceiling = position[1] + STEP_HEIGHT + 1e-6;
  const floor = groundHeight(target, ceiling);
  if (floor <= position[1] + 0.001) {
    // At slow speeds the slide skin can stop us before the feet reach a sill.
    // Close that clearance only beside a step-height obstacle and only along
    // a clear sweep; otherwise keep the ordinary wall/corner clearance.
    if (
      index.near(target[0] - RADIUS - COLLISION_SKIN, target[2] - RADIUS - COLLISION_SKIN,
        target[0] + RADIUS + COLLISION_SKIN, target[2] + RADIUS + COLLISION_SKIN).some((box) => {
        const top = box.center[1] + box.size[1] / 2;
        return (
          standable(box) &&
          top > position[1] + 0.001 &&
          top <= ceiling &&
          footprintOverlaps(target, box, RADIUS + COLLISION_SKIN)
        );
      }) &&
      clearSweep(position, target)
    )
      return target;
    return;
  }
  const raised: Vec3 = [position[0], floor, position[2]];
  target[1] = floor;
  if (!clearSweep(position, raised) || !clearSweep(raised, target)) return;
  if (path) appendPath(path, position, raised);
  return target;
}

function stepMovement(
  state: Motion,
  input: MoveInput,
  dt: number,
  path?: Vec3[],
): Motion {
  const next: Motion = {
    ...state,
    position: [...state.position],
    velocity: state.locomotion === "GROUNDED"
      ? [input.x, state.velocity[1], input.z]
      : [...state.velocity],
    orientation: [0, Math.sin(input.yaw / 2), 0, Math.cos(input.yaw / 2)],
  };
  if (dt <= 0) return next;
  let airX = state.locomotion === "GROUNDED" ? input.x : state.airborneVelocity?.[0] ?? state.velocity[0];
  let airZ = state.locomotion === "GROUNDED" ? input.z : state.airborneVelocity?.[1] ?? state.velocity[2];
  // A standing jump may choose a direction once, at walking pace. A blocked
  // moving jump still has its commitment, so contact never grants another steer.
  if (state.locomotion === "AIRBORNE" && airX === 0 && airZ === 0) {
    const speed = Math.hypot(input.x, input.z);
    if (speed > 0) {
      const scale = Math.min(speed, WALK_SPEED) / speed;
      airX = input.x * scale;
      airZ = input.z * scale;
    }
  }
  if (input.jump && state.locomotion === "GROUNDED")
    next.velocity[1] = JUMP_SPEED;
  let grounded =
    state.locomotion === "GROUNDED" &&
    next.velocity[1] === 0 &&
    Math.abs(state.position[1] - groundHeight(state.position)) < 0.001 &&
    !steep(state.position);
  const substeps = Math.max(1, Math.ceil(dt * 120)),
    h = dt / substeps;
  for (let i = 0; i < substeps; i++) {
    const previous = next.position;
    // Collision resolves displacement, not the committed trajectory. Keep actual
    // velocity for presentation while letting a rising body clear an obstacle.
    const dx = (grounded ? input.x : airX) * h,
      dz = (grounded ? input.z : airZ) * h;
    next.position = slide(previous, dx, dz);
    if (
      grounded &&
      (next.position[0] - previous[0]) * dx +
        (next.position[2] - previous[2]) * dz <
        dx * dx + dz * dz - 1e-12
    )
      next.position = stepUp(previous, dx, dz, path) ?? next.position;
    if (terrain && barred(next.position, dx, dz, grounded, previous[1])) next.position = turned(previous, dx, dz, grounded);
    next.velocity[0] = (next.position[0] - previous[0]) / h;
    next.velocity[2] = (next.position[2] - previous[2]) / h;
    let y = next.position[1] + next.velocity[1] * h - (gravity * h * h) / 2;
    next.velocity[1] -= gravity * h;
    const floor = groundHeight(next.position);
    /** Whether the floor here is open ground rather than a deck. */
    const bare = terrain !== undefined && floor === terrainHeight(terrain, next.position[0], next.position[2]);
    // Follow small descending steps, but never shorten a jump or snap a
    // larger drop. Keep the horizontal corner before the downward sweep.
    if (
      grounded &&
      floor < next.position[1] &&
      next.position[1] - floor <= STEP_HEIGHT + 1e-6
    ) {
      const lowered: Vec3 = [next.position[0], floor, next.position[2]];
      if (clearSweep(next.position, lowered)) {
        if (path && !bare) appendPath(path, state.position, next.position);
        y = floor;
      }
    }
    // Open ground too steep to stand on takes whatever touches it down its fall line: the body is never supported
    // there, and its heading is the hill's until ground that holds it.
    // An arc comes back to the height it left to within rounding: a micron over the floor is on it, never a body
    // still in the air at the floor's own height.
    let slides = false;
    if (y <= floor + 1e-6) {
      y = floor;
      next.velocity[1] = 0;
      if (steep([next.position[0], y, next.position[2]])) {
        const slope = terrainSlope(terrain!, next.position[0], next.position[2], fall);
        slides = true;
        airX = (-fall[0] / slope) * SLIDE_SPEED;
        airZ = (-fall[1] / slope) * SLIDE_SPEED;
        next.velocity[1] = -Math.min(slope, SLIDE_SLOPE) * SLIDE_SPEED;
      }
    }
    // A rising head meets the underside of what is over it: the rise ends there and the body falls from it.
    if (y > next.position[1]) {
      const ceiling = ceilingHeight(next.position);
      // Match headBumped's wire-precision contact, including an exact touch.
      if (ceiling < y + HEIGHT + 1e-5) {
        y = ceiling - HEIGHT;
        next.velocity[1] = 0;
      }
    }
    next.position[1] = y;
    const supported = !slides && next.velocity[1] === 0 && Math.abs(y - floor) < 0.001;
    if (grounded && !supported && !slides) {
      airX = next.velocity[0];
      airZ = next.velocity[2];
    }
    grounded = supported;
    if (path) appendPath(path, state.position, next.position);
  }
  next.locomotion = grounded ? "GROUNDED" : "AIRBORNE";
  next.airborneVelocity = grounded ? undefined
    : state.airborneVelocity?.[0] === airX && state.airborneVelocity[1] === airZ
      ? state.airborneVelocity : [airX, airZ];
  return next;
}

const fall: [number, number] = [0, 0];
/**
 * Whether open ground refuses a step that ends at `target`, moving (dx, dz): past the grid's edge, or onto ground too
 * steep to stand on, which is a wall to whatever is lower than it. A walker steps onto a face only down it (off the
 * top, to slide; never up or across one); a body in the air comes over one only from above, feet at `feet`. A rock
 * that props a body on a face holds it still there: it never makes the face one to climb. Feet more than a step over
 * the face are on a deck over it, never on it: on the lava tube's roof, above the trench's walls, a body walking away
 * from the tube's middle was stopped dead by the face buried under its feet.
 */
function barred(target: Vec3, dx: number, dz: number, walking: boolean, feet: number): boolean {
  if (!terrain) return false;
  if (!onTerrain(terrain, target[0], target[2])) return true;
  const surface = terrainHeight(terrain, target[0], target[2]), at: Vec3 = [target[0], surface, target[2]];
  if (surface > feet + 1e-6 && open(at) && !standsOn(terrain, target[0], target[2])) return true;
  if (feet > surface + STEP_HEIGHT || !steep(at)) return false;
  if (!walking) return surface > feet + 1e-6;
  terrainSlope(terrain, target[0], target[2], fall);
  return dx * fall[0] + dz * fall[1] > -1e-9;
}
/**
 * A step (dx, dz) from `previous` that open ground refused, turned along the face that refused it. A slide refused
 * that too has met another face across a gully, and follows the gully's floor down: the line its own face and that
 * one share. No step when every way is refused.
 */
function turned(previous: Vec3, dx: number, dz: number, walking: boolean): Vec3 {
  const slope = terrainSlope(terrain!, previous[0] + dx, previous[2] + dz, fall);
  if (slope > 0 && onTerrain(terrain!, previous[0] + dx, previous[2] + dz)) {
    const acrossX = fall[0], acrossZ = fall[1];
    const up = (dx * acrossX + dz * acrossZ) / slope, ax = dx - (up * acrossX) / slope, az = dz - (up * acrossZ) / slope;
    const along = slide(previous, ax, az);
    if (!barred(along, ax, az, walking, previous[1])) return along;
    if (!walking && Math.abs(previous[1] - terrainHeight(terrain!, previous[0], previous[2])) < 0.001) {
      // Two faces agree on the ground's height along the line they share: level across the difference of their slopes.
      terrainSlope(terrain!, previous[0], previous[2], fall);
      const cx = acrossZ - fall[1], cz = fall[0] - acrossX, long = Math.hypot(cx, cz), rise = cx * fall[0] + cz * fall[1];
      if (long > 1e-9 && rise !== 0) {
        const scale = (rise < 0 ? 1 : -1) * Math.hypot(dx, dz) / long, gx = cx * scale, gz = cz * scale;
        const down = slide(previous, gx, gz);
        if (!barred(down, gx, gz, false, previous[1])) return down;
      }
    }
  }
  return [...previous];
}
  return { index, boxes, terrain, gravity, collides, groundHeight, steep, open, follows, ceilingHeight, clearSweep, stuck, freeSpot, stepMovement };
}
