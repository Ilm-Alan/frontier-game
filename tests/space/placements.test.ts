import { describe, expect, test } from "bun:test";
import { CONTENT, STARTER_HELM, STARTER_ROOM } from "../../src/shared/content";
import {
  attachmentOptions, defaultStyle, EMPTY_STYLE, fixtureOf, interiorBlockers, interiorLayout, PLACEMENT_CAPS, placementProblem, roomStyles, snapPlacement, starterInterior,
  stylePlacements, swapHelm, type DecorOp, type Placement, type ShipInterior,
} from "../../src/shared/interior";
import { decorOpOutcome, interiorOutcome, ownedDecor, ownedMoods, styleLacks, styleOutcome, styleRefusal, type InteriorOwnership } from "../../src/shared/ship-refit";
import { cabinWalkable } from "../../src/shared/cabin-walk";
import { cabinWorld } from "../../src/shared/space";

/** Every decor item: tests not about ownership own all of it. */
const ALL = new Set(Object.values(CONTENT.items).filter(item => item.kind === "DECOR").map(item => item.id));
const BRIDGE = STARTER_HELM, LOUNGE = STARTER_ROOM;
/** The starter helm with only its fixtures, and the starter room joined to its aft doorway, bare. */
function cabin(): ShipInterior {
  const start = starterInterior();
  const fixtures = start.placements.filter(p => p.id === "helm" || p.id === "transporter");
  const draft: ShipInterior = { ...start, rooms: [start.rooms[0]!, { design: LOUNGE, placement: null }], placements: fixtures };
  const option = attachmentOptions(draft, LOUNGE, 0).find(o => o.parentId === BRIDGE)!;
  return { ...draft, rooms: [draft.rooms[0]!, { design: LOUNGE, placement: option.placement }] };
}
let minted = 0;
/** A piece of `item` in `room` at the grid point nearest `at`. */
function piece(interior: ShipInterior, item: string, room: string, at: readonly [number, number], extra: Partial<Placement> = {}): Placement {
  return snapPlacement(interior, { id: `t-${++minted}`, item, room, at, turn: 0, ...extra });
}
function apply(interior: ShipInterior, op: DecorOp, owns: ReadonlySet<string> = ALL): ShipInterior {
  const outcome = decorOpOutcome(interior, op, { owns });
  if ("refusal" in outcome) throw new Error(outcome.refusal.code);
  return outcome.interior;
}
const refusal = (interior: ShipInterior, op: DecorOp, owns: ReadonlySet<string> = ALL): string | null => {
  const outcome = decorOpOutcome(interior, op, { owns });
  return "refusal" in outcome ? outcome.refusal.code : null;
};
const place = (interior: ShipInterior, placement: Placement): DecorOp => ({ kind: "PLACE", placement });
const move = (p: Placement, to: Partial<Placement>): DecorOp => {
  const next = { ...p, ...to };
  return { kind: "MOVE", id: p.id, room: next.room, at: next.at, turn: next.turn, ...(next.wall ? { wall: next.wall } : {}), ...(next.y === undefined ? {} : { y: next.y }), ...(next.on ? { on: next.on } : {}) };
};

