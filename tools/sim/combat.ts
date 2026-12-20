// Informational combat measurements: real in-process shards, a seeded clock, and an immortal range target.
import { CONTENT, LEVEL_MAX, type Enemy, type Item, type WeaponItem } from "../../src/shared/content";
import { channelOf } from "../../src/shared/combat/effects";
import { statusEntry } from "../../src/shared/combat/statuses";
import { abilityStart, activeStatus, costAmount, effectOf, hasEffect, hastedMs, chargeSkipFor, kitUses, lacking, regenRate, resourceAt, resourceDef, resourceScale, spentFor, statusOf, type KitAbility } from "../../src/shared/abilities";
import { budgetLevel, RARITY_LEVELS } from "../../src/shared/gear";
import {
  attackGround, autoIntervalSeconds, characterStats, clearDistance, enemyStats, FISTS_KIT, healAmount, kitTargetSeconds, ordinaryShieldsBaseline, referenceGear,
  telegraphWaitMs, TELEGRAPH_RHYTHM, windupSeconds,
} from "../../src/shared/rules";
import { ttkTargetSeconds } from "../../src/shared/power";
import { RANKS } from "../../src/shared/ranks";
import { RUN_SPEED } from "../../src/shared/ground";
import { FLIGHT } from "../../src/shared/shots";
import { quatYaw, TICK_MS, yawQuat } from "../../src/shared/protocol/entities";
import { WORLD_ID } from "../../src/shared/world";
import type { ZonePlayer, ZoneShard } from "../../src/server/zone/shard";
import { settle } from "../../src/server/zone/combat";
import { startGame } from "../../tests/harness/game";
import { standAt } from "../../tests/harness/zone";
// Weapon-balance sanity baselines, not a model of real play: a 10 s burst and one ordinary 30 s pull from the opening
// (resources full), each weapon held near its target, and an eight-minute raid-length fight, where some weapon of each
// type must land near its target. The 30 s pull is the default sample, the fight kit Power is fitted to; the four-minute
// one is the stat-value report's length.
export const BURST_FIGHT_SECONDS = 10;
export const SHORT_FIGHT_SECONDS = 30;
export const LONG_FIGHT_SECONDS = 240;
export const RAID_FIGHT_SECONDS = 480;
/** Gear up to this level is measured: the built zones' levels and the weapons authored ahead for the Moon's shelves. */
export const MEASURED_LEVEL_MAX = 8;
/** Milliseconds a captain takes to answer a telegraph they see begin. */
const DODGE_REACTION_MS = 300;

export interface CombatReportOptions {
  weaponId?: string | null;
  level?: number;
  equipment?: readonly string[];
  target?: { enemyId: string; level: number };
  /** Wear the reference gear at the captain's level (rules.ts referenceGear), as tuning does; false: the weapon alone. */
  reference?: boolean;
  /** Measure the weapon without its stats: its kit and kit Power alone, as its kill-time budget is (the reference gear stands in for them). */
  bare?: boolean;
  /** No telegraphs to dodge: the captain never moves, as the kit's ceiling. */
  still?: boolean;
  /** Also play kills in a row (`CHAIN_KILLS`, or this many) with no breather and no restores, beside the pull: `chain` on each row. */
  chain?: boolean | number;
  durationSeconds?: number;
  runs?: number;
  seed?: number;
}
/** `casts`: presses of each ability; `idleShare`: the share of ticks the captain was free yet pressed nothing (held back for a resource or a cooldown); `left`: Focus and Energy at the end. */
export interface CombatRun { fightDps: number; openingDamage: number; sampleSeconds: number; spent?: number; casts?: Record<string, number>; idleShare?: number; left?: Record<string, number> }
export interface CombatTarget {
  enemyId: string; enemy: string; level: number; rank: string; shields: number; ttkSeconds: number; targetSeconds: number;
}
/**
 * A kit at its budget level (item level + its rarity's levels; Fists at the row's level) on that level's reference gear,
 * without its own stats, against that level's ordinary baseline. Past the level cap no captain stands at the
 * budget level: it is measured at the cap (`captainLevel`), its kit Power counting for what it is there.
 */
export interface CombatBudget {
  level: number; captainLevel: number; power: number; fightDps: number; shields: number; ttkSeconds: number; targetSeconds: number;
}
export interface CombatRow {
  weaponId: string | null; weapon: string; level: number; power: number;
  fightDps: number; openingDamage: number; burstShare: number; sampleSeconds: number;
  targetSeconds: number; runs: CombatRun[]; targets: CombatTarget[]; budget: CombatBudget | null; healing: CombatHealing | null; chain: CombatChain | null;
}
/**
 * The kit played at its best through `kills` ordinary kills at its level with no breather and no restores (Upkeep,
 * Power Share and the like), against its own pull: `ratio` is chain damage per second over pull damage per second. A healing
 * kit's healing is held to half of `CHAIN_KILLS` (`healing`): its rate through `healing.kills` against the same kit with all the
 * Energy it can spend (`ratio`), and through all of them (`lastingRatio`), which it must no longer hold. A healer's weapon only:
 * an off-role heal is held to half throughput and has no sustain clock of its own.
 */
export interface CombatChain {
  kills: number; seconds: number; fightDps: number; ratio: number;
  healing: { kills: number; seconds: number; ratio: number; lastingKills: number; lastingSeconds: number; lastingRatio: number } | null;
  /** Presses of each ability a run, the share of ticks held back, and the Energy left at the end: what the play was, on average. */
  casts: Record<string, number>; idleShare: number; energyLeft: number;
}

export const CHAIN_KILLS = 6;

export const HEALING_RATE = 2;

export const OFF_ROLE_HEAL = { min: 0.4, max: 0.7 };
/**
 * A healing kit's healing per second on one party member, in a fight like its damage fight (`fightHps`, and in the first
 * six seconds); `budget`: on its budget as its kill time is, the seconds it takes to heal the baseline's Shields.
 */
