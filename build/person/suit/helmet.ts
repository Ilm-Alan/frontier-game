// The suit's helmet.
//
// The brief. A work helmet of the cheap-lift years: a shell pressed from one sheet of steel and enamelled in the
// wearer's colour, 26 cm across and 33 cm from the jaw to the crown, a bullet with its crown rounded off; an eye mask
// 20 cm wide and 10 cm deep framed in cast brass lips, glazed with one bubble of tinted glass that bulges to the lips'
// faces; a peaked enamel crest from brow to nape; stepped brass ear discs; two brass sockets low on the back for the
// pack's breathing hoses (gear.ts); a breathing grille on each cheek; a work lamp on the right temple. The jaw comes
// down low round the slim neck (body.ts) and its seal ring (gear.ts), its edge rolled under to a dark liner and bolted
// every 20°. In play it reads as a smooth enamel bullet with one clean highlight sliding
// over it as it turns, dark glass that catches the comic glint from the front, and brass that reads round. The mask
// replaces the shell inside its outline: frame and glass share that outline, so there is no opaque head under the
// glass. Rigid on Head.
//
// Built first as a low-poly modeller builds one, 13 flat sides round and a facet across the face: in the sun every
// facet caught the sky on its own, and the shell read as a quilt of light and dark squares, bright seams between them,
// that flickered as the captain turned. Its rings are now its plan's 48 sides round, sampled every centimetre up a
// smooth profile through its stations, and shaded smooth; only its brass, crest and rim keep their edges.
import type { CrossSection, Vec2 } from "manifold-3d";
import { manifold } from "../../core/manifold";
import { add, cross, DEG, dot, Piece, rigid, ringAround, scale, smoothstep, sub, superellipse, surface, tube, unit, type Surface, type V3 } from "../kit";
import { HELMET } from "./paints";

/**
 * A shell's ring plan: a polygon half a unit wide at the sides, `front` and `back` deep, `square` its superellipse
 * (2 round), `sides` evenly round with a facet (`flat`) or a corner facing back. An odd count puts the other at the
 * front.
 */
interface Plan { front: number; back: number; square: number; sides: number; flat: boolean }
/** A ring of the shell: its height, its half-width `s` (the plan scaled), its centre `z` forward. */
interface Station { y: number; s: number; z?: number }
/** A glass window: its outline and centre in (angle, height), its frame's surface and height, the glass's depth, the inset to the glass. */
interface Window { outline: Vec2[]; centre: Vec2; rim: Surface; proud: number; glass: number; inset: Vec2 }

const HEADBONE = rigid("Head"), Z = -0.008, TAU = Math.PI * 2;
/** The brass and the crest keep their edges; the enamel shell and the glass shade smooth. */
const FACETED = 8, SMOOTH = 50, GLASS = 70;

/** Round enough that no side reads: 48 sides, each under 2 cm of the shell. */
const PLAN: Plan = { front: 1.05, back: 1.1, square: 2.2, sides: 48, flat: false };
/** The profile's stations, jaw to crown; the shell's rings are sampled up a smooth curve through them (`RINGS`). */
const STATIONS: readonly Station[] = [
  { y: 1.49, s: 0.1, z: 0.03 }, { y: 1.53, s: 0.111, z: 0.024 }, { y: 1.58, s: 0.121, z: 0.014 }, { y: 1.63, s: 0.127, z: 0.006 },
  { y: 1.69, s: 0.13 }, { y: 1.74, s: 0.127 }, { y: 1.78, s: 0.116 }, { y: 1.81, s: 0.097 }, { y: 1.832, s: 0.07 }, { y: 1.848, s: 0.038 },
  { y: 1.855, s: 0.016 },
];
/** How far apart the shell's rings stand up its profile, metres. */
const RING_STEP = 0.01;
/** The jaw: the shell's lower edge, (degrees round from the front, height) from the chin round to the nape, mirrored. */
const JAW: readonly Vec2[] = [[0, 1.515], [18, 1.517], [42, 1.528], [70, 1.548], [95, 1.562], [130, 1.556], [180, 1.54]];
/** The inside of the jaw: the body's liner in a deep shade, never black. */
const DEEP = surface("body_liner", "rubber", [0.04, 0.2]);
/** The eye mask: its outline round the face, its brass lips' height, its glass and the glass's inset from the lips. */
const EYES = mask(72, 1.612, 1.718, 0.018, HELMET.metal, 0.016, [0.93, 0.62]);
/**
 * How far the glass domes over its middle beyond its edge, metres: a little past the lips' faces, so the dome and not
 * the shell's wrap round the head turns its middle. Domed only to the lips (11 mm), the painted glint bent into a
 * chevron, like a > sign.
 */
