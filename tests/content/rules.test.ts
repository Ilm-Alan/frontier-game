import { describe, expect, test } from "bun:test";
import { CONTENT as GAME_CONTENT, CONTENT_FILES, LEVEL_MAX, STARTER_HULL, type Item, type Objective } from "../../src/shared/content";
import { validateContent } from "../../src/shared/content/validate";
import { dotForSurge, resourceDef } from "../../src/shared/abilities";
import { INCOME, PROGRESSION, bestPointsAtLevel, characterStats, gearShelfPrice, itemStats, levelAt, levelProgress, levelThreshold, questKills, xpToNext } from "../../src/shared/rules";
import { LEVEL_ONE_SHIELDS, powerAt } from "../../src/shared/power";
import { expectedLoot, rollLoot } from "../../src/shared/loot";
import { LOOT_POOL, lootPool } from "../../src/shared/loot-pools";
import { buyPrice, itemPrice, recoverableSale, sellPrice, shelfPrice, vendorBuys, vendorStock } from "../../src/shared/vendors";
import { budgetLevel } from "../../src/shared/gear";
import { available, objectiveCounts, objectiveOpen, questComplete, rewardOptions, validChoice } from "../../src/shared/quests";
import { stackLimit } from "../../src/shared/inventory";
import { itemOfUnlock, unlockOfItem } from "../../src/shared/unlocks";
import * as authoringProgression from "../../tools/sim/progression";
import * as authoringEconomy from "../../tools/sim/economy";
import { SOL } from "../../src/shared/space";
import { SOL_SPAWNS } from "../../src/shared/fight";
import { ARCADE_GAMES, arcadePrizes as prizesOf } from "../../content/arcade";
import { ownedDecor } from "../../src/shared/ship-refit";
import { consumable, consumableEffectText } from "../../src/shared/consumables";

// Scoped fixtures mutate the same registry the rules read; production content remains readonly to callers.
const CONTENT = { ...GAME_CONTENT, items: GAME_CONTENT.items as Record<string, Item> };

const questRewardItems = new Set(CONTENT.questList.flatMap(quest => [
  ...(quest.rewards.items ?? []).map(({ item }) => item), ...(quest.rewards.choice ?? []),
  ...[...(quest.rewards.unlocks ?? []), ...(quest.rewards.choiceUnlocks ?? [])]
    .flatMap(({ kind, id }) => itemOfUnlock(kind, id)?.id ?? []),
]));
const droppedItems = new Set(Object.keys(CONTENT.loot).flatMap(table => Array.from({ length: LEVEL_MAX }, (_, i) => i + 1).flatMap(level =>
  Object.entries(expectedLoot(table, level)).flatMap(([item, quantity]) => quantity > 0 ? [item] : []))));
const arcadePrizes = new Set(Object.values(ARCADE_GAMES).flatMap(game => prizesOf(game).flatMap(prize => prize.kind === "ITEM" ? [prize.item] : [])));

describe("authoring", () => {
  test("progression reports allow deliberately unusual optional rewards, but reject invalid numbers", () => {
    const rewards = CONTENT.quests.MARSHMALLOW!.rewards as { xp: number; credits: number };
    const original = { ...rewards };
    try {
      rewards.xp = 17321;
      rewards.credits = 0;
      expect(authoringProgression.failures()).toEqual([]);
      rewards.xp = Number.NaN;
      expect(authoringProgression.failures()).toContain("MARSHMALLOW: invalid xp");
    } finally {
      Object.assign(rewards, original);
    }
  });

  test("a step that goes where the turn-in already takes the captain is a content bug", () => {
    const quest = CONTENT.quests.REPORT_TO_ROSA! as unknown as { objectives: unknown[] };
    const original = quest.objectives;
    try {
      quest.objectives = [{ id: "FARADAY", kind: "GO", target: "FARADAY:DOCK", place: { kind: "SPACE", target: "FARADAY" }, count: 1, label: "Fly to Faraday", feedback: "Faraday reached" }];
      expect(authoringProgression.failures()).toContain("REPORT_TO_ROSA.FARADAY: goes where the turn-in to ROSA_ELLIS already takes the captain");
      quest.objectives = [{ id: "MEET", kind: "TALK", target: "ROSA_ELLIS", place: { kind: "GROUND", zone: "FARADAY_STATION", target: "ROSA_ELLIS" }, count: 1, label: "Talk to Rosa Ellis", feedback: "Rosa Ellis met", line: "Hello." }];
      expect(authoringProgression.failures()).toContain("REPORT_TO_ROSA.MEET: goes where the turn-in to ROSA_ELLIS already takes the captain");
    } finally {
      quest.objectives = original;
    }
  });

  test("economy failures are bugs only: a shelf good without a price", () => {
    const launcher = CONTENT.items.BAYWARD_ROCKET_LAUNCHER as { price?: number };
    const original = launcher.price;
    try {
      delete launcher.price;
      expect(authoringEconomy.failures()).toContain("OUTFITTER BAYWARD_ROCKET_LAUNCHER: stocked without a price");
    } finally {
      launcher.price = original;
    }
    expect(authoringEconomy.failures()).toEqual([]);
  });
});

