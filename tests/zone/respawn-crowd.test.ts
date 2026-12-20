import { expect, test } from "bun:test";
import { Serial } from "../../src/server/shard/serial";
import { Encounters } from "../../src/server/zone/encounters";
import { worldFor } from "../../src/server/zone/world";
import { CONTENT } from "../../src/shared/content";
import type { Vec3 } from "../../src/shared/protocol";
import { motionAt, type Entity } from "../../src/shared/protocol/entities";
import { respawnSeconds } from "../../src/shared/rules";
import { RANKS } from "../../src/shared/ranks";
import { flatGeometry } from "../harness/flat-world";

// A dead common spawn's timer runs at 1 + 0.5 × (n − 1) times its respawn, n living captains within 60 m of the spawn
// point, capped at 6×; the crowd is read every second, so arriving speeds a timer and leaving slows it. Nothing waits
// for the camp to be empty: standing on a spawn point never holds it back. An elite's or a boss's never speeds up.
const enemy = CONTENT.enemies.MAINTENANCE_DRONE!;
const world = worldFor(CONTENT.zones.FARADAY_STATION!, flatGeometry());
const AT: Vec3 = [-1.6, 0, -28.2];
const RESPAWN = respawnSeconds("NORMAL");

/** One drone spawn on the real encounter timers, with scripted captains that the crowd count reads each second. */
function camp(respawns = true) {
  const players = new Map<string, { id: string; entity: Entity; combat: { defeated: boolean } }>();
  const encounters = new Encounters({
    serial: new Serial(),
    combatants: () => players.values(), combatant: id => players.get(id), party: id => [id],
    spawn() {}, despawn() {}, publish() {}, broadcast() {}, attack() {}, random: () => 0.5,
  }, [{ id: "camp-0", enemyId: enemy.id, position: AT, yaw: 0, level: enemy.levels[0] }], 0, false, world, respawns);
  const bot = [...encounters.bots.values()][0]!, spawn = bot.spawn;
  let now = 0;
  encounters.defeat(bot, now);
  return {
    spawn,
    /** Registers `count` captains `offset` m from the spawn point. */
    crowd(count: number, offset = 10) {
      const out: string[] = [];
      for (let i = 0; i < count; i++) {
        const id = `crew-${players.size}`, position: Vec3 = [AT[0] + offset, AT[1], AT[2] + i * 0.4];
        players.set(id, { id, entity: { id, kind: "PLAYER", name: id, motion: motionAt(position), asOf: 0 }, combat: { defeated: false } });
        out.push(id);
      }
      return out;
    },
    /** Sends them 100 m down the deck, out of the crowd radius. */
    leave(ids: readonly string[]) {
      for (const id of ids) players.get(id)!.entity.motion = motionAt([AT[0], AT[1], AT[2] - 100]);
    },
    /** Runs the zone's encounter ticks for `ms`, a second at a time (the crowd is read once a second). */
    run(ms: number) {
      for (const end = now + ms; now < end;) {
        const step = Math.min(1000, end - now);
        encounters.tick(now += step, step / 1000);
      }
    },
    standing: () => [...encounters.bots.values()].some(other => other.spawn === spawn && other.entity.kind === "ENEMY" && other.entity.state !== "EVADING"),
  };
}

test("alone, a spawn keeps its own respawn time and nothing holds it for a player standing on it", () => {
  const c = camp();
  // Right on the spawn point, inside the enemy's notice.
  c.crowd(1, 0);
  expect(c.spawn.respawnAt).toBe(RESPAWN * 1000);
  c.run(RESPAWN * 1000 - 2000);
  expect(c.standing()).toBe(false);
  c.run(3000);
  expect(c.standing()).toBe(true);
});

test("a crowd leaving mid-timer slows the timer back to one captain's rate", () => {
  const c = camp(), crew = c.crowd(3), left = RESPAWN - 20;
  // 10 s at 2× is 20 s of the respawn earned; alone the rest takes its own length.
  c.run(10_000);
  c.leave(crew);
  // By the time the crowd's pace would have finished it, alone it has not.
  c.run((left / 2 + 5) * 1000);
  expect(c.standing()).toBe(false);
  c.run((left / 2) * 1000);
  expect(c.standing()).toBe(true);
});

test("an elite comes back after five minutes however many captains stand on it, so a cleared stretch stays clear", () => {
  const drone = enemy as { rank: typeof enemy.rank };
  drone.rank = "ELITE";
  try {
    const c = camp();
    c.crowd(5, 0);
    expect(c.spawn.respawnAt).toBe(RANKS.ELITE.respawn * 1000);
    c.run(RANKS.ELITE.respawn * 1000 - 2000);
    expect(c.standing()).toBe(false);
    c.run(3000);
    expect(c.standing()).toBe(true);
  } finally {
    drone.rank = "NORMAL";
  }
});

test("nothing killed in an instance comes back, however long or however many wait", () => {
  const c = camp(false);
  c.crowd(5, 0);
  c.run(RANKS.BOSS.respawn * 1000 * 2);
  expect(c.standing()).toBe(false);
});
