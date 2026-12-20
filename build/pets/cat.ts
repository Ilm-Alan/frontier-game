// The cabin's cats, skinned roots of the `pets` pack on the cat's skeleton
// (src/shared/pet-rig.ts CAT): one body, each cat in its own coat (`CatCoat`). Mochi (`pet:CAT`) is a taupe (cool
// grey-brown) tabby with white points; Meatloaf (`pet:CAT_GINGER`) an orange tabby and white: white from his chin down
// his chest, belly and forelegs, orange over his crown, back, haunches and tail. The body is built to Mochi's cute
// target: a big round kitten's head wider than tall sat low on the chest with no neck, one smooth
// ball of a form with round cheeks under a domed crown and a soft white puff of a muzzle (two round pads over a white
// chin) standing out of it; big eyes round big black pupils, sunk in sockets low in the face so only a shallow cap of
// each shows (face.ts), a small pink nose between them just over the puff and a little closed smile, a blush on each
// cheek, round upright ears lined pink; a full pear of a body (a chest the cat sits upright on, big haunches), short
// thick legs ending in round white paws, a long thick tail on four bones (it wraps round the paws as the cat sits:
// pet-cat.ts). The tabby stripes (down the flanks, round the legs and tail, the "M" on the brow, back over the crown
// and cheeks), the white and the blush are painted on the forms (skin.ts `coat`), so every marking is soft paint on
// one form. +z is forward, feet on y = 0.
import type { Manifold } from "manifold-3d";
import { CAT, type CatBone, type PetRoot } from "../../src/shared/pet-rig";
import { linearColor } from "../../src/shared/look";
import type { AssetDocument } from "../core/mesh";
import type { Vec3 } from "../core/types";
import { withManifoldScope } from "../core/manifold";
import { eyes, smile } from "./face";
import { blend, blob, ellipsoid, faceAt, inside, M, smoothstep, soft, softDistance, tube, unit, type Lump, type Sphere } from "./forms";
import { petDocument, type Linear, type PetShell } from "./skin";

/**
 * A cat's colours (sRGB): its white (the lightest: every region of its coat is a gain on it), its fur and the tabby
 * stripes on it, the ears' pink lining, the blush, the nose, the eyes' iris, and the mouth and smile.
 */
interface CatColours { white: string; fur: string; stripe: string; lining: string; blush: string; nose: string; iris: string; mouth: string }
/** A cat: its root of the `pets` pack, its colours, and its coat: each part's colour at a point of it (rest pose, linear). */
export interface CatCoat {
  root: PetRoot;
  colours: CatColours;
  paint: Readonly<Record<"body" | "head" | "ear" | "arm" | "leg" | "tail", (p: Vec3) => Linear>>;
}
/** The least painted value of the fur (skin.ts: 0 its dark foot, 1 its light top). */
const FLOOR = 0.4;

/**
 * The head: a round form of the skull (a ball a little wider than tall, its crown domed) and each full cheek low at its
 * side, blended over `round` m so it reads as one form widest at the cheeks; and the muzzle, a puff of two round pads
 * under the nose with the chin under them, blended over `puff` m and onto the head over `onto` m, so it stands out of
 * the face as one soft puff (the left's; the right mirrors each).
 */
const SKULL: Lump = { at: [0, 0.31, 0.106], r: [0.138, 0.104, 0.112] };
const CHEEK: Lump = { at: [0.068, 0.26, 0.165], r: [0.068, 0.054, 0.064] };
const PAD: Lump = { at: [0.018, 0.262, 0.238], r: [0.025, 0.023, 0.028] };
/** The chin under the pads (a copy on the jaw inside it drops out as she meows). */
const CHIN: Lump = { at: [0, 0.238, 0.225], r: [0.027, 0.02, 0.026] };
const HEAD = { round: 0.045, puff: 0.015, onto: 0.02 } as const;
/** The dark mouth behind the chin; the nose (its middle's height, its top's two lobes' spread, its bottom lobe's radius, its height: about 2.2 cm wide). */
const MOUTH = { at: [0, 0.248, 0.211] as Vec3, r: [0.017, 0.008, 0.018] as Vec3 } as const;
const NOSE = { y: 0.278, top: 0.012, bottom: 0.0045, height: 0.0125 } as const;
/**
 * The eye: its centre the lids' joint (pet-rig.ts), its radius, its iris's width, the point behind the head its axis
 * runs out from (ahead, a little out and up, so she looks out at whoever she sits before). It sits deep in its socket:
 * a shell of the face `rim` m over it, open in a round window `window` m in radius about its axis (its lip rounded over
 * `lip` m, blended onto the face over `onto` m), so only a shallow cap of the eye shows, the face wrapped round it.
 */