describe("XP curve", () => {
  test("a level is reached exactly at its threshold, and the cap has no next level", () => {
    for (let level = 2; level <= PROGRESSION.levelCap; level++) {
      expect(levelAt(levelThreshold(level))).toBe(level);
      expect(levelAt(levelThreshold(level) - 1)).toBe(level - 1);
    }
    expect(levelProgress(levelThreshold(3) + 5)).toEqual({ level: 3, xpWithinLevel: 5, xpToNext: xpToNext(3) });
    expect(levelProgress(levelThreshold(PROGRESSION.levelCap) * 2).xpToNext).toBeNull();
  });
});

describe("stats", () => {
  test("level and rarity never rebudget an item's literal stats; it sells for the flat share of its shelf price", () => {
    const id = "AUTHORED_MOD", previous = CONTENT.items[id];
    CONTENT.items[id] = { id, name: "Authored mod", icon: "", flavor: "", kind: "MOD",
      level: 1, rarity: "COMMON", price: 200, stats: { siphon: 14, feedback: 9 } };
    try {
      const item = CONTENT.items[id]!;
      if (item.kind !== "MOD") throw new Error("Missing authored mod");
      item.level = 20;
      item.rarity = "RARE";
      expect(itemStats(id)).toEqual({ siphon: 14, feedback: 9 });
      expect(sellPrice(id)).toBe(Math.round(200 * INCOME.resale));
      // No shelf sells it: its budget level prices it.
      delete item.price;
      expect(sellPrice(id)).toBe(Math.round(gearShelfPrice(budgetLevel(item)) * INCOME.resale));
    } finally {
      if (previous) CONTENT.items[id] = previous;
      else delete CONTENT.items[id];
    }
  });

  test("best reachable points are deterministic and bound every eligible authored item", () => {
    for (const level of [1, 3, 6]) {
      const best = bestPointsAtLevel(level);
      expect(bestPointsAtLevel(level)).toEqual(best);
      for (const item of Object.values(CONTENT.items)) {
        if ((item.kind !== "WEAPON" && item.kind !== "PART" && item.kind !== "MOD") || item.level > level) continue;
        const stats = characterStats(level, item.kind === "WEAPON" ? { item: item.id } : null,
          item.kind === "WEAPON" ? [] : [item.id]);
        expect(best.shields).toBeGreaterThanOrEqual(stats.maxShields - LEVEL_ONE_SHIELDS * powerAt(level));
        expect(best.power).toBeGreaterThanOrEqual(stats.powerRating);
        expect(best.armor).toBeGreaterThanOrEqual(stats.armorRating);
        expect(best.haste).toBeGreaterThanOrEqual(stats.hasteRating);
        expect(best.crit).toBeGreaterThanOrEqual(stats.critRating);
        expect(best.impact).toBeGreaterThanOrEqual(stats.impactRating);
      }
    }
  });
});

describe("kits", () => {
  test("Surge divides each tier's total damage across its ticks and clamps the spend", () => {
    const dot = {
      ticks: 99, intervalMs: 700, coefficient: 123,
      tiers: { totals: [10, 21, 12, 39, 50], ticks: [2, 3, 4, 3, 5] },
    };
    const before = structuredClone(dot);
    expect(dotForSurge(dot, 1)).toEqual({ ticks: 2, intervalMs: 700, coefficient: 5 });
    expect(dotForSurge(dot, 3)).toEqual({ ticks: 4, intervalMs: 700, coefficient: 3 });
    expect(dotForSurge(dot, resourceDef("SURGE").max)).toEqual({ ticks: 5, intervalMs: 700, coefficient: 10 });
    expect(dotForSurge(dot, 0)).toEqual(dotForSurge(dot, 1));
    expect(dotForSurge(dot, resourceDef("SURGE").max + 4)).toEqual(dotForSurge(dot, resourceDef("SURGE").max));
    expect(dot).toEqual(before);
  });
});

