// What using an item from the bags does, in the order the server judges it: the server applies these to the character,
// and the client replays them on a copy of its view to answer the press. Operations mutate what they are given and
// throw the refusal reason. Pure.
import { effectOf, resourceAt, statusRule } from "./abilities";
import { CONTENT, type ConsumableEffect, type Rating, type UnlockKind } from "./content";
import { CONSUMABLE_COOLDOWN_SECONDS, consumable, cooldownGroup, foodReplaced, tonicSeconds } from "./consumables";
import { packed, takeStack, type Loadout, type LoadoutKey } from "./loadout";
import { alreadyFull, type Meter, type Status } from "./protocol/zone";
import { CHARACTER, characterStats, withTonics, type CharacterStats } from "./rules";
import { learn, unlockOfItem } from "./unlocks";

/** What a buff does: a Tonic's, food's or drink's effect, or an ability's long buff (Fortify), kept as food is. */
export type BuffEffect = Exclude<ConsumableEffect, { kind: "JOLT" }> | { kind: "BOON"; shields: number };
/** A running Tonic, food, drink or ability boon: its item (an ability's id for a boon), effect and end (food, drink and boons pause while logged out). */
export interface Buff { itemId: string; effect: BuffEffect; startAt: number; endsAt: number }
/** What the buff of `id` does: the consumable's effect, or the boon of the ability with that id; undefined for anything else. */
export function buffEffect(id: string): BuffEffect | undefined {
  const effect = consumable(id)?.effect;
  if (effect) return effect.kind === "JOLT" ? undefined : effect;
  const boon = CONTENT.abilities[id] && effectOf(CONTENT.abilities[id], "BOON");
  return boon ? { kind: "BOON", shields: boon.shields } : undefined;
}
export type JoltEffect = Extract<ConsumableEffect, { kind: "JOLT" }>;

/** What using an item changes besides the bags. */
export interface ItemUser extends Omit<Loadout, "dirty"> {
  cooldowns: Record<string, { startAt: number; endsAt: number }>;
  buffs: Buff[];
  unlocks: Record<UnlockKind, Set<string>>;
  dirty: { add(key: LoadoutKey | "buffs" | "cooldowns" | "unlocks"): unknown };
}

/** Why a consumable can't be used now: a cast or channel under way (BUSY). Null when it can. */
export function useBlocked(combat: { cast: unknown }, channelling: boolean): "BUSY" | null {
  return channelling || combat.cast ? "BUSY" : null;
}

/** What the running Tonics and food make of a captain's combat state. */
export interface BuffedCombat { stats: CharacterStats; statuses: Status[]; shields: Meter; haste: number }

/**
 * The combat state with the character's running buffs laid in: food and drink's ratings go through the curves like gear,
 * a Tonic's flat bonus lands on top, a boon raises the most Shields by its share, the running ones are also their status chips
 * (rebuilt from the buffs, never kept as a second record), and the shields settle to `now` under the new maximum and
 * regeneration. Returns new values; the inputs are left as they were.
 */
export function buffedCombat(
  who: { id: string; level: number; weapon: { itemId: string } | null; equipment: readonly string[]; buffs: readonly Pick<Buff, "itemId" | "startAt" | "endsAt">[] },
  combat: { statuses: readonly Status[]; shields: Meter; inCombat: boolean; defeated: boolean }, now: number,
): BuffedCombat {
  const running = who.buffs.flatMap(({ itemId, startAt, endsAt }) => {
    const effect = buffEffect(itemId);
    return endsAt > now && effect ? [{ itemId, startAt, endsAt, effect }] : [];
  });
  const foods = running.flatMap(({ itemId, effect }) => effect.kind === "FOOD" ? [itemId] : []);
  const tonics = running.flatMap(({ effect }) => effect.kind === "TONIC" ? [effect] : []);
  const boons = running.flatMap(({ effect }) => effect.kind === "BOON" ? [effect.shields] : []);
  const base = characterStats(who.level, who.weapon ? { item: who.weapon.itemId } : null, who.equipment, foods, boons);
  // A stat buff another captain's ability or aura laid (BOLSTERED) raises its rating as a Tonic does, but is not made stronger by Potency.
  const rated = combat.statuses.flatMap(({ id, endsAt, stat, amount }) => endsAt > now && statusRule(id)?.rated && stat && amount ? [{ stat: stat as Rating, amount }] : []);
  const stats = withTonics(withTonics(base, tonics, base.mod.strength), rated);
  const statuses = [...combat.statuses.filter(({ id }) => id !== "TONIC" && id !== "FOOD" && id !== "BOON"),
    ...running.map(({ itemId, effect, startAt, endsAt }): Status => ({ id: effect.kind, abilityId: itemId, sourceId: who.id, startAt, endsAt }))];
  const shields = { ...combat.shields };
  shields.value = resourceAt(shields, now);
  shields.asOf = now;
  shields.max = stats.maxShields;
  shields.value = Math.min(shields.value, shields.max);
  // Out of combat Shields recover by `CHARACTER.regenFraction`; in it, only by Recharge.
  shields.regenPerSecond = combat.defeated ? 0 : shields.max * (combat.inCombat ? stats.mod.recharge : CHARACTER.regenFraction);
  return { stats, statuses, shields, haste: stats.haste };
}

