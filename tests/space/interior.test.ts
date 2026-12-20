import { describe, expect, test } from "bun:test";
import { cabinWalkable, inRoom } from "../../src/shared/cabin-walk";
import { inWorld } from "../../src/shared/boom-eye";
import { CONTENT, SHIP_STOCK, STARTER_HELM, STARTER_ROOM } from "../../src/shared/content";
import { OUTWARD, planeOf, type RoomDesign } from "../../src/shared/room-kit";
import {
  BLOCKER_CODES, INTERIOR_POSITION_BOUND, MAX_ROOM_INSTANCES,
  attachmentOptions, connectedToHelm, interiorBlockers, interiorLayout, interiorPackId, interiorPartLayout, interiorParts, interiorPartsOf,
  defaultStyle, isInterior, isInteriorDraft, rotateSide, starterInterior, stylePlacements, swapHelm, transformDeck,
  type BlockerCode, type QuarterTurn, type RoomPlacement, type ShipInterior,
} from "../../src/shared/interior";
import { cabinCameraSpace, cabinWorld } from "../../src/shared/space";
import { cabinRoute, deckNear } from "./cabin-route";

const designs = Object.values(CONTENT.rooms);
const helms = designs.filter(design => design.role === "HELM");
const rooms = designs.filter(design => design.role === "ROOM");
const ORIGIN: RoomPlacement = { position: [0, 0], rotation: 0 };
/** Plenty of berths: tests that are not about capacity do not trip over it. */
const ROOMY = { capacity: MAX_ROOM_INSTANCES };
const codes = (interior: ShipInterior, capacity = MAX_ROOM_INSTANCES) => interiorBlockers(interior, { capacity }).map(blocker => blocker.code);

/** Every owned room, none placed, around `helm` placed at the origin in its default style. */
function library(helm: string = STARTER_HELM): ShipInterior {
  return { lighting: starterInterior().lighting, rooms: [...helms.filter(h => h.id !== helm).map(h => ({ design: h.id, placement: null })), { design: helm, placement: ORIGIN }, ...rooms.map(r => ({ design: r.id, placement: null }))],
    placements: stylePlacements(helm, defaultStyle(helm)) };
}
/** The helm alone in its default style, with nothing else owned. */
function bare(helm: string = STARTER_HELM): ShipInterior { return { ...starterInterior(), rooms: [{ design: helm, placement: ORIGIN }], placements: stylePlacements(helm, defaultStyle(helm)) }; }
function place(interior: ShipInterior, design: string, placement: RoomPlacement | null): ShipInterior {
  return { ...interior, rooms: interior.rooms.some(r => r.design === design) ? interior.rooms.map(r => r.design === design ? { ...r, placement } : r) : [...interior.rooms, { design, placement }] };
}
/** `design` seated at the first doorway that leaves the interior without a blocker. */
function addRoom(interior: ShipInterior, design: string, capacity = MAX_ROOM_INSTANCES): ShipInterior {
  const draft = place(interior, design, null);
  for (const rotation of [0, 1, 2, 3] as const) for (const option of attachmentOptions(draft, design, rotation)) {
    const next = place(draft, design, option.placement);
    if (interiorBlockers(next, { capacity }).length === 0) return next;
  }
  throw new Error(`No valid attachment for ${design}`);
}

