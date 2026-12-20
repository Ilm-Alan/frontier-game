import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { generatePack, retryManifold } from "../../build/core/generation";
import { readPack } from "../../src/engine/pack";

// A real WASM trap, not an exception with a coincidentally similar message.
const trapModule = new WebAssembly.Module(new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0,
  7, 6, 1, 2, 103, 111, 0, 0, 10, 5, 1, 3, 0, 0, 11,
]));

function trap(): never {
  const instance = new WebAssembly.Instance(trapModule);
  (instance.exports.go as () => void)();
  throw new Error("unreachable");
}

describe("native pack failures", () => {
  // A retry announces itself on stderr: expected here, so kept out of the run's output.
  let announced: { mockRestore(): void };
  beforeEach(() => { announced = spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => announced.mockRestore());

  test("a trap retries once, with a new attempt, and returns only the successful result", async () => {
    let attempts = 0;
    const result = await retryManifold("test-pack", async () => {
      if (++attempts === 1) trap();
      return "fresh result";
    });
    expect(result).toBe("fresh result");
    expect(attempts).toBe(2);
  });

  test("a second trap fails loudly with both failures, and never tries a third time", async () => {
    let attempts = 0;
    try {
      await retryManifold("broken-pack", async () => { attempts++; trap(); });
      throw new Error("Expected generation to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(AggregateError);
      const failure = error as AggregateError;
      expect(failure.message).toContain("broken-pack");
      expect(failure.errors).toHaveLength(2);
      for (const cause of failure.errors) expect(cause).toBeInstanceOf(WebAssembly.RuntimeError);
    }
    expect(attempts).toBe(2);
  });

  test("a failed worker cannot spoil the next pack", async () => {
    // As a generator's own workers run, under its lease: never queued behind the machine's other builds.
    process.env.FRONTIER_GENERATOR_SLOT = "1";
    try {
      await expect(generatePack("dev-not-an-asset")).rejects.toThrow("Unknown asset");
      const bytes = await generatePack("dev-test-solids");
      expect(readPack(bytes.buffer, "after failed worker").json.counts.triangles).toBeGreaterThan(0);
    } finally {
      delete process.env.FRONTIER_GENERATOR_SLOT;
    }
  });
});
