// Standing casters are a complete sun-swept union; receiver footprint, not hardware size, sets live resolution.
import { describe, expect, test } from "bun:test";
import type { StandingShadow } from "../../src/engine/lighting";
import type { SceneWorld } from "../../src/engine/scene";
import { mat4, type Vec3 } from "../../src/engine/math";
import { SUN_CASCADES, SUN_COVERAGE, sunCoverage, SunShadows, type Fit } from "../../src/engine/shadows";
import { SpaceFrame, type SystemSky, type Vec3d } from "../../src/engine/space";
import type { GpuWorld, Instance, InstanceOptions, MeshHandle } from "../../src/engine/world";

const SKY: SystemSky = { sun: { position: [0, 1e15, 0], radius: 1 }, bodies: [] };

function frame() {
  const world = {
    addInstance(mesh: MeshHandle, at: Float32Array, options: InstanceOptions = {}): Instance {
      return {
        index: 0, mesh, world: new Float32Array(at), tint: new Float32Array(12), paint: new Float32Array(3), glow: new Float32Array(3),
        visible: true, cover: 1, castsShadow: options.castsShadow ?? true, dynamic: true, standing: options.standing === true, baked: false,
      };
    },
    removeInstance() {}, touch() {}, shiftPrevious() {}, setVisible(instance: Instance, on: boolean) { instance.visible = on; },
  } as unknown as SceneWorld;
  return new SpaceFrame(world, () => {});
}

/** A box `half` metres each way about its middle. */
const box = (half: number) => ({ boundsMin: [-half, -half, -half], boundsMax: [half, half, half], source: {} }) as unknown as MeshHandle;
const at = (position: Vec3d) => ({ position, rotation: [0, 0, 0, 1] as const });

/** Exercise the actual fitting path without GPU resources; record only submitted view subsets. */
function shadowRig() {
  const cascades: number[] = [];
  const shadows = Object.create(SunShadows.prototype) as SunShadows;
  Object.assign(shadows, {
    staticFit: { matrix: new Float32Array(16), texel: 1, depthRange: 1 },
    strength: 1, staticVersion: -1, staticSun: [0, 0, 0], inSpace: false, standingVersion: -1,
    movingMap: { width: 1024 },
    cascadeMap: { width: 1024 },
    staticView: { write() {} },
    movingView: { write() {} },
    movingFit: { matrix: new Float32Array(16), texel: 1, depthRange: 1 },
    nextFit: { matrix: new Float32Array(16), texel: 1, depthRange: 1 },
    cascadeFits: Array.from({ length: SUN_CASCADES.layers }, () => ({ matrix: new Float32Array(16), texel: 1, depthRange: 1 })),
    cascadeViews: Array.from({ length: SUN_CASCADES.layers }, () => ({ write(_queue: GPUQueue, options: { subset: number }) { cascades.push(options.subset); } })),
  });
  const world = {
    staticVersion: 0, refCount: 0, refTriangles: new Uint32Array(32),
    staticMin: [-10, -10, -10], staticMax: [10, 10, 10],
  } as unknown as GpuWorld;
  const fit = (selection: StandingShadow | null | undefined, focusRadius?: number, toSun: Vec3 = [0, 1, 0], center: Vec3 = [0, 0, 0]) =>
    shadows.fit({} as GPUQueue, world, toSun, center, sunCoverage(focusRadius), new Float32Array(24), selection);
  return { shadows, cascades, fit };
}

function contains(fit: Fit, point: Vec3): boolean {
  const clip = mat4.transformPoint(fit.matrix, point);
  return Math.abs(clip[0]) <= 1 && Math.abs(clip[1]) <= 1 && clip[2] >= 0 && clip[2] <= 1;
}

describe("standing receiver shadows", () => {

  test("hidden and non-shadow-casting structures do not enter the union", () => {
    const space = frame();
    space.place(box(50), at([0, 0, 0]), { standing: true }).instance.visible = false;
    space.place(box(50), at([100, 0, 0]), { standing: true, castsShadow: false });
    expect(space.lighting(SKY, [0, 0, 0], 13).standing).toBeNull();
    expect(frame().lighting(SKY, [0, 0, 0], 13).standing).toBeNull();
  });

  test("moving coverage never clips geometric standing casters or their receiver footprint", () => {
    const space = frame(), { shadows, fit } = shadowRig();
    space.place(box(20), at([0, 100_000, 0]), { standing: true });
    const standing = space.lighting(SKY, [0, 0, 0], 13).standing!;
    fit(standing, 3);
    const staticFit = shadows.staticFit;
    expect(contains(staticFit, [0, 100_020, 0])).toBe(true);
    expect(contains(staticFit, [500, 0, 0])).toBe(true);
    expect(fit(standing, 30)).toBe(false);
    expect(shadows.staticFit).toBe(staticFit);
  });

  test("the ground's coverage is fixed metres and open space's follows the focus ship", () => {
    expect(sunCoverage(undefined)).toEqual([...SUN_COVERAGE.ground]);
    const small = sunCoverage(13), large = sunCoverage(21);
    expect(small[0]).toBeGreaterThan(13);
    expect(large[0]).toBeGreaterThan(21);
    for (let layer = 1; layer < small.length; layer++) expect(small[layer]).toBeGreaterThan(small[layer - 1]!);
    expect(large.map((half, layer) => half / small[layer]!)).toEqual(Array(small.length).fill(21 / 13));
  });

  test("every cascade draws each frame, in rooms as in space", () => {
    const { cascades, fit } = shadowRig();
    fit(undefined);
    expect(cascades).toEqual(Array(SUN_CASCADES.layers).fill(6));
    fit(null, 13);
    expect(cascades).toEqual(Array(2 * SUN_CASCADES.layers).fill(6));
  });

  test("the ground's maps reach 100 m from the focus across and along the sun; space's near map holds the whole hull", () => {
    const { shadows, fit } = shadowRig();
    fit(undefined, undefined, [0.6, 0.8, 0]);
    const last = shadows.cascadeFits[SUN_CASCADES.layers - 1]!;
    for (const point of [[100, 0, 0], [-100, 0, 0], [0, 0, 100], [0, 0, -100], [0, 100, 0], [60, 60, 0]] as Vec3[]) expect(contains(last, point)).toBe(true);
    expect(contains(shadows.cascadeFits[0]!, [30, 0, 0])).toBe(true);
    expect(contains(shadows.movingFit, [19, 0, 0])).toBe(true);
    fit(null, 21);
    for (const point of [[21, 0, 0], [0, 21, 0], [0, 0, 21], [-15, -15, 0], [0, 12, -17]] as Vec3[]) expect(contains(shadows.movingFit, point)).toBe(true);
  });

});
