import { afterEach, expect, test } from "bun:test";
import { aboard, EARTH, startSystem } from "../harness/system";
import { ExteriorReplica } from "../../src/client/space/exterior-replica";
import { addItems } from "../../src/server/character/character";
import type { SystemShard } from "../../src/server/system/shard";
import { add } from "../../src/shared/flight";
import { SOL_MINEABLES } from "../../src/shared/mining";
import { swapHelm } from "../../src/shared/interior";
import { type Harness, type ScriptedClient } from "../harness";

let h: Harness;
afterEach(() => h?.stop());

/** Replay the production exterior consumer; only scene snapshot resets are supplied by the mount lifecycle. */
function exterior(client: ScriptedClient) {
  const replica = new ExteriorReplica();
  for (const event of client.received) {
    if (event.op === "session_ready" || event.op === "shard_changed") replica.clear();
    replica.receive(event.op, event.d);
  }
  return replica;
}

test("cabin exterior survives helm round trips and snapshot resets without mixing occupant interest", async () => {
  h = await startSystem();
  const ada = await aboard(h, "Ada"), bo = await aboard(h, "Bo");
  h.advance(100);
  expect(exterior(ada.client).entities.get(bo.shipId)?.ship?.ownerName).toBe("Bo");
  expect(exterior(ada.client).entities.has(bo.client.id)).toBe(false);
  expect(ada.client.view.has(bo.shipId)).toBe(false);
  // The ships outside, not the enemies whose rounds carry them in and out of sight meanwhile.
  const ships = () => [...exterior(ada.client).entities.values()].filter(entity => entity.kind === "SHIP").length, initial = ships();
  for (let turn = 0; turn < 3; turn++) {
    ada.client.dev("system.helm");
    const feeds = ada.client.all("exterior").length;
    h.advance(300);
    expect(ada.client.all("exterior")).toHaveLength(feeds);
    expect(ada.client.view.has(bo.shipId)).toBe(true);
    expect(ada.client.command("helm_leave", {}).status).toBe("APPLIED");
    h.advance(100);
    expect(ships()).toBe(initial);
    expect(exterior(ada.client).entities.has(bo.shipId)).toBe(true);
    expect(ada.client.view.has(bo.shipId)).toBe(false);
  }
  ada.client.send("state_request", {});
  expect(ships()).toBe(initial);
  expect(exterior(ada.client).entities.has(bo.shipId)).toBe(true);
});

test("cabin uses public enemy and moving salvage replication with the helm's per-viewer loot rights", async () => {
  h = await startSystem();
  const ada = await aboard(h, "Ada"), bo = await aboard(h, "Bo"), shard = h.shard<SystemShard>(EARTH);
  bo.client.dev("system.helm");
  const enemy = bo.client.dev("system.spawn", { enemyId: "SCOUT_DRONE", distance: 300 }) as { id: string };
  shard.enemies.damage(shard.enemies.enemy(enemy.id)!, 1, bo.shipId, bo.client.id);
  const at = add(shard.ships.get(ada.shipId)!.state.position, [0, 100, 0]);
  const ore = [...SOL_MINEABLES.values()][0]!.ore;
  shard.mining.scatter(at, 0, [ore], { shares: new Set([ada.client.id]) });
  const privateFragment = [...shard.mining.fragments.values()].at(-1)!;
  shard.mining.scatter(add(at, [0, 31_000, 0]), 0, [ore]);
  const distantFragment = [...shard.mining.fragments.values()].at(-1)!;
  h.advance(100);
  const first = exterior(ada.client);
  expect(first.entities.get(enemy.id)?.kind).toBe("SPACE_ENEMY");
  expect(first.entities.get(enemy.id)?.spaceEnemy?.tapped).toBe(true);
  expect(bo.client.view.get(enemy.id)?.spaceEnemy?.tapped).not.toBe(true);
  expect(first.entities.has(privateFragment.entity.id)).toBe(true);
  expect(exterior(bo.client).entities.has(privateFragment.entity.id)).toBe(false);
  expect(first.entities.has(distantFragment.entity.id)).toBe(false);
  expect([...first.entities.values()].every(entity => entity.kind === "SHIP" || entity.kind === "SPACE_ENEMY" || entity.kind === "SALVAGE")).toBe(true);
  const before = [...first.entities.get(privateFragment.entity.id)!.motion.position];
  h.advance(300);
  expect(exterior(ada.client).entities.get(privateFragment.entity.id)!.motion.position).not.toEqual(before);
  expect(bo.client.command("helm_leave", {}).status).toBe("APPLIED");
  privateFragment.shares = new Set([bo.client.id]);
  h.advance(100);
  expect(exterior(ada.client).entities.has(privateFragment.entity.id)).toBe(false);
  expect(exterior(bo.client).entities.has(privateFragment.entity.id)).toBe(true);
  privateFragment.expiresAt = h.now();
  h.advance(100);
  expect(exterior(bo.client).entities.has(privateFragment.entity.id)).toBe(false);
});

