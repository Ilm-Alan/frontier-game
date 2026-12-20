// What the suit wears over its cloth: the jacket's shoulder pads and zip; the pockets sewn on its chest, thighs and
// hips; the gauntlet gloves with their wrist seals; the trousers' knee pads; the belt over the waist; the gaitered boots; and a
// small hard-shell pack high on the back, clear of the arms and the hips, strapped on and breathing into the helmet
// through two hoses. Worn pieces take the weights of the body under them (body.ts onTorso, the boot shaft and forearm
// here); hard pieces (enamel, glass, glow) ride one bone, so none of them bends; the hoses bend from chest to head.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import {
  add, addMesh, at, blend, block, clamp01, cross, DEG, dot, hull, lerp, pair, Piece, pointsHull, refine, rigid, ringAround, rod, rounded, scale,
  smoothstep, smoothTube, solid, sub, superellipse, tube, unit, type Ring, type Surface, type V3, type Weights,
} from "../kit";
import { neckWeights, onLeg, onTorso } from "./body";
import { HOSE_SOCKET } from "./helmet";
import { BODY, BOOTS, GLOVES, GRIP, KNEES, LEGS, LIGHTS, PACK, SHOULDERS } from "./paints";

const FACETED = 22;
const SMOOTH = 55;
/** Worn leather and cloth: smooth over the refined rings, an edge where a cap or a seal ring turns. */
const SUPPLE = 40;
/** Cuts a span of a limb's authored rings gets round (refine). */
const AROUND = 4;
/** Cloth and leather sewn from panels, as the body's (body.ts PANEL): how flat each lies, how far it puffs out. */
const SEWN = { flat: 0.85, puff: 0.0015 } as const;
/** Points round a limb's ring: a cuff, a boot's shaft and foot. */
const LIMB = 8;
/** Points round the glove's palm, fingers and thumb, set off the axes so the back of the hand and the palm lie flat. */
const PALM = 8;
const PALM_PHASE = Math.PI / PALM;
const CHEST = rigid("Chest");
const FOREARM = rigid("Forearm.L"), HAND = rigid("Hand.L"), FINGERS = rigid("Fingers.L"), FINGERTIPS = rigid("Fingertips.L"), THUMB = rigid("Thumb.L");
/**
 * The four gloved fingers, index (toward the thumb, +z) to little: each one's centre `across` the hand, its half
 * `width` across and half `thick`ness through (palm to back), its `length` from the knuckle. Every one bends at the
 * knuckle (`Fingers`) and at the fingertips' joint (`Fingertips`), the little finger's distal part the shortest.
 */
const FINGER_SET = [
  { across: 0.04, width: 0.0125, thick: 0.0145, length: 0.09 },
  { across: 0.0135, width: 0.013, thick: 0.015, length: 0.096 },
  { across: -0.0135, width: 0.0125, thick: 0.0145, length: 0.091 },
  { across: -0.039, width: 0.0112, thick: 0.013, length: 0.076 },
] as const;
const SHIN = rigid("Shin.L"), FOOT = rigid("Foot.L"), TOE = rigid("Toe.L");

/** Whether a surface is hard: enamel plate, glass, a lit lens. Every hard part rides one bone whole. */
const hard = (s: Surface): boolean => s.family === "enamel" || s.family === "glass" || s.family === "glow";

/** A strap `width` wide and `thick` thick on the torso along `path` (height, degrees), `lift` proud. */
function torsoStrap(piece: Piece, path: readonly (readonly [y: number, deg: number])[], width: number, lift: number, s: Surface, thick = 0.006): void {
  const metresPerDegree = 0.17 * DEG;
  const rows: Ring[] = path.map(([y, deg], i) => {
    const [ya, da] = path[Math.max(0, i - 1)]!, [yb, db] = path[Math.min(path.length - 1, i + 1)]!;
    const dy = yb - ya, dd = (db - da) * metresPerDegree, l = Math.hypot(dy, dd) || 1;
    const ay = (-dd / l) * width / 2, ad = (dy / l) * width / 2 / metresPerDegree;
    const on = [[y + ay, deg + ad, lift], [y + ay, deg + ad, lift + thick], [y - ay, deg - ad, lift + thick], [y - ay, deg - ad, lift]] as const;
    const placed = on.map(([py, pd, pl]) => onTorso(py, pd, pl));
    return { points: placed.map(a => a.p), weights: placed.map(a => a.w) };
  });
  tube(piece, rows, s);
}

/**
 * A plain box on `centre` facing `normal` (level across it, upright; or its height along `up`, square to the normal):
 * `half` its depth along the normal, its height and its width; its outer face `taper` metres smaller all round, a
 * chamfered edge. Eight corners: a small fitting costs a box's vertices, not a rounded hull's.
 */
function facing(centre: V3, normal: V3, [depth, high, wide]: V3, taper = 0, up?: V3): Manifold {
  const across = unit(cross(up ?? [0, 1, 0], normal)), height: V3 = up ? unit(cross(normal, across)) : [0, 1, 0];
  return pointsHull([-1, 1].flatMap(a => [-1, 1].flatMap(b => [-1, 1].map(c => {
    const shrink = a > 0 ? taper : 0;
    return add(centre, add(add(scale(normal, a * depth), scale(height, b * (high - shrink))), scale(across, c * (wide - shrink))));
  }))));
}

// ---- the jacket ---------------------------------------------------------------------------------------------------

/** How far proud of the jacket's cloth its zip lies. */
const KIT_LIFT = 0.006;
const SHOULDER = at("UpperArm.L");

/**
 * A curved plate between two grids of points (its outer face and its inner, rows by columns), the walls closing it
 * round its border; each face looks away from (outer) or toward (inner) the axis point of its row. `s` paints it whole
 * or by the band between row i and i + 1 (a worn lip).
 */
