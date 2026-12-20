// Flight authority: the pilot flies their own ship and reports it; the shard takes a report it could have flown and refuses one it could not.
import { afterEach, expect, test } from "bun:test";
import type { EntityRef } from "../../src/shared/protocol/ids";
import { EARTH, startSystem } from "../harness/system";
import { type Harness } from "../harness";
import { Helm } from "../harness/helm";
import { TURN_LIMIT } from "../../src/server/system/flight-guard";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";
import { beamAboard } from "../harness/boarding";
import { add, adoptOrientation, axisAngle, cloneState, distance, EMPTY_WORLD, IDLE_INPUT, multiply, scale, speedOf, stepFlight, type FlightState, type Quat } from "../../src/shared/flight";
import { SHIP_STOCK } from "../../src/shared/content";
import { Pilot, SAMPLE_MS } from "../../src/shared/pilot";
import { cabinOf, SOL, SOL_WORLD, stationById } from "../../src/shared/space";
import { rockSolid, SOL_MINEABLES } from "../../src/shared/mining";
import { SOL_TRAFFIC, trafficPose } from "../../src/shared/traffic";
import { Replica } from "../../src/client/net/replica";
import { DRAW_DELAY_MS } from "../../src/shared/rewind";

let h: Harness;
afterEach(() => h?.stop());
/** The angle between two attitudes; its acos cannot resolve less than about 3e-8 (a dot product one rounding short of 1). */
const apart = (a: Quat, b: Quat) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])));

async function captain() {
  h = await startSystem();
  const client = await h.newPlayer("Ada"), shipId = grantShip(h.db, client.id);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.dev("system.helm");
  client.dev("system.teleport", { position: add(stationById(SOL, "FARADAY")!.position, [0, 20_000, 0]), speed: 0 });
  const shard = h.shard<SystemShard>(EARTH), ship = shard.ships.get(shipId)!;
  return { client, ship, shard, helm: new Helm(client, ms => h.advance(ms), () => h.now()) };
}

test("reconnecting during the stay restores the same helm, its ship flown on at its throttle, and keeps its already-running guns", async () => {
  const { client, ship, helm } = await captain();
  const { identity } = await h.login("player_ada");
  const { id: target } = client.dev("system.spawn", { enemyId: "SCOUT_DRONE", distance: 220 }) as { id: string };
  expect(client.command("space_ability", { slot: 1, target }).status).toBe("APPLIED");
  expect(ship.guns.targetId).toBe(target);
  helm.fly({ throttleUp: true, yaw: 1 }, 400);
  const before = cloneState(ship.state);
  client.close();
  h.advance(1500);
  const again = h.connect(identity), resumed = again.take("session_ready");
  expect(resumed.scene).toBe("HELM");
  expect(resumed.space!.state).toMatchObject({ shipId: ship.id, pilotId: client.id, input: IDLE_INPUT });
  const restored = h.shard<SystemShard>(EARTH).ships.get(ship.id)!;
  expect(distance(restored.state.position, before.position)).toBeGreaterThan(0);
  expect(restored.state.throttle).toBe(before.throttle);
  expect(speedOf(restored.state)).toBeGreaterThan(0);
  expect(restored.guns.targetId).toBe(target);
  expect(again.command("helm_leave", {}).status).toBe("APPLIED");
  again.close();
  const cabin = h.connect(identity).take("session_ready");
  expect(cabin.scene).toBe("INTERIOR");
  expect(cabin.space!.state.pilotId).toBeNull();
  expect(cabin.player.motion.position).toEqual([...cabinOf(restored.interior).helm]);
});

