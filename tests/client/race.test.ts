import { describe, expect, test } from "bun:test";
import type { Vec3 } from "../../src/shared/flight";
import { SOL_RACES, type Gate, type Race } from "../../src/shared/race";
import { CONFIRM_MS, crossings, finishText, RaceRun } from "../../src/client/space/race";

// Three gates down +z, 100 m apart: a straight course.
const straight: Gate[] = [0, 100, 200].map(z => ({ position: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, radius: 20 }));
const race: Race = { ...SOL_RACES.get("FARADAY_LOOP")!, id: "STRAIGHT" };
const runOn = (next = 0, startedAt: number | null = null) => new RaceRun(race, next, startedAt, straight);

describe("race client", () => {
  test("crossings: in order along the segment, timed by where along it each is crossed", () => {
    expect(crossings(straight, 0, [0, 0, -50], [0, 0, 150], 1000, 2000)).toEqual([{ index: 0, at: 1250 }, { index: 1, at: 1750 }]);
    // Out of order counts nothing; outside the radius counts nothing.
    expect(crossings(straight, 1, [0, 0, -50], [0, 0, 50], 0, 100)).toEqual([]);
    expect(crossings(straight, 0, [30, 0, -50], [30, 0, 50], 0, 100)).toEqual([]);
    // Reverse crossings use the same sub-frame clock, without crediting gates passed before the next one.
    expect(crossings(straight, 0, [0, 0, 50], [0, 0, -50], 0, 100)).toEqual([{ index: 0, at: 50 }]);
    expect(crossings(straight, 0, [0, 0, 250], [0, 0, -50], 0, 300)).toEqual([{ index: 0, at: 250 }]);
    expect(crossings(straight, 1, [0, 0, 50], [0, 0, -50], 0, 100)).toEqual([]);
    expect(crossings(straight, 0, [30, 0, 50], [30, 0, -50], 0, 100)).toEqual([]);
  });

  test("the clock starts at the start crossing and stops at the finish", () => {
    const run = runOn();
    expect(run.clock(5000)).toBe(0);
    expect(run.fly([0, 0, -10], [0, 0, 10], 1000, 1100).map(c => c.index)).toEqual([0]);
    expect(run.startedAt).toBe(1050);
    expect(run.clock(3050)).toBe(2000);
    run.fly([0, 0, 10], [0, 0, 190], 1100, 2900);
    expect(run.next).toBe(2);
    run.fly([0, 0, 190], [0, 0, 210], 2900, 3100);
    expect(run.finished).toBe(1950);
    expect(run.clock(9999)).toBe(1950);
  });

  test("the shard's gate times re-base the clock on the predicted crossing", () => {
    const run = runOn();
    run.fly([0, 0, -10], [0, 0, 10], 1000, 1100);
    run.fly([0, 0, 10], [0, 0, 110], 1100, 2100);
    // The shard has gate 1 at 980 ms since its start; the client crossed it at 2000.
    expect(run.confirm(0, null, 1200)).toBe(false);
    expect(run.confirm(1, 980, 2150)).toBe(false);
    expect(run.startedAt).toBe(1020);
    expect(run.confirmed).toBe(2);
    // A gate the client never saw: taken as crossed when heard, the chime owed.
    expect(run.confirm(2, 2500, 4000)).toBe(true);
    expect(run.finished).toBe(2500);
  });

  test("a predicted crossing the shard never confirms is taken back", () => {
    const run = runOn();
    run.fly([0, 0, -10], [0, 0, 10], 1000, 1100);
    run.settle(1050 + CONFIRM_MS - 1);
    expect(run.next).toBe(1);
    run.settle(1050 + CONFIRM_MS);
    expect(run.next).toBe(0);
    expect(run.startedAt).toBeNull();
  });

  test("finish reports retain time, medal, pay and best comparison", () => {
    const loop = SOL_RACES.get("FARADAY_LOOP")!;
    const done = { raceId: loop.id, ms: 39_512, medal: "GOLD" as const, credits: 100, xp: 60, bonusCredits: 70, bonusXp: 90 };
    const report = finishText(done, 41_000);
    expect(report).toContain(loop.name);
    expect(report).toContain("0:39.512");
    expect(report).toContain("Gold");
    expect(report).toContain("170 credits, 150 XP");
    expect(report).toContain("−1.49s");
    const practice = finishText({ ...done, ms: 90_000, medal: null, bonusCredits: 0, bonusXp: 0 }, 41_000);
    expect(practice).not.toContain("Gold");
    expect(practice).toContain("100 credits, 60 XP");
    expect(practice).toContain("+49.00s");
    // At the level cap a finish pays no XP and says none.
    expect(finishText({ ...done, xp: 0, bonusXp: 0 }, 41_000)).not.toContain("XP");
    expect(finishText(done, done.ms)).toContain("±0.00s");
    const first = finishText({ ...done, raceId: "UNKNOWN" }, null);
    expect(first).toContain("UNKNOWN");
    expect(first).not.toContain("−1.49s");
    expect(first).not.toContain("±0.00s");
  });
});
