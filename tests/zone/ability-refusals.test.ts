import { afterEach, expect, test } from "bun:test";
import { COMBAT } from "../../src/shared/rules";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { shardOf, standAt } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

/** An armed captain facing a drone five metres off, unable to be defeated by it. */
async function duel() {
  h = await startGame();
  const ada = await h.newPlayer("Ada"), zone = shardOf(h);
  ada.dev("zone.equip", { itemId: "CIRCUITBREAKER_PISTOL" });
  ada.dev("zone.god", { on: true });
  standAt(h, ada, [-2, 0, -25], Math.PI);
  const bot = zone.encounters.spawnDev(ada.id, "MAINTENANCE_DRONE", 1, [-2, 0, -30], 0, h.now());
  bot.entity.shields!.max = bot.entity.shields!.value = 1_000_000;
  const cast = (abilityId: string, targetId: string | null = bot.entity.id) => ada.command("cast", { abilityId, targetId });
  const fired = (id: string) => ada.all("action_start").filter(event => event.sourceId === ada.id && event.action.abilityId === id).length;
  return { ada, zone, bot, cast, fired };
}
const refused = (reason: string) => ({ status: "REJECTED", reason });

test("a press needs a target that exists, is in range and in front of the captain", async () => {
  const { ada, zone, cast, bot } = await duel();
  const distant = zone.encounters.spawnDev(ada.id, "MAINTENANCE_DRONE", 1, [-2, 0, -70], 0, h.now());
  expect(cast("FIRE", null)).toMatchObject(refused("NO_TARGET"));
  expect(cast("FIRE", "enemy-nobody")).toMatchObject(refused("INVALID_TARGET"));
  expect(cast("FIRE", distant.entity.id)).toMatchObject(refused("OUT_OF_RANGE"));
  standAt(h, ada, [-2, 0, -25], 0);
  h.advance(1000);
  expect(cast("FIRE", bot.entity.id)).toMatchObject(refused("NOT_FACING"));
  expect(ada.all("action_start").filter(event => event.sourceId === ada.id)).toEqual([]);
});

test("an ability outside the weapon in hand is refused, however real it is", async () => {
  const { cast, fired } = await duel();
  for (const abilityId of ["PUNCH", "CHARGED_SHOT", "NO_SUCH_ABILITY"]) expect(cast(abilityId)).toMatchObject(refused("NOT_IN_KIT"));
  expect(fired("PUNCH") + fired("CHARGED_SHOT")).toBe(0);
});

test("rapid casts of one ability land once: the Cycle refuses a second, a cooldown refuses a repeat", async () => {
  const { ada, cast, fired } = await duel();
  h.advance(1000);
  const burst = Array.from({ length: 5 }, () => cast("FIRE"));
  expect(burst.map(result => result.status)).toEqual(["APPLIED", "REJECTED", "REJECTED", "REJECTED", "REJECTED"]);
  expect(burst.slice(1).every(result => result.reason === "ON_CYCLE")).toBe(true);
  expect(fired("FIRE")).toBe(1);
  // Disruptor Round is off the Cycle but on its own cooldown.
  expect(cast("DISRUPTOR_ROUND").status).toBe("APPLIED");
  h.advance(1000);
  expect(cast("DISRUPTOR_ROUND")).toMatchObject(refused("ON_COOLDOWN"));
  expect(ada.all("combat_hit").filter(hit => hit.sourceId === ada.id)).toHaveLength(2);
  h.advance(12_000);
  expect(cast("DISRUPTOR_ROUND").status).toBe("APPLIED");
});

test("a press just before the Cycle frees is held and fires the moment it can; earlier ones are refused", async () => {
  const { ada, cast, fired } = await duel();
  h.advance(1000);
  expect(cast("FIRE").status).toBe("APPLIED");
  const cycle = ada.take("combat", combat => !!combat.cycle).cycle!;
  h.advance(cycle.endsAt - h.now() - COMBAT.inputQueueMs - 100);
  expect(cast("FIRE")).toMatchObject(refused("ON_CYCLE"));
  h.advance(150);
  const held = cast("FIRE");
  expect(held).toMatchObject({ status: "QUEUED", startAt: cycle.endsAt });
  expect(fired("FIRE")).toBe(1);
  h.advance(cycle.endsAt - h.now() - 1);
  expect(fired("FIRE")).toBe(1);
  h.advance(100);
  expect(fired("FIRE")).toBe(2);
});
