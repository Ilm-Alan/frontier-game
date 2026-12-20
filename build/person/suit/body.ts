// The suit's body: the torso and both legs as one closed loft, both legs
// grown out of the hip ring (the crotch is one shared edge on the mirror plane, so the pelvis bends without a seam),
// the arms as tubes rising into the shoulders, and the neck. Every ring is weighted where it sits on its chain: three
// loops across each elbow and knee (80/20, 50/50, 20/80), the hips' saddle ring shared by the pelvis and the thigh, the
// shoulder ring shared by the chest and the clavicle. Modelled on the left and mirrored, so the two sides match.
// The jacket is the loft above the waist (BODY), the trousers below it (LEGS), the belt over the line between them.
// The authored rings are refined into one smooth surface, and the cloth's make stands off it: the side seam's tape,
// ribbed rubber bellows at the elbows and behind the knees, the cloth bloused above and below the belt.
import { PERSON_COLLIDERS } from "../../../src/shared/person";
import {
  across, add, at, blend, BONES, catmull, DEG, dot, length, Piece, refine, REST, rigid, ringAround, scale, smoothstep, smoothTube,
  strandOf, sub, superellipse, unit, weightAt, type Radius, type Ring, type Strand, type Surface, type V3, type Weights,
} from "../kit";
import { BODY, LEGS } from "./paints";

/** The cloth's crease: smooth over its gentle turns, an edge only where a cap meets its tube. */
const CLOTH = 60;

// ---- torso and legs -----------------------------------------------------------------------------------------------

/** A torso station: height, depth centre, half-width, front and back depth, squareness. */
interface Station { y: number; z: number; side: number; front: number; back: number; n: number; w: Weights | ((theta: number) => Weights) }
/** The sides of the arm and neck rings. */
const SIDES = 8;
/** The torso's half-ring points by angle, front centre round the left side to the back centre; SEAM the side seam's column. */
const HALF: readonly number[] = Array.from({ length: 8 }, (_, k) => (k * 180) / 7);
const SEAM = 3;
/** The waist: the jacket above it, the trousers below, the belt's band over it. */
export const WAIST = 1.07;

const HIPS = rigid("Hips"), SPINE = rigid("Spine"), CHEST = rigid("Chest");
/** The shoulder ring: the chest's, the clavicle's toward the side. */
const shoulderWeights = (theta: number): Weights => blend(CHEST, rigid("Clavicle.L"), Math.max(0, Math.sin(theta * DEG)) ** 3 * 0.55);

const TORSO: readonly Station[] = [
  { y: 0.98, z: 0, side: 0.178, front: 0.11, back: 0.128, n: 2.4, w: HIPS },
  { y: 1.06, z: 0, side: 0.162, front: 0.104, back: 0.112, n: 2.4, w: blend(HIPS, SPINE, 0.35) },
  { y: 1.14, z: -0.004, side: 0.15, front: 0.104, back: 0.104, n: 2.4, w: blend(HIPS, SPINE, 0.85) },
  { y: 1.23, z: -0.006, side: 0.182, front: 0.132, back: 0.116, n: 2.5, w: blend(SPINE, CHEST, 0.45) },
  { y: 1.32, z: -0.006, side: 0.206, front: 0.153, back: 0.13, n: 2.8, w: blend(SPINE, CHEST, 0.9) },
  { y: 1.4, z: -0.01, side: 0.21, front: 0.142, back: 0.132, n: 2.8, w: shoulderWeights },
  { y: 1.462, z: -0.016, side: 0.182, front: 0.108, back: 0.112, n: 2.5, w: shoulderWeights },
  // The shoulders' top: the trapezius sloping in from the shoulder's point to the neck's root, the upper chest
  // falling back into it.
  { y: 1.49, z: -0.016, side: 0.15, front: 0.095, back: 0.105, n: 2.4, w: shoulderWeights },
  { y: 1.512, z: -0.016, side: 0.095, front: 0.075, back: 0.082, n: 2.2, w: shoulderWeights },
  // The neck: a neck's width (a suited one), rising straight up inside the helmet; it rides the neck's own weights.
  ...([[1.53, 0.068, 0.064, 0.07], [1.565, 0.064, 0.061, 0.066], [1.6, 0.062, 0.059, 0.064]] as const)
    .map(([y, side, front, back]): Station => ({ y, z: neckZ(y), side, front, back, n: 2.1, w: () => neckWeights(y) })),
];
function station(s: Station): Ring {
  const radius = superellipse(s.side, s.front, s.back, s.n);
  const points = HALF.map(deg => {
    const theta = deg * DEG, [rs, rf] = radius(theta);
    return [Math.sin(theta) * rs, s.y, s.z + Math.cos(theta) * rf] as V3;
  });
  // The mirror plane's points sit exactly on x = 0, so the two halves weld.
  points[0]![0] = 0; points[HALF.length - 1]![0] = 0;
  return { points, weights: HALF.map(deg => (typeof s.w === "function" ? s.w(deg) : s.w)) };
}
/** Where the neck's axis is in depth at height y: from its root over the chest to the head's joint. */
function neckZ(y: number): number {
  const base = at("Neck"), head = at("Head");
  return base[2] + (head[2] - base[2]) * (y - base[1]) / (head[1] - base[1]);
}

