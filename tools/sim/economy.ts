// Designer report: the one income curve, each livelihood's estimated rate against it, every price in hours of it at
// the level it sells, and the play-time price rules: a quester's pay against the training on sale, supplies at every
// chance, the tool and pack ladders and the wants' grades. Estimates never determine live rewards or prices; warnings
// inform and only bugs fail.
import { CONTENT, FOOD_KINDS, SHIP_STOCK, UPGRADE_KINDS, type ConsumableItem, type Enemy, type Item, type UpgradeKind } from "../../src/shared/content";
import { hullBound } from "../../src/shared/enemy-hull";
import { expectedLoot, expectedRolls } from "../../src/shared/loot";
import { placeTerritories, SOL_SPAWNS, territoryClear, type Spawn } from "../../src/shared/fight";
import { SOL, SOL_WORLD } from "../../src/shared/space";
import { regionOf } from "../../src/shared/deep-space";
import { WORLD_ID } from "../../src/shared/world";
import { fragmentXp, miningGuns, rockHealth, SOL_MINEABLES } from "../../src/shared/mining";
import { raceSeconds, REARM_SECONDS, SOL_RACES } from "../../src/shared/race";
import { findPool } from "../../src/shared/work";
import { buyPrice, itemPrice, sellPrice, vendorStock } from "../../src/shared/vendors";
import { expectedUpgrades } from "../../content/upgrades";
import { CONSUMABLE_COOLDOWN_SECONDS } from "../../src/shared/consumables";
import { BACKPACK_SLOTS, BAG_SLOTS, STACKS, stackLimit } from "../../src/shared/inventory";
import { MINING_CACHES, ROCK_SIZES, type RockSize } from "../../content/mining";
import { budgetLevel, GEAR_BUDGET, GEAR_STATS, RARITY_LEVELS, requiredLevel, STAT_RATES, statValue, valueBudget } from "../../src/shared/gear";
import { gearShelfPrice, INCOME, incomePerHour, PROGRESSION } from "../../src/shared/rules";
import { RANKS } from "../../src/shared/ranks";
import { walkRoute } from "./route";
import { expectedShip } from "./expected";
import { incomingFit } from "./space-combat";
import { spaceFights } from "./space-flight";
import { add, contact, distance, lookRotation, normalize, scale, sub, type FlightState, type Vec3 } from "../../src/shared/flight";
import { flightPathState, warpRide } from "../../src/shared/flight-path";
import { ARCADE, arcadeCredits } from "../../src/shared/arcade";
import { ARCADE_GAMES, arcadePrizes } from "../../content/arcade";

const isGear = (id: string) => {
  const kind = CONTENT.items[id]!.kind;
  return kind === "WEAPON" || kind === "PART" || kind === "MOD";
};
const count = (loot: Record<string, number>, keep: (id: string) => boolean) =>
  Object.entries(loot).reduce((total, [id, n]) => total + (keep(id) ? n : 0), 0);
const category = (id: string, category: string) => {
  const item = CONTENT.items[id]!;
  return item.kind === "SALVAGE" && item.category === category;
};
const saleValue = (loot: Record<string, number>) =>
  Object.entries(loot).reduce((total, [id, n]) => total + n * (sellPrice(id) ?? 0), 0);
/** A ground enemy's expected loot a kill, averaged over its spawn points' levels (none unplaced). */
function groundLoot(enemy: Enemy): Record<string, number> {
  const levels = Object.values(CONTENT.zones).flatMap(zone => zone.spawns).filter(spawn => spawn.enemy === enemy.id)
    .flatMap(spawn => spawn.points.map(point => point.level));
  const out: Record<string, number> = {};
  for (const level of levels) for (const [id, n] of Object.entries(expectedLoot(enemy.loot, level))) out[id] = (out[id] ?? 0) + n / levels.length;
  return out;
}
/** Hours of income `credits` is worth at `level`. */
const hours = (credits: number, level: number) => credits / incomePerHour(level);
const cr = (value: number) => value.toFixed(1);
const percent = (ratio: number) => `${ratio >= 1 ? "+" : ""}${Math.round((ratio - 1) * 100)}%`;
const percent0 = (share: number) => `${(share * 100).toFixed(1)}%`;

/** Each livelihood may stray this far from the curve (DESIGN: each is a complete livelihood) before the report warns. */
export const SOURCE_SPREAD = 0.25;
/** An enemy's Incoming may stray this far from its target (whole-number damage rounding) before the report warns. */
const INCOMING_SPREAD = 0.04;
/** A captain keeps this many slots for supplies, quest items and finds. */
const KEPT_SLOTS = 4;
// A stock captain mines with the kept slots reserved and no optional packs.
const MINING_FREE_SLOTS = BACKPACK_SLOTS - KEPT_SLOTS;
/** Seconds each rock takes beyond shooting it down and the flying: turning onto it (hull-fixed), holding fire, slowing over its fragments. */
const ROCK_HANDLING_SECONDS = 25;
/** The farthest a captain shoots a rock from (m): half the stock guns' reach. */
const ROCK_STANDOFF = SHIP_STOCK.guns.range / 2;
/** Mean distance (m) from each of a field's rocks to its nearest. */
function rockGap(rocks: readonly { rock: { position: Vec3 } }[]): number {
  if (rocks.length < 2) return 0;
  return rocks.reduce((total, a) => total + Math.min(...rocks.filter(b => b !== a).map(b => distance(a.rock.position, b.rock.position))), 0) / rocks.length;
}
/**
 * One rock's overhead at top speed `maxSpeed` and scoop reach `scoopReach` (m): its handling, the flight from the last
 * rock's fragments into firing range of it (`gap` m away), and from there until its own fragments are within reach.
 */
const rockOverhead = (gap: number, maxSpeed: number, scoopReach: number) =>
  ROCK_HANDLING_SECONDS + (Math.max(0, gap - ROCK_STANDOFF) + Math.max(0, Math.min(gap, ROCK_STANDOFF) - scoopReach)) / maxSpeed;
/** Fixed outbound/handling assumption, identical in the before/after home-trip comparison. */
const DOCK_OUTBOUND_SECONDS = 45;
/** The starter zone, where goods without a level of their own are priced. */
const STARTER = WORLD_ID;
/** Shelf gear costs this many minutes of income at its level. */
const SHELF_GEAR = { minutes: [15, 30] } as const;

const SUPPLY_SHARE = { JOLT: 0.18, TONIC: 0.18, FOOD: 0.04 } as const;
/** That spend may stray this far from the whole share, at the level the every-quest route ends, before the report warns. */
const SUPPLY_SPREAD = 0.05;
/** What each upgrade line is for: fighting lines are training, flying lines the mount, mining and the scoop tools, the cabin a want. */
const LINE_ROLES: Readonly<Record<UpgradeKind, "TRAINING" | "FLYING" | "TOOL" | "WANT">> = {
  DAMAGE: "TRAINING", FIRE_RATE: "TRAINING", SHIELDS: "TRAINING", ARMOR: "TRAINING", RANGE: "TRAINING", MISSILES: "TRAINING",
  MODULE_1: "TRAINING", MODULE_2: "TRAINING", MODULE_3: "TRAINING",
  SPEED: "FLYING", ACCEL: "FLYING", BRAKES: "FLYING", WARP: "FLYING", MINING: "TOOL", SCOOP: "TOOL", CABIN: "WANT",
};

const TRAINING = { tier: 0.6, floor: 0.5 } as const;
/**
 * A ladder of tools or packs: the first step costs `firstMinutes` of income at its level, and each step on sale `step`
 * times the one below. The last tool a shop will ever sell costs `last` times the one below, and the best are only
 * found. A pack's step is `packSlots` more slots.
 */
const LADDER = { step: 3, last: 10, firstMinutes: 15, packSlots: 2 } as const;
/**
 * Wants (hulls, cabin tiers, rooms, decor and moods) fall in three grades about five times apart: minutes of income at
 * the level each is pitched. A grade's band is `WANT_BAND` times as dear at its top as at its bottom.
 */
