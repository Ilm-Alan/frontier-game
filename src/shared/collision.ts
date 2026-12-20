import type { Vec3 } from "./protocol";
import type { Box } from "./ground";

/** Slack (m) on a segment's per-column extent, so float error never drops a cell it touches. */
const ALONG_SLACK = 1e-6;
const ascending = (a: number, b: number) => a - b;

/** Broad phase only. Query results are reused and valid until the next query. */
export class BoxIndex {
  /** Per grid column and row: the indices of the boxes whose footprint overlaps that cell. */
  private readonly columns = new Map<number, Map<number, number[]>>();
  private readonly stamps: Float64Array;
  private readonly hits: number[] = [];
  private readonly result: Box[] = [];
  private stamp = 0;

  constructor(private readonly boxes: readonly Box[], private readonly cell = 8) {
    if (!Number.isFinite(cell) || cell <= 0) throw new Error("Invalid collision cell size");
    this.stamps = new Float64Array(boxes.length);
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]!;
      const minX = Math.floor((box.center[0] - box.size[0] / 2) / cell);
      const maxX = Math.floor((box.center[0] + box.size[0] / 2) / cell);
      const minZ = Math.floor((box.center[2] - box.size[2] / 2) / cell);
      const maxZ = Math.floor((box.center[2] + box.size[2] / 2) / cell);
      for (let x = minX; x <= maxX; x++) {
        let column = this.columns.get(x);
        if (!column) this.columns.set(x, column = new Map());
        for (let z = minZ; z <= maxZ; z++) {
          let bucket = column.get(z);
          if (!bucket) column.set(z, bucket = []);
          bucket.push(i);
        }
      }
    }
  }

  /** Boxes whose footprint may overlap the rectangle, in authored order. */
  near(minX: number, minZ: number, maxX: number, maxZ: number): readonly Box[] {
    this.begin();
    for (let x = Math.floor(minX / this.cell); x <= Math.floor(maxX / this.cell); x++)
      this.collect(x, Math.floor(minZ / this.cell), Math.floor(maxZ / this.cell));
    return this.finish();
  }

  /**
   * Boxes whose footprint may cross the segment's floor projection, in authored order: only the cells the segment
   * passes through, not its whole bounding rectangle, so a long diagonal sightline gathers its own corridor.
   */
  along(from: Vec3, to: Vec3): readonly Box[] {
    this.begin();
    const dx = to[0] - from[0], dz = to[2] - from[2];
    for (let x = Math.floor(Math.min(from[0], to[0]) / this.cell); x <= Math.floor(Math.max(from[0], to[0]) / this.cell); x++) {
      let low = Math.min(from[2], to[2]), high = Math.max(from[2], to[2]);
      if (dx !== 0) {
        const enter = Math.min(1, Math.max(0, (x * this.cell - from[0]) / dx));
        const leave = Math.min(1, Math.max(0, ((x + 1) * this.cell - from[0]) / dx));
        const a = from[2] + dz * enter, b = from[2] + dz * leave;
        low = Math.min(a, b);
        high = Math.max(a, b);
      }
      this.collect(x, Math.floor((low - ALONG_SLACK) / this.cell), Math.floor((high + ALONG_SLACK) / this.cell));
    }
    return this.finish();
  }

  private begin() {
    this.hits.length = 0;
    if (++this.stamp === Number.MAX_SAFE_INTEGER) {
      this.stamps.fill(0);
      this.stamp = 1;
    }
  }

  private collect(x: number, minZ: number, maxZ: number) {
    const column = this.columns.get(x);
    if (!column) return;
    for (let z = minZ; z <= maxZ; z++) {
      const bucket = column.get(z);
      if (!bucket) continue;
      for (const index of bucket) {
        if (this.stamps[index] === this.stamp) continue;
        this.stamps[index] = this.stamp;
        this.hits.push(index);
      }
    }
  }

  // Collision resolution is order-sensitive: retain the authored box order.
  private finish(): readonly Box[] {
    this.hits.sort(ascending);
    this.result.length = this.hits.length;
    for (let i = 0; i < this.hits.length; i++) this.result[i] = this.boxes[this.hits[i]!]!;
    return this.result;
  }
}
