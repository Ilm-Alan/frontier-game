// A character's game state in memory, as every shard holds it: bags and what is in them, equipment and the weapon in hand,
// quests, flags, credits and XP, buyback and consumable timers. Pure operations on it live here; the
// persistence and the syncs to its owner are `Characters` (index.ts).
import { weaponItem, type UnlockKind } from "../../shared/content";
import { BACKPACK_SLOTS, BAG_SLOTS, placeItems, placeWhatFits, type Addition } from "../../shared/inventory";
import { EQUIPMENT_SLOTS } from "../../shared/gear";
import type { Buff } from "../../shared/item-use";
import type { SuitColours } from "../../shared/suit";
import type { Entity } from "../../shared/protocol/entities";
import type { CharacterView, Equipment, Stack } from "../../shared/protocol/zone";
import type { MusicTrack } from "../../shared/audio-content";

interface BuybackRow { stack: Stack; price: number }
export type ViewKey = keyof CharacterView;

export interface Character {
  readonly id: string;
  name: string;
  /** The suit's colours, chosen at creation; armour never changes them. */
  readonly colours: SuitColours;
  level: number;
  /** Total XP. */
  xp: number;
  credits: number;
  /** Bag contents: [0] the backpack, [i] what the bag in bag slot i − 1 holds (empty when no bag is there). */
  containers: (Stack | null)[][];
  bags: (Stack | null)[];
  /** Every part and mod socket may be empty. */
  equipment: Equipment;
  /** An empty weapon slot uses the built-in fists kit. */
  weapon: Stack | null;
  /** Active quests: quest id → objective id → count. */
  quests: Map<string, Record<string, number>>;
  completed: Set<string>;
  /** Discoveries in the holding shard's scope; a transfer loads the next scope's local ids. */
  discoveries: Set<string>;
  /** The holding zone's transporter pads reached (its main pad needs none), never another zone's same-id pad. */
  pads: Set<string>;
  /** Permanent painted-ship, upgrade, decor and reusable room-design entitlements. */
  unlocks: Record<UnlockKind, Set<string>>;
  /** World-heard tracks follow the captain between shards. */
  music: { unlocked: Set<MusicTrack> };
  /** Newest first. */
  buyback: BuybackRow[];
  cooldowns: Record<string, { startAt: number; endsAt: number }>;
  buffs: Buff[];
  /** The view parts changed since the last flush. */
  readonly dirty: Set<ViewKey>;
}

export function newCharacter(id: string, name: string, colours: SuitColours, weapon: Stack | null, equipment: Equipment): Character {
  return {
    id, name, colours, level: 1, xp: 0, credits: 0, containers: [Array(BACKPACK_SLOTS).fill(null), ...Array.from({ length: BAG_SLOTS }, () => [])],
    bags: Array(BAG_SLOTS).fill(null), equipment, weapon, quests: new Map(), completed: new Set(),
    discoveries: new Set(), pads: new Set(), unlocks: { HULL: new Set(), UPGRADE: new Set(), DECOR: new Set(), ROOM: new Set(), MOOD: new Set() },
    music: { unlocked: new Set() }, buyback: [], cooldowns: {},
    buffs: [], dirty: new Set(),
  };
}

// ------------------------------------------------------------------------------------------------ bags

/** Every bag slot in order, the backpack's first. */
export const slotsOf = (c: Character) => c.containers.flat();

/**
 * Puts every addition into the bags (shared/inventory.ts `placeItems`); all or nothing (BAGS_FULL). Returns the stacks
 * that received something.
 */
export function addItems(c: Character, additions: readonly Addition[]): Stack[] {
  const { containers, touched } = placeItems(c.containers, additions, () => crypto.randomUUID());
  c.containers = containers;
  c.dirty.add("slots");
  return slotsOf(c).filter((stack): stack is Stack => !!stack && touched.has(stack.instanceId));
}
/**
 * Puts as much of each addition into the bags as they hold (shared/inventory.ts `placeWhatFits`). Returns how many of
 * each went in, in their order.
 */
export function addWhatFits(c: Character, additions: readonly Addition[]): number[] {
  const { containers, placed } = placeWhatFits(c.containers, additions, () => crypto.randomUUID());
  if (placed.some(Boolean)) {
    c.containers = containers;
    c.dirty.add("slots");
  }
  return placed;
}

/** Only equipped pieces contribute stats and set bonuses. */
export const equipmentWorn = (c: Character) => EQUIPMENT_SLOTS.flatMap(slot => c.equipment[slot] ? [c.equipment[slot]!.itemId] : []);
/** Public appearance: the suit's colours (never the armour worn) and the weapon in hand. */
export function appearanceOf(c: Character): Required<Pick<Entity, "colours" | "weapon">> {
  return { colours: c.colours, weapon: c.weapon ? { itemId: c.weapon.itemId, typeId: weaponItem(c.weapon.itemId)!.type } : null };
}