const WANT_GRADES = { plain: 20, fine: 100, grand: 500 } as const, WANT_BAND = 6;

const zoneLevel = (zoneId: string) => {
  const [low, high] = CONTENT.zones[zoneId]!.levels;
  return Math.round((low + high) / 2);
};
/** Everything a merchant's fixed shelf sells. */
const shelvedIds = () => new Set(Object.values(CONTENT.vendors).flatMap(vendor => vendorStock(vendor.id)));
/** The level an item's price is pitched at: its item level, its authored price level, its arcade game's, or the lowest zone selling it. */
function priceLevel(item: Item): number {
  const arcade = Object.values(ARCADE_GAMES).filter(game => arcadePrizes(game).some(prize => prize.kind === "ITEM" && prize.item === item.id));
  const sold = Object.values(CONTENT.npcs).filter(npc => npc.vendor && vendorStock(npc.vendor).includes(item.id)).map(npc => zoneLevel(npc.zone));
  return requiredLevel(item) ?? (item.kind === "BAG" || item.kind === "BLUEPRINT" || item.kind === "HULL" ? item.priceLevel : undefined)
    ?? (arcade.length ? Math.min(...arcade.map(game => game.level)) : undefined)
    ?? (sold.length ? Math.min(...sold) : zoneLevel(STARTER));
}

/** Hard failures are broken data or arbitrage, never pacing taste (content validation keeps gear reward choices off shelves). */
export function failures(): string[] {
  return [...dataFailures(), ...overLevel().filter(row => row.worst.ratio > row.limit).map(row =>
    `${row.kind} ${row.id}: over-level arbitrage, L${row.level.toFixed(1)} work flown fitted for L${row.worst.at} earns ${Math.round(row.worst.rate)} cr/h, ${percent(row.worst.ratio)} against that level's curve (allowed ${percent(row.limit)})`)];
}

/** A game's expected day may stray this far from its target (whole-credit prizes, authored minutes) before the report warns. */
const ARCADE_SPREAD = 0.05;
/**
 * One captain's average day at each cabin arcade game: its tries' credits and keepsakes at resale, all at the game's
 * level, against its target of ARCADE.bonus times its play length in income at that level (an average, never a cap).
 * A game of skill is held to it at its par tier: the day of a captain whose every run is an ordinary good one.
 */
export function arcadeDays() {
  return Object.values(ARCADE_GAMES).map(game => {
    const table = game.skill ? game.skill.tiers[game.skill.par]!.prizes : game.prizes;
    const total = table.reduce((sum, prize) => sum + prize.weight, 0);
    const day = (value: (prize: (typeof table)[number]) => number) =>
      ARCADE.triesPerDay * table.reduce((sum, prize) => sum + prize.weight / total * value(prize), 0);
    const credits = day(prize => prize.kind === "CREDITS" ? arcadeCredits(prize.minutes, game.level) : 0);
    const finds = day(prize => prize.kind === "ITEM" ? sellPrice(prize.item) ?? 0 : 0);
    const target = incomePerHour(game.level) * game.minutes * ARCADE.bonus / 60;
    return { game, credits, finds, target, ratio: (credits + finds) / target };
  });
}
/** Broken data. A good's sale value is a share of its shelf price, so it can never buy cheaper than it sells. */
function dataFailures(): string[] {
  const out: string[] = [];
  const valid = (n: number) => Number.isFinite(n) && n >= 0;
  for (const item of Object.values(CONTENT.items)) {
    if (item.kind === "WEAPON" || item.kind === "PART" || item.kind === "MOD") {
      for (const [stat, rating] of Object.entries(item.stats))
        if (!valid(rating)) out.push(`${item.id}: invalid ${stat} rating`);
    }
  }
  for (const vendor of Object.values(CONTENT.vendors))
    for (const id of vendorStock(vendor.id))
      if (buyPrice(vendor.id, id) === null) out.push(`${vendor.id} ${id}: stocked without a price`);
  for (const race of SOL_RACES.values())
    if (!(Number.isInteger(race.credits) && race.credits >= 1)) out.push(`${race.id}: purse ${race.credits} below 1 cr`);
  for (const rock of SOL_MINEABLES.values()) {
    if (![rock.health, rock.fragments, rock.xp, rock.level].every(valid) || rock.health === 0 || !Number.isInteger(rock.fragments))
      out.push(`${rock.rock.id}: invalid mining numbers`);
  }
  return out;
}

interface Rate { kind: "Ground" | "Mine" | "Fight" | "Race"; id: string; level: number; rate: number;
  fit?: string; combatSeconds?: number; cycleSeconds?: number; availability?: string; lootCredits?: number; blueprintCredits?: number; xpPerHour?: number;
  /** A kill's: its expected haul (trophies and its bonus roll aside), its target (its level's ordinary kill times its rank's pay), its trophies and its bonus roll. */
  haul?: number; target?: number; trophy?: number; bonus?: number;
  home?: HomeTrip; beforeRate?: number }

/** A deterministic layout generator for the sim's territory draws. */
const seeded = (seed: number) => () => {
  seed = seed + 0x6D2B79F5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const LAYOUTS = 40;
const gapCache = new Map<string, number>();
/** Mean distance from each territory to its nearest neighbour over many authored layouts (solids and lane tubes respected); 0 for one territory. */
function meanTerritoryGap(spawn: Spawn): number {
  const key = `${spawn.id}:${spawn.count}:${spawn.radius}:${spawn.disposition}`, known = gapCache.get(key);
  if (known !== undefined) return known;
  const hull = hullBound(CONTENT.spaceEnemies[spawn.enemyId]!.hull);
  let total = 0, n = 0;
  for (let layout = 1; layout <= LAYOUTS; layout++) {
    const centres = placeTerritories(spawn, seeded(layout * 7919), at => territoryClear(SOL, SOL_WORLD, at, hull));
    if (centres.length < 2) break;
    for (const a of centres) {
      total += Math.min(...centres.filter(b => b !== a).map(b => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])));
      n++;
    }
  }
  const gap = n ? total / n : 0;
  gapCache.set(key, gap);
  return gap;
}

interface HomeTrip { dockId: string; anchorId: string | null; before: number; after: number; warp: number; manual: number }
const homeTrips = new Map<string, HomeTrip>();
/**
 * Manual legs at the top speed a captain of `level` is expected to fly end at dock range; the captain docks wherever is
 * quickest to reach, warping (at that level's expected Warp) or not. Hold the outbound/handling allowance identical in
 * both estimates, not a fictitious 90-second flight home.
 */
