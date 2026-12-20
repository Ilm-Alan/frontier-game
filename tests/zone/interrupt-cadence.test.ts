import { afterEach, expect, test } from "bun:test";
import { Serial } from "../../src/server/shard/serial";
import { CONTENT } from "../../src/shared/content";
import { effectOf, resolveKit } from "../../src/shared/abilities";
import {
  attackGround, attackReach, bodyDistance, combatRadius, COMBAT, enemyStats,
  interruptLockedUntil, ENEMY_SPEED, insideTelegraph, lineOfSight, nextEnemyAttack, sightOrigin, targetAnchor, telegraphWaitMs, TELEGRAPH_RHYTHM, windupSeconds,
} from "../../src/shared/rules";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { landShots, shardOf, standAt } from "../harness/zone";
import { Encounters } from "../../src/server/zone/encounters";
import { worldFor } from "../../src/server/zone/world";
import { motionAt, type Entity } from "../../src/shared/protocol/entities";
import { createWorld, RADIUS } from "../../src/shared/ground";
import { BoxIndex } from "../../src/shared/collision";
import { flatGeometry } from "../harness/flat-world";

const encounterWorld = worldFor(CONTENT.zones.FARADAY_STATION!, flatGeometry());
function enemyFixture(enemyId: string, span: number, rooted = true, world = encounterWorld) {
  const home: [number, number, number] = [0, 0, -30];
  const player = { id: "target", entity: {
    id: "target", kind: "PLAYER", name: "Target", motion: motionAt([0, 0, home[2] + span]), asOf: 0,
  } as Entity, combat: { defeated: false } };
  const hits: { targetId: string; at: number; verb: string }[] = [];
  const encounters = new Encounters({
    serial: new Serial(),
    combatants: () => [player], combatant: id => id === player.id ? player : undefined, party: id => [id],
    spawn() {}, despawn() {}, publish() {}, broadcast() {},
    attack(_bot, targetId, at, verb) { hits.push({ targetId, at, verb }); },
    random: () => 0.5,
  }, [{ id: "range", enemyId, position: home, yaw: 0, level: CONTENT.enemies[enemyId]!.levels[0] }], 0, false, world);
  const bot = [...encounters.bots.values()][0]!;
  if (rooted) bot.entity.statuses = [{ id: "ROOTED", abilityId: "CRYO_BURST", sourceId: "test", startAt: 0, endsAt: Infinity }];
  encounters.engage(bot, player.id, 0);
  // These tests are about where and how a telegraph casts, so the first one is due at once.
  bot.nextHit = 0;
  return { encounters, bot, player, hits, home, tick: (now: number) => encounters.tick(now, 0.1) };
}
/** Where `verb` stands in `enemyId`'s attack list. */
const placeOf = (enemyId: string, verb: string) => CONTENT.enemies[enemyId]!.attacks.findIndex(attack => attack.verb === verb);

let h: Harness;
afterEach(() => h?.stop());

test("a rooted sprayer shoots outside its due telegraphs, holds beyond auto range, and casts only on its ground", () => {
  const f = enemyFixture("IRRIGATION_SPRAYER", 15);
  f.bot.nextSwing = 0;
  f.tick(100);
  expect(f.hits.map(hit => hit.verb)).toEqual(["SQUIRT"]);
  expect(f.bot.windup).toBeUndefined();
  expect(f.bot.entity.motion.position).toEqual(f.home);
  const next = f.bot.nextSwing;
  const outside = 20 + combatRadius(f.bot.entity) + RADIUS + 0.01;
  f.player.entity.motion = motionAt([0, 0, f.home[2] + outside]);
  f.tick(next);
  expect(f.hits).toHaveLength(1);
  expect(f.bot.windup).toBeUndefined();
  expect(f.bot.entity.motion.position).toEqual(f.home);
  f.player.entity.motion = motionAt([0, 0, f.home[2] + 12]);
  f.tick(next + 100);
  expect(f.bot.windup?.attack.verb).toBe("FLOOD");
  expect(insideTelegraph(f.bot.windup!.shape, f.player.entity.motion.position)).toBe(true);
  expect(f.bot.entity.motion.position).toEqual(f.home);
});

