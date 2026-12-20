import { expect, test } from "bun:test";
import { Renderer } from "../../src/engine/renderer";
import type { Camera } from "../../src/engine/lighting";

const camera: Camera = { eye: [0, 1, 0], target: [0, 1, 1], fovY: 1, near: 0.05 };

function gpuEnvironment() {
  const layers: boolean[] = [], localForward = { clear() {} }, spaceForward = { clear() {} };
  const exterior = Object.assign(Object.create(Renderer.prototype), {
    inFlight: 0, finish: { aa: "taa" }, enabled: {}, frameForward: spaceForward,
    targets: {}, exteriorExposure: .85,
  });
  const renderer = Object.assign(Object.create(Renderer.prototype), {
    exterior, inFlight: 0, frameForward: localForward, finish: { aa: "taa" }, enabled: {},
    resolved: { frames: 9 }, space: { instances: new Set() },
    world: { renderLayer(_instances: unknown, exterior: boolean) { layers.push(exterior); } },
    cabinPlaced: true, cabin: { retained: true }, clock: () => 1000,
    gpu: { memory: { bytes: 0 } }, quality: { shadowDetail: "HIGH" },
  }) as Renderer;
  return { renderer, exterior, localForward, spaceForward, layers };
}

test("window submission isolates exterior effects and restores cabin ownership even on failure", () => {
  const stage = gpuEnvironment(), cabin = Reflect.get(stage.renderer, "cabin");
  expect(stage.renderer.renderExterior(() => {
    expect(Object.is(stage.renderer.forward, stage.spaceForward)).toBe(true);
    expect(Reflect.get(stage.renderer, "cabin")).toBe(cabin);
    expect(Reflect.get(stage.exterior, "rawFrame")).toBe(true);
  }, camera)).toBe(true);
  expect(Object.is(stage.renderer.forward, stage.localForward)).toBe(true);
  expect(stage.layers).toEqual([true, false]);
  expect(Reflect.get(stage.renderer, "windowFrame")).toBe(true);
  expect(() => stage.renderer.renderExterior(() => { throw new Error("submission failed"); }, camera)).toThrow("submission failed");
  expect(Object.is(stage.renderer.forward, stage.localForward)).toBe(true);
  expect(Reflect.get(stage.renderer, "cabin")).toBe(cabin);
  expect(Reflect.get(stage.renderer, "windowFrame")).toBe(false);
  expect(stage.layers).toEqual([true, false, true, false]);
});

