import { expect, test } from "bun:test";
import { Serial } from "../../src/server/shard/serial";
import { Encounters } from "../../src/server/zone/encounters";
import { worldFor } from "../../src/server/zone/world";
import { CONTENT } from "../../src/shared/content";
import { ENEMY_AGGRO } from "../../src/shared/enemy-aggro";
import { motionAt, type Entity } from "../../src/shared/protocol/entities";
import type { Vec3 } from "../../src/shared/protocol";
import { combatRadius } from "../../src/shared/rules";
import { RADIUS } from "../../src/shared/ground";
import { startGame } from "../harness/game";
import type { ZoneShard } from "../../src/server/zone/shard";
import { objectAt } from "../harness/zone";
import { flatGeometry } from "../harness/flat-world";

const world = worldFor(CONTENT.zones.FARADAY_STATION!, flatGeometry());
function fixture(enemyId = "WELDING_DRONE", peaceful = false, home: Vec3 = [0, 0, -30], aggroRange?: number) {
  const players = new Map<string, { id: string; entity: Entity; combat: { defeated: boolean } }>();
  const add = (id: string, at: Vec3) => {
    const player = { id, entity: { id, kind: "PLAYER" as const, name: id, motion: motionAt(at), asOf: 0 }, combat: { defeated: false } };
    players.set(id, player);
    return player;
  };
  const encounters = new Encounters({
    serial: new Serial(),
    combatants: () => players.values(), combatant: id => players.get(id), party: id => [id],
    spawn() {}, despawn() {}, publish() {}, broadcast() {}, attack() {}, random: () => 0.5,
  }, [{ id: "test", enemyId, position: home, yaw: 0, level: CONTENT.enemies[enemyId]!.levels[0] }], 0, peaceful, world);
  const bot = [...encounters.bots.values()][0]!;
  if (aggroRange !== undefined) bot.enemy = { ...bot.enemy, aggroRange };
  // Keep distance observations independent of movement, without disabling sight or target selection.
  bot.entity.statuses = [{ id: "ROOTED", abilityId: "CRYO_BURST", sourceId: "test", startAt: 0, endsAt: Infinity }];
  return { encounters, bot, add, tick: (now: number) => encounters.tick(now, 0.1) };
}

const aggroRange = 45;
for (const axis of [0, 2] as const) for (const joining of [false, true]) {
  test(`${joining ? "combat join" : "acquisition"} with ${aggroRange} m notice spans cells on axis ${axis}`, () => {
    const home: Vec3 = axis === 0 ? [-19.5, 0, -30] : [-40, 0, -19.5];
    const f = fixture("WELDING_DRONE", false, home, aggroRange), at: Vec3 = [...home];
    at[axis] -= aggroRange + combatRadius(f.bot.entity) + RADIUS;
    const player = f.add("visitor", at);
    if (joining) {
      const owner = f.add("owner", [home[0], 0, home[2] + 1]);
      f.encounters.engage(f.bot, owner.id, 0);
    }
    f.tick(100);
    expect(f.bot.threat.has(player.id)).toBe(true);
  });
}

test("peaceful enemies and neutral dispositions still require provocation", () => {
  for (const [enemyId, peaceful] of [["WELDING_DRONE", true], ["MAINTENANCE_DRONE", false]] as const) {
    const f = fixture(enemyId, peaceful), player = f.add("visitor", [1, 0, -30]);
    f.tick(100);
    expect(f.bot.entity.state).toBe("IDLE");
    f.encounters.claim(f.bot, player.id, 200, 1);
    f.tick(300);
    expect(f.bot.threat.has(player.id)).toBe(true);
  }
});

