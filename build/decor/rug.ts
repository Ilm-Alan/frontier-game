// The RUG spot's presets, on the aisle floor between the walkway's ochre strips; each origin is the floor at its
// middle. `decor:rag-rug`: a braided oval rag rug, 1.5 m along (z) by 0.94 m across. As real ones are made, one braid
// coils round a short middle run: concentric stadium rings, each ring a braid whose loops show as slanted beads, the
// slant turning ring by ring, each loop one of the braid's three rags. The colours run like a sunset from a warm gold
// heart through orange, coral and rose to a dusk-blue edge, all mixed from the palette ramps. `decor:knit-rug`: a
// round chunky knit in oatmeal, rose and sage. `decor:runner`: a striped flat-woven runner down the aisle.
import { manifold, toMesh } from "../core/manifold";
import { transform, type MeshData, type Part } from "../core/mesh";
import type { Vec3 } from "../core/types";
import { meshPart, tone } from "../core/paint";
import { block } from "../core/primitives";
import { Buckets, gridMesh, mixHex, mosaic } from "./surface";

/** Half-axes (x across, z along), the braid's width and height, and a loop's length along it. */
const RUG = { across: 0.47, along: 0.75, width: 0.031, height: 0.011, loop: 0.036 } as const;

/** The sunset, heart to edge: each band's three rags (their colours), and how many rings it runs. */
const BANDS: readonly { rags: readonly [string, string, string]; rings: number }[] = (() => {
  const gold = tone("ochre", 0.86), amber = tone("ochre", 0.62), orange = mixHex(tone("ochre", 0.6), tone("terracotta", 0.62), 0.55);
  const coral = tone("terracotta", 0.72), red = tone("terracotta", 0.48), rose = mixHex(tone("terracotta", 0.66), tone("chalk", 0.9), 0.35);
  const mauve = mixHex(tone("terracotta", 0.35), tone("slate", 0.32), 0.5), dusk = tone("slate", 0.24), cream = tone("armour", 0.85);
  return [
    { rags: [gold, cream, amber], rings: 3 },
    { rags: [amber, orange, gold], rings: 2 },
    { rags: [orange, coral, amber], rings: 2 },
    { rags: [coral, rose, red], rings: 2 },
    { rags: [red, mauve, coral], rings: 2 },
    { rags: [mauve, dusk, rose], rings: 2 },
    { rags: [dusk, mauve, dusk], rings: 2 },
  ];
})();

/** Sections across a braid (profile points over its top) and along a loop. */
const ACROSS = 7, ALONG = 5;

/** The stadium ring `d` out from the middle run (half length `c`) at arc length `s`: its point and outward normal (xz). */
export function stadium(c: number, d: number, s: number): { x: number; z: number; nx: number; nz: number } {
  const arc = Math.PI * d, total = 4 * c + 2 * arc;
  let u = ((s % total) + total) % total;
  // Up the +x side, round the far end, down the −x side, round the near end.
  if (u < 2 * c) return { x: d, z: -c + u, nx: 1, nz: 0 };
  u -= 2 * c;
  if (u < arc) { const a = u / d; return { x: d * Math.cos(a), z: c + d * Math.sin(a), nx: Math.cos(a), nz: Math.sin(a) }; }
  u -= arc;
  if (u < 2 * c) return { x: -d, z: c - u, nx: -1, nz: 0 };
  u -= 2 * c;
  const a = Math.PI + u / d;
  return { x: d * Math.cos(a), z: -c + d * Math.sin(a), nx: Math.cos(a), nz: Math.sin(a) };
}

/**
 * One ring of loops round the stadium `d` out from a middle run of half length `c` (a circle when c is 0): `width`
 * across, `height` high, about `loop` metres a loop (or exactly `count` loops), each loop leaning `lean` across the
 * ring and painted `colorOf(loop)`. A braid's ring leans one way; a knit stitch is two half rings leaning apart.
 */
