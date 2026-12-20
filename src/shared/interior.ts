// A ship's interior: its own list of room designs (content/rooms), laid out round the helm, and everything its owner has
// placed in them. Independent of the flight hull, which only ever supplies an exterior. Geometry and every placement rule
// here are pure and shared by client and server.
import { CONTENT, FREE_MOOD, MOODS, type CabinDoor, type CabinFurniture, type CabinLayout, type CabinRoom, type CabinViewport, type DecorItem, type DecorRole, type DeckRect, type Family, type InteriorMood, type Vec3 } from "./content";
import { ACCENT_COLORS, LAMP_COLORS } from "./fixtures";
import { REACH } from "./reach";
import { MUSIC_TRACKS, type MusicTrack } from "./audio-content";
import { copyTable, registerWords, say, template, type Said } from "./copy";
import { CABIN_CLEARANCE, cabinWalkable, inRoom } from "./cabin-walk";
import { STARTER_HELM, STARTER_ROOM } from "../../content/ships";
import {
  CABIN_DOOR_HEIGHT, EMPTY_STYLE_ID, GRID, INTERIOR_FLOOR, OPPOSITE, OUTWARD, PLACEMENT_ID, SIDES, alongX, bodyBoxes, bodyCentre, bodyOutlines, cellsOf, corners, isHelmDesign,
  latticeEdges, onLattice, outlineBoxes, outlinesOverlap, planeOf, topSize, turnPoint, turnYaw, wallTurn, wallSpan,
  type InteriorPiece, type InteriorSpace, type Placement, type PlacedPort, type RoomDesign, type RoomStyle, type Side,
} from "./room-kit";

// The lighting moods (one choice for the whole ship) and the one every captain has live with the content types, which
// check the mood items against them.
export { FREE_MOOD, MOODS, type InteriorMood };
/** Each mood as players read it. */
export const MOOD_NAMES: Readonly<Record<InteriorMood, string>> = registerWords("lighting moods", "control", {
  WARM: "Warm", COOL: "Cool", DIM: "Dim", VIVID: "Vivid",
}, names => Object.values(names));
/** The accent colours a ship's tunable fittings may be set to (src/shared/fixtures.ts ACCENT_COLORS). */
export const ACCENTS = ACCENT_COLORS;
export type InteriorAccent = keyof typeof ACCENTS;
/** A ship's lighting: its mood and its accent. */
export interface InteriorLighting { mood: InteriorMood; accent: InteriorAccent }
/** A ship's lighting before its owner picks one: warm, in its family's own accent (the guide colour each was drawn with). */
export const DEFAULT_LIGHTING: Readonly<Record<Family, InteriorLighting>> = {
  FLEET: { mood: "WARM", accent: "TEAL" }, FRONTIER: { mood: "WARM", accent: "AMBER" },
};

/**
 * What a mood sets on a fitting: the colour it is tuned to (a lamp colour of the catalogue, or the ship's accent) and
 * the share of its lumens it runs at. Its face and its light take both together, so a fitting's face is always what its
 * light is.
 */
interface Setting { white: keyof typeof LAMP_COLORS | "ACCENT"; output: number }
/**
 * The fittings a mood sets (build/ship/interiors/build.ts names each glow's part `interior-<class>-<space>`): the
 * overheads (the downlights; the coves and light lines alongside them), and the accent fittings (the strips, the guide
 * lights). Every one is tunable (src/shared/fixtures.ts: PANEL_DOWNLIGHT, LIGHT_LINE, ACCENT_STRIP…) and is built in
 * its catalogue colour at its catalogue output, which WARM leaves as it is. The practical lamps (sconces, work lamps,
 * shaded lamps), screens and readouts keep their own colours and outputs in every mood: a lit lamp is a lamp.
 */
const MOOD_FITTINGS: Readonly<Record<InteriorMood, { overhead: Setting; coves: Setting; accent: Setting }>> = {
  // The fittings as the catalogue lists them: warm white overhead, the strips in the ship's accent.
  WARM: { overhead: { white: "warm", output: 1 }, coves: { white: "warm", output: 1 }, accent: { white: "ACCENT", output: 1 } },
  // The overheads tuned to cool white: a cream wall under them reads cooler.
  COOL: { overhead: { white: "cool", output: 1 }, coves: { white: "cool", output: 1 }, accent: { white: "ACCENT", output: 1 } },
  // A night setting: the overheads dimmed to a third and amber (a lamp's light ends where its strength falls to the cutoff, so a dimmer setting also shortens its reach), the practical lamps lit; the accent low.
  DIM: { overhead: { white: "amber", output: 0.35 }, coves: { white: "amber", output: 0.35 }, accent: { white: "ACCENT", output: 0.6 } },
  // The accent fittings at full, and the coves running the accent in place of their white.
  VIVID: { overhead: { white: "warm", output: 1 }, coves: { white: "ACCENT", output: 1 }, accent: { white: "ACCENT", output: 2.4 } },
};
/** A fitting class a mood sets. */
export type MoodFitting = "overhead" | "coves" | "accent";
/** The fitting class each part of an interior is, by the class its name carries; a class absent here no mood sets. */
const MOOD_CLASSES: Readonly<Record<string, MoodFitting>> = {
  lamps: "overhead", coves: "coves", guides: "accent", strips: "accent",
};
/** The fitting class of the interior's part `name`, or null for one no mood sets. */
export const moodFitting = (name: string): MoodFitting | null => MOOD_CLASSES[/^interior-([a-z]+)-/.exec(name)?.[1] ?? ""] ?? null;

/** sRGB `hex` as linear RGB. */
const linear = (hex: string): [number, number, number] =>
  [1, 3, 5].map(i => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number];

/**
 * The tint (linear RGB, the instance's first tint: engine/material.ts multiplies an untinted paint's colour by it, and
 * engine/lamp-record.ts its lights') that sets the interior's part `name`, built in `built` (sRGB hex: its catalogue
 * colour), to what `lighting`'s mood sets it to, or null for one the mood leaves as built. Face and light take it
 * together: a room's baked light is baked a fitting's light apart (build/bake/cabin.ts), and the light shown takes
 * each fitting's tint (`fittingTint`), so a mood changed relights the room at once.
 */
export function moodTint(name: string, built: string, lighting: InteriorLighting): [number, number, number] | null {
  return fittingTint(moodFitting(name), built, lighting);
}

/** `moodTint` for a fitting of class `fitting` (none: the mood leaves it as built). */
export function fittingTint(fitting: MoodFitting | null, built: string, { mood, accent }: InteriorLighting): [number, number, number] | null {
  if (!fitting) return null;
  const { white, output } = MOOD_FITTINGS[mood][fitting];
  const want = linear(white === "ACCENT" ? ACCENTS[accent] : LAMP_COLORS[white]), own = linear(built);
  const tint = want.map((w, k) => Math.min(60, (w * output) / Math.max(own[k]!, 1e-3))) as [number, number, number];
  return tint.every(t => Math.abs(t - 1) < 1e-4) ? null : tint;
}

export type { Placement, RoomStyle, StylePlacement } from "./room-kit";
export type QuarterTurn = 0 | 1 | 2 | 3;
export interface RoomPlacement { position: readonly [number, number]; rotation: QuarterTurn }
/** A room design the ship owns, placed in the cabin or kept in the library (`placement: null`). One of each design: the design id is the identity. */
export interface RoomInstance { design: string; placement: RoomPlacement | null }
/**
 * A ship's interior: the designs it owns and where they stand, its lighting, and everything placed in its rooms. A room
 * kept in the library keeps its placements, and they come back with it. Helm designs are ordinary rooms; the committed
 * interior has exactly one, at the origin, holding the helm.
 */
/** `music`: the collected track its jukebox plays to everyone aboard (shared/jukebox.ts); absent, the area's music. */
export interface ShipInterior { rooms: readonly RoomInstance[]; lighting: InteriorLighting; placements: readonly Placement[]; music?: MusicTrack }
/** What the plan applies: the rooms and the lighting; the placements stay the ship's own. */
export type InteriorDraft = Pick<ShipInterior, "rooms" | "lighting">;
/** One of each design, so the number of designs bounds the list. */
export const MAX_ROOM_INSTANCES = Object.keys(CONTENT.rooms).length;
export const INTERIOR_POSITION_BOUND = 256;
/** The most pieces one room holds, and the most a ship's placed rooms hold together (what one cabin's bake holds). */
export const PLACEMENT_CAPS = { room: 40, ship: 200 } as const;
/** Every placement a ship keeps, its library rooms' included. */
const MAX_PLACEMENTS = PLACEMENT_CAPS.room * MAX_ROOM_INSTANCES;
/** Station backboard top above the deck; the authored piece height remains the desk height. */
export const STATION_BACKBOARD_HEIGHT = 2.15;
/** The arcade cabinet every captain is given, standing in the starter helm's corner. */
export const STARTER_ARCADE = "DECOR_ROCK_CRACKER_CABINET";
/** The fixtures' placement ids: one each, moved but never removed. */
export const FIXTURE_IDS = { HELM: "helm", TRANSPORTER: "transporter" } as const;
/** A design's name as players read it. */
export function roomName(design: string): string { return CONTENT.rooms[design]?.name ?? design; }
/** The decor item `id` names, or null. */
export function decorItem(id: string): DecorItem | null { const item = CONTENT.items[id]; return item?.kind === "DECOR" ? item : null; }
/** A design's default style: the first, its look as built. */
export function defaultStyle(design: string): RoomStyle { return CONTENT.rooms[design]!.styles[0]!; }
const STYLE_NAMES = copyTable("room styles", "control", { EMPTY: "Empty" });

