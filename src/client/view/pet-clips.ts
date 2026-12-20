import { random } from "../../shared/random";
// The dogs' motion: procedural, from what the server says a pet is doing (its state, pet.ts)
// and how fast it is drawn moving, so it never plays a canned loop against its real pace. A pose is a row of channels
// (the body's height, its squash and its breath, each bone's turns, each leg's three joint angles) that postures blend
// and overlays add to:
// - postures: standing (still, walking or trotting with a bouncing patter: each foot planted while the body passes over
// it, so nothing slides), sitting, the petted wiggle, curled asleep, and the play bow and the ear scratch of an idle
// moment; blended by springs (pet-life.ts Postures), so each eases in and a sit lands with one small bounce;
// - overlays: the breath (deeper asleep, with sighs), squash and stretch, the head turned toward someone and the held
// tilt, the happy eyes (petted, arriving, wagging), blinks, ear flicks and the ears' and tail's lag and follow-through
// (pet-life.ts Swing), sniffs, panting, the wag, idle moments (a yawn, a head shake, a sneeze), twitches in its sleep.
// Each breed plays the same clips in its own temperament (DogTemperament: Biscuit the corgi, Waffles the beagle pup,
// Marshmallow the Bichon) on its own legs (LegFrame).
// Legs are solved in the body's side plane (two bones and a paw, the elbows back and the stifles forward), from where
// each foot should stand, after the body is placed. Angles are radians about the bone's own axes: +x pitch turns +y
// toward +z (a leg swings back, the head drops), +y yaw turns +z toward +x (its left), +z roll turns +y toward −x.
// The channels, the leg solver, the gaits' feet and the lids are shared with the cat's animator (pet-cat.ts), whose
// rig names the same bones.
import type { PetState } from "../../shared/protocol";
import { LIDS, type DogBone } from "../../shared/pet-rig";
import { Blinks, Breath, envelope, Moments, Postures, Swing, Tilt, type Pace, type SwingStyle } from "./pet-life";

/** The channels every pet's pose has, in order (the cat's adds its two last tail bones after them). */
export const PET_CHANNELS = [
  "rootY", "chestPitch", "chestRoll", "chestYaw", "hipsPitch", "hipsYaw", "hipsRoll", "neckPitch", "neckYaw", "headPitch",
  "headYaw", "headRoll", "jaw", "earLPitch", "earLRoll", "earRPitch", "earRRoll", "lid", "lowerLid", "tail1Pitch", "tail1Yaw",
  "tail2Pitch", "tail2Yaw", "squash", "swell", "headSquash",
  "LF0", "LF1", "LF2", "RF0", "RF1", "RF2", "LH0", "LH1", "LH2", "RH0", "RH1", "RH2",
] as const;
type Channel = (typeof PET_CHANNELS)[number];
/** Each shared channel's index in a pose. */
export const C = Object.fromEntries(PET_CHANNELS.map((name, i) => [name, i])) as Record<Channel, number>;
export type PetPose = Float32Array;
const newPose = (): PetPose => new Float32Array(PET_CHANNELS.length);
const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x));

/** The legs: which side (+1 left), front or hind, and their first channel. */
export const LEGS = [
  { name: "LF", side: 1, front: true }, { name: "RF", side: -1, front: true },
  { name: "LH", side: 1, front: false }, { name: "RH", side: -1, front: false },
] as const;
export type Leg = (typeof LEGS)[number];

/** (y, z) turned by `a` about +x. */
const turn = (y: number, z: number, a: number): [number, number] => [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];

type LegJoint = "Chest" | "Hips" | "UpperArm.L" | "Forearm.L" | "Paw.L" | "Thigh.L" | "Shin.L" | "Foot.L";
type Point = readonly [number, number, number];

/** How a pet sits on its legs (LegFrame.seat): the body's pitch and height, and where its hind feet fold under it. */
export interface Seat { pitch: number; rootY: number; hindZ: number }

/** A rig's legs in the side plane (y, z), from its skeleton (pet-rig.ts; each leg straight down at rest). */
export class LegFrame {
  private readonly chest: readonly number[];
  private readonly shoulder: readonly [number, number];
  private readonly hips: readonly [number, number];
  private readonly thigh: readonly [number, number];
  private readonly arm: readonly [number, number];
  private readonly hind: readonly [number, number];
  /** How far out to each side the shoulders and the hips stand (a roll of the body lifts one side's legs, drops the other's). */
  private readonly wide: { readonly front: number; readonly hind: number };
  /** How far forward of its ankle each paw's toes reach: tipped toes-down by a, they drop this × sin a below its sole. */
  private readonly toes: { readonly front: number; readonly hind: number };
  /** The ankle's height over the floor with the paw flat, and each foot's place under the body at rest. */
  readonly ankle: number;
  readonly foot: { readonly front: number; readonly hind: number };
  /** The chest joint's height standing (lying down lowers it to the body's half-height). */
  readonly chestY: number;
  /** Coat support belongs to the breed's physical leg frame, not its temperament. */
  readonly pawSupport: { readonly sit: number; readonly lie: number };

  constructor({ joints: j, tips, pawSupport = { sit: 0, lie: 0 } }: {
    joints: Readonly<Record<LegJoint, Point>>;
    tips: Readonly<Record<"Paw.L" | "Foot.L", Point>>;
    pawSupport?: { readonly sit: number; readonly lie: number };
  }) {
    this.chest = j.Chest;
    this.shoulder = [j["UpperArm.L"][1] - j.Chest[1], j["UpperArm.L"][2] - j.Chest[2]];
    this.hips = [j.Hips[1] - j.Chest[1], j.Hips[2] - j.Chest[2]];
    this.thigh = [j["Thigh.L"][1] - j.Hips[1], j["Thigh.L"][2] - j.Hips[2]];
    this.arm = [j["UpperArm.L"][1] - j["Forearm.L"][1], j["Forearm.L"][1] - j["Paw.L"][1]];
    this.hind = [j["Thigh.L"][1] - j["Shin.L"][1], j["Shin.L"][1] - j["Foot.L"][1]];
    this.wide = { front: j["UpperArm.L"][0], hind: j["Thigh.L"][0] };
    this.toes = { front: tips["Paw.L"][2] - j["Paw.L"][2], hind: tips["Foot.L"][2] - j["Foot.L"][2] };
    this.ankle = j["Paw.L"][1];
    this.foot = { front: j["Paw.L"][2], hind: j["Foot.L"][2] };
    this.chestY = j.Chest[1];
    this.pawSupport = pawSupport;
  }

  /** A leg's top joint (shoulder or hip) in the side plane (y, z), the body pitched `cp`, the hips a further `hp`, raised `root`. */
  joint(front: boolean, cp: number, hp: number, root: number): [number, number] {
    const chest = this.chest;
    if (front) {
      const s = turn(this.shoulder[0], this.shoulder[1], cp);
      return [chest[1]! + root + s[0], chest[2]! + s[1]];
    }
    const h = turn(this.hips[0], this.hips[1], cp), t = turn(this.thigh[0], this.thigh[1], cp + hp);
    return [chest[1]! + root + h[0] + t[0], chest[2]! + h[1] + t[1]];
  }

