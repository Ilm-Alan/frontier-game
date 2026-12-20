import { afterAll, afterEach, expect, test } from "bun:test";
import { countItem } from "../../src/shared/loadout";
import { CONTENT } from "../../src/shared/content";
import { foodReplaced, consumable, CONSUMABLE_COOLDOWN_SECONDS } from "../../src/shared/consumables";
import { characterStats } from "../../src/shared/rules";
import { captain as nameFor, startGame } from "../harness/game";
import { shardOf } from "../harness/zone";
import type { Harness, ScriptedClient } from "../harness";

// Jolts and Tonics share a cooldown per type; food and drink run one per kind, in slots by level, and
// count down only while logged in.
// One booted game serves the file: each test brings its own captain and disconnects them afterwards.
let h: Harness | undefined, visitors = 0;
const roster: ScriptedClient[] = [];
afterAll(() => h?.stop());
afterEach(() => {
  for (const client of roster.splice(0)) client.close();
  h?.advance(100);
});

async function captain() {
  h ??= await startGame();
  const client = await h.newPlayer(nameFor("Ada", visitors++)), shard = shardOf(h);
  roster.push(client);
  return { client, shard, player: () => shard.players.get(client.id)! };
}
function use(client: ScriptedClient, itemId: string) {
  const { instanceIds } = client.dev("zone.give", { itemId }) as { instanceIds: string[] };
  return client.command("item_use", { instanceId: instanceIds[0]! });
}
const foods = (statuses: readonly { id: string; abilityId?: string }[]) =>
  statuses.filter(({ id }) => id === "FOOD").map(({ abilityId }) => abilityId);

test("a Jolt restores its amount, and every Jolt waits out the one shared cooldown", async () => {
  const { client, player } = await captain();
  const p = player(), before = p.combat.shields.max / 2, effect = consumable("SHIELD_JOLT")!.effect;
  if (effect.kind !== "JOLT") throw new Error("Expected a Jolt");
  p.combat.shields.value = before;
  p.combat.shields.asOf = h!.now();
  expect(use(client, "SHIELD_JOLT").status).not.toBe("REJECTED");
  expect(p.combat.shields.value).toBeCloseTo(Math.min(p.combat.shields.max, before + effect.amount));
  expect(p.c.cooldowns.JOLT!.endsAt - h!.now()).toBe(CONSUMABLE_COOLDOWN_SECONDS.JOLT * 1000);
  expect(use(client, "ENERGY_JOLT")).toMatchObject({ status: "REJECTED", reason: "ON_COOLDOWN" });
  // A Tonic has its own cooldown.
  expect(use(client, "BULKHEAD_TONIC").status).not.toBe("REJECTED");
});

