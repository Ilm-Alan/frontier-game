// Mining (Mine): shoot a field's rock apart and fly through the pieces to scoop them into the hold.
// Which rocks can be mined, how much each takes and gives, and the numbers both sides read. The system shard owns
// each rock's health, which are broken and when they come back (server/system/mining.ts); the client hides the broken
// ones and keeps them out of its flight world (space.ts systemWorld). Only a field's named rocks are mined (fields.ts:
// `<field>:<index>`, the same on every client and server), and a place's cache.
import type { Vec3 } from "./flight";
import { ROCK_SOLID, type Piece } from "./fields";
import { SOL, type StarSystem } from "./space";
import { MINING_CACHES, MINING_FIELDS, ROCK_SIZES, type RockSize } from "../../content/mining";
import { expectedUpgrades } from "../../content/upgrades";
import { shipGuns, shipUtility, upgradesOf } from "./ship-stats";
import { activeUpgrades } from "./ship-upgrades";
import { CONTENT, type Guns } from "./content";
import { SALVAGE_CACHE_NAME } from "./waypoint";
import { killXpRate } from "./power";

export const MINE = {
  /** Solo return time for a broken rock or salvage node; nearby eligible pilots speed up its running timer. */
  respawnMs: 180_000,
  /** A landmark's cache is a shared find with this solo return time, not a mining field. */
  cacheRespawnMs: 600_000,
  /** Fragments drift out from the break at `spread` m/s (min, max), bleeding speed at `drag` per second (they last REMAINS.ms). */
  spread: [5, 12] as const,
  drag: 0.7,
  /**
 * A wingmate is with you within `wingRange` m: a tap (a rock's, its fragments') holds while one of its party flies
 * within it, and a race finish is told to the party within it.
   */
  wingRange: 2000,
  /** A mined rock is marked and glints at the helm within this many metres of the ship. */
  sighted: 1500,
  /** A rock is picked as a target within this many metres of the ship, and its damage is told that far. */
  picked: 5000,
  /**
   * A collected fragment pays the XP of this many seconds of fighting at its place's level (`fragmentXp`), so mining
   * a field keeps the same share of what fighting pays at every level: about a third, its real pay being the ore.
   */
  fragmentFightSeconds: 2.6,
} as const;
/** XP for each fragment collected from a rock, node or cache of a place at `level`. */
export const fragmentXp = (level: number) => Math.round(killXpRate(level) * MINE.fragmentFightSeconds);

/**
 * The guns a captain at `level` is expected to fly against rock: owner power, and the highest DAMAGE, FIRE_RATE and
 * MINING tiers priced at or below the level (`damage` is what a shot takes off a rock).
 */
export function miningGuns(level: number): Guns {
  const active = activeUpgrades(new Set(expectedUpgrades(level).map(upgrade => upgrade.id))), guns = shipGuns(level, upgradesOf(active));
  return { ...guns, damage: guns.damage * shipUtility(active).rockDamage };
}
/** Budget a stationary rock against the expected guns at its place's level, not the shooter's level. */
export function rockHealth(size: RockSize, level: number): number {
  const guns = miningGuns(level);
  return Math.ceil(ROCK_SIZES[size].breakSeconds * guns.damage / guns.interval);
}

/** A rock that breaks: what it gives, and how much it takes. */
export interface Mineable {
  rock: Piece;
  sourceId: string;
  /** The salvage item each fragment is. */
  ore: string;
  /** A seam rock: its veins glow, and it breaks into the field's rarer ore. */
  seam: boolean;
  health: number;
  /** What a player reads on it, where its field names its rocks (content/mining.ts); else its ore's name. */
  name?: string;
  fragments: number;
  size: RockSize | "CACHE";
  level: number;
  /** XP for each collected fragment; the source travels with it. */
  xp: number;
  kind: "ROCK" | "SALVAGE" | "CACHE";
  respawnMs: number;
}

/** A stable hash of a rock's id into [0, 1): which rocks are seam rocks, the same everywhere. */
function unit(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
/** Every rock in `system` that breaks, by id: each authored mining rock of a field, and each cache (content/mining.ts). */
function mineablesOf(system: StarSystem): ReadonlyMap<string, Mineable> {
  const out = new Map<string, Mineable>();
  for (const f of system.fields) {
    const field = MINING_FIELDS[f.id];
    if (!f.ore || !field) continue;
    for (const size of Object.keys(field.rocks) as RockSize[]) for (const index of field.rocks[size]) {
      const rock = f.rocks.find(rock => rock.id === `${f.id}:${index}`);
      if (!rock) continue;
      const seam = unit(rock.id) < f.ore.seamShare;
      out.set(rock.id, {
        rock, sourceId: f.id, ore: seam ? f.ore.seam : f.ore.common, seam,
        health: rockHealth(size, f.level), fragments: field.fragments?.[size] ?? ROCK_SIZES[size].fragments,
        size, level: f.level, xp: fragmentXp(f.level), ...(field.name ? { name: field.name } : {}),
        kind: /^(salvage-|cargo:)/.test(rock.model) ? "SALVAGE" : "ROCK",
        respawnMs: field.respawnSeconds === undefined ? MINE.respawnMs : field.respawnSeconds * 1000,
      });
    }
  }
  for (const poi of system.sites) {
    const reward = MINING_CACHES[poi.id];
    if (poi.cache && reward) {
      const { rock, item, fragments } = poi.cache;
      out.set(rock.id, { rock, sourceId: poi.id, ore: item, seam: false, ...reward, xp: fragmentXp(poi.level),
        fragments, size: "CACHE", level: poi.level, kind: "CACHE", respawnMs: MINE.cacheRespawnMs });
    }
  }
  return out;
}
export const SOL_MINEABLES = mineablesOf(SOL);

/**
 * One name across targeting, markers and the hover title, without turning a cache into a separate charted place: what
 * its field calls its rocks, else what it holds, its item's name without " Ore" ("Iron", "Cobalt", "Starglass", "Scrap
 * Plate"). A field's rarer rocks read apart by their different ore.
 */
export const mineableName = (m: Mineable): string =>
  m.kind === "CACHE" ? SALVAGE_CACHE_NAME : m.name ?? (CONTENT.items[m.ore]?.name ?? m.ore).replace(/ Ore$/, "");
/** A rock's solid radius: what a bolt must pass within to hit it (space.ts collides ships with the same sphere). */
export const rockSolid = (rock: Piece) => rock.radius * ROCK_SOLID;

/** The direction each of `count` fragments leaves a break in, evenly spread over the sphere (a golden spiral), turned by `seed`. */
export function fragmentDirections(count: number, seed: number): Vec3[] {
  const out: Vec3[] = [];
  const turn = seed * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * (i + 0.5)) / count, r = Math.sqrt(1 - y * y), a = i * 2.399963 + turn;
    out.push([Math.cos(a) * r, y, Math.sin(a) * r]);
  }
  return out;
}