export const EMPTY_STYLE: RoomStyle = { id: EMPTY_STYLE_ID, name: STYLE_NAMES.EMPTY, placements: [] };
/** A design's styles as its doorway offers them: its own, the default first, then Empty. */
export function roomStyles(design: string): RoomStyle[] { const own = CONTENT.rooms[design]?.styles; return own ? [...own, EMPTY_STYLE] : []; }
/** The style `id` names in `design`, or undefined. */
export function roomStyle(design: string, id: string): RoomStyle | undefined { return id === EMPTY_STYLE_ID ? CONTENT.rooms[design] && EMPTY_STYLE : CONTENT.rooms[design]?.styles.find(style => style.id === id); }
/** A style's placements in `design`. */
export function stylePlacements(design: string, style: RoomStyle): Placement[] { return style.placements.map(p => ({ ...p, room: design })); }
/** The parts of the starter helm's default style the arcade cabinet stands in place of: the chart corner. */
const CHART_CORNER = "CHART_TABLE";
/**
 * A new captain's interior: the starting helm at the origin in its default style, its chart corner given to the arcade
 * cabinet, and the starting room owned in the library with its default style, ready to place.
 */
export function starterInterior(): ShipInterior {
  const helm = stylePlacements(STARTER_HELM, defaultStyle(STARTER_HELM));
  const corner = new Set(helm.filter(p => decorItem(p.item)?.recipe?.kind === CHART_CORNER).map(p => p.id));
  return {
    rooms: [{ design: STARTER_HELM, placement: { position: [0, 0], rotation: 0 } }, { design: STARTER_ROOM, placement: null }],
    lighting: { ...DEFAULT_LIGHTING[CONTENT.rooms[STARTER_HELM]!.family] },
    placements: [
      ...helm.filter(p => !corner.has(p.id) && !(p.on && corner.has(p.on))),
      { id: "arcade", item: STARTER_ARCADE, room: STARTER_HELM, at: [-2.9, 5.05], turn: 90 },
      ...stylePlacements(STARTER_ROOM, defaultStyle(STARTER_ROOM)),
    ],
  };
}

/** A placed decor item in the cabin: its placement and item, where its model's origin stands (the cabin frame) and its yaw. */
export interface PlacedDecor { placement: Placement; item: DecorItem; position: Vec3; yaw: number }
/** `sealedWindows`: its design's windows (by index) a neighbouring room's wall stands in front of, each closed by its deadlight. */
export interface InteriorModule { id: string; design: string; placement: RoomPlacement; definition: RoomDesign; ports: readonly PlacedPort[]; openPorts: readonly string[]; sealedWindows: readonly number[] }
export interface InteriorConnection { a: { roomId: string; port: string }; b: { roomId: string; port: string }; at: readonly [number, number]; width: number; normal: "X" | "Z" }
/**
 * `helm`: the design that holds the helm (else the first helm design placed), null for a draft with none. `spaces` and
 * `cabin.viewports` hold only the windows that look out (a sealed one is plain wall). `pieces`: the rooms' shell pieces.
 * `placed`: every placement in a placed room.
 */
export interface InteriorLayout { floor: number; helm: string | null; spaces: readonly InteriorSpace[]; cabin: CabinLayout; pieces: readonly (InteriorPiece & { space: string })[]; placed: readonly PlacedDecor[]; modules: readonly InteriorModule[]; connections: readonly InteriorConnection[] }
export const spacesOf = (layout: InteriorLayout): readonly InteriorSpace[] => layout.spaces;

/** Exact quarter turns avoid trigonometric drift at snapped seams. Positive turns match positive yaw. */
export function rotateDeck([x, z]: readonly [number, number], rotation: QuarterTurn): [number, number] {
  return rotation === 0 ? [x, z] : rotation === 1 ? [z, -x] : rotation === 2 ? [-x, -z] : [-z, x];
}
export function transformDeck(point: readonly [number, number], placement: RoomPlacement): [number, number] {
  const [x, z] = rotateDeck(point, placement.rotation); return [x + placement.position[0], z + placement.position[1]];
}
export function rotateSide(side: Side, rotation: QuarterTurn): Side {
  const [x, z] = rotateDeck(OUTWARD[side], rotation); return x === 1 ? "PORT" : x === -1 ? "STARBOARD" : z === 1 ? "FORE" : "AFT";
}
function transformBox(box: DeckRect, placement: RoomPlacement): DeckRect {
  const a = transformDeck([box[0], box[1]], placement), b = transformDeck([box[2], box[3]], placement);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}

function record(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value); }
function exact(value: Record<string, unknown>, keys: readonly string[], optional: readonly string[] = []): boolean {
  return keys.every(k => Object.hasOwn(value, k)) && Object.keys(value).every(k => keys.includes(k) || optional.includes(k));
}
const finite = (n: unknown, bound: number): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= bound;
/** Wire safety of one placement: shape, bounds, a known item and room. Where it may stand is the rules' (placementProblems). */
export function isPlacement(p: unknown, designs?: ReadonlySet<string>): p is Placement {
  return record(p) && exact(p, ["id", "item", "room", "at", "turn"], ["wall", "y", "on"])
    && typeof p.id === "string" && PLACEMENT_ID.test(p.id) && typeof p.item === "string" && decorItem(p.item) !== null
    && typeof p.room === "string" && Object.hasOwn(CONTENT.rooms, p.room) && (!designs || designs.has(p.room))
    && Array.isArray(p.at) && p.at.length === 2 && finite(p.at[0], 50) && finite(p.at[1], 50)
    && (p.wall === undefined || typeof p.wall === "string" && (SIDES as readonly string[]).includes(p.wall))
    && (p.y === undefined || finite(p.y, 10)) && (p.on === undefined || typeof p.on === "string" && PLACEMENT_ID.test(p.on))
    && Number.isInteger(p.turn) && (p.turn as number) >= 0 && (p.turn as number) < 360;
}
/** Wire safety only: shape, bounds, known designs and items, one of each design, distinct placement ids. Everything else is a blocker. */
function schemaProblem(value: unknown, draft = false): string | null {
  if (!record(value) || !(draft ? exact(value, ["rooms", "lighting"]) : exact(value, ["rooms", "lighting", "placements"], ["music"])) || !Array.isArray(value.rooms)
    || value.music !== undefined && (typeof value.music !== "string" || !Object.hasOwn(MUSIC_TRACKS, value.music))) return "Invalid interior data.";
  if (value.rooms.length > MAX_ROOM_INSTANCES) return `Room library is limited to ${MAX_ROOM_INSTANCES} rooms.`;
  if (!record(value.lighting) || !exact(value.lighting, ["mood", "accent"]) || !MOODS.includes(value.lighting.mood as InteriorMood) || typeof value.lighting.accent !== "string" || !Object.hasOwn(ACCENTS, value.lighting.accent)) return "Invalid interior lighting.";
  const designs = new Set<string>();
  for (const room of value.rooms) {
    if (!record(room) || !exact(room, ["design", "placement"]) || typeof room.design !== "string" || !Object.hasOwn(CONTENT.rooms, room.design)) return "Unknown room design.";
    if (designs.has(room.design)) return "Only one room of each design may be owned.";
    designs.add(room.design);
    if (room.placement === null) continue;
    const p = room.placement;
    if (!record(p) || !exact(p, ["position", "rotation"]) || !Array.isArray(p.position) || p.position.length !== 2 || [p.position[0], p.position[1]].some(n => !finite(n, INTERIOR_POSITION_BOUND)) || !Number.isInteger(p.rotation) || (p.rotation as number) < 0 || (p.rotation as number) > 3) return "Invalid or out-of-bounds room placement.";
  }
  if (draft) return null;
  if (!Array.isArray(value.placements) || value.placements.length > MAX_PLACEMENTS) return "Invalid placements.";
  const ids = new Set<string>();
  for (const p of value.placements) {
    if (!isPlacement(p, designs)) return "Invalid placement.";
    if (ids.has(p.id)) return "Two placements share an id.";
    ids.add(p.id);
  }
  return null;
}
/** Wire-safe interior shape; helm, capacity, overlap, connection and every placement rule are checked separately (interiorBlockers). */
export function isInterior(value: unknown): value is ShipInterior { return schemaProblem(value) === null; }
/** Wire-safe plan draft: rooms and lighting. */
export function isInteriorDraft(value: unknown): value is InteriorDraft { return schemaProblem(value, true) === null; }

const layouts = new Map<string, InteriorLayout>();
const EPS = 1e-7;
type Active = RoomInstance & { placement: RoomPlacement };
const isHelmId = (design: string): boolean => CONTENT.rooms[design]!.role === "HELM";
/** The placed rooms, helm designs first, then by design id: a fixed order whatever order the list was written in. */
function placedRooms(interior: Pick<ShipInterior, "rooms">): Active[] {
  return interior.rooms.filter((r): r is Active => r.placement !== null)
    .sort((a, b) => Number(isHelmId(b.design)) - Number(isHelmId(a.design)) || a.design.localeCompare(b.design));
}
/** The fixture of `role` among the placements, or undefined. */
export function fixtureOf(interior: Pick<ShipInterior, "placements">, role: "HELM" | "TRANSPORTER"): Placement | undefined {
  return interior.placements.find(p => decorItem(p.item)?.role === role);
}
/** The placements of `role` (an arcade cabinet, a pet…) in placed rooms. */
export function placementsWithRole(interior: ShipInterior, role: DecorRole): readonly Placement[] {
  return interiorLayout(interior).placed.filter(each => each.item.role === role).map(each => each.placement);
}
/** Stacking within reason: how many pieces may stand one on another over a deck piece's top, a shelf or the deck. */
export const STACK_DEPTH = 3;
/**
 * The top a piece offers others to stand on, over its own origin: an authored one (a table's, a shelf's), else a
 * SURFACE piece's own (books on books: its footprint, at its height).
 */
export function standTop(item: DecorItem): { height: number; size: readonly [number, number] } | null {
  if (item.top) return { height: item.top.height, size: topSize(item) };
  return item.mount === "SURFACE" ? { height: item.height, size: item.footprint } : null;
}
/**
 * Where the top a piece offers lies in its own frame (front +z, about its model's origin) when it stands turned `turn`:
 * its centre, size and height. A deck piece's is centred on its body, a wall shelf's runs out from its wall, a piece
 * on a top's is its own footprint. Null for a piece with none.
 */