const BULGE = 0.017;

/**
 * The shell's rings: a Catmull-Rom curve through its stations, sampled every RING_STEP along it. A ring that would fall
 * on a corner of the mask or the jaw moves a hair up, as a corner on a ring would weld a frame edge into the grid twice.
 */
const RINGS: readonly Station[] = (() => {
  const at = (i: number) => STATIONS[Math.max(0, Math.min(STATIONS.length - 1, i))]!;
  const corners = [...EYES.outline, ...jawLine()].map(([, y]) => y);
  const clear = (y: number) => { while (corners.some(c => Math.abs(c - y) < 1e-5)) y += 3e-5; return y; };
  const out: Station[] = [];
  for (let i = 0; i + 1 < STATIONS.length; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const steps = Math.max(1, Math.ceil(Math.hypot(p2.y - p1.y, p2.s - p1.s) / RING_STEP));
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const curve = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
      out.push({ y: clear(curve(p0.y, p1.y, p2.y, p3.y)), s: curve(p0.s, p1.s, p2.s, p3.s), z: curve(p0.z ?? 0, p1.z ?? 0, p2.z ?? 0, p3.z ?? 0) });
    }
  }
  const top = at(STATIONS.length - 1);
  out.push({ ...top, y: clear(top.y) });
  return out.filter((ring, k) => !k || ring.y > out[k - 1]!.y);
})();

const wrap = (a: number) => {
  while (a <= -Math.PI) a += TAU;
  while (a > Math.PI) a -= TAU;
  return a;
};
const sorted = (values: readonly number[]) => [...values].sort((a, b) => a - b).filter((v, k, all) => !k || v - all[k - 1]! > 1e-8);
const mixN = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * A plan's corners (the angles its grid samples it at), and a point and outward normal at any angle round its smooth
 * curve. Taken straight between corners, as the faceted shell was, the glass laid over it turned its normal in steps
 * at every corner, and the painted glint on it broke along them into a jagged blot.
 */
function polygonOf(plan: Plan): { corners: number[]; point(a: number): { p: Vec2; m: Vec2 } } {
  const n = plan.sides;
  const corners = sorted(Array.from({ length: n }, (_, k) => -Math.PI + (k + (plan.flat ? 0.5 : 0)) * TAU / n).map(wrap));
  const radius = superellipse(1, plan.front, plan.back, plan.square);
  const on = (a: number): Vec2 => {
    const [rx, rz] = radius(a);
    return [Math.sin(a) * rx, Math.cos(a) * rz];
  };
  return {
    corners,
    point(angle) {
      const p = on(angle), e = 1e-4, before = on(angle - e), after = on(angle + e);
      const tx = after[0] - before[0], tz = after[1] - before[1], l = Math.hypot(tx, tz);
      const m: Vec2 = [tz / l, -tx / l];
      return { p, m: m[0] * p[0] + m[1] * p[1] < 0 ? [-m[0], -m[1]] : m };
    },
  };
}

/**
 * The faceted shell: its rings' grid (`angles` round at the plan's corners, `heights` up at its stations), a point on
 * it (`extra` proud), and its outward normal there.
 */
