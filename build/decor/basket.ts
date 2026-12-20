// `decor:basket-bed` (a decor upgrade for the cabin's BED spot): an oval wicker dog basket with a dip in
// its front rim to step in by, a rolled rim, and a puffed tartan cushion with piping. Its origin is the floor under the
// basket's middle; it faces +z (the dip), so the spot's yaw turns the open side to the aisle. The dog curls on the
// cushion, its top about 0.07 m up (client view/pet.ts lifts it there).
import { BED_HEIGHT } from "../../src/shared/decor";
import { toMesh } from "../core/manifold";
import { concat, type MeshData, type Part } from "../core/mesh";
import type { Vec3 } from "../core/types";
import { revolve } from "../core/shapes";
import { flat, meshPart, tone } from "../core/paint";
import { Buckets, gridMesh, mixHex, normalize, roundSection, tube, type PathPoint } from "./surface";

/** The basket: half-width (x) and half-depth (z) at the rim, the wall's flare, the back and front rim heights. */
const BASKET = { a: 0.31, b: 0.25, flare: 0.88, back: 0.24, front: 0.1, row: 0.0105, rows: 12, rim: 0.019, base: 0.022 } as const;
/** The dip's run over cos(angle from +z): the rim falls from `back` to `front` between these. */
const DIP = [0.5, 0.93] as const;
/** The cushion: its puff over the base, its edge's height, the hollow a dog has worn in its middle, its cells and piping. */
const CUSHION = { puff: 0.06, side: 0.024, cell: 0.012, piping: 0.013 } as const;
/** The dip follows the authored resting height rather than a second copy of the cushion's centre. */
const CUSHION_HOLLOW = 1 - (BED_HEIGHT.basket - BASKET.base - CUSHION.side) / (CUSHION.puff - CUSHION.side);
/** The weave: stakes round the basket (the rounds pass in and out between them), points a wave, and how far out. */
const WEAVE = { waves: 46, steps: 6, depth: 0.32 } as const;
/** The rim's rope: twists round the basket, points a twist, and how deep its strands' grooves run. */
const ROPE = { waves: 42, steps: 8, depth: 0.14 } as const;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** The rim's height at angle `t` round the oval (0 at the front, +z). */
const rimHeight = (t: number) => BASKET.back - (BASKET.back - BASKET.front) * smoothstep(DIP[0], DIP[1], Math.cos(t));
/** The wall's half-axes at height `y`: the base's `flare` share widening to the rim's. */
const axes = (y: number): [number, number] => {
  const f = BASKET.flare + (1 - BASKET.flare) * Math.min(1, y / BASKET.back);
  return [BASKET.a * f, BASKET.b * f];
};

/** The oval at height y, from angle t0 to t1 in `steps`: each point's place, way round and outward side. */
function ovalPath(y: (t: number) => number, t0: number, t1: number, steps: number): PathPoint[] {
  return Array.from({ length: steps + 1 }, (_, k) => {
    const t = t0 + ((t1 - t0) * k) / steps, h = y(t), [a, b] = axes(h);
    const at: Vec3 = [a * Math.sin(t), h, b * Math.cos(t)];
    const dt = 1e-3, h2 = y(t + dt), [a2, b2] = axes(h2);
    const tangent = normalize([a2 * Math.sin(t + dt) - at[0], h2 - h, b2 * Math.cos(t + dt) - at[2]]);
    return { at, tangent, side: normalize([Math.sin(t) / a, 0, Math.cos(t) / b]) };
  });
}

/** Where a round at height `y` stops short of the dip (the angle from the front), or 0 when it runs all the way. */
function rowStart(y: number): number {
  if (y <= rimHeight(0) - BASKET.row) return 0;
  let lo = 0, hi = Math.PI;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (rimHeight(mid) - BASKET.row * 0.6 < y) lo = mid;
    else hi = mid;
  }
  return hi;
}

/** The tartan's sett, thread by thread (cells of CUSHION.cell): a red ground, a green and navy check, ochre and cream lines. */
const SETT = ["R", "R", "R", "R", "R", "R", "Y", "R", "G", "G", "G", "G", "N", "N", "G", "G", "G", "G", "R", "C", "R"] as const;
type Thread = (typeof SETT)[number];
const THREADS: Readonly<Record<Thread, string>> = {
  R: tone("terracotta", 0.3), G: mixHex(tone("olive", 0.3), tone("slate", 0.35), 0.45), N: tone("slate", 0.12),
  Y: tone("ochre", 0.8), C: tone("chalk", 1),
};

