// The room kit: the authored shape of a room design, its styles, and the builders that derive a design's doorways and
// cabin from it. Content files (content/rooms/) write RoomSource data; the content loader derives each RoomDesign through
// defineRoom. The geometry of one placement in its room (its turn, its footprint, its collision box) lives here too, so
// the doorways the shell derives and the rules the interior checks agree.
import type { CabinFurniture, CabinLayout, CabinRoom, CabinViewport, DecorItem, DeckRect, Family, Item } from "./content/types";
import { REACH } from "./reach";
import { SEATS } from "./emotes";

export type Side = "FORE" | "AFT" | "PORT" | "STARBOARD";
export const SIDES: readonly Side[] = ["FORE", "AFT", "PORT", "STARBOARD"];
/** A cabin doorway's (or arch's) head over the deck, m (build/ship/interior.ts builds its frame to it): ROOM_SIZES' minimum (shared/room-sizes.ts). */
export const CABIN_DOOR_HEIGHT = 2.9;
/** The deck's height in the ship's frame (m): every room's floor. */
export const INTERIOR_FLOOR = -0.83;
/** A helm seat's cushion top over the deck (m): what its model is built to (build/ship/interiors) and where whoever sits in it rests. */
export const HELM_SEAT_CUSHION = SEATS.SEAT;
export const OUTWARD: Readonly<Record<Side, readonly [number, number]>> = { PORT: [1, 0], STARBOARD: [-1, 0], FORE: [0, 1], AFT: [0, -1] };
export const OPPOSITE: Readonly<Record<Side, Side>> = { PORT: "STARBOARD", STARBOARD: "PORT", FORE: "AFT", AFT: "FORE" };
export const planeOf = ({ box: [x0, z0, x1, z1] }: Pick<InteriorSpace, "box">, side: Side): number => ({ PORT: x1, STARBOARD: x0, FORE: z1, AFT: z0 })[side];
export const yawOf = (side: Side): number => Math.atan2(OUTWARD[side][0], OUTWARD[side][1]);
/** Along-wall extent of `wall` in `design` (from, to), corners cut back by the chamfer or bow. */
export function wallSpan(design: Pick<RoomSource, "box" | "chamfer" | "bowRadius">, wall: Side): [number, number] {
  const [x0, z0, x1, z1] = design.box, cut = design.chamfer ?? 0, bow = Math.max(cut, design.bowRadius ?? 0);
  return wall === "FORE" ? [x0 + bow, x1 - bow] : wall === "AFT" ? [x0 + cut, x1 - cut] : [z0 + cut, z1 - (design.bowRadius ? bow : cut)];
}

export interface InteriorWindow { side: Side; from: number; to: number; sill: number; head: number; round?: boolean }
export const SCREEN_ROLES = ["NAV", "HELM_DESK", "REACTOR", "REACTOR_DESK", "SENSORS", "SENSORS_DESK", "CHART", "VIEW"] as const;
export type ScreenRole = (typeof SCREEN_ROLES)[number];
export interface InteriorPiece extends CabinFurniture { face: Side; shows?: readonly ScreenRole[] }
export interface InteriorSpace { id: string; name: string; box: DeckRect; ceiling: number; windows: readonly InteriorWindow[]; bowRadius?: number; chamfer?: number; glass?: boolean }
/** The kinds of a kit room's dressing (a DRESS recipe's kind). */
export const DRESS_KINDS = ["RUG", "PLANT", "LAMP", "STANDARD", "PICTURE", "THROW", "BOOKS", "ROW", "MUG", "CUSHION", "JACKET", "VINE", "BOX", "CHART", "BOARD", "SHELF"] as const;
export type DressKind = (typeof DRESS_KINDS)[number];
export interface InteriorPort { id: string; side: Side; at: readonly [number, number]; width: number }
export interface PlacedPort extends InteriorPort { roomId: string }