interface Shell { angles: readonly number[]; heights: readonly number[]; at(y: number, angle: number, extra?: number): V3; normal(y: number, angle: number): V3 }
function shellOf(plan: Plan, stations: readonly Station[]): Shell {
  const polygon = polygonOf(plan);
  const at = (y: number, angle: number, extra = 0): V3 => {
    let i = 0;
    while (i + 2 < stations.length && y > stations[i + 1]!.y) i++;
    const a = stations[i]!, b = stations[i + 1]!, t = Math.max(0, Math.min(1, (y - a.y) / (b.y - a.y)));
    const s = mixN(a.s, b.s, t), z = mixN(a.z ?? 0, b.z ?? 0, t);
    const { p, m } = polygon.point(angle);
    return [s * p[0] + extra * m[0], y, Z + z + s * p[1] + extra * m[1]];
  };
  return {
    angles: sorted([-Math.PI, ...polygon.corners, Math.PI]),
    heights: sorted(stations.map(s => s.y)),
    at,
    normal(y, angle) {
      const e = 1e-4, n = unit(cross(sub(at(y, angle + e), at(y, angle - e)), sub(at(y + e, angle), at(y - e, angle))));
      return dot(n, sub(at(y, angle), [0, y, Z])) < 0 ? scale(n, -1) : n;
    },
  };
}

/**
 * The glass in `window`, over its pane's extents in (angle, height): `window.glass` proud of the shell at its edge,
 * domed BULGE further over its middle, (1 − r²)² out to the ellipse through its sides, top and bottom, flat beyond in
 * its corners; a point on it and its outward normal taken from that surface. Laid only 4 mm proud of the shell, the
 * pane was all but flat up and down: its normals never turned up toward the painted glint (engine material.ts VISOR),
 * and the visor read as dead black from the front. A bulge of (1 − u²)(1 − v²) turned it, but bent the glint's curved
 * strokes into straight bars with a kink, like a letter F.
 */
function glassOf(shell: Shell, window: Window, [left, right]: Vec2, [low, high]: Vec2): { at(y: number, angle: number): V3; normal(y: number, angle: number): V3 } {
  const across = (left + right) / 2, half = (right - left) / 2, middle = (low + high) / 2, tall = (high - low) / 2;
  const at = (y: number, angle: number): V3 => {
    const r2 = ((angle - across) / half) ** 2 + ((y - middle) / tall) ** 2;
    return shell.at(y, angle, window.glass + (r2 < 1 ? BULGE * (1 - r2) ** 2 : 0));
  };
  return {
    at,
    normal(y, angle) {
      const e = 1e-4, n = unit(cross(sub(at(y, angle + e), at(y, angle - e)), sub(at(y + e, angle), at(y - e, angle))));
      return dot(n, shell.normal(y, angle)) < 0 ? scale(n, -1) : n;
    },
  };
}

/**
 * The eye mask's outline: a dip of `dip` at the bridge, and its ends rounded into the shell over their last eighth, each
 * edge closing toward the other as on an ellipse's quarter; a slab frame `proud`. With square ends its brass stood off
 * the sides of the shell as a flat bracket. Points run closer toward the ends, where the rounding turns.
 */
function mask(width: number, low: number, high: number, dip: number, rim: Surface, proud: number, inset: Vec2): Window {
  const across = 28, round = 0.125, close = 0.42;
  const edge = (top: boolean): Vec2[] => Array.from({ length: across + 1 }, (_, k) => {
    const a = -width * Math.cos(Math.PI * k / across) * DEG, centre = Math.cos(a * Math.PI / (2 * width * DEG));
    const y = top ? high - 0.008 * centre * centre : low - dip * centre ** 1.4;
    const t = Math.max(0, (Math.abs(a) / (width * DEG) - (1 - round)) / round), height = (high - low) * close * (1 - Math.sqrt(1 - t * t));
    return [a, top ? y - height : y + height];
  });
  return { centre: [0, (low + high - dip) / 2], rim, proud, glass: 0.004, inset, outline: [...edge(false), ...edge(true).reverse()] };
}

