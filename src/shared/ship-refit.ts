// What the server judges of a ship customization that needs nothing but the request and what the captain owns:
// the server decides with it, and the client decides with it at the press, so a refusal says the same on both sides.
import { CONTENT } from "./content";
import {
  FREE_MOOD, STARTER_ARCADE, attachmentOptions, blockerMessage, decorItem, defaultStyle, freeId, interiorLayout, newBlockers, newProblems, reseatFixtures, roomStyle, standInEachOther, swapHelm, withOp,
  type DecorOp, type Doorway, type InteriorBlocker, type InteriorDraft, type Placement, type QuarterTurn, type RoomInstance, type ShipInterior,
} from "./interior";

export type { DecorOp } from "./interior";
/**
 * What the captain owns: the server's own record of their unlocks, never anything the client says. `decor` is
 * ownedDecor's, `moods` ownedMoods'.
 */
export interface InteriorOwnership { rooms: ReadonlySet<string>; decor: ReadonlySet<string>; moods: ReadonlySet<string>; capacity: number }

/** Why a refit is refused while the captain's ship is live in space: it lies destroyed (a derelict), else a fight holds it. Null when the cabin may be changed. */
export function liveRefitRefusal(live: { derelict: unknown; inCombat: boolean }): "DESTROYED" | "IN_COMBAT" | null {
  return live.derelict !== null ? "DESTROYED" : live.inCombat ? "IN_COMBAT" : null;
}

/** The reason an exterior change is refused (any ship that exists, unlocked or the one flown), or null. */
export function exteriorRefusal(hullId: string, flown: string, hulls: ReadonlySet<string>): string | null {
  return !CONTENT.ships[hullId] || hullId !== flown && !hulls.has(hullId) ? "NOT_UNLOCKED" : null;
}

/**
 * The decor a captain may place: what they learned, every piece in the default style of a room they learned (a room
 * blueprint teaches its furniture), the fixtures, and the arcade cabinet every captain is given.
 */
export function ownedDecor(unlocks: { ROOM: Iterable<string>; DECOR: Iterable<string> }): Set<string> {
  const owned = new Set(unlocks.DECOR);
  for (const room of unlocks.ROOM) if (CONTENT.rooms[room]) for (const p of defaultStyle(room).placements) owned.add(p.item);
  for (const item of Object.values(CONTENT.items)) if (item.kind === "DECOR" && (item.role === "HELM" || item.role === "TRANSPORTER")) owned.add(item.id);
  owned.add(STARTER_ARCADE);
  return owned;
}

/** The lighting moods a captain may set: the free one and every one learned. */
export function ownedMoods(unlocks: { MOOD: Iterable<string> }): Set<string> {
  return new Set([FREE_MOOD, ...unlocks.MOOD]);
}

/**
 * Whole-draft judgement of the plan's Apply. The submitted rooms replace the library wholesale (rooms left out stay
 * owned, stored, keeping their placements); every placed or new design must be unlocked, as must a mood the cabin
 * changes to (one it already has stays, owned or not); the fixtures follow the helm (reseatFixtures); and the result
 * may break no rule the interior kept before it (newBlockers). Returns the refusal, or the interior the ship ends up with.
 */
export function interiorOutcome(ship: { interior: ShipInterior }, draft: InteriorDraft, owns: InteriorOwnership): { refusal: string } | { interior: ShipInterior } {
  const existing = new Set(ship.interior.rooms.map(room => room.design));
  for (const room of draft.rooms)
    if ((room.placement !== null || !existing.has(room.design)) && !owns.rooms.has(room.design)) return { refusal: "NOT_UNLOCKED" };
  if (draft.lighting.mood !== ship.interior.lighting.mood && !owns.moods.has(draft.lighting.mood)) return { refusal: "NOT_UNLOCKED" };
  const submitted = new Map(draft.rooms.map(room => [room.design, room]));
  const rooms: RoomInstance[] = ship.interior.rooms.map(before => submitted.get(before.design) ?? { design: before.design, placement: null });
  rooms.push(...draft.rooms.filter(room => !existing.has(room.design)));
  const interior = reseatFixtures({ ...ship.interior, rooms, lighting: draft.lighting });
  if (newBlockers(ship.interior, interior, { capacity: owns.capacity }).length) return { refusal: "BLOCKED" };
  return { interior };
}

