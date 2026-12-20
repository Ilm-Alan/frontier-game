// Which enemies and training targets Tab and a hostile ability's auto-target may pick, and in what order: all judged
// from the camera, what the player is looking at. Pure but for the zone geometry (world.ts collision index) the sight
// test reads.
import type { Entity, Vec3 } from "../../shared/protocol";
import { yawQuat } from "../../shared/protocol";
import { trainingProp } from "../../shared/press";
import { bodyDistance, combatRadius, facingTarget, inAbilityRange, lineOfSight, sightOrigin, targetAnchor } from "../../shared/rules";
import { zoneGeometry } from "../../shared/world";
import { RADIUS } from "../../shared/ground";

export interface Targeter {
  selfId: string;
  position: Vec3;
  /** The camera's heading: the view looks along (−sin yaw, −cos yaw). */
  cameraYaw: number;
  /** How far it picks: the pressed ability's reach, or Tab's, the longest of the bar's. */
  range: number;
  now: number;
  /** When each enemy last hit the player, on the same clock as `now`. */
  struckAt: ReadonlyMap<string, number>;
  /** The zone stood in: its walls block sight. */
  zoneId: string;
}

/** How long after its last hit an enemy still counts as attacking the player. */
const ATTACKING_MS = 6000;

/** An enemy is attacking the player while it winds up at them, and for a while after its last hit on them. */
export function attacking(e: Entity, t: Pick<Targeter, "selfId" | "now" | "struckAt">): boolean {
  if (e.cast?.targetId === t.selfId) return true;
  const struck = t.struckAt.get(e.id);
  return struck !== undefined && t.now - struck < ATTACKING_MS;
}

/** A living enemy, or a training target, a hostile ability may be aimed at. */
export function attackable(e: Entity): boolean {
  return e.kind === "TRAINING" || e.kind === "ENEMY" && !e.defeated && e.state !== "EVADING";
}

/**
 * The enemies a hostile ability could be aimed at, ordered for picking: in reach and in sight, and in the view's half
 * or attacking the player from anywhere. Those in view come first, then those attacking, then by angle from the
 * view's centre and by distance. `fightOnly` keeps only those attacking the player.
 */
export function targetable(entities: Iterable<Entity>, t: Targeter, fightOnly = false): Entity[] {
  // The view's heading as a body's (0 faces +z), so the half in view is the one a body facing that way faces.
  const orientation = yawQuat(t.cameraYaw + Math.PI), eye = sightOrigin(t.position), { world } = zoneGeometry(t.zoneId);
  const candidates: { e: Entity; behind: number; idle: number; angle: number; distance: number }[] = [];
  for (const e of entities) {
    if (!attackable(e)) continue;
    const anchor = targetAnchor(e.motion.position, true);
    const radius = combatRadius(e);
    // A training target's own body never hides it.
    const through = trainingProp(t.zoneId, e.trainingId);
    if (!inAbilityRange(t, e.motion, t.range, radius, world) || !lineOfSight(eye, anchor, world.index, through)) continue;
    const faced = facingTarget(t.position, orientation, e.motion.position), hostile = attacking(e, t);
    if ((!faced && !hostile) || (fightOnly && !hostile)) continue;
    const dx = e.motion.position[0] - t.position[0], dz = e.motion.position[2] - t.position[2];
    const along = (-Math.sin(t.cameraYaw) * dx - Math.cos(t.cameraYaw) * dz) / (Math.hypot(dx, dz) || 1);
    candidates.push({
      e, behind: Number(!faced), idle: Number(!hostile), angle: Math.acos(Math.max(-1, Math.min(1, along))),
      distance: bodyDistance(t.position, e.motion.position, RADIUS, radius),
    });
  }
  return candidates
    .sort((a, b) => a.behind - b.behind || a.idle - b.idle || a.angle - b.angle || a.distance - b.distance || a.e.id.localeCompare(b.e.id))
    .map(({ e }) => e);
}

/** Tab: the next of `targetable` after the current target, wrapping; null when none. */
export function nextTarget(candidates: readonly { id: string }[], current: string | null): string | null {
  if (!candidates.length) return null;
  return candidates[(candidates.findIndex((e) => e.id === current) + 1) % candidates.length]!.id;
}

/**
 * `/target name`: of `candidates`, the nearest to `from` whose name starts with `text`, whatever its case; failing any,
 * the nearest with a later word that does ("jack" finds Threshing Jack). Null for blank text or nobody by that name.
 */
export function namedTarget(candidates: Iterable<{ id: string; name: string; position: Vec3 }>, from: Vec3, text: string): string | null {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return null;
  let best: string | null = null, bestRank = Infinity, bestAway = Infinity;
  for (const { id, name, position } of candidates) {
    const lower = name.toLowerCase(), rank = lower.startsWith(wanted) ? 0 : lower.split(/\s+/).some(word => word.startsWith(wanted)) ? 1 : 2;
    if (rank === 2) continue;
    const away = Math.hypot(position[0] - from[0], position[1] - from[1], position[2] - from[2]);
    if (rank < bestRank || (rank === bestRank && away < bestAway)) [best, bestRank, bestAway] = [id, rank, away];
  }
  return best;
}