/** Triangulate in the shell's angle/height plane, then put the result back on its surface. */
function patch(piece: Piece, polygons: Vec2[][], at: (p: Vec2) => V3, paint: (p: Vec2) => Surface, vertex: (p: V3, uv: Vec2) => number, inward = false): void {
  if (!polygons.length) return;
  const points = polygons.flat(), ids = points.map(p => vertex(at(p), p));
  for (const [a, b, c] of manifold().triangulate(polygons, 1e-8, false)) {
    const pa = points[a]!, pb = points[b]!, pc = points[c]!;
    const centre: Vec2 = [(pa[0] + pb[0] + pc[0]) / 3, (pa[1] + pb[1] + pc[1]) / 3];
    const ia = ids[a]!, ib = ids[b]!, ic = ids[c]!;
    if (ia === ib || ib === ic || ic === ia) continue;
    const axis: V3 = [0, centre[1], Z], p = at(centre);
    piece.tri(ia, ib, ic, paint(centre), inward ? add(p, sub(p, axis)) : axis);
  }
}

/** The shell's surface: its grid's cells up to `to`, less `cut`, `extra` proud of it, facing out (or `inward`, a liner seen from inside). */
function skin(piece: Piece, shell: Shell, paint: () => Surface, cut: CrossSection | null, vertex: (p: V3) => number,
  { extra = 0, to = Infinity, inward = false } = {}): void {
  const { CrossSection } = manifold(), { angles, heights } = shell;
  for (let r = 0; r + 1 < heights.length && heights[r]! < to; r++) for (let k = 0; k + 1 < angles.length; k++) {
    const a = angles[k]!, b = angles[k + 1]!, low = heights[r]!, high = Math.min(to, heights[r + 1]!);
    const cell = new CrossSection([[[a, low], [b, low], [b, high], [a, high]]]);
    const region = cut ? cell.subtract(cut) : cell;
    patch(piece, region.toPolygons(), ([angle, y]) => shell.at(y, angle, extra), paint, vertex, inward);
    if (region !== cell) region.delete();
    cell.delete();
  }
}

/** A flat cap across the shell's ring at `y` (`extra` proud), fanned to `centre`, facing up or down. */
function cap(piece: Piece, shell: Shell, y: number, centre: V3, s: Surface, up: boolean, vertex: (p: V3) => number, extra = 0): void {
  const { angles } = shell, middle = vertex(centre);
  for (let k = 0; k + 1 < angles.length; k++)
    piece.tri(vertex(shell.at(y, angles[k]!, extra)), vertex(shell.at(y, angles[k + 1]!, extra)), middle, s, add(centre, [0, up ? -0.02 : 0.02, 0]));
}

/** The jaw's line round the whole shell in its angle/height plane, back seam to back seam. */
function jawLine(): Vec2[] {
  const half = JAW.map(([d, y]): Vec2 => [d * DEG, y]);
  return [...half.slice(1).reverse().map(([a, y]): Vec2 => [-a, y]), ...half];
}
/** How the jaw's rim turns under: (out, up) from the shell's edge round to the liner's, a band 2 cm deep. */
const RIM: readonly Vec2[] = [[0, 0], [0.007, -0.005], [0.007, -0.016], [0.003, -0.02], [-0.007, -0.02], [-0.01, -0.016], [-0.01, 0]];
/** How far inside the shell its liner lies, and how far over the jaw's highest point the liner's ceiling. */
const LINER = -0.01, CEILING = 0.014;