export function topRect(item: DecorItem, turn: number): { centre: [number, number]; size: readonly [number, number]; height: number } | null {
  const top = standTop(item);
  if (!top) return null;
  const centre = item.mount === "WALL" ? [0, top.size[1] / 2] as [number, number] : item.mount === "SURFACE" ? [0, 0] as [number, number] : turnPoint(bodyCentre(item, [0, 0], turn), -turn);
  return { centre, size: top.size, height: top.height };
}
/** A piece and everything standing on it, however high, by id. */
export function stackOf(placements: readonly Placement[], id: string): Set<string> {
  const ids = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of placements) if (p.on !== undefined && ids.has(p.on) && !ids.has(p.id)) { ids.add(p.id); grew = true; }
  }
  return ids;
}
/**
 * Room-local: where a placement's model origin stands over the deck, m (a WALL item's centre, a CEILING item's ceiling,
 * a SURFACE item's parent's top, or the deck when it stands on none). `find`: a placement by id.
 */
function heightOf(p: Placement, item: DecorItem, design: RoomDesign, find: (id: string) => Placement | undefined, depth = 0): number {
  if (item.mount === "WALL") return p.y ?? 0;
  if (item.mount === "CEILING") return design.ceiling;
  if (item.mount !== "SURFACE" || p.on === undefined || depth > STACK_DEPTH) return 0;
  const parent = find(p.on), host = parent && decorItem(parent.item), top = host && standTop(host);
  return parent && host && top ? heightOf(parent, host, design, find, depth + 1) + top.height : 0;
}
/**
 * Where `placement` stands in the cabin of `interior`: its model's origin (the deck under a FLOOR item's footprint centre,
 * a SURFACE item's point on its parent's top, a WALL item's centre on its wall, a CEILING item's footprint centre on the
 * ceiling) and its yaw (radians, its front +z turned). Null when its room is not placed. Judges any placement, placed or not.
 */
export function placementWorld(interior: ShipInterior, placement: Placement): { position: Vec3; yaw: number } | null {
  const room = interior.rooms.find(r => r.design === placement.room)?.placement, item = decorItem(placement.item), design = CONTENT.rooms[placement.room];
  if (!room || !item || !design) return null;
  const [x, z] = transformDeck(placement.at, room);
  const y = heightOf(placement, item, design, id => interior.placements.find(p => p.id === id));
  return { position: [x, INTERIOR_FLOOR + y, z], yaw: turnYaw(placement.turn) + room.rotation * Math.PI / 2 };
}
/** A room's wall, m: it stands outside the room's box, so joined rooms' boxes are two walls apart. */
const ROOM_WALL = 0.1;
/**
 * What a window looks out over, m: this far out from its wall, and this far past either end of it. Another placed room's
 * wall in there would fill the glass, so the window is sealed to plain wall (its deadlight, interiorPartsOf).
 */
const WINDOW_VIEW = { depth: 2.5, side: 0.5 } as const;
/** The deck a window of the room on `box` looks out over (WINDOW_VIEW), both in the cabin's frame. */
function windowView(box: DeckRect, w: { side: Side; from: number; to: number }): DeckRect {
  const plane = planeOf({ box }, w.side), [nx, nz] = OUTWARD[w.side], out = plane + (nx + nz) * WINDOW_VIEW.depth;
  const [a, b] = [Math.min(plane, out), Math.max(plane, out)], lo = w.from - WINDOW_VIEW.side, hi = w.to + WINDOW_VIEW.side;
  return nx ? [a, lo, b, hi] : [lo, a, hi, b];
}
/**
 * Bounded, structural geometry cache keyed by the placed rooms and their placements. Lighting, unplaced rooms and list
 * order cannot invalidate collision. Builds for any schema-valid interior: no helm (the cabin's pad and console fall
 * back to the origin), several helms, overlaps, loose rooms and over-capacity all lay out; only a schema problem throws.
 */
export function interiorLayout(interior: ShipInterior): InteriorLayout {
  const problem = schemaProblem(interior); if (problem) throw new Error(problem);
  const active = placedRooms(interior), placedIds = new Set(active.map(r => r.design));
  const inPlaced = interior.placements.filter(p => placedIds.has(p.room)).sort((a, b) => a.id.localeCompare(b.id));
  const key = JSON.stringify([active.map(r => [r.design, r.placement.position, r.placement.rotation]), inPlaced.map(p => [p.id, p.item, p.room, p.at, p.wall, p.y, p.on, p.turn])]);
  const cached = layouts.get(key); if (cached) return cached;
  const modules: InteriorModule[] = active.map(r => {
    const definition = CONTENT.rooms[r.design]!, placement: RoomPlacement = { position: [...r.placement.position] as [number, number], rotation: r.placement.rotation };
    return { id: r.design, design: r.design, placement, definition, ports: definition.ports.map(p => ({ ...p, at: transformDeck(p.at, placement), side: rotateSide(p.side, placement.rotation), roomId: r.design })), openPorts: [], sealedWindows: [] };
  });
  const connections: InteriorConnection[] = [];
  for (let i = 0; i < modules.length; i++) for (let j = i + 1; j < modules.length; j++) for (const a of modules[i]!.ports) for (const b of modules[j]!.ports) {
    if (a.side !== OPPOSITE[b.side] || Math.abs(a.at[0] - b.at[0]) > EPS || Math.abs(a.at[1] - b.at[1]) > EPS) continue;
    connections.push({ a: { roomId: a.roomId, port: a.id }, b: { roomId: b.roomId, port: b.id }, at: a.at, width: Math.min(a.width, b.width), normal: OUTWARD[a.side][0] ? "X" : "Z" });
    (modules[i]!.openPorts as string[]).push(a.id); (modules[j]!.openPorts as string[]).push(b.id);
  }
  const byModule = new Map(modules.map(m => [m.id, m])), boxes = new Map(modules.map(m => [m.id, transformBox(m.definition.box, m.placement)]));
  const spaces: InteriorSpace[] = [], pieces: (InteriorPiece & { space: string })[] = [], physicalRooms: CabinRoom[] = [], internalDoors: CabinDoor[] = [];
  const furniture: CabinFurniture[] = [], placed: PlacedDecor[] = [];
  for (const m of modules) {
    const d = m.definition, p = m.placement, box = boxes.get(m.id)!;
    const windows = d.windows.map(w => {
      const along = (u: number) => transformDeck(OUTWARD[w.side][0] ? [planeOf(d, w.side), u] : [u, planeOf(d, w.side)], p);
      const side = rotateSide(w.side, p.rotation), a = along(w.from), b = along(w.to), component = OUTWARD[side][0] ? 1 : 0;
      return { ...w, side, from: Math.min(a[component]!, b[component]!), to: Math.max(a[component]!, b[component]!) };
    });
    const sealed = windows.flatMap((w, k) => [...boxes].some(([id, [x0, z0, x1, z1]]) => id !== m.id
      && overlap(windowView(box, w), [x0 - ROOM_WALL, z0 - ROOM_WALL, x1 + ROOM_WALL, z1 + ROOM_WALL])) ? [k] : []);
    (m.sealedWindows as number[]).push(...sealed);
    spaces.push({ id: m.id, name: d.name, box, ceiling: d.ceiling, windows: windows.filter((_, k) => !sealed.includes(k)), ...(d.bowRadius ? { bowRadius: d.bowRadius } : {}), ...(d.chamfer ? { chamfer: d.chamfer } : {}), ...(d.glass ? { glass: true } : {}) });
    for (const piece of d.pieces) {
      const shell = { ...piece, box: transformBox(piece.box, p), face: rotateSide(piece.face, p.rotation) };
      pieces.push({ ...shell, space: m.id });
      const { shows: _, ...body } = shell;
      furniture.push(body);
    }
    for (const room of d.cabin.rooms) physicalRooms.push({ ...room, id: m.id, box: transformBox(room.box, p) });
    for (const door of d.cabin.doors) internalDoors.push({ ...door, at: transformDeck(door.at, p), normal: p.rotation % 2 ? (door.normal === "X" ? "Z" : "X") : door.normal });
  }
  for (const placement of inPlaced) {
    const m = byModule.get(placement.room)!, item = decorItem(placement.item)!, world = placementWorld(interior, placement)!;
    placed.push({ placement, item, position: world.position, yaw: world.yaw });
    if (item.mount !== "FLOOR" || !item.blocks) continue;
    // What a walker bumps: each body by its own outline, as it is turned and shaped.
    const outlines = bodyOutlines(item, placement.at, placement.turn);
    bodyBoxes(item, placement.at, placement.turn).forEach((body, k) => {
      for (const box of outlineBoxes(outlines[k]!))
        furniture.push({ kind: body.kind, box: transformBox(box, m.placement), height: body.height, ...(body.face ? { face: rotateSide(body.face, m.placement.rotation) } : {}),
          placement: placement.id, ...(item.role ? { role: item.role } : {}) });
    });
  }
  const helmAt = inPlaced.find(p => decorItem(p.item)?.role === "HELM"), padAt = inPlaced.find(p => decorItem(p.item)?.role === "TRANSPORTER");
  const helmItem = helmAt ? decorItem(helmAt.item)!.helm : undefined;
  const helmModule = helmAt ? byModule.get(helmAt.room)! : modules.find(m => isHelmDesign(m.definition));
  const stand = helmAt && helmItem ? transformDeck((([x, z]) => [helmAt.at[0] + x, helmAt.at[1] + z] as const)(turnPoint(helmItem.stand, helmAt.turn)), helmModule!.placement) : null;
  const pad = padAt ? transformDeck(padAt.at, byModule.get(padAt.room)!.placement) : null;
  const cabin: CabinLayout = {
    floor: INTERIOR_FLOOR, pad: pad ? [pad[0], INTERIOR_FLOOR, pad[1]] : [0, INTERIOR_FLOOR, 0],
    padYaw: padAt ? turnYaw(padAt.turn) + byModule.get(padAt.room)!.placement.rotation * Math.PI / 2 : 0,
    helm: stand ? [stand[0], INTERIOR_FLOOR, stand[1]] : [0, INTERIOR_FLOOR, 0], helmReach: helmItem?.reach ?? REACH.helm.metres, rooms: physicalRooms,
    doors: [...internalDoors, ...connections.map(({ at, width, normal }) => ({ at, width, normal }))],
    viewports: modules.flatMap(m => m.definition.cabin.viewports.flatMap((w, k): CabinViewport[] => { if (m.sealedWindows.includes(k)) return []; const a = transformDeck(OUTWARD[w.side][0] ? [w.at, w.from] : [w.from, w.at], m.placement), b = transformDeck(OUTWARD[w.side][0] ? [w.at, w.to] : [w.to, w.at], m.placement), side = rotateSide(w.side, m.placement.rotation), axis = OUTWARD[side][0] ? 1 : 0; return [{ ...w, side, at: a[axis ? 0 : 1]!, from: Math.min(a[axis]!, b[axis]!), to: Math.max(a[axis]!, b[axis]!) }]; })),
    furniture,
  };
  const result: InteriorLayout = { floor: INTERIOR_FLOOR, helm: helmModule?.id ?? null, spaces, cabin, pieces, placed, modules, connections };
  if (layouts.size >= 256) layouts.delete(layouts.keys().next().value!);
  layouts.set(key, result); return result;
}
/** The modules a walk from the helm's room reaches through joined doorways (an editor's loose rooms are left out); empty when there is no helm. */
export function connectedToHelm(layout: InteriorLayout): Set<string> {
  const reached = new Set<string>(layout.helm === null ? [] : [layout.helm]);
  let changed = true; while (changed) { changed = false; for (const c of layout.connections) if (reached.has(c.a.roomId) !== reached.has(c.b.roomId)) { reached.add(c.a.roomId); reached.add(c.b.roomId); changed = true; } }
  return reached;
}

