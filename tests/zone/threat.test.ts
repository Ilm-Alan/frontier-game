import { expect, test } from "bun:test";
import { Serial } from "../../src/server/shard/serial";
import { Encounters, type Bot } from "../../src/server/zone/encounters";
import { worldFor } from "../../src/server/zone/world";
import { CONTENT } from "../../src/shared/content";
import { motionAt, type Entity } from "../../src/shared/protocol/entities";
import type { Vec3 } from "../../src/shared/protocol";
import { COMBAT } from "../../src/shared/rules";
import { flatGeometry } from "../harness/flat-world";

const world = worldFor(CONTENT.zones.FARADAY_STATION!, flatGeometry());
const HOME: Vec3 = [0, 0, -30];

interface Slot { enemyId?: string; position?: Vec3 }
/** Enemies on the real encounter AI with scripted players and parties; every attack that lands is recorded. */
function fixture(slots: Slot[] = [{}], peaceful = false) {
  const players = new Map<string, { id: string; entity: Entity; combat: { defeated: boolean } }>();
  const parties = new Map<string, string[]>();
  const hits: { enemy: string; target: string; verb: string }[] = [];
  const add = (id: string, at: Vec3, level?: number) => {
    const player = { id, entity: { id, kind: "PLAYER" as const, name: id, motion: motionAt(at), asOf: 0, ...(level ? { level } : {}) }, combat: { defeated: false } };
    players.set(id, player);
    return player;
  };
  const encounters = new Encounters({
    serial: new Serial(),
    combatants: () => players.values(), combatant: id => players.get(id), party: id => parties.get(id) ?? [id],
    spawn() {}, despawn() {}, publish() {}, broadcast() {},
    attack: (bot, target, _now, verb) => { hits.push({ enemy: bot.entity.id, target, verb }); },
    random: () => 0.5,
  }, slots.map((slot, i) => ({ id: `test-${i}`, enemyId: slot.enemyId ?? "WELDING_DRONE", position: slot.position ?? HOME, yaw: 0,
    level: CONTENT.enemies[slot.enemyId ?? "WELDING_DRONE"]!.levels[0] })), 0, peaceful, world);
  const bots = [...encounters.bots.values()];
  let now = 0;
  const tick = (ms = 100) => { for (let left = ms; left > 0; left -= 100) encounters.tick(now += 100, 0.1); };
  const party = (...ids: string[]) => { for (const id of ids) parties.set(id, ids); };
  return { encounters, bot: bots[0]!, bots, add, tick, party, parties, hits, players, now: () => now };
}
/** Far enough from the welder that it never reaches anyone, near enough that everyone stays in its notice. */
const at = (x: number): Vec3 => [x, 0, -18];

test("an enemy fights whoever holds the most threat, and a rival needs the switch margin over its target to take it", () => {
  const f = fixture(), tank = f.add("tank", at(-4)), rival = f.add("rival", at(4));
  f.encounters.claim(f.bot, tank.id, f.now(), 100);
  f.encounters.claim(f.bot, rival.id, f.now(), 60);
  f.tick();
  expect(f.bot.target).toBe(tank.id);
  f.encounters.claim(f.bot, rival.id, f.now(), 100 * COMBAT.threatSwitch - 60);
  f.tick();
  expect(f.bot.target).toBe(tank.id);
  f.encounters.claim(f.bot, rival.id, f.now(), 1);
  f.tick();
  expect(f.bot.target).toBe(rival.id);
  // The new target is held against the old one the same way.
  const held = f.bot.threat.get(rival.id)!;
  f.encounters.claim(f.bot, tank.id, f.now(), held * COMBAT.threatSwitch - f.bot.threat.get(tank.id)!);
  f.tick();
  expect(f.bot.target).toBe(rival.id);
  f.encounters.claim(f.bot, tank.id, f.now(), 1);
  f.tick();
  expect(f.bot.target).toBe(tank.id);
});

test("equal threat goes to whoever joined its fight first", () => {
  for (const order of [["ada", "bo"], ["bo", "ada"]] as const) {
    const f = fixture();
    for (const id of order) f.add(id, at(order.indexOf(id) * 3));
    for (const id of order) f.encounters.claim(f.bot, id, f.now(), 10);
    f.tick();
    expect(f.bot.target).toBe(order[0]);
  }
});

