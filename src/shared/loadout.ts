// What a character holds and wears, and the moves between the two: the server applies them to the character, and the
// client replays the same moves on its own copy to show a press at once. Operations mutate the loadout they are given
// and throw the refusal reason; they never touch anything else.
import type { Kit } from "./abilities";
import { CONTENT, item, type Item } from "./content";
import { BAG_SLOTS, stackLimit } from "./inventory";
import { EQUIPMENT_SLOTS, MOD_SOCKETS, requiredLevel, type EquipmentSlot } from "./gear";
import type { Equipment, Stack } from "./protocol/zone";

export const WEAR_SLACK = { SHOP: 1, QUEST: 2 } as const;
/** Every item a quest gives, outright or as a choice. */
const QUEST_GEAR = new Set(CONTENT.questList.flatMap(quest => [...(quest.rewards.items ?? []).map(({ item: id }) => id), ...quest.rewards.choice ?? []]));
/** Every item a shop's shelf sells. */
const SHOP_GEAR = new Set(Object.values(CONTENT.vendors).flatMap(vendor => vendor.stock));
/**
 * The captain level an item can be worn from: its required level (gear.ts), less WEAR_SLACK for gear a shop sells or a
 * quest gives, so the piece bought for the levels ahead, or a quest done early or with friends above, can be worn.
 * Power is the item level's either way. Null: anyone can.
 */
export function wearLevel(definition: Item): number | null {
  const level = requiredLevel(definition);
  if (level === null) return null;
  const slack = QUEST_GEAR.has(definition.id) ? WEAR_SLACK.QUEST : SHOP_GEAR.has(definition.id) ? WEAR_SLACK.SHOP : 0;
  return Math.max(1, level - slack);
}

/** The parts of a loadout an operation changes. */
export type LoadoutKey = "slots" | "bags" | "equipment" | "weapon";

export interface Loadout {
  level: number;
  /** [0] the backpack, [i] what the bag in bag slot i − 1 holds (empty when no bag is there). */
  containers: (Stack | null)[][];
  bags: (Stack | null)[];
  equipment: Equipment;
  weapon: Stack | null;
  /** Receives each part an operation changes. */
  dirty: { add(key: LoadoutKey): unknown };
}

/** Why gear can't change now: a fight (IN_COMBAT), or a cast or channel under way (BUSY). Null when it can. */
export function gearBlocked(combat: { inCombat: boolean; cast: unknown; queued: unknown }, channelling: boolean): "IN_COMBAT" | "BUSY" | null {
  if (combat.inCombat) return "IN_COMBAT";
  return combat.cast || combat.queued || channelling ? "BUSY" : null;
}

/** The container and slot of a flat slot index, or null past the end. */
function at(c: Loadout, index: number): { container: number; slot: number } | null {
  for (let container = 0; container < c.containers.length; container++) {
    const size = c.containers[container]!.length;
    if (index < size) return { container, slot: index };
    index -= size;
  }
  return null;
}
/** Where an instance is held. */
export type Location =
  | { place: "PACK"; container: number; slot: number }
  | { place: "BAG"; slot: number }
  | { place: "EQUIPMENT"; slot: EquipmentSlot }
  | { place: "WEAPON" };
export function locate(c: Loadout, instanceId: string): { stack: Stack; at: Location } | null {
  for (let container = 0; container < c.containers.length; container++) {
    const slot = c.containers[container]!.findIndex((s) => s?.instanceId === instanceId);
    if (slot !== -1) return { stack: c.containers[container]![slot]!, at: { place: "PACK", container, slot } };
  }
  const bag = c.bags.findIndex((s) => s?.instanceId === instanceId);
  if (bag !== -1) return { stack: c.bags[bag]!, at: { place: "BAG", slot: bag } };
  for (const slot of EQUIPMENT_SLOTS) {
    const worn = c.equipment[slot];
    if (worn?.instanceId === instanceId) return { stack: worn, at: { place: "EQUIPMENT", slot } };
  }
  if (c.weapon?.instanceId === instanceId) return { stack: c.weapon, at: { place: "WEAPON" } };
  return null;
}
/** A stack in the bags (not worn, wielded or a bag itself), or NOT_OWNED. */
export function packed(c: Loadout, instanceId: string): { stack: Stack; container: number; slot: number } {
  const found = locate(c, instanceId);
  if (!found || found.at.place !== "PACK") throw new Error("NOT_OWNED");
  return { stack: found.stack, container: found.at.container, slot: found.at.slot };
}

