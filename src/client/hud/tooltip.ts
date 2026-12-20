// Tooltips: an ability's numbers and words as the weapon in hand carries it, with the
// damage it deals for this character; a weapon's ability names; equipment stats;
// salvage's value and its risk; prices as value tokens. `abilityTip` and `itemTip` are pure (tests/hud reads their text);
// One document-owned, non-interactive renderer anchors by interaction context and keeps navigation and sources clear.
import { resolveKit } from "../../shared/abilities";
import { ABILITY_TEXT, abilityHeader, abilityLines } from "./ability-text";
import { CONTENT, FLAT_UPGRADE_KINDS, isFlatKind, MISSILE_VOLLEY, MODULE_KINDS, SHIP_STOCK, UPGRADE_FLIGHT, type Item, type ItemStat, type SalvageCategory, type ShipUpgrade, type DecorCategory, type DecorItem, type UnlockKind, type UpgradeKind } from "../../shared/content";
import { characterStats, itemStats } from "../../shared/rules";
import type { AbilitySlotView, CharacterView, CombatView, ShipAbilityEffect, Unlocks } from "../../shared/protocol";
import { MOD_SOCKETS, MOD_STATS, type EquipmentSlot } from "../../shared/gear";
import { sellPrice } from "../../shared/vendors";
import { stackLimit } from "../../shared/inventory";
import { wearLevel } from "../../shared/loadout";
import { foodReplaced, consumableEffectText, consumableType, type RunningFood } from "../../shared/consumables";
import { itemOfUnlock, unlockName } from "../../shared/unlocks";
import { questStartedBy } from "../../shared/quests";
import { abilityArtHtml, iconArtHtml, itemArtHtml, upgradeArtHtml } from "./art";
import { SHIP_ABILITIES, shipAbilityRange } from "../../shared/ship-abilities";
import { cssZoom, h, screenRect } from "./dom";
import { value, type ValueState } from "./value";
import { applyFlightUpgrades, FLIGHT_TUNING } from "../../shared/flight";
import { moduleEffect, shipAbility, shipDefense, shipGuns } from "../../shared/ship-stats";
import { upgradeRequirement } from "../../shared/ship-upgrades";
import { REACH } from "../../shared/reach";
import { copyTable, registerWords, say, template } from "../../shared/copy";
import { amountDigits, amountWords, distanceText, hitNumber, percent, seconds, shipSpeed, tenths, type AmountUnit } from "../../shared/format";
import { hullIcon } from "../../shared/art";

type Tone = "common" | "uncommon" | "rare" | "epic" | "legendary" | "salvage" | "muted" | "caption" | "good" | "bad" | "flavor" | "accent"
  | "contact" | "hostile" | "neutral" | "quest" | "ability" | "capped" | "food" | "heading";
export interface TipLine {
  text: string;
  /** Set flush right on the same row. */
  right?: string;
  rightTone?: Tone;
  /** An amount set flush right as a value token: "Sells for" then the figure and its coin. */
  value?: { amount: number; unit: AmountUnit; state?: ValueState; each?: number };
  tone?: Tone;
  /** Source colour key, drawn before the line's text. */
  colour?: string;
}
export interface Tip {
  /** Content identity selects the same painting in slots, customization and tooltips. */
  art: { kind: "ability" | "item" | "icon" | "upgrade"; id: string } | null;
  title: string;
  /** Set flush right on the title row (a stat's current value). */
  total?: string;
  tone: Tone;
  /** Equipment metadata sits at the body's top right: the level it can be worn from (shared/loadout.ts wearLevel), red while unmet. */
  equipment?: { level: number; rarity: string; underLevel: boolean };
  lines: TipLine[];
}

export const STAT_NAMES: Record<ItemStat, string> = registerWords("tooltip stat names", "control", {
  power: "Power", shields: "Shields", armor: "Armour", haste: "Haste", crit: "Critical", impact: "Impact",
  siphon: "Siphon", recharge: "Recharge", feedback: "Feedback", tenacity: "Tenacity", erosion: "Erosion", maxFocus: "Composure",
  focusRegen: "Clarity", maxEnergy: "Capacity", energyRegen: "Current", strength: "Potency", endurance: "Persistence", stride: "Momentum",
}, names => Object.values(names));
const STAT_ORDER: readonly ItemStat[] = ["power", "shields", "armor", "haste", "crit", "impact", ...MOD_STATS];
export const SLOT_NAMES: Record<EquipmentSlot, string> = registerWords("tooltip slot names", "control", {
  REACTOR: "Reactor", MATRIX: "Matrix", CAPACITOR: "Capacitor", CONDUIT: "Conduit", PLATING: "Plating",
  DAMPENER: "Dampener", COOLANT: "Coolant", RELAY: "Relay", SERVOS: "Servos", OPTICS: "Optics", GYRO: "Gyro", STABILISER: "Stabiliser",
  MOD_1: "Mod 1", MOD_2: "Mod 2", MOD_3: "Mod 3", MOD_4: "Mod 4",
}, names => Object.values(names));
const SALVAGE_NAMES: Record<SalvageCategory, string> = registerWords("tooltip salvage names", "control", { SCRAP: "Scrap", CURIO: "Curio", TROPHY: "Trophy", ORE: "Ore" }, names => Object.values(names));
/** What a decor item is, by its category; a pet and its bed by their role. */
const DECOR_KIND_NAMES: Readonly<Record<DecorCategory | "PET_BED", string>> = registerWords("tooltip decor names", "control", {
  FURNITURE: "Furniture", LIGHTING: "Lighting", WALL: "Wall decoration", PLANTS: "Plant", RUGS: "Rug", PROPS: "Ornament",
  PETS: "Pet", PET_BED: "Pet bed", FIXTURES: "Ship fixture", ARCADE: "Arcade cabinet",
}, names => Object.values(names));
const decorKind = (item: DecorItem): string => DECOR_KIND_NAMES[item.role === "PET_BED" ? "PET_BED" : item.category];

