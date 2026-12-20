// Real merchant and cabin commands cross shard authority; no editor session grants mutation permission.
import { fightShip } from "../harness/combat";
import { afterAll, afterEach, expect, test } from "bun:test";
import { EARTH } from "../harness/system";
import { CONTENT, SHIP_STOCK, STARTER_HELM, STARTER_HULL, STARTER_ROOM } from "../../src/shared/content";
import { cabinOf, cabinWorld, SOL } from "../../src/shared/space";
import {
    attachmentOptions, defaultStyle, interiorBlockers, snapPlacement, starterInterior, swapHelm,
    type Placement, type QuarterTurn, type RoomInstance, type ShipInterior,
} from "../../src/shared/interior";
import { ownedDecor } from "../../src/shared/ship-refit";
import { roomedInterior } from "../harness/roomed-interior";
import { deckNear } from "../space/cabin-route";
import { add, normalize, restingState, scale, sub } from "../../src/shared/flight";
import { SOL_REGION_EDGES } from "../../src/shared/deep-space";
import { flightPathState } from "../../src/shared/flight-path";
import { quatYaw } from "../../src/shared/protocol/entities";
import { SPACE_COMMANDS } from "../../src/shared/protocol/space";
import { ZONE_COMMANDS } from "../../src/shared/protocol/zone";
import { addItems, type Character } from "../../src/server/character/character";
import { countItem } from "../../src/shared/loadout";
import { saveShip, shipOf } from "../../src/server/system/ships";
import type { SystemShard } from "../../src/server/system/shard";
import type { ZoneShard } from "../../src/server/zone/shard";
import { captain, startGame } from "../harness/game";
import { beamAboard } from "../harness/boarding";
import type { Harness, ScriptedClient } from "../harness";
import { npcAt, standAt } from "../harness/zone";

// One booted game serves the file: each test brings its own character and disconnects it afterwards.
let h: Harness, visitors = 0;
const roster: { close(): void }[] = [];
afterAll(() => h?.stop());
afterEach(() => {
  for (const client of roster.splice(0)) client.close();
  h?.advance(100);
});
const visit = async (base = "Ada") => {
  h ??= await startGame();
  const client = await h.newPlayer(captain(base, visitors++));
  roster.push(client);
  return client;
};
const VENDOR = "FARADAY_SHIPWRIGHTS";

const ZONE = { kind: "ZONE", id: "FARADAY_STATION" } as const;

async function atOwen() {
  const client = await visit(), p = h.shard<ZoneShard>(ZONE).players.get(client.id)!;
  client.dev("zone.god", { on: true });
  expect(interior(client, roomedInterior()).status).toBe("APPLIED");
  standAt(h, client, npcAt("FARADAY_SHIPWRIGHT"));
  return { client, p, c: p.c };
}
function board(client: ScriptedClient) {
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  return h.shard<SystemShard>(EARTH);
}
async function aboard() {
  const { client } = await atOwen();
  const system = board(client), p = system.players.get(client.id)!, c = p.character;
  const ship = system.ships.get(p.shipId!)!;
  return { client, system, p, c, ship };
}
function use(client: ScriptedClient, c: Character, item: string) {
  const [stack] = addItems(c, [{ item, quantity: 1 }]);
  expect(client.command("item_use", { instanceId: stack!.instanceId }).status).toBe("APPLIED");
}
/** Painted ships: a second paint of the starter's model, and a larger one with its certificate. */
const NIGHT = "NIGHT_RUNNER_WAYFARER", PIONEER = "ORCHARD_PIONEER", PIONEER_ITEM = `HULL_${PIONEER}`, NIGHT_ITEM = `HULL_${NIGHT}`;
/** The plan's Apply: the rooms and the lighting; the pieces are the ship's own. */
const draft = (next: Pick<ShipInterior, "rooms" | "lighting">) => ({ rooms: next.rooms, lighting: next.lighting });
const interior = (client: ScriptedClient, next: ShipInterior) => client.command("interior_apply", { interior: draft(next) });
/** A piece of `item` near `at` in `room` of `of`, on its grid. */
const piece = (of: ShipInterior, id: string, item: string, room: string, at: readonly [number, number]): Placement =>
  snapPlacement(of, { id, item, room, at, turn: 0 });
/** A dog in the starter room, clear of its furniture. */
const dogIn = (of: ShipInterior, room = STARTER_ROOM): Placement => piece(of, "p-dog", "DECOR_BISCUIT", room, room === STARTER_ROOM ? [-1, 3] : [0, 2]);
const exterior = (client: ScriptedClient, hullId: string) => client.command("exterior_apply", { hullId });
/** What the Ship window opens on: the captain's own ship, given at any time. */
const VIEW: [string, Record<string, unknown>] = ["ship_customize", {}];
const mutations: [string, Record<string, unknown>][] = [
  ["exterior_apply", { hullId: PIONEER }],
  ["interior_apply", { interior: draft(roomedInterior()) }], ["interior_style", { room: STARTER_ROOM, style: defaultStyle(STARTER_ROOM).id }],
];

