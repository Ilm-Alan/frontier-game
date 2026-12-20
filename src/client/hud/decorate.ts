import { copyTable, say, template, type Said } from "../../shared/copy";
import { CONTENT, type DecorItem } from "../../shared/content";
import type { CommandResult, Vec3 } from "../../shared/protocol";
import { blockerMessage, blockerText, cabinDoorways, fixtureOf, interiorBlockers, MOOD_NAMES, newBlockers, placementWorld, roomName, roomStyle, roomStyles, reseatFixtures, rotateDeck, snapPlacement, stackOf, topRect, type Doorway, type InteriorDraft, type InteriorMood, type Placement, type QuarterTurn, type RoomInstance, type RoomPlacement, type ShipInterior } from "../../shared/interior";
import { CABIN_DOOR_HEIGHT, INTERIOR_FLOOR, OUTWARD, planeOf, SIDES } from "../../shared/room-kit";
import { decorOpOutcome, doorwayRooms, helmSwapDraft, interiorOutcome, removalDraft, roomTurns, styleLacks, styleOutcome, type DecorOp, type InteriorOwnership } from "../../shared/ship-refit";
import { refusalText } from "../../shared/refusals";

/** A ray in the cabin's frame (`direction` unit length). */
export interface Ray { origin: Readonly<Vec3>; direction: Readonly<Vec3> }
/** A held piece drawn as a ghost where it would land: `VALID`, or `INVALID` where the rules refuse it. */
export interface DecorGhost { item: string; position: Vec3; yaw: number; look: "VALID" | "INVALID" }
/** A room shown where it would join: its own model at an open doorway. */
export interface RoomGhost { design: string; placement: RoomPlacement }
/**
 * What build mode's key line names for the piece held (none held, it names nothing): whether it turns (never a wall
 * piece, which faces out from its wall, nor the helm, which faces forward), whether it is removed (never a fixture),
 * and what Esc does with it, named only on touch, where there is no Esc key.
 */
export interface BuildKeys { turn: boolean; remove: boolean; back: "PUT_BACK" | "CANCEL" }
/**
 * What the cabin draws in build mode: its pieces (what was sent laid over the server's), the ghosts, the placed pieces
 * lit (what a click would pick up, by placement id: their rims drawn stronger than the rest's), the placed pieces that
 * refuse the held one where it is aimed (`blocked`: drawn red, as its ghost is), a library room shown where a press on
 * its tile would join it (null: none shown), the doorways marked, and the open doorway clicked, where the next room
 * joins (null: none chosen).
 */
export interface DecorShown { interior: ShipInterior; ghosts: DecorGhost[]; lit: string[]; blocked: string[]; room: RoomGhost | null; doorways: Doorway[]; door: Doorway | null }

const DECORATE_TEXT = copyTable("build mode rooms", "feedback", {
  /** The room fits its doorway one way only. */
  ONE_WAY: template((room: string) => `The ${room} fits this doorway only one way`, ["Loft"]),
  /** Turning the room would cut off rooms reached only through it: those go first. */
  TURN_FIRST: template((rooms: string, room: string) => `Remove the ${rooms} first to turn the ${room}`, ["Garden", "Loft"]),
  /** Removing a room would cut off rooms reached only through it: those go first. */
  REMOVE_FIRST: template((rooms: string, through: string, one: boolean) => `Remove the ${rooms} first: the ${through} is ${one ? "its" : "their"} only way in`,
    ["Loft", "Lounge", true], ["Loft and Garden", "Lounge", false]),
  /** No open doorway takes the room as the cabin stands. */
  NO_DOORWAY: template((room: string) => `No open doorway fits the ${room}`, ["Loft"]),
  /** The cabin holds as many rooms as its capacity: one goes before another joins. */
  CABIN_FULL: template((capacity: number) => `The cabin holds ${capacity} rooms: remove one first`, [4]),
  /** A lighting mood the captain hasn't unlocked. */
  MOOD_LOCKED: template((mood: string) => `You haven't unlocked ${mood} lighting`, ["Dim"]),
});
const DECORATE_CHAT = copyTable("build mode chat lines", "chat", {
  /** A greyed style chosen: the pieces it asks for that the captain doesn't own. */
  STYLE_LACKS: template((style: string, pieces: readonly string[]) => `Missing for ${style}: ${pieces.length > 1 ? `${pieces.slice(0, -1).join(", ")} and ${pieces.at(-1)}` : pieces[0]}.`,
    ["Snug", ["Wool Rug"]], ["Snug", ["Wool Rug", "Fern", "Brass Lamp"]]),
});
/** A room's style as the catalog offers it; `lacks`: the pieces it asks for that the captain doesn't own, by name (none: it may be chosen). */
export interface StyleChoice { id: string; name: string; lacks: readonly string[] }

/** A quarter turn, and the fine step, degrees. */
export const TURN_STEP = 90, FINE_TURN_STEP = 15;

/** Whether build mode's turn keys turn `item`: a wall piece faces out from its wall, the helm forward. */
const turns = (item: DecorItem): boolean => item.mount !== "WALL" && item.role !== "HELM";
/** How near a wall a new piece held turns its back to it, past its own half size, m. */
const WALL_NEAR = 0.5;