test.each(["available", "occupied", "revoked"] as const)("a returning guest's saved helm respects %s boarding state", async state => {
  const { client: owner, ship } = await captain();
  expect(owner.command("helm_leave", {}).status).toBe("APPLIED");
  const guest = await h.newPlayer("Bo"), guestShipId = grantShip(h.db, guest.id);
  guest.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  guest.dev("system.helm");
  guest.dev("system.teleport", { position: add(ship.state.position, [0, 500, 0]), speed: 0 });
  owner.command("party_invite", { name: "bo" });
  guest.command("party_accept", { inviteId: guest.take("party_invite_received").inviteId });
  expect(beamAboard(h, guest, owner).status).toBe("APPLIED");
  guest.dev("system.helm");
  const { identity } = await h.login("player_bo");
  guest.close();
  if (state === "occupied") owner.dev("system.helm");
  if (state === "revoked") expect(owner.command("ship_send_home", { targetId: guest.id }).status).toBe("APPLIED");
  const again = h.connect(identity), resumed = again.take("session_ready");
  expect(resumed.scene).toBe(state === "occupied" ? "INTERIOR" : "HELM");
  expect(resumed.space!.state.shipId).toBe(state === "revoked" ? guestShipId : ship.id);
  expect(ship.pilotId).toBe(state === "available" ? guest.id : state === "occupied" ? owner.id : null);
  expect(again.command("helm_leave", {}).status).toBe(state === "occupied" ? "REJECTED" : "APPLIED");
});

test("immediate predicted turns and thrust reach the shard as reports, and braking stops normal flight", async () => {
  const { client, ship, helm } = await captain();
  helm.fly({ yaw: 1, throttleUp: true }, 400);
  helm.fly({ throttleUp: true }, 4600);
  // The shard holds the last report: the pilot's own flight is one heartbeat ahead.
  expect(apart(ship.state.orientation, helm.state.orientation)).toBeLessThan(0.00001);
  expect(distance(ship.state.position, helm.state.position)).toBeLessThanOrEqual(ship.stats.maxSpeed * SAMPLE_MS / 1000 + 0.01);
  expect(speedOf(ship.state)).toBeCloseTo(ship.stats.maxSpeed, 5);
  helm.fly({ throttleDown: true }, 4000);
  expect(speedOf(ship.state)).toBeLessThan(0.01);
  expect(ship.state.throttle).toBe(0);
  expect(client.all("ship_state").every(event => !event.corrected)).toBe(true);
});

test("a pilot's own attitude is taken as flown, with its controls, and the shard holds it between reports", async () => {
  const { client, ship, helm } = await captain(), context = ship.context;
  helm.fly({}, 100);
  // A turn the hull can make, reported under thrust.
  const state = turned(ship, multiply(ship.state.orientation, axisAngle([0, 1, 0], ship.stats.yawRate * 0.2)));
  const input = { ...IDLE_INPUT, throttleUp: true };
  client.send("flight_update", { seq: ship.seq + 1, context, input, state, impact: 0 });
  const seq = ship.seq;
  expect(ship.context).toBe(context);
  expect(apart(ship.state.orientation, state.orientation)).toBeLessThan(1e-6);
  expect(ship.state.position).toEqual(state.position);
  expect(ship.input).toEqual(input);
  expect(ship.stateAt).toBe(h.now());
  h.advance(500);
  expect(apart(ship.state.orientation, state.orientation)).toBeLessThan(1e-6);
  expect(ship.state.position).toEqual(state.position);
  expect(client.all("ship_state").at(-1)).toMatchObject({ ack: seq, context, input, corrected: false });
});

test("a pilot turning at the hull's full rate through every control is never corrected, and the shard follows within a heartbeat", async () => {
  const { client, ship, helm } = await captain(), context = ship.context;
  for (const input of [{ yaw: 1 }, { pitch: 1, yaw: -1 }, { roll: 1, yaw: 1, pitch: 1 }, { yaw: 1 }]) {
    helm.fly({ ...input, throttleUp: true }, 2500);
    expect(ship.context).toBe(context);
    expect(apart(ship.state.orientation, helm.state.orientation)).toBeLessThan(Math.hypot(ship.stats.pitchRate, ship.stats.yawRate, ship.stats.rollRate) * SAMPLE_MS / 1000 * 1.1 + 1e-3);
  }
  helm.fly({}, 500);
  expect(apart(ship.state.orientation, helm.state.orientation)).toBeLessThan(1e-4);
  expect(client.all("ship_state").every(event => event.context <= context && !event.corrected)).toBe(true);
});