/**
 * The hips' saddle ring: low at the crotch (front and back centre, on the mirror plane), high over the hip. It is
 * the torso's lowest ring and the top of the left leg at once; its closing edge, back centre to front centre, is the
 * crotch the two legs share.
 */
const HIP_RING: readonly V3[] = [
  [0, 0.87, 0.08], [0.077, 0.905, 0.11], [0.147, 0.935, 0.086], [0.19, 0.952, 0.018],
  [0.185, 0.948, -0.06], [0.137, 0.92, -0.12], [0.064, 0.888, -0.132], [0, 0.862, -0.098],
];
const hipWeights = (k: number): Weights => (k === 0 || k === 7 ? HIPS : blend(HIPS, rigid("Thigh.L"), k === 3 || k === 4 ? 0.45 : 0.4));

/** A leg ring round the thigh–shin axis; `angles` from the front toward the outside (+x). */
function legRing(centre: V3, side: number, front: number, back: number, angles: readonly number[], w: Weights): Ring {
  const points = angles.map(deg => {
    const theta = deg * DEG, s = Math.sin(theta), c = Math.cos(theta);
    return [centre[0] + s * side, centre[1], centre[2] + c * (c >= 0 ? front : back)] as V3;
  });
  return { points, weights: w };
}
/** The thigh's top rings follow the hip ring's points round; the rest are even. */
const TOP_ANGLES: readonly number[] = [-40, 10, 55, 95, 135, 170, 210, 255];
const MID_ANGLES: readonly number[] = [-43, 5, 50, 92, 135, 176, 218, 262];
const EVEN_ANGLES: readonly number[] = [-45, 0, 45, 90, 135, 180, 225, 270];

/** The collar's weights (the neck's own at its root: half chest, half neck), blended into the torso above the chest. */
const COLLAR: Weights = [["Chest", 0.5], ["Neck", 0.5]];
/** Over the shoulders the cloth blends toward the collar's weights; the collar itself rides the neck's (neckWeights). */
const collared = (y: number, w: Weights): Weights => (y > 1.48 ? w : blend(w, COLLAR, 0.6 * smoothstep((y - 1.43) / 0.09)));

/**
 * The cloth's paint: above the waist the jacket, its side seams the body's piping, and the padded collar in the body's
 * liner so the helmet stands clear of the shoulders; below the waist the trousers, a seam stripe down each outside in
 * the legs' accent.
 */
function clothPaint(centroid: V3, seam: boolean): Surface {
  if (centroid[1] < WAIST) return seam ? LEGS.accent : LEGS.cloth;
  if (centroid[1] > 1.515) return BODY.liner;
  return seam ? BODY.accent : BODY.cloth;
}

