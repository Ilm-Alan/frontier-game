// The lightning gun's own mechanics through the real shard: a heal over time, a chain heal across a party, a Barrier's lockout,
// Static Shield's zaps, Power Share's Energy, Ground Out both ways, a held beam, Jump-Start without duplicated salvage, and
// Fortify kept as a buff.
import { afterEach, expect, test } from "bun:test";
import { resourceAt, statusIdWith } from "../../src/shared/abilities";
import { countItem } from "../../src/shared/loadout";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import type { Bot } from "../../src/server/zone/encounters";
import { captain, startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { shardOf, standAt } from "../harness/zone";

let h: Harness | undefined;
afterEach(() => { h?.stop(); h = undefined; });

const at = (x: number, z: number): Vec3 => [x, 0, z];

/** `names` captains in one party, spread along x; the first holds `gun`, the rest the plain lightning gun. */
async function party(gun: string, ...names: string[]) {
  h = await startGame();
  const shard = shardOf(h), clients: ScriptedClient[] = [];
  for (const [index, name] of names.entries()) {
    const client = await h.newPlayer(captain(name, index));
    client.dev("zone.equip", { itemId: index === 0 ? gun : "LAMPLIGHTER_LIGHTNING_GUN" });
    standAt(h, client, at(index * 2, 0), 0);
    clients.push(client);
  }
  h.advance(100);
  const [leader, ...rest] = clients;
  for (const member of rest) {
    expect(leader!.command("party_invite", { targetId: member.id }).status).toBe("APPLIED");
    expect(member.command("party_accept", { inviteId: member.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  }
  const player = (client: ScriptedClient) => shard.players.get(client.id)!;
  const shields = (client: ScriptedClient) => resourceAt(player(client).combat.shields, h!.now());
  const wound = (client: ScriptedClient, value: number) => {
    const meter = player(client).combat.shields;
    meter.value = value;
    meter.asOf = h!.now();
    meter.regenPerSecond = 0;
  };
  const cast = (client: ScriptedClient, abilityId: string, targetId: string | null) => client.command("cast", { abilityId, targetId });
  const spawn = (enemyId: string, position: Vec3): Bot => {
    const { ids: [id] } = clients[0]!.dev("zone.spawn", { enemyId, level: 1, position }) as { ids: string[] };
    const bot = shard.encounters.bots.get(id!)!;
    bot.entity.shields!.value = bot.entity.shields!.max = 1_000_000;
    return bot;
  };
  return { shard, clients, player, shields, wound, cast, spawn };
}

test("Trickle mends a friend a tick at a time until it runs out", async () => {
  const { clients: [ada, bo], shields, wound, cast } = await party("SWITCHBOARD_LIGHTNING_GUN", "Ada", "Bo");
  wound(bo!, 1);
  expect(cast(ada!, "TRICKLE", bo!.id)).toMatchObject({ status: "APPLIED" });
  const seen = [shields(bo!)];
  for (let tick = 0; tick < 6; tick++) {
    h!.advance(3000);
    seen.push(shields(bo!));
  }
  const gains = seen.slice(1).map((value, i) => value - seen[i]!);
  // Five ticks, then nothing.
  expect(gains.filter(gain => gain > 0).length).toBe(5);
  expect(gains[5]).toBeCloseTo(0, 6);
});

test("Relay heals its target and jumps to the next friends in reach, each for less", async () => {
  const { clients: [ada, bo, cy], shields, wound, cast } = await party("SWITCHBOARD_LIGHTNING_GUN", "Ada", "Bo", "Cy");
  for (const client of [ada!, bo!, cy!]) wound(client, 1);
  expect(cast(ada!, "ARC_RELAY", bo!.id)).toMatchObject({ status: "APPLIED" });
  h!.advance(2600);
  const [first, second, third] = [bo!, ada!, cy!].map(client => shields(client) - 1).sort((a, b) => b - a);
  expect(first).toBeGreaterThan(0);
  // Each lands whole, so each share is within a point of its own and the first's rounding.
  expect(Math.abs(second! - first! * 0.7)).toBeLessThan(1.7);
  expect(Math.abs(third! - first! * 0.49)).toBeLessThan(1.49);
});

test("Insulate leaves its friend Spent: a second is refused until the lockout fades", async () => {
  const { clients: [ada, bo], player, cast } = await party("SWITCHBOARD_LIGHTNING_GUN", "Ada", "Bo");
  expect(cast(ada!, "INSULATE", bo!.id)).toMatchObject({ status: "APPLIED" });
  expect(player(bo!).combat.statuses.some(({ id }) => id === statusIdWith("absorbs"))).toBe(true);
  h!.advance(2000);
  expect(cast(ada!, "INSULATE", bo!.id)).toMatchObject({ status: "REJECTED", reason: "SPENT" });
  // Another friend is not Spent.
  expect(cast(ada!, "INSULATE", null)).toMatchObject({ status: "APPLIED" });
  h!.advance(15_000);
  expect(cast(ada!, "INSULATE", bo!.id)).toMatchObject({ status: "APPLIED" });
});

test("Power Share raises a friend's Power by a fifth for twenty seconds, then ends", async () => {
  const { clients: [ada, bo], player, cast } = await party("SWITCHBOARD_LIGHTNING_GUN", "Ada", "Bo");
  const power = () => player(bo!).stats.power, before = power();
  expect(cast(ada!, "POWER_SHARE", bo!.id)).toMatchObject({ status: "APPLIED" });
  expect(player(bo!).combat.statuses.find(({ id }) => id === "BOLSTERED")).toMatchObject({ stat: "power", amount: 0.2, sourceId: ada!.id });
  expect(power()).toBeGreaterThan(before);
  h!.advance(20_100);
  expect(player(bo!).combat.statuses.some(({ id }) => id === "BOLSTERED")).toBe(false);
  expect(power()).toBeCloseTo(before, 9);
});

test("Lightning Rod: its marker's own hits on the enemy restore a share to their party; another captain's hits on it restore nothing", async () => {
  const { clients: [ada, bo], wound, cast, spawn } = await party("SWITCHBOARD_LIGHTNING_GUN", "Ada", "Bo");
  const drone = spawn("MAINTENANCE_DRONE", at(1, 8)), left = () => drone.entity.shields!.value;
  expect(cast(ada!, "LIGHTNING_ROD", drone.entity.id)).toMatchObject({ status: "APPLIED" });
  h!.advance(1600);
  wound(bo!, 1);
  const before = left();
  expect(cast(ada!, "ARC_BOLT", drone.entity.id)).toMatchObject({ status: "APPLIED" });
  h!.advance(2100);
  const dealt = before - left();
  expect(dealt).toBeGreaterThan(0);
  // The rod reaches the whole party near Ada, herself too; Bo's is the one asked about.
  const heal = bo!.take("combat_heal", ({ abilityId, targetId }) => abilityId === "LIGHTNING_ROD" && targetId === bo!.id);
  expect(heal.sourceId).toBe(ada!.id);
  expect([Math.floor(0.15 * dealt), Math.ceil(0.15 * dealt)]).toContain(heal.amount);
  // Bo's own bolt at Ada's mark heals nobody through it.
  ada!.drain();
  expect(cast(bo!, "ARC_BOLT", drone.entity.id)).toMatchObject({ status: "APPLIED" });
  h!.advance(2100);
  expect(ada!.has("combat_heal", ({ abilityId }) => abilityId === "LIGHTNING_ROD")).toBe(false);
});

test("Ground Out ends a friend's harmful effect, or an enemy's helpful one", async () => {
  const { clients: [ada, bo], player, cast, spawn } = await party("SWITCHBOARD_LIGHTNING_GUN", "Ada", "Bo");
  const now = h!.now();
  player(bo!).combat.statuses.push({ id: "SLOWED", abilityId: "TEST", sourceId: "enemy", startAt: now, endsAt: now + 10_000, amount: 0.4 });
  expect(cast(ada!, "GROUND_OUT", bo!.id)).toMatchObject({ status: "APPLIED" });
  expect(player(bo!).combat.statuses.some(({ id }) => id === "SLOWED")).toBe(false);
  h!.advance(1600);
  const drone = spawn("MAINTENANCE_DRONE", at(0, 8));
  drone.entity.statuses!.push({ id: statusIdWith("absorbs"), abilityId: "TEST", sourceId: drone.entity.id, startAt: h!.now(), endsAt: h!.now() + 10_000, amount: 50 });
  expect(cast(ada!, "GROUND_OUT", drone.entity.id)).toMatchObject({ status: "APPLIED" });
  expect(drone.entity.statuses!.some(({ id }) => id === statusIdWith("absorbs"))).toBe(false);
});

test("Tether's beam strikes once a second while held, then stops", async () => {
  const { clients: [ada], cast, spawn } = await party("SWITCHBOARD_LIGHTNING_GUN", "Ada");
  const drone = spawn("MAINTENANCE_DRONE", at(0, 8));
  const left = () => drone.entity.shields!.value;
  expect(cast(ada!, "ARC_SIPHON", drone.entity.id)).toMatchObject({ status: "APPLIED" });
  const seen = [left()];
  for (let second = 0; second < 5; second++) {
    h!.advance(1000);
    seen.push(left());
  }
  const ticks = seen.slice(1).map((value, i) => seen[i]! - value);
  expect(ticks.filter(tick => tick > 0).length).toBe(3);
  expect(ticks.slice(3)).toEqual([0, 0]);
});

test("Jump-Start raises a fallen friend at their body with its salvage, and nothing is made twice", async () => {
  const { shard, clients: [ada, bo], player, shields, cast } = await party("SWITCHBOARD_LIGHTNING_GUN", "Ada", "Bo");
  bo!.dev("zone.give", { itemId: "FUSE_CLIP" });
  expect(countItem(player(bo!).c, "FUSE_CLIP")).toBe(1);
  bo!.dev("zone.defeat");
  expect(player(bo!).combat.defeated).toBe(true);
  expect(countItem(player(bo!).c, "FUSE_CLIP")).toBe(0);
  expect(cast(ada!, "JUMP_START", bo!.id)).toMatchObject({ status: "APPLIED" });
  h!.advance(4100);
  expect(player(bo!).combat.defeated).toBe(false);
  // Raised with 30% of their Shields; out of combat they recover from there for what is left of the step.
  expect(shields(bo!) / player(bo!).combat.shields.max).toBeGreaterThanOrEqual(0.3);
  expect(shields(bo!) / player(bo!).combat.shields.max).toBeLessThan(0.35);
  expect(countItem(player(bo!).c, "FUSE_CLIP")).toBe(1);
  expect([...shard.bodies.values()].filter(body => body.owner === bo!.id)).toEqual([]);
});

test("Fortify is a buff kept like food: it raises the friend's most Shields by its share, and a recast replaces it", async () => {
  const { clients: [ada, bo], player, cast } = await party("SWITCHBOARD_LIGHTNING_GUN", "Ada", "Bo");
  const max = player(bo!).combat.shields.max;
  expect(cast(ada!, "FORTIFY", bo!.id)).toMatchObject({ status: "APPLIED" });
  expect(player(bo!).c.buffs.filter(({ itemId }) => itemId === "FORTIFY")).toHaveLength(1);
  expect(player(bo!).combat.shields.max).toBeCloseTo(max * 1.05, 6);
  h!.advance(1600);
  cast(ada!, "FORTIFY", bo!.id);
  expect(player(bo!).c.buffs.filter(({ itemId }) => itemId === "FORTIFY")).toHaveLength(1);
});
