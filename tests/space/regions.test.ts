// Sol's space runs one shard per warp region: each builds only its own region's world, and a ship that arrives in
// another region (a Warp) goes on to that region's shard with its guests, saved there for the next login.
import { afterEach, expect, test } from "bun:test";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { add, cloneState, distance, flightStats, IDLE_INPUT, normalize, scale, speedOf, sub } from "../../src/shared/flight";
import { regionHolding, regionOf, SOL_REGION_EDGES } from "../../src/shared/deep-space";
import { SOL_SPAWNS } from "../../src/shared/fight";
import { SOL_MINEABLES } from "../../src/shared/mining";
import { raceGates, SOL_RACES } from "../../src/shared/race";
import { SOL, SOL_WORLD } from "../../src/shared/space";
import { Pilot } from "../../src/shared/pilot";
import { LINGER_MS, shardKey, TICK_MS, type ShardAddress } from "../../src/shared/protocol/entities";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import type { ShipStateEvent } from "../../src/shared/protocol/space";
import { aboard, startSystem } from "../harness/system";
import type { SystemShard } from "../../src/server/system/shard";
import { beamAboard } from "../harness/boarding";
import { Helm } from "../harness/helm";
import { SOL_REGIONS } from "../../src/server/shard/addresses";
import { ALL_REGIONS, type Harness, type ScriptedClient } from "../harness";

const region = (id: string): ShardAddress => ({ kind: "SYSTEM", id: "SOL", region: id });
const EARTH = region("EARTH"), MARS = region("MARS"), LUNA = region("LUNA");
const STOCK = flightStats(CONTENT.ships[STARTER_HULL]!, []);
const mars = SOL.bodies.find(body => body.id === "MARS")!, earth = SOL.bodies.find(body => body.id === "EARTH")!;
/** In Earth's region, 5 km up on the side facing Mars: a Warp to Mars qualifies here, its line clear of Earth. */
const departure = add(earth.position, scale(normalize(sub(mars.position, earth.position)), earth.radius + 5000));
let h: Harness;
afterEach(() => h?.stop());
/** Warps the captain at the helm from Earth to Mars and lets the ride land. */
function warpToMars(client: ScriptedClient, shipId: string) {
  const earth = h.shard<SystemShard>(EARTH), ship = earth.ships.get(shipId)!;
  client.dev("system.helm");
  client.dev("system.teleport", { position: departure, forward: normalize(sub(SOL.warpAnchors.get("MARS")!.spread.center, departure)), speed: STOCK.maxSpeed });
  ship.state.throttle = 1;
  expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  h.jump(ship.flightPath!.arrivesAt - h.now() + 1);
  // The arrival tick finds the ship outside Earth; the next hands its captain to Mars.
  h.advance(200);
}

test("each region's shard builds only its region's enemies, rocks and races; together they are all of Sol's", async () => {
  h = await startSystem({ shards: ALL_REGIONS });
  const shards = SOL_REGIONS.map(id => h.shard<SystemShard>(region(id)));
  expect(shards.map(shard => shard.region).sort()).toEqual(SOL.bodies.map(body => body.id).sort());
  for (const shard of shards) {
    for (const enemy of shard.enemies.enemies.values()) expect(regionOf(SOL, enemy.spawn!.position).id).toBe(shard.region);
    for (const race of shard.races.races.values()) expect(regionOf(SOL, raceGates(race, SOL)[0]!.position).id).toBe(shard.region);
  }
  expect(shards.reduce((sum, shard) => sum + shard.enemies.enemies.size, 0)).toBe(SOL_SPAWNS.reduce((sum, spawn) => sum + spawn.count, 0));
  expect(shards.flatMap(shard => [...shard.races.races.keys()]).sort()).toEqual([...SOL_RACES.keys()].sort());
  for (const [id, rock] of SOL_MINEABLES)
    expect(shards.filter(shard => shard.mining.rock(id)).map(shard => shard.region)).toEqual([regionOf(SOL, rock.rock.position).id]);
});