/** The tip lines the tooltip builds from an item, an upgrade or a ship ability. */
const TIP_TEXT = copyTable("tooltip lines", "tooltip", {
  REPLACES: template((name: string) => `Replaces ${name}.`, ["Wren"]),
  BEGINS_QUEST: "Begins a quest",
  STACK_LIMIT: template((limit: number) => `Stack limit ${limit}`, [20]),
  SELLS_FOR: "Sells for",
  NO_SELL: "No sell value",
  BAG: template((slots: number) => `${slots} slot pack`, [8]),
  SHIP_HULL: "Ship hull",
  BLUEPRINT: template((kind: string) => `${kind} blueprint`, ["Engine"]),
  SHIP_BLUEPRINT: "Ship blueprint",
  ROOM_BLUEPRINT: "Room blueprint",
  LIGHTING_MOOD: "Lighting mood",
  QUEST_ITEM: "Quest item",
  TIER: template((tier: number) => `Tier ${tier}`, [1]),
  UNLOCKS: template((ability: string) => `Unlocks ${ability}`, ["Missile Volley"]),
  MISSILE_DAMAGE: "Missile damage",
  OPENS_SLOT: template((slot: number) => `Opens your hull's ability on slot ${slot}`, [3]),
  SLOT_STRENGTH: template((slot: number) => `Slot ${slot} ability strength`, [3]),
  GUNS: template((damage: string) => `Fires shots that deal ${damage} damage each.`, ["4"]),
  VOLLEY: template((missiles: number, damage: string) => `Fires ${missiles} homing missiles that deal ${damage} damage each.`, [3, "4"]),
  TAUNT: template((time: string, lead: string) => `Forces the target to attack you for ${time}, and puts your threat on it ${lead} above everyone's.`, ["6s", "10%"]),
  FLARE: template((cut: string) => `Cuts your threat on every enemy fighting you by ${cut}.`, ["50%"]),
  BULKHEAD: template((cut: string, time: string) => `You take ${cut} less damage for ${time}.`, ["40%", "8s"]),
  BARRIER: template((points: string, time: string) => `Absorbs the next ${points} damage the target takes, for ${time}.`, ["150", "10s"]),
  FIELD_REPAIR: template((points: string) => `Restores ${points} Shields to a friendly ship, or to you with none.`, ["120"]),
  EMP: template((time: string) => `Cancels the target's special while it winds up, and stops it from casting another for ${time}.`, ["6s"]),
  ION_SNARE: template((cut: string, time: string) => `Slows the target by ${cut} for ${time}. Bosses are immune.`, ["50%", "6s"]),
  JAMMER: template((time: string) => `Jams the target's electronics for ${time}, so it cannot move, fire or start a special. Bosses are immune.`, ["4s"]),
  SHIELD_CAPACITY: "Shield capacity",
  ARMOR: "Armor",
  PER_HIT: template((points: string) => `−${points} per hit`, ["4.5"]),
  FIRE_RATE: "Fire rate",
  PER_SECOND: template((shots: string) => `${shots}/s`, ["6.6"]),
  RANGE: "Range",
  ROCK_DAMAGE: "Damage to rocks",
  SCOOP_REACH: "Loot range",
  REQUIRES: template((name: string) => `Requires ${name}`, ["Wren"]),
  ROOM_CAPACITY: "Room capacity",
  ROOMS: template((rooms: number) => `${rooms} rooms`, [3]),
  GUN_DAMAGE: "Gun damage",
  UPGRADE: template((kind: string) => `${kind} upgrade`, ["Engine"]),
  HELM_DESIGN: "Helm design",
  ROOM_DESIGN: "Room design",
  LEVEL: template((level: number) => `Level ${level}`, [5]),
});

/** A loss recap's worth, defeat or ship: what the salvage dropped sells for (0 for unsellable finds), or null when nothing dropped. */
export function salvageDroppedWorth(items: Readonly<Record<string, number>>): number | null {
  let any = false, credits = 0;
  for (const [id, n] of Object.entries(items)) if (n > 0) { any = true; credits += (sellPrice(id) ?? 0) * n; }
  return any ? credits : null;
}

/** A price token marks a shortfall without repeating the amount in a separate warning. */
function priceLine(label: string, price: number, credits?: number): TipLine {
  return { text: label, value: { amount: price, unit: "CREDITS", state: credits !== undefined && credits < price ? "short" : "plain" } };
}

/** The tone an item's name is drawn in: its rarity, salvage's brass, or common's off-white for items without a rarity. */
export function itemTone(item: Item): Tone {
  if ("rarity" in item) return item.rarity.toLowerCase() as Tone;
  return item.kind === "SALVAGE" ? "salvage" : "common";
}

/** Who holds the weapon: what an ability's damage depends on besides the weapon itself. */
export interface Wielder {
  level: number;
  /** Part and mod item ids equipped. */
  equipment: readonly string[];
  /** Live combat state for launch-time costs, charge time and damage. */
  combat?: Pick<CombatView, "statuses">;
  now?: number;
}

/**
 * An ability as `wielder` carries it in `weaponItemId`, with the weapon type's range and the damage it deals now. Null
 * when the hand does not carry it: the bar a moment ahead of the hand after an equip.
 */
export function abilityTip(abilityId: string, weaponItemId: string | null, wielder: Wielder): Tip | null {
  const weapon = weaponItemId ? CONTENT.items[weaponItemId] : undefined;
  const kit = weapon?.kind === "WEAPON" ? resolveKit(weapon.id) : weaponItemId === null ? resolveKit(null) : undefined;
  const ability = kit?.abilities.find(({ id }) => id === abilityId);
  if (!kit || !ability) return null;
  const stats = characterStats(wielder.level, weapon?.kind === "WEAPON" ? { item: weapon.id } : null, wielder.equipment);
  const lines = abilityLines({ ability, kit, ...(wielder.combat ? { state: wielder.combat } : {}), now: wielder.now ?? 0, stats });
  return { art: { kind: "ability", id: abilityId }, title: ability.name, tone: "ability", lines };
}

export type EquipmentOwner = Pick<CharacterView, "level" | "equipment" | "weapon">;
interface ItemTipContext {
  count?: number;
  /** A vendor's asking price (shown instead of the sell value), and the captain's credits against it. */
  buyPrice?: number;
  credits?: number;
  /** Owner state identifies level requirements. */
  owner?: EquipmentOwner & Partial<Pick<CharacterView, "quests" | "completedQuestIds" | "unlocks">>;
  /** The food and drink running: a food's tip names the one it would replace. */
  foods?: readonly RunningFood[];
}

function statBonus(key: ItemStat, amount: number): string {
  return `+${hitNumber(amount)} ${STAT_NAMES[key]}`;
}
function statLines(stats: Readonly<Partial<Record<ItemStat, number>>>): TipLine[] {
  return STAT_ORDER.filter((key) => stats[key]).map((key) => ({ text: statBonus(key, stats[key]!) }));
}

/** Mods fit every mod socket; absent a target, compare with the first empty one, then Mod 1. */
export function gearSlot(item: Item | undefined, owner?: EquipmentOwner) {
  return item?.kind === "WEAPON" ? "WEAPON" as const : item?.kind === "PART" ? item.socket
    : item?.kind === "MOD" ? MOD_SOCKETS.find(socket => !owner?.equipment[socket]) ?? MOD_SOCKETS[0] : null;
}
export function fitsGearSlot(item: Item | undefined, slot: string): boolean {
  return item?.kind === "MOD" ? (MOD_SOCKETS as readonly string[]).includes(slot) : gearSlot(item) === slot;
}

/** Effective character stats after this swap; the build only, never running Foods. */
export function equipmentComparison(character: EquipmentOwner, itemId: string, target?: EquipmentSlot) {
  const item = CONTENT.items[itemId], slot = target && fitsGearSlot(item, target) ? target : gearSlot(item, character);
  if (!slot) return null;
  if (item?.kind === "MOD" && MOD_SOCKETS.some(socket => socket !== slot && character.equipment[socket]?.itemId === itemId)) return null;
  const equipped = slot === "WEAPON" ? character.weapon : character.equipment[slot];
  const worn = Object.entries(character.equipment).flatMap(([id, stack]) =>
    id === slot ? [itemId] : stack ? [stack.itemId] : []);
  const weapon = character.weapon ? { item: character.weapon.itemId } : null;
  const current = characterStats(character.level, weapon,
    Object.values(character.equipment).flatMap(stack => stack ? [stack.itemId] : []));
  const next = characterStats(character.level, slot === "WEAPON" ? { item: itemId } : weapon, worn);
  return { slot, equipped, current, next };
}