describe("modular cabin assemblies", () => {
  for (const helm of helms) {
    test(`${helm.id}: the permanent helm keeps pad and controls safe without rooms, and looks ahead through glass`, () => {
      const empty = bare(helm.id), { cabin, modules, placed, helm: anchor } = interiorLayout(empty), room = cabin.rooms[0]!;
      expect(anchor).toBe(helm.id);
      expect(modules.map(m => m.id)).toEqual([helm.id]);
      // A window in the fore wall, ahead of whoever stands at the helm.
      expect(cabin.viewports.some(v => v.side === "FORE" && v.at > cabin.helm[2] && v.from <= cabin.helm[0] && v.to >= cabin.helm[0])).toBe(true);
      expect(inRoom(room, cabin.pad[0], cabin.pad[2], 0.3)).toBe(true);
      expect(cabinWalkable(cabin, cabin.pad[0], cabin.pad[2])).toBe(true);
      expect(cabinWalkable(cabin, cabin.helm[0], cabin.helm[2])).toBe(true);
      expect(cabinWorld(cabin).stuck([...cabin.pad])).toBe(false);
      expect(cabinWorld(cabin).stuck([...cabin.helm])).toBe(false);
      for (const metres of [0.5, 1, 1.5, 2]) expect(cabinWorld(cabin).stuck([cabin.pad[0] + Math.sin(cabin.padYaw) * metres, cabin.floor, cabin.pad[2] + Math.cos(cabin.padYaw) * metres]), `${helm.id} pad faces a wall`).toBe(false);
      expect(cabinRoute(cabin, [...cabin.pad], [...cabin.helm]).length).toBeGreaterThan(1);
      expect(placed.length).toBe(defaultStyle(helm.id).placements.length);
      expect(placed.every(each => each.placement.room === helm.id)).toBe(true);
      expect(cabin.doors).toHaveLength(0);
      expect(connectedToHelm(interiorLayout(empty))).toEqual(new Set([helm.id]));
    });
  }

  /** Every port lies in a wall of the authored room itself, never through a window or a corner. */
  test("doorways sit in the furnished room's own walls, clear of windows and corners", () => {
    for (const d of designs) {
      const [x0, z0, x1, z1] = d.box;
      expect(d.ports.length, d.id).toBeGreaterThan(0);
      for (const port of d.ports) {
        const [nx, nz] = OUTWARD[port.side], along = nx ? port.at[1] : port.at[0], [a, b] = nx ? [z0, z1] : [x0, x1];
        expect(Math.abs((nx ? port.at[0] : port.at[1]) - (nx > 0 ? x1 : nx < 0 ? x0 : nz > 0 ? z1 : z0) - (nx || nz) * 0.1), `${d.id} ${port.id}`).toBeLessThan(1e-9);
        expect(along - port.width / 2, `${d.id} ${port.id}`).toBeGreaterThanOrEqual(a + (d.chamfer ?? 0.15));
        expect(along + port.width / 2, `${d.id} ${port.id}`).toBeLessThanOrEqual(b - (d.chamfer ?? 0.15));
        for (const w of d.windows) if (w.side === port.side) expect(w.to <= along - port.width / 2 || w.from >= along + port.width / 2, `${d.id} ${port.id}`).toBe(true);
      }
    }
  });

  for (const d of designs) {
    test(`${d.id}: every doorway walks into the furnished room and every helm accepts it`, () => {
      const local = interiorPartLayout({ design: d.id, openPorts: d.ports.map(p => p.id) });
      const core = deckNear(local.cabin, [(d.box[0] + d.box[2]) / 2, local.floor, (d.box[1] + d.box[3]) / 2]);
      for (const port of d.ports) {
        const [nx, nz] = OUTWARD[port.side];
        const entrance: [number, number, number] = [port.at[0] - nx * 0.5, local.floor, port.at[1] - nz * 0.5];
        expect(cabinWalkable(local.cabin, entrance[0], entrance[2])).toBe(true);
        expect(cabinRoute(local.cabin, entrance, core).length).toBeGreaterThan(1);
        const closed = interiorPartLayout({ design: d.id, openPorts: [] });
        const across: [number, number, number] = [port.at[0] + nx * 0.5, local.floor, port.at[1] + nz * 0.5];
        expect(cabinWorld(local.cabin).clearSweep(entrance, across)).toBe(true);
        expect(cabinWorld(closed.cabin).clearSweep(entrance, across)).toBe(false);
      }
      if (d.role === "HELM") return;
      for (const helm of helms) {
        const interior = addRoom(bare(helm.id), d.id, 2);
        const layout = interiorLayout(interior);
        expect(interiorBlockers(interior, { capacity: SHIP_STOCK.capacity })).toEqual([]);
        expect(layout.connections).toHaveLength(1);
        const module = layout.modules.find(m => m.id === d.id)!;
        const [x, z] = transformDeck([core[0], core[2]], module.placement);
        expect(cabinRoute(layout.cabin, [...layout.cabin.pad], [x, layout.floor, z]).length).toBeGreaterThan(1);
        expect(new Set(layout.cabin.rooms.map(r => r.id)).size).toBe(layout.cabin.rooms.length);
      }
    });
  }

  test("a branch and a bend use real quarter turns, not an aft-only chain", () => {
    let interior = addRoom(library(), "CONSERVATORY");
    const hub = interiorLayout(interior).modules.find(m => m.id === "CONSERVATORY")!;
    const free = hub.ports.filter(p => !hub.openPorts.includes(p.id));
    expect(free.length).toBeGreaterThanOrEqual(2);
    const fit = (design: string, port: string) => ([0, 1, 2, 3] as const).flatMap(turn => attachmentOptions(interior, design, turn))
      .find(o => o.parentId === "CONSERVATORY" && o.port === port && interiorBlockers(place(interior, design, o.placement), ROOMY).length === 0)!;
    const bend = fit("QUARTERS", free[0]!.id);
    expect(bend).toBeDefined();
    interior = place(interior, "QUARTERS", bend.placement);
    const branch = fit("WORKSHOP", free[1]!.id);
    expect(branch).toBeDefined();
    interior = place(interior, "WORKSHOP", branch.placement);
    expect(interiorBlockers(interior, ROOMY)).toEqual([]);
    expect(new Set([bend.placement.rotation, branch.placement.rotation]).size).toBe(2);
    const layout = interiorLayout(interior);
    expect(layout.connections).toHaveLength(3);
    expect(layout.modules.find(m => m.id === "CONSERVATORY")!.openPorts).toHaveLength(3);
    for (const id of ["QUARTERS", "WORKSHOP"]) {
      const box = layout.cabin.rooms.find(room => room.id === id)!.box;
      const point = deckNear(layout.cabin, [(box[0] + box[2]) / 2, layout.floor, (box[1] + box[3]) / 2]);
      expect(cabinRoute(layout.cabin, [...layout.cabin.pad], point).length).toBeGreaterThan(1);
    }
    // Ignoring the selected room frees its currently occupied socket during Move/Rotate.
    expect(attachmentOptions(interior, "QUARTERS", bend.placement.rotation).some(o => o.parentId === "CONSERVATORY" && o.port === free[0]!.id)).toBe(true);
    const detached = place(interior, "CONSERVATORY", null);
    expect(codes(detached)).toContain("NOT_CONNECTED");
    expect(detached.rooms.find(r => r.design === "QUARTERS")!.placement).not.toBeNull();
  });

  for (const d of designs) {
    test(`${d.id}: every quarter turn transforms shell pieces, placed pieces, windows and physical room boundaries together`, () => {
      for (const rotation of [0, 1, 2, 3] as const) {
        const placement: RoomPlacement = { position: [30, -30], rotation };
        const draft: ShipInterior = { ...starterInterior(), rooms: [{ design: d.id, placement }], placements: stylePlacements(d.id, defaultStyle(d.id)) };
        const layout = interiorLayout(draft);
        const module = layout.modules.find(m => m.id === d.id)!;
        expect(module.ports.map(p => p.at)).toEqual(d.ports.map(p => transformDeck(p.at, placement)));
        for (const [index, original] of d.pieces.entries()) {
          const piece = layout.pieces.filter(p => p.space === d.id)[index]!;
          const a = transformDeck([original.box[0], original.box[1]], placement), b = transformDeck([original.box[2], original.box[3]], placement);
          expect(piece.box).toEqual([Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]);
          expect(piece.face).toBe(rotateSide(original.face, rotation));
          expect(piece.yaw).toBe(original.yaw);
        }
        for (const original of defaultStyle(d.id).placements) {
          const each = layout.placed.find(p => p.placement.id === original.id)!, [x, z] = transformDeck(original.at, placement);
          expect([each.position[0], each.position[2]]).toEqual([x, z]);
          expect(each.yaw).toBeCloseTo(original.turn * Math.PI / 180 + rotation * Math.PI / 2, 10);
        }
        // A blocking piece's collision turns with its room: the furniture box round each placed body stays in the room.
        const [rx0, rz0, rx1, rz1] = layout.cabin.rooms[0]!.box;
        for (const piece of layout.cabin.furniture.filter(f => f.placement)) {
          const [x, z] = [(piece.box[0] + piece.box[2]) / 2, (piece.box[1] + piece.box[3]) / 2];
          expect(x > rx0 && x < rx1 && z > rz0 && z < rz1, `${d.id} ${piece.placement}`).toBe(true);
        }
        for (const original of d.cabin.viewports) {
          const side = rotateSide(original.side, rotation), axis = OUTWARD[side][0] ? 1 : 0;
          const a = transformDeck(OUTWARD[original.side][0] ? [original.at, original.from] : [original.from, original.at], placement);
          const b = transformDeck(OUTWARD[original.side][0] ? [original.at, original.to] : [original.to, original.at], placement);
          expect(layout.cabin.viewports).toContainEqual({ ...original, side, at: a[axis ? 0 : 1]!, from: Math.min(a[axis]!, b[axis]!), to: Math.max(a[axis]!, b[axis]!) });
        }
        for (const room of d.cabin.rooms) {
          const [x, z] = transformDeck([(room.box[0] + room.box[2]) / 2, (room.box[1] + room.box[3]) / 2], placement);
          expect(layout.cabin.rooms.some(r => r.id.startsWith(d.id) && inRoom(r, x, z, 0.3))).toBe(true);
        }
      }
    });
  }
});

