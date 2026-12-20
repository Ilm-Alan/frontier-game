// Stencil marks from Shape2D pieces (src/shared/shapes.ts): abstract, industrial, never letters or figures.
// A glyph is its pieces in glyph units, each at its place from the glyph's centre (y as the painted sheet's,
// down the mark); a stencil scales them to its size and lays each piece as a paint decal on the wall.
import { DECAL_ONTO, type PackDecal } from "../../src/engine/pack-format";
import type { Shape2D } from "../../src/shared/shapes";
import type { Vec2, Vec3 } from "../core/types";
import { wallDecal } from "./decals";

export type StencilGlyph = "hatch" | "chevrons";

export const SLASH: Shape2D = { kind: "polygon", points: [[-0.4, 0.8], [-0.08, 0.8], [0.4, -0.8], [0.08, -0.8]] };
export const CHEVRON: Shape2D = { kind: "polygon", points: [[-0.5, -0.8], [-0.12, -0.8], [0.5, 0], [-0.12, 0.8], [-0.5, 0.8], [0.1, 0]] };
export const GLYPHS: Readonly<Record<StencilGlyph, readonly { shape: Shape2D; at: Vec2 }[]>> = {
  hatch: [
    ...[-0.75, 0, 0.75].map(x => ({ shape: SLASH, at: [x, 0] as Vec2 })),
    { shape: { kind: "roundRect", w: 2.3, h: 0.2, r: 0.06 }, at: [0, 1.1] },
  ],
  chevrons: [{ shape: CHEVRON, at: [-0.45, 0] }, { shape: CHEVRON, at: [0.4, 0] }],
};

/**
 * Stencilled wall marks: slate-blue paint, flat and matte, at 40 sheet px a glyph unit (the old wall sheet's, at 256
 * px/m); thin enough to read as sprayed through a stencil, not a sticker (the sheet's 0.16 vanished under the wall
 * recipe's own tones). The box reaches this far either side of the face, onto the wall alone.
 */
export const STENCIL = { color: "#4E5566", opacity: 0.35, rough: 0.7, unit: 40 / 256, depth: 0.06 } as const;

/** A piece's shape in metres, its glyph's y (down) turned up the wall. */
function scaled(shape: Shape2D, s: number): Shape2D {
  if (shape.kind === "circle") return { kind: "circle", radius: shape.radius * s };
  if (shape.kind === "roundRect") return { kind: "roundRect", w: shape.w * s, h: shape.h * s, r: shape.r * s };
  return { kind: "polygon", points: shape.points.map(([x, y]) => [x * s, -y * s] as const) };
}
/** A shape's half extents about its centre. */
function halfOf(shape: Shape2D): Vec2 {
  if (shape.kind === "circle") return [shape.radius, shape.radius];
  if (shape.kind === "roundRect") return [shape.w / 2, shape.h / 2];
  return [Math.max(...shape.points.map(p => Math.abs(p[0]))), Math.max(...shape.points.map(p => Math.abs(p[1])))];
}

/** `glyph` stencilled on a wall face at `center`, its x along `right` (the viewer's right facing the wall): a decal a piece. */
export function stencil(glyph: StencilGlyph, center: Vec3, right: Vec3): PackDecal[] {
  const s = STENCIL.unit;
  return GLYPHS[glyph].map(({ shape, at: [ax, ay] }) => {
    const piece = scaled(shape, s), [hu, hv] = halfOf(piece);
    const at: Vec3 = [center[0] + right[0] * ax * s, center[1] - ay * s, center[2] + right[2] * ax * s];
    return wallDecal(at, right, [hu + 0.01, hv + 0.01, STENCIL.depth], DECAL_ONTO.wall, 0,
      { kind: "paint", shape: piece, color: STENCIL.color, opacity: STENCIL.opacity, rough: STENCIL.rough, relief: 0 });
  });
}