test("ranged enemy auto range includes the height of a raised floor, never the height of a jump", () => {
  const boundary = 20 + combatRadius({ kind: "ENEMY", enemyId: "IRRIGATION_SPRAYER" }) + RADIUS, z = -30 + boundary;
  // Standing a metre up at the edge of its range, they are out of it.
  const raised = worldFor(CONTENT.zones.FARADAY_STATION!, { spaces: flatGeometry().spaces, ground: createWorld([
    { id: "test-floor", kind: "FLOOR", center: [0, -0.25, 0], size: [240, 0.5, 240] },
    { id: "test-stand", kind: "FLOOR", center: [0, 0.5, z], size: [2, 1, 2] },
  ]) });
  const stood = enemyFixture("IRRIGATION_SPRAYER", 0, true, raised);
  stood.bot.nextHit = Infinity;
  stood.bot.nextSwing = 0;
  stood.player.entity.motion = motionAt([0, 1, z]);
  stood.tick(100);
  expect(stood.hits).toEqual([]);
  // A metre into a jump over the floor there, they are in it as they are standing on it.
  const f = enemyFixture("IRRIGATION_SPRAYER", 0);
  f.bot.nextHit = Infinity;
  f.bot.nextSwing = 0;
  f.player.entity.motion = motionAt([0, 1, z]);
  f.tick(100);
  expect(f.hits.map(hit => hit.verb)).toEqual(["SQUIRT"]);
});

for (const [enemyId, verb, extent] of [
  ["WELDING_DRONE", "SPARK", 2.2],
  ["IRRIGATION_SPRAYER", "FLOOD", 12],
] as const) {
  test(`${enemyId} approaches its due ${verb} ground despite auto reach, firing on the way`, () => {
    const f = enemyFixture(enemyId, 0, false), auto = enemyId === "IRRIGATION_SPRAYER" ? 20 : 5;
    f.player.entity.motion = motionAt([0, 0, f.home[2] + auto + combatRadius(f.bot.entity) + RADIUS - 1]);
    f.bot.nextHit = 1000;
    f.bot.next = placeOf(enemyId, verb);
    f.bot.nextSwing = 0;
    f.tick(100);
    expect(f.bot.entity.motion.position).toEqual(f.home);
    expect(f.bot.windup).toBeUndefined();
    expect(f.hits.map(hit => hit.verb)).toEqual([f.bot.enemy.auto.verb]);
    f.bot.nextSwing = 1000;
    f.tick(1000);
    expect(f.bot.entity.motion.position[2]).toBeGreaterThan(f.home[2]);
    expect(f.bot.windup).toBeUndefined();
    expect(f.hits.map(hit => hit.verb)).toEqual([f.bot.enemy.auto.verb, f.bot.enemy.auto.verb]);
    for (let now = 1100; now <= 5000 && !f.bot.windup; now += 100) {
      f.tick(now);
      const span = f.player.entity.motion.position[2] - f.bot.entity.motion.position[2];
      if (span > extent) expect(f.bot.windup).toBeUndefined();
    }
    const cast = f.bot.windup!;
    expect(cast).toBeDefined();
    expect(cast.attack.verb).toBe(verb);
    expect(insideTelegraph(cast.shape, f.player.entity.motion.position)).toBe(true);
    const stopped: [number, number, number] = [...f.bot.entity.motion.position];
    f.tick(cast.endAt);
    f.tick(cast.endAt + 100);
    expect(f.bot.entity.motion.position).toEqual(stopped);
  });
}

test("a reachable attack casts while the next in the list stays due out of reach", () => {
  const f = enemyFixture("IRRIGATION_SPRAYER", 6);
  f.bot.enemy = { ...f.bot.enemy, attacks: f.bot.enemy.attacks.map(attack => attack.verb === "FLOOD"
    ? { ...attack, shape: { kind: "LINE", length: 1, width: 1 } } : attack) };
  f.tick(100);
  expect(f.bot.windup?.attack.verb).toBe("SPRAY");
  expect(f.bot.next).toBe(placeOf("IRRIGATION_SPRAYER", "FLOOD"));
  expect(insideTelegraph(f.bot.windup!.shape, f.player.entity.motion.position)).toBe(true);
});

