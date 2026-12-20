import { expect, test } from "bun:test";
import { CONTENT, type DecorItem } from "../../src/shared/content";
import { cabinDoorways, decorItem, fixtureOf, placementWorld, starterInterior, type Doorway, type Placement, type ShipInterior } from "../../src/shared/interior";
import { cellsOf, INTERIOR_FLOOR, OUTWARD } from "../../src/shared/room-kit";
import { cabinClearLine, cabinOf } from "../../src/shared/space";
import { CABIN_CLEARANCE, cabinWalkable } from "../../src/shared/cabin-walk";
import { ownedDecor } from "../../src/shared/ship-refit";
import { catalogEntries, catalogShown } from "../../src/client/hud/build-catalog";
import { Decorator, inverseOps, restingTurn, roomLocal, type DecorShown, type Ray } from "../../src/client/hud/decorate";

const decor = Object.values(CONTENT.items).filter((item): item is DecorItem => item.kind === "DECOR");
const unlocks = { HULL: [], ROOM: Object.keys(CONTENT.rooms), UPGRADE: [], DECOR: decor.map(item => item.id) };
const owns = ownedDecor(unlocks);
/** A blocking floor piece one cell square, and a wall piece: what the tests carry. */
const block = decor.find(item => item.mount === "FLOOR" && item.blocks && !item.role && item.footprint[0] === 1 && item.footprint[1] === 1)
  ?? decor.find(item => item.mount === "FLOOR" && item.blocks && !item.role)!;
const hanging = decor.find(item => item.mount === "WALL" && !item.window)!;

/**
 * A captain's own cabin under a pointer the test aims, and everything the decorator sent, said and drew; `owned`: the
 * decor they may place (all of it unless given); `moods`: the lighting moods they have learned (Warm unless given).
 */
function cabin(interior: ShipInterior = starterInterior(), owned: ReadonlySet<string> = owns, moods: ReadonlySet<string> = new Set(["WARM"])) {
  let ray: Ray | null = null, on: string | null = null, seq = 0, stood: readonly [number, number] = [0, 0];
  const sent: { op: string; payload: Record<string, unknown>; ack: number }[] = [], said: string[] = [], noted: string[] = [], shown: (DecorShown | null)[] = [];
  const decorator = new Decorator({
    send(op, payload) { sent.push({ op, payload, ack: ++seq }); return seq; },
    feedback: text => said.push(String(text)),
    notice: text => noted.push(String(text)),
    ray: () => ray,
    // The view finds what the pointer is on by the triangles it draws; here the test says which piece that is.
    pieceOn: () => on,
    stand: () => stood,
    show: next => shown.push(next),
  });
  const rooms = new Set(unlocks.ROOM);
  decorator.setCabin({ shipId: "ship-1", interior, owner: true, capacity: 9, owns: owned, rooms, moods });
  decorator.setBuilding(true);
  /** The pointer straight down onto deck point (x, z), or along `next`, over no piece. */
  const aim = (x: number, z: number) => { ray = { origin: [x, INTERIOR_FLOOR + 6, z], direction: [0, -1, 0] }; on = null; decorator.frame(); };
  const aimRay = (next: Ray) => { ray = next; on = null; decorator.frame(); };
  /** The pointer straight down onto a placed piece of `interior`, the view finding it there. */
  const pointAt = (interior: ShipInterior, placement: Placement) => {
    const at = placementWorld(interior, placement)!;
    ray = { origin: [at.position[0], INTERIOR_FLOOR + 6, at.position[2]], direction: [0, -1, 0] };
    on = placement.id;
    decorator.frame();
  };
  const ghost = () => shown.at(-1)?.ghosts[0] ?? null;
  return { decorator, sent, said, noted, shown, aim, aimRay, pointAt, ghost, standAt(x: number, z: number) { stood = [x, z]; },
    setInterior(next: ShipInterior) { decorator.setCabin({ shipId: "ship-1", interior: next, owner: true, capacity: 9, owns: owned, rooms, moods }); } };
}

/** Every half-metre cell centre of the helm's floor, as deck points. */
function helmCells(interior: ShipInterior): [number, number][] {
  const room = interior.rooms.find(entry => entry.placement && CONTENT.rooms[entry.design]!.role === "HELM")!, [x0, z0, x1, z1] = CONTENT.rooms[room.design]!.box;
  const cells: [number, number][] = [];
  for (let x = x0 + 0.25; x < x1; x += 0.5) for (let z = z0 + 0.25; z < z1; z += 0.5) cells.push([x, z]);
  return cells;
}

/** A deck point where the carried piece may land, judged by the decorator's own ghost. */
function freeCell(c: ReturnType<typeof cabin>, interior: ShipInterior): [number, number] {
  for (const [x, z] of helmCells(interior)) {
    c.aim(x, z);
    if (c.ghost()?.look === "VALID") return [x, z];
  }
  throw new Error("no free cell in the helm");
}

