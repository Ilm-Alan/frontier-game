// The paint recipes (src/shared/recipes.ts) as pure WGSL: no bindings, so the tile bake, the material pass, the GI
// kernels and the material pass all paint with this one source.
//
// A recipe that paints in surface coordinates is baked once, at load, into a tile (recipes.ts PAINT_TILE; `paintBake`):
// large (a shift per panel or board, a broad wash of strokes), mid (its kind's features: seams, rivets, inlays, board
// joints, the ground's lumps and moss, a strip's profile, a run's value steps, each with a lip and a coloured groove,
// bending the normal and darkening the cavity) and fine (BRUSH's strokes and impasto, grain) layers, each mip level at its
// own texel's footprint, every feature fading in as it grows from FADE.from to FADE.to texels across: its colour toward
// its area's mean, its bend toward none, the bend it can no longer show added to roughness (ROUGHEN). Its noise repeats
// over the tile (`paintGrid`), so the tile wraps without a seam. The renderer then samples the tile (`paintSampled`),
// adding only what costs a few lines: a run's crests, panels, weave and hull plating, the lenses, hazard hatches and
// foliage keys.
import { BRUSH, FADE, PAINT_TILE, PANEL_FEATURES, RECIPE_KINDS, RECIPE_REFS, RECIPE_SLOTS, RECIPE_VEC4S, ROUGHEN, SCARP_SHARE, STRIP_SEAM } from "../shared/recipes";
import { wgsl } from "./shader";
import { TINT } from "./world";

const f = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`);
const vec3 = (v: readonly number[]) => `vec3f(${v.map(f).join(", ")})`;
const upper = (name: string) => name.replace(/[A-Z]/g, c => `_${c}`).toUpperCase();

/**
 * The stroke a brush octave stands BRUSH.relief proud at: an octave's impasto scales with its strokes' width, so every
 * octave bends the surface alike (a slope of about 0.03 each), never a rocky stucco under a grazing key.
 */
const IMPASTO_CELL = 0.16;
/**
 * The brush octaves, unrolled: each adds its strokes' value and impasto where it is resolved, stretched by its own
 * aspect along the axes `along` marks. A stroke's edge is cut crisp as a painted stroke's (as paintField's shapes):
 * BRUSH.edge / 12 of its cell wide, measured on the noise's own slope, never under a pixel and a half, so the strokes
 * read as brushwork, never as a soft smudge, and never alias.
 */
const brushOctaves = BRUSH.octaves.map(({ cell, value, aspect }, k) => /* wgsl */ `
  {
    let lattice = ${f(cell * 0.5)};
    let resolved = paintResolved(${f(cell)}, footprint);
    let amp = ${f((BRUSH.relief * cell) / IMPASTO_CELL)};
    let stretch = vec3f(1.0) + along * ${f(aspect - 1)};
    if (resolved > 0.0) {
      let nd = paintGridNoised(p, paintGrid(1.0 / (stretch * lattice), period), ${vec3([17.3 * (k + 1), 5.1 * (k + 1), 29.7 * (k + 1)])});
      let steps = length(nd.yzw) * 2.8 * ${f(BRUSH.levels - 1)};
      let width = max(1.5 * footprint, ${f((cell * BRUSH.edge) / 12)});
      let s = posterise((nd.x - 0.5) * 2.8 + 0.5, ${f(BRUSH.levels)}, clamp(0.5 * steps * width, 0.005, 0.5)) * 2.0 - 1.0;
      b.value += ${f(value)} * s * resolved;
      let g = nd.yzw * amp;
      b.gradient += g * resolved;
      b.roughen += (1.0 - resolved) * dot(g, g);
    } else {
      let g = 1.2 * amp / lattice;
      b.roughen += g * g * dot(1.0 / (stretch * stretch), vec3f(1.0 / 3.0));
    }
  }`).join("");
const brushTotal = BRUSH.octaves.reduce((sum, o) => sum + o.value, 0);

export const PAINT_WGSL = /* wgsl */ `
${Object.entries(RECIPE_SLOTS).map(([name, slot]) => `const RS_${upper(name)} = ${slot}u;`).join("\n")}
${RECIPE_KINDS.map((kind, i) => `const RECIPE_${kind.toUpperCase()} = ${i}u;`).join("\n")}
${Object.entries(TINT).map(([name, id]) => `const PAINT_TINT_${upper(name)} = ${id}u;`).join("\n")}
const PAINT_FADE_FROM = ${f(FADE.from)};
const PAINT_FADE_TO = ${f(FADE.to)};
const PAINT_ROUGHEN = ${f(ROUGHEN)};
/** Ground's two layings of its tile wear into each other in patches about this many metres across. */
const PAINT_GROUND_PATCH = 7.0;
/** Steep ground's share of its ground over its rock at rockness 0 and 1 (recipes.ts SCARP_SHARE). */
const PAINT_SCARP_GROUND = ${f(SCARP_SHARE.ground)};
const PAINT_SCARP_ROCK = ${f(SCARP_SHARE.rock)};
/** The paint's hue lean: red up and blue down where warm, the reverse where cool. */
const PAINT_LEAN = vec3f(1.0, 0.15, -1.0);
${Object.entries(PANEL_FEATURES).map(([name, bit]) => `const PANEL_${upper(name)} = ${bit}u;`).join("\n")}
/** A strip's seam grooves, their depth and the lip on its crests (recipes.ts STRIP_SEAM), and a world sheet's pixel. */
const STRIP_SEAM_TOP = ${f(STRIP_SEAM.top)};
const STRIP_SEAM_BOTTOM = ${f(STRIP_SEAM.bottom)};
const STRIP_LIP = ${f(STRIP_SEAM.lip)};
const STRIP_SEAM_DEPTH = ${f(STRIP_SEAM.depth)};
const SHEET_PX = ${f(1 / 256)};
/** paintNoise's standard deviation on a whole-number z plane: the ground's moss field reads it in standard units, as its sheet's unit noise. */
const PAINT_NOISE_SD = 0.215;
const PAINT_PI = 3.14159265;
const PAINT_PALETTE_ROW = ${RECIPE_REFS.length}u;
/** The tiles' texels a side (PAINT_TILE.size), and the gradient (in shares of a layer) past which a band would read its padding. */
const PAINT_TILE_SIZE = ${f(PAINT_TILE.size)};
const PAINT_BAND_REACH = ${f(2 ** PAINT_TILE.bandLevels / PAINT_TILE.size)};

/**
 * A recipe: its row in the recipe table (recipes.ts encodeRecipes), read a slot at a time where it is used. The table
 * is the caller's: the renderer binds \`paintRecipeTexel(row, slot)\` to it (recipeTexelWgsl). A row
 * held whole (${RECIPE_VEC4S} vec4s) and passed by value spills on every GPU and costs the material pass a hundredfold.
 */
struct Recipe { row: u32 }
fn loadRecipe(index: u32) -> Recipe { return Recipe(index); }
fn recipeSlot(r: Recipe, slot: u32) -> vec4f { return paintRecipeTexel(r.row, slot); }
/** A PALETTE class's ramp (linear stops at 0, 0.55, 1): the table's last row, three texels a class. */
fn loadRamp(cls: u32) -> array<vec3f, 3> {
  return array<vec3f, 3>(paintRecipeTexel(PAINT_PALETTE_ROW, cls * 3u).rgb, paintRecipeTexel(PAINT_PALETTE_ROW, cls * 3u + 1u).rgb,
    paintRecipeTexel(PAINT_PALETTE_ROW, cls * 3u + 2u).rgb);
}
/**
 * Where a recipe paints: the surface's coordinates (as its recipe's kind reads them), its rest-space point, geometric
 * normal and frame (tangent along u, bitangent along v), rest metres a pixel (or a tile's texel) spans, the instance's
 * seed, the hull's detail coordinates, the paint's family, the vertices' bevel-crest share (build/core/edges.ts; 0 off a
 * bevel), the detail coordinates' frame (rest-space directions of increasing detail u and v), the rest metres a unit
 * of u and of v spans (1 on a field or tile, whose coordinates are metres) and, baking a tile, its period along u and
 * v (0: none), over which its noise and layouts repeat.
 */
struct PaintIn {
  uv: vec2f, rest: vec3f, normal: vec3f, tangent: vec3f, bitangent: vec3f, footprint: f32, seed: vec3f, detail: vec2f, family: u32, edge: f32,
  detailTangent: vec3f, detailBitangent: vec3f, span: vec2f, period: vec2f,
}
/**
 * What it paints: an owned recipe's albedo (linear), or a finish's hue lean (unit gain) with its shade (0 … 1) for
 * colourOf; the bend to add to the rest-space normal (unprojected: the caller takes it off its own interpolated shading
 * normal, so a curved part's bend runs on across its triangles); the finish; the cavity; whether the colour is the
 * recipe's own; the share of it under the floor's dust (colourOf lays it: a figure's feet).
 */
struct PaintOut {
  albedo: vec3f, shade: f32, bend: vec3f, roughness: f32, metalness: f32, coat: f32, cavity: f32, owned: u32, dust: f32,
}
/** A posed figure's actor paint, as PaintIn's family: a machine or a person, which wears as one (RunRecipe wear). */
const PAINT_FAMILY_FIGURE = 255u;
/** The dust a floor leaves on what walks it (linear): a warm ash grey, the Moon's and a deck's alike. */
const PAINT_FLOOR_DUST = vec3f(0.275, 0.258, 0.23);
/** What dirt in a hollow multiplies a paint by, and how much of its ambient light a wholly shut hollow loses. */
const PAINT_GRIME = vec3f(0.5, 0.45, 0.38);
const PAINT_HOLLOW_SHADE = 0.85;
/** What a chipped crest multiplies a paint by: knocked through to the dark under it. */
const PAINT_CHIP = vec3f(0.36, 0.33, 0.31);
/**
 * A tile's texel (PAINT_TILE's arrays A and B): a field's or strip's albedo (a paint-coloured recipe's ratio to its
 * base, halved) and cavity, or a hull plating's multiplier on the livery (halved) and cavity; the bend as a unit
 * normal's tilt in (u, v) (× 0.5 + 0.5), roughness (a plating's: the slope² it cannot show), and metalness (a
 * paint-coloured recipe's shade).
 */
struct PaintBaked { a: vec4f, b: vec4f }
/**
 * The colour source of a finish: the paint's tint mode, its colour, its ramp (linear stops) and range, the instance's
 * three tints (a ship scheme's primary, secondary and accent), the room's accent.
 */
struct ColourIn {
  tint: u32, color: vec3f, ramp: array<vec3f, 3>, range: vec2f, primary: vec3f, secondary: vec3f, tertiary: vec3f, accent: vec3f,
}

/** A lattice point's hash, 0–1. */
fn paintHash(p: vec3i) -> f32 {
  var h = (bitcast<u32>(p.x) * 0x8da6b343u) ^ (bitcast<u32>(p.y) * 0xd8163841u) ^ (bitcast<u32>(p.z) * 0xcb1ab31fu);
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  return f32(h ^ (h >> 16u)) * ${1 / 4294967296};
}
/** Smooth value noise, 0–1. */
fn paintNoise(p: vec3f) -> f32 {
  let i = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let x00 = mix(paintHash(i), paintHash(i + vec3i(1, 0, 0)), u.x);
  let x10 = mix(paintHash(i + vec3i(0, 1, 0)), paintHash(i + vec3i(1, 1, 0)), u.x);
  let x01 = mix(paintHash(i + vec3i(0, 0, 1)), paintHash(i + vec3i(1, 0, 1)), u.x);
  let x11 = mix(paintHash(i + vec3i(0, 1, 1)), paintHash(i + vec3i(1, 1, 1)), u.x);
  return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z);
}
/** A lattice point wrapped to \`n\` points along each axis that repeats (n > 0). */
fn paintWrap(i: vec3i, n: vec3i) -> vec3i {
  let m = max(n, vec3i(1));
  return i + (((i % m) + m) % m - i) * vec3i(n > vec3i(0));
}
/** Smooth value noise repeating every \`n\` lattice cells along each axis that repeats (n > 0), with its gradient: (value, d/dx, d/dy, d/dz). */
fn paintNoisedP(p: vec3f, n: vec3i) -> vec4f {
  let i = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let du = 6.0 * f * (1.0 - f);
  let a = paintHash(paintWrap(i, n)); let b = paintHash(paintWrap(i + vec3i(1, 0, 0), n));
  let c = paintHash(paintWrap(i + vec3i(0, 1, 0), n)); let d = paintHash(paintWrap(i + vec3i(1, 1, 0), n));
  let e = paintHash(paintWrap(i + vec3i(0, 0, 1), n)); let g = paintHash(paintWrap(i + vec3i(1, 0, 1), n));
  let h = paintHash(paintWrap(i + vec3i(0, 1, 1), n)); let k = paintHash(paintWrap(i + vec3i(1, 1, 1), n));
  let k1 = b - a; let k2 = c - a; let k3 = e - a; let k4 = a - b - c + d;
  let k5 = a - c - e + h; let k6 = a - b - e + g; let k7 = -a + b + c - d + e - g - h + k;
  let value = a + k1 * u.x + k2 * u.y + k3 * u.z + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z;
  let grad = du * vec3f(
    k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z,
    k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x,
    k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y);
  return vec4f(value, grad);
}
/**
 * A noise lattice of \`scale\` cells a metre, fitted to a whole number of cells over \`period\` m along each axis that
 * has one (0: none, its scale kept): its scale and those cell counts (0: none). A tile's noise repeats with the tile.
 */
struct PaintGrid { scale: vec3f, cells: vec3i }
fn paintGrid(scale: vec3f, period: vec3f) -> PaintGrid {
  let has = period > vec3f(0.0);
  let cells = max(round(period * scale), vec3f(1.0));
  return PaintGrid(select(scale, cells / max(period, vec3f(1e-6)), has), vec3i(cells) * vec3i(has));
}
/** Value noise on grid \`g\` at \`p\` m (\`offset\` cells on), with its gradient a metre. */
fn paintGridNoised(p: vec3f, g: PaintGrid, offset: vec3f) -> vec4f {
  let n = paintNoisedP(p * g.scale + offset, g.cells);
  return vec4f(n.x, n.yzw * g.scale);
}
/** The whole cells \`cell\` m across a period repeats every (0: no period, none). */
fn paintCells(period: f32, cell: f32) -> i32 {
  return select(0, max(i32(round(period / cell)), 1), period > 0.0);
}
/**
 * Scattered lumps one to a cell \`cell\` m across, fitted to whole cells over \`period\` (along u and v; 0: none): the
 * cell's size on each axis and the cells a period holds (0: none).
 */