/** Takes `count` (all of it by default) of a stack in the bags; returns what was taken. A stack taken whole leaves its slot empty. */
export function takeStack(c: Loadout, instanceId: string, count?: number): Stack {
  const { stack, container, slot } = packed(c, instanceId);
  const taken = Math.min(count ?? stack.count, stack.count);
  c.dirty.add("slots");
  if (taken === stack.count) {
    c.containers[container]![slot] = null;
    return stack;
  }
  stack.count -= taken;
  return { instanceId: crypto.randomUUID(), itemId: stack.itemId, count: taken };
}

/** How many of an item the bags hold. */
export function countItem(c: Pick<Loadout, "containers">, itemId: string): number {
  return c.containers.reduce((sum, slots) => slots.reduce((inner, stack) => inner + (stack?.itemId === itemId ? stack.count : 0), sum), 0);
}

/** Takes `count` of an item from wherever it lies in the bags, last slots first; false (and nothing taken) when short. */
export function takeItem(c: Pick<Loadout, "containers" | "dirty">, itemId: string, count: number): boolean {
  if (countItem(c, itemId) < count) return false;
  let left = count;
  for (let container = c.containers.length - 1; container >= 0 && left; container--) {
    const slots = c.containers[container]!;
    for (let slot = slots.length - 1; slot >= 0 && left; slot--) {
      const stack = slots[slot];
      if (stack?.itemId !== itemId) continue;
      const taken = Math.min(left, stack.count);
      stack.count -= taken;
      left -= taken;
      if (!stack.count) slots[slot] = null;
    }
  }
  c.dirty.add("slots");
  return true;
}

/** Moves the stack in slot `from` to slot `to`: onto an empty slot, merged into the same item, or swapped. */
export function moveSlot(c: Loadout, from: number, to: number) {
  const a = at(c, from), b = at(c, to);
  if (!a || !b) throw new Error("INVALID");
  const source = c.containers[a.container]![a.slot];
  if (!source) throw new Error("NOT_OWNED");
  if (from === to) return;
  const target = c.containers[b.container]![b.slot];
  const limit = stackLimit(source.itemId);
  if (target && target.itemId === source.itemId && target.count < limit) {
    const put = Math.min(source.count, limit - target.count);
    target.count += put;
    source.count -= put;
    if (!source.count) c.containers[a.container]![a.slot] = null;
  } else {
    c.containers[a.container]![a.slot] = target ?? null;
    c.containers[b.container]![b.slot] = source;
  }
  c.dirty.add("slots");
}

/** The slot an equip names: `WEAPON`, an equipment socket, `BAG_1`…. */
type EquipTarget = { place: "WEAPON" } | { place: "EQUIPMENT"; slot: EquipmentSlot } | { place: "BAG"; slot: number };
function equipTarget(name: string): EquipTarget {
  if (name === "WEAPON") return { place: "WEAPON" };
  if ((EQUIPMENT_SLOTS as readonly string[]).includes(name)) return { place: "EQUIPMENT", slot: name as EquipmentSlot };
  const bag = /^BAG_(\d+)$/.exec(name);
  if (bag && +bag[1]! >= 1 && +bag[1]! <= BAG_SLOTS) return { place: "BAG", slot: +bag[1]! - 1 };
  throw new Error("WRONG_SLOT");
}
/**
 * Puts a stack from the bags on: a weapon into the hand, a part or mod into its socket, a bag into a bag slot.
 * What it replaces goes into the bag slot the new piece came from, so swapping works with full bags.
 * Mods default to the first empty socket, or MOD_1 when all are occupied; each mod may occupy only one socket.
 * Callers keep it out of combat. Gear above the captain's level is refused; `anyLevel` is the dev sandbox's.
 */
