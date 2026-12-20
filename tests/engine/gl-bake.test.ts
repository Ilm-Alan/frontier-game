import { expect, test } from "bun:test";
import { glBakePageSpan } from "../../src/engine-gl/bake";
import {
  checkSunTiles, LIGHT_WORDS, packedLayout, readBakePatch, SUN_SIDE, SUN_TILE_BYTES, SUN_TILE_WORDS, SUN_TILES_MAX, writeBakePatch,
} from "../../src/engine/bake-format";

function patch(runs: { at: number; data: Uint32Array }[]) {
  return readBakePatch(writeBakePatch(runs).buffer, "gl-bake-patch-fixture");
}

test("sun tiles past a page and a layer address losslessly, up to the last tile the lightmap target names", () => {
  const light = { width: 4096, height: 2184 }, tiles = SUN_TILES_MAX;
  const { width, height, layers, sunAt, words } = packedLayout(light, tiles, LIGHT_WORDS, 8192, 0);
  expect(layers).toBeGreaterThan(1);
  expect(width).toBeLessThanOrEqual(8192);
  expect(height).toBeLessThanOrEqual(8192);
  expect(words).toBe(sunAt + tiles * SUN_TILE_WORDS);
  expect(width * height * layers).toBeGreaterThanOrEqual(words);
  expect(width * height * layers - words).toBeLessThan(width * layers);
  // A tile's texel (x, y) as the shaders find it: its byte in the tiles, its word in the stream, that word's place in a page.
  const where = (tile: number, x: number, y: number) => {
    const byte = tile * SUN_TILE_BYTES + y * SUN_SIDE + x, at = sunAt + (byte >> 2), page = width * height, inside = at % page;
    return { at, layer: Math.floor(at / page), x: inside % width, y: Math.floor(inside / width) };
  };
  const last = where(tiles - 1, SUN_SIDE - 1, SUN_SIDE - 1);
  expect(last.at).toBe(words - 1);
  expect(last.layer).toBe(layers - 1);
  expect(last.y).toBeLessThan(height);
  // The tile the first layer ends inside: its words leave one layer for the next, each uploaded where it is read.
  const split = Math.floor((width * height - sunAt) / SUN_TILE_WORDS);
  const first = where(split, 0, 0), end = where(split, SUN_SIDE - 1, SUN_SIDE - 1);
  expect(first.layer).toBe(0);
  expect(end.layer).toBe(1);
  for (let word = 0, left = SUN_TILE_WORDS; left > 0; ) {
    const [x, y, layer, w, h] = glBakePageSpan(first.at + word, left, width, height);
    expect(layer).toBe(where(split, ((word * 4) % SUN_SIDE), Math.floor((word * 4) / SUN_SIDE)).layer);
    expect(x + w).toBeLessThanOrEqual(width);
    expect(y + h).toBeLessThanOrEqual(height);
    word += w * h;
    left -= w * h;
  }
  const at = width * height - 2;
  expect(glBakePageSpan(at, 5, width, height)).toEqual([width - 2, height - 1, 0, 2, 1]);
  expect(glBakePageSpan(at + 2, 3, width, height)).toEqual([0, 0, 1, 3, 1]);
  expect(() => checkSunTiles(SUN_TILES_MAX + 1, "fixture")).toThrow("sun tiles overflow");
});

test("sparse patch jobs preserve all four light words and source offsets across rows and layers", () => {
  const records = Uint32Array.from({ length: 20 }, (_, i) => 0x12340000 + i);
  const source = patch([{ at: 3, data: new Uint32Array([77]) }, { at: 29, data: records }, { at: 80, data: new Uint32Array([0xdeadbeef]) }]);
  const { words } = source, uploaded = new Map<number, number>(), width = 8, height = 4;
  for (let i = 0; i < words[0]!; i++) {
    const job = 4 + i * 4, at = words[job]!, count = words[job + 1]!, start = words[job + 2]!;
    let copied = 0;
    while (copied < count) {
      const [x, y, layer, w, h] = glBakePageSpan(at + copied, count - copied, width, height);
      expect(x + w).toBeLessThanOrEqual(width);
      expect(y + h).toBeLessThanOrEqual(height);
      const target = layer * width * height + y * width + x;
      for (let n = 0; n < w * h; n++) uploaded.set(target + n, words[start + copied + n]!);
      copied += w * h;
    }
  }
  expect(uploaded.size).toBe(22);
  expect(uploaded.get(3)).toBe(77);
  expect(uploaded.has(28)).toBe(false);
  expect(Array.from({ length: 20 }, (_, i) => uploaded.get(29 + i))).toEqual([...records]);
  expect(uploaded.get(80)).toBe(0xdeadbeef);
  expect(uploaded.has(81)).toBe(false);
});