/** `HELM` designs hold the ship's helm (the HELM fixture stands only in one); `ROOM` designs are everything else. */
export const ROOM_ROLES = ["HELM", "ROOM"] as const;
export type RoomRole = (typeof ROOM_ROLES)[number];

/**
 * One placed item in a room design, room-local (the design's own frame). `at`: a FLOOR or CEILING item's footprint
 * centre, a WALL item's along-wall centre on its wall's plane, a SURFACE item's centre on its parent's top. `wall`: the
 * wall a WALL item hangs on; `y`: its centre height over the deck. `on`: a SURFACE item's parent placement. `turn`: yaw
 * in degrees, +z (the item's front) turning toward +x.
 */
export interface Placement {
  id: string;
  item: string;
  room: string;
  at: readonly [number, number];
  wall?: Side;
  y?: number;
  on?: string;
  turn: number;
}
/** A placement's id: a style's are `<design>-<n>`, the fixtures' `helm` and `transporter`, a captain's minted by their client. */
export const PLACEMENT_ID = /^[a-z0-9-]{1,24}$/;
/** A one-click furnishing of a room design: its placements. A design's first style is its default. */
/** A style's placement: its room is the style's design. */
export type StylePlacement = Omit<Placement, "room">;
export interface RoomStyle { id: string; name: string; placements: readonly StylePlacement[] }
/** The id of the style every design has beside its own: no furnishings (interior.ts EMPTY_STYLE). No design authors it. */
export const EMPTY_STYLE_ID = "EMPTY";

/**
 * A room design as a content file authors it: one bespoke room shell and itself the collectible, with the styles that
 * furnish it. `family` is a hint for matching and sorting, never a restriction. `look` names the build kit (build/ship/
 * interiors structure.ts) for a design with no authored `source`; a design with a `source` keeps its authored finish.
 * `pieces` are the few built into the shell (a pit cut in the deck): never items, never moved.
 */
export interface RoomSource extends InteriorSpace {
  description: string;
  family: Family;
  role: RoomRole;
  look: Family;
  pieces: readonly InteriorPiece[];
  styles: readonly RoomStyle[];
  /** The authored home this room was extracted from (build/ship/interiors packs): hull, room and the offset into this design's frame. */
  source?: { hull: string; room: string; offset: readonly [number, number] };
  sourceRoom?: CabinRoom;
}
/** A validated design: its source plus the doorways and the physical cabin module derived from it (CONTENT.rooms). */
export interface RoomDesign extends RoomSource { ports: readonly InteriorPort[]; cabin: CabinLayout }
export const isHelmDesign = (design: Pick<RoomSource, "role">): boolean => design.role === "HELM";

// ---- one placement's geometry, room-local ----------------------------------------------------------------------------

const RADIANS = Math.PI / 180;
/** A turn's yaw, radians. */
export const turnYaw = (turn: number): number => turn * RADIANS;
/** `point` (item-local: front +z) turned `turn` degrees: +z toward +x. Exact at quarter turns. */
export function turnPoint([x, z]: readonly [number, number], turn: number): [number, number] {
  const t = ((turn % 360) + 360) % 360;
  if (t === 0) return [x, z];
  if (t === 90) return [z, -x];
  if (t === 180) return [-x, -z];
  if (t === 270) return [-z, x];
  const c = Math.cos(t * RADIANS), s = Math.sin(t * RADIANS);
  return [x * c + z * s, -x * s + z * c];
}
/** The axis-aligned extents [x, z] of a `size` [width, depth] rectangle turned `turn` degrees. */
export function turnedExtent([w, d]: readonly [number, number], turn: number): [number, number] {
  const t = ((turn % 180) + 180) % 180;
  if (t === 0) return [w, d];
  if (t === 90) return [d, w];
  const c = Math.abs(Math.cos(t * RADIANS)), s = Math.abs(Math.sin(t * RADIANS));
  return [w * c + d * s, w * s + d * c];
}
/** The box round a `size` rectangle turned `turn` degrees about `at`. */
export function turnedRect(at: readonly [number, number], size: readonly [number, number], turn: number): DeckRect {
  const [ex, ez] = turnedExtent(size, turn);
  return [at[0] - ex / 2, at[1] - ez / 2, at[0] + ex / 2, at[1] + ez / 2];
}
/** A rectangle item-local (front +z) turned `turn` and moved to `at`: the box round it. */
export function placedRect([x0, z0, x1, z1]: DeckRect, at: readonly [number, number], turn: number): DeckRect {
  const corners = [[x0, z0], [x1, z0], [x0, z1], [x1, z1]].map(p => turnPoint(p as [number, number], turn));
  return [Math.min(...corners.map(p => p[0])) + at[0], Math.min(...corners.map(p => p[1])) + at[1],
    Math.max(...corners.map(p => p[0])) + at[0], Math.max(...corners.map(p => p[1])) + at[1]];
}
/**
 * What of an item stands in the way on the deck, [width, depth]: its `solid` part where its model spreads past it (a
 * pot under its fronds), else a built piece's own size, else its footprint.
 */