function curvedPlate(piece: Piece, outer: readonly V3[][], inner: readonly V3[][], axes: readonly V3[], s: Surface | ((band: number) => Surface), w: Weights): void {
  const rows = outer.length, cols = outer[0]!.length, paint = typeof s === "function" ? s : () => s;
  const O = outer.map(row => row.map(p => piece.vertex(p, w))), I = inner.map(row => row.map(p => piece.vertex(p, w)));
  for (let i = 0; i + 1 < rows; i++) {
    const axis = lerp(axes[i]!, axes[i + 1]!, 0.5);
    for (let k = 0; k + 1 < cols; k++) {
      piece.quad(O[i]![k]!, O[i]![k + 1]!, O[i + 1]![k + 1]!, O[i + 1]![k]!, paint(i), axis);
      const mid = scale(add(add(inner[i]![k]!, inner[i]![k + 1]!), add(inner[i + 1]![k + 1]!, inner[i + 1]![k]!)), 0.25);
      piece.quad(I[i]![k]!, I[i]![k + 1]!, I[i + 1]![k + 1]!, I[i + 1]![k]!, paint(i), add(mid, sub(mid, axis)));
    }
  }
  // The border, round the grid, each wall facing away from the plate's next row or column in.
  const wall = (a: [number, number], b: [number, number], inward: [number, number], band: number) => {
    const between = (g: readonly V3[][], [i, k]: [number, number]) => g[i]![k]!;
    const toward = scale(add(add(between(outer, inward), between(inner, inward)), add(between(outer, a), between(inner, a))), 0.25);
    piece.quad(O[a[0]]![a[1]]!, O[b[0]]![b[1]]!, I[b[0]]![b[1]]!, I[a[0]]![a[1]]!, paint(band), toward);
  };
  for (let k = 0; k + 1 < cols; k++) { wall([0, k], [0, k + 1], [1, k], 0); wall([rows - 1, k], [rows - 1, k + 1], [rows - 2, k], rows - 2); }
  for (let i = 0; i + 1 < rows; i++) { wall([i, 0], [i + 1, 0], [i, 1], i); wall([i, cols - 1], [i + 1, cols - 1], [i, cols - 2], i); }
}

/**
 * The jacket's kit: the shoulder pads, the brass zip up the front, and the neck's seal ring the helmet's jaw closes
 * round.
 */
function jacketKit(): Piece {
  const kit = new Piece("jacket-kit", 40);
  // Shoulder pads: two curved enamel lames hugging each deltoid round the outside of the shoulder, front to back, a
  // domed cap closing over the shoulder's point and a lame under its lower edge, seated on a dark padded liner that
  // shows round their edges, and held by a strap round the upper arm. Rigid on the upper arm (they swing and lift with
  // the arm, never bend).
  const ELBOW_L = at("Forearm.L"), upper = sub(ELBOW_L, SHOULDER);
  type Section = readonly [t: number, side: number, front: number, back: number];
  const lame = (sections: readonly Section[], from: number, to: number, out: number, thick: number, s: Surface) => {
    // The sleeve's frame puts +90° on the inside of the arm: the outside is −90°.
    const angles = Array.from({ length: 13 }, (_, k) => (from + ((to - from) * k) / 12) * DEG);
    const grid = (lift: number) => sections.map(([t, side, front, back]) =>
      ringAround(add(SHOULDER, scale(upper, t)), upper, angles.length, superellipse(side + lift, front + lift, back + lift, 2.3), { angles }));
    const axes = sections.map(([t]) => add(SHOULDER, scale(upper, t)));
    for (const side of [1, -1]) {
      const flip = (g: V3[][]) => (side > 0 ? g : g.map(row => row.map(([x, y, z]): V3 => [-x, y, z])));
      curvedPlate(kit, flip(grid(out + thick)), flip(grid(out)), side > 0 ? axes : axes.map(([x, y, z]): V3 => [-x, y, z]), s,
        rigid(side > 0 ? "UpperArm.L" : "UpperArm.R"));
    }
  };
  lame([[-0.185, 0.016, 0.018, 0.018], [-0.14, 0.042, 0.046, 0.045], [-0.08, 0.062, 0.067, 0.065], [-0.02, 0.075, 0.079, 0.076],
    [0.05, 0.08, 0.084, 0.08], [0.16, 0.08, 0.084, 0.079]], -214, 34, 0, 0.005, BODY.liner);
  lame([[-0.17, 0.02, 0.022, 0.022], [-0.13, 0.044, 0.048, 0.047], [-0.08, 0.062, 0.067, 0.065], [-0.02, 0.075, 0.079, 0.076],
    [0.05, 0.08, 0.084, 0.08], [0.13, 0.08, 0.084, 0.079]], -200, 20, 0.005, 0.01, SHOULDERS);
  lame([[0.12, 0.078, 0.082, 0.077], [0.2, 0.078, 0.082, 0.077], [0.27, 0.077, 0.081, 0.076]], -185, 5, 0.003, 0.008, SHOULDERS);
  const strap = new Piece("arm-strap", 40);
  limbStrap(strap, add(SHOULDER, scale(upper, 0.33)), upper, 0.012, [0.076, 0.081, 0.075], 0.006, BODY.strap, BODY.metal, rigid("UpperArm.L"));
  kit.append(strap).append(strap.mirrored());
  // The seal ring: a brass collar round the neck's root, riding the neck.
  const neck = at("Neck");
  tube(kit, ([[1.52, 0.082, 0.078, 0.086], [1.53, 0.084, 0.08, 0.088], [1.545, 0.075, 0.071, 0.078]] as const).map(([y, side, front, back]) => ({
    points: ringAround([0, y, neck[2]], [0, 1, 0], 16, superellipse(side, front, back, 2.2)), weights: neckWeights(y),
  })), BODY.metal, { capStart: false, capEnd: false });
  torsoStrap(kit, [1.11, 1.2, 1.3, 1.39].map(y => [y, 0] as const), 0.014, KIT_LIFT, BODY.metal, 0.004);
  return kit;
}

// ---- the pockets --------------------------------------------------------------------------------------------------

/** A point on worn cloth at (u across, v down, each 0 to 1 over a pocket), `lift` proud of it, with the weights there. */
type Mount = (u: number, v: number, lift: number) => { p: V3; w: Weights };

