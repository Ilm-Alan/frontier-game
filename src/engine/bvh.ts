// A binary BVH over triangles, built with binned SAH, shared by build-time lighting and live camera obstruction.
// Nodes are 8 words: min.xyz, left child (interior) or first triangle (leaf), max.xyz, triangle count (0: interior).
// A node's two children are adjacent; `order` lists the input triangles in leaf order.

const BINS = 16;
const LEAF_TRIANGLES = 4;
/** SAH cost of one traversal step against one triangle test. */
const TRAVERSAL_COST = 1;

export interface Bvh { nodes: Float32Array<ArrayBuffer>; order: Uint32Array<ArrayBuffer> }

/** `triangles` holds 9 floats per triangle: its three corners. */
export function buildBvh(triangles: Float32Array): Bvh {
  const count = triangles.length / 9;
  const order = new Uint32Array(count);
  if (!count) return { nodes: new Float32Array(0), order };
  const centroids = new Float32Array(count * 3);
  const boxes = new Float32Array(count * 6);
  for (let t = 0; t < count; t++) {
    order[t] = t;
    for (let a = 0; a < 3; a++) {
      const p0 = triangles[t * 9 + a]!, p1 = triangles[t * 9 + 3 + a]!, p2 = triangles[t * 9 + 6 + a]!;
      const lo = Math.min(p0, p1, p2), hi = Math.max(p0, p1, p2);
      boxes[t * 6 + a] = lo;
      boxes[t * 6 + 3 + a] = hi;
      centroids[t * 3 + a] = (lo + hi) / 2;
    }
  }
  const bounds = (first: number, n: number) => {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = first; i < first + n; i++) {
      const o = order[i]! * 6;
      x0 = Math.min(x0, boxes[o]!); y0 = Math.min(y0, boxes[o + 1]!); z0 = Math.min(z0, boxes[o + 2]!);
      x1 = Math.max(x1, boxes[o + 3]!); y1 = Math.max(y1, boxes[o + 4]!); z1 = Math.max(z1, boxes[o + 5]!);
    }
    return [x0, y0, z0, x1, y1, z1];
  };
  const area = (b: ArrayLike<number>) => {
    const x = b[3]! - b[0]!, y = b[4]! - b[1]!, z = b[5]! - b[2]!;
    return x < 0 ? 0 : 2 * (x * y + y * z + z * x);
  };
  // Links and counts are u32 bits in the float array, for the shader to bitcast; a binary tree over `count` leaves of
  // one triangle or more has at most 2·count − 1 nodes.
  const all = new Float32Array((2 * count - 1) * 8), words = new Uint32Array(all.buffer);
  const writeNode = (index: number, b: number[], link: number, n: number) => {
    all[index * 8] = b[0]!; all[index * 8 + 1] = b[1]!; all[index * 8 + 2] = b[2]!; words[index * 8 + 3] = link;
    all[index * 8 + 4] = b[3]!; all[index * 8 + 5] = b[4]!; all[index * 8 + 6] = b[5]!; words[index * 8 + 7] = n;
  };

  let nodeCount = 1;
  const stack: [node: number, first: number, n: number][] = [[0, 0, count]];
  // One split search's bins, reused: each bin's count and bounds, and the sweeps' areas and counts.
  const binCount = new Uint32Array(BINS), binBox = new Float64Array(BINS * 6), acc = new Float64Array(6);
  const leftArea = new Float64Array(BINS), leftCount = new Uint32Array(BINS);
  const empty = (b: Float64Array, at: number) => { b[at] = b[at + 1] = b[at + 2] = Infinity; b[at + 3] = b[at + 4] = b[at + 5] = -Infinity; };
  const grow = (b: number) => {
    for (let k = 0; k < 3; k++) {
      acc[k] = Math.min(acc[k]!, binBox[b * 6 + k]!);
      acc[3 + k] = Math.max(acc[3 + k]!, binBox[b * 6 + 3 + k]!);
    }
  };
  while (stack.length) {
    const [node, first, n] = stack.pop()!;
    const box = bounds(first, n);
    let split: { axis: number; position: number; cost: number } | null = null;
    if (n > LEAF_TRIANGLES) {
      for (let axis = 0; axis < 3; axis++) {
        let lo = Infinity, hi = -Infinity;
        for (let i = first; i < first + n; i++) {
          const c = centroids[order[i]! * 3 + axis]!;
          lo = Math.min(lo, c);
          hi = Math.max(hi, c);
        }
        if (hi - lo < 1e-6) continue;
        binCount.fill(0);
        for (let b = 0; b < BINS; b++) empty(binBox, b * 6);
        const scale = BINS / (hi - lo);
        for (let i = first; i < first + n; i++) {
          const t = order[i]!;
          const bin = Math.min(BINS - 1, Math.floor((centroids[t * 3 + axis]! - lo) * scale));
          binCount[bin]!++;
          for (let a = 0; a < 3; a++) {
            binBox[bin * 6 + a] = Math.min(binBox[bin * 6 + a]!, boxes[t * 6 + a]!);
            binBox[bin * 6 + 3 + a] = Math.max(binBox[bin * 6 + 3 + a]!, boxes[t * 6 + 3 + a]!);
          }
        }
        // Sweep: the cost of splitting after each bin.
        empty(acc, 0);
        let accCount = 0;
        for (let b = 0; b < BINS - 1; b++) {
          accCount += binCount[b]!;
          grow(b);
          leftArea[b] = area(acc);
          leftCount[b] = accCount;
        }
        empty(acc, 0);
        accCount = 0;
        for (let b = BINS - 1; b > 0; b--) {
          accCount += binCount[b]!;
          grow(b);
          const cost = leftCount[b - 1]! * leftArea[b - 1]! + accCount * area(acc);
          if (leftCount[b - 1]! > 0 && accCount > 0 && (!split || cost < split.cost))
            split = { axis, position: lo + b / scale, cost };
        }
      }
      if (split && split.cost >= (n - TRAVERSAL_COST) * area(box)) split = null;
    }
    if (!split) {
      writeNode(node, box, first, n);
      continue;
    }
    // Partition in place around the split plane.
    let i = first, j = first + n - 1;
    while (i <= j) {
      if (centroids[order[i]! * 3 + split.axis]! < split.position) i++;
      else {
        const swap = order[i]!;
        order[i] = order[j]!;
        order[j] = swap;
        j--;
      }
    }
    const leftN = i - first;
    if (leftN === 0 || leftN === n) {
      writeNode(node, box, first, n);
      continue;
    }
    const left = nodeCount;
    nodeCount += 2;
    writeNode(node, box, left, 0);
    stack.push([left, first, leftN], [left + 1, i, n - leftN]);
  }
  const out = all.slice(0, nodeCount * 8);
  return { nodes: out, order };
}