describe("interior blockers", () => {
  const stock = { capacity: SHIP_STOCK.capacity };
  const roomed = () => addRoom(bare(), STARTER_ROOM, 2);

  test("a committed starter ship and a freshly granted one have no blockers", () => {
    expect(interiorBlockers(starterInterior(), stock)).toEqual([]);
    expect(interiorBlockers(roomed(), stock)).toEqual([]);
  });

  test("HELM_MISSING: no helm placed, and nothing else is called disconnected", () => {
    const draft: ShipInterior = { ...starterInterior(), rooms: [{ design: STARTER_HELM, placement: null }, { design: STARTER_ROOM, placement: ORIGIN }] };
    expect(interiorBlockers(draft, stock)).toMatchObject([{ code: "HELM_MISSING", rooms: [], placements: [] }]);
    expect(interiorBlockers({ ...draft, rooms: [], placements: [] }, stock).map(b => b.code)).toEqual(["HELM_MISSING"]);
  });

  test("OVER_CAPACITY: placed rooms, helm included, against the capacity", () => {
    const blockers = interiorBlockers(roomed(), { capacity: 1 });
    expect(blockers as unknown).toEqual([{ code: "OVER_CAPACITY", message: "Too many rooms (2/1)", rooms: [], placements: [] }]);
    expect(codes(place(roomed(), "QUARTERS", null), 1)).toEqual(["OVER_CAPACITY"]);
    const stored = place(bare(), STARTER_ROOM, null);
    expect(interiorBlockers(stored, { capacity: 1 })).toEqual([]);
  });

  test("DOORWAY_SHARED: two rooms on one doorway", () => {
    const draft = place(bare(), "LOUNGE", null);
    const first = attachmentOptions(draft, "LOUNGE", 0).find(o => o.parentId === STARTER_HELM)!;
    const second = attachmentOptions(draft, "QUARTERS", 0).find(o => o.parentId === STARTER_HELM && o.port === first.port)!;
    const shared = place(place(draft, "LOUNGE", first.placement), "QUARTERS", second.placement);
    const blockers = interiorBlockers(shared, { capacity: 3 });
    expect(blockers.find(b => b.code === "DOORWAY_SHARED")).toMatchObject({ rooms: [STARTER_HELM], placements: [] });
  });

  test("DOORWAY_OBSTRUCTED: furniture standing in an open doorway", () => {
    const source = CONTENT.rooms.LOUNGE!, port = source.ports[0]!;
    const [x, z] = port.at, id = "TEST_BLOCKED_ROOM";
    const blocked: RoomDesign = { ...source, id, name: "Blocked room", pieces: [...source.pieces, { kind: "TABLE", box: [x - 0.4, z - 0.4, x + 0.4, z + 0.4], height: 0.8, face: "AFT" }] };
    (CONTENT.rooms as Record<string, RoomDesign>)[id] = blocked;
    try {
      const draft = place(bare(), id, null);
      const option = attachmentOptions(draft, id, 0).find(o => o.childPort === port.id) ?? ([1, 2, 3] as const).flatMap(turn => attachmentOptions(draft, id, turn)).find(o => o.childPort === port.id)!;
      expect(option).toBeDefined();
      const blockers = interiorBlockers(place(draft, id, option.placement), stock);
      expect(blockers.find(b => b.code === "DOORWAY_OBSTRUCTED")).toMatchObject({ rooms: [id], placements: [] });
    } finally {
      delete (CONTENT.rooms as Record<string, RoomDesign>)[id];
    }
  });

  test("simultaneous blockers are all listed, in the fixed order", () => {
    const draft: ShipInterior = { ...starterInterior(), rooms: [
      { design: "BRIDGE", placement: { position: [0, 2], rotation: 0 } }, { design: "COCKPIT", placement: ORIGIN },
      { design: "LOUNGE", placement: ORIGIN }, { design: "QUARTERS", placement: { position: [60, 60], rotation: 2 } },
    ], placements: [] };
    const found = codes(draft, 2).filter(code => BLOCKER_CODES.indexOf(code) <= BLOCKER_CODES.indexOf("NOT_CONNECTED"));
    for (const code of ["HELM_EXTRA", "HELM_MOVED", "OVER_CAPACITY", "OVERLAP", "NOT_CONNECTED"] as BlockerCode[]) expect(found, code).toContain(code);
    const order = found.map(code => BLOCKER_CODES.indexOf(code));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(interiorBlockers(draft, { capacity: 2 }).find(b => b.code === "HELM_MOVED")!.rooms).toEqual(["BRIDGE"]);
    expect(interiorBlockers(draft, { capacity: 2 }).filter(b => b.code === "NOT_CONNECTED").map(b => b.rooms[0])).toEqual(["LOUNGE", "QUARTERS"]);
  });

});

