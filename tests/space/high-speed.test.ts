// Flight well past stock speed, as the sandbox's live tuning flies it: top speed ×2.1 with acceleration and brakes ×1.7
// (turn rates stock). The flight solver never lets a hull through a solid, a full-speed stop still docks, Warp starts at
// the tuned top speed and hands it back, and every Sol course is flown gate by gate.
import { afterEach, describe, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { CONTENT, SHIP_STOCK, STARTER_HULL } from "../../src/shared/content";
import {
    add, colliderBound, contact, distance, dot, FLIGHT_TUNING, flightStats, forwardOf, IDLE_INPUT, keelOffsets, lookRotation, normalize,
    restingState, scale, speedOf, steerToward, stepFlight, sub, type Collider, type FlightInput, type FlightState, type FlightStats,
    type FlightWorld, type Vec3,
} from "../../src/shared/flight";
import { warpRide, type WarpKind } from "../../src/shared/flight-path";
import { SOL, SOL_WORLD, stepShip, systemWorld } from "../../src/shared/space";
import { regionHolding } from "../../src/shared/deep-space";
import { dockedAt } from "../../src/shared/dock";
import { WARP, warpAtMaxSpeed } from "../../src/shared/warp";
import { raceGates, SOL_RACES } from "../../src/shared/race";
import { raceBeaconPosition } from "../../src/shared/race-rules";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";
import { ALL_REGIONS, type Harness } from "../harness";
import { Helm } from "../harness/helm";

const FAST = {
  maxSpeed: SHIP_STOCK.flight.maxSpeed * 2.1, accel: SHIP_STOCK.flight.accel * 1.7, brake: SHIP_STOCK.flight.brake * 1.7,
} as const;
const HULL = CONTENT.ships[STARTER_HULL]!;
const STATS = flightStats(HULL, [], FAST);

const worldOf = (...solids: Collider[]): FlightWorld => ({ colliders: (_c, _r, visit) => solids.forEach(visit) });
const cruising = (position: Vec3, nose: Vec3, speed: number): FlightState =>
  ({ ...restingState(position, lookRotation(nose)), throttle: 1, velocity: scale(nose, speed) });
/** Every station and site solid in Sol. */
const SOLIDS: readonly Collider[] = [...SOL.structures.flatMap(s => s.colliders), ...SOL.sites.flatMap(s => s.colliders)];

let h: Harness | undefined;
afterEach(() => { h?.stop(); h = undefined; });

describe("solids at speed", () => {
  test("no hull passes through Sol's thinnest plate, up to the sandbox's top speed and at its smallest hull", () => {
    const thinnest = Math.min(...SOLIDS.flatMap(solid => solid.kind === "BOX" ? solid.half : []));
    const plate: Collider = { kind: "BOX", center: [0, 0, 100], orientation: [0, 0, 0, 1], half: [20, 20, thinnest] };
    const smallest = Math.min(...Object.values(CONTENT.ships).map(ship => ship.radius));
    for (const speed of [FAST.maxSpeed, FLIGHT_TUNING.maxSpeed.max]) for (const radius of [smallest, FLIGHT_TUNING.radius.min]) {
      const stats: FlightStats = { ...STATS, maxSpeed: speed, radius, keel: 0 };
      // Every phase of the step at which the hull first meets the plate.
      for (let phase = 0; phase < 60; phase++) {
        let s = cruising([0, 0, phase * speed / 120 / 60], [0, 0, 1], speed);
        for (let t = 0; t < 0.6; t += 1 / 60) s = stepFlight(s, IDLE_INPUT, stats, 1 / 60, worldOf(plate)).state;
        expect(s.position[2], `${speed} m/s, radius ${radius}, phase ${phase}`).toBeLessThan(100 - thinnest - radius + 1e-6);
      }
    }
  });

  test("met head-on at top speed, no station or site solid in Sol lets the hull's spine into it", () => {
    const offsets = keelOffsets(STATS);
    let seed = 1;
    const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const sample: Vec3 = [0, 0, 0], intrusions: string[] = [];
    for (const solid of SOLIDS) for (let run = 0; run < 2; run++) {
      const nose = normalize([rng() - 0.5, rng() - 0.5, rng() - 0.5]), world = worldOf(solid);
      // From outside its bound, on until well past its centre.
      const away = colliderBound(solid) + STATS.keel + STATS.radius + 20 + rng() * 3;
      let s = cruising(sub(solid.center, scale(nose, away)), nose, STATS.maxSpeed);
      for (let t = 0; t < away / STATS.maxSpeed + 0.2; t += 1 / 120) {
        const before = s;
        s = stepFlight(s, IDLE_INPUT, STATS, 1 / 120, world).state;
        // The spine between frames, every quarter of the hull's radius: never inside the solid.
        const a = forwardOf(before.orientation), b = forwardOf(s.orientation), span = distance(before.position, s.position);
        const samples = Math.max(1, Math.ceil(span / (STATS.radius / 4)));
        for (const offset of offsets) for (let i = 0; i <= samples; i++) {
          const f = i / samples;
          for (let k = 0; k < 3; k++) sample[k] = before.position[k]! + (s.position[k]! - before.position[k]!) * f + (a[k]! + (b[k]! - a[k]!) * f) * offset;
          if (contact(sample, 1e-3, solid)) intrusions.push(`${solid.kind} at ${solid.center}`);
        }
      }
    }
    expect(intrusions).toEqual([]);
  });
});

describe("docking at speed", () => {
  test("braking at full speed on entering any station's docking zone stops inside it, docked, without touching", () => {
    const sides: Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (const station of SOL.stations) for (const side of sides) {
      let s = restingState(add(station.position, scale(side, station.dock + 1500)), lookRotation(scale(side, -1)));
      let braking = false, impact = 0, top = 0;
      for (let t = 0; t < 30 && !(braking && speedOf(s) === 0); t += 1 / 60) {
        braking ||= distance(s.position, station.position) <= station.dock;
        const input: FlightInput = { ...IDLE_INPUT, throttleUp: !braking, throttleDown: braking };
        const step = stepShip(SOL, s, input, STATS, 1 / 60, SOL_WORLD);
        s = step.state;
        impact = Math.max(impact, step.impact);
        top = Math.max(top, speedOf(s));
      }
      const label = `${station.id} from ${side}`;
      expect(top, label).toBeCloseTo(STATS.maxSpeed, 6);
      expect(impact, label).toBe(0);
      expect(dockedAt(SOL.stations, s.position, speedOf(s))?.id, label).toBe(station.id);
    }
  });

  test("a helm tuned fast flies in at full speed and stops docked at Faraday, every report taken", async () => {
    h = await startSystem({ shards: ALL_REGIONS });
    const client = await h.newPlayer("Ada"), shipId = grantShip(h.db, client.id);
    client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
    client.dev("system.helm");
    const faraday = SOL.stations.find(station => station.id === "FARADAY")!, side: Vec3 = [1, 0, 0];
    client.dev("system.teleport", { position: add(faraday.position, scale(side, faraday.dock + 1500)), forward: scale(side, -1), speed: 0 });
    h.advance(100);
    client.dev("system.tuning", { patch: FAST });
    const shard = h.shard<SystemShard>(client.session!.shard), ship = shard.ships.get(shipId)!;
    const helm = new Helm(client, ms => h!.advance(ms), () => h!.now());
    const context = ship.context, shields = ship.defense.shields;
    let top = 0;
    while (distance(helm.state.position, faraday.position) > faraday.dock) {
      helm.fly({ throttleUp: true }, 50);
      top = Math.max(top, speedOf(ship.state));
    }
    for (let t = 0; t < 3000 && speedOf(helm.state) > 0; t += 50) helm.fly({ throttleDown: true }, 50);
    helm.fly({}, 100);
    expect(top).toBeCloseTo(FAST.maxSpeed, 6);
    expect(ship.context).toBe(context);
    expect(ship.defense.shields).toBe(shields);
    expect(dockedAt(SOL.stations, ship.state.position, speedOf(ship.state))?.id).toBe("FARADAY");
  });
});

describe("Warp at speed", () => {
  test("from rest, a helm tuned fast reaches its own top speed, Warps at once, and arrives handed back that speed", async () => {
    h = await startSystem({ shards: ALL_REGIONS });
    const client = await h.newPlayer("Ada"), shipId = grantShip(h.db, client.id);
    client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
    client.dev("system.helm");
    const earth = SOL.bodies.find(body => body.id === "EARTH")!, mars = SOL.bodies.find(body => body.id === "MARS")!;
    const nose = normalize(sub(mars.position, earth.position)), start = add(earth.position, scale(nose, earth.orbitalShell + 20_000));
    client.dev("system.teleport", { position: start, forward: normalize(sub(mars.position, start)), speed: 0 });
    h.advance(100);
    client.dev("system.tuning", { patch: FAST });
    const ship = h.shard<SystemShard>(client.session!.shard).ships.get(shipId)!;
    const helm = new Helm(client, ms => h!.advance(ms), () => h!.now());
    const context = ship.context;
    // ×2.1 the speed at ×1.7 the acceleration: 1.24 times stock's 2.5 s.
    helm.fly({ throttleUp: true }, Math.ceil(FAST.maxSpeed / FAST.accel * 1000) + 200);
    expect(ship.context).toBe(context);
    expect(speedOf(ship.state)).toBeCloseTo(FAST.maxSpeed, 6);
    expect(warpAtMaxSpeed(ship.state, ship.stats)).toBe(true);
    expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
    const ride = ship.flightPath!;
    h.advance(ride.arrivesAt - h.now() + 1);
    const arrived = h.shard<SystemShard>(client.session!.shard).ships.get(shipId)!;
    expect(arrived.flightPath).toBeNull();
    expect(speedOf(arrived.state)).toBeCloseTo(FAST.maxSpeed, 5);
  });

  const around: Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const obstacles = [
    ...SOL.bodies.filter(body => SOL.warpAnchors.has(body.id)).map(body => ({ id: body.id, center: body.position, radius: body.orbitalShell })),
    ...SOL.stations.map(station => ({ id: station.id, center: station.position, radius: station.radius })),
  ];
  test.each(obstacles.map(obstacle => [obstacle.id, obstacle] as const))("from all round %s, a fast Warp or Quick Warp plans a ride wherever Quick Warp is not refused", (_id, obstacle) => {
    const world = systemWorld(SOL);
    let rides = 0;
    for (const direction of around) for (const height of [200, 1500, 5000, 20_000]) {
      const position = add(obstacle.center, scale(direction, obstacle.radius + height)), home = regionHolding(SOL, position);
      const planned: { kind: WarpKind; id: string; nose: Vec3 }[] = [...SOL.warpAnchors.keys()].filter(id => id !== home)
        .map(id => ({ kind: "AIMED", id, nose: normalize(sub(SOL.bodies.find(body => body.id === id)!.position, position)) }));
      // Quick Warp is refused within its minimum of the home arrival, so never planned there.
      if (home && distance(position, SOL.warpAnchors.get(home)!.spread.center) > WARP.quickMinimum)
        for (const nose of [direction, scale(direction, -1)]) planned.push({ kind: "QUICK", id: home, nose });
      for (const { kind, id, nose } of planned) {
        const { route } = warpRide(SOL, cruising(position, nose, STATS.maxSpeed), id, STATS, world, kind);
        expect(route.endSpeed, `${kind} to ${id}`).toBe(STATS.maxSpeed);
        rides++;
      }
    }
    expect(rides).toBeGreaterThanOrEqual(around.length * 4 * (SOL.warpAnchors.size - 1));
  });
});

describe("races at speed", () => {
  for (const race of SOL_RACES.values()) test(`${race.id} is flown gate by gate by a reactive autopilot tuned fast`, async () => {
    h = await startSystem({ shards: ALL_REGIONS });
    const client = await h.newPlayer("Ada"), shipId = grantShip(h.db, client.id);
    client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
    client.dev("system.helm");
    const gates = raceGates(race), start = gates[0]!;
    client.dev("system.teleport", { position: raceBeaconPosition(start.position, gates[1]!.position, race.level), forward: start.normal, speed: 0 });
    // Tuning is the shard's own: set it on the course's region once the ship is there.
    h.advance(100);
    client.dev("system.tuning", { patch: FAST });
    expect(client.command("race_begin", { raceId: race.id }).status).toBe("APPLIED");
    const active = h.shard<SystemShard>(client.session!.shard), ship = active.ships.get(shipId)!;
    const helm = new Helm(client, ms => h!.advance(ms));
    for (let t = 0; t < race.expectedSeconds * 20 && !client.has("race_done"); t++) {
      const next = gates[active.races.run(client.id)?.gate ?? 0]!, aim = normalize(sub(next.position, helm.state.position));
      // A gate off the nose by more than full speed turns to: ease off for it, as a pilot does, rather than circle it.
      const ahead = dot(forwardOf(helm.state.orientation), aim) > Math.cos(35 * Math.PI / 180);
      helm.fly({ ...steerToward(helm.state, aim), throttleUp: ahead, throttleDown: !ahead }, 100);
    }
    expect(client.all("race_gate").map(g => g.index)).toEqual(gates.map((_, i) => i));
    expect(ship.stats.maxSpeed).toBe(FAST.maxSpeed);
  });
});