/** The knee's rubber gusset across the leg's authored rings (from, to) and segments round (`round`): its bellows' ribs. */
const KNEE = { from: 4, to: 6, round: [4, 6], ribs: 3, rise: 0.004 } as const;
/** The side seam's tape: how far it stands proud, and the groove sewn along each of its edges. */
const WELT = { rise: 0.0018, groove: 0.0008 } as const;
/** The cloth gathered by the belt: soft upright folds above and below it, how deep, and their heights. */
const BLOUSE = { depth: 0.0022, above: [1.095, 1.175], below: [0.985, 1.045] } as const;
/**
 * The panels the cloth is sewn from, one between each two authored points round: how far each lies from the smooth
 * curve toward flat (refine's `flat`), how far it puffs out at its middle, and the jacket's yoke across the chest and
 * back, the height it runs at and how far its edge laps proud of the cloth below.
 */
const PANEL = { flat: 0.85, puff: 0.0025, yoke: 1.425, lap: 0.0045 } as const;

/**
 * How far the cloth stands off its smooth surface at height `y`, `around` the authored half ring (0 front centre, 3 to 4
 * the side seam, 7 back centre; the leg's 8 back round to its front) and `along` its authored rings: the side seam's
 * tape and its grooves, on the jacket and down the trousers; the ribs of the bellows behind the knee; the cloth
 * bloused over the belt.
 */
function clothRelief(y: number, around: number, along: number, leg: boolean): number {
  let d = PANEL.puff * Math.sin(Math.PI * (around - Math.floor(around)));
  const u = around - SEAM;
  if ((leg || (y > WAIST && y < 1.515)) && u >= -1e-6 && u <= 1 + 1e-6)
    d += WELT.rise * Math.sin(Math.PI * Math.min(1, Math.max(0, u))) ** 0.5 - (u < 1e-6 || u > 1 - 1e-6 ? WELT.groove : 0);
  if (leg && along > KNEE.from && along < KNEE.to && around > KNEE.round[0] && around < KNEE.round[1]) {
    const across = Math.sin(Math.PI * (around - KNEE.round[0]) / (KNEE.round[1] - KNEE.round[0])) ** 0.5;
    d += KNEE.rise * across * Math.abs(Math.sin(Math.PI * KNEE.ribs * (along - KNEE.from) / (KNEE.to - KNEE.from))) ** 0.6;
  }
  if (!leg) for (const [lo, hi] of [BLOUSE.above, BLOUSE.below])
    if (y > lo && y < hi) d += BLOUSE.depth * Math.sin(Math.PI * (y - lo) / (hi - lo)) * (0.5 + 0.5 * Math.cos(2 * Math.PI * around));
  return d;
}

/** Cuts a span of the authored rings gets round, and the most metres between refined rings along the loft. */
const AROUND = 4, STEP = 0.022;

/** A ring's points laid on the body's volume (onVolume), before it is refined. */
const settle = (ring: Ring): Ring => {
  const weights = ring.points.map((_, k) => weightAt(ring, k));
  return { points: ring.points.map((p, k) => onVolume(p, weights[k]!)), weights };
};
/** A grid's rows, each `columns` long, from refined columns. */
const rowsOf = (columns: readonly Strand[]): Strand[] => columns[0]!.points.map((_, i) =>
  ({ points: columns.map(c => c.points[i]!), weights: columns.map(c => c.weights[i]!) }));

/** The left leg's authored rings, thigh top to boot: centre, half-width, front and back depth, angles round, weights. */
const LEG = (() => {
  const thigh = rigid("Thigh.L"), shin = rigid("Shin.L");
  return ([
    [[0.102, 0.84, 0.004], 0.112, 0.118, 0.118, TOP_ANGLES, blend(thigh, HIPS, 0.18)],
    [[0.105, 0.72, 0.01], 0.103, 0.116, 0.102, MID_ANGLES, thigh],
    [[0.107, 0.6, 0.012], 0.088, 0.1, 0.082, EVEN_ANGLES, thigh],
    [[0.108, 0.545, 0.012], 0.071, 0.077, 0.067, EVEN_ANGLES, blend(thigh, shin, 0.2)],
    [[0.11, 0.5, 0.016], 0.068, 0.079, 0.061, EVEN_ANGLES, blend(thigh, shin, 0.5)],
    [[0.111, 0.455, 0.012], 0.066, 0.072, 0.067, EVEN_ANGLES, blend(thigh, shin, 0.8)],
    [[0.112, 0.405, 0.0], 0.078, 0.07, 0.096, EVEN_ANGLES, shin],
    [[0.114, 0.3, -0.006], 0.064, 0.06, 0.074, EVEN_ANGLES, shin],
  ] as const).map(([centre, side, front, back, angles, w]) => ({ centre: [...centre] as V3, side, front, back, angles, w }));
})();

