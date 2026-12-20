import { afterAll, afterEach, expect, test } from "bun:test";
import { Serial } from "../../src/server/shard/serial";
import { Combat, newResources } from "../../src/server/zone/combat";
import { ControlReturns } from "../../src/server/zone/control";
import { costAmount, costOf, effectOf, resolveKit, resourceAt, statusDefinition, type Kit } from "../../src/shared/abilities";
import { CONTENT } from "../../src/shared/content";
import { BoxIndex } from "../../src/shared/collision";
import type { CombatHit, Status } from "../../src/shared/protocol/zone";
import { COMBAT, combatRadius, hitDamage, landedHit } from "../../src/shared/rules";
import { RADIUS } from "../../src/shared/ground";
import { captain, startGame } from "../harness/game";
import type { Harness } from "../harness";
import { enemyTarget, shardOf, standAt } from "../harness/zone";
import { SEEN_LIMIT_MS } from "../../src/shared/rewind";
import type { Vec3 } from "../../src/shared/protocol";
import { launcherKit } from "../launcher-fixture";
import { barLayout } from "../../src/client/hud/bar";
let h: Harness | undefined;
afterEach(() => { h?.stop(); h = undefined; });

// The weapon-range tests drive their own Combat over one shared booted game. Each test gets two new characters (their
// own range dummy included) and disconnects them afterwards, so no test sees another's players, enemies or statuses.
let game: Harness | undefined, visitors = 0;
const roster: { close(): void }[] = [];
afterAll(() => game?.stop());
/** Upkeep as authored: its share of the bar, channel seconds and cooldown; what it restores a second from a bar of `max`. */
const UPKEEP = CONTENT.abilities.UPKEEP!, RESTORE = UPKEEP.effects.find(effect => effect.kind === "RESTORE") as { share: number; seconds: number };
const upkeepPerSecond = (max: number) => RESTORE.share * max / RESTORE.seconds;
const UPKEEP_COOLDOWN_MS = UPKEEP.cooldown! * 1000;
/** Energy as authored, and Overdrive's surcharge and damage bonus on rockets. */
const ENERGY = CONTENT.resources.ENERGY!, FULL = ENERGY.max, OVERDRIVE = statusDefinition("OVERDRIVE");
afterEach(() => {
  for (const client of roster) client.close();
  roster.length = 0;
  game?.advance(100);
});

/** `kit` with every shot landing as it is fired: these tests are about presses, charges, ranges and costs, not flight. */
function instant(kit: Kit): Kit {
  const abilities = kit.abilities.map(ability => ({ ...ability, shotSpeed: 0 }));
  return { ...kit, abilities, auto: abilities.find(({ kind }) => kind === "AUTO") ?? null };
}

async function range(kit: Kit = resolveKit("BREAKWATER_ROCKET_LAUNCHER")) {
  game ??= await startGame();
  const client = await game.newPlayer(captain("Ada", visitors)), other = await game.newPlayer(captain("Bo", visitors++)), shard = shardOf(game);
  roster.push(client, other);
  const player = shard.players.get(client.id)!, target = shard.players.get(other.id)!;
  const bot = enemyTarget(client, shard);
  const now = game.now(), hits: CombatHit[] = [], events: { op: string; data: unknown }[] = [];
  const combat = new Combat({
    serial: new Serial(),
    encounters: shard.encounters, walls: new BoxIndex([]), floors: shard.encounters.world.ground, fighter: id => shard.players.get(id), fighters: () => shard.players.values(),
    random: () => 0.5, sync() {}, training: () => undefined, trained() {}, defeated() {},
    broadcast(op, data) { events.push({ op, data }); if (op === "combat_hit") hits.push(data as CombatHit); },
    phaseShift() { throw new Error("Phase Shift is exercised through the zone shard"); },
    stopMovement(f) { f.entity.motion = { ...f.entity.motion, velocity: [0, 0, 0] }; },
  });
  player.stats = { ...player.stats, haste: 0, critChance: 0 };
  player.combat.haste = 0;
  player.entity.motion.position = [0, 0, 0];
  player.entity.motion.orientation = [0, 0, 0, 1];
  player.entity.motion.velocity = [0, 0, 0];
  bot.entity.motion.position = [0, 0, 5];
  bot.entity.motion.velocity = [0, 0, 0];
  combat.arm(player, instant(kit), now);
  player.resources.ENERGY!.regenPerSecond = 0;
  const press = (id: string, at = now, targetId: string | null = bot.entity.id) => combat.press(player, id, targetId, at, at);
  const free = () => { player.combat.cycle.endsAt = 0; };
  return { client, shard, player, target, bot, combat, hits, events, now, press, free };
}

function control(id: "STASIS" | "ROOTED" | "SLOWED", sourceId: string, now: number, duration = 8000): Status {
  return { id, sourceId, abilityId: id === "ROOTED" ? "CRYO_BURST" : id, startAt: now, endsAt: now + duration };
}

test("Energy initializes full, persists through kit swaps, regenerates in both states and resets", async () => {
  const { combat, player, now } = await range();
  expect(newResources(now, 1).ENERGY).toEqual({ value: FULL, max: FULL, regenPerSecond: ENERGY.regen.outOfCombat, asOf: now });
  const fighting = 200 + ENERGY.regen.inCombat, resting = fighting + ENERGY.regen.outOfCombat;
  player.resources.ENERGY!.value = 200;
  player.combat.inCombat = true;
  combat.regen(player, now);
  expect(resourceAt(player.resources.ENERGY!, now + 1000)).toBe(fighting);
  combat.arm(player, resolveKit("BAYWARD_PULSE_GUN"), now + 1000);
  expect(player.resources.ENERGY!.value).toBe(fighting);
  expect(player.combat.meters.ENERGY).toBeUndefined();
  player.combat.inCombat = false;
  combat.regen(player, now + 1000);
  expect(resourceAt(player.resources.ENERGY!, now + 2000)).toBe(resting);
  combat.arm(player, resolveKit("TYCHO_ROCKET_LAUNCHER"), now + 2000);
  expect(player.combat.meters.ENERGY).toBe(player.resources.ENERGY!);
  expect(player.resources.ENERGY!.value).toBe(resting);
  combat.reset(player, now + 2000);
  expect(player.resources.ENERGY!.value).toBe(FULL);
});

