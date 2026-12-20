import { afterEach, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { fightShip, inFight } from "../harness/combat";
import { SOL_SOURCE } from "../../content/systems/sol";
import { CONTENT, SHIP_STOCK, STARTER_HULL } from "../../src/shared/content";
import { add, axisAngle, cloneState, colliderBound, conjugate, contact, cross, distance, dot, flightStats, forwardOf, HANDLING, IDLE_INPUT, keelOffsets, lookRotation, multiply, normalize, restingState, rightOf, scale, speedOf, sub, upOf, type Collider, type FlightState, type FlightStats, type FlightWorld, type Vec3 } from "../../src/shared/flight";
import { inDeepSpace, inFatigueSpace, regionHolding, regionOf, SOL_REGION_EDGES } from "../../src/shared/deep-space";
import { flightPathAlong, flightPathPeak, flightPathState, warpRide, warpRoute, type FlightPathRide, type WarpKind } from "../../src/shared/flight-path";
import { cabinOf, fromLocal, SOL, stationById, systemWorld, toSun } from "../../src/shared/space";
import { checkedSystem } from "./checked-system";
import { quickWarpHome, quickWarpRefusal, WARP, warpAtMaxSpeed, warpReadiness, warpTarget } from "../../src/shared/warp";
import { SOL_MINEABLES } from "../../src/shared/mining";
import { areaGap, laneDistance } from "../../src/shared/fields";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip, shipOf } from "../../src/server/system/ships";
import { beamAboard } from "../harness/boarding";
import { countItem } from "../../src/shared/loadout";
import { ALL_REGIONS, type Harness, type ScriptedClient } from "../harness";
import { Helm } from "../harness/helm";
import { SAMPLE_MS } from "../../src/shared/pilot";

const STOCK = flightStats(CONTENT.ships[STARTER_HULL]!, []);
const earth = SOL_REGION_EDGES.find(edge => edge.regionId === "EARTH")!, lunaEdge = SOL_REGION_EDGES.find(edge => edge.regionId === "LUNA")!;
const mars = SOL.bodies.find(body => body.id === "MARS")!;
/** Open space just outside Earth's core on its far side from the Moon's: nearest Earth's, with Mars clear of the Moon on the nose. */
const outside = add(earth.center, scale(normalize(sub(earth.center, lunaEdge.center)), earth.radius + 5000));
/** The direction of a region's Warp aim, its planet, from `position`. */
const aimFrom = (id: string, position: Vec3): Vec3 => normalize(sub(SOL.bodies.find(body => body.id === id)!.position, position));
const stateToward = (id: string, position: Vec3 = outside, speed = STOCK.maxSpeed): FlightState => {
  const direction = aimFrom(id, position);
  return { ...restingState(position, lookRotation(direction)), velocity: scale(direction, speed), throttle: 1 };
};
let h: Harness;
afterEach(() => h?.stop());
function prime(client: ScriptedClient) {
  client.dev("system.teleport", { position: outside, forward: aimFrom("MARS", outside), speed: STOCK.maxSpeed });
  const shard = h.shard<SystemShard>(client.session!.shard), ship = shard.ships.get(shard.players.get(client.id)!.shipId!)!;
  ship.state.throttle = 1;
}
async function captain(primed = true) {
  h = await startSystem({ shards: ALL_REGIONS });
  const client = await h.newPlayer("Ada"), shipId = grantShip(h.db, client.id);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.dev("system.helm");
  const shard = h.shard<SystemShard>(EARTH), ship = shard.ships.get(shipId)!;
  const helm = new Helm(client, ms => h.advance(ms), () => h.now());
  if (primed) prime(client);
  const stage = (id = "MARS", position = outside, speed = STOCK.maxSpeed) => {
    client.dev("system.teleport", { position, forward: aimFrom(id, position), speed });
    ship.state.throttle = 1;
  };
  return { client, ship, shard, helm, stage };
}

test("every body is its own region, each with exactly one arrival", () => {
  const luna = SOL.bodies.find(body => body.id === "LUNA")!;
  expect(regionOf(SOL, luna.position).id).toBe("LUNA");
  const { warpAnchors: _, ...without } = SOL_SOURCE;
  const noPoints = checkedSystem(without);
  expect(noPoints.warpAnchors.size).toBe(0);
  for (const warpAnchors of [
    SOL_SOURCE.warpAnchors!.slice(1),
    [...SOL_SOURCE.warpAnchors!, SOL_SOURCE.warpAnchors![0]!],
    [...SOL_SOURCE.warpAnchors!, { ...SOL_SOURCE.warpAnchors![0]!, id: "EXTRA_POINT" }],
    SOL_SOURCE.warpAnchors!.map(entry => entry.id === "EARTH" ? { ...entry, id: "GANTRY_WORKS" } : entry),
    SOL_SOURCE.warpAnchors!.map(entry => ({ ...entry, at: { from: "UNKNOWN", offset: [0, 0, 0] } })),
  ]) expect(() => checkedSystem({ ...SOL_SOURCE, warpAnchors })).toThrow();
});

test("Warp refuses below full speed, off the nose, and in combat", async () => {
  const { client, ship, stage, shard } = await captain(false);
  stage("MARS", outside, STOCK.maxSpeed - .51);
  expect(client.command("warpStart", { anchorId: "MARS" })).toMatchObject({ status: "REJECTED", reason: "WARP_TOO_SLOW" });
  client.dev("system.teleport", { position: outside, forward: scale(aimFrom("MARS", outside), -1), speed: STOCK.maxSpeed });
  ship.state.throttle = 1;
  expect(client.command("warpStart", { anchorId: "MARS" })).toMatchObject({ status: "REJECTED", reason: "WARP_NOT_ALIGNED" });
  stage();
  fightShip(shard, ship);
  expect(client.command("warpStart", { anchorId: "MARS" })).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
  expect(ship.flightPath).toBeNull();
});

test("a body 12° off the nose is Warp's aim only with a course in its region, on the shard as on the helm", async () => {
  const { client, ship } = await captain(false);
  const aim = aimFrom("MARS", outside), side = normalize(cross(aim, [0, 1, 0]));
  const offBy = (degrees: number) => add(scale(aim, Math.cos(degrees * Math.PI / 180)), scale(side, Math.sin(degrees * Math.PI / 180)));
  client.dev("system.teleport", { position: outside, forward: offBy(12), speed: STOCK.maxSpeed });
  ship.state.throttle = 1;
  expect(warpTarget(SOL, ship.state, null)).toBeNull();
  expect(warpTarget(SOL, ship.state, "MARS")?.id).toBe("MARS");
  // A course elsewhere widens nothing here.
  expect(warpTarget(SOL, ship.state, "VENUS")).toBeNull();
  expect(client.command("warpStart", { anchorId: "MARS" })).toMatchObject({ status: "REJECTED", reason: "WARP_NOT_ALIGNED" });
  expect(client.command("warpStart", { anchorId: "MARS", courseRegion: "VENUS" })).toMatchObject({ status: "REJECTED", reason: "WARP_NOT_ALIGNED" });
  expect(client.command("warpStart", { anchorId: "MARS", courseRegion: "MARS" }).status).toBe("APPLIED");
  expect(ship.flightPath?.kind).toBe("WARP");
});

test("the transporter works after a Warp-ready helm is left and retaken", async () => {
  const { client, ship } = await captain(false);
  const home = [...ship.state.position] as Vec3;
  prime(client);
  expect(client.command("helm_leave", {}).status).toBe("APPLIED");
  client.dev("system.helm");
  client.dev("system.teleport", { position: home });
  expect(client.command("beam_down", { padId: "ARRIVALS_PAD" }).status).toBe("APPLIED");
  expect(client.session!.shard.kind).toBe("ZONE");
});

