// System mining and salvage.
import { afterEach, describe, expect, test } from "bun:test";
import { aboard, EARTH, startSystem } from "../harness/system";
import { type Harness, type ScriptedClient } from "../harness";
import type { SystemShard } from "../../src/server/system/shard";
import { addItems, slotsOf } from "../../src/server/character/character";
import { countItem } from "../../src/shared/loadout";
import { add, distance, normalize, scale, sub, type Vec3 } from "../../src/shared/flight";
import { CONTENT, SHIP_STOCK } from "../../src/shared/content";
import { MINE, SOL_MINEABLES, rockSolid, type Mineable } from "../../src/shared/mining";
import { blocked } from "../../src/shared/gunnery";
import { SOL, stationById, systemWorld } from "../../src/shared/space";
import { stackLimit } from "../../src/shared/inventory";
import { REACH } from "../../src/shared/reach";

const GUNS = SHIP_STOCK.guns;
let h: Harness;
afterEach(() => h?.stop());
const shard = () => h.shard<SystemShard>(EARTH);

/** Aboard and at the helm in Gantry Rocks, off a mineable rock and facing it: the rock's id. */
async function atRock(name: string, level = 1): Promise<{ client: ScriptedClient; shipId: string; rockId: string }> {
  const { client, shipId } = await aboard(h, name, { level });
  client.dev("system.helm");
  client.dev("system.teleport", { waypointId: "GANTRY_ROCKS" });
  const { rockId } = client.dev("system.face") as { rockId: string };
  return { client, shipId, rockId };
}
/** Shoots rock `rockId` with the guns' auto (its target, R) until it breaks. */
function breakRock(client: ScriptedClient, rockId: string) {
  expect(client.command("space_ability", { slot: 1, target: rockId }).status).toBe("APPLIED");
  for (let t = 0; t < 30_000 && !shard().mining.broken.has(rockId); t += 100) h.advance(100);
  h.advance(100);
}
/** Flies the ship (by teleport) onto each of `fragments` in turn, a tick each. */
function sweep(client: ScriptedClient, fragments: readonly Vec3[]) {
  for (const at of fragments) {
    client.dev("system.teleport", { position: at });
    h.advance(100);
  }
}
const fragmentsNear = (p: Vec3) => [...shard().mining.fragments.values()].map(f => f.entity.motion.position).filter(f => distance(f, p) < 200);
const inventory = (client: ScriptedClient) => shard().players.get(client.id)!.character;

