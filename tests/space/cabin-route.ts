// Ways across a cabin for the shard tests' walkers: round its walls and furniture over clear deck, and the clear deck
// nearest a spot.
import type { CabinLayout } from "../../src/shared/content";
import type { Vec3 } from "../../src/shared/flight";
import { cabinWalkable } from "../../src/shared/cabin-walk";
import { cabinRoamPoints, cabinWorld } from "../../src/shared/space";

/** A clear ground route over a 0.2 m grid, joined to both exact endpoints by physical sweeps. */
export function cabinRoute(cabin: CabinLayout, from: Vec3, to: Vec3): Vec3[] {
  const world = cabinWorld(cabin), cell = 0.2, key = (i: number, j: number) => `${i},${j}`;
  if (world.stuck(from) || world.stuck(to)) throw new Error(`blocked route endpoint from ${from} to ${to}`);
  const [si, sj] = [Math.round(from[0] / cell), Math.round(from[2] / cell)];
  const back = new Map<string, string | null>(), queue: (readonly [number, number])[] = [];
  // Rounding an off-grid endpoint can put its nominal cell inside furniture. Seed every nearby cell that the
  // actual body can reach instead; never replace the destination with an unchecked snapped point.
  for (let i = si - 1; i <= si + 1; i++) for (let j = sj - 1; j <= sj + 1; j++) {
    if (!world.clearSweep(from, [i * cell, from[1], j * cell])) continue;
    back.set(key(i, j), null);
    queue.push([i, j]);
  }
  let end: string | undefined;
  for (let q = 0; q < queue.length; q++) {
    const [i, j] = queue[q]!, point: Vec3 = [i * cell, from[1], j * cell];
    if (Math.abs(point[0] - to[0]) <= cell && Math.abs(point[2] - to[2]) <= cell && world.clearSweep(point, to)) {
      end = key(i, j);
      break;
    }
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const ni = i + di, nj = j + dj;
      if (back.has(key(ni, nj)) || !cabinWalkable(cabin, ni * cell, nj * cell)
        || !world.clearSweep(point, [ni * cell, from[1], nj * cell])) continue;
      back.set(key(ni, nj), key(i, j));
      queue.push([ni, nj]);
    }
  }
  if (!end) throw new Error(`no way from ${from} to ${to}`);
  const path: Vec3[] = [to];
  for (let k: string | null | undefined = end; k; k = back.get(k)) {
    const [i, j] = k.split(",").map(Number) as [number, number];
    path.unshift([i * cell, from[1], j * cell]);
  }
  path.unshift(from);
  return path;
}

/** The clear deck in `cabin` nearest `point` (a spot), on the deck. */
export function deckNear(cabin: CabinLayout, point: readonly number[]): Vec3 {
  let best = cabinRoamPoints(cabin)[0]!;
  for (const p of cabinRoamPoints(cabin)) if (Math.hypot(p[0] - point[0]!, p[1] - point[2]!) < Math.hypot(best[0] - point[0]!, best[1] - point[2]!)) best = p;
  return [best[0], cabin.floor, best[1]];
}
