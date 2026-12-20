import { expect, test } from "bun:test";
import { ChaseBoom } from "../../src/client/space/chase-boom";
import {
  add,
  axisAngle,
  contact,
  distance,
  EMPTY_WORLD,
  flightPathEntry,
  length,
  scale,
  sub,
  type Collider,
  type FlightWorld,
  type Vec3,
} from "../../src/shared/flight";
import { CONTENT } from "../../src/shared/content";
import HULL_CHASE from "../../src/shared/hull-chase.json";

test("every hull model has a measured chase scale (src/shared/hull-chase.json, written by the build)", () => {
  const missing = [...new Set(Object.values(CONTENT.ships).map(ship => ship.model))]
    .filter(model => typeof (HULL_CHASE as Record<string, number>)[model] !== "number");
  expect(missing).toEqual([]);
});

const clearance = 0.75;
const chase: Vec3 = [0, 10.1, -33.6];
const pivot: Vec3 = [0, 0, 0];
const frame = 1 / 60;
const worldOf = (...solids: Collider[]): FlightWorld => ({ colliders(_center, _reach, visit) { for (const solid of solids) visit(solid); } });
const eyeAt = (position: Vec3, boom: Vec3, share: number) => add(position, scale(boom, share));

function expectClear(position: Vec3, boom: Vec3, share: number, solids: readonly Collider[]) {
  const eye = eyeAt(position, boom, share);
  for (const solid of solids) {
    expect(contact(eye, clearance, solid)).toBeNull();
    expect(flightPathEntry(position, sub(eye, position), clearance, 1, solid)).toBeNull();
  }
}

test("crossing a rock's far-side eye boundary cannot restore twenty metres of chase boom", () => {
  const rock: Collider = { kind: "SPHERE", center: [0, 10.1, -25], radius: 10 };
  const world = worldOf(rock), camera = new ChaseBoom(clearance);
  const before: Vec3 = [0, 0, -2.14], after: Vec3 = [0, 0, -2.15];
  expect(contact(eyeAt(before, chase, 1), clearance, rock)).not.toBeNull();
  expect(contact(eyeAt(after, chase, 1), clearance, rock)).toBeNull();
  const first = camera.step(before, chase, frame, world, []);
  const next = camera.step(after, chase, frame, world, []);
  expect(first).toBeGreaterThan(0.4);
  expect(first).toBeLessThan(0.43);
  expect(distance(eyeAt(before, chase, first), eyeAt(after, chase, next))).toBeLessThan(0.05);
  expectClear(before, chase, first, [rock]);
  expectClear(after, chase, next, [rock]);
});

test("tangent release is bounded and every recovering eye stays outside the rock", () => {
  const boom: Vec3 = [0, 0, -40];
  const rock: Collider = { kind: "SPHERE", center: [10.749, 0, -20], radius: 10 };
  const world = worldOf(rock), camera = new ChaseBoom(clearance);
  let previous = camera.step(pivot, boom, frame, world, []);
  expect(previous).toBeLessThan(0.5);
  rock.center[0] = 10.751;
  for (let i = 0; i < 120; i++) {
    const next = camera.step(pivot, boom, frame, world, []);
    expect(next).toBeGreaterThanOrEqual(previous);
    expect((next - previous) * length(boom)).toBeLessThan(0.34);
    expectClear(pivot, boom, next, [rock]);
    // The actual eye's outward motion also clears the just-released tangent.
    const from = eyeAt(pivot, boom, previous), to = eyeAt(pivot, boom, next);
    expect(flightPathEntry(from, sub(to, from), clearance, 1, rock)).toBeNull();
    previous = next;
  }
  expect(previous).toBe(1);
});

test("drawn moving ship solids retract immediately and cannot be eased through", () => {
  const boom: Vec3 = [0, 0, -40];
  const ship: Collider = { kind: "BOX", center: [0, 0, -22], half: [2, 2, 1], orientation: axisAngle([0, 1, 0], 0.3) };
  const camera = new ChaseBoom(clearance);
  const first = camera.step(pivot, boom, frame, EMPTY_WORLD, [ship]);
  ship.center[2] = -10;
  const retracted = camera.step(pivot, boom, frame, EMPTY_WORLD, [ship]);
  expect(retracted).toBeLessThan(first - 0.2);
  expectClear(pivot, boom, retracted, [ship]);
  ship.center[0] = 10;
  const released = camera.step(pivot, boom, frame, EMPTY_WORLD, [ship]);
  expect(released).toBeGreaterThan(retracted);
  expect(released - retracted).toBeLessThan(0.009);
  expectClear(pivot, boom, released, [ship]);
});