struct PaintScatter { cell: vec2f, cells: vec3i }
fn paintScatter(cell: f32, period: vec2f) -> PaintScatter {
  let has = period > vec2f(0.0);
  let cells = max(round(period / cell), vec2f(1.0));
  return PaintScatter(select(vec2f(cell), period / cells, has), vec3i(vec2i(cells) * vec2i(has), 0));
}
/** earth.ts \`posterise\`: \`levels\` flat steps with edges \`edge\` wide. */
fn posterise(v: f32, levels: f32, edge: f32) -> f32 {
  let scaled = clamp(v, 0.0, 1.0) * (levels - 1.0);
  let lower = floor(scaled);
  return (lower + smoothstep(0.5 - edge, 0.5 + edge, scaled - lower)) / (levels - 1.0);
}

fn paintLuminance(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn paintLinear(c: vec3f) -> vec3f {
  return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
}
fn paintSrgb(c: vec3f) -> vec3f {
  let k = max(c, vec3f(0.0));
  return select(1.055 * pow(k, vec3f(1.0 / 2.4)) - 0.055, k * 12.92, k <= vec3f(0.0031308));
}
/** How far a feature \`size\` m across is resolved at \`footprint\` m a pixel: 0 under FADE.from pixels, 1 past FADE.to. */
fn paintResolved(size: f32, footprint: f32) -> f32 {
  return smoothstep(PAINT_FADE_FROM, PAINT_FADE_TO, size / max(footprint, 1e-7));
}
/** The share of a pixel (\`fp\` wide, centred \`d\`) inside the band [lo, hi]: a line's box-filtered coverage. */
fn paintBox(d: f32, lo: f32, hi: f32, fp: f32) -> f32 {
  return clamp((min(d + fp * 0.5, hi) - max(d - fp * 0.5, lo)) / fp, 0.0, 1.0);
}
/**
 * A Field (cell, warp, levels, edge) at \`p\` (metres, already stretched by its aspect; repeating every \`period\` m, 0:
 * not): warped value noise posterised, 0 … 1 about a mean of 0.5, faded to that mean as its cell shrinks under FADE
 * texels. Its shapes are cut crisp as the sheets' (shapeField: cut, rounded, re-cut), crisper: each step's edge is
 * \`edge\` / 12 of a cell wide in metres (a big patch's a couple of centimetres), measured on the noise's own slope, and
 * never narrower than a texel and a half, so it reads as a brush shape, never a soft blotch, and never aliases. The
 * finer octave only roughens the shapes' outline a little, as the rounding blur left it.
 */
fn paintField(p: vec3f, period: vec3f, field: vec4f, footprint: f32) -> f32 {
  let resolved = paintResolved(field.x, footprint);
  if (resolved <= 0.0) { return 0.5; }
  let k = 2.0 / field.x;
  let slow = paintGrid(vec3f(k / 1.5), period);
  let warp = vec2f(paintGridNoised(p, slow, vec3f(17.1, 3.3, 9.7)).x, paintGridNoised(p, slow, vec3f(5.2, 29.4, 13.1)).x) - 0.5;
  let r = p + vec3f(warp * 2.0 * field.y, 0.0);
  let coarse = paintGridNoised(r, paintGrid(vec3f(k), period), vec3f(0.0));
  let fine = paintGridNoised(r, paintGrid(vec3f(2.3 * k), period), vec3f(31.0));
  let n = coarse.x * 0.85 + fine.x * 0.15;
  // Steps a metre across the field's surface, from the noise's gradient (the warp's own stretch left out).
  let steps = length(coarse.yz * 0.85 + fine.yz * 0.15) * 2.8 * (field.z - 1.0);
  let width = max(1.5 * footprint, field.x * field.w / 12.0);
  let s = posterise((n - 0.5) * 2.8 + 0.5, field.z, clamp(0.5 * steps * width, 0.005, 0.5));
  return mix(0.5, s, resolved);
}
/**
 * A Wash (cell, warp, threshold, edge) at \`p\` (metres along the wash and across it; z a whole-number noise plane;
 * repeating every \`period\` m, 0: not), \`aspect\` × as long along as across: a painter's broad strokes over a big
 * surface, +1 a lighter stroke, −1 a darker, 0 the ground between. A stroke lies where the noise passes \`threshold\`
 * standard deviations either way, so most of the surface is its ground; it waves across by up to \`warp\` m, a finer
 * octave breaks its outline a little as a dry brush leaves it, and its edge is softened over \`edge\` m (never under a
 * texel and a half), measured on the noise's own slope. A stroke narrower than FADE texels fades to the ground.
 */
fn paintWash(p: vec3f, period: vec3f, wash: vec4f, aspect: f32, footprint: f32) -> f32 {
  let resolved = paintResolved(wash.x, footprint);
  if (resolved <= 0.0) { return 0.0; }
  let k = 2.0 / wash.x;
  let along = vec3f(k / aspect, k, 1.0);
  let wave = paintGridNoised(p, paintGrid(along / vec3f(1.5, 1.5, 1.0), period), vec3f(0.0, 0.0, 17.0)).x - 0.5;
  let r = vec3f(p.x, p.y + wave * 2.0 * wash.y, p.z);
  let coarse = paintGridNoised(r, paintGrid(along, period), vec3f(0.0));
  let fine = paintGridNoised(r, paintGrid(along * vec3f(2.3, 2.3, 1.0), period), vec3f(31.0, 31.0, 1.0));
  // The two octaves' sum in standard units (their spread is PAINT_NOISE_SD × |(0.85, 0.15)|), and its slope a metre.
  let sd = PAINT_NOISE_SD * 0.863;
  let n = (coarse.x * 0.85 + fine.x * 0.15 - 0.5) / sd;
  let slope = length(coarse.yz * 0.85 + fine.yz * 0.15) / sd;
  let e = max(0.5 * slope * max(wash.w, 1.5 * footprint), 1e-3);
  let stroke = smoothstep(wash.z - e, wash.z + e, n) - smoothstep(wash.z - e, wash.z + e, -n);
  return stroke * resolved;
}
/** A rounded shoulder, 0 at an edge (x = 0) up to 1 at x ≥ 1 (\`shoulder\`); its slope. */
fn paintShoulder(x: f32) -> vec2f {
  let v = clamp(x, 0.0, 1.0);
  return vec2f(1.0 - (1.0 - v) * (1.0 - v), select(0.0, 2.0 * (1.0 - v), x > 0.0 && x < 1.0));
}

/** The recipe's tones (sRGB in the row, at their positions) at t, linear out. */
fn paintTones(r: Recipe, base: u32, count: u32, t: f32) -> vec3f {
  let x = clamp(t, 0.0, 1.0);
  var k = 0u;
  for (var j = 1u; j + 1u < count; j++) { if (x > recipeSlot(r, base + j).w) { k = j; } }
  let a = recipeSlot(r, base + k);
  let b = recipeSlot(r, base + k + 1u);
  return paintLinear(mix(a.rgb, b.rgb, clamp((x - a.w) / max(b.w - a.w, 1e-6), 0.0, 1.0)));
}

/**
 * The brush's strokes at \`p\` m (repeating every \`period\` m, 0: not), each octave long along the axes \`along\` marks
 * (1 stretched, 0 not): their value (±), its share of the whole (the hue lean), the impasto's gradient and the
 * unresolved slope².
 */
struct PaintBrush { value: f32, lean: f32, gradient: vec3f, roughen: f32 }
fn paintBrush(p: vec3f, period: vec3f, along: vec3f, footprint: f32) -> PaintBrush {
  var b = PaintBrush(0.0, 0.0, vec3f(0.0), 0.0);
  ${brushOctaves}
  b.lean = b.value / ${f(brushTotal)};
  return b;
}
fn paintLean(s: f32) -> vec3f {
  return select(mix(vec3f(1.0), ${vec3(BRUSH.cool)}, -s), mix(vec3f(1.0), ${vec3(BRUSH.warm)}, s), s > 0.0);
}

/**
 * A kind's paint before the fine layer: its paint, its relief's slope along (u, v) and in rest space (\`gradient\`), and
 * the slope² it could not resolve.
 */
struct PaintLayer { painted: PaintOut, slope: vec2f, gradient: vec3f, roughen: f32 }

/** A rounded box's signed distance (m, negative inside) at \`q\` from its centre: half size \`half\`, corners \`radius\`. */
fn paintRoundBox(q: vec2f, half: vec2f, radius: f32) -> f32 {
  let d = abs(q) - half + radius;
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0) - radius;
}
/** A domed rivet head \`radius\` m at \`off\` from its centre: its coverage, its crest ring's, and the dome's slope, 0.45 × its radius high. */
struct PaintRivet { disc: f32, crest: f32, slope: vec2f }
fn paintRivet(off: vec2f, radius: f32, fp: f32) -> PaintRivet {
  let d = length(off);
  let disc = paintBox(d, -radius, radius, fp);
  let x = min(d / radius, 0.95);
  let dir = select(vec2f(0.0), off / max(d, 1e-6), d > 1e-6);
  return PaintRivet(disc, paintBox(radius - d, SHEET_PX, 2.5 * SHEET_PX, fp), -dir * 0.45 * x / sqrt(1.0 - x * x) * disc);
}
/**
 * A painted lump (\`lump\`: a clod, a pebble, a tuft) at \`off\` from its centre: an ellipse of
 * \`radius\` squashed across by \`squash\` (picked by its hashes \`h\`), turned and its rim wobbled ± \`wobble\` / 2; its
 * coverage, its signed distance from the rim (m, negative inside) and the slope of its rounded top, \`relief\` × its
 * radius high on a shoulder.
 */
struct PaintLump { cover: f32, inside: f32, slope: vec2f }
fn paintLump(off: vec2f, radius: f32, h: vec4f, squash: vec2f, wobble: f32, relief: f32, fp: f32) -> PaintLump {
  let angle = h.x * 2.0 * PAINT_PI;
  let c = cos(angle);
  let s = sin(angle);
  let q = vec2f(c * off.x + s * off.y, -s * off.x + c * off.y) / vec2f(1.0, mix(squash.x, squash.y, h.y));
  let a = atan2(q.y, q.x);
  let rim = radius * (1.0 + 0.5 * wobble * (0.6 * sin(3.0 * a + h.z * 2.0 * PAINT_PI) + 0.4 * sin(5.0 * a + h.w * 2.0 * PAINT_PI)));
  let d = length(q);
  let inside = d - rim;
  let cover = paintBox(inside, -1.0, 0.0, fp);
  let u = clamp(-inside / rim, 0.0, 1.0);
  let dir = select(vec2f(0.0), off / max(length(off), 1e-6), d > 1e-6);
  return PaintLump(cover, inside, -dir * relief * 2.0 * (1.0 - u) * cover);
}

/**
 * \`panels\`: plates, slabs, tiles or wall panels in metres on the surface's plane: seams (every \`frameEvery\`-th row a
 * wider frame line), rivets at the corners or in rows, inlays, inset panels, hatches, an alternate tone set every other
 * panel; owned, or a finish's carrier (paint-coloured: the tones' ratio to the base, the shade mid-range).
 */