describe("pieces on the deck", () => {
  test("pieces stand in one another where their captain puts them, and each blocking one still stops a walker", () => {
    let interior = cabin();
    const fern = piece(interior, "DECOR_FERN", BRIDGE, [-2, 6]);
    interior = apply(interior, place(interior, fern));
    // On the very same spot, pushed into it, or laid under it: nothing a neighbour does refuses a piece.
    const twin = piece(interior, "DECOR_FERN", BRIDGE, fern.at);
    expect(refusal(interior, place(interior, twin))).toBeNull();
    expect(refusal(interior, place(interior, piece(interior, "DECOR_ARMCHAIR_FRONTIER", BRIDGE, [fern.at[0] + 0.5, fern.at[1]])))).toBeNull();
    expect(refusal(interior, place(interior, piece(interior, "DECOR_KNIT_RUG", BRIDGE, fern.at)))).toBeNull();
    // What a blocking piece takes walkers can't cross: both are the cabin's furniture.
    const after = apply(interior, place(interior, twin));
    expect(interiorLayout(after).cabin.furniture.filter(f => f.placement === fern.id || f.placement === twin.id)).toHaveLength(2);
  });

  test("a potted plant is in the way by its pot alone: a walker and a neighbour both stand under its fronds", () => {
    let interior = cabin();
    const plant = piece(interior, "DECOR_PLANT_FRONTIER", BRIDGE, [-2, 6.5]);
    interior = apply(interior, place(interior, plant));
    const layout = interiorLayout(interior), [x, , z] = layout.placed.find(each => each.placement.id === plant.id)!.position;
    // Fronds a metre and a half across over a pot under half a metre: a body's half width off the pot is clear deck.
    expect(cabinWalkable(layout.cabin, x + 0.55, z)).toBe(true);
    expect(cabinWalkable(layout.cabin, x + 0.4, z)).toBe(false);
    expect(refusal(interior, place(interior, piece(interior, "DECOR_FERN", BRIDGE, [plant.at[0] + 0.5, plant.at[1]])))).toBeNull();
  });

  test("a walker bumps a piece where it is drawn: a turned one by its turned sides, a round one by its curve, never the box round either", () => {
    let interior = cabin();
    const chair = piece(interior, "DECOR_ARMCHAIR_FRONTIER", BRIDGE, [-2, 6], { turn: 45 });
    interior = apply(interior, place(interior, chair));
    const bag = piece(interior, "DECOR_ASTEROID_BEANBAG", BRIDGE, [-2, 8]);
    interior = apply(interior, place(interior, bag));
    const layout = interiorLayout(interior), world = cabinWorld(layout.cabin);
    for (const id of [chair.id, bag.id]) {
      const [x, y, z] = layout.placed.find(each => each.placement.id === id)!.position;
      // Off its corner, where the box round it reaches: a body stands clear. On it, none does.
      for (const [dx, dz] of [[0.62, 0.62], [-0.62, 0.62], [0.62, -0.62], [-0.62, -0.62]] as const) expect(world.collides([x + dx, y, z + dz]), `${id} ${dx},${dz}`).toBe(false);
      for (const [dx, dz] of [[0, 0], [0.7, 0], [0, -0.7]] as const) expect(world.collides([x + dx, y, z + dz]), `${id} ${dx},${dz}`).toBe(true);
    }
  });

  test("a piece stands on its room's grid, inside the room", () => {
    const interior = cabin();
    expect(refusal(interior, place(interior, { id: "off", item: "DECOR_FERN", room: BRIDGE, at: [-2.03, 6.01], turn: 0 }))).toBe("OFF_GRID");
    expect(refusal(interior, place(interior, { id: "turned", item: "DECOR_FERN", room: BRIDGE, at: [-2.15, 6.1], turn: 10 }))).toBe("OFF_GRID");
    expect(refusal(interior, place(interior, piece(interior, "DECOR_FERN", BRIDGE, [-2.03, 6.01])))).toBeNull();
    // Flush to either wall: the grid runs from both walls and from the room's middle.
    const [x0, , x1] = CONTENT.rooms[BRIDGE]!.box;
    expect(piece(interior, "DECOR_FERN", BRIDGE, [x0 + 0.27, 6]).at[0]).toBeCloseTo(x0 + 0.25, 6);
    expect(piece(interior, "DECOR_FERN", BRIDGE, [x1 - 0.27, 6]).at[0]).toBeCloseTo(x1 - 0.25, 6);
    const flush = piece(interior, "DECOR_FERN", BRIDGE, [x1 - 0.25, 6]);
    expect(refusal(interior, place(interior, { ...flush, at: [flush.at[0] + 0.5, flush.at[1]] }))).toBe("OUT_OF_ROOM");
  });

  test("a turn never moves a piece: turned between quarters it keeps the grid point of the quarter it is nearest, and only its body must fit the room", () => {
    const interior = cabin(), [x0, z0] = CONTENT.rooms[BRIDGE]!.box;
    // A potted plant in the corner: turned any way, it stays there, its pot clear of both walls.
    const plant = piece(interior, "DECOR_PLANT_FRONTIER", BRIDGE, [x0 + 0.75, z0 + 0.75]);
    for (const turn of [15, 30, 45, 60, 345, 315, 90]) expect(snapPlacement(interior, { ...plant, turn }).at, String(turn)).toEqual(plant.at);
    expect(refusal(interior, place(interior, { ...plant, turn: 15 }))).toBeNull();
    // A chair square in the corner turned 30° stays put too, refused: its back corner would go through the wall.
    const chair = piece(interior, "DECOR_ARMCHAIR_FRONTIER", BRIDGE, [x0 + 0.5, z0 + 0.5]);
    expect(snapPlacement(interior, { ...chair, turn: 30 }).at).toEqual(chair.at);
    expect(refusal(interior, place(interior, { ...chair, turn: 30 }))).toBe("OUT_OF_ROOM");
  });

  test("a joined doorway keeps a body's way through: a piece may stand at its side, never across its middle; a rug may lie in it", () => {
    const interior = cabin(), port = CONTENT.rooms[BRIDGE]!.ports[0]!;
    const chair = (dx: number) => piece(interior, "DECOR_ARMCHAIR_FRONTIER", BRIDGE, [port.at[0] + dx, port.at[1] + 0.6]);
    // In the middle it leaves under a metre either side; at the jamb, over a metre on the other.
    expect(refusal(interior, place(interior, chair(0)))).toBe("DOORWAY_OBSTRUCTED");
    expect(refusal(interior, place(interior, chair(-0.6)))).toBeNull();
    expect(refusal(interior, place(interior, piece(interior, "DECOR_KNIT_RUG", BRIDGE, [port.at[0], port.at[1] + 0.6])))).toBeNull();
    // A closed doorway (no room joined) has no way to keep.
    const alone: ShipInterior = { ...interior, rooms: [interior.rooms[0]!, { design: LOUNGE, placement: null }] };
    expect(refusal(alone, place(alone, chair(0)))).toBeNull();
  });
});

