// Decals (src/engine/pack-format.ts PackDecal): marks projected onto a root's surfaces in the material pass, over what
// its recipe or sheet painted: coded paint (stencils, route lines), painted images, and wear placed where its cause
// acts. Pure WGSL beside the paint (paint.ts), which the material pass marks with, reading the table decal-table.ts lays
// out.
import { DECAL_CELL, DECAL_EMPTY } from "../shared/decal-grid";
import { linearColor, PAINT_FAMILIES, PALETTE } from "../shared/look";
import { BRUSH } from "../shared/recipes";
import { DECAL_KINDS, DECAL_SLOTS, DECAL_TABLE_WIDTH, DECAL_VEC4S } from "./decal-table";
import { DECAL_ONTO, WEAR_CAUSES } from "./pack-format";
import { paintModule } from "./paint";
import { wgsl } from "./shader";

/** The edge's wobble: the finest resolved brush octave moves it by up to this, metres. */
const WOBBLE = 0.004;
/** Wear's breakup: value noise of this cell, metres. */
const BREAKUP = 0.06;
/**
 * Floor traffic's breakup: soles and wheels wander over a path a hand's width or two, so their polish varies softly
 * over this cell, metres, by ± `depth` about its mean. Fine or strong, it speckles a route and reads as dust.
 */
const TRAFFIC = { cell: 0.5, depth: 0.3 } as const;
/** A paint mark's relief stands up over its feather, or over this where it has none, metres. */
const RELIEF_BEVEL = 0.002;
/** Kicks' streaks: long along u, narrow across it, metres: a toe drags along a kick band, not up it. */
const STREAK = { along: 0.6, across: 0.04 } as const;
/**
 * Carts' two tracks: at ± `at` of the box's width from its middle, each `tread` of it wide at half strength, their
 * edges soft (a pallet's wheels wander), so they read as a lane rolled smooth, not a tyre's skid.
 */
const TRACKS = { at: 0.35, tread: 0.14 } as const;
/**
 * Paint worn at a mark's ends (PackDecal's paint `worn`): where feet step onto, off and turn on a route line they
 * thin it toward the end, in soft patches of `cell` metres varying by ± `depth`; where that wear passes `from` the
 * receiver starts to show through, by up to `thin` past `to`. The long edges stay crisp: feet walk along a line, they
 * do not scrub its sides.
 */
const WORN = { thin: 0.6, cell: 0.3, depth: 0.6, from: 0.2, to: 0.9 } as const;
/** Heat on metal: its temper colours, straw at the least heat through blue to purple at the most. */
const TEMPER = ["#C9A15A", "#3E5A8C", "#5A3E6E"] as const;
/** Heat on anything else: soot. */
const SOOT = "#3A2A22";
/** The pale line water leaves where it stood. */
const MINERAL = "#DCD6C8";
/** Where a mineral line lies inside a water mark's edge, metres. */
const MINERAL_LINE = 0.02;
/**
 * Soil spilled on a floor: crumbs where noise of `cell` metres passes `crumb` (about `share` of the floor, what they
 * blend to where a pixel can't resolve them), over a faint smear along u at `smear` strength, in the soil ramp's middle
 * `tone` (its darkest read as a stain); dry soil's `rough`ness.
 */
const SOIL = { cell: 0.035, crumb: 0.64, share: 0.2, smear: 0.15, tone: 1, rough: 0.92 } as const;
/**
 * How strongly each cause wears a surface at full amount and coverage: value (a gain on albedo), saturation lost or a
 * mix toward a colour, and roughness. Strong enough to read as wear at gameplay distance over the brushwork's own
 * value steps (at a third of these, A/B shots showed no mark at all), the breakup keeping it painterly, not a blotch.
 * Feet polish a floor and scuff what they kick; carts roll a floor smooth and scrape what they hit; hands burnish;
 * water darkens and smooths. Polish keeps a surface's hue and nearly all its saturation (it smooths
 * paint, it does not dust it): roughness is its signal, with a slight lift in value. Kicks, carts and hands abrade
 * (ABRADE): `abrade` is how far toward the exposed value.
 */