export interface CombatHealing {
  fightHps: number; openingHealing: number; healer: boolean;
  budget: { level: number; captainLevel: number; fightHps: number; shields: number; seconds: number; targetSeconds: number } | null;
}
/** What each enemy row deals: its auto's steady pressure and every telegraph's hit if each one lands on its own cadence. */
export interface CombatIncoming {
  enemyId: string; enemy: string; level: number; rank: string;
  auto: number; autoPerSecond: number; moves: { verb: string; damage: number }[];
}
export interface CombatReport {
  rule: string; method: string; durationSeconds: number; runs: number; seed: number; rows: CombatRow[]; incoming: CombatIncoming[];
}
/** Authored incoming damage per enemy level: the auto's per-second figure assumes every swing lands; telegraphs follow the shared rhythm. */
export function combatIncoming(): CombatIncoming[] {
  return Object.values(CONTENT.enemies).flatMap(enemy => enemy.stats.map(row => ({
    enemyId: enemy.id, enemy: enemy.name, level: row.level, rank: enemy.rank,
    auto: row.damage.auto, autoPerSecond: row.damage.auto / autoIntervalSeconds(enemy),
    moves: enemy.attacks.map(attack => ({ verb: attack.verb, damage: row.damage.attack })),
  })));
}
function randomFrom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = Math.imul(state ^ state >>> 15, state | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

/** What one cast of `ability` deals at `surge`, by its direct hit, burn and Overclock's added autos (not utility). */
function castDamage(ability: KitAbility, kit: NonNullable<ZonePlayer["kit"]>, surge: number): number {
  const hit = effectOf(ability, "DAMAGE"), burn = effectOf(ability, "DOT"), status = statusOf(ability);
  let damage = hit?.tiers?.[surge - 1] ?? hit?.coefficient ?? 0;
  const beam = effectOf(ability, "BEAM");
  if (beam) damage += beam.coefficient * beam.durationMs / 1000;
  if (burn) damage += burn.tiers?.totals[surge - 1] ?? burn.coefficient * burn.ticks;
  const entry = status && statusEntry(status.id);
  if (status && entry?.haste) {
    const auto = kit.auto;
    damage += auto ? (effectOf(auto, "DAMAGE")?.coefficient ?? 0) * entry.haste(status as never) * (entry.lasts?.(status as never, surge) ?? 0) / auto.intervalMs! : 0;
  }
  return damage;
}
/**
 * What one cast of `ability` heals the one friend it aims at, in hits as `castDamage` counts them: a heal, a heal over
 * time's every tick, a Barrier's whole soak, and a refill as `refill` hits (the friend's whole bar). A chain's further
 * jumps stay unvalued, as a hit's chain and splash do.
 */
function castHeal(ability: KitAbility, refill: number): number {
  const heal = effectOf(ability, "HEAL_OTHER"), hot = effectOf(ability, "HOT"), barrier = effectOf(ability, "ABSORB");
  return (heal?.coefficient ?? 0) + (hot ? hot.coefficient * hot.ticks : 0) + (barrier?.coefficient ?? 0) + (hasEffect(ability, "REFILL") ? refill : 0);
}
/** Whether abilities heal a friend: a heal, a heal over time, a Barrier or a refill. */
const heals = (abilities: readonly { effects: readonly { kind: string }[] }[]) =>
  abilities.some(ability => ability.effects.some(({ kind }) => kind === "HEAL_OTHER" || kind === "HOT" || kind === "ABSORB" || kind === "REFILL"));
/** Whether abilities heal a friend outright: a heal, a Barrier or a refill. A heal over time alone is judged per cast (`overTimeRates`): one patient takes one at a time. */
const healsDirectly = (abilities: readonly { cooldown?: number; effects: readonly { kind: string }[] }[]) =>
  abilities.some(ability => !ability.cooldown && ability.effects.some(({ kind }) => kind === "HEAL_OTHER" || kind === "ABSORB" || kind === "REFILL"));
/**
 * What the rotation aims at and values: in a damage fight the enemy, each cast by what it deals and its burns (DOT) on
 * it; in a healing fight the patient, each cast by what it heals them and its heals over time (HOT) on them.
 */
interface Aim {
  targetId: string;
  statuses(): readonly { id: string; abilityId?: string; startAt: number; endsAt: number }[];
  over: "DOT" | "HOT";
  worth(ability: KitAbility, surge: number): number;
  /** Whether the captain may channel a restore (Upkeep): the chain test and the ability probes play without one. */
  restores: boolean;
}
/** How long a cast holds its caster (unhasted ms): its charge, or the whole of a beam it channels. */
const holdsMs = (ability: KitAbility) => Math.max(ability.chargeMs, effectOf(ability, "BEAM") ? channelOf(ability)!.ms : 0);

/**
 * Rotation decisions only; damage, healing, costs, charges, cooldowns, statuses and ticks all remain server authority.
 * An Energy kit plays as a player would who can see the fight's end (`endsAt`): its filler (the cast worth most per
 * Energy) runs the whole fight, and a costlier cast spends only Energy the filler won't need before the end, counting
 * the restores still to come, so a dry reserve is never spent on a spender at the filler's expense. A restore is
 * channelled when the Energy it brings, spent before the end, is worth more than the filler over the channel. Without
 * `endsAt` the fight is short enough that the reserve outlasts it.
 */
function nextAbility(player: ZonePlayer, aim: Aim, now: number, endsAt?: number, stillUntil = Infinity): KitAbility | undefined {
  const kit = player.kit!, combat = player.combat;
  if (combat.cast || combat.queued || combat.cycle.endsAt > now) return;
  const energy = player.resources.ENERGY!, surge = combat.meters.SURGE?.value ?? 0, regen = regenRate(resourceDef("ENERGY"), true, false, player.stats.level) * resourceScale("ENERGY", player.stats.mod).regen;
  // Costs as this captain pays them: at their level, under any Overdrive.
  const energyCost = (ability: KitAbility) => costAmount(ability, "ENERGY", combat, now);
  const seconds = (ability: KitAbility) => Math.max(kit.cycleMs, hastedMs(holdsMs(ability), combat.haste)) / 1000;
  const spenders = kitUses(kit, "ENERGY") ? kit.abilities.filter(ability => energyCost(ability) > 0 && aim.worth(ability, surge) > 0) : [];
  // The filler runs the whole fight, so it is a cast that can be pressed again at once: never an effect that lasts (a burn or a heal over time).
  const filler = [...spenders].filter(ability => !effectOf(ability, aim.over)).sort((a, b) => aim.worth(b, surge) / energyCost(b) - aim.worth(a, surge) / energyCost(a))[0];
  const spender = [...spenders].sort((a, b) => aim.worth(b, surge) / seconds(b) - aim.worth(a, surge) / seconds(a))[0];
  const remaining = endsAt === undefined ? 0 : (endsAt - now) / 1000, held = resourceAt(energy, now);
  // The kit's restore and the Energy its casts still to come bring before the end, each once its cooldown is up.
  // A restore is a channel that restores Energy (a beam restores nothing).
  const restore = aim.restores ? kit.abilities.find(ability => channelOf(ability)?.share) : undefined, restoring = restore && channelOf(restore);
  const restoreAmount = restoring ? restoring.share! * energy.max : 0;
  const restoreReady = restore ? Math.max(now, combat.cooldowns[restore.id]?.endsAt ?? 0) : Infinity;
  const restoresAhead = restore && endsAt !== undefined && restoreReady + restoring!.ms <= endsAt
    ? Math.floor((endsAt - restoring!.ms - restoreReady) / Math.max(1, restore.cooldownMs)) + 1 : 0;
  // Energy left over at the end if the filler ran from now on, after combat regeneration and those restores: what a spender may use.
  const surplus = endsAt === undefined || !filler ? Infinity
    : held + (regen - energyCost(filler) / seconds(filler)) * remaining + restoresAhead * restoreAmount;
  /**
   * What `amount` more Energy is worth before the end, from `left` over at the end without it: first the filler casts it
   * would otherwise wait for, then the spender's edge over the filler.
   */
  const energyWorth = (amount: number, left: number) => {
    if (!filler || !spender || endsAt === undefined) return 0;
    const fillerEach = aim.worth(filler, surge) / energyCost(filler);
    const fillerRate = energyCost(filler) / seconds(filler), spenderRate = energyCost(spender) / seconds(spender);
    const edge = spenderRate > fillerRate ? (aim.worth(spender, surge) / seconds(spender) - aim.worth(filler, surge) / seconds(filler)) / (spenderRate - fillerRate) : 0;
    // What the rest of the fight can spend beyond the plan: the filler's shortfall, then the spender's extra over it.
    const usable = Math.min(amount, Math.max(0, remaining * (spenderRate - fillerRate) - left));
    const short = Math.min(usable, Math.max(0, -left));
    return short * fillerEach + (usable - short) * edge;
  };
  let best: KitAbility | undefined, bestWorth = 0;
  for (const ability of kit.abilities) {
    const { costs } = ability;
    const burn = effectOf(ability, aim.over), status = statusOf(ability), channel = channelOf(ability);
    if (ability.kind === "AUTO" || hasEffect(ability, "INTERRUPT") || (combat.cooldowns[ability.id]?.endsAt ?? 0) > now ||
      lacking(ability, resource => resourceAt(player.resources[resource]!, now), combat, now, 1e-9) ||
      costs.some(cost => cost.amount === undefined && surge < resourceDef(cost.resource).max)) continue;
    // A captain who has seen a telegraph begins nothing that would still be charging or channelling once they must run.
    const start = abilityStart(kit.cycleMs, ability, combat, now);
    if ((start.charge > 0 || start.channelMs !== null) && start.endAt > stillUntil) continue;
    if (burn && aim.statuses().some(entry => entry.id === aim.over && entry.abilityId === ability.id && entry.endsAt > now)) continue;
    // A Barrier the friend is still locked out of would land nothing.
    if (spentFor(ability, aim.statuses(), now)) continue;
    // A restore, once the bar has room for all of it, when its Energy out-deals the filler over the channel.
    if (channel?.share && !aim.restores) continue;
    if (channel?.share && filler) {
      // Counted in the plan as cast now, so it is judged on the plan without it.
      const amount = restoreAmount, without = surplus - amount;
      if (energy.max - held >= amount && energyWorth(amount, without) > channel.ms / 1000 * aim.worth(filler, surge) / seconds(filler)) return ability;
      continue;
    }
    // A buff the kit keeps up: cast once it is down (and the Energy for it is held), never while it is up.
    const buff = status && statusEntry(status.id)?.buff;
    if (status && buff) {
      if (activeStatus(combat, status.id, now)) continue;
      if (buff.energy !== undefined && resourceAt(energy, now) >= buff.energy) return ability;
    }
    if (ability !== filler && energyCost(ability) > surplus) continue;
    // Damage and burns are valued (heals in a healing fight); utility, control, splash and chain stay unvalued.
    let worth = aim.worth(ability, surge);
    if (kitUses(kit, "ENERGY")) worth /= Math.max(kit.cycleMs, chargeSkipFor(combat, ability.id, now) !== undefined ? 0 : holdsMs(ability));
    if (worth > bestWorth) { best = ability; bestWorth = worth; }
  }
  // A burn about to lapse is waited for rather than covered by a cast that outlasts it, when the burn's uptime that
  // saves deals more than the wait idles; the press then begins as the burn ends (pressedAt).
  const occupied = (ability: KitAbility) => Math.max(hastedMs(kit.cycleMs, combat.haste), hastedMs(holdsMs(ability), combat.haste));
  if (best) for (const ability of kit.abilities) {
    const lapses = effectOf(ability, aim.over) && aim.statuses().find(entry => entry.id === aim.over && entry.abilityId === ability.id && entry.endsAt > now);
    if (!lapses || (combat.cooldowns[ability.id]?.endsAt ?? 0) > lapses.endsAt) continue;
    const wait = lapses.endsAt - now, covered = occupied(best) - wait;
    if (covered > 0 && aim.worth(ability, surge) / (lapses.endsAt - lapses.startAt) * covered > aim.worth(best, surge) / occupied(best) * wait) return;
  }
  return best;
}

/**
 * When a captain holding the key presses `ability`: a press held in the input window begins the moment its Cycle, its
 * cooldown, the charge before it or its own burn on the target frees up, between two ticks, as the server holds it
 * (`judgePress`); deciding only on the tick lost up to a tick a cast, which swallowed small Haste. A cast the rotation
 * chose to wait for, or one a resource held back, begins at the tick that finds it.
 */
function pressedAt(player: ZonePlayer, aim: Aim, ability: KitAbility, castEnd: number, now: number): number {
  const combat = player.combat, burn = effectOf(ability, aim.over)
    ? aim.statuses().find(entry => entry.id === aim.over && entry.abilityId === ability.id)?.endsAt ?? 0 : 0;
  const freed = Math.max(combat.cycle.endsAt, combat.cooldowns[ability.id]?.endsAt ?? 0, castEnd, burn);
  if (freed <= now - TICK_MS || freed > now) return now;
  return lacking(ability, resource => resourceAt(player.resources[resource]!, freed), combat, freed, 1e-9) ? now : freed;
}

/** One telegraph the captain runs from: when they see it begin, start running, and stand clear (ms on the shard clock). */
interface Dodge { seenAt: number; moveAt: number; clearAt: number }
/**
 * The target's telegraphs on the shared rhythm (encounters.ts), restarted every kill time at `level` as back-to-back
 * pulls would, its attacks in their listed order from each pull's start, each one counted when it strikes before its pull
 * ends. The captain sees each `DODGE_REACTION_MS` after it begins and holds their ground until the last moment they can
 * still run clear from its worst place to stand (what its wind-up is built on), then runs clear.
 */
function dodgesOf(enemy: Enemy, level: number, began: number, endAt: number, random: () => number): Dodge[] {
  const pullMs = ttkTargetSeconds(level) * RANKS[enemy.rank].kill * 1000;
  const wait = (share: number) => telegraphWaitMs(level, share, 2 * random() - 1), out: Dodge[] = [];
  if (!enemy.attacks.length) return out;
  for (let pull = began; pull < endAt; pull += pullMs) {
    let index = 0;
    // Each wind-up starts a quiet gap after the last one's strike.
    for (let start = wait(TELEGRAPH_RHYTHM.opener); ;) {
      const attack = enemy.attacks[index++ % enemy.attacks.length]!;
      const strike = start + windupSeconds(enemy, attack) * 1000, run = clearDistance(attackGround(attack)) / RUN_SPEED * 1000;
      if (strike > pullMs) break;
      const seenAt = pull + start + DODGE_REACTION_MS, moveAt = Math.max(seenAt, pull + strike - run);
      out.push({ seenAt, moveAt, clearAt: moveAt + run });
      start = strike + wait(TELEGRAPH_RHYTHM.gap);
    }
  }
  return out;
}

/** The enemy a kit is measured against unless `--target` names one: the first ordinary enemy of the registry. */
const DEFAULT_TARGET = Object.values(CONTENT.enemies).find(enemy => enemy.rank === "NORMAL")!.id;

/** The reference gear as one synthetic mod: sockets only add, so one item carries the whole loadout's stats. */
const REFERENCE_GEAR = "SIM_REFERENCE_GEAR";
/**
 * A healing fight's patient: a party member beside the healer whose Shields never fill (`PATIENT_SHIELDS`, so no heal
 * is wasted) and who takes `PATIENT_HIT` a tick, so every Barrier soaks whole as it lands.
 */
const PATIENT_SHIELDS = 1e9, PATIENT_HIT = 1e6;
async function runKit(weaponId: string | null, level: number, options: Required<Pick<CombatReportOptions, "durationSeconds" | "seed">> & CombatReportOptions & { run: number; runs: number; healing?: boolean; noRestores?: boolean; unlimited?: boolean }): Promise<{ run: CombatRun; power: number }> {
  const h = await startGame(), items = CONTENT.items as Record<string, Item>;
  const weapon = weaponId ? items[weaponId] : undefined;
  if (options.bare && weapon?.kind === "WEAPON") items[weaponId!] = { ...weapon, stats: {} };
  // An ability probe has all the Focus and Energy it can spend and none back, so what it spends is counted.
  const defs = options.unlimited ? Object.values(CONTENT.resources).filter(def => def.scope === "CHARACTER") : [];
  const kept = defs.map(def => ({ max: def.max, perLevel: def.perLevel, regen: def.regen }));
  for (const def of defs) Object.assign(def, { max: 1e9, perLevel: 0, regen: { inCombat: 0, outOfCombat: 0 } });
  try {
    const client = await h.newPlayer("Measure"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: WORLD_ID });
    zone.random = randomFrom(options.seed);
    client.dev("zone.level", { level });
    if (weaponId) client.dev("zone.equip", { itemId: weaponId });
    if (options.reference !== false) {
      items[REFERENCE_GEAR] = { id: REFERENCE_GEAR, name: "Reference gear", icon: "item.bulwark-reactor", flavor: "", kind: "PART",
        socket: "REACTOR", level, rarity: "COMMON", stats: referenceGear(level) };
      client.dev("zone.equip", { itemId: REFERENCE_GEAR });
    }
    for (const itemId of options.equipment ?? []) client.dev("zone.equip", { itemId });
    client.dev("zone.god", { on: true });
    client.dev("zone.reset");
    standAt(h, client, [-2, 0, -25], Math.PI);
    const player = zone.players.get(client.id)!;
    const enemyId = options.target?.enemyId ?? DEFAULT_TARGET, enemy = CONTENT.enemies[enemyId];
    if (!enemy) throw new Error(`Unknown target ${enemyId}`);
    if (options.target) enemyStats(enemy, options.target.level);
    const bot = zone.encounters.spawnDev(client.id, enemyId, options.target?.level ?? enemy.levels[0], [-2, 0, -27], 0, h.now());
    // Shields it never runs through: the damage dealt is what it has lost (combat ignores a target's level).
    const shields = bot.entity.shields!;
    shields.value = shields.max = 1e9;
    // A healing fight heals a party member beside the healer instead, in the same fight: what they have gained, a
    // refill counted as their own whole bar, and what Barriers have soaked.
    const patientClient = options.healing ? await h.newPlayer("Patient") : undefined;
    let patient: { player: ZonePlayer; bar: number; held: number; refilled: number; soaked: number } | undefined;
    if (patientClient) {
      patientClient.dev("zone.level", { level });
      client.command("party_invite", { targetId: patientClient.id });
      patientClient.command("party_accept", { inviteId: patientClient.take("party_invite_received").inviteId });
      standAt(h, patientClient, [-0.5, 0, -26.5], Math.PI);
      const player = zone.players.get(patientClient.id)!, ward = player.combat.shields;
      patient = { player, bar: ward.max, held: 0, refilled: 0, soaked: 0 };
      Object.assign(ward, { max: PATIENT_SHIELDS, value: 0, regenPerSecond: 0, asOf: h.now() });
    }
    const dealt = () => patient ? patient.held + patient.refilled + patient.soaked : shields.max - shields.value;
    const aim: Aim = patient
      ? { targetId: patient.player.id, statuses: () => patient!.player.combat.statuses, over: "HOT", restores: !options.noRestores,
        worth: ability => castHeal(ability, patient!.bar / healAmount(1, player.stats)) }
      : { targetId: bot.entity.id, statuses: () => bot.entity.statuses!, over: "DOT", restores: !options.noRestores,
        worth: (ability, surge) => castDamage(ability, player.kit!, surge) };
    const began = h.now(), endAt = began + Math.ceil(options.durationSeconds * 10) * 100;
    // Every kit starts the same way, engaged with full resources: no pre-pull opener, so weapons compare like for like.
    zone.encounters.engage(bot, player.id, began);
    if (patient) zone.encounters.engage(bot, patient.player.id, began);
    h.advance(100); // Enter real combat before attacking, including combat-rate resource regeneration.
    // A cooldown longer than the fight comes round once every so many fights, so it starts ready in only that share of
    // the runs (fight ÷ cooldown, to the nearest run) and cooling down in the rest: Overdrive's 90 s in 3 of 10 pulls.
    for (const ability of player.kit!.abilities) {
      const share = options.unlimited ? 1 : Math.min(1, options.durationSeconds * 1000 / ability.cooldownMs);
      if (options.run >= Math.round(options.runs * share)) player.combat.cooldowns[ability.id] = { startAt: began, endsAt: began + ability.cooldownMs };
    }
    // Abilities count in their best situation, so a conditional bonus is never hidden strength: a kit with a rear
    // bonus (Raking Fire) fights from behind. The engage tick turned the target to face the captain; no AI ticks after.
    if (player.kit!.abilities.some(ability => effectOf(ability, "DAMAGE")?.rear))
      bot.entity.motion = { ...bot.entity.motion, orientation: yawQuat(quatYaw(bot.entity.motion.orientation) + Math.PI) };
    let openingDamage = 0, castEnd = 0, next = 0, idle = 0, ticks = 0;
    const casts: Record<string, number> = {};
    const auto = player.kit!.auto;
    if (auto && !patient) zone.combat.press(player, auto.id, bot.entity.id, h.now(), h.now());
    const plan = options.still ? [] : dodgesOf(enemy, options.target?.level ?? level, began, endAt, randomFrom(~options.seed));
    while (h.now() < endAt) {
      while (plan[next] && plan[next]!.clearAt <= h.now()) next++;
      const dodge = plan[next] && plan[next]!.seenAt <= h.now() ? plan[next] : undefined;
      // Running clear sideways, eyes on the target: the server refuses a charge or channel then, the auto and instants carry on.
      const running = !!dodge && h.now() >= dodge.moveAt;
      if (player.entity.motion.velocity[0] > 0 !== running)
        player.entity.motion = { ...player.entity.motion, velocity: running ? [RUN_SPEED, 0, 0] : [0, 0, 0] };
      const busy = !!(player.combat.cast || player.combat.queued || player.combat.cycle.endsAt > h.now());
      const ability = nextAbility(player, aim, h.now(), endAt, dodge?.moveAt);
      ticks++;
      if (ability) casts[ability.id] = (casts[ability.id] ?? 0) + 1;
      else if (!busy) idle++;
      // A Barrier the friend is still locked out of is refused by the server; the captain simply holds it a tick.
      if (ability) try { zone.combat.press(player, ability.id, aim.targetId, h.now(), pressedAt(player, aim, ability, castEnd, h.now())); } catch (error) { if (!(error instanceof Error) || error.message !== "SPENT") throw error; }
      if (player.combat.cast) castEnd = player.combat.cast.endAt;
      // Run the server's combat clocks, not unrelated NPC/pathfinding: the target stands still and never strikes, its
      // telegraphs are the plan's. Shots land first each tick, as the shard runs them.
      h.clock += 100;
      zone.combat.landShots(h.now());
      // A charge or channel that can't end before the captain runs is dropped once they see the telegraph (or breaks as
      // they move off), before this tick could finish it.
      const ahead = plan[next], cast = player.combat.cast;
      if (ahead && cast && ahead.seenAt <= h.now() && cast.endAt > ahead.moveAt)
        zone.combat.cancel(player, "ALL", h.now() >= ahead.moveAt ? "MOVED" : "MANUAL", h.now());
      zone.combat.tick(player, h.now());
      zone.combat.tickDots(h.now());
      if (patient) {
        const ward = patient.player.combat.shields;
        settle(ward, h.now());
        Object.assign(ward, { max: PATIENT_SHIELDS, regenPerSecond: 0 });
        // A refill fills the bar: it counts as the patient's own bar, not the ward's.
        if (ward.value >= PATIENT_SHIELDS - 1) { patient.refilled += patient.bar; ward.value = patient.held; }
        patient.held = ward.value;
        patient.soaked += PATIENT_HIT - zone.combat.soak(patient.player, PATIENT_HIT, h.now());
      }
      if (h.now() === began + 6000) openingDamage = dealt();
    }
    // A shot fired inside the sample counts though it lands after it (a rocket released on the last tick): its flight
    // delays a kill by at most FLIGHT.max, it does not take the shot away. Nothing new is fired or ticked meanwhile.
    for (const landsBy = h.now() + FLIGHT.max * 1000 + TICK_MS; h.now() < landsBy;) {
      h.clock += 100;
      zone.combat.landShots(h.now());
    }
    const sampleSeconds = (endAt - began) / 1000;
    const spent = defs.reduce((sum, def) => sum + 1e9 - resourceAt(player.resources[def.id]!, h.now()), 0);
    return { run: { fightDps: dealt() / sampleSeconds, openingDamage, sampleSeconds, casts, idleShare: idle / ticks,
      left: Object.fromEntries(Object.entries(player.resources).map(([id, meter]) => [id, resourceAt(meter, h.now())])), ...(options.unlimited ? { spent } : {}) }, power: player.stats.power };
  } finally {
    await h.stop(); delete items[REFERENCE_GEAR]; if (weapon) items[weaponId!] = weapon;
    defs.forEach((def, i) => Object.assign(def, kept[i]));
  }
}

