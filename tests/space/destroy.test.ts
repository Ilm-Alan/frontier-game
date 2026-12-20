// Destroying from the bags aboard and at the helm in flight: any item, quest items included,
// through the same command as on foot; cargo a giver handed over abandons its quest.
import { afterEach, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { type Harness } from "../harness";
import { Helm } from "../harness/helm";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";
import { addItems, slotsOf } from "../../src/server/character/character";
import { countItem } from "../../src/shared/loadout";
import { accept } from "../../src/server/character/quests";
import { speedOf } from "../../src/shared/flight";
import { CONTENT } from "../../src/shared/content";

let h: Harness;
afterEach(() => h?.stop());

test("aboard and at the helm in flight, ordinary and quest items are destroyed, and handed-over cargo abandons its quest", async () => {
  h = await startSystem();
  const ada = await h.newPlayer("Ada"), shipId = grantShip(h.db, ada.id);
  ada.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  ada.take("shard_changed");
  const shard = h.shard<SystemShard>(EARTH), c = shard.players.get(ada.id)!.character;
  // Aboard, in the cabin.
  const [pie] = addItems(c, [{ item: "GANTRY_PIE", quantity: 2 }]);
  expect(ada.command("item_destroy", { instanceId: pie!.instanceId }).status).toBe("APPLIED");
  expect(countItem(c, "GANTRY_PIE")).toBe(0);
  // At the helm, flying.
  ada.dev("system.helm");
  ada.dev("system.teleport", { waypointId: "GANTRY_ROCKS", speed: 60 });
  new Helm(ada, ms => h.advance(ms)).fly({ throttleUp: true }, 600);
  expect(speedOf(shard.ships.get(shipId)!.state)).toBeGreaterThan(0);
  const [ore] = addItems(c, [{ item: "IRON_ORE", quantity: 4 }]);
  const [chip] = addItems(c, [{ item: "ORDER_CHIP", quantity: 2 }]);
  expect(ada.command("item_destroy", { instanceId: ore!.instanceId }).status).toBe("APPLIED");
  expect(ada.command("item_destroy", { instanceId: chip!.instanceId }).status).toBe("APPLIED");
  expect(countItem(c, "IRON_ORE")).toBe(0);
  expect(countItem(c, "ORDER_CHIP")).toBe(0);
  // Short Haul's cases, handed over by Rosa: destroying one stack abandons the quest, and that takes the rest.
  for (const id of CONTENT.quests.SHORT_HAUL!.prerequisites) c.completed.add(id);
  accept(c, "SHORT_HAUL");
  expect(countItem(c, "SURVEY_OPTICS_CASES")).toBe(3);
  const slots = slotsOf(c), index = slots.findIndex(stack => stack?.itemId === "SURVEY_OPTICS_CASES"), cases = slots[index]!;
  const saved = h.db.query("SELECT quest_id FROM character_quests WHERE character_id = ? AND quest_id = 'SHORT_HAUL'");
  // Saved underway first (any bag command saves).
  expect(ada.command("item_move", { from: index, to: index }).status).toBe("APPLIED");
  expect(saved.get(c.id)).not.toBeNull();
  expect(ada.command("item_destroy", { instanceId: cases.instanceId }).status).toBe("APPLIED");
  expect(c.quests.has("SHORT_HAUL")).toBe(false);
  expect(countItem(c, "SURVEY_OPTICS_CASES")).toBe(0);
  expect(saved.get(c.id)).toBeNull();
});