const WEAR = {
  polish: { value: 0.06, grey: 0.04, rough: -0.35 },
  kick: { abrade: 0.4, rough: 0.25 },
  rolled: { abrade: 0.1, rough: -0.2 },
  scrape: { abrade: 0.3, rough: 0.2 },
  hands: { abrade: 0.5, rough: 0.45 },
  soot: { mix: 0.55, rough: 0.15 },
  damp: { value: -0.45, rough: -0.4, mineral: 0.55 },
} as const;
/**
 * Abrasion wears toward what lies under a surface or is rubbed into it, so its direction follows the surface's value
 * (linear luminance): a dark surface (graphite kick, rubber, dark paint) shows `light`, the worn grey of scraped-through
 * paint and bright metal; a light one (deck, cream enamel) darkens toward the mark's own dark (graphite for kicks and
 * wheels, `handled` for the oil of hands), blending between `dark` and `bright`.
 */
const ABRADE = { dark: 0.05, bright: 0.18, light: "#A9A59C", handled: "#8E877C" } as const;

const f = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`);
const vec3 = (hex: string) => `vec3f(${linearColor(hex).map(f).join(", ")})`;
const upper = (name: string) => name.replace(/[A-Z]/g, c => `_${c}`).toUpperCase();
const family = (name: string) => (PAINT_FAMILIES as readonly string[]).indexOf(name);
/** The object families (DECAL_ONTO.object) the paint has: trim, foliage, actor, and the transition's flat. */
const OBJECTS = ["trim", "flat", "foliage", "actor"].filter(name => family(name) >= 0);
/** The brush octaves finest first: the edge wobbles at the first of them a pixel resolves. */
const wobbleOctaves = [...BRUSH.octaves].sort((a, b) => a.cell - b.cell).map(({ cell }, k) => /* wgsl */ `
  {
    let resolved = paintResolved(${f(cell)}, footprint);
    if (resolved > 0.0) { return ${f(WOBBLE)} * resolved * (2.0 * paintNoise(p / ${f(cell * 0.5)} + vec3f(${f(3.1 + k)}, ${f(11.7 + k)}, ${f(5.3 + k)})) - 1.0); }
  }`).join("");

export const DECAL_WGSL = /* wgsl */ `
${Object.entries(DECAL_SLOTS).map(([name, slot]) => `const DS_${upper(name)} = ${slot}u;`).join("\n")}
${DECAL_KINDS.map((kind, i) => `const DECAL_${kind.toUpperCase()} = ${i}u;`).join("\n")}
${WEAR_CAUSES.map((cause, i) => `const WEAR_${cause.toUpperCase()} = ${i}u;`).join("\n")}
const DECAL_FLOOR = ${DECAL_ONTO.floor}u;
const DECAL_WALL = ${DECAL_ONTO.wall}u;
const DECAL_OBJECT = ${DECAL_ONTO.object}u;

/**
 * A decal: its first texel in the table (decal-table.ts), read a slot at a time where it is used through
 * \`decalTexel(i)\`, which the renderer binds to its table (decalLoadersWgsl): ten vec4s held
 * whole and passed by value spill.
 */
struct Decal { at: u32 }
fn decalField(d: Decal, slot: u32) -> vec4f { return decalTexel(d.at + slot); }
fn loadDecal(row: u32) -> Decal { return Decal(row * ${DECAL_VEC4S}u); }
fn loadDecalHeader(row: u32) -> DecalHeader {
  let at = row * ${DECAL_VEC4S}u;
  return DecalHeader(decalTexel(at), decalTexel(at + 1u), decalTexel(at + 2u), decalTexel(at + 3u), decalTexel(at + 4u));
}
/** A space's header: its root's grid (origin x, z; cells along x, z), (first cell texel, first decal row, decals, framed), and the frame's rows to the root's space. */
struct DecalHeader { grid: vec4f, block: vec4f, frameX: vec4f, frameY: vec4f, frameZ: vec4f }
/** Where a point lies in a decal: its coverage (0 … 1), its place across the box's u and v (metres), and its distance outside the shape's edge (negative inside). */
struct DecalHit { coverage: f32, uv: vec2f, edge: f32 }
/** The surface a decal marks: its albedo (linear), finish, and the bend to add to its normal (the root's space). */
struct DecalSurface { albedo: vec3f, roughness: f32, metalness: f32, coat: f32, bend: vec3f }

