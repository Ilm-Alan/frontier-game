import { expect, test } from "bun:test";
import { startSystem } from "../harness/system";
import { SOL_TRAFFIC_SOURCE } from "../../content/traffic";
import { add, distance, dot, forwardOf } from "../../src/shared/flight";
import { CONTENT } from "../../src/shared/content";
import { SOL } from "../../src/shared/space";
import { hullRadius, SOL_TRAFFIC, TRAFFIC, trafficInterest, trafficPose, vehicleParts } from "../../src/shared/traffic";
import { checkTraffic } from "../../src/shared/content/validate-space";
import { grantShip } from "../../src/server/system/ships";

test("a hull's radius holds every measured part of the drawn ship", () => {
  for (const hull of Object.values(CONTENT.ships)) {
    const radius = hullRadius(hull.id);
    for (const part of vehicleParts({ hull: hull.id, cargo: null }))
      expect(Math.hypot(...part.center) + (part.kind === "SPHERE" ? part.radius : Math.hypot(...part.half))).toBeLessThanOrEqual(radius + 1e-9);
    expect(radius).toBeGreaterThan(hull.radius);
  }
});

test("civilian traffic stops and turns at both berths, then repeats on the shared clock", () => {
  const vehicle = SOL_TRAFFIC.vehicles.values().next().value!;
  const lane = SOL_TRAFFIC.lanes.get(vehicle.lane)!;
  const pose = (seconds: number) => trafficPose(SOL_TRAFFIC, vehicle, (seconds - vehicle.phaseSeconds) * 1000);
  for (const arrival of [lane.travelSeconds, 2 * lane.travelSeconds + lane.dwellSeconds]) {
    const at = pose(arrival), dwell = pose(arrival + lane.dwellSeconds / 2), depart = pose(arrival + lane.dwellSeconds);
    expect(at.docked).toBe(true);
    expect(at.power).toBe(0);
    expect(dwell.position).toEqual(at.position);
    expect(distance(depart.position, at.position)).toBeLessThan(1e-6);
    expect(dot(forwardOf(at.orientation), forwardOf(depart.orientation))).toBeLessThan(0.1);
    expect(dot(forwardOf(depart.orientation), forwardOf(pose(arrival + lane.dwellSeconds + 0.001).orientation))).toBeGreaterThan(0.9999);
    expect(distance(pose(arrival - 0.001).position, at.position)).toBeLessThan(0.01);
    expect(distance(pose(arrival + lane.dwellSeconds + 0.001).position, at.position)).toBeLessThan(0.01);
    expect(pose(arrival + lane.dwellSeconds + 1).docked).toBe(false);
    expect(pose(arrival + lane.dwellSeconds + 1).power).toBeGreaterThan(0);
  }
  expect(pose(17)).toEqual(pose(17 + lane.cycleSeconds));
});

test("civilian interest is bounded, hysteretic and re-entry retains the original schedule", () => {
  const v = [...SOL_TRAFFIC.vehicles.values()][0]!, at = trafficPose(SOL_TRAFFIC, v, 17000).position;
  expect(trafficInterest(SOL_TRAFFIC, at, 17000)).toContain(v.id);
  const edge = add(at, [TRAFFIC.interestMetres + TRAFFIC.lingerMetres / 2, 0, 0]);
  expect(trafficInterest(SOL_TRAFFIC, edge, 17000)).not.toContain(v.id);
  expect(trafficInterest(SOL_TRAFFIC, edge, 17000, [v.id])).toContain(v.id);
  expect(trafficInterest(SOL_TRAFFIC, add(at, [TRAFFIC.interestMetres + TRAFFIC.lingerMetres + 1, 0, 0]), 17000, [v.id])).not.toContain(v.id);
  expect(trafficInterest(SOL_TRAFFIC, at, 17000).length).toBeLessThanOrEqual(TRAFFIC.maxNearby);
  const broken = structuredClone(SOL_TRAFFIC_SOURCE);
  broken.vehicles[0]!.lane = "MISSING";
  expect(() => checkTraffic(SOL, SOL_TRAFFIC_SOURCE, CONTENT)).not.toThrow();
  expect(() => checkTraffic(SOL, broken, CONTENT)).toThrow();
  const badCargo = { ...SOL_TRAFFIC_SOURCE, vehicles: SOL_TRAFFIC_SOURCE.vehicles.map((v, i) => i === 0 ? { ...v, cargo: "LOOT" } : v) };
  expect(() => checkTraffic(SOL, badCargo, CONTENT)).toThrow("invalid cargo");
});

test("the shard shares one civilian schedule with two clients and sends nothing while their interest is unchanged", async () => {
  const h = await startSystem();
  try {
    const a = await h.newPlayer("Ada"), b = await h.newPlayer("Bo");
    for (const client of [a, b]) {
      grantShip(h.db, client.id);
      client.dev("dev.goto", { address: { kind: "SYSTEM", id: "SOL", region: "EARTH" }, arrival: { kind: "LOGIN" } });
    }
    const scheduleA = a.session!.space!.traffic, scheduleB = b.session!.space!.traffic;
    expect(scheduleA).toEqual(scheduleB);
    h.advance(100);
    expect(a.all("traffic_schedule")).toHaveLength(0);
    expect(b.all("traffic_schedule")).toHaveLength(0);
    for (const id of scheduleA.vehicles) {
      const vehicle = SOL_TRAFFIC.vehicles.get(id)!;
      expect(trafficPose(SOL_TRAFFIC, vehicle, h.now(), scheduleA.epochMs)).toEqual(trafficPose(SOL_TRAFFIC, vehicle, h.now(), scheduleB.epochMs));
      expect(a.view.has(id)).toBe(false);
      expect(b.view.has(id)).toBe(false);
    }
  } finally {
    await h.stop();
  }
});