/** A brass snap: a disc `r` round and `h` high standing on `centre`, its face to `normal`. */
function snap(centre: V3, normal: V3, r: number, h: number): Manifold {
  const { Manifold } = manifold(), n = unit(normal);
  return Manifold.cylinder(h, r, r * 0.8, 20).rotate([-Math.asin(n[1]) / DEG, Math.atan2(n[0], n[2]) / DEG, 0]).translate(centre);
}

/**
 * A sewn patch pocket on `mount`: a padded body `deep` proud at its middle and `edge` at its sewn edge, and over its
 * top a flap (down to `flap` of its height, cut to a point `tip` lower at its middle) a little wider than the pocket,
 * closed by a brass snap at its point. `axis(v)` is a point inside the limb at that row (which way is in).
 */
function pocket(piece: Piece, mount: Mount, axis: (v: number) => V3, body: Surface, cover: Surface,
  { deep = 0.006, edge = 0.0025, flap = 0.36, tip = 0.08 }: { deep?: number; edge?: number; flap?: number; tip?: number } = {}): void {
  const cols = 14, rows = 12, w = mount(0.5, 0.5, 0).w;
  const lift = (u: number, v: number) => {
    const cu = Math.min(1, Math.max(0, u)), cv = Math.min(1, Math.max(0, v));
    return edge + (deep - edge) * (Math.sin(Math.PI * cu) * Math.sin(Math.PI * cv)) ** 0.3;
  };
  const grid = (u0: number, u1: number, v0: number, v1: (u: number) => number, at: (u: number, v: number) => number) =>
    Array.from({ length: rows + 1 }, (_, i) => Array.from({ length: cols + 1 }, (_, k) => {
      const u = u0 + ((u1 - u0) * k) / cols, v = v0 + ((v1(u) - v0) * i) / rows;
      return mount(u, v, at(u, v)).p;
    }));
  const axes = (v1: number) => Array.from({ length: rows + 1 }, (_, i) => axis((v1 * i) / rows));
  curvedPlate(piece, grid(0, 1, 0, () => 1, lift), grid(0, 1, 0, () => 1, () => -0.002), axes(1), body, w);
  const bottom = (u: number) => flap + tip * (1 - Math.abs(2 * u - 1));
  curvedPlate(piece, grid(-0.04, 1.04, -0.05, bottom, (u, v) => lift(u, v) + 0.0035), grid(-0.04, 1.04, -0.05, bottom, (u, v) => lift(u, v) + 0.0006),
    axes(flap), cover, w);
  const at = mount(0.5, bottom(0.5) - 0.045, lift(0.5, bottom(0.5)) + 0.0035), inward = axis(bottom(0.5));
  solid(piece, snap(at.p, sub(at.p, inward), 0.0055, 0.003), BODY.metal, at.w, 40);
}

/**
 * The suit's pockets, sewn where a worker reaches: one on each side of the chest below the pack's straps, its flap in
 * the jacket's accent; a cargo pocket on the front of each thigh, clear of the trousers' side stripe; and a deep pouch
 * on each hip, hung on the belt.
 */
function pockets(): Piece {
  return pair("pockets", SUPPLE, piece => {
    const chest = { top: 1.355, bottom: 1.25, from: 9, to: 27 };
    pocket(piece, (u, v, lift) => onTorso(chest.top + (chest.bottom - chest.top) * v, chest.from + (chest.to - chest.from) * u, lift),
      v => [0, chest.top + (chest.bottom - chest.top) * v, -0.01], BODY.cloth, BODY.accent);
    const thigh = { top: 0.77, bottom: 0.6, from: 30, to: 82 };
    pocket(piece, (u, v, lift) => onLeg(thigh.top + (thigh.bottom - thigh.top) * v, thigh.from + (thigh.to - thigh.from) * u, lift),
      v => [0.106, thigh.top + (thigh.bottom - thigh.top) * v, 0.01], LEGS.pouch, LEGS.accent, { deep: 0.008, flap: 0.3, tip: 0.06 });
    const hip = { top: 1.1, bottom: 0.982, from: 30, to: 58 };
    pocket(piece, (u, v, lift) => onTorso(hip.top + (hip.bottom - hip.top) * v, hip.from + (hip.to - hip.from) * u, lift),
      v => [0, hip.top + (hip.bottom - hip.top) * v, -0.01], LEGS.pouch, LEGS.accent, { deep: 0.04, edge: 0.028, flap: 0.4, tip: 0.05 });
  });
}

// ---- the gloves ---------------------------------------------------------------------------------------------------

/** Along the left forearm, `t` of the way from the elbow to the wrist; the forearm's weights blending into the hand. */
const ELBOW = at("Forearm.L"), WRIST = at("Hand.L"), LOWER = sub(WRIST, ELBOW);
const onLower = (t: number): V3 => add(ELBOW, scale(LOWER, t));
const cuffWeights = (t: number): Weights => blend(FOREARM, HAND, 0.25 * smoothstep((t - 0.85) / 0.12));
/** The outside of the left forearm (away from the body, the back of the hand's side). */
const OUTSIDE = unit([1, 0.03, 0]);

/**
 * A gauntlet's cuff: rings at `t` along the forearm (half-width, front depth, the surface up to the next ring). A cuff
 * with any hard ring rides the forearm whole, moulded round; a cloth or leather one blends into the hand at the wrist
 * and is sewn from panels, crisp at their seams, as the sleeve is.
 */
function cuff(piece: Piece, rings: readonly (readonly [t: number, side: number, front: number, s: Surface])[]): void {
  const plate = rings.some(([, , , s]) => hard(s));
  smoothTube(piece, rings.map(([t, side, front]) => ({
    points: ringAround(onLower(t), LOWER, LIMB, superellipse(side, front, front, 2.4), { phase: (180 / LIMB) * DEG }),
    weights: plate ? FOREARM : cuffWeights(t),
  })), ring => rings[ring]![3], AROUND, 0.01, {
    startDome: -0.02, endDome: -0.01,
    ...(plate ? {} : { flat: SEWN.flat, panel: (_: number, segment: number) => segment, displace: (_: number, segment: number) => SEWN.puff * Math.sin(Math.PI * (segment % 1)) }),
  });
}
/**
 * The left glove's hand: the palm from inside the cuff to the knuckles; four fingers from them, each a little bowed
 * toward the palm, swelling at its knuckle and its joint and slimmer between, so the fingers part and a fist shows
 * them one by one, creased where they bend (weights blended across each joint so it folds rather than kinks) and
 * rounded off blunt, a rubber pad on each fingertip's palm side; a short, thick thumb; a moulded rubber guard over
 * each knuckle and each middle joint, and a grip pad on the palm. The palm is the hand's −x (away from OUTSIDE).
 *
 * With one rubber bar across all four knuckles and fingers nearly touching, a fist read as a mitten.
 */