test.each(["GROUND", "CABIN"] as const)("level-one owners learn upgrades in order in %s and the ship derives the highest learned tier", async scene => {
  const { client, c: owner } = await atOwen();
  const c = scene === "CABIN" ? board(client).players.get(client.id)!.character : owner;
  expect(c.level).toBe(1);
  for (const id of ["CRUISE_ENGINE", "HIGH_OUTPUT_ENGINE", "SHIELD_CAPACITOR", "SHIELD_BANK"]) {
    use(client, c, `BLUEPRINT_${id}`);
    expect(c.unlocks.UPGRADE.has(id)).toBe(true);
    expect(countItem(c, `BLUEPRINT_${id}`)).toBe(0);
    expect(shipOf(h.db, client.id)!.upgrades[CONTENT.upgrades[id]!.kind]).toBe(id);
  }
});

test("a blueprint learned out of order on the ground is refused with TIER_LOCKED and stays in the bag", async () => {
  const { client, c } = await atOwen();
  const [stack] = addItems(c, [{ item: "BLUEPRINT_HIGH_OUTPUT_ENGINE", quantity: 1 }]);
  expect(client.command("item_use", { instanceId: stack!.instanceId })).toMatchObject({ status: "REJECTED", reason: "TIER_LOCKED" });
  expect(c.unlocks.UPGRADE.has("HIGH_OUTPUT_ENGINE")).toBe(false);
  expect(countItem(c, "BLUEPRINT_HIGH_OUTPUT_ENGINE")).toBe(1);
  expect(shipOf(h.db, client.id)!.upgrades).toEqual({});
  // The same stack is learnable once the tier below is, and a tier already learned stays an ordinary refusal.
  use(client, c, "BLUEPRINT_CRUISE_ENGINE");
  expect(client.command("item_use", { instanceId: stack!.instanceId }).status).toBe("APPLIED");
  expect(countItem(c, "BLUEPRINT_HIGH_OUTPUT_ENGINE")).toBe(0);
  expect(shipOf(h.db, client.id)!.upgrades).toEqual({ SPEED: "HIGH_OUTPUT_ENGINE" });
  const [spare] = addItems(c, [{ item: "BLUEPRINT_CRUISE_ENGINE", quantity: 1 }]);
  expect(client.command("item_use", { instanceId: spare!.instanceId })).toMatchObject({ status: "REJECTED", reason: "ALREADY_UNLOCKED" });
  expect(countItem(c, "BLUEPRINT_CRUISE_ENGINE")).toBe(1);
});

test("learning refits the live ship: stats, shields and capacity change without a relog", async () => {
  const { client, c, ship } = await aboard();
  const speed = ship.stats.maxSpeed, shields = ship.maxDefense.shields;
  use(client, c, "BLUEPRINT_CRUISE_ENGINE");
  expect(ship.upgrades).toEqual({ SPEED: "CRUISE_ENGINE" });
  expect(ship.stats.maxSpeed).toBeCloseTo(speed + CONTENT.upgrades.CRUISE_ENGINE!.amount!, 9);
  use(client, c, "BLUEPRINT_SHIELD_CAPACITOR");
  expect(ship.maxDefense.shields).toBe(shields * CONTENT.upgrades.SHIELD_CAPACITOR!.gain!);
  // Capacity is read by the next Apply from the learned line: each tier admits more rooms, in order.
  c.unlocks.ROOM.add("QUARTERS");
  c.unlocks.ROOM.add("WORKSHOP");
  const three = placed(roomedInterior(), "WORKSHOP", 3);
  expect(interior(client, three)).toMatchObject({ status: "REJECTED", reason: "BLOCKED" });
  const wing = addItems(c, [{ item: "BLUEPRINT_CABIN_WING", quantity: 1 }])[0]!;
  expect(client.command("item_use", { instanceId: wing.instanceId })).toMatchObject({ status: "REJECTED", reason: "TIER_LOCKED" });
  use(client, c, "BLUEPRINT_CABIN_EXTENSION");
  expect(ship.upgrades.CABIN).toBe("CABIN_EXTENSION");
  expect(interior(client, three).status).toBe("APPLIED");
  const four = placed(three, "QUARTERS", 5);
  expect(interior(client, four)).toMatchObject({ status: "REJECTED", reason: "BLOCKED" });
  expect(client.command("item_use", { instanceId: wing.instanceId }).status).toBe("APPLIED");
  expect(ship.upgrades.CABIN).toBe("CABIN_WING");
  expect(interior(client, four).status).toBe("APPLIED");
  expect(client.all("ship_customization").at(-1)!.ship.capacity).toBe(CONTENT.upgrades.CABIN_WING!.capacity!);
});

