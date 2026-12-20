// Quest rewards grant permanent options directly; physical merchandise stays tradeable until used.
import { CONTENT, type Item, type UnlockKind } from "./content";
import { MOOD_NAMES, type InteriorMood } from "./interior";
import { upgradeRequirement } from "./ship-upgrades";

/** Whatever holds unlocks: a character on the server, a copy of its view on the client. */
export interface Unlockable {
  unlocks: Record<UnlockKind, Set<string>>;
  dirty: { add(key: "unlocks"): unknown };
}

export function unlock(c: Unlockable, kind: UnlockKind, id: string) {
  if (c.unlocks[kind].has(id)) throw new Error("ALREADY_UNLOCKED");
  c.unlocks[kind].add(id);
  c.dirty.add("unlocks");
}

/** Why an option can't be learned now: ALREADY_UNLOCKED, or TIER_LOCKED (an upgrade whose tier below is not learned); null when it can. */
export function unlockRefusal(kind: UnlockKind, id: string, unlocks: Readonly<Record<UnlockKind, ReadonlySet<string>>>): "ALREADY_UNLOCKED" | "TIER_LOCKED" | null {
  if (unlocks[kind].has(id)) return "ALREADY_UNLOCKED";
  return kind === "UPGRADE" && upgradeRequirement(id, unlocks.UPGRADE) ? "TIER_LOCKED" : null;
}

/** The one learning path: upgrade tiers are learned strictly in order. Throws the refusal. */
export function learn(c: Unlockable, kind: UnlockKind, id: string) {
  const refusal = unlockRefusal(kind, id, c.unlocks);
  if (refusal) throw new Error(refusal);
  unlock(c, kind, id);
}

/** The permanent unlock granted by using an item; null for any other item. */
export function unlockOfItem(itemId: string): { kind: UnlockKind; id: string } | null {
  const item = CONTENT.items[itemId];
  if (item?.kind === "HULL") return { kind: "HULL", id: item.hull };
  if (item?.kind === "BLUEPRINT") return { kind: "UPGRADE", id: item.upgrade };
  if (item?.kind === "ROOM_BLUEPRINT") return { kind: "ROOM", id: item.room };
  if (item?.kind === "DECOR") return { kind: "DECOR", id: item.id };
  if (item?.kind === "MOOD") return { kind: "MOOD", id: item.mood };
  return null;
}

/** The authored merchandise for an option, preserving its raster icon without inventing item ids. */
export function itemOfUnlock(kind: UnlockKind, id: string): Item | null {
  for (const item of Object.values(CONTENT.items)) {
    if (kind === "HULL" && item.kind === "HULL" && item.hull === id) return item;
    if (kind === "UPGRADE" && item.kind === "BLUEPRINT" && item.upgrade === id) return item;
    if (kind === "ROOM" && item.kind === "ROOM_BLUEPRINT" && item.room === id) return item;
    if (kind === "DECOR" && item.id === id && item.kind === "DECOR") return item;
    if (kind === "MOOD" && item.kind === "MOOD" && item.mood === id) return item;
  }
  return null;
}

/** An unlock's name as players read it. */
export function unlockName(kind: UnlockKind, id: string): string {
  if (kind === "HULL") return CONTENT.ships[id]?.name ?? id;
  if (kind === "UPGRADE") return CONTENT.upgrades[id]?.name ?? id;
  if (kind === "ROOM") return CONTENT.rooms[id]?.name ?? id;
  if (kind === "MOOD") return MOOD_NAMES[id as InteriorMood] ?? id;
  const item = CONTENT.items[id];
  return item?.kind === "DECOR" && item.pet ? item.pet.name : item?.name ?? id;
}