test("late crew joins inherit current controls and follow a different captain's helm context", async () => {
  h = await startSystem({ shards: ALL_REGIONS });
  const { client: ada, shipId } = await aboard(h, "Ada");
  const { client: bo } = await aboard(h, "Bo");
  const ship = h.shard<SystemShard>(EARTH).ships.get(shipId)!;
  ada.dev("system.helm");
  const held = { ...IDLE_INPUT, yaw: 1, throttleUp: true };
  const flying = new Helm(ada, ms => h.advance(ms), () => h.now());
  flying.fly(held, 300);
  ada.command("party_invite", { name: "bo" });
  bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId });
  expect(beamAboard(h, bo, ada).status).toBe("APPLIED");
  expect(bo.all("session_ready").at(-1)!.space!.state).toMatchObject({
    shipId, pilotId: ada.id, context: ship.context, input: held,
  });
  flying.fly(held, 100);
  // The guest is sent the flight; the pilot, whose reports made it, only that they were taken.
  expect({ ...bo.all("ship_state").at(-1)!, state: null }).toEqual({ ...ada.all("ship_state").at(-1)!, state: null });
  expect(bo.all("ship_state").at(-1)!.input).toEqual(held);
  expect(ada.command("helm_leave", {}).status).toBe("APPLIED");
  h.advance(100);
  expect(bo.all("ship_state").at(-1)).toMatchObject({ pilotId: null, input: IDLE_INPUT });
  const oldContext = ship.context;
  bo.dev("system.helm");
  h.advance(100);
  for (const crew of [ada, bo]) {
    const state = crew.all("ship_state").at(-1)!;
    expect(state).toMatchObject({ shipId, pilotId: bo.id, input: IDLE_INPUT, ack: 0 });
    expect(state.context).toBeGreaterThan(oldContext);
  }
  const guestInput = { ...IDLE_INPUT, yaw: -1 };
  new Helm(bo, ms => h.advance(ms), () => h.now()).fly(guestInput, 100);
  bo.send("state_request", {});
  h.advance(100);
  expect({ ...bo.all("ship_state").at(-1)!, state: null }).toEqual({ ...ada.all("ship_state").at(-1)!, state: null });
  expect(bo.all("ship_state").at(-1)!.input).toEqual(guestInput);
});

test("a Warp to Mars lands the captain and their guest in Mars's shard, aboard, and a login finds them there", async () => {
  h = await startSystem({ shards: ALL_REGIONS });
  const { client: ada, shipId } = await aboard(h, "Ada");
  const { client: bo } = await aboard(h, "Bo");
  ada.command("party_invite", { name: "bo" });
  bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId });
  expect(beamAboard(h, bo, ada).status).toBe("APPLIED");
  h.advance(100);
  expect(h.shard<SystemShard>(EARTH).players.get(bo.id)?.frame.id).toBe(`cabin:${shipId}`);
  const cabinPosition: Vec3 = [...h.shard<SystemShard>(EARTH).players.get(bo.id)!.entity.motion.position];
  warpToMars(ada, shipId);
  // Both helm and cabin keep the committed ride through source teardown, until their destination snapshot.
  for (const crew of [ada, bo]) {
    let riding = false;
    for (const message of crew.received) {
      if (riding && message.op === "session_ready") break;
      if (message.op !== "ship_state") continue;
      const event = message.d as ShipStateEvent;
      if (event.flightPath) riding = true;
      if (riding) expect(event.flightPath?.kind).toBe("WARP");
    }
    expect(riding).toBe(true);
  }
  const earth = h.shard<SystemShard>(EARTH), red = h.shard<SystemShard>(MARS);
  expect(earth.ships.has(shipId)).toBe(false);
  expect(earth.players.has(ada.id) || earth.players.has(bo.id)).toBe(false);
  expect(red.ships.get(shipId)?.ownerId).toBe(ada.id);
  expect(regionOf(SOL, red.ships.get(shipId)!.state.position).id).toBe("MARS");
  // The captain is back at the helm; the guest is aboard the same ship, in its cabin.
  expect(red.players.get(ada.id)?.frame.id).toBe("SPACE");
  expect(red.players.get(bo.id)?.frame.id).toBe(`cabin:${shipId}`);
  expect(red.players.get(bo.id)!.entity.motion.position).toEqual(cabinPosition);
  expect(ada.all("shard_changed").at(-1)!.to).toEqual(MARS);
  const row = (id: string) => h.db.query<{ shard: string }, [string]>("SELECT shard FROM characters WHERE id = ?").get(id)!.shard;
  expect([row(ada.id), row(bo.id)]).toEqual([shardKey(MARS), shardKey(MARS)]);
  for (const crew of [ada, bo]) expect(crew.all("session_ready").at(-1)!.space!.state).toMatchObject({
    shipId, pilotId: ada.id, input: IDLE_INPUT, flightPath: null, ack: 0,
  });
  const held = { ...IDLE_INPUT, yaw: 1 };
  new Helm(ada, ms => h.advance(ms), () => h.now()).fly(held, 100);
  expect({ ...ada.all("ship_state").at(-1)!, state: null }).toEqual({ ...bo.all("ship_state").at(-1)!, state: null });
  expect(bo.all("ship_state").at(-1)!.input).toEqual(held);
  // Logging out and back in resumes on Mars's shard.
  const { identity } = await h.login("player_ada");
  ada.close();
  // The stay ends on the first tick past LINGER_MS, whatever the clock's phase.
  h.advance(LINGER_MS + TICK_MS);
  const again = h.connect(identity);
  const resumed = again.take("session_ready");
  expect(resumed.shard).toEqual(MARS);
  expect(resumed.scene).toBe("HELM");
  expect(resumed.space!.state).toMatchObject({ shipId, pilotId: again.id, input: IDLE_INPUT, flightPath: null, ack: 0 });
  h.advance(100);
  expect(again.all("ship_state").at(-1)).toMatchObject({ shipId, pilotId: again.id, input: IDLE_INPUT, flightPath: null });
});