/** The line split wherever it crosses the shell's grid, so every edge it shares with the grid has the same endpoints. */
function onGrid(shell: Shell, outline: readonly Vec2[], closed: boolean): Vec2[] {
  const { heights, angles } = shell, perimeter: Vec2[] = [];
  const count = closed ? outline.length : outline.length - 1;
  for (let i = 0; i < count; i++) {
    const a = outline[i]!, b = outline[(i + 1) % outline.length]!, ts = [0];
    for (const y of heights) if ((y - a[1]) * (y - b[1]) < -1e-12) ts.push((y - a[1]) / (b[1] - a[1]));
    for (const angle of angles) if ((angle - a[0]) * (angle - b[0]) < -1e-12) ts.push((angle - a[0]) / (b[0] - a[0]));
    for (const t of [...new Set(ts)].sort((x, y) => x - y)) perimeter.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  if (!closed) perimeter.push(outline[outline.length - 1]!);
  return perimeter;
}

/** The rolled rim along the jaw line, welded to the shell's cut edge outside and the liner's inside. */
function jawRim(piece: Piece, shell: Shell, line: readonly Vec2[], rim: Surface, vertex: (p: V3) => number): void {
  const perimeter = onGrid(shell, line, false);
  const sections = perimeter.map(([a, y]) => RIM.map(([out, up]) => vertex(shell.at(y + up, a, out))));
  for (let i = 0; i + 1 < perimeter.length; i++) for (let j = 0; j + 1 < RIM.length; j++) {
    const [a, y] = perimeter[i]!, [o0, u0] = RIM[j]!, [o1, u1] = RIM[j + 1]!;
    // The face turns away from the rim's material: its profile runs outside, under, then up inside.
    const n = add(scale(shell.normal(y, a), -(u1 - u0)), [0, o1 - o0, 0]);
    const p = sections[i]![j]!, q = sections[i]![j + 1]!, r = sections[i + 1]![j + 1]!, s = sections[i + 1]![j]!;
    const centre = scale(add(add(piece.points[p]!, piece.points[q]!), add(piece.points[r]!, piece.points[s]!)), 0.25);
    const inside = sub(centre, scale(unit(n), 0.01));
    // Two split points a hair apart along the line weld into one: their sliver closes to a triangle or to nothing.
    if (p === s && q === r) continue;
    if (p === s) piece.tri(p, q, r, rim, inside);
    else if (q === r) piece.tri(p, q, s, rim, inside);
    else piece.quad(p, q, r, s, rim, inside);
  }
}

/**
 * A window: a slab frame (a broad chamfer up from the shell, a flat face, a wall down past the glass) and its glass,
 * a bubble over the shell inside the frame (`glassOf`) laid on a fine grid (the shell's corners and rings, and every
 * 1.5° and a twentieth of its height between), so it curves smoothly and never pinches to a point. Toward its ends round the
 * sides the frame sinks to under a third of its height, so in profile it runs back into the shell instead of standing off
 * the face like a bracket.
 */
function windowMesh(piece: Piece, shell: Shell, window: Window, vertex: (p: V3) => number): void {
  const { CrossSection } = manifold();
  const perimeter = onGrid(shell, window.outline, true);
  const outerIds = perimeter.map(([a, y]) => vertex(shell.at(y, a)));
  const inner = perimeter.map(([a, y]): Vec2 => [window.centre[0] + (a - window.centre[0]) * window.inset[0], window.centre[1] + (y - window.centre[1]) * window.inset[1]]);
  const shoulder = perimeter.map((p, k): Vec2 => [p[0] + (inner[k]![0] - p[0]) / 3, p[1] + (inner[k]![1] - p[1]) / 3]);
  const reach = Math.max(...perimeter.map(([a]) => Math.abs(a)));
  const proud = (a: number) => window.proud * (1 - 0.7 * smoothstep((Math.abs(a) - 0.55 * reach) / (0.45 * reach)));
  const raised = shoulder.map(([a, y]) => vertex(shell.at(y, a, proud(a))));
  const lip = inner.map(([a, y]) => vertex(shell.at(y, a, proud(a))));
  // The frame's inner wall runs 3 mm behind the glass, so the glass's edge always has the frame behind it.
  const foot = inner.map(([a, y]) => vertex(shell.at(y, a, window.glass - 0.003)));
  for (let k = 0; k < perimeter.length; k++) {
    const next = (k + 1) % perimeter.length, inside: V3 = [0, perimeter[k]![1], Z];
    if (outerIds[k] !== outerIds[next]) piece.quad(outerIds[k]!, outerIds[next]!, raised[next]!, raised[k]!, window.rim, inside);
    if (raised[k] !== raised[next]) piece.quad(raised[k]!, raised[next]!, lip[next]!, lip[k]!, window.rim, inside);
    if (lip[k] !== lip[next]) piece.quad(lip[k]!, lip[next]!, foot[next]!, foot[k]!, window.rim, inside);
  }
  const [left, right] = [Math.min(...inner.map(p => p[0])), Math.max(...inner.map(p => p[0]))];
  const [low, high] = [Math.min(...inner.map(p => p[1])), Math.max(...inner.map(p => p[1]))];
  // Fine enough that the painted glint's thin curved strokes, drawn where the glass's normals turn, run smooth along
  // their curve; on 4° cells over the old polygon they broke into a jagged white blot.
  const step = 1.5 * DEG, columns = Math.ceil((right - left) / step);
  const across = sorted([...Array.from({ length: columns + 1 }, (_, k) => left + ((right - left) * k) / columns), ...shell.angles.filter(a => a > left && a < right)]);
  const up = sorted([...Array.from({ length: 21 }, (_, k) => low + ((high - low) * k) / 20), ...shell.heights.filter(y => y > low && y < high)]);
  const pane = new CrossSection([inner]);
  const glass = glassOf(shell, window, [left, right], [low, high]), normals = piece.normals ??= new Map();
  const glassVertex = (p: V3, [angle, y]: Vec2) => {
    const id = vertex(p);
    normals.set(id, glass.normal(y, angle));
    return id;
  };
  for (let r = 0; r + 1 < up.length; r++) for (let k = 0; k + 1 < across.length; k++) {
    const cell = new CrossSection([[[across[k]!, up[r]!], [across[k + 1]!, up[r]!], [across[k + 1]!, up[r + 1]!], [across[k]!, up[r + 1]!]]]);
    const region = cell.intersect(pane);
    patch(piece, region.toPolygons(), ([angle, y]) => glass.at(y, angle), () => HELMET.visor, glassVertex);
    region.delete();
    cell.delete();
  }
  pane.delete();
}

/** A cylinder from `a` to `b`, `r` round (`r1` at `b`), `sides` facets, its ends chamfered. */
function cylinder(piece: Piece, a: V3, b: V3, r: number, s: Surface, sides = 8, r1 = r): void {
  const axis = unit(sub(b, a)), c = Math.min(r, r1, Math.hypot(...sub(b, a))) * 0.25;
  const ring = (p: V3, radius: number) => ({ points: ringAround(p, axis, sides, () => [radius, radius], { phase: Math.PI / sides }), weights: HEADBONE });
  tube(piece, [ring(a, r - c), ring(add(a, scale(axis, c)), r), ring(sub(b, scale(axis, c)), r1), ring(b, r1 - c)], s);
}

/** The shell's centreline from height `front` up the face, over the crown and down the back to `back`, with its normals. */
function centreline(shell: Shell, front: number, back: number): { p: V3; n: V3 }[] {
  const { heights } = shell, top = heights[heights.length - 1]!;
  const on = (y: number, a: number) => ({ p: shell.at(y, a), n: shell.normal(y, a) });
  return [
    ...[front, ...heights.filter(y => y > front && y < top)].map(y => on(y, 0)),
    { p: shell.at(top, 0), n: unit(add(shell.normal(top - 0.002, 0), [0, 1, 0])) },
    { p: [0, top, Z] as V3, n: [0, 1, 0] as V3 },
    { p: shell.at(top, Math.PI), n: unit(add(shell.normal(top - 0.002, Math.PI), [0, 1, 0])) },
    ...[...heights.filter(y => y > back && y < top)].reverse().map(y => on(y, Math.PI)),
    on(back, Math.PI),
  ];
}

/**
 * The crest from brow to nape: a ridge with a peaked top, so its two faces split the light along it from any side.
 * `half` wide at its foot, `low` high at its ends swelling to `tall` over the crown; at the brow it narrows to a point
 * over its first `point` of its length, and at the nape it is cut square.
 */
const CREST = { front: 1.735, back: 1.6, half: 0.017, low: 0.007, tall: 0.019, point: 0.14, samples: 40 } as const;

function crest(piece: Piece, shell: Shell, s: Surface): void {
  const path = centreline(shell, CREST.front, CREST.back);
  const along = [0];
  for (let i = 1; i < path.length; i++) along.push(along[i - 1]! + Math.hypot(...sub(path[i]!.p, path[i - 1]!.p)));
  const length = along.at(-1)!;
  let i = 0;
  tube(piece, Array.from({ length: CREST.samples + 1 }, (_, k) => {
    const t = k / CREST.samples, d = length * t;
    while (i + 2 < path.length && along[i + 1]! < d) i++;
    const a = path[i]!, b = path[i + 1]!, u = (d - along[i]!) / (along[i + 1]! - along[i]!);
    const p = add(a.p, scale(sub(b.p, a.p), u)), n = unit(add(scale(a.n, 1 - u), scale(b.n, u)));
    const h = CREST.low + (CREST.tall - CREST.low) * Math.sin(Math.PI * t) ** 0.6;
    const w = CREST.half * (0.12 + 0.88 * smoothstep(t / CREST.point));
    return {
      points: ([[w, -0.006], [w, 0.35 * h], [0, h], [-w, 0.35 * h], [-w, -0.006]] as const)
        .map(([x, up]) => add(p, add([x, 0, 0], scale(n, up)))),
      weights: HEADBONE,
    };
  }), s);
}

/** The shell, its mask, its rolled jaw over a dark liner, the crest, the ear discs. */
function shellPiece(): Piece {
  const { CrossSection } = manifold();
  // The brass reads cast and round: its rims and discs shade smooth over their sides, its chamfers and lips stay edged.
  const piece = new Piece("helmet", FACETED, { visor: GLASS, helmet: SMOOTH, helmet_metal: 25 });
  const shell = shellOf(PLAN, RINGS);
  const cache = new Map<string, number[]>();
  const vertex = (p: V3) => {
    const x = Math.floor(p[0] * 1e6), y = Math.floor(p[1] * 1e6), z = Math.floor(p[2] * 1e6);
    // Weld by distance, not rounded-key equality: two evaluations of the same clipping intersection can straddle a
    // quantisation boundary.
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const id of cache.get(`${x + dx},${y + dy},${z + dz}`) ?? []) {
        const q = piece.points[id]!, a = p[0] - q[0], b = p[1] - q[1], c = p[2] - q[2];
        if (a * a + b * b + c * c < 1e-12) return id;
      }
    }
    const key = `${x},${y},${z}`, id = piece.vertex(p, HEADBONE), cell = cache.get(key);
    if (cell) cell.push(id); else cache.set(key, [id]);
    return id;
  };
  const line = jawLine();
  // Under the jaw line the shell is cut away, so its lower edge is the jaw.
  const below = new CrossSection([[[-Math.PI, 0], [Math.PI, 0], ...[...line].reverse()]]);
  const eyesCut = new CrossSection([EYES.outline]);
  const cut = CrossSection.union([eyesCut, below]);
  const { heights } = shell;
  // A window corner exactly on a ring would weld a frame edge into the grid twice: the mesh would open there (RINGS steps round them).
  for (const [, y] of [...EYES.outline, ...line]) if (heights.some(h => Math.abs(h - y) < 1e-5)) throw new Error(`helmet: a mask or jaw corner at y ${y} lies on a ring`);
  skin(piece, shell, () => HELMET.shell, cut, vertex);
  const top = heights[heights.length - 1]!;
  cap(piece, shell, top, [0, top, Z + (RINGS[RINGS.length - 1]!.z ?? 0)], HELMET.shell, true, vertex);
  windowMesh(piece, shell, EYES, vertex);
  // The rim turns the jaw's edge under to a dark liner, closed by a ceiling over the neck.
  jawRim(piece, shell, line, HELMET.metal, vertex);
  const ceiling = Math.max(...line.map(p => p[1])) + CEILING;
  skin(piece, shell, () => DEEP, below, vertex, { extra: LINER, to: ceiling, inward: true });
  cap(piece, shell, ceiling, [0, ceiling, (shell.at(ceiling, 0)[2] + shell.at(ceiling, Math.PI)[2]) / 2], DEEP, false, vertex, LINER);
  for (const c of [eyesCut, below, cut]) c.delete();
  crest(piece, shell, HELMET.crest);
  // Stepped ear discs: a plate and a boss on it, round, the plate riveted to the shell by a ring of eight domed heads.
  for (const side of [-1, 1]) {
    const a = side * Math.PI / 2, p = shell.at(1.68, a), n = shell.normal(1.68, a);
    cylinder(piece, sub(p, scale(n, 0.006)), add(p, scale(n, 0.014)), 0.036, HELMET.metal, 28);
    cylinder(piece, add(p, scale(n, 0.01)), add(p, scale(n, 0.022)), 0.018, HELMET.metal, 24);
    const u = unit(cross(n, [0, 1, 0])), v = cross(n, u);
    for (let k = 0; k < 8; k++) {
      const t = (k + 0.5) * TAU / 8, at = add(add(p, scale(n, 0.0135)), add(scale(u, Math.cos(t) * 0.027), scale(v, Math.sin(t) * 0.027)));
      cylinder(piece, at, add(at, scale(n, 0.0035)), 0.0035, HELMET.metal, 8, 0.0018);
    }
  }
  // The breathing hoses' sockets (gear.ts pack): a brass boss low on the back either side of the keel.
  for (const side of [-1, 1]) {
    const { p, n } = HOSE_SOCKET, at: V3 = [side * p[0], p[1], p[2]], out: V3 = [side * n[0], n[1], n[2]];
    cylinder(piece, sub(at, scale(out, 0.006)), add(at, scale(out, 0.014)), 0.016, HELMET.metal, 20, 0.014);
  }
  // The jaw rim's bolts: a domed head every 20° round the rolled band, as the rim is bolted to the pressed shell.
  const jawAt = (deg: number) => {
    const d = Math.abs(deg), k = Math.max(0, JAW.findIndex((_, i) => i + 1 < JAW.length && d <= JAW[i + 1]![0]));
    const [a0, y0] = JAW[k]!, [a1, y1] = JAW[k + 1]!;
    return y0 + (y1 - y0) * (d - a0) / (a1 - a0);
  };
  for (let deg = -170; deg <= 170; deg += 20) {
    const a = deg * DEG, y = jawAt(deg) - 0.0105, n = shell.normal(y, a), at = shell.at(y, a, RIM[1]![0]);
    cylinder(piece, at, add(at, scale(n, 0.003)), 0.003, HELMET.metal, 8, 0.0016);
  }
  // A breathing grille on each cheek under the mask's end: a dark rubber disc, three brass bars across it.
  for (const side of [-1, 1]) {
    const a = side * 52 * DEG, y = 1.586, p = shell.at(y, a), n = shell.normal(y, a);
    cylinder(piece, sub(p, scale(n, 0.004)), add(p, scale(n, 0.003)), 0.021, DEEP, 28);
    const u = unit(cross(n, [0, 1, 0])), v = cross(n, u);
    for (const dv of [-0.009, 0, 0.009]) {
      const half = Math.sqrt(0.021 ** 2 - dv ** 2) - 0.002, c = add(add(p, scale(n, 0.0045)), scale(v, dv));
      cylinder(piece, sub(c, scale(u, half)), add(c, scale(u, half)), 0.0024, HELMET.metal, 10);
    }
  }
  // A work lamp on the right temple: a brass housing, its lens the visor's glass.
  {
    const a = -38 * DEG, y = 1.752, p = shell.at(y, a), n = shell.normal(y, a);
    const ahead = unit(add(scale(n, 0.6), [0, 0, 0.4]));
    cylinder(piece, sub(p, scale(ahead, 0.006)), add(p, scale(ahead, 0.016)), 0.017, HELMET.metal, 28, 0.016);
    cylinder(piece, add(p, scale(ahead, 0.012)), add(p, scale(ahead, 0.0185)), 0.0125, HELMET.visor, 28);
  }
  return piece;
}

/** The left breathing hose's socket on the helmet at rest: its mouth's centre on the shell and the shell's outward normal there (the right mirrors). */
export const HOSE_SOCKET: { readonly p: V3; readonly n: V3 } = (() => {
  const shell = shellOf(PLAN, RINGS), a = 148 * DEG, y = 1.588;
  return { p: shell.at(y, a), n: shell.normal(y, a) };
})();

/** The helmet. */
export function helmet(): Piece[] {
  return [shellPiece()];
}
