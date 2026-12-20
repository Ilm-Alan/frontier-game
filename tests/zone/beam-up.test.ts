import { afterEach, expect, test } from "bun:test";
import { grantShip } from "../../src/server/system/ships";
import type { SystemShard } from "../../src/server/system/shard";
import { distance, type Vec3 } from "../../src/shared/flight";
import { SOL, stationOfZone } from "../../src/shared/space";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import type { ToShard } from "../../src/server/shard/api";
import { areaAt, shardOf, standAt, zone } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

test("beam up only from a pad and out of a fight, aboard your ship as it comes out at the station", async () => {
  h = await startGame();
  const client = await h.newPlayer("Ada");
  const player = shardOf(h).players.get(client.id)!;
  const shipId = grantShip(h.db, client.id);

  standAt(h, client, areaAt("TRANSFER_PASSAGE"));
  expect(client.command("beam_up", { shipId: null })).toMatchObject({ status: "REJECTED", reason: "NOT_ON_PAD" });
  expect(client.all("navigation").at(-1)).toMatchObject({ blocked: "NOT_ON_PAD", destinations: [{ kind: "SHIP", id: shipId }] });

  standAt(h, client, [...zone.pads.find(pad => pad.main)!.position]);
  player.combat.inCombat = true;
  expect(client.command("beam_up", { shipId: null })).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
  player.combat.inCombat = false;
  expect(client.command("navigation", {}).status).toBe("APPLIED");
  expect(client.all("navigation").at(-1)).toMatchObject({ blocked: null, destinations: [{ kind: "SHIP", id: shipId }] });
  expect(client.command("beam_up", { shipId: null }).status).toBe("APPLIED");
  h.advance(100);
  expect(client.session!.scene).toBe("HELM");
  const ship = h.shard<SystemShard>({ kind: "SYSTEM", id: "SOL", region: "EARTH" }).ships.get(shipId)!;
  const station = stationOfZone(SOL, zone.id)!;
  expect(distance(ship.state.position, station.position)).toBeLessThan(station.dock);
});

test("the pad key beams at once to the only place offered, refusing as beam up does", async () => {
  h = await startGame();
  const client = await h.newPlayer("Ada");
  const player = shardOf(h).players.get(client.id)!;
  const shipId = grantShip(h.db, client.id);

  standAt(h, client, areaAt("TRANSFER_PASSAGE"));
  expect(client.command("transport", {})).toMatchObject({ status: "REJECTED", reason: "NOT_ON_PAD" });
  standAt(h, client, [...zone.pads.find(pad => pad.main)!.position]);
  player.combat.inCombat = true;
  expect(client.command("transport", {})).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
  expect(client.session!.scene).toBe("ZONE");
  player.combat.inCombat = false;
  const answer = client.command("transport", {});
  expect(answer.status).toBe("APPLIED");
  expect(answer.navigation).toBeUndefined();
  h.advance(100);
  expect(client.session!.scene).toBe("HELM");
  expect(h.shard<SystemShard>({ kind: "SYSTEM", id: "SOL", region: "EARTH" }).ships.has(shipId)).toBe(true);
});

test("the pad key with several places beams nowhere and answers with the list", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  const own = grantShip(h.db, ada.id), friend = grantShip(h.db, bo.id);
  expect(bo.command("friend_request", { name: "Ada" }).status).toBe("APPLIED");
  expect(ada.command("friend_accept", { targetId: bo.id }).status).toBe("APPLIED");
  bo.dev("dev.goto", { address: { kind: "SYSTEM", id: "SOL", region: "EARTH" }, arrival: { kind: "LOGIN" } });
  bo.dev("system.helm");
  const station = stationOfZone(SOL, zone.id)!;
  bo.dev("system.teleport", { position: [station.position[0], station.position[1] + station.dock / 2, station.position[2]] });
  h.advance(1000);
  standAt(h, ada, [...zone.pads.find(pad => pad.main)!.position]);
  const answer = ada.command("transport", {});
  expect(answer).toMatchObject({ status: "APPLIED", navigation: { blocked: null, destinations: [{ id: own }, { id: friend }] } });
  h.advance(100);
  expect(ada.session!.scene).toBe("ZONE");
  shardOf(h).players.get(ada.id)!.combat.inCombat = true;
  expect(ada.command("transport", {})).toMatchObject({ status: "APPLIED", navigation: { blocked: "IN_COMBAT" } });
});