test("dropping mid-Warp saves the arrival under the destination's shard", async () => {
  h = await startSystem({ shards: ALL_REGIONS });
  const { client: ada, shipId } = await aboard(h, "Ada");
  const ship = h.shard<SystemShard>(EARTH).ships.get(shipId)!;
  ada.dev("system.helm");
  ada.dev("system.teleport", { position: departure, forward: normalize(sub(SOL.warpAnchors.get("MARS")!.spread.center, departure)), speed: STOCK.maxSpeed });
  ship.state.throttle = 1;
  expect(ada.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  h.advance(1000);
  const { identity } = await h.login("player_ada");
  const ride = ship.flightPath!;
  ada.close();
  h.jump(ride.arrivesAt - h.now());
  h.advance(LINGER_MS);
  expect(h.db.query<{ shard: string }, [string]>("SELECT shard FROM characters WHERE id = ?").get(ada.id)!.shard).toBe(shardKey(MARS));
  const again = h.connect(identity);
  const resumed = again.take("session_ready");
  expect(resumed.shard).toEqual(MARS);
  expect(resumed.scene).toBe("HELM");
  expect(resumed.space!.state).toMatchObject({ shipId, pilotId: again.id, input: IDLE_INPUT, flightPath: null });
  expect(regionOf(SOL, h.shard<SystemShard>(MARS).ships.get(shipId)!.state.position).id).toBe("MARS");
});

test("crossing a region boundary preserves live ship motion instead of stopping it as a new boarding", async () => {
  h = await startSystem({ shards: ALL_REGIONS });
  const { client: ada, shipId } = await aboard(h, "Ada");
  ada.dev("system.helm");
  // Above the point's buoy, so nothing lies on the way out.
  ada.dev("system.teleport", { position: add(SOL.warpAnchors.get("MARS")!.spread.center, [0, 30, 0]), forward: [0, 0, 1], speed: STOCK.maxSpeed });
  const ship = h.shard<SystemShard>(EARTH).ships.get(shipId)!;
  ship.state.throttle = 1;
  h.advance(100);
  const red = h.shard<SystemShard>(MARS).ships.get(shipId)!;
  expect(h.shard<SystemShard>(EARTH).ships.has(shipId)).toBe(false);
  expect(red.pilotId).toBe(ada.id);
  expect(red.state.throttle).toBe(1);
  expect(Math.hypot(...red.state.velocity)).toBeGreaterThan(STOCK.maxSpeed * .9);
});

test("Quick Warp from deep space rides back to the region the ship left, even from the nearer region's shard", async () => {
  h = await startSystem({ shards: ALL_REGIONS });
  const { client: ada, shipId } = await aboard(h, "Ada");
  ada.dev("system.helm");
  // Just outside the Moon's core on Earth's side: deep space, nearer the Moon's region than Earth's.
  const lunaEdge = SOL_REGION_EDGES.find(edge => edge.regionId === "LUNA")!, earthEdge = SOL_REGION_EDGES.find(edge => edge.regionId === "EARTH")!;
  const earthward = normalize(sub(earthEdge.center, lunaEdge.center)), out = add(lunaEdge.center, scale(earthward, lunaEdge.radius + 5000));
  expect(regionHolding(SOL, out)).toBeNull();
  expect(regionOf(SOL, out).id).toBe("LUNA");
  ada.dev("system.teleport", { position: out, forward: earthward, speed: STOCK.maxSpeed });
  h.shard<SystemShard>(EARTH).ships.get(shipId)!.state.throttle = 1;
  h.advance(200);
  const ship = h.shard<SystemShard>(LUNA).ships.get(shipId)!;
  expect(ship.pilotId).toBe(ada.id);
  expect(ada.command("quickWarp", {}).status).toBe("APPLIED");
  expect(ship.flightPath).toMatchObject({ originId: "EARTH", destinationId: "EARTH" });
  h.jump(ship.flightPath!.arrivesAt - h.now() + 1);
  h.advance(200);
  const home = h.shard<SystemShard>(EARTH).ships.get(shipId)!, { center, radius } = SOL.warpAnchors.get("EARTH")!.spread;
  expect(distance(home.state.position, center)).toBeLessThan(radius + 10);
});

test("Warp keeps controls committed until regional authority arrives, then later acks retain fresh flight", async () => {
  h = await startSystem({ shards: ALL_REGIONS });
  const { client: ada, shipId } = await aboard(h, "Ada");
  const earth = h.shard<SystemShard>(EARTH), red = h.shard<SystemShard>(MARS), ship = earth.ships.get(shipId)!;
  // Hold destination loading open: the real process handoff is asynchronous, unlike the normal harness.
  const join = red.join.bind(red);
  let joining: Parameters<SystemShard["join"]> | undefined;
  red.join = (...args) => { joining = args; };
  ada.dev("system.helm");
  ada.dev("system.teleport", { position: departure, forward: normalize(sub(SOL.warpAnchors.get("MARS")!.spread.center, departure)), speed: STOCK.maxSpeed });
  ship.state.throttle = 1;
  expect(ada.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  const riding = ada.all("ship_state").at(-1)!;
  const sessions = ada.all("session_ready").length;
  ada.drain();
  h.jump(ship.flightPath!.arrivesAt - h.now() + 600);
  expect(joining).toBeDefined();
  expect(ada.all("session_ready")).toHaveLength(sessions);
  expect(ada.all("shard_changed").at(-1)!.to).toEqual(MARS);
  // No source completion can enable prediction while the gateway cannot deliver its controls.
  expect(ada.has("ship_state", event => event.flightPath === null)).toBe(false);
  expect(ada.all("ship_state").at(-1)!.flightPath).not.toBeNull();
  red.join = join;
  join(...joining!);
  const session = ada.all("session_ready").at(-1)!, arrival = session.space!.state;
  const arrived = red.ships.get(shipId)!;
  expect(session.scene).toBe("HELM");
  expect(arrival.flightPath).toBeNull();
  expect(arrival.context).toBeGreaterThan(riding.context);
  // The ride hands the ship back flying at full throttle; the departure's controls steer nothing of it.
  expect(arrival.state).toMatchObject({ throttle: 1 });
  expect(speedOf(arrival.state)).toBeCloseTo(arrived.stats.maxSpeed, 5);
  const snapshot = structuredClone(arrived.state);
  ada.send("flight_update", { seq: 9999, context: riding.context, input: { ...IDLE_INPUT, throttleUp: true, yaw: 1 }, state: { ...cloneState(arrived.state), throttle: 0 }, impact: 0 });
  h.advance(100);
  expect(arrived.seq).toBe(0);
  expect(arrived.state).toEqual(snapshot);
  const position: Vec3 = [...arrived.state.position];
  const pilot = new Pilot(SOL, arrived.stats, SOL_WORLD, arrival.state, arrival.context, arrival.at);
  pilot.predict(IDLE_INPUT, h.now());
  const input = { ...IDLE_INPUT, throttleUp: true };
  // Report most of a second's flight, then take the later authority.
  for (let i = 0; i < 12; i++) {
    pilot.predict(input, h.now());
    ada.send("flight_update", pilot.report(input));
    pilot.predict(input, h.now() + 50);
    h.advance(50);
  }
  const ack = ada.all("ship_state").at(-1)!;
  expect(ack.ack).toBe(12);
  expect(arrived.seq).toBe(12);
  expect(distance(arrived.state.position, position)).toBeGreaterThan(1);
  const flown = cloneState(pilot.state);
  expect(pilot.reconcile(ack, h.now())).toBe(true);
  expect(pilot.state).toEqual(flown);
  for (const stale of [arrival, riding]) expect(pilot.reconcile(stale, h.now())).toBe(false);
  expect(pilot.state).toEqual(flown);
});

test("a station's zone hears about docked ships only from its own region's shard", async () => {
  h = await startSystem({ shards: ALL_REGIONS });
  const faraday = SOL.structures.find(station => station.id === "FARADAY")!;
  expect(regionOf(SOL, faraday.position).id).toBe("EARTH");
  const published: { region: string; zoneId: string }[] = [];
  for (const id of SOL_REGIONS) {
    const shard = h.shard<SystemShard>(region(id)), publish = shard.env.publish.bind(shard.env);
    shard.env.publish = (topic, d) => {
      if (topic === "window" && d && typeof d === "object" && "zoneId" in d && typeof d.zoneId === "string") published.push({ region: id, zoneId: d.zoneId });
      publish(topic, d);
    };
  }
  h.jump(31_000);
  expect(published.length).toBeGreaterThan(0);
  for (const { region: from, zoneId } of published)
    expect(regionOf(SOL, SOL.stations.find(station => station.zone === zoneId)!.position).id).toBe(from);
});