test("a Warp arrives at the point of the arrival's spread nearest the nose's line, whoever flies it", async () => {
  const { client: ada, ship: adaShip, shard } = await captain();
  const bo = await h.newPlayer("Bo"), boId = grantShip(h.db, bo.id);
  bo.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  bo.dev("system.helm");
  const boShip = shard.ships.get(boId)!, { center, radius } = SOL.warpAnchors.get("MARS")!.spread;
  // Aimed at the planet, as Warp is from outside, and 2° beside it: both lines miss the point's spread.
  const aim = aimFrom("MARS", outside), beside = normalize(add(aim, scale(normalize(cross(aim, [0, 1, 0])), Math.tan(2 * Math.PI / 180))));
  const nearestOnSpread = (state: FlightState) => {
    const nose = forwardOf(state.orientation), pass = add(state.position, scale(nose, dot(sub(center, state.position), nose)));
    return add(center, scale(sub(pass, center), radius / distance(pass, center)));
  };
  const arrivals: Vec3[][] = [];
  for (const client of [ada, bo]) {
    const positions: Vec3[] = [];
    for (const forward of [aim, beside]) {
      client.dev("system.teleport", { position: outside, forward, speed: STOCK.maxSpeed });
      h.advance(100);
      prime(client);
      client.dev("system.teleport", { position: outside, forward, speed: STOCK.maxSpeed });
      const ship = h.shard<SystemShard>(client.session!.shard).ships.get(client === ada ? adaShip.id : boShip.id)!;
      ship.state.throttle = 1;
      const expected = nearestOnSpread(ship.state);
      expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
      const ride = ship.flightPath!, position = [...ride.route.end] as Vec3;
      expect(distance(position, expected)).toBeLessThan(1e-6);
      h.jump(ride.arrivesAt - h.now() + 1);
      expect(distance(ship.state.position, position)).toBeLessThan(0.2);
      expect(speedOf(ship.state)).toBeCloseTo(STOCK.maxSpeed, 5);
      positions.push(position);
    }
    arrivals.push(positions);
  }
  // Another line, another arrival; the same line, the same arrival, whichever captain or ship flies it.
  expect(distance(arrivals[0]![0]!, arrivals[0]![1]!)).toBeGreaterThan(1);
  expect(arrivals[1]).toEqual(arrivals[0]);
});

test("readiness uses accepted speed and the nose alone, including upgraded and angular boundaries", () => {
  expect(inDeepSpace(SOL_REGION_EDGES, outside)).toBe(true);
  expect(inFatigueSpace(SOL_REGION_EDGES, outside)).toBe(false);
  expect(warpAtMaxSpeed(stateToward("MARS"), STOCK)).toBe(true);
  expect(warpAtMaxSpeed(stateToward("MARS", outside, 0), STOCK)).toBe(false);
  const rounded = stateToward("MARS");
  rounded.velocity = rounded.velocity.map(value => Math.round(value * 1_000_000) / 1_000_000) as Vec3;
  expect(warpReadiness(SOL, rounded, STOCK, "MARS", null)).toBe("READY");
  const readiness = (state: FlightState, maxSpeed = STOCK.maxSpeed, course: string | null = null) => warpReadiness(SOL, state, { maxSpeed }, "MARS", course);
  // Ready exactly when the readout shows what it shows at top speed, a fractional upgraded one too (157.5 reads 158).
  expect(readiness(stateToward("MARS", outside, 149.5))).toBe("READY");
  expect(readiness(stateToward("MARS", outside, 149.499))).toBe("WARP_TOO_SLOW");
  expect(readiness(stateToward("MARS", outside, 150), 180)).toBe("WARP_TOO_SLOW");
  expect(readiness(stateToward("MARS", outside, 157.5), 157.5)).toBe("READY");
  expect(readiness(stateToward("MARS", outside, 157.499), 157.5)).toBe("WARP_TOO_SLOW");
  const stopped = stateToward("MARS", outside, 0);
  expect(warpTarget(SOL, stopped, null)?.id).toBe("MARS");
  expect(readiness(stopped)).toBe("WARP_TOO_SLOW");
  // Only the nose is judged: travel along another direction neither qualifies nor disqualifies it.
  const sideways = stateToward("MARS"); sideways.velocity = scale(sideways.velocity, -1);
  expect(readiness(sideways)).toBe("READY");
  const turned = stateToward("MARS"); turned.orientation = lookRotation(scale(forwardOf(turned.orientation), -1));
  expect(readiness(turned)).toBe("WARP_NOT_ALIGNED");
  // Free aim reaches `aimDegrees`; the body of the course's region, `courseDegrees`.
  for (const [degrees, course, expected] of [
    [WARP.aimDegrees, null, "READY"], [WARP.aimDegrees + 0.001, null, "WARP_NOT_ALIGNED"],
    [WARP.aimDegrees + 0.001, "MARS", "READY"], [WARP.courseDegrees, "MARS", "READY"], [WARP.courseDegrees + 0.001, "MARS", "WARP_NOT_ALIGNED"],
    [WARP.aimDegrees + 0.001, "VENUS", "WARP_NOT_ALIGNED"],
  ] as const) {
    const state = stateToward("MARS");
    state.orientation = multiply(state.orientation, axisAngle([0, 1, 0], degrees * Math.PI / 180));
    expect(readiness(state, STOCK.maxSpeed, course)).toBe(expected);
    expect(warpTarget(SOL, state, course)?.id ?? null).toBe(expected === "READY" ? "MARS" : null);
  }
  expect(warpReadiness({ ...SOL, warpAnchors: new Map() }, stateToward("MARS"), STOCK, "MARS", null)).toBe("WARP_UNAVAILABLE");
  for (const id of ["LUNAR_HIGHPORT", "FARADAY", "UNKNOWN"]) expect(warpReadiness(SOL, stateToward("MARS"), STOCK, id, null)).toBe("WARP_UNAVAILABLE");
});

test.each([...SOL.warpAnchors.keys()])("inside %s's core its own planet is never Warp's aim, and Quick Warp's home is its arrival whatever region it last left, refused near it", id => {
  const arrival = SOL.warpAnchors.get(id)!, limit = WARP.quickMinimum;
  for (const side of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as Vec3[]) {
    for (const metres of [1, limit - 1, limit + 1, limit + 2000]) {
      const state = stateToward(id, add(arrival.spread.center, scale(side, metres)));
      expect(regionHolding(SOL, state.position)).toBe(id);
      expect(warpTarget(SOL, state, null)?.id ?? null).not.toBe(id);
      expect(warpReadiness(SOL, state, STOCK, id, null)).toBe("WARP_NOT_ALIGNED");
      expect(quickWarpHome(SOL, state.position, id === "EARTH" ? "MARS" : "EARTH")).toBe(id);
      const quick = quickWarpRefusal({ flightPath: false, inCombat: false, system: SOL, state, stats: STOCK });
      expect(quick).toBe(metres <= limit ? "WARP_NEAR_ARRIVAL" : null);
      expect(quickWarpRefusal({ flightPath: false, inCombat: false, system: SOL, state: { ...state, velocity: [0, 0, 0] }, stats: STOCK })).toBe("WARP_TOO_SLOW");
    }
  }
});

test.each([...SOL.warpAnchors.keys()])("Quick Warp from 2 km off %s's arrival, nosed away from it, rides there to a finite arrival with an attitude", async id => {
  const { client, ship } = await captain();
  const { center, radius } = SOL.warpAnchors.get(id)!.spread, start = add(center, [0, radius + 1600, 0]);
  client.dev("system.teleport", { position: start, forward: [0, 1, 0], speed: STOCK.maxSpeed });
  const shipNow = () => h.shard<SystemShard>(client.session!.shard).ships.get(ship.id)!;
  shipNow().state.throttle = 1;
  expect(client.command("quickWarp", {})).toMatchObject({ status: "APPLIED" });
  const ride = shipNow().flightPath!;
  expect(ride).toMatchObject({ kind: "WARP", originId: id, destinationId: id });
  expect(ride.arrivesAt).toBeGreaterThan(ride.startedAt);
  const planned = flightPathState(ride, ride.arrivesAt).orientation;
  expect(planned.every(Number.isFinite)).toBe(true);
  expect(Math.hypot(...planned)).toBeCloseTo(1, 9);
  h.advance(ride.arrivesAt - h.now() + 1);
  const arrived = shipNow();
  expect(arrived.flightPath).toBeNull();
  for (const part of [arrived.state.position, arrived.state.orientation, arrived.state.velocity]) expect(part.every(Number.isFinite)).toBe(true);
  expect(distance(arrived.state.position, center)).toBeLessThan(radius + 10);
  expect(speedOf(arrived.state)).toBeCloseTo(STOCK.maxSpeed, 5);
});