describe("loot", () => {

  test("a find comes from its level's pool: wearable, never on a shelf or a quest reward, rarer items less often", () => {
    const shelved = new Set(Object.values(CONTENT.vendors).flatMap(vendor => vendorStock(vendor.id)));
    for (let level = 1; level <= 4; level++) {
      const finds = Object.keys(expectedLoot("MAINTENANCE_DRONE", level)).map(id => CONTENT.items[id]!)
        .filter((item): item is Extract<Item, { kind: "WEAPON" | "PART" | "MOD" }> => item.kind === "WEAPON" || item.kind === "PART" || item.kind === "MOD");
      expect(finds.length).toBeGreaterThan(0);
      for (const item of finds) expect({ id: item.id, level: item.level <= level && item.level > level - LOOT_POOL.levels.GEAR,
        kept: shelved.has(item.id) || questRewardItems.has(item.id) }).toEqual({ id: item.id, level: true, kept: false });
    }
    const atFour = expectedLoot("MAINTENANCE_DRONE", 4);
    expect(CONTENT.items.THE_FIREFLY).toMatchObject({ rarity: "RARE" });
    expect(CONTENT.items.LANTERN_REACTOR).toMatchObject({ rarity: "COMMON" });
    expect(atFour.THE_FIREFLY! / atFour.LANTERN_REACTOR!).toBeCloseTo(LOOT_POOL.rarity.RARE);
  });

  test("a chest's supplies are of its level or the two below, never above, and every chest holds a Jolt, a Tonic and food", () => {
    for (const chest of Object.values(CONTENT.zones).flatMap(zone => zone.chests)) {
      const supplies = Object.keys(expectedLoot(chest.loot, chest.level)).map(id => consumable(id)).filter(item => item !== undefined);
      expect(new Set(supplies.map(item => item.effect.kind))).toEqual(new Set(["JOLT", "TONIC", "FOOD"]));
      for (const item of supplies) expect({ id: item.id, near: item.level <= chest.level && item.level > chest.level - LOOT_POOL.levels.SUPPLY }).toEqual({ id: item.id, near: true });
    }
  });

  test("a supply is a Tonic half the time and a Jolt or food a quarter each, however many of each the levels hold", () => {
    const shares = (level: number) => {
      const pool = lootPool(CONTENT, "SUPPLY", level), all = pool.reduce((sum, entry) => sum + entry.weight, 0), out = { JOLT: 0, TONIC: 0, FOOD: 0 };
      for (const entry of pool) out[consumable(entry.item)!.effect.kind] += entry.weight / all;
      return out;
    };
    for (const level of [2, 3, 4]) {
      const { JOLT, TONIC, FOOD } = shares(level);
      expect([JOLT, TONIC, FOOD].map(share => +share.toFixed(6))).toEqual([0.25, 0.5, 0.25]);
    }
    // Level 1 has no Jolt: its share goes to the others as they stand, two Tonics to each food.
    expect(shares(1).JOLT).toBe(0);
    expect(shares(1).TONIC / shares(1).FOOD).toBeCloseTo(2, 6);
  });

  test("a level with nothing near it finds the nearest level below that has anything, never a level above", () => {
    const tea = consumable("FARADAY_BREAKFAST")!, at = (id: string, level: number) => ({ ...tea, id, level });
    const content = { items: { A: at("A", 1), B: at("B", 2), C: at("C", 6) }, questList: [], vendors: {}, loot: {} };
    const found = (level: number) => lootPool(content, "SUPPLY", level).map(entry => entry.item);
    expect(found(3)).toEqual(["A", "B"]);
    expect(found(5)).toEqual(["A", "B"]);
    expect(found(8)).toEqual(["C"]);
    expect(lootPool({ ...content, items: { C: at("C", 6) } }, "SUPPLY", 5)).toEqual([]);
  });

  test("every enemy kill, ground or space, and every chest drops something on its unluckiest roll", () => {
    const sources = [
      ...Object.values(CONTENT.zones).flatMap(zone => zone.spawns.flatMap(spawn => spawn.points.map(point => [CONTENT.enemies[spawn.enemy]!.loot, point.level] as const))),
      ...Object.values(CONTENT.spaceEnemies).map(enemy => [enemy.loot, enemy.level] as const),
      ...Object.values(CONTENT.zones).flatMap(zone => zone.chests.map(chest => [chest.loot, chest.level] as const)),
    ];
    expect(sources.filter(([table, level]) => rollLoot(table, level, () => 1 - Number.EPSILON).length === 0)).toEqual([]);
  });

  test("unsold decor remains obtainable: dropped, a quest's, an arcade prize, or owned with the rooms (blueprint furniture, fixtures, the given cabinet)", () => {
    const docked = new Set(Object.values(CONTENT.vendors).flatMap((vendor) => vendorStock(vendor.id)));
    const unsold = Object.values(CONTENT.items).filter((item) => item.kind === "DECOR" && !docked.has(item.id));
    const withRooms = ownedDecor({ ROOM: Object.keys(CONTENT.rooms), DECOR: [] });
    expect(unsold.length).toBeGreaterThan(0);
    for (const item of unsold) {
      const obtainable = droppedItems.has(item.id) || questRewardItems.has(item.id) || arcadePrizes.has(item.id) || withRooms.has(item.id);
      expect({ id: item.id, obtainable }).toEqual({ id: item.id, obtainable: true });
    }
  });
});