test("a held floor piece follows the pointer on the room's half-metre grid, tinted by the shared rules", () => {
  const interior = starterInterior(), c = cabin(interior);
  c.decorator.pick(block.id);
  const [x, z] = freeCell(c, interior), ghost = c.ghost()!;
  // The ghost stands on the deck within a cell of the pointer, its footprint's corner on the room's lattice.
  expect(ghost.item).toBe(block.id);
  expect(ghost.position[1]).toBeCloseTo(INTERIOR_FLOOR, 6);
  expect(Math.abs(ghost.position[0] - x)).toBeLessThanOrEqual(0.5 + 1e-6);
  expect(Math.abs(ghost.position[2] - z)).toBeLessThanOrEqual(0.5 + 1e-6);
  const room = interior.rooms.find(entry => entry.placement && CONTENT.rooms[entry.design]!.role === "HELM")!, [x0, z0, x1, z1] = CONTENT.rooms[room.design]!.box;
  // The cells it takes sit on the room's half-metre lattice, flush to one wall or the other or centred between them.
  const [lx, lz] = roomLocal([ghost.position[0], ghost.position[2]], room.placement!), [c0, d0, c1, d1] = cellsOf(block, [lx, lz], 0);
  const onLattice = (offset: number) => Math.abs(offset * 2 - Math.round(offset * 2)) < 1e-6;
  expect([c0 - x0, x1 - c1, (c0 + c1 - x0 - x1) / 2].some(onLattice)).toBe(true);
  expect([d0 - z0, z1 - d1, (d0 + d1 - z0 - z1) / 2].some(onLattice)).toBe(true);
  // Over the transporter's pad the same piece is refused: red, the pad red with it, and a click there sends nothing but says why.
  const pad = fixtureOf(interior, "TRANSPORTER")!, at = placementWorld(interior, pad)!;
  c.aim(at.position[0], at.position[2]);
  expect(c.ghost()?.look).toBe("INVALID");
  expect(c.shown.at(-1)?.blocked).toEqual([pad.id]);
  expect(c.decorator.click()).toBe(true);
  expect(c.sent).toEqual([]);
  expect(c.said.length).toBe(1);
});

test("a click places at once and frees the pointer, the piece set down lit under it, and Ctrl+Z sends the inverse", () => {
  const interior = starterInterior(), c = cabin(interior);
  c.decorator.pick(block.id);
  freeCell(c, interior);
  expect(c.shown.at(-1)!.lit).toEqual([]);
  expect(c.decorator.click()).toBe(true);
  const [placed] = c.sent;
  expect(placed!.op).toBe("interior_place");
  const placement = placed!.payload.placement as Placement;
  expect(placement).toMatchObject({ item: block.id, turn: 0 });
  // Drawn from the press, before the server answers, and set down: the pointer is free. The view finding the pointer on
  // the piece set down, it is lit: what a click would now pick up.
  expect(c.shown.at(-1)!.interior.placements.some(each => each.id === placement.id)).toBe(true);
  expect(c.decorator.holding).toBe(null);
  expect(c.shown.at(-1)!.lit).toEqual([]);
  c.pointAt(c.decorator.interior()!, placement);
  expect(c.shown.at(-1)!.lit).toEqual([placement.id]);
  // Its tile again holds another copy, and nothing is lit while one is held. Set down with Shift held it stays on the
  // pointer for the next, each copy its own piece; Esc puts it back.
  c.decorator.pick(block.id);
  expect(c.decorator.holding).toBe(block.id);
  expect(c.shown.at(-1)!.lit).toEqual([]);
  const other = helmCells(interior).find(([x, z]) => { c.aim(x, z); return c.ghost()?.look === "VALID"; })!;
  expect(other).toBeDefined();
  expect(c.decorator.click(true)).toBe(true);
  expect(c.decorator.holding).toBe(block.id);
  expect((c.sent[1]!.payload.placement as Placement).id).not.toBe(placement.id);
  expect(c.decorator.cancel()).toBe(true);
  expect(c.decorator.holding).toBe(null);
  // Applied: undo takes it away again.
  c.decorator.commandResult({ ack: placed!.ack, status: "APPLIED" });
  c.setInterior({ ...interior, placements: [...interior.placements, placement] });
  expect(c.decorator.undoLast()).toBe(true);
  expect(c.sent.at(-1)).toMatchObject({ op: "interior_remove", payload: { id: placement.id } });
  // Nothing more to undo: an undo is never itself undone.
  c.decorator.commandResult({ ack: c.sent.at(-1)!.ack, status: "APPLIED" });
  expect(c.decorator.undoLast()).toBe(false);
});

test("a refused place is said and drawn back", () => {
  const interior = starterInterior(), c = cabin(interior);
  c.decorator.pick(block.id);
  freeCell(c, interior);
  c.decorator.click();
  const id = (c.sent[0]!.payload.placement as Placement).id;
  c.decorator.commandResult({ ack: c.sent[0]!.ack, status: "REJECTED", reason: "NOT_UNLOCKED" });
  expect(c.said.length).toBe(1);
  expect(c.decorator.interior()!.placements.some(each => each.id === id)).toBe(false);
  expect(c.decorator.undoLast()).toBe(false);
});

test("the held piece turns clockwise a quarter, or finely by fifteen degrees", () => {
  const interior = starterInterior(), c = cabin(interior);
  c.decorator.pick(block.id);
  c.decorator.rotate(false);
  c.decorator.rotate(true);
  freeCell(c, interior);
  c.decorator.click();
  expect((c.sent[0]!.payload.placement as Placement).turn).toBe(255);
});

