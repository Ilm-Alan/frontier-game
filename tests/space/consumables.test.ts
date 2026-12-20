import { afterEach, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { addItems } from "../../src/server/character/character";
import { countItem } from "../../src/shared/loadout";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";
import { consumable } from "../../src/shared/consumables";
import type { Buff } from "../../src/shared/item-use";
import { type Harness } from "../harness";

let h: Harness;
afterEach(() => h?.stop());

test("aboard, no consumable can be used, while Tonics and food from the ground run on and come off", async () => {
  h = await startSystem();
  const ada = await h.newPlayer("Ada");
  grantShip(h.db, ada.id);
  ada.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  h.advance(100);
  const c = h.shard<SystemShard>(EARTH).players.get(ada.id)!.character;
  const stacks = addItems(c, [{ item: "SHIELD_JOLT", quantity: 1 }, { item: "FARADAY_BREAKFAST", quantity: 1 },
    { item: "QUICKWIRE_TONIC", quantity: 1 }]);
  for (const stack of stacks) {
    expect(ada.command("item_use", { instanceId: stack!.instanceId })).toMatchObject({ status: "REJECTED", reason: "WRONG_SCENE" });
    expect(countItem(c, stack!.itemId)).toBe(1);
  }
  expect(Object.keys(c.cooldowns)).toEqual([]);
  expect(ada.all("item_used")).toEqual([]);

  // Used on the ground before boarding: a Tonic runs out on time aboard, and its owner hears so.
  const running = [
    { itemId: "FARADAY_BREAKFAST", startAt: h.now(), endsAt: h.now() + 30 * 60_000 },
    { itemId: "QUICKWIRE_TONIC", startAt: h.now(), endsAt: h.now() + 20_000 },
  ];
  c.buffs = running.map(buff => ({ ...buff, effect: consumable(buff.itemId)!.effect as Buff["effect"] }));
  h.advance(20_000);
  expect(ada.all("character_update").at(-1)!.buffs).toEqual(running.slice(0, 1));
  // Right-clicked off aboard, the food ends and its owner hears so; one already gone, or an ability buff (none runs aboard), is taken quietly.
  expect(ada.command("buff_cancel", { itemId: "FARADAY_BREAKFAST" }).status).toBe("APPLIED");
  expect(ada.all("character_update").at(-1)!.buffs).toEqual([]);
  expect(ada.command("buff_cancel", { itemId: "FARADAY_BREAKFAST" }).status).toBe("APPLIED");
  expect(ada.command("buff_cancel", { status: "REDLINE" }).status).toBe("APPLIED");
  expect(c.buffs).toEqual([]);
});
