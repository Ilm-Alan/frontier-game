// Ranges of a fixed pool handed out and given back (the world's geometry pools, its posed vertices, the decal table).
// First fit, from the low end, or from the high end (`high`). The ends keep two kinds apart. At the low end things come
// and go one by one, and a gap is taken again by the next that fits it. At the high end stands what leaves all
// together (a zone's packs), so that end is free in one piece for the next lot, however large.

/** A run of a pool: its first element and its length. */
export interface Range { start: number; count: number }

export class RangePool {
  /** The free runs, by start, merged: no two touch. */
  private readonly free: Range[];
  private held = 0;

  constructor(readonly capacity: number) {
    this.free = capacity > 0 ? [{ start: 0, count: capacity }] : [];
  }

  /** Elements handed out. */
  get used(): number { return this.held; }

  /** The longest free run: the most one allocation can take. */
  get largestFree(): number {
    let largest = 0;
    for (const run of this.free) largest = Math.max(largest, run.count);
    return largest;
  }

  /**
   * `count` elements in one run, or null where no free run is long enough. The first run from the low end that fits
   * gives its start; with `high`, the first from the high end gives its end.
   */
  allocate(count: number, high = false): number | null {
    if (count <= 0) return 0;
    const runs = this.free;
    for (let k = 0; k < runs.length; k++) {
      const i = high ? runs.length - 1 - k : k, run = runs[i]!;
      if (run.count < count) continue;
      const start = high ? run.start + run.count - count : run.start;
      if (!high) run.start += count;
      run.count -= count;
      if (!run.count) runs.splice(i, 1);
      this.held += count;
      return start;
    }
    return null;
  }

  /** Gives back `count` elements from `start` (one allocation's), merged with the free runs beside them. */
  release(start: number, count: number): void {
    if (count <= 0) return;
    const runs = this.free;
    let i = 0;
    while (i < runs.length && runs[i]!.start < start) i++;
    const before = runs[i - 1], after = runs[i];
    if ((before && before.start + before.count > start) || (after && start + count > after.start) || start < 0 || start + count > this.capacity)
      throw new Error(`range ${start}+${count} is not held`);
    this.held -= count;
    let end = start + count;
    if (after && after.start === end) {
      end += after.count;
      runs.splice(i, 1);
    }
    if (before && before.start + before.count === start) {
      before.count = end - before.start;
      return;
    }
    runs.splice(i, 0, { start, count: end - start });
  }
}