export async function combatReport(options: CombatReportOptions = {}): Promise<CombatReport> {
  const durationSeconds = options.durationSeconds ?? SHORT_FIGHT_SECONDS, runs = options.runs ?? 10, seed = options.seed ?? 73129;
  if (!Number.isFinite(durationSeconds) || durationSeconds < 1 || !Number.isInteger(runs) || runs < 1 || runs > 100)
    throw new Error("durationSeconds must be positive and runs must be an integer from 1 to 100");
  const weapons = Object.values(CONTENT.items).filter((item): item is WeaponItem => item.kind === "WEAPON" && item.level <= MEASURED_LEVEL_MAX);
  const selected = options.weaponId === undefined ? [...weapons.map(weapon => ({ weaponId: weapon.id, level: options.level ?? weapon.level })), { weaponId: null, level: options.level ?? 1 }]
    : [{ weaponId: options.weaponId, level: options.level ?? (options.weaponId ? weapons.find(weapon => weapon.id === options.weaponId)?.level ?? 1 : 1) }];
  const rows: CombatRow[] = [];
  const measure = async (weaponId: string | null, level: number, bare = false, healing = false, over: { seconds?: number; noRestores?: boolean; unlimited?: boolean } = {}) => {
    const samples = [];
    for (let run = 0; run < runs; run++) samples.push(await runKit(weaponId, level, { ...options, durationSeconds: over.seconds ?? durationSeconds, seed: seed + run, bare, run, runs, healing,
      ...(over.noRestores ? { noRestores: true } : {}), ...(over.unlimited ? { unlimited: true } : {}) }));
    return { samples, fightDps: samples.reduce((sum, sample) => sum + sample.run.fightDps, 0) / runs };
  };
  for (const { weaponId, level } of selected) {
    const weapon = weaponId ? CONTENT.items[weaponId] : null;
    if (weaponId && weapon?.kind !== "WEAPON") throw new Error(`Unknown weapon ${weaponId}`);
    const { samples, fightDps } = await measure(weaponId, level);
    const openingDamage = samples.reduce((sum, sample) => sum + sample.run.openingDamage, 0) / runs;
    const targetSeconds = ttkTargetSeconds(level);
    const targets: CombatTarget[] = Object.values(CONTENT.enemies)
      .filter(enemy => enemy.stats.some(row => row.level === level))
      .map(enemy => ({ enemyId: enemy.id, enemy: enemy.name, level, rank: enemy.rank,
        shields: enemyStats(enemy, level).shields, ttkSeconds: enemyStats(enemy, level).shields / fightDps,
        targetSeconds: targetSeconds * RANKS[enemy.rank].kill }));
    const baseline = ordinaryShieldsBaseline(level);
    targets.unshift({ enemyId: `BASELINE_L${level}`, enemy: "Ordinary designer baseline", level, rank: "NORMAL", shields: baseline, ttkSeconds: baseline / fightDps, targetSeconds });
    if (options.target && !targets.some(target => target.enemyId === options.target!.enemyId && target.level === options.target!.level)) {
      const enemy = CONTENT.enemies[options.target.enemyId]!, stats = enemyStats(enemy, options.target.level);
      targets.push({ enemyId: enemy.id, enemy: enemy.name, level: options.target.level, rank: enemy.rank,
        shields: stats.shields, ttkSeconds: stats.shields / fightDps,
        targetSeconds: ttkTargetSeconds(options.target.level) * RANKS[enemy.rank].kill });
    }
    let budget: CombatBudget | null = null;
    if (options.reference !== false && !options.equipment?.length && (weapon?.kind === "WEAPON" || !weaponId)) {
      const at = weapon?.kind === "WEAPON" ? budgetLevel(weapon) : level, captainLevel = Math.min(LEVEL_MAX, at), shields = ordinaryShieldsBaseline(captainLevel);
      const empty = weapon?.kind !== "WEAPON" || !Object.keys(weapon.stats).length;
      const dps = captainLevel === level && empty ? fightDps : (await measure(weaponId, captainLevel, true)).fightDps;
      const targetSeconds = kitTargetSeconds(captainLevel, weapon?.kind === "WEAPON" ? at : null);
      budget = { level: at, captainLevel, power: weapon?.kind === "WEAPON" ? weapon.kitPower : 0, fightDps: dps, shields, ttkSeconds: shields / dps, targetSeconds };
    }

    let healing: CombatHealing | null = null;
    const offRole = weapon?.kind === "WEAPON" && !CONTENT.weaponTypes[weapon.type]?.healer;
    if (weapon?.kind === "WEAPON" && healsDirectly(weapon.abilities.map(id => CONTENT.abilities[id]!))) {
      const healed = await measure(weaponId, level, false, true);
      const openingHealing = healed.samples.reduce((sum, sample) => sum + sample.run.openingDamage, 0) / runs;
      const hps = budget && (await measure(weaponId, budget.captainLevel, true, true)).fightDps;
      healing = { fightHps: healed.fightDps, openingHealing, healer: !offRole, budget: budget && hps
        ? { level: budget.level, captainLevel: budget.captainLevel, fightHps: hps, shields: budget.shields, seconds: budget.shields / hps, targetSeconds: budget.targetSeconds / HEALING_RATE } : null };
    }

    let chain: CombatChain | null = null;
    if (options.chain && weapon?.kind === "WEAPON") {
      const full = typeof options.chain === "number" ? options.chain : CHAIN_KILLS;
      const has = (id: string) => weapon.abilities.includes(id);
      const kills = typeof options.chain === "number" ? options.chain
        : has("ARC_BOLT") || has("HEAVY_WARHEAD") && !has("EXPLOSIVE_ROCKET") && !has("CRYO_ROCKET") ? CHAIN_KILLS / 2 : CHAIN_KILLS;
      const seconds = kills * ttkTargetSeconds(level), run = await measure(weaponId, level, false, false, { seconds, noRestores: true });
      const sum = (pick: (sample: CombatRun) => number) => run.samples.reduce((total, sample) => total + pick(sample.run), 0) / runs;
      const names = [...new Set(run.samples.flatMap(sample => Object.keys(sample.run.casts ?? {})))];
      let healingChain: CombatChain["healing"] = null;
      if (healing && !offRole) {
        const healKills = full / 2, healSeconds = healKills * ttkTargetSeconds(level), lastingSeconds = full * ttkTargetSeconds(level);
        const held = async (over: number) => (await measure(weaponId, level, false, true, { seconds: over, noRestores: true })).fightDps / (await measure(weaponId, level, false, true, { seconds: over, noRestores: true, unlimited: true })).fightDps;
        healingChain = { kills: healKills, seconds: healSeconds, ratio: await held(healSeconds), lastingKills: full, lastingSeconds, lastingRatio: await held(lastingSeconds) };
      }
      chain = { kills, seconds, fightDps: run.fightDps, ratio: run.fightDps / fightDps, healing: healingChain,
        casts: Object.fromEntries(names.map(name => [name, sum(sample => sample.casts?.[name] ?? 0)])), idleShare: sum(sample => sample.idleShare ?? 0), energyLeft: sum(sample => sample.left?.ENERGY ?? 0) };
    }
    rows.push({ weaponId, weapon: weapon?.name ?? "Fists", level, power: samples[0]!.power,
      fightDps, openingDamage, burstShare: openingDamage ? 1 - 6 * fightDps / openingDamage : 0,
      sampleSeconds: samples[0]!.run.sampleSeconds,
      targetSeconds, runs: samples.map(sample => sample.run), targets, budget, healing, chain });
  }
  return { rule: `Ordinary: 8 s at L1 + 0.4 s per level above L1, capped at 30 s; named ×2. Budget: each weapon's kit at its budget level (item level; ${Object.entries(RARITY_LEVELS).map(([rarity, levels]) => `${rarity.toLowerCase()} +${levels}`).join(", ")}), without its stats, against that level's ordinary Shields baseline at an average weapon's kit Power; Fists at no Power and ${FISTS_KIT}× an average kit.`,
    method: `Real server combat, deterministic seeded 100 ms combat ticks, immortal idle target facing the player (turned away for a kit with a rear bonus: abilities count in their best situation), full priority rotation with combat-rate resource regeneration and no out-of-combat recovery. Surge spenders wait for ${resourceDef("SURGE").max} Surge. Energy kits rank direct damage by occupied time, run their filler (most damage per Energy) throughout, spend on costlier casts only the Energy the filler won't need before the fight's end, and channel a restore only when the filler would run dry. A cooldown longer than the fight starts ready in fight ÷ cooldown of the runs, to the nearest run, and cooling down in the rest. ${options.still ? "The captain never moves: no telegraphs." : `The target telegraphs on the shared rhythm, restarted every kill time as back-to-back pulls: the captain sees each ${DODGE_REACTION_MS} ms after it begins, drops a charge or channel that can't end before they must run, stands until the last moment, then runs clear of its worst spot at run speed, the auto and instants still firing.`} ${options.reference === false ? "Weapon alone, no other gear." : "The reference captain: on-level Common gear in every socket open by its first gear level and a weapon's stats, the budget spread evenly over the gear stats."} Unrelated NPC/pathfinding ticks are excluded. Long-fight baseline: ${durationSeconds} s from the pull, including opening and resource depletion, with no warmup discarded; a sanity baseline, not a model of real play. Opening 6 s also reported separately. TTK = authored Shields / long-fight DPS; no pass/fail limits. A kit that heals fights the same fight again healing instead, with no auto: one party member beside it whose Shields never fill and whose damage soaks every Barrier whole, each heal valued as a hit (a heal over time by every tick, a refill as their own whole bar, a chain's further jumps unvalued); healing per second against the same baseline and kill time as its damage.`,
    durationSeconds, runs, seed, rows, incoming: combatIncoming() };
}