describe("the fixtures", () => {
  test("the helm and the transporter are moved, never removed or doubled", () => {
    const interior = cabin(), helm = fixtureOf(interior, "HELM")!, pad = fixtureOf(interior, "TRANSPORTER")!;
    expect(refusal(interior, { kind: "REMOVE", id: helm.id })).toBe("FIXTURE");
    expect(refusal(interior, { kind: "REMOVE", id: pad.id })).toBe("FIXTURE");
    expect(refusal(interior, place(interior, piece(interior, "DECOR_TRANSPORTER", LOUNGE, [0, 3])))).toBe("FIXTURE");
    expect(refusal(interior, place(interior, piece(interior, "DECOR_HELM", BRIDGE, [0, 6])))).toBe("HELM_PLACE");
  });

  test("the helm stays in a helm room facing fore; moving it moves where the captain takes it", () => {
    const interior = cabin(), helm = fixtureOf(interior, "HELM")!;
    expect(refusal(interior, move(helm, { room: LOUNGE, at: [0, 4] }))).not.toBeNull();
    expect(refusal(interior, move(helm, { turn: 90 }))).toBe("HELM_PLACE");
    const shifted = apply(interior, move(helm, { at: [helm.at[0] + 0.5, helm.at[1]] }));
    expect(interiorLayout(shifted).cabin.helm[0] - interiorLayout(interior).cabin.helm[0]).toBeCloseTo(0.5, 6);
  });

  test("the transporter keeps clear deck: nothing on its pad, and it moves only onto clear deck", () => {
    let interior = cabin();
    const pad = fixtureOf(interior, "TRANSPORTER")!;
    expect(refusal(interior, place(interior, piece(interior, "DECOR_KNIT_RUG", BRIDGE, pad.at)))).toBe("PAD_BLOCKED");
    const fern = piece(interior, "DECOR_FERN", BRIDGE, [-2, 6]);
    interior = apply(interior, place(interior, fern));
    expect(refusal(interior, move(pad, { at: fern.at }))).toBe("PAD_BLOCKED");
    const moved = apply(interior, move(pad, { at: [pad.at[0], pad.at[1] + 1] }));
    expect(interiorLayout(moved).cabin.pad[2] - interiorLayout(interior).cabin.pad[2]).toBeCloseTo(1, 6);
  });

  test("the piece that would wall the transporter off from the helm and the rooms is refused", () => {
    let interior = cabin();
    // The pad moved clear of the doorway, then a ring of potted ferns round it, the last closing it.
    const pad = snapPlacement(interior, { ...fixtureOf(interior, "TRANSPORTER")!, at: [-2, 6.5] });
    interior = apply(interior, move(fixtureOf(interior, "TRANSPORTER")!, { at: pad.at }));
    const [px, pz] = pad.at, ring: [number, number][] = [];
    for (let dz = -1; dz <= 1.01; dz += 0.5) ring.push([px - 1, pz + dz], [px + 1, pz + dz]);
    for (const dx of [-0.5, 0, 0.5]) ring.push([px + dx, pz - 1], [px + dx, pz + 1]);
    let refused: string | null = null;
    for (const at of ring) {
      const fern: Placement = { id: `ring-${ring.indexOf(at)}`, item: "DECOR_FERN", room: BRIDGE, at, turn: 0 }, why = refusal(interior, place(interior, fern));
      if (why) { refused = why; break; }
      interior = apply(interior, place(interior, fern));
    }
    expect(["UNREACHABLE", "HELM_UNREACHABLE"]).toContain(refused!);
  });

  for (const helm of Object.values(CONTENT.rooms).filter(room => room.role === "HELM" && room.id !== BRIDGE)) {
    test(`a swap to the ${helm.name} takes the helm and the transporter to it, bare otherwise, the Bridge keeping its furniture`, () => {
      const swapped = swapHelm(starterInterior(), helm.id);
      expect(swapped.placements.filter(p => p.room === helm.id).map(p => p.id).sort()).toEqual(["helm", "transporter"]);
      expect(interiorBlockers(swapped, { capacity: 2 })).toEqual([]);
      expect(swapped.placements.filter(p => p.room === BRIDGE).length).toBe(starterInterior().placements.filter(p => p.room === BRIDGE).length - 2);
    });
  }
});