test("a telegraph waits when low cover blocks its own hit even though the player can see the enemy", () => {
  const index = new BoxIndex([{ id: "low-cover", kind: "WALL", center: [0, 0.6, -27], size: [2, 1.2, 0.5] }]);
  const world = { ...encounterWorld, ground: { ...encounterWorld.ground, index } };
  const f = enemyFixture("IRRIGATION_SPRAYER", 6, true, world);
  const from = f.bot.entity.motion.position, to = f.player.entity.motion.position;
  expect(lineOfSight(sightOrigin(to), targetAnchor(from, true), index)).toBe(true);
  expect(lineOfSight(sightOrigin(from, true), targetAnchor(to), index)).toBe(false);
  f.tick(100);
  expect(f.bot.windup).toBeUndefined();
  expect(f.hits).toEqual([]);
  f.player.entity.motion.position[0] = 4;
  f.tick(200);
  expect(f.bot.windup?.attack.verb).toBe("FLOOD");
  expect(insideTelegraph(f.bot.windup!.shape, f.player.entity.motion.position)).toBe(true);
});

for (const verb of ["SWEEP", "CUTTER_WHIRL"] as const) {
  test(`a rooted cutter casts its ${verb} on the actual dash-expanded boundary, never outside it, and stays put`, () => {
    const f = enemyFixture("INDUSTRIAL_CUTTER", 0), attack = f.bot.enemy.attacks[placeOf("INDUSTRIAL_CUTTER", verb)]!;
    const ground = attackGround(attack), extent = ground.kind === "LINE" ? ground.length : ground.radius;
    f.bot.nextHit = 0;
    f.bot.next = placeOf("INDUSTRIAL_CUTTER", verb);
    // Only this attack: the other, reaching farther or not, waits out a lock.
    f.bot.locked = { [verb === "SWEEP" ? "CUTTER_WHIRL" : "SWEEP"]: Infinity };
    f.bot.nextSwing = Infinity;
    f.player.entity.motion = motionAt([0, 0, f.home[2] + extent + 0.01]);
    f.tick(100);
    expect(f.bot.windup).toBeUndefined();
    expect(f.hits).toEqual([]);
    f.player.entity.motion = motionAt([0, 0, f.home[2] + extent]);
    f.tick(200);
    const cast = f.bot.windup!;
    expect(cast?.attack).toBe(attack);
    expect(extent).toBeGreaterThan(attack.shape.kind === "LINE" ? attack.shape.length : attack.shape.radius);
    expect(attack.dash).toBeGreaterThan(0);
    expect(insideTelegraph(cast.shape, f.player.entity.motion.position)).toBe(true);
    f.tick(cast.endAt);
    expect(f.hits.map(hit => hit.verb)).toEqual([attack.verb]);
    expect(f.bot.entity.motion.position).toEqual(f.home);
    expect(f.bot.dash).toBeUndefined();
    expect(f.bot.entity.dash).toBeNull();
  });
}

test("a charge lands its hit, then dashes along its ground to its dash's end or its target's body, as the attack's last phase, published while it runs", () => {
  const f = enemyFixture("HEAVY_LOADER", 6, false), attack = f.bot.enemy.attacks[placeOf("HEAVY_LOADER", "CHARGE")]!;
  f.bot.nextSwing = Infinity;
  f.tick(100);
  const cast = f.bot.windup!;
  expect(cast.attack).toBe(attack);
  let now = cast.endAt;
  f.tick(now);
  expect(f.hits.map(hit => hit.verb)).toEqual([attack.verb]);
  const from = [...f.bot.entity.motion.position], dash = f.bot.entity.dash!;
  expect(dash.abilityId).toBe(attack.verb);
  expect(dash.endAt - dash.startAt).toBeCloseTo(attack.dash! / ENEMY_SPEED.dash * 1000, 6);
  const speeds: number[] = [];
  while (f.bot.entity.dash && now < dash.endAt + 1000) {
    f.tick(now += 100);
    speeds.push(Math.hypot(f.bot.entity.motion.velocity[0], f.bot.entity.motion.velocity[2]));
  }
  expect(f.bot.entity.dash).toBeNull();
  expect(Math.max(...speeds)).toBeCloseTo(ENEMY_SPEED.dash, 6);
  const to = f.bot.entity.motion.position;
  // It never ends its dash standing on the captain it struck.
  const gap = bodyDistance(from as [number, number, number], f.player.entity.motion.position, combatRadius(f.bot.entity), combatRadius(f.player.entity));
  expect(Math.hypot(to[0] - from[0]!, to[2] - from[2]!)).toBeCloseTo(Math.min(attack.dash!, Math.max(0, gap)), 6);
  expect(Math.atan2(to[0] - from[0]!, to[2] - from[2]!)).toBeCloseTo(cast.shape.yaw, 6);
  expect(f.hits).toHaveLength(1);
});