  /**
 * How it sits: its body pitched up as far as `most` (rad) allows with its hips' joint `rump` m off the floor (the
 * rump down on it) and its front paws still on the floor with a little bend in the legs; the hind feet fold under
 * the hip. Short legs sit lower and less upright, so every rig's front paws stay down.
 */
  seat(rump: number, most: number, hips: number): Seat {
    const reach = 0.96 * (this.arm[0] + this.arm[1]);
    let best: Seat = { pitch: 0, rootY: rump - this.joint(false, 0, hips, 0)[0], hindZ: this.foot.hind };
    for (let k = 1; k <= 40; k++) {
      const pitch = -most * (k / 40), rootY = rump - this.joint(false, pitch, hips, 0)[0];
      if (this.joint(true, pitch, 0, rootY)[0] - this.ankle > reach) break;
      best = { pitch, rootY, hindZ: this.joint(false, pitch, hips, rootY)[1] + 0.03 };
    }
    return best;
  }

  /**
 * A leg's top joint (shoulder or hip) as `pose` places the body: pitched, raised, and rolled (a roll lifts this side's
 * shoulder or hip, or drops it, and the foot with it).
 */
  private top(pose: PetPose, leg: Leg): [number, number] {
    const joint = this.joint(leg.front, pose[C.chestPitch]!, pose[C.hipsPitch]!, pose[C.rootY]!);
    joint[0] += leg.side * (leg.front ? this.wide.front : this.wide.hind) * Math.sin(pose[C.chestRoll]! + (leg.front ? 0 : pose[C.hipsRoll]!));
    return joint;
  }

  /**
 * Sets a leg's three channels so its ankle reaches (y, z) (model space, the floor at 0) with the paw at `paw` from
 * flat, the body as `pose` already places it.
 */
  reach(pose: PetPose, leg: Leg, y: number, z: number, paw = 0) {
    const joint = this.top(pose, leg), parent = leg.front ? pose[C.chestPitch]! : pose[C.chestPitch]! + pose[C.hipsPitch]!;
    const [l1, l2] = leg.front ? this.arm : this.hind, dy = y - joint[0], dz = z - joint[1];
    const d = Math.max(Math.abs(l1 - l2) + 1e-3, Math.min((l1 + l2) * 0.998, Math.hypot(dy, dz)));
    const toward = Math.atan2(-dz, -dy);
    const spread = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
    const bend = Math.PI - Math.acos(clamp((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2), -1, 1));
    // The elbow folds back, the stifle forward.
    const upper = leg.front ? toward + spread : toward - spread, lower = leg.front ? -bend : bend;
    const i = C[`${leg.name}0`];
    pose[i] = upper - parent;
    pose[i + 1] = lower;
    pose[i + 2] = paw - upper - lower;
  }

  /**
 * Lying down, the body as `pose` already places it: a front leg stretched out forward along the floor, nearly
 * straight (a bent elbow would dig into the floor), its paw flat; a hind one folded under its haunch, its stifle up by
 * the flank. `padding` raises only the ankle to accommodate the coat's sideways extent when the leg lies down.
 */
  fold(pose: PetPose, leg: Leg, padding = 0) {
    const [l1, l2] = leg.front ? this.arm : this.hind;
    const [y, z] = this.top(pose, leg), ankle = this.ankle + padding;
    const drop = Math.max(0, y - ankle), along = Math.sqrt(Math.max(0, (0.97 * (l1 + l2)) ** 2 - drop * drop));
    if (leg.front) this.reach(pose, leg, ankle, z + along, 0);
    else this.reach(pose, leg, ankle, z + 0.6 * along, 0);
  }

  /**
 * Where a leg's ankle stands as `pose` places it, in the side plane (y, z), and its paw's pitch from flat (+ toes
 * down): each bone hangs straight down at a pitch of 0, and + swings it back.
 */
  ankleOf(pose: PetPose, leg: Leg): [number, number, number] {
    const [l1, l2] = leg.front ? this.arm : this.hind, i = C[`${leg.name}0`], [y, z] = this.top(pose, leg);
    const upper = pose[C.chestPitch]! + (leg.front ? 0 : pose[C.hipsPitch]!) + pose[i]!, lower = upper + pose[i + 1]!;
    return [y - l1 * Math.cos(upper) - l2 * Math.cos(lower), z - l1 * Math.sin(upper) - l2 * Math.sin(lower), lower + pose[i + 2]!];
  }

  /**
 * Lifts back onto the floor any foot `pose` puts into it (its sole, or its toes tipped down), re-solving its leg to
 * stand where it is with its paw as it is: joint angles blended between postures (or past one, landing) don't keep a
 * foot planted, and no part of a pet may sink into the floor.
 */
  ground(pose: PetPose) {
    for (const leg of LEGS) {
      const [y, z, paw] = this.ankleOf(pose, leg), toes = (leg.front ? this.toes.front : this.toes.hind) * Math.sin(Math.max(0, paw));
      if (y - toes < this.ankle) this.reach(pose, leg, this.ankle + toes, z, paw);
    }
  }
}

// ---- gaits ----
/** A gait: metres a full cycle covers, the share of it a foot is down, how high a foot lifts, and each leg's offset in the cycle. */
export interface Gait { stride: number; duty: number; lift: number; offsets: Readonly<Record<Leg["name"], number>> }
/** A four-beat walk and a two-beat trot. */
const GAITS = {
  walk: { stride: 0.26, duty: 0.62, lift: 0.024, offsets: { LH: 0, LF: 0.25, RH: 0.5, RF: 0.75 } },
  trot: { stride: 0.5, duty: 0.42, lift: 0.034, offsets: { LF: 0, RH: 0, RF: 0.5, LH: 0.5 } },
} as const satisfies Record<string, Gait>;
/** Paces (m/s) between which the walk turns into the trot (the server's dog wanders at 0.9 and trots at 2.4). */
const TROT_FROM = 1.1, TROT_AT = 2;
/** Turning in place, a turn of a radian steps like this many metres walked. */
export const TURN_STEP = 0.12;

/** Where a foot is along its gait at cycle `p`: its offset forward of rest (m), its lift (m) and its paw's curl. */
export function footAt(gait: Gait, leg: Leg, p: number): [number, number, number] {
  const q = (p + gait.offsets[leg.name] + 1) % 1, travel = gait.duty * gait.stride;
  if (q < gait.duty) return [travel / 2 - (q / gait.duty) * travel, 0, 0];
  const u = (q - gait.duty) / (1 - gait.duty), eased = u * u * (3 - 2 * u);
  return [-travel / 2 + eased * travel, gait.lift * Math.sin(Math.PI * u), 0.9 * Math.sin(Math.PI * u)];
}

/**
 * The patter (a gait's bounce, twice a stride): 0 at the low of each step (a trot's mid-stance, sharp, as a ball
 * lands) to 1 at its round top; `lag` s later for the head, which rides the bounce a beat behind the body.
 */
