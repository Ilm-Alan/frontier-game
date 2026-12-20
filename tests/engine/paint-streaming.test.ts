import { expect, spyOn, test } from "bun:test";
import * as assets from "../../src/engine/assets";
import { Renderer } from "../../src/engine/renderer";

type TileState = {
  tiles: { a: GPUTexture; b: GPUTexture };
  tilesLoading: Promise<void>;
  loadTiles(coarse: boolean): Promise<void>;
};

function renderer(extra: object): Pick<Renderer, "texturesReady" | "refining"> & TileState {
  return Object.assign(Object.create(Renderer.prototype), {
    sky: { assets: { refining: false, ready: async () => {} } },
    fx: { ready: async () => {} }, cabinPlaced: false,
    gpu: { device: {} },
  }, extra);
}

test("coarse paint failure rejects refinement without requesting the originals", async () => {
  const failure = new Error("coarse failed"), coarse = Promise.withResolvers<void>();
  const loads: boolean[] = [];
  const r = renderer({ tilesLoading: coarse.promise, loadTiles: async (value: boolean) => { loads.push(value); } });
  const result = r.texturesReady("refine").catch(error => error);
  coarse.reject(failure);
  expect(await result).toBe(failure);
  expect(loads).toEqual([]);
  expect(r.refining).toBe(false);
});

test("failed full paint fetch leaves both coarse bindings resident and rejects readiness", async () => {
  const failure = new Error("full paint unavailable"), destroyed: string[] = [];
  const fetch = spyOn(assets, "fetchAsset").mockRejectedValue(failure);
  const old = {
    a: { destroy() { destroyed.push("a"); } } as GPUTexture,
    b: { destroy() { destroyed.push("b"); } } as GPUTexture,
  };
  const r = renderer({
    tiles: old, tilesLoading: Promise.resolve(), gpu: { device: {} },
    createTiles() { throw new Error("must not allocate before downloads complete"); },
    bindLighting() { throw new Error("must not rebind a failed replacement"); },
  });
  try {
    expect(await r.texturesReady("refine").catch(error => error)).toBe(failure);
    expect(r.tiles).toBe(old);
    expect(destroyed).toEqual([]);
    expect(r.refining).toBe(false);
  } finally {
    fetch.mockRestore();
  }
});