describe("walls, tops and ceilings", () => {
  const [, z0] = CONTENT.rooms[BRIDGE]!.box;
  test("a wall piece hangs on clear wall, off windows and doorways; a curtain only at a window", () => {
    let interior = cabin();
    const hang = (item: string, at: [number, number], wall: Placement["wall"], y: number) => piece(interior, item, BRIDGE, at, { wall, y });
    expect(refusal(interior, place(interior, hang("DECOR_EARTH_PAINTING", [3.4, 10], "PORT", 1.7)))).toBe("OFF_WALL");
    expect(refusal(interior, place(interior, hang("DECOR_EARTH_PAINTING", [0, z0], "AFT", 1.7)))).toBe("OFF_WALL");
    const painting = hang("DECOR_EARTH_PAINTING", [3.4, 6], "PORT", 1.7);
    expect(refusal(interior, place(interior, painting))).toBeNull();
    interior = apply(interior, place(interior, painting));
    // Over another picture it hangs too.
    expect(refusal(interior, place(interior, hang("DECOR_EARTH_PAINTING", [3.4, 6.25], "PORT", 1.7)))).toBeNull();
    expect(refusal(interior, place(interior, hang("DECOR_CURTAINS", [3.4, 7], "PORT", 1.8)))).toBe("NOT_AT_WINDOW");
    expect(refusal(interior, place(interior, hang("DECOR_CURTAINS", [3.4, 10], "PORT", 1.8)))).toBeNull();
  });

  test("a piece carrying shelves over its top stands only with its back to clear wall, off windows and doorways", () => {
    const interior = cabin(), x = CONTENT.rooms[BRIDGE]!.box[2];
    const bar = (at: [number, number], turn: number) => place(interior, piece(interior, "DECOR_BAR_FRONTIER", BRIDGE, at, { turn }));
    expect(refusal(interior, bar([x - 0.5, 6], 270))).toBeNull();
    // Out in the room, turned from the wall, or backed onto a window or the doorway: its shelves would float.
    expect(refusal(interior, bar([0, 6.5], 0))).toBe("NOT_BACKED");
    expect(refusal(interior, bar([x - 0.5, 6], 90))).toBe("NOT_BACKED");
    expect(refusal(interior, bar([x - 0.5, 10], 270))).toBe("NOT_BACKED");
    expect(refusal(interior, bar([0, z0 + 0.5], 0))).toBe("NOT_BACKED");
  });

  test("a picture hangs behind what stands before it, and a piece stands before a picture hung", () => {
    const x = CONTENT.rooms[BRIDGE]!.box[2];
    let interior = cabin();
    const picture = (z: number) => piece(interior, "DECOR_PICTURE_FRONTIER", BRIDGE, [x, z], { wall: "PORT", y: 1.2 });
    const wardrobe = piece(interior, "DECOR_WARDROBE_PIONEER", BRIDGE, [x - 0.5, 6.5], { turn: 270 });
    interior = apply(interior, place(interior, wardrobe));
    expect(refusal(interior, place(interior, picture(wardrobe.at[1])))).toBeNull();
    // The other way round: a standing lamp set down before a picture already hung.
    const hung = picture(wardrobe.at[1] - 1.5);
    interior = apply(interior, place(interior, hung));
    expect(refusal(interior, place(interior, piece(interior, "DECOR_STANDARD_FRONTIER", BRIDGE, [x - 0.25, hung.at[1]])))).toBeNull();
  });

  test("a cabin laid out before a rule tightened keeps working: only what a change breaks refuses it", () => {
    const interior = cabin(), pad = fixtureOf(interior, "TRANSPORTER")!;
    const fern = piece(interior, "DECOR_FERN", BRIDGE, [-2, 6]);
    const covered: ShipInterior = { ...interior, placements: [...interior.placements, fern, piece(interior, "DECOR_KNIT_RUG", BRIDGE, pad.at)] };
    const owns: InteriorOwnership = { rooms: new Set(Object.keys(CONTENT.rooms)), decor: ALL, moods: new Set(["WARM", "COOL"]), capacity: 2 };
    expect(interiorBlockers(covered, { capacity: 2 }).map(b => b.code)).toEqual(["PAD_BLOCKED"]);
    expect("interior" in interiorOutcome({ interior: covered }, { rooms: covered.rooms, lighting: { ...covered.lighting, mood: "COOL" } }, owns)).toBe(true);
    expect(refusal(covered, move(fern, { at: [fern.at[0], fern.at[1] + 1] }))).toBeNull();
    expect(interiorOutcome({ interior: covered }, { rooms: covered.rooms.map(room => room.design === BRIDGE ? { ...room, placement: null } : room), lighting: covered.lighting }, owns)).toEqual({ refusal: "BLOCKED" });
  });

  test("a curtain hangs only at a window that looks out, never at one a room stands in front of", () => {
    const interior = cabin(), lounge = interiorLayout(interior).spaces.find(space => space.id === LOUNGE)!, design = CONTENT.rooms[LOUNGE]!;
    const w = design.windows.find(each => each.side === "PORT" && !each.round)!;
    const hung: ShipInterior = { ...interior, placements: [...interior.placements, piece(interior, "DECOR_CURTAINS", LOUNGE, [design.box[2], (w.from + w.to) / 2], { wall: "PORT", y: 1.8 })] };
    const codes = (each: ShipInterior) => interiorBlockers(each, { capacity: 8 }).map(blocker => blocker.code);
    expect(codes(hung)).not.toContain("NOT_AT_WINDOW");
    // The starter room stands unturned: its port wall faces +x.
    const quarters = CONTENT.rooms.QUARTERS!;
    const walled: ShipInterior = { ...hung, rooms: [...hung.rooms, { design: "QUARTERS", placement: { position: [lounge.box[2] + 0.2 - quarters.box[0], lounge.box[1]], rotation: 0 } }] };
    expect(codes(walled)).toContain("NOT_AT_WINDOW");
  });

  test("a piece on a top stays on it, beside or in its neighbours, goes where its table goes and goes with it", () => {
    let interior = cabin();
    const table = piece(interior, "DECOR_CHART_TABLE_FRONTIER_HELM", BRIDGE, [-2, 6.5]);
    interior = apply(interior, place(interior, table));
    const bowl = piece(interior, "DECOR_FRUIT_BOWL", BRIDGE, [table.at[0], table.at[1] - 0.15], { on: table.id });
    interior = apply(interior, place(interior, bowl));
    expect(refusal(interior, place(interior, piece(interior, "DECOR_FRUIT_BOWL", BRIDGE, bowl.at, { on: table.id })))).toBeNull();
    expect(refusal(interior, place(interior, piece(interior, "DECOR_FRUIT_BOWL", BRIDGE, [table.at[0] + 0.7, table.at[1]], { on: table.id })))).toBe("NO_SURFACE");
    expect(refusal(interior, place(interior, piece(interior, "DECOR_FRUIT_BOWL", BRIDGE, [-2, 8], { on: "missing" })))).toBe("NO_SURFACE");
    const moved = apply(interior, move(table, { at: [table.at[0], table.at[1] + 1] }));
    const carried = moved.placements.find(p => p.id === bowl.id)!;
    expect(carried.at[1] - bowl.at[1]).toBeCloseTo(1, 6);
    const height = interiorLayout(moved).placed.find(each => each.placement.id === bowl.id)!.position[1] - interiorLayout(moved).floor;
    expect(height).toBeCloseTo(0.95, 6);
    const removed = apply(moved, { kind: "REMOVE", id: table.id });
    expect(removed.placements.some(p => p.id === bowl.id)).toBe(false);
  });

  test("a piece that stands on tops stands on the deck too, in the furniture if set there, and on another such piece it fits on, three high; a stack moves and goes as one", () => {
    let interior = cabin();
    const table = piece(interior, "DECOR_CHART_TABLE_FRONTIER_HELM", BRIDGE, [-2, 6.5]);
    interior = apply(interior, place(interior, table));
    const height = (each: ShipInterior, id: string) => interiorLayout(each).placed.find(p => p.placement.id === id)!.position[1] - interiorLayout(each).floor;
    const BOOKS = "DECOR_PIONEER_BOOKS", stack = CONTENT.items[BOOKS]!, thick = stack.kind === "DECOR" ? stack.height : 0;
    const books = piece(interior, BOOKS, BRIDGE, [1, 7]);
    interior = apply(interior, place(interior, books));
    expect(height(interior, books.id)).toBeCloseTo(0, 6);
    expect(refusal(interior, place(interior, piece(interior, BOOKS, BRIDGE, table.at)))).toBeNull();
    // A bowl is wider than a stack of books: it does not fit on one.
    expect(refusal(interior, place(interior, piece(interior, "DECOR_FRUIT_BOWL", BRIDGE, books.at, { on: books.id })))).toBe("NO_SURFACE");
    const second = piece(interior, BOOKS, BRIDGE, books.at, { on: books.id });
    interior = apply(interior, place(interior, second));
    const third = piece(interior, BOOKS, BRIDGE, books.at, { on: second.id });
    interior = apply(interior, place(interior, third));
    expect(height(interior, third.id)).toBeCloseTo(2 * thick, 6);
    expect(refusal(interior, place(interior, piece(interior, BOOKS, BRIDGE, books.at, { on: third.id })))).toBe("NO_SURFACE");
    const moved = apply(interior, move(books, { at: [books.at[0] + 1, books.at[1]] }));
    expect(moved.placements.find(p => p.id === third.id)!.at[0] - third.at[0]).toBeCloseTo(1, 6);
    const removed = apply(moved, { kind: "REMOVE", id: books.id });
    expect(removed.placements.filter(p => p.item === BOOKS)).toEqual([]);
  });
});