function homeTrip(position: Vec3, level: number, solidRadius = 0) {
  // Levels sharing every flight number and gun reach share the trip.
  const { flight, guns } = expectedShip(level), speed = flight.maxSpeed;
  const key = `${position.join(",")}:${solidRadius}:${JSON.stringify(flight)}:${guns.range}`, known = homeTrips.get(key);
  if (known) return known;
  const manualToDock = (from: Vec3, dock: (typeof SOL.stations)[number]) => Math.max(0, distance(from, dock.position) - dock.dock) / speed;
  // Farm from a clear firing position, not from the solid centre of the representative rock.
  const center = position, next = seeded(7919), clearance = flight.radius + flight.keel + 2;
  let clear = false;
  for (let attempt = 0; attempt < 64; attempt++) {
    if (attempt > 0 || solidRadius > 0) {
      const direction = normalize([next() * 2 - 1, next() * 2 - 1, next() * 2 - 1]);
      position = add(center, scale(direction, Math.max(guns.range / 2, solidRadius + clearance + 2)));
    }
    clear = true;
    SOL_WORLD.colliders(position, clearance, collider => { if (contact(position, clearance, collider)) clear = false; });
    if (clear) break;
  }
  if (!clear) throw new Error(`No clear farming departure at ${key}`);
  // Before: all-flight to the nearest dock. After: the quickest dock, flying or warping to its region's point first.
  const before = Math.min(...SOL.stations.map(dock => manualToDock(position, dock)));
  const routes = new Map<string, { seconds: number; end: Vec3 }>();
  let result: HomeTrip | null = null;
  for (const dock of SOL.stations) {
    const flown = manualToDock(position, dock);
    let trip: HomeTrip = { dockId: dock.id, anchorId: null, before, after: flown, warp: 0, manual: flown };
    const point = SOL.warpAnchors.get(regionOf(SOL, dock.position).id);
    if (point && distance(position, point.spread.center) > point.spread.radius) {
      let route = routes.get(point.id);
      if (!route) {
        const direction = normalize(sub(point.spread.center, position));
        const state: FlightState = { position, orientation: lookRotation(direction), velocity: scale(direction, speed),
          spin: [0, 0, 0], drift: [0, 0, 0], throttle: 1, stun: 0 };
        // Warp goes round what lies on its way; one knocked out short of a solid on its nose leaves the captain there.
        const { route: warped, seconds } = warpRide(SOL, state, point.id, flight, SOL_WORLD, "QUICK");
        const end = flightPathState({ kind: "WARP", route: warped, originId: "", destinationId: point.id, startedAt: 0, arrivesAt: seconds * 1000 }, seconds * 1000).position;
        route = { seconds, end };
        routes.set(point.id, route);
      }
      const leg = manualToDock(route.end, dock), total = route.seconds + leg;
      // A captain flies home when that is quicker than warping and flying in from the point.
      if (total < flown) trip = { ...trip, anchorId: point.id, after: total, warp: route.seconds, manual: leg };
    }
    if (!result || trip.after < result.after) result = trip;
  }
  homeTrips.set(key, result!);
  return result!;
}

const homeComparison = (home: HomeTrip) =>
  `home to ${home.dockId}: before ${home.before.toFixed(2)} s all-flight → after ${home.after.toFixed(2)} s ` +
  (home.anchorId ? `(${home.warp.toFixed(2)} s warpRide via ${home.anchorId} + ${home.manual.toFixed(2)} s manual to dock)` : "(flies: warping to the region's point is no quicker)");
/**
 * One kill's solo cycle at a patrol, for information, flown at the top speed a captain of `level` is expected to fly: a
 * solo's next kill is its nearest neighbour's territory away, plus its share of the trips to dock. Never a kill's pay.
 */
export function patrolCycle(spawn: Spawn, fightSeconds: number, loot: Readonly<Record<string, number>>, blueprintChance: number, level: number) {
  const speed = expectedShip(level).flight.maxSpeed;
  const travelSeconds = spawn.count > 1 ? meanTerritoryGap(spawn) / speed : 0;
  const slots = Object.entries(loot).reduce((total, [id, quantity]) => total + quantity / stackLimit(id), blueprintChance);
  const dockSeconds = (DOCK_OUTBOUND_SECONDS + homeTrip(spawn.position, level).after) * slots / MINING_FREE_SLOTS;
  return { travelSeconds, dockSeconds, cycleSeconds: fightSeconds + travelSeconds + dockSeconds };
}
/** A kill's blueprint find's mean sale value at `level`: the pool it draws from there (none below the first find). */
export const findValue = (level: number) => {
  const pool = findPool(level);
  return pool.length ? pool.reduce((total, id) => total + sellPrice(id)!, 0) / pool.length : 0;
};

const ordinaryKill = (level: number) => incomePerHour(level) / INCOME.killsPerHour;
/** What of a kill's expected `loot` is trophies: a Prime's own, beside its pay. */
const trophies = (loot: Record<string, number>) => saleValue(Object.fromEntries(Object.entries(loot).filter(([id]) => category(id, "TROPHY"))));
/** A Prime's or a boss's bonus roll at `level` (RANKS `bonus`), beside its pay: the roll leading its table (content/loot.ts). */
const bonusRoll = (enemy: Pick<Enemy, "rank" | "loot">, level: number) =>
  RANKS[enemy.rank].bonus ? saleValue(expectedRolls(CONTENT.loot[enemy.loot]!.rolls.slice(0, 1), level)) : 0;
/**
 * Each mining field's rate, flown with the upgrades a captain of its level is expected to have, or of `flownAt` when
 * given (the over-level check: an owner of the work's level in a ship fitted for a higher one).
 */
function mineRates(flownAt?: number): Rate[] {
  return [...new Set([...SOL_MINEABLES.values()].filter(rock => rock.kind !== "CACHE").map(rock => rock.sourceId))].map(id => {
    const rocks = [...SOL_MINEABLES.values()].filter(rock => rock.sourceId === id), level = rocks[0]!.level, fitAt = flownAt ?? level;
    const value = rocks.reduce((total, rock) => total + rock.fragments * sellPrice(rock.ore)!, 0);
    // Amortize dock travel over the shared inventory's available slots, topping up ore stacks before returning.
    const ship = expectedShip(fitAt, level), dps = ship.guns.damage * ship.utility.rockDamage / ship.guns.interval;
    const overhead = rockOverhead(rockGap(rocks), ship.flight.maxSpeed, ship.utility.scoopReach);
    const home = homeTrip(rocks[0]!.rock.position, fitAt, rocks[0]!.rock.radius);
    const workSeconds = rocks.reduce((total, rock) => total + rock.health / dps + overhead, 0);
    const dockShare = rocks.reduce((total, rock) => total + rock.fragments / stackLimit(rock.ore) / MINING_FREE_SLOTS, 0);
    const seconds = workSeconds + (DOCK_OUTBOUND_SECONDS + home.after) * dockShare;
    // A small field may run out before the first node returns; don't invent an endless chain of salvage.
    const returnSeconds = rocks.reduce((total, rock) => total + rock.respawnMs / 1000 + rock.health / dps, 0) / rocks.length;
    const cycleSeconds = Math.max(seconds, returnSeconds);
    const xp = rocks.reduce((total, rock) => total + rock.fragments * rock.xp, 0);
    return { kind: "Mine" as const, id, level, rate: value / cycleSeconds * 3600,
      xpPerHour: xp / Math.max(workSeconds, returnSeconds) * 3600, home, cycleSeconds,
      beforeRate: value / Math.max(workSeconds + (DOCK_OUTBOUND_SECONDS + home.before) * dockShare, returnSeconds) * 3600 };
  });
}
/** Each race's purse an hour, flown fitted as `mineRates` is. */
function raceRates(flownAt?: number): Rate[] {
  return [...SOL_RACES.values()].map(race => {
    const at = flownAt ?? race.level, cycleSeconds = raceSeconds(race, at) + REARM_SECONDS * SHIP_STOCK.flight.maxSpeed / expectedShip(at).flight.maxSpeed;
    return { kind: "Race" as const, id: race.id, level: race.level, cycleSeconds, rate: race.credits * 3600 / cycleSeconds };
  });
}