test("an attitude the hull cannot have turned to is refused: the shard holds its own and the pilot's client takes it in a new context", async () => {
  const { client, ship, helm } = await captain();
  helm.fly({ throttleUp: true }, 300);
  const context = ship.context, before = [...ship.state.orientation] as Quat, flipped = multiply(before, axisAngle([0, 1, 0], Math.PI / 2));
  const held = ship.input;
  client.send("flight_update", { seq: ship.seq + 1, context, input: { ...IDLE_INPUT, throttleUp: true, yaw: 1 }, state: turned(ship, flipped), impact: 0 });
  expect(ship.context).toBe(context + 1);
  expect(ship.corrected).toBe(true);
  expect(apart(before, ship.state.orientation)).toBeLessThan(1e-9);
  expect(ship.input).toEqual(held);
  expect(client.all("ship_state").at(-1)).toMatchObject({ context: context + 1, corrected: true });
  // The pilot's client takes the shard's attitude and flies on from it, uncorrected.
  helm.fly({ throttleUp: true, yaw: 1 }, 1000);
  expect(ship.context).toBe(context + 1);
  expect(apart(ship.state.orientation, helm.state.orientation)).toBeLessThan(ship.stats.yawRate * SAMPLE_MS / 1000 * 1.1 + 1e-3);
});

test("a pilot who keeps turning faster than the hull can is refused before the shard passes the hull's limit, and one at 0.9 of the rate never is", async () => {
  const { client, ship } = await captain(), context = ship.context;
  const started = [...ship.state.orientation] as Quat, t0 = h.now();
  const report = (turn: number) => {
    const reported = multiply(ship.state.orientation, axisAngle([0, 1, 0], ship.stats.yawRate * 0.05 * turn));
    client.send("flight_update", { seq: ship.seq + 1, context: ship.context, input: IDLE_INPUT, state: turned(ship, reported), impact: 0 });
    h.advance(50);
  };
  // Reports every 50 ms turning 1.4 times the yaw rate from what the shard took: refused once the credit runs out.
  for (let i = 0; i < 40 && ship.context === context; i++) report(1.4);
  expect(ship.context).toBe(context + 1);
  expect(ship.corrected).toBe(true);
  const seconds = (h.now() - t0) / 1000;
  expect(apart(started, ship.state.orientation)).toBeLessThanOrEqual(ship.stats.yawRate * (seconds * TURN_LIMIT.tolerance + TURN_LIMIT.stallSeconds) + 1e-6);
  // The same pilot at 0.9 of the rate is taken whole every time.
  for (let i = 0; i < 80; i++) report(0.9);
  expect(ship.context).toBe(context + 1);
});

test("a newly visible turning ship extrapolates its initial spin in the authoritative direction", async () => {
  const { ship, helm } = await captain();
  const input = { ...IDLE_INPUT, pitch: 1, yaw: 1, roll: 1 };
  helm.fly(input, 400);
  const replica = new Replica();
  replica.apply("entity_enter", { ref: 1 as EntityRef, entity: structuredClone(ship.entity) });
  const drawn = replica.motionAt(ship.id, ship.entity.asOf + DRAW_DELAY_MS.ticked + 50)!;
  const expected = stepFlight(ship.state, input, ship.stats, 0.05, EMPTY_WORLD).state;
  for (let axis = 0; axis < 4; axis++) expect(drawn.orientation[axis]).toBeCloseTo(expected.orientation[axis]!, 3);
});