/** Everything a player reads hovering an item. */
export function itemTip(itemId: string, context: ItemTipContext = {}): Tip {
  const item = CONTENT.items[itemId];
  if (!item) return { art: null, title: itemId, tone: "muted", lines: [] };
  const count = context.count ?? 1;
  const lines: TipLine[] = [];
  const gear = item.kind === "WEAPON" || item.kind === "MOD" || item.kind === "PART" ? item : null;
  const wear = gear ? wearLevel(gear) ?? gear.level : 0, underLevel = context.owner !== undefined && context.owner.level < wear;
  const equipment = gear ? { level: wear, rarity: gear.rarity[0] + gear.rarity.slice(1).toLowerCase(), underLevel } : undefined;
  switch (item.kind) {
    case "WEAPON": {
      lines.push({ text: itemKind(itemId), tone: "muted" });
      lines.push(...statLines(itemStats(itemId)));
      lines.push({ text: "Abilities", tone: "heading" });
      for (const abilityId of item.abilities) lines.push({ text: CONTENT.abilities[abilityId]!.name, tone: "ability" });
      break;
    }
    case "MOD": {
      lines.push({ text: "Mod" });
      lines.push(...statLines(itemStats(itemId)));
      break;
    }
    case "PART": {
      lines.push({ text: SLOT_NAMES[item.socket] });
      lines.push(...statLines(itemStats(itemId)));
      break;
    }
    case "SALVAGE":
      lines.push({ text: SALVAGE_NAMES[item.category] });
      break;
    case "CONSUMABLE": {
      const effect = item.effect;
      lines.push({ text: consumableType(effect), tone: effect.kind === "FOOD" ? "accent" : undefined },
        { text: `${consumableEffectText(effect)}`, tone: "good" });
      if (effect.kind === "FOOD" && context.foods) {
        const replaced = foodReplaced(context.foods, itemId);
        if (replaced) lines.push({ text: say(TIP_TEXT, "REPLACES", CONTENT.items[replaced.itemId]?.name ?? replaced.itemId), tone: "bad" });
      }
      break;
    }
    case "BAG":
      lines.push({ text: itemKind(itemId) });
      break;
    case "HULL": {
      const hull = CONTENT.ships[item.hull]!;
      lines.push({ text: itemKind(itemId) },
        { text: `“${hull.flavor}”`, tone: "flavor" });
      break;
    }
    case "BLUEPRINT": {
      const upgrade = CONTENT.upgrades[item.upgrade];
      lines.push({ text: itemKind(itemId), right: upgrade ? upgradeTier(upgrade) : undefined });
      if (upgrade) lines.push(...upgradeLines(upgrade, "muted", context.owner?.level));
      const needs = context.owner?.unlocks ? blueprintRequirement(itemId, context.owner.unlocks) : null;
      if (needs) lines.push({ text: say(TIP_TEXT, "REQUIRES", needs.name), tone: "bad" });
      break;
    }
    case "ROOM_BLUEPRINT": case "MOOD":
      lines.push({ text: itemKind(itemId) });
      break;
    case "QUEST": {
      lines.push({ text: itemKind(itemId), tone: "accent" });
      const quest = questStartedBy(itemId), owner = context.owner;
      if (quest && !owner?.quests?.some(entry => entry.questId === quest.id) && !owner?.completedQuestIds?.includes(quest.id))
        lines.push({ text: TIP_TEXT.BEGINS_QUEST, tone: "accent" });
      break;
    }
    case "DECOR":
      lines.push({ text: itemKind(itemId) });
      break;
  }
  const limit = stackLimit(itemId);
  if (limit > 1) lines[0]!.right = say(TIP_TEXT, "STACK_LIMIT", limit);
  if (item.flavor) lines.push({ text: `“${item.flavor}”`, tone: "flavor" });
  if (item.kind === "QUEST") return { art: { kind: "item", id: itemId }, title: item.name, tone: itemTone(item), lines };
  if (context.buyPrice !== undefined) lines.push(priceLine("Costs", context.buyPrice, context.credits));
  else {
    const each = sellPrice(itemId);
    if (each !== null) lines.push({ text: TIP_TEXT.SELLS_FOR,
      value: { amount: each * count, unit: "CREDITS", ...(count > 1 ? { each } : {}) } });
    else lines.push({ text: TIP_TEXT.NO_SELL, tone: "muted" });
  }
  return { art: { kind: "item", id: itemId }, title: item.name, tone: itemTone(item), equipment, lines };
}

/**
 * What kind of thing an item is, in a few words: its socket for a part, its type for a weapon,
 * the upgrade it unlocks for a blueprint. A reward's and a loot row's line under its name; the tooltip says the rest.
 */
export function itemKind(itemId: string): string {
  const item = CONTENT.items[itemId];
  if (!item) return "";
  switch (item.kind) {
    case "WEAPON": return CONTENT.weaponTypes[item.type]?.name ?? item.type;
    case "MOD": return "Mod";
    case "PART": return SLOT_NAMES[item.socket];
    case "SALVAGE": return SALVAGE_NAMES[item.category];
    case "CONSUMABLE": return consumableType(item.effect);
    case "BAG": return say(TIP_TEXT, "BAG", item.slots);
    case "HULL": return CONTENT.ships[item.hull]?.modelName ?? TIP_TEXT.SHIP_HULL;
    case "BLUEPRINT": {
      const upgrade = CONTENT.upgrades[item.upgrade];
      return upgrade ? say(TIP_TEXT, "BLUEPRINT", UPGRADE_KIND_NAMES[upgrade.kind]) : TIP_TEXT.SHIP_BLUEPRINT;
    }
    case "ROOM_BLUEPRINT": return TIP_TEXT.ROOM_BLUEPRINT;
    case "MOOD": return TIP_TEXT.LIGHTING_MOOD;
    case "QUEST": return TIP_TEXT.QUEST_ITEM;
    case "DECOR": return decorKind(item);
  }
}

/** Upgrade kind names shared by customization and tooltips. */
export const UPGRADE_KIND_NAMES: Readonly<Record<UpgradeKind, string>> = registerWords("upgrade kind names", "control", {
  DAMAGE: "Damage", FIRE_RATE: "Fire rate", SHIELDS: "Shields", ARMOR: "Armor", RANGE: "Range", SPEED: "Speed", ACCEL: "Accel",
  BRAKES: "Brakes", WARP: "Warp", MINING: "Mining", SCOOP: "Loot", CABIN: "Cabin", MISSILES: "Missiles",
  MODULE_1: "Module", MODULE_2: "Module", MODULE_3: "Module",
}, names => Object.values(names));
/** Tier zero represents stock hardware rather than a purchased upgrade. */
export const upgradeTier = (upgrade: Pick<ShipUpgrade, "tier">) =>
  upgrade.tier === 0 ? "Stock" : say(TIP_TEXT, "TIER", upgrade.tier);

function shipAbilitySentence(effect: ShipAbilityEffect): string {
  switch (effect.kind) {
    case "GUNS": return say(TIP_TEXT, "GUNS", tenths(effect.damage));
    case "VOLLEY": return say(TIP_TEXT, "VOLLEY", effect.missiles, tenths(effect.damage));
    case "TAUNT": return say(TIP_TEXT, "TAUNT", seconds(effect.seconds), percent(effect.lead));
    case "FLARE": return say(TIP_TEXT, "FLARE", percent(1 - effect.kept));
    case "BULKHEAD": return say(TIP_TEXT, "BULKHEAD", percent(1 - effect.kept), seconds(effect.seconds));
    case "BARRIER": return say(TIP_TEXT, "BARRIER", String(Math.round(effect.absorb)), seconds(effect.seconds));
    case "FIELD_REPAIR": return say(TIP_TEXT, "FIELD_REPAIR", String(Math.round(effect.restore)));
    case "EMP": return say(TIP_TEXT, "EMP", seconds(effect.lockout));
    case "ION_SNARE": return say(TIP_TEXT, "ION_SNARE", percent(1 - effect.kept), seconds(effect.seconds));
    case "JAMMER": return say(TIP_TEXT, "JAMMER", seconds(effect.seconds));
  }
}

