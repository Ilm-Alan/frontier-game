import { describe, expect, test } from "bun:test";
import { inventoryRoom, stackLimit } from "../../src/shared/inventory";

describe("shared inventory capacity", () => {
  test("a full grid still tops up ore and salvage stacks", () => {
    const slots = [{ itemId: "IRON_ORE", count: 18 }, { itemId: "FUSE_CLIP", count: stackLimit("FUSE_CLIP") - 2 }];
    expect(inventoryRoom(slots, "IRON_ORE")).toBe(2);
    expect(inventoryRoom(slots, "FUSE_CLIP")).toBe(2);
    expect(inventoryRoom(slots, "BRAKE_SHOE")).toBe(0);
  });
  test("all items share empty slots", () => {
    expect(inventoryRoom([null, null], "IRON_ORE")).toBe(40);
    expect(inventoryRoom([null, null], "BAYWARD_PULSE_GUN")).toBe(2);
  });
});
