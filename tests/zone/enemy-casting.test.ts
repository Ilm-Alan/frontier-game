// Enemy casting, summons and phases, through the real shard: an interruptible cast stopped by a captain's interrupt (its lockout
// respected) and one that cannot be; a burn that ticks and a debuff that lowers a stat on a captain; an enemy that mends and
// enrages itself; an enemy's interruption that ends a captain's charge or channel and locks it, shown on the bar; pushback (its
// arithmetic, its cap, and only where enabled); adds that share the fight and leave with their summoner; a phase swap that
// fires its opening cast once.
import { afterAll, afterEach, expect, test } from "bun:test";
import { barLayout } from "../../src/client/hud/bar";
import { resolveKit } from "../../src/shared/abilities";
import { CONTENT } from "../../src/shared/content";
import { PUSHBACK, MAX_ADDS, COMBAT, channelPushbackMs, enemyStats, phaseAttacks, pushbackMs } from "../../src/shared/rules";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import type { EnemyVerb } from "../../src/shared/enemy-verbs";
import type { Bot } from "../../src/server/zone/encounters";
import { captain, startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { shardOf, standAt } from "../harness/zone";

let game: Harness | undefined, visitors = 100;
const roster: ScriptedClient[] = [];
afterAll(() => game?.stop());
afterEach(() => {
  for (const client of roster.splice(0)) {
    client.dev("zone.clear");
    client.close();
  }
  game?.advance(100);
});

const at = (x: number, y: number, z: number): Vec3 => [x, y, z];

/** A captain at the origin with the dev casting pistol, and `enemyId` six metres ahead of them in their fight. */
async function arena(enemyId: string, options: { position?: Vec3; fight?: boolean } = {}) {
  game ??= await startGame();
  const h = game, ada = await h.newPlayer(captain("Ada", visitors++)), shard = shardOf(h);
  roster.push(ada);
  ada.dev("zone.equip", { itemId: "DEV_CASTING_PISTOL" });
  standAt(h, ada, at(0, 0, 0), 0);
  const { ids: [id] } = ada.dev("zone.spawn", { enemyId, level: 1, position: options.position ?? at(0, 0, 6) }) as { ids: string[] };
  const bot = shard.encounters.bots.get(id!)!, player = shard.players.get(ada.id)!;
  if (options.fight !== false) shard.encounters.engage(bot, ada.id, h.now());
  h.advance(200);
  return { h, ada, shard, bot, player };
}
/** Makes `verb` the enemy's next telegraph, due now. */
function force(bot: Bot, verb: EnemyVerb) {
  bot.next = phaseAttacks(bot.enemy, bot.phase).findIndex(attack => attack.verb === verb);
  bot.nextHit = 0;
}
/** Runs the shard until `done` holds, at most `ms`. */
function until(h: Harness, done: () => boolean, ms = 6000) {
  for (let spent = 0; spent < ms && !done(); spent += 100) h.advance(100);
  expect(done()).toBe(true);
}
const interrupt = (ada: ScriptedClient, bot: Bot) => ada.command("cast", { abilityId: "DEV_INTERRUPT_SHOT", targetId: bot.entity.id });

test("an interruptible cast is stopped by an interrupt and its lockout is respected", async () => {
  const { h, ada, bot } = await arena("DEV_CASTER_TESTER");
  force(bot, "FLOOD");
  until(h, () => bot.windup?.attack.verb === "FLOOD");
  const cast = bot.entity.cast!;
  expect(cast).toMatchObject({ abilityId: "FLOOD", mobile: false });
  expect(cast.endAt - cast.startAt).toBe(3000);
  expect(interrupt(ada, bot)).toMatchObject({ status: "APPLIED" });
  h.advance(100);
  expect(bot.windup).toBeUndefined();
  expect(bot.entity.cast).toBeNull();
  expect(bot.locked.FLOOD).toBeGreaterThanOrEqual(h.now() - 200 + COMBAT.interruptLockoutMs);
  // Due again at once, it still will not cast it: the other attack goes instead, until the lock lapses.
  force(bot, "FLOOD");
  until(h, () => !!bot.windup);
  expect(bot.windup!.attack.verb).toBe("SPRAY");
  // Held back from the other attack too, only the lock lapsing opens FLOOD again.
  bot.windup = undefined;
  bot.entity.cast = null;
  bot.locked.SPRAY = Infinity;
  h.advance(COMBAT.interruptLockoutMs);
  force(bot, "FLOOD");
  until(h, () => !!bot.windup);
  expect(bot.windup!.attack.verb).toBe("FLOOD");
});

test("an uninterruptible cast is not stopped by an interrupt", async () => {
  const { h, ada, bot } = await arena("DEV_CASTER_TESTER");
  force(bot, "SPRAY");
  until(h, () => bot.windup?.attack.verb === "SPRAY");
  const actionId = bot.windup!.actionId;
  expect(interrupt(ada, bot)).toMatchObject({ status: "APPLIED" });
  h.advance(300);
  expect(bot.windup?.actionId).toBe(actionId);
  expect(bot.locked.SPRAY).toBeUndefined();
  until(h, () => !bot.windup);
  expect(bot.entity.cast).toBeNull();
});

test("a burn from an enemy's cast ticks on a captain, steady and never a crit, and a debuff lowers their Power until it ends", async () => {
  const { h, ada, shard, bot, player } = await arena("DEV_CASTER_TESTER");
  const power = player.stats.power;
  force(bot, "FLOOD");
  until(h, () => player.combat.statuses.some(status => status.id === "DOT"));
  // It casts nothing more, so what it laid runs its course.
  bot.locked = { FLOOD: Infinity, SPRAY: Infinity };
  const burn = player.combat.statuses.find(status => status.id === "DOT")!;
  expect(burn).toMatchObject({ abilityId: "FLOOD", sourceId: bot.entity.id, enemy: true, ticks: 4 });
  // Weakened: the Power the captain's hits are rolled with is lower, by what the status says.
  const weakened = player.combat.statuses.find(status => status.id === "WEAKENED")!;
  expect(weakened).toMatchObject({ stat: "power", amount: -0.3, enemy: true });
  expect(player.stats.power).toBeLessThan(power);
  const ticks = () => ada.all("combat_hit").filter(hit => hit.periodic && hit.abilityId === "FLOOD");
  const before = ticks().length;
  h.advance(3100);
  h.advance(3300);
  const landed = ticks().slice(before);
  expect(landed.length).toBeGreaterThanOrEqual(2);
  // Each tick is the coefficient times what its attacks deal, after Armour: the same every time.
  const expected = enemyStats(bot.enemy, 1).damage.attack * 0.5 * (1 - player.stats.armorReduction);
  for (const tick of landed) {
    expect(tick.crit).toBe(false);
    expect(tick.amount).toBeCloseTo(expected, 6);
  }
  expect(shard.players.get(ada.id)!.combat.statuses.find(status => status.id === "DOT")!.ticks).toBeLessThan(4);
  // The debuff runs 10 s; ended, the stat is back.
  h.advance(5000);
  expect(player.combat.statuses.some(status => status.id === "WEAKENED")).toBe(false);
  expect(player.stats.power).toBe(power);
});

test("an enemy's cast that lays no ground mends it, and one that is not interruptible enrages it", async () => {
  const { h, ada, bot } = await arena("DEV_ENRAGER_TESTER");
  const shields = bot.entity.shields!;
  shields.value = shields.max / 2;
  force(bot, "CUTTER_LUNGE");
  until(h, () => bot.windup?.attack.verb === "CUTTER_LUNGE");
  // Groundless: the cast goes out without a ground and nothing is struck; the cast bar alone shows it.
  expect(bot.entity.cast).toMatchObject({ abilityId: "CUTTER_LUNGE" });
  expect(bot.entity.cast!.shape).toBeUndefined();
  // Broken, it mends nothing.
  expect(interrupt(ada, bot)).toMatchObject({ status: "APPLIED" });
  h.advance(3000);
  expect(shields.value).toBe(shields.max / 2);
  // Cast through, it mends a share of what its attacks deal.
  bot.locked = {};
  force(bot, "CUTTER_LUNGE");
  until(h, () => bot.windup?.attack.verb === "CUTTER_LUNGE");
  until(h, () => !bot.windup, 4000);
  const mended = bot.entity.shields!;
  expect(mended.value - shields.max / 2).toBeCloseTo(100 * enemyStats(bot.enemy, 1).damage.attack, 6);
  // The enrage cannot be interrupted, and raises its Power.
  force(bot, "SWEEP");
  until(h, () => bot.windup?.attack.verb === "SWEEP");
  interrupt(ada, bot);
  until(h, () => !bot.windup, 3000);
  const enrage = bot.entity.statuses!.find(status => status.id === "BOLSTERED")!;
  expect(enrage).toMatchObject({ stat: "power", amount: 0.5, abilityId: "SWEEP" });
});

test("an enemy's interruption ends a captain's charge, locks the ability for its lockout and the bar shows it", async () => {
  const { h, ada, bot, player } = await arena("DEV_INTERRUPTER_TESTER");
  force(bot, "BURST");
  until(h, () => bot.windup?.attack.verb === "BURST");
  // Charge a shot that is still under way when the burst lands.
  h.advance(Math.max(0, bot.windup!.endAt - h.now() - 1200));
  expect(ada.command("cast", { abilityId: "DEV_CHARGED_SHOT", targetId: bot.entity.id })).toMatchObject({ status: "APPLIED" });
  expect(player.combat.cast?.abilityId).toBe("DEV_CHARGED_SHOT");
  until(h, () => !bot.windup, 3000);
  // Its blow is judged where the captain stood as it landed, a moment later.
  h.advance(400);
  expect(player.combat.cast).toBeNull();
  const lock = player.combat.cooldowns.DEV_CHARGED_SHOT!;
  expect(lock.locked).toBe(true);
  expect(lock.endsAt - lock.startAt).toBe(6000);
  // Pressed again, it is refused until the lockout is over.
  expect(ada.command("cast", { abilityId: "DEV_CHARGED_SHOT", targetId: bot.entity.id })).toMatchObject({ status: "REJECTED", reason: "ON_COOLDOWN" });
  const slot = barLayout(player.combat, h.now(), resolveKit("DEV_CASTING_PISTOL")!).find(entry => entry.abilityId === "DEV_CHARGED_SHOT")!;
  expect(slot).toMatchObject({ state: "BLOCKED" });
  expect(slot.sweep).toBeGreaterThan(0.9);
  // Nothing under way: an interruption does nothing to a captain.
  expect(barLayout(player.combat, h.now(), resolveKit("DEV_CASTING_PISTOL")!).find(entry => entry.abilityId === "FIRE")!.state).not.toBe("BLOCKED");
});

test("an enemy's interruption also ends a channel, and holds the Cycle for an ability that rides it", async () => {
  const { h, ada, bot, player } = await arena("DEV_INTERRUPTER_TESTER");
  expect(ada.command("cast", { abilityId: "DEV_CHANNEL", targetId: null })).toMatchObject({ status: "APPLIED" });
  expect(player.combat.cast).toMatchObject({ abilityId: "DEV_CHANNEL", channel: true });
  force(bot, "BURST");
  until(h, () => player.combat.cast === null, 5000);
  const lock = player.combat.cooldowns.DEV_CHANNEL!;
  expect(lock.locked).toBe(true);
  expect(player.combat.cycle.endsAt).toBeGreaterThanOrEqual(lock.endsAt - 100);
});

test("pushback delays a charge by half a second for each of its first two hits and no more, and only where enabled", async () => {

  expect([0, 1, 2, 3, 9].map(pushbackMs)).toEqual([500, 500, 0, 0, 0]);
  // Through the shard: a lunge that pushes back delays the charge hit by hit.
  const { h, ada, shard, bot, player } = await arena("DEV_INTERRUPTER_TESTER");
  expect(ada.command("cast", { abilityId: "DEV_CHARGED_SHOT", targetId: bot.entity.id })).toMatchObject({ status: "APPLIED" });
  const started = player.combat.cast!.endAt;
  const hit = (verb: string) => shard["enemyHit"](bot, ada.id, h.now(), verb);
  hit("LUNGE");
  expect(player.combat.cast!.endAt - started).toBeCloseTo(500, 6);
  hit("LUNGE");
  expect(player.combat.cast!.endAt - started).toBeCloseTo(1000, 6);
  for (let i = 0; i < 10; i++) hit("LUNGE");
  expect(player.combat.cast!.endAt - started).toBeCloseTo(1000, 6);
  // The enemy's own auto does not push back (only its lunge does).
  hit(bot.enemy.auto.verb);
  expect(player.combat.cast!.endAt - started).toBeCloseTo(1000, 6);
  // A new charge counts its hits afresh.
  player.combat.cast = null;
  h.advance(2100);
  expect(ada.command("cast", { abilityId: "DEV_CHARGED_SHOT", targetId: bot.entity.id })).toMatchObject({ status: "APPLIED" });
  const again = player.combat.cast!.endAt;
  hit("LUNGE");
  expect(player.combat.cast!.endAt - again).toBeCloseTo(500, 6);
});

test("a hit on a channel takes a quarter of the time it has left", async () => {
  expect(channelPushbackMs(4000)).toBe(1000);
  expect(channelPushbackMs(-5)).toBe(0);
  const { h, ada, shard, bot, player } = await arena("DEV_INTERRUPTER_TESTER");
  expect(ada.command("cast", { abilityId: "DEV_CHANNEL", targetId: null })).toMatchObject({ status: "APPLIED" });
  const hit = () => shard["enemyHit"](bot, ada.id, h.now(), "LUNGE");
  const remaining = () => player.combat.cast!.endAt - h.now();
  const first = remaining();
  hit();
  expect(remaining()).toBeCloseTo(first * (1 - PUSHBACK.channel), 6);
  // Each hit takes a quarter of what is left then: the second is a quarter of the rest.
  const second = remaining();
  hit();
  expect(remaining()).toBeCloseTo(second * (1 - PUSHBACK.channel), 6);
  // The channel ends with its shortened time.
  h.advance(remaining() + 100);
  expect(player.combat.cast).toBeNull();
});

test("an enemy that pushes back on everything it deals delays the charge with its auto too", async () => {
  const { h, ada, shard, bot, player } = await arena("DEV_ENRAGER_TESTER");
  expect(ada.command("cast", { abilityId: "DEV_CHARGED_SHOT", targetId: bot.entity.id })).toMatchObject({ status: "APPLIED" });
  const started = player.combat.cast!.endAt;
  shard["enemyHit"](bot, ada.id, h.now(), bot.enemy.auto.verb);
  expect(player.combat.cast!.endAt - started).toBeCloseTo(500, 6);
});

test("a hit a Barrier soaks whole causes no pushback and no Feedback; one that gets through does", async () => {
  const { h, ada, shard, bot, player } = await arena("DEV_ENRAGER_TESTER");
  expect(ada.command("cast", { abilityId: "DEV_CHARGED_SHOT", targetId: bot.entity.id })).toMatchObject({ status: "APPLIED" });
  const started = player.combat.cast!.endAt, feedback = () => ada.all("combat_hit").filter(hit => hit.abilityId === "FEEDBACK").length;
  player.stats.mod.feedback = 1;
  const barrier = { id: "BARRIER", abilityId: "DEV_BARRIER", sourceId: ada.id, startAt: h.now(), endsAt: h.now() + 60_000, amount: 1e9 };
  player.combat.statuses.push(barrier);
  const before = feedback(), shields = player.combat.shields.value;
  shard["enemyHit"](bot, ada.id, h.now(), bot.enemy.auto.verb);
  expect(player.combat.cast!.endAt).toBe(started);
  expect(feedback()).toBe(before);
  expect(player.combat.shields.value).toBe(shields);
  // A Barrier that gives out partway lets the rest through: it pushes back and Feedback returns the share that got past.
  barrier.amount = 0.5;
  shard["enemyHit"](bot, ada.id, h.now(), bot.enemy.auto.verb);
  expect(player.combat.cast!.endAt - started).toBeCloseTo(500, 6);
  expect(feedback()).toBe(before + 1);
  const returned = ada.all("combat_hit").filter(hit => hit.abilityId === "FEEDBACK").at(-1)!;
  const taken = shields - player.combat.shields.value;
  expect(taken).toBeGreaterThan(0);
  expect(returned.amount).toBeCloseTo(taken, 1);
});

test("adds share the fight, give nothing unless configured, and leave when their summoner falls or leashes or their time is up", async () => {
  const { h, ada, shard, bot, player } = await arena("DEV_SUMMONER_TESTER");
  const adds = () => [...shard.encounters.bots.values()].filter(other => other.add?.summoner === bot.entity.id);
  force(bot, "SLAM");
  until(h, () => bot.windup?.attack.verb === "SLAM");
  expect(adds()).toHaveLength(0);
  until(h, () => !bot.windup, 3000);
  expect(adds()).toHaveLength(3);
  for (const add of adds()) {
    expect(add.enemy.id).toBe("DEV_ADD");
    expect(Math.hypot(add.entity.motion.position[0] - bot.entity.motion.position[0], add.entity.motion.position[2] - bot.entity.motion.position[2])).toBeLessThanOrEqual(3.01);
    // Shared aggro: they are in its fight, against the captain, at once.
    expect(add.threat.has(ada.id)).toBe(true);
    expect(add.target).toBe(ada.id);
    expect(add.add!.rewards).toBe(false);
  }
  // Killed, an add gives no XP and no loot.
  const xp = player.c.xp, [first] = adds();
  shard["defeatBot"](first!, h.now());
  expect(first!.entity.kind).toBe("CORPSE");
  expect(player.c.xp).toBe(xp);
  expect([...first!.loot.values()].flat().filter(Boolean)).toHaveLength(0);
  // A summoner called again fills up to its room and no more.
  for (let i = 0; i < 5; i++) {
    bot.locked = {};
    force(bot, "SLAM");
    until(h, () => bot.windup?.attack.verb === "SLAM");
    until(h, () => !bot.windup, 3000);
  }
  expect(adds().filter(add => add.entity.kind === "ENEMY").length).toBeLessThanOrEqual(MAX_ADDS);
  // Their time is up: they fade.
  h.advance(21_000);
  expect(adds().filter(add => add.entity.kind === "ENEMY")).toHaveLength(0);
});

test("adds despawn when their summoner leashes", async () => {
  const { h, shard, bot } = await arena("DEV_SUMMONER_TESTER");
  const adds = () => [...shard.encounters.bots.values()].filter(other => other.add?.summoner === bot.entity.id);
  force(bot, "SLAM");
  until(h, () => adds().length === 3);
  shard.encounters["evade"](bot, h.now());
  expect(adds()).toHaveLength(0);
});

test("a phase swaps its attack list at its threshold, and its opening cast fires once", async () => {
  const { h, ada, bot } = await arena("DEV_PHASED_BOSS");
  const shields = bot.entity.shields!, castsOf = (verb: string) => ada.all("action_start").filter(event => event.sourceId === bot.entity.id && event.action.abilityId === verb).length;
  expect(bot.phase).toBe(0);
  h.advance(100);
  expect(bot.phase).toBe(0);
  shields.value = shields.max * 0.65;
  h.advance(100);
  expect(bot.phase).toBe(1);
  expect(phaseAttacks(bot.enemy, bot.phase).map(attack => attack.verb)).toEqual(["QUAKE"]);
  // The opening cast goes first, once, and belongs to no list.
  until(h, () => bot.windup?.attack.verb === "MAGNETIC_HOOK");
  expect(bot.windup!.index).toBe(-1);
  until(h, () => !bot.windup, 3000);
  expect(bot.transitions).toHaveLength(0);
  // Nothing in the base list is cast now: its hook is gone, and the opening cast never repeats.
  for (let i = 0; i < 40; i++) {
    bot.nextHit = 0;
    h.advance(100);
    if (bot.windup) expect(bot.windup.attack.verb).toBe("QUAKE");
  }
  expect(castsOf("MAGNETIC_HOOK")).toBe(1);
  expect(castsOf("HOOK")).toBe(0);
  // Deeper, the list swaps again; healed back up, no phase is undone.
  shields.value = shields.max * 0.3;
  h.advance(100);
  expect(bot.phase).toBe(2);
  expect(phaseAttacks(bot.enemy, bot.phase).map(attack => attack.verb)).toEqual(["QUAKE", "HOOK"]);
  shields.value = shields.max;
  h.advance(300);
  expect(bot.phase).toBe(2);
  expect(castsOf("MAGNETIC_HOOK")).toBe(1);
});

/** The summon of the dev summoner's first attack, with `rewards` as given. */
function summonSpec(rewards: boolean) {
  const { lifetime: _lifetime, rewards: _rewards, ...spec } = CONTENT.enemies.DEV_SUMMONER_TESTER!.attacks[0]!.summon!;
  return { ...spec, ...(rewards ? { rewards: true as const } : {}) };
}

test("the summon cap counts only the adds still alive, so fallen adds free their places", async () => {
  const { h, ada, shard, bot } = await arena("DEV_SUMMONER_TESTER");
  const call = () => shard.encounters["summon"](bot, summonSpec(false), ada.id, h.now());
  const adds = () => [...shard.encounters.bots.values()].filter(other => other.add?.summoner === bot.entity.id);
  const living = () => adds().filter(add => add.entity.kind === "ENEMY");
  for (let i = 0; i < 4; i++) call();
  // Three, three, two (the room left), then none.
  expect(living()).toHaveLength(MAX_ADDS);
  for (const add of living().slice(0, 3)) shard["defeatBot"](add, h.now());
  expect(living()).toHaveLength(MAX_ADDS - 3);
  expect(adds()).toHaveLength(MAX_ADDS);
  // Their wrecks lie there still, and take no room: three more come at once.
  call();
  expect(living()).toHaveLength(MAX_ADDS);
});

test("when the summoner falls its living adds go, and the wreck of one that gives rewards stays for its loot", async () => {
  const { h, ada, shard, bot } = await arena("DEV_SUMMONER_TESTER");
  const adds = () => [...shard.encounters.bots.values()].filter(other => other.add?.summoner === bot.entity.id);
  shard.encounters["summon"](bot, summonSpec(true), ada.id, h.now());
  shard.encounters["summon"](bot, summonSpec(false), ada.id, h.now());
  const [paid, unpaid] = [adds().find(add => add.add!.rewards)!, adds().find(add => !add.add!.rewards)!];
  const alive = adds().filter(add => add !== paid && add !== unpaid);
  expect(alive.length).toBe(4);
  shard["defeatBot"](paid, h.now());
  shard["defeatBot"](unpaid, h.now());
  shard["defeatBot"](bot, h.now());
  expect(adds()).toEqual([paid]);
  expect(paid.entity.kind).toBe("CORPSE");
  for (const gone of [unpaid, ...alive]) expect(shard.encounters.bots.has(gone.entity.id)).toBe(false);
});

test("a tick that crosses several phase thresholds opens each crossed phase, in order", async () => {
  const { h, ada, bot } = await arena("DEV_PHASED_BOSS");
  // The second phase opens with a cast of its own too (the dev boss's second phase carries none).
  const [first, second] = bot.enemy.phases!;
  const opening = { verb: "LUNGE", shape: { kind: "LINE", length: 3, width: 1.2 }, interruptible: false } as const;
  bot.enemy = { ...bot.enemy, phases: [first!, { ...second!, transition: opening }] };
  const verbs = () => ada.all("action_start").filter(event => event.sourceId === bot.entity.id).map(event => event.action.abilityId);
  // From the base list straight past both thresholds in one tick.
  bot.entity.shields!.value = bot.entity.shields!.max * 0.2;
  h.advance(100);
  expect(bot.phase).toBe(2);
  // The first opening cast is already winding up; the second waits its turn behind it.
  expect([bot.windup?.attack.verb, ...bot.transitions.map(attack => attack.verb)]).toEqual(["MAGNETIC_HOOK", "LUNGE"]);
  until(h, () => verbs().includes("LUNGE"), 8000);
  expect(verbs().filter(verb => verb === "MAGNETIC_HOOK" || verb === "LUNGE")).toEqual(["MAGNETIC_HOOK", "LUNGE"]);
  expect(bot.transitions).toHaveLength(0);
});