export function equip(c: Loadout, instanceId: string, slotName?: string, { anyLevel = false } = {}) {
  const { stack, container, slot } = packed(c, instanceId);
  const definition = item(stack.itemId);
  const target = slotName ? equipTarget(slotName)
    : definition.kind === "WEAPON" ? { place: "WEAPON" as const }
    : definition.kind === "PART" ? { place: "EQUIPMENT" as const, slot: definition.socket }
    : definition.kind === "MOD" ? { place: "EQUIPMENT" as const, slot: MOD_SOCKETS.find(socket => !c.equipment[socket]) ?? MOD_SOCKETS[0] }
    : definition.kind === "BAG" ? { place: "BAG" as const, slot: Math.max(0, c.bags.findIndex((bag) => !bag)) }
    : null;
  if (!target) throw new Error("WRONG_SLOT");
  if (!anyLevel && (wearLevel(definition) ?? 0) > c.level) throw new Error("LEVEL_TOO_LOW");
  if (target.place === "WEAPON") {
    if (definition.kind !== "WEAPON") throw new Error("WRONG_SLOT");
    c.containers[container]![slot] = c.weapon;
    c.weapon = stack;
    c.dirty.add("weapon");
  } else if (target.place === "EQUIPMENT") {
    const fits = definition.kind === "PART" ? definition.socket === target.slot
      : definition.kind === "MOD" && (MOD_SOCKETS as readonly string[]).includes(target.slot);
    if (!fits) throw new Error("WRONG_SLOT");
    if (definition.kind === "MOD" && MOD_SOCKETS.some(socket =>
      socket !== target.slot && c.equipment[socket]?.itemId === definition.id)) throw new Error("MOD_ALREADY_EQUIPPED");
    c.containers[container]![slot] = c.equipment[target.slot];
    c.equipment[target.slot] = stack;
    c.dirty.add("equipment");
  } else {
    if (definition.kind !== "BAG") throw new Error("WRONG_SLOT");
    // A pack never goes inside itself. A replacement preserves every slot in place.
    if (container === target.slot + 1) throw new Error("WRONG_SLOT");
    const old = c.bags[target.slot], contents = c.containers[target.slot + 1]!;
    if (contents.some(Boolean) && definition.slots < contents.length) throw new Error("NOT_EMPTY");
    c.containers[container]![slot] = old ?? null;
    c.bags[target.slot] = stack;
    c.containers[target.slot + 1] = Array.from({ length: definition.slots }, (_, index) => contents[index] ?? null);
    c.dirty.add("bags");
  }
  c.dirty.add("slots");
}

/**
 * Moves equipment or the weapon into the first empty bag slot, preserving identity. A pack may name
 * the bag slot `to` it was dropped on: an empty slot takes it, a pack there swaps in through `equip`, anything else
 * refuses. A pack holding items, or dropped into its own slots, stays on.
 */
export function unequip(c: Loadout, name: string, to?: number): void {
  if (/^BAG_\d+$/.test(name)) {
    const target = equipTarget(name);
    if (target.place !== "BAG") throw new Error("WRONG_SLOT");
    const worn = c.bags[target.slot], own = target.slot + 1;
    if (!worn) throw new Error("NOT_OWNED");
    if (c.containers[own]!.some(Boolean)) throw new Error("NOT_EMPTY");
    const drop = to === undefined ? null : at(c, to);
    if (to !== undefined && !drop) throw new Error("INVALID");
    if (drop?.container === own) throw new Error("WRONG_SLOT");
    const occupant = drop ? c.containers[drop.container]![drop.slot] : null;
    if (occupant) {
      if (item(occupant.itemId).kind !== "BAG") throw new Error("WRONG_SLOT");
      return equip(c, occupant.instanceId, name);
    }
    const container = drop?.container ?? c.containers.findIndex((slots, index) => index !== own && slots.includes(null));
    if (container < 0) throw new Error("BAGS_FULL");
    const slots = c.containers[container]!;
    slots[drop?.slot ?? slots.indexOf(null)] = worn;
    c.bags[target.slot] = null;
    c.containers[own] = [];
    c.dirty.add("bags");
    c.dirty.add("slots");
    return;
  }
  if (name !== "WEAPON" && !(EQUIPMENT_SLOTS as readonly string[]).includes(name)) throw new Error("WRONG_SLOT");
  const slot = name as EquipmentSlot, worn = name === "WEAPON" ? c.weapon : c.equipment[slot];
  if (!worn) throw new Error("NOT_OWNED");
  for (const container of c.containers) {
    const index = container.findIndex(stack => stack === null);
    if (index < 0) continue;
    container[index] = worn;
    if (name === "WEAPON") c.weapon = null;
    else c.equipment[slot] = null;
    c.dirty.add("slots");
    c.dirty.add(name === "WEAPON" ? "weapon" : "equipment");
    return;
  }
  throw new Error("BAGS_FULL");
}

/** The cooldowns a weapon starts on when a player puts it in hand: each ability that has one on its full cooldown; the auto is ready. */
export function equipCooldowns(kit: Kit | null, now: number): Record<string, { startAt: number; endsAt: number }> {
  const started: Record<string, { startAt: number; endsAt: number }> = {};
  for (const ability of kit?.abilities ?? [])
    if (ability.kind !== "AUTO" && ability.cooldownMs) started[ability.id] = { startAt: now, endsAt: now + ability.cooldownMs };
  return started;
}