/**
 * The left trouser leg's surface at height `y` (0.84 m down to the boot) and angle `deg` from its front toward the
 * outside, `lift` metres proud of it, with the cloth's weights there: where a pocket is sewn on.
 */
export function onLeg(y: number, deg: number, lift = 0): { p: V3; w: Weights } {
  const i = Math.max(0, Math.min(LEG.length - 2, LEG.findIndex((_, k) => k + 1 < LEG.length && y >= LEG[k + 1]!.centre[1])));
  const a = LEG[i]!, b = LEG[i + 1]!, t = Math.max(0, Math.min(1, (a.centre[1] - y) / (a.centre[1] - b.centre[1])));
  const theta = deg * DEG, s = Math.sin(theta), c = Math.cos(theta);
  const point = (l: (typeof LEG)[number]): V3 =>
    onVolume([l.centre[0] + s * (l.side + lift), l.centre[1], l.centre[2] + c * ((c >= 0 ? l.front : l.back) + lift)], l.w);
  const pa = point(a), pb = point(b);
  const before = i > 0 ? point(LEG[i - 1]!) : sub(scale(pa, 2), pb), after = i + 2 < LEG.length ? point(LEG[i + 2]!) : sub(scale(pb, 2), pa);
  return { p: catmull(before, pa, pb, after, t), w: blend(a.w, b.w, t) };
}

/**
 * Torso and left leg as one half: the jacket and the trousers, the side seam's column in the trim. The authored rings
 * are refined into a smooth surface (AROUND, STEP); the hip ring is the torso's first row and the leg's first ring at
 * once, and each loft continues into the other across it. Round the body the cloth is sewn from panels (PANEL), one
 * between each two authored points, each a little puffed, crisp at its seams; the jacket's yoke crosses them.
 *
 * Refined first into one smooth surface throughout, the suit read as soft pyjamas: the panels' facets had given the
 * faceted suit its tailored edge, and they are kept as seams.
 */