/**
 * A doorway of the placed rooms, in the cabin's deck frame: `room`'s doorway `port`, where it opens and the way it faces
 * out. `joined`: the room it leads into, the one farther from the helm's room (null: an open doorway, its wall sealed).
 */
export interface Doorway { room: string; port: string; at: readonly [number, number]; side: Side; width: number; joined: string | null }
/** Every doorway of the placed rooms: each open one, and each joined pair once, from the side nearer the helm. */
export function cabinDoorways(interior: ShipInterior): Doorway[] {
  const layout = interiorLayout(interior), depth = new Map<string, number>(layout.helm === null ? [] : [[layout.helm, 0]]);
  for (let changed = true; changed;) {
    changed = false;
    for (const c of layout.connections) for (const [from, to] of [[c.a.roomId, c.b.roomId], [c.b.roomId, c.a.roomId]] as const)
      if (depth.has(from) && !depth.has(to)) { depth.set(to, depth.get(from)! + 1); changed = true; }
  }
  const result: Doorway[] = [];
  for (const m of layout.modules) for (const p of m.ports) {
    if (!m.openPorts.includes(p.id)) { result.push({ room: m.id, port: p.id, at: p.at, side: p.side, width: p.width, joined: null }); continue; }
    const c = layout.connections.find(c => c.a.roomId === m.id && c.a.port === p.id || c.b.roomId === m.id && c.b.port === p.id)!;
    const other = c.a.roomId === m.id ? c.b.roomId : c.a.roomId;
    if ((depth.get(other) ?? Infinity) > (depth.get(m.id) ?? Infinity) || !depth.has(m.id) && !depth.has(other) && m.id < other)
      result.push({ room: m.id, port: p.id, at: p.at, side: p.side, width: p.width, joined: other });
  }
  return result;
}

// ---- the grid ---------------------------------------------------------------------------------------------------------

/** The grids: deck and ceiling pieces by whole cells; along a wall by quarters; a wall piece's height and a piece on a top by 5 cm. */
export const GRIDS = { cell: GRID, wall: 0.25, fine: 0.05 } as const;
const roundTo = (n: number, step: number): number => Math.round(Math.round(n / step) * step * 1e4) / 1e4;
/** The turn a FLOOR, CEILING or SURFACE item may take: whole multiples of 15°. */
const TURN_STEP = 15;
/** The wall a room-local point is nearest. */
function nearestWall(design: RoomDesign, [x, z]: readonly [number, number]): Side {
  return SIDES.reduce((a, b) => Math.abs((alongX(b) ? z : x) - planeOf(design, b)) < Math.abs((alongX(a) ? z : x) - planeOf(design, a)) ? b : a);
}
/**
 * `placement` laid on its room's grid, the nearest grid point to where it was dropped: a deck or ceiling piece's cells
 * flush to either wall or centred, a wall piece on the nearest wall, facing in, a piece on a top by 5 cm off its parent.
 * Pure: the editor snaps each drag with it; the server takes only placements already on the grid.
 */
export function snapPlacement(interior: ShipInterior, placement: Placement): Placement {
  const item = decorItem(placement.item), design = CONTENT.rooms[placement.room];
  if (!item || !design) return placement;
  const turn = ((roundTo(placement.turn, TURN_STEP) % 360) + 360) % 360;
  if (item.mount === "WALL") {
    const wall = placement.wall ?? nearestWall(design, placement.at), x = alongX(wall), w = item.footprint[0];
    const [lo, hi] = x ? [design.box[0], design.box[2]] : [design.box[1], design.box[3]];
    const along = within(latticeEdges((x ? placement.at[0] : placement.at[1]) - w / 2, w, lo, hi, GRIDS.wall), w, lo, hi) + w / 2, plane = planeOf(design, wall);
    const { on: _, ...rest } = placement;
    const [u, v] = [along, plane].map(n => Math.round(n * 1e4) / 1e4) as [number, number];
    return { ...rest, wall, at: x ? [u, v] : [v, u], y: roundTo(placement.y ?? 1.5, GRIDS.fine), turn: wallTurn(wall) };
  }
  const { wall: _, y: __, ...rest } = placement;
  if (item.mount === "SURFACE") {
    const parent = interior.placements.find(p => p.id === placement.on);
    // On the deck, or on a top that is gone: the room's own fine grid.
    if (!parent) return { ...rest, turn, at: [roundTo(placement.at[0], GRIDS.fine), roundTo(placement.at[1], GRIDS.fine)] };
    return { ...rest, turn, at: [roundTo(placement.at[0] - parent.at[0], GRIDS.fine) + parent.at[0], roundTo(placement.at[1] - parent.at[1], GRIDS.fine) + parent.at[1]].map(n => Math.round(n * 1e4) / 1e4) as [number, number] };
  }
  const { on: ___, ...flat } = rest, [x0, z0, x1, z1] = design.box, [cx0, cz0, cx1, cz1] = cellsOf(item, placement.at, turn), ex = cx1 - cx0, ez = cz1 - cz0;
  return { ...flat, turn, at: [within(latticeEdges(cx0, ex, x0, x1, GRIDS.cell), ex, x0, x1) + ex / 2, within(latticeEdges(cz0, ez, z0, z1, GRIDS.cell), ez, z0, z1) + ez / 2].map(n => Math.round(n * 1e4) / 1e4) as [number, number] };
}
/** The nearest of `edges` (nearest first) that keeps a span `size` long inside `lo`–`hi`, else the nearest. */
function within(edges: readonly number[], size: number, lo: number, hi: number): number {
  return edges.find(edge => edge >= lo - 1e-6 && edge + size <= hi + 1e-6) ?? edges[0]!;
}
/** Whether a placement is on its room's grid (snapPlacement would leave it where it is). */
function onGrid(placement: Placement, item: DecorItem, design: RoomDesign, parent: Placement | undefined): boolean {
  const [x0, z0, x1, z1] = design.box, fine = (n: number) => Math.abs(n / GRIDS.fine - Math.round(n / GRIDS.fine)) < 1e-4;
  if (item.mount === "WALL") {
    if (!placement.wall || placement.turn !== wallTurn(placement.wall) || placement.y === undefined || !fine(placement.y) || placement.on !== undefined) return false;
    const x = alongX(placement.wall), w = item.footprint[0], along = x ? placement.at[0] : placement.at[1], across = x ? placement.at[1] : placement.at[0];
    return Math.abs(across - planeOf(design, placement.wall)) < 1e-4 && onLattice(along - w / 2, w, x ? x0 : z0, x ? x1 : z1, GRIDS.wall);
  }
  if (placement.wall !== undefined || placement.y !== undefined || placement.turn % TURN_STEP) return false;
  // On a top, by 5 cm off its parent; on the deck, by 5 cm off the room's origin.
  if (item.mount === "SURFACE") return parent ? fine(placement.at[0] - parent.at[0]) && fine(placement.at[1] - parent.at[1]) : fine(placement.at[0]) && fine(placement.at[1]);
  if (placement.on !== undefined) return false;
  const [cx0, cz0, cx1, cz1] = cellsOf(item, placement.at, placement.turn);
  return onLattice(cx0, cx1 - cx0, x0, x1, GRIDS.cell) && onLattice(cz0, cz1 - cz0, z0, z1, GRIDS.cell);
}

// ---- the rules --------------------------------------------------------------------------------------------------------