export function restingTurn(item: DecorItem, design: { readonly box: readonly [number, number, number, number] }, at: readonly [number, number], stand: readonly [number, number]): number {
  const quarter = (x: number, z: number) => ((Math.round(Math.atan2(x, z) / (Math.PI / 2)) % 4) + 4) % 4 * 90;
  const near = Math.max(...item.footprint) / 2 + WALL_NEAR;
  let nearest: { away: number; turn: number } | null = null;
  for (const side of SIDES) {
    const [nx, nz] = OUTWARD[side], away = Math.abs(planeOf(design, side) - (nx !== 0 ? at[0] : at[1]));
    if (away <= near && (!nearest || away < nearest.away)) nearest = { away, turn: quarter(-nx, -nz) };
  }
  return nearest?.turn ?? quarter(stand[0] - at[0], stand[1] - at[1]);
}

const decorItem = (id: string): DecorItem | undefined => { const item = CONTENT.items[id]; return item?.kind === "DECOR" ? item : undefined; };
const inverseTurn = (turn: QuarterTurn) => ((4 - turn) % 4) as QuarterTurn;

/** A deck point in `placement`'s room frame. */
export function roomLocal(point: readonly [number, number], placement: RoomPlacement): [number, number] {
  return rotateDeck([point[0] - placement.position[0], point[1] - placement.position[1]], inverseTurn(placement.rotation));
}

/** Where a ray meets the horizontal plane at `height`, ahead of it; null when it never does. */
function atHeight(ray: Ray, height: number): { t: number; point: Vec3 } | null {
  const dy = ray.direction[1];
  if (Math.abs(dy) < 1e-6) return null;
  const t = (height - ray.origin[1]) / dy;
  return t > 0 ? { t, point: [ray.origin[0] + ray.direction[0] * t, height, ray.origin[2] + ray.direction[2] * t] } : null;
}

/** The placed room whose floor holds the deck point, with its placement. */
export function roomAt(interior: ShipInterior, x: number, z: number): { design: string; placement: RoomPlacement } | null {
  for (const room of interior.rooms) {
    if (!room.placement) continue;
    const [lx, lz] = roomLocal([x, z], room.placement), [x0, z0, x1, z1] = CONTENT.rooms[room.design]!.box;
    if (lx >= x0 && lx <= x1 && lz >= z0 && lz <= z1) return { design: room.design, placement: room.placement };
  }
  return null;
}

/** A ray in a piece's own frame: about `origin`, turned back by `yaw` (local +z is (sin yaw, 0, cos yaw)). */
function toPiece(ray: Ray, origin: Readonly<Vec3>, yaw: number): Ray {
  const c = Math.cos(yaw), s = Math.sin(yaw), back = (v: readonly number[]): Vec3 => [c * v[0]! - s * v[2]!, v[1]!, s * v[0]! + c * v[2]!];
  return { origin: back([ray.origin[0] - origin[0], ray.origin[1] - origin[1], ray.origin[2] - origin[2]]), direction: back(ray.direction) };
}

/**
 * Where `item` would go under the ray, before snapping: on the deck under it (FLOOR, and CEILING above that spot), on
 * the nearest wall it meets from inside a room (WALL), or on the nearest top it meets (SURFACE). `turn` is the held
 * yaw, degrees; `skip` the pieces being carried. Null where there is nowhere for it.
 */
export function aimedPlacement(interior: ShipInterior, item: DecorItem, ray: Ray, turn: number, id: string, skip: ReadonlySet<string> = new Set()): Placement | null {
  if (item.mount === "FLOOR" || item.mount === "CEILING") {
    const hit = atHeight(ray, INTERIOR_FLOOR), room = hit && roomAt(interior, hit.point[0], hit.point[2]);
    return room ? { id, item: item.id, room: room.design, at: roomLocal([hit!.point[0], hit!.point[2]], room.placement), turn } : null;
  }
  if (item.mount === "WALL") {
    let best: { t: number; placement: Placement } | null = null;
    for (const room of interior.rooms) {
      if (!room.placement) continue;
      const design = CONTENT.rooms[room.design]!, turnBack = inverseTurn(room.placement.rotation);
      const [ox, oz] = roomLocal([ray.origin[0], ray.origin[2]], room.placement), [dx, dz] = rotateDeck([ray.direction[0], ray.direction[2]], turnBack);
      const [x0, z0, x1, z1] = design.box;
      for (const side of SIDES) {
        const [nx, nz] = OUTWARD[side];
        // Only a wall faced from inside its room.
        if (nx * dx + nz * dz <= 1e-6) continue;
        const plane = planeOf(design, side), t = nx !== 0 ? (plane - ox) / dx : (plane - oz) / dz;
        if (t <= 0 || best && t >= best.t) continue;
        const x = ox + dx * t, z = oz + dz * t, y = ray.origin[1] + ray.direction[1] * t - INTERIOR_FLOOR;
        if (x < x0 - 1e-6 || x > x1 + 1e-6 || z < z0 - 1e-6 || z > z1 + 1e-6 || y < 0 || y > design.ceiling) continue;
        best = { t, placement: { id, item: item.id, room: room.design, at: nx !== 0 ? [plane, z] : [x, plane], wall: side, y, turn: 0 } };
      }
    }
    return best?.placement ?? null;
  }
  // SURFACE: the nearest top under the ray (a deck piece's, a shelf's, another such piece's own: topRect, where the
  // rules let it stand), else the deck.
  let best: { t: number; placement: Placement } | null = null;
  for (const parent of interior.placements) {
    const host = decorItem(parent.item), top = host && topRect(host, parent.turn), at = top && !skip.has(parent.id) ? placementWorld(interior, parent) : null;
    if (!host || !top || !at) continue;
    const hit = atHeight(toPiece(ray, at.position, at.yaw), top.height), [cx, cz] = top.centre, [w, d] = top.size;
    if (!hit || best && hit.t >= best.t || Math.abs(hit.point[0] - cx) > w / 2 || Math.abs(hit.point[2] - cz) > d / 2) continue;
    const t = hit.t, worldX = ray.origin[0] + ray.direction[0] * t, worldZ = ray.origin[2] + ray.direction[2] * t;
    const room = interior.rooms.find(room => room.design === parent.room)?.placement;
    if (!room) continue;
    best = { t, placement: { id, item: item.id, room: parent.room, at: roomLocal([worldX, worldZ], room), on: parent.id, turn } };
  }
  if (best) return best.placement;
  const deck = atHeight(ray, INTERIOR_FLOOR), room = deck && roomAt(interior, deck.point[0], deck.point[2]);
  return room ? { id, item: item.id, room: room.design, at: roomLocal([deck!.point[0], deck!.point[2]], room.placement), turn } : null;
}