/** The cushion: a puffed tartan top over the oval (half-axes a, b) on the base, every cell its warp and weft's mix. */
function cushion(a: number, b: number, y0: number): Part[] {
  const height = (x: number, z: number) => {
    const s = Math.min(1, Math.hypot(x / a, z / b)), puff = CUSHION.puff - CUSHION.side;
    return y0 + CUSHION.side + puff * Math.sqrt(Math.max(0, 1 - s ** 4)) * (1 - CUSHION_HOLLOW * Math.exp(-((s / 0.45) ** 2)));
  };
  /** A corner outside the oval goes to the oval along its own radius. */
  const clamp = (x: number, z: number): [number, number] => {
    const s = Math.hypot(x / a, z / b);
    return s > 1 ? [x / s, z / s] : [x, z];
  };
  const cell = CUSHION.cell, cols = Math.ceil((2 * a) / cell), rows = Math.ceil((2 * b) / cell);
  const buckets = new Buckets();
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const x0 = -a + i * cell, z0 = -b + j * cell;
      const corners = [[x0, z0], [x0 + cell, z0], [x0, z0 + cell], [x0 + cell, z0 + cell]] as const;
      if (corners.every(([x, z]) => Math.hypot(x / a, z / b) > 1)) continue;
      const grid = [0, 1].map(r => [0, 1].map(c => {
        const [x, z] = clamp(...corners[r * 2 + c]!);
        return [x, height(x, z), z] as Vec3;
      }));
      const mesh = gridMesh(grid, (r, c) => {
        const [x, , z] = grid[r]![c]!, e = 1e-3;
        return normalize([height(x - e, z) - height(x + e, z), 2 * e, height(x, z - e) - height(x, z + e)]);
      });
      // Smooth across cells: each corner's normal from the puff itself, not the cell's two triangles.
      for (let v = 0; v < 4; v++) {
        const x = mesh.positions[v * 3]!, z = mesh.positions[v * 3 + 2]!, e = 1e-3;
        mesh.normals.set(normalize([height(x - e, z) - height(x + e, z), 2 * e, height(x, z - e) - height(x, z + e)]), v * 3);
      }
      const warp = SETT[i % SETT.length]!, weft = SETT[j % SETT.length]!;
      buckets.add(warp < weft ? `${warp}${weft}` : `${weft}${warp}`, mesh);
    }
  const parts = buckets.entries("cushion").map(([key, mesh]) => {
    const [p, q] = [key[0] as Thread, key[1] as Thread];
    return meshPart(`basket-cushion-${key}`, mesh, { family: "trim", recipe: "cloth", tint: "colour", color: mixHex(THREADS[p], THREADS[q], 0.5) });
  });
  // The piping round the cushion's edge, in the navy, over its red side.
  const steps = 96, piping: PathPoint[] = Array.from({ length: steps }, (_, k) => {
    const t = (2 * Math.PI * k) / steps;
    return {
      at: [a * Math.sin(t), y0 + CUSHION.side, b * Math.cos(t)],
      tangent: normalize([a * Math.cos(t), 0, -b * Math.sin(t)]),
      side: normalize([Math.sin(t) / a, 0, Math.cos(t) / b]),
    };
  });
  const side = toMesh(revolve([[0, y0], [1, y0], [1, y0 + CUSHION.side], [0, y0 + CUSHION.side]], 64).scale([a, 1, b]));
  parts.push(
    meshPart("basket-piping", tube(piping, roundSection(CUSHION.piping, 8), () => 1, true), { family: "trim", recipe: "cloth", tint: "colour", color: THREADS.N }),
    meshPart("basket-cushion-side", side, { family: "trim", recipe: "cloth", tint: "colour", color: THREADS.R }),
  );
  return parts;
}

export function basketBed(): Part[] {
  const [baseA, baseB] = axes(0);
  // The base: a flat oval the rounds stand on.
  const base = toMesh(revolve([[0, 0], [1, 0], [1, BASKET.base], [0, BASKET.base]], 48).scale([baseA, 1, baseB]));
  // The rounds of wicker, each weaving in and out past the stakes (WEAVE.waves round), the next round the other way.
  const rounds: MeshData[][] = [[], []];
  for (let row = 0; row < BASKET.rows; row++) {
    const y = BASKET.base + BASKET.row + row * ((BASKET.back - BASKET.base - BASKET.row) / BASKET.rows);
    const start = rowStart(y), closed = start === 0;
    const share = (2 * Math.PI - 2 * start) / (2 * Math.PI), steps = Math.max(8, Math.round(share * WEAVE.waves * WEAVE.steps));
    const path = ovalPath(() => y, start, 2 * Math.PI - start, steps).map((point, i) => {
      const t = start + ((2 * Math.PI - 2 * start) * i) / steps, out = WEAVE.depth * BASKET.row * Math.sin(t * WEAVE.waves + row * Math.PI);
      return { ...point, at: [point.at[0] + point.side[0] * out, point.at[1], point.at[2] + point.side[2] * out] as Vec3 };
    });
    rounds[row % 2]!.push(tube(closed ? path.slice(0, -1) : path, roundSection(BASKET.row * 1.1, 6), () => 1, closed));
  }
  // The rolled rim over the rounds, following the dip: a three-strand rope of cane.
  const rimSteps = ROPE.waves * ROPE.steps, section = roundSection(BASKET.rim, 12);
  const rimPath = ovalPath(t => rimHeight(t) + BASKET.rim * 0.3, 0, 2 * Math.PI, rimSteps).slice(0, -1);
  const rim = tube(rimPath, section, (i, j) => 1 + ROPE.depth * Math.cos(3 * ((2 * Math.PI * j) / section.length) - (2 * Math.PI * ROPE.waves * i) / rimSteps), true);
  return [
    meshPart("basket-base", base, flat("wood", 0.45)),
    meshPart("basket-wicker-a", concat(rounds[0]!, "basket-wicker-a"), { family: "trim", recipe: "cloth", tint: "colour", color: mixHex(tone("wood", 0.92), tone("chalk", 1), 0.35) }),
    meshPart("basket-wicker-b", concat(rounds[1]!, "basket-wicker-b"), { family: "trim", recipe: "cloth", tint: "colour", color: mixHex(tone("wood", 0.8), tone("chalk", 0.9), 0.25) }),
    meshPart("basket-rim", rim, { family: "trim", recipe: "cloth", tint: "colour", color: mixHex(tone("wood", 0.78), tone("chalk", 0.8), 0.2) }),
    ...cushion(baseA - BASKET.row * 0.8, baseB - BASKET.row * 0.8, BASKET.base),
  ];
}
