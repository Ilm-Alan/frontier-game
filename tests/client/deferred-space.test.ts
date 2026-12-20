import { expect, test } from "bun:test";
import { SkyAssets } from "../../src/engine/sky-assets";
import type { Priority } from "../../src/engine/assets";
import { EARTH_MAPS } from "../../src/shared/earth-light";
import { SKY_FIELDS } from "../../src/shared/sky-data";

/** The directly stored maps staged coarse first, then full, in the sky's order: the rock bodies', Earth's and the sky's fields. */
const MEASURED = ["rock-surfaces", ...EARTH_MAPS, SKY_FIELDS.name];

type MapLoad = (name: string, slot: number, priority: Priority) => Promise<void>;

/** Sky assets of maps alone: the faint catalogue's buffer load (`loadFaint`) is not what most of these tests stage. */
function earthAssets(load: MapLoad, loadFaint: () => Promise<void> = () => Promise.resolve()): SkyAssets {
  return Object.assign(Object.create(SkyAssets.prototype), {
    bodyMaps: true, loading: Promise.resolve(), refineLoading: null, refiningEarth: false, load, loadFaint,
  }) as SkyAssets;
}

test("a failed full map keeps refining until every other map finishes and never poisons default readiness", async () => {
  const loads = new Map<string, { promise: Promise<void>; resolve(value?: void): void; reject(reason?: unknown): void }>();
  const assets = earthAssets(name => {
    const load = Promise.withResolvers<void>();
    loads.set(name, load);
    return load.promise;
  });
  const refinement = assets.ready("refine");
  const outcome = refinement.then(() => null, (error: unknown) => error);
  await Promise.resolve();
  expect([...loads.keys()]).toEqual(MEASURED);
  const failure = new Error("Earth map download failed");
  loads.get(MEASURED[0]!)!.reject(failure);
  await Promise.resolve();
  expect(assets.refining).toBe(true);
  await assets.ready();
  for (const name of MEASURED.slice(1)) loads.get(name)!.resolve();
  expect(await outcome).toBe(failure);
  expect(assets.refining).toBe(false);
  expect(assets.ready("refine")).toBe(refinement);
  await assets.ready();
});

test("failed Earth uploads leave the currently bound coarse texture intact", async () => {
  const failure = new Error("upload failed");
  let destroyed = false, rebound = false;
  const old = { destroy() { destroyed = true; } } as GPUTexture;
  const maps = [old];
  const assets = Object.assign(Object.create(SkyAssets.prototype), {
    maps, users: [() => { rebound = true; }],
    loadBlocks: async () => { throw failure; },
  }) as SkyAssets;
  const internals = assets as unknown as { load: MapLoad };
  const outcome = await internals.load("earth-night", 0, "next").then(() => null, (error: unknown) => error);
  expect(outcome).toBe(failure);
  expect(maps[0]).toBe(old);
  expect(destroyed).toBe(false);
  expect(rebound).toBe(false);
});
