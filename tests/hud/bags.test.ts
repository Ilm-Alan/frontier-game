import { describe, expect, test } from "bun:test";
import { salvageSale } from "../../src/client/hud/bags";
import { CONTENT } from "../../src/shared/content";
import type { Stack } from "../../src/shared/protocol";
import { sellPrice } from "../../src/shared/vendors";

const stack = (itemId: string, count = 1): Stack => ({ instanceId: `${itemId}-${count}`, itemId, count });
const ofKind = (kind: string) => Object.values(CONTENT.items).filter((item) => item.kind === kind);
const [salvage, curio] = [ofKind("SALVAGE").find((item) => item.kind === "SALVAGE" && item.category === "SCRAP")!, ofKind("SALVAGE").find((item) => item.kind === "SALVAGE" && item.category === "CURIO")!];
const weapon = ofKind("WEAPON")[0]!, consumable = ofKind("CONSUMABLE")[0]!;

describe("sell all salvage", () => {
  test("sells every salvage stack at its value times its count, and nothing that is not salvage", () => {
    const slots = [stack(salvage.id, 14), null, stack(weapon.id), stack(curio.id), stack(consumable.id, 3), stack(salvage.id, 6)];
    const each = (id: string) => sellPrice(id)!;
    expect(salvageSale(slots)).toEqual({ stacks: 3, items: 21, credits: each(salvage.id) * 20 + each(curio.id) });
  });
});
