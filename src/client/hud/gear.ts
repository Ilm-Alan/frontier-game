// The player's bags and gear as the shared rules (shared/loadout.ts) move them, replayed on a copy of the character's
// view so a press shows its outcome at once. The server still decides: its state replaces the guess at the command's
// result. Pure: no DOM.
import { resolveKit } from "../../shared/abilities";
import { CONTENT, UNLOCK_KINDS } from "../../shared/content";
import { BACKPACK_SLOTS, placeItems, placeWhatFits, type Addition } from "../../shared/inventory";
import { equipCooldowns, takeItem, type Loadout, type LoadoutKey } from "../../shared/loadout";
import { EQUIPMENT_SLOTS } from "../../shared/gear";
import { aboardRefusal, buffedCombat, buffEffect, endBuff, restoreMeter, useBlocked, useConsumable, useUnlock, type Buff, type ItemUser } from "../../shared/item-use";
import type { CharacterView, CombatView, Meter, Stack } from "../../shared/protocol";

/** The packs' slots after the backpack's, as the server lays them out: an empty socket holds nothing. */
function containerSizes(bags: CharacterView["bags"]): number[] | null {
  const sizes = [BACKPACK_SLOTS];
  for (const bag of bags) {
    const item = bag ? CONTENT.items[bag.itemId] : null;
    if (bag && item?.kind !== "BAG") return null;
    sizes.push(item?.kind === "BAG" ? item.slots : 0);
  }
  return sizes;
}

/**
 * `character` after `move` has run on a copy of what it holds and wears; null when the rules refuse the move (the
 * server will refuse it too and say why). Fields the move left alone keep their identity, as do untouched stacks.
 */
export function replayLoadout(character: CharacterView, move: (loadout: Loadout) => void): CharacterView | null {
  const sizes = containerSizes(character.bags);
  if (!sizes || sizes.reduce((sum, size) => sum + size, 0) !== character.slots.length) return null;
  const copy = (stack: Stack | null) => stack && { ...stack };
  let at = 0;
  const changed = new Set<LoadoutKey>();
  const loadout: Loadout = {
    level: character.level,
    containers: sizes.map(size => character.slots.slice(at, at += size).map(copy)),
    bags: character.bags.map(copy),
    equipment: Object.fromEntries(Object.entries(character.equipment).map(([slot, stack]) => [slot, copy(stack)])) as Loadout["equipment"],
    weapon: copy(character.weapon),
    dirty: changed,
  };
  try {
    move(loadout);
  } catch {
    return null;
  }
  const before = new Map<string, Stack>();
  for (const stack of [...character.slots, ...character.bags, ...Object.values(character.equipment), character.weapon])
    if (stack) before.set(stack.instanceId, stack);
  const same = (stack: Stack | null) => {
    const old = stack && before.get(stack.instanceId);
    return old && old.itemId === stack.itemId && old.count === stack.count ? old : stack;
  };
  return {
    ...character,
    ...(changed.has("slots") ? { slots: loadout.containers.flat().map(same) } : {}),
    ...(changed.has("bags") ? { bags: loadout.bags.map(same) } : {}),
    ...(changed.has("equipment") ? { equipment: Object.fromEntries(Object.entries(loadout.equipment).map(([slot, stack]) => [slot, same(stack)])) as Loadout["equipment"] } : {}),
    ...(changed.has("weapon") ? { weapon: same(loadout.weapon) } : {}),
  };
}

let guessedStacks = 0;
const guessId = () => `guess-${++guessedStacks}`;
/** `character`'s bag slots as the containers the server places into; null when the view's own layout can't be read. */
function containersOf(character: CharacterView): (Stack | null)[][] | null {
  const sizes = containerSizes(character.bags);
  if (!sizes || sizes.reduce((sum, size) => sum + size, 0) !== character.slots.length) return null;
  let at = 0;
  return sizes.map(size => character.slots.slice(at, at += size));
}
/** `character` with its bags as `containers`; a stack whose count is unchanged keeps its identity. */
function withContainers(character: CharacterView, containers: readonly (readonly (Stack | null)[])[]): CharacterView {
  const before = new Map(character.slots.flatMap(stack => stack ? [[stack.instanceId, stack] as const] : []));
  return {
    ...character,
    slots: containers.flat().map(stack => {
      const old = stack && before.get(stack.instanceId);
      return old && old.count === stack.count ? old : stack;
    }),
  };
}
/**
 * `character` with `additions` landing in the bags as the server places them (shared/inventory.ts `placeItems`): stacks
 * topped up, new ones in the first empty slots under made-up instance ids the server's state replaces. "BAGS_FULL" when
 * they do not all fit (the server refuses then, and nothing is guessed); null when the view's own layout can't be read.
 */
