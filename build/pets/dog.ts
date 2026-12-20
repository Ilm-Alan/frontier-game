// The cabin's two short-coated dogs, soft and round, as skinned roots of the `pets` pack, each
// on its own skeleton (src/shared/pet-rig.ts CORGI, BEAGLE): Biscuit (`pet:DOG`) the Pembroke corgi and Waffles
// (`pet:DOG_BEAGLE`) the tricolour beagle pup (Marshmallow the Bichon is bichon.ts). Built to the cute targets:
// a big round head set low on the chest (about half Biscuit's height, Waffles' 45 %), its face
// widest at the full cheeks, big glossy eyes with round catch-lights (face.ts), a short round muzzle under a small
// nose, a blush on each cheek; a short chunky body on short thick legs ending in round paws. Biscuit has round
// cheek pads right under his eyes, a compact muzzle, two short round-tipped upright ears with thick rims lined peach,
// his mouth open under the pads with the tongue out (no drawn smile) and a little fox brush of a tail;
// Waffles long thick velvet drop ears hung from the top of his head, soft dark brows, a closed little smile and a thin
// whip of a tail with a white tip. Each body form is a soft union of ellipsoids (forms.ts `soft`: the cheeks and muzzle
// swell out of the skull, the chest and rump out of the body, a paw out of its leg, with no crease where they meet);
// each ear is one soft form of its own (a round rim round a lined plate, or a thick velvet leaf bowed out over the
// cheek); and each dog's colour regions are painted on its forms (skin.ts `coat`: Biscuit's cream blaze, muzzle, cheeks,
// bib and socks, Waffles' white blaze, muzzle, bib, belly and legs, his black saddle), so a marking's edge is soft
// paint, never a seam. Each shell is skinned smoothly to the bones it may follow (skin.ts). +z is forward, feet on y = 0.
import type { Manifold } from "manifold-3d";
import { BEAGLE as BEAGLE_SKELETON, CORGI as CORGI_SKELETON, type DogBone, type PetRoot, type PetSkeleton } from "../../src/shared/pet-rig";
import { linearColor } from "../../src/shared/look";
import type { AssetDocument } from "../core/mesh";
import type { Vec3 } from "../core/types";
import { withManifoldScope } from "../core/manifold";
import { eyes, smile, tongue, type TongueSpec } from "./face";
import { blend, ellipsoid, faceAt, inside, M, smoothstep, soft, softDistance, tube, type Lump, type Sphere } from "./forms";
import { petDocument, type Linear, type PetShell } from "./skin";

/** A dog's coat (linear RGB per region) at a point of its body, head, ears or legs. */
type Coat = (p: Vec3) => Linear;
/** A soft form: ellipsoids blended into one surface over `blend` m (forms.ts `soft`); a lump off the midline is the left's, mirrored. */
interface Soft { lumps: readonly Lump[]; blend: number }
/** A breed: its root, skeleton and colours (sRGB), and the forms its shells are built from. */
interface DogBreed {
  root: PetRoot;
  skeleton: PetSkeleton;
  /** The fur's lightest colour (every coat region is a gain on it), the lids', the eyes' iris, the nose's, the mouth's, the tongue's. */
  colour: { fur: string; lid: string; iris: string; nose: string; mouth: string; tongue: string };
  /** The least painted value of the fur (skin.ts: 0 its dark foot, 1 its light top): the coat keeps its colour in shade. */
  floor: number;
  /**
 * The head: the skull (the first lump), the cheeks, the muzzle's pads; the nose (its middle's height on the face, its
 * radii); the eye's radius, its iris's width and how far out from straight ahead it looks (degrees: a flat cartoon
 * face looks nearly ahead; its centre is the skeleton's `Lid.L`); the smile (face.ts: where it parts under the nose,
 * its left corner, its sag) or none (an open mouth's pads are its upper lip); the dark mouth behind the chin, the chin
 * on the jaw, and the tongue out over it at rest (face.ts TongueSpec) or none.
   */
  head: Soft & {
    nose: { y: number; r: Vec3 }; eye: number; iris: number; gaze: number;
    smile: { parting: number; corner: readonly [number, number]; sag: number } | null;
    mouth: Lump; chin: Lump; tongue: TongueSpec | null;
  };
  /** The body, rump to chest. */
  torso: Soft;
  /** The left legs, each from under the body to its round paw. */
  arm: Soft;
  leg: Soft;
  /** The tail's stations, root to tip. */
  tail: readonly Sphere[];
  /**
 * The left ear in its own frame about its joint (x outward, y up, z out of its front), turned `turn` degrees outward
 * about the upright: upright (a thick round rim of radius `rim` along its edge, `outline` from the inner base over the
 * tip to the outer base, round a plate closing it along its base, whose face sits `inset` behind the rim's front and
 * is lined) or dropped (a thick velvet leaf hung from its joint, `outline` (z, y) round its edge, `thickness` through
 * its edge and through its middle, its round end bowed out `bow`; turned in, a negative turn, its front edge lies
 * against the cheek and its outer face looks forward).
   */
  ear: ({ kind: "prick"; outline: readonly (readonly [number, number])[]; rim: number; inset: number }
    | { kind: "drop"; outline: readonly (readonly [number, number])[]; thickness: readonly [number, number]; bow: number }) & { turn: number };
  /**
 * Each region's colour at a point (of the body, head, legs and tail; of an ear, in the ear's own frame, given how far
 * it lies on the ear's lining, 0 … 1).
   */
  coat: { body: Coat; head: Coat; ear: (p: Vec3, lining: number) => Linear; legs: Coat; tail: Coat };
}