/** The decals' receiver bit (DECAL_ONTO) of a paint family: floors, walls, objects; 0 for what no decal marks. */
fn decalReceiver(family: u32) -> u32 {
  if (family == ${family("tile")}u) { return DECAL_FLOOR; }
  if (family == ${family("field")}u) { return DECAL_WALL; }
  if (${OBJECTS.map(name => `family == ${family(name)}u`).join(" || ")}) { return DECAL_OBJECT; }
  return 0u;
}
/** A point of the mesh's space in its root's. */
fn decalRoot(h: DecalHeader, p: vec3f) -> vec3f {
  if (h.block.w < 0.5) { return p; }
  let q = vec4f(p, 1.0);
  return vec3f(dot(h.frameX, q), dot(h.frameY, q), dot(h.frameZ, q));
}
/** A direction of the root's space back in the mesh's (a frame is rigid: its transpose undoes it). */
fn decalToMesh(h: DecalHeader, d: vec3f) -> vec3f {
  if (h.block.w < 0.5) { return d; }
  return h.frameX.xyz * d.x + h.frameY.xyz * d.y + h.frameZ.xyz * d.z;
}
/** The grid texel of root point \`p\`'s cell, or −1 off the grid. */
fn decalCell(h: DecalHeader, p: vec3f) -> i32 {
  let c = vec2i(floor((p.xz - h.grid.xy) / ${f(DECAL_CELL)}));
  if (any(c < vec2i(0)) || any(c >= vec2i(h.grid.zw))) { return -1; }
  return i32(h.block.x) + c.y * i32(h.grid.z) + c.x;
}
/** Slot \`k\` of a cell's texel: a decal of the root, or ${DECAL_EMPTY} (the first empty slot ends the cell). */
fn decalSlot(cell: vec4u, k: u32) -> u32 {
  var words = cell;
  return (words[k / 2u] >> ((k % 2u) * 16u)) & 0xffffu;
}

/** The decal's shape's signed distance at \`q\` (metres across its u and v), negative inside. */
fn decalShape(d: Decal, q: vec2f) -> f32 {
  let shape = u32(decalField(d, DS_MARK).w);
  let a = decalField(d, DS_SHAPE);
  if (shape == 0u) { return length(q) - a.x; }
  if (shape == 1u) {
    let k = abs(q) - a.xy * 0.5 + a.z;
    return length(max(k, vec2f(0.0))) + min(max(k.x, k.y), 0.0) - a.z;
  }
  var nearest = 1e9;
  var inside = false;
  var j = shape - 1u;
  for (var i = 0u; i < shape; i++) {
    let pi = select(decalField(d, DS_SHAPE + i / 2u).xy, decalField(d, DS_SHAPE + i / 2u).zw, i % 2u == 1u);
    let pj = select(decalField(d, DS_SHAPE + j / 2u).xy, decalField(d, DS_SHAPE + j / 2u).zw, j % 2u == 1u);
    let e = pj - pi;
    let w = q - pi;
    let h = clamp(dot(w, e) / max(dot(e, e), 1e-12), 0.0, 1.0);
    nearest = min(nearest, length(w - e * h));
    if ((pi.y > q.y) != (pj.y > q.y) && q.x < pi.x + (q.y - pi.y) * e.x / e.y) { inside = !inside; }
    j = i;
  }
  return select(nearest, -nearest, inside);
}
/** The edge's wobble at \`p\`: the finest brush octave a pixel of \`footprint\` m resolves, ±${WOBBLE} m. */
fn decalWobble(p: vec3f, footprint: f32) -> f32 {
  ${wobbleOctaves}
  return 0.0;
}
/** Where root point \`rest\` lies in decal \`d\` at \`footprint\` m a pixel: its edge anti-aliased, wobbled, feathered inward. */
fn decalHit(d: Decal, rest: vec3f, footprint: f32) -> DecalHit {
  let u = decalField(d, DS_U).xyz;
  let v = decalField(d, DS_V).xyz;
  let q = rest - decalField(d, DS_CENTER).xyz;
  let local = vec3f(dot(q, u), dot(q, v), dot(q, cross(u, v)));
  if (any(abs(local) > vec3f(decalField(d, DS_U).w, decalField(d, DS_V).w, decalField(d, DS_CENTER).w))) { return DecalHit(0.0, local.xy, 1e9); }
  let fp = max(footprint, 1e-6);
  let edge = decalShape(d, local.xy) + decalWobble(rest, fp);
  let ramp = clamp((0.5 * fp - edge) / (max(decalField(d, DS_MARK).z, 0.0) + fp), 0.0, 1.0);
  return DecalHit(ramp * ramp * (3.0 - 2.0 * ramp), local.xy, edge);
}
/** Where root point \`p\` falls on an image decal's picture: 0 … 1 across its box, its top along +v. */
fn decalImageUv(d: Decal, p: vec3f) -> vec2f {
  let q = p - decalField(d, DS_CENTER).xyz;
  return vec2f(0.5 + 0.5 * dot(q, decalField(d, DS_U).xyz) / decalField(d, DS_U).w, 0.5 - 0.5 * dot(q, decalField(d, DS_V).xyz) / decalField(d, DS_V).w);
}
/**
 * Wear's breakup at \`p\`: value noise of \`cell\` m about a mean of 1 by ± \`depth\`, the mean where a pixel cannot
 * resolve it. Two samples on lattices turned off the axes (about y by ~37° and ~-53°) and averaged, so a near floor
 * shows soft irregular dabs, not the square cells of one axis-aligned lattice.
 */
