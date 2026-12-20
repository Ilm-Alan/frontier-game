// The pets' skeletons: bone names, parents and rest transforms, read by the generator
// (build/pets) to skin a pet and by the client (client/view/pet.ts) to pose it, as rigs.ts is for the actors. Each pet
// has its own, so its legs, neck and body keep their own lengths: Biscuit's stumpy corgi legs, Waffles' pup legs,
// Marshmallow's short fluffy columns, Mochi's own. Positions are relative to the parent bone (or the pet's root), in
// metres, +y up, +z forward (the way it faces), +x its left; every rest rotation is the identity, so a pose is a
// rotation (and a scale: squash and stretch) per bone from these. The dogs and the cat share their bones' names (the
// cat has two more tail bones), so one channel layout and one leg solver pose them all (pet-clips.ts).
// Each eye's lids hinge at its centre (`Lid.*` and `LowerLid.*` stand there): the upper lid swings down over it from
// the brow (a blink, sleep), the lower one up from the cheek (the happy eyes: an upturned crescent).
import type { RigBone, RigDefinition } from "./rigs";
import type { PetSpecies } from "./content";

type Point = readonly [number, number, number];
type Joints<B extends string> = Readonly<Record<B, Point>>;

const DOG_BONES = [
  "Chest", "Neck", "Head", "Jaw", "Ear.L", "Ear.R", "Lid.L", "Lid.R", "LowerLid.L", "LowerLid.R", "Hips", "Tail.1", "Tail.2",
  "UpperArm.L", "Forearm.L", "Paw.L", "UpperArm.R", "Forearm.R", "Paw.R", "Thigh.L", "Shin.L", "Foot.L", "Thigh.R", "Shin.R", "Foot.R",
] as const;
export type DogBone = (typeof DOG_BONES)[number];
/** The cat's bones: the dog's and a long tail in four (so it can curl round her, stand in a question mark and flick at its tip). */
export type CatBone = DogBone | "Tail.3" | "Tail.4";

const PARENTS: Readonly<Record<CatBone, CatBone | null>> = {
  Chest: null, Neck: "Chest", Head: "Neck", Jaw: "Head", "Ear.L": "Head", "Ear.R": "Head", "Lid.L": "Head", "Lid.R": "Head",
  "LowerLid.L": "Head", "LowerLid.R": "Head", Hips: "Chest", "Tail.1": "Hips", "Tail.2": "Tail.1", "Tail.3": "Tail.2", "Tail.4": "Tail.3",
  "UpperArm.L": "Chest", "Forearm.L": "UpperArm.L", "Paw.L": "Forearm.L",
  "UpperArm.R": "Chest", "Forearm.R": "UpperArm.R", "Paw.R": "Forearm.R",
  "Thigh.L": "Hips", "Shin.L": "Thigh.L", "Foot.L": "Shin.L",
  "Thigh.R": "Hips", "Shin.R": "Thigh.R", "Foot.R": "Shin.R",
};
/** The bones whose span runs on to their child's joint (the neck, the tail, the legs). */
const CHAIN: Readonly<Partial<Record<CatBone, CatBone>>> = {
  Neck: "Head", "Tail.1": "Tail.2", "Tail.2": "Tail.3", "Tail.3": "Tail.4",
  "UpperArm.L": "Forearm.L", "Forearm.L": "Paw.L", "UpperArm.R": "Forearm.R", "Forearm.R": "Paw.R",
  "Thigh.L": "Shin.L", "Shin.L": "Foot.L", "Thigh.R": "Shin.R", "Shin.R": "Foot.R",
};

/**
 * Where a pet's other bones' spans end (model space), the left's given for both sides: the chest's (back toward the
 * hips), the head's (out to the nose), the jaw's, an ear's tip, the hips' (forward), the last tail bone's tip, a paw's
 * and a hind foot's toes.
 */
interface Ends { Chest: Point; Head: Point; Jaw: Point; Ear: Point; Hips: Point; Tail: Point; Paw: Point; Foot: Point }

/** A pet's skeleton: its joints in its own space (rest pose, standing, feet on y = 0), each bone's span's end, its rig. */
export interface PetSkeleton<B extends string = DogBone> {
  readonly joints: Joints<B>;
  /** Where each bone's own span ends: what the skin weighs its vertices against (build/pets/skin.ts). */
  readonly tips: Joints<B>;
  /** Extra front-ankle support for the coat's skinned sole sitting and side puffs lying down (m). */
  readonly pawSupport: { readonly sit: number; readonly lie: number };
  readonly rig: RigDefinition;
}

/**
 * How far each lid rests swung away from the eye (degrees, about its joint's x): the upper up into the brow (shut, the
 * client turns it this far forward), the lower down into the cheek from its happy place over the eye (the client turns
 * it this far back up for the happy eyes).
 */
export const LIDS = { upper: 135, lower: 115 } as const;

