// The world pickup XP burst's quiet gap and running total, fed explicit award timestamps in every scene.
import { expect, test } from "bun:test";
import { PICKUP_XP_GAP_MS, PickupXpBurst } from "../../src/client/hud/xp-burst";

test("one scooping pass's awards run as one total and a later pass starts another", () => {
  const burst = new PickupXpBurst();
  // Four fragments of one rock, 17 each, then a neighbouring rock's inside the same pass.
  const totals = [0, 120, 400, 900, 1200].map(at => burst.add(17, at));
  expect(totals.map(entry => entry.total)).toEqual([17, 34, 51, 68, 85]);
  expect(totals.map(entry => entry.started)).toEqual([true, false, false, false, false]);
  // Just short of the quiet gap from the last award still adds; at the gap, the next pass begins its own total.
  expect(burst.add(17, 1200 + PICKUP_XP_GAP_MS - 1)).toEqual({ total: 102, started: false });
  expect(burst.add(17, 1200 + PICKUP_XP_GAP_MS * 2 - 1)).toEqual({ total: 17, started: true });
});