function bodyHalf(): Piece {
  const piece = new Piece("body", CLOTH);
  const shin = rigid("Shin.L");
  const hip = settle({ points: HIP_RING, weights: HIP_RING.map((_, k) => hipWeights(k)) });
  const stations = TORSO.map(s => settle(station(s)));
  const legRings = LEG.map(l => settle(legRing(l.centre, l.side, l.front, l.back, l.angles, l.w)));
  // Round: the hip ring closed (the leg's top, its crotch edge included), the torso's half rings meeting their mirror.
  const hipLoop = refine(strandOf(hip), () => AROUND, { closed: true, flat: PANEL.flat });
  const half = (HIP_RING.length - 1) * AROUND + 1, seamOf = hipLoop.source;
  const torsoRound = [{ points: hipLoop.strand.points.slice(0, half), weights: hipLoop.strand.weights.slice(0, half) },
    ...stations.map(ring => refine(strandOf(ring), () => AROUND, { mirror: true, flat: PANEL.flat }).strand)];
  const legRound = [hipLoop.strand, ...legRings.map(ring => refine(strandOf(ring), () => AROUND, { closed: true, flat: PANEL.flat }).strand)];
  // Along: each column through its rings, at most STEP apart (finer over the knee's bellows); across the hip ring each
  // loft runs on into the other.
  const gaps = (rows: readonly Strand[], step: (span: number) => number) => rows.slice(0, -1).map((row, i) =>
    Math.ceil(Math.max(...row.points.map((p, k) => length(sub(rows[i + 1]!.points[k]!, p)))) / step(i)));
  const torsoGaps = gaps(torsoRound, () => STEP), legGaps = gaps(legRound, span => (span >= KNEE.from && span < KNEE.to ? 0.0035 : STEP));
  const column = (rows: readonly Strand[], k: number, parts: readonly number[], before?: V3) =>
    refine({ points: rows.map(r => r.points[k]!), weights: rows.map(r => r.weights[k]!) }, s => parts[s]!, before ? { before } : {});
  const torsoColumns = torsoRound[0]!.points.map((_, k) => column(torsoRound, k, torsoGaps, legRound[1]!.points[k]));
  const legColumns = legRound[0]!.points.map((_, k) => column(legRound, k, legGaps, k < half ? torsoRound[1]!.points[k] : undefined));
  const torso = rowsOf(torsoColumns.map(c => c.strand));
  const leg = rowsOf(legColumns.map(c => c.strand)), legSpan = legColumns[0]!.source;
  // The yoke runs along the torso's row nearest its height.
  const rowHeight = (row: Strand) => row.points.reduce((s, p) => s + p[1], 0) / row.points.length;
  const yoke = torso.reduce((best, row, i) => (Math.abs(rowHeight(row) - PANEL.yoke) < Math.abs(rowHeight(torso[best]!) - PANEL.yoke) ? i : best), 0);
  const yokeHeight = rowHeight(torso[yoke]!), outward = (p: V3) => unit([p[0], 0, p[2] + 0.01]);
  // The cloth's make: each point stood off the smooth surface, out from the body's axis, by the panels' puff, the
  // welts, the bellows, the blousing (clothRelief) and the yoke's lap, which stands proud at its edge and settles
  // back onto the cloth above; the hip ring's row once, as the leg's.
  const around = hipLoop.at, torsoAt = torsoColumns[0]!.at, legAt = legColumns[0]!.at;
  const lap = (i: number) => (i > yoke ? PANEL.lap * (1 - smoothstep((rowHeight(torso[i]!) - yokeHeight) / 0.035)) : 0);
  torso.forEach((row, i) => {
    if (i > 0) row.points = row.points.map((p, k) => add(p, scale(outward(p), clothRelief(p[1], around[k]!, torsoAt[i]!, false) + lap(i))));
  });
  leg.forEach((row, i) => {
    const centre = scale(row.points.reduce((s, p) => add(s, p), [0, 0, 0] as V3), 1 / row.points.length);
    row.points = row.points.map((p, k) => add(p, scale(unit([p[0] - centre[0], 0, p[2] - centre[2]]), clothRelief(p[1], around[k]!, legAt[i]!, true))));
  });

  const paint = (a: V3, b: V3, column: number) => clothPaint(scale(add(a, b), 0.5), column === SEAM);
  // A grid point's vertex in each panel that meets there (Piece.panels): the torso's panels below the yoke and above
  // it, the leg's. The hip ring's row is the torso's first and the leg's first.
  const made = new Map<string, number>();
  const at = (rows: readonly Strand[], name: string, i: number, k: number, panel: number, collar: boolean) => {
    const id = `${i === 0 ? "hip" : name},${i},${k},${panel}`;
    let v = made.get(id);
    if (v === undefined) {
      const p = rows[i]!.points[k]!, w = rows[i]!.weights[k]!;
      // The yoke's own edge, over the row it laps.
      const placed = name === "torso" && i === yoke && panel >= 8 ? add(p, scale(outward(p), PANEL.lap)) : p;
      made.set(id, v = piece.vertex(placed, collar || i === 0 ? collared(p[1], w) : w, undefined, panel));
    }
    return v;
  };
  const torsoPanel = (i: number, k: number) => seamOf[k]! + (i >= yoke ? 8 : 0), legPanel = (k: number) => 16 + seamOf[k]!;
  const t = (i: number, k: number, panel: number) => at(torso, "torso", i, k, panel, true);
  for (let i = 0; i + 1 < torso.length; i++) {
    const inside: V3 = [0, (torso[i]!.points[0]![1] + torso[i + 1]!.points[0]![1]) / 2, -0.01];
    for (let k = 0; k + 1 < half; k++) {
      const panel = torsoPanel(i, k);
      piece.quad(t(i, k, panel), t(i, k + 1, panel), t(i + 1, k + 1, panel), t(i + 1, k, panel),
        paint(torso[i]!.points[k]!, torso[i + 1]!.points[k + 1]!, seamOf[k]!), inside);
    }
  }
  // The yoke's edge: a step down from its lap to the cloth under it, facing down.
  const under: V3 = [0, yokeHeight + 0.05, -0.01];
  for (let k = 0; k + 1 < half; k++) {
    const below = seamOf[k]!, above = below + 8;
    const ids = [t(yoke, k, below), t(yoke, k + 1, below), t(yoke, k + 1, above), t(yoke, k, above)]
      .map(v => piece.vertex(piece.points[v]!, piece.weights[v]!, undefined, 24 + below));
    piece.quad(ids[0]!, ids[1]!, ids[2]!, ids[3]!, paint(torso[yoke]!.points[k]!, torso[yoke]!.points[k + 1]!, below), under);
  }
  // The collar's top, up inside the helmet: a shallow dome over the neck, in the dark under-layer.
  const crown = 1.625, top = piece.vertex([0, crown, neckZ(crown)], neckWeights(crown)), last = torso.length - 1;
  for (let k = 0; k + 1 < half; k++) {
    const panel = torsoPanel(last, k);
    piece.tri(t(last, k, panel), t(last, k + 1, panel), top, BODY.liner, [0, 1.58, neckZ(1.58)]);
  }
  // The left leg from the hip ring down into the boot. Behind the knee, between the pad's straps, the trousers give
  // way to a rubber gusset across its three loops (the authored faces from 0.545 m to 0.455 m, 135° to 225° round).
  const n = leg[0]!.points.length;
  const l = (i: number, k: number, panel: number) => at(leg, "leg", i, k % n, panel, false);
  for (let i = 0; i + 1 < leg.length; i++) {
    const ring = legSpan[i]!;
    const ca = leg[i]!.points.reduce((s, p) => add(s, p), [0, 0, 0] as V3), cb = leg[i + 1]!.points.reduce((s, p) => add(s, p), [0, 0, 0] as V3);
    const inside: V3 = [(ca[0] + cb[0]) / (2 * n) + (ring === 0 ? 0.03 : 0), (ca[1] + cb[1]) / (2 * n), (ca[2] + cb[2]) / (2 * n)];
    for (let k = 0; k < n; k++) {
      const segment = seamOf[k]!, gusset = (ring === 4 || ring === 5) && (segment === 4 || segment === 5), panel = legPanel(k);
      piece.quad(l(i, k, panel), l(i, k + 1, panel), l(i + 1, k + 1, panel), l(i + 1, k, panel),
        gusset ? LEGS.strapRubber : paint(leg[i]!.points[k]!, leg[i + 1]!.points[(k + 1) % n]!, segment), inside);
    }
  }
  const end = leg.length - 1, foot = piece.vertex([0.114, 0.27, -0.004], shin);
  for (let k = 0; k < n; k++) piece.tri(l(end, k, legPanel(k)), l(end, k + 1, legPanel(k)), foot, LEGS.cloth, [0.114, 0.32, -0.004]);
  return piece;
}