test("Heavy Warhead retains charge and Cycle, spends at launch, and deals its direct-hit coefficient", async () => {
  const { combat, player, hits, now, press } = await range();
  const id = "HEAVY_WARHEAD", rocket = combat.ability(player, id), coefficient = effectOf(rocket, "DAMAGE")!.coefficient!, cost = costOf(rocket, "ENERGY"), charge = rocket.chargeMs;
  expect(charge).toBeGreaterThan(0);
  expect(cost).toBeGreaterThan(0);
  const action = press(id).action;
  expect(action.endAt - action.startAt).toBe(charge);
  expect(player.resources.ENERGY!.value).toBe(FULL);
  expect(player.combat.cycle.endsAt).toBeGreaterThan(now);
  combat.tick(player, now + charge - 1);
  expect(hits).toHaveLength(0);
  combat.tick(player, now + charge);
  expect(player.resources.ENERGY!.value).toBe(FULL - cost);
  expect(hits).toHaveLength(1);
  expect(hits[0]!.amount).toBe(landedHit(hitDamage(coefficient, player.stats, 0.5, false), 0.5));
  expect(player.combat.cooldowns[id]).toBeUndefined();
});

test("Explosive Rocket rejects targets beyond 40 metres before charging and can hit at the boundary", async () => {
  const { combat, player, bot, press, events, hits } = await range(launcherKit());
  const boundary = 40 + RADIUS + combatRadius(bot.entity);
  bot.entity.motion.position = [0, 0, boundary + 0.001];
  bot.entity.motion.velocity = [0, 0, 7];
  const cycle = { ...player.combat.cycle };
  expect(() => press("EXPLOSIVE_ROCKET")).toThrow("OUT_OF_RANGE");
  expect(player.combat.cast).toBeNull();
  expect(player.combat.cycle).toEqual(cycle);
  expect(player.resources.ENERGY!.value).toBe(FULL);
  expect(events).toEqual([]);
  bot.entity.motion.position[2] = boundary;
  const action = press("EXPLOSIVE_ROCKET").action;
  combat.tick(player, action.endAt);
  expect(events).toContainEqual({ op: "action_end", data: {
    sourceId: player.id, actionId: action.actionId, outcome: "COMPLETE",
  } });
  expect(hits.map(hit => hit.actionId)).toEqual([action.actionId]);
});
for (const [weapon, abilityId, reach] of [
  ["FERRYLIGHT_PISTOL", "FIRE", 30],
] as const) for (const [enemyId, targetRadius] of [
  ["MAINTENANCE_DRONE", 0.6],
  ["INDUSTRIAL_CUTTER", 1.1],
] as const) {
  test(`${weapon} server and bar agree at the ${enemyId} body boundary`, async () => {
    const kit = resolveKit(weapon);
    const { combat, player, bot, press, hits } = await range(kit);
    bot.entity.enemyId = enemyId;
    player.history = [];
    bot.history = [];
    const boundary = reach + 0.35 + targetRadius;
    const warning = () => barLayout(player.combat, game!.now(), kit, player.entity.motion.position, bot.entity)
      .find(slot => slot.abilityId === abilityId)!.outOfRange;
    bot.entity.motion.position = [0, 0, boundary + 0.001];
    expect(warning()).toBe(true);
    expect(() => press(abilityId)).toThrow("OUT_OF_RANGE");
    bot.entity.motion.position[2] = boundary;
    expect(warning()).toBe(false);
    const action = press(abilityId).action;
    combat.tick(player, action.endAt);
    expect(hits.filter(hit => hit.abilityId === abilityId).map(hit => hit.actionId)).toEqual([action.actionId]);
  });
}

test("instant presses use both historical feet positions and the target's authoritative body radius", async () => {
  const { combat, player, bot, now, hits } = await range(resolveKit("FERRYLIGHT_PISTOL"));
  bot.entity.enemyId = "INDUSTRIAL_CUTTER";
  player.history = [{ at: now - 150, motion: { ...player.entity.motion, position: [0, 0, 10] } }];
  bot.history = [{ at: now - 250, motion: { ...bot.entity.motion, position: [0, 0, 41.451] } }];
  // The live target is close, but the historical body gap is just over the pistol's 30m.
  expect(() => combat.press(player, "FIRE", bot.entity.id, now, now - 150)).toThrow("OUT_OF_RANGE");
  bot.history[0]!.motion.position[2] = 41.45;
  // Both actors have since moved; only the press-time poses decide this instant.
  player.entity.motion.position = [0, 0, -100];
  const action = combat.press(player, "FIRE", bot.entity.id, now, now - 150).action;
  expect(hits.map(hit => hit.actionId)).toEqual([action.actionId]);
});

/** An enemy that walks out across the pistol's reach (41.45 m on, the caster at 10 m) `leftAgo` ms ago, and has stood at 60 m since. */
async function crossing(leftAgo: number) {
  const fixture = await range(resolveKit("FERRYLIGHT_PISTOL"));
  const { player, bot, now } = fixture;
  bot.entity.enemyId = "INDUSTRIAL_CUTTER";
  player.history = [{ at: now, motion: { ...player.entity.motion, position: [0, 0, 10] } }];
  const stood = (at: number, z: number) => ({ at, motion: { ...bot.entity.motion, position: [0, 0, z] as Vec3 } });
  bot.history = [stood(now - 2000, 41.45), stood(now - leftAgo - 10, 41.45), stood(now - leftAgo, 60), stood(now, 60)];
  bot.entity.motion = bot.history.at(-1)!.motion;
  return { ...fixture, fire: (seenAt?: number) => fixture.combat.press(player, "FIRE", bot.entity.id, now, now, undefined, seenAt) };
}

test("a press whose seenAt shows the enemy in range is accepted though it has since left; without one it is judged a draw delay back", async () => {
  const { fire, now, hits } = await crossing(150);
  expect(() => fire()).toThrow("OUT_OF_RANGE");
  const action = fire(now - 200).action;
  expect(hits.map(hit => hit.actionId)).toEqual([action.actionId]);
});

test("a seenAt older than the limit is judged at the limit, and one after the press at the press", async () => {
  const left = await crossing(SEEN_LIMIT_MS + 5);
  // At the limit the enemy had already left; the claimed time, a hundred ms older, would show it in range.
  expect(() => left.fire(left.now - SEEN_LIMIT_MS - 100)).toThrow("OUT_OF_RANGE");
  expect(() => left.fire(left.now + 5000)).toThrow("OUT_OF_RANGE");
  const near = await crossing(100);
  // It leaves after the limit: a claim older than the limit is still judged there, where it stood in range.
  const action = near.fire(near.now - 100_000).action;
  expect(near.hits.map(hit => hit.actionId)).toEqual([action.actionId]);
});

test("a charged press begins when it was pressed: its cast and Cycle run from the press, not from the command's arrival", async () => {
  const { combat, player, bot, hits, now } = await range();
  const rocket = combat.ability(player, "HEAVY_WARHEAD"), pressed = now - 300;
  const action = combat.press(player, rocket.id, bot.entity.id, now, pressed).action;
  expect(action).toMatchObject({ startAt: pressed, endAt: pressed + rocket.chargeMs });
  expect(player.combat.cast).toMatchObject({ startAt: pressed, endAt: pressed + rocket.chargeMs });
  expect(player.combat.cycle).toEqual({ startAt: pressed, endsAt: pressed + resolveKit("BREAKWATER_ROCKET_LAUNCHER").cycleMs });
  expect(player.resources.ENERGY!.value).toBe(FULL);
  combat.tick(player, now + rocket.chargeMs);
  expect(hits).toHaveLength(1);
});