function gloveHand(piece: Piece, s: Surface, bulk: number): void {
  const knuckle = at("Fingers.L"), joint = at("Fingertips.L"), thumb = at("Thumb.L");
  const palmAxis = sub(knuckle, WRIST), along = unit(sub(joint, knuckle)), bend = Math.hypot(...sub(joint, knuckle));
  const ring = (centre: V3, axis: V3, side: number, front: number, n: number) =>
    ringAround(centre, axis, PALM, superellipse(side * bulk, front * bulk, front * bulk, n), { phase: PALM_PHASE });
  const palmRing = (t: number, side: number, front: number, w: Weights): Ring =>
    ({ points: ring(lerp(WRIST, knuckle, t), palmAxis, side, front, 2.8), weights: w });
  smoothTube(piece, [
    palmRing(-0.1, 0.034, 0.05, blend(HAND, FOREARM, 0.25)), palmRing(0.35, 0.038, 0.058, HAND), palmRing(0.85, 0.035, 0.058, blend(HAND, FINGERS, 0.15)),
    palmRing(1.02, 0.03, 0.056, blend(HAND, FINGERS, 0.4)),
  ], s, AROUND, 0.01, { endDome: 0.004 });
  for (const { across, width: full, thick, length: reach } of FINGER_SET) {
    // `d` metres from the knuckle along the finger, drawn `bow` toward the palm, `size` of its section. The finger's
    // length grows with the glove's bulk; its creases stay on the joints, which the skeleton places.
    const width = full * 0.86;
    const fingerRing = (d: number, bow: number, size: number, w: Weights): Ring => ({
      points: ring(add(add(knuckle, scale(along, d)), [-bow * bulk, 0, across * bulk]), along, thick * size, width * size, 2.4), weights: w,
    });
    smoothTube(piece, [
      fingerRing(-0.014 * bulk, 0, 1.05, blend(HAND, FINGERS, 0.4)), fingerRing(0.004 * bulk, 0.001, 1.1, FINGERS),
      fingerRing(0.02 * bulk, 0.002, 0.94, FINGERS),
      fingerRing(bend - 0.008, 0.003, 0.95, blend(FINGERS, FINGERTIPS, 0.2)), fingerRing(bend, 0.0035, 1.03, blend(FINGERS, FINGERTIPS, 0.5)),
      fingerRing(bend + 0.008, 0.004, 0.95, blend(FINGERS, FINGERTIPS, 0.8)),
      fingerRing((reach - 0.016) * bulk, 0.006, 0.93, FINGERTIPS), fingerRing((reach - 0.004) * bulk, 0.007, 0.7, FINGERTIPS),
    ], s, 2, 0.004, { endDome: 0.004, startDome: -0.008 });
    // The guards on the back and the grip pad on the fingertip's palm side, moulded rubber wrapped round the finger at
    // its joints. Stood upright as the wall plates are, they jutted off a curled finger like teeth; as flat boxes along
    // the finger they still read as tiles stuck on, and a fingertip's pad poked out past the thumb curled over it.
    const out = unit(sub(OUTSIDE, scale(along, dot(OUTSIDE, along)))), side = unit(cross(along, out));
    const wrap = (d: number, bow: number, size: number, long: number, face: 1 | -1, s: Surface, w: Weights) => {
      const rows = [-1, -0.5, 0, 0.5, 1].map(r => d + r * long), angles = Array.from({ length: 9 }, (_, k) => (-75 + (150 * k) / 8) * DEG);
      const axis = (at: number) => add(add(knuckle, scale(along, at)), [-bow * bulk, 0, across * bulk]);
      const grid = (lift: number) => rows.map((at, i) => {
        const swell = lift > 0 ? Math.sin((Math.PI * (i + 0.6)) / (rows.length + 0.2)) ** 0.5 : 1;
        return angles.map(a => add(axis(at), add(scale(out, face * Math.cos(a) * (thick * size * bulk + lift * swell)), scale(side, Math.sin(a) * (width * size * bulk + lift * swell)))));
      });
      curvedPlate(piece, grid(0.0028), grid(-0.0006), rows.map(axis), s, w);
    };
    wrap(0.005 * bulk, 0.001, 1.1, 0.0055, 1, GRIP.knuckle, FINGERS);
    wrap(bend, 0.0035, 1.03, 0.0045, 1, GRIP.knuckle, FINGERTIPS);
    wrap((reach - 0.017) * bulk, 0.006, 0.93, 0.006, -1, GRIP.palm, FINGERTIPS);
  }
  const thumbTip = add(thumb, scale([-0.012, -0.05, 0.022], bulk)), thumbAxis = sub(thumbTip, thumb);
  smoothTube(piece, ([[-0.2, 0.022, 0.024], [0.45, 0.023, 0.025], [0.82, 0.02, 0.022], [1, 0.014, 0.016]] as const).map(([t, side, front]) => ({
    points: ring(lerp(thumb, thumbTip, t), thumbAxis, side, front, 2.2),
    weights: t < 0 ? blend(HAND, THUMB, 0.4) : THUMB,
  })), s, 2, 0.006, { endDome: 0.005 });
  solid(piece, facing(add(lerp(WRIST, knuckle, 0.62), [0.039 * bulk, 0, 0]), OUTSIDE, [0.004, 0.016, 0.03 * bulk], 0.003), GRIP.knuckle, HAND, FACETED);
  solid(piece, facing(add(lerp(WRIST, knuckle, 0.5), [-0.036 * bulk, 0, 0]), scale(OUTSIDE, -1), [0.0035, 0.022, 0.03 * bulk], 0.002), GRIP.palm, HAND);
}