fn paintPanels(r: Recipe, i: PaintIn) -> PaintLayer {
  let fp = i.footprint;
  let cell = recipeSlot(r, RS_PANEL_CELL);
  let place = recipeSlot(r, RS_PANEL_OFFSET);
  let features = u32(place.w);
  let seam = recipeSlot(r, RS_PANEL_SEAM);
  let tone = recipeSlot(r, RS_TONE);
  let means = recipeSlot(r, RS_MEANS);
  let areas = recipeSlot(r, RS_PANEL_AREAS);
  let lean = recipeSlot(r, RS_LEAN);
  let finish = recipeSlot(r, RS_FINISH);
  let frame = recipeSlot(r, RS_PANEL_FRAME);
  let insets = recipeSlot(r, RS_PANEL_INSETS);
  let hatches = recipeSlot(r, RS_PANEL_HATCHES);
  // Seams across u only: one row, however tall the wall.
  let uOnly = cell.w > 0.5;
  var p = i.uv - place.xy;
  let unshifted = p.x;
  let row = select(floor(p.y / cell.y), 0.0, uOnly);
  p.x -= row * cell.z * cell.x;
  let column = floor(p.x / cell.x);
  let local = p - vec2f(column, row) * cell.xy;
  // Each panel's hash, its column and row wrapped to the tile's (recipes.ts checks the layout repeats there).
  let plate = paintWrap(vec3i(i32(column), i32(row), 7), vec3i(paintCells(i.period.x, cell.x), select(paintCells(i.period.y, cell.y), 0, uOnly), 0));
  let parity = ((plate.x + plate.y) % 2 + 2) % 2;
  let cellsResolved = paintResolved(min(cell.x, cell.y), fp);
  // One hash picks an inset panel (low) or a hatch (high).
  let pick = paintHash(plate + vec3i(0, 0, 9));
  let inset = (features & PANEL_INSETS) != 0u && pick < insets.x;
  let hatch = (features & PANEL_HATCHES) != 0u && pick > 1.0 - hatches.x;

  // Large: a shift per panel picked by its hash (each panel its own piece of material), the alternate's tones every
  // other panel, a warm or cool lean per panel; over them the broad wash, level along u.
  let count = u32(recipeSlot(r, RS_PANEL_SHIFT).x);
  let shifts = recipeSlot(r, RS_PANEL_SHIFTS);
  let shiftPick = min(u32(paintHash(plate) * f32(count)), count - 1u);
  var shift = shifts.x;
  if (shiftPick == 1u) { shift = shifts.y; } else if (shiftPick == 2u) { shift = shifts.z; } else if (shiftPick == 3u) { shift = shifts.w; }
  let meanShift = dot(shifts, vec4f(1.0, select(0.0, 1.0, count > 1u), select(0.0, 1.0, count > 2u), select(0.0, 1.0, count > 3u))) / f32(count);
  let at = i.uv + i.seed.xy;
  let period = vec3f(i.period, 0.0);
  let wash = paintWash(vec3f(at, floor(i.seed.z) + 3.0), period, recipeSlot(r, RS_WASH), lean.x, fp);
  let lift = place.z * (local.y / cell.y - 0.5);
  let moved = mix(meanShift, shift, cellsResolved) + lift * cellsResolved;
  var albedo = paintTones(r, RS_TONES, u32(recipeSlot(r, RS_HEADER).y), tone.x + tone.y * wash + moved);
  var lipColour = paintLinear(recipeSlot(r, RS_LIP).rgb);
  var lipOpacity = tone.w;
  if ((features & PANEL_ALTERNATE) != 0u) {
    let alt = recipeSlot(r, RS_ALT_TONE);
    let altLip = recipeSlot(r, RS_ALT_LIP);
    let share = mix(0.5, select(0.0, 1.0, parity == 1), cellsResolved);
    albedo = mix(albedo, paintTones(r, RS_ALT_TONES, u32(altLip.w), alt.x + alt.y * wash + moved), share);
    lipColour = mix(lipColour, paintLinear(altLip.rgb), share);
    lipOpacity = mix(lipOpacity, alt.w, share);
  }
  albedo *= vec3f(1.0) + recipeSlot(r, RS_PANEL_SHIFT).y * (2.0 * paintHash(plate + vec3i(0, 0, 8)) - 1.0) * cellsResolved * PAINT_LEAN;

  // Mid: the seams' grooves, lips and shoulders (a frame line wider), inset panels' edges and step, hatches' seams.
  let g = seam.x * 0.5;
  let lipWidth = recipeSlot(r, RS_PANEL_SHIFT).w;
  let below = local.y < cell.y * 0.5;
  let seamRow = select(row + 1.0, row, below);
  let framed = frame.x > 0.5 && seamRow - floor(seamRow / frame.x) * frame.x < 0.5;
  let gv = select(g, frame.y * 0.5, framed);
  let du = min(local.x, cell.x - local.x);
  let dv = select(min(local.y, cell.y - local.y), 1e3, uOnly);
  let grooveU = paintBox(du, -g, g, fp);
  let grooveV = paintBox(dv, -gv, gv, fp);
  let lipU = paintBox(du, g, g + lipWidth, fp) + paintBox(du, -g - lipWidth, -g, fp);
  let lipV = paintBox(dv, gv, gv + lipWidth, fp) + paintBox(dv, -gv - lipWidth, -gv, fp);
  var grooveHere = 1.0 - (1.0 - grooveU) * (1.0 - grooveV);
  var lipHere = clamp(1.0 - (1.0 - lipU) * (1.0 - lipV), 0.0, 1.0);
  var sunk = 0.0;
  var wall = vec2f(0.0);
  if (inset) {
    let edges = vec4f(local.x - insets.y, cell.x - insets.y - local.x, local.y - insets.y, cell.y - insets.y - local.y);
    let inside = min(min(edges.x, edges.y), min(edges.z, edges.w));
    let gi = g * 0.6;
    grooveHere = max(grooveHere, 0.6 * paintBox(inside, -gi, gi, fp));
    lipHere = max(lipHere, paintBox(inside, gi, gi + lipWidth, fp) + paintBox(inside, -gi - lipWidth, -gi, fp));
    sunk = paintBox(inside, 0.0, 1e3, fp);
    // The step down: a fillet a seam wide, its slope along the nearest edge's inward normal.
    var inward = vec2f(1.0, 0.0);
    if (inside == edges.y) { inward = vec2f(-1.0, 0.0); } else if (inside == edges.z) { inward = vec2f(0.0, 1.0); } else if (inside == edges.w) { inward = vec2f(0.0, -1.0); }
    let w = clamp(inside / seam.x + 0.5, 0.0, 1.0);
    wall = -inward * insets.z * 6.0 * w * (1.0 - w) / seam.x;
  }
  if (hatch) {
    let sd = paintRoundBox(local - cell.xy * 0.5, vec2f(hatches.y * 0.5), hatches.z);
    grooveHere = max(grooveHere, paintBox(sd, -g, g, fp));
    lipHere = max(lipHere, paintBox(sd, g, g + lipWidth, fp) + paintBox(sd, -g - lipWidth, -g, fp));
  }
  let groove = mix(means.x, grooveHere, cellsResolved);
  let lip = mix(means.y, clamp(lipHere, 0.0, 1.0) * (1.0 - grooveHere), cellsResolved);
  albedo *= 1.0 - insets.w * mix(areas.x, sunk, cellsResolved);
  albedo = mix(albedo, lipColour, lipOpacity * lip);
  albedo = mix(albedo, paintLinear(recipeSlot(r, RS_GROOVE).rgb), groove);
  let su = paintShoulder((du - g) / seam.z);
  let sv = select(paintShoulder((dv - gv) / seam.z), vec2f(1.0, 0.0), uOnly);
  let toward = vec2f(select(-1.0, 1.0, local.x < cell.x * 0.5), select(-1.0, 1.0, below));
  let bevelResolved = paintResolved(seam.z, fp) * cellsResolved;
  var slope = seam.w * vec2f(su.y * sv.x * toward.x, sv.y * su.x * toward.y) / seam.z * (1.0 - grooveHere);
  var roughen = (1.0 - bevelResolved) * dot(slope, slope);
  slope *= bevelResolved;
  // Each panel's face tilted a little on its own hash; the inset's step.
  let tilt = frame.z * (vec2f(paintHash(plate + vec3i(0, 0, 5)), paintHash(plate + vec3i(0, 0, 6))) * 2.0 - 1.0) * (1.0 - grooveHere);
  let wallResolved = paintResolved(seam.x, fp) * cellsResolved;
  roughen += (1.0 - cellsResolved) * dot(tilt, tilt) + (1.0 - wallResolved) * dot(wall, wall);
  slope += tilt * cellsResolved + wall * wallResolved;
  var roughness = finish.x;
  if (finish.w != 0.0) { roughness += finish.w * (2.0 * paintField(vec3f(at, i.seed.z + 23.0), period, recipeSlot(r, RS_SCUFF), fp) - 1.0); }
  var metalness = finish.y;
  var cavity = max(0.4, 1.0 - 0.6 * groove);

  let rivets = recipeSlot(r, RS_RIVETS);
  if (rivets.w > 0.5) {
    var c: vec2f;
    if (rivets.z > 0.0) {
      // A row inside the panel's −v seam about \`pitch\` apart …
      let span = cell.x - 2.0 * rivets.y;
      let n = max(round(span / rivets.z), 1.0);
      let step = span / n;
      c = vec2f(rivets.y + clamp(round((local.x - rivets.y) / step), 0.0, n) * step, rivets.y);
      // … doubled across a frame line: the row above's rivets, on this side of its seam.
      let above = row + 1.0;
      if (frame.x > 0.5 && !below && above - floor(above / frame.x) * frame.x < 0.5) {
        let x = unshifted - above * cell.z * cell.x;
        let l = x - floor(x / cell.x) * cell.x;
        let mirrored = vec2f(local.x - l + rivets.y + clamp(round((l - rivets.y) / step), 0.0, n) * step, cell.y - rivets.y - frame.y);
        if (distance(local, mirrored) < distance(local, c)) { c = mirrored; }
      }
    } else {
      c = vec2f(select(rivets.y, cell.x - rivets.y, local.x > cell.x * 0.5), select(rivets.y, cell.y - rivets.y, !below));
    }
    // A hatch's ring of rivets, on a rounded square \`ring\` out from its seam.
    if (hatch && frame.w > 0.0) {
      let off = local - cell.xy * 0.5;
      let angle = round(atan2(off.y, off.x) / (2.0 * PAINT_PI) * frame.w) * 2.0 * PAINT_PI / frame.w;
      let dir = vec2f(cos(angle), sin(angle));
      let ring = cell.xy * 0.5 + (hatches.y * 0.5 + hatches.w) * dir / max(abs(dir.x), abs(dir.y));
      if (distance(local, ring) < distance(local, c)) { c = ring; }
    }
    let rivet = paintRivet(local - c, rivets.x, fp);
    let resolved = paintResolved(2.0 * rivets.x, fp) * cellsResolved;
    let cover = mix(means.z, rivet.disc, resolved);
    let colour = mix(paintLinear(recipeSlot(r, RS_RIVET_COLOR).rgb), paintLinear(recipeSlot(r, RS_RIVET_CREST).rgb), rivet.crest * resolved);
    albedo = mix(albedo, colour, cover);
    roughness = mix(roughness, recipeSlot(r, RS_RIVET_COLOR).w, cover);
    metalness = mix(metalness, recipeSlot(r, RS_RIVET_CREST).w, cover);
    slope = mix(slope, rivet.slope * resolved, rivet.disc);
    roughen += (1.0 - resolved) * means.z * 0.2;
  }

  if ((features & PANEL_INLAYS) != 0u) {
    let inlay = recipeSlot(r, RS_INLAY);
    let inlayPlace = recipeSlot(r, RS_INLAY_PLACE);
    let has = parity == 0;
    let centre = vec2f(cell.x * 0.5, cell.y - inlayPlace.x);
    let sdf = paintRoundBox(local - centre, inlay.xy * 0.5, inlay.z);
    let resolved = paintResolved(inlay.y, fp) * cellsResolved;
    let inside = select(0.0, paintBox(sdf, -1e3, 0.0, fp), has);
    let cover = mix(mix(means.w, select(0.0, 2.0 * means.w, has), cellsResolved), inside, resolved);
    let pickTone = 0.5 + recipeSlot(r, RS_INLAY_TONES).w * (2.0 * paintHash(plate + vec3i(0, 0, 4)) - 1.0);
    let lo = recipeSlot(r, RS_INLAY_TONES).rgb; let mid = recipeSlot(r, RS_INLAY_TONES + 1u).rgb; let hi = recipeSlot(r, RS_INLAY_TONES + 2u).rgb;
    var colour = paintLinear(select(mix(mid, hi, pickTone * 2.0 - 1.0), mix(lo, mid, pickTone * 2.0), pickTone < 0.5));
    colour = mix(colour, paintLinear(recipeSlot(r, RS_INLAY_GROOVE).rgb), paintBox(-sdf, 0.0, 1.5 * SHEET_PX, fp) * resolved);
    albedo = mix(albedo, colour, cover);
    roughness = mix(roughness, inlayPlace.z, cover);
    metalness = mix(metalness, 0.0, cover);
    // Recessed \`depth\` down a filleted wall \`bevel\` wide: the wall's slope along the edge's outward normal.
    let e = 1e-3;
    let grad = (vec2f(paintRoundBox(local + vec2f(e, 0.0) - centre, inlay.xy * 0.5, inlay.z), paintRoundBox(local + vec2f(0.0, e) - centre, inlay.xy * 0.5, inlay.z)) - sdf) / e;
    let w = clamp(-sdf / inlayPlace.y, 0.0, 1.0);
    let inlayWall = inlay.w * 6.0 * w * (1.0 - w) / inlayPlace.y;
    slope = mix(slope, grad * inlayWall * resolved, inside);
    roughen += (1.0 - resolved) * cover * 0.05;
    cavity = mix(cavity, 0.85, inside * resolved * (1.0 - w));
  }
  var painted = PaintOut(albedo, 0.5, vec3f(0.0), clamp(roughness, 0.02, 1.0), metalness, finish.z, cavity, 1u, 0.0);
  // Paint-coloured: the plating's ratio to its base tone carries the paint's colour (colourOf), the shade mid-range.
  let gain = recipeSlot(r, RS_FIELD_GAIN);
  if (gain.z > 0.5) { painted.albedo = albedo / gain.w; painted.owned = 0u; }
  return PaintLayer(painted, slope, vec3f(0.0), roughen);
}

/**
 * \`boards\`: boards running along v, columns \`width\` wide across u, each column's butt joints a mean length apart,
 * every other column's half a length on, each jittered by its hash no further than keeps the boards within their
 * lengths and a neighbour's joints \`stagger\` away. Each board its own tone and its own place in the figure; a veneer
 * (no seams) is one board.
 */