function shipAbilityLines(effect: ShipAbilityEffect, range: number, cooldown: number): TipLine[] {
  return [...abilityHeader({ costs: [], targeting: SHIP_ABILITIES[effect.kind].target === "SELF" ? "Self" : say(ABILITY_TEXT, "RANGE", distanceText(range)),
    delivery: effect.kind === "GUNS" ? "Auto" : "Instant",
    recovery: effect.kind === "GUNS" ? say(ABILITY_TEXT, "INTERVAL", seconds(effect.interval, "hundredths")) : cooldown ? say(ABILITY_TEXT, "COOLDOWN", seconds(cooldown)) : undefined }),
  { text: shipAbilitySentence(effect) }];
}

/** A flat upgrade's amount as players read it, in its stat's own unit: "+100m", "+20m/s", "+15m/s²". */
function flatAmountText(kind: (typeof FLAT_UPGRADE_KINDS)[number], amount: number): string {
  return kind === "RANGE" || kind === "SCOOP" ? `+${distanceText(amount, "space")}` : `+${amountDigits(amount)}${FLIGHT_TUNING[UPGRADE_FLIGHT[kind]![0]!].unit}`;
}

/**
 * What a tier does: its stat's name, the value it brings that stat to (at `level`, the captain's, for the stats owner
 * power scales) and its gain over stock: a flat kind's amount in its unit, any other's percent.
 */
export function upgradeLines(upgrade: ShipUpgrade, tone: Tone = "good", level = 1): TipLine[] {
  const gain = upgrade.gain ?? 1, kind = upgrade.kind;
  const change = isFlatKind(kind) ? flatAmountText(kind, upgrade.amount ?? 0) : `+${percent(gain - 1, "tenths")}`;
  const stat = (text: string, amount: string): TipLine => ({ text, right: `${amount} (${change})`, tone, rightTone: tone });
  const lines: TipLine[] = [];
  switch (kind) {
    case "SPEED": case "ACCEL": case "BRAKES": case "WARP": {
      const flight = { ...SHIP_STOCK.flight };
      applyFlightUpgrades(flight, [upgrade]);
      for (const key of UPGRADE_FLIGHT[kind] ?? []) {
        const speed = key === "maxSpeed" ? shipSpeed(flight[key]) : null;
        lines.push(stat(FLIGHT_TUNING[key].label, speed ? `${speed.value}${speed.unit}` : `${tenths(flight[key])}${FLIGHT_TUNING[key].unit}`));
      }
      break;
    }
    case "DAMAGE": lines.push(stat(TIP_TEXT.GUN_DAMAGE, tenths(shipGuns(level, [upgrade]).damage))); break;
    case "FIRE_RATE": lines.push(stat(TIP_TEXT.FIRE_RATE, say(TIP_TEXT, "PER_SECOND", tenths(1 / shipGuns(level, [upgrade]).interval)))); break;
    case "SHIELDS": lines.push(stat(TIP_TEXT.SHIELD_CAPACITY, String(Math.round(shipDefense(level, [upgrade]).shields)))); break;
    case "ARMOR": lines.push({ text: TIP_TEXT.ARMOR, right: say(TIP_TEXT, "PER_HIT", tenths(shipDefense(level, [upgrade]).armor)), tone, rightTone: tone }); break;
    case "RANGE": lines.push(stat(TIP_TEXT.RANGE, distanceText(shipGuns(level, [upgrade]).range, "space"))); break;
    case "MINING": lines.push(stat(TIP_TEXT.ROCK_DAMAGE, tenths(shipGuns(level, []).damage * gain))); break;
    case "SCOOP": lines.push(stat(TIP_TEXT.SCOOP_REACH, distanceText(REACH.scoop.metres + (upgrade.amount ?? 0)))); break;
    case "CABIN": lines.push({ text: TIP_TEXT.ROOM_CAPACITY, right: say(TIP_TEXT, "ROOMS", upgrade.capacity ?? 0), tone, rightTone: tone }); break;
    case "MISSILES": {
      // Tier 1 learns the volley, so it shows the whole ability; a higher tier shows the missile damage it brings.
      const volley = shipAbility(MISSILE_VOLLEY, level, [upgrade]);
      if (upgrade.tier === 1) lines.push({ text: say(TIP_TEXT, "UNLOCKS", volley.name), tone },
        ...shipAbilityLines(moduleEffect(volley), shipAbilityRange(volley, SHIP_STOCK.guns), volley.cooldown));
      else if (volley.kind === "VOLLEY") lines.push(stat(TIP_TEXT.MISSILE_DAMAGE, tenths(volley.damage)));
      break;
    }
    case "MODULE_1": case "MODULE_2": case "MODULE_3": {
      // Tier 1 opens the slot; a higher tier strengthens whatever ability the flown hull carries there.
      const slot = MODULE_KINDS.indexOf(kind) + 3;
      if (upgrade.tier === 1) lines.push({ text: say(TIP_TEXT, "OPENS_SLOT", slot), tone });
      else lines.push({ text: say(TIP_TEXT, "SLOT_STRENGTH", slot), right: change, tone, rightTone: tone });
      break;
    }
    default: kind satisfies never;
  }
  if (upgrade.text) lines.push({ text: upgrade.text, tone: "muted" });
  return lines;
}

/** The upgrade a blueprint item cannot be learned before (the tier below it, not yet learned), or null: it may be used now, or it is no blueprint. */
export function blueprintRequirement(itemId: string, unlocks: Pick<Unlocks, "UPGRADE">): ShipUpgrade | null {
  const item = CONTENT.items[itemId];
  if (item?.kind !== "BLUEPRINT" || unlocks.UPGRADE.includes(item.upgrade)) return null;
  return upgradeRequirement(item.upgrade, new Set(unlocks.UPGRADE));
}

/** An owned customization option, without a purchase or inventory-use action. */
export function unlockTip(kind: UnlockKind, id: string, level?: number): Tip {
  const lines: TipLine[] = [];
  let title = id, art: Tip["art"] = null;
  if (kind === "HULL") {
    const hull = CONTENT.ships[id];
    if (hull) {
      title = hull.name;
      art = { kind: "icon", id: hullIcon(hull.id) };
      lines.push({ text: hull.modelName }, { text: `“${hull.flavor}”`, tone: "flavor" });
      // Its three abilities, as an owner of `level` flies it.
      for (const abilityId of hull.abilities) {
        const ability = shipAbility(abilityId, level ?? 1, []);
        lines.push({ text: ability.name, tone: "accent" }, ...shipAbilityLines(moduleEffect(ability), shipAbilityRange(ability, SHIP_STOCK.guns), ability.cooldown));
      }
    }
  } else if (kind === "UPGRADE") {
    const upgrade = CONTENT.upgrades[id];
    if (upgrade) {
      title = upgrade.name;
      art = { kind: "upgrade", id: upgrade.id };
      lines.push({ text: say(TIP_TEXT, "UPGRADE", UPGRADE_KIND_NAMES[upgrade.kind]), right: upgradeTier(upgrade) }, ...upgradeLines(upgrade, "good", level));
    }
  } else if (kind === "ROOM") {
    title = unlockName(kind, id);
    const blueprint = itemOfUnlock(kind, id);
    art = blueprint ? { kind: "item", id: blueprint.id } : null;
    const room = CONTENT.rooms[id];
    if (room) {
      const styles = room.styles.length, doors = room.ports.length;
      lines.push({ text: room.role === "HELM" ? TIP_TEXT.HELM_DESIGN : TIP_TEXT.ROOM_DESIGN },
        { text: room.description, tone: "muted" },
        { text: `${doors} ${doors === 1 ? "door" : "doors"}, ${styles} ${styles === 1 ? "style" : "styles"}` });
    }
  } else if (kind === "MOOD") {
    title = unlockName(kind, id);
    const scheme = itemOfUnlock(kind, id);
    art = scheme ? { kind: "item", id: scheme.id } : null;
    lines.push({ text: TIP_TEXT.LIGHTING_MOOD });
  } else {
    const item = CONTENT.items[id];
    if (item) {
      title = unlockName(kind, id);
      art = { kind: "item", id };
      lines.push({ text: item.kind === "DECOR" && item.pet ? "Pet" : itemKind(id) });
      if (item.flavor) lines.push({ text: `“${item.flavor}”`, tone: "flavor" });
    }
  }
  return { art, title, tone: "common", lines };
}