describe("what may be placed", () => {
  test("only owned pieces, under fresh ids, one of each pet, within the caps", () => {
    let interior = cabin();
    const fern = piece(interior, "DECOR_FERN", BRIDGE, [-2, 6]);
    expect(refusal(interior, place(interior, fern), new Set())).toBe("NOT_UNLOCKED");
    interior = apply(interior, place(interior, fern));
    expect(refusal(interior, place(interior, { ...piece(interior, "DECOR_FERN", BRIDGE, [-2, 7]), id: fern.id }))).toBe("DUPLICATE_ID");
    const dog = piece(interior, "DECOR_BISCUIT", LOUNGE, [-1, 3]);
    interior = apply(interior, place(interior, dog));
    expect(refusal(interior, place(interior, piece(interior, "DECOR_BISCUIT", LOUNGE, [-1, 6])))).toBe("PET_TWICE");
    let refused: string | null = null;
    for (let n = 0; n <= PLACEMENT_CAPS.room && !refused; n++) {
      const rug = piece(interior, "DECOR_KNIT_RUG", LOUNGE, [-2, 1.5]);
      refused = refusal(interior, place(interior, rug));
      if (!refused) interior = apply(interior, place(interior, rug));
    }
    expect(refused).toBe("ROOM_FULL");
    expect(interior.placements.filter(p => p.room === LOUNGE)).toHaveLength(PLACEMENT_CAPS.room);
  });

  test("the ghost judges a piece as the server will, ignoring the piece it moves", () => {
    const interior = cabin(), pad = fixtureOf(interior, "TRANSPORTER")!;
    expect(placementProblem(interior, piece(interior, "DECOR_KNIT_RUG", BRIDGE, pad.at))!.code).toBe("PAD_BLOCKED");
    expect(placementProblem(interior, { ...pad, at: [pad.at[0], pad.at[1] + 1] }, {}, pad.id)).toBeNull();
    expect(placementProblem(interior, piece(interior, "DECOR_FERN", BRIDGE, [-2, 6]), { owns: new Set() })!.code).toBe("NOT_UNLOCKED");
  });

  test("a helm placed swaps in for the one standing, under its id; one that doesn't fit there is refused", () => {
    const interior = cabin(), helm = fixtureOf(interior, "HELM")!;
    const other = Object.values(CONTENT.items).find(item => item.kind === "DECOR" && item.role === "HELM" && item.id !== helm.item)!.id;
    const swapped = apply(interior, place(interior, { ...helm, id: "p-new", item: other }));
    expect(fixtureOf(swapped, "HELM")).toEqual({ ...helm, item: other });
    expect(swapped.placements).toHaveLength(interior.placements.length);
    // Not facing forward, the rules refuse it, and the old helm stands.
    expect(refusal(interior, place(interior, { ...helm, item: other, turn: 90 }))).toBe("HELM_PLACE");
  });
});