test("a press never begins before the charge it follows ended, though it was pressed during it", async () => {
  const { combat, player, bot, now, free } = await range();
  const rocket = combat.ability(player, "HEAVY_WARHEAD");
  combat.press(player, rocket.id, bot.entity.id, now, now);
  const ends = now + rocket.chargeMs;
  combat.tick(player, ends);
  free();
  player.resources.ENERGY!.value = FULL;
  const second = combat.press(player, rocket.id, bot.entity.id, ends + 100, ends - 200).action;
  expect(second.startAt).toBe(ends);
});

test("40 m charge gets exactly 5 m completion grace", async () => {
  const { combat, player, bot, press, hits, events } = await range();
  const explosive = FULL - costOf(combat.ability(player, "EXPLOSIVE_ROCKET"), "ENERGY");
  const boundary = 40 + RADIUS + combatRadius(bot.entity);
  bot.entity.motion.position = [0, 0, boundary];
  bot.entity.motion.velocity = [0, 0, 7];
  const first = press("EXPLOSIVE_ROCKET").action;
  bot.entity.motion.position[2] = boundary + 5;
  combat.tick(player, first.endAt - 1);
  expect(player.combat.cast?.actionId).toBe(first.actionId);
  combat.tick(player, first.endAt);
  expect(hits.map(hit => hit.actionId)).toEqual([first.actionId]);
  expect(player.resources.ENERGY!.value).toBe(explosive);
  bot.entity.motion.position[2] = boundary;
  const second = press("EXPLOSIVE_ROCKET", first.endAt + 1).action;
  bot.entity.motion.position[2] = boundary + 5.001;
  combat.tick(player, second.endAt);
  expect(hits.map(hit => hit.actionId)).toEqual([first.actionId]);
  expect(player.resources.ENERGY!.value).toBe(explosive);
  expect(player.combat.cast).toBeNull();
  expect(events).toContainEqual({ op: "action_end", data: {
    sourceId: player.id, actionId: second.actionId, outcome: "CANCELLED", reason: "OUT_OF_RANGE",
  } });
});

test("Hot Launch gets neither moving-target allowance nor charged-completion grace", async () => {
  const { combat, player, bot, now, press, hits } = await range(launcherKit());
  player.history = [];
  bot.history = [];
  player.combat.statuses.push({ id: "HOT_LAUNCH", sourceId: player.id, startAt: now, endsAt: now + 10000 });
  const boundary = 40 + RADIUS + combatRadius(bot.entity);
  bot.entity.motion.position = [0, 0, boundary + 0.001];
  bot.entity.motion.velocity = [0, 0, 7];
  expect(() => press("EXPLOSIVE_ROCKET")).toThrow("OUT_OF_RANGE");
  expect(player.combat.statuses.some(status => status.id === "HOT_LAUNCH")).toBe(true);
  expect(player.resources.ENERGY!.value).toBe(FULL);
  bot.entity.motion.position[2] = boundary;
  const action = press("EXPLOSIVE_ROCKET").action;
  expect(action.endAt).toBe(now);
  expect(hits.map(hit => hit.actionId)).toEqual([action.actionId]);
  expect(player.resources.ENERGY!.value).toBe(FULL - costOf(combat.ability(player, "EXPLOSIVE_ROCKET"), "ENERGY"));
});

test("a charged rocket rechecks NOT_FACING at release without spending Energy", async () => {
  const { combat, player, bot, press, events, hits } = await range();
  const action = press("EXPLOSIVE_ROCKET").action;
  bot.entity.motion.position[2] = -5;
  combat.tick(player, action.endAt);
  expect(player.combat.cast).toBeNull();
  expect(player.resources.ENERGY!.value).toBe(FULL);
  expect(hits).toEqual([]);
  expect(events).toContainEqual({ op: "action_end", data: {
    sourceId: player.id, actionId: action.actionId, outcome: "CANCELLED", reason: "NOT_FACING",
  } });
  expect(player.entity.motion.orientation).toEqual([0, 0, 0, 1]);
});

test("a charge keeps going while its target is behind mid-cast and lands when it is in front at release", async () => {
  const { combat, player, bot, press, events, hits } = await range();
  const action = press("EXPLOSIVE_ROCKET").action, front = bot.entity.motion.position[2];
  bot.entity.motion.position[2] = -5;
  combat.tick(player, (action.startAt + action.endAt) / 2);
  expect(player.combat.cast?.actionId).toBe(action.actionId);
  bot.entity.motion.position[2] = front;
  combat.tick(player, action.endAt);
  expect(hits.map(hit => hit.actionId)).toEqual([action.actionId]);
  expect(events.filter(event => event.op === "action_end")).toEqual([{ op: "action_end", data: {
    sourceId: player.id, actionId: action.actionId, outcome: "COMPLETE",
  } }]);
});

test("queued charges recheck range before starting", async () => {
  const { combat, player, bot, now, press, events } = await range();
  player.combat.cycle = { startAt: now, endsAt: now + 100 };
  const queued = press("EXPLOSIVE_ROCKET").action;
  bot.entity.motion.position[2] = 40 + RADIUS + combatRadius(bot.entity) + 0.001;
  bot.entity.motion.velocity = [0, 0, 7];
  combat.tick(player, queued.startAt);
  expect(player.combat.cast).toBeNull();
  expect(player.combat.queued).toBeNull();
  expect(player.resources.ENERGY!.value).toBe(FULL);
  expect(events).toEqual([{ op: "action_end", data: {
    sourceId: player.id, actionId: queued.actionId, outcome: "CANCELLED", reason: "OUT_OF_RANGE",
  } }]);
});

test("targeted charges refuse targets behind without turning, while self abilities remain usable", async () => {
  const { player, bot, press, events } = await range(launcherKit());
  bot.entity.motion.position[2] = -5;
  expect(() => press("EXPLOSIVE_ROCKET")).toThrow("NOT_FACING");
  expect(player.combat.cast).toBeNull();
  expect(player.resources.ENERGY!.value).toBe(FULL);
  expect(events).toEqual([]);
  press("OVERDRIVE");
  expect(player.combat.statuses.some(status => status.id === "OVERDRIVE")).toBe(true);
  expect(player.entity.motion.orientation).toEqual([0, 0, 0, 1]);
});