/**
 * The gauntlet gloves: a flared cuff of the body's cloth over the sleeve with its accent band, the leather glove, and
 * where the glove meets the cuff a brass bayonet seal ring with its locking lug on the outside.
 */
function gloves(): Piece {
  return pair("gloves", SUPPLE, piece => {
    cuff(piece, [[0.3, 0.078, 0.084, BODY.accent], [0.36, 0.088, 0.094, BODY.cloth], [0.6, 0.084, 0.09, BODY.cloth], [0.8, 0.07, 0.074, GLOVES], [0.97, 0.064, 0.068, GLOVES]]);
    cuff(piece, [[0.755, 0.08, 0.084, BODY.metal], [0.785, 0.081, 0.085, BODY.metal], [0.81, 0.078, 0.082, BODY.metal]]);
    solid(piece, facing(add(onLower(0.78), scale(OUTSIDE, 0.083)), OUTSIDE, [0.006, 0.012, 0.01], 0.002), BODY.metal, FOREARM, FACETED);
    gloveHand(piece, GLOVES, 1.14);
  });
}

// ---- the knee pads ------------------------------------------------------------------------------------------------

/** A strap round a limb at `centre` across `axis`: a band `half` tall standing `thick` off the radii, its buckle on the outside (+x). */
function limbStrap(piece: Piece, centre: V3, axis: V3, half: number, radius: readonly [side: number, front: number, back: number], thick: number,
  s: Surface, buckle: Surface, w: Weights): void {
  const along = scale(unit(axis), half), [side, front, back] = radius;
  const ring = (c: V3, out: number): Ring => ({ points: ringAround(c, axis, 28, superellipse(side + out, front + out, back + out, 2.2)), weights: w });
  const low = sub(centre, along), high = add(centre, along);
  tube(piece, [ring(low, 0), ring(low, thick), ring(high, thick), ring(high, 0), ring(low, 0)], s, { capStart: false, capEnd: false });
  solid(piece, block(add(centre, [side + thick + 0.003, 0, 0]), [0.004, half + 0.004, 0.012], 0.002), buckle, w);
}

/**
 * The knee pads, riding the shin whole: a domed enamel cap following the knee's front round 130°, moulded thick over
 * the knee and thinning to a rounded edge, a pressed rib across it at the joint; seated on a dark padded liner that
 * shows round its edge, strapped to the leg under the knee (on the shin) and over it (on the thigh). The cap stops
 * short above so the thigh folds clear of it; its lowest band, the lip a kneeling worker puts down, is a touch darker.
 */
function kneePads(): Piece {
  return pair("knee-pads", SUPPLE, piece => {
    const knee = at("Shin.L"), foot = at("Foot.L"), shin = sub(foot, knee);
    // Rows down the knee: (height off the joint, front radius, side radius); a dome standing ~1.5 cm off the knee,
    // refined three rows a span on a smooth curve, and 24 columns round.
    const authored: V3[] = [[0.055, 0.084, 0.076], [0.025, 0.094, 0.082], [-0.005, 0.097, 0.084], [-0.035, 0.092, 0.08], [-0.065, 0.082, 0.072]];
    const fine = refine({ points: authored, weights: authored.map(() => SHIN) }, () => 3);
    const rows = fine.strand.points, lip = authored.length - 2, columns = 24;
    const grid = (from: number, to: number, grow: number, out: (i: number, k: number) => number) => rows.map(([dy, front, side], i) => {
      const reach = i === 0 ? grow : i === rows.length - 1 ? -grow : 0;
      return Array.from({ length: columns + 1 }, (_, k): V3 => {
        const a = (from + ((to - from) * k) / columns) * DEG, o = out(i, k);
        return add(knee, [Math.sin(a) * (side + o), dy + reach, Math.cos(a) * (front + o)]);
      });
    });
    // The cap's thickness: 4 mm at its edge, 12 mm over the knee, and a rib 2.5 mm proud across the joint's row.
    const ribRow = (rows.length - 1) * 0.45;
    const moulded = (i: number, k: number) => {
      const across = Math.sin((Math.PI * k) / columns), down = Math.sin((Math.PI * i) / (rows.length - 1));
      return 0.004 + 0.008 * (across * down) ** 0.3 + 0.0025 * Math.exp(-(((i - ribRow) / 0.9) ** 2)) * across ** 0.5;
    };
    const axes = rows.map(([dy]) => add(knee, [0, dy, 0]));
    curvedPlate(piece, grid(-65, 65, 0, moulded), grid(-65, 65, 0, () => 0), axes, band => (fine.source[band] === lip ? KNEES.lip : KNEES.cap), SHIN);
    curvedPlate(piece, grid(-76, 76, 0.01, () => -0.004), grid(-76, 76, 0.01, () => -0.01), axes, BODY.liner, SHIN);
    limbStrap(piece, lerp(knee, foot, 0.16), shin, 0.012, [0.068, 0.072, 0.078], 0.006, LEGS.strap, LEGS.metal, SHIN);
    limbStrap(piece, add(knee, [-0.002, 0.085, 0]), sub(knee, at("Thigh.L")), 0.012, [0.08, 0.09, 0.076], 0.006, LEGS.strap, LEGS.metal, rigid("Thigh.L"));
  });
}

// ---- the belt -----------------------------------------------------------------------------------------------------

