import { expect, test } from "bun:test";
import { earthTurn, EarthTurnClock } from "../../src/shared/earth-light";

test("clients joining at different times share Earth's phase, and preview speed changes do not jump it", () => {
  const first = new EarthTurnClock(), second = new EarthTurnClock(), time = 1_792_516_800_000;
  first.angle(time - 60_000, 1);
  expect(first.angle(time, 1)).toBe(second.angle(time, 1));
  const phase = first.angle(time, 1);
  expect(first.angle(time, 10)).toBeCloseTo(phase, 9);
  expect(first.angle(time + 1_000, 10)).toBeCloseTo(earthTurn(time + 10_000), 9);
  const paused = first.angle(time + 1_000, 0);
  expect(first.angle(time + 60_000, 0)).toBe(paused);
  expect(first.angle(time + 60_000, 1)).toBeCloseTo(paused, 9);
});