export function bodySize(item: DecorItem): readonly [number, number] {
  return item.solid ?? (item.recipe?.source === "PIECE" && item.recipe.size ? item.recipe.size : item.footprint);
}
/** The usable top of an item with one, [width, depth], centred on it. */
export function topSize(item: DecorItem): readonly [number, number] {
  return item.top?.size ?? bodySize(item);
}

export const GRID = 0.5;
export function cellsOf(item: DecorItem, at: readonly [number, number], turn: number): DeckRect {
  const t = ((turn % 180) + 180) % 180, [w, d] = item.footprint, across = t > 45 && t < 135;
  const [ex, ez] = (across ? [d, w] : [w, d]).map(e => Math.max(GRID, Math.ceil(e / GRID - 1e-6) * GRID));
  return [at[0] - ex! / 2, at[1] - ez! / 2, at[0] + ex! / 2, at[1] + ez! / 2];
}
/**
 * Where an item's body stands, room-local: a built piece square to the walls sits against its footprint's back edge
 * (item-local −z), centred across it, so it stands flush to a wall on the grid; one turned off the quarters, and any
 * other item, stands centred on its footprint.
 */
export function bodyCentre(item: DecorItem, at: readonly [number, number], turn: number): [number, number] {
  if (item.recipe?.source !== "PIECE" || turn % 90) return [at[0], at[1]];
  const back = (item.footprint[1] - bodySize(item)[1]) / 2;
  const [dx, dz] = turnPoint([0, -back], turn);
  return [at[0] + dx, at[1] + dz];
}
/**
 * The boxes a placed FLOOR item stands in, room-local, each with the furniture kind and facing it draws as: a HELM's
 * console and seats, a built piece's body, any other item's footprint. A box round a piece turned off the quarters:
 * what the room is built and its doorways are cut round. Walkers bump its outline (`bodyOutlines`, `outlineBoxes`).
 */
export function bodyBoxes(item: DecorItem, at: readonly [number, number], turn: number): { kind: CabinFurniture["kind"]; box: DeckRect; height: number; face?: Side }[] {
  const face = sideOfTurn(turn);
  if (item.helm) return [
    { kind: "HELM", box: placedRect(item.helm.console, at, turn), height: item.height, ...(sideOfTurn(turn + 180) ? { face: sideOfTurn(turn + 180)! } : {}) },
    ...item.helm.seats.map(seat => ({ kind: "HELM_SEAT" as const, box: placedRect(seat, at, turn), height: 1.3, ...(face ? { face } : {}) })),
  ];
  const kind = item.recipe?.source === "PIECE" ? item.recipe.kind as CabinFurniture["kind"] : "PROP";
  return [{ kind, box: turnedRect(bodyCentre(item, at, turn), bodySize(item), turn), height: item.height, ...(face ? { face } : {}) }];
}
/** A round body's outline: this many points on its ellipse. */
const ROUND_SIDES = 16;
/**
 * The outlines an item's body takes of the deck, room-local, turned exactly (for overlap, fit and walking into): its
 * rectangle, or a round item's ellipse within it.
 */