function skeleton<B extends CatBone>(joints: Joints<B>, ends: Ends, pawSupport = { sit: 0, lie: 0 }): PetSkeleton<B> {
  const names = Object.keys(joints) as B[];
  const end = (name: B): Point => {
    const chained = CHAIN[name];
    if (chained && chained in joints) return joints[chained as B];
    const base = name.replace(/\.[LR]$/, "");
    const own = ({ Chest: ends.Chest, Head: ends.Head, Jaw: ends.Jaw, Ear: ends.Ear, Hips: ends.Hips, Paw: ends.Paw, Foot: ends.Foot } as Record<string, Point>)[base]
      ?? (base.startsWith("Tail") ? ends.Tail : null);
    if (!own) return joints[name];
    return name.endsWith(".R") ? [-own[0], own[1], own[2]] : own;
  };
  return {
    joints,
    tips: Object.fromEntries(names.map(name => [name, end(name)])) as Record<B, Point>,
    pawSupport,
    rig: {
      bones: names.map((name): RigBone => {
        const at = joints[name], parent = PARENTS[name] as B | null, from = parent ? joints[parent] : [0, 0, 0];
        return { name, parent, position: [at[0] - from[0]!, at[1] - from[1]!, at[2] - from[2]!], rotation: [0, 0, 0, 1] };
      }),
    },
  };
}

/** A dog's legs: shoulder and hip apart (x), the front and hind feet's place (z), and each leg's three joints' heights. */
interface Legs { x: number; front: number; hind: number; arm: readonly [number, number, number]; leg: readonly [number, number, number] }
const legs = ({ x, front, hind, arm, leg }: Legs) => ({
  "UpperArm.L": [x, arm[0], front], "Forearm.L": [x, arm[1], front], "Paw.L": [x, arm[2], front],
  "UpperArm.R": [-x, arm[0], front], "Forearm.R": [-x, arm[1], front], "Paw.R": [-x, arm[2], front],
  "Thigh.L": [x, leg[0], hind], "Shin.L": [x, leg[1], hind], "Foot.L": [x, leg[2], hind],
  "Thigh.R": [-x, leg[0], hind], "Shin.R": [-x, leg[1], hind], "Foot.R": [-x, leg[2], hind],
}) as const;
/** Both eyes' lids, upper and lower, hinged at the left eye's centre (the right mirrors it). */
const lids = ([x, y, z]: Point) => ({ "Lid.L": [x, y, z], "Lid.R": [-x, y, z], "LowerLid.L": [x, y, z], "LowerLid.R": [-x, y, z] }) as const;

/**
 * Biscuit the corgi: a long low loaf on stumpy legs (the belly 6 cm off the deck), a big round head set low on the
 * chest (about half his height to the skull's top, 0.42 m), two short upright ears; his fox brush rests low (13° up)
 * so his temperament's tail lifts it half up.
 */
export const CORGI = skeleton({
  Chest: [0, 0.15, 0.06], Neck: [0, 0.2, 0.11], Head: [0, 0.25, 0.15], Jaw: [0, 0.262, 0.245],
  "Ear.L": [0.075, 0.395, 0.15], "Ear.R": [-0.075, 0.395, 0.15], ...lids([0.06, 0.299, 0.258]),
  Hips: [0, 0.15, -0.12], "Tail.1": [0, 0.24, -0.245], "Tail.2": [0, 0.248, -0.28],
  ...legs({ x: 0.068, front: 0.122, hind: -0.13, arm: [0.11, 0.065, 0.03], leg: [0.115, 0.07, 0.03] }),
}, {
  Chest: [0, 0.15, -0.02], Head: [0, 0.297, 0.31], Jaw: [0, 0.255, 0.3], Ear: [0.091, 0.48, 0.147], Hips: [0, 0.15, -0.04],
  Tail: [0, 0.268, -0.362], Paw: [0.066, 0.012, 0.167], Foot: [0.072, 0.012, -0.095],
});
/**
 * Waffles the beagle pup: a big round domed head (45 % of his height to the skull's top, 0.45 m) set on a full chest
 * well ahead of his front paws, long drop ears hung forward from the skull's top sides (so the far one frames his face
 * in a three-quarter view), a plump body (the belly 7.5 cm off the deck) on a pup's legs; his whip of a tail rises off
 * the top of his rump, resting 32° up so his temperament's lift stands it straight up.
 */