describe("people", () => {
  const npcs = Object.values(CONTENT.npcs);
  const merchants = npcs.filter(npc => npc.vendor), [merchant, otherMerchant] = [merchants[0]!, merchants[1]!];
  function editedNpc(npcId: string, fields: Record<string, unknown>, omit: readonly string[] = []) {
    const npcs = structuredClone(CONTENT_FILES["npcs.ts"]) as Record<string, unknown>[];
    const npc = npcs.find(npc => npc.id === npcId)!;
    for (const key of omit) delete npc[key];
    Object.assign(npc, fields);
    return { ...CONTENT_FILES, "npcs.ts": npcs };
  }

  test("a shop a person keeps is a real shelf", () => {
    expect(validateContent(editedNpc(merchant.id, { vendor: "UNKNOWN" }))).toContainEqual({
      file: "npcs.ts", path: merchant.id, message: "unknown vendor UNKNOWN",
    });
  });

  test("every retained vendor has exactly one merchant, not an orphan or duplicate owner", () => {
    for (const files of [editedNpc(merchant.id, {}, ["vendor"]), editedNpc(otherMerchant.id, { vendor: merchant.vendor })])
      expect(validateContent(files)).toContainEqual({
        file: "vendors.ts", path: merchant.vendor!, message: "a vendor has exactly one merchant",
      });
  });

  test("a shopkeeper may give and take in quests and be talked to", () => {
    const given = CONTENT.questList.find(quest => quest.giver !== undefined && quest.giver === quest.turnIn)!;
    const quests = Object.values(CONTENT.quests).map(quest => quest.id === given.id ? { ...quest, giver: merchant.id, turnIn: merchant.id,
      topics: [{ id: "SHOP_TALK", npc: merchant.id, ask: "What do you have?", line: "Have a look." }] } : quest);
    expect(validateContent({ ...CONTENT_FILES, "quests.ts": quests }).filter(issue => issue.path.startsWith(given.id))).toEqual([]);
  });
});