test("a cabin observer sees an enemy's damage on its defense, without the shooter's hit numbers or the tap", async () => {
  h = await startSystem();
  const ada = await aboard(h, "Ada"), bo = await aboard(h, "Bo"), shard = h.shard<SystemShard>(EARTH);
  ada.client.dev("system.helm");
  const open = add(shard.ships.get(ada.shipId)!.state.position, [0, 3000, 0]);
  ada.client.dev("system.teleport", { position: open });
  bo.client.dev("system.helm");
  bo.client.dev("system.teleport", { position: add(open, [0, 600, 0]) });
  expect(bo.client.command("helm_leave", {}).status).toBe("APPLIED");
  const { id } = ada.client.dev("system.spawn", { enemyId: "PIRATE_CUTTER", distance: 150 }) as { id: string };
  const enemy = shard.enemies.enemy(id)!;
  enemy.def = { ...enemy.def, speed: 0, guns: { ...enemy.def.guns, range: 1 } };
  enemy.velocity = [0, 0, 0];
  h.advance(100);
  expect(ada.client.command("space_ability", { slot: 1, target: id }).status).toBe("APPLIED");
  for (let elapsed = 0; elapsed < 2000 && !ada.client.has("enemy_hit"); elapsed += 100) h.advance(100);
  expect(ada.client.command("space_ability", { slot: 1, target: id }).status).toBe("APPLIED");
  expect(ada.client.all("enemy_hit").length).toBeGreaterThan(0);
  expect(bo.client.has("enemy_hit")).toBe(false);
  const shown = exterior(bo.client).entities.get(id)!;
  expect(shown.defense).toEqual(enemy.entity.defense);
  expect(shown.defense!.shields).toBeLessThan(1);
  expect(shown.spaceEnemy?.tapped).toBe(true);
});

test("same-cabin REFIT drops lingering exterior ghosts before fresh admissions without clearing occupants", async () => {
  h = await startSystem();
  const ada = await aboard(h, "Ada"), bo = await aboard(h, "Bo"), shard = h.shard<SystemShard>(EARTH);
  const player = shard.players.get(ada.client.id)!;
  const [unlock] = addItems(player.character, [{ item: "ROOM_BLUEPRINT_COCKPIT", quantity: 1 }]);
  expect(ada.client.command("item_use", { instanceId: unlock!.instanceId }).status).toBe("APPLIED");
  const cy = await aboard(h, "Cy");
  expect(ada.client.command("party_invite", { targetId: cy.client.id }).status).toBe("APPLIED");
  expect(cy.client.command("party_accept", { inviteId: cy.client.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  expect(cy.client.command("beam_ship", { shipId: ada.shipId }).status).toBe("APPLIED");
  const at = add(shard.ships.get(ada.shipId)!.state.position, [0, 100, 0]);
  const ore = [...SOL_MINEABLES.values()][0]!.ore;
  shard.mining.scatter(at, 0, [ore]);
  const fragment = [...shard.mining.fragments.values()].at(-1)!;
  h.advance(100);
  expect(exterior(ada.client).entities.has(fragment.entity.id)).toBe(true);
  expect(exterior(ada.client).entities.has(bo.shipId)).toBe(true);

  // Move out of range inside the one-second linger (away from the Moon, still in Earth's region): the old view still holds it, the new one must not admit it.
  fragment.entity.motion.position = add(at, [0, -40_000, 0]);
  fragment.velocity = [0, 0, 0];
  h.advance(100);
  expect(exterior(ada.client).entities.has(fragment.entity.id)).toBe(true);
  const frameId = player.frame.id, before = ada.client.all("exterior").length;
  const helm = swapHelm(shard.ships.get(ada.shipId)!.interior, "COCKPIT");
  expect(ada.client.command("interior_apply", { interior: { rooms: helm.rooms, lighting: helm.lighting } }).status).toBe("APPLIED");
  expect(ada.client.all("player_placed").at(-1)).toMatchObject({ scene: "INTERIOR", frameId, reason: "REFIT" });
  const fresh = exterior(ada.client);
  expect(fresh.entities.has(fragment.entity.id)).toBe(false);
  expect(fresh.motionAt(fragment.entity.id, h.now())).toBeNull();
  expect(fresh.entities.has(bo.shipId)).toBe(true);
  expect(fresh.entities.has(ada.client.id)).toBe(false);
  expect(ada.client.self!.id).toBe(ada.client.id);
  expect(ada.client.view.has(cy.client.id)).toBe(true);
  expect(ada.client.view.has(bo.shipId)).toBe(false);

  fragment.expiresAt = h.now();
  h.advance(1500);
  // Resetting interest forgot this fragment, so there is no later leave to rescue a stale consumer.
  expect(ada.client.all("exterior").slice(before).some(event =>
    event.op === "entity_leave" && event.d.id === fragment.entity.id)).toBe(false);
  expect(exterior(ada.client).entities.has(fragment.entity.id)).toBe(false);
  expect(exterior(ada.client).motionAt(bo.shipId, h.now())).not.toBeNull();
});

test("a hull-only change re-places nobody and leaves the exterior view intact, showing the new hull", async () => {
  h = await startSystem();
  const ada = await aboard(h, "Ada"), bo = await aboard(h, "Bo"), shard = h.shard<SystemShard>(EARTH);
  const [unlock] = addItems(shard.players.get(ada.client.id)!.character, [{ item: "HULL_ORCHARD_PIONEER", quantity: 1 }]);
  expect(ada.client.command("item_use", { instanceId: unlock!.instanceId }).status).toBe("APPLIED");
  h.advance(100);
  const placed = ada.client.all("player_placed").length;
  expect(ada.client.command("exterior_apply", { hullId: "ORCHARD_PIONEER" }).status).toBe("APPLIED");
  h.advance(100);
  expect(ada.client.all("player_placed")).toHaveLength(placed);
  const view = exterior(ada.client);
  expect(view.entities.get(bo.shipId)?.ship?.ownerName).toBe("Bo");
  expect(ada.client.all("ship_refit").at(-1)).toMatchObject({ hull: "ORCHARD_PIONEER" });
});