for (const offset of [-100, 0, 25]) test(`back-to-back rockets preserve the first shot when pressed ${offset} ms from completion between ticks`, async () => {
  const { combat, player, hits, events, press } = await range(launcherKit());
  const first = press("EXPLOSIVE_ROCKET").action;
  combat.tick(player, first.endAt - 101);
  const second = press("CRYO_ROCKET", first.endAt + offset).action;
  combat.tick(player, Math.max(first.endAt, second.startAt));
  expect(hits.map(hit => hit.actionId)).toEqual([first.actionId]);
  expect(player.combat.cast?.actionId).toBe(second.actionId);
  combat.tick(player, second.endAt);
  expect(hits.map(hit => hit.actionId)).toEqual([first.actionId, second.actionId]);
  expect(player.resources.ENERGY!.value).toBe(FULL - costOf(combat.ability(player, "EXPLOSIVE_ROCKET"), "ENERGY") - costOf(combat.ability(player, "CRYO_ROCKET"), "ENERGY"));
  expect(events.filter(event => event.op === "action_end").map(event => event.data)).toEqual([
    { sourceId: player.id, actionId: first.actionId, outcome: "COMPLETE" },
    { sourceId: player.id, actionId: second.actionId, outcome: "COMPLETE" },
  ]);
  expect(player.combat.cast).toBeNull();
  expect(player.combat.queued).toBeNull();
});

test("a press at completion cannot bypass an already queued rocket", async () => {
  const { combat, player, hits, press } = await range(launcherKit());
  const first = press("EXPLOSIVE_ROCKET").action;
  const second = press("CRYO_ROCKET", first.endAt - 100).action;
  expect(() => press("HEAVY_WARHEAD", first.endAt)).toThrow("ON_CYCLE");
  expect(hits.map(hit => hit.actionId)).toEqual([first.actionId]);
  expect(player.combat.cast?.actionId).toBe(second.actionId);
  expect(player.combat.queued).toBeNull();
  combat.tick(player, second.endAt);
  expect(hits.map(hit => hit.actionId)).toEqual([first.actionId, second.actionId]);
});

for (const airborne of [false, true]) test(`charges refuse ${airborne ? "an airborne apex" : "running"} before announcing an action`, async () => {
  const { player, press, events } = await range();
  player.entity.motion.velocity = airborne ? [0, 0, 0] : [0, 0, 7];
  player.entity.motion.locomotion = airborne ? "AIRBORNE" : "GROUNDED";
  expect(() => press("EXPLOSIVE_ROCKET")).toThrow("MOVING");
  expect(player.combat.cast).toBeNull();
  expect(player.resources.ENERGY!.value).toBe(FULL);
  expect(events).toEqual([]);
});

test("a queued charge rechecks movement before announcing its start", async () => {
  const { combat, player, now, press, events } = await range();
  player.combat.cycle = { startAt: now, endsAt: now + 100 };
  const queued = press("EXPLOSIVE_ROCKET");
  player.entity.motion.velocity = [7, 0, 0];
  combat.tick(player, now + 100);
  expect(player.combat.cast).toBeNull();
  expect(player.combat.queued).toBeNull();
  expect(player.resources.ENERGY!.value).toBe(FULL);
  expect(events).toEqual([{ op: "action_end", data: {
    sourceId: player.id, actionId: queued.action.actionId, outcome: "CANCELLED", reason: "MOVING",
  } }]);
});

test("moving permits Hot Launch rockets and Upkeep still stops the player", async () => {
  const { player, press, free, hits } = await range(launcherKit());
  player.entity.motion.velocity = [7, 0, 0];
  press("HOT_LAUNCH"); free();
  const rocket = press("EXPLOSIVE_ROCKET");
  expect(hits.map(hit => hit.actionId)).toEqual([rocket.action.actionId]);
  expect(player.combat.cast).toBeNull();
  free();
  expect(press("UPKEEP").action.channel).toBe(true);
  expect(player.entity.motion.velocity).toEqual([0, 0, 0]);
});

test("turning in place does not prevent a charge", async () => {
  const { player, press } = await range();
  player.entity.motion.angularVelocity = [0, 2, 0];
  const rocket = press("EXPLOSIVE_ROCKET");
  expect(player.combat.cast?.actionId).toBe(rocket.action.actionId);
});

for (const [cycleLeft, cooldownLeft] of [[0, 200], [200, 100]]) {
  test(`ability queue waits for both Cycle (${cycleLeft} ms) and cooldown (${cooldownLeft} ms)`, async () => {
    const { combat, player, now, press } = await range(launcherKit());
    player.combat.cycle = { startAt: now, endsAt: now + cycleLeft! };
    player.combat.cooldowns.UPKEEP = { startAt: now - 1000, endsAt: now + cooldownLeft! };
    const ready = now + Math.max(cycleLeft!, cooldownLeft!);
    const queued = press("UPKEEP");
    expect(queued.status).toBe("QUEUED");
    expect(queued.action.startAt).toBe(ready);
    combat.tick(player, ready - 1);
    expect(player.combat.queued?.actionId).toBe(queued.action.actionId);
    expect(player.combat.cast).toBeNull();
    combat.tick(player, ready);
    expect(player.combat.queued).toBeNull();
    expect(player.combat.cast).toMatchObject({ abilityId: "UPKEEP", startAt: ready, channel: true });
  });
}

test("cooldown queue includes its window boundary and an earlier refusal preserves the pending ability", async () => {
  const { combat, player, now, press, events } = await range(launcherKit());
  const ready = now + COMBAT.inputQueueMs;
  player.combat.cooldowns.HOT_LAUNCH = { startAt: now - 1000, endsAt: ready };
  const queued = press("HOT_LAUNCH");
  expect(queued.status).toBe("QUEUED");
  player.combat.cooldowns.OVERDRIVE = { startAt: now - 1000, endsAt: ready + 1 };
  expect(() => press("OVERDRIVE")).toThrow("ON_COOLDOWN");
  expect(player.combat.queued?.actionId).toBe(queued.action.actionId);
  combat.tick(player, ready);
  expect(player.combat.statuses.some(status => status.id === "HOT_LAUNCH")).toBe(true);
  expect(events.filter(event => event.op === "action_end")).toEqual([]);
});

test("a later cooldown keeps an ability queued after the active rocket resolves", async () => {
  const { combat, player, now, press, hits } = await range(launcherKit());
  const rocket = press("EXPLOSIVE_ROCKET").action;
  const ready = rocket.endAt + 100;
  player.combat.cooldowns.HOT_LAUNCH = { startAt: now, endsAt: ready };
  const queued = press("HOT_LAUNCH", rocket.endAt - 100);
  expect(queued.action.startAt).toBe(ready);
  combat.tick(player, rocket.endAt);
  expect(hits.map(hit => hit.actionId)).toEqual([rocket.actionId]);
  expect(player.combat.queued?.actionId).toBe(queued.action.actionId);
  combat.tick(player, ready);
  expect(player.combat.statuses.find(status => status.id === "HOT_LAUNCH")?.startAt).toBe(ready);
});