describe("vendors", () => {

  test("nothing a shelf sells drops but consumables, and shop gear is never a quest reward", () => {
    for (const quest of CONTENT.questList)
      for (const option of [...(quest.rewards.unlocks ?? []), ...(quest.rewards.choiceUnlocks ?? [])])
        expect(itemOfUnlock(option.kind, option.id)).not.toBeNull();
    for (const vendor of Object.values(CONTENT.vendors))
      expect(vendorStock(vendor.id).filter(id => droppedItems.has(id) && CONTENT.items[id]!.kind !== "CONSUMABLE" ||
        ["WEAPON", "PART", "MOD"].includes(CONTENT.items[id]!.kind) && questRewardItems.has(id))).toEqual([]);
  });

  test("physical merchandise resolves exactly one permanent option, and what a captain can carry sells", () => {
    for (const hull of Object.values(CONTENT.ships)) {
      expect(unlockOfItem(`HULL_${hull.id}`)).toEqual({ kind: "HULL", id: hull.id });
      expect(stackLimit(`HULL_${hull.id}`)).toBe(1);
    }
    expect(unlockOfItem("BLUEPRINT_CRUISE_ENGINE")).toEqual({ kind: "UPGRADE", id: "CRUISE_ENGINE" });
    expect(unlockOfItem("DECOR_MARSHMALLOW")).toEqual({ kind: "DECOR", id: "DECOR_MARSHMALLOW" });
    for (const item of Object.values(CONTENT.items).filter(item => unlockOfItem(item.id))) {
      const option = unlockOfItem(item.id)!;
      expect(itemOfUnlock(option.kind, option.id)?.id).toBe(item.id);
    }
    const questItems = new Set(CONTENT.questList.flatMap(quest => [...(quest.rewards.items ?? []).map(({ item }) => item), ...(quest.rewards.choice ?? [])]));
    const shelved = new Set(Object.keys(CONTENT.vendors).flatMap(vendorStock));
    const carried = Object.values(CONTENT.items).filter(item => item.kind !== "QUEST"
      && (shelved.has(item.id) || droppedItems.has(item.id) || questItems.has(item.id) || arcadePrizes.has(item.id)));
    expect(carried.filter(item => !(sellPrice(item.id)! > 0)).map(item => item.id)).toEqual([]);
  });

  test("every merchant buys every good with a shelf price for one flat share of it, and salvage for its own value", () => {
    for (const item of Object.values(CONTENT.items)) {
      const shelf = shelfPrice(item), sale = sellPrice(item.id);
      const fair = item.kind === "SALVAGE" ? sale === item.value
        : shelf === null ? sale === null
        : sale !== null && sale >= 1 && (sale === 1 || Math.abs(sale - shelf * INCOME.resale) <= 0.5);
      expect({ item: item.id, shelf, sale, fair }).toEqual({ item: item.id, shelf, sale, fair: true });
      for (const vendor of Object.values(CONTENT.vendors))
        expect({ item: item.id, buys: vendorBuys(vendor.id, item.id) }).toEqual({ item: item.id, buys: sale !== null });
    }
    expect(sellPrice("NOT_AN_ITEM")).toBeNull();
    expect(vendorBuys("NOT_A_VENDOR", "IRON_ORE")).toBe(false);
    expect(vendorBuys("OUTFITTER", "NOT_AN_ITEM")).toBe(false);
    expect(buyPrice("QUARTERMASTER", "ENERGY_JOLT")).toBe(itemPrice("ENERGY_JOLT"));
    expect(buyPrice("QUARTERMASTER", "BLUEPRINT_CRUISE_ENGINE")).toBeNull();
  });

  test("every ground and space shop charges the same price for each stocked item", () => {
    for (const vendor of Object.values(CONTENT.vendors)) {
      for (const itemId of vendorStock(vendor.id)) {
        const price = buyPrice(vendor.id, itemId)!;
        expect(price).toBe(itemPrice(itemId)!);
        expect(price).toBeGreaterThanOrEqual(sellPrice(itemId) ?? 0);
      }
    }
  });

  test("every sold ship has a shelf; the starter is never sold", () => {
    const sold = new Set(Object.values(CONTENT.vendors).filter(vendor => vendor.role === "SHIPWRIGHT").flatMap(vendor => vendorStock(vendor.id)));
    expect(sold.has(`HULL_${STARTER_HULL}`)).toBe(false);
    // A quest's hull is only earned and an arcade prize's only won: no shelf sells either.
    const earned = new Set(CONTENT.questList.flatMap(quest => (quest.rewards.unlocks ?? []).filter(({ kind }) => kind === "HULL").map(({ id }) => id)));
    for (const ship of Object.values(CONTENT.ships).filter(ship => ship.id !== STARTER_HULL && !earned.has(ship.id) && !arcadePrizes.has(`HULL_${ship.id}`)))
      expect(sold.has(`HULL_${ship.id}`), ship.id).toBe(true);
  });

  test("only sellable non-salvage goods are recoverable", () => {
    expect(recoverableSale("NOT_AN_ITEM")).toBe(false);
    expect(recoverableSale("IRON_ORE")).toBe(false);
    expect(recoverableSale("GOLDEN_PHONOGRAPH_DISC")).toBe(false);
    expect(recoverableSale("SHIELD_JOLT")).toBe(true);
    expect(recoverableSale("ORDER_CHIP")).toBe(false);
  });
});

