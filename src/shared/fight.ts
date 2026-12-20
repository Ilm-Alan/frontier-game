// Ships and enemies share one Shields pool, never restored in combat (helm abilities aside): a ship recovers a fixed
// fraction of capacity once out of combat, an enemy mends to whole on its flight home after a fight.
import { SOL_SOURCE } from "../../content/systems/sol";
import type { ShipDefense, SpawnSource } from "./content";
import { add, contact, distance, dot, normalize, scale, sub, type FlightWorld, type Vec3 } from "./flight";
import { campGap, PATROL, spawnRadius, territorySpacing, type Camp } from "./patrol";
import { fromLocal, SOL, type StarSystem } from "./space";

/** A defence as it stands: Shields in points (the maximum is the ship's ShipDefense or the enemy's `defense`). */
export interface Defense { shields: number }
/** A defence as everyone sees it on an entity: the share of its maximum, to 1/100. */
export type DefenseView = Defense;

export const FIGHT = {
  /** Dev ops put an enemy this far ahead by default, and a staged kill's loot this far. */
  spawnAhead: 400,
  lootAhead: 80,
  /** Look-ahead (m) beyond its own radius at which an enemy starts steering off a solid. */
  avoid: 80,
  /** Most levels a patrol's enemy may stand from its owning place's level, so the chart's levels tell what is there. */
  levelFit: 1,
} as const;

/** A whole defence. */
export const fullDefense = (max: Pick<ShipDefense, "shields">): Defense => ({ shields: max.shields });
/** Whether `d` is whole. */
export const isWhole = (d: Defense, max: Pick<ShipDefense, "shields">) => d.shields >= max.shields;
/** Deals `amount` to `d` (mutated), returning the Shields actually removed. */
export function soak(d: Defense, amount: number): number {
  const damage = Math.min(d.shields, Math.max(0, amount));
  d.shields -= damage;
  return damage;
}
/** A ship's out-of-combat recovery over `dt`; the caller owns the out-of-combat gate. */
export function regen(d: Defense, max: Pick<ShipDefense, "shields" | "regen">, dt: number): boolean {
  if (d.shields <= 0 || d.shields >= max.shields || max.regen <= 0 || dt <= 0) return false;
  d.shields = Math.min(max.shields, d.shields + max.regen * dt);
  return true;
}
const share = (value: number, max: number) => max > 0 ? Math.round((Math.max(0, value) / max) * 100) / 100 : 0;
/** `d` as entities show it. */
export const defenseView = (d: Defense, max: Pick<ShipDefense, "shields">): DefenseView => ({ shields: share(d.shields, max.shields) });

/**
 * Where a kind of enemy gathers: `count` of them about `position` within `radius` (patrol.ts `spawnRadius`), each back
 * after its enemy's rank's respawn once it dies (rules.ts `respawnSeconds`). Each member patrols alone, round its own
 * territory. `body` is the body its anchor hangs from, which places it in a travel region.
 */
export interface Spawn extends Camp { id: string; position: Vec3; body: string; radius: number }

/** How far from its centre a spawn's members patrol: territories in its ball and each patrol point's wander. */
export const patrolReach = (spawn: Pick<Spawn, "radius">) => spawn.radius + PATROL.wander;
/**
 * The centres of a spawn's territories, accepted by `clear`: the first about the camp's centre, each next one at the
 * camp's gap from its nearest neighbour and never inside `territorySpacing` of any, so a camp reads as one work site
 * with every member about the same flight from the next. When the ball cannot give a point that does both, the clear
 * point nearest that stands.
 */
export function placeTerritories(spawn: Spawn, rng: () => number, clear: (at: Vec3) => boolean = () => true): Vec3[] {
  const least = territorySpacing(spawn), gap = campGap(spawn), out: Vec3[] = [];
  for (let g = spawn.count; g > 0; g--) {
    let best: Vec3 | null = null, bestMiss = Infinity;
    for (let attempt = 0; attempt < 1000; attempt++) {
      const dir = normalize([rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1]);
      const at = add(spawn.position, scale(dir, spawn.radius * Math.cbrt(rng())));
      const near = out.reduce((least, other) => Math.min(least, distance(at, other)), Infinity);
      const spacing = (out.length ? Math.abs(near - gap) : distance(at, spawn.position)) + (near >= least ? 0 : 1e6 + least - near);
      // Clearance only ever adds to a miss, so a point already no better than the best needs no clearance test.
      if (spacing >= bestMiss) continue;
      const miss = spacing + (clear(at) ? 0 : 1e9);
      if (miss < bestMiss) { best = at; bestMiss = miss; }
      if (miss < 25) break;
    }
    out.push(best!);
  }
  return out;
}
/** Distance from `p` to the segment `a`–`b`. */
function segmentDistance(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / Math.max(1e-9, dot(ab, ab))));
  return distance(p, add(a, scale(ab, t)));
}
/** Whether a territory centred at `at` keeps its drifting patrol (wander, hull, steering look-ahead) clear of every solid and lane clear tube. */
export function territoryClear(system: StarSystem, world: FlightWorld, at: Vec3, hull: number): boolean {
  const reach = PATROL.wander + hull + FIGHT.avoid;
  let clear = true;
  world.colliders(at, reach, c => { if (clear && contact(at, reach, c)) clear = false; });
  for (const lane of system.lanes) for (let i = 1; clear && i < lane.points.length; i++)
    if (segmentDistance(at, lane.points[i - 1]!, lane.points[i]!) < lane.clear + reach) clear = false;
  return clear;
}

/**
 * A system's spawns, anchored to orbital structures (local axes) or physical sites (system axes). The content check
 * holds each within its owning place's proximity and its enemy's level to that place's (content/validate-space.ts).
 */
export function resolveSpawns(system: StarSystem, sources: readonly SpawnSource[]): readonly Spawn[] {
  return sources.map(s => {
    const structure = system.structures.find(st => st.id === s.at.from);
    const fields = {
      id: s.id, enemyId: s.enemyId, position: structure ? fromLocal(structure, s.at.offset) : add(system.sites.find(p => p.id === s.at.from)!.position, s.at.offset),
      body: system.bodyOf.get(s.at.from)!, count: s.count, ...(s.disposition !== undefined ? { disposition: s.disposition } : {}),
    };
    return { ...fields, radius: spawnRadius(fields) };
  });
}
export const SOL_SPAWNS = resolveSpawns(SOL, SOL_SOURCE.spawns);