const EYE = { at: CAT.joints["Lid.L"], radius: 0.0506, iris: 0.057, from: [-0.0009, 0.263, -0.0524] as Vec3 } as const;
const SOCKET = { rim: 0.001, window: 0.0331, lip: 0.012, onto: 0.016 } as const;
/** Each cheek's blush (the left's): a soft pink oval, `strength` of the way to the coat's blush at its middle. */
const BLUSH = { at: [0.088, 0.252, 0.19] as Vec3, r: [0.026, 0.02, 0.026] as Vec3, strength: 0.7 } as const;
/**
 * Her head's markings, each a stroke `half` m either side of its line: the "M" over her brow (a line from its left foot,
 * its feet `brow` m over the eyes' tops), the stripes back over her crown from its peaks and dip (x), and the three
 * stripes back over each cheek behind the eye (bands across `slope`·z + y, `period` apart).
 */
const MARKS = {
  half: 0.0055, brow: 0.0265, m: [[-0.044, 0], [-0.026, 0.036], [0, 0.01], [0.026, 0.036], [0.044, 0]] as readonly (readonly [number, number])[],
  crown: [-0.026, 0, 0.026], cheek: { slope: -0.3, period: 0.024, width: 0.52 },
} as const;
/**
 * The left ear in its own frame (x across it, y up it, z out of its front), set on the head at `base`, leaning along
 * `up` and facing `front`: a rounded triangle (its core `corners`, `thick` through, rounded by `round`), its front
 * lined pink by the same triangle shrunk to `cup` of itself about `centre`, its paint volume reaching `depth` behind
 * the front, so a soft rim of fur rings the pink without a carved crease.
 */
const EAR = {
  base: [0.077, 0.376, 0.112] as Vec3, up: [0.3, 0.95, -0.1] as Vec3, front: [0.3, 0, 1] as Vec3,
  corners: [[-0.044, 0], [0.044, 0], [0.004, 0.072]] as readonly (readonly [number, number])[], thick: 0.003, round: 0.01,
  cup: 0.66, centre: [0.002, 0.022] as const, depth: 0.007,
} as const;

/**
 * The body: her chest, a round column she sits up on, and the fuller rump, blended over `blend` m. The chest is laid out
 * as she sits (`sitting`), so sitting it stands upright over her front paws with its front (the bib) facing ahead, and
 * standing it leans forward up to her head.
 */
const TORSO = { blend: 0.04, chest: { at: [0, 0.16, 0.072], r: [0.118, 0.1, 0.085] } as Lump, rump: { at: [0, 0.135, -0.035], r: [0.125, 0.09, 0.09] } as Lump } as const;
/** How far her chest tips up as she sits (rad; pet-cat.ts). */
const SIT_PITCH = 0.533;
/** The left legs, each one soft form: the front from the shoulder to the round paw, the hind from the full haunch to the round foot. */
const ARM = [{ at: [0.04, 0.13, 0.065], r: [0.042, 0.06, 0.044] }, { at: [0.04, 0.064, 0.066], r: [0.036, 0.04, 0.036] }, { at: [0.04, 0.034, 0.072], r: [0.04, 0.034, 0.042] }] as readonly Lump[];
const LEG = [{ at: [0.075, 0.11, -0.045], r: [0.065, 0.075, 0.075] }, { at: [0.052, 0.052, -0.062], r: [0.032, 0.038, 0.034] }, { at: [0.046, 0.03, -0.042], r: [0.034, 0.03, 0.046] }] as readonly Lump[];
const LIMB_BLEND = 0.022;
/** The tail's stations, root to its round tip. */
const TAIL = [[0, 0.15, -0.1, 0.03], [0, 0.155, -0.175, 0.031], [0, 0.158, -0.245, 0.03], [0, 0.16, -0.315, 0.029], [0, 0.161, -0.357, 0.028]] as readonly Sphere[];