/** The legs' accent band over the waist and a buckle at the front (its pouches are sewn on, pockets). */
function belt(): Piece {
  const piece = new Piece("belt", SUPPLE);
  const columns = 64, degs = Array.from({ length: columns }, (_, k) => -180 + (k * 360) / columns);
  const ring = (y: number, lift: number): Ring => {
    const placed = degs.map(deg => onTorso(y, deg, lift));
    return { points: placed.map(a => a.p), weights: placed.map(a => a.w) };
  };
  const low = 1.042, high = 1.104, inner = 0.006, outer = 0.018;
  tube(piece, [ring(low, inner), ring(low, outer), ring(high, outer), ring(high, inner), ring(low, inner)], LEGS.accent, { capStart: false, capEnd: false });
  const { Manifold } = manifold(), rounding = 16;
  const [bw, bh] = [0.076, 0.06], front = onTorso((low + high) / 2, 0, outer + 0.006);
  const buckle = Manifold.hull([-1, 1].flatMap(x => [-1, 1].map(y => Manifold.sphere(0.006, rounding).translate(add(front.p, [x * (bw / 2 - 0.006), y * (bh / 2 - 0.006), 0])))))
    .add(Manifold.cube([bw - 0.012, bh - 0.02, 0.012], true).translate(add(front.p, [0, 0, -0.005])));
  const bm = toMesh(buckle, 30);
  addMesh(piece, bm.positions, bm.indices, LEGS.metal, () => front.w);
  return piece;
}

// ---- the boots ----------------------------------------------------------------------------------------------------

/** The boot shaft's axis, ankle to knee, and the weights along it: the shin, blending into the foot over the ankle. */
const ANKLE = at("Foot.L"), KNEE = at("Shin.L"), BALL = at("Toe.L")[2];
const SHAFT_AXIS = sub(KNEE, ANKLE);
const shaftWeights = (y: number): Weights => blend(SHIN, FOOT, smoothstep((0.175 - y) / 0.08));
const shaftCentre = (y: number): V3 => lerp(ANKLE, KNEE, (y - ANKLE[1]) / (KNEE[1] - ANKLE[1]));
const shaftRing = (y: number, side: number, front: number, back: number): Ring =>
  ({ points: ringAround(shaftCentre(y), SHAFT_AXIS, LIMB, superellipse(side, front, back, 2.3)), weights: shaftWeights(y) });

/**
 * The left boot: a plain gaiter of the look rolled over the leather shaft, strapped and buckled at the ankle; the foot
 * heel to toe bending at the ball, its enamel toe cap a shell standing a step proud of the leather; and a dark sole
 * chamfered where it meets the ground. The leg below the knee pad stays calm: the eye belongs on the helmet, the
 * hands and the pack.
 */
function bootLeft(piece: Piece): void {
  const shaft = [
    [0.38, 0.094, 0.098, 0.106, LEGS.cloth], [0.35, 0.09, 0.094, 0.102, LEGS.cloth], [0.26, 0.08, 0.084, 0.092, LEGS.cloth],
    [0.17, 0.076, 0.08, 0.084, BOOTS.leather], [0.13, 0.072, 0.078, 0.078, BOOTS.leather], [0.1, 0.072, 0.08, 0.08, BOOTS.leather],
  ] as const;
  smoothTube(piece, shaft.map(([y, side, front, back]) => shaftRing(y, side, front, back)), ring => shaft[ring]![4], AROUND, 0.014, {
    startDome: -0.03, endDome: -0.02, flat: SEWN.flat, panel: (_, segment) => segment, displace: (_, segment) => SEWN.puff * Math.sin(Math.PI * (segment % 1)),
  });
  limbStrap(piece, shaftCentre(0.205), SHAFT_AXIS, 0.009, [0.079, 0.083, 0.089], 0.004, LEGS.strap, LEGS.metal, shaftWeights(0.205));
  const soleHeight = 0.044, lift = soleHeight - 0.038, widthScale = 1.04;
  const footRing = (z: number, halfWidth: number, top: number, w: Weights): Ring => {
    const x = ANKLE[0] + (z - ANKLE[2]) * 0.06, bottom = soleHeight - 0.004, high = top + lift;
    const mid = (high + bottom) / 2, h = (high - bottom) / 2;
    const points = Array.from({ length: LIMB }, (_, k): V3 => {
      const a = (k / LIMB) * 2 * Math.PI + Math.PI / LIMB, s = Math.sin(a), c = Math.cos(a);
      const r = 1 / Math.pow(Math.abs(s) ** 3 + Math.abs(c) ** 3, 1 / 3);
      return [x + s * halfWidth * widthScale * r, mid + c * h * r, z];
    });
    // Round the ankle the upper rides the shaft's falloff by height, so the heel counter and the instep fold with the
    // ankle instead of swinging into the shin.
    return { points, weights: z <= ANKLE[2] + 0.03 ? points.map(p => shaftWeights(p[1])) : w };
  };
  const toward = (z: number): Weights => blend(FOOT, TOE, clamp01((z - (BALL - 0.06)) / 0.12));
  const feet = [
    [ANKLE[2] - 0.08, 0.05, 0.095], [ANKLE[2] - 0.05, 0.061, 0.13], [ANKLE[2] + 0.03, 0.065, 0.12], [BALL + 0.016, 0.067, 0.09], [BALL + 0.038, 0.068, 0.088],
    [BALL + 0.062, 0.064, 0.084], [BALL + 0.085, 0.05, 0.075],
  ] as const;
  // The toe cap: from its back edge (authored ring capFrom) a shell 2 mm proud, its edge a short bevel.
  const capFrom = 3, CAP = 0.002;
  smoothTube(piece, feet.map(([z, w, top], ring) => footRing(z, w, top, ring >= capFrom ? TOE : toward(z))),
    ring => (ring >= capFrom ? BOOTS.toe : BOOTS.leather), AROUND, span => (span === capFrom - 1 ? 0.004 : 0.012),
    { startDome: 0.006, endDome: 0.01, displace: ring => CAP * smoothstep((ring - (capFrom - 0.12)) / 0.12) });
  // The sole's section: its tread chamfered up into its side walls, the welt's ledge on top.
  const sole = (z: number, halfWidth: number, w: Weights): Ring => {
    const x = ANKLE[0] + (z - ANKLE[2]) * 0.06, h = halfWidth * widthScale, c = 0.005;
    return { points: [[x - h + c, 0, z], [x + h - c, 0, z], [x + h, c, z], [x + h, soleHeight, z], [x - h, soleHeight, z], [x - h, c, z]], weights: w };
  };
  const soles = [[ANKLE[2] - 0.085, 0.046], [ANKLE[2] + 0.03, 0.062], [BALL - 0.02, 0.064], [BALL + 0.03, 0.065], [BALL + 0.092, 0.047]] as const;
  smoothTube(piece, soles.map(([z, h]) => sole(z, h, toward(z))), BOOTS.sole, 1, 0.012, { startDome: 0, endDome: 0.006 });
}