fn paintBoards(r: Recipe, i: PaintIn) -> PaintLayer {
  let fp = i.footprint;
  let cell = recipeSlot(r, RS_BOARD_CELL);
  let side = recipeSlot(r, RS_BOARD_SIDE);
  let butt = recipeSlot(r, RS_BOARD_BUTT);
  let look = recipeSlot(r, RS_BOARD_LOOK);
  let tone = recipeSlot(r, RS_TONE);
  let lean = recipeSlot(r, RS_LEAN);
  let finish = recipeSlot(r, RS_FINISH);
  let means = recipeSlot(r, RS_BOARD_MEANS);
  let seams = look.w > 0.5;
  let column = select(0.0, floor(i.uv.x / cell.x), seams);
  let across = i.uv.x - column * cell.x;
  // The joints' mean pitch, fitted to whole boards along the tile; the columns and joints wrapped to the tile's.
  let pitch0 = 0.5 * (cell.y + cell.z);
  let pitch = select(pitch0, i.period.y / max(round(i.period.y / pitch0), 1.0), i.period.y > 0.0);
  let wrap = vec3i(select(0, paintCells(i.period.x, cell.x), seams), paintCells(i.period.y, pitch), 0);
  let jitter = max(0.0, min(0.25 * (cell.z - cell.y), 0.5 * (0.5 * pitch - cell.w)));
  let phase = 0.5 * f32(((i32(column) % 2) + 2) % 2);
  let k0 = floor(i.uv.y / pitch - phase);
  var segment = k0 - 1.0;
  var joint = 1e9;
  for (var j = -1; j <= 2; j++) {
    let k = k0 + f32(j);
    let at = (k + phase) * pitch + jitter * (2.0 * paintHash(paintWrap(vec3i(i32(column), i32(k), 13), wrap)) - 1.0);
    if (i.uv.y >= at) { segment = k; }
    if (abs(i.uv.y - at) < abs(joint)) { joint = i.uv.y - at; }
  }
  let board = paintWrap(vec3i(i32(column), select(0, i32(segment), seams), 17), wrap);
  let boardsResolved = select(1.0, paintResolved(cell.x, fp), seams);

  // Large: each board's shift (each its own piece of wood), the broad wash along the boards, the figure at the board's
  // own place.
  let at = i.uv + i.seed.xy;
  let period = vec3f(i.period, 0.0);
  let wash = paintWash(vec3f(at.y, at.x, floor(i.seed.z) + 3.0), period.yxz, recipeSlot(r, RS_WASH), lean.x, fp);
  let shift = select(0.0, look.z * (2.0 * paintHash(board) - 1.0), seams) * boardsResolved;
  let figureLean = recipeSlot(r, RS_BOARD_FIGURE_LEAN);
  let figureField = recipeSlot(r, RS_BOARD_FIGURE);
  let place = vec2f(paintHash(board + vec3i(0, 0, 1)), paintHash(board + vec3i(0, 0, 2))) * 64.0;
  let fq = vec3f(at.x + place.x, (at.y + place.y) / figureLean.x, i.seed.z + 19.0);
  let figurePeriod = period / vec3f(1.0, figureLean.x, 1.0);
  let figure = paintField(fq, figurePeriod, figureField, fp);
  var albedo = paintTones(r, RS_TONES, u32(recipeSlot(r, RS_HEADER).y), tone.x + tone.y * wash + shift + figureLean.y * (2.0 * figure - 1.0));
  var slope = vec2f(0.0);
  var roughen = 0.0;
  // The figure stands \`relief\` proud where light: its slope across the grain.
  if (figureLean.z > 0.0) {
    let e = figureField.x * 0.0625;
    let rise = figureLean.z * (paintField(fq + vec3f(e, 0.0, 0.0), figurePeriod, figureField, fp) - figure) / e;
    let resolved = paintResolved(figureField.x, fp);
    slope.x += rise * resolved;
    roughen += (1.0 - resolved) * rise * rise;
  }

  // Mid: the side seams' and butt joints' grooves, lips and shoulders; the coat kept out of the joints.
  var groove = 0.0;
  var cavity = 1.0;
  if (seams) {
    let rimSide = min(across, cell.x - across) - side.x * 0.5;
    let rimButt = abs(joint) - butt.x * 0.5;
    let grooveHere = 1.0 - (1.0 - paintBox(rimSide, -1.0, 0.0, fp)) * (1.0 - paintBox(rimButt, -1.0, 0.0, fp));
    let lipHere = max(paintBox(rimSide, 0.0, look.x, fp), paintBox(rimButt, 0.0, look.y, fp)) * (1.0 - grooveHere);
    groove = mix(means.x, grooveHere, boardsResolved);
    let lip = mix(means.y, lipHere, boardsResolved);
    albedo = mix(albedo, paintLinear(recipeSlot(r, RS_LIP).rgb), tone.w * lip);
    albedo = mix(albedo, paintLinear(recipeSlot(r, RS_GROOVE).rgb), groove);
    let ss = paintShoulder(rimSide / side.z);
    let sb = paintShoulder(rimButt / butt.z);
    let toward = vec2f(select(-1.0, 1.0, across < cell.x * 0.5), select(-1.0, 1.0, joint > 0.0));
    let seamSlope = side.w * vec2f(ss.y / side.z * sb.x * toward.x, ss.x * sb.y / butt.z * toward.y) * (1.0 - grooveHere);
    let resolved = paintResolved(butt.z, fp) * boardsResolved;
    roughen += (1.0 - resolved) * dot(seamSlope, seamSlope);
    slope += seamSlope * resolved;
    cavity = max(0.4, 1.0 - 0.6 * groove);
  }
  var roughness = finish.x;
  if (finish.w != 0.0) { roughness += finish.w * (2.0 * paintField(vec3f(at, i.seed.z + 23.0), period, recipeSlot(r, RS_BOARD_SCUFF), fp) - 1.0); }
  var painted = PaintOut(albedo, 0.5, vec3f(0.0), clamp(roughness, 0.02, 1.0), finish.y, finish.z * (1.0 - groove), cavity, 1u, 0.0);
  // Paint-coloured: the wood's ratio to its base tone carries the paint's colour (colourOf), the shade mid-range.
  let gain = recipeSlot(r, RS_FIELD_GAIN);
  if (gain.z > 0.5) { painted.albedo = albedo / gain.w; painted.owned = 0u; }
  return PaintLayer(painted, slope, vec3f(0.0), roughen);
}

/** The mean of a recipe's \`count\` sRGB tones from slot \`base\`, linear. */
fn paintToneMean(r: Recipe, base: u32, count: u32) -> vec3f {
  var sum = vec3f(0.0);
  for (var k = 0u; k < count; k++) { sum += paintLinear(recipeSlot(r, base + k).rgb); }
  return sum / f32(count);
}

/**
 * \`ground\`: soil in broad patches, mounded by them, with clods of the same soil; pebbles scattered off the moss; moss
 * clumps where warped noise crosses its threshold (in standard units), mounded from their edge and piled with tufts,
 * the deepest tuft over a point painting it. Every lump is scattered one to a cell of its density (tufts looked up in
 * the nine cells around), each fading to its kind's mean as it shrinks under a few pixels.
 */
fn paintGround(r: Recipe, i: PaintIn) -> PaintLayer {
  let fp = i.footprint;
  let tone = recipeSlot(r, RS_TONE);
  let finish = recipeSlot(r, RS_FINISH);
  let means = recipeSlot(r, RS_GROUND_MEANS);
  let soilCount = u32(recipeSlot(r, RS_HEADER).y);
  // Whole-number noise planes, so the moss field's spread is the one PAINT_NOISE_SD measures.
  let z = floor(i.seed.z);
  let at = i.uv + i.seed.xy;
  let period = vec3f(i.period, 0.0);
  // The ground's lattices scale u and v; their noise planes (z) stay as they are.
  let flat = vec3f(1.0, 1.0, 0.0);

  // Large: the soil's patches on its tones (where it lies heaped), mounded.
  let patches = paintField(vec3f(at, z + 3.0), period, recipeSlot(r, RS_PATCHES), fp);
  var albedo = paintTones(r, RS_TONES, soilCount, tone.x + tone.y * (2.0 * patches - 1.0));
  let swellLattice = recipeSlot(r, RS_PATCHES).x * 0.5;
  let swell = paintGridNoised(vec3f(at, z + 5.0), paintGrid(flat / swellLattice + vec3f(0.0, 0.0, 1.0), period), vec3f(0.0));
  let swellResolved = paintResolved(swellLattice, fp);
  var slope = recipeSlot(r, RS_GROUND_SOIL).x * 5.6 * swell.yz;
  var roughen = (1.0 - swellResolved) * dot(slope, slope);
  slope *= swellResolved;
  var roughness = finish.x;
  var cavity = 1.0;

  // Clods: small lumps of the soil, squashed 0.55–0.9 and wobbled as the sheet's.
  let clods = recipeSlot(r, RS_CLODS);
  let clodTone = recipeSlot(r, RS_CLOD_TONE);
  let clodScatter = paintScatter(inverseSqrt(clods.x), i.period);
  let clodCell = clodScatter.cell;
  let cc = floor(at / clodCell);
  let ci = paintWrap(vec3i(vec2i(cc), 0), clodScatter.cells).xy;
  let ch = vec4f(paintHash(vec3i(ci, 21)), paintHash(vec3i(ci, 22)), paintHash(vec3i(ci, 23)), paintHash(vec3i(ci, 24)));
  let clodRadius = mix(clods.y, clods.z, ch.x * ch.x);
  let clodAt = (cc + 0.5) * clodCell + (ch.yz - 0.5) * max(clodCell - 2.4 * clodRadius, vec2f(0.0));
  let clod = paintLump(at - clodAt, clodRadius, vec4f(ch.w, fract(ch.x * 7.3), fract(ch.y * 5.1), fract(ch.z * 3.7)), vec2f(0.55, 0.9), 0.35, clods.w, fp);
  let clodResolved = paintResolved(2.0 * clodRadius, fp);
  let clodColour = paintTones(r, RS_TONES, soilCount, mix(0.5 * (clodTone.x + clodTone.y), mix(clodTone.x, clodTone.y, fract(ch.w * 11.0)), clodResolved));
  albedo = mix(albedo, clodColour, mix(means.z, clod.cover, clodResolved));
  slope = mix(slope, clod.slope * clodResolved, clod.cover);
  roughen += (1.0 - clodResolved) * means.z * 0.3;

  // The moss field: warped noise and its finer edge noise in standard units, its depth over the threshold and its
  // gradient, so a point's distance in from a clump's edge is its depth over its slope.
  let moss = recipeSlot(r, RS_MOSS);
  let mossLook = recipeSlot(r, RS_MOSS_LOOK);
  let lattice = moss.x * 0.5;
  let slow = paintGrid(flat / (1.5 * lattice) + vec3f(0.0, 0.0, 1.0), period);
  let warp = vec2f(paintGridNoised(vec3f(at, z + 61.0), slow, vec3f(17.1, 3.3, 0.0)).x, paintGridNoised(vec3f(at, z + 61.0), slow, vec3f(5.2, 29.4, 0.0)).x) - 0.5;
  let clump = paintGridNoised(vec3f(at + warp * 2.0 * moss.y, z + 67.0), paintGrid(flat / lattice + vec3f(0.0, 0.0, 1.0), period), vec3f(0.0));
  let edgeLattice = mossLook.x * 0.5;
  let edgeAmount = moss.w * paintResolved(mossLook.x, fp);
  let rough = paintGridNoised(vec3f(at, z + 71.0), paintGrid(flat / edgeLattice + vec3f(0.0, 0.0, 1.0), period), vec3f(0.0));
  let depth = ((clump.x - 0.5) + edgeAmount * (rough.x - 0.5)) / PAINT_NOISE_SD - moss.z;
  let grad = (clump.yz + edgeAmount * rough.yz) / PAINT_NOISE_SD;
  let steep = max(length(grad), 1e-3);
  let inside = depth / steep;
  let mossResolved = paintResolved(moss.x, fp);

  // Pebbles: one of their tones each, a coloured rim and a light crest, squashed 0.6–0.9; off the moss.
  let pebbles = recipeSlot(r, RS_PEBBLES);
  let pebbleLine = recipeSlot(r, RS_PEBBLE_LINE);
  let pebbleCrest = recipeSlot(r, RS_PEBBLE_CREST);
  let pebbleCount = u32(pebbleLine.w);
  let pebbleScatter = paintScatter(inverseSqrt(pebbles.x), i.period);
  let pebbleCell = pebbleScatter.cell;
  let pc = floor(at / pebbleCell);
  let pi = paintWrap(vec3i(vec2i(pc), 0), pebbleScatter.cells).xy;
  let ph = vec4f(paintHash(vec3i(pi, 41)), paintHash(vec3i(pi, 42)), paintHash(vec3i(pi, 43)), paintHash(vec3i(pi, 44)));
  let pebbleRadius = mix(pebbles.y, pebbles.z, pow(ph.x, 1.5));
  let pebbleAt = (pc + 0.5) * pebbleCell + (ph.yz - 0.5) * max(pebbleCell - 2.4 * pebbleRadius, vec2f(0.0));
  let clear = depth + dot(grad, pebbleAt - at) < -0.2;
  let pebble = paintLump(at - pebbleAt, pebbleRadius, vec4f(fract(ph.w * 5.7), fract(ph.x * 9.1), fract(ph.y * 3.3), fract(ph.z * 7.9)), vec2f(0.6, 0.9), 0.15, pebbles.w, fp);
  let pebbleResolved = paintResolved(2.0 * pebbleRadius, fp);
  var stone = paintLinear(recipeSlot(r, RS_PEBBLE_TONES + min(u32(ph.w * f32(pebbleCount)), pebbleCount - 1u)).rgb);
  stone = mix(stone, mix(stone, paintLinear(pebbleCrest.rgb), 0.3), paintBox(-pebble.inside, 1.5 * SHEET_PX, 3.5 * SHEET_PX, fp));
  let rimLine = paintBox(-pebble.inside, 0.0, 1.5 * SHEET_PX, fp);
  stone = mix(stone, paintLinear(pebbleLine.rgb), rimLine);
  let pebbleCover = select(0.0, pebble.cover, clear);
  let pebbleMean = paintToneMean(r, RS_PEBBLE_TONES, pebbleCount);
  let pebbleShare = means.y / max(1.0 - means.x, 0.05);
  albedo = mix(albedo, mix(pebbleMean, stone, pebbleResolved), mix(pebbleShare, pebbleCover, pebbleResolved));
  slope = mix(slope, pebble.slope * pebbleResolved, pebbleCover);
  roughness = mix(roughness, pebbleCrest.w, pebbleCover);
  cavity = min(cavity, 1.0 - 0.5 * rimLine * pebbleCover * pebbleResolved);
  roughen += (1.0 - pebbleResolved) * pebbleShare * 0.3;

  // Moss: its base on painted hue patches, a dark line at its edge, mounded from it; tufts piled on, larger and
  // lighter toward a clump's heart, a pale lip on each.
  let mossCount = u32(recipeSlot(r, RS_MOSS_LIP).w);
  let hue = paintField(vec3f(at, z + 73.0), period, vec4f(mossLook.w, mossLook.w * 0.25, 3.0, 0.12), fp);
  var mossColour = paintTones(r, RS_MOSS_TONES, mossCount, 0.15 + 0.3 * hue);
  mossColour = mix(mossColour, paintTones(r, RS_MOSS_TONES, mossCount, 0.0), paintBox(inside, 0.0, 1.5 * SHEET_PX, fp) * mossResolved);
  let tufts = recipeSlot(r, RS_TUFTS);
  let tuftLook = recipeSlot(r, RS_TUFT_LOOK);
  let tuftScatter = paintScatter(inverseSqrt(tufts.x), i.period);
  let tuftCell = tuftScatter.cell;
  let tc = floor(at / tuftCell);
  var top = -1.0;
  var tuftColour = vec3f(0.0);
  var tuftCover = 0.0;
  var tuftSlope = vec2f(0.0);
  if (depth > -1.0) {
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        let c = tc + vec2f(f32(dx), f32(dy));
        let k = paintWrap(vec3i(vec2i(c), 0), tuftScatter.cells).xy;
        let h = vec4f(paintHash(vec3i(k, 31)), paintHash(vec3i(k, 32)), paintHash(vec3i(k, 33)), paintHash(vec3i(k, 34)));
        let centre = (c + h.xy) * tuftCell;
        // The clump's depth at the tuft, to first order.
        let d = depth + dot(grad, centre - at);
        if (d <= 0.04 || d <= top) { continue; }
        let rise = min(1.0, d / tuftLook.y);
        let radius = min(mix(tufts.y, tufts.z, 0.4 * rise + 0.6 * h.z), tufts.y + d / 0.05 * SHEET_PX);
        let lump = paintLump(at - centre, radius, vec4f(h.w, fract(h.z * 7.0), fract(h.x * 5.0), fract(h.y * 3.0)), vec2f(0.75, 1.0), 0.25, tufts.w, fp);
        if (lump.cover <= 0.0) { continue; }
        top = d;
        tuftCover = lump.cover;
        tuftSlope = lump.slope;
        let colour = paintTones(r, RS_MOSS_TONES, mossCount, 0.3 + tuftLook.x * rise + 0.25 * hue + 0.08 * fract(h.w * 13.0));
        tuftColour = mix(colour, mix(colour, paintLinear(recipeSlot(r, RS_MOSS_LIP).rgb), 0.2), paintBox(-lump.inside, 1.5 * SHEET_PX, 3.5 * SHEET_PX, fp));
      }
    }
  }
  let tuftResolved = paintResolved(tufts.y + tufts.z, fp);
  let tuftMean = paintTones(r, RS_MOSS_TONES, mossCount, 0.3 + tuftLook.x * 0.5 + 0.25 * hue + 0.04);
  mossColour = mix(mossColour, mix(tuftMean, tuftColour, tuftResolved), mix(means.w, tuftCover, tuftResolved));
  let rim = paintShoulder(inside / mossLook.z);
  let moundResolved = paintResolved(mossLook.z, fp) * mossResolved;
  let mound = mossLook.y * rim.y / mossLook.z * grad / steep;
  roughen += (1.0 - moundResolved) * dot(mound, mound) + (1.0 - tuftResolved) * means.w * 0.3;
  let mossCover = mix(means.x, paintBox(inside, 0.0, 1e3, fp), mossResolved);
  albedo = mix(albedo, mossColour, mossCover);
  slope = mix(slope, mound * moundResolved + tuftSlope * tuftResolved, mossCover);
  roughness = mix(roughness, tuftLook.z, mossCover);
  cavity = min(cavity, 1.0 - 0.3 * paintBox(inside, 0.0, 1.5 * SHEET_PX, fp) * mossResolved);
  let painted = PaintOut(albedo, 0.5, vec3f(0.0), clamp(roughness, 0.02, 1.0), finish.y, finish.z, max(cavity, 0.4), 1u, 0.0);
  return PaintLayer(painted, slope, vec3f(0.0), roughen);
}

