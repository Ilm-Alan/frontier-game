// The judgement of a press at or for the helm, asked by the system shard that decides it and by the client that answers
// the key at once, so the two refuse the same press for the same reason, in the same order. The client passes what it
// replicates and predicts; the shard passes what it holds.
import type { ShipAbility } from "./content";
import { inFatigueSpace, SOL_REGION_EDGES } from "./deep-space";
import type { Collider, FlightWorld, Vec3 } from "./flight";
import { volleyBlock } from "./gunnery";
import { enemyOnly, SHIP_ABILITIES } from "./ship-abilities";
import { helmInReach } from "./space";

/** Why a ship's helm answers nothing: its console is dark (a derelict), or null. */
export function helmRefusal(derelict: boolean): "DESTROYED" | null {
  return derelict ? "DESTROYED" : null;
}

/** What a helm ability press is judged by. */
export interface HelmAbilityPress {
  /** The pressed bar slot's ability (its kind and reach, m); null where the bar has none. */
  ability: { kind: ShipAbility["kind"]; range: number } | null;
  /** The ship is on a ride. */
  flightPath: boolean;
  /** When the ability is ready again (server ms; 0 for one never used) and the server clock now. */
  readyAt: number;
  now: number;
  /** Where the ship is. */
  from: Vec3;
  /**
   * The target asked for (null: none); what stands there now as the guns see it (null: nothing hittable), whether that
   * is an enemy rather than a rock, and whether a boss.
   */
  targetId: string | null;
  target: { position: Vec3; radius: number; isTarget(c: Collider): boolean; enemy: boolean; boss: boolean } | null;
  /** For a friendly ability, the friendly ship asked for as it stands now (null: none, or the ship itself, which is never out of reach). */
  friend: { position: Vec3; radius: number; isTarget(c: Collider): boolean } | null;
  world: FlightWorld;
}

/**
 * Why an ability on the bar cannot be used now, in the order the shard checks: the slot, a ride, a target the guns cannot
 * take (the guns switch on at a target, or off with none), the cooldown, then by whom it lands on: a hostile one's
 * target (an enemy, for all but the volley; never a boss for a snare or a hold), its reach and its cover; a friendly
 * one's friend, its reach and its cover. Field Repair restores nothing to a ship in Deep Space, whose drain nothing
 * outlasts (DESIGN).
 */
export function helmAbilityRefusal(press: HelmAbilityPress):
  "NO_ABILITY" | "IN_FLIGHT_PATH" | "INVALID_TARGET" | "COOLDOWN" | "NO_TARGET" | "IMMUNE" | "OUT_OF_RANGE" | "NO_LINE_OF_SIGHT" | "DEEP_SPACE" | null {
  const { ability, target, friend } = press;
  if (!ability) return "NO_ABILITY";
  if (press.flightPath) return "IN_FLIGHT_PATH";
  if (ability.kind === "GUNS") return press.targetId !== null && !target ? "INVALID_TARGET" : null;
  if (press.readyAt > press.now) return "COOLDOWN";
  switch (SHIP_ABILITIES[ability.kind].target) {
    case "SELF": return null;
    case "FRIENDLY":
      if (ability.kind === "FIELD_REPAIR" && inFatigueSpace(SOL_REGION_EDGES, friend?.position ?? press.from)) return "DEEP_SPACE";
      return friend ? volleyBlock(press.from, friend.position, friend.radius, ability.range, press.world, friend.isTarget) : null;
    case "HOSTILE":
      if (press.targetId === null) return "NO_TARGET";
      if (!target || (enemyOnly(ability.kind) && !target.enemy)) return "INVALID_TARGET";
      if (target.boss && bossImmune(ability.kind)) return "IMMUNE";
      return volleyBlock(press.from, target.position, target.radius, ability.range, press.world, target.isTarget);
  }
}

export const bossImmune = (kind: ShipAbility["kind"]) => kind === "ION_SNARE" || kind === "JAMMER";

/**
 * Why a captain may not take the helm: not aboard (`position`, where they stand in the cabin, is null), held by another,
 * or beyond the console's reach (`anywhere`: a developer's take from anywhere aboard).
 */
export function helmTakeRefusal(take: {
  position: Vec3 | null; pilotId: string | null; ownerId: string; captainId: string;
  cabin: Parameters<typeof helmInReach>[0]; side: "CLIENT" | "SERVER"; anywhere?: boolean;
}): "NOT_ABOARD" | "HELM_TAKEN" | "OUT_OF_RANGE" | null {
  if (!take.position) return "NOT_ABOARD";
  if (take.pilotId !== null && take.ownerId !== take.captainId) return "HELM_TAKEN";
  return take.anywhere || helmInReach(take.cabin, take.position, take.side) ? null : "OUT_OF_RANGE";
}

/** Why a captain may not leave the helm: they are not at it. */
export function helmLeaveRefusal(pilotId: string | null, captainId: string): "NOT_AT_HELM" | null {
  return pilotId === captainId ? null : "NOT_AT_HELM";
}