test("working a garden valve does not engage nearby neutral sprayers", async () => {
  const h = await startGame();
  try {
    const client = await h.newPlayer("Ada"), zone = h.shard<ZoneShard>("ZONE:FARADAY_STATION");
    const player = zone.players.get(client.id)!;
    client.dev("zone.quest", { questId: "CLEAR_THE_GARDEN_LINES", state: "ACTIVE" });
    const sprayers = CONTENT.quests.CLEAR_THE_GARDEN_LINES!.objectives.find(({ id }) => id === "SPRAYERS_DOWN")!.count;
    for (let i = 0; i < sprayers; i++) zone.characters.event(player.c, { kind: "DEFEAT", target: "IRRIGATION_SPRAYER" });
    const valve = zone.zone.interactables.find(object => object.id === "GARDEN_VALVE_WEST")!;
    client.dev("zone.teleport", { position: objectAt(valve.id) });
    h.advance(1000);
    expect(zone.encounters.inCombat(client.id)).toBe(false);
    expect(client.command("interact", { entityId: `object-${valve.id}` }).status).toBe("APPLIED");
    h.advance(3100);
    expect(player.c.quests.get("CLEAR_THE_GARDEN_LINES")?.VALVE_WEST).toBe(1);
    expect(client.all("action_end").filter(event => event.sourceId === client.id)).toMatchObject([{ outcome: "COMPLETE" }]);
    expect(client.all("combat_hit").filter(event => event.targetId === client.id)).toEqual([]);
    expect(zone.encounters.inCombat(client.id)).toBe(false);
  } finally {
    await h.stop();
  }
});

test("initial acquisition respects LOS and rechecks when a blocked visitor moves", () => {
  const f = fixture("WELDING_DRONE", false, [10, 0, 0]), player = f.add("visitor", [22, 0, 0]);
  f.tick(100);
  f.tick(200);
  expect(f.bot.entity.state).toBe("IDLE");
  player.entity.motion = motionAt([10, 0, 10]);
  f.tick(300);
  expect(f.bot.threat.has(player.id)).toBe(true);
});

test(`combat joins use the inclusive ${aggroRange} m clear-space radius`, () => {
  const f = fixture("WELDING_DRONE", false, [0, 0, -30], aggroRange), reach = aggroRange + combatRadius(f.bot.entity) + RADIUS;
  const owner = f.add("owner", [0, 0, -29]), visitor = f.add("visitor", [reach + 0.01, 0, -30]);
  f.encounters.engage(f.bot, owner.id, 0);
  f.tick(100);
  expect(f.bot.threat.has(visitor.id)).toBe(false);
  visitor.entity.motion = motionAt([reach, 0, -30]);
  f.bot.nextHit = 0;
  f.bot.windup = undefined;
  f.tick(200);
  expect(f.bot.threat.has(visitor.id)).toBe(true);
});

test(`a player stays in the fight at the inclusive edge of ${aggroRange} m aggro plus the keep margin, and beyond it is let go 10 s after the last damage`, () => {
  const f = fixture("WELDING_DRONE", false, [0, 0, -30], aggroRange), edge = aggroRange + ENEMY_AGGRO.keep * ENEMY_AGGRO.ground + combatRadius(f.bot.entity) + RADIUS;
  const player = f.add("visitor", [edge, 0, -30]), release = ENEMY_AGGRO.disengageSeconds * 1000;
  f.encounters.engage(f.bot, player.id, 0);
  f.tick(release * 3);
  expect(f.bot.threat.has(player.id)).toBe(true);
  player.entity.motion = motionAt([edge + 0.01, 0, -30]);
  f.tick(release * 3 + 1000);
  f.encounters.struck(f.bot, player.id, release * 3 + 1000);
  f.tick(release * 4 + 999);
  expect(f.bot.threat.has(player.id)).toBe(true);
  f.tick(release * 4 + 1000);
  expect(f.bot.threat.has(player.id)).toBe(false);
  expect(f.bot.entity.state).toBe("EVADING");
});

test(`hostile actions hold the leash for ${aggroRange} m aggro until the shared hold expires`, () => {
  const f = fixture("WELDING_DRONE", false, [0, 0, -30], aggroRange), player = f.add("visitor", [0, 0, -29]);
  f.bot.entity.motion = motionAt([aggroRange * ENEMY_AGGRO.leashMultiplier, 0, -30]);
  player.entity.motion = motionAt([aggroRange * ENEMY_AGGRO.leashMultiplier + 1, 0, -30]);
  f.encounters.claim(f.bot, player.id, 0, 1);
  const hold = ENEMY_AGGRO.holdSeconds * 1000;
  f.tick(hold - 1);
  expect(f.bot.entity.state).toBe("ACTIVE");
  f.tick(hold);
  expect(f.bot.entity.state).toBe("EVADING");
});