/**
 * What an ability does in its type's all-out play, in real combat with all the Focus and Energy it can spend and none
 * back, and no restore. A baseline is played alone; any other damage ability beside the type's first baseline (and the
 * abilities that build what it spends), so a cooldown or a burst is cast as it would be: `perSecond` is the output it
 * adds. A healer is played alone. `perResource` is the output it adds per unit of Focus or Energy spent: none for a free
 * ability (null), 0 for one never cast.
 */
export interface AbilityRate {
  type: string; ability: string; kind: "DAMAGE" | "HEALING"; role: "BASELINE" | "ADD_ON"; perSecond: number; perResource: number | null; cooldown: number; edges: string[];
}
const PROBE = "SIM_ABILITY_PROBE";
/** The effects that are an ability's output; any other it carries (a slow, a chain, a splash, an interrupt) is an edge it may lose throughput for. */
const OUTPUT_EFFECTS: Record<string, true> = { DAMAGE: true, DOT: true, BEAM: true, HEAL_OTHER: true, HOT: true, ABSORB: true, REFILL: true };
const PROBE_SECONDS = 120;
export async function abilityRates(level = 5, runs = 3): Promise<AbilityRate[]> {
  const items = CONTENT.items as Record<string, Item>, out: AbilityRate[] = [], played: Record<string, { perSecond: number; spent: number }> = {};
  const play = async (type: string, abilities: readonly string[], healing: boolean) => {
    const probe = `${PROBE}_${type}_${abilities.join("_")}_${healing}`;
    // One id for each probe: a kit is cached by its weapon's id.
    if (played[probe]) return played[probe]!;
    items[probe] = { id: probe, name: probe, icon: "item.copper-shunt", flavor: "", kind: "WEAPON", type, level, kitPower: 6, rarity: "COMMON", abilities, stats: {} };
    try {
      const samples = [];
      for (let run = 0; run < runs; run++) samples.push((await runKit(probe, level, { durationSeconds: PROBE_SECONDS, seed: 73129 + run, run, runs, healing, noRestores: true, unlimited: true })).run);
      return played[probe] = { perSecond: samples.reduce((sum, sample) => sum + sample.fightDps, 0) / runs, spent: samples.reduce((sum, sample) => sum + (sample.spent ?? 0), 0) / runs };
    } finally { delete items[probe]; }
  };
  for (const type of Object.values(CONTENT.weaponTypes)) {
    const pool = Object.values(CONTENT.abilityPools).filter(entry => entry.weaponType === type.id).flatMap(entry => entry.abilities);
    const baseline = type.baselines[0];
    for (const id of pool) {
      const ability = CONTENT.abilities[id]!;
      const damages = ability.effects.some(effect => effect.kind === "DOT" || effect.kind === "BEAM" || effect.kind === "DAMAGE" && !effect.if && (effect.coefficient ?? effect.tiers?.[0] ?? 0) > 0);
      const kinds = [...(damages ? ["DAMAGE" as const] : []), ...(heals([ability]) ? ["HEALING" as const] : [])];
      for (const kind of kinds) {
        const isBaseline = kind === "DAMAGE" && type.baselines.includes(id);
        // A spender of a kit resource (Surge) is played with the abilities that build it.
        const spends = ability.costs.map(cost => cost.resource).filter(resource => CONTENT.resources[resource]?.scope === "KIT");
        const builders = pool.filter(other => other !== id && CONTENT.abilities[other]!.effects.some(effect => effect.kind === "GAIN" && spends.includes(effect.resource)));
        const around = kind === "DAMAGE" && baseline && !isBaseline ? [baseline, ...builders] : [];
        const reference = around.length ? await play(type.id, around, false) : { perSecond: 0, spent: 0 };
        const held = await play(type.id, around.length ? [...around, id] : [id], kind === "HEALING");
        const added = held.perSecond - reference.perSecond, extra = held.spent - reference.spent;
        if (held.perSecond <= 0) continue;
        out.push({ type: type.id, ability: id, kind, role: isBaseline ? "BASELINE" : "ADD_ON", perSecond: added, cooldown: ability.cooldown ?? 0,
          perResource: added <= 1e-9 ? 0 : extra > 1e-6 ? added * PROBE_SECONDS / extra : null,
          // What an ability does besides this output, a damage ability's heal or a heal's damage included, is an edge.
          edges: [...new Set([...ability.effects.map(effect => effect.kind).filter(effect => !OUTPUT_EFFECTS[effect]),
            ...(kind === "HEALING" && damages ? ["DAMAGE"] : kind === "DAMAGE" && heals([ability]) ? ["HEAL_OTHER"] : [])])] });
      }
    }
  }
  return out;
}