test("a Jolt's tooltip names the meter it fills: Shields, Energy or Focus", () => {
  const reads = (id: string) => consumableEffectText(consumable(id)!.effect);
  expect(reads("SHIELD_JOLT")).toEndWith(" Shields.");
  expect(reads("ENERGY_JOLT")).toEndWith(" Energy.");
  expect(reads("FOCUS_JOLT")).toEndWith(" Focus.");
});

describe("quests", () => {

  test("a chance-based quest drop needs its expected kills; a sure one its count", () => {
    const chance: Objective = {
      id: "RECOVER", kind: "GET", target: "ORDER_CHIP", count: 3, label: "Recover chips",
      place: { kind: "GROUND", zone: "FARADAY_STATION", target: "MAINTENANCE_DRONE" },
      source: { kind: "DROP", enemies: ["MAINTENANCE_DRONE"], percent: 60 },
    };
    expect(questKills([chance])).toEqual({ MAINTENANCE_DRONE: 5 });
    expect(questKills([{ ...chance, source: { kind: "DROP", enemies: ["MAINTENANCE_DRONE"] } }])).toEqual({ MAINTENANCE_DRONE: 3 });
  });

  test("every quest's camp holds about half again the kills it asks, one short at most, and always two more, ground and space", () => {
    for (const quest of CONTENT.questList) for (const [enemyId, kills] of Object.entries(questKills(quest.objectives))) {
      // A named enemy is one fight of its own, never a camp: a Prime, or a boss on the ground or in space.
      const rank = (CONTENT.enemies[enemyId] ?? CONTENT.spaceEnemies[enemyId])?.rank;
      if (rank === "PRIME" || rank === "BOSS") continue;
      const place = quest.objectives.find(o => o.target === enemyId || (o.source?.kind === "DROP" && o.source.enemies.includes(enemyId)))!.place;
      let camp = 0;
      if (place.kind === "GROUND") {
        for (const spawn of CONTENT.zones[place.zone]!.spawns) {
          const enemy = CONTENT.enemies[spawn.enemy]!;
          if (enemy.rank !== "PRIME" && (enemy.id === enemyId || enemy.family === enemyId)) camp += spawn.points.length;
        }
      } else {
        const spawnIds = new Set(SOL.waypoints.get(place.target)!.activities.flatMap(a => a.kind === "COMBAT" ? [a.spawnId] : []));
        for (const spawn of SOL_SPAWNS) if (spawnIds.has(spawn.id) && spawn.enemyId === enemyId) camp += spawn.count;
      }
      expect({ quest: quest.id, enemyId, camp }).toEqual({ quest: quest.id, enemyId, camp: Math.max(camp, kills + 2, Math.ceil(1.5 * kills) - 1) });
    }
  });

  test("a quest is available once every prerequisite is completed, not merely accepted", () => {
    for (const { id, prerequisites } of CONTENT.questList) {
      expect({ id, open: available(id, new Set(), new Set()) }).toEqual({ id, open: prerequisites.length === 0 });
      expect({ id, open: available(id, new Set(prerequisites), new Set()) }).toEqual({ id, open: true });
      expect({ id, open: available(id, new Set(prerequisites), new Set([id])) }).toEqual({ id, open: false });
      for (const missing of prerequisites)
        expect({ id, missing, open: available(id, new Set(prerequisites.filter(other => other !== missing)), new Set([missing])) })
          .toEqual({ id, missing, open: false });
    }
  });

  test.each([false, true])("the main journey remains reachable with optional jobs completed first: %s", (optionalFirst) => {
    const completed = new Set<string>(), active = new Set<string>();
    const doneOptional = new Set<string>();
    // After each main quest, every optional job its completions have opened is taken (to a fixpoint).
    const takeOptional = () => {
      for (let progress = true; progress;) {
        progress = false;
        for (const { id } of CONTENT.questList.filter(({ optional }) => optional)) {
          if (!available(id, completed, active)) continue;
          completed.add(id); doneOptional.add(id); progress = true;
        }
      }
    };
    if (optionalFirst) takeOptional();
    for (const { id } of CONTENT.questList.filter(({ optional }) => !optional)) {
      expect({ id, available: available(id, completed, active) }).toEqual({ id, available: true });
      completed.add(id);
      if (optionalFirst) takeOptional();
    }
    expect(doneOptional.size).toBe(optionalFirst ? CONTENT.questList.filter(({ optional }) => optional).length : 0);
  });

  test("a named enemy counts for its family's kill objectives, and other event kinds do not", () => {
    const cutters: Objective = { id: "CUTTERS", kind: "DEFEAT", target: "INDUSTRIAL_CUTTER", count: 2, label: "Disable cutters",
      place: { kind: "GROUND", zone: "FARADAY_STATION", target: "INDUSTRIAL_CUTTER" } };
    expect(objectiveCounts(cutters, { kind: "DEFEAT", target: "SHEARS" })).toBe(true);
    expect(objectiveCounts(cutters, { kind: "DEFEAT", target: "MAINTENANCE_DRONE" })).toBe(false);
    expect(objectiveCounts(cutters, { kind: "USE", target: "INDUSTRIAL_CUTTER" })).toBe(false);
  });

  test("universal objectives keep their place mode while GET accepts an item from any source", () => {
    const archivist = CONTENT.npcs[CONTENT.quests.BEYOND_THE_BOW!.turnIn]!;
    const talk: Objective = { id: "MEET", kind: "TALK", target: archivist.id, count: 1, label: "Meet the archivist", feedback: "Archivist met", line: "Hello.",
      place: { kind: "GROUND", zone: archivist.zone, target: archivist.id } };
    expect(objectiveCounts(talk, { kind: "TALK", target: archivist.id,
      place: { kind: "SPACE", target: archivist.zone } })).toBe(false);
    expect(objectiveCounts(talk, { kind: "TALK", target: archivist.id,
      place: { kind: "GROUND", zone: "FARADAY_STATION", target: archivist.id } })).toBe(false);
    expect(objectiveCounts(talk, { kind: "TALK", target: archivist.id,
      place: { kind: "GROUND", zone: archivist.zone, target: archivist.id } })).toBe(true);
    const samples = CONTENT.quests.ROCK_HOUNDS!.objectives.find(({ id }) => id === "SAMPLES")!;
    for (const place of [{ kind: "GROUND", zone: "FARADAY_STATION", target: "DOT_CALLOWAY" },
      { kind: "SPACE", target: "GANTRY_ROCKS" }] as const) {
      expect(objectiveCounts(samples, { kind: "GET", target: "IRON_CORE_SAMPLE", place })).toBe(true);
      expect(objectiveCounts(samples, { kind: "GET", target: "IRON_ORE", place })).toBe(false);
    }
  });

  test("an objective after another counts only once that one is met; a choice must be one offered", () => {
    const quest = CONTENT.questList.find(({ objectives }) => objectives.some(({ after }) => typeof after === "string"))!;
    const ordered = quest.objectives.find(({ after }) => typeof after === "string")!;
    const previous = quest.objectives.find(({ id }) => id === ordered.after)!;
    expect(objectiveOpen(quest, ordered, { [previous.id]: previous.count - 1 })).toBe(false);
    expect(objectiveOpen(quest, ordered, { [previous.id]: previous.count })).toBe(true);
    const counted = CONTENT.questList.find(({ objectives }) => objectives.length > 0 && objectives.every(({ count }) => count > 1) && objectives.every(({ after }) => after === undefined))!;
    const counts = (short: number) => Object.fromEntries(counted.objectives.map(({ id, count }) => [id, count - short]));
    expect(questComplete(counted.id, counts(1))).toBe(false);
    expect(questComplete(counted.id, counts(0))).toBe(true);
    const picks = (quest: { rewards: { choice?: readonly unknown[]; choiceUnlocks?: readonly unknown[] } }) => (quest.rewards.choice?.length ?? 0) + (quest.rewards.choiceUnlocks?.length ?? 0);
    const choosing = CONTENT.questList.find(quest => picks(quest) > 0)!, plain = CONTENT.questList.find(quest => picks(quest) === 0)!;
    expect(validChoice(choosing.id, 1)).toBe(true);
    expect(validChoice(choosing.id, rewardOptions(choosing.id).length)).toBe(false);
    expect(validChoice(choosing.id, null)).toBe(false);
    expect(validChoice(plain.id, null)).toBe(true);
  });
});