describe("attachments and helm swaps", () => {

  for (const next of helms) {
    test(`swapHelm to ${next.id} keeps every room connected`, () => {
      const start = addRoom(addRoom(library(), "CONSERVATORY"), "LOUNGE");
      const swapped = swapHelm(start, next.id);
      const placedHelms = swapped.rooms.filter(r => CONTENT.rooms[r.design]!.role === "HELM" && r.placement);
      expect(placedHelms).toEqual([{ design: next.id, placement: ORIGIN }]);
      expect(swapped.rooms.map(r => r.design).sort()).toEqual(start.rooms.map(r => r.design).sort());
      expect(interiorBlockers(swapped, ROOMY)).toEqual([]);
      const layout = interiorLayout(swapped);
      expect(layout.helm).toBe(next.id);
      expect(layout.connections).toHaveLength(interiorLayout(start).connections.length);
      expect(connectedToHelm(layout)).toEqual(new Set(layout.modules.map(m => m.id)));
      expect(swapHelm(swapped, STARTER_HELM).rooms.find(r => r.design === STARTER_HELM)!.placement).toEqual(ORIGIN);
    });
  }

});

describe("schema", () => {
  // The starter interior (STARTER_HELM, STARTER_ROOM, STARTER_ARCADE) is authored: a new captain's ship lays out with it
  // through the same save-data guard, so a bad id here would refuse every new ship.
  test("the starter interior is valid interior data", () => {
    expect(() => interiorLayout(starterInterior())).not.toThrow();
  });
  test("invalid drafts are refused before they are laid out", () => {
    const starter = addRoom(bare(), STARTER_ROOM, 2), original = starter.rooms.find(r => r.design === STARTER_ROOM)!;
    const invalid: unknown[] = [
      null, { ...starter, extra: 1 }, { ...starter, rooms: [...starter.rooms, original] },
      { ...starter, rooms: [{ ...original, design: "MISSING" }] }, { ...starter, rooms: [{ ...original, id: "bad_id" }] },
      ...[NaN, Infinity, -Infinity, INTERIOR_POSITION_BOUND + 1].map(x => place(starter, STARTER_ROOM, { position: [x, 0], rotation: 0 })),
      ...[-1, 0.5, 4].map(rotation => place(starter, STARTER_ROOM, { position: [0, 0], rotation: rotation as QuarterTurn })),
      { ...starter, rooms: [{ ...original, placement: { position: new Array(2), rotation: 0 } }] },
      { ...starter, lighting: { mood: "WARM", accent: "toString" } },
      { ...starter, rooms: Array.from({ length: MAX_ROOM_INSTANCES + 1 }, () => ({ ...original, placement: null })) },
    ];
    const piece = starter.placements[0]!;
    invalid.push(
      { ...starter, placements: [...starter.placements, piece] },
      { ...starter, placements: [{ ...piece, item: "MISSING" }] }, { ...starter, placements: [{ ...piece, room: "LOFT" }] },
      { ...starter, placements: [{ ...piece, id: "Bad Id" }] }, { ...starter, placements: [{ ...piece, turn: 360 }] },
      { ...starter, placements: [{ ...piece, at: [Infinity, 0] }] }, { ...starter, placements: [{ ...piece, extra: 1 }] },
    );
    for (const value of invalid) expect(isInterior(value)).toBe(false);
    expect(isInterior(place(starter, STARTER_ROOM, { position: [INTERIOR_POSITION_BOUND, 0], rotation: 0 }))).toBe(true);
    expect(isInterior(place(starter, STARTER_ROOM, { position: [80, 80], rotation: 0 }))).toBe(true);
    // The plan's draft is the rooms and the lighting alone.
    expect(isInteriorDraft({ rooms: starter.rooms, lighting: starter.lighting })).toBe(true);
    expect(isInteriorDraft(starter)).toBe(false);
  });
});