test("a Warp ride refuses a second start, and the ship arrives in plain flight", async () => {
  const { client, ship, stage } = await captain();
  stage();
  expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  const ride = ship.flightPath!;
  expect(client.command("warpStart", { anchorId: "EARTH" })).toMatchObject({ status: "REJECTED", reason: "IN_FLIGHT_PATH" });
  h.jump(ride.arrivesAt - h.now() + 1000);
  const arrived = h.shard<SystemShard>(client.session!.shard).ships.get(ship.id)!;
  expect(arrived.flightPath).toBeNull();
  expect(client.all("ship_state").at(-1)!.flightPath).toBeNull();
});

test("the nearest aim to the nose is the one deterministic target within the cone", () => {
  const state = stateToward("MARS");
  // Planets 900 km out, the side one 2.9° off the nose (inside the cone) and 45 km away, so their cores never overlap.
  const nose = forwardOf(state.orientation), position = add(outside, scale(nose, 900000));
  const side = normalize(sub(add(position, scale(rightOf(state.orientation), 45000)), outside));
  const aside = add(outside, scale(side, 900000 / dot(side, nose)));
  const systemOf = (places: [string, Vec3][]) => {
    const bodies = places.map(([id, at]) => ({ ...mars, id, position: at }));
    return { ...SOL, bodies, structures: [], stations: [], sites: [], fields: [],
      warpAnchors: new Map(bodies.map(body => [body.id, { id: body.id, spread: { center: body.position, radius: 128, orientation: state.orientation } }])) };
  };
  // Regions never overlap: an equal bearing is the same line of sight, one planet beyond the other.
  expect(warpTarget(systemOf([["Z", position], ["A", add(position, scale(nose, 50000))]]), state, null)?.id).toBe("A");
  expect(warpTarget(systemOf([["A", aside], ["Z", position]]), state, null)?.id).toBe("Z");
  expect(warpTarget({ ...systemOf([["Z", position]]), warpAnchors: new Map() }, state, null)).toBeNull();
});

test("from deep space Quick Warp rides back to the region left, not the nearest, and Warp may aim at the nearest region's planet", () => {
  const state = stateToward("EARTH");
  expect(inDeepSpace(SOL_REGION_EDGES, state.position)).toBe(true);
  expect(regionOf(SOL, state.position).id).toBe("EARTH");
  expect(quickWarpHome(SOL, state.position, "LUNA")).toBe("LUNA");
  expect(quickWarpRefusal({ flightPath: false, inCombat: false, system: SOL, state, stats: STOCK })).toBeNull();
  expect(quickWarpRefusal({ flightPath: false, inCombat: true, system: SOL, state, stats: STOCK })).toBe("IN_COMBAT");
  expect(quickWarpRefusal({ flightPath: true, inCombat: false, system: SOL, state, stats: STOCK })).toBe("IN_FLIGHT_PATH");
  expect(warpTarget(SOL, state, null)?.id).toBe("EARTH");
});

test.each([...SOL.warpAnchors.keys()])("outside %s's core the planet is the aim, even with its arrival far off the nose", id => {
  const point = SOL.warpAnchors.get(id)!, body = SOL.bodies.find(body => body.id === id)!;
  const edge = SOL_REGION_EDGES.find(edge => edge.regionId === id)!, cone = Math.cos(WARP.aimDegrees * Math.PI / 180);
  let position: Vec3 | null = null;
  for (let i = 0; i < 200 && !position; i++) {
    const t = Math.acos(1 - 2 * (i + .5) / 200), phase = i * 2.399963;
    const candidate = add(edge.center, scale([Math.sin(t) * Math.cos(phase), Math.cos(t), Math.sin(t) * Math.sin(phase)], edge.radius + 5000));
    const apart = dot(normalize(sub(body.position, candidate)), normalize(sub(point.spread.center, candidate)));
    if (regionHolding(SOL, candidate) !== id && apart < cone) position = candidate;
  }
  expect(position).not.toBeNull();
  const onPlanet = normalize(sub(body.position, position!));
  const state = { ...restingState(position!, lookRotation(onPlanet)), velocity: scale(onPlanet, STOCK.maxSpeed), throttle: 1 };
  expect(warpTarget(SOL, state, null)?.id).toBe(id);
  expect(warpReadiness(SOL, state, STOCK, id, null)).toBe("READY");
  const onHub = normalize(sub(point.spread.center, position!));
  const aimedAtHub = { ...state, orientation: lookRotation(onHub), velocity: scale(onHub, STOCK.maxSpeed) };
  expect(warpReadiness(SOL, aimedAtHub, STOCK, id, null)).toBe("WARP_NOT_ALIGNED");
  expect(warpTarget(SOL, aimedAtHub, null)).toBeNull();
});