test.each([0.35])("leaving the helm drops the controls but keeps throttle %s and cruising flight, which carries on unpiloted; returning does not reset it", async throttle => {
  const { client, ship, helm } = await captain();
  helm.fly({ throttleUp: true }, ship.stats.maxSpeed * throttle / ship.stats.accel * 1000);
  helm.fly({}, 1000);
  const before = cloneState(ship.state);
  expect(before.throttle).toBeCloseTo(throttle, 8);
  expect(speedOf(before)).toBeCloseTo(throttle * ship.stats.maxSpeed, 5);
  // Controls reported just before standing up must not brake or steer the now-unpiloted ship.
  client.send("flight_update", { seq: ship.seq + 1, context: ship.context, input: { ...IDLE_INPUT, throttleDown: true, yaw: 1 }, state: cloneState(before), impact: 0 });
  expect(ship.input).toEqual({ ...IDLE_INPUT, throttleDown: true, yaw: 1 });
  expect(client.command("helm_leave", {}).status).toBe("APPLIED");
  expect(ship.pilotId).toBeNull();
  expect(ship.input).toEqual(IDLE_INPUT);
  expect(ship.state).toEqual(before);
  h.advance(4000);
  expect(ship.state.throttle).toBe(before.throttle);
  expect(speedOf(ship.state)).toBeCloseTo(speedOf(before), 5);
  expect(ship.state.orientation).toEqual(before.orientation);
  expect(distance(ship.state.position, add(before.position, scale(before.velocity, 4)))).toBeLessThan(0.01);
  const cruising = cloneState(ship.state);
  client.dev("system.helm");
  expect(ship.pilotId).toBe(client.id);
  expect(ship.state.throttle).toBe(cruising.throttle);
  expect(ship.state.velocity).toEqual(cruising.velocity);
});

test("only the owner can displace a pilot, within console reach, without inheriting controls or guns", async () => {
  h = await startSystem();
  const owner = await h.newPlayer("Ada"), guest = await h.newPlayer("Bo"), other = await h.newPlayer("Cy");
  const shipId = grantShip(h.db, owner.id);
  owner.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  for (const visitor of [guest, other]) {
    grantShip(h.db, visitor.id);
    visitor.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
    owner.command("party_invite", { name: visitor.name.toLowerCase() });
    visitor.command("party_accept", { inviteId: visitor.take("party_invite_received").inviteId });
    expect(beamAboard(h, visitor, owner).status).toBe("APPLIED");
  }
  h.advance(100);
  const shard = h.shard<SystemShard>(EARTH), ship = shard.ships.get(shipId)!, cabin = cabinOf(ship.interior);
  for (const visitor of [guest, other])
    visitor.dev("system.stand", { at: [cabin.helm[0], cabin.helm[2]], yaw: 0 });
  expect(guest.command("helm_take", {}).status).toBe("APPLIED");
  guest.dev("system.teleport", { position: add(stationById(SOL, "FARADAY")!.position, [0, 20_000, 0]), speed: 10 });
  ship.state.throttle = 0.4;
  const { id } = guest.dev("system.spawn", { enemyId: "PIRATE_MARAUDER", distance: 220 }) as { id: string };
  expect(guest.command("space_ability", { slot: 1, target: id }).status).toBe("APPLIED");
  const context = ship.context, before = cloneState(ship.state), held = { ...IDLE_INPUT, yaw: 1, throttleDown: true };
  // Someone standing at the console is not the pilot.
  expect(other.command("flight_update", { seq: 1, context, input: held, state: cloneState(before), impact: 0 }))
    .toMatchObject({ status: "REJECTED", reason: "NOT_AT_HELM" });
  guest.send("flight_update", { seq: 1, context, input: held, state: cloneState(before), impact: 0 });
  expect(ship.input).toEqual(held);
  // The shard keeps the report as flown, its attitude renormalized: nothing after this moves the ship.
  const flown = cloneState(ship.state);
  expect(other.command("helm_take", {})).toMatchObject({ status: "REJECTED", reason: "HELM_TAKEN" });
  owner.dev("system.stand", { at: [cabin.pad[0], cabin.pad[2]], yaw: 0 });
  expect(owner.command("helm_take", {})).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
  expect(ship.pilotId).toBe(guest.id);
  expect(ship.guns.targetId).toBe(id);
  expect(ship.state).toEqual(flown);
  owner.dev("system.stand", { at: [cabin.helm[0], cabin.helm[2]], yaw: 0 });
  expect(owner.command("helm_take", {}).status).toBe("APPLIED");
  expect(ship.pilotId).toBe(owner.id);
  expect(owner.all("player_placed").at(-1)).toMatchObject({ scene: "HELM", reason: "HELM_TAKE" });
  expect(guest.all("player_placed").at(-1)).toMatchObject({ scene: "INTERIOR", reason: "HELM_LEAVE" });
  expect(shard.players.get(guest.id)!.entity.motion.position).toEqual([...cabin.helm]);
  expect(ship.state).toEqual(flown);
  expect(ship.input).toEqual(IDLE_INPUT);
  expect(ship.guns.targetId).toBeNull();
  expect(ship.context).toBeGreaterThan(context);
  for (const visitor of [guest, other])
    expect(visitor.command("helm_take", {})).toMatchObject({ status: "REJECTED", reason: "HELM_TAKEN" });
  expect(guest.command("flight_update", { seq: 2, context, input: held, state: cloneState(before), impact: 0 }))
    .toMatchObject({ status: "REJECTED", reason: "NOT_AT_HELM" });
  // The new pilot's client has not yet seen the new context: its report of the old one is dropped.
  owner.send("flight_update", { seq: 999, context, input: held, state: cloneState(before), impact: 0 });
  h.advance(100);
  expect(ship.state).toEqual(flown);
  expect(ship.input).toEqual(IDLE_INPUT);
  expect(owner.command("helm_leave", {}).status).toBe("APPLIED");
  expect(other.command("helm_take", {}).status).toBe("APPLIED");
  expect(ship.pilotId).toBe(other.id);
});

