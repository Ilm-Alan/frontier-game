// A hit shows on what it strikes as its blow is struck (shots.ts `hitLanding`): a machine's swing reaching a suit, a
// punch or raked burst's first round, a chain's later jumps. A projectile's flight is the server's, which sends the hit
// as it lands; the swing or the muzzle's beat still comes after the message. So the Shields reading a hit carries, and a
// killing blow's fall with all the server says of the fallen after it, wait here until then. Motion is never held: a
// wreck does not move.
import type { CombatHit, Meter, ServerEvents } from "../shared/protocol";

/** What the ground scene replicates of an entity, which a hit in the air may hold. */
export type Held =
  | { op: "entity_enter"; d: ServerEvents["entity_enter"] }
  | { op: "entity_update"; d: ServerEvents["entity_update"] }
  | { op: "entity_leave"; d: ServerEvents["entity_leave"] }
  | { op: "combat_hit"; d: CombatHit };

/** The replica's side: which arrivals apply now, and which wait for their hit to land. */
export class Landings {
  /** Arrivals so far: a reading that arrived later is newer. */
  private arrivals = 0;
  /** The arrival each entity's Shields last came from: an older reading never replaces a newer one. */
  private readonly shown = new Map<string, number>();
  /** Hits in the air and when each lands (ms); a killing blow holds what arrives about its target until then (`held`). */
  private readonly air: { at: number; arrival: number; hit: CombatHit; held?: Held[] }[] = [];

  /** `held` arriving at `now`; `landsIn`: ms until a hit lands. Whether to replicate it now; if not, `due` returns it. */
  arrive(held: Held, now: number, landsIn = 0): boolean {
    const arrival = ++this.arrivals;
    const id = subject(held), body = held.op === "entity_enter" ? held.d.entity.bodyOf : undefined;
    // A captain's body appearing as they fall is part of the fall.
    const falling = this.air.find(entry => entry.held && (entry.hit.targetId === id || entry.hit.targetId === body ||
      entry.held.some(other => other.op === "entity_enter" && other.d.entity.id === id)));
    if (falling) {
      falling.held!.push(held);
      return false;
    }
    if (held.op === "combat_hit" && landsIn > 0) {
      this.air.push({ at: now + landsIn, arrival, hit: held.d, ...(held.d.defeated ? { held: [] } : {}) });
      return false;
    }
    this.note(held, arrival);
    return true;
  }

  /**
   * What has landed by `now`, in landing order: each hit unless its target already shows a newer reading, and a killing
   * blow with everything it held.
   */
  due(now: number): Held[] {
    const landed: Held[] = [];
    for (;;) {
      let next = -1;
      for (let i = 0; i < this.air.length; i++)
        if (this.air[i]!.at <= now && (next < 0 || this.air[i]!.at < this.air[next]!.at)) next = i;
      if (next < 0) return landed;
      const { arrival, hit, held } = this.air.splice(next, 1)[0]!;
      if (held) {
        // Everything about the fallen that arrived after the blow came with it, so it is the newest there is.
        for (const each of [{ op: "combat_hit", d: hit } as const, ...held]) {
          this.note(each, this.arrivals);
          landed.push(each);
        }
      } else if (arrival > (this.shown.get(hit.targetId) ?? 0)) {
        this.note({ op: "combat_hit", d: hit }, arrival);
        landed.push({ op: "combat_hit", d: hit });
      }
    }
  }

  /** A new frame of reference: nothing in the air lands in it. */
  clear() {
    this.air.length = 0;
    this.shown.clear();
  }

  private note(held: Held, arrival: number) {
    const id = subject(held);
    if (held.op === "entity_leave") this.shown.delete(id);
    else if (held.op !== "entity_update" || held.d.shields) this.shown.set(id, arrival);
  }
}

function subject(held: Held): string {
  return held.op === "entity_enter" ? held.d.entity.id : held.op === "combat_hit" ? held.d.targetId : held.d.id;
}

/**
 * The captain's own Shields as their frame shows them: the live reading, but while blows at them are in the air, what
 * they held before the first of those, stepping to each blow's own reading as it lands.
 */
export class SelfShields {
  private readonly air: { at: number; shields: Meter }[] = [];
  private held: Meter | null = null;

  /** A blow at the captain arriving at `now` that lands in `landsIn` ms. */
  struck(hit: Pick<CombatHit, "amount" | "shields">, now: number, landsIn: number) {
    if (landsIn <= 0) return;
    if (!this.air.length) this.held = { ...hit.shields, value: Math.min(hit.shields.max, hit.shields.value + hit.amount) };
    this.air.push({ at: now + landsIn, shields: hit.shields });
  }

  /** What the frame shows at `now` (ms) in place of `live`. */
  shown(live: Meter, now: number): Meter {
    for (;;) {
      let next = -1;
      for (let i = 0; i < this.air.length; i++)
        if (this.air[i]!.at <= now && (next < 0 || this.air[i]!.at < this.air[next]!.at)) next = i;
      if (next < 0) break;
      this.held = this.air.splice(next, 1)[0]!.shields;
    }
    return this.air.length ? this.held! : live;
  }
}