/** Everything that stops an interior committing or a piece standing where it is, each a distinct code. */
export const BLOCKER_CODES = [
  "HELM_MISSING", "HELM_EXTRA", "HELM_MOVED", "OVER_CAPACITY", "OVERLAP", "DOORWAY_SHARED", "DOORWAY_OBSTRUCTED", "NOT_CONNECTED",
  "NOT_UNLOCKED", "DUPLICATE_ID", "ROOM_NOT_PLACED", "OFF_GRID", "OUT_OF_ROOM", "OFF_WALL", "NOT_AT_WINDOW", "NO_SURFACE",
  "HELM_PLACE", "FIXTURE", "PAD_BLOCKED", "UNREACHABLE", "HELM_UNREACHABLE", "ROOM_FULL", "SHIP_FULL", "PET_TWICE", "NO_FLOOR", "NOT_BACKED",
] as const;
export type BlockerCode = (typeof BLOCKER_CODES)[number];
/** The reasons the editor lists, and the refusals a piece placed, moved or removed shows, one for each code. */
const BLOCKERS = copyTable("interior blockers", "feedback", {
  HELM_MISSING: "Place a helm",
  HELM_EXTRA: template((rooms: string) => `Only one helm: remove the ${rooms}`, ["Bridge"], ["Bridge or Cockpit"]),
  HELM_MOVED: template((room: string) => `The ${room} can't be moved`, ["Bridge"]),
  OVER_CAPACITY: template((rooms: number, capacity: number) => `Too many rooms (${rooms}/${capacity})`, [5, 4]),
  OVERLAP: template((a: string, b: string) => `The ${a} overlaps the ${b}`, ["Galley", "Cabin"]),
  DOORWAY_SHARED: template((room: string) => `Two rooms share a doorway of the ${room}`, ["Galley"]),
  DOORWAY_OBSTRUCTED: template((room: string) => `Furniture blocks a doorway in the ${room}`, ["Galley"]),
  NOT_CONNECTED: template((room: string) => `The ${room} isn't connected to the helm`, ["Galley"]),
  NOT_UNLOCKED: "You don't own that piece",
  DUPLICATE_ID: "That piece is already placed",
  ROOM_NOT_PLACED: "Place that room in the cabin first",
  OFF_GRID: "Line it up with the grid",
  OUT_OF_ROOM: template((room: string) => `It doesn't fit in the ${room}`, ["Galley"]),
  OFF_WALL: "Hang it on clear wall, off windows and doorways",
  NOT_AT_WINDOW: "It hangs at a window",
  NO_SURFACE: "It needs a clear top to stand on",
  HELM_PLACE: "The helm stands in a helm room, facing forward",
  FIXTURE: "The helm and the transporter can be moved, never removed",
  PAD_BLOCKED: "Keep the transporter pad clear",
  UNREACHABLE: template((room: string) => `The ${room} can't be walked to from the transporter`, ["Galley"]),
  HELM_UNREACHABLE: "The helm can't be walked to from the transporter",
  ROOM_FULL: template((room: string, cap: number) => `The ${room} holds ${cap} pieces at most`, ["Galley", 40]),
  SHIP_FULL: template((cap: number) => `The cabin holds ${cap} pieces at most`, [200]),
  PET_TWICE: template((name: string) => `${name} is already aboard`, ["Biscuit"]),
  NO_FLOOR: "It needs clear deck",
  NOT_BACKED: "Stand it with its back to clear wall, off windows and doorways",
});
/** A piece's refusal whose own words name something the server's reason doesn't carry. */
const { PIECE_REFUSED } = copyTable("interior piece refusal", "feedback", { PIECE_REFUSED: "It can't stand there" });
/**
 * One reason an interior cannot be applied or a piece cannot stand: a code, the words the editor lists, the design ids
 * it points at (empty when it concerns the whole interior) and the placements it points at.
 */
export interface InteriorBlocker { code: BlockerCode; message: Said<"feedback">; rooms: readonly string[]; placements: readonly string[] }
export type PlacementProblem = InteriorBlocker;
const blocker = (code: BlockerCode, message: Said<"feedback">, rooms: readonly string[] = [], placements: readonly string[] = []): InteriorBlocker => ({ code, message, rooms, placements });
export const blockerMessage = (code: "NOT_UNLOCKED" | "DUPLICATE_ID" | "ROOM_NOT_PLACED" | "FIXTURE" | "OFF_GRID"): Said<"feedback"> => BLOCKERS[code];
/**
 * The words for a piece's refusal (`command_result.reason` of interior_place, _move, _remove: its blocker code), or
 * null for a reason that is no blocker (DESTROYED, IN_COMBAT, NOT_ABOARD: refusals.ts says those). A code whose words
 * name something reads generically here; the editor shows its own guess's full words.
 */
export function blockerText(reason: string): Said<"feedback"> | null {
  if (!(BLOCKER_CODES as readonly string[]).includes(reason)) return null;
  const entry = BLOCKERS[reason as BlockerCode];
  return typeof entry === "string" ? entry as Said<"feedback"> : PIECE_REFUSED;
}

function overlap(a: DeckRect, b: DeckRect): boolean { return Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > EPS && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > EPS; }
type Outline = [number, number][];
const itemName = (item: DecorItem): string => item.pet ? item.pet.name : item.name;
/** A placement's room-local geometry, once. */
interface Shape { p: Placement; item: DecorItem; design: RoomDesign; bodies: Outline[] }
function shapeOf(p: Placement): Shape | null {
  const item = decorItem(p.item), design = CONTENT.rooms[p.room];
  if (!item || !design) return null;
  const bodies = item.mount === "FLOOR" ? bodyOutlines(item, p.at, p.turn) : item.mount === "WALL" ? [] : [corners(p.at, item.footprint, p.turn)];
  return { p, item, design, bodies };
}
/**
 * Whether two pieces of one room stand in each other on the deck, by their solid parts. A captain may set them so; a
 * style furnishing a room keeps its own pieces out of what stays (ship-refit.ts styleOutcome).
 */
export function standInEachOther(a: Placement, b: Placement): boolean {
  const one = shapeOf(a), two = shapeOf(b);
  return !!one && !!two && a.room === b.room && one.item.mount === "FLOOR" && two.item.mount === "FLOOR" && one.item.blocks && two.item.blocks
    && one.bodies.some(o => two.bodies.some(q => outlinesOverlap(o, q)));
}
const roomOf = (design: RoomDesign): CabinRoom => design.cabin.rooms[0]!;
const insideRoom = (design: RoomDesign, outline: Outline): boolean => outline.every(([x, z]) => inRoom(roomOf(design), x, z, -1e-3));
function insideConvex(poly: Outline, x: number, z: number): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i]!, [bx, bz] = poly[(i + 1) % poly.length]!, c = (bx - ax) * (z - az) - (bz - az) * (x - ax);
    if (Math.abs(c) < 1e-6) continue;
    if (sign === 0) sign = Math.sign(c); else if (Math.sign(c) !== sign) return false;
  }
  return true;
}
/** A parent's top, room-local (topRect: a deck piece's centred on its body, a wall shelf's running out from its wall, a SURFACE piece's own footprint). */
function topOutline(parent: Shape): Outline {
  const { item, p } = parent, top = topRect(item, p.turn)!, [dx, dz] = turnPoint(top.centre, p.turn);
  return corners([p.at[0] + dx, p.at[1] + dz], top.size, p.turn);
}
/** A WALL piece's span on its wall: along from–to and its height from–to over the deck. */
function wallRect(s: Shape): [number, number, number, number] {
  const along = alongX(s.p.wall!) ? s.p.at[0] : s.p.at[1], w = s.item.footprint[0] / 2, h = s.item.height / 2, y = s.p.y ?? 0;
  return [along - w, y - h, along + w, y + h];
}
/**
 * Whether a deck piece stands with its back to clear wall, as one carrying shelves or a board over its top must
 * (`backed`), so they hang on the wall rather than float: square to the wall, its footprint's back edge on it, along
 * the wall's own span and off its windows (a sealed one's too, as a wall piece keeps off them) and doorways.
 */
function backedToWall({ p, item, design }: Shape): boolean {
  const wall = SIDES.find(side => wallTurn(side) === p.turn);
  if (!wall) return false;
  const x = alongX(wall), [bx, bz] = turnPoint([0, -item.footprint[1] / 2], p.turn), along = x ? p.at[0] : p.at[1];
  const a = along - item.footprint[0] / 2, b = along + item.footprint[0] / 2, [from, to] = wallSpan(design, wall);
  if (Math.abs((x ? p.at[1] + bz : p.at[0] + bx) - planeOf(design, wall)) > 1e-4 || a < from - 1e-4 || b > to + 1e-4) return false;
  const spans = [
    ...design.windows.filter(w => w.side === wall).map(w => [w.from, w.to] as const),
    ...design.ports.filter(port => port.side === wall).map(port => { const u = x ? port.at[0] : port.at[1]; return [u - port.width / 2, u + port.width / 2] as const; }),
  ];
  return !spans.some(([lo, hi]) => lo < b - 1e-4 && hi > a + 1e-4);
}
const outlineWorld = (outline: Outline, placement: RoomPlacement): Outline => outline.map(point => transformDeck(point, placement));

const DOORWAY = { gap: 1, depth: 0.75 } as const;
/** What of a convex outline lies within a deck rectangle (cut edge by edge); nothing where they are apart. */
function clipped(outline: Outline, [x0, z0, x1, z1]: DeckRect): Outline {
  let points = outline;
  for (const [axis, bound, keep] of [[0, x0, 1], [0, x1, -1], [1, z0, 1], [1, z1, -1]] as const) {
    const next: Outline = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i]!, b = points[(i + 1) % points.length]!, inA = (a[axis] - bound) * keep >= 0, inB = (b[axis] - bound) * keep >= 0;
      if (inA) next.push(a);
      if (inA !== inB) { const t = (bound - a[axis]) / (b[axis] - a[axis]); next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    points = next;
  }
  return points;
}

/**
 * Every rule the placements break, in a fixed order: each piece where it stands (on its grid, in its room, clear of its
 * neighbours, on clear wall, at a window that looks out, or on a clear top), the fixtures (one helm, in a helm room facing forward; one transporter with
 * clear deck round it), one of each pet, the caps, and in the placed cabin the doorways' lanes and a walk from the
 * transporter to every room and the helm. Pure: the editor's ghost, the server's word.
 */
