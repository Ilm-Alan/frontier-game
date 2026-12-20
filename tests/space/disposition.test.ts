// Explicit enemy dispositions, independent of location; neutral fights are hostile only to their participants.
import { afterEach, describe, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { respawnSeconds } from "../../src/shared/rules";
import { type Harness, type ScriptedClient } from "../harness";
import type { SystemShard } from "../../src/server/system/shard";
import { Enemies } from "../../src/server/system/enemies";
import { grantShip } from "../../src/server/system/ships";
import { add, distance, EMPTY_WORLD, normalize, scale, sub, type Vec3 } from "../../src/shared/flight";
import { CONTENT } from "../../src/shared/content";
import { SOL_SPAWNS } from "../../src/shared/fight";
import { ENEMY_AGGRO } from "../../src/shared/enemy-aggro";
import { SOL, stationById } from "../../src/shared/space";

const DRONE = CONTENT.spaceEnemies.SCOUT_DRONE!;
const FARADAY = stationById(SOL, "FARADAY")!;
const ROCKS = SOL.sites.find(p => p.id === "GANTRY_ROCKS")!;
let h: Harness;
afterEach(() => h?.stop());
const shard = () => h.shard<SystemShard>(EARTH);

/** A player with a ship, at the helm at `position` facing `forward`, still. */
async function flying(name: string, position: Vec3, forward: Vec3 = [0, 0, 1]): Promise<{ client: ScriptedClient; shipId: string }> {
  const client = await h.newPlayer(name);
  const shipId = grantShip(h.db, client.id);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.take("shard_changed");
  client.dev("system.helm");
  client.dev("system.teleport", { position, forward });
  return { client, shipId };
}
/** A drone of nobody's spawn at `at`, fighting nobody. */
const drone = (at: Vec3) => shard().enemies.add(DRONE, at, [0, 0, 0, 1], null, null);
const fighting = (shipId: string) => [...shard().enemies.enemies.values()].filter(e => e.target === shipId);

describe("space dispositions", () => {
  test("working patrols stay neutral and dangerous stretches stay hostile after respawn", () => {
    let now = 0;
    const host = { now: () => now, spawn() {}, despawn() {}, publish() {}, party: (id: string) => [id] };
    for (const spawn of SOL_SPAWNS) {
      const expected = spawn.disposition ?? CONTENT.spaceEnemies[spawn.enemyId]!.disposition;
      const enemies = new Enemies(host, SOL, EMPTY_WORLD, [{ ...spawn, count: 1 }], () => 0.75);
      const enemy = [...enemies.enemies.values()][0]!;
      expect(enemy.disposition).toBe(expected);
      expect(enemy.entity.hostile).toBe(expected === "HOSTILE");
      enemies.kill(enemy);
      now += respawnSeconds(CONTENT.spaceEnemies[spawn.enemyId]!.rank) * 1000;
      enemies.tick(0, [], []);
      const returned = [...enemies.enemies.values()][0]!;
      expect(returned.id).not.toBe(enemy.id);
      expect(returned.disposition).toBe(expected);
      expect(returned.entity.hostile).toBe(expected === "HOSTILE");
    }
  });

  test("a ship flies through the home rock field, past drones in it and the Kestrel's and the Gantry spoil's, untouched", async () => {
    h = await startSystem();
    const across = normalize(sub(ROCKS.position, FARADAY.position));
    const rocks = [-0.6, -0.2, 0.2, 0.6].map(f => drone(add(ROCKS.position, scale(across, f * ROCKS.fieldRadius))));
    const { client, shipId } = await flying("Ada", FARADAY.position);
    client.drain();
    // Out from the station through the field, then a pass by each spawn within the shared aggro radius.
    const legs: Vec3[] = [];
    for (let i = 0; i <= 30; i++) legs.push(add(FARADAY.position, scale(across, (i / 30) * (distance(FARADAY.position, ROCKS.position) + ROCKS.fieldRadius + 200))));
    for (const id of ["KESTREL_DRONES", "GANTRY_SPOIL_DRONES"]) {
      const spawn = SOL_SPAWNS.find(s => s.id === id)!;
      for (const e of shard().enemies.enemies.values())
        if (e.spawn === spawn) legs.push(add(e.position, [0, 0.5 * ENEMY_AGGRO.space, 0]), add(e.position, [0, 120, 0]));
    }
    for (const at of legs) {
      client.dev("system.teleport", { position: at, forward: across, speed: 0 });
      for (let t = 0; t < 1000; t += 250) {
        h.advance(250);
        expect(fighting(shipId)).toEqual([]);
      }
    }
    expect(client.has("ship_hit")).toBe(false);
    expect(rocks.every(e => shard().enemies.enemy(e.id)!.target === null)).toBe(true);
  });

  test("shot in the home rock field, a drone turns on the shooter and fights as anywhere", async () => {
    h = await startSystem();
    const at = ROCKS.position, enemy = drone(at);
    const { client, shipId } = await flying("Ada", add(at, [0, 400, 0]), [0, -1, 0]);
    client.drain();
    h.advance(1000);
    expect(enemy.target).toBeNull();
    // Every hit on an enemy (guns or missiles) lands through `damage`.
    shard().enemies.damage(enemy, 1, shipId);
    expect(enemy.target).toBe(shipId);
    for (let i = 0; i < 60 && !client.has("ship_hit"); i++) h.advance(250);
    expect(client.take("ship_hit").shipId).toBe(shipId);
    expect(enemy.target).toBe(shipId);
  });

  test("neutral hostility is replicated to attackers and their current party, never strangers, and resets on evade", async () => {
    h = await startSystem();
    const at = add(FARADAY.position, [0, 3000, 0]);
    const ada = await flying("Ada", at), bo = await flying("Bo", add(at, [100, 0, 0])), cy = await flying("Cy", add(at, [-100, 0, 0]));
    const enemy = drone(add(at, [0, 0, 400]));
    h.advance(100);
    for (const { client } of [ada, bo, cy]) expect(client.view.get(enemy.id)?.hostile).toBe(false);
    shard().enemies.damage(enemy, 0, ada.shipId, ada.client.id);
    expect(ada.client.view.get(enemy.id)?.hostile).toBe(true);
    expect(bo.client.view.get(enemy.id)?.hostile).toBe(false);
    expect(cy.client.view.get(enemy.id)?.hostile).toBe(false);
    ada.client.command("party_invite", { name: "bo" });
    bo.client.command("party_accept", { inviteId: bo.client.take("party_invite_received").inviteId });
    expect(bo.client.view.get(enemy.id)?.hostile).toBe(true);
    bo.client.command("party_leave", {});
    expect(bo.client.view.get(enemy.id)?.hostile).toBe(false);
    // A second attacker changes color even with no damage or tap ownership change.
    shard().enemies.damage(enemy, 0, bo.shipId, bo.client.id);
    expect(bo.client.view.get(enemy.id)?.hostile).toBe(true);
    expect(cy.client.view.get(enemy.id)?.hostile).toBe(false);
    // Releasing the tapper does not erase an unrelated participant's fight.
    shard().enemies.release(ada.client.id);
    expect(enemy.tapper).toBeNull();
    expect(enemy.attackers.has(bo.client.id)).toBe(true);
    expect(bo.client.view.get(enemy.id)?.hostile).toBe(true);
    // Keep ships visible but force a leash and let the unchanged five-second hold expire.
    enemy.home = add(enemy.position, [ENEMY_AGGRO.space * ENEMY_AGGRO.leashMultiplier + 1000, 0, 0]);
    h.advance(ENEMY_AGGRO.holdSeconds * 1000);
    expect(enemy.target).toBeNull();
    expect(enemy.returning).toBe(true);
    expect(enemy.attackers.size).toBe(0);
    for (const { client } of [ada, bo, cy]) expect(client.view.get(enemy.id)?.hostile).toBe(false);
  });

  test("an initially engaged neutral projects its target pilot and party without a tap, then resets when forgotten", async () => {
    h = await startSystem();
    const at = add(FARADAY.position, [0, 3000, 0]);
    const ada = await flying("Ada", at), bo = await flying("Bo", add(at, [100, 0, 0]));
    const enemy = shard().enemies.add(DRONE, add(at, [0, 0, 400]), [0, 0, 0, 1], null, ada.shipId);
    h.advance(100);
    expect(enemy.attackers.size).toBe(0);
    expect(ada.client.view.get(enemy.id)?.hostile).toBe(true);
    expect(bo.client.view.get(enemy.id)?.hostile).toBe(false);
    ada.client.command("party_invite", { name: "bo" });
    bo.client.command("party_accept", { inviteId: bo.client.take("party_invite_received").inviteId });
    expect(bo.client.view.get(enemy.id)?.hostile).toBe(true);
    bo.client.command("party_leave", {});
    // Handover's server seam must invalidate the same entity without a new hit or target change.
    shard().ships.get(ada.shipId)!.pilotId = bo.client.id;
    shard().enemies.pilotChanged(ada.shipId);
    expect(ada.client.view.get(enemy.id)?.hostile).toBe(false);
    expect(bo.client.view.get(enemy.id)?.hostile).toBe(true);
    shard().enemies.forget(ada.shipId);
    expect(ada.client.view.get(enemy.id)?.hostile).toBe(false);
    expect(bo.client.view.get(enemy.id)?.hostile).toBe(false);
  });
});