/** `lump` mirrored to the right (−x). */
const mirror = ({ at, r }: Lump): Lump => ({ at: [-at[0], at[1], at[2]], r });
/** The smooth union of two forms' signed distances (positive inside), blended over `k` m. */
const union = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + (h * h * k) / 4;
};
/** The smooth intersection of two forms' signed distances (positive inside), rounded over `k` m. */
const intersect = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
};
/** The left eye's axis, as face.ts lays the eye out. */
const AXIS = unit([EYE.at[0] - EYE.from[0], EYE.at[1] - EYE.from[1], EYE.at[2] - EYE.from[2]]);
/** Where `p` lies about its side's eye: its distance from the eye's centre, along the eye's axis, and off it. */
function aboutEye(p: Vec3): { r: number; along: number; radial: number } {
  const d: Vec3 = [Math.abs(p[0]) - EYE.at[0], p[1] - EYE.at[1], p[2] - EYE.at[2]], r = Math.hypot(...d);
  const along = d[0] * AXIS[0] + d[1] * AXIS[1] + d[2] * AXIS[2];
  return { r, along, radial: Math.sqrt(Math.max(0, r * r - along * along)) };
}
/** Signed distance (positive inside) to the eyes' sockets: a shell over each eye, open in its window. */
function sockets(p: Vec3): number {
  const { r, radial } = aboutEye(p);
  return intersect(EYE.radius + SOCKET.rim - r, radial - SOCKET.window, SOCKET.lip);
}
/** Signed distance (positive inside) to the head: the round form with the muzzle's puff and the eyes' sockets blended onto it. */
const round = softDistance([SKULL, CHEEK, mirror(CHEEK)], HEAD.round), puff = softDistance([PAD, mirror(PAD), CHIN], HEAD.puff);
const head = (p: Vec3): number => union(union(round(p), puff(p), HEAD.onto), sockets(p), SOCKET.onto);
/** The implicit surface's outward normal, rather than the small level-set triangles' faceted rim normals. */
const surfaceNormal = (distance: (p: Vec3) => number) => (p: Vec3): Vec3 => {
  const step = 0.0003, [x, y, z] = p;
  return unit([
    distance([x - step, y, z]) - distance([x + step, y, z]),
    distance([x, y - step, z]) - distance([x, y + step, z]),
    distance([x, y, z - step]) - distance([x, y, z + step]),
  ]);
};
/** `p` (rest) where her chest carries it as she sits: turned up SIT_PITCH about her chest joint. */
function sitting(p: Vec3): Vec3 {
  const [, cy, cz] = CAT.joints.Chest, c = Math.cos(SIT_PITCH), s = Math.sin(SIT_PITCH), y = p[1] - cy, z = p[2] - cz;
  return [p[0], cy + y * c + z * s, cz - y * s + z * c];
}
/** Signed distance (positive inside) to the body: the chest (laid out as she sits) and the rump. */
const chest = softDistance([TORSO.chest], TORSO.blend), rump = softDistance([TORSO.rump], TORSO.blend);
const torso = (p: Vec3): number => union(chest(sitting(p)), rump(p), TORSO.blend);
/** A point on her face at (x, y), standing `out` off it. */
const onFace = (x: number, y: number, out = 0.0004): Vec3 => {
  const p = faceAt(head, x, y, 0.35, 0.1);
  return [x, y, p[2] + out];
};