test("off-Cycle abilities queue behind their own cooldown without waiting for the Cycle", async () => {
  const { combat, player, now, press, hits } = await range();
  combat.arm(player, instant(resolveKit("WARDEN_SIDEARM")), now);
  player.combat.cycle = { startAt: now, endsAt: now + 1500 };
  player.combat.cooldowns.DISRUPTOR_ROUND = { startAt: now - 1000, endsAt: now + 200 };
  const queued = press("DISRUPTOR_ROUND");
  expect(queued.status).toBe("QUEUED");
  combat.tick(player, now + 199);
  expect(hits).toHaveLength(0);
  combat.tick(player, now + 200);
  expect(hits.some(hit => hit.actionId === queued.action.actionId)).toBe(true);
  expect(player.combat.queued).toBeNull();
  expect(player.combat.cycle.endsAt).toBe(now + 1500);
});

test("off-Cycle abilities buffer behind the active charge rather than refusing BUSY", async () => {
  const { combat, player, now, press, hits } = await range();
  combat.arm(player, instant(resolveKit("WARDEN_SIDEARM")), now);
  const charge = press("CHARGED_SHOT").action;
  const queued = press("DISRUPTOR_ROUND", charge.endAt - 100);
  expect(queued.status).toBe("QUEUED");
  expect(player.combat.cast?.actionId).toBe(charge.actionId);
  combat.tick(player, charge.endAt);
  expect(hits.filter(hit => hit.abilityId !== "FIRE").map(hit => hit.actionId)).toEqual([charge.actionId, queued.action.actionId]);
  expect(player.combat.queued).toBeNull();
});

test("Overdrive damage and cost use the fire-time status, not the charge start", async () => {
  const { combat, player, hits, now, press, free } = await range();
  const warhead = combat.ability(player, "HEAVY_WARHEAD"), base = effectOf(warhead, "DAMAGE")!.coefficient!, charge = warhead.chargeMs, cost = costOf(warhead, "ENERGY");
  player.combat.statuses.push({ id: "OVERDRIVE", sourceId: player.id, startAt: now - 9000, endsAt: now + 1000 });
  press("HEAVY_WARHEAD");
  combat.tick(player, now + charge);
  expect(player.resources.ENERGY!.value).toBe(FULL - cost);
  expect(hits[0]!.amount).toBe(landedHit(hitDamage(base, player.stats, 0.5, false), 0.5));
  free();
  press("HEAVY_WARHEAD", now + 6000);
  player.combat.statuses.push({ id: "OVERDRIVE", sourceId: player.id, startAt: now + 7000, endsAt: now + 17000 });
  combat.tick(player, now + 6000 + charge);
  expect(player.resources.ENERGY!.value).toBe(FULL - cost - cost * (1 + OVERDRIVE.costBonus));
  expect(hits[1]!.amount).toBe(landedHit(hitDamage(base * (1 + OVERDRIVE.damageBonus), player.stats, 0.5, false), 0.5));
});

test("an Energy cost grows with the captain's level, and a press spends what the tooltip shows", async () => {
  const { combat, player, now, press } = await range();
  const warhead = combat.ability(player, "HEAVY_WARHEAD");
  player.combat.level = 20;
  const cost = costAmount(warhead, "ENERGY", player.combat, now);
  expect(cost).toBeGreaterThan(costOf(warhead, "ENERGY"));
  press("HEAVY_WARHEAD");
  combat.tick(player, now + warhead.chargeMs);
  expect(player.resources.ENERGY!.value).toBe(FULL - cost);
});

test("a rocket rechecks Energy when firing and an unaffordable Hot Launch is not consumed", async () => {
  const { combat, player, hits, now, press, free } = await range(launcherKit());
  press("HEAVY_WARHEAD");
  player.resources.ENERGY!.value = 100;
  combat.tick(player, now + combat.ability(player, "HEAVY_WARHEAD").chargeMs);
  expect(hits).toHaveLength(0);
  expect(player.combat.cast).toBeNull();
  free();
  press("HOT_LAUNCH", now + 6000);
  free();
  expect(() => press("HEAVY_WARHEAD", now + 6000)).toThrow("NOT_ENOUGH_ENERGY");
  expect(player.combat.statuses.some(s => s.id === "HOT_LAUNCH")).toBe(true);
});

test("Hot Launch accelerates only the next Cryo Rocket, retaining Overdrive cost and normal Cycle", async () => {
  const { combat, player, hits, now, press, free } = await range(launcherKit());
  press("HOT_LAUNCH"); free(); press("OVERDRIVE"); free();
  const id = "CRYO_ROCKET", ability = combat.ability(player, id);
  const action = press(id).action;
  expect(action.endAt).toBe(now);
  expect(player.combat.cast).toBeNull();
  expect(player.resources.ENERGY!.value).toBe(FULL - costOf(ability, "ENERGY") * (1 + OVERDRIVE.costBonus));
  expect(player.combat.cycle.endsAt).toBeGreaterThan(now);
  expect(player.combat.statuses.some(s => s.id === "HOT_LAUNCH")).toBe(false);
  expect(hits[0]!.amount).toBe(landedHit(hitDamage(effectOf(ability, "DAMAGE")!.coefficient! * (1 + OVERDRIVE.damageBonus), player.stats, 0.5, false), 0.5));
});

test("Hot Launch does not accelerate Stasis or Upkeep and expires without being used", async () => {
  const { combat, player, now, press, free } = await range(launcherKit());
  press("HOT_LAUNCH"); free();
  expect(press("STASIS").action.endAt).toBe(now + 1500);
  combat.cancel(player, "ALL", "MANUAL", now);
  free();
  expect(press("UPKEEP").action).toMatchObject({ endAt: now + RESTORE.seconds * 1000, channel: true });
  expect(player.combat.statuses.some(s => s.id === "HOT_LAUNCH")).toBe(true);
  combat.tick(player, now + 10000);
  free();
  expect(press("EXPLOSIVE_ROCKET", now + 10000).action.endAt).toBe(now + 12500);
});

for (const interruption of ["CONTROL", "ABILITY", "COMPLETE"] as const) test(`Upkeep restores progressively alongside regen through ${interruption}`, async () => {
  const { combat, player, target, now, press, free } = await range(launcherKit());
  player.resources.ENERGY!.value = 0;
  const perSecond = upkeepPerSecond(player.resources.ENERGY!.max);
  player.resources.ENERGY!.regenPerSecond = 5;
  press("UPKEEP");
  expect(player.combat.cooldowns.UPKEEP).toEqual({ startAt: now, endsAt: now + UPKEEP_COOLDOWN_MS });
  combat.tick(player, now + 2000);
  expect(resourceAt(player.resources.ENERGY!, now + 2000)).toBeCloseTo((perSecond + 5) * 2);
  if (interruption === "CONTROL") combat.applyControl(target, player, control("ROOTED", target.id, now + 2000), now + 2000);
  if (interruption === "ABILITY") { free(); press("HOT_LAUNCH", now + 2000); }
  combat.tick(player, now + 5000);
  expect(resourceAt(player.resources.ENERGY!, now + 5000)).toBeCloseTo(interruption === "COMPLETE" ? perSecond * RESTORE.seconds + 5 * 5 : (perSecond + 5) * 2 + 5 * 3);
  expect(player.combat.cast).toBeNull();
  expect(player.combat.cooldowns.UPKEEP!.endsAt).toBe(now + UPKEEP_COOLDOWN_MS);
});