describe("interior packs", () => {
  test("pack residency keeps authored cores independent of socket masks", () => {
    const interior = addRoom(bare(), STARTER_ROOM, 2), parts = interiorPartsOf(interior);
    const catalogue = interiorParts(), keys = catalogue.map(interiorPackId);
    expect(new Set(keys).size).toBe(keys.length);
    for (const part of parts) expect(keys).toContain(interiorPackId(part));
    const mixed = place(interior, "QUARTERS", { position: [80, 80], rotation: 1 });
    const cores = interiorPartsOf(mixed).filter(part => part.component === "CORE");
    expect(cores).toHaveLength(3);
    expect(new Set(cores.map(interiorPackId)).size).toBe(3);
    const closed = interiorPartsOf(mixed).filter(part => part.design === "QUARTERS");
    expect(new Set(closed.map(interiorPackId)).size).toBe(1 + CONTENT.rooms.QUARTERS!.ports.length);
    for (const module of interiorLayout(mixed).modules) {
      const components = interiorPartsOf(mixed).filter(part => part.design === module.id);
      expect(components.filter(part => part.component === "CORE")).toHaveLength(1);
      expect(components.filter(part => part.component === "SEAL").map(part => part.port).sort())
        .toEqual(module.definition.ports.filter(port => !module.openPorts.includes(port.id)).map(port => port.id).sort());
      for (const component of components) expect(component.placement).toEqual(module.placement);
    }
    expect(interiorPartLayout({ design: "LOUNGE", openPorts: [] }).cabin.doors).toHaveLength(0);
  });

});