export function placementProblems(interior: ShipInterior): InteriorBlocker[] {
  const out: InteriorBlocker[] = [], shapes = new Map<string, Shape>();
  for (const p of interior.placements) { const s = shapeOf(p); if (s) shapes.set(p.id, s); }
  const placedDesigns = new Set(interior.rooms.filter(r => r.placement).map(r => r.design));
  const layout = interiorLayout(interior), modules = new Map(layout.modules.map(m => [m.id, m]));
  const byRoom = new Map<string, Shape[]>();
  for (const s of shapes.values()) byRoom.set(s.p.room, [...byRoom.get(s.p.room) ?? [], s]);
  for (const s of shapes.values()) {
    const { p, item, design } = s, parent = p.on === undefined ? undefined : shapes.get(p.on);
    const one = (code: BlockerCode, message: Said<"feedback">) => out.push(blocker(code, message, [p.room], [p.id]));
    if (!onGrid(p, item, design, parent?.p)) { one("OFF_GRID", BLOCKERS.OFF_GRID); continue; }
    if (item.mount === "FLOOR" || item.mount === "CEILING") {
      if (!s.bodies.every(o => insideRoom(design, o)) || item.mount === "CEILING" && item.height >= design.ceiling - 1.9) one("OUT_OF_ROOM", say(BLOCKERS, "OUT_OF_ROOM", design.name));
      else if (item.backed && !backedToWall(s)) one("NOT_BACKED", BLOCKERS.NOT_BACKED);
    } else if (item.mount === "WALL") {
      const wall = p.wall!, [from, to] = wallSpan(design, wall), [a, y0, b, y1] = wallRect(s);
      // A window piece (curtains) hangs at a window that looks out; anything else keeps off every window's frame, a sealed one's too.
      const sealed = modules.get(p.room)?.sealedWindows ?? [], onWall = design.windows.flatMap((w, k) => w.side === wall ? [{ ...w, k }] : []);
      const windows = item.window ? onWall.filter(w => !sealed.includes(w.k)) : onWall, ports = design.ports.filter(port => port.side === wall);
      const portSpans = ports.map(port => { const u = alongX(wall) ? port.at[0] : port.at[1]; return [u - port.width / 2, u + port.width / 2] as const; });
      if (a < from - 1e-4 || b > to + 1e-4 || y0 < 0.05 - 1e-4 || y1 > design.ceiling - 0.05 + 1e-4 || portSpans.some(([lo, hi]) => lo < b && hi > a && y0 < CABIN_DOOR_HEIGHT)) one("OFF_WALL", BLOCKERS.OFF_WALL);
      else if (item.window ? !windows.some(w => w.from <= a + 1e-4 && w.to >= b - 1e-4) : windows.some(w => w.from < b && w.to > a && w.sill < y1 && w.head > y0))
        one(item.window ? "NOT_AT_WINDOW" : "OFF_WALL", item.window ? BLOCKERS.NOT_AT_WINDOW : BLOCKERS.OFF_WALL);
    } else if (p.on === undefined) {
      // A piece that stands on things may stand on the deck too, in its room.
      if (!insideRoom(design, s.bodies[0]!)) one("OUT_OF_ROOM", say(BLOCKERS, "OUT_OF_ROOM", design.name));
    } else {
      // On a top it fits within: a deck piece's or a shelf's, or another piece's own, a few pieces high and under the ceiling.
      const top = parent && parent.p.room === p.room && standTop(parent.item) ? topOutline(parent) : null;
      let below = 0;
      for (let host = parent; host?.item.mount === "SURFACE" && below < STACK_DEPTH; host = host.p.on === undefined ? undefined : shapes.get(host.p.on)) below++;
      const reach = heightOf(p, item, design, id => shapes.get(id)?.p) + item.height;
      if (!top || below >= STACK_DEPTH || reach > design.ceiling - 0.05 || !s.bodies[0]!.every(([x, z]) => insideConvex(top, x, z))) one("NO_SURFACE", BLOCKERS.NO_SURFACE);
    }
  }

  for (const [room, list] of byRoom) {
    const pad = list.find(s => s.item.role === "TRANSPORTER"), clear = pad && corners(pad.p.at, pad.item.footprint, pad.p.turn);
    if (!pad || !clear) continue;
    for (const other of list)
      if (other !== pad && (other.item.mount === "FLOOR" || other.item.mount === "SURFACE" && other.p.on === undefined) && other.bodies.some(o => outlinesOverlap(o, clear)))
        out.push(blocker("PAD_BLOCKED", BLOCKERS.PAD_BLOCKED, [room], [other.p.id, pad.p.id]));
  }
  // The fixtures (with no helm room placed, HELM_MISSING says it) and the pets.
  const helmPlaced = [...placedDesigns].some(isHelmId);
  for (const role of helmPlaced ? ["HELM", "TRANSPORTER"] as const : []) {
    const fixtures = [...shapes.values()].filter(s => s.item.role === role);
    if (fixtures.length !== 1) out.push(blocker(role === "HELM" ? "HELM_PLACE" : "FIXTURE", role === "HELM" ? BLOCKERS.HELM_PLACE : BLOCKERS.FIXTURE, [], fixtures.map(s => s.p.id)));
    for (const s of fixtures) {
      if (!placedDesigns.has(s.p.room)) out.push(blocker("ROOM_NOT_PLACED", BLOCKERS.ROOM_NOT_PLACED, [s.p.room], [s.p.id]));
      if (role === "HELM" && (s.design.role !== "HELM" || s.p.turn !== 0)) out.push(blocker("HELM_PLACE", BLOCKERS.HELM_PLACE, [s.p.room], [s.p.id]));
    }
  }
  const pets = new Map<string, Shape[]>();
  for (const s of shapes.values()) if (s.item.role === "PET") pets.set(s.item.id, [...pets.get(s.item.id) ?? [], s]);
  for (const [, list] of pets) if (list.length > 1) out.push(blocker("PET_TWICE", say(BLOCKERS, "PET_TWICE", itemName(list[0]!.item)), [], list.map(s => s.p.id)));
  // The caps.
  for (const [room, list] of byRoom) if (list.length > PLACEMENT_CAPS.room) out.push(blocker("ROOM_FULL", say(BLOCKERS, "ROOM_FULL", roomName(room), PLACEMENT_CAPS.room), [room], []));
  const aboard = [...shapes.values()].filter(s => placedDesigns.has(s.p.room)).length;
  if (aboard > PLACEMENT_CAPS.ship) out.push(blocker("SHIP_FULL", say(BLOCKERS, "SHIP_FULL", PLACEMENT_CAPS.ship)));
  // The placed cabin: doorway lanes, clear deck under pets and the pad, and the walk from the pad.
  for (const m of layout.modules) {
    const blocking = (byRoom.get(m.id) ?? []).filter(s => s.item.mount === "FLOOR" && s.item.blocks);
    const shell = m.definition.pieces.map(piece => { const [x0, z0, x1, z1] = piece.box; return corners([(x0 + x1) / 2, (z0 + z1) / 2], [x1 - x0, z1 - z0], 0); });
    const hits = new Set<string>();
    for (const port of m.ports.filter(p => m.openPorts.includes(p.id))) {
      const [nx, nz] = OUTWARD[port.side], inner: [number, number] = [port.at[0] - nx * DOORWAY.depth, port.at[1] - nz * DOORWAY.depth];
      const lane: DeckRect = nx ? [Math.min(port.at[0], inner[0]) - 0.05, port.at[1] - port.width / 2, Math.max(port.at[0], inner[0]) + 0.05, port.at[1] + port.width / 2] : [port.at[0] - port.width / 2, Math.min(port.at[1], inner[1]) - 0.05, port.at[0] + port.width / 2, Math.max(port.at[1], inner[1]) + 0.05];
      // What stands in the approach, each as the stretch of the doorway's width it takes (more than a centimetre of it).
      const across = nx ? 1 : 0, taken: { id: string; from: number; to: number }[] = [];
      const take = (id: string, outline: Outline) => {
        const within = clipped(outlineWorld(outline, m.placement), lane);
        const span = (axis: 0 | 1) => within.length ? [Math.min(...within.map(point => point[axis])), Math.max(...within.map(point => point[axis]))] as const : [0, 0] as const;
        const [from, to] = span(across), [near, far] = span(across ? 0 : 1);
        if (to - from > 0.01 && far - near > 0.01) taken.push({ id, from, to });
      };
      for (const s of blocking) for (const body of s.bodies) take(s.p.id, body);
      for (const body of shell) take("", body);
      // The widest stretch left clear, from one jamb to the other.
      let clear = 0, edge = lane[across];
      for (const each of taken.sort((a, b) => a.from - b.from)) { clear = Math.max(clear, each.from - edge); edge = Math.max(edge, each.to); }
      clear = Math.max(clear, lane[across + 2]! - edge);
      if (clear < DOORWAY.gap - 1e-6) for (const each of taken) hits.add(each.id);
    }
    if (hits.size) out.push(blocker("DOORWAY_OBSTRUCTED", say(BLOCKERS, "DOORWAY_OBSTRUCTED", m.definition.name), [m.id], [...hits].filter(Boolean)));
  }
  const { cabin } = layout;
  for (const each of layout.placed) if (each.item.role === "PET" || each.item.role === "PET_BED" || each.item.role === "TRANSPORTER")
    if (!cabinWalkable(cabin, each.position[0], each.position[2], each.item.role === "TRANSPORTER" ? CABIN_CLEARANCE : 0.15))
      out.push(blocker(each.item.role === "TRANSPORTER" ? "PAD_BLOCKED" : "NO_FLOOR", each.item.role === "TRANSPORTER" ? BLOCKERS.PAD_BLOCKED : BLOCKERS.NO_FLOOR, [each.placement.room], [each.placement.id]));
  const pad = fixtureOf(interior, "TRANSPORTER"), helm = fixtureOf(interior, "HELM");
  if (pad && modules.has(pad.room)) {
    const reached = walkFrom(cabin, cabin.pad);
    for (const m of layout.modules) if (!reached.some(([x, z]) => inRoom(roomOf(m.definition), ...rotateBack(x, z, m.placement), 0)))
      out.push(blocker("UNREACHABLE", say(BLOCKERS, "UNREACHABLE", m.definition.name), [m.id], []));
    if (helm && modules.has(helm.room) && !reached.some(([x, z]) => Math.hypot(x - cabin.helm[0], z - cabin.helm[2]) <= cabin.helmReach - REACH.helm.slack))
      out.push(blocker("HELM_UNREACHABLE", BLOCKERS.HELM_UNREACHABLE, [helm.room], [helm.id]));
  }
  return out;
}
/** A cabin point back in its room's own frame. */
function rotateBack(x: number, z: number, placement: RoomPlacement): [number, number] {
  return rotateDeck([x - placement.position[0], z - placement.position[1]], ((4 - placement.rotation) % 4) as QuarterTurn);
}
/** The grid the walk from the pad is searched over, m. */
const WALK_CELL = 0.25;
/** The clear deck a walker reaches from `from` (cabinWalkable at CABIN_CLEARANCE): the cells' centres, flooded over a WALK_CELL grid. */
function walkFrom(cabin: CabinLayout, from: Vec3): [number, number][] {
  if (!cabin.rooms.length) return [];
  const x0 = Math.min(...cabin.rooms.map(({ box }) => box[0])), z0 = Math.min(...cabin.rooms.map(({ box }) => box[1]));
  const nx = Math.ceil((Math.max(...cabin.rooms.map(({ box }) => box[2])) - x0) / WALK_CELL) + 1;
  const nz = Math.ceil((Math.max(...cabin.rooms.map(({ box }) => box[3])) - z0) / WALK_CELL) + 1;
  const at = (i: number): [number, number] => [x0 + (i % nx) * WALK_CELL, z0 + Math.floor(i / nx) * WALK_CELL];
  const state = new Int8Array(nx * nz).fill(-1), clear = (i: number) => { if (state[i] === -1) { const [x, z] = at(i); state[i] = cabinWalkable(cabin, x, z) ? 0 : 2; } return state[i] === 0; };
  let start = -1, near = 1;
  const ix = Math.round((from[0] - x0) / WALK_CELL), iz = Math.round((from[2] - z0) / WALK_CELL);
  for (let dz = -4; dz <= 4; dz++) for (let dx = -4; dx <= 4; dx++) {
    const jx = ix + dx, jz = iz + dz, j = jz * nx + jx;
    if (jx < 0 || jz < 0 || jx >= nx || jz >= nz || !clear(j)) continue;
    const [x, z] = at(j), d = Math.hypot(x - from[0], z - from[2]);
    if (d < near) { near = d; start = j; }
  }
  if (start < 0) return [];
  const out: [number, number][] = [], queue = [start];
  state[start] = 1;
  while (queue.length) {
    const i = queue.pop()!, cx = i % nx, cz = Math.floor(i / nx);
    out.push(at(i));
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const jx = cx + dx, jz = cz + dz, j = jz * nx + jx;
      if (jx < 0 || jz < 0 || jx >= nx || jz >= nz || !clear(j)) continue;
      state[j] = 1; queue.push(j);
    }
  }
  return out;
}

