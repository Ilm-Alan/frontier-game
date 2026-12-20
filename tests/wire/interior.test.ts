import { afterEach, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SHIP_STOCK } from "../../src/shared/content";
import {
    attachmentOptions, defaultStyle, EMPTY_STYLE, fixtureOf, interiorBlockers, roomName, snapPlacement,
    type Placement, type RoomPlacement, type ShipInterior,
} from "../../src/shared/interior";
import { encodeMessage } from "../../src/shared/protocol";
import { cabinOf, cabinWorld } from "../../src/shared/space";
import { addItems } from "../../src/server/character/character";
import { shipOf } from "../../src/server/system/ships";
import type { SystemShard } from "../../src/server/system/shard";
import type { Harness } from "../harness";
import { beamAboard } from "../harness/boarding";

let h: Harness | undefined, dir: string | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});
const start = (database = ":memory:") => startSystem({ database });

/** Everything as the client sends it: every number through the wire's encoder. */
const wire = <T>(value: T): T => JSON.parse(encodeMessage(value));

async function aboard(harness: Harness, name = "Ada", returning = false) {
  const client = returning ? harness.connect((await harness.login(`player_${name.toLowerCase()}`)).identity) : await harness.newPlayer(name);
  if (returning) client.take("session_ready");
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  const shard = harness.shard<SystemShard>(EARTH), player = shard.players.get(client.id)!;
  return { client, shard, player, c: player.character, ship: shard.ships.get(player.shipId!)! };
}

test("rooms added and moved from the plan come back as the shard's interior, its view and its refit, the pieces staying the ship's", async () => {
  h = await start();
  const { client, c, ship, player } = await aboard(h);
  c.unlocks.ROOM.add("WORKSHOP");
  const apply = (interior: ShipInterior) => client.command("interior_apply", wire({ interior: { rooms: interior.rooms, lighting: interior.lighting } }));
  /** What the shard holds, what the editor's own view was sent, and what the crew's refit carried. */
  const interiors = (expected: ShipInterior) => {
    expect(shipOf(h!.db, client.id)!.interior).toEqual(expected);
    expect(client.all("ship_customization").at(-1)!.ship.interior).toEqual(expected);
    expect(client.all("ship_refit").at(-1)!.interior).toEqual(expected);
    expect(ship.interior).toEqual(expected);
    // The cabin the client builds from the refit is the one the shard walks.
    expect(cabinOf(client.all("ship_refit").at(-1)!.interior)).toEqual(cabinOf(ship.interior));
  };
  const place = (from: ShipInterior, placement: RoomPlacement | null): ShipInterior =>
    ({ ...from, rooms: from.rooms.map(room => room.design === "WORKSHOP" ? { ...room, placement } : room) });
  const valid = (from: ShipInterior) => ([0, 1, 2, 3] as const).flatMap(turn => attachmentOptions(from, "WORKSHOP", turn))
    .map(option => place(from, option.placement)).filter(next => interiorBlockers(next, { capacity: SHIP_STOCK.capacity }).length === 0);

  const begun = shipOf(h.db, client.id)!.interior;
  const owned: ShipInterior = { ...begun, rooms: [...begun.rooms, { design: "WORKSHOP", placement: null }] };
  const [added, ...elsewhere] = valid(owned);
  expect(added, `${roomName("WORKSHOP")} has an attachment`).toBeDefined();
  expect(apply(added!).status).toBe("APPLIED");
  interiors(wire(added!));
  // The Workshop came aboard bare: rooms are placed bare and furnished after.
  expect(ship.interior.placements.filter(p => p.room === "WORKSHOP")).toEqual([]);

  const moved = elsewhere.find(next => JSON.stringify(next.rooms) !== JSON.stringify(added!.rooms));
  expect(moved, "a second place for the Workshop").toBeDefined();
  expect(apply(moved!).status).toBe("APPLIED");
  interiors(wire(moved!));
  expect(cabinWorld(cabinOf(ship.interior)).stuck(player.entity.motion.position)).toBe(false);
  // A draft carrying placements of its own is not the plan's.
  expect(client.command("interior_apply", wire({ interior: moved! }))).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
});