export function bodyOutlines(item: DecorItem, at: readonly [number, number], turn: number): [number, number][][] {
  if (item.helm) return [item.helm.console, ...item.helm.seats].map(([x0, z0, x1, z1]) => {
    const [cx, cz] = turnPoint([(x0 + x1) / 2, (z0 + z1) / 2], turn);
    return corners([at[0] + cx, at[1] + cz], [x1 - x0, z1 - z0], turn);
  });
  const centre = bodyCentre(item, at, turn), [w, d] = bodySize(item);
  if (!item.round) return [corners(centre, [w, d], turn)];
  return [Array.from({ length: ROUND_SIDES }, (_, k) => {
    const angle = (k + 0.5) * 2 * Math.PI / ROUND_SIDES, [x, z] = turnPoint([Math.cos(angle) * w / 2, Math.sin(angle) * d / 2], turn);
    return [centre[0] + x, centre[1] + z];
  })];
}
/** How wide a strip of a slanted or round outline is at most, m: the boxes that stand for it follow it within half of this. */
const STRIP = 0.1;
/**
 * The boxes a walker bumps for a convex `outline`: itself, where it is a rectangle square to the deck's axes; else
 * strips across x, each spanning the outline at the strip's middle. So a piece turned off the quarters, or a round one,
 * is bumped where it is drawn and never by the box round it.
 */
export function outlineBoxes(outline: readonly (readonly [number, number])[]): DeckRect[] {
  const xs = outline.map(point => point[0]), zs = outline.map(point => point[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  if (outline.every(([x, z]) => (x - x0 < 1e-6 || x1 - x < 1e-6) && (z - z0 < 1e-6 || z1 - z < 1e-6))) return [[x0, z0, x1, z1]];
  const count = Math.ceil((x1 - x0) / STRIP - 1e-6), width = (x1 - x0) / count, boxes: DeckRect[] = [];
  for (let k = 0; k < count; k++) {
    const from = x0 + k * width, middle = from + width / 2;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < outline.length; i++) {
      const [px, pz] = outline[i]!, [qx, qz] = outline[(i + 1) % outline.length]!;
      // The edges that cross the strip's middle line: two of a convex outline's.
      if (px === qx || (px - middle) * (qx - middle) > 0) continue;
      const z = pz + (qz - pz) * (middle - px) / (qx - px);
      lo = Math.min(lo, z);
      hi = Math.max(hi, z);
    }
    boxes.push([from, lo, from + width, hi]);
  }
  return boxes;
}
/**
 * The edges an item spanning `size` may start at along one axis of a room running `lo`–`hi`: every `step` from either
 * wall, or every `step` off the room's middle line (a centred piece), so a piece sits flush to either wall or centred.
 */
function lattices(size: number, lo: number, hi: number): number[] { return [lo, hi - size, (lo + hi) / 2 - size / 2]; }
/** Whether an item's lower edge `edge` along an axis is on one of the room's lattices. */
export function onLattice(edge: number, size: number, lo: number, hi: number, step: number): boolean {
  return lattices(size, lo, hi).some(base => { const k = (edge - base) / step; return Math.abs(k - Math.round(k)) < 1e-4; });
}
/** The lattice edges nearest `edge`, nearest first (`count` either way on each lattice). */
export function latticeEdges(edge: number, size: number, lo: number, hi: number, step: number, count = 2): number[] {
  const out: number[] = [];
  for (const base of lattices(size, lo, hi)) {
    const k = Math.round((edge - base) / step);
    for (let d = -count; d <= count; d++) out.push(Math.round((base + (k + d) * step) * 1e4) / 1e4);
  }
  return [...new Set(out)].sort((a, b) => Math.abs(a - edge) - Math.abs(b - edge));
}
/** A rectangle's four corners: `size` [width, depth] centred at `at`, turned `turn` degrees. */
export function corners(at: readonly [number, number], [w, d]: readonly [number, number], turn: number): [number, number][] {
  return ([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]] as const).map(p => { const [x, z] = turnPoint(p, turn); return [x + at[0], z + at[1]]; });
}
/** Whether two convex outlines overlap by more than a centimetre (separating axes): pieces may touch, never stand in each other. */
export function outlinesOverlap(a: readonly (readonly [number, number])[], b: readonly (readonly [number, number])[]): boolean {
  for (const poly of [a, b]) for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!, q = poly[(i + 1) % poly.length]!, nx = q[1] - p[1], nz = p[0] - q[0], len = Math.hypot(nx, nz) || 1;
    const sa = a.map(([x, z]) => (x * nx + z * nz) / len), sb = b.map(([x, z]) => (x * nx + z * nz) / len);
    if (Math.min(Math.max(...sa), Math.max(...sb)) - Math.max(Math.min(...sa), Math.min(...sb)) <= 0.01) return false;
  }
  return true;
}
/** The side a turn faces, for a quarter turn; undefined for any other. */
export function sideOfTurn(turn: number): Side | undefined {
  return ({ 0: "FORE", 90: "PORT", 180: "AFT", 270: "STARBOARD" } as const)[(((turn % 360) + 360) % 360) as 0 | 90 | 180 | 270];
}
/** The turn a WALL item on `wall` takes: facing into the room. */
export const wallTurn = (wall: Side): number => ({ AFT: 0, PORT: 270, FORE: 180, STARBOARD: 90 })[wall];
/** How far a built piece's back stands in from its body's back edge, clear of the wall's detail. */
export const WALL_GAP = 0.05;
/** Whether `side` runs along x (FORE, AFT) rather than z. */
export const alongX = (side: Side): boolean => side === "FORE" || side === "AFT";

