// Friendly effects and threat tools, through the real shard: a heal capped at the most, a Barrier soaking and expiring, a stat buff
// and an aura entering and leaving range, a taunt forcing its target and lapsing, healing's threat split among the enemies fighting
// the healed captain, per-ability threat multipliers, and enemies that heal, shield, buff and carry an aura for their allies.
import { afterEach, expect, test } from "bun:test";
import { abilityRange, resolveKit, resourceAt, statusWith } from "../../src/shared/abilities";
import { statusEntry, STATUSES } from "../../src/shared/combat/statuses";
import { MARK_NAMES, type MarkName } from "../../src/client/hud/marks";
import { BoxIndex } from "../../src/shared/collision";
import { CONTENT } from "../../src/shared/content";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import { friendlyRefusal } from "../../src/shared/press";
import { byChance, COMBAT, enemyStats, healAmount } from "../../src/shared/rules";
import type { Bot } from "../../src/server/zone/encounters";
import { captain, startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { shardOf, standAt } from "../harness/zone";

let h: Harness | undefined;
afterEach(() => { h?.stop(); h = undefined; });

const at = (x: number, z: number): Vec3 => [x, 0, z];

/** `names` captains in the dev support kit, in one party, standing at the origin and spread along x. */
async function squad(...names: string[]) {
  h = await startGame();
  const shard = shardOf(h), clients: ScriptedClient[] = [];
  // Hits and heals land whole, rounded by chance: at 0.5 every roll is its mean and every rounding is to nearest.
  shard.random = () => 0.5;
  for (const [index, name] of names.entries()) {
    const client = await h.newPlayer(captain(name, index));
    client.dev("zone.equip", { itemId: "DEV_SUPPORT_PISTOL" });
    standAt(h, client, at(index * 2, 0), 0);
    clients.push(client);
  }
  h.advance(100);
  const [leader, ...rest] = clients;
  for (const member of rest.slice(0, 1)) {
    expect(leader!.command("party_invite", { targetId: member.id }).status).toBe("APPLIED");
    expect(member.command("party_accept", { inviteId: member.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  }
  const player = (client: ScriptedClient) => shard.players.get(client.id)!;
  const shields = (client: ScriptedClient) => resourceAt(player(client).combat.shields, h!.now());
  /** Sets a captain's Shields and stops them recovering on their own, so what a test reads is what the effect did. */
  const wound = (client: ScriptedClient, value: number) => {
    const meter = player(client).combat.shields;
    meter.value = value;
    meter.asOf = h!.now();
    meter.regenPerSecond = 0;
  };
  const status = (client: ScriptedClient, id: string) => player(client).combat.statuses.find(entry => entry.id === id && entry.endsAt > h!.now());
  const cast = (client: ScriptedClient, abilityId: string, targetId: string | null) => client.command("cast", { abilityId, targetId });
  const spawn = (enemyId: string, position: Vec3, level = 1): Bot => {
    const { ids: [id] } = clients[0]!.dev("zone.spawn", { enemyId, level, position }) as { ids: string[] };
    const bot = shard.encounters.bots.get(id!)!;
    bot.entity.shields!.value = bot.entity.shields!.max = 1_000_000;
    return bot;
  };
  return { shard, clients, player, shields, wound, status, cast, spawn };
}

test("a heal restores Shields up to the most and no further, to the captain targeted or to the caster when none is", async () => {
  const { clients: [ada, bo], player, shields, wound, cast, spawn } = await squad("Ada", "Bo");
  const max = player(bo!).combat.shields.max, mend = byChance(healAmount(8, player(ada!).stats), 0.5);
  expect(mend).toBeGreaterThan(0);
  wound(bo!, 1);
  expect(cast(ada!, "DEV_MEND", bo!.id)).toMatchObject({ status: "APPLIED" });
  expect(shields(bo!)).toBeCloseTo(Math.min(max, 1 + mend), 6);
  expect(bo!.take("combat_heal")).toMatchObject({ sourceId: ada!.id, targetId: bo!.id, abilityId: "DEV_MEND" });
  // A wound smaller than the heal refills to the most and no further.
  h!.advance(2100);
  wound(bo!, max - mend / 2);
  cast(ada!, "DEV_MEND", bo!.id);
  expect(shields(bo!)).toBeCloseTo(max, 6);
  expect(bo!.take("combat_heal").amount).toBeCloseTo(mend / 2, 6);
  // At the most a heal restores nothing and sends nothing.
  h!.advance(2100);
  expect(cast(ada!, "DEV_MEND", bo!.id)).toMatchObject({ status: "APPLIED" });
  expect(shields(bo!)).toBeCloseTo(max, 6);
  expect(() => bo!.take("combat_heal")).toThrow();
  // No friendly targeted: the caster. An enemy targeted is no friend either.
  h!.advance(2100);
  wound(ada!, 1);
  cast(ada!, "DEV_MEND", null);
  expect(shields(ada!)).toBeCloseTo(Math.min(max, 1 + mend), 6);
  h!.advance(2100);
  wound(ada!, 1);
  const drone = spawn("MAINTENANCE_DRONE", at(0, 20));
  cast(ada!, "DEV_MEND", drone.entity.id);
  expect(shields(ada!)).toBeCloseTo(Math.min(max, 1 + mend), 6);
});

test("a heal continues under immunity, and a fallen captain is no target", async () => {
  const { clients: [ada, bo], player, shields, wound, cast } = await squad("Ada", "Bo");
  const max = player(bo!).combat.shields.max, mend = byChance(healAmount(8, player(ada!).stats), 0.5);
  // Isolated, a captain takes no harm but is mended all the same: immunity stops damage and new harmful effects, not help.
  wound(bo!, 1);
  player(bo!).combat.statuses.push({ id: "ISOLATION_FIELD", abilityId: "ISOLATION_FIELD", sourceId: bo!.id, startAt: h!.now(), endsAt: h!.now() + 30_000 });
  expect(statusWith(player(bo!).combat, "immunity", h!.now())).toBeDefined();
  expect(cast(ada!, "DEV_MEND", bo!.id)).toMatchObject({ status: "APPLIED" });
  expect(shields(bo!)).toBeCloseTo(Math.min(max, 1 + mend), 6);
  expect(bo!.take("combat_heal")).toMatchObject({ targetId: bo!.id });
  // The fallen are refused, and nothing is restored to them.
  h!.advance(2100);
  player(bo!).combat.statuses.length = 0;
  wound(bo!, 1);
  bo!.dev("zone.defeat");
  h!.advance(200);
  expect(cast(ada!, "DEV_MEND", bo!.id)).toMatchObject({ status: "REJECTED" });
  expect(player(bo!).combat.defeated).toBe(true);
  expect(shields(bo!)).toBeLessThan(mend + 2);
});

test("a friend needs range and sight but not facing, and the caster is always reached", () => {
  const kit = resolveKit("DEV_SUPPORT_PISTOL"), mend = kit.abilities.find(({ id }) => id === "DEV_MEND")!, range = abilityRange(kit, mend);
  const open = { along: () => [] }, wall = new BoxIndex([{ id: "wall", kind: "WALL", center: [0, 2, 10], size: [20, 4, 1] }]);
  const caster = { position: at(0, 0), orientation: [0, 0, 0, 1] as [number, number, number, number] };
  const behind = { position: at(0, -range), kind: "PLAYER" }, far = { position: at(0, -(range + 3)), kind: "PLAYER" }, covered = { position: at(0, 20), kind: "PLAYER" };
  expect(friendlyRefusal(caster, behind, range, open, null)).toBeNull();
  expect(friendlyRefusal(caster, far, range, open, null)).toBe("OUT_OF_RANGE");
  expect(friendlyRefusal(caster, covered, range, wall, null)).toBe("NO_LINE_OF_SIGHT");
  expect(friendlyRefusal(caster, { ...far, self: true }, range, wall, null)).toBeNull();
});

test("a friend beyond the range is refused, and one behind the caster within it is healed", async () => {
  const { clients: [ada, bo], player, shields, wound, cast } = await squad("Ada", "Bo");
  const kit = resolveKit("DEV_SUPPORT_PISTOL"), range = abilityRange(kit, kit.abilities.find(({ id }) => id === "DEV_MEND")!);
  wound(bo!, 1);
  standAt(h!, bo!, at(0, -(range - 2)), 0);
  h!.advance(100);
  expect(cast(ada!, "DEV_MEND", bo!.id)).toMatchObject({ status: "APPLIED" });
  expect(shields(bo!)).toBeGreaterThan(1);
  h!.advance(2100);
  standAt(h!, bo!, at(0, -(range + 4)), 0);
  h!.advance(100);
  wound(bo!, 1);
  const gap = Math.hypot(...[0, 1, 2].map(axis => player(ada!).entity.motion.position[axis]! - player(bo!).entity.motion.position[axis]!));
  expect(gap).toBeGreaterThan(range + 3);
  expect(cast(ada!, "DEV_MEND", bo!.id)).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
  expect(shields(bo!)).toBeCloseTo(1, 6);
});

/** The shard's private landing of an enemy's attack: the test lands one auto at a chosen moment (a test seam, not an API). */
type Landing = { enemyHit(bot: Bot, target: string, now: number, verb: string): void };
/** One hit of `bot`'s auto lands on `client` now. */
function hitBy(bot: Bot, client: ScriptedClient) {
  const shard = shardOf(h!) as unknown as Landing;
  shard.enemyHit(bot, client.id, h!.now(), bot.enemy.auto.verb);
}

test("a Barrier soaks damage before Shields, ends when spent, and lapses unspent", async () => {
  const { clients: [ada, bo], player, shields, wound, status, cast, spawn } = await squad("Ada", "Bo");
  const drone = spawn("MAINTENANCE_DRONE", at(30, 30));
  const max = player(bo!).combat.shields.max, points = healAmount(10, player(ada!).stats);
  wound(bo!, max);
  expect(cast(ada!, "DEV_BARRIER", bo!.id)).toMatchObject({ status: "APPLIED" });
  const barrier = status(bo!, "BARRIER")!;
  expect(barrier.amount).toBeCloseTo(points, 6);
  // Soaked whole: Shields untouched, the Barrier smaller by the hit (given room enough for any one hit). The hit's
  // event says what reached Shields and what the Barrier took.
  barrier.amount = 1e6;
  hitBy(drone, bo!);
  const soaked = bo!.take("combat_hit");
  expect(soaked.amount).toBe(0);
  expect(soaked.absorbed).toBeGreaterThan(0);
  expect(shields(bo!)).toBeCloseTo(max, 1);
  expect(status(bo!, "BARRIER")!.amount).toBeCloseTo(1e6 - soaked.absorbed!, 1);
  // A Barrier with a little left soaks that much of the next hit and ends; the rest reaches Shields.
  barrier.amount = 1;
  wound(bo!, max);
  hitBy(drone, bo!);
  const next = bo!.take("combat_hit");
  expect(next.absorbed).toBeCloseTo(1, 6);
  expect(status(bo!, "BARRIER")).toBeUndefined();
  expect(shields(bo!)).toBeCloseTo(max - next.amount, 1);
  // Laid again and left alone, it lapses at its duration and the next hit lands whole.
  h!.advance(6100);
  cast(ada!, "DEV_BARRIER", bo!.id);
  h!.advance(8100);
  expect(status(bo!, "BARRIER")).toBeUndefined();
  wound(bo!, max);
  hitBy(drone, bo!);
  expect(shields(bo!)).toBeCloseTo(max - bo!.take("combat_hit").amount, 1);
});

test("a stat buff raises a captain's rating for its duration and the stats are read again at both ends", async () => {
  const { clients: [ada, bo], player, status, cast } = await squad("Ada", "Bo");
  const before = player(bo!).stats.power;
  expect(cast(ada!, "DEV_RALLY", bo!.id)).toMatchObject({ status: "APPLIED" });
  expect(status(bo!, "BOLSTERED")).toMatchObject({ stat: "power", amount: 0.25, sourceId: ada!.id });
  expect(player(bo!).stats.power).toBeCloseTo(before + 0.25, 9);
  h!.advance(19_000);
  expect(player(bo!).stats.power).toBeCloseTo(before + 0.25, 9);
  h!.advance(1200);
  expect(status(bo!, "BOLSTERED")).toBeUndefined();
  expect(player(bo!).stats.power).toBeCloseTo(before, 9);
  // Nothing targeted: it is the caster's own.
  cast(ada!, "DEV_RALLY", null);
  expect(player(ada!).stats.power).toBeCloseTo(before + 0.25, 9);
});

test("an aura buffs party members within its radius, refreshes while they stay, and lapses when they leave", async () => {
  const { clients: [ada, bo, cy], player, status, cast } = await squad("Ada", "Bo", "Cy");
  // Cy is no one's party member.
  const armour = (client: ScriptedClient) => player(client).stats.armorReduction;
  const base = armour(bo!);
  standAt(h!, bo!, at(5, 0), 0);
  standAt(h!, cy!, at(3, 0), 0);
  h!.advance(100);
  expect(cast(ada!, "DEV_AEGIS", null)).toMatchObject({ status: "APPLIED" });
  h!.advance(300);
  expect(status(bo!, "BOLSTERED")).toMatchObject({ stat: "armor", amount: 0.3, sourceId: ada!.id });
  expect(armour(bo!)).toBeGreaterThan(base);
  expect(status(ada!, "BOLSTERED")).toBeDefined();
  expect(status(cy!, "BOLSTERED")).toBeUndefined();
  // Staying in range keeps it well past one linger.
  h!.advance(5000);
  expect(status(bo!, "BOLSTERED")).toBeDefined();
  // Leaving the radius loses it within the linger; coming back gets it again.
  standAt(h!, bo!, at(16, 0), 0);
  h!.advance(2000);
  expect(status(bo!, "BOLSTERED")).toBeUndefined();
  expect(armour(bo!)).toBeCloseTo(base, 9);
  standAt(h!, bo!, at(9.9, 0), 0);
  h!.advance(300);
  expect(status(bo!, "BOLSTERED")).toBeDefined();
  // The edge of the radius counts; the aura's own end ends the buff.
  h!.advance(60_000);
  expect(status(ada!, "RADIANCE")).toBeUndefined();
  expect(status(bo!, "BOLSTERED")).toBeUndefined();
});

test("a taunt forces its target to the taunter for its duration, lifts the taunter's threat above the top, and lapses", async () => {
  const { clients: [ada, bo], shard, cast, spawn } = await squad("Ada", "Bo");
  ada!.dev("zone.god", { on: true });
  bo!.dev("zone.god", { on: true });
  const drone = spawn("MAINTENANCE_DRONE", at(0, 12)), now = () => h!.now();
  shard.encounters.claim(drone, bo!.id, now(), 100);
  shard.encounters.claim(drone, ada!.id, now(), 10);
  h!.advance(200);
  expect(drone.target).toBe(bo!.id);
  expect(cast(ada!, "DEV_TAUNT", drone.entity.id)).toMatchObject({ status: "APPLIED" });
  const top = drone.threat.get(bo!.id)!, mine = drone.threat.get(ada!.id)!;
  expect(mine).toBeGreaterThanOrEqual(top + Math.max(COMBAT.actThreat, top * COMBAT.tauntMargin) - 1e-9);
  h!.advance(300);
  expect(drone.target).toBe(ada!.id);
  // While it lasts no amount of threat takes the enemy off the taunter.
  shard.encounters.claim(drone, bo!.id, now(), 10_000);
  h!.advance(3000);
  expect(drone.target).toBe(ada!.id);
  // After it lapses the rival's threat wins at its next pick.
  for (let waited = 0; drone.target === ada!.id && waited < 30_000; waited += 500) h!.advance(500);
  expect(drone.target).toBe(bo!.id);
});

test("healing and absorbing are half a point of threat per point, split among the enemies fighting the healed captain", async () => {
  const { clients: [ada, bo], player, shard, wound, cast, spawn } = await squad("Ada", "Bo");
  const [one, two, apart] = [spawn("MAINTENANCE_DRONE", at(0, 30)), spawn("MAINTENANCE_DRONE", at(6, 30)), spawn("MAINTENANCE_DRONE", at(-6, 30))];
  const now = () => h!.now(), max = player(bo!).combat.shields.max, mend = byChance(healAmount(8, player(ada!).stats), 0.5);
  shard.encounters.claim(one, bo!.id, now(), 50);
  shard.encounters.claim(two, bo!.id, now(), 50);
  shard.encounters.claim(apart, ada!.id, now(), 5);
  wound(bo!, 1);
  expect(cast(ada!, "DEV_MEND", bo!.id)).toMatchObject({ status: "APPLIED" });
  const restored = Math.min(max - 1, mend);
  for (const bot of [one, two]) expect(bot.threat.get(ada!.id)).toBeCloseTo(restored * COMBAT.healingThreat / 2, 6);
  // An enemy not fighting the healed captain hears nothing.
  expect(apart.threat.get(ada!.id)).toBe(5);
  // The healer joined their fight, and a heal that restores nothing adds nothing.
  h!.advance(2100);
  const held = one.threat.get(ada!.id)!;
  wound(bo!, max);
  cast(ada!, "DEV_MEND", bo!.id);
  expect(one.threat.get(ada!.id)).toBe(held);
  // An absorb counts as its points healed.
  cast(ada!, "DEV_BARRIER", bo!.id);
  const points = healAmount(10, player(ada!).stats);
  expect(one.threat.get(ada!.id)).toBeCloseTo(held + points * COMBAT.healingThreat / 2, 6);
});

test("an ability's threat multiplier scales the threat of its hit, and a plain hit's threat is its damage", async () => {
  const { clients: [ada], cast, spawn } = await squad("Ada");
  ada!.dev("zone.god", { on: true });
  const drone = spawn("MAINTENANCE_DRONE", at(0, 10));
  const threat = () => drone.threat.get(ada!.id) ?? 0;
  const dealt = (abilityId: string) => {
    h!.advance(2100);
    const before = threat();
    expect(cast(ada!, abilityId, drone.entity.id)).toMatchObject({ status: "APPLIED" });
    h!.advance(300);
    const hits = [] as number[];
    for (;;) { try { hits.push(ada!.take("combat_hit").amount); } catch { break; } }
    return { gained: threat() - before, damage: hits.reduce((sum, hit) => sum + hit, 0), hits: hits.length };
  };
  // Threat is the hit before it was rounded to land whole, so it sits within half a point a hit of the damage shown.
  const near = ({ gained, damage, hits }: { gained: number; damage: number; hits: number }, share: number) =>
    expect(Math.abs(gained / share - damage)).toBeLessThanOrEqual(0.5 * hits);
  const heavy = dealt("DEV_HEAVY_SHOT"), quiet = dealt("DEV_QUIET_SHOT"), plain = dealt("FIRE");
  near(heavy, 3);
  near(quiet, 0.25);
  expect(plain.damage).toBeGreaterThan(0);
  near(plain, 1);
});

test("a hit's event carries what reached the enemy's Shields, after its Armour", async () => {
  const { clients: [ada], cast, spawn } = await squad("Ada");
  ada!.dev("zone.god", { on: true });
  const drone = spawn("MAINTENANCE_DRONE", at(0, 10)), full = drone.entity.shields!.value;
  drone.entity.statuses = [{ id: "BOLSTERED", abilityId: "RADIANCE", sourceId: drone.entity.id, startAt: h!.now(), endsAt: h!.now() + 60_000, stat: "armor", amount: 0.5 }];
  expect(cast(ada!, "FIRE", drone.entity.id)).toMatchObject({ status: "APPLIED" });
  h!.advance(300);
  const hit = ada!.take("combat_hit", hit => hit.sourceId === ada!.id);
  expect(hit.amount).toBeGreaterThan(0);
  expect(full - drone.entity.shields!.value).toBeCloseTo(hit.amount, 1);
});

test("an enemy heals, shields and buffs its ally in range and sight, and an aura reaches the allies near its bearer", async () => {
  const { clients: [ada], shard, spawn } = await squad("Ada");
  ada!.dev("zone.god", { on: true });
  const mender = spawn("DEV_MENDER_TESTER", at(0, 14)), warden = spawn("DEV_WARDEN_TESTER", at(3, 14)), stray = spawn("DEV_WARDEN_TESTER", at(0, 60));
  for (const bot of [mender, warden, stray]) bot.entity.shields!.max = 3000;
  const now = () => h!.now(), shields = (bot: Bot) => resourceAt(bot.entity.shields!, now());
  const live = (bot: Bot, id: string) => bot.entity.statuses!.find(status => status.id === id && status.endsAt > now());
  // Fighting, its clock starts; a wound the heal can reach is mended by the share of its attack that the entry says.
  shard.encounters.claim(mender, ada!.id, now(), 1);
  for (const bot of [warden, stray]) bot.entity.shields!.value = 1000;
  const heal = 25 * enemyStats(mender.enemy, 1).damage.attack;
  h!.advance(300);
  expect(mender.entity.state).toBe("ACTIVE");
  expect(shields(warden)).toBeCloseTo(1000 + heal, 6);
  // An ally out of range or sight is left alone.
  expect(shields(stray)).toBeCloseTo(1000, 6);
  // The Barrier lands on the neediest ally without one, and the Bolster on every ally in range.
  expect(live(warden, "BARRIER")).toMatchObject({ sourceId: mender.entity.id, amount: 20 * enemyStats(mender.enemy, 1).damage.attack });
  expect(live(warden, "BOLSTERED")).toMatchObject({ stat: "power", amount: 0.5, sourceId: mender.entity.id });
  expect(live(stray, "BOLSTERED")).toBeUndefined();
  // The warden's aura (it notices Ada too) reaches the mender within its radius, and not the stray beyond it.
  h!.advance(300);
  expect(live(warden, "RADIANCE")).toBeDefined();
  expect(shard.combat.enemyRating(mender, "armor", now())).toBeCloseTo(0.4, 9);
  expect(shard.combat.enemyRating(stray, "armor", now())).toBe(0);
  // A heal never goes past the most.
  mender.supportAt = [now(), Infinity, Infinity];
  warden.entity.shields!.value = 2900;
  h!.advance(200);
  expect(shields(warden)).toBeLessThanOrEqual(3000);
});

test("an aura's buff does not replace a longer buff on the same stat, whichever lands first", async () => {
  const { clients: [ada, bo], player, status, cast } = await squad("Ada", "Bo");
  const before = player(bo!).stats.power, rally = () => player(bo!).combat.statuses.filter(entry => entry.abilityId === "DEV_RALLY" && entry.endsAt > h!.now());
  const aura = () => player(bo!).combat.statuses.filter(entry => entry.id === "BOLSTERED" && entry.abilityId === "DEV_AEGIS" && entry.endsAt > h!.now());
  // A Power aura on Ada (as the dev Aegis, but for Power), then Rally on Bo: both stand, and the Rally keeps its 20 s.
  player(ada!).combat.statuses.push({ id: "RADIANCE", abilityId: "DEV_AEGIS", sourceId: ada!.id, startAt: h!.now(), endsAt: h!.now() + 120_000, radius: 10, stat: "power", amount: 0.1 });
  h!.advance(300);
  expect(aura()).toHaveLength(1);
  expect(cast(ada!, "DEV_RALLY", bo!.id)).toMatchObject({ status: "APPLIED" });
  const [held] = rally(), until = held!.endsAt;
  expect(until - h!.now()).toBeGreaterThan(19_000);
  expect(aura()).toHaveLength(1);
  expect(player(bo!).stats.power).toBeCloseTo(before + 0.25 + 0.1, 9);
  // The aura refreshes itself (every half linger) but never touches the Rally.
  h!.advance(5000);
  expect(rally()).toHaveLength(1);
  expect(rally()[0]!.endsAt).toBe(until);
  expect(aura()).toHaveLength(1);
  expect(player(bo!).stats.power).toBeCloseTo(before + 0.25 + 0.1, 9);
  // The other way round: a Rally recast replaces only the Rally.
  h!.advance(4000);
  expect(cast(ada!, "DEV_RALLY", bo!.id)).toMatchObject({ status: "APPLIED" });
  expect(rally()).toHaveLength(1);
  expect(rally()[0]!.endsAt).toBeGreaterThan(until);
  expect(aura()).toHaveLength(1);
  expect(status(bo!, "BOLSTERED")).toBeDefined();
});

test("a buff and a Barrier an enemy lays have a chip mark of their own", async () => {
  const { clients: [ada], spawn } = await squad("Ada");
  ada!.dev("zone.god", { on: true });
  const mender = spawn("DEV_MENDER_TESTER", at(0, 14)), warden = spawn("DEV_WARDEN_TESTER", at(3, 14));
  const bots = [mender, warden];
  for (const bot of bots) bot.entity.shields!.max = 3000;
  warden.entity.shields!.value = 1000;
  shardOf(h!).encounters.claim(mender, ada!.id, h!.now(), 1);
  h!.advance(600);
  // What they laid carries an enemy's id, not an ability's: the chip falls back to the status's registry mark.
  const laid = bots.flatMap(bot => bot.entity.statuses!).filter(entry => entry.endsAt > h!.now());
  expect(laid.map(entry => entry.id).sort()).toEqual(expect.arrayContaining(["BARRIER", "BOLSTERED", "RADIANCE"]));
  for (const entry of laid) {
    expect(CONTENT.abilities[entry.abilityId ?? ""], entry.id).toBeUndefined();
    expect(MARK_NAMES, entry.id).toContain(statusEntry(entry.id)?.mark as MarkName);
  }
  // Every status that lays on a friend has one, so none can fall back to the unknown mark.
  for (const [id, { rule }] of Object.entries(STATUSES)) if (rule.side === "FRIENDLY" || rule.aura) expect(statusEntry(id)?.mark, id).toBeDefined();
});

test("one status is an Absorb's Barrier and one the buff an aura lends, so the game finds each by its rule", () => {
  for (const flag of ["absorbs", "lends"] as const) expect(Object.entries(STATUSES).filter(([, { rule }]) => rule[flag]).map(([id]) => id), flag).toHaveLength(1);
});