// ---- arms ---------------------------------------------------------------------------------------------------------

/** Where the arm rings' points start round (degrees): never a corner on the outside, which shows on the shoulder's silhouette. */
const ARM_PHASE = 22.5;
/** The left arm: a tube from the deltoid's dome inside the shoulder down into the glove; three loops at the elbow, a rubber gusset round them. */
function armLeft(): Piece {
  const piece = new Piece("arm", CLOTH);
  const shoulder = at("UpperArm.L"), elbow = at("Forearm.L"), wrist = at("Hand.L");
  const upper = sub(elbow, shoulder), lower = sub(wrist, elbow);
  const clav = rigid("Clavicle.L"), ua = rigid("UpperArm.L"), fa = rigid("Forearm.L");
  const onUpper = (t: number) => add(shoulder, scale(upper, t));
  const onLower = (t: number) => add(elbow, scale(lower, t));
  // Deltoid wider across the front–back than the side; bicep full at the front; forearm swelling under the elbow.
  const r = (side: number, front: number, back = front) => superellipse(side, front, back, 2.3);
  const ring = (centre: V3, axis: V3, radius: Radius, w: Weights): Ring =>
    ({ points: ringAround(centre, axis, SIDES, radius, { phase: ARM_PHASE * DEG }), weights: w });
  const rings: Ring[] = [
    ring(onUpper(-0.08), upper, r(0.054, 0.06), blend(clav, ua, 0.4)),
    ring(onUpper(0.02), upper, r(0.08, 0.084, 0.08), blend(clav, ua, 0.7)),
    ring(onUpper(0.25), upper, r(0.078, 0.082, 0.077), ua),
    ring(onUpper(0.55), upper, r(0.072, 0.079, 0.07), ua),
    ring(onUpper(0.84), upper, r(0.062, 0.066, 0.06), blend(ua, fa, 0.2)),
    ring(onUpper(1), upper, r(0.06, 0.061, 0.063), blend(ua, fa, 0.5)),
    ring(onLower(0.12), lower, r(0.063, 0.064, 0.066), blend(ua, fa, 0.8)),
    ring(onLower(0.35), lower, r(0.066, 0.068, 0.066), fa),
    ring(onLower(0.8), lower, r(0.05, 0.052, 0.05), fa),
  ].map(settle);
  // The elbow's rubber gusset is a bellows: three round ribs between the sleeve's cloth, so the arm bends at a
  // working joint rather than a painted band. The sleeve's cloth is sewn from panels as the body's is (PANEL); the
  // rubber is moulded round, its puff fading out where the cloth meets it.
  const ELBOW = { from: 4, to: 6, ribs: 3, rise: 0.0045 } as const;
  const bellows = (span: number) => span === ELBOW.from || span === ELBOW.from + 1;
  const relief = (ring: number, segment: number) => {
    if (ring > ELBOW.from && ring < ELBOW.to)
      return ELBOW.rise * Math.abs(Math.sin(Math.PI * ELBOW.ribs * (ring - ELBOW.from) / (ELBOW.to - ELBOW.from))) ** 0.6;
    const fade = smoothstep(Math.min(Math.abs(ring - ELBOW.from), Math.abs(ring - ELBOW.to)) / 0.4);
    return fade * PANEL.puff * Math.sin(Math.PI * (segment - Math.floor(segment)));
  };
  smoothTube(piece, rings, ring => (bellows(ring) ? BODY.strapRubber : BODY.cloth), AROUND,
    span => (bellows(span) ? 0.0035 : STEP),
    { startDome: 0.008, endDome: 0.01, displace: relief, flat: PANEL.flat, panel: (span, segment) => (bellows(span) ? undefined : segment) });
  return piece;
}