test("a player the enemy merely notices joins with no threat and never outranks one who hurt it", () => {
  const f = fixture(), hurt = f.add("hurt", at(-4));
  f.encounters.claim(f.bot, hurt.id, f.now(), 1);
  const noticed = f.add("noticed", at(4));
  f.tick(300);
  expect(f.bot.threat.get(noticed.id)).toBe(0);
  expect(f.bot.target).toBe(hurt.id);
});

test("a target is held through an attack's windup; threat changes it as the next attack starts", () => {
  const f = fixture(), tank = f.add("tank", [0, 0, -27.5]), rival = f.add("rival", at(6));
  f.encounters.claim(f.bot, tank.id, f.now(), 10);
  f.bot.nextHit = 0;
  f.tick();
  expect(f.bot.windup).toBeDefined();
  const { endAt, attack } = f.bot.windup!;
  f.encounters.claim(f.bot, rival.id, f.now(), 1000);
  while (f.now() + 100 < endAt) {
    f.tick();
    expect(f.bot.target).toBe(tank.id);
  }
  f.tick(200);
  expect(f.hits.find(hit => hit.verb === attack.verb)).toBeDefined();
  expect(f.bot.target).toBe(tank.id);
  while (f.now() < f.bot.nextHit) f.tick();
  f.tick();
  expect(f.bot.target).toBe(rival.id);
});

test("a defeated or departed top threat hands the fight to the next, and the last one leaving sends the enemy home healed", () => {
  const f = fixture(), tank = f.add("tank", at(-4)), rival = f.add("rival", at(4));
  f.encounters.claim(f.bot, tank.id, f.now(), 100);
  f.encounters.claim(f.bot, rival.id, f.now(), 10);
  f.tick();
  tank.combat.defeated = true;
  f.tick();
  expect(f.bot.target).toBe(rival.id);
  expect(f.encounters.inCombat(tank.id)).toBe(false);
  // Alone in their party and gone from its fight, the tapper no longer holds it: the survivor's hit would take it.
  expect(f.bot.owner).toBeNull();
  expect(f.bot.entity.tapped).toBe(false);
  f.bot.entity.shields!.value = 1;
  rival.entity.motion = motionAt([60, 0, -18]);
  f.encounters.forget(rival.id);
  f.tick();
  expect(f.bot.entity.state).toBe("EVADING");
  expect(f.encounters.living(f.bot.entity.id)).toBeUndefined();
  expect(f.bot.entity.shields!.regenPerSecond).toBeGreaterThan(0);
  f.tick(15_000);
  expect(f.bot.entity.state).toBe("IDLE");
  expect(f.bot.entity.shields!.value).toBe(f.bot.entity.shields!.max);
  expect(f.bot.entity.motion.position).toEqual(HOME);
});

test("the first to act taps the enemy for their party; strangers cannot take it and see only a quest share", () => {
  const f = fixture(), ada = f.add("ada", at(-4)), bo = f.add("bo", at(0)), cy = f.add("cy", at(4));
  f.party(ada.id, bo.id);
  f.encounters.claim(f.bot, ada.id, f.now(), 5);
  f.encounters.claim(f.bot, cy.id, f.now(), 500);
  expect(f.bot.owner).toBe(ada.id);
  expect(f.bot.entity.tapped).toBe(true);
  expect(f.encounters.tag(f.bot, ada.id)).toEqual({ loot: true, xp: true, quest: true });
  expect(f.encounters.tag(f.bot, bo.id)).toEqual({ loot: true, xp: true, quest: false });
  expect(f.encounters.tag(f.bot, cy.id)).toEqual({ loot: false, xp: false, quest: true });
  expect(f.encounters.hostile(f.bot, bo.id)).toBe(true);
});