/** A strip's cross-section at a row: its relief's slope down the strip, its forms' size, its lip and groove coverage. */
struct PaintSection { slope: f32, form: f32, lip: f32, groove: f32 }
/**
 * A bevelled band \`h\` tall at \`s\` down it: seam grooves at its edges, rounded shoulders (\`top\`, \`bottom\`, \`rise\`) lit
 * along their crest, and (\`seam\`) a groove through its centre.
 */
fn paintBevelled(s: f32, h: f32, bevel: vec3f, seam: bool, fp: f32) -> PaintSection {
  let top = s - STRIP_SEAM_TOP;
  let bottom = h - STRIP_SEAM_BOTTOM - s;
  var groove = clamp(paintBox(s, -1.0, STRIP_SEAM_TOP, fp) + paintBox(s, h - STRIP_SEAM_BOTTOM, h + 1.0, fp), 0.0, 1.0);
  let st = paintShoulder(top / bevel.x);
  let sb = paintShoulder(bottom / bevel.y);
  let slope = bevel.z * (st.y / bevel.x * sb.x - st.x * sb.y / bevel.y);
  let lip = max(paintBox(top, 0.0, STRIP_LIP, fp), paintBox(bottom, 0.0, STRIP_LIP, fp));
  let edges = groove;
  if (seam) { groove = max(groove, paintBox(s - h * 0.5, -SHEET_PX, SHEET_PX, fp)); }
  return PaintSection(slope * (1.0 - edges), min(bevel.x, bevel.y), lip * (1.0 - edges), groove);
}

/**
 * \`strip\`: a trim band, u metres along it, v 0 at its top … 1 at its bottom: its paint's broad wash along it, its
 * bevel's lips, grooves and relief across it, rivets along its centre; the whole band fading to its coarse mean as it
 * shrinks under a few pixels.
 */
fn paintStrip(r: Recipe, i: PaintIn) -> PaintLayer {
  let fp = i.footprint;
  let shape = recipeSlot(r, RS_STRIP_SHAPE);
  let rivets = recipeSlot(r, RS_STRIP_RIVETS);
  let tone = recipeSlot(r, RS_TONE);
  let lean = recipeSlot(r, RS_LEAN);
  let finish = recipeSlot(r, RS_FINISH);
  let count = u32(recipeSlot(r, RS_HEADER).y);
  let h = shape.w;
  let s = clamp(i.uv.y, 0.0, 1.0) * h;
  let seam = rivets.w > 0.5;
  let section = paintBevelled(s, h, shape.xyz, seam, fp);
  let at = vec2f(i.uv.x + i.seed.x, s + i.seed.y);
  let wash = paintWash(vec3f(at, floor(i.seed.z) + 3.0), vec3f(i.period.x, 0.0, 0.0), recipeSlot(r, RS_WASH), lean.x, fp);
  var albedo = paintTones(r, RS_TONES, count, tone.x + tone.y * wash);
  let lipColour = paintLinear(recipeSlot(r, RS_LIP).rgb);
  albedo = mix(mix(albedo, lipColour, tone.w * section.lip), paintLinear(recipeSlot(r, RS_GROOVE).rgb), section.groove);
  let formResolved = paintResolved(section.form, fp);
  var slope = vec2f(0.0, section.slope);
  var roughen = (1.0 - formResolved) * section.slope * section.slope;
  slope *= formResolved;
  var roughness = finish.x;
  var metalness = finish.y;
  var cavity = max(0.4, 1.0 - 0.6 * section.groove);
  // The centre seam (\`seam\`): two authored pixel rows cut STRIP_SEAM.depth below the strip's rim, so
  // \`depth\` + the bevel's rise below its face. The sheet's normal blur (σ 0.8 px) turned that step into steep walls a
  // pixel either side of each groove edge, and its cavity (σ 5 px) darkened the groove and the foot of its walls: the
  // seam reads as a cut line with a lit and a shaded wall, not a painted stripe.
  if (seam) {
    let drop = STRIP_SEAM_DEPTH + shape.z;
    let d = s - h * 0.5;
    let t = clamp(abs(d) / (2.0 * SHEET_PX), 0.0, 1.0);
    let height = -drop * (1.0 - t * t * (3.0 - 2.0 * t));
    let wall = drop * 6.0 * t * (1.0 - t) / (2.0 * SHEET_PX) * sign(d);
    let seamResolved = paintResolved(4.0 * SHEET_PX, fp);
    slope.y = mix(slope.y, wall * seamResolved, paintBox(abs(d), -1.0, 2.0 * SHEET_PX, fp) * seamResolved);
    roughen += (1.0 - seamResolved) * paintBox(d, -2.0 * SHEET_PX, 2.0 * SHEET_PX, fp) * 1.2 * drop * drop / (4.0 * SHEET_PX * SHEET_PX);
    let pointCavity = max(0.4, 1.0 - max(0.0, -0.16 * drop - height) / (3.0 * SHEET_PX));
    cavity = min(cavity, mix(1.0 - 0.6 * paintBox(d, -1.2 * SHEET_PX, 1.2 * SHEET_PX, fp), pointCavity, seamResolved));
  }
  // Rivets along the centre, bare metal, the paint's light on their crest; the contact shadow
  // round each rim that the sheet's cavity gave it (deepest at the rim, gone 3 sheet px inside and 8 out).
  if (rivets.z > 0.5) {
    let off = vec2f(i.uv.x - (floor(i.uv.x / rivets.x) + 0.5) * rivets.x, s - h * 0.5);
    let rivet = paintRivet(off, rivets.y, fp);
    let resolved = paintResolved(2.0 * rivets.y, fp);
    let cover = mix(PAINT_PI * rivets.y * rivets.y / (rivets.x * h), rivet.disc, resolved);
    albedo = mix(albedo, mix(paintTones(r, RS_TONES, count, 0.85), lipColour, rivet.crest * resolved), cover);
    roughness = mix(roughness, 0.38, cover);
    metalness = mix(metalness, 0.85, cover);
    slope = mix(slope, rivet.slope * resolved, rivet.disc);
    roughen += (1.0 - resolved) * cover * 0.2;
    // The head bridges the seam (stampRivet sits it on the highest point under its rim).
    cavity = mix(cavity, 1.0, rivet.disc * resolved);
    let rim = (length(off) - rivets.y) / (select(2.5, 4.0, length(off) > rivets.y) * SHEET_PX);
    let ringResolved = paintResolved(8.0 * SHEET_PX, fp);
    let ringMean = 0.53 * 2.0 * PAINT_PI * rivets.y * 5.75 * SHEET_PX / (rivets.x * h);
    cavity *= 1.0 - mix(ringMean, 0.53 * exp(-rim * rim), ringResolved);
  }
  let stripResolved = paintResolved(h, fp);
  albedo = mix(recipeCoarse(r, 0.5), albedo, stripResolved);
  // v runs down the band: its slope along the bitangent, whichever way the band's UVs turn it (toward the top where
  // the bitangent climbs).
  let towardTop = select(1.0, sign(i.bitangent.y), abs(i.bitangent.y) > 0.1);
  let painted = PaintOut(albedo, 0.5, vec3f(0.0), clamp(roughness, 0.02, 1.0), metalness, finish.z, mix(1.0, max(cavity, 0.4), stripResolved), 1u, 0.0);
  return PaintLayer(painted, vec2f(slope.x, -towardTop * slope.y) * stripResolved, vec3f(0.0), roughen);
}

// ---- the hull plating and the foliage, hazard and lens kinds ---------------------------------------------------------

/** Hull plating's paint (a multiplier on the livery, by channel), its relief's rest-space gradient, the slope² it cannot show, its cavity. */
struct PaintPlating { colour: vec3f, gradient: vec3f, roughen: f32, cavity: f32 }
/**
 * The hull's riveted plates (recipes.ts HullPlates) at the detail coordinates × the tile, in metres: running-bond
 * plates each a shade and lean of their own, the seams a darker line between lit crests down rounded shoulders, a row of
 * domed rivet heads beside each plate's −u and −v seams.
 */
fn paintPlates(r: Recipe, i: PaintIn) -> PaintPlating {
  let fp = i.footprint;
  let grid = recipeSlot(r, RS_PLATE_GRID);
  let origin = recipeSlot(r, RS_PLATE_ORIGIN);
  let rivets = recipeSlot(r, RS_PLATE_RIVETS);
  let look = recipeSlot(r, RS_PLATE_SHADE);
  let light = recipeSlot(r, RS_PLATE_LIGHT);
  let form = recipeSlot(r, RS_PLATE_FORM);
  let means = recipeSlot(r, RS_PLATE_MEANS);
  let q = i.detail * grid.w;
  let row = floor((q.y - origin.y) / grid.y);
  let lv = q.y - origin.y - row * grid.y;
  let offset = origin.x + (row - 2.0 * floor(row * 0.5)) * grid.z;
  let column = floor((q.x - offset) / grid.x);
  let lu = q.x - offset - column * grid.x;
  let plate = paintWrap(vec3i(i32(column), i32(row), 13), vec3i(paintCells(i.period.x, grid.x), paintCells(i.period.y, grid.y), 0));
  let platesResolved = paintResolved(min(grid.x, grid.y), fp);
  let shift = look.x * (2.0 * paintHash(plate) - 1.0) * platesResolved;
  let lean = look.y * (2.0 * paintHash(plate + vec3i(0, 0, 1)) - 1.0) * platesResolved;
  // The seams: a painted line, lit crests beyond the walls, a groove down the walls and the plates' rounded shoulders.
  let half = origin.z;
  let wall = origin.w;
  let du = min(lu, grid.x - lu);
  let dv = min(lv, grid.y - lv);
  let seamResolved = paintResolved(2.0 * half, fp) * platesResolved;
  let line = mix(means.x, 1.0 - (1.0 - paintBox(du, -half, half, fp)) * (1.0 - paintBox(dv, -half, half, fp)), seamResolved);
  let crestFrom = half + wall * 0.5;
  let lip = mix(means.y, max(paintBox(du, crestFrom, crestFrom + light.y, fp), paintBox(dv, crestFrom, crestFrom + light.y, fp)) * (1.0 - line), seamResolved);
  let face = (1.0 + shift) * (1.0 + light.x * lip);
  var colour = face * (vec3f(1.0) + lean * PAINT_LEAN) * (1.0 - line) + look.z * line;
  let wallU = clamp((du - half + wall * 0.5) / wall, 0.0, 1.0);
  let wallV = clamp((dv - half + wall * 0.5) / wall, 0.0, 1.0);
  let groove = max(1.0 - wallU * wallU * (3.0 - 2.0 * wallU), 1.0 - wallV * wallV * (3.0 - 2.0 * wallV));
  let su = paintShoulder((du - crestFrom) / form.z);
  let sv = paintShoulder((dv - crestFrom) / form.z);
  let toward = vec2f(select(-1.0, 1.0, lu < grid.x * 0.5), select(-1.0, 1.0, lv < grid.y * 0.5));
  // Each axis's height gradient away from its seam: up the groove's wall, then the plate's shoulder.
  let slope = vec2f(
    form.x * 6.0 * wallU * (1.0 - wallU) / wall + form.y * su.y * sv.x * (1.0 - groove) / form.z,
    form.x * 6.0 * wallV * (1.0 - wallV) / wall + form.y * sv.y * su.x * (1.0 - groove) / form.z) * toward;
  let formResolved = paintResolved(2.0 * half + wall, fp) * platesResolved;
  var gradient = (slope.x * i.detailTangent + slope.y * i.detailBitangent) * formResolved;
  var roughen = (1.0 - formResolved) * dot(slope, slope);
  let cavity = 1.0 - 0.4 * mix(means.x, groove, seamResolved);
  // The rivets: a row along the plate's −v seam, a column up its −u seam from the shared corner.
  let radius = rivets.y;
  let pitch = vec2f((grid.x - 2.0 * rivets.x) / rivets.z, (grid.y - 2.0 * rivets.x) / rivets.w);
  let alongRow = vec2f(rivets.x + clamp(round((lu - rivets.x) / pitch.x), 0.0, rivets.z) * pitch.x, rivets.x);
  let upColumn = vec2f(rivets.x, rivets.x + clamp(round((lv - rivets.x) / pitch.y), 1.0, rivets.w) * pitch.y);
  let toRow = vec2f(lu, lv) - alongRow;
  let toColumn = vec2f(lu, lv) - upColumn;
  let off = select(toColumn, toRow, dot(toRow, toRow) < dot(toColumn, toColumn));
  let d = length(off);
  let rivetResolved = paintResolved(2.0 * radius, fp) * platesResolved;
  let disc = paintBox(d, -radius, radius, fp);
  let head = disc * (light.z + light.w * (1.0 - smoothstep(0.3 * radius, 0.8 * radius, d)));
  colour *= 1.0 + mix(means.z * (light.z + 0.4 * light.w), head, rivetResolved);
  // A filleted dome: its height falls off as fillet(1 − d / radius).
  let x = clamp(1.0 - d / radius, 0.0, 1.0);
  let dome = form.w * 6.0 * x * (1.0 - x) / radius * disc;
  let dir = select(vec2f(0.0), off / max(d, 1e-6), d > 1e-6);
  gradient -= (dir.x * i.detailTangent + dir.y * i.detailBitangent) * dome * rivetResolved;
  roughen += (1.0 - rivetResolved) * means.z * dome * dome;
  return PaintPlating(colour, gradient, roughen, cavity);
}

