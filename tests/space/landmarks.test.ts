import { expect, test } from "bun:test";
import { add, cross, distance, dot, length, normalize, rotate, scale, sub } from "../../src/shared/flight";
import { SOL, fromLocal } from "../../src/shared/space";
import { raceGates, SOL_RACES } from "../../src/shared/race";
import { TRANSFER_ICE_OFFSETS, TRANSFER_ICE_SLIVERS, TRANSFER_LANDMARK_ROTATION } from "../../content/outer-transfer";
import { SOL_DEBRIS } from "../../src/client/space/debris";
import { SOL_TRAFFIC, trafficPose } from "../../src/shared/traffic";

test("lunar terrain leaves the direct Faraday-Highport transfer, station approaches and race apertures empty", () => {
  const faraday = SOL.structures.find(station => station.id === "FARADAY")!;
  const highport = SOL.structures.find(station => station.id === "LUNAR_HIGHPORT")!;
  const bearing = normalize(sub(highport.position, faraday.position));
  const gates = [...SOL_RACES.values()].flatMap(race => raceGates(race));
  for (const offset of TRANSFER_ICE_OFFSETS) for (const sliver of TRANSFER_ICE_SLIVERS) {
    const center = add(fromLocal(faraday, offset), rotate(TRANSFER_LANDMARK_ROTATION, sliver.center));
    // Enclose the fractured silhouette at any authored tilt, independent of the render rotation.
    const radius = length(sliver.size) / 2 + 4;
    expect(length(cross(sub(center, faraday.position), bearing)) - radius).toBeGreaterThan(175);
    for (const structure of SOL.structures) expect(distance(center, structure.position) - radius).toBeGreaterThan(structure.radius + 1200);
    for (const gate of gates) expect(distance(center, gate.position) - radius).toBeGreaterThan(gate.radius + 150);
  }
});

test("the booster's breakup crosses over the Ellis line, clear of stations, race apertures and every civilian", () => {
  const faraday = SOL.structures.find(station => station.id === "FARADAY")!, ellis = SOL.structures.find(station => station.id === "ELLIS_YARD")!;
  const road = sub(ellis.position, faraday.position), bearing = normalize(road);
  const gates = [...SOL_RACES.values()].flatMap(race => raceGates(race));
  // Strung along the orbit, not the route: its long axis crosses the line steeply.
  const first = SOL_DEBRIS.reduce((a, b) => (dot(a.position, bearing) < dot(b.position, bearing) ? a : b));
  const last = SOL_DEBRIS.reduce((a, b) => (dot(a.position, bearing) > dot(b.position, bearing) ? a : b));
  expect(dot(sub(last.position, first.position), bearing) / distance(last.position, first.position)).toBeLessThan(0.6);
  const civilians = [...SOL_TRAFFIC.vehicles.values()].filter(v => v.lane === "ELLIS_FARADAY" || v.lane === "ELLIS_CRADLE");
  const passing = civilians.flatMap(v => Array.from({ length: 800 }, (_, k) => trafficPose(SOL_TRAFFIC, v, k * 500).position));
  for (const piece of SOL_DEBRIS) {
    const offset = sub(piece.position, faraday.position), along = Math.max(0, Math.min(length(road), dot(offset, bearing)));
    // Near enough to slide past overhead, never close enough to look as if a hull on the line flew through it.
    expect(distance(piece.position, add(faraday.position, scale(bearing, along))) - piece.size).toBeGreaterThan(60);
    for (const structure of SOL.structures) expect(distance(piece.position, structure.position) - piece.size).toBeGreaterThan(structure.radius + 1200);
    for (const gate of gates) expect(distance(piece.position, gate.position) - piece.size).toBeGreaterThan(gate.radius + 150);
    let nearest = Infinity;
    for (const at of passing) nearest = Math.min(nearest, distance(piece.position, at));
    expect(nearest - piece.size).toBeGreaterThan(100);
  }
});
