import { afterEach, describe, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";
import { beamAboard } from "../harness/boarding";
import { add, cloneState, distance, IDLE_INPUT, normalize, scale, sub } from "../../src/shared/flight";
import type { Entity } from "../../src/shared/protocol/entities";
import { SOL } from "../../src/shared/space";
import { ALL_REGIONS, type Harness, type ScriptedClient } from "../harness";

const MARS = { kind: "SYSTEM", id: "SOL", region: "MARS" } as const;
const ZONE = { kind: "ZONE", id: "FARADAY_STATION" } as const;
const FIVE_MINUTES = 5 * 60 * 1000;
let h: Harness;
afterEach(() => h?.stop());
const earth = () => h.shard<SystemShard>(EARTH);

async function aboard(name: string) {
  const client = await h.newPlayer(name);
  const shipId = grantShip(h.db, client.id, "ORCHARD_PIONEER");
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.dev("system.helm");
  return { client, shipId };
}

async function setup() {
  h = await startSystem({ shards: ALL_REGIONS });
  const captain = await aboard("Ada"), observer = await aboard("Bo");
  const position = earth().ships.get(captain.shipId)!.state.position;
  observer.client.dev("system.teleport", { position: add(position, [0, 250, 0]), speed: 0 });
  captain.client.dev("system.teleport", { position, forward: [1, 0, 0], up: [0, 1, 0], speed: 0 });
  h.advance(100);
  expect(observer.client.view.get(captain.shipId)).toMatchObject({ id: captain.shipId, kind: "SHIP", lingering: false });
  return { captain, observer };
}

function visit(host: ScriptedClient, guest: ScriptedClient) {
  expect(host.command("party_invite", { name: guest.name.toLowerCase() }).status).toBe("APPLIED");
  expect(guest.command("party_accept", { inviteId: guest.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  expect(beamAboard(h, guest, host).status).toBe("APPLIED");
}

function noChurn(observer: ScriptedClient, shipId: string) {
  expect(observer.has("entity_leave", event => event.id === shipId)).toBe(false);
  expect(observer.has("entity_enter", event => event.entity.id === shipId)).toBe(false);
}

function frozenExterior(observer: ScriptedClient, before: Entity) {
  const exterior = observer.view.get(before.id);
  expect(exterior).toBeDefined();
  expect(exterior).toMatchObject({
    id: before.id, kind: before.kind, name: before.name, ship: before.ship,
    activity: before.activity, lingering: true,
    motion: { velocity: [0, 0, 0], acceleration: [0, 0, 0], angularVelocity: [0, 0, 0] },
  });
  // Upright motion batches use milliradian yaw; placements carry the full quaternion.
  expect(distance(exterior!.motion.position, before.motion.position)).toBeLessThan(0.01);
  for (let axis = 0; axis < 4; axis++)
    expect(Math.abs(exterior!.motion.orientation[axis]! - before.motion.orientation[axis]!)).toBeLessThan(0.0003);
  return structuredClone(exterior!);
}

/** One tick at `time`, nothing simulated on the way. */
const tickAt = (time: number) => h.jump(time - h.now());

describe("lingering ship exteriors", () => {
  test.each(["beam_down", "visit", "logout"] as const)("%s freezes the existing exterior for five minutes without despawning it", async departure => {
    const { captain, observer } = await setup();
    const { client, shipId } = captain, witness = observer.client;
    if (departure === "logout") {
      const ship = earth().ships.get(shipId)!;
      client.dev("system.teleport", { position: ship.state.position, forward: [1, 0, 0], up: [0, 1, 0], speed: 80 });
      client.send("flight_update", { seq: ship.seq + 1, context: ship.context, input: { ...IDLE_INPUT, throttleUp: true }, state: cloneState(ship.state), impact: 0 });
      h.advance(100);
      expect(witness.view.get(shipId)!.motion.velocity.some(value => value !== 0)).toBe(true);
    }
    let before = structuredClone(witness.view.get(shipId)!);
    let pose = structuredClone(earth().ships.get(shipId)!.entity.motion);
    witness.drain();
    const departedAt = h.now() + (departure === "logout" ? 10_000 : 0);
    if (departure === "beam_down") expect(client.command("beam_down", { padId: "ARRIVALS_PAD" }).status).toBe("APPLIED");
    else if (departure === "visit") visit(witness, client);
    else {
      client.close();
      h.jump(10_000);
      pose = structuredClone(earth().exterior.lingeringShips.get(shipId)!.entity.motion);
      before = structuredClone(witness.view.get(shipId)!);
    }
    h.advance(100);

    expect(earth().ships.has(shipId)).toBe(false);
    expect(earth().exterior.lingeringShips.has(shipId)).toBe(true);
    expect(earth().exterior.lingeringShips.get(shipId)!.entity.motion.position).toEqual(pose.position);
    expect(earth().exterior.lingeringShips.get(shipId)!.entity.motion.orientation).toEqual(pose.orientation);
    const frozen = frozenExterior(witness, before);
    noChurn(witness, shipId);

    tickAt(departedAt + FIVE_MINUTES - 1);
    expect(witness.view.get(shipId)).toEqual(frozen);
    expect(earth().ships.has(shipId)).toBe(false);
    noChurn(witness, shipId);

    h.advance(1);
    expect(witness.view.has(shipId)).toBe(false);
    expect(earth().exterior.lingeringShips.has(shipId)).toBe(false);
    expect(witness.take("entity_leave", event => event.id === shipId).id).toBe(shipId);
    expect(witness.has("entity_leave", event => event.id === shipId)).toBe(false);
    expect(witness.has("entity_enter", event => event.entity.id === shipId)).toBe(false);
  });

  test.each(["beam_up", "leave_visit", "login"] as const)("%s reactivates the same identity without churn or the old expiry removing it", async returnBy => {
    const { captain, observer } = await setup();
    const { client, shipId } = captain, witness = observer.client;
    const identity = returnBy === "login" ? (await h.login("player_ada")).identity : null;
    witness.drain();
    const departedAt = h.now() + (returnBy === "login" ? 10_000 : 0);
    if (returnBy === "beam_up") expect(client.command("beam_down", { padId: "ARRIVALS_PAD" }).status).toBe("APPLIED");
    else if (returnBy === "leave_visit") visit(witness, client);
    else { client.close(); h.jump(10_000); }
    h.advance(100);
    expect(witness.view.get(shipId)?.lingering).toBe(true);
    const waited = [...witness.view.get(shipId)!.motion.position];
    noChurn(witness, shipId);
    tickAt(departedAt + FIVE_MINUTES / 2);

    if (returnBy === "beam_up") client.dev("dev.goto", { address: EARTH, arrival: { kind: "RECALL", shipId, zoneId: ZONE.id } });
    else if (returnBy === "leave_visit") expect(client.command("ship_leave", {}).status).toBe("APPLIED");
    else h.connect(identity!).take("session_ready");
    h.advance(100);
    expect(earth().ships.has(shipId)).toBe(true);
    expect(earth().exterior.lingeringShips.has(shipId)).toBe(false);
    expect(witness.view.get(shipId)).toMatchObject({ id: shipId, lingering: false });
    expect([...witness.view.values()].filter(entity => entity.ship?.ownerId === client.id)).toHaveLength(1);
    noChurn(witness, shipId);
    // Beamed up from the station it was left at, the ship is where its exterior waited.
    if (returnBy === "beam_up") expect(distance(earth().ships.get(shipId)!.state.position, waited)).toBeLessThan(0.01);

    tickAt(departedAt + FIVE_MINUTES + 1);
    expect(earth().ships.has(shipId)).toBe(true);
    expect(witness.view.get(shipId)?.lingering).toBe(false);
    noChurn(witness, shipId);
  });

  test("a visiting captain returning in another region clears the old exterior, while the host's region handoff never lingers", async () => {
    const { captain, observer } = await setup();
    const host = await aboard("Cy");
    host.client.dev("system.teleport", { position: add(earth().ships.get(captain.shipId)!.state.position, [0, 500, 0]), speed: 0 });
    h.advance(100);
    observer.client.drain();
    visit(host.client, captain.client);
    h.advance(100);
    expect(observer.client.view.get(captain.shipId)?.lingering).toBe(true);
    noChurn(observer.client, captain.shipId);

    const ship = earth().ships.get(host.shipId)!;
    const mars = SOL.bodies.find(body => body.id === "MARS")!, earthBody = SOL.bodies.find(body => body.id === "EARTH")!;
    const departure = add(earthBody.position, scale(normalize(sub(mars.position, earthBody.position)), earthBody.radius + 5000));
    host.client.dev("system.teleport", { position: departure, forward: normalize(sub(SOL.warpAnchors.get("MARS")!.spread.center, departure)), speed: ship.stats.maxSpeed });
    ship.state.throttle = 1;
    expect(host.client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
    tickAt(ship.flightPath!.arrivesAt + 1);
    h.advance(200);
    const red = h.shard<SystemShard>(MARS);
    expect(host.client.session!.shard).toEqual(MARS);
    expect(captain.client.session!.shard).toEqual(MARS);
    expect(earth().ships.has(host.shipId)).toBe(false);
    expect(earth().exterior.lingeringShips.has(host.shipId)).toBe(false);
    expect(observer.client.view.has(host.shipId)).toBe(false);
    expect(red.ships.has(host.shipId)).toBe(true);
    expect(earth().exterior.lingeringShips.has(captain.shipId)).toBe(true);
    expect(observer.client.view.get(captain.shipId)?.lingering).toBe(true);

    observer.client.drain();
    expect(captain.client.command("ship_leave", {}).status).toBe("APPLIED");
    h.advance(100);
    expect(captain.client.session!.shard).toEqual(MARS);
    expect(red.ships.has(captain.shipId)).toBe(true);
    expect(host.client.view.get(captain.shipId)).toMatchObject({ id: captain.shipId, lingering: false });
    expect(earth().exterior.lingeringShips.has(captain.shipId)).toBe(false);
    expect(observer.client.view.has(captain.shipId)).toBe(false);
    expect(observer.client.has("entity_leave", event => event.id === captain.shipId)).toBe(true);
    expect(observer.client.has("entity_enter", event => event.entity.id === captain.shipId)).toBe(false);
    expect(observer.client.all("entity_update").some(event => event.id === host.shipId && event.lingering === true)).toBe(false);
  });
});