/**
 * The op that takes `op` back, given the interior it was applied to (a removed piece comes back with what stood on it; a
 * fixture swapped in gives way to the one it replaced).
 */
export function inverseOps(before: ShipInterior, op: BuildOp): BuildOp[] {
  if (op.kind === "ROOMS") return [{ kind: "ROOMS", draft: { rooms: before.rooms, lighting: before.lighting } }];
  if (op.kind === "STYLE") return [];
  if (op.kind === "PLACE") {
    const role = decorItem(op.placement.item)?.role, replaced = role === "HELM" || role === "TRANSPORTER" ? fixtureOf(before, role) : undefined;
    return [replaced ? { kind: "PLACE", placement: replaced } : { kind: "REMOVE", id: op.placement.id }];
  }
  const was = before.placements.find(placement => placement.id === op.id);
  if (!was) return [];
  if (op.kind === "MOVE") return [moveTo(was)];
  // A removed parent took its children with it: they return after it, deepest last.
  const restored: Placement[] = [was];
  for (let k = 0; k < restored.length; k++) restored.push(...before.placements.filter(placement => placement.on === restored[k]!.id));
  return restored.map(placement => ({ kind: "PLACE", placement }));
}

/** The move that sets a piece where `placement` says. */
export function moveTo(placement: Placement): DecorOp {
  return { kind: "MOVE", id: placement.id, room: placement.room, at: placement.at, turn: placement.turn,
    ...placement.wall ? { wall: placement.wall } : {}, ...placement.y !== undefined ? { y: placement.y } : {}, ...placement.on ? { on: placement.on } : {} };
}

/** What build mode sends: a piece placed, moved or removed, the rooms and lighting (`interior_apply`), or a room furnished in a style. */
export type BuildOp = DecorOp | { kind: "ROOMS"; draft: InteriorDraft } | { kind: "STYLE"; room: string; style: string };

/** The wire op and payload a build op is sent as. */
export function wireOf(op: BuildOp): [string, Record<string, unknown>] {
  if (op.kind === "PLACE") return ["interior_place", { placement: op.placement }];
  if (op.kind === "REMOVE") return ["interior_remove", { id: op.id }];
  if (op.kind === "ROOMS") return ["interior_apply", { interior: op.draft }];
  if (op.kind === "STYLE") return ["interior_style", { room: op.room, style: op.style }];
  const { kind: _, ...move } = op;
  return ["interior_move", move];
}

/** A fresh placement id (the server refuses a duplicate). */
export function placementId(): string {
  return `p-${crypto.randomUUID().slice(0, 12)}`;
}

/**
 * The cabin being built in: whose it is, and what its owner may place (`owns`: ownedDecor's; `rooms`: the rooms learned;
 * `moods`: ownedMoods').
 */
export interface DecorCabin {
  shipId: string; interior: ShipInterior; owner: boolean; capacity: number; owns: ReadonlySet<string>; rooms: ReadonlySet<string>; moods: ReadonlySet<string>;
}

interface DecoratorHost {
  /** Sends an op; its command sequence, or 0 when it could not be sent. */
  send(op: string, payload: Record<string, unknown>): number;
  feedback(text: Said<"feedback">): void;
  /** A line kept in chat. */
  notice(text: Said<"chat">): void;
  /** The pointer's ray into the cabin, or null off the cabin. */
  ray(): Ray | null;
  /** The placed piece `ray` is visibly on, by placement id: what is drawn first along it (null on none). */
  pieceOn(ray: Ray): string | null;
  /** The deck point the captain stands at, in the cabin's frame. */
  stand(): readonly [number, number];
  /** What the cabin draws (null: the server's cabin as it stands). */
  show(shown: DecorShown | null): void;
}

/** What is held: a new piece from the catalog, or a placed one picked up (`from`, as it stood). */
type Held = { kind: "NEW"; item: string } | { kind: "MOVE"; item: string; from: Placement };

/** Where a room from the library may join: an open doorway, and the drafts that join it there, one for each way it fits. */
export interface RoomSpot { doorway: Doorway; drafts: InteriorDraft[] }

/** The doorway a placed room is reached by: the joined one on its side away from the helm. Undefined for the helm's room. */
export function wayInto(interior: ShipInterior, room: string): Doorway | undefined {
  return cabinDoorways(interior).find(doorway => doorway.joined === room);
}

/** Ownership as the shared rules judge it. */
const ownership = (cabin: DecorCabin): InteriorOwnership => ({ rooms: cabin.rooms, decor: cabin.owns, capacity: cabin.capacity, moods: cabin.moods });