function loopRing(buckets: Buckets, c: number, d: number, width: number, height: number, loop: number, lean: number, colorOf: (k: number) => string, count?: number): number {
  const total = 4 * c + 2 * Math.PI * d;
  const loops = count ?? (Math.max(6, Math.round(total / loop)) & ~1), length = total / loops;
  for (let k = 0; k < loops; k++) {
    const points: Vec3[][] = [];
    const centres: Vec3[] = [];
    for (let i = 0; i <= ALONG; i++) {
      const t = i / ALONG, row: Vec3[] = [];
      for (let j = 0; j < ACROSS; j++) {
        const theta = (Math.PI * j) / (ACROSS - 1), across = Math.cos(theta);
        // Each loop swells in its middle and pinches where it tucks under the next, its pinch slanted across the ring.
        const s = (k + t + lean * across * 0.5) * length;
        const p = stadium(c, d, s), swell = 0.74 + 0.26 * Math.sin(Math.PI * t) ** 0.7;
        const half = (width / 2) * 1.06, up = height * swell * Math.sin(theta) ** 0.8;
        row.push([p.x + p.nx * half * across, 0.001 + up, p.z + p.nz * half * across]);
        if (j === 0) centres.push([p.x, 0, p.z]);
      }
      points.push(row);
    }
    buckets.add(colorOf(k), gridMesh(points, (i, j) => {
      const p = points[i]![j]!, o = centres[i]!;
      return [p[0] - o[0], Math.max(0.002, p[1]) * 6, p[2] - o[2]];
    }));
  }
  return loops;
}

export function ragRug(): Part[] {
  const c = RUG.along - RUG.across, rings = BANDS.reduce((n, band) => n + band.rings, 0);
  const width = RUG.across / rings, buckets = new Buckets();
  let ring = 0;
  for (const band of BANDS)
    for (let r = 0; r < band.rings; r++, ring++)
      // The braid's loops lean one way on this ring and the other on the next, as the braid turns.
      loopRing(buckets, c, (ring + 0.5) * width, width, RUG.height, RUG.loop, (ring % 2 ? 1 : -1) * 0.45, k => band.rags[k % 3]!);
  return buckets.entries("rug").map(([color, mesh], k) => meshPart(`rug-rag-${k}`, mesh, { family: "trim", recipe: "cloth", tint: "colour", color }));
}

// ---- chunky knit rug --------------------------------------------------------------------------------------------

/** The round knit rug: its radius, each round's width, a stitch's length and its loops' height (a chunky merino). */
const KNIT = { radius: 0.5, round: 0.0625, stitch: 0.042, height: 0.022 } as const;

/** Round by round from the middle: oatmeal, with a dusty rose and a sage round. */
const KNIT_ROUNDS: readonly string[] = (() => {
  const oat = tone("armour", 0.82), cream = tone("armour", 0.94), rose = mixHex(tone("terracotta", 0.72), tone("armour", 0.9), 0.4);
  const sage = mixHex(tone("sage", 0.62), tone("armour", 0.85), 0.35);
  return [cream, oat, rose, oat, cream, sage, oat, rose];
})();

/** Rounds of V stitches: each round two half rounds whose loops lean apart, so each stitch reads as a V toward the middle. */
export function knitRug(): Part[] {
  const buckets = new Buckets(), half = KNIT.round / 2;
  KNIT_ROUNDS.forEach((color, round) => {
    const d = (round + 0.5) * KNIT.round;
    const count = Math.max(6, Math.round((2 * Math.PI * (d + half / 2)) / KNIT.stitch));
    loopRing(buckets, 0, d + half / 2, half, KNIT.height, KNIT.stitch, 0.55, () => color, count);
    loopRing(buckets, 0, Math.max(half / 2, d - half / 2), half, KNIT.height, KNIT.stitch, -0.55, () => color, count);
  });
  return buckets.entries("knit").map(([color, mesh], k) => meshPart(`knit-round-${k}`, mesh, { family: "trim", recipe: "cloth", tint: "colour", color }));
}