function viewportsOf(space: InteriorSpace): CabinViewport[] { return space.windows.map(w => ({ ...w, at: planeOf(space, w.side) })); }
function definitionCabin(d: RoomSource): CabinLayout {
  return {
    floor: INTERIOR_FLOOR, pad: [0, INTERIOR_FLOOR, 0], padYaw: 0, helm: [0, INTERIOR_FLOOR, 0], helmReach: REACH.helm.metres,
    rooms: [{ id: d.id, name: d.name, box: d.box, ceiling: d.ceiling, ...(d.bowRadius ? { bowRadius: d.bowRadius } : {}), ...(d.chamfer ? { chamfer: d.chamfer } : {}), ...(d.glass ? { glass: true } : {}) }],
    doors: [], viewports: viewportsOf(d), furniture: d.pieces,
  };
}
/** Doorway width, m: every module port takes the same opening. */
export const PORT_WIDTH = 2;
/** How far into a room a doorway's approach keeps clear of its default style's furniture and wall pieces, m. */
const PORT_CLEAR = 0.9;
/**
 * A doorway in every wall with a clear span for one, as near the wall's middle as it fits: clear of windows, the shell's
 * pieces, the default style's blocking furniture and wall pieces, and the corners. Authored layouts decide where rooms
 * connect.
 */
