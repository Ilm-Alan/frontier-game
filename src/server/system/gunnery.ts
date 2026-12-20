// The guns and ship abilities on the system shard (shared/gunnery.ts the numbers and the rule). The
// guns are an auto attack, as on the ground (server/zone/combat.ts startAuto/runAuto): switched on at a target, they
// fire by themselves a bolt each `guns.interval` whenever the target is within GUNNERY.cone of the nose, in range and
// in sight, and hold fire otherwise; they stop when the target is gone. Each shot's hit is decided as it is fired and
// lands when its bolt (or missile) would arrive. Ability cooldowns are kept here too. The shard owns what a hit does.
import { add, distance, forwardOf, length, normalize, rotate, scale, sub, type Collider, type FlightState, type FlightWorld, type Vec3 } from "../../shared/flight";
import { gunsBlock, GUNNERY, muzzleAt, nextShotAfter, volleyMount } from "../../shared/gunnery";
import type { Guns } from "../../shared/content";
import type { BoltKind } from "../../shared/protocol";
import { boundaryDistance } from "../../shared/space-boundary";

/** A combat target as the guns see it now: a rock, an enemy or a wreck, `radius` its surface's distance from its centre toward the shooter. */
export interface GunTarget { position: Vec3; velocity: Vec3; radius: number; isTarget(c: Collider): boolean }
/** A shot fired: drawn by every pilot near (`space_bolt`), its hit landing at server ms `landsAt`. */
export interface Shot { targetId: string; kind: BoltKind; origin: Vec3; velocity: Vec3; at: number; landsAt: number; damage: number }
/** How far behind `now` a countdown that came due may catch up (one server tick): never a burst after a pause. */
const CATCH_UP_MS = 100;
/** A bolt from `origin` to meet `target`, on top of the shooter's `velocity`: its velocity and when it arrives. */
function flyTo(origin: Vec3, target: GunTarget, speed: number, velocity: Vec3, now: number): { velocity: Vec3; landsAt: number } {
  let aim = target.position;
  for (let i = 0; i < 3; i++) aim = add(target.position, scale(target.velocity, distance(aim, origin) / speed));
  const v = add(scale(normalize(sub(aim, origin)), speed), velocity);
  return { velocity: v, landsAt: now + (boundaryDistance(origin, aim, target.radius) / Math.max(1, length(v))) * 1000 };
}

export class GunState {
  /** The target the auto runs at; null while off. */
  targetId: string | null = null;
  /** Ability (its ladder kind) → server ms it is ready again; kept across a hull change. */
  readonly cooldowns = new Map<string, number>();
  private nextShot = 0;
  private mount = 0;
  private readonly pending: Shot[] = [];

  /** Switches the auto on at `targetId` (a new target keeps the countdown, as on the ground). Whether it changed. */
  start(targetId: string): boolean {
    if (this.targetId === targetId) return false;
    this.targetId = targetId;
    return true;
  }
  /** Switches the auto off. Whether it was on. */
  stop(): boolean {
    if (this.targetId === null) return false;
    this.targetId = null;
    return true;
  }
  /** Drops every shot still in flight (the ship was destroyed or left). */
  clear() {
    this.pending.length = 0;
  }

  /**
 * Runs the auto to `now` at `target` (the auto's target as it is now): each bolt that comes due fires from the hull's
 * next mount if the target is within the cone, range and sight from the ship, and the countdown waits while it is not.
 * Returns the shots.
 */
  run(guns: Guns, mounts: readonly (readonly number[])[], state: FlightState, target: GunTarget, world: FlightWorld, now: number): Shot[] {
    const fired: Shot[] = [];
    if (this.targetId === null) return fired;
    const nose = forwardOf(state.orientation);
    this.nextShot = Math.max(this.nextShot, now - CATCH_UP_MS);
    while (this.nextShot <= now) {
      if (gunsBlock(state.position, nose, target.position, target.radius, guns.range, GUNNERY.cone, world, target.isTarget)) {
        this.nextShot = now;
        break;
      }
      const origin = muzzleAt(mounts, this.mount++, state.position, state.orientation);
      const flight = flyTo(origin, target, guns.speed, state.velocity, now);
      const shot: Shot = { targetId: this.targetId, kind: "GUN", origin, at: now, damage: guns.damage, ...flight };
      this.pending.push(shot);
      fired.push(shot);
      this.nextShot = nextShotAfter(this.nextShot, guns.interval);
    }
    return fired;
  }
  /** Launches `count` missiles at `target` (`targetId`), `damage` each, at `speed`: fanned off outboard of the guns at `mounts`, each landing on its own. */
  volley(targetId: string, mounts: readonly (readonly number[])[], state: FlightState, target: GunTarget, count: number, damage: number, speed: number, now: number): Shot[] {
    const shots: Shot[] = [];
    for (let i = 0; i < count; i++) {
      const origin = add(state.position, rotate(state.orientation, volleyMount(mounts, i)));
      const flight = flyTo(origin, target, speed, state.velocity, now);
      // Missiles curve in: each lands a little after the last.
      const shot: Shot = { targetId, kind: "MISSILE", origin, at: now, damage, velocity: flight.velocity, landsAt: flight.landsAt + i * 120 };
      this.pending.push(shot);
      shots.push(shot);
    }
    return shots;
  }
  /** The shots whose hits land by `now`, oldest first. */
  land(now: number): Shot[] {
    const due = this.pending.filter(s => s.landsAt <= now);
    if (due.length) for (let i = this.pending.length - 1; i >= 0; i--) if (this.pending[i]!.landsAt <= now) this.pending.splice(i, 1);
    return due;
  }
}