const lin = (srgb: string): Linear => linearColor(srgb);
const sideways = (p: Vec3): Vec3 => [Math.abs(p[0]), p[1], p[2]];
/** `lumps` with every one off the midline mirrored to the right (−x) as well. */
const both = (lumps: readonly Lump[]): Lump[] => lumps.flatMap(l => (l.at[0] > 0 ? [l, { at: [-l.at[0], l.at[1], l.at[2]] as Vec3, r: l.r }] : [l]));

/** Biscuit: warm red-tan, a cream blaze, muzzle, cheeks, bib, belly, socks and rump, ears lined peach, a pink blush. */
const CORGI_COLOURS = { fur: "#F6E8D2", tan: "#C8762E", lining: "#F7B8A0", blush: "#F2A49C" } as const;
export const CORGI: DogBreed = (() => {
  const cream = lin(CORGI_COLOURS.fur), tan = lin(CORGI_COLOURS.tan), lining = lin(CORGI_COLOURS.lining), blush = lin(CORGI_COLOURS.blush);
  return {
    root: "pet:DOG", skeleton: CORGI_SKELETON, floor: 0.7,
    colour: { fur: CORGI_COLOURS.fur, lid: CORGI_COLOURS.tan, iris: "#1E0F09", nose: "#1A1012", mouth: "#4A2226", tongue: "#E77F8A" },
    head: {
      lumps: [
        { at: [0, 0.318, 0.176], r: [0.138, 0.105, 0.1] },
        { at: [0.072, 0.252, 0.238], r: [0.046, 0.037, 0.045] },
        { at: [0.016, 0.276, 0.278], r: [0.021, 0.019, 0.021] },
      ],
      blend: 0.012,
      nose: { y: 0.287, r: [0.018, 0.013, 0.012] }, eye: 0.0285, iris: 0.044, gaze: 18,
      smile: null,
      mouth: { at: [0, 0.257, 0.274], r: [0.02, 0.009, 0.012] },
      chin: { at: [0, 0.242, 0.274], r: [0.024, 0.013, 0.02] },
      tongue: { root: [0.259, 0.277], leaves: 5, length: 0.04, curl: 85, width: [0.02, 0.03], thickness: 0.008, groove: 0.35 },
    },
    torso: {
      lumps: [{ at: [0, 0.16, -0.035], r: [0.108, 0.106, 0.19] }, { at: [0, 0.16, -0.17], r: [0.114, 0.106, 0.1] }, { at: [0, 0.183, 0.14], r: [0.112, 0.104, 0.098] }],
      blend: 0.05,
    },
    arm: { lumps: [{ at: [0.066, 0.1, 0.117], r: [0.041, 0.042, 0.041] }, { at: [0.066, 0.052, 0.122], r: [0.038, 0.04, 0.038] }, { at: [0.066, 0.028, 0.133], r: [0.041, 0.028, 0.043] }], blend: 0.012 },
    leg: { lumps: [{ at: [0.074, 0.115, -0.135], r: [0.052, 0.055, 0.056] }, { at: [0.074, 0.058, -0.14], r: [0.04, 0.04, 0.04] }, { at: [0.074, 0.028, -0.125], r: [0.042, 0.028, 0.047] }], blend: 0.012 },
    tail: [[0, 0.24, -0.245, 0.03], [0, 0.249, -0.278, 0.043], [0, 0.257, -0.31, 0.04], [0, 0.263, -0.335, 0.028], [0, 0.267, -0.352, 0.012]],
    ear: {
      kind: "prick", rim: 0.016, inset: 0.01, turn: 0,
      outline: [[-0.056, -0.014], [-0.046, 0.02], [-0.028, 0.047], [-0.006, 0.064], [0.016, 0.07], [0.036, 0.063], [0.051, 0.043], [0.058, 0.012], [0.045, -0.048]],
    },
    coat: {
      // The cream bib and chest up under the chin, belly and fluffy rump; red-tan over the back and sides.
      body: p => blend(tan, cream, Math.max(smoothstep(0.13, 0.17, p[2]) * smoothstep(0.3, 0.27, p[1]), smoothstep(0.1, 0.075, p[1]),
        smoothstep(-0.22, -0.25, p[2]) * smoothstep(0.17, 0.12, p[1]))),
      // The blaze up the brow between the eyes, widening into a cream muzzle, cheeks and chin; a blush on each cheek.
      head: p => {
        const w = 0.013 + Math.max(0, 0.37 - p[1]) * 0.22, front = smoothstep(0.17, 0.21, p[2]);
        const blaze = smoothstep(w + 0.005, w - 0.003, Math.abs(p[0])) * front * smoothstep(0.423, 0.405, p[1]);
        const lower = Math.max(smoothstep(0.285, 0.276, p[1]) * smoothstep(0.17, 0.22, p[2]), inside(sideways(p), [0.072, 0.252, 0.238], [0.05, 0.041, 0.049], 0.2));
        return blend(blend(tan, cream, Math.max(blaze, lower)), blush, 0.8 * inside(sideways(p), [0.097, 0.256, 0.272], [0.023, 0.016, 0.022], 0.55));
      },
      // Red-tan, its front lined peach inside the rim.
      ear: (_p, lined) => blend(tan, lining, lined),
      // Cream socks up the legs; red-tan at the top of the thighs and shoulders.
      legs: p => blend(tan, cream, smoothstep(0.095, 0.075, p[1])),
      // The brush's cream tip.
      tail: p => blend(tan, cream, smoothstep(-0.295, -0.312, p[2])),
    },
  };
})();