test("a new piece held turns its back to the wall it is near, the nearer of two in a corner, and faces the captain out on the deck", () => {
  const box = [-3, 0, 3, 8] as const, chair = decorItem("DECOR_ARMCHAIR_FRONTIER")!, captain = [0, 4] as const;
  // A turn swings a piece's front from the bow toward port: backed to the port wall it faces starboard.
  expect(restingTurn(chair, { box }, [2.5, 4], captain)).toBe(270);
  expect(restingTurn(chair, { box }, [-2.5, 4], captain)).toBe(90);
  expect(restingTurn(chair, { box }, [0, 0.5], captain)).toBe(0);
  expect(restingTurn(chair, { box }, [0, 7.5], captain)).toBe(180);
  expect(restingTurn(chair, { box }, [2.5, 0.75], captain)).toBe(270);
  expect(restingTurn(chair, { box }, [0, 4], [2, 4])).toBe(90);
  expect(restingTurn(chair, { box }, [0, 4], [0, 1])).toBe(180);
});

test("a click on a placed piece picks it up; set down elsewhere it moves, and undo moves it back", () => {
  const interior = starterInterior(), c = cabin(interior);
  const piece = interior.placements.find(placement => (CONTENT.items[placement.item] as DecorItem).mount === "FLOOR" && !(CONTENT.items[placement.item] as DecorItem).role)!;
  c.pointAt(interior, piece);
  expect(c.decorator.click()).toBe(true);
  expect(c.decorator.holding).toBe(piece.item);
  // Picked up, it leaves its place in the cabin drawn.
  expect(c.shown.at(-1)!.interior.placements.some(each => each.id === piece.id)).toBe(false);
  freeCell(c, interior);
  c.decorator.click();
  const move = c.sent[0]!;
  expect(move.op).toBe("interior_move");
  expect(move.payload).toMatchObject({ id: piece.id, room: piece.room });
  expect(c.decorator.holding).toBe(null);
  c.decorator.commandResult({ ack: move.ack, status: "APPLIED" });
  c.decorator.undoLast();
  expect(c.sent.at(-1)).toMatchObject({ op: "interior_move", payload: { id: piece.id, room: piece.room, at: piece.at, turn: piece.turn } });
});

test("the helm and transporter are moved, never removed", () => {
  const interior = starterInterior(), c = cabin(interior);
  for (const role of ["HELM", "TRANSPORTER"]) {
    const fixture = interior.placements.find(placement => (CONTENT.items[placement.item] as DecorItem).role === role)!;
    c.pointAt(interior, fixture);
    expect(c.decorator.remove()).toBe(true);
    // A bar tile for a fixture picks up the one placed.
    c.decorator.pick(fixture.item);
    expect(c.decorator.holding).toBe(fixture.item);
    c.decorator.cancel();
  }
  expect(c.sent).toEqual([]);
  expect(c.said.length).toBe(2);
});

test("another helm from the bar swaps in where the helm stands, and Ctrl+Z swaps the old one back", () => {
  const interior = starterInterior(), c = cabin(interior), helm = fixtureOf(interior, "HELM")!;
  const other = decor.find(item => item.role === "HELM" && item.id !== helm.item)!;
  c.decorator.pick(other.id);
  expect(c.decorator.holding).toBeNull();
  expect(c.sent).toEqual([{ op: "interior_place", payload: { placement: { ...helm, item: other.id } }, ack: 1 }]);
  // Drawn from the press: one helm, the new one, in the old one's place under its id.
  const drawn = c.shown.at(-1)!.interior.placements.filter(p => (CONTENT.items[p.item] as DecorItem).role === "HELM");
  expect(drawn).toEqual([{ ...helm, item: other.id }]);
  c.decorator.commandResult({ ack: 1, status: "APPLIED" });
  c.setInterior({ ...interior, placements: interior.placements.map(p => p.id === helm.id ? { ...p, item: other.id } : p) });
  expect(c.decorator.undoLast()).toBe(true);
  expect(c.sent.at(-1)!).toMatchObject({ op: "interior_place", payload: { placement: helm } });
});

test("a wall piece snaps to the wall the pointer meets, never the floor", () => {
  const interior = starterInterior(), c = cabin(interior);
  const room = interior.rooms.find(entry => entry.placement && CONTENT.rooms[entry.design]!.role === "HELM")!, [x0, z0, x1, z1] = CONTENT.rooms[room.design]!.box;
  c.decorator.pick(hanging.id);
  const middle: [number, number] = [(x0 + x1) / 2 + room.placement!.position[0], (z0 + z1) / 2 + room.placement!.position[1]];
  // Looking aft from the room's middle at standing height, toward the aft wall.
  c.aimRay({ origin: [middle[0], INTERIOR_FLOOR + 1.5, middle[1]], direction: [0, 0, -1] });
  const ghost = c.ghost();
  expect(ghost).not.toBeNull();
  const [, lz] = roomLocal([ghost!.position[0], ghost!.position[2]], room.placement!);
  expect(lz).toBeCloseTo(z0, 6);
  expect(ghost!.position[1] - INTERIOR_FLOOR).toBeGreaterThan(0);
  // Aimed at the floor, a wall piece has nowhere to go.
  c.aim(middle[0], middle[1]);
  expect(c.ghost()).toBeNull();
});