function rates(): Rate[] {
  const ground = Object.values(CONTENT.enemies).flatMap(enemy => {
    const levels = Object.values(CONTENT.zones).flatMap(zone => zone.spawns)
      .filter(spawn => spawn.enemy === enemy.id).flatMap(spawn => spawn.points.map(point => point.level));
    if (!levels.length) return [];
    const level = levels.reduce((sum, at) => sum + at, 0) / levels.length, loot = groundLoot(enemy), trophy = trophies(loot);
    const bonus = levels.reduce((sum, at) => sum + bonusRoll(enemy, at), 0) / levels.length;
    const haul = saleValue(loot) - trophy - bonus, target = levels.reduce((sum, at) => sum + ordinaryKill(at), 0) / levels.length * RANKS[enemy.rank].pay;
    return [{ kind: "Ground" as const, id: enemy.id, level, haul, target, trophy, bonus, rate: haul / target * incomePerHour(level) }];
  });
  const mines = mineRates();
  const fights = Object.values(CONTENT.spaceEnemies).flatMap(enemy => {
    const spawns = SOL_SPAWNS.filter(spawn => spawn.enemyId === enemy.id);
    if (!spawns.length) return [];
    const fit = expectedShip(enemy.level).fit;
    const combatSeconds = spaceFights(enemy, fit, "PURSUE").seconds;
    const loot = expectedLoot(enemy.loot, enemy.level);
    // For information only: a solo captain at its quickest site, travel and trips home; never the kill's pay.
    const site = spawns.map(spawn => ({ spawn, ...patrolCycle(spawn, combatSeconds, loot, enemy.blueprintChance, enemy.level) }))
      .reduce((best, next) => next.cycleSeconds < best.cycleSeconds ? next : best);
    const lootCredits = saleValue(loot), blueprintCredits = enemy.blueprintChance * findValue(enemy.level), bonus = bonusRoll(enemy, enemy.level);
    const haul = lootCredits - bonus + blueprintCredits, target = ordinaryKill(enemy.level) * RANKS[enemy.rank].pay;
    return [{ kind: "Fight" as const,
      id: enemy.id, level: enemy.level, combatSeconds, cycleSeconds: site.cycleSeconds, lootCredits, blueprintCredits, haul, target, trophy: 0, bonus,
      xpPerHour: enemy.xp * 3600 / (site.cycleSeconds - site.dockSeconds),
      availability: `${site.spawn.id}: ${site.spawn.count} member(s); solo cycle ${site.cycleSeconds.toFixed(2)} s (${site.travelSeconds.toFixed(2)} s travel to the next kill, ${site.dockSeconds.toFixed(2)} s dock/kill); independent blueprint EV ${blueprintCredits.toFixed(2)} cr (${(100 * blueprintCredits / haul).toFixed(1)}% of haul)`,
      fit: fit.map(upgrade => upgrade.id).join("+") || "stock",
      rate: haul / target * incomePerHour(enemy.level) }];
  });
  return [...ground, ...mines, ...fights, ...raceRates()];
}
/** XP an hour of mining one field or fighting one patrol and nothing else: its own handling and solo supply, no selling and no trips home. */
export function straightXpRates(): { kind: "Mine" | "Fight"; id: string; level: number; xpPerHour: number }[] {
  return rates().flatMap(({ kind, id, level, xpPerHour }) => (kind === "Mine" || kind === "Fight") && xpPerHour !== undefined ? [{ kind, id, level, xpPerHour }] : []);
}

/**
 * The over-level check: every mining and racing livelihood of level l, flown with the upgrades expected at each higher
 * level L (its owner still of level l, so owner power stays out of it), against the income curve at L. It may earn no
 * more against that curve than the curve itself, or than it earns against its own level's when that is more already (an
 * authoring excess the livelihood warnings report, not one the upgrades make). Each row is a livelihood's worst L. Space
 * fights are paid at the flat kill pace, which no fit changes.
 */
export function overLevel() {
  const rows = [...mineRates(), ...raceRates()].map(rate => ({ kind: rate.kind, id: rate.id, level: rate.level,
    rate: rate.rate, limit: Math.max(1, rate.rate / incomePerHour(rate.level)), worst: { at: rate.level, ratio: 0, rate: 0 } }));
  // A livelihood flown fitted for a level depends only on that fit, so levels sharing a fit share one estimate.
  const byFit = new Map<string, Rate[]>();
  for (let flown = 1; flown <= PROGRESSION.levelCap; flown++) {
    if (!rows.some(row => flown > row.level)) continue;
    const fit = expectedShip(flown).fit.map(upgrade => upgrade.id).join("+");
    let higher = byFit.get(fit);
    if (!higher) byFit.set(fit, higher = [...mineRates(flown), ...raceRates(flown)]);
    for (const row of rows) {
      if (flown <= row.level) continue;
      const rate = higher.find(other => other.kind === row.kind && other.id === row.id)!.rate, ratio = rate / incomePerHour(flown);
      if (ratio > row.worst.ratio) row.worst = { at: flown, ratio, rate };
    }
  }
  return rows.filter(row => row.worst.ratio > 0);
}

/**
 * Bag slots `perMinute` (item → expected count a minute) fills after `minutes`: each item's stacks at its limit, part-full
 * ones included; an item expected less than once counts as that chance of a slot.
 */
function slotsAfter(perMinute: Readonly<Record<string, number>>, minutes: number): number {
  return Object.entries(perMinute).reduce((slots, [id, rate]) => {
    const n = rate * minutes, limit = stackLimit(id);
    return slots + (n < 1 || limit === 1 ? n : Math.ceil(n / limit));
  }, 0);
}
/** Minutes until `perMinute` fills `free` slots, to a tenth (null past ten hours). */
function minutesToFull(perMinute: Readonly<Record<string, number>>, free: number): number | null {
  for (let minutes = 0.1; minutes <= 600; minutes += 0.1) if (slotsAfter(perMinute, minutes) > free) return minutes - 0.1;
  return null;
}
/** Bag sizes to price fill time at: the built-in slots alone, with each pack alone, and with four of the largest. */
function bagSizes(): number[] {
  const packs = Object.values(CONTENT.items).flatMap(item => item.kind === "BAG" ? [item.slots] : []).sort((a, b) => a - b);
  return [...new Set([BACKPACK_SLOTS, ...packs.map(slots => BACKPACK_SLOTS + slots), BACKPACK_SLOTS + BAG_SLOTS * packs.at(-1)!])];
}
/** Where bag-fill time is priced: ordinary ground play in the starter zone (each ordinary enemy farmed, and all of them by turns) and the opening ore fields (ROCK fields at the lowest level mined). */
const FILL_GROUND = WORLD_ID;
const FILL_FIELDS = (() => {
  const fields = [...SOL_MINEABLES.values()].filter(rock => rock.kind === "ROCK");
  const opening = Math.min(...fields.map(rock => rock.level));
  return [...new Set(fields.filter(rock => rock.level === opening).map(rock => rock.sourceId))].sort();
})();
/** What each priced way of playing puts in the bags a minute. */
function fillRates(): { id: string; perMinute: Record<string, number> }[] {
  const add = (into: Record<string, number>, loot: Readonly<Record<string, number>>, scale: number) => {
    for (const [id, n] of Object.entries(loot)) into[id] = (into[id] ?? 0) + n * scale;
    return into;
  };
  const killsPerMinute = INCOME.killsPerHour / 60;
  const enemies = [...new Set(CONTENT.zones[FILL_GROUND]!.spawns.map(spawn => spawn.enemy))].filter(id => CONTENT.enemies[id]!.rank === "NORMAL");
  const ground = enemies.map(id => ({ id: `Ground ${id}`, perMinute: add({}, groundLoot(CONTENT.enemies[id]!), killsPerMinute) }));
  const mix = enemies.reduce((into, id) => add(into, groundLoot(CONTENT.enemies[id]!), killsPerMinute / enemies.length), {} as Record<string, number>);
  const mines = FILL_FIELDS.map(field => {
    const rocks = [...SOL_MINEABLES.values()].filter(rock => rock.sourceId === field), ship = expectedShip(rocks[0]!.level);
    const dps = ship.guns.damage * ship.utility.rockDamage / ship.guns.interval, overhead = rockOverhead(rockGap(rocks), ship.flight.maxSpeed, ship.utility.scoopReach);
    // As the livelihood rates price it, less the dock trips: each rock shot down, then its fragments scooped.
    const workSeconds = rocks.reduce((total, rock) => total + rock.health / dps + overhead, 0);
    const returnSeconds = rocks.reduce((total, rock) => total + rock.respawnMs / 1000 + rock.health / dps, 0) / rocks.length;
    const minutes = Math.max(workSeconds, returnSeconds) / 60;
    const perMinute: Record<string, number> = {};
    for (const rock of rocks) add(perMinute, { [rock.ore]: rock.fragments }, 1 / minutes);
    return { id: `Mine ${field}`, perMinute };
  });
  return [...ground, { id: `Ground ${FILL_GROUND} mix`, perMinute: mix }, ...mines];
}