export const BEAGLE = skeleton({
  Chest: [0, 0.184, 0.08], Neck: [0, 0.244, 0.15], Head: [0, 0.284, 0.19], Jaw: [0, 0.284, 0.285],
  "Ear.L": [0.088, 0.407, 0.21], "Ear.R": [-0.088, 0.407, 0.21], ...lids([0.054, 0.337, 0.28]),
  Hips: [0, 0.184, -0.12], "Tail.1": [0, 0.224, -0.24], "Tail.2": [0, 0.264, -0.304],
  ...legs({ x: 0.056, front: 0.136, hind: -0.13, arm: [0.154, 0.092, 0.035], leg: [0.159, 0.097, 0.035] }),
}, {
  Chest: [0, 0.184, -0.02], Head: [0, 0.324, 0.34], Jaw: [0, 0.269, 0.315], Ear: [0.13, 0.212, 0.238], Hips: [0, 0.184, -0.04],
  Tail: [0, 0.304, -0.367], Paw: [0.056, 0.012, 0.18], Foot: [0.072, 0.012, -0.08],
});
/**
 * Marshmallow the Bichon: her round pom-pom of a head sat on a cloud of a chest with a break between them at the neck,
 * a soft round body on short stubby legs (the belly 7.5 cm off the deck under the chest). Her ankles stand at her round
 * feet's middle (4.2 cm up), so a leg laid along the floor rests on its fluff rather than through it.
 */
export const BICHON = skeleton({
  Chest: [0, 0.165, 0.06], Neck: [0, 0.21, 0.11], Head: [0, 0.265, 0.14], Jaw: [0, 0.288, 0.254],
  "Ear.L": [0.09, 0.39, 0.16], "Ear.R": [-0.09, 0.39, 0.16], ...lids([0.034, 0.3086, 0.2671]),
  Hips: [0, 0.165, -0.11], "Tail.1": [0, 0.215, -0.17], "Tail.2": [0, 0.26, -0.2],
  ...legs({ x: 0.05, front: 0.105, hind: -0.115, arm: [0.13, 0.085, 0.042], leg: [0.135, 0.088, 0.042] }),
}, {
  Chest: [0, 0.165, -0.02], Head: [0, 0.29, 0.3], Jaw: [0, 0.256, 0.29], Ear: [0.105, 0.42, 0.16], Hips: [0, 0.165, -0.04],
  Tail: [0, 0.3, -0.21], Paw: [0.05, 0.012, 0.135], Foot: [0.05, 0.012, -0.09],
}, { sit: 0.0045, lie: 0.007 });
/**
 * The cats, Mochi and Meatloaf, one body in two coats: a big round kitten's head wider than tall (its skull's centre
 * 0.31 m up, its big eyes set low in the face) sat low on the chest with no neck, a full round pear of a body on short
 * thick legs (the belly about 4.5 cm off the deck), a long thick tail on four bones. The chest pivots in front of the
 * shoulders and the neck just above it, so as a cat sits (pet-cat.ts) its chest tips up and its rump tucks under while
 * its head stays put; the front legs' joints sit high inside the chest so the paws still reach the floor ahead.
 */
export const CAT = skeleton({
  Chest: [0, 0.145, 0.09], Neck: [0, 0.155, 0.09], Head: [0, 0.225, 0.095], Jaw: [0, 0.25, 0.16],
  "Ear.L": [0.077, 0.378, 0.112], "Ear.R": [-0.077, 0.378, 0.112], ...lids([0.0497, 0.2843, 0.1858]),
  Hips: [0, 0.135, -0.04], "Tail.1": [0, 0.15, -0.105], "Tail.2": [0, 0.155, -0.175], "Tail.3": [0, 0.158, -0.245], "Tail.4": [0, 0.16, -0.315],
  ...legs({ x: 0.04, front: 0.065, hind: -0.06, arm: [0.215, 0.105, 0.028], leg: [0.16, 0.088, 0.028] }),
}, {
  Chest: [0, 0.145, -0.02], Head: [0, 0.278, 0.245], Jaw: [0, 0.226, 0.222], Ear: [0.102, 0.454, 0.104], Hips: [0, 0.135, -0.12],
  Tail: [0, 0.161, -0.385], Paw: [0.04, 0.012, 0.105], Foot: [0.042, 0.012, -0.015],
});

/**
 * Every root of the `pets` pack (content PET presets' `model`) and its species: Biscuit the corgi, Waffles the beagle
 * pup and Marshmallow the Bichon Frise (the dogs' motion, each on its own skeleton, in its own shape, coat and
 * temperament), and the cats on one skeleton in their own coats: Mochi (`pet:CAT`) and Meatloaf (`pet:CAT_GINGER`).
 */
export const PET_ROOTS = { "pet:DOG": "DOG", "pet:DOG_BEAGLE": "DOG", "pet:DOG_BICHON": "DOG", "pet:CAT": "CAT", "pet:CAT_GINGER": "CAT" } as const satisfies Readonly<Record<string, PetSpecies>>;
export type PetRoot = keyof typeof PET_ROOTS;
/** Each root's skeleton: the generator skins it on this, the client poses it and solves its legs by it. */
export const PET_SKELETONS: Readonly<Record<PetRoot, PetSkeleton>> = { "pet:DOG": CORGI, "pet:DOG_BEAGLE": BEAGLE, "pet:DOG_BICHON": BICHON, "pet:CAT": CAT, "pet:CAT_GINGER": CAT };
export const PETS_PACK = "pets";