export function shipAbilityTip(slot: AbilitySlotView): Tip {
  return { art: { kind: "icon", id: SHIP_ABILITIES[slot.kind].icon }, title: slot.name, tone: "ability",
    lines: shipAbilityLines(slot, slot.range, slot.cooldownMs / 1000) };
}

/** The tooltip's lines as plain text, one per row: the world tip's redraw key, and what tests read. */
export function tipText(tip: Tip): string {
  return [tip.total ? `${tip.title}  ${tip.total}` : tip.title, ...(tip.equipment ? [tip.equipment.rarity, say(TIP_TEXT, "LEVEL", tip.equipment.level)] : []), ...tip.lines.map((line) => [
    line.text, line.right ?? "", line.value ? `${amountWords(line.value.amount, line.value.unit)}${line.value.each !== undefined ? ` (${amountDigits(line.value.each)} each)` : ""}` : "",
  ].filter(Boolean).join("  "))].join("\n");
}

// ---------------------------------------------------------------------------------------------------- view

/**
 * Where each kind of tip stands, as data: a window's tips stand on its outer side at the hovered thing's height, crossing
 * to the inner side or over the window only when the outer side has no room. A row lists a placement's spots in
 * preference order; the first that fits and clears the HUD wins, and `id` is the spot's identity across a hover (the side
 * the tip last stood on is kept, rather than flipping about the pointer).
 * - `side`: ABOVE or BELOW `of`; LEFT or RIGHT of it; OUTER the side of `of` nearer the screen's middle, INNER the other;
 *   CORNER the viewport's bottom right, standing on the bags where they sit there (world tips); FAR_SIDE the
 *   side of the source away from `away` (a chart marker's tip, which never covers the place it stands in for).
 * - `of`: the hovered thing (SOURCE) or the window or bar that holds it (GROUP).
 * - `across`: for ABOVE and BELOW, where the tip lines up: on the source's middle, or flush with the group's right edge.
 * - `along`: for the sides, the height the tip takes: its top on the source's top, its bottom on the source's bottom or the
 *   group's bottom. `SLIDE` lets it move up or down to clear the HUD (but never changes side).
 * - `rank`: a row with ranks keeps its spots in that order whatever the pointer did (a window's tips never flip); one
 *   without keeps the side the tip last stood on.
 * A row's `clears` lists what its tip must not cover: the hovered thing, the marker it stands for, and the bags or the
 * action bars only for their own tips, so a sweep along either never hides the next slot.
 */
export type TipPlacement = "world" | "inventory" | "bar" | "panel" | "control" | "marker";
export type TipClears = "SOURCE" | "AWAY" | "BAGS" | "BARS";
export interface TipSpot {
  id: number;
  side: "ABOVE" | "BELOW" | "LEFT" | "RIGHT" | "OUTER" | "INNER" | "CORNER" | "FAR_SIDE";
  of: "SOURCE" | "GROUP" | "VIEWPORT";
  across?: "SOURCE_MIDDLE" | "GROUP_END";
  along?: "SOURCE_TOP" | "SOURCE_BOTTOM" | "GROUP_BOTTOM" | "SLIDE";
  rank?: number;
}
export interface TipRow { spots: readonly TipSpot[]; clears: readonly TipClears[] }
export const TIP_PLACEMENT: Readonly<Record<TipPlacement | "away", TipRow>> = {
  /** Over nothing in particular: the viewport's corner. */
  world: { clears: ["SOURCE", "AWAY"], spots: [{ id: 0, side: "CORNER", of: "VIEWPORT" }] },
  /** A tip for a marker standing in for a place elsewhere: on the marker's far side from that place (id -1: never kept). */
  away: { clears: ["SOURCE", "AWAY"], spots: [{ id: -1, side: "FAR_SIDE", of: "SOURCE" }] },
  /** The bags: above their own window, then beside it. */
  inventory: { clears: ["SOURCE", "AWAY", "BAGS"], spots: [
    { id: 0, side: "ABOVE", of: "GROUP", across: "GROUP_END" },
    { id: 1, side: "LEFT", of: "GROUP", along: "GROUP_BOTTOM" },
    { id: 2, side: "RIGHT", of: "GROUP", along: "GROUP_BOTTOM" },
  ] },
  /** An action bar: above it over the slot, then beside it. */
  bar: { clears: ["SOURCE", "AWAY", "BARS"], spots: [
    { id: 0, side: "ABOVE", of: "GROUP", across: "SOURCE_MIDDLE" },
    { id: 1, side: "LEFT", of: "GROUP", along: "SOURCE_BOTTOM" },
    { id: 2, side: "RIGHT", of: "GROUP", along: "SOURCE_BOTTOM" },
  ] },
  /** A window's tips: its outer side, then its inner side, then over the source. */
  panel: { clears: ["SOURCE", "AWAY"], spots: [
    { id: 2, side: "OUTER", of: "GROUP", along: "SLIDE", rank: 0 },
    { id: 3, side: "INNER", of: "GROUP", along: "SLIDE", rank: 4 },
    { id: 0, side: "BELOW", of: "SOURCE", across: "SOURCE_MIDDLE", rank: 8 },
    { id: 1, side: "ABOVE", of: "SOURCE", across: "SOURCE_MIDDLE", rank: 8 },
  ] },
  /** A lone control: above it, below it, then beside it. */
  control: { clears: ["SOURCE", "AWAY"], spots: [
    { id: 0, side: "ABOVE", of: "SOURCE", across: "SOURCE_MIDDLE" },
    { id: 1, side: "BELOW", of: "SOURCE", across: "SOURCE_MIDDLE" },
    { id: 2, side: "OUTER", of: "SOURCE", along: "SOURCE_TOP" },
    { id: 3, side: "INNER", of: "SOURCE", along: "SOURCE_TOP" },
  ] },
  /** A chart marker or other thing standing alone: beside it, then below and above. */
  marker: { clears: ["SOURCE", "AWAY"], spots: [
    { id: 2, side: "OUTER", of: "SOURCE", along: "SOURCE_TOP" },
    { id: 3, side: "INNER", of: "SOURCE", along: "SOURCE_TOP" },
    { id: 0, side: "BELOW", of: "SOURCE", across: "SOURCE_MIDDLE" },
    { id: 1, side: "ABOVE", of: "SOURCE", across: "SOURCE_MIDDLE" },
  ] },
};