test("wire accepts the captain's own customization in a zone and aboard, never a client-named ship or vendor", () => {
  for (const [op, d] of [VIEW, ...mutations]) {
    for (const commands of [SPACE_COMMANDS, ZONE_COMMANDS]) {
      expect(commands[op]!(d)).toBe(true);
      expect(commands[op]!({ ...d, vendorId: VENDOR })).toBe(false);
      expect(commands[op]!({ ...d, shipId: "another-ship" })).toBe(false);
    }
  }
});

test("every change rechecks combat and destruction after opening at the helm, and the ship's view is still given", async () => {
  const { client, ship } = await aboard();
  expect(client.command("ship_customize", {}).status).toBe("APPLIED");
  const reject = (reason: string) => {
    const saved = shipOf(h.db, client.id);
    for (const [op, d] of mutations) expect(client.command(op, d)).toMatchObject({ status: "REJECTED", reason });
    expect(client.command(...VIEW).status).toBe("APPLIED");
    expect(shipOf(h.db, client.id)).toEqual(saved);
  };
  client.dev("system.helm");
  expect(client.command("ship_customize", {}).status).toBe("APPLIED");
  const shard = h.shard<SystemShard>(EARTH);
  fightShip(shard, ship);
  reject("IN_COMBAT");
  h.advance(100);
  expect(client.all("ship_state").at(-1)!.inCombat).toBe(true);
  shard.enemies.forget(ship.id);
  ship.defense.shields = 0;
  h.advance(100);
  reject("DESTROYED");
});

test.each(["MOVING", "WARP"] as const)(
  "all customization categories work away from docks during %s without repairing or interrupting flight",
  async mode => {
    const { client, c, ship, system } = await aboard();
    for (const item of [PIONEER_ITEM, "BLUEPRINT_CABIN_EXTENSION", "DECOR_BISCUIT"])
      use(client, c, item);
    const earth = SOL_REGION_EDGES.find(edge => edge.regionId === "EARTH")!, luna = SOL_REGION_EDGES.find(edge => edge.regionId === "LUNA")!;
    const mars = SOL.bodies.find(body => body.id === "MARS")!;
    const position = add(earth.center, scale(normalize(sub(earth.center, luna.center)), earth.radius + 5000));
    if (mode === "WARP") {
      client.dev("system.helm");
      client.dev("system.teleport", { position, forward: normalize(sub(mars.position, position)), speed: ship.stats.maxSpeed });
      ship.state.throttle = 1;
      expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
      expect(ship.flightPath?.kind).toBe("WARP");
      expect(client.command("helm_leave", {}).status).toBe("APPLIED");
    } else {
      ship.state = {
        ...restingState(position, [0, 0, 0, 1]),
        throttle: 0.6,
        velocity: [50, 0, 0],
      };
    }
    client.dev("system.helm");
    const pilotId = ship.pilotId;
    ship.defense.shields = ship.maxDefense.shields - 37;
    saveShip(h.db, { ...ship, state: ship.flightPath ? flightPathState(ship.flightPath, ship.flightPath.arrivesAt) : ship.state });
    const state = structuredClone(ship.state), defense = structuredClone(ship.defense);
    const persisted = shipOf(h.db, client.id)!;
    const ride = ship.flightPath, route = structuredClone(ride);
    expect(client.command("ship_customize", {}).status).toBe("APPLIED");
    expect(interior(client, starterInterior()).status).toBe("APPLIED");
    expect(ship.interior.rooms.find(room => room.design === STARTER_ROOM)!.placement).toBeNull();
    expect(ship.state).toEqual(state);
    expect(ship.defense).toEqual(defense);
    expect(ship.flightPath).toBe(ride);
    expect(exterior(client, PIONEER).status).toBe("APPLIED");
    expect(ship.defense).toEqual(defense);
    expect(ship.state).toEqual(state);
    expect(shipOf(h.db, client.id)).toMatchObject({ hull: PIONEER, state: persisted.state, defense: persisted.defense });
    expect(interior(client, roomedInterior()).status).toBe("APPLIED");
    expect(client.command("interior_style", { room: STARTER_ROOM, style: defaultStyle(STARTER_ROOM).id }).status).toBe("APPLIED");
    expect(ship).toMatchObject({ hull: PIONEER, upgrades: { CABIN: "CABIN_EXTENSION" }, state, defense });
    expect(ship.interior.placements.filter(p => p.room === STARTER_ROOM)).toHaveLength(defaultStyle(STARTER_ROOM).placements.length);
    expect(ship.flightPath).toBe(ride);
    expect(ship.flightPath).toEqual(route);
    expect(shipOf(h.db, client.id)).toMatchObject({ state: persisted.state, defense: persisted.defense });
    expect(ship.pilotId).toBe(pilotId);
    expect(system.players.get(client.id)!.frame.id).toBe("SPACE");
    if (ride) {
      h.advance(100);
      expect(ship.flightPath).toBe(ride);
      expect(ship.state).toEqual(flightPathState(ride, h.now()));
    }
  },
);

