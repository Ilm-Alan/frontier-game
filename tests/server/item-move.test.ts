import { afterEach, expect, test } from "bun:test";
import { slotsOf } from "../../src/server/character/character";
import { stackLimit } from "../../src/shared/inventory";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { shardOf } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

async function bags(stacks: Record<number, [string, number]>) {
  h = await startGame();
  const ada = await h.newPlayer("Ada"), c = shardOf(h).players.get(ada.id)!.c;
  c.containers.forEach(container => container.fill(null));
  for (const [slot, [itemId, count]] of Object.entries(stacks)) c.containers[0]![+slot] = { instanceId: `${itemId}-${slot}`, itemId, count };
  const held = () => slotsOf(c).map(stack => stack && `${stack.itemId}x${stack.count}`);
  const total = (itemId: string) => slotsOf(c).reduce((sum, stack) => sum + (stack?.itemId === itemId ? stack.count : 0), 0);
  const move = (from: number, to: number) => ada.command("item_move", { from, to });
  return { ada, c, held, total, move };
}

test("like stacks merge up to the stack limit and the remainder stays where it was", async () => {
  const limit = stackLimit("IRON_ORE");
  const { held, total, move } = await bags({ 0: ["IRON_ORE", limit - 2], 1: ["IRON_ORE", 5] });
  expect(move(1, 0).status).toBe("APPLIED");
  expect(held().slice(0, 2)).toEqual([`IRON_OREx${limit}`, "IRON_OREx3"]);
  expect(total("IRON_ORE")).toBe(limit + 3);
  // Onto a full stack of the same kind it swaps: nothing merges, nothing is lost.
  expect(move(1, 0).status).toBe("APPLIED");
  expect(held().slice(0, 2)).toEqual(["IRON_OREx3", `IRON_OREx${limit}`]);
  expect(total("IRON_ORE")).toBe(limit + 3);
});

test("different items swap places, and unstackable gear never merges with its twin", async () => {
  const { held, move } = await bags({ 0: ["IRON_ORE", 4], 1: ["SHIELD_JOLT", 2], 2: ["FERRYLIGHT_PISTOL", 1], 3: ["FERRYLIGHT_PISTOL", 1] });
  expect(move(0, 1).status).toBe("APPLIED");
  expect(held().slice(0, 2)).toEqual(["SHIELD_JOLTx2", "IRON_OREx4"]);
  expect(move(2, 3).status).toBe("APPLIED");
  expect(held().slice(2, 4)).toEqual(["FERRYLIGHT_PISTOLx1", "FERRYLIGHT_PISTOLx1"]);
});

test("any sequence of moves keeps every item count and never builds an over-limit stack", async () => {
  const items: [string, number][] = [["IRON_ORE", 13], ["IRON_ORE", 19], ["SHIELD_JOLT", 3], ["SHIELD_JOLT", 2], ["FERRYLIGHT_PISTOL", 1], ["CINDER_PISTOL", 1]];
  const { c, total, move } = await bags(Object.fromEntries(items.map((item, i) => [i * 2, item])));
  const counts = Object.fromEntries(["IRON_ORE", "SHIELD_JOLT", "FERRYLIGHT_PISTOL", "CINDER_PISTOL"].map(id => [id, total(id)]));
  const capacity = slotsOf(c).length;
  let seed = 7;
  const next = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let i = 0; i < 300; i++) {
    if (i % 40 === 39) h.advance(1000);
    move(next(capacity + 2), next(capacity + 2));
    for (const stack of slotsOf(c)) if (stack) expect(stack.count).toBeLessThanOrEqual(stackLimit(stack.itemId));
  }
  expect(Object.fromEntries(Object.keys(counts).map(id => [id, total(id)]))).toEqual(counts);
  expect(new Set(slotsOf(c).flatMap(stack => stack ? [stack.instanceId] : [])).size).toBe(slotsOf(c).filter(Boolean).length);
});