/**
 * A tier's whole worth in credits, (0.8 + 0.2 × its level) hours of income there: what a flying tier costs, a savings
 * goal at every step, and what a find's sale is a share of.
 */
const tierWorth = (level: number) => Math.round((0.8 + 0.2 * level) * incomePerHour(level));
/**
 * What the rules above price each blueprint at. A flying tier and a find (a tier no shelf sells) cost their whole worth.
 * A cabin tier on sale is a want, priced by its grade, and has no rule here.
 */
function blueprintRules(): Map<string, number> {
  const sold = shelvedIds(), rules = new Map<string, number>();
  const blueprints = Object.values(CONTENT.items).flatMap(item => item.kind === "BLUEPRINT" ? [item] : []);
  const tier = (item: (typeof blueprints)[number]) => CONTENT.upgrades[item.upgrade]!.tier;
  for (const kind of UPGRADE_KINDS) {
    const role = LINE_ROLES[kind], line = blueprints.filter(item => CONTENT.upgrades[item.upgrade]!.kind === kind).sort((a, b) => tier(a) - tier(b));
    const steps = line.filter(item => sold.has(item.id));
    let below = 0;
    for (const item of line) {
      const level = item.priceLevel!, step = steps.indexOf(item);
      if (step < 0 || role === "FLYING") rules.set(item.id, tierWorth(level));
      else if (role === "TRAINING") rules.set(item.id, Math.round(TRAINING.tier * incomePerHour(level) * PROGRESSION.minutesPerLevel * level / 60));
      else if (role === "TOOL") {
        below = step === 0 ? Math.round(incomePerHour(level) * LADDER.firstMinutes / 60) : below * (step === steps.length - 1 ? LADDER.last : LADDER.step);
        rules.set(item.id, below);
      }
    }
  }
  return rules;
}
/** Every priced pack, smallest first. */
const packs = () => Object.values(CONTENT.items).flatMap(item => item.kind === "BAG" && item.price !== undefined ? [item] : []).sort((a, b) => a.slots - b.slots);
/** What the pack ladder prices a pack of `slots` at: the smallest at the ladder's first step, each `LADDER.packSlots` more slots a step up. */
function packRule(slots: number): number {
  const first = packs()[0]!;
  return Math.round(incomePerHour(first.priceLevel ?? 1) * LADDER.firstMinutes / 60 * LADDER.step ** ((slots - first.slots) / LADDER.packSlots));
}
/** Every priced supply. */
const supplies = () => Object.values(CONTENT.items).flatMap(item => item.kind === "CONSUMABLE" && item.price !== undefined ? [item] : []);
/** How many of a supply an hour of every chance takes: its cooldown's worth, or one kind of food renewed as it lapses. */
const supplyUses = ({ effect }: ConsumableItem) => effect.kind === "FOOD" ? 60 / effect.minutes : 3600 / CONSUMABLE_COOLDOWN_SECONDS[effect.kind];
/** What the supply rule prices one at: its type's share of income at its level (food's split among its kinds) over its uses. */
const supplyRule = (item: ConsumableItem) => Math.max(1, Math.round(
  (item.effect.kind === "FOOD" ? SUPPLY_SHARE.FOOD / FOOD_KINDS.length : SUPPLY_SHARE[item.effect.kind]) * incomePerHour(item.level) / supplyUses(item)));
/**
 * Credits an hour of every supply at every chance at `level`: of each type, and each kind of food, the highest-level
 * one priced at or below it (the mean of several).
 */
function supplyChain(level: number): number {
  const best = new Map<string, ConsumableItem[]>();
  for (const item of supplies()) {
    if (item.level > level) continue;
    const key = item.effect.kind === "FOOD" ? item.effect.food : item.effect.kind, held = best.get(key);
    if (!held || item.level > held[0]!.level) best.set(key, [item]);
    else if (item.level === held[0]!.level) held.push(item);
  }
  return [...best.values()].reduce((total, items) => total + items.reduce((sum, item) => sum + item.price! * supplyUses(item), 0) / items.length, 0);
}

/**
 * The every-quest route's pay beside the training on sale: by the end of each level the route reaches, the credits
 * earned so far and the price of every training tier on sale pitched at or below it.
 */
export function ledger() {
  const pay = walkRoute().earned, sold = shelvedIds();
  const training = Object.values(CONTENT.items).flatMap(item =>
    item.kind === "BLUEPRINT" && sold.has(item.id) && LINE_ROLES[CONTENT.upgrades[item.upgrade]!.kind] === "TRAINING" ? [item] : []);
  const rows: { level: number; credits: number; earned: number; due: number; share: number }[] = [];
  for (let level = 1, earned = 0; pay.slice(level).some(credits => credits > 0); level++) {
    earned += pay[level]!;
    const due = training.reduce((total, item) => total + (item.priceLevel! <= level ? item.price! : 0), 0);
    rows.push({ level, credits: pay[level]!, earned, due, share: due / earned });
  }
  return rows;
}
/** Every priced want: its minutes of income at the level it is pitched, and the grade nearest that (`inside` its band or not). */
function wants() {
  const sold = shelvedIds(), half = Math.log(WANT_BAND) / 2;
  return Object.values(CONTENT.items).flatMap(item => {
    const price = itemPrice(item.id);
    const want = item.kind === "HULL" || item.kind === "ROOM_BLUEPRINT" || item.kind === "DECOR" || item.kind === "MOOD"
      || item.kind === "BLUEPRINT" && sold.has(item.id) && LINE_ROLES[CONTENT.upgrades[item.upgrade]!.kind] === "WANT";
    if (!want || price === null) return [];
    const minutes = 60 * hours(price, priceLevel(item));
    const off = (grade: keyof typeof WANT_GRADES) => Math.abs(Math.log(minutes / WANT_GRADES[grade]));
    const grade = (Object.keys(WANT_GRADES) as (keyof typeof WANT_GRADES)[]).reduce((best, next) => off(next) < off(best) ? next : best);
    return [{ id: item.id, minutes, grade, inside: off(grade) <= half }];
  });
}