/** A build op judged against `interior` as the server will: the cabin after it, or why not (`blocking`: the placed pieces a piece's refusal points at). */
export function buildOutcome(interior: ShipInterior, op: BuildOp, cabin: DecorCabin): { interior: ShipInterior } | { refusal: Said<"feedback">; blocking?: readonly string[] } {
  if (op.kind === "ROOMS") {
    const outcome = interiorOutcome({ interior }, op.draft, ownership(cabin));
    if ("interior" in outcome) return outcome;
    const blocker = outcome.refusal === "BLOCKED" ? newBlockers(interior, reseatFixtures({ ...interior, ...op.draft, rooms: mergedRooms(interior, op.draft) }), { capacity: cabin.capacity })[0] : undefined;
    return { refusal: blocker?.message ?? blockerText(outcome.refusal) ?? refusalText(outcome.refusal) };
  }
  if (op.kind === "STYLE") return { interior: styleOutcome(interior, op.room, op.style, ownership(cabin)) };
  const outcome = decorOpOutcome(interior, op, cabin);
  return "interior" in outcome ? outcome : { refusal: outcome.refusal.message, blocking: outcome.refusal.placements };
}
/** The rooms a draft leaves the ship with (interiorOutcome's merge), to name what blocks it. */
function mergedRooms(interior: ShipInterior, draft: InteriorDraft): RoomInstance[] {
  const submitted = new Map(draft.rooms.map(room => [room.design, room])), existing = new Set(interior.rooms.map(room => room.design));
  return [...interior.rooms.map(before => submitted.get(before.design) ?? { design: before.design, placement: null }), ...draft.rooms.filter(room => !existing.has(room.design))];
}

export class Decorator {
  private cabin: DecorCabin | null = null;
  private building = false;
  private held: Held | null = null;
  /** The held piece's yaw, degrees, and whether it still faces by itself (restingTurn): a new piece does until its captain turns it. */
  private turn = 0;
  private facing = false;
  /** Where the held piece would land now: the op that puts it there, the cabin after it or why the rules refuse it, and the placed pieces that refuse it. */
  private aimed: { op: BuildOp; outcome: ShipInterior | null; problem: Said<"feedback"> | null; blocking: readonly string[] } | null = null;
  /** The library room whose catalog tile is pointed at: shown where a press would join it. */
  private preview: string | null = null;
  /** The placed piece under the pointer while nothing is held: what a click would pick up. */
  private pointed: { id: string; item: string } | null = null;
  /** The open doorway clicked: where the next room joins, while it stays open and build mode on. */
  private door: { room: string; port: string } | null = null;
  /** The id the next new piece is placed with: one per copy, so the frames aiming it agree. */
  private nextId = placementId();
  /** Ops sent and not yet answered, by command sequence, each with the interior it was judged against. */
  private readonly pending = new Map<number, { op: BuildOp; before: ShipInterior; undo: boolean }>();
  /** Applied ops, newest last, as the inverses that take each back. */
  private readonly undo: BuildOp[][] = [];
  /** Every library room's open spots, worked out once for the rooms as they stand (`key`). */
  private spots: { key: string; byRoom: Map<string, RoomSpot[]> } | null = null;
  private drawn = "";

  constructor(private readonly host: DecoratorHost) {}

  setCabin(cabin: DecorCabin | null) {
    const changed = cabin?.shipId !== this.cabin?.shipId || cabin?.owner !== this.cabin?.owner;
    this.cabin = cabin;
    if (changed) {
      this.held = null;
      this.pending.clear();
      this.undo.length = 0;
      if (!cabin?.owner) this.building = false;
    }
    this.show();
  }

  /** Build mode on or off; only the owner aboard their own cabin may turn it on. False when refused. */
  setBuilding(on: boolean): boolean {
    if (on && !this.cabin?.owner) return false;
    if (this.building === on) return true;
    this.building = on;
    if (!on) { this.held = null; this.aimed = null; this.preview = null; this.pointed = null; this.door = null; }
    this.show();
    return true;
  }

  get active(): boolean { return this.building && !!this.cabin?.owner; }
  /** Whether build mode could be turned on here: the owner aboard their own cabin. */
  get mayBuild(): boolean { return !!this.cabin?.owner; }
  /** The piece on the pointer, for the catalog. */
  get holding(): string | null { return this.held?.item ?? null; }

  get keys(): BuildKeys | null {
    const item = this.active && this.held ? decorItem(this.held.item) : undefined;
    if (!item) return null;
    return { turn: turns(item), remove: item.role !== "HELM" && item.role !== "TRANSPORTER", back: this.held!.kind === "MOVE" ? "PUT_BACK" : "CANCEL" };
  }

  /** The cabin as shown: the server's with what was sent laid over it, in order. */
  interior(): ShipInterior | null {
    const cabin = this.cabin;
    if (!cabin) return null;
    let interior = cabin.interior;
    for (const { op } of this.pending.values()) {
      const outcome = buildOutcome(interior, op, cabin);
      if ("interior" in outcome) interior = outcome.interior;
    }
    return interior;
  }

  /** The doorways of the cabin as shown. */
  doorways(): Doorway[] {
    const interior = this.interior();
    return interior ? cabinDoorways(interior) : [];
  }

  /** Where a room from the library may join now: each open doorway it fits, with the ways it fits there. */
  roomSpots(design: string): RoomSpot[] {
    const interior = this.interior(), cabin = this.cabin;
    if (!interior || !cabin) return [];
    const key = JSON.stringify([interior.rooms, cabin.capacity, [...cabin.rooms]]);
    if (this.spots?.key !== key) {
      const byRoom = new Map<string, RoomSpot[]>();
      for (const doorway of cabinDoorways(interior)) for (const fit of doorwayRooms(interior, doorway, ownership(cabin))) {
        const spots = byRoom.get(fit.design) ?? [];
        spots.push({ doorway, drafts: fit.drafts });
        byRoom.set(fit.design, spots);
      }
      this.spots = { key, byRoom };
    }
    return this.spots.byRoom.get(design) ?? [];
  }

