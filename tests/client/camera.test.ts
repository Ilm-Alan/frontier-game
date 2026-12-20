import { describe, expect, test } from "bun:test";
import { sweptCamera } from "../../src/shared/boom-eye";
import { fieldOfView, gameplayCamera, restingBoom, TALLEST_FOV_DEGREES, WIDEST_FOV_DEGREES, type CameraBound, type CameraPose, type CameraSpace } from "../../src/shared/camera";
import { CONTENT } from "../../src/shared/content";
import { attachmentOptions, defaultStyle, interiorBlockers, starterInterior, stylePlacements, type ShipInterior } from "../../src/shared/interior";
import { cabinWalkable } from "../../src/shared/cabin-walk";
import { CABIN_DOOR_HEIGHT } from "../../src/shared/room-kit";
import { cabinCameraSpace, cabinOf, cabinRoamPoints } from "../../src/shared/space";
import { CAMERA } from "../../src/shared/rules";
import type { Vec3 } from "../../src/shared/protocol";
import type { Box } from "../../src/shared/ground";
import { cameraGeometry } from "../camera-geometry";

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};

/** One home for each helm design: the helm at the origin in its default style with up to six rooms joined to it, as a captain could build. */
function homes() {
  return Object.values(CONTENT.rooms).filter(design => design.role === "HELM").map(helm => {
    let interior: ShipInterior = { ...starterInterior(), rooms: [{ design: helm.id, placement: { position: [0, 0], rotation: 0 } }], placements: stylePlacements(helm.id, defaultStyle(helm.id)) };
    for (const design of Object.values(CONTENT.rooms).filter(design => design.role === "ROOM")) {
      if (interior.rooms.length > 6) break;
      const joined = ([0, 1, 2, 3] as const).flatMap(turn => attachmentOptions(interior, design.id, turn)).map(option => ({
        ...interior, rooms: [...interior.rooms, { design: design.id, placement: option.placement }],
      })).find(candidate => interiorBlockers(candidate, { capacity: 99 }).length === 0);
      if (joined) interior = joined;
    }
    return { id: helm.id, cabin: cabinOf(interior) };
  });
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Where a world point lands on a pinhole view of the pose: x and y as fractions of the screen from the top left. */
function screen(pose: CameraPose, aspect: number, point: Vec3) {
  const forward = unit(sub(pose.target, pose.eye));
  const right = unit(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const offset = sub(point, pose.eye);
  const depth = dot(offset, forward);
  const halfHeight = Math.tan((pose.fovY * Math.PI) / 360);
  return {
    x: (1 + dot(offset, right) / (depth * halfHeight * aspect)) / 2,
    y: (1 - dot(offset, up) / (depth * halfHeight)) / 2,
  };
}

describe("gameplay camera", () => {
  const aspects = [16 / 9, 4 / 3, 16 / 10, 21 / 9];
  const player: Vec3 = [-4.5, 0.3, 12.25];
  /** A walked room round the player, its floor under the feet: the world the eye stays in. */
  const ROOM = { bounds: [{ lo: [-60, 0.3, -60], hi: [60, 40, 60], chamfer: 0 }] } satisfies CameraSpace;

  test("orbits the face from straight down to straight up without flipping, the floor pulling the eye in along its line", () => {

    const yaw = 2.1, forward = [Math.sin(yaw), Math.cos(yaw)] as const, face: Vec3 = [player[0], player[1] + CAMERA.pivotHeight, player[2]];
    for (const aspect of aspects)
      for (let pitch = CAMERA.minPitchDegrees; pitch <= CAMERA.maxPitchDegrees; pitch += 2) {
        const free = gameplayCamera(player, yaw, pitch, CAMERA.boom, aspect);
        const pose = sweptCamera(player, yaw, pitch, CAMERA.boom, aspect, ROOM);
        const view = pose.target.map((t, k) => t - pose.eye[k]!);
        expect(Math.asin(view[1]!) * 180 / Math.PI).toBeCloseTo(pitch, 6);
        // The view keeps the heading: never turned round past the pole.
        expect(view[0]! * forward[0] + view[2]! * forward[1]).toBeGreaterThan(0);
        // The eye stays behind (or over, or under) the pivot, and above the floor the feet stand on.
        expect((pose.eye[0] - player[0]) * forward[0] + (pose.eye[2] - player[2]) * forward[1]).toBeLessThanOrEqual(1e-9);
        expect(pose.eye[1]).toBeGreaterThanOrEqual(player[1]);
        // On the free boom's own line, only nearer: the floor never lifts or turns it.
        const out = unit(sub(pose.eye, face)), freeOut = unit(sub(free.eye, face));
        for (const axis of [0, 1, 2]) expect(out[axis]!).toBeCloseTo(freeOut[axis]!, 9);
        expect(pose.reach).toBeLessThanOrEqual(CAMERA.boom);
        // The face holds its place on screen all the way round, short of the poles where only the view tilts on.
        if (Math.abs(pose.elevation) < CAMERA.elevation.max) {
          const onScreen = screen(pose, aspect, face);
          expect(onScreen.y).toBeCloseTo(CAMERA.pivotScreenY, 6);
          expect(onScreen.x).toBeCloseTo(0.5, 6);
        }
      }
    // Looking straight up, the eye is under the face, pulled in to the floor; straight down, over the head.
    const up = sweptCamera(player, yaw, CAMERA.maxPitchDegrees, CAMERA.boom, 16 / 9, ROOM);
    expect(up.elevation).toBeLessThan(-80);
    expect(up.eye[1]).toBeLessThan(player[1] + 0.5);
    expect(Math.hypot(up.eye[0] - player[0], up.eye[2] - player[2])).toBeLessThan(0.3);
    const down = sweptCamera(player, yaw, CAMERA.minPitchDegrees, CAMERA.boom, 16 / 9, ROOM);
    expect(down.eye[1]).toBeGreaterThan(face[1] + CAMERA.boom - 0.01);
  });

  test("an outer wall at the player's back pulls the eye in only to the room's side of it: the view never turns, tilts or climbs", () => {
    const at: Vec3 = [0, 0, 0], yaw = 0, aspect = 16 / 9;
    const free = gameplayCamera(at, yaw, CAMERA.pitchDegrees, CAMERA.boom, aspect);
    const rest = restingBoom(CAMERA.pitchDegrees, CAMERA.boom, aspect);
    for (const behind of [0.5, 1.5, 3]) {
      // A wall `behind` metres behind the player, floor to a 6 m roof, the room ending at it; a door beside out of the
      // room (to nowhere the eye may stand) changes nothing.
      const wall = (id: string, from: number, to: number): Box => ({ id, kind: "WALL", center: [(from + to) / 2, 3, -behind - 0.25], size: [to - from, 6, 0.5] });
      const roof: Box = { id: "test-roof", kind: "CEILING", center: [0, 6.25, 0], size: [40, 0.5, 40] };
      const room: CameraBound = { lo: [-20, 0, -behind], hi: [20, 6, 20], chamfer: 0 };
      for (const boxes of [[wall("test-whole", -20, 20), roof], [wall("test-left", -20, 1.5), wall("test-right", 5.5, 20), roof]]) {
        const swept = sweptCamera(at, yaw, CAMERA.pitchDegrees, CAMERA.boom, aspect, { ...cameraGeometry(boxes), bounds: [room] });
        expect(swept.reach).toBeLessThan(rest.reach);
        expect(swept.elevation).toBe(rest.elevation);
        expect(swept.eye[2]).toBeGreaterThanOrEqual(-behind);
        // No extra clearance sphere: stop with the eye's centre on the room's side.
        if (swept.reach > 0.2) expect(swept.eye[2]).toBeLessThan(-behind + 0.02);
        // The same look, from nearer: its direction unchanged, the face where it was on screen.
        const look = unit(sub(swept.target, swept.eye)), freeLook = unit(sub(free.target, free.eye));
        for (const axis of [0, 1, 2]) expect(look[axis]!).toBeCloseTo(freeLook[axis]!, 9);
        const onScreen = screen(swept, aspect, [0, CAMERA.pivotHeight, 0]);
        expect(onScreen.y).toBeCloseTo(CAMERA.pivotScreenY, 6);
        expect(onScreen.x).toBeCloseTo(0.5, 6);
      }
    }
  });

  test("aboard, the follow camera's eye stays inside the home in every room, whichever way the player faces", () => {
    const aspect = 16 / 9, failures: string[] = [];
    for (const { id: hull, cabin } of homes()) {
      const camera = cabinCameraSpace(cabin), points = cabinRoamPoints(cabin);
      // Recall and the helm land walkers on clear deck.
      for (const p of [cabin.pad, cabin.helm]) expect(cabinWalkable(cabin, p[0], p[2]), `${hull} ${p}`).toBe(true);
      // The normal helm approach must not squeeze the camera onto the captain: the boom stands at least 2 m off.
      const helmView = sweptCamera([...cabin.helm], 0, CAMERA.pitchDegrees, CAMERA.boom, aspect, camera);
      expect(helmView.reach, `${hull} helm framing`).toBeGreaterThanOrEqual(2);
      for (const room of cabin.rooms) {
        const [x0, z0, x1, z1] = room.box, inside = points.filter(([x, z]) => x > x0 && x < x1 && z > z0 && z < z1);
        expect(inside.length).toBeGreaterThan(0);
        let longest = 0;
        for (const [x, z] of inside.filter((_, i) => i % 3 === 0))
          for (let k = 0; k < 8; k++) {
            const yaw = (k * Math.PI) / 4, view = sweptCamera([x, cabin.floor, z], yaw, CAMERA.pitchDegrees, CAMERA.boom, aspect, camera);
            const [ex, ey, ez] = view.eye;
            const under = cabin.rooms.some(({ box: [a0, b0, a1, b1], ceiling }) => ex > a0 && ex < a1 && ez > b0 && ez < b1 && ey < cabin.floor + ceiling)
              || cabin.doors.some(({ at: [dx, dz], width, normal }) => Math.abs(normal === "Z" ? ex - dx : ez - dz) < width / 2 && Math.abs(normal === "Z" ? ez - dz : ex - dx) < 0.5 && ey < cabin.floor + CABIN_DOOR_HEIGHT);
            if (!under) failures.push(`${hull} ${room.id} at ${x.toFixed(1)}, ${z.toFixed(1)} facing ${k * 45}°: eye ${view.eye.map(n => n.toFixed(2))}`);
            longest = Math.max(longest, view.reach);
          }
        // Somewhere in every room the boom stands well clear of the player.
        expect(longest, `${hull} ${room.id}`).toBeGreaterThan(1.5);
      }
    }
    expect(failures).toEqual([]);
  });

});

test("a view keeps its 16:9 height on wider screens up to the widest spread, and 16:9's width on narrower ones down to 4:3", () => {
  const across = (tall: number, aspect: number) => 2 * Math.atan(Math.tan(tall * Math.PI / 360) * aspect) * 180 / Math.PI;
  for (const tall of [CAMERA.verticalFovDegrees, 58]) {
    const wide = across(tall, 16 / 9);
    // Wider: the same height, more beside it, until the spread reaches its widest; then that width, cropping height.
    for (const aspect of [16 / 9, 2, 21 / 9, 32 / 9, 5]) {
      expect(across(fieldOfView(tall, aspect), aspect)).toBeLessThanOrEqual(WIDEST_FOV_DEGREES + 1e-9);
      if (across(tall, aspect) <= WIDEST_FOV_DEGREES) expect(fieldOfView(tall, aspect)).toBeCloseTo(tall, 9);
    }
    // Narrower: 16:9's width down to 4:3.
    for (const aspect of [1.6, 1.5, 4 / 3]) expect(across(fieldOfView(tall, aspect), aspect)).toBeCloseTo(wide, 9);
    // Narrower still (a phone upright), the lens opens: taller than 4:3's and wider than holding that height would
    // leave it, the width lost shared evenly between the two, and never past the tallest.
    const square = fieldOfView(tall, 4 / 3), half = (degrees: number) => Math.tan(degrees * Math.PI / 360);
    for (const aspect of [1, 9 / 16, 0.46, 0.3]) {
      const lens = fieldOfView(tall, aspect);
      expect(lens).toBeGreaterThan(square);
      expect(lens).toBeLessThanOrEqual(TALLEST_FOV_DEGREES + 1e-9);
      expect(across(lens, aspect)).toBeGreaterThan(across(square, aspect));
      expect(across(lens, aspect)).toBeLessThan(wide);
      if (lens < TALLEST_FOV_DEGREES - 1e-6) expect(half(lens) / half(square)).toBeCloseTo(half(across(square, 4 / 3)) / half(across(lens, aspect)), 9);
    }
  }
});
