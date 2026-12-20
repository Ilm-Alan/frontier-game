// Pickup XP arrives a fragment at a time: one rock's break pays an award per fragment scooped, and a neighbouring rock
// straight after can pay more within the same pass. They read as one running amount, so the awards of a burst share a
// single world float. A burst stays open while awards come within `PICKUP_XP_GAP_MS` of each other;
// kills, quests, discoveries and race rewards never join it.

/** The quiet gap between scooping passes (ms). */
export const PICKUP_XP_GAP_MS = 2400;

/** One running pickup total, fed by the awards' own timestamps. */
export class PickupXpBurst {
  private total = 0;
  private lastAt: number | null = null;

  /**
 * Adds `amount` awarded at `now` (ms, one clock): the burst's running total, and whether this award began a new burst
 * (nothing of the last one ran within the quiet gap).
 */
  add(amount: number, now: number): { total: number; started: boolean } {
    const started = this.lastAt === null || now - this.lastAt >= PICKUP_XP_GAP_MS;
    this.total = started ? amount : this.total + amount;
    this.lastAt = now;
    return { total: this.total, started };
  }

  /** Forgets the running burst: another character's session, or a notice gone before the next award. */
  reset() {
    this.total = 0;
    this.lastAt = null;
  }
}