  /**
   * Why a library room can't be picked now, as what to do, or null when it can: a room joins where an open doorway fits
   * it and the cabin has room for it; a helm room swaps in for the one standing where the rules allow.
   */
  roomRefusal(design: string): Said<"feedback"> | null {
    const interior = this.interior(), cabin = this.cabin;
    if (!interior || !cabin || interior.rooms.some(room => room.design === design && room.placement)) return null;
    if (CONTENT.rooms[design]?.role === "HELM") {
      const outcome = buildOutcome(interior, { kind: "ROOMS", draft: helmSwapDraft(interior, design) }, cabin);
      return "refusal" in outcome ? outcome.refusal : null;
    }
    if (this.roomSpots(design).length) return null;
    return interior.rooms.filter(room => room.placement).length >= cabin.capacity ? say(DECORATE_TEXT, "CABIN_FULL", cabin.capacity) : say(DECORATE_TEXT, "NO_DOORWAY", roomName(design));
  }

  /**
   * A catalog tile pressed: its piece onto the pointer (a fixture's own placement picked up), or put down if held. Another
   * helm or pad than the one standing swaps in at once, where the old one stood and facing as it did.
   */
  pick(itemId: string) {
    const item = decorItem(itemId);
    if (!this.active || !item) return;
    if (this.holding === itemId) { this.cancel(); return; }
    this.letGo();
    const interior = this.interior();
    if (!interior) return;
    const fixture = item.role === "HELM" || item.role === "TRANSPORTER" ? fixtureOf(interior, item.role) : undefined;
    if (fixture && fixture.item !== itemId) {
      this.apply({ kind: "PLACE", placement: { ...fixture, item: itemId } }, true);
      return;
    }
    this.held = fixture ? { kind: "MOVE", item: itemId, from: fixture } : { kind: "NEW", item: itemId };
    this.turn = fixture?.turn ?? 0;
    this.facing = !fixture && turns(item) && item.mount !== "CEILING";
    this.frame();
  }

  /**
   * A library room pressed in the catalog: joined at once at the open doorway clicked, or the one nearest the captain,
   * where it fits, the first way it fits there, as its tile pointed at showed it; a helm room swaps in for the one
   * standing, in place. One the rules refuse says what to do instead.
   */
  pickRoom(design: string) {
    if (!this.active) return;
    const refusal = this.roomRefusal(design);
    if (refusal) { this.host.feedback(refusal); return; }
    this.letGo();
    const interior = this.interior();
    if (!interior) return;
    this.preview = null;
    const draft = CONTENT.rooms[design]?.role === "HELM" ? helmSwapDraft(interior, design) : this.joinSpot(design)?.drafts[0];
    if (draft) this.apply({ kind: "ROOMS", draft }, true);
  }
  /** A library room's catalog tile pointed at (null: none): the room shown joined where a press would join it. */
  previewRoom(design: string | null) {
    if (this.preview === design) return;
    this.preview = design;
    this.show();
  }
  /** Of the open doorways a library room fits: the one clicked, where it fits there, else the one nearest where the captain stands. */
  private joinSpot(design: string): RoomSpot | undefined {
    const spots = this.roomSpots(design), door = this.door;
    const chosen = door ? spots.find(spot => spot.doorway.room === door.room && spot.doorway.port === door.port) : undefined;
    if (chosen) return chosen;
    const [x, z] = this.host.stand(), far = (spot: RoomSpot) => Math.hypot(spot.doorway.at[0] - x, spot.doorway.at[1] - z);
    return spots.reduce<RoomSpot | undefined>((best, spot) => !best || far(spot) < far(best) ? spot : best, undefined);
  }
  /**
   * A click on an open doorway's sealed wall with nothing held: that doorway is where the next room joins, and the
   * caller opens the catalog's Rooms. False when the pointer is on none.
   */
  chooseDoorway(): boolean {
    const interior = this.interior(), ray = this.host.ray();
    if (!this.active || !interior || !ray || this.held) return false;
    let best: { doorway: Doorway; t: number } | null = null;
    for (const doorway of cabinDoorways(interior)) {
      if (doorway.joined) continue;
      // Where the ray leaves the room through the doorway's wall: within its width, from the deck to its head.
      const [nx, nz] = OUTWARD[doorway.side], facing = ray.direction[0] * nx + ray.direction[2] * nz;
      if (facing <= 1e-6) continue;
      const t = ((doorway.at[0] - ray.origin[0]) * nx + (doorway.at[1] - ray.origin[2]) * nz) / facing;
      const along = (ray.origin[0] + ray.direction[0] * t - doorway.at[0]) * -nz + (ray.origin[2] + ray.direction[2] * t - doorway.at[1]) * nx;
      const up = ray.origin[1] + ray.direction[1] * t - INTERIOR_FLOOR;
      if (t > 0 && Math.abs(along) <= doorway.width / 2 && up >= 0 && up <= CABIN_DOOR_HEIGHT && (!best || t < best.t)) best = { doorway, t };
    }
    if (!best) return false;
    this.door = { room: best.doorway.room, port: best.doorway.port };
    this.show();
    return true;
  }

