import { expect, test } from "bun:test";
import { PoseCorrection } from "../../src/client/net/correction";
import { axisAngle, distance, EMPTY_WORLD, flightStats, forwardOf, IDLE_INPUT, multiply, restingState, stepFlight, upOf, type Quat, type Vec3 } from "../../src/shared/flight";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { encodeMessage } from "../../src/shared/protocol/envelope";
import { Pilot } from "../../src/shared/pilot";
import { SOL } from "../../src/shared/space";
import { ShipBank } from "../../src/client/space/bank";

const pose = (position: Vec3, orientation: Quat) => ({ position, orientation });

function expectRotation(actual: Quat, expected: Quat) {
  expect(distance(forwardOf(actual), forwardOf(expected))).toBeLessThan(1e-8);
  expect(distance(upOf(actual), upOf(expected))).toBeLessThan(1e-8);
}

test("correction does not interpolate away the player's next immediate translation or steering", () => {
  const correction = new PoseCorrection();
  const before = pose([10, 0, 0], axisAngle([0, 1, 0], 0.8));
  const after = pose([0, 0, 0], axisAngle([0, 1, 0], 0.1));
  correction.rebase(before, after);
  const turn = axisAngle([1, 0, 0], 0.05);
  const next = pose([0, 0, 2], multiply(after.orientation, turn));
  expect(distance(correction.pose(next).position, [10, 0, 2])).toBeLessThan(1e-8);
  expectRotation(correction.pose(next).orientation, multiply(before.orientation, turn));
});

test("bursty noncommuting rotation corrections retain the unfinished displayed pose", () => {
  const correction = new PoseCorrection();
  const before = pose([10, 20, 30], multiply(axisAngle([0, 1, 0], 0.8), axisAngle([1, 0, 0], 0.4)));
  const after = pose([-5, -6, -7], multiply(axisAngle([0, 0, 1], -0.6), axisAngle([0, 1, 0], 0.3)));
  correction.rebase(before, after);
  correction.step(0.04);
  const displayed = structuredClone(correction.pose(after));
  const latest = pose([1, 2, 3], axisAngle([1, 0, 0], -0.2));
  correction.rebase(after, latest);
  expect(distance(correction.pose(latest).position, displayed.position)).toBeLessThan(1e-8);
  expectRotation(correction.pose(latest).orientation, displayed.orientation);
  correction.step(0.2);
  expectRotation(correction.pose(latest).orientation, latest.orientation);
});

test("serialized turn corrections never roll the camera while the hull banks and settles", () => {
  const stats = flightStats(CONTENT.ships[STARTER_HULL]!, []);
  let authoritative = restingState([0, 20_000_000, 0], [0, 0, 0, 1]);
  const pilot = new Pilot(SOL, stats, EMPTY_WORLD, authoritative, 1, 0);
  const correction = new PoseCorrection(), bank = new ShipBank();
  let greatestLean = 0, context = 1;
  for (let frame = 1; frame <= 180; frame++) {
    const at = frame * 1000 / 60, dt = 1 / 60;
    const input = { ...IDLE_INPUT, yaw: frame <= 30 ? 1 : frame <= 60 ? -1 : 0 };
    correction.step(dt);
    pilot.predict(input, at);
    if (frame % 6 === 0) {
      // The shard refuses what was flown and begins a new context from its own, slightly different, state.
      authoritative = stepFlight(authoritative, input, stats, 0.1, EMPTY_WORLD).state;
      const before = pilot.state;
      pilot.reconcile(JSON.parse(encodeMessage({ state: authoritative, context: ++context, ack: 0, input, at })), at);
      correction.rebase(before, pilot.state);
    }
    const camera = correction.pose(pilot.state).orientation;
    const hull = bank.step(camera, dt, input.yaw);
    expect(distance(upOf(camera), [0, 1, 0])).toBeLessThan(1e-8);
    expect(distance(forwardOf(hull), forwardOf(camera))).toBeLessThan(1e-5);
    greatestLean = Math.max(greatestLean, distance(upOf(hull), upOf(camera)));
    if (frame === 180) expect(distance(upOf(hull), upOf(camera))).toBeLessThan(0.002);
  }
  expect(greatestLean).toBeGreaterThan(0.4);
});
