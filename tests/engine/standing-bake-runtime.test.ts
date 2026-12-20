import { expect, test } from "bun:test";
import { mat4, quat, type Vec3 } from "../../src/engine/math";
import type { StandingBake } from "../../src/engine/standing-bake";
import { StandingBakeFrames } from "../../src/engine/standing-bake-frame";

function field(): StandingBake {
  const matrix = mat4.create();
  matrix[0] = 0.01; matrix[5] = -0.02; matrix[10] = 0.005; matrix[14] = 0.5;
  return { json: { version: 1, width: 4, height: 4, structures: [{
    id: "station:fixture", pack: "fixture", roots: ["hull"], position: [2 ** 38 + 0.25, -(2 ** 30) + 0.5, 2 ** 35],
    rotation: quat.axisAngle([0, 1, 0], 0.61), scale: 3, rect: [0, 0, 4, 4], matrix: [...matrix], texel: 0.15, depthRange: 200,
  }] }, depth: new Uint16Array(16).fill(32768) };
}

test("standing field coordinates survive float64 origin changes, root rotation and scale", () => {
  const bake = field(), structure = bake.json.structures[0]!, frames = new StandingBakeFrames(bake);
  const point: Vec3 = [12.25, -4.5, 7.75], turned = quat.rotate(structure.rotation, point.map(x => x * structure.scale) as Vec3);
  const expected = mat4.transformPoint(new Float32Array(structure.matrix), point);
  const record = frames.records[1]!;
  for (const shift of [[0, 0, 0], [500, -230, 80], [-1400, 25, -520]] as const) {
    const origin: Vec3 = structure.position.map((p, axis) => p + shift[axis]!) as Vec3;
    frames.rebase(origin);
    // Subtract authoritative positions before float32 upload, as SpaceFrame does for rendered geometry.
    const renderPoint: Vec3 = turned.map((p, axis) => p - shift[axis]!) as Vec3;
    const clip = mat4.transformPoint(record, renderPoint);
    for (let axis = 0; axis < 3; axis++) expect(clip[axis]!).toBeCloseTo(expected[axis]!, 5);
    expect(frames.records[1]).toBe(record);
    expect([...record.slice(16, 20)]).toEqual(structure.rect);
  }
  expect(record[20]!).toBeCloseTo(0.45, 6);
  expect(record[21]).toBe(600);
  expect(frames.data[23]).toBe(1);
});