/** Rules of thumb a designer may break on purpose: never failures. */
export function warnings(): string[] {
  const out: string[] = [];
  for (const rate of rates()) {
    if (rate.haul !== undefined) {
      const ratio = rate.haul / rate.target!;
      if (Math.abs(ratio - 1) > SOURCE_SPREAD) out.push(`${rate.kind} ${rate.id}: ${cr(rate.haul)} cr a kill at L${rate.level.toFixed(1)}, ${percent(ratio)} from its ${cr(rate.target!)} cr target`);
      continue;
    }
    const target = incomePerHour(rate.level), ratio = rate.rate / target;
    if (Math.abs(ratio - 1) > SOURCE_SPREAD) out.push(`${rate.kind} ${rate.id}: ${Math.round(rate.rate)} cr/h at L${rate.level.toFixed(1)}, ${percent(ratio)} from the curve's ${Math.round(target)}`);
  }
  const shelved = shelvedIds();
  for (const item of Object.values(CONTENT.items)) {
    if (item.kind !== "WEAPON" && item.kind !== "PART" && item.kind !== "MOD") continue;
    if (!shelved.has(item.id) || item.price === undefined) continue;
    const minutes = 60 * hours(item.price, item.level);
    if (minutes < SHELF_GEAR.minutes[0] || minutes > SHELF_GEAR.minutes[1])
      out.push(`${item.id}: ${item.price} cr is ${minutes.toFixed(0)} min at L${item.level}, outside ${SHELF_GEAR.minutes.join("-")} min`);
  }
  for (const item of supplies())
    if (item.price !== supplyRule(item)) out.push(`${item.id}: ${item.price} cr, not the ${supplyRule(item)} its supply rule sets at L${item.level}`);
  for (const { game, credits, finds, target, ratio } of arcadeDays())
    if (Math.abs(ratio - 1) > ARCADE_SPREAD) out.push(`Arcade ${game.id}: an average day pays ${cr(credits + finds)} cr, ${percent(ratio)} from its ${cr(target)} cr target`);
  for (const enemy of Object.values(CONTENT.spaceEnemies)) {
    const fit = incomingFit(enemy), { incoming, target } = fit;
    if (Math.abs(incoming.autos / target.bolts - 1) > INCOMING_SPREAD || Math.abs(incoming.special / target.special - 1) > INCOMING_SPREAD)
      out.push(`${enemy.id}: takes ${percent0(incoming.autos)} in bolts and ${percent0(incoming.special)} a special from its level's ship, not ${percent0(target.bolts)} and ${percent0(target.special)}: dpsShare ${fit.dpsShare.toFixed(3)}, shieldShare ${fit.shieldShare.toFixed(3)} hold them`);
  }
  const rules = blueprintRules();
  for (const item of Object.values(CONTENT.items)) {
    const rule = item.kind === "BLUEPRINT" ? rules.get(item.id) : item.kind === "BAG" && item.price !== undefined ? packRule(item.slots) : undefined;
    if (rule !== undefined && itemPrice(item.id) !== rule)
      out.push(`${item.id}: ${itemPrice(item.id)} cr, not the ${rule} its ${item.kind === "BAG" ? "pack ladder" : "line"} sets`);
  }
  const end = ledger().at(-1);
  if (end) {
    if (end.share < TRAINING.floor)
      out.push(`Training: the tiers on sale cost ${end.due} cr, ${percent0(end.share)} of the ${Math.round(end.earned)} cr the every-quest route earns, under ${percent0(TRAINING.floor)}`);
    const whole = SUPPLY_SHARE.JOLT + SUPPLY_SHARE.TONIC + SUPPLY_SHARE.FOOD, chain = supplyChain(end.level), share = chain / incomePerHour(end.level);
    if (Math.abs(share - whole) > SUPPLY_SPREAD)
      out.push(`Supplies: at L${end.level} every chance costs ${cr(chain)} cr/h, ${percent0(share)} of income, not ${percent0(whole)}; the highest supply priced is L${Math.max(...supplies().map(item => item.level))}`);
  }
  return out;
}