test("Isolation cancels through its own cooldown, blocks new control, and does not cleanse existing effects", async () => {
  const { combat, player, target, now, press, free } = await range(launcherKit());
  combat.applyControl(target, player, control("SLOWED", target.id, now, 6000), now);
  press("ISOLATION_FIELD");
  expect(combat.immune(player, now)).toBe(true);
  expect(combat.canMove(player, now)).toBe(false);
  expect(combat.speedBonus(player, now)).toBe(0);
  expect(player.combat.statuses.some(s => s.id === "SLOWED")).toBe(true);
  expect(combat.applyControl(target, player, control("STASIS", target.id, now), now)).toBe(false);
  expect(() => press("HOT_LAUNCH")).toThrow("INCAPACITATED");
  press("ISOLATION_FIELD", now + 1000);
  expect(combat.immune(player, now + 1000)).toBe(false);
  expect(combat.speedBonus(player, now + 1000)).toBeCloseTo(0.7);
  free();
  expect(() => press("ISOLATION_FIELD", now + 1000)).toThrow("ON_COOLDOWN");
});

test("Cryo Burst is untargeted, roots nearby enemies, allows their attacks and breaks on damage", async () => {
  const { combat, player, bot, now, press, free, events } = await range();
  press("CRYO_BURST", now, null);
  expect(bot.entity.statuses!.find(s => s.id === "ROOTED")).toMatchObject({ endsAt: now + 5000 });
  expect(player.resources.ENERGY!.value).toBe(FULL - costOf(combat.ability(player, "CRYO_BURST"), "ENERGY"));
  expect(events.some(event => event.op === "action_start")).toBe(true);
  free(); press("EXPLOSIVE_ROCKET"); combat.tick(player, now + 2500);
  expect(bot.entity.statuses!.some(s => s.id === "ROOTED")).toBe(false);
});

test("rooted players can still charge attacks; ordinary slow changes speed without DR", async () => {
  const { combat, player, target, now, press } = await range();
  combat.applyControl(target, player, control("ROOTED", target.id, now), now);
  expect(combat.canMove(player, now)).toBe(false);
  expect(press("EXPLOSIVE_ROCKET").action.endAt).toBe(now + 2500);
  combat.damaged(player, now + 1000);
  expect(combat.canMove(player, now + 1000)).toBe(true);
  for (let i = 0; i < 5; i++) expect(combat.applyControl(target, player, control("SLOWED", target.id, now + i), now + i)).toBe(true);
  expect(combat.speedBonus(player, now + 1000)).toBeCloseTo(0.7);
});

test("player Stasis DR is shared across sources, counts refreshes and resets from actual damage break", async () => {
  const { combat, player, target, now } = await range();
  for (const [i, duration] of [8000, 4000, 2000].entries()) {
    const at = now + i * 100;
    const source = i === 1 ? target : player;
    expect(combat.applyControl(source, target, control("STASIS", source.id, at), at)).toBe(true);
    expect(target.combat.statuses.find(s => s.id === "STASIS")!.endsAt).toBe(at + duration);
  }
  expect(combat.applyControl(player, target, control("STASIS", player.id, now + 300), now + 300)).toBe(false);
  combat.damaged(target, now + 500);
  expect(combat.applyControl(player, target, control("STASIS", player.id, now + 30499), now + 30499)).toBe(false);
  expect(combat.applyControl(player, target, control("STASIS", player.id, now + 30500), now + 30500)).toBe(true);
  expect(target.combat.statuses.find(s => s.id === "STASIS")!.endsAt).toBe(now + 38500);
});

test("Stasis releases a previous target and source cleanup; NPCs have no DR and explicit boss categories are immune", async () => {
  const { combat, player, target, bot, now } = await range();
  combat.applyControl(player, target, control("STASIS", player.id, now), now);
  for (let i = 0; i < 5; i++) {
    const at = now + i * 100;
    expect(combat.applyControl(player, bot, control("STASIS", player.id, at), at)).toBe(true);
    expect(bot.entity.statuses!.find(s => s.id === "STASIS")!.endsAt).toBe(at + 8000);
  }
  expect(target.combat.statuses.some(s => s.id === "STASIS")).toBe(false);
  combat.cleanup(player, now + 500);
  expect(bot.entity.statuses!.some(s => s.id === "STASIS")).toBe(false);
  bot.enemy = { ...bot.enemy, controlImmunities: ["INCAPACITATE"] };
  expect(combat.applyControl(player, bot, control("STASIS", player.id, now), now)).toBe(false);
  expect(combat.applyControl(player, bot, control("ROOTED", player.id, now), now)).toBe(true);
});

test("DR categories remain independent and natural expiry resets precisely thirty seconds later", () => {
  const dr = new ControlReturns();
  expect(dr.duration("player", "INCAPACITATE", 8000, 0)).toBe(8000);
  expect(dr.duration("player", "ROOT", 5000, 0)).toBe(5000);
  expect(dr.duration("player", "INCAPACITATE", 8000, 37999)).toBe(4000);
  dr.end("player", "INCAPACITATE", 38000);
  expect(dr.duration("player", "INCAPACITATE", 8000, 68000)).toBe(8000);
  expect(dr.duration("player", "ROOT", 5000, 35000)).toBe(5000);
});

test("Stasis expires and a second caster replacing it does not let the old source release the new effect", async () => {
  const { combat, player, target, bot, now } = await range();
  combat.applyControl(player, bot, control("STASIS", player.id, now), now);
  combat.applyControl(target, bot, control("STASIS", target.id, now + 100), now + 100);
  combat.cleanup(player, now + 200);
  expect(bot.entity.statuses!.find(s => s.id === "STASIS")!.sourceId).toBe(target.id);
  combat.tickDots(now + 8100);
  expect(bot.entity.statuses!.some(s => s.id === "STASIS")).toBe(false);
});