export function withItems(character: CharacterView, additions: readonly Addition[]): CharacterView | "BAGS_FULL" | null {
  const containers = containersOf(character);
  if (!containers) return null;
  try {
    return withContainers(character, placeItems(containers, additions, guessId).containers);
  } catch (error) {
    return error instanceof Error && error.message === "BAGS_FULL" ? "BAGS_FULL" : null;
  }
}
/**
 * `character` with as much of `additions` in the bags as the server fits (shared/inventory.ts `placeWhatFits`), and how
 * many of each went in, in their order; null when the view's own layout can't be read.
 */
export function withWhatFits(character: CharacterView, additions: readonly Addition[]): { character: CharacterView; placed: number[] } | null {
  const containers = containersOf(character);
  if (!containers) return null;
  try {
    const fit = placeWhatFits(containers, additions, guessId);
    return { character: withContainers(character, fit.containers), placed: fit.placed };
  } catch {
    return null;
  }
}

/** `character` with `count` of `itemId` taken from the bags by the server's own rule; unchanged when it holds fewer. */
export function withoutItem(character: CharacterView, itemId: string, count: number): CharacterView {
  return replayLoadout(character, loadout => { takeItem(loadout, itemId, count); }) ?? character;
}

/** `replayLoadout`, but a refusal the rules threw is thrown on rather than read as "can't replay". */
export function replayed(character: CharacterView, move: (loadout: Loadout) => void): CharacterView | null {
  let refusal: unknown = null;
  const next = replayLoadout(character, loadout => {
    try {
      move(loadout);
    } catch (error) {
      refusal = error;
      throw error;
    }
  });
  if (refusal) throw refusal;
  return next;
}

const LOADOUT_KEYS: Record<LoadoutKey, true> = { slots: true, bags: true, equipment: true, weapon: true };
/** The view's buffs as the shared rules hold them, each with its item's effect. */
const runningBuffs = (character: CharacterView): Buff[] => character.buffs.flatMap(buff => {
  const effect = buffEffect(buff.itemId);
  return effect ? [{ ...buff, effect }] : [];
});
/** `combat` with `character`'s running buffs laid in (their chips, ratings and shields), as the zone rebuilds it (shared/item-use.ts `buffedCombat`). */
function rebuffed(character: CharacterView, combat: CombatView, now: number): CombatView {
  const buffed = buffedCombat({ id: character.id, level: character.level, weapon: character.weapon,
    equipment: EQUIPMENT_SLOTS.flatMap(slot => character.equipment[slot] ? [character.equipment[slot]!.itemId] : []), buffs: character.buffs }, combat, now);
  return { ...combat, statuses: buffed.statuses, shields: buffed.shields, haste: buffed.haste };
}
/**
 * `character` after `use` has run on a copy of it as the server's character (bags, cooldowns, buffs, unlocks); null when
 * the view's bags can't be replayed. A refusal the shared rules throw is thrown on.
 */
function usedBy(character: CharacterView, use: (user: ItemUser) => void): CharacterView | null {
  const marked = new Set<string>();
  let user: ItemUser | null = null;
  const next = replayed(character, loadout => {
    user = {
      ...loadout,
      cooldowns: { ...character.cooldowns },
      buffs: runningBuffs(character),
      unlocks: Object.fromEntries(UNLOCK_KINDS.map(kind => [kind, new Set(character.unlocks[kind])])) as ItemUser["unlocks"],
      dirty: { add: key => key in LOADOUT_KEYS ? loadout.dirty.add(key as LoadoutKey) : marked.add(key) },
    };
    use(user);
  });
  const after = user as ItemUser | null;
  if (!next || !after) return null;
  return {
    ...next,
    ...(marked.has("cooldowns") ? { cooldowns: after.cooldowns } : {}),
    ...(marked.has("buffs") ? { buffs: after.buffs.map(({ itemId, startAt, endsAt }) => ({ itemId, startAt, endsAt })) } : {}),
    ...(marked.has("unlocks") ? { unlocks: Object.fromEntries(UNLOCK_KINDS.map(kind => [kind, [...after.unlocks[kind]]])) as CharacterView["unlocks"] } : {}),
  };
}