  /**
   * What is held let go for something else picked: a piece picked up from the cabin goes back to the catalog, taken out
   * with what stands on it as a removal is (Ctrl+Z brings it back); a fixture, only ever moved, goes back where it stood.
   */
  private letGo() {
    const held = this.held;
    this.held = null;
    this.aimed = null;
    const role = held?.kind === "MOVE" ? decorItem(held.item)?.role : undefined;
    if (held?.kind === "MOVE" && role !== "HELM" && role !== "TRANSPORTER") this.apply({ kind: "REMOVE", id: held.from.id }, true);
  }

  /** The ways placed `room` may stand at the doorway it is reached by, its current one among them. */
  turnsFor(room: string): InteriorDraft[] {
    const interior = this.interior(), cabin = this.cabin, doorway = interior && wayInto(interior, room);
    if (!interior || !cabin || !doorway || CONTENT.rooms[room]?.role === "HELM") return [];
    return roomTurns(interior, room, doorway).filter(draft => !("refusal" in interiorOutcome({ interior }, draft, ownership(cabin))));
  }
  /** Why placed `room` can't turn, as what to do (rooms beyond it go first), or null when another way fits. */
  turnRefusal(room: string): Said<"feedback"> | null {
    const interior = this.interior(), doorway = interior && wayInto(interior, room);
    if (!interior || !doorway || this.turnsFor(room).length > 1) return null;
    const stranded = this.strandedBy(room);
    return roomTurns(interior, room, doorway).length > 1 && stranded.length
      ? say(DECORATE_TEXT, "TURN_FIRST", stranded.map(roomName).join(" and "), roomName(room))
      : say(DECORATE_TEXT, "ONE_WAY", roomName(room));
  }
  /** Placed `room` swung to the next way it fits at the doorway it is reached by, its pieces turning with it. */
  turnRoom(room: string) {
    const interior = this.interior(), now = interior?.rooms.find(entry => entry.design === room)?.placement;
    if (!this.active || !now) return;
    const turns = this.turnsFor(room).map(draft => ({ draft, rotation: draft.rooms.find(entry => entry.design === room)!.placement!.rotation }));
    const next = turns.find(each => each.rotation > now.rotation) ?? turns.find(each => each.rotation !== now.rotation);
    if (!next) { this.host.feedback(this.turnRefusal(room)!); return; }
    this.cancel();
    this.apply({ kind: "ROOMS", draft: next.draft }, true);
  }
  /** The rooms taking `room` out would cut off from the helm. */
  private strandedBy(room: string): string[] {
    const interior = this.interior(), cabin = this.cabin;
    if (!interior || !cabin) return [];
    const draft = removalDraft(interior, room);
    return interiorBlockers(reseatFixtures({ ...interior, ...draft, rooms: mergedRooms(interior, draft) }), { capacity: cabin.capacity })
      .flatMap(blocker => blocker.code === "NOT_CONNECTED" ? blocker.rooms : []);
  }
  /** The style `room` stands in now (its furnishings as that style leaves them), or null when it stands in none. */
  styleOf(room: string): string | null {
    const interior = this.interior(), cabin = this.cabin;
    if (!interior || !cabin) return null;
    const now = roomPieces(interior, room), owns = ownership(cabin);
    return roomStyles(room).find(style => !styleLacks(room, style.id, owns).length && roomPieces(styleOutcome(interior, room, style.id, owns), room) === now)?.id ?? null;
  }
  /** `room`'s styles as the catalog offers them; one asking for pieces the captain lacks is greyed there, and `furnish` says which. */
  stylesFor(room: string): StyleChoice[] {
    const cabin = this.cabin;
    return cabin ? roomStyles(room).map(({ id, name }) => ({ id, name, lacks: styleLacks(room, id, ownership(cabin)).map(item => CONTENT.items[item]!.name) })) : [];
  }

  /** A room furnished in one of its styles, at once; a style asking for pieces the captain lacks names them in chat instead. */
  furnish(room: string, style: string) {
    const cabin = this.cabin, chosen = roomStyle(room, style);
    if (!this.active || !cabin || !chosen) return;
    const lacks = styleLacks(room, style, ownership(cabin)).map(item => CONTENT.items[item]!.name);
    if (lacks.length) { this.host.notice(say(DECORATE_CHAT, "STYLE_LACKS", chosen.name, lacks)); return; }
    this.cancel();
    this.apply({ kind: "STYLE", room, style }, false);
  }
  /** The cabin's lighting mood, at once (its accent kept); one the captain hasn't learned says so instead. */
  setMood(mood: InteriorMood) {
    const interior = this.interior(), cabin = this.cabin;
    if (!this.active || !interior || !cabin || interior.lighting.mood === mood) return;
    if (!cabin.moods.has(mood)) { this.host.feedback(say(DECORATE_TEXT, "MOOD_LOCKED", MOOD_NAMES[mood])); return; }
    this.apply({ kind: "ROOMS", draft: { rooms: interior.rooms, lighting: { ...interior.lighting, mood } } }, true);
  }
  /**
   * A joined room taken out, back to the library with its pieces; refused when that strands a room or the way to the
   * helm or pad. Rooms it would cut off are named as what to do: remove them first.
   */
  removeRoom(room: string) {
    const interior = this.interior(), refusal = this.removalRefusal(room);
    if (!this.active || !interior) return;
    if (refusal) { this.host.feedback(refusal); return; }
    this.cancel();
    this.apply({ kind: "ROOMS", draft: removalDraft(interior, room) }, true);
  }
  /** Why `room` can't be taken out, as what to do (the rooms only it leads to go first), or null when it can. */
  removalRefusal(room: string): Said<"feedback"> | null {
    const interior = this.interior(), cabin = this.cabin;
    if (!interior || !cabin) return null;
    const stranded = this.strandedBy(room);
    if (stranded.length) return say(DECORATE_TEXT, "REMOVE_FIRST", stranded.map(roomName).join(" and "), roomName(room), stranded.length === 1);
    const outcome = buildOutcome(interior, { kind: "ROOMS", draft: removalDraft(interior, room) }, cabin);
    return "refusal" in outcome ? outcome.refusal : null;
  }