test("a held enemy recovers Stasis's share of its Shields each second, settled when the hold breaks or expires", async () => {
  const { combat, player, bot, now } = await range();
  const shields = () => resourceAt(bot.entity.shields!, game!.now()), max = bot.entity.shields!.max;
  const perSecond = max * statusDefinition("STASIS").restoreFraction;
  bot.entity.shields!.value = max / 10;
  combat.applyControl(player, bot, control("STASIS", player.id, now), now);
  game!.clock = now + 2000;
  expect(shields()).toBeCloseTo(max / 10 + 2 * perSecond, 6);
  // Damage breaks the hold at what it had recovered, and recovery stops there.
  combat.damaged(bot, now + 2000);
  game!.clock = now + 5000;
  expect(bot.entity.statuses!.some(s => s.id === "STASIS")).toBe(false);
  expect(shields()).toBeCloseTo(max / 10 + 2 * perSecond, 6);
  // An expiry noticed late recovers only until the hold's end, never past it.
  bot.entity.shields = { ...bot.entity.shields!, value: max / 10, asOf: now + 5000 };
  combat.applyControl(player, bot, control("STASIS", player.id, now + 5000, 3000), now + 5000);
  combat.tickDots(now + 9000);
  game!.clock = now + 9000;
  expect(bot.entity.statuses!.some(s => s.id === "STASIS")).toBe(false);
  expect(shields()).toBeCloseTo(max / 10 + 3 * perSecond, 6);
  // Blinding Burst's disorient holds the enemy without any recovery, and replacing a Stasis with it stops recovery.
  const before = shields();
  combat.applyControl(player, bot, { id: "DISORIENTED", sourceId: player.id, abilityId: "BLINDING_BURST", startAt: now + 9000, endsAt: now + 13_000 }, now + 9000);
  game!.clock = now + 11_000;
  expect(shields()).toBeCloseTo(before, 6);
  combat.applyControl(player, bot, control("STASIS", player.id, now + 11_000), now + 11_000);
  combat.applyControl(player, bot, { id: "DISORIENTED", sourceId: player.id, abilityId: "BLINDING_BURST", startAt: now + 12_000, endsAt: now + 16_000 }, now + 12_000);
  game!.clock = now + 14_000;
  expect(shields()).toBeCloseTo(before + perSecond, 6);
  game!.clock = now;
});

/** Faraday's Garden Terrace: clear floor 12 m ahead (+z) of `AT`, and `WALL_STAND` faces a wall 7 m ahead (+x). */
const AT: Vec3 = [-10, 0, 22], WALL_STAND: Vec3 = [-25, 0, 3];
const at = (dx: number, dz: number): Vec3 => [AT[0] + dx, 0, AT[2] + dz];

async function zone(kit: Kit = resolveKit("TYCHO_ROCKET_LAUNCHER")) {
  h = await startGame();
  const client = await h.newPlayer("Ada"), shard = shardOf(h), player = shard.players.get(client.id)!;
  standAt(h, client, AT, 0);
  shard.combat.arm(player, kit, h.now());
  player.combat.haste = 0;
  shard.combat.reset(player, h.now());
  return { client, shard, player };
}

test("Phase Shift travels twelve planar metres forward, publishes correction, and preserves Energy cost", async () => {
  const { client, shard, player } = await zone();
  const now = h!.now(), context = player.contextId;
  player.entity.motion.velocity = [-5, 0, 0];
  shard.combat.press(player, "PHASE_SHIFT", null, now, now);
  expect(player.entity.motion.position).toEqual(at(0, 12));
  expect(player.contextId).not.toBe(context);
  expect(player.resources.ENERGY!.value).toBe(FULL - costOf(shard.combat.ability(player, "PHASE_SHIFT"), "ENERGY"));
  expect(client.all("phase_shift").some(event => event.sourceId === player.id)).toBe(true);
});

test("Phase Shift honors requested movement while rooted and stops before a solid wall", async () => {
  const { client, shard, player } = await zone();
  standAt(h!, client, WALL_STAND, 0);
  const now = h!.now();
  shard.combat.applyControl(player, player, control("ROOTED", player.id, now), now);
  shard.combat.press(player, "PHASE_SHIFT", null, now, now, [1, 0, 0]);
  expect(player.combat.statuses.some(status => status.id === "ROOTED")).toBe(false);
  const position = player.entity.motion.position;
  expect(position[0]).toBeGreaterThan(WALL_STAND[0]);
  expect(position[0]).toBeLessThan(WALL_STAND[0] + 7);
  expect(position[1]).toBe(0);
  expect(position[2]).toBe(WALL_STAND[2]);
  expect(shard.world.ground.collides(position)).toBe(false);
});

test("Isolation blocks real enemy auto and telegraph damage without removing a root, then resumes damage", async () => {
  const { client, shard, player } = await zone(launcherKit());
  const now = h!.now();
  player.combat.shields.value = player.combat.shields.max = 100000;
  player.combat.inCombat = true;
  const bot = shard.encounters.spawnDev(player.id, "INDUSTRIAL_CUTTER", 3, at(0, 2), Math.PI, now);
  shard.encounters.engage(bot, player.id, now);
  shard.combat.applyControl(player, player, control("ROOTED", player.id, now, 8000), now);
  shard.combat.press(player, "ISOLATION_FIELD", null, now, now);
  const before = player.combat.shields.value;
  h!.advance(5000);
  const protectedHits = client.all("combat_hit").filter(hit => hit.sourceId === bot.entity.id);
  expect(protectedHits.length).toBeGreaterThan(0);
  expect(protectedHits.every(hit => hit.amount === 0)).toBe(true);
  expect(player.combat.shields.value).toBe(before);
  expect(player.combat.statuses.some(status => status.id === "ROOTED")).toBe(true);
  shard.combat.press(player, "ISOLATION_FIELD", null, h!.now(), h!.now());
  expect(() => shard.combat.press(player, "HOT_LAUNCH", null, h!.now(), h!.now())).not.toThrow();
  h!.advance(5000);
  expect(client.all("combat_hit").some(hit => hit.sourceId === bot.entity.id && hit.amount > 0)).toBe(true);
  expect(player.combat.statuses.some(status => status.id === "ROOTED")).toBe(false);
});

test("real movement interrupts Upkeep without refunding its cooldown or losing partial recovery", async () => {
  const { client, shard, player } = await zone(launcherKit());
  const now = h!.now();
  player.resources.ENERGY!.value = 0;
  shard.combat.press(player, "UPKEEP", null, now, now);
  h!.advance(2000);
  const recovered = resourceAt(player.resources.ENERGY!, h!.now());
  expect(recovered).toBeGreaterThanOrEqual(upkeepPerSecond(player.resources.ENERGY!.max) * 2);
  client.sendMotion({ ...player.entity.motion, position: at(1, 0), velocity: [0, 0, 0] }, player.contextId);
  expect(client.take("motion_ack").corrected).toBe(false);
  expect(player.combat.cast).toBeNull();
  expect(resourceAt(player.resources.ENERGY!, h!.now())).toBeGreaterThanOrEqual(recovered);
  expect(player.combat.cooldowns.UPKEEP!.endsAt).toBe(now + UPKEEP_COOLDOWN_MS);
});