/** A foliage key's colour (linear) at height t: its banded tones, leaning olive or teal on the keys' cycle. */
fn paintFoliageKey(r: Recipe, key: f32, t: f32) -> vec3f {
  let look = recipeSlot(r, RS_FOLIAGE);
  let phase = 2.0 * PAINT_PI * key / look.x;
  let lean = look.y * sin(phase);
  let toward = paintLinear(select(recipeSlot(r, RS_FOLIAGE_TEAL).rgb, recipeSlot(r, RS_FOLIAGE_OLIVE).rgb, lean > 0.0));
  let tone = paintTones(r, RS_TONES, u32(recipeSlot(r, RS_HEADER).y), posterise(t + look.z * cos(phase + 1.0), look.w, recipeSlot(r, RS_FOLIAGE_SPAN).z));
  return mix(tone, toward, abs(lean));
}
/** \`foliage\`: u a key round the canopies (cyclic), v the height: the keys' banded ramps, blended between their centres. */
fn paintFoliage(r: Recipe, i: PaintIn) -> PaintLayer {
  let finish = recipeSlot(r, RS_FINISH);
  let span = recipeSlot(r, RS_FOLIAGE_SPAN);
  let u = fract(i.uv.x) * recipeSlot(r, RS_FOLIAGE).x - 0.5;
  let left = floor(u);
  let t = mix(span.x, span.y, clamp(i.uv.y, 0.0, 1.0));
  let albedo = mix(paintFoliageKey(r, left, t), paintFoliageKey(r, left + 1.0, t), u - left);
  return PaintLayer(PaintOut(albedo, 0.5, vec3f(0.0), finish.x, finish.y, finish.z, 1.0, 1u, 0.0), vec2f(0.0), vec3f(0.0), 0.0);
}

/** The light stripes' share of [0, x] stripes, the hatch's light and dark alternating a stripe each. */
fn paintHatch(x: f32) -> f32 {
  let pair = floor(x * 0.5);
  return pair + clamp(x - 2.0 * pair, 0.0, 1.0);
}
/** \`hazard\`: u metres along x + y + z, light and dark stripes a half period each, box-filtered over the pixel. */
fn paintHazard(r: Recipe, i: PaintIn) -> PaintLayer {
  let finish = recipeSlot(r, RS_FINISH);
  let stripe = recipeSlot(r, RS_HAZARD).x * 0.5;
  // A pixel along u: the footprint times u's slope on the surface (1, 1, 1 less its share along the normal).
  let slope = length(vec3f(1.0) - i.normal * dot(i.normal, vec3f(1.0)));
  let w = max(i.footprint * slope, 1e-6) / stripe;
  let x = i.uv.x / stripe;
  let light = (paintHatch(x + w * 0.5) - paintHatch(x - w * 0.5)) / w;
  let albedo = mix(recipeSlot(r, RS_HAZARD_DARK).rgb, recipeSlot(r, RS_HAZARD_LIGHT).rgb, light);
  return PaintLayer(PaintOut(albedo, 0.5, vec3f(0.0), finish.x, finish.y, finish.z, 1.0, 1u, 0.0), vec2f(0.0), vec3f(0.0), 0.0);
}

/**
 * \`lens\`: disc coordinates (|uv| = 1 at the glass's rim) in lens units: the ground, the bezel ring with its crest light
 * and seat line, the glass glowing toward its core in the paint's \`ramp\`; the bezel rounding up and stepping down to the
 * seat, the glass's dome, as relief along the uv frame. Edges are filtered over the pixel in lens units (the footprint
 * over the metres a unit of u spans).
 */
fn paintLens(r: Recipe, i: PaintIn, ramp: array<vec3f, 3>) -> PaintLayer {
  let shape = recipeSlot(r, RS_LENS_SHAPE);
  let bands = recipeSlot(r, RS_LENS_BANDS);
  let ground = recipeSlot(r, RS_LENS_GROUND);
  let bezel = recipeSlot(r, RS_LENS_BEZEL);
  let crest = recipeSlot(r, RS_LENS_CREST);
  let seat = recipeSlot(r, RS_LENS_SEAT);
  let iris = recipeSlot(r, RS_LENS_GLASS);
  let glow = recipeSlot(r, RS_LENS_GLOW);
  let unit = max(i.span.x, 1e-6);
  let fp = i.footprint / unit;
  let d = length(i.uv);
  let ring = paintBox(d, -1e3, shape.x, fp);
  let glass = paintBox(d, -1e3, 1.0, fp);
  let seatLine = paintBox(d - 1.0, 0.0, bands.w, fp);
  let metal = mix(mix(bezel.rgb, paintLinear(crest.rgb), crest.w * paintBox(shape.x - d, bands.y, bands.y + bands.z, fp)), paintLinear(seat.rgb), seatLine);
  let ringed = exp(-pow((d - iris.x) / iris.y, 2.0));
  let lit = posterise(1.02 - 0.75 * pow(d, 1.4) - iris.z * ringed, glow.x, glow.y);
  let albedo = mix(mix(ground.rgb, metal, ring), paintRamp(ramp, lit), glass);
  let roughness = mix(mix(ground.w, bezel.w, ring), iris.w, glass);
  let metalness = mix(seat.w * ring, 0.0, glass);
  // The bezel rounds up over \`round\` from its rim and steps down at its lip to the seat; the dome rises from the seat.
  let outer = paintShoulder((shape.x - d) / shape.y);
  let inner = paintShoulder((d - 1.0 + glow.z) / glow.w);
  let rim = shape.z * (inner.x * -outer.y / shape.y + outer.x * inner.y / glow.w);
  let x = min(d, 0.97);
  let dome = -shape.w * x / sqrt(1.0 - x * x);
  let slope = rim * ring * (1.0 - glass) + dome * glass;
  let resolved = paintResolved(shape.y * unit, i.footprint);
  let dir = select(vec2f(0.0), i.uv / max(d, 1e-6), d > 1e-6);
  let gradient = (dir.x * i.tangent + dir.y * i.bitangent) * slope * resolved;
  let cavity = 1.0 - 0.4 * seatLine * ring;
  let painted = PaintOut(albedo, 0.5, vec3f(0.0), roughness, metalness, recipeSlot(r, RS_FINISH).z, cavity, 1u, 0.0);
  return PaintLayer(painted, vec2f(0.0), gradient, (1.0 - resolved) * slope * slope * ring);
}

/**
 * Broken rock in space at \`p\` m on a face whose normal is \`n\`: the space cut into chunks about \`field.x\` m across
 * (pressed thin along each axis by \`squeeze\`), each the ground nearest one point scattered a cell apart, so two
 * chunks meet on a flat plane and a face shows straight fractures. The planes bend by up to \`field.y\` m. \`value\` is
 * the chunk's own step of \`field.z\`, 0 … 1 (0.5 where a chunk is under a few pixels of \`near\` m); \`edge\` how far
 * along the face its nearest plane lies (m; positive in the lighter of the two chunks), filtered over \`footprint\`
 * m; \`open\` whether that plane shows as a crack, as \`field.w\` of them do; \`resolved\` how far the chunks show at all.
 */
struct PaintChunk { value: f32, edge: f32, open: f32, resolved: f32 }
fn paintChunks(p: vec3f, n: vec3f, squeeze: vec3f, field: vec4f, footprint: f32, near: f32) -> PaintChunk {
  let resolved = paintResolved(field.x / max(squeeze.x, max(squeeze.y, squeeze.z)), near);
  if (resolved <= 0.0) { return PaintChunk(0.5, 1e3, 0.0, 0.0); }
  let scale = squeeze / field.x;
  let q0 = p * scale;
  let q = q0 + paintNoisedP(q0 * 0.5 + vec3f(17.1, 3.3, 9.7), vec3i(0)).yzw * (field.y / field.x);
  // The eight cells round the nearest lattice corner: each one's point keeps off its cell's walls, so the nearest two
  // points are among them.
  let corner = vec3i(floor(q + 0.5));
  var d1 = 1e9; var d2 = 1e9;
  var s1 = vec3f(0.0); var s2 = vec3f(0.0);
  var c1 = vec3i(0); var c2 = vec3i(0);
  for (var k = 0; k < 8; k++) {
    let c = corner - vec3i(k & 1, (k >> 1) & 1, (k >> 2) & 1);
    let site = vec3f(c) + 0.5 + (vec3f(paintHash(c + vec3i(0, 0, 71)), paintHash(c + vec3i(53, 0, 0)), paintHash(c + vec3i(0, 37, 0))) - 0.5) * 0.6;
    let d = distance(q, site);
    if (d < d1) { d2 = d1; s2 = s1; c2 = c1; d1 = d; s1 = site; c1 = c; }
    else if (d < d2) { d2 = d; s2 = site; c2 = c; }
  }
  let levels = max(field.z, 2.0);
  let v1 = min(floor(paintHash(c1 + vec3i(11, 5, 3)) * levels), levels - 1.0) / (levels - 1.0);
  let v2 = min(floor(paintHash(c2 + vec3i(11, 5, 3)) * levels), levels - 1.0) / (levels - 1.0);
  // The plane the two chunks meet on, and how far along the face it lies.
  let across = s2 - s1;
  let apart = max(length(across), 1e-4);
  let g = across / apart * scale;
  let along = max(length(g - n * dot(n, g)), 1e-4);
  let e = (d2 * d2 - d1 * d1) / (2.0 * apart) / along;
  let value = mix(0.5 * (v1 + v2), v1, clamp(e / max(1.5 * footprint, 1e-5), 0.0, 1.0));
  let open = step(paintHash(c1 + c2 + vec3i(5, 23, 9)), field.w);
  return PaintChunk(mix(0.5, value, resolved), e * select(-1.0, 1.0, v1 >= v2), open, resolved);
}

/** A rock's masses at rest point \`p\`, 0 … 1: two sizes of soft noise, the smaller a third of their weight. */
fn paintRockMass(r: Recipe, p: vec3f) -> f32 {
  let lean = recipeSlot(r, RS_LEAN);
  return 0.65 * paintGridNoised(p, paintGrid(vec3f(1.0 / lean.y), vec3f(0.0)), vec3f(7.3, 1.9, 4.1)).x
    + 0.35 * paintGridNoised(p, paintGrid(vec3f(2.6 / lean.y), vec3f(0.0)), vec3f(21.7, 8.2, 3.3)).x;
}
/**
 * A rock's streaks at rest point \`p\`, −1 … 1, whatever the face's slope: three widths of them, long up and down, each
 * laid on its own turn of the compass and pushed aside by the masses (\`mass\`), so none shows the lattice it is drawn
 * on. A function of the point alone, so it runs on unbroken across any two faces that meet.
 */
fn paintRockStreak(r: Recipe, p: vec3f, mass: f32, near: f32) -> f32 {
  let none = vec3f(0.0);
  let streaks = recipeSlot(r, RS_ROCK_STREAKS);
  let down = vec3f(1.0 / streaks.x, 1.0 / streaks.y, 1.0 / streaks.x);
  let pushed = p + vec3f(mass - 0.5, 0.0, 0.5 - mass) * (1.6 * streaks.x);
  let wide = paintGridNoised(vec3f(0.8 * pushed.x - 0.6 * pushed.z, pushed.y, 0.6 * pushed.x + 0.8 * pushed.z), paintGrid(down * 0.27, none), vec3f(3.9, 41.2, 11.6)).x;
  let narrow = paintGridNoised(vec3f(0.28 * pushed.x + 0.96 * pushed.z, pushed.y, 0.28 * pushed.z - 0.96 * pushed.x), paintGrid(down, none), vec3f(13.1, 5.7, 29.3)).x;
  let fine = paintGridNoised(vec3f(0.92 * pushed.x + 0.39 * pushed.z, pushed.y, 0.92 * pushed.z - 0.39 * pushed.x), paintGrid(down * 3.1, none), vec3f(7.7, 2.4, 17.9)).x;
  return clamp(1.9 * ((wide - 0.5) * paintResolved(streaks.x / 0.27, near) + 0.8 * (narrow - 0.5) * paintResolved(streaks.x, near)
    + 0.45 * (fine - 0.5) * paintResolved(streaks.x / 3.1, near)), -1.0, 1.0);
}
/**
 * \`rock\`, painted in space at the point's rest metres. Soft masses of its tones, two sizes of them. Chunks taller
 * than wide, each a small step of its own, some of the planes between them a dark crack with a faint lit edge.
 * Streaks down every steep face. A fine grain. And dust: where the face is level enough to hold it or its vertices
 * say (\`edge\`), and down the lighter streaks, so a face half in dust shows it as slides between ribs of rock.
 * \`near\` is the metres a pixel spans the short way: a face seen aslant keeps its shapes as long as that resolves
 * them, while its lines are filtered over the long way.
 */
fn paintRock(r: Recipe, i: PaintIn, near: f32) -> PaintOut {
  let mass = paintRockMass(r, i.rest);
  return paintRockWith(r, i, near, mass, paintRockStreak(r, i.rest, mass, near));
}
/**
 * paintRock given its masses (\`mass\`) and streaks (\`streaked\`) at the point, for a caller that has them already: the
 * steep ground worked both out for its dust's edge and paintRock again, five noises of a pixel's dozen twice over.
 */