  /** Puts what is held back (Esc's first step while holding): false when nothing is. */
  cancel(): boolean {
    if (!this.held) return false;
    this.held = null;
    this.aimed = null;
    this.show();
    return true;
  }

  /** Follows the pointer: the held piece's ghost where it would land; with nothing held, the placed piece under it. */
  frame() {
    const interior = this.interior(), cabin = this.cabin;
    if (!interior || !cabin || !this.active) return;
    const ray = this.host.ray(), held = this.held;
    this.aimed = null;
    if (held && ray) {
      const item = decorItem(held.item)!, from = held.kind === "MOVE" ? held.from : null;
      const skip = from ? carried(interior, from.id) : new Set<string>();
      let aimed = aimedPlacement(interior, item, ray, this.turn, from?.id ?? "", skip);
      const room = aimed && this.facing && !aimed.wall ? interior.rooms.find(each => each.design === aimed!.room)?.placement : undefined;
      if (aimed && room) {
        const turn = restingTurn(item, CONTENT.rooms[aimed.room]!, aimed.at, roomLocal(this.host.stand(), room));
        if (turn !== this.turn) aimed = aimedPlacement(interior, item, ray, this.turn = turn, from?.id ?? "", skip);
      }
      if (aimed) {
        const snapped = snapPlacement(interior, aimed);
        const op: DecorOp = from ? moveTo(snapped) : { kind: "PLACE", placement: { ...snapped, id: this.nextId } };
        const outcome = buildOutcome(interior, op, cabin);
        // What refuses it is every other piece its refusal points at: the pad it would cover, what would close a doorway with it.
        this.aimed = "interior" in outcome ? { op, outcome: outcome.interior, problem: null, blocking: [] }
          : { op, outcome: null, problem: outcome.refusal, blocking: (outcome.blocking ?? []).filter(id => id !== snapped.id && id !== this.nextId) };
      }
    }
    const under = !held && ray ? this.pieceAt(interior, ray) : undefined;
    this.pointed = under ? { id: under.id, item: under.item } : null;
    this.show();
  }

  /**
   * A left click on the cabin: what is held set down where it is aimed, or a placed piece picked up. With `keep` (Shift
   * held) a new piece stays on the pointer for another copy. False: not build mode's.
   */
  click(keep = false): boolean {
    const interior = this.interior();
    if (!this.active || !interior) return false;
    const held = this.held;
    if (held) {
      const aimed = this.aimed;
      if (!aimed) return true;
      if (!aimed.outcome) {
        if (aimed.problem) this.host.feedback(aimed.problem);
        return true;
      }
      if (!this.send(aimed.op, interior, true)) return true;

      if (held.kind === "NEW") this.nextId = placementId();
      if (held.kind !== "NEW" || !keep) this.held = null;
      this.frame();
      return true;
    }
    return this.pickUp();
  }

  /** The placed piece the pointer is visibly on, among the cabin's pieces as shown. */
  private pieceAt(interior: ShipInterior, ray: Ray): Placement | undefined {
    const id = this.host.pieceOn(ray);
    return id === null ? undefined : interior.placements.find(placement => placement.id === id);
  }

  /** The placed piece under the pointer picked up to move it. */
  private pickUp(): boolean {
    const interior = this.interior(), ray = this.host.ray(), placement = interior && ray ? this.pieceAt(interior, ray) : undefined;
    if (!placement) return false;
    this.held = { kind: "MOVE", item: placement.item, from: placement };
    this.turn = placement.turn;
    this.facing = false;
    this.frame();
    return true;
  }

  putAway(): boolean {
    if (!this.active || !this.held) return false;
    const role = decorItem(this.held.item)?.role;
    return this.held.kind === "NEW" || role === "HELM" || role === "TRANSPORTER" ? this.cancel() : this.remove();
  }

  /** Delete or a right click: the piece held from the cabin, else the one under the pointer, removed; a new piece held is put away. Fixtures are only ever moved. */
  remove(): boolean {
    const interior = this.interior();
    if (!this.active || !interior) return false;
    if (this.held?.kind === "NEW") return this.cancel();
    const ray = this.host.ray();
    const id = this.held?.kind === "MOVE" ? this.held.from.id : !this.held && ray ? this.pieceAt(interior, ray)?.id : undefined;
    if (!id) return false;
    const item = decorItem(interior.placements.find(placement => placement.id === id)?.item ?? "");
    if (item?.role === "HELM" || item?.role === "TRANSPORTER") {
      this.host.feedback(blockerMessage("FIXTURE"));
      return true;
    }
    if (this.send({ kind: "REMOVE", id }, interior, true)) {
      this.held = null;
      this.frame();
    }
    return true;
  }

  rotate(fine: boolean): boolean {
    if (!this.active || !this.held || !turns(decorItem(this.held.item)!)) return false;
    this.facing = false;
    this.turn = ((this.turn - (fine ? FINE_TURN_STEP : TURN_STEP)) % 360 + 360) % 360;
    this.frame();
    return true;
  }