/**
 * One piece placed, moved or taken away, judged as the server will: a new piece must be owned, and the change may break
 * no rule the interior kept before it (newProblems). Returns the interior, or the first rule it breaks.
 */
export function decorOpOutcome(interior: ShipInterior, op: DecorOp, { owns }: { owns: ReadonlySet<string> }): { interior: ShipInterior } | { refusal: InteriorBlocker } {
  if (op.kind === "PLACE" && !owns.has(op.placement.item)) return { refusal: { code: "NOT_UNLOCKED", message: blockerMessage("NOT_UNLOCKED"), rooms: [op.placement.room], placements: [op.placement.id] } };
  const after = withOp(interior, op);
  if ("code" in after) return { refusal: after };
  const broken = newProblems(interior, after)[0];
  return broken ? { refusal: broken } : { interior: after };
}

/** The items of `room`'s `style` the captain doesn't own, once each in the style's order. Fixtures aside: every captain has them. */
export function styleLacks(room: string, styleId: string, owns: Pick<InteriorOwnership, "decor">): string[] {
  const lacks = new Set<string>();
  for (const p of roomStyle(room, styleId)?.placements ?? []) if (decorItem(p.item)?.role === undefined && !owns.decor.has(p.item)) lacks.add(p.item);
  return [...lacks];
}
/**
 * `room` furnished in its `style`: the furnishings a style holds (pieces with no role) give way to the style's;
 * everything with a role (the helm, the pad, an arcade cabinet, a pet, its bed) stays where it stands, and a piece of
 * the style that would break a rule against one of those, or stand in one (a cabinet standing there: only a captain
 * sets pieces in each other), is left out, with what stands on it. A style that can't be chosen (styleRefusal) leaves
 * the interior as it is.
 */
export function styleOutcome(interior: ShipInterior, room: string, styleId: string, owns: Pick<InteriorOwnership, "decor">): ShipInterior {
  const style = styleRefusal(interior, room, styleId, owns) ? undefined : roomStyle(room, styleId);
  if (!style) return interior;
  const kept = interior.placements.filter(p => p.room !== room || decorItem(p.item)?.role !== undefined), taken = new Set(kept.map(p => p.id));
  const ids = new Map<string, string>();
  let pieces: Placement[] = [];
  for (const p of style.placements) {
    const item = decorItem(p.item);
    if (!item || item.role !== undefined) continue;
    if (p.on !== undefined && !ids.has(p.on)) continue;
    // A style's ids are its design's; a piece carried to another room keeps its own, so a clash takes a fresh one.
    const id = freeId(p.id, taken);
    if (!id) continue;
    taken.add(id); ids.set(p.id, id);
    pieces.push({ ...p, id, room, ...(p.on === undefined ? {} : { on: ids.get(p.on)! }) });
  }
  const base: ShipInterior = { ...interior, placements: kept }, staying = kept.filter(p => p.room === room);
  pieces = pieces.filter(p => !staying.some(stay => standInEachOther(p, stay)));
  pieces = pieces.filter(p => !p.on || pieces.some(host => host.id === p.on));
  for (let tries = 0; tries < pieces.length + 1; tries++) {
    const next: ShipInterior = { ...interior, placements: [...kept, ...pieces] };
    const drop = new Set(newProblems(base, next).flatMap(b => b.placements).filter(id => pieces.some(p => p.id === id)));
    if (!drop.size) return next;
    pieces = pieces.filter(p => !drop.has(p.id) && !(p.on && drop.has(p.on)));
  }
  return base;
}

export function styleRefusal(interior: ShipInterior, room: string, styleId: string, owns: Pick<InteriorOwnership, "decor">): "INVALID_TARGET" | "NOT_UNLOCKED" | null {
  if (!interior.rooms.some(r => r.design === room) || !roomStyle(room, styleId)) return "INVALID_TARGET";
  return styleLacks(room, styleId, owns).length ? "NOT_UNLOCKED" : null;
}