export function dominated(rates: readonly AbilityRate[]): AbilityRate[] {
  const eff = (rate: AbilityRate) => rate.perResource ?? Infinity;
  return rates.filter(a => !a.edges.length && !a.cooldown && !CONTENT.abilities[a.ability]!.effects.some(effect => effect.kind === "HOT")
    && rates.some(b => b !== a && !b.cooldown && b.type === a.type && b.kind === a.kind && b.role === a.role
    && b.perSecond >= a.perSecond && eff(b) >= eff(a) && (b.perSecond > a.perSecond || eff(b) > eff(a))));
}
/** The abilities grouped by weapon type, kind and role, in first-seen order. */
function grouped(rates: readonly AbilityRate[]): AbilityRate[][] {
  const groups: Record<string, AbilityRate[]> = {};
  for (const rate of rates) (groups[`${rate.type} ${rate.kind} ${rate.role}`] ??= []).push(rate);
  return Object.values(groups);
}

export function landedShare(seconds: number): number {
  const kill = ttkTargetSeconds(LEVEL_MAX);
  return seconds <= kill ? 1 - seconds / (2 * kill) : kill / (2 * seconds);
}

export interface OverTimeRate { weapon: string; ability: string; kind: "DAMAGE" | "HEALING"; perSecond: number; reference: number; ratio: number }
export const OVER_TIME_BAND = 0.1;
export function overTimeRates(): OverTimeRate[] {
  const weapons = Object.values(CONTENT.items).filter((item): item is WeaponItem => item.kind === "WEAPON"), out: OverTimeRate[] = [];
  const real = (weapon: WeaponItem, level: number, coefficient: number) => healAmount(coefficient, characterStats(level, { item: weapon.id }, []));
  const occupied = (weapon: WeaponItem, ability: { charge?: number }) => Math.max(CONTENT.weaponTypes[weapon.type]!.cycle, ability.charge ?? 0);
  const total = (ability: (typeof CONTENT.abilities)[string], kind: OverTimeRate["kind"]) => ability.effects.reduce((sum, effect) =>
    sum + (kind === "DAMAGE" ? (effect.kind === "DAMAGE" ? effect.coefficient ?? 0 : effect.kind === "DOT" ? effect.coefficient * effect.ticks * landedShare(effect.ticks * effect.interval) : 0)
      : effect.kind === "HEAL_OTHER" || effect.kind === "ABSORB" ? effect.coefficient : effect.kind === "HOT" ? effect.coefficient * effect.ticks * landedShare(effect.ticks * effect.interval) : 0), 0);
  const direct = (ability: (typeof CONTENT.abilities)[string], kind: OverTimeRate["kind"]) => ability.kind !== "AUTO" && !ability.cooldown
    && !ability.effects.some(effect => effect.kind === "DOT" || effect.kind === "HOT" || effect.kind === "BEAM" || effect.kind === "REFILL")
    && !ability.costs.some(cost => CONTENT.resources[cost.resource]?.scope === "KIT")
    && ability.effects.some(effect => kind === "DAMAGE" ? effect.kind === "DAMAGE" : effect.kind === "HEAL_OTHER" || effect.kind === "ABSORB");
  /** The best direct cast of `kind` in `weapon`'s kit, in real points a second at `level`: 0 when it carries none. */
  const best = (weapon: WeaponItem, kind: OverTimeRate["kind"], level: number) => Math.max(0, ...weapon.abilities.map(id => CONTENT.abilities[id]!)
    .filter(ability => direct(ability, kind)).map(ability => real(weapon, level, total(ability, kind)) / occupied(weapon, ability)));
  for (const weapon of weapons) for (const id of weapon.abilities) {
    const ability = CONTENT.abilities[id]!, over = ability.effects.find(effect => effect.kind === "DOT" || effect.kind === "HOT");
    if (!over || (over.kind === "DOT" && over.tiers)) continue;
    const kind = over.kind === "HOT" ? "HEALING" : "DAMAGE";
    const reference = best(weapon, kind, weapon.level);
    if (reference <= 0) continue;
    const perSecond = real(weapon, weapon.level, total(ability, kind)) / occupied(weapon, ability);
    out.push({ weapon: weapon.id, ability: id, kind, perSecond, reference, ratio: perSecond / reference });
  }
  return out;
}