  /** Ctrl+Z: the last change taken back by sending its inverse. False when there is none. */
  undoLast(): boolean {
    const interior = this.interior(), ops = this.undo.pop();
    if (!this.active || !interior || !ops) return false;
    this.cancel();
    let before = interior;
    for (const op of ops) {
      if (!this.send(op, before, false)) break;
      const outcome = buildOutcome(before, op, this.cabin!);
      if ("interior" in outcome) before = outcome.interior;
    }
    this.frame();
    return true;
  }

  /** A command's result: a refused op is said and drawn back; an applied one joins the undo history. */
  commandResult(result: CommandResult) {
    const sent = this.pending.get(result.ack);
    if (!sent) return;
    this.pending.delete(result.ack);
    if (result.status === "REJECTED") this.host.feedback(blockerText(result.reason ?? "") ?? refusalText(result.reason ?? "INVALID_INPUT"));
    else if (sent.undo) this.undo.push(inverseOps(sent.before, sent.op));
    this.show();
  }

  /** Sends an op the shared rules allow, else says why. */
  private apply(op: BuildOp, undo: boolean) {
    const interior = this.interior(), cabin = this.cabin;
    if (!interior || !cabin) return;
    const outcome = buildOutcome(interior, op, cabin);
    if ("refusal" in outcome) this.host.feedback(outcome.refusal);
    else this.send(op, interior, undo);
    this.frame();
  }

  private send(op: BuildOp, before: ShipInterior, undo: boolean): boolean {
    const [name, payload] = wireOf(op), ack = this.host.send(name, payload);
    if (!ack) return false;
    this.pending.set(ack, { op, before, undo });
    return true;
  }

  /** Tells the cabin what to draw, when it changes. */
  private show() {
    const interior = this.interior();
    if (!interior || !this.active) {
      if (this.drawn) { this.drawn = ""; this.host.show(null); }
      return;
    }
    const ghosts: DecorGhost[] = [];
    let drawn = interior;
    const held = this.held, aimed = this.aimed;
    if (held?.kind === "MOVE") {
      // The piece picked up leaves its place (with what stands on it) while it is carried.
      const away = carried(interior, held.from.id);
      drawn = { ...interior, placements: interior.placements.filter(placement => !away.has(placement.id)) };
    }
    if (held && aimed) {
      if (aimed.outcome) {
        // Where it would land, with what stands on it.
        const id = aimed.op.kind === "PLACE" ? aimed.op.placement.id : aimed.op.kind === "MOVE" ? aimed.op.id : "", moving = carried(aimed.outcome, id);
        for (const placement of aimed.outcome.placements) {
          const at = moving.has(placement.id) ? placementWorld(aimed.outcome, placement) : null;
          if (at) ghosts.push({ item: placement.item, position: [...at.position], yaw: at.yaw, look: "VALID" });
        }
      } else {
        const target = refusedAt(interior, aimed.op), at = target && placementWorld(target.interior, target.placement);
        if (at) ghosts.push({ item: target!.placement.item, position: [...at.position], yaw: at.yaw, look: "INVALID" });
      }
    }
    // A library room's tile pointed at shows the room joined where a press would join it.
    const preview = held ? null : this.preview;
    const placement = preview ? this.joinSpot(preview)?.drafts[0]?.rooms.find(each => each.design === preview)?.placement : null;
    const room = preview && placement ? { design: preview, placement } : null;
    // What a click would pick up is lit: the piece the pointer is visibly on, with what stands on it.
    const lit = this.pointed && !held ? [...carried(interior, this.pointed.id)] : [];
    const blocked = held && aimed && !aimed.outcome ? aimed.blocking.filter(id => drawn.placements.some(placement => placement.id === id)) : [];
    const doorways = cabinDoorways(interior);
    // The doorway clicked stays chosen while it is open: a room joined there, it is chosen no longer.
    const door = doorways.find(each => !each.joined && each.room === this.door?.room && each.port === this.door.port) ?? null;
    if (!door) this.door = null;
    const key = JSON.stringify([drawn.placements, ghosts, lit, blocked, room, doorways, door]);
    if (key === this.drawn) return;
    this.drawn = key;
    this.host.show({ interior: drawn, ghosts, lit, blocked, room, doorways, door });
  }
}

/** A piece and everything standing on it, by id. */
export function carried(interior: ShipInterior, id: string): Set<string> {
  return stackOf(interior.placements, id);
}

/** Where a refused op's piece would have stood, for its red ghost: the op laid over without the rules. */
function refusedAt(interior: ShipInterior, op: BuildOp): { interior: ShipInterior; placement: Placement } | null {
  if (op.kind === "PLACE") return { interior: { ...interior, placements: [...interior.placements, op.placement] }, placement: op.placement };
  if (op.kind !== "MOVE") return null;
  const { kind: _, ...fields } = op, was = interior.placements.find(placement => placement.id === op.id);
  if (!was) return null;
  const placement: Placement = { ...fields, item: was.item };
  return { interior: { ...interior, placements: interior.placements.map(each => each.id === op.id ? placement : each) }, placement };
}

/** A room's pieces as they stand (items and places, not ids), to tell when they change. */
export function roomPieces(interior: ShipInterior, room: string): string {
  return JSON.stringify([interior.rooms.find(entry => entry.design === room)?.placement ?? null,
    interior.placements.filter(placement => placement.room === room).map(({ item, at, wall, y, on, turn }) => [item, at, wall, y, on ? 1 : 0, turn])]);
}