// ---- neck ---------------------------------------------------------------------------------------------------------

/** The neck's rings: where each sits along it (0 its root, 1 the head's joint) and its weights, chest to head. */
const NECK_RINGS: readonly (readonly [t: number, w: Weights])[] = [-0.9, -0.4, 0.3, 1.2].map(t =>
  [t, t > 1 ? blend(rigid("Neck"), rigid("Head"), 0.6) : across(CHEST, rigid("Neck"), t, 0, 0.4)]);
/** The neck's surface weights at height y: its rings', linear between them as the skinned mesh carries them. */
export function neckWeights(y: number): Weights {
  const base = at("Neck")[1], t = (y - base) / (at("Head")[1] - base);
  const next = NECK_RINGS.findIndex(([ring]) => ring > t), k = next < 0 ? NECK_RINGS.length - 2 : Math.max(0, next - 1);
  const [ta, wa] = NECK_RINGS[k]!, [tb, wb] = NECK_RINGS[k + 1]!;
  return blend(wa, wb, Math.max(0, Math.min(1, (t - ta) / (tb - ta))));
}

// ---- on the body --------------------------------------------------------------------------------------------------

/**
 * The suit's torso surface at height `y` (the pelvis ring at 0.98 up to the collar) and angle `deg` from the front
 * (positive toward the left, negative the right), `lift` metres proud of it: where straps, the belt and the pack lie,
 * with the weights of the cloth under them (the weight transfer for everything worn on the torso).
 */