test("build mode is the owner's alone: a guest's key does nothing", () => {
  const c = cabin();
  c.decorator.setCabin({ shipId: "ship-1", interior: starterInterior(), owner: false, capacity: 9, owns, rooms: new Set(), moods: new Set(["WARM"]) });
  expect(c.decorator.setBuilding(true)).toBe(false);
  expect(c.decorator.active).toBe(false);
  c.decorator.pick(block.id);
  expect(c.decorator.holding).toBe(null);
  expect(c.decorator.click()).toBe(false);
});

test("a removed piece comes back with what stood on it, parent first", () => {
  const interior = starterInterior(), parent = interior.placements[0]!;
  const child: Placement = { id: "child", item: block.id, room: parent.room, at: parent.at, on: parent.id, turn: 0 };
  const grandchild: Placement = { id: "grandchild", item: block.id, room: parent.room, at: parent.at, on: "child", turn: 0 };
  const before = { ...interior, placements: [...interior.placements, child, grandchild] };
  expect(inverseOps(before, { kind: "REMOVE", id: parent.id }).map(op => op.kind === "PLACE" ? op.placement.id : op.kind)).toEqual([parent.id, "child", "grandchild"]);
});

test("the build catalog lists every piece, owned or not, counting the copies placed", () => {
  const interior = starterInterior(), some = new Set([...owns].filter((_, index) => index % 2 === 0));
  const pieces = catalogEntries(some, interior);
  expect(pieces.map(entry => entry.id).sort()).toEqual(decor.map(item => item.id).sort());
  for (const entry of pieces) {
    const placed = interior.placements.filter(placement => placement.item === entry.id).length;
    expect(entry.placed).toBe(placed);
    // A piece standing in the cabin is owned whatever the unlocks say.
    expect(entry.owned).toBe(some.has(entry.id) || placed > 0);
  }
  // Furniture sorts by what it is: few pieces fall to the catch-all.
  const furniture = pieces.filter(entry => entry.category === "FURNITURE");
  expect(furniture.filter(entry => entry.sub === "FEATURES").length).toBeLessThan(furniture.length / 4);
  expect(new Set(furniture.map(entry => entry.sub))).toEqual(new Set(["SEATING", "TABLES", "BEDS", "STORAGE", "CONSOLES", "FEATURES"]));
});

test("a catalog view shows its category's owned pieces, all with Everything, All every piece across categories, and a search spans every category", () => {
  const interior = starterInterior(), some = new Set([...owns].filter((_, index) => index % 2 === 0));
  const entries = catalogEntries(some, interior);
  const owned = catalogShown(entries, { tab: "LIGHTING", sub: "ALL", search: "", everything: false });
  expect(owned.length).toBeGreaterThan(0);
  expect(owned.every(entry => entry.owned && entry.category === "LIGHTING")).toBe(true);
  const everything = catalogShown(entries, { tab: "LIGHTING", sub: "ALL", search: "", everything: true });
  expect(everything.length).toBe(entries.filter(entry => entry.category === "LIGHTING").length);
  const hanging = catalogShown(entries, { tab: "LIGHTING", sub: "HANGING", search: "", everything: true });
  expect(hanging.length).toBeGreaterThan(0);
  expect(hanging.every(entry => (CONTENT.items[entry.id] as DecorItem).mount === "CEILING")).toBe(true);
  // All: every owned piece in catalog order, pieces of a kind together; with Everything, every piece; a cabin tab, none.
  expect(catalogShown(entries, { tab: "ALL", sub: "ALL", search: "", everything: false })).toEqual(entries.filter(entry => entry.owned));
  expect(catalogShown(entries, { tab: "ALL", sub: "ALL", search: "", everything: true })).toEqual(entries);
  expect(catalogShown(entries, { tab: "ROOMS", sub: "ALL", search: "", everything: true })).toEqual([]);
  const lamps = catalogShown(entries, { tab: "RUGS", sub: "ALL", search: "lamp", everything: true });
  expect(lamps.length).toBeGreaterThan(0);
  expect(lamps.every(entry => /lamp/i.test(entry.name) || entry.category === "LIGHTING")).toBe(true);
});

test("every piece is its own catalog entry, with its own painting and a name of its own", () => {
  const pieces = catalogEntries(new Set(), starterInterior());
  const items = pieces.map(entry => CONTENT.items[entry.id] as DecorItem);
  expect(new Set(items.map(item => item.icon)).size).toBe(items.length);
  expect(new Set(pieces.map(entry => entry.name)).size).toBe(pieces.length);
  // Pieces of a kind stand together: the armchairs one after another.
  const at = pieces.flatMap((entry, index) => /Armchair/.test(entry.name) && entry.sub === "SEATING" ? [index] : []);
  expect(at.length).toBeGreaterThan(1);
  expect(at.at(-1)! - at[0]!).toBe(at.length - 1);
});

test("build mode starts off, and a piece picked the moment it is on is held at once", () => {
  const interior = starterInterior(), c = cabin(interior);
  c.decorator.setBuilding(false);
  expect(c.decorator.active).toBe(false);
  c.decorator.pick(block.id);
  expect(c.decorator.holding).toBe(null);
  c.decorator.setBuilding(true);
  c.decorator.pick(block.id);
  expect(c.decorator.holding).toBe(block.id);
  // Leaving build mode puts it back, and the cabin draws its own pieces again.
  c.decorator.setBuilding(false);
  expect(c.decorator.holding).toBe(null);
  expect(c.shown.at(-1)).toBeNull();
});

