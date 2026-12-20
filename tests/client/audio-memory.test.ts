import { describe, expect, test } from "bun:test";
import { evictDecoded } from "../../src/client/audio";

const cue = (bytes: number) => ({ buffer: { length: bytes / 4, numberOfChannels: 1 } });

describe("decoded audio budget", () => {
  test("evicts the oldest idle buffers, preserving playing voices", () => {
    const buffers = new Map([["old", cue(40)], ["playing", cue(40)], ["recent", cue(40)]]);
    evictDecoded(buffers, new Set(["playing"]), 80);
    expect([...buffers.keys()]).toEqual(["playing", "recent"]);
  });
  test("active buffers may exceed the cache budget, then leave on release", () => {
    const buffers = new Map([["playing", cue(100)], ["idle", cue(20)]]);
    evictDecoded(buffers, new Set(["playing"]), 80);
    expect([...buffers.keys()]).toEqual(["playing"]);
    evictDecoded(buffers, new Set(), 80);
    expect(buffers.size).toBe(0);
  });
});