describe("windows look out of the hull", () => {
  for (const design of designs.filter(each => each.windows.length)) {
    test(`${design.id}: in every turn, a room standing at a window seals it, and it looks out again once the room is away`, () => {
      const other = rooms.find(each => each.id !== design.id)!;
      for (const rotation of [0, 1, 2, 3] as const) for (const k of design.windows.keys()) {
        const alone: ShipInterior = { ...starterInterior(), rooms: [{ design: design.id, placement: { position: [0, 0], rotation } }], placements: [] };
        const open = interiorLayout(alone), room = open.spaces[0]!, w = room.windows[k]!;
        expect(open.modules[0]!.sealedWindows).toEqual([]);
        expect(open.cabin.viewports).toHaveLength(design.windows.length);
        // `other` unturned, its near wall's face `gap` m out from the window's, centred on it.
        const facing = (gap: number): ShipInterior => {
          const plane = planeOf(room, w.side), [nx, nz] = OUTWARD[w.side], [ox0, oz0, ox1, oz1] = other.box, mid = (w.from + w.to) / 2;
          const position: [number, number] = nx ? [nx > 0 ? plane + gap - ox0 : plane - gap - ox1, mid - (oz0 + oz1) / 2]
            : [mid - (ox0 + ox1) / 2, nz > 0 ? plane + gap - oz0 : plane - gap - oz1];
          return { ...alone, rooms: [...alone.rooms, { design: other.id, placement: { position, rotation: 0 } }] };
        };
        const walled = facing(0.2), layout = interiorLayout(walled), module = layout.modules.find(m => m.id === design.id)!;
        expect(module.sealedWindows, `${design.id} turned ${rotation}: window ${k}`).toContain(k);
        expect(layout.spaces.find(space => space.id === design.id)!.windows).toEqual(room.windows.filter((_, j) => !module.sealedWindows.includes(j)));
        expect(layout.cabin.viewports).toHaveLength(layout.spaces.reduce((sum, space) => sum + space.windows.length, 0));
        expect(interiorPartsOf(walled).flatMap(part => part.design === design.id && part.component === "DEADLIGHT" ? [part.window] : [])).toEqual([...module.sealedWindows]);
        expect(interiorLayout(facing(3)).modules.find(m => m.id === design.id)!.sealedWindows).not.toContain(k);
      }
    });
  }
  test("a porthole beside a doorway is sealed while a room is joined there, and looks out again once it leaves", () => {
    const joined = addRoom(bare(), "CREW_CABIN"), crew = interiorLayout(joined).modules.find(m => m.id === "CREW_CABIN")!;
    const porthole = CONTENT.rooms.CREW_CABIN!.windows.findIndex(w => w.round);
    expect(crew.openPorts).toContain(CONTENT.rooms.CREW_CABIN!.windows[porthole]!.side);
    expect(crew.sealedWindows).toEqual([porthole]);
    expect(interiorPartsOf(joined).some(part => part.design === "CREW_CABIN" && part.component === "DEADLIGHT" && part.window === porthole)).toBe(true);
    const apart = place(joined, STARTER_HELM, null);
    expect(interiorLayout(apart).modules.find(m => m.id === "CREW_CABIN")!.sealedWindows).toEqual([]);
    expect(interiorPartsOf(apart).some(part => part.component === "DEADLIGHT")).toBe(false);
  });
  test("every window has its deadlight in the pack catalogue", () => {
    const keys = new Set(interiorParts().map(interiorPackId));
    for (const design of designs) for (const window of design.windows.keys()) expect(keys).toContain(interiorPackId({ design: design.id, component: "DEADLIGHT", window }));
  });
});

describe("rounded helms", () => {
  for (const helm of helms.filter(design => design.bowRadius)) {
    test(`${helm.id}: walkers and camera stay within the canopy without cutting aft corners`, () => {
      const { cabin } = interiorLayout(bare(helm.id)), room = cabin.rooms[0]!;
      const [x0, z0, x1, z1] = room.box, r = room.bowRadius!, y = cabin.floor + 1.5, bounds = cabinCameraSpace(cabin).bounds;
      for (const sign of [-1, 1]) {
        const cx = sign < 0 ? x0 + r : x1 - r, cz = z1 - r;
        for (const angle of [0.2, Math.PI / 4, 1.3]) {
          const at = (reach: number): [number, number] => [cx + sign * Math.cos(angle) * reach, cz + Math.sin(angle) * reach];
          const [ix, iz] = at(r - 0.31), [ox, oz] = at(r + 0.05);
          expect(inRoom(room, ix, iz, 0.3)).toBe(true);
          expect(inWorld(bounds, [ox, y, oz])).toBe(false);
        }
        expect(inRoom(room, sign < 0 ? x0 + 0.35 : x1 - 0.35, z0 + 0.35, 0.3)).toBe(true);
      }
    });
  }
});
