// The game's content assembled from the files under content/: each kind's entries keyed by id into its registry in a
// fixed order, every room design's doorways and cabin derived (room-kit.ts defineRoom), and the dev entries kept out of
// every enumeration. Nothing here checks: validate.ts checks the same files in the tests, the build and
// `bun run check --content`, and the game trusts what passed.
import {
  ABILITY_DEFAULTS, type Ability, type AbilityPool, type Content, type CrewMember, type Enemy, type Item, type ItemKind, type LootTable, type Maker,
  type Npc, type Quest, type ResourceDef, type ShipHull, type ShipUpgrade, type SpaceEnemy, type Vendor, type WeaponType, type Zone,
} from "./types";
import { contentFileKind, type ContentFileKind } from "./layout";
import { defineRoom, type RoomDesign, type RoomSource } from "../room-kit";

type Files = Readonly<Record<string, unknown>>;

/**
 * What a registry spread over several files lists first, so its order is the same whichever file holds an entry: by the
 * keys in turn, then file order (files sort by path) and the order within a file. Items run by kind, rooms by role, then the rooms by family (helms keep file order), zones by the levels they serve (route order, a wider band before a narrower one).
 */
function inOrder<T>(entries: readonly T[], ...keys: ((entry: T) => number)[]): T[] {
  const ranks = new Map(entries.map(entry => [entry, keys.map(key => key(entry))]));
  return [...entries].sort((a, b) => {
    const [x, y] = [ranks.get(a)!, ranks.get(b)!];
    for (let i = 0; i < keys.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
    return 0;
  });
}
const ITEM_KIND_ORDER: readonly ItemKind[] = ["WEAPON", "PART", "MOD", "SALVAGE", "CONSUMABLE", "BAG", "BLUEPRINT", "ROOM_BLUEPRINT", "HULL", "QUEST", "DECOR", "MOOD"];
const ROOM_ROLE_ORDER: readonly string[] = ["ROOM", "HELM"];
const ROOM_FAMILY_ORDER: readonly string[] = ["FRONTIER", "FLEET"];

/**
 * `quests` ordered so every quest follows its prerequisites: file order breaks ties, so a file that already lists
 * prerequisites first keeps its order and a quest may be added anywhere in it. Quests on a prerequisite cycle are left
 * in file order at the end (validate.ts refuses them).
 */
function byPrerequisites(quests: readonly Quest[]): Quest[] {
  const ids = new Set(quests.map(({ id }) => id));
  // How many prerequisites each quest still waits on, and the quests waiting on each id; the ready ones in file order.
  const waiting = quests.map(({ prerequisites }) => prerequisites.filter(pre => ids.has(pre)).length);
  const waiters = new Map<string, number[]>();
  for (const [i, { prerequisites }] of quests.entries()) for (const pre of prerequisites) if (ids.has(pre)) {
    const list = waiters.get(pre);
    if (list) list.push(i); else waiters.set(pre, [i]);
  }
  const ready: number[] = [];
  for (const [i, count] of waiting.entries()) if (count === 0) ready.push(i);
  const placed = new Set<string>(), out: Quest[] = [];
  while (ready.length) {
    const quest = quests[ready.shift()!]!;
    if (placed.has(quest.id)) continue;
    placed.add(quest.id);
    out.push(quest);
    for (const i of waiters.get(quest.id) ?? []) if (--waiting[i]! === 0) {
      const at = ready.findIndex(other => other > i);
      ready.splice(at < 0 ? ready.length : at, 0, i);
    }
  }
  for (const quest of quests) if (!placed.has(quest.id)) out.push(quest);
  return out;
}

/** The entries of `files` of `kind`, live or dev, in file order. */
function listed<T>(files: Files, kind: ContentFileKind, dev: boolean): T[] {
  return Object.entries(files).flatMap(([file, value]) => {
    const spec = contentFileKind(file);
    return spec?.kind === kind && !!spec.dev === dev ? (spec.single ? [value] : value as unknown[]) as T[] : [];
  });
}

/** Each registry's entries in its order, live and dev apart: what the registries are keyed from, and what validate.ts checks. */
export function contentEntries(files: Files) {
  const live = <T>(kind: ContentFileKind) => listed<T>(files, kind, false), dev = <T>(kind: ContentFileKind) => listed<T>(files, kind, true);
  return {
    live: {
      abilities: live<Ability>("abilities"), weaponTypes: live<WeaponType>("weapon-types"), resources: live<ResourceDef>("resources"),
      abilityPools: live<AbilityPool>("ability-pools"), items: inOrder(live<Item>("items"), item => ITEM_KIND_ORDER.indexOf(item.kind)),
      makers: live<Maker>("makers"), enemies: live<Enemy>("enemies"), loot: live<LootTable>("loot"), npcs: live<Npc>("npcs"),
      crew: live<CrewMember>("crew"), vendors: live<Vendor>("vendors"), quests: live<Quest>("quests"), ships: live<ShipHull>("ships"),
      rooms: inOrder(live<RoomSource>("rooms"), room => ROOM_ROLE_ORDER.indexOf(room.role), room => room.role === "ROOM" ? ROOM_FAMILY_ORDER.indexOf(room.family) : 0),
      spaceEnemies: live<SpaceEnemy>("space-enemies"), upgrades: live<ShipUpgrade>("upgrades"),
      zones: inOrder(live<Zone>("zones"), zone => zone.levels[0], zone => -zone.levels[1]),
    },
    dev: { abilities: dev<Ability>("abilities"), abilityPools: dev<AbilityPool>("ability-pools"), items: dev<Item>("items"), enemies: dev<Enemy>("enemies") },
  };
}

const keyed = <T extends { id: string }>(entries: readonly T[]): Record<string, T> => Object.fromEntries(entries.map(entry => [entry.id, entry]));
const withDefaults = (abilities: readonly Ability[]) => keyed(abilities.map(ability => ({ ...ABILITY_DEFAULTS, ...ability })));
const DEV_TABLES = ["abilities", "abilityPools", "items", "enemies"] as const;
/** The dev registries, beside the live ones. */
export type DevRegistries = { [K in (typeof DEV_TABLES)[number]]: Record<string, Content[K][string]> };

/** The registries of `files`, live, with the dev registries apart (validate.ts checks the two together). */
export function assembleParts(files: Files): { content: Content; dev: DevRegistries } {
  const { live, dev: devEntries } = contentEntries(files);
  const items = keyed(live.items);
  const rooms: Record<string, RoomDesign> = {};
  for (const source of live.rooms) rooms[source.id] = defineRoom(source, items);
  const dev: DevRegistries = {
    abilities: withDefaults(devEntries.abilities), abilityPools: keyed(devEntries.abilityPools), items: keyed(devEntries.items), enemies: keyed(devEntries.enemies),
  };
  const content: Content = {
    abilities: withDefaults(live.abilities), weaponTypes: keyed(live.weaponTypes), resources: keyed(live.resources), abilityPools: keyed(live.abilityPools),
    items, makers: keyed(live.makers), enemies: keyed(live.enemies), loot: keyed(live.loot), npcs: keyed(live.npcs), crew: keyed(live.crew),
    vendors: keyed(live.vendors), quests: keyed(live.quests), questList: byPrerequisites(live.quests), ships: keyed(live.ships), rooms,
    spaceEnemies: keyed(live.spaceEnemies), upgrades: keyed(live.upgrades), zones: keyed(live.zones),
    dev: { abilities: Object.keys(dev.abilities), abilityPools: Object.values(dev.abilityPools), items: Object.keys(dev.items), enemies: Object.keys(dev.enemies) },
  };
  return { content, dev };
}

/**
 * `content` with each dev entry reachable by id in its live registry but kept out of every enumeration of it (DevContent).
 * Writable as a live entry is, so a tool measuring a dev weapon (the combat sim's bare kit) can swap it and put it back.
 */
export function withDevHidden({ content, dev }: { content: Content; dev: DevRegistries }): Content {
  for (const table of DEV_TABLES)
    for (const [devId, entry] of Object.entries(dev[table])) Object.defineProperty(content[table], devId, { value: entry, enumerable: false, writable: true });
  return content;
}

/** The game's registries from `files`, trusted as checked. */
export const assembleContent = (files: Files): Content => withDevHidden(assembleParts(files));