test("a Focus-restoring Jolt restores only an SMG's missing Focus, and refusals preserve the item and cooldown", async () => {
  const { client, player } = await captain(), p = player(), effect = consumable("FOCUS_JOLT")!.effect;
  if (effect.kind !== "JOLT") throw new Error("Expected a Jolt");
  client.dev("zone.equip", { itemId: "BAYWARD_PULSE_GUN" });
  const { instanceIds } = client.dev("zone.give", { itemId: "FOCUS_JOLT" }) as { instanceIds: string[] };
  const drink = () => client.command("item_use", { instanceId: instanceIds[0]! });
  const refused = (reason = "NO_EFFECT") => {
    expect(drink()).toMatchObject({ status: "REJECTED", reason });
    expect(countItem(p.c, "FOCUS_JOLT")).toBe(1);
    expect(p.c.cooldowns.JOLT).toBeUndefined();
  };
  expect(p.resources.FOCUS!.value).toBe(CONTENT.resources.FOCUS!.max);
  refused("FULL_FOCUS");
  p.resources.FOCUS!.value = 0;
  p.resources.FOCUS!.asOf = h!.now();
  client.dev("zone.equip", { itemId: "FERRYLIGHT_PISTOL" });
  expect(p.combat.meters.FOCUS).toBeUndefined();
  refused();
  expect(p.resources.FOCUS!.value).toBe(0);
  expect(client.command("unequip", { slot: "WEAPON" }).status).toBe("APPLIED");
  expect(p.combat.meters.FOCUS).toBeUndefined();
  refused();
  expect(p.resources.FOCUS!.value).toBe(0);
  client.dev("zone.equip", { itemId: "BAYWARD_PULSE_GUN" });
  expect(p.combat.meters.FOCUS?.value).toBe(0);
  expect(drink().status).toBe("APPLIED");
  expect(p.resources.FOCUS!.value).toBe(effect.amount);
  expect(countItem(p.c, "FOCUS_JOLT")).toBe(0);
  expect(p.c.cooldowns.JOLT!.endsAt - h!.now()).toBe(CONSUMABLE_COOLDOWN_SECONDS.JOLT * 1000);
  h!.jump(CONSUMABLE_COOLDOWN_SECONDS.JOLT * 1000);
  p.resources.FOCUS!.value = CONTENT.resources.FOCUS!.max - 5;
  p.resources.FOCUS!.asOf = h!.now();
  expect(use(client, "FOCUS_JOLT").status).toBe("APPLIED");
  expect(p.resources.FOCUS!.value).toBe(CONTENT.resources.FOCUS!.max);
  expect(countItem(p.c, "FOCUS_JOLT")).toBe(0);
});

test("a Tonic adds its flat bonus on top of the curves until it ends, and Tonics share their cooldown", async () => {
  const { client, player } = await captain();
  const p = player(), base = p.stats.haste, tonic = consumable("QUICKWIRE_TONIC")!.effect;
  if (tonic.kind !== "TONIC") throw new Error("Expected a Tonic");
  expect(use(client, "QUICKWIRE_TONIC").status).not.toBe("REJECTED");
  expect(p.combat.haste).toBeCloseTo(base + tonic.amount);
  expect(p.combat.statuses).toContainEqual(expect.objectContaining({ id: "TONIC", abilityId: "QUICKWIRE_TONIC" }));
  expect(use(client, "SLEDGE_TONIC")).toMatchObject({ status: "REJECTED", reason: "ON_COOLDOWN" });
  h!.jump(19_900);
  expect(p.combat.haste).toBeCloseTo(base + tonic.amount);
  h!.advance(100);
  expect(p.combat.haste).toBeCloseTo(base);
  expect(p.combat.statuses.some(({ id }) => id === "TONIC")).toBe(false);
});

test("food and drink go through the curves, one of each kind at once from level 1, and say what they replace", async () => {
  const { client, player } = await captain();
  const p = player();
  expect(use(client, "FARADAY_BREAKFAST").status).not.toBe("REJECTED");
  expect(p.stats.hasteRating).toBe(characterStats(1, null, [], ["FARADAY_BREAKFAST"]).hasteRating);
  expect(p.stats.haste).toBeCloseTo(characterStats(1, null, [], ["FARADAY_BREAKFAST"]).haste);
  // A Bake and a Preserve run beside the Tea at level 1, with no cooldown in the way.
  expect(foodReplaced(p.c.buffs, "SHIPS_BISCUIT")).toBeNull();
  expect(use(client, "SHIPS_BISCUIT").status).not.toBe("REJECTED");
  expect(use(client, "TYCHO_PLUM").status).not.toBe("REJECTED");
  expect(foods(p.combat.statuses).sort()).toEqual(["FARADAY_BREAKFAST", "SHIPS_BISCUIT", "TYCHO_PLUM"]);
  expect(p.stats.maxShields).toBe(characterStats(1, null, [], ["FARADAY_BREAKFAST", "SHIPS_BISCUIT", "TYCHO_PLUM"]).maxShields);
  // A new one of a running kind replaces only its own kind.
  expect(foodReplaced(p.c.buffs, "GANTRY_PIE")?.itemId).toBe("SHIPS_BISCUIT");
  expect(use(client, "GANTRY_PIE").status).not.toBe("REJECTED");
  expect(foods(p.combat.statuses).sort()).toEqual(["FARADAY_BREAKFAST", "GANTRY_PIE", "TYCHO_PLUM"]);
  expect(p.c.buffs.map(({ itemId }) => itemId).sort()).toEqual(["FARADAY_BREAKFAST", "GANTRY_PIE", "TYCHO_PLUM"]);
  expect(Object.keys(p.c.cooldowns)).toEqual([]);
});