/** Waffles: golden tan head and ears, soft darker brows, a black saddle and tail, a white blaze, muzzle, bib, belly, legs and tail tip. */
const BEAGLE_COLOURS = { fur: "#F6F0E5", tan: "#B0703C", brow: "#7E4A24", ear: "#8E552C", saddle: "#2C2421", blush: "#F0A39C" } as const;
export const BEAGLE: DogBreed = (() => {
  const white = lin(BEAGLE_COLOURS.fur), tan = lin(BEAGLE_COLOURS.tan), brow = lin(BEAGLE_COLOURS.brow), saddle = lin(BEAGLE_COLOURS.saddle), blush = lin(BEAGLE_COLOURS.blush);
  // The whip's rest line (pet-rig.ts BEAGLE): from its root on the rump's top, back and 32° up; a station `s` m along it.
  const whip = (s: number, r: number): Sphere => [0, 0.224 + s * 0.53, -0.24 - s * 0.848, r];
  return {
    root: "pet:DOG_BEAGLE", skeleton: BEAGLE_SKELETON, floor: 0.85,
    colour: { fur: BEAGLE_COLOURS.fur, lid: BEAGLE_COLOURS.tan, iris: "#2E170D", nose: "#141012", mouth: "#3A2320", tongue: "#E2747C" },
    head: {
      lumps: [
        { at: [0, 0.344, 0.207], r: [0.104, 0.102, 0.095] },
        { at: [0, 0.364, 0.17], r: [0.09, 0.09, 0.09] },
        { at: [0.062, 0.293, 0.26], r: [0.038, 0.035, 0.044] },
        { at: [0.012, 0.297, 0.3], r: [0.029, 0.031, 0.035] },
      ],
      blend: 0.016,
      nose: { y: 0.319, r: [0.016, 0.0125, 0.011] }, eye: 0.026, iris: 0.04, gaze: 22,
      smile: { parting: 0.2975, corner: [0.02, 0.293], sag: 0.004 },
      mouth: { at: [0, 0.274, 0.3], r: [0.016, 0.007, 0.012] },
      chin: { at: [0, 0.285, 0.313], r: [0.02, 0.012, 0.018] },
      tongue: null,
    },
    torso: {
      lumps: [{ at: [0, 0.169, -0.15], r: [0.089, 0.092, 0.115] }, { at: [0, 0.17, -0.019], r: [0.106, 0.096, 0.145] }, { at: [0, 0.211, 0.133], r: [0.092, 0.098, 0.095] }],
      blend: 0.04,
    },
    arm: { lumps: [{ at: [0.056, 0.144, 0.136], r: [0.042, 0.05, 0.042] }, { at: [0.056, 0.082, 0.136], r: [0.04, 0.05, 0.04] }, { at: [0.056, 0.031, 0.142], r: [0.042, 0.031, 0.045] }], blend: 0.014 },
    leg: { lumps: [{ at: [0.072, 0.144, -0.13], r: [0.052, 0.06, 0.058] }, { at: [0.072, 0.082, -0.13], r: [0.04, 0.045, 0.04] }, { at: [0.072, 0.032, -0.115], r: [0.043, 0.032, 0.05] }], blend: 0.014 },
    tail: [whip(-0.02, 0.022), whip(0, 0.022), whip(0.045, 0.021), whip(0.09, 0.019), whip(0.125, 0.017), whip(0.15, 0.013)],
    ear: {
      kind: "drop", turn: -34, thickness: [0.034, 0.042], bow: 0.05,
      outline: [[0.016, 0], [0.03, -0.04], [0.037, -0.09], [0.036, -0.137], [0.022, -0.168], [0, -0.178], [-0.022, -0.166], [-0.031, -0.122], [-0.029, -0.07], [-0.016, -0.025]],
    },
    coat: {
      // The black saddle over the back from behind the shoulders to the rump; tan flanks, shoulders and rump; a white
      // bib down the chest's front, and a white belly.
      body: p => {
        const bib = smoothstep(0.12, 0.16, p[2] - 0.5 * Math.abs(p[0]) - 0.25 * (p[1] - 0.194)), belly = smoothstep(0.119, 0.094, p[1]);
        const back = smoothstep(0.188, 0.2, p[1]) * smoothstep(0.075, 0.055, p[2]) * smoothstep(-0.275, -0.255, p[2]);
        return blend(blend(tan, white, Math.max(bib, belly)), saddle, back);
      },
      // Tan with soft darker brows; the white blaze from the top of the brow down between the eyes, widening into a
      // white muzzle and chin; a blush on each cheek.
      head: p => {
        const browed = blend(tan, brow, 0.7 * inside(sideways(p), [0.05, 0.374, 0.278], [0.024, 0.012, 0.03], 0.6));
        const w = 0.011 + Math.max(0, 0.349 - p[1]) * 0.7;
        const blaze = smoothstep(w + 0.006, w - 0.004, Math.abs(p[0])) * smoothstep(0.17, 0.2, p[2]) * smoothstep(0.456, 0.439, p[1]);
        const muzzle = inside(sideways(p), [0.012, 0.29, 0.303], [0.04, 0.04, 0.05], 0.25);
        return blend(blend(browed, white, Math.max(blaze, muzzle)), blush, 0.75 * inside(sideways(p), [0.07, 0.299, 0.3], [0.021, 0.016, 0.025], 0.55));
      },
      ear: () => lin(BEAGLE_COLOURS.ear),
      // White legs, tan over the tops of the thighs.
      legs: p => blend(white, tan, p[2] < 0 ? smoothstep(0.144, 0.174, p[1]) : 0),
      // Black, its last 7 cm white.
      tail: p => blend(saddle, white, smoothstep(0.07, 0.085, (p[1] - 0.224) * 0.53 - (p[2] + 0.24) * 0.848)),
    },
  };
})();