test("a selected throttle still accelerates an unpiloted ship from rest", async () => {
  const { client, ship } = await captain();
  ship.state.throttle = 0.4;
  const from = [...ship.state.position];
  expect(speedOf(ship.state)).toBe(0);
  expect(client.command("helm_leave", {}).status).toBe("APPLIED");
  h.advance(3000);
  expect(ship.state.throttle).toBe(0.4);
  expect(speedOf(ship.state)).toBeCloseTo(ship.stats.maxSpeed * 0.4, 5);
  expect(distance(ship.state.position, from)).toBeGreaterThan(100);
});

test("a silent pilot's ship flies on from their last report in a new context, and a report from before the takeover is dropped", async () => {
  const { client, ship, helm } = await captain();
  helm.fly({ throttleUp: true }, 1000);
  const held = cloneState(ship.state), context = ship.context;
  h.advance(2000);
  expect(ship.context).toBeGreaterThan(context);
  // A placement, not a refusal: the pilot's client snaps to the shard's ship.
  expect(client.all("ship_state").at(-1)).toMatchObject({ context: ship.context, corrected: false });
  expect(ship.state.throttle).toBe(held.throttle);
  const flown = cloneState(ship.state);
  expect(distance(flown.position, held.position)).toBeGreaterThan(1.9 * speedOf(held));
  // A stalled burst arriving late describes where the ship was: it never pulls the ship back.
  client.send("flight_update", { seq: 10_000, context, input: IDLE_INPUT, state: held, impact: 0 });
  h.advance(50);
  expect(distance(ship.state.position, held.position)).toBeGreaterThan(distance(flown.position, held.position));
});

test("the former speed-ratchet sequence cannot supply position, velocity, attitude, handling or impacts: each report is refused and the shard's own state stands", async () => {
  const { client, ship } = await captain(), before = cloneState(ship.state);
  let speed = ship.stats.maxSpeed;
  const forged = cloneState(before);
  for (let i = 1; i <= 20; i++) {
    speed *= 1.2;
    forged.velocity = [speed, 0, 0];
    forged.position = add(forged.position, [speed * 0.05, 0, 0]);
    forged.orientation = [1, 0, 0, 0];
    forged.throttle = 1;
    forged.stun = 0;
    const context = ship.context;
    client.send("flight_update", { seq: ship.seq + 1, context, input: IDLE_INPUT, state: forged, impact: 100 });
    expect(ship.context).toBe(context + 1);
    expect(ship.corrected).toBe(true);
    h.advance(50);
  }
  expect(ship.state.position).toEqual(before.position);
  expect(ship.state.orientation).toEqual(before.orientation);
  expect(speedOf(ship.state)).toBe(0);
  expect(ship.defense.shields).toBe(SHIP_STOCK.defense.shields);
});