type Candidate = { x: number; y: number; side: number };
/** Everything the choice reads, in CSS px: the viewport, the tip's size and what the page holds. */
export interface TipFrame {
  width: number; height: number; margin: number; gap: number; w: number; h: number;
  placement: TipPlacement;
  /** The hovered thing, the window or bar holding it, the marker's own place (an `away` tip), the bags, and every action bar. */
  source: TipBounds | null; group: TipBounds | null; away: TipBounds | null; bags: TipBounds | null;
  bars: readonly TipBounds[];
  /** The side the tip last stood on in this hover (-1 none). */
  lastSide: number;
}
/** What the placement's row says its tip must clear, present on the page. */
export function tipObstacles(frame: Pick<TipFrame, "placement" | "away" | "source" | "bags" | "bars">): TipBounds[] {
  const row = TIP_PLACEMENT[frame.placement], held = { SOURCE: frame.source, AWAY: frame.away, BAGS: frame.bags };
  const out: TipBounds[] = [];
  for (const clear of row.clears) {
    if (clear === "BARS") out.push(...frame.bars);
    else if (held[clear]) out.push(held[clear]!);
  }
  return out;
}
/** The row's candidate positions (before clamping to the viewport), in preference order. */
function spotsOf(row: TipRow, frame: TipFrame, bottom: number, obstacles: readonly TipBounds[]): Candidate[] {
  const { width, margin, gap, w, h, source, group, away, bags } = frame, right = width - margin - w;
  const out: Candidate[] = [];
  if (frame.placement === "world" && row === TIP_PLACEMENT.world) {
    // The corner keeps clear of the bags where they sit there.
    let foot = frame.height - margin;
    if (bags && bags.right > right && bags.top > frame.height / 2) foot = Math.min(foot, bags.top - gap);
    return [{ x: right, y: foot - h, side: 0 }];
  }
  if (!source) return out;
  if (away) {
    const spot = TIP_PLACEMENT.away.spots[0]!;
    const dx = source.left + source.right - away.left - away.right, dy = source.top + source.bottom - away.top - away.bottom;
    if (Math.abs(dx) >= Math.abs(dy)) out.push({ x: dx > 0 ? source.right + gap : source.left - gap - w, y: (source.top + source.bottom - h) / 2, side: spot.id });
    else out.push({ x: (source.left + source.right - w) / 2, y: dy > 0 ? source.bottom + gap : source.top - gap - h, side: spot.id });
    return out;
  }
  const whole = group ?? source;
  for (const spot of row.spots) {
    const of = spot.of === "GROUP" ? whole : source;
    const middle = (source.left + source.right - w) / 2;
    if (spot.side === "ABOVE" || spot.side === "BELOW") {
      out.push({ x: spot.across === "GROUP_END" ? whole.right - w : middle, y: spot.side === "ABOVE" ? of.top - gap - h : of.bottom + gap, side: spot.id });
      continue;
    }
    // The outer side is the one nearer the screen's middle: the right of a window on the left half.
    const towardsMiddle = (of.left + of.right) / 2 < width / 2;
    const toRight = spot.side === "RIGHT" ? true : spot.side === "LEFT" ? false : (spot.side === "OUTER") === towardsMiddle;
    const x = toRight ? of.right + gap : of.left - gap - w;
    const heights = spot.along === "SLIDE"
      ? [source.top, margin, bottom, ...obstacles.flatMap(rect => [rect.top - gap - h, rect.bottom + gap])]
      : [spot.along === "SOURCE_BOTTOM" ? source.bottom - h : spot.along === "GROUP_BOTTOM" ? whole.bottom - h : source.top];
    for (const y of heights) out.push({ x, y, side: spot.id });
  }
  return out;
}
/**
 * The spot a tip of size `w` by `h` takes: the row's first spot that fits and clears, each axis kept to the preferred line
 * so a tip pushed clear of an obstacle keeps its alignment. Null when nothing fits.
 */
export function choosePlacement(frame: TipFrame): Candidate | null {
  const { width, height, margin, gap, w, h, placement, lastSide } = frame;
  const row = TIP_PLACEMENT[placement], right = width - margin - w, bottom = height - margin - h;
  const obstacles = tipObstacles(frame);
  const candidates: Candidate[] = [];
  const add = (x: number, y: number, side = -1) => candidates.push({
    x: Math.max(margin, Math.min(right, x)), y: Math.max(margin, Math.min(bottom, y)), side,
  });
  const ranks = new Map<number, number>();
  for (const spot of row.spots) if (spot.rank !== undefined) ranks.set(spot.id, spot.rank);
  const ranked = ranks.size > 0;
  for (const spot of spotsOf(row, frame, bottom, obstacles)) add(spot.x, spot.y, spot.side);
  const preferred = candidates[0] ?? { x: right, y: bottom };
  const xs = [margin, right, preferred.x], ys = [margin, bottom, preferred.y];
  for (const rect of obstacles) {
    xs.push(rect.left - gap - w, rect.right + gap);
    ys.push(rect.top - gap - h, rect.bottom + gap);
  }
  for (const x of xs) for (const y of ys) add(x, y);
  const overlaps = (x: number, y: number, rect: TipBounds) =>
    x < rect.right + gap && x + w > rect.left - gap && y < rect.bottom + gap && y + h > rect.top - gap;
  let best = Infinity, chosen: Candidate | null = null;
  for (const candidate of candidates) {
    const { x, y, side } = candidate;
    if (x < 0 || y < 0 || x + w > width || y + h > height) continue;
    if (obstacles.some(rect => overlaps(x, y, rect))) continue;
    const score = (ranked ? (ranks.get(side) ?? 8) * width * height : 0)
      + (side === lastSide && side !== -1 && !ranked ? -width * height / 2 : 0)
      + (side !== -1 ? 0 : width + height)
      + Math.abs(x - preferred.x) + Math.abs(y - preferred.y);
    if (score < best) { best = score; chosen = candidate; }
  }
  return chosen;
}

/** Every scene acquires the same viewport-mounted tooltip; panels never own its DOM or placement. */
const tooltips = new WeakMap<Document, TooltipView>();
export type Tooltip = TooltipView;
export function getTooltip() {
  let tooltip = tooltips.get(document);
  if (!tooltip) {
    tooltip = new TooltipView(document);
    tooltips.set(document, tooltip);
  }
  return tooltip;
}
/** What a finger's tap or hold shows: `hold` tips wait for the finger to rest (a control whose tap acts at once). */
interface Inspected { show(): void; hide(): void; hold: boolean }
const inspected = new WeakMap<Element, Inspected>();
/** The element whose tip a finger opened and still holds, and whether the tap now under way is the one that opened it. */
let fingered: Element | null = null, opening = false;
const inspectedAt = (target: EventTarget | null) => {
  let element = target instanceof Element ? target : null;
  while (element && !inspected.has(element)) element = element.parentElement;
  return element;
};
let fingersWatched = false;
/**
 * A finger has no hover (input/touch.ts keeps a touch's stand-in mouse events from playing one): a tap on what
 * `inspectable` wired shows its tip, which stays until a tap lands elsewhere; a hold shows the tip of what
 * `holdInspectable` wired.
 */
function watchFingers() {
  if (fingersWatched) return;
  fingersWatched = true;
  const point = (element: Element | null, held: boolean) => {
    const entry = element && inspected.get(element);
    const shows = !!entry && entry.hold === held;
    // The tip a finger opened goes when it lands elsewhere, and when it lands here in the way that does not show it (a
    // tile tapped while its held tip stands).
    if (fingered && (fingered !== element || !shows)) inspected.get(fingered)?.hide();
    opening = shows && fingered !== element;
    fingered = shows ? element : null;
    if (shows) entry.show();
  };
  document.addEventListener("pointerdown", event => { if (event.pointerType === "touch") point(inspectedAt(event.target), false); }, true);
  document.addEventListener("longpress", event => point(inspectedAt(event.target), true), true);
}
/** Whether the tap now landing on `element` is the one that opened its tip: a finger's first tap reads, its second acts. */
export function tipOpenedByTap(element: Element): boolean {
  return opening && fingered === element;
}
/**
 * Wires `element`'s tip to the pointer and keyboard focus: `show` when either arrives; `hide` when the pointer leaves, or
 * when focus leaves while the pointer is elsewhere and this tip is still the one shown. A clicked control loses focus to
 * the game at the next key press (Shift to compare among them): that is not the pointer leaving it, nor may it hide the
 * tip of whatever the pointer has moved on to. A finger's tap shows it.
 */
