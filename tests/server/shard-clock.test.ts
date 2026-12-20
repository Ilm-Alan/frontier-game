import { expect, test } from "bun:test";
import { SHARD_CLOCK_SAMPLES, synchronizeShardClock } from "../../src/server/shard/clock";

test("startup clock chooses the shortest round trip and then advances only with local monotonic time", async () => {
  let local = 500_000, samples = 0;
  const roundTrips = [100, 4, 40], delays = [80, 2, 5];
  const now = await synchronizeShardClock(async sentAt => {
    const sample = samples++;
    local += roundTrips[sample]!;
    // Asymmetric scheduling distorts the other samples; the best sample has a two-ms one-way trip.
    return { gatewayNow: 9_000_000_000 + sentAt + delays[sample]!, receivedAt: local };
  }, () => local);
  expect(samples).toBe(SHARD_CLOCK_SAMPLES);
  expect(now()).toBe(9_000_000_000 + local);
  local += 12_345;
  expect(now()).toBe(9_000_000_000 + local);
  expect(samples).toBe(SHARD_CLOCK_SAMPLES);
});

test("a usable clock is not exposed before the last startup reply", async () => {
  const lastStarted = Promise.withResolvers<void>();
  const lastReply = Promise.withResolvers<{ gatewayNow: number; receivedAt: number }>();
  let samples = 0, ready = false;
  const synchronized = synchronizeShardClock(async sentAt => {
    if (++samples === SHARD_CLOCK_SAMPLES) {
      lastStarted.resolve();
      return lastReply.promise;
    }
    return { gatewayNow: 1000, receivedAt: sentAt + 2 };
  }, () => 100).then(now => { ready = true; return now; });
  await lastStarted.promise;
  expect(ready).toBe(false);
  lastReply.resolve({ gatewayNow: 1000, receivedAt: 102 });
  const now = await synchronized;
  expect(ready).toBe(true);
  expect(now()).toBe(999);
});