test("every customization category still requires its unlock away from docks", async () => {
  const { client, ship } = await aboard();
  ship.state.position = [0, 0, 0];
  ship.state.throttle = 0.5;
  const saved = shipOf(h.db, client.id);
  for (const [op, d] of [
    ["exterior_apply", { hullId: PIONEER }],
    ["exterior_apply", { hullId: NIGHT }],
    ["interior_apply", { interior: draft({ ...ship.interior, rooms: [...ship.interior.rooms, { design: "QUARTERS", placement: null }] }) }],
    ["interior_place", { placement: dogIn(ship.interior) }],
  ] as const)
    expect(client.command(op, d)).toMatchObject({ status: "REJECTED", reason: "NOT_UNLOCKED" });
  expect(shipOf(h.db, client.id)).toEqual(saved);
});

test("ground customization persists into boarding and refuses changes during combat", async () => {
  const { client, c, p } = await atOwen();
  for (const item of [PIONEER_ITEM, "BLUEPRINT_CRUISE_ENGINE", "BLUEPRINT_HIGH_OUTPUT_ENGINE", "DECOR_BISCUIT"]) use(client, c, item);
  expect(client.command("ship_customize", {}).status).toBe("APPLIED");
  p.combat.inCombat = true;
  for (const [op, d] of mutations) expect(client.command(op, d)).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
  expect(client.command(...VIEW).status).toBe("APPLIED");
  expect(shipOf(h.db, client.id)!.hull).toBe(STARTER_HULL);
  p.combat.inCombat = false;
  expect(exterior(client, PIONEER).status).toBe("APPLIED");
  // Pieces are placed aboard; on the ground the plan still restyles a room.
  expect(client.command("interior_place", { placement: dogIn(roomedInterior()) })).toMatchObject({ status: "REJECTED", reason: "NOT_ABOARD" });
  expect(client.command("interior_style", { room: STARTER_ROOM, style: defaultStyle(STARTER_ROOM).id }).status).toBe("APPLIED");
  expect(client.all("ship_customization").at(-1)!.ship.upgrades.SPEED).toBe("HIGH_OUTPUT_ENGINE");
  const system = board(client), live = system.ships.get(system.players.get(client.id)!.shipId!)!;
  expect(live.hull).toBe(PIONEER);
  expect(live.upgrades.SPEED).toBe("HIGH_OUTPUT_ENGINE");
  expect(live.interior).toEqual(shipOf(h.db, client.id)!.interior);
});