/** A dark tabby band: 1 on it, 0 between, its share `width` of each `period` (m) along `t`, soft at its edges. */
function bands(t: number, period: number, width: number): number {
  const phase = Math.abs((((t / period) % 1) + 1) % 1 - 0.5) * 2;
  return smoothstep(width + 0.03, width - 0.01, phase);
}
/** Distance from (x, y) to the polyline `points`. */
function toPolyline(x: number, y: number, points: readonly (readonly [number, number])[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, ay] = points[i]!, [bx, by] = points[i + 1]!, dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best;
}
/** Signed distance (m, negative inside) from (x, y) to the triangle `corners`. */
function triangle(x: number, y: number, corners: readonly (readonly [number, number])[]): number {
  const d = toPolyline(x, y, [...corners, corners[0]!]);
  const turns = corners.map((a, i) => {
    const b = corners[(i + 1) % corners.length]!;
    return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
  });
  return turns.every(t => t >= 0) || turns.every(t => t <= 0) ? -d : d;
}
/** Signed distance (negative inside) to a slab `half` m either side of z = 0 through a 2D outline at signed distance `d2`, rounded by `round`. */
function slab(d2: number, z: number, half: number, round: number): number {
  const wz = Math.abs(z) - half;
  return Math.min(Math.max(d2, wz), 0) + Math.hypot(Math.max(d2, 0), Math.max(wz, 0)) - round;
}
/** The left ear's frame: unit axes across it (outward), up it and out of its front. */
const EAR_AXES = (() => {
  const up = unit(EAR.up), lean = unit(EAR.front), k = lean[0] * up[0] + lean[1] * up[1] + lean[2] * up[2];
  const front = unit([lean[0] - k * up[0], lean[1] - k * up[1], lean[2] - k * up[2]]);
  const across: Vec3 = [up[1] * front[2] - up[2] * front[1], up[2] * front[0] - up[0] * front[2], up[0] * front[1] - up[1] * front[0]];
  return { across, up, front };
})();
const CUP = EAR.corners.map(([x, y]) => [EAR.centre[0] + (x - EAR.centre[0]) * EAR.cup, EAR.centre[1] + (y - EAR.centre[1]) * EAR.cup] as const);
/** Signed distances (negative inside) to the ear's outer form and its front lining's paint volume. */
function ear(p: Vec3): { outer: number; cup: number } {
  const d: Vec3 = [p[0] - EAR.base[0], p[1] - EAR.base[1], p[2] - EAR.base[2]], { across, up, front } = EAR_AXES;
  const x = d[0] * across[0] + d[1] * across[1] + d[2] * across[2], y = d[0] * up[0] + d[1] * up[1] + d[2] * up[2];
  const z = d[0] * front[0] + d[1] * front[1] + d[2] * front[2], face = EAR.thick + EAR.round, deep = 0.03;
  return { outer: slab(triangle(x, y, EAR.corners), z, EAR.thick, EAR.round), cup: slab(triangle(x, y, CUP), z - (face - EAR.depth + deep), deep, 0.006) };
}

