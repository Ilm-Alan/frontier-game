// Marshmallow, the Bichon Frise: First Flight's finale pet, the skinned root `pet:DOG_BICHON`
// of the `pets` pack on her own skeleton (src/shared/pet-rig.ts BICHON), moving in the dogs' clips (pet-clips.ts) in
// her own temperament. Built to her cute target: a cotton ball of a dog from a few large soft
// volumes: her head the breed's round pom-pom (well over half her height), a cloud of big round puffs sat on her chest,
// a cloud of its own, with a break between them at the neck; big glossy near-black eyes with round catch-lights set low
// in the face, hugging a raised puff of a muzzle (two round pads swelling out of a snout of fur) with a small black
// button nose on top, a pink blush on each cheek, her mouth open under the pads with the tongue out over the chin (no
// drawn smile: the pads are her upper lip); a soft round body on four short stubby legs, each ending in a puffy round
// foot; a big round pom of a tail standing up off her rump. Each fur volume is a `pom` (forms.ts): a smooth form with
// its outline scalloped by soft round lobes, shaded
// mostly as the smooth form (the head's, chest's and tail's puffs more as lumps, so they read) and shadowed by a coarse
// copy of it hidden inside (skin.ts), so the coat reads as fur at its edges and never creases across it; painted warm
// white at the fur's light top (WHITE), so no part of her greys in shade. +z is forward, feet on y = 0; about 0.5 m nose
// to tail, 0.47 m to the top of her head.
import type { Manifold } from "manifold-3d";
import { BICHON } from "../../src/shared/pet-rig";
import { linearColor } from "../../src/shared/look";
import type { AssetDocument } from "../core/mesh";
import type { Vec3 } from "../core/types";
import { withManifoldScope } from "../core/manifold";
import { eyes, tongue } from "./face";
import { blend, ellipsoid, inside, lathe, M, pom, smoothstep, soft, unit, type Pom } from "./forms";
import { petDocument, type PetShell } from "./skin";

const ROOT = "pet:DOG_BICHON";
type Bone = keyof typeof BICHON.joints;
/** Her coat (sRGB): warm white fur and its blush, glossy near-black eyes, a black nose, a dark mouth, a pink tongue. */
const COAT = { fur: "#FFF5EA", blush: "#F5A39D", iris: "#2C150C", nose: "#0B0809", mouth: "#3A2522", tongue: "#E9838C" } as const;
/** The least painted value of her fur (skin.ts: 0 its dark foot, 1 its light top): white even in shade. */
const WHITE = 0.95;

/**
 * The pom-pom: her head's ball of fur (the smooth form's centre and radii; its lobes about `spacing` apart, each reaching
 * `reach` of that so the hollows between them cut in and its rim scallops in big round puffs, rise up to `depth` more,
 * `face` of that over her face, and shade `shade` as lumps).
 */
const HEAD = { at: [0, 0.334, 0.166] as Vec3, r: [0.122, 0.112, 0.112] as Vec3, spacing: 0.046, reach: 0.72, depth: 0.02, face: 0.44, shade: 0.6 } as const;
/** Where her face looks out of the pom-pom, from its centre: eyes, nose and muzzle sit in this calm patch of it, low on the ball. */
const FACE = unit([0, -0.42, 1]);
/** The eye: its centre the lids' joint (pet-rig.ts), its radius, its iris's width, how far out from straight ahead it looks (degrees). */
const EYE = { at: BICHON.joints["Lid.L"], radius: 0.025, iris: 0.039, gaze: 12 } as const;
/** The muzzle: a raised puff of two soft round pads (the left's) close to the face; the nose on top between them, a glossy black button. */
const PAD = { at: [0.0165, 0.272, 0.278] as Vec3, r: [0.0195, 0.0185, 0.019] as Vec3 } as const;
const NOSE = { at: [0, 0.287, 0.29] as Vec3, r: [0.0154, 0.0102, 0.0098] as Vec3 } as const;
/** The muzzle's root: the fur it swells out of, reaching back into the face so the pads sit in it, its lower edge clear of the mouth. */
const SNOUT = { at: [0, 0.27, 0.25] as Vec3, r: [0.042, 0.028, 0.03] as Vec3 } as const;
/** Her tongue (face.ts TongueSpec): from inside the mouth over the chin, its tip hanging over the chin's front. */
const TONGUE = { root: [0.2535, 0.268], leaves: 5, length: 0.033, curl: 85, width: [0.016, 0.026], thickness: 0.007, groove: 0.35 } as const;
/** Each cheek's blush (the left's; the right mirrors it): a soft pink oval, `strength` of the way to COAT.blush at its middle. */
const BLUSH = { at: [0.062, 0.286, 0.258] as Vec3, r: [0.021, 0.017, 0.021] as Vec3, strength: 0.9 } as const;
/** The legs' lobe depth, and their soles' calm rise (a share of it): their smooth form stands that far over the floor, so the coat's soles meet it. */
const SOLE = { level: 0.3, depth: 0.016 } as const;

