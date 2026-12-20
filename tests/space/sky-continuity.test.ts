import { describe, expect, test } from "bun:test";
import { add, dot, flightStats, normalize, scale, sub } from "../../src/shared/flight";
import { bodyHit, localPoseFrame, SOL, SOL_SKY, STATION_FRAME, toSun } from "../../src/shared/space";
import { UPGRADES } from "../../content/upgrades";
import { skyFrom, type SkyBody } from "../../src/engine/space";

const DEG = 180 / Math.PI;
/** The fastest a ship flies itself: the stock top speed with every upgrade's factor stacked. Warp rides are left out. */
const SPEED = flightStats({ radius: 1, keel: 1 }, UPGRADES).maxSpeed;
const FRAME = 1 / 60;
const apparentSize = (body: SkyBody) => 2 * Math.asin(Math.min(1, body.radius / Math.hypot(...body.center))) * DEG;

test("body occlusion blocks the disc but leaves a ray just past its limb clear", () => {
  const earth = SOL.bodies.find(body => body.id === "EARTH")!, eye = add(earth.position, [0, 0, earth.radius * 2]);
  expect(bodyHit(earth, eye, [0, 0, -1])).toBeCloseTo(earth.radius, 6);
  const inside = Math.PI / 6 * 0.99, outside = Math.PI / 6 * 1.01;
  expect(bodyHit(earth, eye, [Math.sin(inside), 0, -Math.cos(inside)])).not.toBeNull();
  expect(bodyHit(earth, eye, [Math.sin(outside), 0, -Math.cos(outside)])).toBeNull();
});

describe("sky continuity boundaries", () => {
  test("the local pose frame stays continuous at station blend boundaries", () => {
    const station = SOL.structures.find(each => each.id === "FARADAY")!, step = SPEED * FRAME;
    for (const edge of [STATION_FRAME.full, STATION_FRAME.fade]) {
      const before = localPoseFrame(SOL, add(station.position, [edge - step / 2, 0, 0]));
      const after = localPoseFrame(SOL, add(station.position, [edge + step / 2, 0, 0]));
      const cosine = Math.abs(before.reduce((sum, value, i) => sum + value * after[i]!, 0));
      expect(2 * Math.acos(Math.min(1, cosine)) * DEG).toBeLessThan(0.5);
    }
  });

  test("near Ceres, a frame of approach preserves physical distance and angular size", () => {
    const ceres = SOL.bodies.find(body => body.id === "CERES")!, step = SPEED * FRAME;
    const from = add(ceres.position, [0, 0, ceres.orbitalShell + 2 * step]), to = add(from, [0, 0, -step]);
    const before = skyFrom(SOL_SKY, from).bodies.find(body => body.kind === ceres.kind)!;
    const after = skyFrom(SOL_SKY, to).bodies.find(body => body.kind === ceres.kind)!;
    expect(after.center[2]).toBeCloseTo(-(ceres.orbitalShell + step), 6);
    const growth = 2 * (Math.asin(ceres.radius / (ceres.orbitalShell + step)) - Math.asin(ceres.radius / (ceres.orbitalShell + 2 * step))) * DEG;
    expect(apparentSize(after) - apparentSize(before)).toBeCloseTo(growth, 6);
  });
});

describe("the sun stands in its place", () => {
  const faraday = SOL.structures.find(each => each.id === "FARADAY")!.position;

  test("from Faraday the sun is as wide as the Moon, as in life", () => {
    const view = skyFrom(SOL_SKY, faraday);
    expect(2 * view.sunAngularRadius * DEG / apparentSize(view.bodies.find(body => body.kind === "LUNA")!)).toBeCloseTo(1, 1);
  });

  test("each world is lit from its own side of the sun, which covers only the worlds beyond it", () => {
    const earth = SOL.bodies.find(body => body.id === "EARTH")!;
    // Past the sun on Earth's line: Earth lies beyond it from here; from Faraday no world does.
    const past = add(SOL.sun.position, scale(toSun(SOL, earth.position), 2 * SOL.sun.orbitalShell)), view = skyFrom(SOL_SKY, past);
    expect(view.bodies.findIndex(body => body.kind === "EARTH")).toBeLessThan(view.behindSun);
    expect(skyFrom(SOL_SKY, faraday).behindSun).toBe(0);
    for (const body of view.bodies)
      expect(dot(body.toSun, normalize(sub(SOL.sun.position, add(past, body.center))))).toBeCloseTo(1, 9);
  });
});