async function partyAtPad() {
  h = await startGame();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  const own = grantShip(h.db, ada.id), shipId = grantShip(h.db, bo.id);
  ada.command("party_invite", { name: "bo" });
  bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId });
  const station = stationOfZone(SOL, zone.id)!;
  const position = [station.position[0], station.position[1] + station.dock / 2, station.position[2]];
  bo.dev("dev.goto", { address: { kind: "SYSTEM", id: "SOL", region: "EARTH" }, arrival: { kind: "LOGIN" } });
  bo.dev("system.helm");
  bo.dev("system.teleport", { position, speed: 0 });
  standAt(h, ada, [...zone.pads.find(pad => pad.main)!.position]);
  h.advance(1000);
  ada.command("navigation", {});
  expect(ada.all("navigation").at(-1)!.destinations.map(destination => destination.id)).toContain(shipId);
  return { ada, bo, own, shipId, station, position };
}

test.each(["range", "speed"] as const)("party boarding rechecks live %s before the cached dock list changes", async changed => {
  const { ada, bo, shipId, station } = await partyAtPad();
  const before: Vec3 = [...shardOf(h).players.get(ada.id)!.entity.motion.position];
  bo.dev("system.teleport", {
    position: [station.position[0], station.position[1] + station.dock + (changed === "range" ? 1 : -1), station.position[2]],
    speed: changed === "speed" ? 1 : 0,
    forward: [0, 0, 1], up: [0, 1, 0],
  });
  expect(ada.command("beam_up", { shipId })).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
  expect(ada.session!.scene).toBe("ZONE");
  expect(shardOf(h).players.get(ada.id)!.entity.motion.position).toEqual(before);
  expect(h.gateway.visits.consent(ada.id).visit).toBeNull();

  // The exact docking radius is included; stopped means the helm's readout shows 0 (under half a metre a second).
  bo.dev("system.teleport", {
    position: [station.position[0], station.position[1] + station.dock, station.position[2]], speed: 0.49,
  });
  expect(ada.command("beam_up", { shipId }).status).toBe("APPLIED");
  h.advance(100);
  expect(ada.session!.frameId).toBe(`cabin:${shipId}`);
});

test("a party member's docked ship is listed on the pad and boarded from it with no invitation", async () => {
  const { ada, bo, shipId } = await partyAtPad();
  expect(h.gateway.visits.consent(ada.id).visit).toBeNull();
  expect(ada.command("beam_up", { shipId }).status).toBe("APPLIED");
  h.advance(100);
  expect(ada.session!.frameId).toBe(`cabin:${shipId}`);
  expect(h.gateway.visits.consent(ada.id).visit).toEqual({ ownerId: bo.id, shipId });
});

function holdBoardingCheck() {
  const host = h.gateway.hosts.get("SYSTEM:SOL:EARTH")!, post = host.post.bind(host);
  const queued: ToShard[] = [];
  host.post = message => {
    if (message.t === "feed" && message.topic === "ship_board_check") queued.push(message);
    else post(message);
  };
  return {
    release() {
      host.post = post;
      for (const message of queued.splice(0)) post(message);
    },
  };
}

test("party permission revoked during the live docking check leaves the guest on the pad", async () => {
  const { ada, shipId } = await partyAtPad(), check = holdBoardingCheck();
  try {
    const seq = ada.send("beam_up", { shipId });
    ada.command("party_leave", {});
    check.release();
    expect(ada.take("command_result", result => result.ack === seq)).toMatchObject({ status: "REJECTED", reason: "NOT_ALLOWED" });
    expect(ada.session!.scene).toBe("ZONE");
    expect(h.gateway.visits.consent(ada.id).visit).toBeNull();
  } finally { check.release(); }
});

test("a late boarding approval cannot move a guest who has already recalled their own ship", async () => {
  const { ada, own, shipId } = await partyAtPad(), check = holdBoardingCheck();
  try {
    ada.send("beam_up", { shipId });
    expect(ada.command("beam_up", { shipId: own }).status).toBe("APPLIED");
    check.release();
    h.advance(100);
    expect(ada.session!.scene).toBe("HELM");
    expect(ada.session!.space!.ship.id).toBe(own);
    expect(h.gateway.visits.consent(ada.id).visit).toBeNull();
  } finally { check.release(); }
});

test("a destination restart rejects pending boarding and permits a fresh attempt", async () => {
  const { ada, shipId } = await partyAtPad(), check = holdBoardingCheck();
  try {
    const seq = ada.send("beam_up", { shipId });
    await h.gateway.restart("SYSTEM:SOL:EARTH");
    check.release();
    expect(ada.take("command_result", result => result.ack === seq)).toMatchObject({ status: "REJECTED", reason: "SHARD_UNAVAILABLE" });
    expect(ada.session!.scene).toBe("ZONE");
    expect(ada.command("beam_up", { shipId }).status).toBe("APPLIED");
    h.advance(100);
    expect(ada.session!.frameId).toBe(`cabin:${shipId}`);
  } finally { check.release(); }
});