describe("mining is targeting: target a rock, switch the guns on", () => {
  test("the guns' auto wears a targeted rock down, hit by hit, and stops when it breaks", async () => {
    h = await startSystem();
    const { client, shipId, rockId } = await atRock("Ada");
    const rock = SOL_MINEABLES.get(rockId)!;
    client.drain();
    // Facing it is not shooting it.
    h.advance(1000);
    expect(client.has("rock_hit")).toBe(false);
    breakRock(client, rockId);
    const hits = client.all("rock_hit");
    expect(hits.length).toBe(Math.ceil(rock.health / GUNS.damage));
    expect(hits.map(e => e.health)).toEqual(hits.map((_, i) => Math.max(0, rock.health - (i + 1) * GUNS.damage)));
    expect(hits.every(e => e.id === rockId && e.max === rock.health)).toBe(true);
    expect(client.all("space_bolt").filter(b => b.shipId === shipId).every(b => b.targetId === rockId)).toBe(true);
    // Its target gone, the auto stops; a broken rock is no target.
    expect(client.all("space_auto").map(e => e.targetId)).toEqual([rockId, null]);
    expect(client.command("space_ability", { slot: 1, target: rockId })).toMatchObject({ status: "REJECTED", reason: "INVALID_TARGET" });
  });

  test("nearby helms and cabins see every hit without exposing damage to distant ships", async () => {
    h = await startSystem();
    const { client: ada, rockId } = await atRock("Ada"), rock = SOL_MINEABLES.get(rockId)!;
    const { client: bo } = await aboard(h, "Bo"), { client: cy } = await aboard(h, "Cy");
    bo.dev("system.helm");
    bo.dev("system.teleport", { position: add(rock.rock.position, [0, 600, 0]) });
    expect(bo.command("helm_leave", {}).status).toBe("APPLIED");
    cy.dev("system.helm");
    cy.dev("system.teleport", { position: add(rock.rock.position, [0, 40_000, 0]) });
    h.advance(100);
    for (const client of [ada, bo, cy]) client.drain();
    breakRock(ada, rockId);
    expect(bo.all("rock_hit")).toEqual(ada.all("rock_hit"));
    expect(bo.all("rock_hit").at(-1)).toEqual({ id: rockId, health: 0, max: rock.health });
    expect(cy.has("rock_hit")).toBe(false);
  });

  test("damaged-rock health catches up on late arrival, re-entry and helm snapshots", async () => {
    h = await startSystem();
    const { client: ada, rockId } = await atRock("Ada"), rock = SOL_MINEABLES.get(rockId)!;
    shard().mining.damage(rockId, GUNS.damage, ada.id);
    const expected = { id: rockId, health: rock.health - GUNS.damage, max: rock.health };
    const { client: bo } = await aboard(h, "Bo");
    bo.dev("system.helm");
    bo.dev("system.teleport", { position: add(rock.rock.position, [0, 600, 0]) });
    bo.drain();
    h.advance(100);
    expect(bo.take("rock_hit")).toEqual(expected);
    expect(bo.has("rock_hit")).toBe(false);
    bo.dev("system.teleport", { position: add(rock.rock.position, [0, 40_000, 0]) });
    h.advance(100);
    bo.drain();
    shard().mining.damage(rockId, GUNS.damage, ada.id);
    h.advance(100);
    expect(bo.has("rock_hit")).toBe(false);
    bo.dev("system.teleport", { position: add(rock.rock.position, [0, 600, 0]) });
    expect(bo.command("helm_leave", {}).status).toBe("APPLIED");
    h.advance(100);
    const latest = { ...expected, health: rock.health - 2 * GUNS.damage };
    expect(bo.take("rock_hit")).toEqual(latest);
    expect(bo.has("rock_hit")).toBe(false);
    bo.dev("system.helm");
    bo.drain();
    h.advance(100);
    expect(bo.take("rock_hit")).toEqual(latest);
    expect(bo.has("rock_hit")).toBe(false);
    bo.send("state_request", {});
    bo.drain();
    h.advance(100);
    expect(bo.take("rock_hit")).toEqual(latest);
    expect(bo.has("rock_hit")).toBe(false);
  });

  test("a rock in front of the target is cover: the guns hold fire until the line is clear", async () => {
    h = await startSystem();
    const { client } = await atRock("Ada");
    // Any two rocks of one field where the near one alone stands in the line: a landmark's hull is cover too.
    const lineFrom = (near: Mineable, far: Mineable) => add(near.rock.position, scale(normalize(sub(near.rock.position, far.rock.position)), near.rock.radius + 60));
    const covers = (near: Mineable, far: Mineable, broken: ReadonlySet<string>) =>
      blocked(lineFrom(near, far), far.rock.position, rockSolid(far.rock), systemWorld(SOL, broken), c => c.kind === "SPHERE" && c.center.every((v, k) => v === far.rock.position[k]));
    const pair = [...SOL_MINEABLES.values()].flatMap(a => [...SOL_MINEABLES.values()]
      .filter(b => b !== a && b.sourceId === a.sourceId && distance(a.rock.position, b.rock.position) < 120 && distance(a.rock.position, b.rock.position) > a.rock.radius + b.rock.radius + 10)
      .filter(b => covers(a, b, new Set()) && !covers(a, b, new Set([a.rock.id])))
      .map(b => [a, b] as const))[0]!;
    const [near, far] = pair;
    const from = lineFrom(near, far);
    client.dev("system.teleport", { position: from, forward: normalize(sub(far.rock.position, from)) });
    client.drain();
    expect(client.command("space_ability", { slot: 1, target: far.rock.id }).status).toBe("APPLIED");
    h.advance(2000);
    expect(client.has("rock_hit")).toBe(false);
    // Break the near rock (it is the one in the way) and the far one takes the fire.
    client.dev("system.break", { rockId: near.rock.id });
    expect(client.take("rocks_broken")).toEqual({ ids: [near.rock.id], at: h.now() });
    h.advance(1000);
    expect(client.take("rock_hit").id).toBe(far.rock.id);
  });
});