/** A smooth curve through `corners` (Catmull-Rom, four points a span), open from the first to the last, or `closed` round to the first. */
function smoothCurve(corners: readonly (readonly [number, number])[], closed: boolean): (readonly [number, number])[] {
  const n = corners.length, out: (readonly [number, number])[] = [];
  const corner = (i: number) => corners[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))]!;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [p0, p1, p2, p3] = [corner(i - 1), corner(i), corner(i + 1), corner(i + 2)];
    for (let s = 0; s < 4; s++) {
      const t = s / 4, t2 = t * t, t3 = t2 * t;
      const at = (k: 0 | 1) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t3);
      out.push([at(0), at(1)]);
    }
  }
  if (!closed) out.push(corners[n - 1]!);
  return out;
}
/** Distance from (x, y) to the segment a–b. */
function toSegment2(x: number, y: number, a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
}
/** Signed distance from (x, y) to the polygon `loop`'s edge (negative inside it). */
function toLoop(x: number, y: number, loop: readonly (readonly [number, number])[]): number {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [xi, yi] = loop[i]!, [xj, yj] = loop[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  const d = Math.min(...loop.map((b, i) => toSegment2(x, y, loop[(i + loop.length - 1) % loop.length]!, b)));
  return inside ? -d : d;
}

/**
 * A prick ear in its own frame (DogBreed `ear`): a round rim along `corners` (a smooth curve through them) round a
 * plate closing it along its base, the plate's face `inset` behind the rim's front, blended into one soft form; and how
 * far a point of it lies on the plate's face inside the rim (its lining, 0 … 1).
 */
function prickEar(corners: readonly (readonly [number, number])[], rim: number, inset: number) {
  const outline = smoothCurve(corners, false);
  // Distance in the ear's plane to the rim's line.
  const toRim = (x: number, y: number) => Math.min(...outline.slice(1).map((b, i) => toSegment2(x, y, outline[i]!, b)));
  // Signed distances, positive inside: the rim's tube and the plate's slab, united with a soft fillet between them.
  const front = rim - inset, back = -0.8 * rim, fillet = 0.6 * rim;
  const distance = (p: Vec3) => {
    const tube = rim - Math.hypot(toRim(p[0], p[1]), p[2]);
    const plate = Math.min(-toLoop(p[0], p[1], outline), front - p[2], p[2] - back);
    const h = Math.max(fillet - Math.abs(tube - plate), 0) / fillet;
    return Math.max(tube, plate) + (h * h * fillet) / 4;
  };
  const xs = outline.map(([x]) => x), ys = outline.map(([, y]) => y), m = rim + 0.004;
  const solid = M().levelSet(distance, { min: [Math.min(...xs) - m, Math.min(...ys) - m, -m], max: [Math.max(...xs) + m, Math.max(...ys) + m, m] }, 0.003);
  const lined = (p: Vec3) =>
    (toLoop(p[0], p[1], outline) < 0 ? 1 : 0) * smoothstep(rim * 1.05, rim * 1.4, toRim(p[0], p[1])) * smoothstep(front - 0.004, front - 0.0015, p[2]);
  return { solid, lined };
}

/**
 * A drop ear in its own frame (DogBreed `ear`): a thick velvet leaf, its outline a smooth closed curve through
 * `corners` (z, y) in the frame's upright plane, `thickness` through its edge's round bead and fuller across its middle,
 * bowed outward (+x) down its length to `bow` at its lowest point: out over the skull's side near its top, then hanging
 * nearly straight, so it drapes over the cheek and its round end hangs clear of it.
 */
function dropEar(corners: readonly (readonly [number, number])[], [edge, middle]: readonly [number, number], bow: number) {
  const outline = smoothCurve(corners, true);
  const zs = outline.map(([z]) => z), ys = outline.map(([, y]) => y), top = Math.max(...ys), bottom = Math.min(...ys);
  // The leaf's half-thickness: the edge's bead, swelling to the middle's over its first 3.5 cm in from the edge; its
  // middle surface bowed out as t(2 − t) of `bow`, t how far down the leaf it lies (0 … 1).
  const distance = (p: Vec3) => {
    const d = toLoop(p[2], p[1], outline), half = (edge + (middle - edge) * smoothstep(0, 0.035, -d)) / 2;
    const t = Math.min(1, Math.max(0, (top - p[1]) / (top - bottom)));
    return half - Math.hypot(Math.max(d, 0), p[0] - bow * t * (2 - t));
  };
  const m = middle / 2 + 0.004;
  const solid = M().levelSet(distance, { min: [-m, bottom - m, Math.min(...zs) - m], max: [bow + m, top + m, Math.max(...zs) + m] }, 0.003);
  return { solid, lined: () => 0 };
}

function shells(breed: DogBreed): PetShell[] {
  const out: PetShell[] = [];
  const { colour, head, coat, floor } = breed;
  const fur = (name: string, solid: Manifold, bones: readonly DogBone[], paint: Coat | string, softness = 0.035) =>
    out.push({ name, paint: typeof paint === "string" ? { kind: "fur", color: paint, floor } : { kind: "fur", color: colour.fur, floor, coat: paint }, solid, bones, softness });
  const sides = [["L", 1], ["R", -1]] as const;

  // The body: a short chunky loaf, its chest rising full under the chin where the head sits on it.
  fur("torso", soft(breed.torso.lumps, breed.torso.blend, 0.01), ["Chest", "Hips", "Neck"], coat.body, 0.06);

  // The head: the skull with its full cheeks (the face widest at them) and the short round muzzle swelling out of it,
  // one soft form painted with its markings; the nose and the smile on its face, the dark mouth behind the chin, and
  // the chin and tongue on the jaw (so they drop with it).
  const lumps = both(head.lumps), skull = softDistance(lumps, head.blend), centre = head.lumps[0]!.at;
  const front = Math.max(...lumps.map(({ at, r }) => at[2] + r[2])) + head.blend;
  const onFace = (x: number, y: number, out = 0.0005): Vec3 => {
    const p = faceAt(skull, x, y, front, centre[2]);
    return [x, y, p[2] + out];
  };
  fur("head", soft(lumps, head.blend, 0.007), ["Head"], coat.head);
  out.push({ name: "nose", paint: { kind: "glass", color: colour.nose }, solid: ellipsoid(onFace(0, head.nose.y, head.nose.r[2] * 0.5), head.nose.r, 24), bones: ["Head"], softness: 0.03 });
  if (head.smile) out.push(...smile({ on: onFace, top: head.nose.y - head.nose.r[1] - 0.001, parting: head.smile.parting, corner: head.smile.corner,
    sag: head.smile.sag, radius: 0.0008, colour: colour.mouth, bone: "Head" }));
  fur("mouth", ellipsoid(head.mouth.at, head.mouth.r), ["Head"], colour.mouth);
  fur("chin", ellipsoid(head.chin.at, head.chin.r), ["Jaw"], coat.head);
  if (head.tongue) fur("tongue", tongue(head.tongue), ["Jaw"], colour.tongue);
  // Each eye looks out `gaze` from straight ahead: from a point on the midline behind it.
  const eye = breed.skeleton.joints["Lid.L"], from: Vec3 = [0, eye[1], eye[2] - eye[0] / Math.tan((head.gaze * Math.PI) / 180)];
  out.push(...eyes({ at: eye, radius: head.eye, from, iris: colour.iris, irisWidth: head.iris, lid: { kind: "fur", color: colour.lid, floor }, lash: colour.mouth }));

  // The ears: thick, round-tipped, upright and lined pink; or long thick velvet leaves hung from the top of the head.
  // Each is built in its own frame (the right one mirrored), turned outward and set on its joint.
  const { ear } = breed;
  const { solid: own, lined } = ear.kind === "prick" ? prickEar(ear.outline, ear.rim, ear.inset) : dropEar(ear.outline, ear.thickness, ear.bow);
  for (const [side, x] of sides) {
    const joint = breed.skeleton.joints[`Ear.${side}`], a = (ear.turn * Math.PI) / 180;
    const solid = (x > 0 ? own : own.mirror([1, 0, 0])).rotate([0, x * ear.turn, 0]).translate(joint);
    // A point back in the left ear's own frame: off the joint, turned back, mirrored for the right.
    const frame = (p: Vec3): Vec3 => {
      const dx = x * (p[0] - joint[0]), dz = p[2] - joint[2];
      return [Math.cos(a) * dx - Math.sin(a) * dz, p[1] - joint[1], Math.sin(a) * dx + Math.cos(a) * dz];
    };
    fur(`ear.${side}`, solid, [`Ear.${side}`], p => {
      const q = frame(p);
      return coat.ear(q, lined(q));
    });
  }

  // The tail: a little fox brush, or a thin whip carried high.
  fur("tail", tube(breed.tail.map(s => [s]), 0.012, 18), ["Hips", "Tail.1", "Tail.2"], coat.tail, 0.03);

  // The legs: short and thick, each ending in a round paw that swells out of it.
  for (const [side, x] of sides) {
    const limb = ({ lumps, blend }: Soft) => soft(lumps.map(({ at, r }) => ({ at: [x * at[0], at[1], at[2]] as Vec3, r })), blend, 0.006);
    fur(`arm.${side}`, limb(breed.arm), ["Chest", `UpperArm.${side}`, `Forearm.${side}`, `Paw.${side}`], coat.legs, 0.03);
    fur(`leg.${side}`, limb(breed.leg), ["Hips", `Thigh.${side}`, `Shin.${side}`, `Foot.${side}`], coat.legs, 0.03);
  }
  return out;
}

/** A breed of dog as its root of the `pets` pack. */
export function generateDog(breed: DogBreed): AssetDocument {
  return withManifoldScope(() => petDocument(breed.root, shells(breed), breed.skeleton));
}