export interface HealRate { weapon: string; ability: string; perSecond: number; yardstick: number; share: number; best: boolean; healer: boolean }
export const HEAL_BAND = 0.1;
/** A healer kit's heal may fall short of the yardstick, where its damage fit sets the Power, but never pass it; an off-role kit's fastest lands in `OFF_ROLE_HEAL`, and none above. */
export const healWindow = (healer: boolean) => healer ? { min: 0, max: 1 + HEAL_BAND } : OFF_ROLE_HEAL;
export function healRates(): HealRate[] {
  const items = CONTENT.items as Record<string, Item>, out: HealRate[] = [];
  for (const weapon of Object.values(items)) {
    if (weapon.kind !== "WEAPON") continue;
    const casts = weapon.abilities.map(id => ({ id, ability: CONTENT.abilities[id]! })).filter(({ ability }) => !ability.cooldown
      && ability.effects.some(effect => effect.kind === "HEAL_OTHER" || effect.kind === "ABSORB" || effect.kind === "HOT"));
    if (!casts.length) continue;
    const at = budgetLevel(weapon), level = Math.min(LEVEL_MAX, at), bare = `${weapon.id}_BARE`, gear = `${weapon.id}_GEAR`;
    items[bare] = { ...weapon, id: bare, stats: {} };
    items[gear] = { id: gear, name: gear, icon: "item.bulwark-reactor", flavor: "", kind: "PART", socket: "REACTOR", level, rarity: "COMMON", stats: referenceGear(level) };
    try {
      const stats = characterStats(level, { item: bare }, [gear]);
      const healer = !!CONTENT.weaponTypes[weapon.type]?.healer, yardstick = HEALING_RATE * ordinaryShieldsBaseline(level) / kitTargetSeconds(level, at);
      const rates = casts.map(({ id, ability }) => {
        const landed = ability.effects.reduce((sum, effect) => sum + (effect.kind === "HEAL_OTHER" || effect.kind === "ABSORB" ? effect.coefficient
          : effect.kind === "HOT" ? effect.coefficient * effect.ticks * landedShare(effect.ticks * effect.interval) : 0), 0);
        return { id, perSecond: healAmount(landed, stats) / Math.max(CONTENT.weaponTypes[weapon.type]!.cycle, ability.charge ?? 0) };
      });
      const fastest = Math.max(...rates.map(rate => rate.perSecond));
      for (const rate of rates) out.push({ weapon: weapon.id, ability: rate.id, perSecond: rate.perSecond, yardstick, share: rate.perSecond / yardstick, best: rate.perSecond === fastest, healer });
    } finally { delete items[bare]; delete items[gear]; }
  }
  return out;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const value = (flag: string) => { const index = args.indexOf(flag); return index < 0 ? undefined : args[index + 1]; };
  if (args.includes("--abilities")) {
    const rates = await abilityRates(Number(value("--level") ?? 5));
    for (const group of grouped(rates)) {
      const best = Math.max(...group.map(rate => rate.perSecond));
      console.log(`\n${group[0]!.type} ${group[0]!.kind.toLowerCase()}, ${group[0]!.role === "BASELINE" ? "baselines" : "added to the baseline"}: output a second as a share of the best, and added per unit of Focus or Energy spent`);
      console.table(group.sort((a, b) => b.perSecond - a.perSecond).map(rate => ({ ability: rate.ability, perSecond: best > 0 ? `${(100 * rate.perSecond / best).toFixed(0)}%` : "0%",
        perResource: rate.perResource === null ? "free" : rate.perResource.toFixed(2), cooldown: rate.cooldown ? `${rate.cooldown} s` : "", edges: rate.edges.join(", ") })));
    }
    const lost = dominated(rates);
    console.log(`\nLoses on both output a second and output per resource to another, with no edge of its own${lost.length ? "" : ": none"} (each needs a reason)`);
    for (const rate of lost) console.log(`  ${rate.type} ${rate.kind.toLowerCase()}: ${rate.ability}`);
    const overTime = overTimeRates();
    console.log(`\nOver time, real output a second of the time a cast holds its caster, against a direct cast of the kit's: ratio 1 balances, within ${OVER_TIME_BAND * 100}%`);
    console.table(overTime.map(rate => ({ weapon: rate.weapon, ability: rate.ability, kind: rate.kind.toLowerCase(), perSecond: rate.perSecond.toFixed(2), reference: rate.reference.toFixed(2), ratio: rate.ratio.toFixed(2) })));
    console.log(`\nHeals against a healer's yardstick: ${HEALING_RATE} × the baseline over the kit's kill time, real Shields a second at the weapon's budget level; a healer's fastest within ${HEAL_BAND * 100}%, an off-role kit's between ${OFF_ROLE_HEAL.min * 100}% and ${OFF_ROLE_HEAL.max * 100}%, none above`);
    console.table(healRates().map(rate => ({ weapon: rate.weapon, ability: rate.ability, perSecond: rate.perSecond.toFixed(1), yardstick: rate.yardstick.toFixed(1), share: `${(100 * rate.share).toFixed(0)}%`, fastest: rate.best ? "yes" : "" })));
    process.exit(0);
  }
  const weapon = value("--weapon"), target = value("--target");
  const report = await combatReport({ ...(weapon ? { weaponId: weapon.toLowerCase() === "fists" ? null : weapon.toUpperCase() } : {}),
    ...(value("--level") ? { level: Number(value("--level")) } : {}),
    ...(value("--equipment") ? { equipment: value("--equipment")!.split(",") } : {}),
    ...(args.includes("--bare") ? { reference: false } : {}),
    ...(args.includes("--still") ? { still: true } : {}),
    ...(args.includes("--chain") ? { chain: true } : {}),
    ...(target ? { target: { enemyId: target.toUpperCase(), level: Number(value("--target-level") ?? value("--level") ?? 1) } } : {}),
    ...(value("--duration") ? { durationSeconds: Number(value("--duration")) } : {}),
    ...(value("--runs") ? { runs: Number(value("--runs")) } : {}),
    ...(value("--seed") ? { seed: Number(value("--seed")) } : {}) });
  if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(report.rule + "\n" + report.method);
    console.table(report.rows.map(row => ({ weapon: row.weapon, level: row.level, power: row.power, DPS: row.fightDps.toFixed(2), opening6s: row.openingDamage.toFixed(2), burstShare: `${(100 * row.burstShare).toFixed(1)}%`,
      budget: row.budget ? `L${row.budget.level}: ${row.budget.ttkSeconds.toFixed(2)} s / ${row.budget.targetSeconds.toFixed(1)} s` : "",
      healing: row.healing ? `HPS ${row.healing.fightHps.toFixed(2)}${row.healing.budget ? `; L${row.healing.budget.level}: ${row.healing.budget.seconds.toFixed(2)} s / ${row.healing.budget.targetSeconds.toFixed(1)} s` : ""}` : "",
      chain: row.chain ? `${(100 * row.chain.ratio).toFixed(0)}% of pull over ${row.chain.seconds.toFixed(0)} s${row.chain.healing === null ? "" : `, healing ${(100 * row.chain.healing.ratio).toFixed(0)}% over ${row.chain.healing.seconds.toFixed(0)} s and ${(100 * row.chain.healing.lastingRatio).toFixed(0)}% over ${row.chain.healing.lastingSeconds.toFixed(0)} s`}` : "",
      targets: row.targets.map(target => `${target.enemy}: ${target.ttkSeconds.toFixed(2)} s / ${target.targetSeconds.toFixed(1)} s`).join("; ") })));
    console.log("Incoming: authored whole hits; autos per second if every swing lands, telegraphs on the shared rhythm (dodgeable).");
    console.table(report.incoming.map(row => ({ enemy: row.enemy, level: row.level, rank: row.rank,
      auto: `${row.auto} (${row.autoPerSecond.toFixed(2)}/s)`,
      telegraphs: row.moves.map(move => `${move.verb} ${move.damage}`).join("; ") })));
  }
}