test.each(["CERES"])("fresh captain can Warp to %s without discoveries, with durable stopped recovery", async destinationId => {
  const { client, ship, shard, helm, stage } = await captain();
  client.dev("system.inventory", { items: { IRON_ORE: 4, FUSE_CLIP: 3 } });
  prime(client);
  shard.players.get(client.id)!.character.discoveries.clear();
  const discoveriesBefore = client.all("discovered");
  stage(destinationId);
  const before = cloneState(ship.state), oldContext = ship.context;
  expect(client.command("warpStart", { anchorId: destinationId }).status).toBe("APPLIED");
  const ride = ship.flightPath!;
  expect(ride.kind).toBe("WARP");
  expect(ship.context).toBeGreaterThan(oldContext);
  expect(distance(ship.state.position, before.position)).toBeLessThan(1e-7);
  // Actual decoded snapshots must evaluate the same trajectory, including the final braking milliseconds.
  const snapshotRide = client.all("ship_state").at(-1)!.flightPath!;
  for (const at of [ride.startedAt + 1234.567, ride.arrivesAt - 0.5, ride.arrivesAt]) {
    const authoritative = flightPathState(ride, at), decoded = flightPathState(snapshotRide, at);
    expect(distance(decoded.position, authoritative.position)).toBeLessThan(1e-6);
    expect(distance(decoded.velocity, authoritative.velocity)).toBeLessThan(1e-6);
    expect(distance(forwardOf(decoded.orientation), forwardOf(authoritative.orientation))).toBeLessThan(1e-9);
  }
  const end = flightPathState(ride, ride.arrivesAt);
  expect(shipOf(h.db, client.id)!.state).toEqual(end);
  expect(distance(ship.state.position, end.position)).toBeGreaterThan(1000);
  expect(speedOf(end)).toBeCloseTo(STOCK.maxSpeed, 5);
  expect(regionOf(SOL, end.position).id).toBe(destinationId);
  expect(inDeepSpace(SOL_REGION_EDGES, end.position)).toBe(false);
  expect(SOL.stations.some(station => distance(end.position, station.position) <= station.dock)).toBe(false);
  expect(dot(forwardOf(end.orientation), normalize(end.velocity))).toBeCloseTo(1, 10);
  const context = ship.context;
  expect(client.command("warpStart", { anchorId: "EARTH" })).toMatchObject({ status: "REJECTED", reason: "IN_FLIGHT_PATH" });
  const rockId = SOL_MINEABLES.keys().next().value!;
  const shotsBefore = client.all("space_bolt");
  // The volley and a hull ability learned, so what refuses them is the ride, not an empty slot.
  ship.upgrades = { ...ship.upgrades, MISSILES: "MISSILE_RACK", MODULE_1: "MODULE_BAY" };
  for (const [op, args, reason] of [
    ["beam_down", { padId: "ARRIVALS_PAD" }, "NOT_DOCKED"],
    ["space_ability", { slot: 1, target: null }, "IN_FLIGHT_PATH"],
    ["space_ability", { slot: 1, target: rockId }, "IN_FLIGHT_PATH"],
    ["space_ability", { slot: 2, target: rockId }, "IN_FLIGHT_PATH"],
    ["space_ability", { slot: 3, target: null }, "IN_FLIGHT_PATH"],
  ] as const) expect(client.command(op, args)).toMatchObject({ status: "REJECTED", reason });
  expect(ship.flightPath).toBe(ride);
  expect(ship.guns.targetId).toBeNull();
  expect(ship.guns.cooldowns.size).toBe(0);
  expect(client.all("space_bolt")).toEqual(shotsBefore);
  const departure = cloneState(ship.state);
  client.send("flight_update", { seq: ship.seq + 1, context, input: { pitch: 1, yaw: 1, roll: 1, throttleUp: false, throttleDown: true }, state: cloneState(ship.state), impact: 0 });
  expect(ship.state).toEqual(departure);
  helm.fly({ pitch: 1, roll: 1, throttleDown: true }, 500);
  expect(ship.flightPath).toEqual(ride);
  expect(shard.players.get(client.id)!.character.discoveries.size).toBe(0);
  h.jump(ride.arrivesAt - h.now() - 1);
  expect(ship.flightPath).toEqual(ride);
  expect(client.all("discovered")).toEqual(discoveriesBefore);
  h.advance(2);
  const arrivalShip = h.shard<SystemShard>(client.session!.shard).ships.get(ship.id)!;
  expect(arrivalShip.flightPath).toBeNull();
  expect(arrivalShip.context).toBeGreaterThan(context);
  expect(speedOf(arrivalShip.state)).toBeCloseTo(STOCK.maxSpeed, 5);
  const arrived = cloneState(arrivalShip.state);
  client.send("flight_update", { seq: 9999, context, input: { pitch: 1, yaw: 1, roll: 1, throttleUp: true, throttleDown: false }, state: { ...cloneState(arrived), throttle: 0 }, impact: 0 });
  expect(arrivalShip.state).toEqual(arrived);
  const character = h.shard<SystemShard>(client.session!.shard).players.get(client.id)!.character;
  expect(countItem(character, "IRON_ORE")).toBe(4);
  expect(countItem(character, "FUSE_CLIP")).toBe(3);
});

test("leaving the helm during Warp keeps its route and arrival while the captain stays in the cabin", async () => {
  const { client, ship, stage } = await captain();
  stage();
  expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  const ride = ship.flightPath!;
  h.advance(1000);
  const before = cloneState(ship.state);
  expect(client.command("helm_leave", {}).status).toBe("APPLIED");
  expect(ship.pilotId).toBeNull();
  expect(client.session!.scene).toBe("INTERIOR");
  expect(ship.state).toEqual(before);
  expect(ship.flightPath).toBe(ride);
  h.advance(1000);
  expect(ship.flightPath).toBe(ride);
  expect(distance(ship.state.position, flightPathState(ride, h.now()).position)).toBeLessThan(1e-6);
  expect(distance(ship.state.position, before.position)).toBeGreaterThan(1000);
  h.jump(ride.arrivesAt - h.now() + 100);
  const arrived = h.shard<SystemShard>(client.session!.shard).ships.get(ship.id)!;
  expect(client.session!.shard).toEqual({ kind: "SYSTEM", id: "SOL", region: "MARS" });
  expect(client.session!.scene).toBe("INTERIOR");
  expect(arrived.pilotId).toBeNull();
  expect(arrived.flightPath).toBeNull();
  expect(speedOf(arrived.state)).toBeCloseTo(STOCK.maxSpeed, 5);
  expect(distance(arrived.state.position, flightPathState(ride, ride.arrivesAt).position)).toBeLessThan(1e-6);
});

test("a Warp ride takes the pilot's roll and nothing else: the route stays the server's, the roll replicates and is kept on arrival", async () => {
  const { client, ship, helm, stage } = await captain();
  stage();
  expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  const ride = ship.flightPath!;
  helm.fly({}, 500);
  const rollOf = (state: FlightState) => {
    const turn = multiply(conjugate(flightPathState(ride, h.now()).orientation), state.orientation);
    return 2 * Math.atan2(turn[2], turn[3]);
  };
  expect(rollOf(ship.state)).toBeCloseTo(0, 12);
  // Everything but roll is refused: the nose, the speed and the route are the ride's.
  helm.fly({ roll: 1, pitch: 1, yaw: 1, throttleDown: true }, 1000);
  const route = flightPathState(ride, h.now()), rolled = cloneState(ship.state);
  expect(ship.flightPath).toBe(ride);
  expect(rolled.position).toEqual(route.position);
  expect(rolled.velocity).toEqual(route.velocity);
  expect(rolled.throttle).toBe(route.throttle);
  expect(distance(forwardOf(rolled.orientation), forwardOf(route.orientation))).toBeLessThan(1e-9);
  const angle = rollOf(rolled);
  expect(Math.abs(angle)).toBeGreaterThan(0.2);
  expect(rolled.spin[2]).not.toBe(0);
  expect(rolled.spin[0]).toBe(0);
  expect(rolled.spin[1]).toBe(0);
  // The roll replicates as an attitude does: in the entity others see, and in the helm's own states.
  expect(ship.entity.motion.orientation).toEqual(rolled.orientation);
  expect(ship.entity.motion.angularVelocity[2]).toBe(rolled.spin[2]);
  const sent = client.all("ship_state").at(-1)!;
  expect(sent.input).toEqual({ ...IDLE_INPUT, roll: 1 });
  expect(distance(sent.state.orientation, rolled.orientation)).toBeLessThan(1e-5);
  // The helm's own roll runs ahead of the shard's held one by no more than a report's worth of turning.
  expect(distance(helm.state.orientation, ship.state.orientation)).toBeLessThan(ship.stats.rollRate * SAMPLE_MS / 1000);
  // Released, the roll eases out and stays where the pilot left it.
  helm.fly({}, 2000);
  const left = rollOf(ship.state);
  expect(Math.abs(left)).toBeGreaterThan(Math.abs(angle));
  expect(Math.abs(ship.state.spin[2]!)).toBeLessThan(1e-3);
  helm.fly({}, 500);
  expect(rollOf(ship.state)).toBeCloseTo(left, 3);
  const settled = flightPathState(ride, h.now());
  expect(ship.state.position).toEqual(settled.position);
  h.jump(ride.arrivesAt - h.now() + 100);
  const arrived = h.shard<SystemShard>(client.session!.shard).ships.get(ship.id)!;
  expect(arrived.flightPath).toBeNull();
  const turn = multiply(conjugate(flightPathState(ride, ride.arrivesAt).orientation), arrived.state.orientation);
  expect(2 * Math.atan2(turn[2], turn[3])).toBeCloseTo(left, 3);
  expect(distance(arrived.state.position, ride.route.end)).toBeLessThan(1e-6);
});