test("telegraphs use their drawn floor shape rather than a 3D auto-range sphere", () => {
  const f = enemyFixture("IRRIGATION_SPRAYER", 12);
  f.player.entity.motion.position[1] = 1;
  f.tick(100);
  expect(f.bot.windup?.attack.verb).toBe("FLOOD");
  expect(insideTelegraph(f.bot.windup!.shape, f.player.entity.motion.position)).toBe(true);
});

for (const casting of ["CUTTER_WHIRL", "SWEEP", "none"] as const) {
  test(`Disruptor against ${casting} deals damage only when it stops an interruptible windup`, async () => {
    h = await startGame();
    const client = await h.newPlayer("Ada"), shard = shardOf(h), player = shard.players.get(client.id)!;
    standAt(h, client, [-2, 0, -25], Math.PI);
    shard.combat.arm(player, { ...resolveKit("CIRCUITBREAKER_PISTOL"), auto: null }, h.now());
    shard.random = () => 0.5;
    player.stats.critChance = 0;
    const bot = shard.encounters.spawnDev(client.id, "INDUSTRIAL_CUTTER", 3, [-2, 0, -27], 0, h.now());
    const breaks = casting === "CUTTER_WHIRL";
    if (casting !== "none") {
      shard.encounters.engage(bot, client.id, h.now());
      bot.nextHit = h.now();
      bot.next = placeOf("INDUSTRIAL_CUTTER", casting);
      h.advance(100);
      expect(bot.windup?.attack.verb).toBe(casting);
      expect(bot.windup!.attack.interruptible).toBe(breaks);
    } else expect(bot.windup).toBeUndefined();
    const windup = bot.windup, shields = bot.entity.shields!.value, pressed = h.now();
    expect(shard.combat.press(player, "DISRUPTOR_ROUND", bot.entity.id, pressed, pressed).status).toBe("APPLIED");
    if (breaks) {
      expect(bot.entity.shields!.value).toBeLessThan(shields);
      expect(bot.windup).toBeUndefined();
      expect(bot.entity.cast).toBeNull();
      expect(bot.locked.CUTTER_WHIRL).toBeGreaterThanOrEqual(pressed + COMBAT.interruptLockoutMs);
    } else {
      expect(bot.entity.shields!.value).toBe(shields);
      expect(bot.windup).toBe(windup);
      expect(bot.locked).toEqual({});
    }
    const dealt = shields - bot.entity.shields!.value;
    h.advance(100);
    const hits = client.all("combat_hit").filter(hit => hit.sourceId === player.id && hit.abilityId === "DISRUPTOR_ROUND");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ targetId: bot.entity.id, interrupted: breaks });
    expect(hits[0]!.amount).toBeCloseTo(dealt, 10);
    if (breaks) {
      expect(hits[0]!.amount).toBeGreaterThan(0);
      expect(client.all("action_end")).toContainEqual(expect.objectContaining({
        sourceId: bot.entity.id, actionId: windup!.actionId, outcome: "CANCELLED", reason: "DAMAGE",
      }));
    } else expect(hits[0]!.amount).toBe(0);
  });
}