fn paintRockWith(r: Recipe, i: PaintIn, near: f32, mass: f32, streaked: f32) -> PaintOut {
  let fp = i.footprint;
  let none = vec3f(0.0);
  let finish = recipeSlot(r, RS_FINISH);
  let tone = recipeSlot(r, RS_TONE);
  let lean = recipeSlot(r, RS_LEAN);
  let streaks = recipeSlot(r, RS_ROCK_STREAKS);
  let lines = recipeSlot(r, RS_ROCK_LINES);
  let dusty = recipeSlot(r, RS_ROCK_DUST);
  let massed = clamp(3.2 * (mass - 0.5), -1.0, 1.0) * paintResolved(lean.y, near);
  // A level face has no way down for a streak to run.
  let streak = (1.0 - smoothstep(0.55, 0.9, abs(i.normal.y))) * streaked;
  let chunk = paintChunks(i.rest, i.normal, vec3f(lean.x, 1.0, lean.x), recipeSlot(r, RS_PATCHES), fp, near);
  var albedo = paintTones(r, RS_TONES, u32(recipeSlot(r, RS_HEADER).y), tone.x + tone.y * massed + tone.z * (2.0 * chunk.value - 1.0) + streaks.z * streak);
  let grain = paintGridNoised(i.rest, paintGrid(vec3f(1.0 / lean.z), none), vec3f(31.0, 17.0, 5.0)).x;
  albedo *= 1.0 + lean.w * (2.0 * grain - 1.0) * paintResolved(lean.z, near);
  // A crack and, on its lighter side, the lit edge.
  let crack = paintBox(chunk.edge, -0.5 * lines.x, 0.5 * lines.x, fp) * chunk.open * chunk.resolved;
  let lit = paintBox(chunk.edge, 0.5 * lines.x, 0.5 * lines.x + lines.y, fp) * chunk.open * chunk.resolved;
  albedo = mix(albedo, paintLinear(recipeSlot(r, RS_LIP).rgb), tone.w * lit);
  albedo = mix(albedo, paintLinear(recipeSlot(r, RS_GROOVE).rgb), lines.z * crack);
  let share = max(i.edge, smoothstep(dusty.x, dusty.y, i.normal.y));
  let dust = smoothstep(0.25, 0.75, share + dusty.z * streak);
  albedo = mix(albedo, paintTones(r, RS_ROCK_DUST_TONES, 3u, 0.5 + dusty.w * massed), dust);
  return PaintOut(albedo, 0.5, vec3f(0.0), finish.x, finish.y, finish.z, 1.0 - 0.4 * crack * (1.0 - dust), 1u, 0.0);
}

/**
 * A hull's plating tile (\`uv\` metres over its plates' tile, \`detail\` the same in tiles): the plates' paint as a
 * multiplier on the livery (halved) and the cavity in A; the bend's tilt along the detail frame and the slope² it
 * cannot show in B.
 */
fn paintRunPlating(r: Recipe, i: PaintIn) -> PaintBaked {
  let plating = paintPlates(r, i);
  let tilt = normalize(vec3f(-plating.gradient.xy, 1.0));
  return PaintBaked(vec4f(0.5 * plating.colour, plating.cavity), vec4f(tilt.xy * 0.5 + 0.5, min(plating.roughen, 1.0), 0.0));
}

/**
 * A field's or strip's tile texel at \`i\` (\`uv\` the tile's coordinates, \`rest\` them in metres on the plane z = 0, the
 * frame (u, v, out), \`footprint\` the texel's metres, \`period\` the tile's): its large and mid layers, then the brush's
 * strokes long along u (along the boards, up v), moving value and leaning warm or cool.
 */
fn paintBake(r: Recipe, i: PaintIn) -> PaintBaked {
  let kind = u32(recipeSlot(r, RS_HEADER).x);
  var layer: PaintLayer;
  if (kind == RECIPE_PANELS) { layer = paintPanels(r, i); }
  else if (kind == RECIPE_BOARDS) { layer = paintBoards(r, i); }
  else if (kind == RECIPE_GROUND) { layer = paintGround(r, i); }
  else { layer = paintStrip(r, i); }
  var o = layer.painted;
  let along = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), kind == RECIPE_BOARDS);
  // The recipe's share of the strokes (smooth enamel carries none): value, lean and impasto alike.
  let share = recipeSlot(r, RS_HEADER).w;
  var brush = PaintBrush(0.0, 0.0, vec3f(0.0), 0.0);
  if (share > 0.0) {
    brush = paintBrush(i.rest, vec3f(i.period, 0.0), along, i.footprint);
    brush = PaintBrush(brush.value * share, brush.lean * share, brush.gradient * share, brush.roughen * share * share);
  }
  // An owned colour takes the strokes as a share of its albedo, half their value: what a finish's strokes move its
  // colour by through its shade range (about half a ramp's span), so brushwork reads alike on both.
  if (o.owned != 0u) { o.albedo *= paintLean(brush.lean) * (1.0 + 0.5 * brush.value); }
  else { o.albedo *= paintLean(brush.lean); o.shade += brush.value; }
  // The frame is (u, v, out): the relief's slope along u and v.
  let slope = layer.slope + brush.gradient.xy + layer.gradient.xy;
  let roughness = min(1.0, o.roughness + PAINT_ROUGHEN * (layer.roughen + brush.roughen));
  let tilt = normalize(vec3f(-slope, 1.0));
  let paint = o.owned == 0u;
  return PaintBaked(vec4f(select(o.albedo, 0.5 * o.albedo, paint), o.cavity),
    vec4f(tilt.xy * 0.5 + 0.5, roughness, select(o.metalness, clamp(o.shade, 0.0, 1.0), paint)));
}

/**
 * The texel at \`pixel\` (its centre, in texels) of mip \`level\` of recipe \`r\`'s tile (recipes.ts tileLayout): its
 * coordinates on the tile, each level painted at its own texel's footprint. A run's tile is its hull plating.
 */
fn paintBakeTexel(r: Recipe, pixel: vec2f, level: f32) -> PaintBaked {
  let size = PAINT_TILE_SIZE / exp2(level);
  let s = pixel / size;
  let tile = recipeSlot(r, RS_TILE);
  let more = recipeSlot(r, RS_TILE_MORE);
  let face = vec3f(0.0, 0.0, 1.0);
  let u = vec3f(1.0, 0.0, 0.0);
  let v = vec3f(0.0, 1.0, 0.0);
  if (u32(recipeSlot(r, RS_HEADER).x) == RECIPE_RUN) {
    let uv = s * tile.w;
    return paintRunPlating(r, PaintIn(uv, vec3f(uv, 0.0), face, u, v, tile.w / size, vec3f(0.0), s, 0u, 0.0, u, v, vec2f(1.0), vec2f(tile.w)));
  }
  if (more.x > 0.0) {
    let uv = s * vec2f(tile.w, more.x);
    return paintBake(r, PaintIn(uv, vec3f(uv, 0.0), face, u, v, max(tile.w, more.x) / size, vec3f(0.0), vec2f(0.0), 0u, 0.0, u, v, vec2f(1.0),
      vec2f(tile.w, more.x)));
  }
  // A band: v across it, its padding repeating its edges; a strip's rest metres down it.
  let uv = vec2f(s.x * tile.w, clamp((s.y - tile.y) / tile.z, 0.0, 1.0));
  let down = select(0.0, uv.y * recipeSlot(r, RS_STRIP_SHAPE).w, u32(recipeSlot(r, RS_HEADER).x) == RECIPE_STRIP);
  return paintBake(r, PaintIn(uv, vec3f(uv.x, down, 0.0), face, u, v, tile.w / size, vec3f(0.0), vec2f(0.0), 0u, 0.0, u, v, vec2f(1.0), vec2f(tile.w, 0.0)));
}

/** The recipe's coarse albedo (linear) at value 0 … 1: its row's first four slots. */
fn recipeCoarse(r: Recipe, value: f32) -> vec3f {
  let x = clamp(value, 0.0, 1.0) * 3.0;
  let k = min(floor(x), 2.0);
  let a = select(select(recipeSlot(r, RS_COARSE).rgb, recipeSlot(r, RS_COARSE + 1u).rgb, k > 0.5), recipeSlot(r, RS_COARSE + 2u).rgb, k > 1.5);
  let b = select(select(recipeSlot(r, RS_COARSE + 1u).rgb, recipeSlot(r, RS_COARSE + 2u).rgb, k > 0.5), recipeSlot(r, RS_COARSE + 3u).rgb, k > 1.5);
  return mix(a, b, x - k);
}
/** The coarse paint at value 0 … 1 as a PaintOut, for colourOf where nothing finer is painted (GI). */
fn coarseOut(r: Recipe, value: f32) -> PaintOut {
  let owned = recipeSlot(r, RS_HEADER).z > 0.5;
  let finish = recipeSlot(r, RS_FINISH);
  // A finish's shade is its value; paint-coloured panels sit mid-range, wherever their (metre) UVs run.
  let shade = select(0.5, value, u32(recipeSlot(r, RS_HEADER).x) == RECIPE_RUN);
  return PaintOut(select(vec3f(1.0), recipeCoarse(r, value), owned), shade, vec3f(0.0), finish.x, finish.y, finish.z, 1.0, select(0u, 1u, owned), 0.0);
}
/** A finish-coloured recipe's colour/worn gain at shade t: linear between (lo, hi), or through its stops (paint-coloured panels and boards: their gain). */
fn recipeGain(r: Recipe, t: f32) -> f32 {
  let kind = u32(recipeSlot(r, RS_HEADER).x);
  if (kind == RECIPE_PANELS || kind == RECIPE_BOARDS) { let gain = recipeSlot(r, RS_FIELD_GAIN); return mix(gain.x, gain.y, clamp(t, 0.0, 1.0)); }
  let gain = recipeSlot(r, RS_GAIN);
  let count = u32(gain.z);
  if (count == 0u) { return mix(gain.x, gain.y, clamp(t, 0.0, 1.0)); }
  var previous = recipeSlot(r, RS_GAIN_STOPS).xy;
  if (t <= previous.x) { return previous.y; }
  for (var k = 1u; k < count; k++) {
    let pair = recipeSlot(r, RS_GAIN_STOPS + k / 2u);
    let stop = select(pair.xy, pair.zw, k % 2u == 1u);
    if (t <= stop.x) { return mix(previous.y, stop.y, (t - previous.x) / max(stop.x - previous.x, 1e-6)); }
    previous = stop;
  }
  return previous.y;
}
/** A PALETTE ramp (linear stops) at t: stops at 0, 0.55 and 1, interpolated in sRGB (build/station/kit.ts \`tone\`). */
fn paintRamp(ramp: array<vec3f, 3>, t: f32) -> vec3f {
  let x = clamp(t, 0.0, 1.0);
  let dark = paintSrgb(ramp[0]); let mid = paintSrgb(ramp[1]); let light = paintSrgb(ramp[2]);
  return paintLinear(select(mix(mid, light, (x - 0.55) / 0.45), mix(dark, mid, x / 0.55), x < 0.55));
}
/** The painted colour (linear): the recipe's own, or a finish's colour source at its shade over the paint's range, leaned by its hue. */
fn colourOf(r: Recipe, o: PaintOut, c: ColourIn) -> vec3f {
  if (o.owned != 0u) {
    if (c.tint == PAINT_TINT_ACCENT) { return paintLuminance(o.albedo) * 2.0 * c.accent; }
    return mix(o.albedo, PAINT_FLOOR_DUST, o.dust);
  }
  let t = clamp(mix(c.range.x, c.range.y, o.shade), 0.0, 1.0);
  var colour = vec3f(recipeGain(r, t));
  if (c.tint == PAINT_TINT_RAMP) { colour = paintRamp(c.ramp, t); }
  else if (c.tint == PAINT_TINT_COLOUR || c.tint == PAINT_TINT_WORN) { colour = c.color * recipeGain(r, t); }
  else if (c.tint == PAINT_TINT_SCHEME_PRIMARY) { colour = c.primary * mix(0.48, 0.8, t); }
  else if (c.tint == PAINT_TINT_SCHEME_SECONDARY) { colour = c.secondary * mix(0.48, 0.8, t); }
  else if (c.tint == PAINT_TINT_SCHEME_ACCENT) { colour = c.tertiary * mix(0.48, 0.8, t); }
  return mix(colour * o.albedo, PAINT_FLOOR_DUST, o.dust);
}
`;

export const paintModule = wgsl("paint", PAINT_WGSL);

/**
 * The paint as the renderer draws it, reading the tiles through the renderer's \`paintTileA\` and \`paintTileB\`
 * (tileTexelsWgsl): kept apart from PAINT_WGSL so the bake and the GI kernels, which read no tiles,
 * declare none.
 */
export const PAINT_SAMPLE_WGSL = /* wgsl */ `
/**
 * A point's change across a pixel (to the next pixel along x, and along y): of its coordinates \`uv\` and its detail
 * coordinates. The tiles are read at these gradients.
 */
struct PaintDelta { uvX: vec2f, uvY: vec2f, detailX: vec2f, detailY: vec2f }

/** A band's gradient (in shares of a layer) shortened so a sample never reads past PAINT_TILE.bandLevels mips down, into its padding. */
fn paintBandReach(d: vec2f) -> vec2f {
  return d * min(1.0, PAINT_BAND_REACH / max(length(d), 1e-12));
}

/** A tile's baked tilt (B's xy) as the relief's slope along its u and v. */
fn paintTilt(b: vec2f) -> vec2f {
  let n = b * 2.0 - 1.0;
  return -n / sqrt(max(1.0 - dot(n, n), 1e-4));
}

/**
 * \`run\` as the renderer paints it, flat colour: its value (UV v, 0 underside … 1 top) posterised into its steps, each
 * edge at least a pixel wide; the bevel crests; an owned painting's tones; a hull's plating from its tile at the detail
 * coordinates; a figure's wear.
 */