/** The rooms that fit an open doorway: each owned room not placed (helms aside) with every turn it fits there, as the drafts that join it. */
export interface RoomFit { design: string; drafts: InteriorDraft[] }
/**
 * The owned rooms not placed that fit `doorway` (an open one): a room fits at each turn whose doorway meets it and whose
 * draft the shared rules accept (interiorOutcome). By name.
 */
export function doorwayRooms(interior: ShipInterior, doorway: Doorway, owns: InteriorOwnership): RoomFit[] {
  if (doorway.joined) return [];
  const placed = new Set(interior.rooms.flatMap(room => room.placement ? [room.design] : []));
  return [...owns.rooms].filter(design => CONTENT.rooms[design] && CONTENT.rooms[design].role !== "HELM" && !placed.has(design))
    .sort((a, b) => CONTENT.rooms[a]!.name.localeCompare(CONTENT.rooms[b]!.name))
    .flatMap(design => {
      const drafts = ([0, 1, 2, 3] as QuarterTurn[]).flatMap(turn => attachmentOptions(interior, design, turn)
        .filter(option => option.parentId === doorway.room && option.port === doorway.port)
        .map(option => joinedDraft(interior, design, option.placement))
        .filter(draft => !("refusal" in interiorOutcome({ interior }, draft, owns))));
      return drafts.length ? [{ design, drafts }] : [];
    });
}
function joinedDraft(interior: ShipInterior, design: string, placement: RoomInstance["placement"]): InteriorDraft {
  const rooms = interior.rooms.some(room => room.design === design)
    ? interior.rooms.map(room => room.design === design ? { design, placement } : room) : [...interior.rooms, { design, placement }];
  return { rooms, lighting: interior.lighting };
}
/** The draft that takes `design` out of the cabin, back to the library with its pieces (interiorOutcome judges whether it strands anything). */
export function removalDraft(interior: ShipInterior, design: string): InteriorDraft {
  return joinedDraft(interior, design, null);
}
/** The draft that swaps the helm room for `design` in place (swapHelm), the rooms around it following. */
export function helmSwapDraft(interior: ShipInterior, design: string): InteriorDraft {
  return { rooms: swapHelm(interior, design).rooms, lighting: interior.lighting };
}
/** At the joined doorway of the helm room: the other helm rooms owned whose swap the shared rules accept (interiorOutcome). By name. */
export function doorwayHelms(interior: ShipInterior, doorway: Doorway, owns: InteriorOwnership): string[] {
  const helmRoom = interior.rooms.find(room => room.placement && CONTENT.rooms[room.design]?.role === "HELM")?.design;
  if (!doorway.joined || !helmRoom || doorway.room !== helmRoom && doorway.joined !== helmRoom) return [];
  return [...owns.rooms].filter(design => design !== helmRoom && CONTENT.rooms[design]?.role === "HELM")
    .filter(design => !("refusal" in interiorOutcome({ interior }, helmSwapDraft(interior, design), owns)))
    .sort((a, b) => CONTENT.rooms[a]!.name.localeCompare(CONTENT.rooms[b]!.name));
}
/**
 * The ways `design` (a placed room, helms aside) could stand at the joined `doorway` it meets, as drafts: every turn
 * whose own doorway meets the room on its other side there, its current one among them, in turn order. Not judged:
 * interiorOutcome says which the rules accept.
 */
export function roomTurns(interior: ShipInterior, design: string, doorway: Doorway): InteriorDraft[] {
  const near = (at: readonly [number, number]) => Math.hypot(at[0] - doorway.at[0], at[1] - doorway.at[1]) < 0.01;
  const link = doorway.joined ? interiorLayout(interior).connections.find(c => near(c.at) && (c.a.roomId === design || c.b.roomId === design)) : undefined;
  if (!link) return [];
  const parent = link.a.roomId === design ? link.b : link.a;
  return ([0, 1, 2, 3] as QuarterTurn[]).flatMap(turn => attachmentOptions(interior, design, turn)
    .filter(option => option.parentId === parent.roomId && option.port === parent.port)
    .map(option => joinedDraft(interior, design, option.placement)));
}