/** Plain text consumed by the review tool's Audits page and the command-line report. */
export function report(): string {
  const income = rates();
  const rows = ledger(), rules = blueprintRules(), sold = shelvedIds(), graded = wants();
  const time = (minutes: number) => minutes >= 60 ? `${(minutes / 60).toFixed(1)} h` : `${minutes.toFixed(0)} min`;
  const priced = (item: Item) => itemPrice(item.id);
  const kinds: readonly Item["kind"][] = ["WEAPON", "PART", "MOD", "CONSUMABLE", "BAG", "HULL", "BLUEPRINT", "ROOM_BLUEPRINT", "DECOR", "MOOD"];
  const prices = kinds.flatMap(kind => Object.values(CONTENT.items).filter(item => item.kind === kind && priced(item) !== null).map(item => {
    const price = priced(item)!, level = priceLevel(item), sale = sellPrice(item.id);
    const time = hours(price, level);
    return `${item.id}: ${price} cr = ${time >= 1 ? `${time.toFixed(2)} h` : `${(60 * time).toFixed(1)} min`} at L${level}${sale === null ? "" : `; sells ${sale}`}`;
  }));
  const drops = Object.values(CONTENT.enemies).map(enemy => {
    const loot = groundLoot(enemy);
    return `${enemy.id}: scrap ${cr(100 * count(loot, id => category(id, "SCRAP")))}, gear/mod ${cr(100 * count(loot, isGear))}, ` +
      `curios ${cr(100 * count(loot, id => category(id, "CURIO")))}, ` +
      `packs ${cr(100 * count(loot, id => CONTENT.items[id]!.kind === "BAG"))}, sale ${cr(100 * saleValue(loot))} cr`;
  });
  const earlyItems = Object.values(CONTENT.items).filter(item => (item.kind === "WEAPON" || item.kind === "PART" || item.kind === "MOD") && item.level <= 6);
  const authoring = earlyItems.map(item => {
    if (item.kind !== "WEAPON" && item.kind !== "PART" && item.kind !== "MOD") throw new Error("not gear");
    const ratings = Object.entries(item.stats).map(([stat, value]) => `${stat} ${value}`).join(", ") || "none";
    const budget = ` | value ${(valueBudget(item) * (item.kind === "WEAPON" ? GEAR_BUDGET.weapon : 1)).toFixed(1)}→${statValue(item.stats).toFixed(1)}${item.kind === "WEAPON" ? ` + kit Power ${item.kitPower}` : ""}`;
    return `${item.id} L${item.level} (budget L${budgetLevel(item)})${budget}: ${ratings}${item.maker ? ` (${CONTENT.makers[item.maker]!.name})` : ""} | sells ${sellPrice(item.id)}${item.price === undefined ? "" : ` | shop ${item.price}`}`;
  });
  const noted = warnings();
  return [
    "Economy designer report", "",
    `Income curve (rules.ts INCOME): ${INCOME.level1} cr/h at level 1, compounding +${INCOME.growth * 100}% each level.`,
    `An ordinary kill takes ${cr(INCOME.level1 / INCOME.killsPerHour)} cr at level 1 at ${INCOME.killsPerHour} kills/h, mostly as scrap and curios; a quest pays about 1.5. Gear costs ${INCOME.shelfMinutes} min of income at its budget level; every good but salvage sells for ${INCOME.resale} of its shelf price.`,
    ...Array.from({ length: PROGRESSION.levelCap }, (_, i) => i + 1).map(level =>
      `L${String(level).padStart(2)}  ${String(Math.round(incomePerHour(level))).padStart(5)} cr/h  x${(incomePerHour(level) / INCOME.level1).toFixed(2)}  kill ${cr(incomePerHour(level) / INCOME.killsPerHour)}  Common find ${cr(INCOME.resale * gearShelfPrice(level))}`),
    "", `Livelihoods against the curve (warn past ±${SOURCE_SPREAD * 100}%)`,
    "Assumptions: sell every tradeable drop, equip none. Ground: a solo captain, an ordinary enemy at its mean spawn level,",
    `${INCOME.killsPerHour} kills/h (15 s fight + 5 s rest + 10 s walk/loot), no quest or chest income; a party shares each kill's one roll.`,
    `Mining: owner-level guns, Mining, Speed and Scoop expected at the field's level; each rock ${ROCK_HANDLING_SECONDS} s of handling, then flown from the last rock's fragments into firing range (at most ${ROCK_STANDOFF} m off) and on until its fragments are within scoop reach; dock travel amortized per ${MINING_FREE_SLOTS} filled inventory slots;`,
    `no packs, ${KEPT_SLOTS} built-in slots reserved for supplies, quest items and finds; ore and salvage top up their stacks; each field is bounded by its solo respawns; landmark caches stay supplemental.`,
    `Kills (owner): every kill is valued by itself, its expected haul (table sale value, in space plus independent blueprint EV; a Prime's trophy aside) against its level's ordinary kill times its rank's pay (${Object.entries(RANKS).map(([rank, { pay }]) => `${rank} ${pay}`).join(", ")}), never by how often its camp lets a captain kill. For information, each space enemy's real controller is flown against the captain's ship on the flight model (tools/sim/space-flight.ts), at the fit expected at its level, with its solo cycle at its quickest site (fight, travel to the next kill and dock travel amortized over ${MINING_FREE_SLOTS} full inventory slots). Race: its lap at its level's expected flight + ${REARM_SECONDS} s return/rearm at stock pace, shortened by Speed; no medals.`,
    `Space home trips: nearest dock and its region's arrival, at the speed and Warp expected at the work's level; deterministic collision-clear farming position, nosed at the point; manual flight to dock range. Before/after hold ${DOCK_OUTBOUND_SECONDS} s outbound/handling fixed and compare all-flight home against charge + real warpRide profile + manual docking leg.`,
    ...income.filter(rate => rate.home).map(rate => `Home ${rate.kind} ${rate.id} return comparison: ${homeComparison(rate.home!)}; income before ${Math.round(rate.beforeRate!)} → after ${Math.round(rate.rate)} cr/h`),
    `A Prime's and a boss's kill lead with a bonus roll for each looter (RANKS bonus), set aside from their pay like a trophy.`,
    "Only ship-combat estimates include blueprint loot. Mining pays physical salvage, racing flat credits and XP.",
    ...income.filter(rate => rate.haul === undefined).map(rate => `${rate.kind} ${rate.id}: L${rate.level.toFixed(1)} ${Math.round(rate.rate)} cr/h vs ${Math.round(incomePerHour(rate.level))} (${percent(rate.rate / incomePerHour(rate.level))})`),
    ...income.filter(rate => rate.haul !== undefined).map(rate => `${rate.kind} ${rate.id} (${(CONTENT.enemies[rate.id] ?? CONTENT.spaceEnemies[rate.id])!.rank}): L${rate.level.toFixed(1)} ${cr(rate.haul!)} cr a kill vs ${cr(rate.target!)} target (${percent(rate.haul! / rate.target!)})${rate.trophy ? ` + ${cr(rate.trophy)} cr trophy` : ""}${rate.bonus ? ` + ${cr(rate.bonus)} cr bonus roll` : ""}${rate.combatSeconds === undefined ? "" : `; ${rate.combatSeconds.toFixed(2)} s fight, ${rate.fit}; ${rate.availability}`}`),
    "", "Space fights: the Shields taken over a kill from the ship a captain of the enemy's level is expected to fly, every hit through its ARMOR (the captain flying at speed against the enemy's real flight; no special dodged), against each enemy's target, and the shares that hold it",
    ...Object.values(CONTENT.spaceEnemies).map(enemy => {
      const fit = incomingFit(enemy), incoming = fit.incoming;
      return `Incoming ${enemy.id}: L${enemy.level} ${enemy.speed} m/s, ${incoming.seconds.toFixed(1)} s kill, ${incoming.bolts.toFixed(1)} bolts ${percent0(incoming.autos)} (target ${percent0(fit.target.bolts)}), ` +
        `${incoming.warnings.toFixed(1)} specials of ${percent0(incoming.special)} (target ${percent0(fit.target.special)}), armor ${incoming.defense.armor.toFixed(1)}; dpsShare ${fit.dpsShare.toFixed(3)}, shieldShare ${fit.shieldShare.toFixed(3)} hold them`;
    }),
    "", `Opportunistic cabin arcade (a daily bonus, never a livelihood): ${ARCADE.triesPerDay} tries a game a UTC day, every prize at the game's own level, whatever the captain's.`,
    `An average day's credits and keepsakes at resale target ${ARCADE.bonus}× the game's play length in income at its level (warn past ±${ARCADE_SPREAD * 100}%).`,
    ...arcadeDays().map(({ game, credits, finds, target, ratio }) => `Arcade ${game.id}: L${game.level}, ${game.minutes} min a day; expected ${cr(credits)} cr + ${cr(finds)} cr keepsakes = ${cr(credits + finds)} cr vs ${cr(target)} target (${percent(ratio)})`),
    "", "Play-time prices: supplies are upkeep, fighting tiers training, flying tiers the mount, mining and scoop tiers tools; hulls, cabin tiers, rooms, decor and moods are wants.",
    `Ledger: the every-quest route's pay by the end of each level (hand-ins, each kill at its rank's pay and race purses; no ore, grinding or outgrown gear sold) beside the training on sale by then. By the route's end the training costs at least ${percent0(TRAINING.floor)} of the pay (owner).`,
    ...rows.map(row => `L${row.level}: earns ${Math.round(row.credits)} cr, ${Math.round(row.earned)} so far; training on sale by then ${row.due} cr, ${percent0(row.share)} of it`),
    `Supplies at every chance (a Jolt and a Tonic whenever ready, every kind of food running): each is priced to its type's share of income at its own level (${Object.entries(SUPPLY_SHARE).map(([kind, share]) => `${kind} ${percent0(share)}`).join(", ")}).`,
    ...rows.map(({ level }) => `L${level}: ${cr(supplyChain(level))} cr/h, ${percent0(supplyChain(level) / incomePerHour(level))} of income`),
    `Upgrade lines: a training tier on sale costs ${TRAINING.tier} of its level's ordinary pay; a flying tier and a find their whole worth; a tool's first step ${LADDER.firstMinutes} min of income, each step on sale ×${LADDER.step} and the last a shop will ever sell ×${LADDER.last}. Each line's tiers on sale, then its finds (the rule's price where the authored one differs).`,
    ...UPGRADE_KINDS.map(kind => {
      const line = Object.values(CONTENT.items).flatMap(item => item.kind === "BLUEPRINT" && CONTENT.upgrades[item.upgrade]!.kind === kind ? [item] : [])
        .sort((a, b) => CONTENT.upgrades[a.upgrade]!.tier - CONTENT.upgrades[b.upgrade]!.tier);
      const show = (item: (typeof line)[number]) => `${item.upgrade} ${item.price}${rules.has(item.id) && rules.get(item.id) !== item.price ? ` (rule ${rules.get(item.id)})` : ""}`;
      return `${kind} (${LINE_ROLES[kind].toLowerCase()}): ${line.filter(item => sold.has(item.id)).map(show).join(" → ") || "none on sale"}; found ${line.filter(item => !sold.has(item.id)).map(show).join(", ") || "none"}`;
    }),
    `Packs (first step ${LADDER.firstMinutes} min of income, each ${LADDER.packSlots} more slots ×${LADDER.step}): ${packs().map(pack => `${pack.slots} slots ${pack.price}${pack.price !== packRule(pack.slots) ? ` (rule ${packRule(pack.slots)})` : ""}`).join(" → ")}`,
    `Wants by grade: minutes of income at the level each is pitched, nearest grade; a band is ×${WANT_BAND} from bottom to top, and one outside every band is only marked.`,
    ...(Object.keys(WANT_GRADES) as (keyof typeof WANT_GRADES)[]).map(grade => {
      const edge = Math.sqrt(WANT_BAND), centre = WANT_GRADES[grade];
      return `${grade} (${time(centre / edge)} to ${time(centre * edge)}): ${graded.filter(want => want.grade === grade).sort((a, b) => a.minutes - b.minutes)
        .map(want => `${want.id} ${time(want.minutes)}${want.inside ? "" : " (outside)"}`).join(", ") || "none"}`;
    }),
    "", "Expected acquisition: a captain of a level has learned every upgrade tier priced at or below it, finds included; each kind flies its highest.",
    ...Array.from({ length: PROGRESSION.levelCap }, (_, i) => i + 1).map(level => {
      const learned = expectedUpgrades(level);
      return `L${String(level).padStart(2)}: ${UPGRADE_KINDS.flatMap(kind => {
        const top = learned.filter(upgrade => upgrade.kind === kind).at(-1);
        return top ? [`${kind} ${top.gain ?? top.amount ?? top.armor ?? top.capacity}`] : [];
      }).join(", ") || "stock"}`;
    }),
    "", "Over-level arbitrage (fails past the curve, or past its own excess at its level): each mining field and race flown by an owner of its level in a ship fitted for each higher level, against the curve at that level; its worst level. Space fights are paid at the flat kill pace, which no fit changes.",
    ...overLevel().sort((a, b) => b.worst.ratio / b.limit - a.worst.ratio / a.limit).map(row =>
      `${row.kind} ${row.id} L${row.level.toFixed(1)}: worst fitted for L${row.worst.at}, ${Math.round(row.worst.rate)} cr/h = ${(row.worst.ratio * 100).toFixed(1)}% of ${Math.round(incomePerHour(row.worst.at))} (allowed ${(row.limit * 100).toFixed(1)}%)`),
    "", "Prices in hours of income at the level each sells (gear: its item level; packs, hulls and blueprints: their price level; others the zone first selling them)",
    ...prices,
    "", `Design warnings (informational, never failures)${noted.length ? "" : ": none"}`, ...noted.map(line => `WARN ${line}`),
    "", "Early item authoring, levels 1-6: value budget → authored (stat points at their exchange rates); credits follow the curve",
    `Budget level: item level; ${Object.entries(RARITY_LEVELS).map(([rarity, levels]) => `${rarity.toLowerCase()} +${levels}`).join(", ")} (rarity counts as levels). Per budget level: value ${GEAR_BUDGET.value} (a weapon's secondaries ${GEAR_BUDGET.weapon}×, its kit Power outside it), spent at ${GEAR_STATS.map(stat => `${STAT_RATES[stat]} ${stat}`).join(", ")} a point of value; no tax for an ability change or set passive.`,
    "Authored intent: an item's stats come from what it is; makers' leans (content/makers.ts) are flavour, and a generalist's even split is fine.",
    ...authoring, "", "Expected drops per 100 kills (not guarantees)", ...drops,
    "", `One captain inventory: ${BACKPACK_SLOTS} built-in slots + ${BAG_SLOTS} equipped packs; no hull storage.`,
    "Quest items use grid slots and stay safe on death. Gear uses one slot per item.",
    ...Object.values(CONTENT.items).filter(item => item.kind === "BAG").map(item => {
      if (item.kind !== "BAG") throw new Error("not a pack");
      const quests = CONTENT.questList.filter(quest => quest.rewards.items?.some(reward => reward.item === item.id)).map(quest => quest.id);
      const shops = Object.values(CONTENT.vendors).filter(vendor => vendor.stock.includes(item.id)).map(vendor => vendor.id);
      const drops = Object.values(CONTENT.enemies).filter(enemy => (groundLoot(enemy)[item.id] ?? 0) > 0)
        .map(enemy => `${enemy.id} ${cr(100 * groundLoot(enemy)[item.id]!)}%`);
      const available = quests.length + shops.length + drops.length > 0;
      return `${item.id}: +${item.slots} slots, ${item.price ?? "no"} cr price; reward ${quests.join(", ") || "none"}; shops ${shops.join(", ") || "none"}; drops ${drops.join(", ") || "none"}${available ? "" : "; later content, not currently obtainable"}`;
    }),
    `Stacks a slot holds (shared/inventory.ts STACKS): ${Object.entries(STACKS).map(([kind, n]) => `${kind.toLowerCase()} ${n}`).join(", ")}; everything else 1.`,
    "", `Minutes until the bags are full (bag tension sends captains to a vendor), ${KEPT_SLOTS} slots kept`,
    `for supplies, quest items and finds; ground at ${INCOME.killsPerHour} kills/h, mining as its livelihood above without dock trips;`,
    `bags of ${bagSizes().join(" / ")} slots (built-in, each pack alone, ${BAG_SLOTS} of the largest)`,
    ...fillRates().map(({ id, perMinute }) => `${id}: ${bagSizes().map(size => {
      const minutes = minutesToFull(perMinute, size - KEPT_SLOTS);
      return minutes === null ? "10 h+" : minutes.toFixed(1);
    }).join(" / ")} min`),
    "", "Treasure chests: shared finds, one roll per spawn taken first come first served by everyone who opens it; emptied, each",
    "respawns after its own time (about 15 min) at another of its spots. Minutes are of income at the zone's middle level;",
    "per-hour figures are the most a zone instance's chests give everyone in it together, not one captain's income.",
    ...Object.values(CONTENT.zones).filter(zone => zone.chests.length).flatMap(zone => {
      const worthOf = zone.chests.map(chest => ({ chest, loot: expectedLoot(chest.loot, chest.level) }));
      const hourly = (seconds: number, value: number) => value * 3600 / seconds;
      return [
        ...worthOf.map(({ chest, loot }) => `${zone.id} ${chest.id} (${chest.loot}): ${chest.spots.length} spots, respawn ${cr(chest.respawn / 60)} min; `
          + `${cr(count(loot, id => category(id, "SCRAP")))} scrap, ${cr(saleValue(loot))} cr sale value per spawn `
          + `(${cr(60 * hours(saleValue(loot), zoneLevel(zone.id)))} min), at most ${cr(hourly(chest.respawn, saleValue(loot)))} cr/hour shared`),
        `${zone.id}: ${zone.chests.length} chests, ${cr(worthOf.reduce((total, { loot }) => total + saleValue(loot), 0))} cr sale value per round, `
          + `at most ${cr(worthOf.reduce((total, { chest, loot }) => total + hourly(chest.respawn, saleValue(loot)), 0))} cr/hour shared`,
      ];
    }),
    "", "Mining sizes: place-level health budgets, stationary sustained gunfire (decorative radius is not a reward input)",
    ...Object.entries(ROCK_SIZES).map(([size, rock]) =>
      `${size}: ${rock.breakSeconds} s target with the owner-level guns and Mining expected at the rock's level, ${rock.fragments} ore fragments`),
    "Break seconds: rock level | size | at-level pilot / pilot 3 levels below / pilot 3 levels above; each pilot flies the guns and Mining expected at its level.",
    ...[4, 8, 12, 17].flatMap(level => (Object.keys(ROCK_SIZES) as RockSize[]).map(size => {
      const seconds = (pilot: number) => {
        const guns = miningGuns(Math.max(1, pilot));
        return (rockHealth(size, level) / (guns.damage / guns.interval)).toFixed(2);
      };
      return `L${level} ${size}: ${seconds(level)} / ${seconds(level - 3)} / ${seconds(level + 3)} s`;
    })),
    ...income.filter(rate => rate.kind === "Mine").map(rate =>
      `${rate.id}: ${fragmentXp(Math.round(rate.level))} XP per collected fragment, ${Math.round(rate.xpPerHour!)} XP/h mined straight: handling and solo availability, no trips home`),
    ...Object.entries(MINING_CACHES).map(([id, cache]) =>
      `${id} cache: ${cache.health} health`),
    "", `Ship kills: authored loot sale value (no bonus credits), plus an independent blueprint find, against an ordinary kill at its level (income / ${INCOME.killsPerHour})`,
    ...income.filter(rate => rate.combatSeconds !== undefined).map(rate =>
      `${rate.id}: L${rate.level} ${CONTENT.spaceEnemies[rate.id]!.xp} XP, ${cr(rate.lootCredits!)} expected table sale credits + ${cr(rate.blueprintCredits!)} independent blueprint EV (${cr(100 * CONTENT.spaceEnemies[rate.id]!.blueprintChance)}% per kill); ${cr(rate.lootCredits! + rate.blueprintCredits!)} total expected haul = ${((rate.lootCredits! + rate.blueprintCredits!) / ordinaryKill(rate.level)).toFixed(2)} ordinary kills`),
    "", "Race purses (the income curve at its level over a practice lap and the return) and first-medal milestones (gold/silver/bronze, each paid once), medal times at its level's expected flight",
    ...[...SOL_RACES.values()].map(race => `${race.id}: L${race.level} ${race.expectedSeconds} s practice lap, medals ${race.medals.gold} / ${race.medals.silver} / ${race.medals.bronze} s; purse ${race.credits} cr and ${race.xp} XP, milestones ${
      (["gold", "silver", "bronze"] as const).map(medal => `${race.bonuses[medal].credits} cr + ${race.bonuses[medal].xp} XP`).join(" / ")}`),
    "", "All item values (sale / shop price; shelves still control availability)",
    ...Object.values(CONTENT.items).map(item => `${item.id}: ${sellPrice(item.id) ?? "not saleable"} / ${priced(item) ?? "not sold"} cr`),
  ].join("\n");
}

if (import.meta.main) {
  console.log(report());
  const failed = failures();
  for (const message of failed) console.error(`FAIL ${message}`);
  if (failed.length) process.exit(1);
  console.log("\neconomy: no data/arbitrage bugs");
}