/**
 * Every blocker of an interior, in a fixed order (helm, capacity, overlaps, doorways, connection, then the placements'
 * rules); empty means it may be applied. Pure, shared by the editor (which lists them at Apply) and the server (which
 * refuses with BLOCKED). `capacity` is the rooms the ship may hold, the helm counted. Unlocks are separate.
 */
export function interiorBlockers(interior: ShipInterior, { capacity }: { capacity: number }): InteriorBlocker[] {
  const layout = interiorLayout(interior), active = layout.modules, out: InteriorBlocker[] = [];
  const helms = active.filter(m => m.definition.role === "HELM");
  if (!helms.length) out.push(blocker("HELM_MISSING", BLOCKERS.HELM_MISSING));
  else if (helms.length > 1) out.push(blocker("HELM_EXTRA", say(BLOCKERS, "HELM_EXTRA", helms.map(m => m.definition.name).join(" or ")), helms.map(m => m.id)));
  for (const m of helms) if (m.placement.position[0] !== 0 || m.placement.position[1] !== 0 || m.placement.rotation !== 0)
    out.push(blocker("HELM_MOVED", say(BLOCKERS, "HELM_MOVED", m.definition.name), [m.id]));
  if (active.length > capacity) out.push(blocker("OVER_CAPACITY", say(BLOCKERS, "OVER_CAPACITY", active.length, capacity)));
  for (let i = 0; i < layout.spaces.length; i++) for (let j = i + 1; j < layout.spaces.length; j++) {
    const a = layout.spaces[i]!, b = layout.spaces[j]!;
    if (overlap(a.box, b.box)) out.push(blocker("OVERLAP", say(BLOCKERS, "OVERLAP", a.name, b.name), [a.id, b.id]));
  }
  for (const m of layout.modules) if (new Set(m.openPorts).size !== m.openPorts.length)
    out.push(blocker("DOORWAY_SHARED", say(BLOCKERS, "DOORWAY_SHARED", m.definition.name), [m.id]));
  if (helms.length) {
    const reached = connectedToHelm(layout);
    for (const m of layout.modules) if (!reached.has(m.id) && m.definition.role !== "HELM") out.push(blocker("NOT_CONNECTED", say(BLOCKERS, "NOT_CONNECTED", m.definition.name), [m.id]));
  }
  return [...out, ...placementProblems(interior)];
}

/** `id` for a new placement among `taken`: itself, or (a piece carried to another room keeps its id) the first free `<id>-<n>`; null when none is. */
export function freeId(id: string, taken: ReadonlySet<string>): string | null {
  let free = id;
  for (let n = 2; taken.has(free) && n < 100; n++) free = `${id.slice(0, 20)}-${n}`;
  return PLACEMENT_ID.test(free) && !taken.has(free) ? free : null;
}
/**
 * The interior with its fixtures in placed rooms: a helm whose room left the cabin, or that stands in no helm design,
 * moves to the placed helm design's default spot (in that style's helm), and a transporter whose room left moves to
 * that design's default pad. Anything else is left as it is.
 */
export function reseatFixtures(interior: ShipInterior): ShipInterior {
  const placed = new Set(interior.rooms.filter(r => r.placement).map(r => r.design));
  const helmRoom = placedRooms(interior).find(r => isHelmId(r.design))?.design;
  if (!helmRoom) return interior;
  let placements = interior.placements;
  for (const role of ["HELM", "TRANSPORTER"] as const) {
    const fixture = placements.find(p => decorItem(p.item)?.role === role);
    if (fixture && placed.has(fixture.room) && (role !== "HELM" || isHelmId(fixture.room))) continue;
    const spot = defaultStyle(helmRoom).placements.find(p => decorItem(p.item)?.role === role);
    if (!spot) continue;
    const moved: Placement = { ...spot, id: fixture?.id ?? FIXTURE_IDS[role], room: helmRoom };
    placements = fixture ? placements.map(p => p === fixture ? moved : p) : [...placements, moved];
  }
  return placements === interior.placements ? interior : { ...interior, placements };
}

export interface AttachmentOption { parentId: string; port: string; childPort: string; label: string; placement: RoomPlacement; at: readonly [number, number] }
/** Every free doorway `design` could join at `rotation`, as the placement that seats it there (helm designs are anchored, never attached). */
export function attachmentOptions(interior: ShipInterior, design: string, rotation: QuarterTurn): readonly AttachmentOption[] {
  if (!Number.isInteger(rotation) || rotation < 0 || rotation > 3) return [];
  const selected = CONTENT.rooms[design]; if (!selected || selected.role === "HELM" || schemaProblem(interior)) return [];
  const rest = { ...interior, rooms: interior.rooms.filter(r => r.design !== design), placements: interior.placements.filter(p => p.room !== design && !interior.placements.some(q => q.id === p.on && q.room === design)) }, layout = interiorLayout(rest), result: AttachmentOption[] = [];
  for (const m of layout.modules) for (const p of m.ports) {
    if (m.openPorts.includes(p.id)) continue;
    const child = selected.ports.find(c => rotateSide(c.side, rotation) === OPPOSITE[p.side]); if (!child) continue;
    const [x, z] = rotateDeck(child.at, rotation);
    result.push({ parentId: m.id, port: p.id, childPort: child.id, at: p.at, label: `${m.definition.name}: ${p.side.toLowerCase()}`, placement: { position: [p.at[0] - x, p.at[1] - z], rotation } });
  }
  return result;
}
/**
 * The interior with `design` as its helm: the placed helm (if any) goes back to the library, `design` stands at the origin,
 * every other placed room moves along z by the change in the helm's AFT doorway, so rooms joined to the old helm stay
 * joined to the new one, and the fixtures follow (reseatFixtures). Unknown or non-helm designs return the interior unchanged.
 */
export function swapHelm(interior: ShipInterior, design: string): ShipInterior {
  const next = CONTENT.rooms[design]; if (!next || next.role !== "HELM") return interior;
  const current = interior.rooms.find(r => r.placement && isHelmId(r.design));
  const shift = current ? next.ports[0]!.at[1] - CONTENT.rooms[current.design]!.ports[0]!.at[1] : 0;
  const rooms = interior.rooms.map((r): RoomInstance => r.design === design ? { design, placement: { position: [0, 0], rotation: 0 } }
    : r === current || (r.placement && isHelmId(r.design)) ? { design: r.design, placement: null }
    : r.placement ? { design: r.design, placement: { position: [r.placement.position[0], r.placement.position[1] + shift], rotation: r.placement.rotation } } : r);
  return reseatFixtures({ ...interior, rooms: rooms.some(r => r.design === design) ? rooms : [...rooms, { design, placement: { position: [0, 0], rotation: 0 } }] });
}