test("a report the hull could not have flown is refused: the shard's own state starts a new context, flagged as a correction, and the controls are kept", async () => {
  const { client, ship, helm } = await captain();
  helm.fly({ throttleUp: true }, 500);
  const context = ship.context, held = { ...IDLE_INPUT, throttleUp: true, yaw: 0.5 }, state = cloneState(ship.state);
  client.send("flight_update", { seq: ship.seq + 1, context, input: held, state, impact: 0 });
  expect(ship.input).toEqual(held);
  // A jump further than the hull's speed reaches since the last report.
  const jumped = cloneState(state);
  jumped.position = add(jumped.position, [ship.stats.maxSpeed * 30, 0, 0]);
  client.send("flight_update", { seq: ship.seq + 1, context, input: { ...IDLE_INPUT, throttleDown: true }, state: jumped, impact: 0 });
  expect(ship.context).toBe(context + 1);
  expect(ship.corrected).toBe(true);
  expect(ship.seq).toBe(0);
  expect(ship.state).toEqual(state);
  expect(ship.input).toEqual(held);
  const event = client.all("ship_state").at(-1)!;
  expect(event).toMatchObject({ context: context + 1, corrected: true, ack: 0, input: held });
  expect(distance(event.state.position, state.position)).toBeLessThan(1e-3);
  expect(event.state.throttle).toBeCloseTo(state.throttle, 6);
  // Reports of the refused context are dropped; the first of the new one is taken.
  client.send("flight_update", { seq: 1, context, input: IDLE_INPUT, state: jumped, impact: 0 });
  expect(ship.seq).toBe(0);
  const next = { ...IDLE_INPUT, throttleUp: true };
  client.send("flight_update", { seq: 1, context: context + 1, input: next, state, impact: 0 });
  expect(ship.seq).toBe(1);
  expect(ship.input).toEqual(next);
  expect(ship.context).toBe(context + 1);
  // The pilot's client takes the correction and flies on from it, uncorrected again.
  helm.fly({ throttleUp: true }, 1000);
  expect(ship.context).toBe(context + 1);
  expect(speedOf(ship.state)).toBeGreaterThan(1);
  expect(client.all("ship_state").every(event => event.context <= context + 1)).toBe(true);
});

test("a pilot flying through a solid or past the hull's speed is corrected, and a placement is not a correction", async () => {
  const { client, ship } = await captain();
  const placed = ship.context;
  client.dev("system.teleport", { position: [...ship.state.position], speed: 0 });
  expect(client.all("ship_state").at(-1)).toMatchObject({ context: placed + 1, corrected: false });
  const fast = cloneState(ship.state);
  fast.velocity = [ship.stats.maxSpeed * 3, 0, 0];
  client.send("flight_update", { seq: 1, context: ship.context, input: IDLE_INPUT, state: fast, impact: 0 });
  expect(client.all("ship_state").at(-1)).toMatchObject({ context: placed + 2, corrected: true });
  expect(speedOf(ship.state)).toBe(0);
});

test("an impact the pilot reports costs the shields, and one no speed of the hull's could lose is refused", async () => {
  const { client, ship } = await captain(), full = ship.defense.shields, context = ship.context;
  client.send("flight_update", { seq: 1, context, input: IDLE_INPUT, state: cloneState(ship.state), impact: ship.stats.maxSpeed * 0.5 });
  expect(ship.context).toBe(context);
  expect(ship.defense.shields).toBeLessThan(full);
  const hurt = ship.defense.shields;
  client.send("flight_update", { seq: 2, context, input: IDLE_INPUT, state: cloneState(ship.state), impact: ship.stats.maxSpeed * 3 });
  expect(ship.defense.shields).toBe(hurt);
  expect(ship.context).toBe(context + 1);
  expect(ship.corrected).toBe(true);
});