/** A deck point `d` metres along a doorway's outward side (negative: back inside the room it belongs to). */
const outward = (doorway: Doorway, d: number): [number, number] => [doorway.at[0] + OUTWARD[doorway.side][0] * d, doorway.at[1] + OUTWARD[doorway.side][1] * d];

const sameDoorway = (a: Doorway, b: Doorway) => a.room === b.room && a.port === b.port;
/** The library rooms that fit `doorway` now, by name, with how many ways each fits there. */
const fitting = (c: ReturnType<typeof cabin>, doorway: Doorway) => Object.keys(CONTENT.rooms).sort((a, b) => CONTENT.rooms[a]!.name.localeCompare(CONTENT.rooms[b]!.name)).flatMap(design => {
  const spot = c.decorator.roomSpots(design).find(each => sameDoorway(each.doorway, doorway));
  return spot ? [{ design, ways: spot.drafts.length }] : [];
});
/** `design` pressed in Rooms by a captain standing just inside `doorway`: the cabin it joins (drawn from the press). */
function join(interior: ShipInterior, design: string, doorway: Doorway): ShipInterior {
  const c = cabin(interior);
  c.standAt(...outward(doorway, -0.5));
  c.decorator.pickRoom(design);
  return c.decorator.interior()!;
}

test("a room pressed in Rooms joins at once at the open doorway nearest the captain that it fits, shown there while its tile is pointed at, and the captain can walk straight in", () => {
  const interior = starterInterior(), c = cabin(interior);
  const open = c.decorator.doorways().find(doorway => !doorway.joined)!;
  const fits = fitting(c, open);
  expect(fits.length).toBeGreaterThan(0);
  for (const { design } of fits) {
    const one = cabin(interior);
    one.standAt(...outward(open, -0.5));
    // Its tile pointed at, it shows joined at that doorway; nothing is sent until the press.
    one.decorator.previewRoom(design);
    const ghost = one.shown.at(-1)!.room!;
    expect([ghost.design, cabinDoorways({ ...interior, rooms: [...interior.rooms.filter(room => room.design !== design), ghost] }).find(doorway => sameDoorway(doorway, open))?.joined, one.sent.length]).toEqual([design, design, 0]);
    one.decorator.pickRoom(design);
    expect(one.sent.map(each => each.op)).toEqual(["interior_apply"]);
    expect((one.sent[0]!.payload.interior as ShipInterior).rooms.find(room => room.design === design)?.placement).not.toBeNull();
    expect([one.shown.at(-1)?.room, one.said]).toEqual([null, []]);
    const after = one.decorator.interior()!;
    expect(cabinDoorways(after).find(doorway => sameDoorway(doorway, open))?.joined).toBe(design);
    // The doorway is open deck: from a metre inside the helm room to a metre into the new one, round nothing.
    const cab = cabinOf(after), from = outward(open, -1), to = outward(open, 1);
    expect(cabinWalkable(cab, ...from)).toBe(true);
    expect(cabinWalkable(cab, ...to)).toBe(true);
    expect(cabinClearLine(cab, [from[0], 0, from[1]], [to[0], 0, to[1]], CABIN_CLEARANCE)).toBe(true);
  }
  // The pointer off its tile, the room is shown no more: nothing was sent.
  c.decorator.previewRoom(fits[0]!.design);
  c.decorator.previewRoom(null);
  expect([c.shown.at(-1)?.room, c.sent.length]).toEqual([null, 0]);
});

test("a room that fits several open doorways joins at the one the captain stands nearest", () => {
  // A room joined off the helm leaves the cabin with open doorways in two rooms: the first such cabin a library room fits twice.
  const start = starterInterior(), first = cabinDoorways(start).find(doorway => !doorway.joined)!;
  let found: { interior: ShipInterior; design: string; doorways: Doorway[] } | undefined;
  for (const { design: joined } of fitting(cabin(start), first)) {
    const interior = join(start, joined, first), spots = cabin(interior).decorator;
    const design = Object.keys(CONTENT.rooms).find(each => spots.roomSpots(each).length > 1);
    if (design) { found = { interior, design, doorways: spots.roomSpots(design).map(spot => spot.doorway) }; break; }
  }
  expect(found).toBeDefined();
  for (const doorway of found!.doorways) {
    const c = cabin(found!.interior);
    c.standAt(...outward(doorway, -0.5));
    c.decorator.pickRoom(found!.design);
    expect(cabinDoorways(c.decorator.interior()!).find(each => sameDoorway(each, doorway))?.joined).toBe(found!.design);
  }
});