test("a ride's roll past the hull's roll rate is refused: the ride rolls on from the shard's roll, which the pilot's client takes", async () => {
  const { client, ship, helm, stage } = await captain();
  stage();
  expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  const ride = ship.flightPath!;
  helm.fly({ roll: 1 }, 500);
  const context = ship.context, held = cloneState(ship.rideRoll);
  const over = multiply(held.orientation, axisAngle([0, 0, 1], Math.PI / 2));
  client.send("flight_update", { seq: ship.seq + 1, context, input: { ...IDLE_INPUT, roll: 1 }, state: { ...cloneState(held), orientation: over }, impact: 0 });
  expect(ship.context).toBe(context + 1);
  expect(ship.corrected).toBe(true);
  expect(ship.rideRoll).toEqual(held);
  expect(ship.flightPath).toBe(ride);
  expect(client.all("ship_state").at(-1)).toMatchObject({ context: context + 1, corrected: true });
  // The pilot's client takes the shard's roll and rolls on from it, uncorrected.
  helm.fly({ roll: 1 }, 1000);
  expect(ship.context).toBe(context + 1);
  expect(distance(helm.state.orientation, ship.state.orientation)).toBeLessThan(ship.stats.rollRate * SAMPLE_MS / 1000);
});

test.each([...SOL.warpAnchors.keys()])("Warp leaves %s from inside its regional core, without visiting a departure point", async originId => {
  const { client, ship, stage, shard } = await captain();
  // Beside the point's buoy, about where a ride drops out.
  const position = add(SOL.warpAnchors.get(originId)!.spread.center, [0, 150, 0]);
  const destinationId = originId === "MARS" ? "VENUS" : "MARS";
  shard.players.get(client.id)!.character.discoveries.clear();
  expect(regionOf(SOL, position).id).toBe(originId);
  expect(inDeepSpace(SOL_REGION_EDGES, position)).toBe(false);
  stage(destinationId, position);
  const departure = cloneState(ship.state);
  expect(client.command("warpStart", { anchorId: destinationId }).status).toBe("APPLIED");
  const ride = ship.flightPath!;
  expect(ride.originId).toBe(originId);
  expect(ride.destinationId).toBe(destinationId);
  expect(ship.state.position).toEqual(departure.position);
  h.jump(ride.arrivesAt - h.now() - 1);
  expect(ship.flightPath).toEqual(ride);
  expect(shard.players.get(client.id)!.character.discoveries.size).toBe(0);
  h.advance(2);
  const arrived = h.shard<SystemShard>(client.session!.shard).ships.get(ship.id)!;
  expect(arrived.flightPath).toBeNull();
  expect(speedOf(arrived.state)).toBeCloseTo(STOCK.maxSpeed, 5);
  expect(regionOf(SOL, arrived.state.position).id).toBe(destinationId);
});

test("Quick Warp within Earth's region returns to its arrival whatever the nose, without a discovery unlock", async () => {
  const { client, ship, shard } = await captain();
  const position = fromLocal(stationById(SOL, "GANTRY_WORKS")!, [0, 2000, 0]);
  shard.players.get(client.id)!.character.discoveries.clear();
  expect(regionOf(SOL, position).id).toBe("EARTH");
  expect(inDeepSpace(SOL_REGION_EDGES, position)).toBe(false);
  client.dev("system.teleport", { position, forward: [0, -1, 0], speed: STOCK.maxSpeed });
  ship.state.throttle = 1;
  expect(client.command("quickWarp", {}).status).toBe("APPLIED");
  const ride = ship.flightPath!;
  expect(ride.originId).toBe("EARTH");
  expect(ride.destinationId).toBe("EARTH");
  h.jump(ride.arrivesAt - h.now() + 1);
  const arrival = SOL.warpAnchors.get("EARTH")!;
  expect(speedOf(ship.state)).toBeCloseTo(STOCK.maxSpeed, 5);
  expect(distance(ship.state.position, arrival.spread.center)).toBeLessThanOrEqual(arrival.spread.radius);
  expect(distance(ship.state.orientation, flightPathState(ride, ride.arrivesAt).orientation)).toBeLessThan(1e-12);
  expect(SOL.stations.every(station => distance(ship.state.position, station.position) > station.dock)).toBe(true);
  expect(shard.players.get(client.id)!.character.discoveries.size).toBe(0);
});

test.each(["local", "regional"] as const)("a %s Warp arrival is plain flight at full throttle and top speed, with no speed hitch for the pilot", async arrival => {
  const { client, ship, helm, stage, shard } = await captain();
  if (arrival === "local") {
    client.dev("system.teleport", { position: fromLocal(stationById(SOL, "GANTRY_WORKS")!, [0, 2000, 0]), forward: [0, 1, 0], speed: STOCK.maxSpeed });
    ship.state.throttle = 1;
    expect(client.command("quickWarp", {}).status).toBe("APPLIED");
  } else {
    stage();
    expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  }
  const ride = ship.flightPath!, top = STOCK.maxSpeed;
  expect(ride.route.endSpeed).toBe(top);
  h.jump(ride.arrivesAt - h.now() - 1000);
  // What the pilot's own client reads, every 50 ms from a second before the ride's end to a second after it.
  const speeds: { at: number; speed: number; arrived: boolean }[] = [];
  for (let elapsed = 0; elapsed < 2000; elapsed += 50) {
    h.advance(50);
    const state = helm.state;
    speeds.push({ at: h.now(), speed: speedOf(state), arrived: h.now() >= ride.arrivesAt });
    if (h.now() > ride.arrivesAt + 200) {
      expect(state).toMatchObject({ throttle: 1 });
      expect(dot(normalize(state.velocity), forwardOf(state.orientation))).toBeCloseTo(1, 4);
    }
  }
  // Braking from Warp speed settles on the ship's top speed from above and then holds it.
  for (const { speed, arrived } of speeds) {
    expect(speed).toBeGreaterThanOrEqual(top - 1e-3);
    if (arrived) expect(speed).toBeCloseTo(top, 3);
  }
  for (let i = 1; i < speeds.length; i++) if (speeds[i - 1]!.arrived) expect(Math.abs(speeds[i]!.speed - speeds[i - 1]!.speed)).toBeLessThan(1e-3);
  const landed = h.shard<SystemShard>(client.session!.shard).ships.get(ship.id)!;
  expect(landed.flightPath).toBeNull();
  expect(landed.state).toMatchObject({ throttle: 1 });
  expect(speedOf(landed.state)).toBeCloseTo(top, 5);
  expect(dot(normalize(landed.state.velocity), forwardOf(landed.state.orientation))).toBeCloseTo(1, 9);
  expect(shard.ships.has(ship.id)).toBe(arrival === "local");
});

test("rejections preserve authoritative flight and client collision claims cannot create combat", async () => {
  const { client, ship, stage, shard } = await captain();
  for (const id of ["LUNAR_HIGHPORT", "UNKNOWN"]) {
    stage(); const before = cloneState(ship.state);
    expect(client.command("warpStart", { anchorId: id })).toMatchObject({ status: "REJECTED", reason: "WARP_UNAVAILABLE" });
    expect(ship.state).toEqual(before);
  }
  const { id } = client.dev("system.spawn", { enemyId: "SCOUT_DRONE", distance: 500 }) as { id: string };
  shard.enemies.enemies.get(id)!.fight.set(ship.id, h.now());
  expect(client.command("warpStart", { anchorId: "MARS" })).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
  shard.enemies.forget(ship.id);
  // A pilot's reported impact costs shields but is never combat; one past what the hull's speed allows is refused.
  stage();
  client.send("flight_update", { seq: 1, context: ship.context, input: IDLE_INPUT, state: cloneState(ship.state), impact: 30 });
  expect(ship.seq).toBe(1);
  expect(ship.defense.shields).toBeLessThan(SHIP_STOCK.defense.shields);
  const refusedContext = ship.context;
  client.send("flight_update", { seq: 2, context: ship.context, input: IDLE_INPUT, state: cloneState(ship.state), impact: ship.stats.maxSpeed * 2 });
  expect(ship.context).toBe(refusedContext + 1);
  expect(inFight(shard, ship)).toBe(false);
  client.dev("system.invulnerable", { on: true });
  prime(client);
  expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
});