export function wallPorts(d: Pick<RoomSource, "box" | "chamfer" | "windows" | "pieces" | "styles">, items: Readonly<Record<string, Item>>): InteriorPort[] {
  const [x0, z0, x1, z1] = d.box, half = PORT_WIDTH / 2, corner = d.chamfer ? d.chamfer + 0.25 : 0.4, ports: InteriorPort[] = [];
  const decor = (id: string) => { const item = items[id]; return item?.kind === "DECOR" ? item : null; };
  const boxes: DeckRect[] = d.pieces.map(p => p.box);
  const hung: { side: Side; at: number; width: number }[] = [], slanted: [number, number][][] = [];
  for (const p of d.styles[0]?.placements ?? []) {
    const item = decor(p.item);
    if (!item) continue;
    // A piece turned off the quarters keeps the approach clear by its true outline, not the box round it. A doorway
    // keeps clear of all a piece covers, a plant's fronds as well as its pot.
    if (item.mount === "FLOOR" && item.blocks && p.turn % 90) slanted.push(...(item.solid ? [corners(p.at, item.footprint, p.turn)] : bodyOutlines(item, p.at, p.turn)));
    else if (item.mount === "FLOOR" && item.blocks) boxes.push(...(item.solid ? [turnedRect(p.at, item.footprint, p.turn)] : bodyBoxes(item, p.at, p.turn).map(b => b.box)));
    if (item.mount === "WALL" && p.wall) hung.push({ side: p.wall, at: alongX(p.wall) ? p.at[0] : p.at[1], width: item.footprint[0] });
  }
  for (const side of ["FORE", "PORT", "STARBOARD", "AFT"] as const) {
    const across = side === "PORT" || side === "STARBOARD", plane = planeOf(d, side), [a, b] = across ? [z0, z1] : [x0, x1];
    const blocked: [number, number][] = [];
    for (const w of d.windows) if (w.side === side) blocked.push([w.from - 0.25, w.to + 0.25]);
    for (const [px0, pz0, px1, pz1] of boxes) {
      const reach = { PORT: px1 > x1 - PORT_CLEAR, STARBOARD: px0 < x0 + PORT_CLEAR, FORE: pz1 > z1 - PORT_CLEAR, AFT: pz0 < z0 + PORT_CLEAR }[side];
      if (reach) blocked.push(across ? [pz0 - 0.1, pz1 + 0.1] : [px0 - 0.1, px1 + 0.1]);
    }
    for (const h of hung) if (h.side === side) blocked.push([h.at - h.width / 2 - 0.1, h.at + h.width / 2 + 0.1]);
    const middle = (a + b) / 2;
    let best: number | null = null;
    for (let u = Math.ceil((a + corner + half) * 20) / 20; u <= b - corner - half + 1e-9; u = Math.round(u * 20 + 1) / 20) {
      if (blocked.some(([lo, hi]) => lo < u + half && hi > u - half)) continue;
      const depth = PORT_CLEAR * -OUTWARD[side][across ? 0 : 1], approach = across ? corners([plane + depth / 2, u], [Math.abs(depth), PORT_WIDTH], 0) : corners([u, plane + depth / 2], [PORT_WIDTH, Math.abs(depth)], 0);
      if (slanted.some(outline => outlinesOverlap(outline, approach))) continue;
      if (best === null || Math.abs(u - middle) < Math.abs(best - middle) - 1e-9) best = u;
    }
    if (best === null) continue;
    const [nx, nz] = OUTWARD[side];
    ports.push({ id: side, side, at: across ? [plane + nx * 0.1, best] : [best, plane + nz * 0.1], width: PORT_WIDTH });
  }
  return ports;
}
/**
 * The design a source describes. A ROOM gets a doorway in every wall with room for one; a HELM has only its AFT doorway,
 * which is the anchor other rooms attach to. A source extracted from an authored home keeps that kit's historical
 * Facing labels, which named port and starboard oppositely, so its shell pieces' faces are mirrored into flight Sides.
 */
export function defineRoom(source: RoomSource, items: Readonly<Record<string, Item>>): RoomDesign {
  const d: RoomSource = source.source ? { ...source, pieces: source.pieces.map(p => ({ ...p, face: p.face === "PORT" ? "STARBOARD" : p.face === "STARBOARD" ? "PORT" : p.face })) } : source;
  const ports: InteriorPort[] = d.role === "HELM" ? [{ id: "AFT", side: "AFT", at: [0, d.box[1] - 0.1], width: PORT_WIDTH }] : wallPorts(d, items);
  return { ...d, ports, cabin: definitionCabin(d) };
}