export function onTorso(y: number, deg: number, lift = 0): { p: V3; w: Weights; out: V3 } {
  const i = Math.max(0, Math.min(TORSO.length - 2, TORSO.findIndex((_, k) => k + 1 < TORSO.length && y <= TORSO[k + 1]!.y)));
  const a = TORSO[i]!, b = TORSO[i + 1]!, t = Math.max(0, Math.min(1, (y - a.y) / (b.y - a.y)));
  const theta = Math.abs(deg) * DEG, mirror = deg < 0;
  const point = (s: Station): V3 => {
    const [rs, rf] = superellipse(s.side + lift, s.front + lift, s.back + lift, s.n)(theta);
    return [Math.sin(theta) * rs, s.y, s.z + Math.cos(theta) * rf];
  };
  const weight = (s: Station): Weights => (typeof s.w === "function" ? s.w(Math.abs(deg)) : s.w);
  // Between stations on the same smooth curve the cloth's loft takes (refine), so what lies on it meets it.
  const pa = point(a), pb = point(b);
  const before = i > 0 ? point(TORSO[i - 1]!) : sub(scale(pa, 2), pb), after = i + 2 < TORSO.length ? point(TORSO[i + 2]!) : sub(scale(pb, 2), pa);
  const p = catmull(before, pa, pb, after, t), w = collared(y, blend(weight(a), weight(b), t));
  const centre: V3 = [0, p[1], a.z + (b.z - a.z) * t];
  const out = sub(p, centre);
  return mirror ? { p: [-p[0], p[1], p[2]], w: w.map(([bone, v]) => [bone.replace(/\.L$/, ".R"), v] as const), out: [-out[0], 0, out[2]] } : { p, w, out: [out[0], 0, out[2]] };
}

/** Each bone's capsules (PERSON_COLLIDERS) at rest, its own or (a bone with none) its nearest ancestor's: a body bone's volume. */
const VOLUME: ReadonlyMap<string, readonly { a: V3; b: V3; r: number }[]> = new Map(BONES.map(({ name }) => {
  let owner: string | null = name;
  while (owner && !PERSON_COLLIDERS.some(c => c.bone === owner)) owner = BONES.find(bone => bone.name === owner)!.parent;
  const origin = owner ? REST.get(owner)! : [0, 0, 0] as V3;
  return [name, PERSON_COLLIDERS.filter(c => c.bone === owner).map(c => ({ a: add(origin, c.a), b: add(origin, c.b), r: c.r }))];
}));
/**
 * `p` riding the one bone of `w` pulled onto that bone's volume where it lies outside it (along the line from the
 * nearest capsule's axis); a point blended over bones rides the surface between them and stays. So the cloth sits on
 * the body's volume: nothing riding one bone stands proud of that bone's own surface.
 */
function onVolume(p: V3, w: Weights): V3 {
  const used = w.filter(([, weight]) => weight > 1e-4);
  if (used.length !== 1) return p;
  let best: { axis: V3; out: number; r: number } | null = null;
  for (const { a, b, r } of VOLUME.get(used[0]![0])!) {
    const ab = sub(b, a), s = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1))), axis = add(a, scale(ab, s));
    const out = length(sub(p, axis)) - r;
    if (!best || out < best.out) best = { axis, out, r };
  }
  return best && best.out > 0 ? add(best.axis, scale(unit(sub(p, best.axis)), best.r)) : p;
}

/** The suit's cloth: the torso and legs as one loft (jacket above the waist, trousers below), both arms and the neck. */
export function bodyCloth(): Piece[] {
  const arm = armLeft();
  return [bodyHalf().symmetric(), arm.append(arm.mirrored())];
}