const patter = (p: number, rate: number, lag = 0) => Math.abs(Math.sin(2 * Math.PI * (p - PATTER.low - lag * rate)));
/** The patter's low in the cycle, how high the body bounces walking and trotting (m), its squash at the low, the head's lag (s). */
const PATTER = { low: 0.21, walk: 0.008, trot: 0.014, squash: 0.03, head: 0.06 } as const;

/**
 * A breed's way with the same clips: how it carries its tail and how fast it wags, how often its nose goes down (and
 * how far, trailing a scent as it wanders), how much its ears move (drop ears hang, and only lift a little), the spring
 * in its petted hop and its patter, where its tail goes petted, how far it tilts its head, how its ears and tail swing,
 * how it sits and lies on its own legs, and how it lies asleep.
 */
interface DogTemperament {
  tail: number;
  wag: number;
  /** Seconds between idle sniffs (least, then up to this much more) and how long one lasts (the same). */
  sniffEvery: readonly [number, number];
  sniffFor: readonly [number, number];
  trail: number;
  ears: number;
  bounce: number;
  /** How much its body bounces walking and trotting (1 a corgi's patter). */
  patter: number;
  /** The tail's root while petted (pitch, rad): a brush or a whip lifted, a plume over the back kept where it rests. */
  pettedTail: number;
  /** The held head tilt (rad). */
  tilt: number;
  /** How its ears and its tail lag and follow through (pet-life.ts Swing). */
  earSwing: SwingStyle;
  tailSwing: SwingStyle;
  /** Sitting, its hips' joint's height (m: the rump on the floor); lying down, its chest joint's (the belly on the floor). */
  rump: number;
  belly: number;
  /** The tail's first two bones sitting (pitch, rad): a brush or a plume let down behind, a whip held out over the floor. */
  sitTail: readonly [number, number];
  /** Sitting tail sweep's share: a plume resting on the deck swishes gently rather than swinging up off it. */
  sitWag: number;
  /** The tail's root asleep (pitch, yaw, rad): wrapped round to the nose, or a plume laid down beside the hip. */
  sleepTail: readonly [number, number];
  /** The neck's and the head's pitch asleep (rad): the head laid down, its chin on its paws or on the floor. */
  sleepNeck: number;
  sleepHead: number;
  /** How far its body curls and its head turns and tips round to its side asleep (1 the full curl; less, chin forward on its paws). */
  sleepTurn: number;
}
/** Biscuit: steady and sure of himself, tail half up, a sniff now and then, a corgi's question-mark tilt, prick ears. */
export const CORGI_TEMPERAMENT: DogTemperament = {
  tail: 0.35, wag: 1, sniffEvery: [4, 6], sniffFor: [1.2, 1], trail: 0, ears: 1, bounce: 1, patter: 1, pettedTail: 0.6, tilt: 0.32,
  earSwing: { hz: 5.5, damping: 0.3, gain: 0.5 }, tailSwing: { hz: 4.5, damping: 0.3, gain: 0.45 }, rump: 0.067, belly: 0.097,
  sitWag: 1,
  sitTail: [-0.9, -0.3], sleepTail: [-0.6, -1.4], sleepNeck: 0.9, sleepHead: -0.6, sleepTurn: 1,
};
/**
 * Waffles: all nose and bounce: the tail a flag straight up, a quicker wag, nose down every moment and along the deck
 * as he wanders, drop ears that swing like pendulums but only lift a little, a big puppy hop, the bounciest patter of
 * the dogs but Marshmallow's, a deep tilt.
 */
export const BEAGLE_TEMPERAMENT: DogTemperament = {
  tail: 0.95, wag: 1.3, sniffEvery: [1, 2.5], sniffFor: [1.6, 1.4], trail: 0.38, ears: 0.4, bounce: 1.5, patter: 1.2, pettedTail: 0.6, tilt: 0.4,
  earSwing: { hz: 2.4, damping: 0.18, gain: 0.35 }, tailSwing: { hz: 6, damping: 0.25, gain: 0.45 }, rump: 0.09, belly: 0.11,
  sitWag: 1,
  sitTail: [-0.2, 0.2], sleepTail: [-0.85, -1.3], sleepNeck: 0.55, sleepHead: -0.75, sleepTurn: 0.5,
};
/**
 * Marshmallow: pure joy: the plume curled over her back already (kept there while she's petted, bouncing as she goes),
 * a fast happy wag, the odd sniff, ears lost in her pom-pom (their bones carry nothing), the bounciest patter of the
 * three, a sweet tilt, and asleep lying down with the plume settled beside her hip and her chin on her paws, her face turned forward
 * out of her fluff, eyes shut (so her face shows from either side of her basket).
 */
export const BICHON_TEMPERAMENT: DogTemperament = {
  tail: 0, wag: 1.6, sniffEvery: [3, 5], sniffFor: [0.9, 0.8], trail: 0, ears: 0, bounce: 1.4, patter: 1.35, pettedTail: 0, tilt: 0.34,
  earSwing: { hz: 5, damping: 0.3, gain: 0 }, tailSwing: { hz: 3.2, damping: 0.3, gain: 0.5 }, rump: 0.067, belly: 0.1,
  sitWag: 0.25,
  sitTail: [-1.47, -0.3], sleepTail: [-2, -1], sleepNeck: 0.9, sleepHead: -0.75, sleepTurn: 0.4,
};

/**
 * The lids' swings (radians of pitch from open; build/pets hinges both at the eye's centre, pet-rig.ts LIDS): the upper
 * lid down from the brow over the eye (most of the way a squint, all of it shut, sleepy), the lower one up from the
 * cheek (negative: all of it the happy eyes, an upturned crescent).
 */
export const LID = { squint: (LIDS.upper * Math.PI / 180) * 0.83, closed: LIDS.upper * Math.PI / 180, happy: -LIDS.lower * Math.PI / 180 } as const;

// ---- postures ----
/** Standing at `speed`, at cycle `p` (`rate` cycles a second); `moving` 0 still … 1 under way. */
function stand(pose: PetPose, p: number, speed: number, rate: number, moving: number, temperament: DogTemperament, FRAME: LegFrame) {
  pose.fill(0);
  const g = clamp((speed - TROT_FROM) / (TROT_AT - TROT_FROM), 0, 1);
  const beat = Math.PI * 2 * p;
  // The patter: the body bounces up off each step and squashes into its low; the head dips after it.
  const bounce = patter(p, rate), lift = moving * temperament.patter;
  pose[C.rootY] = lift * (PATTER.walk + (PATTER.trot - PATTER.walk) * g) * (bounce - 0.6);
  pose[C.squash] = lift * PATTER.squash * (0.6 - bounce);
  pose[C.chestPitch] = moving * g * 0.05;
  pose[C.chestRoll] = moving * (1 - g) * 0.05 * Math.sin(beat);
  pose[C.hipsYaw] = moving * (1 - g) * 0.08 * Math.sin(beat + 0.6);
  pose[C.neckPitch] = 0.02 - moving * g * 0.1;
  pose[C.headPitch] = 0.1 + lift * 0.09 * (0.6 - patter(p, rate, PATTER.head));
  pose[C.tail1Pitch] = temperament.tail + moving * g * 0.25;
  for (const leg of LEGS) {
    const walk = footAt(GAITS.walk, leg, p), trot = footAt(GAITS.trot, leg, p);
    const fwd = moving * (walk[0] + (trot[0] - walk[0]) * g), up = moving * (walk[1] + (trot[1] - walk[1]) * g);
    const curl = moving * (walk[2] + (trot[2] - walk[2]) * g);
    FRAME.reach(pose, leg, FRAME.ankle + up, (leg.front ? FRAME.foot.front : FRAME.foot.hind) + fwd, curl);
  }
}