// ---- striped runner -----------------------------------------------------------------------------------------------

/** The runner: width (x), length (z), thickness, its woven cells, its border's width and its fringe. */
const RUNNER = { w: 0.68, l: 1.9, t: 0.007, cell: 0.017, border: 0.06, fringe: 0.055, strands: 26 } as const;

/**
 * A flat-woven kilim runner for the aisle: a terracotta border down both sides, and between them bands across in
 * cream, ochre, slate and sage, the middle band carrying a row of stepped diamonds, cream fringes at both ends.
 */
export function runner(): Part[] {
  const { Manifold } = manifold();
  const terracotta = tone("terracotta", 0.5), cream = tone("armour", 0.9), ochre = tone("ochre", 0.62), slate = tone("slate", 0.32);
  const sage = mixHex(tone("sage", 0.55), tone("olive", 0.5), 0.3), rose = mixHex(tone("terracotta", 0.7), tone("armour", 0.9), 0.35);
  // Bands from one end toward the middle (mirrored): [colour, length in m]; the rest is the middle band.
  const bands: [string, number][] = [[cream, 0.06], [slate, 0.03], [ochre, 0.07], [cream, 0.02], [terracotta, 0.05], [cream, 0.02], [sage, 0.1], [cream, 0.03]];
  const paint = (u: number, v: number) => {
    const x = (u - 0.5) * RUNNER.w, z = Math.abs(v - 0.5) * RUNNER.l;
    if (Math.abs(x) > RUNNER.w / 2 - RUNNER.border) return Math.abs(x) > RUNNER.w / 2 - RUNNER.border * 0.35 ? slate : terracotta;
    let from = RUNNER.l / 2;
    for (const [color, length] of bands) {
      from -= length;
      if (z >= from) return color;
    }
    // The middle band: stepped diamonds every 0.3 m, each a cream ring round an ochre heart.
    const at = Math.abs(((v - 0.5) * RUNNER.l + 0.15 + 3 * 0.3) % 0.3 - 0.15), size = Math.abs(x) / 0.17 + at / 0.12;
    return size < 0.4 ? ochre : size < 0.75 ? cream : size < 0.95 ? slate : rose;
  };
  const cells = mosaic(RUNNER.w, RUNNER.l, Math.round(RUNNER.w / RUNNER.cell), Math.round(RUNNER.l / RUNNER.cell), 0, paint)
    .map(([color, mesh]): [string, MeshData] => [color, transform(mesh, [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, RUNNER.t + 0.0006, 0, 1])]);
  const body = block([-RUNNER.w / 2, 0, -RUNNER.l / 2], [RUNNER.w / 2, RUNNER.t, RUNNER.l / 2], 0.002);
  const strands = [-1, 1].flatMap(end => Array.from({ length: RUNNER.strands }, (_, k) => {
    const x = -RUNNER.w / 2 + RUNNER.border * 0.5 + (k * (RUNNER.w - RUNNER.border)) / (RUNNER.strands - 1), z = end * RUNNER.l / 2;
    return Manifold.cylinder(RUNNER.fringe, 0.0028, 0.0022, 6).rotate([end > 0 ? 0 : 180, ((k % 3) - 1) * 4, 0]).translate([x, 0.003, z - end * 0.004]);
  }));
  return [
    meshPart("runner-body", toMesh(body), { family: "trim", recipe: "cloth", tint: "colour", color: slate }),
    ...cells.map(([color, mesh], k) => meshPart(`runner-weave-${k}`, mesh, { family: "trim", recipe: "cloth", tint: "colour", color })),
    meshPart("runner-fringe", toMesh(Manifold.union(strands)), { family: "trim", recipe: "cloth", tint: "colour", color: cream }),
  ];
}