export function inspectable(element: HTMLElement, show: () => void, hide: () => void) {
  element.addEventListener("mouseenter", show);
  element.addEventListener("focusin", show);
  element.addEventListener("mouseleave", hide);
  element.addEventListener("focusout", event => {
    if (event.relatedTarget instanceof Node && element.contains(event.relatedTarget)) return;
    if (!element.matches(":hover") && getTooltip().showing === element) hide();
  });
  inspected.set(element, { show, hide, hold: false });
  watchFingers();
}
/** A control whose own hover shows its tip and whose tap acts at once (an ability tile): a finger held on it shows the tip. */
export function holdInspectable(element: HTMLElement, show: () => void, hide: () => void) {
  inspected.set(element, { show, hide, hold: true });
  watchFingers();
}

type TipBounds = Pick<DOMRectReadOnly, "left" | "top" | "right" | "bottom">;

class TooltipView {
  readonly root = h("div.hud-tip", { id: "shared-tooltip", hidden: true });
  private readonly comparison = h("div.hud-tip-comparisons", { id: "shared-tooltip-comparison", hidden: true });
  private anchor: Element | null = null;
  private worldKey = "";
  private frame = 0;
  private target: Element | TipBounds | null = null;
  private away: Element | null = null;
  private context: Element | null = null;
  private placement: TipPlacement = "world";
  private side = -1;
  private geometry = "";
  /** The HUD bars a tip steers clear of, found when the tip is drawn and again if one leaves the page, not on every frame it follows. */
  private bars: Element[] | null = null;
  get showing(): Element | null {
    return this.root.hidden ? null : this.anchor;
  }
  /** One producer's nullable hover callback remembers its source for scoped leave events. */
  bind() {
    let source: Element | null = null;
    return (anchor: Element | null, tip: Tip | null, comparisons: readonly Tip[] = []) => {
      if (anchor && tip) {
        source = anchor;
        this.show(anchor, tip, anchor, { comparisons });
      } else {
        if (source) this.hide(source);
        source = null;
      }
    };
  }

  constructor(private readonly document: Document) {
    document.body.append(this.root);
    const hintAnchor = (target: EventTarget | null) =>
      target instanceof Element ? target.closest("[data-hint]") : null;
    const showHint = (anchor: Element | null) => {
      const hint = anchor?.getAttribute("data-hint");
      if (anchor && hint && this.showing !== anchor) {
        const [title = "", ...lines] = hint.split("\n");
        this.show(anchor, { art: null, title, tone: "common", lines: lines.filter(Boolean).map(text => ({ text })) });
      }
    };
    const hideHint = (event: Event, next: EventTarget | null) => {
      const anchor = hintAnchor(event.target);
      if (anchor && !(next instanceof Node && anchor.contains(next))) this.hide(anchor);
    };
    document.addEventListener("pointerover", event => showHint(hintAnchor(event.target)));
    document.addEventListener("pointerout", event => hideHint(event, event.relatedTarget));
    document.addEventListener("focusin", event => {
      const anchor = hintAnchor(event.target);
      if (anchor?.matches(":focus-visible")) showHint(anchor);
    });
    // A hint's control giving up focus under the pointer (the game taking keys back) keeps its hint.
    document.addEventListener("focusout", event => {
      if (!hintAnchor(event.target)?.matches(":hover")) hideHint(event, event.relatedTarget);
    });
  }