test("pieces placed, moved and taken away, and a room styled, persist through a restart and refit the live cabin", async () => {
  dir = mkdtempSync(join(tmpdir(), "frontier-interior-"));
  const path = join(dir, "frontier.db");
  h = await start(path);
  let { client, c, ship, shard } = await aboard(h);
  const interior = () => shipOf(h!.db, client.id)!.interior;
  const [stack] = addItems(c, [{ item: "DECOR_BISCUIT", quantity: 1 }]);
  expect(client.command("item_use", { instanceId: stack!.instanceId }).status).toBe("APPLIED");

  // Place: a dog by the transporter, its pet in the cabin at once.
  const pad = fixtureOf(interior(), "TRANSPORTER")!;
  const dog: Placement = snapPlacement(interior(), { id: "p-dog", item: "DECOR_BISCUIT", room: pad.room, at: [pad.at[0] - 1.5, pad.at[1] + 1.5], turn: 0 });
  expect(client.command("interior_place", wire({ placement: dog })).status).toBe("APPLIED");
  expect(interior().placements).toContainEqual(dog);
  expect(client.all("ship_refit").at(-1)!.interior).toEqual(interior());
  expect(shard.cabins.pets.get(`cabin:${ship.id}`)!.map(pet => pet.entity.name)).toEqual(["Biscuit"]);

  // Move: the dog half a metre on; its pet is placed again at its new home.
  const moved = { ...dog, at: [dog.at[0], dog.at[1] + 0.5] as [number, number] };
  expect(client.command("interior_move", wire({ id: dog.id, room: moved.room, at: moved.at, turn: 0 })).status).toBe("APPLIED");
  expect(interior().placements).toContainEqual(moved);

  // Refused: a second dog, a piece off the grid, the transporter taken away, an item not owned.
  expect(client.command("interior_place", wire({ placement: { ...moved, id: "p-dog-2" } }))).toMatchObject({ status: "REJECTED", reason: "PET_TWICE" });
  expect(client.command("interior_place", wire({ placement: { id: "p-off", item: "DECOR_HELM", room: pad.room, at: [0.03, 6.01], turn: 0 } }))).toMatchObject({ status: "REJECTED" });
  expect(client.command("interior_remove", { id: pad.id })).toMatchObject({ status: "REJECTED", reason: "FIXTURE" });
  const notOwned = snapPlacement(interior(), { id: "p-fern", item: "DECOR_FERN", room: pad.room, at: [-2, 7], turn: 0 });
  expect(client.command("interior_place", wire({ placement: notOwned }))).toMatchObject({ status: "REJECTED", reason: "NOT_UNLOCKED" });

  // Style: the helm room put back as built around what stays, the cabinet and the dog; the chart table, whose corner the
  // cabinet holds, is left out.
  const style = defaultStyle(pad.room), before = interior();
  expect(client.command("interior_style", { room: pad.room, style: style.id }).status).toBe("APPLIED");
  expect(interior().placements.some(p => p.item === "DECOR_CHART_TABLE_FRONTIER_HELM")).toBe(false);
  for (const p of before.placements.filter(p => p.id === moved.id || p.item === "DECOR_ROCK_CRACKER_CABINET")) expect(interior().placements).toContainEqual(p);
  expect(shard.cabins.pets.get(`cabin:${ship.id}`) ?? []).toHaveLength(1);
  // And the dog taken away, then another placed.
  expect(client.command("interior_remove", { id: moved.id }).status).toBe("APPLIED");
  expect(client.command("interior_place", wire({ placement: { ...moved, id: "p-dog-3" } })).status).toBe("APPLIED");
  const kept = interior();

  // A restart reads back the very interior: rooms, lighting and every piece.
  const owner = client.id;
  await h.stop();
  h = await start(path);
  expect(shipOf(h.db, owner)!.interior).toEqual(kept);
  ({ client, c, ship, shard } = await aboard(h, "Ada", true));
  expect(ship.interior).toEqual(kept);
  expect(shard.cabins.pets.get(`cabin:${ship.id}`)!.map(pet => pet.entity.name)).toEqual(["Biscuit"]);
});

test("a style lacking a piece is refused and the room left as it stands; Empty takes its furnishings away", async () => {
  h = await start();
  const { client, c } = await aboard(h);
  // A Galley in the library whose blueprint (and so whose furniture) the captain never learned.
  const ship = shipOf(h.db, client.id)!;
  h.db.query("UPDATE ship_assemblies SET interior = ? WHERE ship_id = ?").run(JSON.stringify({ ...ship.interior, rooms: [...ship.interior.rooms, { design: "GALLEY", placement: null }] }), ship.id);
  const style = defaultStyle("GALLEY"), given = style.placements.find(p => !p.on)!.item;
  c.unlocks.DECOR.add(given);
  const galley = () => shipOf(h!.db, client.id)!.interior.placements.filter(p => p.room === "GALLEY");
  expect(client.command("interior_style", { room: "GALLEY", style: style.id })).toMatchObject({ status: "REJECTED", reason: "NOT_UNLOCKED" });
  expect(galley()).toEqual([]);
  // With all of it learned the style stands whole, and Empty clears it again.
  for (const p of style.placements) c.unlocks.DECOR.add(p.item);
  expect(client.command("interior_style", { room: "GALLEY", style: style.id }).status).toBe("APPLIED");
  expect(galley().map(p => p.item).sort()).toEqual(style.placements.map(p => p.item).sort());
  expect(client.command("interior_style", { room: "GALLEY", style: EMPTY_STYLE.id }).status).toBe("APPLIED");
  expect(galley()).toEqual([]);
  expect(client.command("interior_style", { room: "GALLEY", style: "NO_SUCH_STYLE" })).toMatchObject({ status: "REJECTED", reason: "INVALID_TARGET" });
});

test("a guest aboard places nothing in the host's cabin", async () => {
  h = await start();
  const host = await aboard(h, "Ada"), guest = await aboard(h, "Bo");
  expect(host.client.command("party_invite", { targetId: guest.client.id }).status).toBe("APPLIED");
  expect(guest.client.command("party_accept", { inviteId: guest.client.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  expect(beamAboard(h, guest.client, host.client).status).toBe("APPLIED");
  const before = shipOf(h.db, host.client.id)!.interior, own = shipOf(h.db, guest.client.id)!.interior, pad = fixtureOf(before, "TRANSPORTER")!;
  const rug = snapPlacement(before, { id: "p-rug", item: "DECOR_HELM", room: pad.room, at: [-2, 7], turn: 0 });
  for (const [op, d] of [["interior_place", { placement: rug }], ["interior_remove", { id: "arcade" }], ["interior_move", { id: "arcade", room: pad.room, at: [-2.9, 6.05], turn: 90 }]] as const)
    expect(guest.client.command(op, wire(d))).toMatchObject({ status: "REJECTED", reason: "NOT_ABOARD" });
  expect(shipOf(h.db, host.client.id)!.interior).toEqual(before);
  expect(shipOf(h.db, guest.client.id)!.interior).toEqual(own);
});