/**
 * Sitting up on its own legs (LegFrame.seat): the rump on the floor, the front legs nearly straight, the hind ones
 * folded under, the tail as the breed holds it sitting; leaning `lean` (rad of roll) to one side with every foot still
 * planted.
 */
function sit(pose: PetPose, seat: Seat, temperament: DogTemperament, FRAME: LegFrame, lean = 0) {
  pose.fill(0);
  pose[C.rootY] = seat.rootY;
  pose[C.chestPitch] = seat.pitch;
  pose[C.chestRoll] = lean;
  pose[C.hipsPitch] = SIT_HIPS;
  // The head stays about level whatever the body's pitch.
  pose[C.neckPitch] = 0.4 * (0.04 - seat.pitch);
  pose[C.headPitch] = 0.6 * (0.04 - seat.pitch);
  [pose[C.tail1Pitch], pose[C.tail2Pitch]] = temperament.sitTail;
  for (const leg of LEGS)
    if (leg.front) FRAME.reach(pose, leg, FRAME.ankle + FRAME.pawSupport.sit, FRAME.foot.front + 0.02, 0);
    else FRAME.reach(pose, leg, FRAME.ankle, seat.hindZ, -0.1);
}
/** The hips' pitch sitting, on the chest's. */
const SIT_HIPS = 0.12;

/**
 * Asleep, lying down: its belly on the floor (its chest joint at `belly`), its rump swung round to its left so the body
 * curls, front legs out along the floor and hind legs folded under its haunches (LegFrame.fold), its head laid down
 * (`sleepNeck`, `sleepHead`) and turned round to its left as far as `sleepTurn`, the tail wrapped round toward its nose
 * (`sleepTail`), ears laid back.
 */
function lie(pose: PetPose, temperament: DogTemperament, FRAME: LegFrame) {
  const turn = temperament.sleepTurn;
  pose.fill(0);
  pose[C.rootY] = temperament.belly - FRAME.chestY;
  pose[C.chestYaw] = 0.3 * turn;
  pose[C.hipsYaw] = -0.8 * turn;
  pose[C.neckPitch] = temperament.sleepNeck;
  pose[C.neckYaw] = 0.6 * turn;
  pose[C.headPitch] = temperament.sleepHead;
  pose[C.headYaw] = 0.35 * turn;
  pose[C.headRoll] = 0.3 * turn;
  pose[C.lid] = LID.closed;
  pose[C.earLPitch] = pose[C.earRPitch] = -1.1;
  pose[C.earLRoll] = -0.5; pose[C.earRRoll] = 0.5;
  pose[C.tail1Pitch] = temperament.sleepTail[0]; pose[C.tail1Yaw] = temperament.sleepTail[1]; pose[C.tail2Yaw] = -1;
  for (const leg of LEGS) FRAME.fold(pose, leg, leg.front ? FRAME.pawSupport.lie : 0);
}

/**
 * Awake, lying down (a loaf in its bed or on the deck): as asleep, the front paws out along the floor and the haunches
 * folded, but the head up and looking about, the eyes and ears open, the body straighter and the tail loose.
 */
function rest(pose: PetPose, temperament: DogTemperament, FRAME: LegFrame) {
  lie(pose, temperament, FRAME);
  const turn = temperament.sleepTurn;
  pose[C.lid] = 0;
  pose[C.chestYaw] = 0.1 * turn;
  pose[C.hipsYaw] = -0.5 * turn;
  pose[C.neckPitch] = -0.45;
  pose[C.neckYaw] = 0.1 * turn;
  pose[C.headPitch] = 0.25;
  pose[C.headYaw] = 0;
  pose[C.headRoll] = 0;
  pose[C.earLPitch] = pose[C.earRPitch] = 0;
  pose[C.earLRoll] = pose[C.earRRoll] = 0;
  pose[C.tail1Pitch] = temperament.sleepTail[0] * 0.6;
  pose[C.tail1Yaw] = temperament.sleepTail[1] * 0.3;
  pose[C.tail2Yaw] = -0.4;
}

/** The server's pat (s): PETTED lasts this long. */
const PET_SECONDS = 2.4;

/**
 * The petted wiggle, `s` seconds into a 2.4 s pat: happy eyes (the lower lids up) and an open smile as it leans into
 * the hand, its head squashed under each pat, ears back, a whole-body wiggle with the tail going flat out (its root as
 * its temperament's `pettedTail`), a hop of the front paws (as high as its `bounce`: squashed before it, stretched
 * going up, squashed landing), then a play bow before it sits.
 */
