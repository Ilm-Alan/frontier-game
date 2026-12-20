import { describe, expect, test } from "bun:test";
import { sweptCamera } from "../../src/shared/boom-eye";
import { gameplayCamera, PERSON_NEAR, type CameraSpace } from "../../src/shared/camera";
import type { Vec3 } from "../../src/shared/protocol";
import { terrainHeight, type Terrain } from "../../src/shared/terrain";
import { CAMERA } from "../../src/shared/rules";
import type { Box } from "../../src/shared/ground";
import { FollowCamera } from "../../src/client/scenes/follow-camera";
import { cameraGeometry } from "../camera-geometry";

const ASPECT = 16 / 9, ZOOM = 6, FEET: Vec3 = [0, 0, 0];
const wall = (id: string, center: Vec3, size: Vec3): Box => ({ id, kind: "WALL", center, size });
const frame = (geometry: CameraSpace) => sweptCamera(FEET, 0, 0, ZOOM, ASPECT, geometry);

describe("rendered-surface camera obstruction", () => {
  test.each([
    ["a desk below the view", wall("desk", [0, 0.8, -3], [4, 1.6, 1])],
    ["a rail below the view", wall("rail", [0, 1.75, -3], [5, 0.15, 0.2])],
    ["an off-centre frame", wall("edge", [0.3, 3, -5.9], [0.5, 6, 0.4])],
  ] as const)("keeps the requested zoom with %s", (_name, obstacle) => {
    expect(frame(cameraGeometry([obstacle])).eye).toEqual(gameplayCamera(FEET, 0, 0, ZOOM, ASPECT).eye);
  });

  test("the eye cannot pass through a solid even when its central sightline clears the top", () => {
    const free = gameplayCamera(FEET, 0, 0, ZOOM, ASPECT);
    const body = wall("boom-crossing", [0, (free.eye[1] + CAMERA.pivotHeight) / 2, free.eye[2] / 2], [0.02, 0.02, 0.02]);
    expect(frame(cameraGeometry([body])).reach).toBeLessThan(ZOOM / 2);
  });

  test.each([0, -0.009, 0.02])("a surface at eye offset %s is not ignored before the near plane", offset => {
    const free = gameplayCamera(FEET, 0, 0, ZOOM, ASPECT);
    const obstacle = wall("eye-solid", [0, free.eye[1], free.eye[2] + offset], [0.2, 0.2, 0.02]);
    const view = frame(cameraGeometry([obstacle]));
    expect(view.reach).toBeLessThan(ZOOM);
    expect(view.eye[2]).toBeGreaterThan(obstacle.center[2] + obstacle.size[2] / 2);
  });

  test("objects beyond the player's depth never retract the camera", () => {
    expect(frame(cameraGeometry([wall("ahead", [0, 3, 2], [10, 6, 0.2])])).reach).toBe(ZOOM);
  });

  test.each([25, 40, 60])("floor clearance is normal to the floor at pitch %s", pitch => {
    const geometry: CameraSpace = { bounds: [{ lo: [-100, 0, -100], hi: [100, 100, 100], chamfer: 0 }] };
    const view = sweptCamera(FEET, 0, pitch, ZOOM, ASPECT, geometry);
    expect(view.eye[1]).toBeGreaterThanOrEqual(PERSON_NEAR);
    expect(view.eye).toEqual(gameplayCamera(FEET, 0, pitch, view.reach, ASPECT).eye);
  });

  test.each([-30, 0, 60])("recoil cannot displace a safe eye through a wall, floor or ceiling at pitch %s", pitch => {
    const camera = new FollowCamera();
    camera.place(0); camera.pitch = pitch; camera.zoom = ZOOM;
    const geometry: CameraSpace = { ...cameraGeometry([wall("wall", [0, 2, -2.1], [20, 4, 0.2])]),
      bounds: [{ lo: [-20, 0, -2], hi: [20, 4, 20], chamfer: 0 }] };
    for (const kick of [0, 0.02, 0.08, 0.1, 0]) {
      const view = camera.frame(FEET, { ...geometry, aspect: ASPECT, kick }, 1 / 60);
      expect(view.eye[1]).toBeGreaterThanOrEqual(PERSON_NEAR);
      expect(4 - view.eye[1]).toBeGreaterThanOrEqual(PERSON_NEAR);
      expect(view.eye[2]).toBeGreaterThan(-2);
      expect(view.eye).toEqual(gameplayCamera(FEET, 0, pitch, camera.reach, ASPECT).eye);
      expect(camera.yaw).toBe(-Math.PI);
      expect(camera.pitch).toBe(pitch);
      expect(camera.zoom).toBe(ZOOM);
    }
  });
});

describe("the eye over open ground", () => {
  /** Flat ground with a bank of 63° rising behind the player (toward −z) from a metre off. */
  const heights = new Float32Array(41 * 41);
  for (let row = 0; row < 41; row++) for (let column = 0; column < 41; column++) heights[row * 41 + column] = Math.max(0, (-1 - (row - 20)) * 2);
  const ground: Terrain = { x0: -20, z0: -20, cell: 1, width: 41, depth: 41, heights };
  const space: CameraSpace = { bounds: [], ground };
  const over = (eye: Readonly<Vec3>) => eye[1] - terrainHeight(ground, eye[0], eye[2]);

  test.each([0, 20, 45])("a boom that would sink into a bank draws in until the eye stands clear of it, at pitch %s", pitch => {
    const free = gameplayCamera(FEET, 0, pitch, ZOOM, ASPECT);
    expect(over(free.eye)).toBeLessThan(0);
    const view = sweptCamera(FEET, 0, pitch, ZOOM, ASPECT, space);
    expect(view.reach).toBeLessThan(ZOOM);
    // Clear of the ground under it and of the bank beside it, by more than the near plane reaches.
    expect(over(view.eye)).toBeGreaterThanOrEqual(0.2);
    expect(over([view.eye[0], view.eye[1], view.eye[2] - 0.2])).toBeGreaterThanOrEqual(0.2 - 1e-9);
    // Drawn in no farther than the bank asks: the captain is still seen from behind, not from inside the helmet.
    expect(view.reach).toBeGreaterThan(0.5);
    expect(view.eye).toEqual(gameplayCamera(FEET, 0, pitch, view.reach, ASPECT).eye);
  });

  test("looking up from flat ground, the eye stays over it", () => {
    const view = sweptCamera([8, 0, 8], 0, 60, ZOOM, ASPECT, space);
    expect(view.eye[1]).toBeGreaterThanOrEqual(0.2);
  });

  test("with the ground far below the boom, the zoom asked for is kept", () => {
    expect(sweptCamera([8, 0, 8], 0, 0, ZOOM, ASPECT, space).reach).toBe(ZOOM);
  });
});