describe("styles", () => {
  test("a style furnishes a room whole or not at all: one lacking a piece is refused and names it, never moving a fixture", () => {
    const interior = cabin(), style = defaultStyle(LOUNGE);
    const whole = styleOutcome(interior, LOUNGE, style.id, { decor: ALL });
    expect(whole.placements.filter(p => p.room === LOUNGE)).toHaveLength(style.placements.length);
    expect(interiorBlockers(whole, { capacity: 2 })).toEqual([]);
    // Without the side table the style is not chosen: the room stays as it is, and the table is what it lacks.
    const table = style.placements.find(p => CONTENT.items[p.item]?.kind === "DECOR" && p.item.includes("SIDE_TABLE"))!;
    const owns = { decor: new Set([...ALL].filter(id => id !== table.item)) };
    expect(styleRefusal(whole, LOUNGE, style.id, owns)).toBe("NOT_UNLOCKED");
    expect(styleLacks(LOUNGE, style.id, owns)).toEqual([table.item]);
    expect(styleOutcome(whole, LOUNGE, style.id, owns)).toBe(whole);
    // Empty asks for nothing: the room's furnishings go, whoever owns what.
    expect(styleRefusal(whole, LOUNGE, EMPTY_STYLE.id, { decor: new Set() })).toBeNull();
    expect(styleOutcome(whole, LOUNGE, EMPTY_STYLE.id, { decor: new Set() }).placements).toEqual(interior.placements);
    // Styling the helm room leaves its fixtures where they stand.
    const helm = fixtureOf(interior, "HELM")!;
    const helmStyled = styleOutcome(interior, BRIDGE, defaultStyle(BRIDGE).id, { decor: ALL });
    expect(fixtureOf(helmStyled, "HELM")).toEqual(helm);
  });

  test("a style never takes away the cabinet, a pet or its bed, and leaves out a piece that would stand in them", () => {
    const roleOf = (id: string) => { const item = CONTENT.items[id]; return item?.kind === "DECOR" ? item.role : undefined; };
    const decor = (role: string) => Object.values(CONTENT.items).find(item => item.kind === "DECOR" && item.role === role)!.id;
    let interior = starterInterior();
    interior = apply(interior, place(interior, piece(interior, decor("PET_BED"), BRIDGE, [-1.4, 4.4])));
    interior = apply(interior, place(interior, piece(interior, decor("PET"), BRIDGE, [0.5, 7.5])));
    const roles = interior.placements.filter(p => roleOf(p.item));
    expect(roles.map(p => roleOf(p.item)).sort()).toEqual(["ARCADE", "HELM", "PET", "PET_BED", "TRANSPORTER"]);
    for (const style of roomStyles(BRIDGE)) {
      const styled = styleOutcome(interior, BRIDGE, style.id, { decor: ALL });
      for (const p of roles) expect(styled.placements.find(each => each.id === p.id)).toEqual(p);
      // Only the style's own pieces stand beside what stayed, and none of them breaks a rule.
      const held = new Set(style.placements.map(p => p.item));
      for (const p of styled.placements.filter(p => p.room === BRIDGE && !roleOf(p.item))) expect(held.has(p.item)).toBe(true);
      expect(interiorBlockers(styled, { capacity: 2 })).toEqual([]);
    }
  });

  test("learning a room teaches its default style's furniture; every captain has the fixtures and the cabinet", () => {
    const owned = ownedDecor({ ROOM: [LOUNGE], DECOR: [] });
    for (const p of defaultStyle(LOUNGE).placements) expect(owned.has(p.item)).toBe(true);
    expect(owned.has("DECOR_HELM")).toBe(true);
    expect(owned.has("DECOR_TRANSPORTER")).toBe(true);
    expect(owned.has("DECOR_FERN")).toBe(false);
  });

  test("a cabin changes only to a mood its captain owns, and keeps the one it has, owned or not", () => {
    const start = starterInterior(), rooms = new Set(start.rooms.map(room => room.design));
    const owns = (learned: string[]): InteriorOwnership => ({ rooms, decor: ALL, moods: ownedMoods({ MOOD: learned }), capacity: 2 });
    const lit = (interior: ShipInterior, mood: ShipInterior["lighting"]["mood"], accent = interior.lighting.accent) =>
      interiorOutcome({ interior }, { rooms: interior.rooms, lighting: { mood, accent } }, owns([]));
    expect(start.lighting.mood).toBe("WARM");
    expect(lit(start, "COOL")).toEqual({ refusal: "NOT_UNLOCKED" });
    const cool = interiorOutcome({ interior: start }, { rooms: start.rooms, lighting: { ...start.lighting, mood: "COOL" } }, owns(["COOL"]));
    expect("interior" in cool && cool.interior.lighting.mood).toBe("COOL");
    // A save already set to a mood its captain never learned keeps it through any other change, and may go back to Warm.
    const dim: ShipInterior = { ...start, lighting: { ...start.lighting, mood: "DIM" } };
    const kept = lit(dim, "DIM", "ROSE");
    expect("interior" in kept && kept.interior.lighting).toEqual({ mood: "DIM", accent: "ROSE" });
    expect("interior" in lit(dim, "WARM")).toBe(true);
    expect(lit(dim, "VIVID")).toEqual({ refusal: "NOT_UNLOCKED" });
  });
});

