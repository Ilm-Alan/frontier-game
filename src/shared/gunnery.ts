// The ship's guns and abilities: the guns are an auto attack the system shard fires at the pilot's
// target whenever it is within the guns' cone off the nose, in range and in sight; the static world in the way (a
// rock, a station's boxes and tanks, a landmark) is cover, and moving solids never are. The
// server decides every hit (server/system/gunnery.ts); its bolts are drawn flying to the target and decide nothing.
// Enemies fire under the same rule, in the same cone. Guns, Missile Volley and the flown hull's abilities share one bar.
import { CONTENT, MISSILE_VOLLEY, MODULE_KINDS, type ShipAbility } from "./content";
import { add, dot, flightPathEntry, length, rotate, scale, sub, type Collider, type FlightWorld, type Quat, type Vec3 } from "./flight";
import { BASIC_GUNS } from "./ship-abilities";
import { gainOf, shipAbility, upgradesOf } from "./ship-stats";
import type { ActiveUpgrades } from "./protocol/ship";
import { boundaryGap, withinBoundary } from "./space-boundary";

export const GUNNERY = {
  /** The guns fire at a target within this angle (rad) of the nose. */
  cone: (25 * Math.PI) / 180,
  /** Bolts are shown to pilots within this range (m). */
  seen: 4000,
} as const;

/** Why the guns (or an enemy's) hold fire at a target: too far, off the cone, or something solid between. */
export type FireBlock = "OUT_OF_RANGE" | "OFF_CONE" | "NO_LINE_OF_SIGHT";

/**
 * Whether a segment from `from` toward `target` passes through the static world (cover: a rock, a station's boxes and
 * tanks) before the target's own near side; `isTarget` tells the target's own solid apart.
 */
export function blocked(from: Vec3, target: Vec3, targetRadius: number, world: FlightWorld, isTarget: (c: Collider) => boolean): boolean {
  const to = sub(target, from), span = length(to);
  const reach = boundaryGap(span, targetRadius);
  if (reach <= 0) return false;
  const dir = scale(to, 1 / span), path = scale(dir, reach);
  let hit = false;
  world.colliders(add(from, scale(dir, reach / 2)), reach / 2 + 5, c => {
    if (hit || isTarget(c)) return;
    if (c.kind === "SPHERE") {
      const rel = sub(c.center, from), along = dot(rel, dir);
      if (along <= 0 || along - c.radius >= reach) return;
      const off = length(sub(rel, scale(dir, along)));
      // Starting inside a rock (scraping it) is not cover.
      if (off < c.radius && length(rel) > c.radius) hit = true;
      return;
    }
    // A box or tank: the segment enters it, not starting inside (a ship nosed into a station's hull still fires out).
    const entry = flightPathEntry(from, path, 0, 1, c);
    if (entry !== null && entry > 0) hit = true;
  });
  return hit;
}

/** Whether a target `span` m off along `to` (radius `targetRadius`) lies outside the arc of `cone` rad round the nose (unit) of a shooter. */
export function offCone(nose: Vec3, to: Vec3, span: number, targetRadius: number, cone: number): boolean {
  return span > targetRadius && dot(nose, to) / span < Math.cos(cone);
}

/** What stops a shot from `from` (nose `nose`, unit) at a sphere of `targetRadius` at `target`; null when it may fire. */
export function gunsBlock(from: Vec3, nose: Vec3, target: Vec3, targetRadius: number, range: number, cone: number, world: FlightWorld,
  isTarget: (c: Collider) => boolean): FireBlock | null {
  if (!withinBoundary(from, target, targetRadius, range)) return "OUT_OF_RANGE";
  const to = sub(target, from);
  if (offCone(nose, to, length(to), targetRadius, cone)) return "OFF_CONE";
  return blocked(from, target, targetRadius, world, isTarget) ? "NO_LINE_OF_SIGHT" : null;
}

/** What stops a volley from `from` at a sphere of `targetRadius` at `target`: it flies from every side of the hull, so no arc, only reach and cover; null when it may launch. */
export function volleyBlock(from: Vec3, target: Vec3, targetRadius: number, range: number, world: FlightWorld,
  isTarget: (c: Collider) => boolean): Exclude<FireBlock, "OFF_CONE"> | null {
  if (!withinBoundary(from, target, targetRadius, range)) return "OUT_OF_RANGE";
  return blocked(from, target, targetRadius, world, isTarget) ? "NO_LINE_OF_SIGHT" : null;
}

/** Tells a mineable rock's own solid (`center` its whole-rock sphere) apart from the cover before it: `blocked`'s `isTarget` for a rock target. */
export const rockSolidAt = (center: Readonly<Vec3>) => (c: Collider): boolean =>
  c.kind === "SPHERE" && c.center.every((v, k) => v === center[k]);

/** When the guns' auto next comes due after a shot due at `from` (server ms): the mounts take turns, one bolt each `interval` seconds. */
export const nextShotAfter = (from: number, interval: number): number => from + interval * 1000;

/** Missiles leave `out` metres outboard of the guns, pair by pair, `back` metres behind their muzzles. */
const VOLLEY = { out: 0.9, back: 1.5 } as const;
/** Where missile `index` of a volley leaves a hull with gun `mounts` (ship frame): they fan off outboard of the guns in pairs, clear of the hull. */
export function volleyMount(mounts: readonly (readonly number[])[], index: number): Vec3 {
  const [x, y, z] = mounts[index % mounts.length]!, out = VOLLEY.out * (1 + Math.floor(index / mounts.length));
  return [x! + Math.sign(x!) * out, y!, z! - VOLLEY.back];
}

/** Where mount `index` of a hull's `mounts` (they take turns) sits in system space. */
export const muzzleAt = (mounts: readonly (readonly number[])[], index: number, position: Vec3, orientation: Quat): Vec3 =>
  add(position, rotate(orientation, mounts[index % mounts.length]!));

export function abilityBar(hullId: string, active: ActiveUpgrades, level: number): { slot: number; abilityId: string | null; ability: ShipAbility }[] {
  const hull = CONTENT.ships[hullId];
  if (!hull) throw new Error(`no hull ${hullId}`);
  const upgrades = upgradesOf(active);
  return [{ slot: 1, abilityId: null, ability: BASIC_GUNS },
    ...active.MISSILES ? [{ slot: 2, abilityId: MISSILE_VOLLEY, ability: shipAbility(MISSILE_VOLLEY, level, upgrades) }] : [],
    ...hull.abilities.flatMap((id, index) => {
      const kind = MODULE_KINDS[index]!;
      return active[kind] ? [{ slot: index + 3, abilityId: id, ability: shipAbility(id, level, upgrades, gainOf(upgrades, kind)) }] : [];
    })];
}