test("reports of a derelict's console are ignored until it is towed home", async () => {
  const { client, ship } = await captain();
  client.dev("system.defense", { shields: 0 });
  expect(ship.derelict).not.toBeNull();
  const context = ship.context, before = cloneState(ship.state), moved = cloneState(before);
  moved.position = add(moved.position, [ship.stats.maxSpeed * 0.1, 0, 0]);
  client.send("flight_update", { seq: ship.seq + 1, context, input: { ...IDLE_INPUT, throttleUp: true, yaw: 1 }, state: moved, impact: 0 });
  h.advance(1000);
  expect(ship.state).toEqual(before);
  expect(ship.input).toEqual(IDLE_INPUT);
  expect(ship.context).toBe(context);
  expect(client.command("space_respawn", {}).status).toBe("APPLIED");
});

test("out-of-order reports and reports from an earlier placement cannot change the current flight", async () => {
  const { client, ship } = await captain(), context = ship.context, yaw = { ...IDLE_INPUT, yaw: 1 };
  client.send("flight_update", { seq: 2, context, input: yaw, state: cloneState(ship.state), impact: 0 });
  client.send("flight_update", { seq: 1, context, input: { ...IDLE_INPUT, throttleUp: true }, state: cloneState(ship.state), impact: 0 });
  client.send("flight_update", { seq: 2, context, input: { ...IDLE_INPUT, roll: 1 }, state: cloneState(ship.state), impact: 0 });
  h.advance(100);
  expect(ship.seq).toBe(2);
  expect(ship.input).toEqual(yaw);
  client.dev("system.teleport", { position: [...ship.state.position], speed: 0 });
  const placed = cloneState(ship.state), moved = cloneState(placed);
  moved.position = add(moved.position, [1, 0, 0]);
  client.send("flight_update", { seq: 9999, context, input: { ...IDLE_INPUT, throttleUp: true, roll: 1 }, state: moved, impact: 0 });
  h.advance(100);
  expect(ship.state).toEqual(placed);
  expect(ship.input).toEqual(IDLE_INPUT);
  expect(ship.seq).toBe(0);
});

test("a fresh snapshot, placement and helm handoff replace owner baselines without replaying old controls", async () => {
  const { client, ship, helm } = await captain();
  helm.fly({ yaw: 1, throttleUp: true }, 300);
  client.send("state_request", {});
  const snapshot = client.all("session_ready").at(-1)!.space!.state;
  expect(snapshot.input).toEqual(ship.input);
  expect(snapshot.pilotId).toBe(client.id);
  helm.fly({ yaw: 1, throttleUp: true }, 100);
  expect(client.all("ship_state").at(-1)!.input).toEqual(ship.input);

  const context = ship.context;
  client.dev("system.teleport", { position: [...ship.state.position], speed: 0 });
  const placed = client.all("ship_state").at(-1)!;
  expect(placed.context).toBeGreaterThan(context);
  expect(placed.input).toEqual(IDLE_INPUT);
  expect(placed.ack).toBe(0);
  expect(client.command("helm_leave", {}).status).toBe("APPLIED");
  h.advance(100);
  expect(client.all("ship_state").at(-1)).toMatchObject({ pilotId: null, input: IDLE_INPUT });
  client.dev("system.helm");
  h.advance(100);
  expect(client.all("ship_state").at(-1)).toMatchObject({ pilotId: client.id, input: IDLE_INPUT, ack: 0 });
  expect(ship.state.spin).toEqual([0, 0, 0]);
});

test("only valid bounded axes and exact report fields can influence authoritative flight", async () => {
  const { client, ship } = await captain(), before = cloneState(ship.state);
  const sent = (patch: object) => client.command("flight_update", { seq: 1, context: ship.context, input: IDLE_INPUT, state: cloneState(before), impact: 0, ...patch });
  for (const input of [
    { ...IDLE_INPUT, yaw: 1.001 }, { ...IDLE_INPUT, pitch: -1.001 },
    { ...IDLE_INPUT, roll: "1" }, { ...IDLE_INPUT, throttleUp: 1 }, { ...IDLE_INPUT, throttle: 1 },
  ]) expect(sent({ input })).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
  // A field beside the report's own five is no part of a report.
  expect(sent({ seconds: 100 })).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
  for (const state of [
    { ...before, extra: 1 }, { ...before, orientation: [0, 0, 0, 2] }, { ...before, orientation: [0, 0, 0] }, { ...before, throttle: 2 },
    { ...before, position: [NaN, 0, 0] }, { ...before, stun: -1 },
  ]) expect(sent({ state })).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
  expect(sent({ impact: -1 })).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
  const { state: _state, ...withoutState } = { seq: 1, context: ship.context, input: IDLE_INPUT, state: before, impact: 0 };
  expect(client.command("flight_update", withoutState)).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
  h.advance(100);
  expect(ship.state).toEqual(before);
  expect(ship.seq).toBe(0);
});