/** Drops the buffs that have run out; true when any did. */
export function expireBuffs(c: Pick<ItemUser, "buffs" | "dirty">, now: number): boolean {
  if (!c.buffs.some(({ endsAt }) => endsAt <= now)) return false;
  c.buffs = c.buffs.filter(({ endsAt }) => endsAt > now);
  c.dirty.add("buffs");
  return true;
}

/** Ends the running Tonic, food or drink of `itemId` early (the captain right-clicked it off); one already gone is no matter. */
export function endBuff(c: Pick<ItemUser, "buffs" | "dirty">, itemId: string, now: number) {
  expireBuffs(c, now);
  if (!c.buffs.some(buff => buff.itemId === itemId)) return;
  c.buffs = c.buffs.filter(buff => buff.itemId !== itemId);
  c.dirty.add("buffs");
}

/**
 * A Jolt on a meter: settles it to `now`, then raises it by the Jolt's amount up to its most. `usable` is whether the
 * meter's resource is one the user's kit has; NO_EFFECT when it is not, `FULL_<meter>` when the meter is already full.
 */
export function restoreMeter(jolt: JoltEffect, meter: Meter, usable: boolean, now: number) {
  const max = meter.max;
  meter.value = resourceAt(meter, now);
  meter.asOf = now;
  if (!usable) throw new Error("NO_EFFECT");
  if (meter.value >= max) throw new Error(alreadyFull(jolt.restores));
  meter.value = Math.min(max, meter.value + jolt.amount);
}

export function aboardRefusal(itemId: string): "WRONG_SCENE" | "NO_EFFECT" {
  return CONTENT.items[itemId]?.kind === "CONSUMABLE" ? "WRONG_SCENE" : "NO_EFFECT";
}

/**
 * Uses one of a bagged consumable once its cooldown group is ready; returns its effect. `restore` applies a Jolt to the
 * user's meter, throwing NO_EFFECT or `FULL_<meter>` when it can't, Potency making it restore more; a Tonic or food starts its buff,
 * ending the running Tonic or the food it replaces, Persistence making a Tonic last longer.
 */
export function useConsumable(c: ItemUser, instanceId: string, now: number, restore: (jolt: JoltEffect) => void): ConsumableEffect {
  const definition = CONTENT.items[packed(c, instanceId).stack.itemId]!;
  if (definition.kind !== "CONSUMABLE") throw new Error("NO_EFFECT");
  const effect = definition.effect, group = cooldownGroup(effect);
  if (group && (c.cooldowns[group]?.endsAt ?? 0) > now) throw new Error("ON_COOLDOWN");
  const worn = Object.values(c.equipment).flatMap(stack => stack ? [stack.itemId] : []);
  const mod = characterStats(c.level, c.weapon ? { item: c.weapon.itemId } : null, worn).mod;
  if (effect.kind === "JOLT") restore({ ...effect, amount: effect.amount * (1 + mod.strength) });
  else {
    expireBuffs(c, now);
    const running = c.buffs;
    const ended = effect.kind === "TONIC" ? running.find((buff) => buff.effect.kind === "TONIC")
      : foodReplaced(running, definition.id);
    c.buffs = [...running.filter((other) => other !== ended), { itemId: definition.id, effect, startAt: now,
      endsAt: now + (effect.kind === "TONIC" ? tonicSeconds(effect.seconds, mod.endurance) : effect.minutes * 60) * 1000 }];
    c.dirty.add("buffs");
  }
  takeStack(c, instanceId, 1);
  if (group) {
    c.cooldowns[group] = { startAt: now, endsAt: now + CONSUMABLE_COOLDOWN_SECONDS[group] * 1000 };
    c.dirty.add("cooldowns");
  }
  return effect;
}

/** Uses one of a bagged unlock item (a hull, blueprint, room blueprint, decor or lighting scheme): the option is learned and one item leaves the bags. Returns the option. */
export function useUnlock(c: ItemUser, instanceId: string): { kind: UnlockKind; id: string } {
  const option = unlockOfItem(packed(c, instanceId).stack.itemId);
  if (!option) throw new Error("NO_EFFECT");
  learn(c, option.kind, option.id);
  takeStack(c, instanceId, 1);
  return option;
}