function petted(pose: PetPose, s: number, temperament: DogTemperament, FRAME: LegFrame) {
  pose.fill(0);
  const bow = envelope(s, 1.6, 0.7, 0.25, 0.2), happy = envelope(s, 0.05, 2.25, 0.12, 0.3);
  // The hop: a crouch, up and down in 0.3 s, a landing.
  const u = (s - 0.95) / 0.3, hop = u > 0 && u < 1 ? Math.sin(Math.PI * u) * temperament.bounce : 0;
  const crouch = envelope(s, 0.8, 0.15, 0.08, 0.05), land = envelope(s, 1.22, 0.2, 0.04, 0.15);
  // The wiggle eases off through the hop: the body rears up straight, so its hind feet stay on the floor.
  const wiggle = envelope(s, 0.25, 1.5, 0.2, 0.25) * (1 - Math.min(1, Math.abs(hop))), w = Math.sin(s * Math.PI * 2 * 3.4);
  // Pats press the head down about once and a half a second.
  const pat = envelope(s, 0.05, 1.7, 0.05, 0.2) * Math.max(0, Math.sin(Math.PI * 2 * 1.4 * (s - 0.05))) ** 2;
  pose[C.rootY] = -0.008 + 0.03 * hop - 0.03 * bow - 0.008 * crouch - 0.006 * land;
  pose[C.squash] = 0.05 * crouch - 0.045 * Math.min(1, hop) + 0.06 * land;
  pose[C.headSquash] = 0.08 * pat;
  pose[C.chestPitch] = -0.08 - 0.3 * Math.min(1, hop) + 0.32 * bow;
  pose[C.chestRoll] = 0.1 * wiggle * w;
  pose[C.hipsYaw] = 0.42 * wiggle * w;
  pose[C.hipsRoll] = -0.12 * wiggle * w;
  pose[C.hipsPitch] = -0.2 * bow;
  // Rearing up for the hop tips the rump down: onto the floor at most (its hips' joint `rump` up, as sitting).
  pose[C.rootY] = Math.max(pose[C.rootY]!, temperament.rump - FRAME.joint(false, pose[C.chestPitch]!, pose[C.hipsPitch]!, 0)[0]);
  pose[C.neckPitch] = -0.2 + 0.25 * bow + 0.08 * pat;
  pose[C.neckYaw] = -0.12 * wiggle * w;
  pose[C.headPitch] = -0.05 + 0.12 * bow;
  pose[C.headRoll] = 0.15 * wiggle * Math.sin(s * Math.PI * 2 * 1.7);
  pose[C.jaw] = 0.3 * envelope(s, 0.05, 0.4, 0.08, 0.15) + 0.24 * envelope(s, 0.6, 1.8, 0.2, 0.3);
  pose[C.lowerLid] = LID.happy * happy;
  pose[C.earLPitch] = pose[C.earRPitch] = -0.95 * envelope(s, 0, 2, 0.12, 0.35);
  pose[C.earLRoll] = -0.35 * envelope(s, 0, 2, 0.12, 0.35);
  pose[C.earRRoll] = 0.35 * envelope(s, 0, 2, 0.12, 0.35);
  pose[C.tail1Pitch] = temperament.pettedTail;
  pose[C.tail1Yaw] = 0.75 * Math.sin(s * Math.PI * 2 * 5.2);
  pose[C.tail2Yaw] = 0.5 * Math.sin(s * Math.PI * 2 * 5.2 - 0.9);
  for (const leg of LEGS) {
    // Front paws tap with the wiggle, leave the floor in the hop and reach forward in the bow.
    const tap = leg.front ? wiggle * 0.012 * Math.max(0, Math.sin(s * Math.PI * 2 * 3.4 + (leg.side > 0 ? 0 : Math.PI))) : 0;
    const z = leg.front ? FRAME.foot.front + 0.07 * bow : FRAME.foot.hind - 0.01 * bow;
    FRAME.reach(pose, leg, FRAME.ankle + tap + (leg.front ? 0.025 * hop : 0), z, leg.front ? 0.5 * hop : 0);
  }
}

/** The play bow (an idle moment, and the stretch on waking), `s` s in: chest down, front legs out, rump up, tail wagging. */
function bow(pose: PetPose, s: number, FRAME: LegFrame) {
  pose.fill(0);
  pose[C.rootY] = -0.015;
  pose[C.chestPitch] = 0.36;
  pose[C.hipsPitch] = -0.3;
  pose[C.neckPitch] = -0.32;
  pose[C.headPitch] = -0.12;
  pose[C.jaw] = 0.18;
  pose[C.squash] = -0.04;
  pose[C.earLPitch] = pose[C.earRPitch] = 0.15;
  pose[C.tail1Pitch] = 0.9;
  pose[C.tail1Yaw] = 0.45 * Math.sin(Math.PI * 2 * 3.5 * s);
  pose[C.tail2Yaw] = 0.35 * Math.sin(Math.PI * 2 * 3.5 * s - 0.9);
  for (const leg of LEGS) FRAME.reach(pose, leg, FRAME.ankle, leg.front ? FRAME.foot.front + 0.07 : FRAME.foot.hind, leg.front ? 0.35 : 0);
}

/** Sitting, a hind paw scratching behind its left ear `s` s in: the leg up and pumping, the head tipped into it, eyes half shut in bliss. */
function scratch(pose: PetPose, s: number, seat: Seat, temperament: DogTemperament, FRAME: LegFrame) {
  // Leaning onto its right side (the legs solved under the lean, so they stay planted), the left hind leg free.
  sit(pose, seat, temperament, FRAME, 0.12);
  const pump = Math.sin(Math.PI * 2 * 6 * s);
  pose[C.neckYaw] = 0.3;
  pose[C.headRoll] = 0.4;
  pose[C.headPitch]! += 0.1;
  pose[C.lid] = LID.squint * 0.6;
  pose[C.jaw] = 0.15;
  FRAME.reach(pose, LEGS[2], FRAME.ankle + 0.07 + 0.012 * pump, seat.hindZ + 0.09, 0.6);
}

// ---- the animator ----
type Posture = "stand" | "sit" | "petted" | "lie" | "rest" | "bow" | "scratch";
const POSTURES: readonly Posture[] = ["stand", "sit", "petted", "lie", "rest", "bow", "scratch"];
/** A dog's LOAF is lying down awake, head up; asleep it curls up. */
const POSTURE_OF: Readonly<Record<PetState, Posture>> = {
  IDLE: "stand", WANDER: "stand", COME: "stand", SIT: "sit", PETTED: "petted", LOAF: "rest", SLEEP: "lie",
};
/** How each posture is reached: quick into a pat, a sit landing with one small bounce, lying down slow and soft. */
const PACE: Readonly<Record<Posture, Pace>> = {
  stand: { hz: 1.6, damping: 0.62 }, sit: { hz: 1.5, damping: 0.48 }, petted: { hz: 2.4, damping: 0.6 }, lie: { hz: 0.55, damping: 1 },
  rest: { hz: 0.7, damping: 1 }, bow: { hz: 1.6, damping: 0.7 }, scratch: { hz: 2, damping: 0.75 },
};
/** The squash (+) or stretch (−) a posture's overshoot gives, per unit of it: a sit or a lie lands, standing up stretches. */
const SETTLE: Readonly<Record<Posture, number>> = { stand: -0.35, sit: 0.4, petted: 0.25, lie: 0.3, rest: 0.25, bow: 0, scratch: 0 };
/** Idle moments and their lengths (s); one every 6–12 s idling or sitting. */
type Moment = "yawn" | "shake" | "sneeze" | "bow" | "scratch";
const MOMENTS: Readonly<Record<Moment, number>> = { yawn: 1.5, shake: 0.9, sneeze: 0.8, bow: 2.1, scratch: 1.9 };
/** The moments standing and sitting, a kind as often as it is listed. */
const STANDING: readonly Moment[] = ["yawn", "yawn", "bow", "bow", "shake", "sneeze"];
const SITTING: readonly Moment[] = ["yawn", "yawn", "scratch", "scratch", "shake", "sneeze"];
/** The breath's swell of the whole figure: awake, asleep, and a sigh's; its rates (Hz). */
const BREATH = { awake: 0.011, asleep: 0.018, sigh: 0.03, rate: { awake: 0.45, asleep: 0.22 } } as const;
/** Arriving from COME: the hop, the wag of its whole body and the happy face last this long (s). */
const ARRIVAL = 1.4;
/** Asleep, a twitch (a paw, an ear, the tail, or a dream's paddle) every 3–8 s. */
type Twitch = "paw" | "ear" | "tail" | "dream";
const TWITCHES: readonly Twitch[] = ["paw", "paw", "ear", "tail", "dream"];

