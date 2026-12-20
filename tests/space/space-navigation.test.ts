import { expect, test } from "bun:test";
import { add, axisAngle, cross, dot, forwardOf, lookRotation, multiply, normalize, scale, type Vec3 } from "../../src/shared/flight";
import { ECLIPTIC_POLE, equatorial } from "../../src/shared/sol-frame";
import { heightDirection, SPACE_EAST, SPACE_NORTH, SPACE_UP, spaceAttitude, spaceHeight } from "../../src/shared/space-navigation";

const headingDirection = (heading: number, pitch = 0): Vec3 => {
  const yaw = heading * Math.PI / 180, elevation = pitch * Math.PI / 180;
  return add(add(scale(SPACE_NORTH, Math.cos(yaw) * Math.cos(elevation)), scale(SPACE_EAST, Math.sin(yaw) * Math.cos(elevation))), scale(SPACE_UP, Math.sin(elevation)));
};

test("compass axes agree with the astronomical sky and the north-up map's handedness", () => {
  expect(dot(SPACE_UP, ECLIPTIC_POLE)).toBeCloseTo(1, 12);
  expect(dot(SPACE_NORTH, equatorial([1, 0, 0]))).toBeCloseTo(1, 12);
  expect(dot(cross(SPACE_EAST, SPACE_NORTH), SPACE_UP)).toBeCloseTo(1, 12);
  for (const [heading, direction] of [[0, SPACE_NORTH], [90, SPACE_EAST], [180, scale(SPACE_NORTH, -1)], [270, scale(SPACE_EAST, -1)]] as const) {
    expect(spaceAttitude(direction).heading).toBeCloseTo(heading, 10);
    expect(spaceAttitude(direction).pitch).toBeCloseTo(0, 10);
  }
});

test("heading wraps continuously and pitch does not depend on direction length or ship roll", () => {
  for (const heading of [0.01, 12.3456, 90, 180, 270, 359.99]) for (const pitch of [-89, -45, 0, 45, 89]) {
    const direction = headingDirection(heading, pitch);
    for (const length of [0.001, 1, 1e9]) {
      const attitude = spaceAttitude(scale(direction, length));
      expect(attitude.heading).toBeCloseTo(heading, 8);
      expect(attitude.pitch).toBeCloseTo(pitch, 8);
    }
    const pose = lookRotation(direction, SPACE_UP);
    for (const roll of [-2, -1, 0, 1, 2]) {
      const rolled = multiply(pose, axisAngle([0, 0, 1], roll));
      const attitude = spaceAttitude(forwardOf(rolled));
      expect(attitude.heading).toBeCloseTo(heading, 8);
      expect(attitude.pitch).toBeCloseTo(pitch, 8);
    }
  }
});

test("vertical and coincident directions do not invent bearings, and recover without retained state", () => {
  const attitude = { heading: 90 as number | null, pitch: 0 };
  spaceAttitude(SPACE_UP, attitude);
  expect(attitude.heading).toBeNull();
  expect(attitude.pitch).toBeCloseTo(90, 10);
  spaceAttitude(scale(SPACE_UP, -1000), attitude);
  expect(attitude.heading).toBeNull();
  expect(attitude.pitch).toBeCloseTo(-90, 10);
  spaceAttitude([0, 0, 0], attitude);
  expect(attitude).toEqual({ heading: null, pitch: 0 });
  spaceAttitude(normalize(add(SPACE_UP, scale(SPACE_EAST, 1e-8))), attitude);
  expect(attitude.heading).toBeNull();
  const roundedPose = lookRotation(SPACE_UP, SPACE_NORTH).map(v => Math.round(v * 1e6) / 1e6);
  spaceAttitude(forwardOf(roundedPose), attitude);
  expect(attitude.heading).toBeNull();
  expect(attitude.pitch).toBeCloseTo(90, 3);
  spaceAttitude(headingDirection(123, 89.999), attitude);
  expect(attitude.heading).toBeCloseTo(123, 6);
  spaceAttitude(headingDirection(123, 89), attitude);
  expect(attitude.heading).toBeCloseTo(123, 8);
  expect(attitude.pitch).toBeCloseTo(89, 8);
});

test("height uses absolute up at any origin, ignoring horizontal separation", () => {
  for (const origin of [[0, 0, 0], [446754, 773429, 110534]] as Vec3[]) {
    const at = add(origin, add(scale(SPACE_UP, 1200), scale(SPACE_EAST, 5000)));
    expect(spaceHeight(at, origin)).toBeCloseTo(1200, 7);
    expect(spaceHeight(origin, at)).toBeCloseTo(-1200, 7);
    expect(heightDirection(spaceHeight(at, origin))).toBe(1);
    expect(heightDirection(spaceHeight(origin, at))).toBe(-1);
  }
  expect(heightDirection(0.99)).toBe(0);
  expect(heightDirection(-0.99)).toBe(0);
  expect(heightDirection(1)).toBe(1);
  expect(heightDirection(-1)).toBe(-1);
});