test("static rock collisions are met by the pilot's own flight, and the impact it reports costs the shield", async () => {
  const { client, ship, helm } = await captain();
  const rock = [...SOL_MINEABLES.values()].find(mineable => rockSolid(mineable.rock) > 10)!.rock;
  const radius = rockSolid(rock);
  client.dev("system.teleport", {
    position: add(rock.position, [0, 0, -radius - ship.stats.radius - ship.stats.keel - 30]),
    forward: [0, 0, 1], speed: ship.stats.maxSpeed,
  });
  const context = ship.context;
  helm.fly({ throttleUp: true }, 500);
  expect(ship.defense.shields).toBeLessThan(SHIP_STOCK.defense.shields);
  expect(distance(ship.state.position, rock.position)).toBeGreaterThanOrEqual(radius + ship.stats.radius - 0.01);
  // A hull that met the rock as the pilot's solver says is not refused.
  expect(ship.context).toBe(context);
  expect(ship.corrected).toBe(false);
});

test("a report that cuts through a rock is refused", async () => {
  const { client, ship } = await captain();
  const rock = [...SOL_MINEABLES.values()].find(mineable => rockSolid(mineable.rock) > 10)!.rock;
  const radius = rockSolid(rock), gap = radius + ship.stats.radius + ship.stats.keel + 30;
  client.dev("system.teleport", { position: add(rock.position, [0, 0, -gap]), forward: [0, 0, 1], speed: 0 });
  const context = ship.context, through = cloneState(ship.state);
  through.position = add(rock.position, [0, 0, gap]);
  client.send("flight_update", { seq: 1, context, input: IDLE_INPUT, state: through, impact: 0 });
  expect(ship.context).toBe(context + 1);
  expect(ship.corrected).toBe(true);
  expect(distance(ship.state.position, rock.position)).toBeGreaterThan(radius);
  expect(distance(ship.state.position, through.position)).toBeGreaterThan(gap);
});

test("civilian traffic does not displace, damage or stun authoritative or predicted player flight", async () => {
  const { client, ship } = await captain();
  const shuttle = SOL_TRAFFIC.vehicles.get("civil:ellis-shuttle:0")!, lane = SOL_TRAFFIC.lanes.get(shuttle.lane)!;
  const middle = (lane.travelSeconds / 2 - shuttle.phaseSeconds) * 1000;
  h.wallClock += middle - h.clock;
  h.clock = middle;
  const at = trafficPose(SOL_TRAFFIC, shuttle, h.now() + 50).position, speed = ship.stats.maxSpeed;
  client.dev("system.teleport", { position: add(at, [-speed * 0.05, 0, 0]), forward: [1, 0, 0], speed });
  ship.state.throttle = 1;
  const pilot = new Pilot(SOL, ship.stats, SOL_WORLD, ship.state, ship.context, h.now());
  expect(pilot.predict(IDLE_INPUT, h.now() + 100)).toBe(0);
  h.advance(100);
  client.send("flight_update", pilot.report(IDLE_INPUT));
  const expected = add(at, [speed * 0.05, 0, 0]);
  expect(ship.corrected).toBe(false);
  expect(distance(ship.state.position, expected)).toBeLessThan(0.00001);
  expect(distance(pilot.state.position, expected)).toBeLessThan(0.00001);
  expect(ship.defense.shields).toBe(SHIP_STOCK.defense.shields);
  expect(ship.state.stun).toBe(0);
});

function turned(ship: { state: FlightState }, orientation: Quat): FlightState {
  const state = cloneState(ship.state);
  adoptOrientation(state, orientation);
  return state;
}