test("Warp qualifies on the speed the pilot's reports have taken, and the ride keeps none of their controls", async () => {
  const { client, ship, helm, stage } = await captain();
  stage("MARS", outside, 0);
  helm.fly({ throttleUp: true }, 50);
  expect(client.command("warpStart", { anchorId: "MARS" })).toMatchObject({ status: "REJECTED", reason: "WARP_TOO_SLOW" });
  helm.fly({ throttleUp: true }, 6000);
  expect(speedOf(ship.state)).toBeCloseTo(ship.stats.maxSpeed, 5);
  const context = ship.context;
  helm.fly({ pitch: 1, yaw: 1, roll: 1, throttleDown: true }, 50);
  expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  expect(ship.input).toEqual(IDLE_INPUT);
  const ride = ship.flightPath!;
  h.jump(ride.arrivesAt - h.now() + 1);
  const arrived = cloneState(ship.state);
  client.send("flight_update", { seq: 99999, context, input: { pitch: 1, yaw: 1, roll: 1, throttleUp: true, throttleDown: false }, state: { ...cloneState(arrived), position: add(arrived.position, [10, 0, 0]) }, impact: 0 });
  h.advance(100);
  expect(ship.state).toMatchObject({
    position: arrived.position, velocity: arrived.velocity, orientation: arrived.orientation, throttle: arrived.throttle,
  });
});

test("environmental fatigue never enters combat and Warp stops its exposure", async () => {
  const { client, ship, stage } = await captain();
  const fatigued = add(earth.center, scale(normalize(sub(earth.center, lunaEdge.center)), earth.radius + earth.margin + 1000));
  stage("MARS", fatigued);
  h.advance(1000);
  expect(ship.defense.shields).toBeLessThan(SHIP_STOCK.defense.shields);
  expect(client.all("ship_state").at(-1)).toMatchObject({ inCombat: false });
  expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  h.advance(2000);
  expect(ship.defense.shields).toBe(SHIP_STOCK.defense.shields);
});