describe("every style of every room", () => {
  for (const design of Object.values(CONTENT.rooms)) for (const style of design.styles) {
    test(`${design.id} ${style.name}: passes every rule alone, at every doorway of the starter helm, and within the caps`, () => {
      const start = starterInterior(), pieces = stylePlacements(design.id, style);
      expect(pieces.length).toBeLessThanOrEqual(PLACEMENT_CAPS.room);
      if (design.role === "HELM") {
        expect(interiorBlockers({ ...start, rooms: [{ design: design.id, placement: { position: [0, 0], rotation: 0 } }], placements: pieces }, { capacity: 2 })).toEqual([]);
        return;
      }
      const helm = start.placements.filter(p => p.room === BRIDGE);
      const library: ShipInterior = { ...start, rooms: [start.rooms[0]!, { design: design.id, placement: null }], placements: [...helm, ...pieces] };
      expect(interiorBlockers(library, { capacity: 2 })).toEqual([]);
      const seats = ([0, 1, 2, 3] as const).flatMap(rotation => attachmentOptions(library, design.id, rotation));
      expect(seats.length).toBeGreaterThan(0);
      for (const seat of seats)
        expect(interiorBlockers({ ...library, rooms: [library.rooms[0]!, { design: design.id, placement: seat.placement }] }, { capacity: 2 }).map(b => `${b.code} ${b.placements}`), seat.label).toEqual([]);
    });
  }

  test("a room's other style asks for pieces a captain who learned the room doesn't own yet", () => {
    for (const design of Object.values(CONTENT.rooms)) {
      const owned = ownedDecor({ ROOM: [design.id], DECOR: [] }), other = design.styles[1]!;
      const missing = new Set(other.placements.map(p => p.item).filter(item => !owned.has(item)));
      expect(missing.size, design.id).toBeGreaterThanOrEqual(1);
      expect(missing.size, design.id).toBeLessThanOrEqual(5);
    }
  });
});

describe("the starter ship", () => {
  test("comes furnished: its helm room styled with the helm, the transporter and the arcade cabinet; its room styled in the library", () => {
    const start = starterInterior(), layout = interiorLayout(start);
    expect(interiorBlockers(start, { capacity: 2 })).toEqual([]);
    expect(layout.placed.map(each => each.item.role)).toEqual(expect.arrayContaining(["HELM", "TRANSPORTER", "ARCADE"]));
    expect(layout.placed.filter(each => !each.item.role).length).toBeGreaterThan(3);
    expect(start.placements.filter(p => p.room === LOUNGE)).toHaveLength(defaultStyle(LOUNGE).placements.length);
    for (const p of start.placements) expect(ownedDecor({ ROOM: [BRIDGE, LOUNGE], DECOR: [] }).has(p.item), p.item).toBe(true);
  });
});