test("a guest edits only their own ship; host refits preserve the guest pilot and relocate only changed-room occupants", async () => {
  const { client: ada, system, ship } = await aboard();
  // On the ground, a captain's own put-away ship is edited directly.
  const bo = await visit("Bo");
  expect(bo.command("ship_customize", {})).toMatchObject({ status: "APPLIED" });
  expect(bo.all("ship_customization").at(-1)!.ship).toMatchObject({ shipId: shipOf(h.db, bo.id)!.id, hullId: STARTER_HULL });
  expect(exterior(bo, PIONEER)).toMatchObject({ status: "REJECTED", reason: "NOT_UNLOCKED" });
  expect(shipOf(h.db, bo.id)!.hull).toBe(STARTER_HULL);
  board(bo);
  expect(ada.command("party_invite", { targetId: bo.id }).status).toBe("APPLIED");
  expect(bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  expect(beamAboard(h, bo, ada).status).toBe("APPLIED");
  const guest = system.players.get(bo.id)!, own = shipOf(h.db, bo.id)!;
  expect(guest.frame.id).toBe(`cabin:${ship.id}`);
  const host = { hull: ship.hull, upgrades: { ...ship.upgrades }, interior: ship.interior };
  const refits = ada.all("ship_refit").length;
  // The guest's editor is their own ship, not the cabin they stand in; the host's live ship is untouched.
  expect(bo.command("ship_customize", {})).toMatchObject({ status: "APPLIED" });
  expect(bo.all("ship_customization").at(-1)!.ship).toMatchObject({ shipId: own.id, hullId: STARTER_HULL, upgrades: {}, interior: own.interior });
  expect(exterior(bo, NIGHT)).toMatchObject({ status: "REJECTED", reason: "NOT_UNLOCKED" });
  expect(shipOf(h.db, bo.id)).toEqual(own);
  use(bo, guest.character, NIGHT_ITEM);
  expect(exterior(bo, NIGHT).status).toBe("APPLIED");
  expect(shipOf(h.db, bo.id)!.hull).toBe(NIGHT);
  expect({ hull: ship.hull, upgrades: ship.upgrades, interior: ship.interior }).toEqual(host);
  expect(ada.all("ship_refit")).toHaveLength(refits);
  // Piloting the host still edits only the guest's own put-away ship.
  bo.dev("system.helm");
  expect(bo.command("ship_customize", {}).status).toBe("APPLIED");
  expect(bo.all("ship_customization").at(-1)!.ship.shipId).toBe(own.id);
  expect(exterior(bo, NIGHT).status).toBe("APPLIED");
  expect({ hull: ship.hull, upgrades: ship.upgrades, interior: ship.interior }).toEqual(host);
  const context = ship.context, adaPlayer = system.players.get(ada.id)!;
  use(ada, adaPlayer.character, PIONEER_ITEM);
  const offsets = new Map([ada, bo].map(client => [client, client.received.length]));
  // A hull change keeps the cabin and its context and moves nobody.
  expect(exterior(ada, PIONEER).status).toBe("APPLIED");
  expect(ship.hull).toBe(PIONEER);
  expect(ship.context).toBe(context);
  ada.self!.motion.position.forEach((value, axis) => expect(value).toBeCloseTo(cabinOf(ship.interior).pad[axis]!, 5));
  // A helm swap relocates the occupants of the old helm to the new pad.
  adaPlayer.character.unlocks.ROOM.add("COCKPIT");
  expect(interior(ada, swapHelm(ship.interior, "COCKPIT")).status).toBe("APPLIED");
  expect(ship.context).toBe(context);
  expect(ship.pilotId).toBe(bo.id);
  expect(system.players.get(bo.id)!.frame.id).toBe("SPACE");
  expect(system.players.get(ada.id)!.frame.id).toBe(`cabin:${ship.id}`);
  ada.self!.motion.position.forEach((value, axis) => expect(value).toBeCloseTo(cabinOf(ship.interior).pad[axis]!, 5));
  for (const client of [ada, bo]) {
    const refit = client.all("ship_refit").at(-1)!;
    expect(refit.hull).toBe(PIONEER);
  }
  const events = ada.received.slice(offsets.get(ada)!);
  expect(events.findIndex(event => event.op === "player_placed")).toBeGreaterThan(events.findIndex(event => event.op === "ship_refit"));
  expect(bo.received.slice(offsets.get(bo)!).some(event => event.op === "player_placed")).toBe(false);
});

test("using unlocks changes only what they derive, and applying preserves inventory, hull records, stats and pet identity", async () => {
  const { client, system, c, ship } = await aboard();
  for (const item of [PIONEER_ITEM, "BLUEPRINT_CRUISE_ENGINE", "BLUEPRINT_HIGH_OUTPUT_ENGINE", "DECOR_BISCUIT"]) use(client, c, item);
  expect(ship.hull).toBe(STARTER_HULL);
  expect(ship.upgrades).toEqual({ SPEED: "HIGH_OUTPUT_ENGINE" });
  const [salvage] = addItems(c, [{ item: "FUSE_CLIP", quantity: 3 }]);
  const before = structuredClone(c.containers), dog = dogIn(ship.interior);
  expect(client.command("interior_place", { placement: dog }).status).toBe("APPLIED");
  expect(ship.upgrades).toEqual({ SPEED: "HIGH_OUTPUT_ENGINE" });
  expect(ship.stats.maxSpeed).toBeCloseTo(SHIP_STOCK.flight.maxSpeed + CONTENT.upgrades.HIGH_OUTPUT_ENGINE!.amount!, 9);
  expect(system.cabins.pets.get(`cabin:${ship.id}`)!.map(pet => pet.entity.name)).toEqual(["Biscuit"]);
  // The room stored keeps its dog; placed again, the dog is home again.
  expect(interior(client, starterInterior()).status).toBe("APPLIED");
  expect(ship.interior.placements).toContainEqual(dog);
  expect(system.cabins.pets.get(`cabin:${ship.id}`) ?? []).toHaveLength(0);
  expect(interior(client, roomedInterior()).status).toBe("APPLIED");
  expect(system.cabins.pets.get(`cabin:${ship.id}`)).toHaveLength(1);
  expect(exterior(client, PIONEER).status).toBe("APPLIED");
  expect(shipOf(h.db, client.id)).toMatchObject({ hull: PIONEER, upgrades: { SPEED: "HIGH_OUTPUT_ENGINE" } });
  expect(shipOf(h.db, client.id)!.interior.placements).toContainEqual(dog);
  expect(c.containers).toEqual(before);
  expect(c.containers.flat().find(stack => stack?.instanceId === salvage!.instanceId)).toEqual(salvage);
  expect(client.all("ship_customization").at(-1)!.ship.hullId).toBe(PIONEER);
  expect(client.command("interior_remove", { id: dog.id }).status).toBe("APPLIED");
  expect(system.cabins.pets.get(`cabin:${ship.id}`) ?? []).toHaveLength(0);
});

test("shield capacity is derived from learned upgrades and authoritative through refits and damaged saves", async () => {
  const { client, c, ship } = await aboard();
  const baseline = ship.maxDefense.shields;
  use(client, c, "BLUEPRINT_SHIELD_CAPACITOR");
  expect(shipOf(h.db, client.id)!.upgrades.SHIELDS).toBe("SHIELD_CAPACITOR");
  expect(interior(client, ship.interior).status).toBe("APPLIED");
  const upgraded = baseline * CONTENT.upgrades.SHIELD_CAPACITOR!.gain!;
  expect(ship.maxDefense.shields).toBe(upgraded);
  expect(ship.defense.shields).toBe(baseline);
  const damaged = upgraded - 10;
  ship.defense.shields = damaged;
  saveShip(h.db, ship);
  expect(shipOf(h.db, client.id)!.defense.shields).toBe(damaged);
});

test("placing decor cannot consume or unlock a bag item and duplicate use leaves the extra item intact", async () => {
  const { client, c, ship } = await aboard();
  const itemId = "DECOR_FERN", fern = piece(ship.interior, "p-fern", itemId, STARTER_ROOM, [-1, 3]);
  const place = () => client.command("interior_place", { placement: fern });
  const [stack] = addItems(c, [{ item: itemId, quantity: 2 }]);
  expect(place()).toMatchObject({ status: "REJECTED", reason: "NOT_UNLOCKED" });
  expect(countItem(c, itemId)).toBe(2);
  expect(c.unlocks.DECOR.has(itemId)).toBe(false);
  expect(client.command("item_use", { instanceId: stack!.instanceId }).status).toBe("APPLIED");
  expect(countItem(c, itemId)).toBe(1);
  const remaining = c.containers.flat().find(stack => stack?.itemId === itemId)!;
  expect(client.command("item_use", { instanceId: remaining.instanceId })).toMatchObject({ status: "REJECTED", reason: "ALREADY_UNLOCKED" });
  expect(countItem(c, itemId)).toBe(1);
  expect(place().status).toBe("APPLIED");
  expect(countItem(c, itemId)).toBe(1);
  expect(ship.interior.placements).toContainEqual(fern);
});

/** The design seated at a genuinely connected doorway (added to the library first when absent), not a hand-authored placement. */
function placed(base: ShipInterior, design: string, capacity: number = SHIP_STOCK.capacity, rotation: QuarterTurn = 0): ShipInterior {
  const draft: ShipInterior = { ...base, rooms: base.rooms.some(room => room.design === design)
    ? base.rooms.map(room => room.design === design ? { ...room, placement: null } : room) : [...base.rooms, { design, placement: null }] };
  for (const turn of [rotation, 0, 1, 2, 3] as const) for (const option of attachmentOptions(draft, design, turn)) {
    const candidate = { ...draft, rooms: draft.rooms.map(room => room.design === design ? { ...room, placement: option.placement } : room) };
    if (interiorBlockers(candidate, { capacity }).length === 0) return candidate;
  }
  throw new Error("No valid attachment in test fixture");
}

test("whole drafts enforce design entitlements while storing omissions non-destructively", async () => {
  const { client, c } = await atOwen();
  const original = shipOf(h.db, client.id)!;
  const workshop = placed(starterInterior(), "WORKSHOP");
  expect(interior(client, workshop)).toMatchObject({ status: "REJECTED", reason: "NOT_UNLOCKED" });
  expect(shipOf(h.db, client.id)).toEqual(original);
  c.unlocks.ROOM.add("WORKSHOP");
  const unlocks = structuredClone(c.unlocks), inventory = structuredClone(c.containers);
  expect(interior(client, workshop).status).toBe("APPLIED");
  expect(shipOf(h.db, client.id)!.interior.rooms).toEqual([original.interior.rooms[0]!, { design: STARTER_ROOM, placement: null }, workshop.rooms[2]!]);
  expect(interior(client, starterInterior()).status).toBe("APPLIED");
  const stored = shipOf(h.db, client.id)!.interior.rooms;
  expect(stored).toHaveLength(3);
  expect(stored.filter(room => room.placement === null).map(room => room.design).sort()).toEqual([STARTER_ROOM, "WORKSHOP"].sort());
  expect(c.unlocks).toEqual(unlocks);
  expect(c.containers).toEqual(inventory);
});

test("authority rejects schema-invalid drafts as INVALID_INPUT and every layout blocker as BLOCKED, writing nothing", async () => {
  const { client, c } = await atOwen();
  const original = shipOf(h.db, client.id)!, [helm, lounge] = original.interior.rooms as [RoomInstance, RoomInstance];
  c.unlocks.ROOM.add("WORKSHOP");
  c.unlocks.ROOM.add("COCKPIT");
  const at = (design: string, placement: RoomInstance["placement"]) => ({ design, placement });
  const schema: unknown[] = [
    { ...original.interior, rooms: [helm, at(STARTER_ROOM, { position: [NaN, 0], rotation: 0 })] },
    { ...original.interior, rooms: [helm, at(STARTER_ROOM, { position: [257, 0], rotation: 0 })] },
    { ...original.interior, rooms: [helm, at(STARTER_ROOM, { position: [0, 0], rotation: 4 as QuarterTurn })] },
    { ...original.interior, rooms: [helm, at("NO_SUCH_DESIGN", null)] },
    { ...original.interior, rooms: [helm, lounge, lounge] },
    { ...original.interior, lighting: { ...original.interior.lighting, lamp: 100 } },
    { rooms: original.interior.rooms },
    "interior",
  ];
  for (const draft of schema) {
    expect(client.command("interior_apply", { interior: draft })).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
    expect(shipOf(h.db, client.id)).toEqual(original);
  }
  const full = placed(roomedInterior(), "WORKSHOP", 3);
  const blocked: unknown[] = [
    { ...original.interior, rooms: [helm, at(STARTER_ROOM, { position: [200, 200], rotation: 0 })] },
    { ...original.interior, rooms: [helm, at(STARTER_ROOM, { position: [0, 0], rotation: 0 })] },
    { ...original.interior, rooms: [at(STARTER_HELM, { position: [4, 4], rotation: 0 }), lounge] },
    { ...original.interior, rooms: [at(STARTER_HELM, null), lounge] },
    { ...original.interior, rooms: [helm, at("COCKPIT", { position: [0, 0], rotation: 0 }), lounge] },
    full,
  ];
  for (const draft of blocked) {
    expect(client.command("interior_apply", { interior: { rooms: (draft as ShipInterior).rooms, lighting: (draft as ShipInterior).lighting } })).toMatchObject({ status: "REJECTED", reason: "BLOCKED" });
    expect(shipOf(h.db, client.id)).toEqual(original);
  }
  // A draft carrying placements is not the plan's: the pieces are the ship's own.
  expect(client.command("interior_apply", { interior: placed(starterInterior(), "WORKSHOP") })).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
  expect(shipOf(h.db, client.id)).toEqual(original);
});

test("capacity is derived by the server from learned upgrades, never from the client", async () => {
  const { client, c } = await atOwen();
  c.unlocks.ROOM.add("WORKSHOP");
  const original = shipOf(h.db, client.id)!, three = placed(roomedInterior(), "WORKSHOP", 3);
  expect(interiorBlockers(three, { capacity: 3 })).toEqual([]);
  expect(client.command("interior_apply", { interior: draft(three), capacity: 3 })).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
  expect(interior(client, three)).toMatchObject({ status: "REJECTED", reason: "BLOCKED" });
  expect(shipOf(h.db, client.id)).toEqual(original);
  // An in-memory flag the saved record does not have never raises it.
  use(client, c, "BLUEPRINT_CABIN_EXTENSION");
  expect(interior(client, three).status).toBe("APPLIED");
  expect(shipOf(h.db, client.id)!.interior).toEqual(three);
  expect(shipOf(h.db, client.id)!.upgrades.CABIN).toBe("CABIN_EXTENSION");
});

test("learned room blueprints grant one persistent room without automatic placement or duplicate copies", async () => {
  const { client, c } = await atOwen();
  const blueprint = Object.values(CONTENT.items).find(item => item.kind === "ROOM_BLUEPRINT" && item.room === "QUARTERS")!;
  const original = shipOf(h.db, client.id)!;
  use(client, c, blueprint.id);
  expect(c.unlocks.ROOM.has("QUARTERS")).toBe(true);
  expect(shipOf(h.db, client.id)).toEqual(original);
  const next = placed(starterInterior(), "QUARTERS");
  const duplicate = { ...next, rooms: [...next.rooms, { design: "QUARTERS", placement: null }] };
  expect(interior(client, duplicate)).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
  expect(interior(client, next).status).toBe("APPLIED");
  expect(shipOf(h.db, client.id)!.interior.rooms.filter(room => room.design === "QUARTERS")).toHaveLength(1);
  // The blueprint taught the room's furniture as built.
  for (const p of defaultStyle("QUARTERS").placements) expect(ownedDecor(c.unlocks).has(p.item)).toBe(true);
  expect(countItem(c, blueprint.id)).toBe(0);
});

test("a lighting mood is learned for good from its scheme; the cabin is refused one its captain lacks and keeps one it already has", async () => {
  const { client, c } = await atOwen();
  const original = shipOf(h.db, client.id)!;
  const lit = (of: ShipInterior, mood: ShipInterior["lighting"]["mood"], accent = of.lighting.accent): ShipInterior => ({ ...of, lighting: { mood, accent } });
  expect(original.interior.lighting.mood).toBe("WARM");
  expect(interior(client, lit(original.interior, "COOL"))).toMatchObject({ status: "REJECTED", reason: "NOT_UNLOCKED" });
  expect(shipOf(h.db, client.id)).toEqual(original);
  use(client, c, "MOOD_COOL");
  expect(c.unlocks.MOOD.has("COOL")).toBe(true);
  expect(countItem(c, "MOOD_COOL")).toBe(0);
  expect(interior(client, lit(original.interior, "COOL")).status).toBe("APPLIED");
  expect(shipOf(h.db, client.id)!.interior.lighting.mood).toBe("COOL");
  // A save whose cabin is already set to a mood its captain never learned loads with it and keeps it through other changes.
  h.db.query("UPDATE ship_assemblies SET interior = ? WHERE ship_id = ?").run(JSON.stringify(lit(original.interior, "DIM")), original.id);
  const saved = shipOf(h.db, client.id)!.interior;
  expect(saved.lighting.mood).toBe("DIM");
  expect(interior(client, lit(saved, "DIM", "ROSE")).status).toBe("APPLIED");
  expect(shipOf(h.db, client.id)!.interior.lighting).toEqual({ mood: "DIM", accent: "ROSE" });
  expect(interior(client, lit(saved, "VIVID"))).toMatchObject({ status: "REJECTED", reason: "NOT_UNLOCKED" });
});

test("stored rooms keep their pieces, and a pet is only ever in one place", async () => {
  const { client, c, ship, system } = await aboard();
  use(client, c, "DECOR_BISCUIT");
  use(client, c, "BLUEPRINT_CABIN_EXTENSION");
  c.unlocks.ROOM.add("QUARTERS");
  const dog = dogIn(ship.interior);
  expect(client.command("interior_place", { placement: dog }).status).toBe("APPLIED");
  const other = placed({ ...ship.interior, rooms: ship.interior.rooms.map(r => r.design === STARTER_ROOM ? { ...r, placement: null } : r) }, "QUARTERS", 3);
  expect(interior(client, other).status).toBe("APPLIED");
  expect(shipOf(h.db, client.id)!.interior.placements).toContainEqual(dog);
  // The dog stays with its stored room: it can't be placed in the Quarters as well.
  expect(client.command("interior_place", { placement: { ...dogIn(ship.interior, "QUARTERS"), id: "p-dog-2" } })).toMatchObject({ status: "REJECTED", reason: "PET_TWICE" });
  expect(client.command("interior_move", { id: dog.id, room: "QUARTERS", at: dogIn(ship.interior, "QUARTERS").at, turn: 0 }).status).toBe("APPLIED");
  expect(shipOf(h.db, client.id)!.interior.placements.find(p => p.id === dog.id)!.room).toBe("QUARTERS");
  expect(system.cabins.pets.get(`cabin:${ship.id}`)).toHaveLength(1);
});

test("live room storage relocates only that room's occupants and refreshes pets without interrupting flight", async () => {
  const { client: ada, system, p, c, ship } = await aboard();
  use(ada, c, "DECOR_BISCUIT");
  expect(ada.command("interior_place", { placement: dogIn(ship.interior) }).status).toBe("APPLIED");
  const bo = await visit("Bo");
  bo.dev("zone.ship");
  board(bo);
  expect(ada.command("party_invite", { targetId: bo.id }).status).toBe("APPLIED");
  expect(bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  expect(beamAboard(h, bo, ada).status).toBe("APPLIED");
  const guest = system.players.get(bo.id)!, cabin = cabinOf(ship.interior), room = cabin.rooms.find(room => room.id === STARTER_ROOM)!;
  const at = deckNear(cabin, [(room.box[0] + room.box[2]) / 2, cabin.floor, (room.box[1] + room.box[3]) / 2]);
  ada.dev("system.stand", { at: [at[0], at[2]], yaw: 0 });
  bo.dev("system.stand", { at: [cabin.pad[0], cabin.pad[2]], yaw: cabin.padYaw });
  guest.entity.motion.orientation = [0, Math.sin(0.3), 0, Math.cos(0.3)];
  const guestMotion = structuredClone(guest.entity.motion), guestContext = guest.contextId, oldContext = p.contextId;
  ship.state.throttle = 0.5;
  ship.state.velocity = [12, 0, 0];
  const flight = structuredClone(ship.state), defense = structuredClone(ship.defense), original = ship.interior;
  expect(interior(ada, starterInterior()).status).toBe("APPLIED");
  const pad = cabinOf(ship.interior), ahead = (metres: number): [number, number, number] => { const yaw = quatYaw(p.entity.motion.orientation); return [pad.pad[0] + Math.sin(yaw) * metres, pad.floor, pad.pad[2] + Math.cos(yaw) * metres]; };
  expect(p.entity.motion.position).toEqual([...pad.pad]);
  // The reset captain faces open deck, not the wall beside the pad.
  expect(quatYaw(p.entity.motion.orientation)).toBeCloseTo(pad.padYaw, 5);
  for (const metres of [0.5, 1, 1.5, 2]) expect(cabinWorld(pad).stuck(ahead(metres))).toBe(false);
  expect(p.contextId).not.toBe(oldContext);
  expect(guest.entity.motion).toEqual(guestMotion);
  expect(guest.contextId).toBe(guestContext);
  expect(system.cabins.pets.get(`cabin:${ship.id}`) ?? []).toHaveLength(0);
  const ownerContext = p.contextId;
  expect(interior(ada, original).status).toBe("APPLIED");
  expect(p.contextId).toBe(ownerContext);
  expect(guest.contextId).toBe(guestContext);
  expect(guest.entity.motion).toEqual(guestMotion);
  expect(system.cabins.pets.get(`cabin:${ship.id}`)!.map(pet => pet.entity.name)).toEqual(["Biscuit"]);
  expect(ship.state).toEqual(flight);
  expect(ship.defense).toEqual(defense);
});

