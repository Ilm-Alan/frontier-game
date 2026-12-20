import { expect, test } from "bun:test";
import { finiteRange, readCharacterUi, writeCharacterUi } from "../../src/client/character-ui-memory";
import { FollowCamera } from "../../src/client/scenes/follow-camera";
import { CAMERA } from "../../src/shared/rules";
import { withStorage } from "../harness/storage";

test("character UI storage validates untrusted scalars alone and cannot cross character keys", () => withStorage((values) => {
  const valid = (value: unknown): value is number => finiteRange(value, 1, 8);
  writeCharacterUi("account-a/character:1", "star-map-zoom", 4);
  expect(readCharacterUi("account-a/character:1", "star-map-zoom", valid, 1)).toBe(4);
  expect(readCharacterUi("account-a/character:2", "star-map-zoom", valid, 1)).toBe(1);
  expect(readCharacterUi(null, "star-map-zoom", valid, 1)).toBe(1);
  const key = [...values.keys()][0]!;
  writeCharacterUi("account-a/character:1", "camera-zoom", 6);
  for (const corrupt of ["bad json", "null", "{}", "[]", '"4"', "0", "9", "1e999"]) {
    values.set(key, corrupt);
    expect(readCharacterUi("account-a/character:1", "star-map-zoom", valid, 1)).toBe(1);
    // A sibling choice is its own record and stays.
    expect(readCharacterUi("account-a/character:1", "camera-zoom", valid, 1)).toBe(6);
  }
}));

test("ground camera restores only zoom/pitch, persists outside frames, and isolates character switches", () => withStorage((_values, writes) => {
  const camera = new FollowCamera();
  camera.setCharacter("captain-a");
  camera.place(0.4);
  camera.zoomBy(1);
  camera.look(0.6, 5, true);
  const writesBeforeFrames = writes.length;
  camera.steer({ dt: 1 / 60, turn: 0, buttons: 2 });
  camera.steer({ dt: 1 / 60, turn: 0, buttons: 0 });
  expect(writes.length).toBe(writesBeforeFrames);
  const zoom = camera.zoom, pitch = camera.pitch;
  camera.flushPreferences();
  const reloaded = new FollowCamera();
  reloaded.setCharacter("captain-a");
  reloaded.place(1.2);
  expect(reloaded.zoom).toBe(zoom);
  expect(reloaded.pitch).toBe(pitch);
  expect(reloaded.facing).toBe(1.2);
  expect(reloaded.yaw).toBe(1.2 - Math.PI);
  reloaded.setCharacter("captain-b");
  expect(reloaded.zoom).toBe(CAMERA.boom);
  expect(reloaded.pitch).toBe(CAMERA.pitchDegrees);
  reloaded.setCharacter("captain-a");
  expect(reloaded.zoom).toBe(zoom);
  expect(reloaded.pitch).toBe(pitch);
}));

test("unavailable localStorage never prevents camera input or restore", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("blocked"); } });
  try {
    const camera = new FollowCamera();
    camera.setCharacter("captain");
    camera.zoomBy(1);
    camera.look(0, 3, false);
    camera.steer({ dt: 1 / 60, turn: 0, buttons: 0 });
    camera.flushPreferences();
    expect(camera.zoom).toBe(Math.min(CAMERA.maxBoom, CAMERA.boom + 1));
    expect(camera.pitch).toBe(Math.min(CAMERA.maxPitchDegrees, CAMERA.pitchDegrees + 3));
    camera.setCharacter(null);
    expect(camera.zoom).toBe(CAMERA.boom);
    expect(camera.pitch).toBe(CAMERA.pitchDegrees);
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