/** What an animator reads each frame. */
export interface PetInput {
  state: PetState;
  /** Seconds since the state began (the server's `since`). */
  stateAge: number;
  /** Its drawn pace over the floor (m/s) and how fast it turns (rad/s). */
  speed: number;
  turning: number;
  /** Someone to look at, relative to the body: yaw (+ its left) and pitch (− up), radians; null looks about. */
  look: { yaw: number; pitch: number } | null;
}
/** A pet's motion: feed it `PetInput` each frame, read its pose (a row of its channels). */
export interface PetAnimator {
  readonly pose: PetPose;
  update(dt: number, input: PetInput): PetPose;
}

/** One dog's motion, in its breed's temperament. */
export class DogAnimator implements PetAnimator {
  readonly pose = newPose();
  private readonly postures = new Postures<Posture>(POSTURES, "stand");
  private readonly poses = Object.fromEntries(POSTURES.map(name => [name, newPose()])) as Record<Posture, PetPose>;
  private readonly seat: Seat;
  private time = 0;
  private phase = 0;
  private moving = 0;
  private state: PetState | null = null;
  /** When it last arrived from COME, and woke (null once its stretch is had). */
  private arrived = -10;
  private woke: number | null = null;
  /** Someone to look at last frame, and a cue for the head tilt this frame. */
  private watched = false;
  private cue = false;
  private look = { yaw: 0, pitch: 0 };
  private glance = { yaw: 0, pitch: 0, until: 0 };
  private ear = { side: 1, at: -10 };
  private sniff = { at: 6, until: 6 };
  private wagging = { from: 0, until: 0 };
  /** Its turning, summed, so its ears and tail lag a turn of the whole body too. */
  private heading = 0;
  private twitch: { kind: Twitch; at: number } = { kind: "paw", at: 5 };
  /** Glances, ear flicks, sniffs and wags draw on `next`; the life (blinks, breaths, tilts, moments, twitches) on `life`. */
  private readonly next: () => number;
  private readonly life: () => number;
  private readonly blinks: Blinks;
  private readonly breath: Breath;
  private readonly tilt: Tilt;
  private readonly moments: Moments<Moment>;
  private readonly swings: { earPitch: Swing; earRoll: Swing; tailYaw: Swing; tailPitch: Swing };

  constructor(seed: number, private readonly temperament: DogTemperament, private readonly frame: LegFrame) {
    this.next = random(seed);
    this.life = random(seed ^ 0x5bd1e995);
    this.seat = frame.seat(temperament.rump, 0.52, SIT_HIPS);
    this.blinks = new Blinks(2.5, 4, this.life, 2);
    this.breath = new Breath(BREATH.rate, this.life);
    this.tilt = new Tilt(this.life);
    this.moments = new Moments(MOMENTS, 6, 6, this.life);
    this.swings = {
      earPitch: new Swing(temperament.earSwing), earRoll: new Swing(temperament.earSwing),
      tailYaw: new Swing(temperament.tailSwing), tailPitch: new Swing(temperament.tailSwing),
    };
  }