test("source disconnect releases Stasis on another player without enabling hostile player targeting", async () => {
  const { client, shard, player } = await zone();
  const other = await h!.newPlayer("Bo"), target = shard.players.get(other.id)!;
  const now = h!.now();
  expect(() => shard.combat.press(player, "STASIS", target.id, now, now)).toThrow("INVALID_TARGET");
  expect(shard.combat.applyControl(player, target, control("STASIS", player.id, now), now)).toBe(true);
  client.close();
  h!.advance(10_100);
  expect(target.combat.statuses.some(status => status.id === "STASIS")).toBe(false);
});

test("Upkeep cancellation preserves its activation Cycle", async () => {
  const { player, combat, now, press } = await range(launcherKit());
  press("UPKEEP");
  const endsAt = player.combat.cycle.endsAt;
  combat.cancel(player, "CAST", "MOVED", now + 100);
  expect(player.combat.cycle.endsAt).toBe(endsAt);
});

test("Stasis charges, interrupts an enemy windup and holds attacks until it expires", async () => {
  const { client, shard, player } = await zone();
  const now = h!.now();
  const bot = shard.encounters.spawnDev(player.id, "INDUSTRIAL_CUTTER", 3, at(0, 3), Math.PI, now);
  shard.encounters.engage(bot, player.id, now);
  shard.combat.press(player, "STASIS", bot.entity.id, now, now);
  h!.advance(1500);
  expect(bot.entity.statuses!.find(status => status.id === "STASIS")).toMatchObject({ endsAt: now + 9500 });
  expect(bot.windup).toBeUndefined();
  const heldAt: typeof bot.entity.motion.position = [...bot.entity.motion.position], hits = client.all("combat_hit").length;
  h!.advance(5000);
  expect(bot.entity.motion.position).toEqual(heldAt);
  expect(client.all("combat_hit")).toHaveLength(hits);
  h!.advance(3000);
  expect(bot.entity.statuses!.some(status => status.id === "STASIS")).toBe(false);
});

test("Cryo Burst prevents enemy displacement but not its real attacks", async () => {
  const { client, shard, player } = await zone(resolveKit("BREAKWATER_ROCKET_LAUNCHER"));
  const now = h!.now();
  player.combat.shields.value = player.combat.shields.max = 100000;
  player.combat.inCombat = true;
  const bot = shard.encounters.spawnDev(player.id, "INDUSTRIAL_CUTTER", 3, at(0, 2), Math.PI, now);
  shard.combat.press(player, "CRYO_BURST", null, now, now);
  const rootedAt: typeof bot.entity.motion.position = [...bot.entity.motion.position];
  h!.advance(3000);
  expect(bot.entity.motion.position).toEqual(rootedAt);
  expect(bot.entity.statuses!.some(status => status.id === "ROOTED")).toBe(true);
  expect(client.all("combat_hit").some(hit => hit.sourceId === bot.entity.id && hit.amount > 0)).toBe(true);
});

test("player roots share DR across attackers and root-breaking starts the reset window", async () => {
  const { combat, player, target, now } = await range();
  for (const [i, duration] of [5000, 2500, 1250].entries()) {
    const at = now + i * 100, source = i === 1 ? target : player;
    expect(combat.applyControl(source, target, control("ROOTED", source.id, at, 5000), at)).toBe(true);
    expect(target.combat.statuses.find(status => status.id === "ROOTED")!.endsAt).toBe(at + duration);
  }
  expect(combat.applyControl(player, target, control("ROOTED", player.id, now + 300, 5000), now + 300)).toBe(false);
  combat.damaged(target, now + 400);
  expect(combat.applyControl(player, target, control("ROOTED", player.id, now + 30399, 5000), now + 30399)).toBe(false);
  expect(combat.applyControl(player, target, control("ROOTED", player.id, now + 30400, 5000), now + 30400)).toBe(true);
});

test("moving Stasis to another target resets the released player's DR thirty seconds after replacement", async () => {
  const { combat, player, target, bot, now } = await range();
  combat.applyControl(player, target, control("STASIS", player.id, now), now);
  combat.applyControl(player, bot, control("STASIS", player.id, now + 1000), now + 1000);
  expect(target.combat.statuses.some(status => status.id === "STASIS")).toBe(false);
  expect(combat.applyControl(player, target, control("STASIS", player.id, now + 31000), now + 31000)).toBe(true);
  expect(target.combat.statuses.find(status => status.id === "STASIS")!.endsAt).toBe(now + 39000);
});

test("targeted Stasis refuses boss immunity before charging or spending Energy", async () => {
  const { player, bot, press, events } = await range(resolveKit("TYCHO_ROCKET_LAUNCHER"));
  bot.enemy = { ...bot.enemy, controlImmunities: ["INCAPACITATE"] };
  const cycle = { ...player.combat.cycle };
  expect(() => press("STASIS")).toThrow("IMMUNE");
  expect(player.resources.ENERGY!.value).toBe(FULL);
  expect(player.combat.cast).toBeNull();
  expect(player.combat.cycle).toEqual(cycle);
  expect(events.some(event => event.op === "action_start")).toBe(false);
  expect(bot.entity.statuses!.some(status => status.id === "STASIS")).toBe(false);
  expect(player.combat.cooldowns.STASIS).toBeUndefined();
});

test("Stasis rechecks immunity at completion and reports cancellation without spending Energy", async () => {
  const { combat, player, bot, now, press, events } = await range(resolveKit("TYCHO_ROCKET_LAUNCHER"));
  const action = press("STASIS").action;
  bot.enemy = { ...bot.enemy, controlImmunities: ["INCAPACITATE"] };
  combat.tick(player, now + 1500);
  expect(player.resources.ENERGY!.value).toBe(FULL);
  expect(player.combat.cast).toBeNull();
  expect(bot.entity.statuses!.some(status => status.id === "STASIS")).toBe(false);
  expect(events).toContainEqual({ op: "action_end", data: {
    sourceId: player.id, actionId: action.actionId, outcome: "CANCELLED", reason: "IMMUNE",
  } });
});

for (const expiresBeforeReady of [false, true]) test(`queued Hot Launch preview reflects ${expiresBeforeReady ? "expiry before" : "instant fire at"} its scheduled start`, async () => {
  const { combat, player, now, press } = await range(launcherKit());
  press("HOT_LAUNCH");
  const ready = now + 100;
  player.combat.cycle.endsAt = ready;
  player.combat.statuses.find(status => status.id === "HOT_LAUNCH")!.endsAt = expiresBeforeReady ? ready - 1 : ready + 1000;
  const queued = press("HEAVY_WARHEAD");
  expect(queued.status).toBe("QUEUED");
  expect(queued.action.startAt).toBe(ready);
  expect(queued.action.endAt).toBe(ready + (expiresBeforeReady ? combat.ability(player, "HEAVY_WARHEAD").chargeMs : 0));
  expect(queued.action.mobile).toBe(!expiresBeforeReady);
  combat.tick(player, ready);
  expect(player.combat.cast?.endAt ?? ready).toBe(queued.action.endAt);
});