  /**
   * `target` separates a chart marker's geometry from the chart that owns its leave events. `away`: the place a displaced
   * marker stands for; the tip takes the marker's far side from it and never covers it.
   */
  show(anchor: Element, tip: Tip, target: Element | TipBounds = anchor,
    { comparisons = [], away = null }: { comparisons?: readonly Tip[]; away?: Element | null } = {}) {
    this.releaseAnchor();
    // A hint names its own control and stands over it; item tips stand beside their window, and every tip in a context
    // menu stands beside the menu, never over its rows.
    const hint = anchor.hasAttribute("data-hint"), bar = anchor.closest(".hud-bar, .space-bar");
    const inventory = !hint && anchor.closest(".bags-panel");
    const panel = anchor.closest(".party-menu") ?? (!hint && anchor.closest(".panel"));
    const placement: TipPlacement = target !== anchor ? "marker" : bar ? "bar" : inventory ? "inventory" : panel ? "panel" : "control";
    const context = target !== anchor ? anchor : bar || inventory || panel || anchor;
    if (context !== this.context || placement !== this.placement) this.side = -1;
    this.context = context;
    this.placement = placement;
    this.target = target;
    this.away = target !== anchor ? away : null;
    anchor.setAttribute("data-tooltip-source", "");
    this.anchor = anchor;
    this.worldKey = "";
    this.render(tip, comparisons);
  }
  /** World content never replaces a live interface tooltip. */
  world(tip: Tip) {
    if (this.anchor && (!this.anchor.isConnected || !this.anchor.checkVisibility({ checkVisibilityCSS: true }))) this.hide(this.anchor);
    if (this.anchor) return;
    const key = `${tip.tone}\n${tipText(tip)}`;
    if (this.placement !== "world") this.side = -1;
    this.placement = "world";
    this.context = null;
    this.target = null;
    this.away = null;
    if (key === this.worldKey && !this.root.hidden) return;
    this.worldKey = key;
    this.render(tip);
  }
  hideWorld() {
    if (!this.worldKey) return;
    this.worldKey = "";
    if (!this.anchor) this.hide();
  }
  private releaseAnchor() {
    if (!this.anchor) return;
    this.anchor.removeAttribute("data-tooltip-source");
  }
  private renderContent(root: HTMLElement, tip: Tip) {
    const icon = tip.art ? h("span.tip-icon") : null;
    if (icon && tip.art) {
      const item = tip.art.kind === "item" ? CONTENT.items[tip.art.id] : undefined;
      icon.innerHTML = item ? itemArtHtml(item) : tip.art.kind === "icon" ? iconArtHtml(tip.art.id)
        : tip.art.kind === "upgrade" ? upgradeArtHtml(CONTENT.upgrades[tip.art.id]!) : abilityArtHtml(tip.art.id);
    }
    const rows = tip.lines.map((line) => {
      const text = h("span.tip-text", null, line.text);
      if (line.colour) {
        const key = h("i.tip-source-key");
        key.style.backgroundColor = line.colour;
        text.prepend(key);
      }
      const row = h(`div.tip-line${line.tone ? `.tone-${line.tone}` : ""}`, null, text);
      if (line.right) row.append(h(`span.right.tone-${line.rightTone ?? "muted"}`, null, line.right));
      if (line.value) row.append(h("span.tip-value", null,
        value(line.value.amount, line.value.unit, { state: line.value.state }),
        line.value.each !== undefined ? h("span.tone-muted", null, `(${amountDigits(line.value.each)} each)`) : null));
      return row;
    });
    root.replaceChildren(
      h("div.tip-head", null, icon, h(`strong.tip-title.tone-${tip.tone}`, null, tip.title),
        tip.total ? h(`strong.tip-total.tone-${tip.tone}`, null, tip.total) : null),
      ...(tip.equipment ? [h("div.tip-body", null,
        h("div.tip-equipment", null,
          h(`span.tone-${tip.tone}`, null, tip.equipment.rarity),
          h(`span.tone-${tip.equipment.underLevel ? "bad" : "muted"}`, null, say(TIP_TEXT, "LEVEL", tip.equipment.level))), ...rows)] : rows),
    );
  }
  private render(tip: Tip, comparisons: readonly Tip[] = []) {
    this.renderContent(this.root, tip);
    this.comparison.hidden = !comparisons.length;
    if (comparisons.length) {
      this.comparison.replaceChildren(...comparisons.map(tip => {
        const card = h("div.hud-tip");
        this.renderContent(card, tip);
        return card;
      }));
      this.comparison.style.setProperty("--tip-columns", comparisons.length > 1 ? "2" : "1");
      this.document.body.append(this.comparison);
    } else this.comparison.remove();
    this.geometry = "";
    this.bars = null;
    this.root.hidden = false;
    this.place();
    if (!this.frame) this.frame = requestAnimationFrame(this.follow);
  }
  /** A stale producer can only hide its own tooltip, never its replacement. */
  hide(anchor?: Element | null) {
    if (anchor && anchor !== this.anchor) return;
    this.releaseAnchor();
    this.anchor = null;
    this.target = null;
    this.away = null;
    this.worldKey = "";
    this.root.hidden = true;
    this.comparison.hidden = true;
    this.comparison.remove();
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }
  private readonly follow = () => {
    this.frame = 0;
    if (this.root.hidden) return;
    if (this.anchor && (!this.anchor.isConnected || !this.anchor.checkVisibility({ checkVisibilityCSS: true }))) {
      this.hide();
      return;
    }
    this.place();
    this.frame = requestAnimationFrame(this.follow);
  };
  /** Prefer the interaction's anchor, flip without chasing the pointer, then use free obstacle edges. */
  place() {
    if (this.root.hidden) return;
    const zoom = cssZoom(this.root) || 1, view = this.document.defaultView!;
    const width = view.innerWidth / zoom, height = view.innerHeight / zoom;
    const margin = 8, gap = 8;
    const bounds = (rect: TipBounds): TipBounds => ({
      left: rect.left / zoom, top: rect.top / zoom, right: rect.right / zoom, bottom: rect.bottom / zoom,
    });
    const visible = (element: Element | null) => element?.checkVisibility({ checkVisibilityCSS: true })
      ? bounds(screenRect(element)) : null;
    const bags = visible(this.document.querySelector(".bags-panel"));
    const source = this.target instanceof Element ? visible(this.target) : this.target ? bounds(this.target) : null;
    const away = visible(this.away);
    const context = visible(this.context);
    if (!this.bars || this.bars.some(bar => !bar.isConnected)) this.bars = [...this.document.querySelectorAll(".bottom-centre .hud-bar, .space-bar")];
    const bars = this.bars.flatMap(bar => visible(bar) ?? []);
    const obstacles = tipObstacles({ placement: this.placement, source, away, bags, bars });
    const comparing = !this.comparison.hidden;
    const geometry = [width, height, this.root.offsetWidth, this.root.offsetHeight,
      comparing ? this.comparison.offsetWidth : 0, comparing ? this.comparison.offsetHeight : 0, this.placement,
      ...[context, bags, ...obstacles].flatMap(rect => rect ? [rect.left, rect.top, rect.right, rect.bottom] : [])].join(",");
    if (geometry === this.geometry) return;
    this.geometry = geometry;
    const overlaps = (x: number, y: number, w: number, h: number, rect: TipBounds) =>
      x < rect.right + gap && x + w > rect.left - gap && y < rect.bottom + gap && y + h > rect.top - gap;
    const maxWidth = Math.max(1, width - 2 * margin);
    let chosen: { x: number; y: number; side: number; width: number } | null = null;
    // Widen only if the normal surface cannot fit. No clipping, scrolling, or text-size reduction.
    for (const limit of [...new Set([Math.min(320, maxWidth), Math.min(480, maxWidth), maxWidth])]) {
      this.root.style.maxWidth = `${limit}px`;
      const w = this.root.offsetWidth, h = this.root.offsetHeight;
      if (h > height - 2 * margin && limit !== maxWidth) continue;
      const spot = choosePlacement({ width, height, margin, gap, w, h, placement: this.placement, source, group: context ?? source, away, bags, bars, lastSide: this.side });
      if (spot) { chosen = { ...spot, width: limit }; break; }
    }
    if (!chosen) {
      // Physically overfull viewports keep all text accessible rather than hiding or truncating it.
      chosen = { x: margin, y: margin, side: -1, width: maxWidth };
    }
    this.root.style.maxWidth = `${chosen.width}px`;
    this.root.style.left = `${chosen.x}px`;
    this.root.style.top = `${chosen.y}px`;
    if (comparing) {
      // Compare beside the independently placed item; Shift never repacks the original surface.
      const main = bounds(screenRect(this.root));
      const preferredLeft = this.placement === "inventory";
      const columns = this.comparison.childElementCount > 1 ? 2 : 1;
      let comparison: { x: number; y: number; width: number; score: number } | null = null;
      for (const left of [preferredLeft, !preferredLeft]) {
        const room = left ? main.left - gap - margin : width - margin - main.right - gap;
        if (room <= 0) continue;
        for (const limit of [...new Set([Math.min(320 * columns + gap * (columns - 1), room),
          Math.min(480 * columns + gap * (columns - 1), room), room])]) {
          this.comparison.style.maxWidth = `${limit}px`;
          const w = this.comparison.offsetWidth, h = this.comparison.offsetHeight;
          if (w > room || h > height - 2 * margin) continue;
          const x = left ? main.left - gap - w : main.right + gap;
          const ys = [main.top, main.bottom - h, margin, height - margin - h];
          for (const rect of obstacles) ys.push(rect.top - gap - h, rect.bottom + gap);
          for (const top of ys) {
            const y = Math.max(margin, Math.min(height - margin - h, top));
            if (source && overlaps(x, y, w, h, source)) continue;
            // Crowded views may cover background HUD, never the item being inspected.
            const score = (left === preferredLeft ? 0 : width * height * 4)
              + obstacles.filter(rect => overlaps(x, y, w, h, rect)).length * width * height
              + Math.abs(y - main.top);
            if (!comparison || score < comparison.score) comparison = { x, y, width: limit, score };
          }
          if (comparison?.score === 0) break;
        }
        if (comparison && left === preferredLeft) break;
      }
      if (!comparison) {
        // An overfull viewport may stack the comparison, but never displaces the hovered item.
        const room = Math.max(1, width - 2 * margin);
        this.comparison.style.maxWidth = `${Math.min(480 * columns, room)}px`;
        comparison = {
          x: Math.max(margin, Math.min(width - margin - this.comparison.offsetWidth, main.left)),
          y: main.bottom + gap + this.comparison.offsetHeight <= height - margin
            ? main.bottom + gap : Math.max(margin, main.top - gap - this.comparison.offsetHeight),
          width: Math.min(480 * columns, room), score: Infinity,
        };
      }
      this.comparison.style.maxWidth = `${comparison.width}px`;
      this.comparison.style.left = `${comparison.x}px`;
      this.comparison.style.top = `${comparison.y}px`;
    }
    this.side = chosen.side;
  }
}