  update(dt: number, input: PetInput): PetPose {
    const t = (this.time += dt), next = this.next, life = this.life, temper = this.temperament, frame = this.frame;
    // Its first glance before anything else draws on `next`, so each dog's opening moments keep their rhythm.
    if (input.look === null && t > this.glance.until) {
      this.glance = { yaw: (next() - 0.5) * 1.4, pitch: (next() - 0.6) * 0.4, until: t + 1.5 + next() * 3 };
    }
    if (input.state !== this.state) {
      if (this.state === "SLEEP" || this.state === "LOAF") this.woke = t;
      if (this.state === "COME" && input.state === "SIT") this.arrived = t;
      if (input.state === "SIT") this.cue = true;
      this.state = input.state;
    }
    // The gait runs on the ground covered (and on turns in place), so the feet stay planted.
    const pace = Math.max(input.speed, Math.abs(input.turning) * TURN_STEP);
    const trot = clamp((pace - TROT_FROM) / (TROT_AT - TROT_FROM), 0, 1);
    const stride = GAITS.walk.stride + (GAITS.trot.stride - GAITS.walk.stride) * trot, rate = pace / stride;
    this.phase = (this.phase + rate * dt) % 1;
    this.moving += (Math.min(1, pace / 0.25) - this.moving) * Math.min(1, dt * 10);
    this.heading += input.turning * dt;

    // Idle moments, and the stretch on waking.
    const idle = input.state === "IDLE" || input.state === "SIT", still = this.moving < 0.1;
    if (this.woke !== null) {
      if (idle && still) this.moments.begin(t, "bow");
      this.woke = null;
    }
    const sat = input.state === "SIT";
    const moment = this.moments.now(t, idle && still && t - this.arrived > ARRIVAL, () => {
      const list = sat ? SITTING : STANDING;
      return list[Math.floor(life() * list.length)]!;
    });
    const want: Posture = moment?.kind === "bow" || moment?.kind === "scratch" ? moment.kind : POSTURE_OF[input.state];
    const P = this.postures, poses = this.poses;
    P.step(want, PACE[want], dt);
    if (P.shows("stand")) stand(poses.stand, this.phase, pace, rate, this.moving, temper, frame);
    if (P.shows("sit")) sit(poses.sit, this.seat, temper, frame);
    if (P.shows("petted")) petted(poses.petted, input.state === "PETTED" ? input.stateAge : PET_SECONDS, temper, frame);
    if (P.shows("lie")) lie(poses.lie, temper, frame);
    if (P.shows("rest")) rest(poses.rest, temper, frame);
    if (P.shows("bow")) bow(poses.bow, moment?.kind === "bow" ? moment.s : 0, frame);
    if (P.shows("scratch")) scratch(poses.scratch, moment?.kind === "scratch" ? moment.s : 0, this.seat, temper, frame);
    const pose = this.pose;
    P.blend(pose, poses);
    // Landing past a posture squashes the body (below) but lowers its shoulders and hips no further than the lowest of
    // the postures it is between: its rump or belly stays on the floor, not in it.
    let shoulder = Infinity, hip = Infinity;
    for (const name of POSTURES) if (P.shows(name)) {
      const from = poses[name];
      shoulder = Math.min(shoulder, frame.joint(true, from[C.chestPitch]!, 0, from[C.rootY]!)[0]);
      hip = Math.min(hip, frame.joint(false, from[C.chestPitch]!, from[C.hipsPitch]!, from[C.rootY]!)[0]);
    }
    pose[C.rootY]! += Math.max(0, shoulder - frame.joint(true, pose[C.chestPitch]!, 0, pose[C.rootY]!)[0],
      hip - frame.joint(false, pose[C.chestPitch]!, pose[C.hipsPitch]!, pose[C.rootY]!)[0]);

    // ---- overlays ----
    const asleep = clamp(P.weight.lie.x, 0, 1), awake = 1 - asleep, sitting = clamp(P.weight.sit.x + P.weight.scratch.x, 0, 1);
    // Settling: a posture landing past its pose squashes the body; standing up past it stretches it.
    for (const name of POSTURES) pose[C.squash]! += SETTLE[name] * P.over(name);
    // The breath: a swell of the whole body, deeper and slower asleep, with a sigh now and then that settles the head.
    const { wave, sigh } = this.breath.update(t, dt, asleep);
    pose[C.swell]! += BREATH.awake * wave * awake + (BREATH.asleep * wave + BREATH.sigh * sigh) * asleep;
    // Lying down the breath only lifts it (the belly rests on the floor); standing it bobs about where it stands.
    pose[C.rootY]! += 0.0015 * (wave - 0.5 * awake) * (1 + asleep);
    pose[C.chestPitch]! += 0.012 * (wave - 0.5) * awake;
    pose[C.neckPitch]! += 0.06 * sigh;
    // Panting after a trot or while sitting happy.
    const panting = awake * Math.max(sitting, input.state === "COME" ? 1 : 0) * (1 - P.weight.petted.x);
    pose[C.jaw]! += panting * (0.28 + 0.07 * Math.sin(t * Math.PI * 2 * 3.2));
    // Arriving from COME: a hop of the front paws and a wag of its whole body, happy.
    const since = t - this.arrived, arriving = since < ARRIVAL ? envelope(since, 0, ARRIVAL, 0.08, 0.5) : 0;
    if (arriving > 0) {
      const u = since / 0.4, hop = u < 1 ? Math.sin(Math.PI * u) : 0;
      pose[C.rootY]! += 0.016 * hop * temper.bounce;
      pose[C.chestPitch]! += -0.18 * hop;
      pose[C.squash]! += -0.04 * hop + 0.05 * envelope(since, 0.38, 0.25, 0.04, 0.2);
      const wag = Math.sin(Math.PI * 2 * 4 * since);
      pose[C.hipsYaw]! += 0.3 * arriving * wag;
      pose[C.chestYaw]! += -0.12 * arriving * wag;
    }

    // The head: toward whoever it attends to, else a glance about now and then; split over neck and head. It looks
    // up further at someone close, and its head leads into a turn.
    const aim = input.look ?? this.glance, follow = Math.min(1, dt * (input.look ? 5 : 2.5));
    this.look.yaw += (clamp(aim.yaw, -1.1, 1.1) - this.look.yaw) * follow;
    this.look.pitch += (clamp(aim.pitch, -0.7, 0.4) - this.look.pitch) * follow;
    const attend = awake * (1 - P.weight.petted.x * 0.6);
    pose[C.neckYaw]! += this.look.yaw * 0.35 * attend + clamp(input.turning * 0.25, -0.4, 0.4) * awake;
    pose[C.headYaw]! += this.look.yaw * 0.65 * attend;
    pose[C.neckPitch]! += this.look.pitch * 0.3 * attend;
    pose[C.headPitch]! += this.look.pitch * 0.7 * attend;
    // The held tilt: when someone comes into view or it sits for them, and now and then as it watches; the high ear perks.
    const watching = input.look !== null && awake > 0.5 && this.moving < 0.3 && P.weight.petted.x < 0.5;
    const roll = this.tilt.update(t, dt, watching && (this.cue || !this.watched), watching, temper.tilt);
    this.watched = input.look !== null;
    this.cue = false;
    pose[C.headRoll]! += roll;
    const perk = Math.min(1, Math.abs(roll) / Math.max(temper.tilt, 1e-3)) * 0.22;
    pose[roll > 0 ? C.earLPitch : C.earRPitch]! += perk;

    // Ear flicks: one ear twitches back and out every few seconds.
    if (t - this.ear.at > 2.5 + next() * 5 && awake > 0.5) this.ear = { side: next() < 0.5 ? 1 : -1, at: t };
    const flick = Math.max(0, Math.sin(Math.min(1, (t - this.ear.at) / 0.28) * Math.PI)) * awake;
    pose[this.ear.side > 0 ? C.earLPitch : C.earRPitch]! += -0.45 * flick;
    pose[this.ear.side > 0 ? C.earLRoll : C.earRRoll]! += -0.3 * this.ear.side * flick;
    // Ears perk up when it is coming over, eager, and as it sets off.
    if (input.state === "COME" || input.state === "WANDER") { pose[C.earLPitch]! += 0.12; pose[C.earRPitch]! += 0.12; }
    for (const ear of [C.earLPitch, C.earLRoll, C.earRPitch, C.earRRoll]) pose[ear]! *= temper.ears;

    // Idle sniffs: the nose down to the deck, twitching, then back up; a scent trailed along the deck as it wanders.
    const [every, everyMore] = temper.sniffEvery, [lasts, lastsMore] = temper.sniffFor;
    if (input.state === "IDLE" && still && !moment && t > this.sniff.until + every + next() * everyMore) this.sniff = { at: t, until: t + lasts + next() * lastsMore };
    const sniffing = input.state === "IDLE" ? clamp(Math.min((t - this.sniff.at) / 0.3, (this.sniff.until - t) / 0.3), 0, 1) : 0;
    const trailing = input.state === "WANDER" ? temper.trail * this.moving : 0;
    pose[C.neckPitch]! += 0.55 * sniffing + trailing;
    pose[C.headPitch]! += (0.35 + 0.05 * Math.sin(t * Math.PI * 2 * 7)) * sniffing + trailing * (0.5 + 0.08 * Math.sin(t * Math.PI * 2 * 6));

    // The tail: a steady sweep sitting (the rump wiggling with it), a happy wag coming over, arriving or walking, a
    // burst now and then idling (with happy eyes), still asleep.
    if (input.state === "IDLE" && t > this.wagging.until + 3 && next() < dt * 0.3) this.wagging = { from: t, until: t + 1.5 + next() * 2 };
    const burst = input.state === "IDLE" ? envelope(t, this.wagging.from, this.wagging.until - this.wagging.from, 0.2, 0.4) : 0;
    const wag = (input.state === "COME" ? 1 : 0) + sitting * 0.9 * temper.sitWag + this.moving * 0.4 * (input.state === "WANDER" ? 1 : 0) + 0.5 * burst + arriving;
    const hz = (input.state === "COME" || arriving > 0 ? 4.5 : sitting > 0.5 ? 3.2 : 2.2) * temper.wag;
    const sweep = Math.sin(t * Math.PI * 2 * hz);
    pose[C.tail1Yaw]! += 0.6 * wag * sweep * awake;
    pose[C.tail2Yaw]! += 0.45 * wag * Math.sin(t * Math.PI * 2 * hz - 0.9) * awake;
    pose[C.hipsYaw]! += 0.1 * sitting * sweep;

    // The happy eyes (petted already raises them): arriving, and a wag's burst.
    pose[C.lowerLid] = Math.min(pose[C.lowerLid]!, LID.happy * Math.max(arriving, 0.6 * burst));
    // Blinks, while the eyes are open.
    const happy = pose[C.lowerLid]! / LID.happy;
    if (happy < 0.3) pose[C.lid] = Math.max(pose[C.lid]!, LID.closed * this.blinks.shut(t) * awake);

    // Idle moments laid over the pose.
    if (moment?.kind === "yawn") {
      const open = envelope(moment.s, 0.1, 1.3, 0.35, 0.35);
      pose[C.jaw] = Math.max(pose[C.jaw]!, 0.8 * open);
      pose[C.headPitch]! += -0.3 * open;
      pose[C.neckPitch]! += -0.1 * open;
      pose[C.lid] = Math.max(pose[C.lid]!, LID.squint * 0.9 * open);
      pose[C.earLPitch]! += -0.5 * open * temper.ears;
      pose[C.earRPitch]! += -0.5 * open * temper.ears;
      pose[C.squash]! += -0.03 * open;
    } else if (moment?.kind === "shake") {
      const k = envelope(moment.s, 0, moment.length, 0.08, 0.3), w = Math.sin(Math.PI * 2 * 6.5 * moment.s);
      pose[C.headYaw]! += 0.4 * k * w;
      pose[C.neckYaw]! += 0.15 * k * w;
      pose[C.headRoll]! += 0.25 * k * Math.sin(Math.PI * 2 * 6.5 * moment.s + 0.6);
      pose[C.chestRoll]! += 0.08 * k * Math.sin(Math.PI * 2 * 6.5 * moment.s - 0.5);
      pose[C.lid] = Math.max(pose[C.lid]!, LID.closed * 0.9 * k);
    } else if (moment?.kind === "sneeze") {
      const build = envelope(moment.s, 0, 0.42, 0.3, 0.05), snap = envelope(moment.s, 0.4, 0.4, 0.05, 0.3);
      pose[C.headPitch]! += -0.18 * build + 0.42 * snap;
      pose[C.neckPitch]! += 0.15 * snap;
      pose[C.lid] = Math.max(pose[C.lid]!, LID.closed * Math.max(0.6 * build, snap));
      pose[C.jaw]! += 0.12 * build + 0.2 * snap;
      pose[C.squash]! += 0.06 * snap;
      pose[C.headSquash]! += 0.05 * snap;
    }

    // Asleep: a twitch now and then (a paw, an ear, the tail), or a dream's paddle of the front paws; the paws lying out
    // along the floor lift off it as they twitch (a negative pitch raises a leg laid forward).
    if (asleep > 0.7 && t > this.twitch.at + 1.4) this.twitch = { kind: TWITCHES[Math.floor(life() * TWITCHES.length)]!, at: t + 3 + life() * 5 };
    const u = t - this.twitch.at;
    if (asleep > 0.7 && u > 0) {
      const jerk = u < 0.25 ? Math.sin(Math.PI * u / 0.25) : 0;
      if (this.twitch.kind === "paw") pose[C.LF1]! -= 0.35 * jerk;
      else if (this.twitch.kind === "ear") pose[C.earLPitch]! += 0.5 * jerk * temper.ears;
      else if (this.twitch.kind === "tail") pose[C.tail1Yaw]! += 0.3 * jerk;
      else if (u < 1.2) {
        const paddle = Math.sin(Math.PI * 2 * 3 * u) * Math.sin(Math.PI * u / 1.2);
        pose[C.LF0]! -= 0.2 * Math.max(0, paddle);
        pose[C.RF0]! -= 0.2 * Math.max(0, -paddle);
        pose[C.jaw]! += 0.05 * Math.max(0, paddle);
      }
    }

    // The ears and the tail lag what moves them and follow through: the head's nods, turns and bob; the hips' wag, the
    // body's turns and bounce.
    const height = pose[C.rootY]!;
    const nod = this.swings.earPitch.update(dt, pose[C.chestPitch]! + pose[C.neckPitch]! + pose[C.headPitch]!, height, 1);
    const sway = this.swings.earRoll.update(dt, pose[C.chestYaw]! + pose[C.neckYaw]! + pose[C.headYaw]! + this.heading, height, 0);
    pose[C.earLPitch]! += nod;
    pose[C.earRPitch]! += nod;
    pose[C.earLRoll]! += sway;
    pose[C.earRRoll]! += sway;
    const swish = this.swings.tailYaw.update(dt, pose[C.hipsYaw]! + pose[C.chestYaw]! + this.heading, height, 0);
    const bob = this.swings.tailPitch.update(dt, pose[C.hipsPitch]! + pose[C.chestPitch]!, height, -1);
    pose[C.tail1Yaw]! += swish;
    pose[C.tail2Yaw]! += 1.5 * swish;
    pose[C.tail1Pitch]! += bob;
    frame.ground(pose);
    return pose;
  }
}