test("the tap stays while any of the tapper's party is in the fight, and frees when the last of them leaves", () => {
  const f = fixture(), ada = f.add("ada", at(-4)), bo = f.add("bo", at(0)), cy = f.add("cy", at(4));
  f.party(ada.id, bo.id);
  f.encounters.claim(f.bot, ada.id, f.now(), 5);
  f.encounters.claim(f.bot, bo.id, f.now(), 5);
  f.encounters.forget(ada.id);
  expect(f.bot.owner).toBe(ada.id);
  expect(f.bot.entity.tapped).toBe(true);
  f.encounters.claim(f.bot, cy.id, f.now(), 50);
  expect(f.bot.owner).toBe(ada.id);
  f.encounters.forget(bo.id);
  expect(f.bot.owner).toBeNull();
  expect(f.bot.entity.tapped).toBe(false);
  expect(f.bot.threat.has(cy.id)).toBe(true);
  // Their hit on the next act takes it.
  f.encounters.claim(f.bot, cy.id, f.now(), 1);
  expect(f.bot.owner).toBe(cy.id);
});

test("a party that breaks up releases a tap only its former partner is holding", () => {
  const f = fixture(), ada = f.add("ada", at(-4)), bo = f.add("bo", at(4));
  f.party(ada.id, bo.id);
  f.encounters.claim(f.bot, ada.id, f.now(), 5);
  f.encounters.claim(f.bot, bo.id, f.now(), 5);
  f.encounters.forget(ada.id);
  f.encounters.partyChanged();
  expect(f.bot.owner).toBe(ada.id);
  f.parties.delete(ada.id);
  f.parties.delete(bo.id);
  f.encounters.partyChanged();
  expect(f.bot.owner).toBeNull();
  expect(f.bot.entity.tapped).toBe(false);
  expect(f.encounters.tag(f.bot, bo.id)).toEqual({ loot: false, xp: false, quest: true });
});

const states = (bots: Bot[]) => bots.map(bot => bot.entity.state);

test("an enemy starting a fight calls the idle ones of its faction within ten metres, and they call no further", () => {
  // A welder; one of its faction 6 m off and another 6 m past that; a scrapper, of another faction, 6 m off; a welder far away.
  const f = fixture([{ position: [0, 0, -30] }, { position: [6, 0, -30] }, { position: [12, 0, -30] },
    { enemyId: "CABLE_SCRAPPER", position: [-6, 0, -30] }, { position: [30, 0, -60] }]), puller = f.add("puller", at(0));
  f.encounters.claim(f.bots[0]!, puller.id, f.now(), 5);
  expect(states(f.bots)).toEqual(["ACTIVE", "ACTIVE", "IDLE", "IDLE", "IDLE"]);
  expect(f.bots[1]!.target).toBe(puller.id);
  expect(f.bots[1]!.entity.inCombat).toBe(true);
  // Called in, it is in the fight with no tap and no threat of its own.
  expect(f.bots[1]!.owner).toBeNull();
  expect(f.bots[1]!.threat.get(puller.id)).toBe(0);
});

test("a captain above an enemy's level is noticed nearer, one below farther", () => {
  // A level 3 welder notices an even captain at 18 m of clear space, not one four levels above (16 m); a captain two
  // levels below is noticed at 21.5 m, past an even one's 20.
  for (const [level, distance, noticed] of [[3, 18.9, true], [7, 18.9, false], [1, 22.4, true], [3, 22.4, false]] as const) {
    const f = fixture([{ position: [0, 0, -30] }]);
    f.add("captain", [distance, 0, -30], level);
    f.tick(300);
    expect(f.bot.entity.state, `level ${level} at ${distance} m`).toBe(noticed ? "ACTIVE" : "IDLE");
  }
});

test("neutral enemies and the calmed kinds of a peaceful zone fight alone", () => {
  for (const [enemyId, peaceful] of [["MAINTENANCE_DRONE", false], ["WELDING_DRONE", true]] as const) {
    const f = fixture([{ enemyId, position: [0, 0, -30] }, { enemyId, position: [3, 0, -30] }, { enemyId, position: [-3, 0, -30] }], peaceful), puller = f.add("puller", at(0));
    f.encounters.claim(f.bots[0]!, puller.id, f.now(), 5);
    expect(states(f.bots)).toEqual(["ACTIVE", "IDLE", "IDLE"]);
  }
});