test("defeat ends food, drink and Tonics alike", async () => {
  const { client, player } = await captain();
  use(client, "TYCHO_PLUM");
  use(client, "LAMPLIGHTER_TONIC");
  client.dev("zone.defeat");
  const p = player();
  expect(p.combat.defeated).toBe(true);
  expect(p.c.buffs).toEqual([]);
  expect(foods(p.combat.statuses)).toEqual([]);
});

test("a buff right-clicked off ends at once, its cooldown standing; a held captain can end their own field but no control", async () => {
  const { client, player } = await captain();
  const p = player();
  use(client, "TYCHO_PLUM");
  const fed = p.combat.haste;
  use(client, "QUICKWIRE_TONIC");
  expect(p.combat.haste).toBeGreaterThan(fed);
  expect(client.command("buff_cancel", { itemId: "QUICKWIRE_TONIC" }).status).toBe("APPLIED");
  expect(p.combat.haste).toBeCloseTo(fed);
  expect(p.c.buffs.map(({ itemId }) => itemId)).toEqual(["TYCHO_PLUM"]);
  expect(p.combat.statuses.map(({ id }) => id)).toEqual(["FOOD"]);
  expect(p.c.cooldowns.TONIC!.endsAt).toBeGreaterThan(h!.now());
  // One already gone (it ran out as the click flew) is taken quietly, and changes nothing.
  expect(client.command("buff_cancel", { itemId: "QUICKWIRE_TONIC" }).status).toBe("APPLIED");
  expect(p.c.buffs.map(({ itemId }) => itemId)).toEqual(["TYCHO_PLUM"]);
  // Isolation Field holds its own caster, who may still drop it; a control laid on them is not theirs to end.
  const now = h!.now();
  p.combat.statuses.push({ id: "ISOLATION_FIELD", abilityId: "ISOLATION_FIELD", sourceId: p.id, startAt: now, endsAt: now + 5000 },
    { id: "ROOTED", sourceId: "enemy", startAt: now, endsAt: now + 5000 });
  expect(client.command("buff_cancel", { status: "ROOTED" }).status).toBe("REJECTED");
  expect(client.command("buff_cancel", { status: "ISOLATION_FIELD" }).status).toBe("APPLIED");
  expect(p.combat.statuses.map(({ id }) => id).sort()).toEqual(["FOOD", "ROOTED"]);
});

test("food and drink count down only while their captain is logged in", async () => {
  const { client, player } = await captain();
  use(client, "TYCHO_PLUM");
  h!.jump(60_000);
  client.close();
  // The captain stays in the world, so the clock counts, for the ten seconds after the drop.
  h!.advance(10_000);
  h!.jump(600_000);
  const again = h!.connect((await h!.login(`player_${client.name.toLowerCase()}`)).identity);
  again.take("session_ready");
  const plum = player().c.buffs.find(({ itemId }) => itemId === "TYCHO_PLUM")!;
  expect(plum.endsAt - h!.now()).toBeCloseTo(30 * 60_000 - 70_000, -3);
  expect(player().combat.statuses).toContainEqual(expect.objectContaining({ id: "FOOD", abilityId: "TYCHO_PLUM", endsAt: plum.endsAt }));
  h!.wallClock += plum.endsAt - h!.now() - 200;
  h!.clock = plum.endsAt - 200;
  h!.advance(100);
  expect(foods(player().combat.statuses)).toEqual(["TYCHO_PLUM"]);
  h!.advance(100);
  expect(foods(player().combat.statuses)).toEqual([]);
  expect(player().c.buffs).toEqual([]);
});