/** A stroke: 1 within `half` m of its line (`d` from it), soft over 3 mm beyond. */
const stroke = (d: number, half: number) => smoothstep(half + 0.003, half - 0.001, d);
/** `points` (x, y) as a piecewise-linear profile, read at `x` (held at its ends). */
function profile(points: readonly (readonly [number, number])[], x: number): number {
  if (x <= points[0]![0]) return points[0]![1];
  for (let i = 0; i + 1 < points.length; i++) {
    const [x0, y0] = points[i]!, [x1, y1] = points[i + 1]!;
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return points.at(-1)![1];
}
/** Mochi's bib's half-width down her chest (height as she sits, m): a narrow band up the throat into a teardrop, its point between the front legs. */
const BIB = [[0.065, 0], [0.09, 0.024], [0.125, 0.046], [0.165, 0.058], [0.2, 0.05], [0.225, 0.03], [0.27, 0.022]] as const;
/** The nose's place on the face. */
const NOSE_AT = onFace(0, NOSE.y);

// The markings, each a weight from 0 (unmarked) to 1 at a point of the rest pose, shared by the coats.
/** The tabby's bold stripes down the flanks from the spine, tapering toward the belly. */
const flankStripes = (p: Vec3): number => {
  const wobble = 0.006 * Math.sin(p[1] * 60 + p[0] * 35);
  return bands(p[2] + wobble, 0.036, 0.42) * smoothstep(0.085, 0.115, p[1]) * smoothstep(0.15, 0.11, p[2]);
};
/** Mochi's white bib up the throat. */
const bib = (p: Vec3): number => {
  const q = sitting(p);
  return smoothstep(0.004, -0.002, Math.abs(p[0]) - profile(BIB, q[1])) * smoothstep(0.07, 0.11, q[2]);
};
/** The tabby's head: the "M" on the brow, the stripes back over the crown and over each cheek behind the eye. */
const headStripes = (p: Vec3): number => {
  const x = Math.abs(p[0]), ey = EYE.at[1], brow = ey + SOCKET.window + MARKS.brow;
  const m = stroke(toPolyline(p[0], p[1] - brow, MARKS.m), MARKS.half) * smoothstep(0.02, 0.05, p[2] - SKULL.at[2]);
  const crown = Math.max(...MARKS.crown.map(c => stroke(Math.abs(p[0] - c), MARKS.half * 0.9))) * smoothstep(brow + 0.03, brow + 0.04, p[1])
    * smoothstep(SKULL.at[2] - 0.07, SKULL.at[2] - 0.03, p[2]);
  const cheek = smoothstep(0.07, 0.09, x) * bands(p[1] + MARKS.cheek.slope * p[2], MARKS.cheek.period, MARKS.cheek.width)
    * smoothstep(CHEEK.at[1] - 0.025, CHEEK.at[1] - 0.005, p[1]) * smoothstep(ey + 0.03, ey + 0.012, p[1]) * smoothstep(CHEEK.at[2] + 0.035, CHEEK.at[2], p[2]);
  return Math.max(m, crown, cheek);
};
/** The white muzzle: the puff of its pads and chin (edged where it meets the face), up round the nose, and the band from the chin down the throat. */
const muzzle = (p: Vec3): number => {
  const throat = smoothstep(0.045, 0.02, Math.abs(p[0])) * smoothstep(CHIN.at[1] + 0.012, CHIN.at[1] - 0.004, p[1]) * smoothstep(SKULL.at[2] - 0.05, SKULL.at[2] - 0.01, p[2]);
  return Math.max(smoothstep(-0.0055, -0.0025, puff(p)), inside([p[0], p[1], p[2]], [0, NOSE.y + 0.003, NOSE_AT[2]], [0.017, 0.013, 0.02], 0.15), throat);
};
/** The blush on each cheek. */
const blush = (p: Vec3): number => BLUSH.strength * inside([Math.abs(p[0]), p[1], p[2]], BLUSH.at, BLUSH.r, 0.55);
/** Each ear's pink lining over its front, fading into the fur of its rim. */
const lined = (p: Vec3): number => smoothstep(0.008, -0.004, ear([Math.abs(p[0]), p[1], p[2]]).cup);
/** Bold rings round the legs and haunches, above the paws. */
const legRings = (p: Vec3): number => bands(p[1] + 0.25 * p[2], 0.03, 0.5) * smoothstep(0.07, 0.085, p[1]);
/** The white paws. */
const paws = (p: Vec3): number => smoothstep(0.07, 0.056, p[1]);
/** Bold rings along the tail, its tip dark. */
const tailRings = (p: Vec3): number => {
  const tip = TAIL.at(-1)![2];
  return Math.max(bands(p[2] + 0.012, 0.05, 0.5), smoothstep(tip + 0.045, tip + 0.03, p[2]));
};
/**
 * Where an orange tabby and white is orange: a saddle over the back, its lower edge (`SADDLE`: its height along z, a
 * little wavy) high at the shoulders, so the chest and throat stay white, and sweeping down the flank to take in the
 * haunch, above the white belly.
 */
const SADDLE = [[-0.16, 0.06], [-0.1, 0.08], [-0.04, 0.11], [0.02, 0.15], [0.08, 0.19], [0.14, 0.235]] as const;
const saddle = (p: Vec3): number => {
  const edge = profile(SADDLE, p[2]) + 0.008 * Math.sin(p[2] * 70 + p[0] * 20);
  return smoothstep(edge - 0.006, edge + 0.006, p[1]);
};
/** The orange on the outside of each upper foreleg, the rest of it white. */
const forearmPatch = (p: Vec3): number => smoothstep(0.12, 0.15, p[1]) * smoothstep(0.045, 0.065, Math.abs(p[0]));
/** The orange down the outside of each hind leg to its white foot. */
const hindOrange = (p: Vec3): number => smoothstep(0.065, 0.08, p[1]) * smoothstep(0.04, 0.065, Math.abs(p[0]));
/** The white of an orange tabby and white's face under its eyes: its jowls, back along the jaw into the throat. */
const jowls = (p: Vec3): number => {
  const line = 0.244 + 0.25 * (p[2] - 0.2);
  return smoothstep(line + 0.005, line - 0.005, p[1]) * smoothstep(SKULL.at[2] - 0.03, SKULL.at[2] + 0.01, p[2]);
};

/** A tabby with white points (Mochi): stripes over all its fur, a white muzzle, throat, bib and paws, a blush. */
function tabby(colours: CatColours): CatCoat["paint"] {
  const white = linearColor(colours.white), fur = linearColor(colours.fur), stripe = linearColor(colours.stripe);
  const lining = linearColor(colours.lining), pink = linearColor(colours.blush);
  const leg = (p: Vec3) => blend(blend(fur, stripe, legRings(p)), white, paws(p));
  return {
    body: p => blend(blend(fur, stripe, flankStripes(p)), white, bib(p)),
    head: p => blend(blend(blend(fur, stripe, headStripes(p)), white, muzzle(p)), pink, blush(p)),
    ear: p => blend(fur, lining, lined(p)),
    arm: leg,
    leg,
    tail: p => blend(fur, stripe, tailRings(p)),
  };
}
/**
 * An orange tabby and white (Meatloaf): white below the saddle (chest, belly, forelegs, feet) and on the muzzle and
 * jowls; striped orange over the crown, the back, the haunches and the tail.
 */
function ginger(colours: CatColours): CatCoat["paint"] {
  const white = linearColor(colours.white), fur = linearColor(colours.fur), stripe = linearColor(colours.stripe);
  const lining = linearColor(colours.lining), pink = linearColor(colours.blush);
  const ringed = (p: Vec3) => blend(fur, stripe, legRings(p));
  return {
    body: p => blend(white, blend(fur, stripe, flankStripes(p)), saddle(p)),
    head: p => blend(blend(blend(fur, stripe, headStripes(p)), white, Math.max(muzzle(p), jowls(p))), pink, blush(p)),
    ear: p => blend(fur, lining, lined(p)),
    arm: p => blend(white, ringed(p), Math.max(saddle(p), forearmPatch(p))),
    leg: p => blend(white, ringed(p), Math.max(saddle(p), hindOrange(p))),
    tail: p => blend(fur, stripe, tailRings(p)),
  };
}
const coat = (root: PetRoot, colours: CatColours, paint: (colours: CatColours) => CatCoat["paint"]): CatCoat => ({ root, colours, paint: paint(colours) });
/** Mochi: taupe fur, bold dark stripes, olive-green eyes. */
export const MOCHI = coat("pet:CAT", {
  white: "#F7F2EC", fur: "#5E4E43", stripe: "#3A2D27", lining: "#EBA0A0", blush: "#E79A92", nose: "#E58A8E", iris: "#625C38", mouth: "#4A3530",
}, tabby);
/** Meatloaf: warm ginger fur with deeper rust stripes, gold-green eyes. */
export const MEATLOAF = coat("pet:CAT_GINGER", {
  white: "#F7F2EC", fur: "#CF8A4C", stripe: "#A35A2A", lining: "#EBA0A0", blush: "#E79A92", nose: "#E2928A", iris: "#A8963A", mouth: "#4A3530",
}, ginger);

/** The body's forms, the same for every coat: built once (the level sets are the generator's slow part). */
interface Forms { torso: Manifold; head: Manifold; nose: Manifold; mouth: Manifold; chin: Manifold; ears: readonly Manifold[]; tail: Manifold; arms: readonly Manifold[]; legs: readonly Manifold[] }
const SIDES = [["L", 1], ["R", -1]] as const;
let built: Forms | undefined;
function forms(): Forms {
  if (built) return built;
  const sided = (lumps: readonly Lump[], x: number): Lump[] => lumps.map(lump => (x > 0 ? lump : mirror(lump)));
  const parts = [SKULL, CHEEK, mirror(CHEEK), PAD, mirror(PAD), CHIN], reach = HEAD.round + 0.01;
  const extent = { min: [0, 1, 2].map(k => Math.min(...parts.map(({ at, r }) => at[k]! - r[k]!)) - reach) as Vec3, max: [0, 1, 2].map(k => Math.max(...parts.map(({ at, r }) => at[k]! + r[k]!)) + reach) as Vec3 };
  const nose: Vec3 = [0, NOSE.y, NOSE_AT[2] + 0.0016], top = NOSE.y + NOSE.height / 2 - NOSE.top / 3, bottom = NOSE.y - NOSE.height / 2 + NOSE.bottom;
  const tips = EAR.corners.map(([x, y]) => [0, 1, 2].map(k => EAR.base[k]! + EAR_AXES.across[k]! * x + EAR_AXES.up[k]! * y));
  const near = [0, 1, 2].map(k => Math.min(...tips.map(c => c[k]!)) - 0.025), far = [0, 1, 2].map(k => Math.max(...tips.map(c => c[k]!)) + 0.025);
  built = {
    torso: M().levelSet(torso, { min: [-0.16, 0.02, -0.15], max: [0.16, 0.3, 0.21] }, 0.006),
    head: M().levelSet(head, extent, 0.002),
    nose: blob([[-NOSE.top * 0.6, top, nose[2], NOSE.top / 3], [NOSE.top * 0.6, top, nose[2], NOSE.top / 3], [0, bottom, nose[2] - 0.002, NOSE.bottom]], 16)
      .translate([0, 0, -nose[2]]).scale([1, 1, 0.75]).translate([0, 0, nose[2]]),
    mouth: ellipsoid(MOUTH.at, MOUTH.r),
    chin: ellipsoid(CHIN.at, [CHIN.r[0] * 0.85, CHIN.r[1] * 0.85, CHIN.r[2] * 0.85], 32),
    // A smooth rounded ear with painted lining: a carved cup leaves a hairline crease at this scale.
    ears: SIDES.map(([, x]) => M().levelSet(p => -ear([x * p[0], p[1], p[2]]).outer, {
      min: [x > 0 ? near[0]! : -far[0]!, near[1]!, near[2]!] as Vec3, max: [x > 0 ? far[0]! : -near[0]!, far[1]!, far[2]!] as Vec3,
    }, 0.002)),
    tail: tube(TAIL.map(s => [s]), 0.007, 24),
    arms: SIDES.map(([, x]) => soft(sided(ARM, x), LIMB_BLEND, 0.006)),
    legs: SIDES.map(([, x]) => soft(sided(LEG, x), LIMB_BLEND, 0.006)),
  };
  return built;
}

function shells({ colours, paint }: CatCoat): PetShell[] {
  const body = forms(), out: PetShell[] = [];
  const fur = (name: string, solid: Manifold, bones: readonly CatBone[], coat: (p: Vec3) => Linear, softness = 0.03, normals?: (p: Vec3) => Vec3) =>
    out.push({ name, paint: { kind: "fur", color: colours.white, floor: FLOOR, coat }, solid, bones, softness, ...(normals ? { normals } : {}) });
  const add = (name: string, colour: string, solid: Manifold, bones: readonly CatBone[]) =>
    out.push({ name, paint: { kind: "fur", color: colour, floor: FLOOR }, solid, bones, softness: 0.03 });

  // The body: a full pear, a deep chest over a fuller rump.
  fur("torso", body.torso, ["Chest", "Hips", "Neck"], paint.body, 0.06);

  // The head: the round form of the skull and cheeks with the muzzle's puff on it, one form painted with its markings
  // (finely tessellated, so the white muzzle's edge stays crisp); the pink nose, the smile, the chin with the dark mouth
  // behind it, the eyes, and the ears lined pink.
  fur("head", body.head, ["Head"], paint.head, 0.03, surfaceNormal(head));
  add("nose", colours.nose, body.nose, ["Head"]);
  const lip = NOSE.y - NOSE.height / 2;
  out.push(...smile({ on: onFace, top: lip, parting: lip - 0.009, corner: [0.02, lip - 0.007], sag: 0.0045, radius: 0.0009, colour: colours.mouth, bone: "Head" }));
  add("mouth", colours.mouth, body.mouth, ["Head"]);
  fur("chin", body.chin, ["Jaw"], paint.head);
  out.push(...eyes({ at: EYE.at, radius: EYE.radius, from: EYE.from, iris: colours.iris, irisWidth: EYE.iris, lid: { kind: "fur", color: colours.fur, floor: FLOOR }, lash: colours.mouth }));
  SIDES.forEach(([side, x], i) => fur(`ear.${side}`, body.ears[i]!, [`Ear.${side}`], paint.ear, 0.03, surfaceNormal(p => -ear([x * p[0], p[1], p[2]]).outer)));

  // The tail: long, thick and soft on four bones, ringed, its tip dark.
  fur("tail", body.tail, ["Hips", "Tail.1", "Tail.2", "Tail.3", "Tail.4"], paint.tail, 0.04);

  // The legs: short and thick, ringed, each ending in a round white paw.
  SIDES.forEach(([side], i) => {
    fur(`arm.${side}`, body.arms[i]!, ["Chest", `UpperArm.${side}`, `Forearm.${side}`, `Paw.${side}`], paint.arm);
    fur(`leg.${side}`, body.legs[i]!, ["Hips", `Thigh.${side}`, `Shin.${side}`, `Foot.${side}`], paint.leg);
  });
  return out;
}

/** All coats share their expensive body forms only within this owned native lifetime. */
export function generateCats(coats: readonly CatCoat[]): AssetDocument[] {
  return withManifoldScope(() => {
    try {
      return coats.map(cat => petDocument(cat.root, shells(cat), CAT));
    } finally {
      built = undefined;
    }
  });
}
