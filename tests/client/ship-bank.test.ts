import { expect, test } from "bun:test";
import { SHIP_STOCK } from "../../content/ships";
import { ShipBank } from "../../src/client/space/bank";
import { axisAngle, conjugate, distance, forwardOf, multiply, upOf, type Quat } from "../../src/shared/flight";

const IDENTITY: Quat = [0, 0, 0, 1];
const FRAME = multiply(axisAngle([0, 1, 0], 0.7), multiply(axisAngle([1, 0, 0], -0.4), axisAngle([0, 0, 1], 1.2)));

function lean(actual: Quat, unbanked: Quat = IDENTITY): number {
  const local = multiply(conjugate(unbanked), actual);
  return 2 * Math.atan2(local[2], local[3]);
}

function expectRotation(actual: Quat, expected: Quat): void {
  expect(distance(forwardOf(actual), forwardOf(expected))).toBeLessThan(1e-10);
  expect(distance(upOf(actual), upOf(expected))).toBeLessThan(1e-10);
}

test("local left and right steering lean symmetrically and release monotonically", () => {
  for (const direction of [-1, 1]) {
    const bank = new ShipBank();
    const settled = direction * lean(new ShipBank().step(IDENTITY, 30, direction));
    let previous = 0;
    for (let frame = 0; frame < 120; frame++) {
      const current = direction * lean(bank.step(IDENTITY, 1 / 60, direction));
      expect(current).toBeGreaterThanOrEqual(previous);
      expect(current).toBeLessThanOrEqual(settled);
      previous = current;
    }
    expect(previous).toBeGreaterThan(settled * 0.99);
    for (const dt of [1 / 60, 0.1, 0.5, 2, 30]) {
      const current = direction * lean(bank.step(IDENTITY, dt, 0));
      expect(current).toBeGreaterThanOrEqual(0);
      expect(current).toBeLessThanOrEqual(previous);
      previous = current;
    }
    expect(previous).toBeLessThan(1e-10);
  }
});

test("reversing steering respects maximum slew and long frames never overshoot", () => {
  const bank = new ShipBank();
  const settled = lean(bank.step(IDENTITY, 30, 1));
  let previous = settled;
  for (let frame = 0; frame < 120; frame++) {
    const current = lean(bank.step(IDENTITY, 1 / 60, -1));
    expect(Math.abs(current - previous)).toBeLessThanOrEqual(Math.PI / 60 + 1e-12);
    expect(current).toBeLessThanOrEqual(previous);
    expect(current).toBeGreaterThanOrEqual(-settled);
    previous = current;
  }
  expect(lean(bank.step(IDENTITY, 30, -1))).toBeCloseTo(-settled, 12);
  expect(lean(bank.step(IDENTITY, 30, 1))).toBeCloseTo(settled, 12);
});

test("remote local yaw in an arbitrarily rolled frame matches explicit steering", () => {
  for (const yaw of [-1, -0.4, 0.4, 1]) {
    const remote = new ShipBank(), local = new ShipBank();
    let orientation = FRAME;
    expectRotation(remote.step(orientation, 0.1), orientation);
    for (let frame = 0; frame < 12; frame++) {
      orientation = multiply(orientation, axisAngle([0, 1, 0], -yaw * SHIP_STOCK.flight.yawRate * 0.1));
      expectRotation(remote.step(orientation, 0.1), local.step(orientation, 0.1, yaw));
    }
    expect(yaw * lean(remote.step(orientation, 0, yaw), orientation)).toBeGreaterThan(0);
  }
});

test("remote deliberate pitch and roll alone produce no cosmetic bank", () => {
  for (const axis of [[1, 0, 0], [0, 0, 1], [0.6, 0, 0.8]]) {
    const bank = new ShipBank();
    let orientation = FRAME;
    bank.step(orientation, 0.1);
    for (let frame = 0; frame < 20; frame++) {
      orientation = multiply(orientation, axisAngle(axis, 0.08));
      expectRotation(bank.step(orientation, 0.1), orientation);
    }
  }
});

test("quaternion sign changes produce no false turn or reversed yaw", () => {
  const bank = new ShipBank();
  bank.step(FRAME, 0.1);
  const opposite: Quat = [-FRAME[0], -FRAME[1], -FRAME[2], -FRAME[3]];
  expectRotation(bank.step(opposite, 0.1), FRAME);
  expectRotation(bank.step(FRAME, 0.1), FRAME);
  const turn = multiply(FRAME, axisAngle([0, 1, 0], -SHIP_STOCK.flight.yawRate * 0.1));
  const negativeTurn: Quat = [-turn[0], -turn[1], -turn[2], -turn[3]];
  const local = new ShipBank();
  expectRotation(bank.step(negativeTurn, 0.1), local.step(turn, 0.1, 1));
});

test("zero time does not change bank and still records the latest remote attitude", () => {
  const bank = new ShipBank();
  const before = lean(bank.step(IDENTITY, 0.2, 1));
  expect(lean(bank.step(FRAME, 0), FRAME)).toBeCloseTo(before, 12);
  const released = lean(bank.step(FRAME, 0.1), FRAME);
  expect(released).toBeGreaterThan(0);
  expect(released).toBeLessThan(before);
  const fresh = new ShipBank();
  expectRotation(fresh.step(FRAME, 0), FRAME);
  expectRotation(fresh.step(FRAME, 0.1), FRAME);
});

test("explicit steering keeps remote history current when control mode changes", () => {
  const bank = new ShipBank();
  bank.step(IDENTITY, 0.1, 0);
  bank.step(FRAME, 0.1, 0);
  expectRotation(bank.step(FRAME, 0.1), FRAME);
  const turn = multiply(FRAME, axisAngle([0, 1, 0], -SHIP_STOCK.flight.yawRate * 0.1));
  const local = new ShipBank();
  expectRotation(bank.step(turn, 0.1), local.step(turn, 0.1, 1));
});

test("reset removes bank and history rather than banking toward the previous ship", () => {
  const bank = new ShipBank();
  bank.step(IDENTITY, 1, 1);
  bank.reset();
  expectRotation(bank.step(FRAME, 0.1), FRAME);
  expectRotation(bank.step(FRAME, 0.1), FRAME);
  bank.step(FRAME, 1, -1);
  bank.reset();
  expectRotation(bank.step(IDENTITY, 0, 1), IDENTITY);
});

test("bank changes only hull roll, preserves simulation input and reuses its borrowed output", () => {
  const bank = new ShipBank();
  const orientation: Readonly<Quat> = Object.freeze([...FRAME] as Quat);
  const saved: Quat = [...orientation];
  const output = bank.step(orientation, 0.2, 1);
  expect(output).not.toBe(orientation);
  expect(distance(forwardOf(output), forwardOf(orientation))).toBeLessThan(1e-10);
  expect(distance(upOf(output), upOf(orientation))).toBeGreaterThan(0.1);
  expect(bank.step(orientation, 0.2, -1)).toBe(output);
  expect(distance(forwardOf(output), forwardOf(orientation))).toBeLessThan(1e-10);
  expect(orientation).toEqual(saved);
});