fn decalBreakup(p: vec3f, footprint: f32, cell: f32, depth: f32) -> f32 {
  let a = vec3f(0.8 * p.x + 0.6 * p.z, p.y, 0.8 * p.z - 0.6 * p.x);
  let b = vec3f(0.6 * p.x - 0.8 * p.z, p.y, 0.6 * p.z + 0.8 * p.x);
  let n = 0.5 * (paintNoise(a / (cell * 0.5) + vec3f(7.3, 1.9, 4.1)) + paintNoise(b / (cell * 0.65) + vec3f(2.9, 8.3, 5.7)));
  return mix(1.0, 1.0 + depth * (2.0 * n - 1.0), paintResolved(cell, footprint));
}
/** Abrasion \`k\` of \`albedo\` toward the value it exposes (ABRADE): the worn light grey on a dark surface, \`toward\` on a light one. */
fn decalAbrade(albedo: vec3f, toward: vec3f, k: f32) -> vec3f {
  let bright = smoothstep(${f(ABRADE.dark)}, ${f(ABRADE.bright)}, paintLuminance(albedo));
  return mix(albedo, mix(${vec3(ABRADE.light)}, toward, bright), clamp(k, 0.0, 1.0));
}
/** Streaks along a decal's u about a mean of 1: kicks and scrapes dragged along a wall. */
fn decalStreaks(uv: vec2f, footprint: f32) -> f32 {
  let n = paintNoise(vec3f(uv.x / ${f(STREAK.along)}, uv.y / ${f(STREAK.across)}, 3.7));
  return mix(1.0, 0.4 + 1.2 * n, paintResolved(${f(STREAK.across * 2)}, footprint));
}

/**
 * Decal \`d\` marking surface \`s\` (a \`receiver\`: DECAL_ONTO's bit) where \`hit\` says it covers root point \`rest\`,
 * \`footprint\` m a pixel; \`image\` is an image decal's texel there (linear, straight alpha). Paint and images lay their
 * colour, roughness and no metal over the surface's and keep its coat, paint standing its relief proud at its edge and
 * thinned toward its worn ends; wear is its cause's, × amount × coverage, broken up.
 */
