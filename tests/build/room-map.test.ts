import { expect, test } from "bun:test";
import { roomMapLight } from "../../build/bake/room-map";
import { ROOM_MAP, ROOM_MAP_WORDS, roomMapDetail } from "../../src/engine/bake-format";

const { size, levels } = ROOM_MAP;
/** Where level `k` starts among a map's texels, and the texel at its middle (straight along the map's axis). */
const levelAt = (k: number) => Array.from({ length: k }, (_, above) => (size >> above) ** 2).reduce((sum, texels) => sum + texels, 0);
const middle = (k: number) => levelAt(k) + ((size >> k) / 2) * (size >> k) + (size >> k) / 2;

test("an evenly lit room shows no detail; a lamp's face stands over its mean, less the wider the lobe, and dims what lies beside it", () => {
  const even = new Float32Array(size * size * 3).fill(0.4);
  const flat = roomMapLight(even), plain = roomMapDetail(flat.light, flat.mean);
  expect(Math.min(...plain)).toBeGreaterThan(0.999);
  expect(Math.max(...plain)).toBeLessThan(1.001);

  // A lamp's face about the axis, ten times the walls' light.
  const lit = even.slice();
  for (let y = size / 2 - 3; y < size / 2 + 3; y++) for (let x = size / 2 - 3; x < size / 2 + 3; x++) lit.fill(4, (y * size + x) * 3, (y * size + x) * 3 + 3);
  const lamp = roomMapLight(lit), detail = roomMapDetail(lamp.light, lamp.mean);
  const along = Array.from({ length: levels }, (_, k) => detail[middle(k) * 3]!);
  // Sharper lobes stand further over the mean; the widest (a roughness of 0.8) is about the mean itself, as the last is.
  for (let k = 1; k < levels - 2; k++) expect(along[k]!).toBeLessThan(along[k - 1]!);
  expect(along[0]!).toBeGreaterThan(5);
  expect(along[levels - 3]!).toBeGreaterThan(1.05);
  expect(along[levels - 2]!).toBeCloseTo(1, 1);
  expect(along[levels - 1]!).toBe(1);
  // A quarter of the way to the map's edge: the lamp is in that direction's mean and out of its sharp lobe.
  expect(detail[(middle(0) + size / 8) * 3]!).toBeLessThan(0.95);
});

test("a room map's detail is held between a dark direction's floor and a speck's ceiling, and its last level is 1", () => {
  const light = new Float32Array(ROOM_MAP_WORDS * 3).fill(1), mean = new Float32Array(ROOM_MAP_WORDS * 3).fill(1);
  // A direction with no mean to speak of, and one far over its mean.
  mean.fill(0, 0, 3);
  light.fill(0.5, 0, 3);
  light.fill(1000, 3, 6);
  light.fill(7, levelAt(levels - 1) * 3);
  const detail = roomMapDetail(light, mean);
  expect(detail[0]!).toBeCloseTo(0.5 / 0.05, 2);
  expect(detail[0]!).toBeLessThanOrEqual(16);
  expect(detail[3]!).toBe(16);
  expect(detail[6]!).toBe(1);
  expect([...detail.subarray(levelAt(levels - 1) * 3)].every(value => value === 1)).toBe(true);
});