test("Explosive Shot deals the full primary hit to neighbors inside and on the splash radius, but not outside", async () => {
  h = await startGame();
  const client = await h.newPlayer("Ada"), shard = shardOf(h), player = shard.players.get(client.id)!;
  standAt(h, client, [-2, 0, -25], Math.PI);
  const kit = resolveKit("SUNBURST_PISTOL"), radius = effectOf(kit.abilities.find(({ id }) => id === "EXPLOSIVE_SHOT")!, "SPLASH")!.radius;
  shard.combat.arm(player, { ...kit, auto: null }, h.now());
  shard.random = () => 0.5;
  player.stats.critChance = 0;
  const targets = [0, radius - 0.01, radius, radius + 0.01].map(offset =>
    shard.encounters.spawnDev(client.id, "INDUSTRIAL_CUTTER", 3, [-2 + offset, 0, -27], 0, h.now()));
  const shields = targets.map(bot => bot.entity.shields!.value);
  const now = h.now();
  expect(shard.combat.press(player, "EXPLOSIVE_SHOT", targets[0]!.entity.id, now, now).status).toBe("APPLIED");
  expect(targets[0]!.entity.shields!.value).toBe(shields[0]!);
  landShots(h);
  const damage = shields[0]! - targets[0]!.entity.shields!.value;
  expect(damage).toBeGreaterThan(0);
  expect(targets.map((bot, index) => shields[index]! - bot.entity.shields!.value)).toEqual([damage, damage, damage, 0]);
  const hits = client.all("combat_hit").filter(hit => hit.sourceId === player.id && hit.abilityId === "EXPLOSIVE_SHOT");
  const hitTargets = targets.slice(0, 3).map(bot => bot.entity.id).sort();
  expect(hits.filter(hit => targets.some(bot => bot.entity.id === hit.targetId)).map(hit => hit.targetId).sort()).toEqual(hitTargets);
  const primary = hits.find(hit => hit.targetId === targets[0]!.entity.id)!;
  for (const bot of targets.slice(0, 3)) {
    expect(hits.find(hit => hit.targetId === bot.entity.id)).toMatchObject({
      amount: primary.amount, actionId: primary.actionId, interrupted: false, crit: false,
    });
  }
});

test("an interrupted attack is locked out for eight seconds, then the next must be dodged before Disruptor returns", () => {
  const interrupt = CONTENT.abilities.DISRUPTOR_ROUND!;
  for (const enemy of Object.values(CONTENT.enemies)) enemy.attacks.forEach((attack, index) => {
    if (!attack.interruptible) return;
    const start = 1000, ready = 0;
    for (const reaction of [650, windupSeconds(enemy, attack) * 1000 - 1]) {
      const pressed = start + reaction, lockedUntil = interruptLockedUntil(undefined, pressed), locked = { [attack.verb]: lockedUntil };
      expect(lockedUntil).toBe(pressed + 8000);
      expect(nextEnemyAttack(enemy, 0, index, lockedUntil - 1, ready, locked)?.attack, enemy.id).not.toBe(attack);
      expect(nextEnemyAttack(enemy, 0, index, lockedUntil, ready, locked)?.attack, enemy.id).toBe(attack);
      const nextPress = lockedUntil + reaction, cooldownReady = pressed + interrupt.cooldown * 1000;
      expect(nextPress).toBeLessThan(cooldownReady);
      // Another attack comes between, a quiet gap at least the rhythm's shortest after each strike.
      const wait = telegraphWaitMs(enemy.levels[0], TELEGRAPH_RHYTHM.gap, -1);
      expect(lockedUntil + 2 * wait + reaction, enemy.id).toBeGreaterThanOrEqual(cooldownReady);
    }
    expect(interruptLockedUntil(start + 30_000, start)).toBe(start + 30_000);
  });
});

test("one telegraph clock gates every attack; attacks come in their listed order, skipping one that does not reach", () => {
  for (const enemy of Object.values(CONTENT.enemies)) {
    const due = 2000;
    expect(nextEnemyAttack(enemy, 0, 0, due - 1, due, {})).toBeNull();
    enemy.attacks.forEach((attack, index) => {
      const label = `${enemy.id} ${attack.verb}`, reach = attackReach(attack);
      expect(nextEnemyAttack(enemy, 0, index, due, due, {}), label).toEqual({ attack, index });
      expect(nextEnemyAttack(enemy, reach, index, due, due, {})?.attack, label).toBe(attack);
      expect(nextEnemyAttack(enemy, reach + 0.01, index, due, due, {})?.attack, label).not.toBe(attack);
    });
  }
});

