import { expect, test } from "bun:test";
import { fnv1a, random } from "../../src/shared/random";
import { rng, seedWith } from "../../build/core/random";

test("string seeds use UTF-16 FNV-1a and independent repeatable streams", () => {
  expect(fnv1a("hello")).toBe(0x4f9f2cab);
  for (const key of ["", "pet:cat", "rock:\uD83E\uDEA8", "asset:fern"]) {
    const first = random(key), second = random(key), numeric = random(fnv1a(key)), generated = rng(key);
    for (let i = 0; i < 100; i++) {
      const value = first();
      expect(second()).toBe(value);
      expect(numeric()).toBe(value);
      expect(generated()).toBe(value);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  }
});

test("generator suffixes preserve string and numeric seed equivalence", () => {
  const key = "ship:wayfarer", suffix = ":panel";
  expect(fnv1a(suffix, fnv1a(key))).toBe(fnv1a(key + suffix));
  const stringSeed = rng(seedWith(key, suffix)), numericSeed = rng(seedWith(fnv1a(key), suffix));
  for (let i = 0; i < 100; i++) expect(stringSeed()).toBe(numericSeed());
});