test("an open doorway clicked is where the next room joins, wherever the captain stands; with a piece held, or off any doorway, the click is not a doorway's", () => {
  const start = starterInterior(), first = cabinDoorways(start).find(doorway => !doorway.joined)!;
  let found: { interior: ShipInterior; design: string; doorways: Doorway[] } | undefined;
  for (const { design: joined } of fitting(cabin(start), first)) {
    const interior = join(start, joined, first), spots = cabin(interior).decorator;
    const design = Object.keys(CONTENT.rooms).find(each => spots.roomSpots(each).length > 1);
    if (design) { found = { interior, design, doorways: spots.roomSpots(design).map(spot => spot.doorway) }; break; }
  }
  const [near, far] = found!.doorways as [Doorway, Doorway];
  // The pointer level through the far doorway's sealed wall from two metres inside it, the captain at the near one.
  const through = (doorway: Doorway): Ray => { const [x, z] = outward(doorway, -2); return { origin: [x, INTERIOR_FLOOR + 1.2, z], direction: [OUTWARD[doorway.side][0], 0, OUTWARD[doorway.side][1]] }; };
  const c = cabin(found!.interior);
  c.standAt(...outward(near, -0.5));
  c.aim(...outward(far, -2));
  expect(c.decorator.chooseDoorway()).toBe(false);
  c.aimRay(through(far));
  expect(c.decorator.chooseDoorway()).toBe(true);
  expect(c.shown.at(-1)?.door).toMatchObject({ room: far.room, port: far.port });
  c.decorator.pickRoom(found!.design);
  expect(cabinDoorways(c.decorator.interior()!).find(each => sameDoorway(each, far))?.joined).toBe(found!.design);
  expect(c.shown.at(-1)?.door).toBeNull();
  const holding = cabin(found!.interior);
  holding.decorator.pick(block.id);
  holding.aimRay(through(far));
  expect(holding.decorator.chooseDoorway()).toBe(false);
});

test("picking anything else while holding a piece picked up from the cabin sends it back to the catalog, Ctrl+Z bringing it back; Esc puts it back where it stood; a fixture always goes back", () => {
  const interior = starterInterior();
  // A furnishing standing in the cabin, picked up with a click on it.
  const piece = interior.placements.find(p => !decorItem(p.item)?.role && decorItem(p.item)?.mount === "FLOOR" && !interior.placements.some(other => other.on === p.id))!;
  const pickUp = (c: ReturnType<typeof cabin>, placement: Placement) => {
    c.pointAt(interior, placement);
    c.decorator.click();
    expect(c.decorator.holding).toBe(placement.item);
  };
  // Another tile picked: the first leaves the cabin as a removal does, and the new one is on the pointer.
  const c = cabin(interior);
  pickUp(c, piece);
  c.decorator.pick(block.id);
  expect(c.sent).toEqual([expect.objectContaining({ op: "interior_remove", payload: { id: piece.id } })]);
  expect(c.decorator.holding).toBe(block.id);
  expect(c.decorator.interior()!.placements.some(p => p.id === piece.id)).toBe(false);
  c.decorator.commandResult({ ack: c.sent[0]!.ack, status: "APPLIED" });
  c.setInterior({ ...interior, placements: interior.placements.filter(p => p.id !== piece.id) });
  expect(c.decorator.undoLast()).toBe(true);
  expect(c.sent.at(-1)).toMatchObject({ op: "interior_place", payload: { placement: piece } });
  // A room pressed lets it go the same way, then joins.
  const r = cabin(interior), open = r.decorator.doorways().find(doorway => !doorway.joined)!;
  pickUp(r, piece);
  r.decorator.pickRoom(fitting(r, open)[0]!.design);
  expect(r.sent.map(each => each.op)).toEqual(["interior_remove", "interior_apply"]);
  // Esc alone puts it back where it stood: nothing sent.
  const e = cabin(interior);
  pickUp(e, piece);
  expect(e.decorator.cancel()).toBe(true);
  expect(e.sent).toEqual([]);
  expect(e.decorator.interior()!.placements).toEqual(interior.placements);
  // The helm, only ever moved, goes back where it stood when something else is picked.
  const f = cabin(interior), helm = fixtureOf(interior, "HELM")!;
  pickUp(f, helm);
  f.decorator.pick(block.id);
  expect(f.sent).toEqual([]);
  expect(f.decorator.holding).toBe(block.id);
  expect(f.decorator.interior()!.placements).toEqual(interior.placements);
});

test("a room's style is the one its furnishings stand in", () => {
  const start = starterInterior(), open = cabinDoorways(start).find(doorway => !doorway.joined)!;
  const design = fitting(cabin(start), open).find(fit => CONTENT.rooms[fit.design]!.styles.length > 1)!.design;
  const c = cabin(join(start, design, open)), style = CONTENT.rooms[design]!.styles.at(-1)!;
  c.decorator.furnish(design, style.id);
  expect(c.decorator.styleOf(design)).toBe(style.id);
});

test("a style asking for pieces the captain lacks is greyed, and choosing it says which in chat and sends nothing; Empty clears the room", () => {
  const start = starterInterior(), open = cabinDoorways(start).find(doorway => !doorway.joined)!;
  const design = fitting(cabin(start), open).find(fit => CONTENT.rooms[fit.design]!.styles.length > 1)!.design;
  // A captain who has learned the room alone: its default style's furniture, none of what its other style adds.
  const learned = ownedDecor({ ...unlocks, ROOM: [design], DECOR: [] }), other = CONTENT.rooms[design]!.styles[1]!;
  const lacked = [...new Set(other.placements.map(p => p.item).filter(item => !learned.has(item)))].map(item => CONTENT.items[item]!.name);
  const c = cabin(join(start, design, open), learned);
  // Default and Empty may be chosen; the other style lists exactly what it lacks, as the catalog greys it and its tooltip says.
  const styles = c.decorator.stylesFor(design);
  expect(styles.map(style => style.id)).toEqual([...CONTENT.rooms[design]!.styles.map(style => style.id), "EMPTY"]);
  expect(styles[0]!.lacks).toEqual([]);
  expect(styles[1]!.lacks).toEqual(lacked);
  expect(styles.at(-1)!.lacks).toEqual([]);
  c.decorator.furnish(design, other.id);
  expect(c.sent).toEqual([]);
  expect(c.noted).toHaveLength(1);
  for (const name of lacked) expect(c.noted[0]).toContain(name);
  // Empty is never greyed, and the bare room stands in it.
  c.decorator.furnish(design, "EMPTY");
  expect(c.sent.at(-1)).toMatchObject({ op: "interior_style", payload: { room: design, style: "EMPTY" } });
  expect(c.decorator.interior()!.placements.filter(p => p.room === design)).toEqual([]);
  expect(c.decorator.styleOf(design)).toBe("EMPTY");
});

