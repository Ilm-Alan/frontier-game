// Travel aboard: a ship is live only while its owner is aboard; docked, the owner beams down to a
// pad and everyone aboard goes too; a guest boards from their own ship near the host's, and their transporter takes them
// alone back to it or down to a pad.
import { fightShip } from "../harness/combat";
import { REACH } from "../../src/shared/reach";
import { afterEach, describe, expect, test } from "bun:test";
import { aboard, EARTH, startSystem } from "../harness/system";
import { shard as plain, type PlainShard } from "../harness/plain-shard";
import { ALL_REGIONS, startHarness, type Harness, type ScriptedClient } from "../harness";
import { shard as system } from "../../src/server/system";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip, saveShip, shipOf } from "../../src/server/system/ships";
import { systemLayoutKey } from "../../src/server/system/layout";
import { saveLocation } from "../../src/server/shard/store";
import { LOCAL_RANGE, quatYaw, shardKey } from "../../src/shared/protocol/entities";
import { add, distance, type Vec3 } from "../../src/shared/flight";
import { mainPad } from "../../src/shared/pads";
import { CONTENT } from "../../src/shared/content";
import { cabinOf, fromLocal, nearestStation, SOL, spreadPose, stationById } from "../../src/shared/space";
import { regionOf } from "../../src/shared/deep-space";
import { random } from "../../src/shared/random";
import { REMAINS } from "../../src/shared/remains";
import { dockZoneAt } from "../../src/shared/dock";

const ZONE = { kind: "ZONE", id: "FARADAY_STATION" } as const;
const FARADAY = stationById(SOL, "FARADAY")!;
let h: Harness;
afterEach(() => h?.stop());
const shard = () => h.shard<SystemShard>(EARTH);

/** Bo, a party member of Ada's, beams aboard her ship from his own, beside it. */
function visit(ada: ScriptedClient, bo: ScriptedClient, adaShip: string) {
  ada.command("party_invite", { name: bo.name.toLowerCase() });
  bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId });
  return bo.command("beam_ship", { shipId: adaShip });
}