// ---- the pack -----------------------------------------------------------------------------------------------------

/**
 * The pack's frame: from the shoulder blades to the small of the back, narrow enough that an arm swung straight back
 * passes beside it; `front` the back's rearmost point (over the shoulder blades).
 */
const FRAME = { half: 0.12, low: 1.15, high: 1.48, front: -0.145 } as const;
/** How far forward of `front` a pack's shell is built before `onBack` cuts it to the back. */
const REACH = 0.04;
/** How far a pack's front stands off the torso's cloth: 3 mm, 6 mm at its foot. */
const stand = (y: number) => 0.003 + 0.003 * smoothstep((1.3 - y) / 0.07);
/** The heights the body behind the pack is built through (body.ts TORSO's stations, and the pack's foot). */
const KNOTS = [1.06, 1.14, 1.23, 1.32, 1.4, 1.462, 1.49, 1.512];
/** `shape` lying on the back: cut away wherever it reaches forward of the back's surface. */
function onBack(shape: Manifold): Manifold {
  const { Manifold } = manifold(), wide = 0.3;
  const side = (y: number): V3[] => {
    const z = onTorso(y, 180, stand(y)).p[2];
    return [[wide, y, z], [-wide, y, z], [wide, y, wide], [-wide, y, wide]];
  };
  return shape.subtract(Manifold.union(KNOTS.slice(1).map((y, i) => Manifold.hull([...side(KNOTS[i]!), ...side(y)]))));
}
const packShell = (size: V3, r: number, y: number): Manifold =>
  onBack(rounded([size[0], size[1], size[2] + REACH], r, [0, y, FRAME.front - size[2] / 2 + REACH / 2], 8));
/** Each shoulder strap's path ([height, degrees round the torso]): out of the pack's top, over the shoulder, down the chest. */
const STRAP: readonly (readonly [number, number])[] = [
  [1.38, 162], [1.43, 157], [1.462, 146], [1.485, 126], [1.497, 100], [1.497, 80], [1.485, 58], [1.462, 40], [1.43, 31], [1.395, 28],
];
/** The left waist strap's path: out from under the saddle's foot, round the flank, tucked under the belt at the side. */
const WAIST_STRAP: readonly (readonly [number, number])[] = [[1.18, 166], [1.165, 152], [1.145, 134], [1.125, 116], [1.105, 101], [1.088, 94]];
/** The chest strap's height: across the shoulder straps' ends, under their buckles. */
const STERNUM = 1.385;

/**
 * The life-support pack, rigid on the chest: a dark saddle plate (the body's liner) cut to the back; on it a spine
 * housing in the pack's colour carrying one continuous lit strip in a rubber channel; a power cell either side of it,
 * also the pack's, capped in the body's fittings with one band at its middle and a louvred vent low on its outer back;
 * across the top a rounded manifold cover with a status lamp at each end and two ports, the breathing hoses' (hoses);
 * a rubber skid under it. Webbing straps hold it: over the shoulders to buckles on the chest, joined by a chest strap,
 * and from under its foot round the flanks to the belt.
 */
function pack(): Piece {
  const piece = new Piece("pack", SUPPLE);
  const mid = (FRAME.low + FRAME.high) / 2, plate = 0.03, face = FRAME.front - plate;
  solid(piece, packShell([2 * FRAME.half, FRAME.high - FRAME.low, plate], 0.01, mid), BODY.linerRubber, CHEST, FACETED);
  // The spine housing and its lit strip, sunk between the cells.
  const tall = FRAME.high - FRAME.low, housing = { half: [0.042, tall / 2 - 0.025, 0.03] as V3, z: face - 0.03 };
  solid(piece, block([0, mid, housing.z], housing.half, 0.008, 10), PACK, CHEST, SUPPLE);
  const back = housing.z - housing.half[2];
  solid(piece, block([0, mid + 0.004, back - 0.0015], [0.016, tall / 2 - 0.05, 0.003], 0.002), BODY.linerRubber, CHEST);
  solid(piece, block([0, mid + 0.004, back - 0.004], [0.008, tall / 2 - 0.058, 0.0015], 0.001), LIGHTS, CHEST);
  // The power cells, half sunk in the saddle either side of the housing, each venting through louvres low on its
  // outer back.
  const cell = { r: 0.048, low: FRAME.low + 0.02, high: FRAME.high - 0.036, z: face - 0.036 }, ROUND = 40;
  for (const side of [1, -1]) {
    const x = side * 0.08;
    solid(piece, rod(cell.low, cell.high, cell.r, cell.r, ROUND, x, cell.z), PACK, CHEST, SUPPLE);
    solid(piece, rod(cell.low - 0.018, cell.low + 0.004, cell.r - 0.01, cell.r + 0.002, ROUND, x, cell.z), BODY.metal, CHEST, SUPPLE);
    solid(piece, rod(cell.high - 0.004, cell.high + 0.014, cell.r + 0.002, cell.r - 0.01, ROUND, x, cell.z), BODY.metal, CHEST, SUPPLE);
    const band = (cell.low + cell.high) / 2;
    solid(piece, rod(band - 0.007, band + 0.007, cell.r + 0.003, cell.r + 0.003, ROUND, x, cell.z), BODY.metal, CHEST, SUPPLE);
    const out = unit([side, 0, -1]), vent = add([x, cell.low + 0.07, cell.z], scale(out, cell.r + 0.001));
    solid(piece, facing(vent, out, [0.004, 0.032, 0.02], 0.002), BODY.strapRubber, CHEST, FACETED);
    for (const dy of [-0.018, 0, 0.018]) solid(piece, facing(add(vent, [0, dy, 0]), out, [0.0055, 0.0035, 0.017], 0.001), BODY.metal, CHEST, FACETED);
  }
  // The manifold's rounded cover across the top, its lamps at the ends and its ports; the skid under the cells.
  const top = FRAME.high - 0.004, manifoldZ = face - 0.036, cover = { x: 0.098, z: 0.016, r: 0.024, y: top + 0.004 };
  solid(piece, hull([-1, 1].flatMap(sx => [-1, 1].map((sz): V3 => [sx * cover.x, cover.y, manifoldZ + sz * cover.z])), cover.r, 20), PACK, CHEST, SMOOTH);
  for (const side of [1, -1]) {
    solid(piece, rod(top + 0.022, top + 0.044, 0.02, 0.016, 24, side * 0.055, manifoldZ), BODY.metal, CHEST, SUPPLE);
    solid(piece, block([side * cover.x, cover.y, manifoldZ - cover.z - cover.r + 0.0005], [0.01, 0.007, 0.002], 0.001), LIGHTS, CHEST);
  }
  solid(piece, block([0, FRAME.low - 0.002, face - 0.034], [FRAME.half + 0.004, 0.012, 0.04], 0.005, 6), BODY.linerRubber, CHEST, SUPPLE);
  for (const side of [1, -1]) {
    torsoStrap(piece, STRAP.map(([y, deg]) => [y, side * deg] as const), 0.03, 0.004, BODY.strapRubber);
    const [y, deg] = STRAP.at(-1)!, end = onTorso(y + 0.008, side * deg, 0.012), turn = Math.atan2(end.out[0], end.out[2]) * (180 / Math.PI);
    solid(piece, block([0, 0, 0], [0.019, 0.011, 0.004], 0.002).rotate([0, turn, 0]).translate(end.p), BODY.metal, end.w);
    torsoStrap(piece, WAIST_STRAP.map(([y, deg]) => [y, side * deg] as const), 0.024, 0.004, BODY.strapRubber);
    const hold = onTorso(1.12, side * 108, 0.012);
    solid(piece, facing(hold.p, hold.out, [0.004, 0.015, 0.008], 0.002), BODY.metal, hold.w, FACETED);
  }
  // The chest strap lies on the cloth under the shoulder straps' ends; its clasp covers the zip where they cross.
  torsoStrap(piece, [-34, -17, 0, 17, 34].map(deg => [STERNUM, deg] as const), 0.018, 0.003, BODY.strapRubber, 0.005);
  const clasp = onTorso(STERNUM, 0, 0.013);
  solid(piece, facing(clasp.p, clasp.out, [0.004, 0.012, 0.016], 0.002), BODY.metal, clasp.w, FACETED);
  return piece;
}