function shells(): PetShell[] {
  const out: PetShell[] = [];
  const cream = linearColor(COAT.fur), pink = linearColor(COAT.blush);
  const fur = (name: string, shape: Pom | Manifold, bones: readonly Bone[], softness = 0.035, coat?: (p: Vec3) => readonly [number, number, number]) => {
    const paint = { kind: "fur", color: COAT.fur, floor: WHITE, ...(coat ? { coat } : {}) } as const;
    if (shape instanceof M()) out.push({ name, paint, solid: shape, bones, softness });
    else out.push({ name, paint, solid: shape.solid, bones, softness, normals: shape.normals, casts: false },
      { name: `${name}.shadow`, paint, solid: shape.caster, bones, softness });
  };
  const add = (name: string, colour: string, solid: Manifold, bones: readonly Bone[], glass = false) =>
    out.push({ name, paint: glass ? { kind: "glass", color: colour } : { kind: "fur", color: colour }, solid, bones, softness: 0.03 });
  const seed = (name: string) => `pets:${ROOT}/${name}`;

  // The body: a short, deep, rounded loaf (along +z, a little flatter than round in section), the rump full; and in
  // front of it her chest, a cloud of its own under her chin, so the head sits on it with a break at the neck and her
  // front legs show below it. Each form is built twice, finely for its coat and coarsely for its shadow.
  const loaf = (step: number, segments: number) => lathe([[0, -0.192], [0.05, -0.184], [0.073, -0.158], [0.083, -0.11], [0.08, -0.04], [0.081, 0.02],
    [0.08, 0.07], [0.07, 0.11], [0.045, 0.14], [0, 0.15]], step, segments).rotate([90, 0, 0]).scale([1, 0.92, 1]).translate([0, 0.17, 0]);
  fur("torso", pom(seed("torso"), loaf(0.014, 30), loaf(0.04, 12), { spacing: 0.05, depth: 0.026, least: 0.25, shade: 0.5 }), ["Chest", "Hips", "Neck"], 0.06);
  const breast = (segments: number) => M().sphere(1, segments).scale([0.08, 0.07, 0.07]).translate([0, 0.171, 0.125]);
  fur("chest", pom(seed("chest"), breast(64), breast(16), { spacing: 0.045, depth: 0.032, least: 0.25, shade: 0.62 }), ["Chest", "Neck"], 0.06);

  // The head: the pom-pom of big round puffs, calm over the face, a blush on each cheek; the muzzle's raised puff with a
  // bold glossy black button of a nose sitting proud on top, and under the pads the open mouth: the tongue out over the
  // chin, a dark mouth behind them.
  const facing = (n: Vec3) => smoothstep(Math.cos(0.75), Math.cos(0.45), n[0] * FACE[0] + n[1] * FACE[1] + n[2] * FACE[2]);
  const blush = (p: Vec3) => blend(cream, pink, BLUSH.strength * inside([Math.abs(p[0]), p[1], p[2]], BLUSH.at, BLUSH.r, 0.55));
  const ball = (segments: number) => M().sphere(1, segments).scale(HEAD.r).translate(HEAD.at);
  fur("skull", pom(seed("skull"), ball(80), ball(20), { spacing: HEAD.spacing, reach: HEAD.reach, depth: HEAD.depth, least: 0.3, calm: { level: HEAD.face, at: facing }, shade: HEAD.shade }),
    ["Head"], 0.035, blush);
  fur("muzzle", soft([...[1, -1].map(x => ({ at: [x * PAD.at[0], PAD.at[1], PAD.at[2]] as Vec3, r: PAD.r })), SNOUT], 0.006, 0.004), ["Head"]);
  add("nose", COAT.nose, ellipsoid(NOSE.at, NOSE.r, 20), ["Head"], true);
  add("mouth", COAT.mouth, ellipsoid([0, 0.25, 0.268], [0.017, 0.01, 0.012], 32), ["Head"]);
  fur("chin", ellipsoid([0, 0.241, 0.259], [0.017, 0.009, 0.02], 32), ["Jaw"]);
  add("tongue", COAT.tongue, tongue(TONGUE), ["Jaw"]);
  // Each eye looks out `gaze` from straight ahead: from a point on the midline behind it.
  const from: Vec3 = [0, EYE.at[1], EYE.at[2] - EYE.at[0] / Math.tan((EYE.gaze * Math.PI) / 180)];
  out.push(...eyes({ at: EYE.at, radius: EYE.radius, from, iris: COAT.iris, irisWidth: EYE.iris, lid: { kind: "fur", color: COAT.fur, floor: WHITE }, lash: COAT.mouth }));

  // The plume: a big round pom of a tail standing up off the rump on a short stalk; it moves whole on the tail's root bone.
  const plume = (step: number, segments: number) => lathe([[0, 0], [0.024, 0.01], [0.04, 0.025], [0.064, 0.055], [0.076, 0.09], [0.074, 0.122], [0.058, 0.148], [0.03, 0.164], [0, 0.168]],
    step, segments).rotate([-12, 0, 0]).translate([0, 0.186, -0.184]);
  fur("tail", pom(seed("tail"), plume(0.01, 24), plume(0.03, 10), { spacing: 0.042, depth: 0.02, least: 0.35, shade: 0.45 }), ["Tail.1"]);

  // The legs: stubby columns from under the body, each ending in a puffy round foot wider than the leg over a soft
  // ankle. Their soles settle flat on the floor.
  const sole = { level: SOLE.level, at: (n: Vec3) => smoothstep(-0.45, -0.8, n[1]) };
  const floor = 0.001 + SOLE.level * SOLE.depth;
  const arm = (step: number, segments: number) => lathe([[0, floor], [0.038, floor + 0.001], [0.05, floor + 0.02], [0.046, 0.042], [0.033, 0.062],
    [0.032, 0.085], [0.031, 0.11], [0.025, 0.135], [0, 0.145]], step, segments);
  const leg = (step: number, segments: number) => lathe([[0, floor], [0.038, floor + 0.001], [0.051, floor + 0.02], [0.047, 0.042], [0.035, 0.062],
    [0.037, 0.085], [0.041, 0.115], [0.036, 0.14], [0, 0.15]], step, segments);
  for (const side of ["L", "R"] as const) {
    const front = BICHON.joints[`Paw.${side}`], hind = BICHON.joints[`Foot.${side}`];
    fur(`arm.${side}`, pom(seed(`arm.${side}`), arm(0.012, 18).translate([front[0], 0, front[2]]), arm(0.035, 10).translate([front[0], 0, front[2]]),
      { spacing: 0.03, depth: SOLE.depth, least: 0.25, calm: sole, shade: 0.6 }), ["Chest", `UpperArm.${side}`, `Forearm.${side}`, `Paw.${side}`], 0.03);
    fur(`leg.${side}`, pom(seed(`leg.${side}`), leg(0.012, 18).translate([hind[0], 0, hind[2]]), leg(0.035, 10).translate([hind[0], 0, hind[2]]),
      { spacing: 0.03, depth: SOLE.depth, least: 0.25, calm: sole, shade: 0.6 }), ["Hips", `Thigh.${side}`, `Shin.${side}`, `Foot.${side}`], 0.03);
  }
  return out;
}

/** Marshmallow as the `pets` pack's `pet:DOG_BICHON` root. */
export function generateBichon(): AssetDocument {
  return withManifoldScope(() => petDocument(ROOT, shells(), BICHON));
}