/**
 * One authored core is shared across every socket mask; only unused sockets add small closure packs (SEAL), and each
 * window a neighbouring room stands in front of its deadlight (DEADLIGHT: plain wall closing the window's opening).
 */
export type InteriorPart = { design: string } & ({ component: "CORE" } | { component: "SEAL"; port: string } | { component: "DEADLIGHT"; window: number });
export type PlacedInteriorPart = InteriorPart & { placement: RoomPlacement };
/** Exact fixed-preset placement from a core root; the preset's mesh, charts and BVH stay shared with owned decor. */
export interface InteriorFixture { model: string; matrix: readonly number[] }
export function interiorPackId(part: InteriorPart): `interior-${string}` {
  const component = part.component === "CORE" ? "core" : part.component === "SEAL" ? `seal-${part.port}` : `deadlight-${part.window}`;
  return `interior-${part.design}-${component}`.toLowerCase().replaceAll("_", "-") as `interior-${string}`;
}
/** A room design's baked light (build/bake/cabin.ts: its shell, a layer a kind of fitting), the `.bake` asset a cabin placing it loads. */
export const cabinLightId = (design: string): `${string}-light` => `cabin-${design.toLowerCase().replaceAll("_", "-")}-light`;
export const interiorRoot = (part: InteriorPart): string => interiorPackId(part);
/** All components for a design, including every closure: a conservative resident bundle for any masks. */
export function interiorDesignParts(design: string): InteriorPart[] {
  const definition = CONTENT.rooms[design]!;
  return [{ design, component: "CORE" }, ...definition.ports.map(({ id: port }): InteriorPart => ({ design, component: "SEAL", port })),
    ...definition.windows.map((_, window): InteriorPart => ({ design, component: "DEADLIGHT", window }))];
}
export function interiorParts(): InteriorPart[] { return Object.keys(CONTENT.rooms).flatMap(interiorDesignParts); }
export function interiorPartsOf(interior: ShipInterior): PlacedInteriorPart[] {
  return interiorLayout(interior).modules.flatMap(m =>
    interiorDesignParts(m.design)
      .filter(part => part.component === "CORE" || (part.component === "SEAL" ? !m.openPorts.includes(part.port) : m.sealedWindows.includes(part.window)))
      .map(part => ({ ...part, placement: m.placement })));
}
/** Local physical module shape, its shell alone (placed pieces are their own packs); socket masks are independent of the shared render-component decomposition. */
export function interiorPartLayout(part: { design: string; openPorts: readonly string[] }): InteriorLayout {
  const d = CONTENT.rooms[part.design]!;
  const id = d.id, ports = d.ports.map(p => ({ ...p, roomId: id }));
  const doors: CabinDoor[] = ports.filter(p => part.openPorts.includes(p.id)).map(p => ({ at: p.at, width: p.width, normal: OUTWARD[p.side][0] ? "X" : "Z" }));
  const cabin = { ...d.cabin, doors: [...d.cabin.doors, ...doors] };
  return { floor: INTERIOR_FLOOR, helm: d.role === "HELM" ? id : null, spaces: [d], cabin, pieces: d.pieces.map(p => ({ ...p, space: id })), placed: [], modules: [{ id, design: d.id, placement: { position: [0, 0], rotation: 0 }, definition: d, ports, openPorts: part.openPorts, sealedWindows: [] }], connections: [] };
}

// ---- changes to the placements ----------------------------------------------------------------------------------------

/** What a captain does to a piece aboard: place one, move one (into another room too), take one away. */
export type DecorOp =
  | { kind: "PLACE"; placement: Placement }
  | { kind: "MOVE"; id: string; room: string; at: readonly [number, number]; wall?: Side; y?: number; on?: string; turn: number }
  | { kind: "REMOVE"; id: string };
const turnOf = (turn: number): number => ((turn % 360) + 360) % 360;
/**
 * The placements with `op` done, before any rule is judged: a piece moved carries what stands on it (the same offset
 * from it, turned with it, kept on its 5 cm grid), and a piece taken away takes what stands on it. Another helm or pad
 * placed (a different item) takes the place of the one standing, under its id: the cabin keeps exactly one of each. Refuses only
 * what no rule could allow: a duplicate id, an unknown piece, a fixture taken away, a piece placed in a room not in the cabin.
 */
export function withOp(interior: ShipInterior, op: DecorOp): ShipInterior | InteriorBlocker {
  const placed = new Set(interior.rooms.filter(r => r.placement).map(r => r.design));
  if (op.kind === "PLACE") {
    if (!isPlacement(op.placement)) return blocker("OFF_GRID", BLOCKERS.OFF_GRID, [], []);
    const role = decorItem(op.placement.item)?.role;
    const standing = role === "HELM" || role === "TRANSPORTER" ? fixtureOf(interior, role) : undefined;
    const replaced = standing?.item !== op.placement.item ? standing : undefined;
    const placement = replaced ? { ...op.placement, id: replaced.id } : op.placement;
    const rest = replaced ? interior.placements.filter(p => p !== replaced) : interior.placements;
    if (rest.some(p => p.id === placement.id)) return blocker("DUPLICATE_ID", BLOCKERS.DUPLICATE_ID, [], [placement.id]);
    if (!placed.has(placement.room)) return blocker("ROOM_NOT_PLACED", BLOCKERS.ROOM_NOT_PLACED, [placement.room], [placement.id]);
    return { ...interior, placements: [...rest, placement] };
  }
  const target = interior.placements.find(p => p.id === op.id);
  if (!target) return blocker("DUPLICATE_ID", BLOCKERS.DUPLICATE_ID, [], [op.id]);
  if (op.kind === "REMOVE") {
    if (decorItem(target.item)?.role === "HELM" || decorItem(target.item)?.role === "TRANSPORTER") return blocker("FIXTURE", BLOCKERS.FIXTURE, [target.room], [target.id]);
    const gone = stackOf(interior.placements, op.id);
    return { ...interior, placements: interior.placements.filter(p => !gone.has(p.id)) };
  }
  if (!placed.has(op.room)) return blocker("ROOM_NOT_PLACED", BLOCKERS.ROOM_NOT_PLACED, [op.room], [op.id]);
  const moved: Placement = { id: target.id, item: target.item, room: op.room, at: [op.at[0], op.at[1]], ...(op.wall ? { wall: op.wall } : {}), ...(op.y === undefined ? {} : { y: op.y }), ...(op.on === undefined ? {} : { on: op.on }), turn: op.turn };
  if (!isPlacement(moved)) return blocker("OFF_GRID", BLOCKERS.OFF_GRID, [], [op.id]);
  const spin = op.turn - target.turn, fine = (n: number) => Math.round(Math.round(n / GRIDS.fine) * GRIDS.fine * 1e4) / 1e4;
  // Everything standing on it, however high, rides with it.
  const riding = stackOf(interior.placements, target.id);
  return {
    ...interior,
    placements: interior.placements.map(p => {
      if (p.id === target.id) return moved;
      if (!riding.has(p.id)) return p;
      const [dx, dz] = turnPoint([p.at[0] - target.at[0], p.at[1] - target.at[1]], spin);
      return { ...p, room: op.room, at: [moved.at[0] + fine(dx), moved.at[1] + fine(dz)].map(n => Math.round(n * 1e4) / 1e4) as [number, number], turn: turnOf(p.turn + spin) };
    }),
  };
}
const judged = new WeakMap<ShipInterior, Set<string>>();
const problemKey = (b: InteriorBlocker): string => JSON.stringify([b.code, [...b.rooms].sort(), [...b.placements].sort()]);
/** The problems `after` has that `before` did not: what a change itself broke. */
export function newProblems(before: ShipInterior, after: ShipInterior): InteriorBlocker[] {
  let known = judged.get(before);
  if (!known) { known = new Set(placementProblems(before).map(problemKey)); judged.set(before, known); }
  return placementProblems(after).filter(b => !known.has(problemKey(b)));
}
const judgedWhole = new WeakMap<ShipInterior, Map<number, Set<string>>>();
/**
 * The blockers `after` has that `before` did not (interiorBlockers at `capacity`): what a change of the rooms or the
 * lighting itself broke. A cabin laid out before a rule was tightened is never stranded by it: what already stood stays
 * until its captain moves it, and every other change goes ahead.
 */
export function newBlockers(before: ShipInterior, after: ShipInterior, { capacity }: { capacity: number }): InteriorBlocker[] {
  let byCapacity = judgedWhole.get(before);
  if (!byCapacity) judgedWhole.set(before, byCapacity = new Map());
  let known = byCapacity.get(capacity);
  if (!known) byCapacity.set(capacity, known = new Set(interiorBlockers(before, { capacity }).map(problemKey)));
  return interiorBlockers(after, { capacity }).filter(b => !known.has(problemKey(b)));
}
/**
 * Why `placement` can't stand where it is in `interior` (in place of `ignoreId`, the piece being moved, when given), or
 * null: what the editor tints a ghost by and the server refuses with. `owns`: the decor the captain owns, for a new piece.
 */
export function placementProblem(interior: ShipInterior, placement: Placement, opts: { owns?: ReadonlySet<string> } = {}, ignoreId?: string): InteriorBlocker | null {
  if (ignoreId === undefined && opts.owns && !opts.owns.has(placement.item)) return blocker("NOT_UNLOCKED", BLOCKERS.NOT_UNLOCKED, [placement.room], [placement.id]);
  const after = withOp(interior, ignoreId === undefined ? { kind: "PLACE", placement } : { kind: "MOVE", id: ignoreId, room: placement.room, at: placement.at, ...(placement.wall ? { wall: placement.wall } : {}), ...(placement.y === undefined ? {} : { y: placement.y }), ...(placement.on === undefined ? {} : { on: placement.on }), turn: placement.turn });
  if ("code" in after) return after;
  return newProblems(interior, after)[0] ?? null;
}