test("Turn swings a room in the cabin to each way it fits the doorway it is reached by; one that fits one way says so", () => {
  const start = starterInterior(), open = cabinDoorways(start).find(doorway => !doorway.joined)!, fits = fitting(cabin(start), open);
  const fit = fits.find(each => each.ways > 1)!;
  let interior = join(start, fit.design, open);
  const seen: number[] = [];
  for (let i = 0; i < fit.ways; i++) {
    const c = cabin(interior);
    expect(c.decorator.turnsFor(fit.design).length).toBe(fit.ways);
    expect(c.decorator.turnRefusal(fit.design)).toBeNull();
    c.decorator.turnRoom(fit.design);
    interior = c.decorator.interior()!;
    seen.push(interior.rooms.find(room => room.design === fit.design)!.placement!.rotation);
    expect(cabinDoorways(interior).some(each => each.joined === fit.design)).toBe(true);
  }
  expect(new Set(seen).size).toBe(fit.ways);
  const only = fits.find(each => each.ways === 1);
  if (only) {
    const c = cabin(join(start, only.design, open));
    expect(String(c.decorator.turnRefusal(only.design))).toBe(`The ${CONTENT.rooms[only.design]!.name} fits this doorway only one way`);
    c.decorator.turnRoom(only.design);
    expect([c.sent.length, c.said.length]).toEqual([0, 1]);
  }
});

test("a room in the cabin is furnished, the mood set (one not learned refused), and taken out with its pieces", () => {
  const start = starterInterior(), open = cabinDoorways(start).find(doorway => !doorway.joined)!;
  const design = fitting(cabin(start), open)[0]!.design, interior = join(start, design, open);
  const c = cabin(interior, owns, new Set(["WARM", "DIM"]));
  const style = CONTENT.rooms[design]!.styles.at(-1)!;
  c.decorator.furnish(design, style.id);
  expect(c.sent.at(-1)).toMatchObject({ op: "interior_style", payload: { room: design, style: style.id } });
  c.decorator.setMood("DIM");
  expect((c.sent.at(-1)!.payload.interior as ShipInterior).lighting.mood).toBe("DIM");
  // A mood the captain hasn't learned says so and sends nothing.
  const sent = c.sent.length;
  c.decorator.setMood("VIVID");
  expect(c.sent.length).toBe(sent);
  expect(c.said.at(-1)).toBe("You haven't unlocked Vivid lighting");
  const before = c.decorator.interior()!;
  expect(c.decorator.removalRefusal(design)).toBeNull();
  c.decorator.removeRoom(design);
  const removed = c.sent.at(-1)!;
  expect(removed.op).toBe("interior_apply");
  expect((removed.payload.interior as ShipInterior).rooms.find(room => room.design === design)?.placement).toBeNull();
  // Its pieces go to the library with it: they stay in the cabin's list, in that room.
  const after = c.decorator.interior()!;
  expect(after.placements.filter(placement => placement.room === design).length).toBe(before.placements.filter(placement => placement.room === design).length);
  // The helm's room never turns or goes.
  const helm = before.rooms.find(room => room.placement && CONTENT.rooms[room.design]!.role === "HELM")!.design;
  expect(c.decorator.turnsFor(helm)).toEqual([]);
});

test("a helm room picked from Rooms swaps in place at once, the rooms and pieces following, and undo swaps it back", () => {
  const start = starterInterior(), open = cabinDoorways(start).find(doorway => !doorway.joined)!;
  const design = fitting(cabin(start), open)[0]!.design;
  const c = cabin(join(start, design, open)), before = c.decorator.interior()!;
  const helm = before.rooms.find(room => room.placement && CONTENT.rooms[room.design]!.role === "HELM")!.design;
  const other = Object.keys(CONTENT.rooms).find(each => each !== helm && CONTENT.rooms[each]!.role === "HELM" && !c.decorator.roomRefusal(each))!;
  expect(other).toBeDefined();
  c.decorator.pickRoom(other);
  const sent = c.sent.at(-1)!;
  expect(sent.op).toBe("interior_apply");
  const rooms = (sent.payload.interior as ShipInterior).rooms;
  expect(rooms.find(room => room.design === other)?.placement).toEqual({ position: [0, 0], rotation: 0 });
  expect(rooms.find(room => room.design === helm)?.placement).toBeNull();
  const after = c.decorator.interior()!;
  expect(cabinDoorways(after).some(each => each.room === other && each.joined === design)).toBe(true);
  expect(after.placements.filter(placement => placement.room === design).length).toBe(before.placements.filter(placement => placement.room === design).length);
  c.decorator.commandResult({ ack: sent.ack, status: "APPLIED" } as never);
  c.setInterior(after);
  c.decorator.undoLast();
  expect((c.sent.at(-1)!.payload.interior as ShipInterior).rooms.find(room => room.design === helm)?.placement).not.toBeNull();
});

