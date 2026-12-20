// The solids and lamps the reusable interior kits are built from (./build.ts and ../interior.ts): bevelled
// boxes, posts, rings, prisms and rods in metres, and glowing pieces that are catalogue lamps or glows.
import type { Manifold } from "manifold-3d";
import { manifold } from "../../core/manifold";
import { glow as glowOf, lamp, meshPart } from "../../core/paint";
import { concat, type MeshData, type Part } from "../../core/mesh";
import type { Vec2, Vec3 } from "../../core/types";
import { block } from "../../core/primitives";
import type { FixtureKind, GLOW_COLORS } from "../../../src/shared/fixtures";

/** A bevelled box between two corners, its bevel held inside its smallest side. */
export function box(min: Vec3, max: Vec3, bevel = 0.02): Manifold {
  const least = Math.min(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  return block(min, max, Math.min(bevel, 0.45 * least));
}

/** A box between two corners rounded `r` all round (a cushion, a mattress): the hull of a ball at each corner. */
export function pillow(min: Vec3, max: Vec3, r: number, segments = 12): Manifold {
  const { Manifold } = manifold(), c = Math.min(r, 0.49 * Math.min(max[0] - min[0], max[1] - min[1], max[2] - min[2]));
  const ball = Manifold.sphere(c, segments), balls: Manifold[] = [];
  try {
    for (const x of [min[0] + c, max[0] - c]) for (const y of [min[1] + c, max[1] - c]) for (const z of [min[2] + c, max[2] - c]) balls.push(ball.translate([x, y, z]));
    return Manifold.hull(balls);
  } finally {
    for (const corner of balls) corner.delete();
    ball.delete();
  }
}

/** An upright cylinder `r` round at (x, z), from `y0` to `y1`, tapering to `top` (default `r`). */
export function post(r: number, y0: number, y1: number, x = 0, z = 0, segments = 24, top = r): Manifold {
  const cylinder = manifold().Manifold.cylinder(y1 - y0, r, top, segments);
  try {
    const upright = cylinder.rotate([-90, 0, 0]);
    try {
      return upright.translate([x, y0, z]);
    } finally {
      upright.delete();
    }
  } finally {
    cylinder.delete();
  }
}

/** An upright ring from `inner` to `outer` round at (x, z), from `y0` to `y1`. */
export function ring(inner: number, outer: number, y0: number, y1: number, x = 0, z = 0, segments = 32): Manifold {
  const body = post(outer, y0, y1, x, z, segments);
  try {
    const cut = post(inner, y0 - 0.01, y1 + 0.01, x, z, segments);
    try {
      return body.subtract(cut);
    } finally {
      cut.delete();
    }
  } finally {
    body.delete();
  }
}

/** A prism of the (x, z) outline from `y0` up to `y1`. */
export function prism(points: readonly Vec2[], y0: number, y1: number): Manifold {
  const { CrossSection } = manifold();
  // Extruded along +z from the (x, −z) plane, then turned so it runs up y; −z flips the outline's winding back.
  const section = new CrossSection([points.map(([x, z]) => [x, -z] as Vec2).reverse()]);
  try {
    const solid = section.extrude(y1 - y0);
    try {
      const upright = solid.rotate([-90, 0, 0]);
      try {
        return upright.translate([0, y0, 0]);
      } finally {
        upright.delete();
      }
    } finally {
      solid.delete();
    }
  } finally {
    section.delete();
  }
}

/** A rod `r` round from `a` to `b`. */
export function rod(a: Vec3, b: Vec3, r: number, segments = 8): Manifold {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], length = Math.hypot(...d);
  const pitch = (-Math.asin(d[1] / length) * 180) / Math.PI, heading = (Math.atan2(d[0], d[2]) * 180) / Math.PI;
  const cylinder = manifold().Manifold.cylinder(length, r, r, segments);
  try {
    const oriented = cylinder.rotate([pitch, heading, 0]);
    try {
      return oriented.translate(a);
    } finally {
      oriented.delete();
    }
  } finally {
    cylinder.delete();
  }
}

/** Points every about `pitch` m round a closed outline, by arc length, starting half a step in. */
export function round(points: readonly Vec2[], pitch: number): Vec2[] {
  const edges = points.map((p, i) => [p, points[(i + 1) % points.length]!] as const);
  const lengths = edges.map(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1])), total = lengths.reduce((s, l) => s + l, 0);
  const count = Math.max(4, Math.round(total / pitch)), out: Vec2[] = [];
  for (let k = 0; k < count; k++) {
    let s = ((k + 0.5) * total) / count, e = 0;
    while (s > lengths[e]!) s -= lengths[e++]!;
    const [a, b] = edges[e]!, t = s / lengths[e]!;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

/**
 * A glowing piece of an interior: a catalogue lamp (`kind`, src/shared/fixtures.ts: its colour, its beam and its output
 * in lumens, lit as build/core/paint.ts `lamp` does) or a glow that lights nothing (`glow`, a catalogue colour at its
 * level). An interior's pieces of one glow are one part, `name`. A face or strip occludes nothing (`occludes` unset): it
 * shadows nothing, its own light least. A shade round its light occludes: its fabric holds the light in.
 */
export type Glow = { name: string; occludes?: boolean } & ({ kind: FixtureKind } | { glow: keyof typeof GLOW_COLORS });

/** Whether a piece's paint is a glow (a ship paint carries no name). */
export const glowing = (paint: object): paint is Glow => "name" in paint;

/** The part of one glow's emitters (one mesh each): a lamp's lights are fitted per emitter (build/core/lights.ts), a glow lights nothing. */
export function glowPart(glow: Glow, emitters: readonly MeshData[]): Part {
  const mesh = concat(emitters, glow.name);
  const part = "kind" in glow ? lamp(glow.name, mesh, glow.kind) : meshPart(glow.name, mesh, glowOf(glow.glow), false);
  return glow.occludes ? { ...part, occludes: true } : part;
}