fn paintRunSampled(r: Recipe, i: PaintIn, d: PaintDelta) -> PaintOut {
  let finish = recipeSlot(r, RS_FINISH);
  let steps = recipeSlot(r, RS_STEPS);
  let v = clamp(i.uv.y, 0.0, 1.0);
  // A step's edge: its own share of a step, or the value a pixel spans (the footprint over the metres a unit of v spans).
  let q = v * (steps.x - 1.0);
  let k = floor(q);
  let soft = min(max(steps.y, 0.75 * (steps.x - 1.0) * i.footprint / max(i.span.y, 1e-6)), 0.5);
  var shade = select((k + smoothstep(0.5 - soft, 0.5 + soft, q - k)) / (steps.x - 1.0), v, steps.x < 1.5);
  var hue = vec3f(1.0);
  var roughness = finish.x;
  var metalness = finish.y;
  var coat = finish.z;
  var cavity = 1.0;
  var dust = 0.0;
  var gradient = vec3f(0.0);
  var roughen = 0.0;
  // Hull plating at the detail coordinates (a tile a unit): a multiplier on the livery, its form along the detail frame.
  let tile = recipeSlot(r, RS_TILE);
  if (tile.x >= 0.0) {
    let a = paintTileA(tile.x, i.detail, d.detailX, d.detailY);
    let b = paintTileB(tile.x, i.detail, d.detailX, d.detailY);
    hue = 2.0 * a.rgb;
    cavity = a.w;
    let slope = paintTilt(b.xy);
    gradient = slope.x * i.detailTangent + slope.y * i.detailBitangent;
    roughen = b.z;
  }
  // A bevel's crest catches a painted light in the paint's own ramp, a little smoother than the face. The vertices'
  // spare byte is signed about its neutral: a crest's share above it, a hollow's below (build/bake/hollow.ts).
  let edge = recipeSlot(r, RS_RUN_EDGE);
  let crest = max(i.edge, 0.0);
  let hollow = max(-i.edge, 0.0);
  shade += edge.x * crest;
  roughness = min(1.0, mix(roughness, edge.y, crest) + PAINT_ROUGHEN * roughen);
  // A figure's wear (RunRecipe wear), painted where it stands in its rest pose and offset by its own seed, so no two of
  // a herd wear alike. Each mark melts into its mean as it grows too small for its pixels, never into speckle.
  if (i.family == PAINT_FAMILY_FIGURE) {
    let wear = recipeSlot(r, RS_RUN_WEAR);
    let p = i.rest + i.seed;
    // Its hollows lose the light about them, and keep the dirt nothing wipes out of them.
    cavity *= 1.0 - PAINT_HOLLOW_SHADE * hollow;
    let grime = wear.y * hollow * sqrt(hollow);
    hue *= mix(vec3f(1.0), PAINT_GRIME, grime);
    roughness = mix(roughness, max(roughness, 0.8), grime);
    // Within a stride of the floor its crests are chipped to the dark under the paint, and lose their gloss there.
    // Scrapes were tried over its faces too (ragged patches, then thin streaks along its travel, of value noise): at any
    // size they read as blocky speckle on the enamel, never as work, so a face's wear is left to what is modelled.
    let low = wear.x * crest * (1.0 - smoothstep(0.25, 1.2, i.rest.y));
    if (low > 0.0) {
      let chip = low * mix(0.5, smoothstep(0.42, 0.5, paintNoise(p * ${f(1 / 0.03)})), paintResolved(0.03, i.footprint));
      hue *= mix(vec3f(1.0), PAINT_CHIP, chip);
      shade -= edge.x * chip;
      roughness = mix(roughness, max(roughness, 0.72), chip);
      coat *= 1.0 - chip;
    }
    // Its feet carry the floor's dust: a dusting at the sole and gone by the ankle, lying on what faces up and clinging
    // in drifts to what does not. Thicker, it repaints a boot: a brown boot read as a tan one.
    let foot = 1.0 - smoothstep(0.0, 0.25, i.rest.y);
    if (wear.z * foot > 0.0) {
      let cling = mix(0.9, mix(0.55, 1.25, paintNoise(p * ${f(1 / 0.08)} + 11.3)), paintResolved(0.08, i.footprint));
      dust = min(wear.z * foot * foot * mix(0.45, 1.0, 0.5 + 0.5 * i.normal.y) * cling, 0.42);
      roughness = mix(roughness, 0.92, dust);
      metalness *= 1.0 - dust;
      coat *= 1.0 - dust;
    }
  }
  // The bend is unprojected: the caller takes it off its interpolated shading normal (a flat face normal here would step
  // at every triangle of a curved part). An owned painting (chrome, brass, canopy): its tones at the shade, a share of
  // the way from its plain metal.
  let header = recipeSlot(r, RS_HEADER);
  if (header.z > 0.5) {
    let hint = recipeSlot(r, RS_RUN_HINT);
    let painted = mix(hint.rgb, paintTones(r, RS_RUN_TONES, u32(header.y), shade), hint.w) * hue;
    return PaintOut(painted, shade, -gradient, roughness, metalness, coat, cavity, 1u, dust);
  }
  return PaintOut(hue, shade, -gradient, roughness, metalness, coat, cavity, 0u, dust);
}

/**
 * The recipe painted at \`i\` from its tiles (or, for the few kinds with none, its own lines), \`d\` its change across a
 * pixel, \`ramp\` its paint's ramp (linear stops; a lens glows in it).
 */
fn paintSampled(r: Recipe, i: PaintIn, d: PaintDelta, ramp: array<vec3f, 3>) -> PaintOut {
  return paintSampledAs(u32(recipeSlot(r, RS_HEADER).x), r, i, d, ramp);
}
/**
 * A field's, a strip's or a ground's tile painted at \`i\`, \`d\` its change across a pixel: the field's metres over its
 * period (the ground's shifted by the instance's seed) or the strip's band; its flat colour while its tile is not there
 * (still streaming, or a GPU that cannot read it).
 */
fn paintTiled(kind: u32, r: Recipe, i: PaintIn, d: PaintDelta) -> PaintOut {
  let tile = recipeSlot(r, RS_TILE);
  if (tile.x < 0.0) { return coarseOut(r, 0.5); }
  let more = recipeSlot(r, RS_TILE_MORE);
  let finish = recipeSlot(r, RS_FINISH);
  var st: vec2f;
  var dx: vec2f;
  var dy: vec2f;
  if (more.x > 0.0) {
    let period = vec2f(tile.w, more.x);
    st = (i.uv + select(vec2f(0.0), i.seed.xy, kind == RECIPE_GROUND)) / period;
    dx = d.uvX / period;
    dy = d.uvY / period;
  } else {
    let scale = vec2f(1.0 / tile.w, tile.z);
    st = vec2f(i.uv.x / tile.w, tile.y + clamp(i.uv.y, 0.0, 1.0) * tile.z);
    dx = paintBandReach(d.uvX * scale);
    dy = paintBandReach(d.uvY * scale);
  }
  var a = paintTileA(tile.x, st, dx, dy);
  var b = paintTileB(tile.x, st, dx, dy);
  if (kind == RECIPE_GROUND) {
    // Ground is laid twice, the second turned and shifted, and worn from one into the other in patches a few strides
    // across that never repeat: each patch is the tile as it was painted, and no line of its repeat runs off toward
    // the horizon.
    let turn = mat2x2f(vec2f(0.6, 0.8), vec2f(-0.8, 0.6));
    let st2 = turn * st + vec2f(0.37, 0.61);
    let dx2 = turn * dx;
    let dy2 = turn * dy;
    let a2 = paintTileA(tile.x, st2, dx2, dy2);
    var b2 = paintTileB(tile.x, st2, dx2, dy2);
    b2 = vec4f((transpose(turn) * (b2.xy * 2.0 - 1.0)) * 0.5 + 0.5, b2.zw);
    let at = vec3f(i.uv / PAINT_GROUND_PATCH, 0.0);
    let which = 0.6 * paintNoisedP(at + vec3f(3.7, 9.1, 0.0), vec3i(0)).x + 0.4 * paintNoisedP(at * 2.3 + vec3f(21.3, 5.9, 0.0), vec3i(0)).x;
    let second = smoothstep(0.44, 0.56, which);
    a = mix(a, a2, second);
    b = mix(b, b2, second);
  }
  // The bend: the baked normal's tilt along u and v; a strip's v runs down its band, so its slope there turns toward
  // its top wherever the bitangent climbs.
  var slope = paintTilt(b.xy);
  if (kind == RECIPE_STRIP) { slope.y *= select(1.0, sign(i.bitangent.y), abs(i.bitangent.y) > 0.1); }
  let bend = -(slope.x * i.tangent + slope.y * i.bitangent);
  // A board's coat stays out of its joints, where its cavity falls.
  let coat = select(finish.z, finish.z * clamp((a.w - 0.4) / 0.6, 0.0, 1.0), kind == RECIPE_BOARDS);
  if (recipeSlot(r, RS_HEADER).z > 0.5) { return PaintOut(a.rgb, 0.5, bend, b.z, b.w, coat, a.w, 1u, 0.0); }
  // Paint-coloured: the plating's ratio to its base carries the paint's colour (colourOf), at its own shade.
  return PaintOut(2.0 * a.rgb, b.w, bend, b.z, finish.y, coat, a.w, 0u, 0.0);
}

/**
 * A change \`dv\` in a field's coordinates as the change in metres east and south: a steep face's field runs along its
 * level (\`tangent\`) and straight up, so a step up it is a step into the slope too.
 */
fn paintLevelDelta(i: PaintIn, dv: vec2f) -> vec2f {
  if (abs(i.bitangent.y) < 0.5) { return dv; }
  let s = cross(i.normal, i.tangent);
  let up = select(s.y, select(-0.05, 0.05, s.y >= 0.0), abs(s.y) < 0.05);
  return dv.x * i.tangent.xz + (dv.y / up) * s.xz;
}
/**
 * Steep ground (RockRecipe \`ground\`): \`ground\`'s own paint laid on the level, over \`rock\` painted in space, as
 * much of it showing as its vertices' rockness leaves (SCARP_SHARE), moved by the rock's streaks and whole or none
 * a little way either side of half. Every input is the point's own or a vertex's, never a triangle's, so the ground's
 * part and the face's paint alike where they meet, and one runs into the other with no line between them.
 */
fn paintScarp(rock: Recipe, ground: Recipe, i: PaintIn, d: PaintDelta) -> PaintOut {
  // The metres a pixel spans, the same whichever part draws the point.
  let near = i.footprint;
  let share = mix(PAINT_SCARP_GROUND, PAINT_SCARP_ROCK, clamp(i.edge, 0.0, 1.0));
  let mass = paintRockMass(rock, i.rest);
  let streak = paintRockStreak(rock, i.rest, mass, near);
  // The edge between dust and rock softens as the pixel grows: kept as sharp far off, where a wall seen along its
  // length packs its streaks a pixel or two apart, it flickered under the frame's jitter and resolved as a comb of thin
  // upright stripes down the wall (WebGPU's temporal resolve; WebGL2 has none).
  let soft = 0.25 + near;
  let laid = smoothstep(0.5 - soft, 0.5 + soft, share + recipeSlot(rock, RS_ROCK_DUST).z * streak);
  var level = i;
  level.uv = i.rest.xz;
  level.tangent = vec3f(1.0, 0.0, 0.0);
  level.bitangent = vec3f(0.0, 0.0, 1.0);
  // Laid on the level, the ground's pebbles stretch down a steep face into thin lines, and far along a wall they
  // packed into upright stripes a pixel apart that the frame's jitter combed (WebGPU): its detail dies out with the
  // rockness into its own mean, so a face's dust is the floor's tone alone.
  let rocky = clamp(i.edge, 0.0, 1.0);
  var bare = i;
  bare.edge = 0.0;
  // A pixel wholly rock paints no ground, and a pixel wholly dust no rock: the trench's walls, a screen of them, cost a
  // third again of the frame's material pass while both were painted at every pixel.
  if (laid <= 0.0) { return paintRockWith(rock, bare, near, mass, streak); }
  let fine = smoothstep(0.3, 0.8, rocky);
  var g = coarseOut(ground, 0.5);
  if (fine < 1.0) {
    let tiled = paintTiled(RECIPE_GROUND, ground, level, PaintDelta((1.0 + 3.0 * rocky) * paintLevelDelta(i, d.uvX), (1.0 + 3.0 * rocky) * paintLevelDelta(i, d.uvY), d.detailX, d.detailY));
    g = paintMix(tiled, g, fine);
  }
  if (laid >= 1.0) { return g; }
  return paintMix(paintRockWith(rock, bare, near, mass, streak), g, laid);
}
/** Two paintings \`t\` of the way from \`a\` to \`b\`, both owned. */
fn paintMix(a: PaintOut, b: PaintOut, t: f32) -> PaintOut {
  return PaintOut(mix(a.albedo, b.albedo, t), mix(a.shade, b.shade, t), mix(a.bend, b.bend, t), mix(a.roughness, b.roughness, t),
    mix(a.metalness, b.metalness, t), mix(a.coat, b.coat, t), mix(a.cavity, b.cavity, t), 1u, 0.0);
}

/**
 * paintSampled for a recipe of kind \`kind\` (RECIPE_KINDS): a caller that knows the kind when it builds its shader
 * passes a constant, so its compiler keeps that kind's lines alone.
 */
fn paintSampledAs(kind: u32, r: Recipe, i: PaintIn, d: PaintDelta, ramp: array<vec3f, 3>) -> PaintOut {
  if (kind == RECIPE_RUN) { return paintRunSampled(r, i, d); }
  if (kind == RECIPE_FOLIAGE) { return paintFoliage(r, i).painted; }
  if (kind == RECIPE_HAZARD) { return paintHazard(r, i).painted; }
  if (kind == RECIPE_ROCK) {
    let ground = recipeSlot(r, RS_ROCK_STREAKS).w;
    if (ground > 0.5) { return paintScarp(r, loadRecipe(u32(ground) - 1u), i, d); }
    return paintRock(r, i, min(length(d.uvX), length(d.uvY)));
  }
  if (kind == RECIPE_LENS) {
    let lens = paintLens(r, i, ramp);
    var o = lens.painted;
    o.bend = -lens.gradient;
    o.roughness = min(1.0, o.roughness + PAINT_ROUGHEN * lens.roughen);
    return o;
  }
  // Ground that turns to rock, where its vertices say it does.
  if (kind == RECIPE_GROUND && i.edge > 0.0) {
    let rock = recipeSlot(r, RS_GROUND_SOIL).y;
    if (rock > 0.5) { return paintScarp(loadRecipe(u32(rock) - 1u), r, i, d); }
  }
  return paintTiled(kind, r, i, d);
}
`;

export const paintSampleModule = wgsl("paint sampled", PAINT_SAMPLE_WGSL, [paintModule]);

/** The recipe table (src/shared/recipes.ts encodeRecipes) as WGSL's \`paintRecipeTexel\`, from texture \`texture\`. */
export function recipeTexelWgsl(texture: string): string {
  return /* wgsl */ `
fn paintRecipeTexel(row: u32, slot: u32) -> vec4f { return textureLoad(${texture}, vec2u(slot, row), 0); }
`;
}

/**
 * The tiles' reads (PAINT_TILE's arrays) as WGSL's \`paintTileA\` and \`paintTileB\`: \`a\` and \`b\` texture_2d_arrays sampled
 * by \`sampler\` (repeating, trilinear, anisotropic) at layer \`layer\` with the coordinates' change across a pixel.
 */
export function tileTexelsWgsl(a: string, b: string, sampler: string): string {
  return /* wgsl */ `
fn paintTileA(layer: f32, st: vec2f, dx: vec2f, dy: vec2f) -> vec4f { return textureSampleGrad(${a}, ${sampler}, st, i32(layer), dx, dy); }
fn paintTileB(layer: f32, st: vec2f, dx: vec2f, dy: vec2f) -> vec4f { return textureSampleGrad(${b}, ${sampler}, st, i32(layer), dx, dy); }
`;
}

