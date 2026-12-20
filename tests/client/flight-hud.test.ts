import { expect, test } from "bun:test";
import { restingGauge, stepGauge, type Gauge } from "../../src/client/space/hud";

const FRAME = 1 / 60, TOP = 150, WARP = 50_000;
type Flight = { speed: number; throttle: number; travel?: { progress: number; peak: number } | null };
/** Steps the ladder at 60 Hz through `frames` frames of a flight, returning the time after the last. */
function fly(gauge: Gauge, at: number, frames: number, flight: (i: number) => Flight) {
  for (let i = 0; i < frames; i++) stepGauge(gauge, { topSpeed: TOP, travel: null, ...flight(i) }, at += FRAME);
  return at;
}
const count = (gauge: Gauge, cell: string | null) => gauge.cells.filter(c => c === cell).length;
const flashed = (gauge: Gauge, flash: string) => gauge.flashes.flatMap((f, i) => f === flash ? [i] : []);

test("each cell the speed lights flashes white-hot once, and the throttle asks for the cells the speed has not reached", () => {
  const gauge = restingGauge();
  let at = fly(gauge, 0, 60, () => ({ speed: 0.5 * TOP, throttle: 0.5 }));
  expect(gauge.cells).toEqual([...Array(10).fill("on"), ...Array(10).fill(null)]);
  expect(flashed(gauge, "hot")).toEqual([]);
  // Stock acceleration, the throttle and speed rising together: each newly lit cell flashes, older ones have settled.
  at = fly(gauge, at, 30, i => ({ speed: (0.5 + 0.4 * FRAME * (i + 1)) * TOP, throttle: 0.5 + 0.4 * FRAME * (i + 1) }));
  expect(gauge.lit).toBe(14);
  expect(flashed(gauge, "hot")).toEqual([12, 13]);
  // Settled again, nothing flashes.
  fly(gauge, at, 30, () => ({ speed: 0.7 * TOP, throttle: 0.7 }));
  expect(flashed(gauge, "hot")).toEqual([]);
  // Speed short of the setting: the cells between are asked for.
  const short = restingGauge();
  fly(short, 0, 2, () => ({ speed: 0.3 * TOP, throttle: 0.8 }));
  expect(count(short, "on")).toBe(6);
  expect(count(short, "want")).toBe(10);
});

test("cells the speed drops below flash red once and fade; the brake at zero reads red", () => {
  const gauge = restingGauge();
  let at = fly(gauge, 0, 30, () => ({ speed: 0.9 * TOP, throttle: 0.9 }));
  // A knock sheds half the bar at once: the nine cells lost flash red together, the throttle still asking for them.
  at = fly(gauge, at, 1, () => ({ speed: 0.45 * TOP, throttle: 0.9 }));
  expect(flashed(gauge, "red")).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
  expect(gauge.cells.slice(9, 18)).toEqual(Array(9).fill("want"));
  // Still red just before the fade's end, gone after it.
  at = fly(gauge, at, 25, () => ({ speed: 0.45 * TOP, throttle: 0.9 }));
  expect(flashed(gauge, "red")).toHaveLength(9);
  fly(gauge, at, 3, () => ({ speed: 0.45 * TOP, throttle: 0.9 }));
  expect(flashed(gauge, "red")).toEqual([]);
  // Braking at zero throttle: every lit cell is over the setting.
  const brake = restingGauge();
  fly(brake, 0, 2, () => ({ speed: 0.6 * TOP, throttle: 0 }));
  expect(brake.cells).toEqual([...Array(12).fill("over"), ...Array(8).fill(null)]);
});

test("a Warp turns the whole ladder cobalt in a sweep whatever its speed, the lever marking its progress, and sweeps back amber", () => {
  const gauge = restingGauge();
  let at = fly(gauge, 0, 30, () => ({ speed: TOP, throttle: 1 }));
  // A short hop, far under its ride's peak: the sweep still turns every cell, left first, each flashing pale as it turns.
  const ride = (progress: number) => ({ speed: 4 * TOP, throttle: 1, travel: { progress, peak: WARP } });
  at = fly(gauge, at, 6, () => ride(0));
  expect(gauge.cells.slice(0, 4)).toEqual(Array(4).fill("warp"));
  expect(gauge.cells.slice(-4)).toEqual(Array(4).fill("on"));
  expect(flashed(gauge, "warp")).toContain(gauge.cells.lastIndexOf("warp"));
  expect(gauge.shimmer).toBe(-1);
  at = fly(gauge, at, 30, () => ride(0));
  expect(gauge.cells).toEqual(Array(20).fill("warp"));
  expect(gauge.flashes).toEqual(Array(20).fill(null));
  // Under way: the lever at the ride's share of its time, the cells behind it dimmer, the shimmer running along.
  const places = new Set<number>();
  for (let i = 0; i < 30; i++) { at = fly(gauge, at, 1, () => ride(0.5)); places.add(gauge.shimmer); }
  expect(gauge.lever).toBe(0.5);
  expect(gauge.cells).toEqual([...Array(10).fill("passed"), ...Array(10).fill("warp")]);
  expect(places.size).toBeGreaterThan(20);
  // Arrival: the sweep runs back from the right, each lit cell flashing white-hot as it turns amber, the lever the throttle's.
  at = fly(gauge, at, 6, () => ({ speed: TOP, throttle: 0.8 }));
  expect(gauge.cells.slice(-6)).toEqual(["on", "on", "over", "over", "over", "over"]);
  expect(gauge.cells.slice(0, 4)).toEqual(Array(4).fill("passed"));
  expect(flashed(gauge, "hot")).toContain(gauge.cells.indexOf("on"));
  expect(gauge.lever).toBe(0.8);
  expect(gauge.shimmer).toBe(-1);
  fly(gauge, at, 30, () => ({ speed: TOP, throttle: 1 }));
  expect(gauge.cells).toEqual(Array(20).fill("on"));
  expect(gauge.flashes).toEqual(Array(20).fill(null));
});

test("a ride already under way when the ladder is first drawn shows cobalt at once, with no sweep", () => {
  const gauge = restingGauge();
  fly(gauge, 0, 1, () => ({ speed: WARP, throttle: 1, travel: { progress: 0.3, peak: WARP } }));
  expect(gauge.cells).toEqual([...Array(6).fill("passed"), ...Array(14).fill("warp")]);
  expect(gauge.flashes).toEqual(Array(20).fill(null));
  expect(gauge.shimmer).toBe(0);
});