fn applyMark(d: Decal, hit: DecalHit, s: DecalSurface, receiver: u32, rest: vec3f, footprint: f32, image: vec4f) -> DecalSurface {
  var o = s;
  let kind = u32(decalField(d, DS_MARK).x);
  let fp = max(footprint, 1e-6);
  let colour = decalField(d, DS_COLOR);
  let finish = decalField(d, DS_FINISH);
  if (kind != DECAL_WEAR) {
    let isImage = kind == DECAL_IMAGE;
    var a = hit.coverage * colour.w * select(1.0, image.a, isImage);
    if (finish.w > 0.0) {
      // Worn ends: thinned within \`worn\` m of either end along u, most at the end, in soft patches.
      let end = decalField(d, DS_U).w - abs(hit.uv.x);
      let t = (1.0 - smoothstep(0.0, finish.w, end)) * decalBreakup(rest, fp, ${f(WORN.cell)}, ${f(WORN.depth)});
      a *= 1.0 - ${f(WORN.thin)} * smoothstep(${f(WORN.from)}, ${f(WORN.to)}, t);
    }
    o.albedo = mix(o.albedo, select(colour.rgb, image.rgb, isImage), a);
    o.roughness = mix(o.roughness, finish.x, a);
    o.metalness = mix(o.metalness, 0.0, a);
    if (finish.y != 0.0) {
      // Up over its bevel inside the edge: the slope along the edge's outward normal, faded with the bevel's width.
      let width = max(decalField(d, DS_MARK).z, ${f(RELIEF_BEVEL)});
      let e = max(fp * 0.5, 1e-4);
      let grad = vec2f(decalShape(d, hit.uv + vec2f(e, 0.0)) - decalShape(d, hit.uv - vec2f(e, 0.0)),
        decalShape(d, hit.uv + vec2f(0.0, e)) - decalShape(d, hit.uv - vec2f(0.0, e))) / (2.0 * e);
      let slope = finish.y / width * paintBox(-hit.edge, 0.0, width, fp) * colour.w;
      let resolved = paintResolved(width, fp);
      o.bend += (grad.x * decalField(d, DS_U).xyz + grad.y * decalField(d, DS_V).xyz) * slope * resolved;
      o.roughness += PAINT_ROUGHEN * (1.0 - resolved) * slope * slope;
    }
  } else {
    let cause = u32(finish.z);
    if (cause == WEAR_FEET) {
      if (receiver == DECAL_FLOOR) {
        // Polished by soles: smoother, a touch lighter, its hue and saturation kept, varying softly where feet wander.
        let k = clamp(colour.w * hit.coverage * decalBreakup(rest, fp, ${f(TRAFFIC.cell)}, ${f(TRAFFIC.depth)}), 0.0, 1.0);
        o.albedo = mix(o.albedo, vec3f(paintLuminance(o.albedo)), ${f(WEAR.polish.grey)} * k) * (1.0 + ${f(WEAR.polish.value)} * k);
        o.roughness += ${f(WEAR.polish.rough)} * k;
      } else {
        // Kicked: abraded (lighter on a dark kick band, toward graphite on a light wall), rougher, dragged along u.
        let k = clamp(colour.w * hit.coverage * decalBreakup(rest, fp, ${f(BREAKUP)}, 1.0), 0.0, 1.0) * decalStreaks(hit.uv, fp);
        o.albedo = decalAbrade(o.albedo, ${vec3(PALETTE.graphite[1])}, ${f(WEAR.kick.abrade)} * k);
        o.roughness += ${f(WEAR.kick.rough)} * k;
      }
    } else if (cause == WEAR_CARTS) {
      if ((u32(decalField(d, DS_MARK).y) & DECAL_FLOOR) != 0u) {
        // A lane: two soft wheel tracks along u either side of its middle, rolled smooth with a little grime.
        let width = 2.0 * decalField(d, DS_V).w;
        let tread = ${f(TRACKS.tread)} * width;
        let profile = 1.0 - smoothstep(0.0, tread, abs(abs(hit.uv.y) - ${f(TRACKS.at)} * width));
        let track = mix(${f(2 * TRACKS.tread)}, profile, paintResolved(tread, fp));
        let k = clamp(colour.w * hit.coverage * decalBreakup(rest, fp, ${f(TRAFFIC.cell)}, ${f(TRAFFIC.depth)}), 0.0, 1.0) * track;
        o.albedo = decalAbrade(o.albedo, ${vec3(PALETTE.graphite[1])}, ${f(WEAR.rolled.abrade)} * k);
        o.roughness += ${f(WEAR.rolled.rough)} * k;
      } else {
        // Scraped: a load's corner dragged along a wall, abraded and rougher.
        let k = clamp(colour.w * hit.coverage * decalBreakup(rest, fp, ${f(BREAKUP)}, 1.0), 0.0, 1.0) * decalStreaks(hit.uv, fp);
        o.albedo = decalAbrade(o.albedo, ${vec3(PALETTE.graphite[1])}, ${f(WEAR.scrape.abrade)} * k);
        o.roughness += ${f(WEAR.scrape.rough)} * k;
      }
    } else {
      let w = clamp(colour.w * hit.coverage * decalBreakup(rest, fp, ${f(BREAKUP)}, 1.0), 0.0, 1.0);
      if (cause == WEAR_HANDS) {
        // Handled: burnished bright on dark surfaces, the oil of hands greying light ones; glossier either way.
        o.albedo = decalAbrade(o.albedo, ${vec3(ABRADE.handled)}, ${f(WEAR.hands.abrade)} * w);
        o.roughness = mix(o.roughness, o.roughness * ${f(WEAR.hands.rough)}, w);
      } else if (cause == WEAR_HEAT) {
        if (o.metalness > 0.5) {
          // Temper colours by how hot it ran: straw, blue, purple.
          let t = clamp(w, 0.0, 1.0);
          let temper = select(mix(${vec3(TEMPER[1])}, ${vec3(TEMPER[2])}, t * 2.0 - 1.0), mix(${vec3(TEMPER[0])}, ${vec3(TEMPER[1])}, t * 2.0), t < 0.5);
          o.albedo = mix(o.albedo, temper, smoothstep(0.0, 0.2, t));
        } else {
          o.albedo = mix(o.albedo, ${vec3(SOOT)}, ${f(WEAR.soot.mix)} * w);
          o.roughness += ${f(WEAR.soot.rough)} * w;
        }
      } else if (cause == WEAR_WATER) {
        // Damp, and a pale mineral line where the water stood at its edge.
        o.albedo *= 1.0 + ${f(WEAR.damp.value)} * w;
        o.roughness += ${f(WEAR.damp.rough)} * w;
        let line = paintBox(-hit.edge, 0.0, ${f(MINERAL_LINE)}, fp) * paintResolved(${f(MINERAL_LINE)}, fp) * colour.w;
        o.albedo = mix(o.albedo, ${vec3(MINERAL)}, ${f(WEAR.damp.mineral)} * line);
      } else if (cause == WEAR_SOIL) {
        // Soil spilled on a floor: crumbs in clumps over a faint smear rubbed along the way it went, dry and rough; far
        // off, the crumbs blend to their share.
        let crumb = smoothstep(${f(SOIL.crumb)}, ${f(SOIL.crumb + 0.12)}, paintNoise(rest / ${f(SOIL.cell)} + vec3f(4.7, 2.3, 9.1)));
        let crumbs = mix(${f(SOIL.share)}, crumb, paintResolved(${f(SOIL.cell)}, fp));
        let k = clamp(w * max(crumbs, ${f(SOIL.smear)} * decalStreaks(hit.uv, fp)), 0.0, 1.0);
        o.albedo = mix(o.albedo, ${vec3(PALETTE.soil[SOIL.tone])}, k);
        o.roughness = mix(o.roughness, ${f(SOIL.rough)}, k);
        o.metalness = mix(o.metalness, 0.0, k);
      }
    }
  }
  o.roughness = clamp(o.roughness, 0.02, 1.0);
  return o;
}
`;

export const decalModule = wgsl("decal", DECAL_WGSL, [paintModule]);

/** The table's texels and grid cells in WGSL: from the decals' texture \`decals\` and the grids' \`grid\`. */
export function decalLoadersWgsl(decals: string, grid: string): string {
  const W = DECAL_TABLE_WIDTH;
  return /* wgsl */ `
fn decalTexel(i: u32) -> vec4f { return textureLoad(${decals}, vec2u(i % ${W}u, i / ${W}u), 0); }
fn loadDecalCell(index: u32) -> vec4u { return textureLoad(${grid}, vec2u(index % ${W}u, index / ${W}u), 0); }
`;
}