/**
 * A pose channel's bone, for writing a pose onto a model (pet.ts PetFigure): its turns (pitch, yaw, roll), its squash
 * (volume kept: y × (1 − s), x and z × (1 + s/2), in its own frame, which its children inherit), and whether it is a lid
 * (`tuck`: shrunk inside the eye while its swing is 0, so no edge of it shows round the open eye).
 */
export interface BoneChannel { bone: string; pitch?: number; yaw?: number; roll?: number; squash?: number; tuck?: true }
/** The shared channels' bones (the dog's whole rig; the cat's adds its last two tail bones). */
export const PET_BONE_CHANNELS: readonly BoneChannel[] = [
  { bone: "Chest", pitch: C.chestPitch, yaw: C.chestYaw, roll: C.chestRoll },
  { bone: "Hips", pitch: C.hipsPitch, yaw: C.hipsYaw, roll: C.hipsRoll },
  { bone: "Neck", pitch: C.neckPitch, yaw: C.neckYaw },
  { bone: "Head", pitch: C.headPitch, yaw: C.headYaw, roll: C.headRoll, squash: C.headSquash },
  { bone: "Jaw", pitch: C.jaw },
  { bone: "Ear.L", pitch: C.earLPitch, roll: C.earLRoll },
  { bone: "Ear.R", pitch: C.earRPitch, roll: C.earRRoll },
  { bone: "Lid.L", pitch: C.lid, tuck: true },
  { bone: "Lid.R", pitch: C.lid, tuck: true },
  { bone: "LowerLid.L", pitch: C.lowerLid, tuck: true },
  { bone: "LowerLid.R", pitch: C.lowerLid, tuck: true },
  { bone: "Tail.1", pitch: C.tail1Pitch, yaw: C.tail1Yaw },
  { bone: "Tail.2", pitch: C.tail2Pitch, yaw: C.tail2Yaw },
  ...LEGS.flatMap(leg => {
    const side = leg.side > 0 ? "L" : "R", i = C[`${leg.name}0`];
    const bones: readonly DogBone[] = leg.front ? [`UpperArm.${side}`, `Forearm.${side}`, `Paw.${side}`] : [`Thigh.${side}`, `Shin.${side}`, `Foot.${side}`];
    return bones.map((bone, k) => ({ bone, pitch: i + k }));
  }),
];