/** The character and combat views after an item use. */
export interface UsedItem { character: CharacterView; combat: CombatView | null }

/**
 * The character and combat after using the bag stack `instanceId` at `now`, by the shared rules (shared/item-use.ts):
 * the stack, buffs, cooldowns and unlocks, and a Jolt's meter. `aboard`: consumables are refused. Throws the rules'
 * refusal (what the server will refuse with); null when there is nothing to replay (no combat view yet, or bags that
 * can't be replayed), and the server alone decides.
 */
export function itemUsed(character: CharacterView, combat: CombatView | null, instanceId: string, now: number, aboard: boolean,
  channelling: boolean): UsedItem | null {
  const held = character.slots.find(stack => stack?.instanceId === instanceId);
  const item = held && CONTENT.items[held.itemId];
  if (!item) return null;
  if (item.kind !== "CONSUMABLE") {
    const next = usedBy(character, user => { useUnlock(user, instanceId); });
    return next && { character: next, combat };
  }
  if (aboard) throw new Error(aboardRefusal(item.id));
  if (!combat) return null;
  const blocked = useBlocked(combat, channelling);
  if (blocked) throw new Error(blocked);
  let restored: { key: string; value: Meter } | null = null;
  const next = usedBy(character, user => {
    useConsumable(user, instanceId, now, jolt => {
      const key = jolt.restores === "SHIELDS" ? "shields" : jolt.restores, source = key === "shields" ? combat.shields : combat.meters[key];
      const copy = { ...(source ?? { value: 0, max: 0, regenPerSecond: 0, asOf: now }) };
      restored = { key, value: copy };
      restoreMeter(jolt, copy, !!source, now);
    });
  });
  if (!next) return null;
  const meter = restored as { key: string; value: Meter } | null;
  let after: CombatView = !meter ? combat : meter.key === "shields" ? { ...combat, shields: meter.value }
    : { ...combat, meters: { ...combat.meters, [meter.key]: meter.value } };
  if (item.effect.kind !== "JOLT") after = rebuffed(next, after, now);
  return { character: next, combat: after };
}

/**
 * The character and combat once the Tonic, food or drink of `itemId` is right-clicked off at `now`, by the shared
 * rules (one already gone changes nothing). `aboard`: no combat clock to rebuild.
 */
export function buffEnded(character: CharacterView, combat: CombatView | null, itemId: string, now: number, aboard: boolean): UsedItem {
  const user = { buffs: runningBuffs(character), dirty: { add: () => undefined } };
  endBuff(user, itemId, now);
  const next = { ...character, buffs: user.buffs.map(({ itemId, startAt, endsAt }) => ({ itemId, startAt, endsAt })) };
  return { character: next, combat: combat && !aboard ? rebuffed(next, combat, now) : combat };
}

/**
 * `combat` as the server leaves it when the kit in hand changes from `before`'s to `after`'s: the new kit's bar and
 * auto, only the meters it uses, and, when a player put a different weapon in hand (`equipped`), its abilities on their
 * full cooldowns. Unchanged when the kit is the same.
 */
export function rearmed(before: CharacterView, after: CharacterView, combat: CombatView, now: number, equipped: boolean): CombatView {
  const kit = resolveKit(after.weapon?.itemId ?? null);
  if (resolveKit(before.weapon?.itemId ?? null) === kit) return combat;
  const used = new Set<string>(kit.uses);
  return {
    ...combat,
    bar: kit.abilities.map(({ id }) => id),
    auto: kit.auto ? { abilityId: kit.auto.id, targetId: null, remaining: 0, asOf: now } : null,
    meters: Object.fromEntries(Object.entries(combat.meters).filter(([resource]) => used.has(resource))),
    cooldowns: equipped && before.weapon?.instanceId !== after.weapon?.instanceId
      ? { ...combat.cooldowns, ...equipCooldowns(kit, now) } : combat.cooldowns,
  };
}