test("owner takeover and empty-helm changes preserve a guest's committed Warp through regional arrival", async () => {
  const { client: owner, ship, shard } = await captain(false);
  const guest = await h.newPlayer("Bo"); grantShip(h.db, guest.id);
  guest.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  owner.command("helm_leave", {});
  owner.command("party_invite", { name: "bo" });
  guest.command("party_accept", { inviteId: guest.take("party_invite_received").inviteId });
  expect(beamAboard(h, guest, owner).status).toBe("APPLIED");
  h.advance(100);
  const console = cabinOf(ship.interior).helm;
  guest.dev("system.stand", { at: [console[0], console[2]], yaw: 0 });
  expect(guest.command("helm_take", {}).status).toBe("APPLIED");
  prime(guest);
  guest.dev("system.teleport", { position: outside, forward: normalize(sub(mars.position, outside)), speed: 150 });
  expect(ship.pilotId).toBe(guest.id);
  expect(owner.command("warpStart", { anchorId: "MARS" })).toMatchObject({ status: "REJECTED", reason: "NOT_AT_HELM" });
  expect(guest.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  h.advance(500);
  expect([...ship.crew].map(player => player.id).sort()).toEqual([owner.id, guest.id].sort());
  expect(shard.players.get(owner.id)!.shipId).toBe(ship.id);
  const ride = ship.flightPath!, state = cloneState(ship.state);
  expect(owner.command("helm_take", {}).status).toBe("APPLIED");
  expect(ship.pilotId).toBe(owner.id);
  expect(owner.all("player_placed").at(-1)).toMatchObject({ scene: "HELM", reason: "HELM_TAKE" });
  expect(guest.all("player_placed").at(-1)).toMatchObject({ scene: "INTERIOR", reason: "HELM_LEAVE" });
  expect(ship.state).toEqual(state);
  expect(ship.flightPath).toBe(ride);
  expect(guest.command("helm_take", {})).toMatchObject({ status: "REJECTED", reason: "HELM_TAKEN" });
  expect(owner.command("warpStart", { anchorId: "VENUS" })).toMatchObject({ status: "REJECTED", reason: "IN_FLIGHT_PATH" });
  owner.send("flight_update", { seq: 1, context: ship.context, input: { ...IDLE_INPUT, yaw: 1, throttleDown: true }, state: { ...cloneState(ship.state), orientation: [0, 0, 0, 1], spin: [0, 0, 0] }, impact: 0 });
  h.advance(500);
  expect(ship.state).toEqual(flightPathState(ride, h.now()));
  expect(ship.input).toEqual(IDLE_INPUT);
  expect(owner.command("helm_leave", {}).status).toBe("APPLIED");
  expect(guest.command("helm_take", {}).status).toBe("APPLIED");
  expect(ship.flightPath).toBe(ride);
  expect(owner.command("helm_take", {}).status).toBe("APPLIED");
  expect(ship.flightPath).toBe(ride);
  h.jump(ride.arrivesAt - h.now() + 1);
  expect([owner.session!.shard, guest.session!.shard]).toEqual([
    { kind: "SYSTEM", id: "SOL", region: "MARS" }, { kind: "SYSTEM", id: "SOL", region: "MARS" },
  ]);
  expect(owner.session!.scene).toBe("HELM");
  expect(guest.session!.scene).toBe("INTERIOR");
  const arrived = h.shard<SystemShard>(owner.session!.shard).ships.get(ship.id)!;
  expect(arrived.pilotId).toBe(owner.id);
  expect(arrived.flightPath).toBeNull();
  expect(arrived.state.position).toEqual(flightPathState(ride, ride.arrivesAt).position);
  owner.dev("system.teleport", { position: outside, forward: normalize(sub(mars.position, outside)), speed: 150 });
  h.advance(100);
  prime(owner);
  expect(owner.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  expect(guest.command("ship_leave", {})).toMatchObject({ status: "REJECTED", reason: "IN_FLIGHT_PATH" });
  const remainingRide = h.shard<SystemShard>(owner.session!.shard).ships.get(ship.id)!.flightPath!;
  owner.close();
  // The owner stays through the ride and goes on arrival, sending the passenger home.
  h.jump(remainingRide.arrivesAt - h.now());
  expect(speedOf(shipOf(h.db, owner.id)!.state)).toBe(0);
  expect(h.shard<SystemShard>(guest.session!.shard).players.get(guest.id)!.shipId).not.toBe(ship.id);
});

test("disconnect during Warp completes the ride and leaves on arrival, saving the stopped endpoint", async () => {
  const { client, ship, shard, stage } = await captain(); stage();
  expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  const ride = ship.flightPath!, end = flightPathState(ride, ride.arrivesAt);
  h.advance(1000); client.close();
  expect(shard.ships.has(ship.id)).toBe(true);
  h.jump(ride.arrivesAt - h.now());
  expect(shard.ships.has(ship.id)).toBe(false);
  const recovered = shipOf(h.db, client.id)!;
  // A captain who has left stops the ship where the ride put it: its endpoint and attitude, at rest.
  expect(recovered.state).toEqual({ ...end, velocity: [0, 0, 0], throttle: 0 });
  expect(inFatigueSpace(SOL_REGION_EDGES, recovered.state.position)).toBe(false);
});

/**
 * What a ship of `stats` riding `ride` up to its end visibly touches in `world`: any planet's shell or station solid it
 * meets, and a loose one (a field's rock, a place's piece) it stays in for a frame (1/60 s) or more at its speed there.
 * From each sample it steps on as far as its hull can go inside the largest sphere round it (2,100, 700, 250 or 90 m)
 * that holds no solid, and 2 m where none is clear.
 */
function rideTouches(ride: FlightPathRide, stats: Pick<FlightStats, "radius" | "keel">, world: FlightWorld): string | null {
  const hull = stats.radius + stats.keel;
  for (let at = ride.startedAt; at <= ride.arrivesAt; ) {
    const state = flightPathState(ride, at), speed = Math.max(1, speedOf(state));
    let step = 2;
    for (const clear of [2100, 700, 250, 90]) {
      if (clear - hull <= step) break;
      let near = false;
      world.colliders(state.position, clear, () => { near = true; });
      if (!near) { step = clear - hull; break; }
    }
    for (const offset of keelOffsets(stats)) {
      const centre = add(state.position, scale(forwardOf(state.orientation), offset));
      let hit: string | null = null;
      world.colliders(centre, stats.radius, solid => {
        if (hit || !contact(centre, stats.radius, solid)) return;
        let loose = true;
        world.objects?.(solid.center, 0, (_c, _r, isLoose) => { if (!isLoose) loose = false; });
        if (!loose || (2 * colliderBound(solid) + 2 * hull) / speed >= 1 / 60) hit = `${solid.kind} at ${at - ride.startedAt} ms`;
      });
      if (hit) return hit;
    }
    at = at === ride.arrivesAt ? Infinity : Math.min(ride.arrivesAt, at + 1000 * step / speed);
  }
  return null;
}

test.each([...SOL.warpAnchors.keys()])("Warp toward %s's point arrives from either side of its planet, going round it from beyond", id => {
  const arrival = SOL.warpAnchors.get(id)!, body = SOL.bodies.find(body => body.id === id)!, world = systemWorld(SOL);
  const radial = normalize(sub(arrival.spread.center, body.position)), reach = distance(body.position, arrival.spread.center) + 100000;
  for (const sign of [-1, 1]) {
    // Nosed at the planet, its line runs on through the point's spread: from beyond the planet, through the planet first.
    const from = stateToward(id, add(body.position, scale(radial, sign * reach)));
    const { route, seconds } = warpRide(SOL, from, id, STOCK, world, "AIMED");
    expect(seconds, `${sign}`).toBe(route.seconds);
    const ride: FlightPathRide = { kind: "WARP", route, originId: id, destinationId: id, startedAt: 0, arrivesAt: route.seconds * 1000 };
    const end = flightPathState(ride, ride.arrivesAt);
    expect(rideTouches(ride, STOCK, world), `${sign}`).toBeNull();
    expect(speedOf(end)).toBeCloseTo(STOCK.maxSpeed, 5);
    expect(distance(end.position, arrival.spread.center)).toBeLessThanOrEqual(arrival.spread.radius + 1e-6);
    expect(regionOf(SOL, end.position).id).toBe(id);
  }
});

test("aimed at Earth from just above Mars, where Earth's arrival hides behind Earth, the ride swerves round Mars and comes in by a clear way, never turning away before the jump", () => {
  const world = systemWorld(SOL), mars = SOL.bodies.find(body => body.id === "MARS")!, earth = SOL.bodies.find(body => body.id === "EARTH")!;
  const arrival = SOL.warpAnchors.get("EARTH")!;
  const position = add(mars.position, scale([0, 0, 1], mars.orbitalShell + 3000)), nose = normalize(sub(earth.position, position));
  const from = { ...restingState(position, lookRotation(nose)), velocity: scale(nose, STOCK.maxSpeed), throttle: 1 };
  const { route, seconds } = warpRide(SOL, from, "EARTH", STOCK, world, "AIMED");
  expect(seconds).toBe(route.seconds);
  expect(route.alignSeconds).toBe(0);
  const ride: FlightPathRide = { kind: "WARP", route, originId: "MARS", destinationId: "EARTH", startedAt: 0, arrivesAt: route.seconds * 1000 };
  expect(rideTouches(ride, STOCK, world)).toBeNull();
  expect(distance(flightPathState(ride, ride.arrivesAt).position, arrival.spread.center)).toBeLessThanOrEqual(arrival.spread.radius + 1e-6);
});

test("with Faraday 5 km ahead between the ship and Mars, Warp starts at once, goes round the station and arrives", async () => {
  const { client, ship } = await captain();
  const faraday = stationById(SOL, "FARADAY")!, toward = aimFrom("MARS", faraday.position);
  const position = sub(faraday.position, scale(toward, 5000));
  client.dev("system.teleport", { position, forward: aimFrom("MARS", position), speed: STOCK.maxSpeed });
  ship.state.throttle = 1;
  const from = cloneState(ship.state);
  expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  const ride = ship.flightPath!;
  // Faraday lies on the plain curve: the ride bends round it.
  expect(ride.route.turns.length).toBeGreaterThan(warpRoute(SOL, from, "MARS", STOCK, "AIMED").turns.length);
  expect(rideTouches(ride, STOCK, systemWorld(SOL))).toBeNull();
  h.jump(ride.arrivesAt - h.now() + 1000);
  const arrived = h.shard<SystemShard>(client.session!.shard).ships.get(ship.id)!;
  expect(arrived.flightPath).toBeNull();
  expect(regionOf(SOL, arrived.state.position).id).toBe("MARS");
});

test("nosed into the Moon, Warp goes round it from 6 km up and flies into it, knocked out just short, from 100 m", async () => {
  const { client, ship } = await captain();
  const luna = SOL.bodies.find(body => body.id === "LUNA")!, earth = SOL.bodies.find(body => body.id === "EARTH")!;
  // Over the Moon's far side from Earth, so the aim at Earth runs straight through it.
  const over = (height: number) => add(luna.position, scale(normalize(sub(luna.position, earth.position)), luna.orbitalShell + height));
  const press = (height: number) => {
    const position = over(height);
    client.dev("system.teleport", { position, forward: aimFrom("EARTH", position), speed: STOCK.maxSpeed });
    ship.state.throttle = 1;
    expect(client.command("warpStart", { anchorId: "EARTH" }).status).toBe("APPLIED");
    const ride = ship.flightPath!;
    expect(rideTouches(ride, STOCK, systemWorld(SOL)), `${height} m`).toBeNull();
    return ride;
  };
  const around = press(6000);
  expect(around.arrivesAt - around.startedAt).toBeCloseTo(around.route.seconds * 1000, 3);
  h.jump(around.arrivesAt - h.now() + 1000);
  const knocked = press(100), end = flightPathState(knocked, knocked.arrivesAt);
  expect(knocked.arrivesAt - knocked.startedAt).toBeLessThan(200);
  expect(distance(end.position, luna.position)).toBeGreaterThan(luna.orbitalShell);
  expect(speedOf(end)).toBeCloseTo(STOCK.maxSpeed, 5);
  h.jump(knocked.arrivesAt - h.now() + 1000);
  // Knocked out by the Moon, the ship is in the Moon's region now: its shard holds it.
  const live = h.shard<SystemShard>(client.session!.shard).ships.get(ship.id)!;
  expect(live.flightPath).toBeNull();
  expect(distance(live.state.position, luna.position)).toBeGreaterThan(luna.orbitalShell);
});

test("authored arrivals keep the full spread lit, clear of every shell, station, field and traffic lane, with their body in view", () => {
  const hull = Math.max(...Object.values(CONTENT.ships).map(ship => ship.radius + ship.keel));
  for (const [id, arrival] of SOL.warpAnchors) {
    const body = SOL.bodies.find(body => body.id === id)!, reach = arrival.spread.radius + hull;
    const radial = sub(arrival.spread.center, body.position), range = Math.hypot(...radial);
    // A world's arrival stands over its day side; the sun's own has no night to keep off.
    if (body !== SOL.sun) expect(dot(normalize(radial), toSun(SOL, body.position)), id).toBeGreaterThan(reach / range);
    const diameter = 2 * Math.asin(body.radius / range) * 180 / Math.PI;
    expect(diameter, id).toBeGreaterThan(8);
    // Earth's hubs hang low over it, and the sun's one place lower still over the sun: such a world's arrival is never
    // lower than its low hub, and the world fills the sky there as it does from the hub.
    const low = ({ EARTH: "FARADAY", SUN: "SUNDOWN" } as Readonly<Record<string, string>>)[id];
    const widest = low ? 2 * Math.asin(body.radius / distance(body.position, stationById(SOL, low)!.position)) * 180 / Math.PI : 55;
    expect(diameter, id).toBeLessThanOrEqual(widest);
    for (const field of SOL.fields) {
      const rock = Math.max(0, ...field.layers.map(layer => layer.maxRadius), ...field.rocks.map(rock => rock.radius));
      expect(areaGap(field, arrival.spread.center), `${id}: ${field.id}`).toBeGreaterThan(reach + rock);
    }
    for (const lane of SOL.lanes)
      expect(laneDistance(lane, arrival.spread.center), `${id}: ${lane.id}`).toBeGreaterThan(reach + lane.clear);
    // A ride always ends in the spread, so nothing whole may reach into it.
    for (const other of SOL.bodies) expect(distance(other.position, arrival.spread.center) - other.orbitalShell, `${id}: ${other.id}`).toBeGreaterThan(reach);
    for (const station of SOL.structures) expect(distance(station.position, arrival.spread.center) - station.radius, `${id}: ${station.id}`).toBeGreaterThan(reach);
  }
});

test.each(Object.values(CONTENT.ships).map(hull => [hull.id, hull] as const))("all root arrivals of a %s ride clear to wherever they end, easing every turn as the keys do, coming about no faster than the hull, fastest midway, and approach rather than dock", (_id, hull) => {
  const world = systemWorld(SOL), frame = 1 / 60, stats = flightStats(hull, []), keys = Math.min(stats.pitchRate, stats.yawRate);
  for (const id of SOL.warpAnchors.keys()) for (const kind of ["AIMED", "QUICK"] as const) {
    const from = stateToward(id), label = `${hull.id} to ${id}, ${kind}`;
    const { route, seconds } = warpRide(SOL, from, id, stats, world, kind);
    expect(seconds, label).toBe(route.seconds);
    const ride: FlightPathRide = { kind: "WARP", route, originId: "EARTH", destinationId: id, startedAt: 1000, arrivesAt: 1000 + route.seconds * 1000 };
    expect(rideTouches(ride, stats, world), label).toBeNull();
    const end = flightPathState(ride, ride.arrivesAt);
    expect(SOL.stations.some(station => distance(end.position, station.position) <= station.dock)).toBe(false);
    expect(flightPathAlong(route, (route.alignSeconds + route.seconds) / 2).speed / flightPathPeak(route), label).toBeCloseTo(1, 2);
    // The nose's rate never changes between frames faster than a released key eases it (the keys' quicker change), and
    // never past the hull's own rate before the jump.
    const noseAt = (t: number) => forwardOf(flightPathState(ride, ride.startedAt + t * 1000).orientation);
    let was = 0, nose = noseAt(0), jerk: string | null = null;
    for (let t = 0; t + frame <= route.seconds && !jerk; t += frame) {
      const next = noseAt(t + frame), rate = Math.acos(Math.min(1, dot(nose, next))) / frame;
      if (Math.abs(rate - was) > keys / (2 * HANDLING.response) * frame * 1.01 + 1e-3) jerk = `${label} at ${t.toFixed(2)} s: ${was} to ${rate} rad/s`;
      else if (t + frame <= route.alignSeconds && rate > keys + 1e-6) jerk = `${label} coming about at ${t.toFixed(2)} s: ${rate} rad/s`;
      was = rate; nose = next;
    }
    expect(jerk).toBeNull();
  }
});

test("an engine upgrade changes only the speed a Warp hands back: a fraction of a second, and no faster a ride", () => {
  const stock = warpRoute(SOL, stateToward("MARS"), "MARS", STOCK, "AIMED");
  const engineOnly = warpRoute(SOL, stateToward("MARS"), "MARS", flightStats(CONTENT.ships[STARTER_HULL]!, [CONTENT.upgrades.HIGH_OUTPUT_ENGINE!]), "AIMED");
  expect(flightPathPeak(engineOnly) / flightPathPeak(stock)).toBeCloseTo(1, 3);
  expect(engineOnly.seconds).toBeCloseTo(stock.seconds, 1);
});

const AROUND: Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
/** Every world with an arrival and every station, with the directions a Warp is tried from round it. */
const OBSTACLES = [
  ...SOL.bodies.filter(body => SOL.warpAnchors.has(body.id)).map(body => {
    // Straight behind a world from its arrival, and 20° round that each way, where the arrival hides behind it.
    const back = normalize(sub(body.position, SOL.warpAnchors.get(body.id)!.spread.center)), side = normalize(cross(back, [0, 1, 0])), lift = cross(side, back);
    const behind = [back, ...[side, scale(side, -1), lift, scale(lift, -1)].map(off => normalize(add(back, scale(off, Math.tan(20 * Math.PI / 180)))))];
    return { id: body.id, center: body.position, radius: body.orbitalShell, directions: [...AROUND, ...behind] };
  }),
  ...SOL.stations.map(station => ({ id: station.id, center: station.position, radius: station.radius, directions: AROUND })),
];
test.each(OBSTACLES.map(obstacle => [obstacle.id, obstacle] as const))("from all round %s, a Warp or Quick Warp either stops in its first 3 km or arrives", (_id, obstacle) => {
  const world = systemWorld(SOL);
  for (const direction of obstacle.directions) for (const height of [200, 1500, 5000, 20_000]) {
    const position = add(obstacle.center, scale(direction, obstacle.radius + height)), home = regionHolding(SOL, position);
    // Aimed at every other world, and a Quick Warp home nosed toward the obstacle and away from it.
    const rides: { kind: WarpKind; id: string; nose: Vec3 }[] = [...SOL.warpAnchors.keys()].filter(id => id !== home)
      .map(id => ({ kind: "AIMED", id, nose: normalize(sub(SOL.bodies.find(body => body.id === id)!.position, position)) }));
    if (home) for (const nose of [direction, scale(direction, -1)]) rides.push({ kind: "QUICK", id: home, nose });
    for (const { kind, id, nose } of rides) {
      const from = { ...restingState(position, lookRotation(nose)), velocity: scale(nose, STOCK.maxSpeed), throttle: 1 };
      const { route, seconds } = warpRide(SOL, from, id, STOCK, world, kind);
      if (seconds < route.seconds) expect(flightPathAlong(route, seconds).metres, `${kind} to ${id} from ${height} m off ${obstacle.id} along ${direction}`).toBeLessThanOrEqual(3000);
    }
  }
});

test("a ship stopped anywhere flight allows near a solid warps away from it, its hull never reaching the solid", () => {
  const state = stateToward("MARS"), at = state.position, reach = STOCK.radius + STOCK.keel;
  const nose = forwardOf(state.orientation), side = rightOf(state.orientation), up = upOf(state.orientation);
  const solid = (offset: Vec3, kind: "BOX" | "ELLIPSOID"): Collider =>
    ({ kind, center: add(at, offset), orientation: state.orientation, half: [40, 40, 40] });
  for (const near of [
    // Off a tank's flank: outside its own clearance, inside the box that bounds it.
    solid(add(scale(side, -50), scale(up, -50)), "ELLIPSOID"),
    // Beyond a box's corner: inside its faces' clearance, outside its rounded corner's.
    solid(add(add(scale(side, -48), scale(up, -48)), scale(nose, -48)), "BOX"),
    // Beside a box, nearer than the clearance and beyond the hull's reach.
    solid(scale(side, -(40 + reach + 1)), "BOX"),
  ]) {
    const world: FlightWorld = { colliders: (_center, _reach, visit) => visit(near) };
    expect(contact(at, reach, near)).toBeNull();
    const route = warpRoute(SOL, state, "MARS", STOCK, "AIMED");
    // Drawing away, its course never meets the solid.
    expect(warpRide(SOL, state, "MARS", STOCK, world, "AIMED")).toEqual({ route, seconds: route.seconds });
    const ride: FlightPathRide = { kind: "WARP", originId: "EARTH", destinationId: "MARS", startedAt: 0, arrivesAt: route.seconds * 1000, route };
    for (let ms = 0; ms <= 20_000; ms += 20) expect(contact(flightPathState(ride, ms).position, reach, near)).toBeNull();
  }
});