test("enemy levels outside the authored band are rejected", () => {
  for (const enemy of Object.values(CONTENT.enemies)) {
    expect(() => enemyStats(enemy, enemy.levels[0] - 1)).toThrow("no authored stats");
    expect(() => enemyStats(enemy, enemy.levels[1] + 1)).toThrow("no authored stats");
  }
});

test("a telegraph's lead comes from the player's accepted poses, whatever velocity their client reports", () => {
  const f = enemyFixture("MAINTENANCE_DRONE", 2.5), now = 100;
  const around = (ms: number): [number, number, number] => [Math.sin(ms / 1000) * 2.5 + f.home[0], 0, Math.cos(ms / 1000) * 2.5 + f.home[2]];
  const history = Array.from({ length: 9 }, (_, i) => {
    const ms = now - 400 + i * 50;
    return { at: ms, sent: ms, motion: { ...motionAt(around(ms)), velocity: [0, 0, 0] as [number, number, number] } };
  });
  Object.assign(f.player, { history });
  f.player.entity.motion = { ...motionAt(around(now)), velocity: [0, 0, 0] };
  f.tick(now);
  const cast = f.bot.windup!, here = around(now);
  expect(cast).toBeDefined();
  const bearing = Math.atan2(here[0] - f.home[0], here[2] - f.home[2]);
  expect(cast.shape.yaw - bearing).toBeGreaterThan(0.5);
});

test("a telegraph's hit waits for the sample of its target's pose at the landing, and lands on the latest if none comes", () => {
  const f = enemyFixture("MAINTENANCE_DRONE", 2);
  const stand = f.player.entity.motion.position, history = [{ at: 0, sent: 0, motion: motionAt(stand) }];
  Object.assign(f.player, { history });
  f.tick(100);
  const cast = f.bot.windup!;
  f.tick(cast.endAt);
  expect(f.hits.filter(hit => hit.verb === cast.attack.verb)).toEqual([]);
  f.tick(cast.endAt + 150);
  expect(f.hits.filter(hit => hit.verb === cast.attack.verb)).toHaveLength(1);
});

test("circle-strafing a locked telegraph no longer dodges it for free; reversing or stopping once it is cast does", () => {
  const results: Record<string, number> = {};
  for (const policy of ["steady", "reverse", "stop"] as const) {
    const open = { ...encounterWorld, ground: { ...encounterWorld.ground, index: new BoxIndex([]) } };
    const f = enemyFixture("MAGPIE", 3, true, open), centre = f.home;
    let angle = 0, rate = 1, ms = 0;
    const history: { at: number; sent: number; motion: ReturnType<typeof motionAt> }[] = [];
    Object.assign(f.player, { history });
    f.bot.nextHit = 1000; // The captain has been circling a while before the first telegraph.
    while (ms < 20_000) {
      ms += 100;
      // Once a telegraph is cast, the dodging policies change course on the player's own side; steady never does.
      if (f.bot.windup && policy !== "steady") rate = policy === "reverse" ? -1 : 0;
      else rate = 1;
      angle += rate * 0.1;
      const position: [number, number, number] = [centre[0] + Math.sin(angle) * 3, 0, centre[2] + Math.cos(angle) * 3];
      f.player.entity.motion = motionAt(position);
      history.push({ at: ms, sent: ms, motion: f.player.entity.motion });
      if (history.length > 6) history.shift();
      f.bot.actedAt = ms; // The fight is live: a rooted enemy that makes no headway would otherwise give up and evade.
      f.tick(ms);
    }
    results[policy] = f.hits.filter(hit => hit.verb === "LUNGE").length;
  }
  expect(results.steady).toBeGreaterThanOrEqual(2);
  expect(results.reverse).toBe(0);
  expect(results.stop).toBe(0);
});
