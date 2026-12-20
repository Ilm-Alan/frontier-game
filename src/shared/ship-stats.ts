import { CONTENT, HELM_ABILITIES, LEVEL_MAX, SHIP_STOCK, UPGRADE_KINDS, type Guns, type HelmAbility, type ShipDefense, type ShipUpgrade, type UpgradeKind } from "./content";
import { REACH } from "./reach";
import { flightStats, type FlightStats } from "./flight";
import type { ActiveUpgrades } from "./protocol/ship";
import type { ShipAbilityEffect } from "./protocol/space";
import { powerAt } from "./power";

/** What a stat reads of an upgrade: its kind, and its gain or flat amount. */
type Gains = readonly Pick<ShipUpgrade, "kind" | "gain" | "amount">[];

/** Owner power scales damage, Shields and recovery; ground equipment never contributes. */
export function shipPowerMultiplier(level: number): number {
  if (!Number.isInteger(level) || level < 1 || level > LEVEL_MAX) throw new RangeError(`ship level must be 1–${LEVEL_MAX}`);
  return powerAt(level);
}

/** The multiplier `upgrades` put on `kind`'s stat: its highest tier's, as only the highest learned is active (1: stock). */
export function gainOf(upgrades: Gains, kind: UpgradeKind): number {
  let gain = 1;
  for (const upgrade of upgrades) if (upgrade.kind === kind) gain = Math.max(gain, upgrade.gain ?? 1);
  return gain;
}

/** What `upgrades` add to a flat kind's stock stat, in its own units: its highest tier's, as only the highest learned is active (0: stock). */
export function amountOf(upgrades: Gains, kind: UpgradeKind): number {
  let amount = 0;
  for (const upgrade of upgrades) if (upgrade.kind === kind) amount = Math.max(amount, upgrade.amount ?? 0);
  return amount;
}

/** The active upgrades as content, one per kind; a kind with none learned is absent. */
export function upgradesOf(active: ActiveUpgrades): ShipUpgrade[] {
  const upgrades: ShipUpgrade[] = [];
  for (const kind of UPGRADE_KINDS) {
    const upgrade = CONTENT.upgrades[active[kind] ?? ""];
    if (upgrade?.kind === kind) upgrades.push(upgrade);
  }
  return upgrades;
}

export function shipGuns(level: number, upgrades: Gains): Guns {
  return {
    ...SHIP_STOCK.guns,
    damage: SHIP_STOCK.guns.damage * gainOf(upgrades, "DAMAGE") * shipPowerMultiplier(level),
    interval: SHIP_STOCK.guns.interval / gainOf(upgrades, "FIRE_RATE"),
    range: SHIP_STOCK.guns.range + amountOf(upgrades, "RANGE"),
  };
}

/**
 * Helm ability `id` (content/ships.ts HELM_ABILITIES) for an owner of level `level` with `upgrades` learned: damage,
 * restores and absorbs scale with owner power (a volley's with its MISSILES tier too), and every reach gains RANGE's metres. A
 * hull ability's effect also grows by `boost`, its slot's Modules gain (content/types.ts ShipAbility says what each
 * grows): an amount, a duration or Taunt's threat lead multiplies, and a share shed grows (never past all of it).
 */
export function shipAbility(id: string, level: number, upgrades: Gains, boost = 1): HelmAbility {
  const base = HELM_ABILITIES[id];
  if (!base) throw new Error(`no helm ability ${id}`);
  const power = shipPowerMultiplier(level), reach = amountOf(upgrades, "RANGE");
  switch (base.kind) {
    case "VOLLEY": return { ...base, damage: base.damage * gainOf(upgrades, "MISSILES") * power, range: base.range + reach };
    case "TAUNT": return { ...base, lead: base.lead * boost, range: base.range + reach };
    case "FLARE": return { ...base, kept: base.kept ** boost };
    case "BULKHEAD": return { ...base, kept: Math.max(0, 1 - (1 - base.kept) * boost) };
    case "BARRIER": return { ...base, absorb: base.absorb * power * boost, range: base.range + reach };
    case "FIELD_REPAIR": return { ...base, restore: base.restore * power * boost, range: base.range + reach };
    case "EMP": return { ...base, lockout: base.lockout * boost, range: base.range + reach };
    case "ION_SNARE": case "JAMMER": return { ...base, seconds: base.seconds * boost, range: base.range + reach };
  }
}

/** What one use of a helm ability does, from an ability `shipAbility` resolved: everything but its name, cooldown and reach. */
export function moduleEffect(ability: HelmAbility): ShipAbilityEffect {
  const { name: _name, cooldown: _cooldown, ...effect } = ability;
  if ("range" in effect) {
    const { range: _range, ...rest } = effect;
    return rest;
  }
  return effect;
}

/** Capacity (SHIELDS), out-of-combat recovery and ARMOR use the same upgrade composition in authority and presentation. */
export function shipDefense(level: number, upgrades: readonly Pick<ShipUpgrade, "kind" | "gain" | "armor">[]): ShipDefense {
  const shields = SHIP_STOCK.defense.shields * shipPowerMultiplier(level) * gainOf(upgrades, "SHIELDS");
  let share = 0;
  for (const upgrade of upgrades) if (upgrade.kind === "ARMOR") share = Math.max(share, upgrade.armor ?? 0);
  return { shields, regen: shields * 0.1, armor: share * referenceHit(level) };
}

/**
 * The hit ARMOR is pitched against at owner level `level`: the stock reference enemy bolt (SHIP_STOCK.armorHit, a
 * level-1 hit) on the shared power curve. Authored, not read from the enemies, so retuning them never moves armour.
 */
export function referenceHit(level: number): number {
  return SHIP_STOCK.armorHit * shipPowerMultiplier(level);
}

/** The least share of an enemy hit that ARMOR leaves: armour blunts hits, never shrugs one off. */
export const ARMOR_FLOOR = 0.3;
/** What an enemy hit (a bolt or a special) of `damage` takes from a ship whose defence is `defense`; collisions and Deep Space never pass here. */
export function armoredHit(damage: number, defense: Pick<ShipDefense, "armor">): number {
  return Math.max(damage * ARMOR_FLOOR, damage - defense.armor);
}

/** The rooms a cabin may hold, the helm counted: the active CABIN tier, or the stock capacity. */
export function capacityOf(upgrades: ActiveUpgrades): number {
  return CONTENT.upgrades[upgrades.CABIN ?? ""]?.capacity ?? SHIP_STOCK.capacity;
}

/**
 * The ship's work numbers, from its active SCOOP and MINING: how far it scoops loose finds from (metres) and what its
 * shots' damage to rocks is multiplied by. Neither ever touches a fight.
 */
export function shipUtility(upgrades: ActiveUpgrades): { scoopReach: number; rockDamage: number } {
  const active = upgradesOf(upgrades);
  return { scoopReach: REACH.scoop.metres + amountOf(active, "SCOOP"), rockDamage: gainOf(active, "MINING") };
}

/** Resolve owner power and upgrades, independent of ground gear or helm occupant. */
export function shipStats(ship: { hull: string; upgrades: ActiveUpgrades; level: number }, overrides: Partial<FlightStats> = {}): { flight: FlightStats; defense: ShipDefense; guns: Guns } {
  const hull = CONTENT.ships[ship.hull];
  if (!hull) throw new Error(`no hull ${ship.hull}`);
  const upgrades = upgradesOf(ship.upgrades);
  return {
    flight: flightStats(hull, upgrades, overrides),
    defense: shipDefense(ship.level, upgrades),
    guns: shipGuns(ship.level, upgrades),
  };
}