describe("travel aboard", () => {
  test("a guest's ship is put away while they ride; docked, the owner beams everyone down to one pad and the ship stops being live", async () => {
    h = await startSystem();
    const { client: ada, shipId: adaShip } = await aboard(h, "Ada"), { client: bo, shipId: boShip } = await aboard(h, "Bo");
    expect(shard().ships.has(boShip)).toBe(true);
    expect(visit(ada, bo, adaShip).status).toBe("APPLIED");
    h.advance(100);
    expect(bo.session!.frameId).toBe(`cabin:${adaShip}`);
    expect(shard().ships.has(boShip)).toBe(false);

    expect(ada.command("beam_down", { padId: mainPad(CONTENT.zones.FARADAY_STATION!).id }).status).toBe("APPLIED");
    h.advance(100);
    const pad = mainPad(CONTENT.zones.FARADAY_STATION!).id;
    expect(h.shard<PlainShard>(ZONE).arrivals.slice(-2)).toEqual([{ kind: "BEAM", padId: pad }, { kind: "BEAM", padId: pad }]);
    expect([ada.session!.shard, bo.session!.shard]).toEqual([ZONE, ZONE]);
    expect(shard().ships.size).toBe(0);
  });

  test("explicit pad choices keep per-character unlock checks and owner-carried guests", async () => {
    const zone = CONTENT.zones.FARADAY_STATION!, pads = zone.pads, main = mainPad(zone);
    const side = { ...main, id: "TRAVEL_SIDE_PAD", name: "Side pad" };
    delete side.main;
    zone.pads = [side, ...pads];
    try {
      h = await startSystem();
      const { client: ada, shipId: adaShip } = await aboard(h, "Ada"), { client: bo } = await aboard(h, "Bo");
      expect(visit(ada, bo, adaShip).status).toBe("APPLIED");
      h.advance(100);
      expect(ada.command("beam_down", { padId: null })).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
      expect(ada.command("beam_down", { padId: "MISSING" })).toMatchObject({ status: "REJECTED", reason: "PAD_LOCKED" });
      expect(ada.command("beam_down", { padId: side.id })).toMatchObject({ status: "REJECTED", reason: "PAD_LOCKED" });
      h.db.query("INSERT INTO character_flags (character_id, scope, kind, key) VALUES (?, ?, 'PAD', ?)").run(ada.id, `ZONE:${zone.id}`, side.id);
      expect(ada.command("transport", {})).toMatchObject({ status: "APPLIED", navigation: {
        blocked: null, destinations: [{ kind: "PAD", zoneId: zone.id, id: main.id }, { kind: "PAD", zoneId: zone.id, id: side.id }],
      } });
      expect(bo.command("beam_down", { padId: side.id })).toMatchObject({ status: "REJECTED", reason: "PAD_LOCKED" });
      expect(ada.command("beam_down", { padId: side.id }).status).toBe("APPLIED");
      h.advance(100);
      expect(h.shard<PlainShard>(ZONE).arrivals.slice(-2)).toEqual([
        { kind: "BEAM", padId: side.id }, { kind: "BEAM", padId: side.id },
      ]);
    } finally {
      zone.pads = pads;
    }
  });

  test("a guest's transporter lists their own ship, then the pads below unless in a fight; out of one they beam down alone and the host stays live", async () => {
    h = await startSystem();
    const { client: ada, shipId: adaShip } = await aboard(h, "Ada"), { client: bo, shipId: boShip } = await aboard(h, "Bo");
    expect(visit(ada, bo, adaShip).status).toBe("APPLIED");
    h.advance(100);
    const pad = mainPad(CONTENT.zones.FARADAY_STATION!).id;
    expect(bo.command("navigation", {}).status).toBe("APPLIED");
    expect(bo.all("navigation").at(-1)).toMatchObject({ blocked: null, destinations: [
      { kind: "SHIP", id: boShip, name: "Your Ship", hull: shipOf(h.db, bo.id)!.hull }, { kind: "PAD", id: pad }] });
    const host = shard().ships.get(adaShip)!;
    fightShip(shard(), host);
    // In a fight the pads go from the list; home stays, and a stale list's pad is still refused.
    expect(bo.command("transport", {})).toMatchObject({ status: "APPLIED", navigation: { blocked: null, destinations: [{ kind: "SHIP", id: boShip }] } });
    expect(bo.command("beam_down", { padId: pad })).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
    shard().enemies.forget(host.id);
    expect(bo.command("beam_down", { padId: pad }).status).toBe("APPLIED");
    h.advance(100);
    expect(h.shard<PlainShard>(ZONE).arrivals.at(-1)).toEqual({ kind: "BEAM", padId: pad });
    expect([ada.session!.shard, bo.session!.shard]).toEqual([EARTH, ZONE]);
    expect(shard().ships.get(adaShip)).toBe(host);
    expect(host.crew.size).toBe(1);
  });

  test("a ship whose captain is away from it has nothing to beam to", async () => {
    h = await startSystem();
    const { client: ada, shipId: adaShip } = await aboard(h, "Ada"), { client: bo } = await aboard(h, "Bo");
    expect(ada.command("beam_down", { padId: mainPad(CONTENT.zones.FARADAY_STATION!).id }).status).toBe("APPLIED");
    h.advance(100);
    expect(ada.session!.shard).toEqual(ZONE);
    expect(visit(ada, bo, adaShip)).toMatchObject({ status: "REJECTED", reason: "NO_SHIP" });
  });

  test("local chat at the helm reaches ships within marker reach, not the ground's metres", async () => {
    h = await startSystem();
    const ada = (await aboard(h, "Ada")).client, bo = (await aboard(h, "Bo")).client, cy = (await aboard(h, "Cy")).client;
    const at = add(FARADAY.position, [0, 3000, 0]);
    for (const [client, offset] of [[ada, 0], [bo, LOCAL_RANGE.space], [cy, -LOCAL_RANGE.space - 1]] as const) {
      client.dev("system.helm");
      client.dev("system.teleport", { position: add(at, [offset, 0, 0]), speed: 0 });
    }
    for (const client of [ada, bo, cy]) client.drain();
    expect(ada.command("chat_send", { channel: "LOCAL", message: "anyone out here" }).status).toBe("APPLIED");
    expect(bo.take("chat_broadcast")).toMatchObject({ channel: "LOCAL", fromId: ada.id, message: "anyone out here" });
    expect(cy.has("chat_broadcast")).toBe(false);
  });

  test("no beam down undocked; beaming aboard needs your own ship near the host's; leaving brings it out beside theirs", async () => {
    h = await startSystem();
    const { client: ada, shipId: adaShip } = await aboard(h, "Ada"), { client: bo, shipId: boShip } = await aboard(h, "Bo");
    ada.dev("system.helm");
    ada.dev("system.teleport", { position: add(FARADAY.position, [0, 3000, 0]) });
    expect(ada.command("beam_down", { padId: "ARRIVALS_PAD" })).toMatchObject({ status: "REJECTED", reason: "NOT_DOCKED" });
    expect(visit(ada, bo, adaShip)).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });

    bo.dev("system.helm");
    bo.dev("system.teleport", { position: add(FARADAY.position, [0, 3000, REACH.ship.metres + 1]) });
    expect(bo.command("beam_ship", { shipId: adaShip })).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
    expect(shard().ships.has(boShip)).toBe(true);
    bo.dev("system.teleport", { position: add(FARADAY.position, [0, 3000, REACH.ship.metres]) });
    expect(bo.command("beam_ship", { shipId: adaShip }).status).toBe("APPLIED");
    h.advance(100);
    expect(shard().ships.has(boShip)).toBe(false);
    // Undocked, their own ship is the one place listed; the client explicitly selects it.
    expect(bo.command("transport", {})).toMatchObject({ status: "APPLIED", navigation: { blocked: null, destinations: [{ kind: "SHIP", id: boShip }] } });
    expect(bo.command("ship_leave", {}).status).toBe("APPLIED");
    h.advance(100);
    expect(bo.session!.scene).toBe("HELM");
    const host = shard().ships.get(adaShip)!, own = shard().ships.get(boShip)!;
    expect(distance(own.state.position, host.state.position)).toBeLessThan(100);
  });

  test.each(SOL.stations)("$id refuses beaming outside its dock reach and keeps docking, navigation and beaming usable at system scale", async station => {
    h = await startHarness({
      modules: { ZONE: plain, SYSTEM: system },
      shards: station.zone === ZONE.id ? [ZONE, EARTH] : [ZONE, EARTH, { kind: "ZONE", id: station.zone }],
    });
    const { client, shipId } = await aboard(h, "Ada");
    client.dev("system.helm");
    // Just outside the dock reach along the station's own up axis.
    const home = spreadPose(station, random("dock-reach")), undocked = fromLocal(station, [0, station.dock + 100, 0]);

    client.dev("system.teleport", { position: undocked, speed: 0 });
    expect(client.command("navigation", {}).status).toBe("APPLIED");
    expect(client.all("navigation").at(-1)).toEqual({ blocked: "NOT_DOCKED", destinations: [] });
    expect(client.command("transport", {})).toMatchObject({ status: "APPLIED", navigation: { blocked: "NOT_DOCKED", destinations: [] } });
    expect(client.command("beam_down", { padId: mainPad(CONTENT.zones[station.zone]!).id })).toMatchObject({ status: "REJECTED", reason: "NOT_DOCKED" });
    expect(distance(shard().ships.get(shipId)!.state.position, station.position)).toBeGreaterThan(station.dock);

    client.dev("system.teleport", { position: home.position, speed: 0 });
    expect(client.command("navigation", {}).status).toBe("APPLIED");
    const pad = mainPad(CONTENT.zones[station.zone]!);
    expect(client.all("navigation").at(-1)).toMatchObject({
      blocked: null, destinations: expect.arrayContaining([expect.objectContaining({ kind: "PAD", id: pad.id })]),
    });
    // One pad held: the key receives the list, then the client sends its explicit choice.
    const beamed = client.command("transport", {});
    expect(beamed).toMatchObject({ status: "APPLIED", navigation: {
      blocked: null, destinations: [{ kind: "PAD", id: pad.id, zoneId: station.zone, name: pad.name }],
    } });
    expect(client.session!.shard).toEqual(EARTH);
    expect(client.command("beam_down", { padId: pad.id }).status).toBe("APPLIED");
    h.advance(100);
    const destination = { kind: "ZONE", id: station.zone } as const;
    expect(client.session!.shard).toEqual(destination);
    expect(h.shard<PlainShard>(destination).arrivals.at(-1)).toEqual({ kind: "BEAM", padId: pad.id });
    expect(shard().ships.has(shipId)).toBe(false);
  });

  test("Deimos remains a physical destination, not a docking or transporter service", async () => {
    h = await startSystem();
    const { client } = await aboard(h, "Ada");
    const deimos = SOL.structures.find(structure => structure.id === "DEIMOS_FREEPORT")!;
    client.dev("system.helm");
    client.dev("system.teleport", { position: fromLocal(deimos, [0, 200, 0]), speed: 0 });
    h.advance(200);
    expect(stationById(SOL, deimos.id)).toBeNull();
    expect(dockZoneAt(SOL.stations, deimos.position)).toBeNull();
    expect(client.command("navigation", {}).status).toBe("APPLIED");
    expect(client.all("navigation").at(-1)).toEqual({ blocked: "NOT_DOCKED", destinations: [] });
    expect(client.command("beam_down", { padId: "ARRIVALS_PAD" })).toMatchObject({ status: "REJECTED", reason: "NOT_DOCKED" });
  });

  test.each(["HELM", "INTERIOR"] as const)("automatic recovery from Mars keeps the owner in %s and the visitor aboard at the nearest other station", async scene => {
    h = await startSystem({ shards: ALL_REGIONS });
    const { client: ada, shipId } = await aboard(h, "Ada"), { client: bo } = await aboard(h, "Bo");
    expect(visit(ada, bo, shipId).status).toBe("APPLIED");
    h.advance(100);
    const deimos = SOL.structures.find(structure => structure.id === "DEIMOS_FREEPORT")!;
    const position = add(deimos.position, [0, 2000, 0]), harbour = nearestStation(SOL, position);
    ada.dev("system.helm");
    ada.dev("system.teleport", { position, speed: 0 });
    h.advance(200);
    const mars = h.shard<SystemShard>({ kind: "SYSTEM", id: "SOL", region: "MARS" });
    expect(mars.ships.has(shipId)).toBe(true);
    if (scene === "INTERIOR") expect(ada.command("helm_leave", {}).status).toBe("APPLIED");
    ada.dev("system.defense", { shields: 0 });
    const wreck = mars.ships.get(shipId)!;
    expect(wreck.derelict).not.toBeNull();
    h.jump(REMAINS.ms);
    h.advance(200);
    const home = { kind: "SYSTEM", id: "SOL", region: regionOf(SOL, harbour.position).id } as const;
    expect(home.region).not.toBe("MARS");
    const ship = h.shard<SystemShard>(home).ships.get(shipId)!;
    expect(mars.ships.has(shipId)).toBe(false);
    expect(ship.derelict).toBeNull();
    expect(ship.defense.shields).toBe(ship.maxDefense.shields);
    expect(ship.state.velocity).toEqual([0, 0, 0]);
    expect(ship.state.spin).toEqual([0, 0, 0]);
    expect(ship.state.throttle).toBe(0);
    expect(distance(ship.state.position, harbour.spread.center)).toBeLessThanOrEqual(harbour.spread.radius);
    expect(ship.pilotId).toBe(scene === "HELM" ? ada.id : null);
    expect([...ship.crew].map(player => player.id).sort()).toEqual([ada.id, bo.id].sort());
    expect(ada.session!.shard).toEqual(home);
    expect(ada.session!.scene).toBe(scene);
    expect(bo.session!.shard).toEqual(home);
    expect(bo.session!.frameId).toBe(`cabin:${shipId}`);
    expect(bo.session!.space!.ship.id).toBe(shipId);
  });

  test("a beam-up finds the ship where its captain left it at that station; a ship left anywhere else comes out in the station's spread", async () => {
    h = await startSystem();
    const { client: ada, shipId } = await aboard(h, "Ada"), { client: bo, shipId: boShip } = await aboard(h, "Bo");
    const beamUp = () => {
      ada.dev("dev.goto", { address: EARTH, arrival: { kind: "RECALL", shipId, zoneId: ZONE.id } });
      h.advance(100);
      return shard().ships.get(shipId)!.state;
    };
    // Docked west of the wheel, well off the spread, on a heading of her own.
    const berth = fromLocal(FARADAY, [-400, -100, 100]);
    expect(distance(berth, FARADAY.spread.center)).toBeGreaterThan(FARADAY.spread.radius);
    ada.dev("system.helm");
    ada.dev("system.teleport", { position: berth, forward: [1, 0, 0], up: [0, 1, 0], speed: 0 });
    const left = structuredClone(shard().ships.get(shipId)!.state);
    expect(ada.command("beam_down", { padId: "ARRIVALS_PAD" }).status).toBe("APPLIED");
    h.advance(100);
    const back = beamUp();
    expect(back.position).toEqual(left.position);
    expect(back.orientation).toEqual(left.orientation);

    // Left outside the docking zone: she rides down aboard Bo's ship, docked within beam reach of hers.
    ada.dev("system.teleport", { position: fromLocal(FARADAY, [0, FARADAY.dock + 100, 0]), speed: 0 });
    bo.dev("system.helm");
    bo.dev("system.teleport", { position: berth, speed: 0 });
    expect(visit(bo, ada, boShip).status).toBe("APPLIED");
    h.advance(100);
    expect(ada.command("beam_down", { padId: "ARRIVALS_PAD" }).status).toBe("APPLIED");
    h.advance(100);
    expect(ada.session!.shard).toEqual(ZONE);
    const out = beamUp();
    expect(distance(out.position, FARADAY.spread.center)).toBeLessThanOrEqual(FARADAY.spread.radius);
    expect(out.orientation).toEqual(FARADAY.spread.orientation);
    expect(out.velocity).toEqual([0, 0, 0]);
  });

  test("a captain comes back aboard where they left by transporter: on the cabin's pad, or at the helm", async () => {
    h = await startSystem();
    const { client: ada, shipId } = await aboard(h, "Ada"), { client: bo, shipId: boShip } = await aboard(h, "Bo");
    const pad: Vec3 = [...cabinOf(shard().ships.get(shipId)!.interior).pad];
    const leftFrom = () => h.db.query<{ left_from: string }, [string]>("SELECT left_from FROM ships WHERE id = ?").get(shipId)!.left_from;
    const downAndUp = () => {
      expect(ada.command("beam_down", { padId: "ARRIVALS_PAD" }).status).toBe("APPLIED");
      h.advance(100);
      expect(ada.session!.shard).toEqual(ZONE);
      ada.dev("dev.goto", { address: EARTH, arrival: { kind: "RECALL", shipId, zoneId: ZONE.id } });
      h.advance(100);
    };
    // She is in her cabin: down to the station and up again puts her on her own transporter, and the save holds it.
    downAndUp();
    expect(leftFrom()).toBe("CABIN");
    expect(ada.session!.frameId).toBe(`cabin:${shipId}`);
    expect(ada.session!.player.motion.position).toEqual(pad);
    // From the helm, back at the helm.
    ada.dev("system.helm");
    downAndUp();
    expect(leftFrom()).toBe("HELM");
    expect(ada.session!.scene).toBe("HELM");
    // A visit to a friend's ship ends the same way: she walked back from the helm before beaming over.
    expect(ada.command("helm_leave", {}).status).toBe("APPLIED");
    expect(visit(bo, ada, boShip).status).toBe("APPLIED");
    h.advance(100);
    expect(ada.session!.frameId).toBe(`cabin:${boShip}`);
    expect(ada.command("ship_leave", {}).status).toBe("APPLIED");
    h.advance(100);
    expect(ada.session!.frameId).toBe(`cabin:${shipId}`);
    expect(ada.session!.player.motion.position).toEqual(pad);
  });

  test("saved positions survive the same layout and return home when their layout key changes", async () => {
    h = await startSystem();
    const client = await h.newPlayer("Ada"), id = grantShip(h.db, client.id);
    const ship = shipOf(h.db, client.id)!;
    ship.state.position = add(ship.state.position, [3000, 4000, 5000]);
    saveShip(h.db, ship);
    expect(shipOf(h.db, client.id)!.state).toEqual(ship.state);
    const row = h.db.query<{ state: string }, [string]>("SELECT state FROM ships WHERE id = ?").get(id)!;
    const saved = JSON.parse(row.state);
    expect(saved.layoutKey).toBe(systemLayoutKey(SOL));
    saved.layoutKey = "another-layout";
    h.db.query("UPDATE ships SET state = ? WHERE id = ?").run(JSON.stringify(saved), id);
    const reset = shipOf(h.db, client.id)!.state;
    expect(distance(reset.position, FARADAY.spread.center)).toBeLessThanOrEqual(FARADAY.spread.radius);
    expect(reset.velocity).toEqual([0, 0, 0]);
    expect(reset.orientation).toEqual(FARADAY.spread.orientation);
  });

  test.each(["REMOVED_ROOM", "ABOVE_CEILING", "INSIDE_SOLID", "CABIN", "AIRBORNE", "HELM"] as const)(
    "login validates a saved %s placement against the current cabin without snapping valid jumps",
    async mode => {
      h = await startSystem();
      const { identity } = await h.register("Ada"), id = identity.characterId, shipId = grantShip(h.db, id);
      const ship = shipOf(h.db, id)!, cabin = cabinOf(ship.interior), yaw = 1.2;
      const position: Vec3 = mode === "REMOVED_ROOM" ? [0, cabin.floor, -100]
        : mode === "ABOVE_CEILING" ? [cabin.pad[0], cabin.floor + 100, cabin.pad[2]]
        : mode === "INSIDE_SOLID" ? [0, cabin.floor, 10.5]
        : mode === "AIRBORNE" ? [cabin.helm[0], cabin.floor + 0.5, cabin.helm[2]]
        : mode === "HELM" ? [...ship.state.position] : [...cabin.helm];
      // Missing new-format state is the clean old-interior reset, not permission to reuse its vanished deck.
      if (mode === "REMOVED_ROOM") h.db.query("DELETE FROM ship_assemblies WHERE ship_id = ?").run(shipId);
      saveLocation(h.db, id, shardKey(EARTH), `${mode === "HELM" ? "helm" : "cabin"}:${shipId}`, position, yaw);
      const client = h.connect(identity), player = shard().players.get(id)!;
      if (mode === "HELM") {
        expect(player.frame.scene).toBe("HELM");
        expect(shard().ships.get(shipId)!.pilotId).toBe(id);
        client.self!.motion.position.forEach((value, axis) => expect(value).toBeCloseTo(ship.state.position[axis]!, 5));
      } else {
        const valid = mode === "CABIN" || mode === "AIRBORNE";
        expect(player.frame.id).toBe(`cabin:${shipId}`);
        const expected = valid ? position : cabin.pad;
        client.self!.motion.position.forEach((value, axis) => expect(value).toBeCloseTo(expected[axis]!, 5));
        expect(quatYaw(client.self!.motion.orientation)).toBeCloseTo(valid ? yaw : cabin.padYaw, 5);
      }
    },
  );

  test("moving a body, structure or place changes the saved-position layout key", () => {
    const key = systemLayoutKey(SOL);
    const [body, ...bodies] = SOL.bodies, [place, ...places] = SOL.sites;
    for (const layout of [
      { ...SOL, bodies: [{ ...body!, position: add(body!.position, [1, 0, 0]) }, ...bodies] },
      ...SOL.structures.map(structure => ({ ...SOL, structures: SOL.structures.map(other =>
        other === structure ? { ...other, position: add(other.position, [1, 0, 0]) } : other) })),
      { ...SOL, sites: [{ ...place!, position: add(place!.position, [1, 0, 0]) }, ...places] },
    ]) expect(systemLayoutKey(layout)).not.toBe(key);
  });

  test("station services do not change the saved collision-layout key", () => {
    expect(systemLayoutKey({ ...SOL, stations: SOL.stations.map(station => ({
      ...station, zone: "OTHER_ZONE", dock: station.dock + 100,
      spread: { ...station.spread, radius: station.spread.radius + 100 },
    })) })).toBe(systemLayoutKey(SOL));
    expect(systemLayoutKey({ ...SOL, stations: [] })).toBe(systemLayoutKey(SOL));
  });
});