/**
 * A breathing hose's corrugation: its ribs' pitch along it, their crests' and roots' radii, the points round a rib;
 * shaded smooth (its crease), so the ribs read in the light without splitting every vertex.
 */
const HOSE = { pitch: 0.012, crest: 0.0142, root: 0.0122, sides: 14, crease: 89 } as const;
/** Where the left hose leaves its port: inside the port's brass mouth, on the manifold cover's top (pack). */
const HOSE_PORT: V3 = [0.055, FRAME.high + 0.03, FRAME.front - 0.066];

/**
 * The left breathing hose: corrugated rubber up out of the manifold's port, arching behind the helmet's jaw into its
 * socket (helmet.ts HOSE_SOCKET), the pack's air carried to the helmet. It rides the chest at the port and the head at
 * the socket, the neck between, so the helmet's turns and nods flex it and never pull it out.
 */
function hoseLeft(piece: Piece): void {
  const end = add(HOSE_SOCKET.p, scale(HOSE_SOCKET.n, 0.004));
  const c1 = add(HOSE_PORT, [0.012, 0.065, -0.006]), c2 = add(end, scale(HOSE_SOCKET.n, 0.065));
  const curve = (t: number): V3 => {
    const u = 1 - t;
    return add(add(scale(HOSE_PORT, u * u * u), scale(c1, 3 * u * u * t)), add(scale(c2, 3 * u * t * t), scale(end, t * t * t)));
  };
  // The curve by length, so the ribs fall evenly.
  const dense = Array.from({ length: 201 }, (_, k) => curve(k / 200)), along = [0];
  for (let k = 1; k < dense.length; k++) along.push(along[k - 1]! + Math.hypot(...sub(dense[k]!, dense[k - 1]!)));
  const total = along.at(-1)!, count = 2 * Math.round(total / HOSE.pitch);
  let j = 0;
  const centres = Array.from({ length: count + 1 }, (_, k) => {
    const d = (total * k) / count;
    while (j + 2 < dense.length && along[j + 1]! < d) j++;
    return lerp(dense[j]!, dense[j + 1]!, (d - along[j]!) / (along[j + 1]! - along[j]! || 1));
  });
  // Each ring square to the hose, its frame carried along from the last (no twist where the hose turns).
  let side = unit(cross([0, 1, 0], [1, 0, 0]));
  const rings = centres.map((c, k): Ring => {
    const tangent = unit(sub(centres[Math.min(k + 1, count)]!, centres[Math.max(k - 1, 0)]!));
    side = unit(sub(side, scale(tangent, dot(side, tangent))));
    const up = cross(tangent, side), t = k / count;
    const r = k < 2 || k > count - 2 || k % 2 === 0 ? HOSE.root : HOSE.crest;
    return {
      points: Array.from({ length: HOSE.sides }, (_, s) => {
        const a = (s / HOSE.sides) * 2 * Math.PI;
        return add(c, add(scale(side, Math.cos(a) * r), scale(up, Math.sin(a) * r)));
      }),
      weights: blend(blend(CHEST, rigid("Neck"), smoothstep((t - 0.3) / 0.3)), rigid("Head"), smoothstep((t - 0.55) / 0.35)),
    };
  });
  tube(piece, rings, BODY.strapRubber);
}

/** Everything the suit wears over its cloth but the helmet. */
export function gear(): Piece[] {
  return [jacketKit(), pockets(), gloves(), kneePads(), belt(), pair("boots", SUPPLE, bootLeft), pack(), pair("hoses", HOSE.crease, hoseLeft)];
}