describe("mining", () => {
  test("mining pays intrinsic XP for collected fragments even far below the captain, without automatic items or credits", async () => {
    h = await startSystem();
    const { client, rockId } = await atRock("Ada", 18), rock = SOL_MINEABLES.get(rockId)!;
    h.advance(100); // Resolve the approach's once-only discovery before measuring mining awards.
    const character = shard().players.get(client.id)!.character;
    const xp = character.xp, credits = character.credits;
    breakRock(client, rockId);
    expect(slotsOf(character).filter(Boolean)).toEqual([]);
    expect(character.xp).toBe(xp);
    sweep(client, fragmentsNear(rock.rock.position));
    expect(character.xp).toBe(xp + rock.fragments * rock.xp);
    expect(character.credits).toBe(credits);
  });

  test("a rock breaks into fragments that drift; flying through them fills the hold; the rock comes back later", async () => {
    h = await startSystem();
    const { client, rockId } = await atRock("Ada");
    const rock = SOL_MINEABLES.get(rockId)!;
    client.drain();
    breakRock(client, rockId);
    const breakEvent = client.all("rocks_broken")[0]!;
    expect(client.all("rocks_broken")).toEqual([{ ids: [rockId], at: h.now() - 100 }]);
    expect(shard().mining.broken.has(rockId)).toBe(true);
    const fragments = fragmentsNear(rock.rock.position);
    expect(fragments.length).toBe(rock.fragments);
    // They drift apart.
    h.advance(2000);
    const later = fragmentsNear(rock.rock.position);
    expect(later.some((p, i) => distance(p, fragments[i]!) > 2)).toBe(true);

    client.drain();
    sweep(client, later);
    const c = inventory(client);
    expect(countItem(c, rock.ore)).toBe(rock.fragments);
    expect(client.all("salvage_scooped").every(s => s.itemId === rock.ore)).toBe(true);
    // Each collected fragment pays an award tagged as a pickup, so the HUD can burst them without guessing. A sweep may
    // scoop several in one tick, so the count is bounded, not fixed; the total is what must hold.
    const awards = client.all("xp_gain").filter(award => award.source === "PICKUP");
    expect(awards.length).toBeGreaterThan(0);
    expect(awards.length).toBeLessThanOrEqual(rock.fragments);
    expect(awards.every(award => award.sourceId === rock.ore)).toBe(true);
    expect(awards.reduce((sum, award) => sum + award.amount, 0)).toBe(rock.fragments * rock.xp);
    expect(client.all("character_update").at(-1)!.slots!.some(stack => stack?.itemId === rock.ore)).toBe(true);
    expect(h.db.query<{ count: number }, [string, string]>("SELECT SUM(count) AS count FROM character_items WHERE character_id = ? AND item_id = ?").get(client.id, rock.ore)!.count).toBe(rock.fragments);

    // Back after its solo time even while the pilot stays nearby.
    client.dev("system.teleport", { position: add(rock.rock.position, [0, rock.rock.radius + 90, 0]) });
    client.drain();
    h.jump(MINE.respawnMs);
    expect(client.all("rocks_restored").flatMap(e => e.ids)).toContain(rockId);
    expect(shard().mining.broken.has(rockId)).toBe(false);
    expect(client.all("rock_hit").filter(hit => hit.id === rockId).at(-1)).toEqual({ id: rockId, health: rock.health, max: rock.health });
    client.dev("system.teleport", { position: add(rock.rock.position, [0, rock.rock.radius + 90, 0]) });
    client.dev("system.break", { rockId });
    const again = client.take("rocks_broken");
    expect(again).toEqual({ ids: [rockId], at: h.now() });
    expect(again.at).toBeGreaterThan(breakEvent.at);
  });

  test("inventory capacity is shared with gear; surplus ore stays floating", async () => {
    h = await startSystem();
    const { client, rockId } = await atRock("Ada");
    const c = inventory(client), rock = SOL_MINEABLES.get(rockId)!;
    addItems(c, [{ item: "BAYWARD_PULSE_GUN", quantity: 15 }, { item: rock.ore, quantity: stackLimit(rock.ore) - 1 }]);
    breakRock(client, rockId);
    sweep(client, fragmentsNear(rock.rock.position));
    expect(countItem(c, rock.ore)).toBe(stackLimit(rock.ore));
    expect(fragmentsNear(rock.rock.position).length).toBe(rock.fragments - 1);
  });

  test("a full hold scoops only an item's partial-stack room across simultaneous fragments", async () => {
    h = await startSystem();
    const { client } = await aboard(h, "Ada");
    const c = inventory(client), capacity = slotsOf(c).length;
    const limit = stackLimit("FUSE_CLIP"), ore = (capacity - 1) * stackLimit("IRON_ORE");
    addItems(c, [{ item: "IRON_ORE", quantity: ore }, { item: "FUSE_CLIP", quantity: limit - 1 }]);
    client.dev("system.helm");
    const at = add(stationById(SOL, "FARADAY")!.position, [0, 3000, 0]);
    client.dev("system.teleport", { position: at });
    shard().mining.scatter(at, 0, ["FUSE_CLIP", "FUSE_CLIP", "FUSE_CLIP", "BRAKE_SHOE", "IRON_ORE"]);
    const fragment = [...shard().mining.fragments.values()][0]!;
    client.drain();
    h.advance(100);
    expect(countItem(c, "IRON_ORE")).toBe(ore);
    expect(countItem(c, "FUSE_CLIP")).toBe(limit);
    expect(slotsOf(c).filter(Boolean).length).toBe(capacity);
    const scoops = client.all("salvage_scooped").filter(s => s.itemId === "FUSE_CLIP");
    expect(scoops).toHaveLength(1);
    expect(scoops[0]).toMatchObject({ itemId: "FUSE_CLIP", count: 1, fragmentId: fragment.entity.id });
    expect(distance(scoops[0]!.position, at)).toBeLessThan(1e-5);
    expect([...shard().mining.fragments.values()].map(f => f.itemId).sort()).toEqual(["BRAKE_SHOE", "FUSE_CLIP", "FUSE_CLIP", "IRON_ORE"]);
    expect(h.db.query<{ count: number }, [string, string]>("SELECT SUM(count) AS count FROM character_items WHERE character_id = ? AND item_id = ?").get(client.id, "FUSE_CLIP")!.count).toBe(limit);
  });

  test("one empty slot takes a whole salvage stack in one tick, not one fragment per slot", async () => {
    h = await startSystem();
    const { client } = await aboard(h, "Ada");
    const c = inventory(client), capacity = slotsOf(c).length;
    const limit = stackLimit("FUSE_CLIP"), ore = (capacity - 1) * stackLimit("IRON_ORE");
    addItems(c, [{ item: "IRON_ORE", quantity: ore }]);
    client.dev("system.helm");
    const at = add(stationById(SOL, "FARADAY")!.position, [0, 3000, 0]);
    client.dev("system.teleport", { position: at });
    shard().mining.scatter(at, 0, [...Array<string>(limit + 1).fill("FUSE_CLIP"), "BRAKE_SHOE"]);
    client.drain();
    h.advance(100);
    expect(countItem(c, "IRON_ORE")).toBe(ore);
    expect(countItem(c, "FUSE_CLIP")).toBe(limit);
    expect(client.all("salvage_scooped").length).toBe(limit);
    expect([...shard().mining.fragments.values()].map(f => f.itemId).sort()).toEqual(["BRAKE_SHOE", "FUSE_CLIP"]);
    expect(slotsOf(c).filter(Boolean).length).toBe(capacity);
  });

  test("a learned MINING tier breaks rocks in fewer shots, and a learned SCOOP tier scoops from beyond the stock reach", async () => {
    h = await startSystem();
    const { client, rockId } = await atRock("Ada"), rock = SOL_MINEABLES.get(rockId)!;
    const learn = (id: string) => {
      const [blueprint] = addItems(inventory(client), [{ item: `BLUEPRINT_${id}`, quantity: 1 }]);
      expect(client.command("item_use", { instanceId: blueprint!.instanceId }).status).toBe("APPLIED");
    };
    learn("CUTTER_LENS");
    const lens = CONTENT.upgrades.CUTTER_LENS!.gain!;
    client.drain();
    breakRock(client, rockId);
    const hits = client.all("rock_hit");
    expect(hits.length).toBe(Math.ceil(rock.health / (GUNS.damage * lens)));
    expect(hits.length).toBeLessThan(Math.ceil(rock.health / GUNS.damage));
    expect(hits[0]!.health).toBeCloseTo(rock.health - GUNS.damage * lens, 9);

    // A fragment between the stock reach and the Loot ladder's tier 1 stays floating until that tier is learned.
    const at = add(stationById(SOL, "FARADAY")!.position, [0, 3000, 0]);
    client.dev("system.teleport", { position: at });
    h.advance(200);
    const booms = REACH.scoop.metres + CONTENT.upgrades.CARGO_SCOOP_BOOMS!.amount!;
    shard().mining.scatter(add(at, [(REACH.scoop.metres + booms) / 2, 0, 0]), 0, ["IRON_ORE"]);
    const fragment = [...shard().mining.fragments.values()].at(-1)!;
    h.advance(100);
    expect(shard().mining.fragments.has(fragment.entity.id)).toBe(true);
    client.drain();
    learn("CARGO_SCOOP_BOOMS");
    expect(client.all("flight_tuning").at(-1)!.scoopReach).toBeCloseTo(booms, 9);
    h.advance(100);
    expect(shard().mining.fragments.has(fragment.entity.id)).toBe(false);
    expect(client.all("salvage_scooped").map(s => s.fragmentId)).toEqual([fragment.entity.id]);
  });
  /** Ada at a rock, Bo and Cy aboard and at the helm 600 m off it; Bo in Ada's party, Cy not. */
  async function wing() {
    const ada = await atRock("Ada");
    const boAboard = await aboard(h, "Bo"), cyAboard = await aboard(h, "Cy");
    ada.client.command("party_invite", { name: "bo" });
    boAboard.client.command("party_accept", { inviteId: boAboard.client.take("party_invite_received").inviteId });
    const rock = SOL_MINEABLES.get(ada.rockId)!;
    for (const { client } of [boAboard, cyAboard]) {
      client.dev("system.helm");
      client.dev("system.teleport", { position: add(rock.rock.position, [0, 600, 0]) });
    }
    return { ada, bo: boAboard, cy: cyAboard, rock };
  }

  test("each pilot of the party near a break gets a full set of its fragments, scooped by them alone, once", async () => {
    h = await startSystem();
    const { ada, bo, rock } = await wing();
    breakRock(ada.client, ada.rockId);
    const fragments = fragmentsNear(rock.rock.position);
    expect(fragments.length).toBe(2 * rock.fragments);
    for (const { client } of [ada, bo])
      expect([...shard().mining.fragments.values()].filter(f => f.shares?.size === 1 && f.shares.has(client.id)).length).toBe(rock.fragments);
    // Bo flies through them all and takes his set; Ada then takes hers: one crate a fragment, no copies.
    sweep(bo.client, fragments);
    expect(countItem(inventory(bo.client), rock.ore)).toBe(rock.fragments);
    expect(fragmentsNear(rock.rock.position).length).toBe(rock.fragments);
    sweep(ada.client, fragmentsNear(rock.rock.position));
    expect(countItem(inventory(ada.client), rock.ore)).toBe(rock.fragments);
    expect(bo.client.all("salvage_scooped").length).toBe(rock.fragments);
  });

  test("the first hit taps a rock for the nearby party; outsiders neither see nor scoop its fragments", async () => {
    h = await startSystem();
    const { ada, bo, cy, rock } = await wing();
    cy.client.drain();
    breakRock(ada.client, ada.rockId);
    expect(cy.client.all("rock_taps").some(t => t.ids.includes(ada.rockId))).toBe(true);
    expect(bo.client.all("rock_taps").every(t => !t.ids.includes(ada.rockId))).toBe(true);
    const fragments = fragmentsNear(rock.rock.position);
    h.advance(200);
    const bos = [...shard().mining.fragments.values()].find(f => f.shares?.has(bo.client.id))!.entity.id;
    expect(cy.client.view.has(bos)).toBe(false);
    expect(bo.client.view.has(bos)).toBe(true);
    sweep(cy.client, fragments);
    expect(countItem(inventory(cy.client), rock.ore)).toBe(0);
    expect(fragmentsNear(rock.rock.position).length).toBe(2 * rock.fragments);
    // A party member takes theirs.
    sweep(bo.client, fragmentsNear(rock.rock.position));
    expect(countItem(inventory(bo.client), rock.ore)).toBe(rock.fragments);
  });

  test("a break fixes the share at the 2 km boundary and never admits party members who arrive later", async () => {
    h = await startSystem();
    const { ada, bo, cy, rock } = await wing();
    ada.client.command("party_invite", { name: "cy" });
    cy.client.command("party_accept", { inviteId: cy.client.take("party_invite_received").inviteId });
    bo.client.dev("system.teleport", { position: add(rock.rock.position, [0, MINE.wingRange, 0]) });
    cy.client.dev("system.teleport", { position: add(rock.rock.position, [0, MINE.wingRange + 1, 0]) });
    breakRock(ada.client, ada.rockId);
    const owed = new Set([...shard().mining.fragments.values()].flatMap(f => [...f.shares!]));
    expect([...owed].sort()).toEqual([ada.client.id, bo.client.id].sort());
    const fragment = [...shard().mining.fragments.values()][0]!;
    expect(shard().mining.shows(fragment.entity.id, cy.client.id)).toBe(false);
    cy.client.dev("system.teleport", { position: fragment.entity.motion.position });
    h.advance(100);
    expect(countItem(inventory(cy.client), rock.ore)).toBe(0);
  });

  test("a rock's quest item falls for every captain who shot it, outside the tapper's party too; its fragments stay the party's", async () => {
    h = await startSystem();
    const rockId = "KESTREL_TELESCOPE:0", rock = SOL_MINEABLES.get(rockId)!;
    const away = normalize(sub(rock.rock.position, SOL.sites.find(site => site.id === "KESTREL_TELESCOPE")!.position));
    // Ada taps it and breaks it, Cy (no party of hers) puts a shot in, Di only watches: all three want its plate.
    const [ada, cy, di] = [await aboard(h, "Ada"), await aboard(h, "Cy"), await aboard(h, "Di")];
    for (const [i, { client }] of [ada, cy, di].entries()) {
      client.dev("system.helm");
      client.dev("system.teleport", { position: add(rock.rock.position, scale(away, 120 + 60 * i)) });
      client.dev("system.face", { rockId });
      inventory(client).quests.set("THE_LAST_PICTURES", {});
    }
    shard().mining.damage(rockId, 1, ada.client.id);
    shard().mining.damage(rockId, 1, cy.client.id);
    breakRock(ada.client, rockId);
    const owed = (client: ScriptedClient) => [...shard().mining.fragments.values()].filter(f => f.shares?.has(client.id)).map(f => f.itemId).sort();
    expect(owed(ada.client)).toEqual(["LOOSE_PICTURE_PLATE", rock.ore].sort());
    expect(owed(cy.client)).toEqual(["LOOSE_PICTURE_PLATE"]);
    expect(owed(di.client)).toEqual([]);
  });
});
