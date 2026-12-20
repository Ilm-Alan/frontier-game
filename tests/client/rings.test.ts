import { expect, test } from "bun:test";
import { add, distance, dot, normalize, rotate, sub, type Vec3 } from "../../src/shared/flight";
import { beaconPose, ringAxes } from "../../src/client/space/ring-light";

test("a start beacon's real mast lens is the activation point its lamp is drawn on, its body out of the line", () => {
  for (const normal of [[0, 0, 1], [0, 1, 0], [0.4, -0.7, 0.2]] as Vec3[]) {
    const start = { position: [1234567, -456789, 2345678] as Vec3, normal: normalize(normal), radius: 0 };
    const { u, v } = ringAxes(start);
    expect(dot(u, start.normal)).toBeCloseTo(0, 12);
    expect(dot(v, start.normal)).toBeCloseTo(0, 12);
    expect(dot(u, v)).toBeCloseTo(0, 12);
    const pose = beaconPose(start);
    // The beacon model's mast lens sits at local y=3.8.
    expect(distance(add(pose.position, rotate(pose.rotation, [0, 3.8, 0])), start.position)).toBeLessThan(1e-8);
    expect(dot(sub(pose.position, start.position), start.normal)).toBeCloseTo(0, 8);
  }
});