test("taking out or turning the room the way to others runs through is refused with what to do: remove those rooms first", () => {
  // A room joined off the helm, and another joined beyond it: the first strands the second.
  const start = starterInterior(), first = cabinDoorways(start).find(doorway => !doorway.joined)!;
  let chain: { a: string; b: string; interior: ShipInterior } | undefined;
  for (const { design: a } of fitting(cabin(start), first)) {
    const one = join(start, a, first), beyond = cabinDoorways(one).find(doorway => !doorway.joined && doorway.room === a);
    const b = beyond && fitting(cabin(one), beyond)[0]?.design;
    if (!beyond || !b) continue;
    chain = { a, b, interior: join(one, b, beyond) };
    break;
  }
  expect(chain).toBeDefined();
  const { a, b, interior } = chain!;
  const c = cabin(interior);
  c.decorator.removeRoom(a);
  expect(c.sent.length).toBe(0);
  expect(c.said).toEqual([`Remove the ${CONTENT.rooms[b]!.name} first: the ${CONTENT.rooms[a]!.name} is its only way in`]);
  expect(String(c.decorator.removalRefusal(a))).toBe(c.said[0]!);
  // The far room goes, refused for nothing; the first can't turn while it hangs off it, or fits one way only: either way a reason.
  expect(c.decorator.removalRefusal(b)).toBeNull();
  expect(c.decorator.turnRefusal(a)).not.toBeNull();
});

test("a library room no open doorway takes is refused with why, and nothing is sent", () => {
  // A cabin holding as many rooms as it may: no room joins.
  const start = starterInterior(), c = cabin(start), capacity = start.rooms.filter(room => room.placement).length;
  const said: string[] = [];
  let sends = 0;
  const full = new Decorator({ send: () => ++sends, feedback: text => said.push(String(text)), notice: () => {}, ray: () => null, pieceOn: () => null, stand: () => [0, 0], show: () => {} });
  full.setCabin({ shipId: "ship-1", interior: start, owner: true, capacity, owns, rooms: new Set(unlocks.ROOM), moods: new Set(["WARM"]) });
  full.setBuilding(true);
  const design = fitting(c, cabinDoorways(start).find(doorway => !doorway.joined)!)[0]!.design;
  full.pickRoom(design);
  expect([said, sends]).toEqual([[`The cabin holds ${capacity} rooms: remove one first`], 0]);
});

test("the key line names the piece held alone: Turn unless it hangs on a wall or is the helm, Remove unless a fixture; a piece pointed at names nothing and never turns", () => {
  const interior = starterInterior(), helm = fixtureOf(interior, "HELM")!, pad = fixtureOf(interior, "TRANSPORTER")!;
  const piece = interior.placements.find(p => !decorItem(p.item)?.role && decorItem(p.item)?.mount === "FLOOR" && !interior.placements.some(other => other.on === p.id))!;
  const c = cabin(interior);
  expect(c.decorator.keys).toBeNull();
  c.decorator.pick(block.id);
  expect(c.decorator.keys).toEqual({ turn: true, remove: true, back: "CANCEL" });
  c.decorator.pick(hanging.id);
  expect(c.decorator.keys).toEqual({ turn: false, remove: true, back: "CANCEL" });
  c.decorator.cancel();
  // Pointed at, a placed piece names nothing and R leaves it be; picked up, the line names it.
  c.pointAt(interior, piece);
  expect(c.decorator.keys).toBeNull();
  expect(c.decorator.rotate(false)).toBe(false);
  expect(c.sent).toEqual([]);
  c.decorator.click();
  expect(c.decorator.keys).toEqual({ turn: true, remove: true, back: "PUT_BACK" });
  c.decorator.cancel();
  // The helm faces forward and stays; the pad turns and stays.
  c.pointAt(interior, helm);
  c.decorator.click();
  expect(c.decorator.keys).toEqual({ turn: false, remove: false, back: "PUT_BACK" });
  expect(c.decorator.rotate(false)).toBe(false);
  c.decorator.cancel();
  c.pointAt(interior, pad);
  c.decorator.click();
  expect(c.decorator.keys).toEqual({ turn: true, remove: false, back: "PUT_BACK" });
  c.decorator.setBuilding(false);
  expect(c.decorator.keys).toBeNull();
});

test("Delete on a new piece held puts it away, sending nothing", () => {
  const c = cabin();
  c.decorator.pick(block.id);
  expect(c.decorator.remove()).toBe(true);
  expect(c.decorator.holding).toBeNull();
  expect(c.sent).toEqual([]);
});

test("every room shown at a doorway has a cabin of its own to draw", async () => {
  const { soloInterior } = await import("../../src/client/view/build-marks");
  const { interiorPartsOf } = await import("../../src/shared/interior");
  for (const design of Object.keys(CONTENT.rooms)) expect(() => interiorPartsOf(soloInterior(design))).not.toThrow();
});
