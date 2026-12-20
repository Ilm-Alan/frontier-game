// Mochi's motion: the cat's own animator, built as the dogs' is (pet-clips.ts) on the same
// channels plus her last two tail bones, and alive in the same ways (pet-life.ts). She is no dog: she sits rather than
// stands about, walks with her tail up in a question mark and trots over only when she has decided to; arriving, she
// rubs along your shins, head first, tail quivering; petted, she sits up into the hand and head-bumps it, happy eyes,
// tail straight up, front paws kneading; she loafs (paws tucked under her, a round loaf on the floor) and sleeps curled
// up nose to tail, the tail over her nose.
// - Postures blend by springs (Postures, each at its PACE): each eases in, and a sit lands past its pose and settles,
// squashing her as it lands (SETTLE).
// - Idle moments (Moments), sitting or loafing awake and still, one every 6–12 s: she grooms (licks a raised front paw
// and rubs her cheek and ear down over it), stretches (front paws walked out, rump up, a yawn; also once she has
// woken) or kneads (front paws treading, eyes half shut and happy).
// - Overlays: the breath (a swell, deeper and slower asleep, with a sigh now and then), the head turned toward someone
// and tipped toward where she glances (and, watching someone, the dogs' held tilt), the slow blink she gives whoever
// she watches, quick blinks, ear swivels, the ears' and tail's lag and follow-through (Swing), her tail tip's flick
// and quiver, a meow as she sets off, twitches in her sleep (a paw, an ear, the tail's tip, her chin).
// Her heights are her rig's (pet-rig.ts CAT, LegFrame) and her body's: sitting, her hips' joint stands the rump's
// height off the floor (LegFrame.seat); lying, her chest joint the body's half-height. Her tail is laid out last, from
// wherever her hips put its root, along a path over the floor that postures blend and overlays nudge (`lay`), and a foot
// a blend of postures has pushed into the floor is set back on it (LegFrame.ground); so nothing sinks into the floor.
import { quat, vec3, type Quat, type Vec3 } from "../../engine/math";
import { CAT, type CatBone } from "../../shared/pet-rig";
import type { PetState } from "../../shared/protocol";
import { C, footAt, LegFrame, LEGS, LID, PET_BONE_CHANNELS, PET_CHANNELS, TURN_STEP, type BoneChannel, type Gait, type Leg, type PetAnimator, type PetInput, type PetPose } from "./pet-clips";
import { random } from "../../shared/random";
import { Blinks, Breath, envelope, Moments, Postures, Spring, Swing, Tilt, type Pace, type SwingStyle } from "./pet-life";

/** Her last two tail bones' channels, after the shared ones. */
const T3P = PET_CHANNELS.length, T3Y = T3P + 1, T4P = T3P + 2, T4Y = T3P + 3;
const newPose = (): PetPose => new Float32Array(T4Y + 1);
const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x));
const J = CAT.joints;
/**
 * The tail's four bones, root to tip: their channels, and their joints and its tip (rest, model space). Until `lay`
 * turns them into the bones' turns, the channels carry the tail's path: each bone's heading over the floor (rad from
 * her hips' heading: 0 the way they face, π/2 her left, π straight back) in its yaw channel, its slope (rad, + up) in
 * its pitch channel.
 */
const TAIL_PITCH = [C.tail1Pitch, C.tail2Pitch, T3P, T4P] as const, TAIL_YAW = [C.tail1Yaw, C.tail2Yaw, T3Y, T4Y] as const;
const TAIL_JOINTS = [J["Tail.1"], J["Tail.2"], J["Tail.3"], J["Tail.4"], CAT.tips["Tail.4"]] as const;
const FRAME = new LegFrame(CAT);

/**
 * Her body against the floor (m; build/pets/cat.ts): sitting, her hips' joint stands `rump` off it (the rump down on it:
 * LegFrame.seat); lying, her chest joint `belly` (the body's half-height: the belly on it); her tail's axis lies `tail`
 * off it (the tail's thickness).
 */
const LOW = { rump: 0.08, belly: 0.095, tail: 0.038 } as const;
/** Sitting up neat: her chest tipped up by as much as `chest` (rad) with her front paws still down, the hips tucked under it by `hips`. */
const SIT = { chest: 0.55, hips: -0.5 } as const;
const SEAT = FRAME.seat(LOW.rump, SIT.chest, SIT.hips);
/** Where her feet stand sitting (z, m): the front paws together just ahead of her chest, the hind feet folded forward under her haunches. */
const SIT_FEET = { front: FRAME.foot.front + 0.035, hind: SEAT.hindZ + 0.065 } as const;

/** Her four-beat walk and her trot: longer strides than the dog's on longer legs. */
const GAITS = {
  walk: { stride: 0.3, duty: 0.6, lift: 0.028, offsets: { LH: 0, LF: 0.25, RH: 0.5, RF: 0.75 } },
  trot: { stride: 0.56, duty: 0.44, lift: 0.036, offsets: { LF: 0, RH: 0, RF: 0.5, LH: 0.5 } },
} as const satisfies Record<string, Gait>;
/** Paces (m/s) between which the walk turns into the trot (the server's cat wanders at 0.6 and trots over at 1.6). */
const TROT_FROM = 0.8, TROT_AT = 1.4;
/** Seconds she rubs along someone's legs after coming over to them, before she sits; the server's pat (PETTED lasts this long). */
const RUB_SECONDS = 3.4, PET_SECONDS = 2.4;

// ---- her bones, turned ----
const X: Vec3 = [1, 0, 0], Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];
/** `q` turned further by a bone's yaw, then pitch, then roll (as PetFigure.place turns it: Ry · Rx · Rz). */
const turned = (q: Readonly<Quat>, yaw: number, pitch: number, roll: number): Quat =>
  quat.multiply(q, quat.multiply(quat.multiply(quat.axisAngle(Y, yaw), quat.axisAngle(X, pitch)), quat.axisAngle(Z, roll)));
/** A bone on the way out from her chest: its joint (rest, model space) and its turns' channels. */
interface Link { joint: Readonly<Vec3>; pitch: number; yaw?: number; roll?: number }
const CHEST: Link = { joint: J.Chest, yaw: C.chestYaw, pitch: C.chestPitch, roll: C.chestRoll };
const HIPS: Link = { joint: J.Hips, yaw: C.hipsYaw, pitch: C.hipsPitch, roll: C.hipsRoll };
const TO_HEAD: readonly Link[] = [CHEST, { joint: J.Neck, yaw: C.neckYaw, pitch: C.neckPitch }, { joint: J.Head, yaw: C.headYaw, pitch: C.headPitch, roll: C.headRoll }];
/** Each leg's bones out to its paw, and its paw's toes (rest, model space). */
const TO_PAW = Object.fromEntries(LEGS.map(leg => {
  const side = leg.side > 0 ? "L" : "R", i = C[`${leg.name}0`];
  const bones: readonly CatBone[] = leg.front ? [`UpperArm.${side}`, `Forearm.${side}`, `Paw.${side}`] : [`Thigh.${side}`, `Shin.${side}`, `Foot.${side}`];
  const chain: readonly Link[] = [CHEST, ...(leg.front ? [] : [HIPS]), ...bones.map((bone, k) => ({ joint: J[bone], pitch: i + k }))];
  return [leg.name, { chain, toes: CAT.tips[bones[2]!] }];
})) as Record<Leg["name"], { chain: readonly Link[]; toes: Readonly<Vec3> }>;

/** Where `point` (rest, model space) on the last bone of `chain` stands as `pose` turns the chain (the floor at 0), and that bone's turn. */
function carried(pose: PetPose, chain: readonly Link[], point: Readonly<Vec3>): { at: Vec3; turn: Quat } {
  let at: Vec3 = [0, pose[C.rootY]!, 0], turn = quat.identity(), from: Readonly<Vec3> = [0, 0, 0];
  for (const { joint, yaw, pitch, roll } of chain) {
    at = vec3.add(at, quat.rotate(turn, vec3.sub(joint, from)));
    turn = turned(turn, yaw === undefined ? 0 : pose[yaw]!, pose[pitch]!, roll === undefined ? 0 : pose[roll]!);
    from = joint;
  }
  return { at: vec3.add(at, quat.rotate(turn, vec3.sub(point, from))), turn };
}

/**
 * Turns the tail's path (in `pose`'s tail channels) into its bones' turns, laid out from wherever her hips put its
 * root: each bone heading and sloping as its path says, but never down through the floor (its axis LOW.tail up); so
 * where she lies it lies on the floor, and it rises off it and flicks over it without passing through it.
 */
function lay(pose: PetPose) {
  let { at, turn } = carried(pose, [CHEST, HIPS], TAIL_JOINTS[0]);
  const hips = pose[C.chestYaw]! + pose[C.hipsYaw]!;
  for (let k = 0; k < 4; k++) {
    const span = vec3.sub(TAIL_JOINTS[k + 1]!, TAIL_JOINTS[k]!), length = vec3.length(span);
    const heading = hips + pose[TAIL_YAW[k]!]!, slope = pose[TAIL_PITCH[k]!]!, least = (LOW.tail - at[1]) / length;
    let rise = Math.sin(slope), run = Math.cos(slope);
    if (rise < least) {
      rise = Math.min(least, 0.98);
      run = Math.sqrt(1 - rise * rise) * (run < 0 ? -1 : 1);
    }
    // Its way in its parent's frame, and the yaw and pitch that turn its rest span that way.
    const way = quat.rotate([-turn[0], -turn[1], -turn[2], turn[3]], [Math.sin(heading) * run, rise, Math.cos(heading) * run]);
    const yaw = Math.atan2(-way[0], -way[2]), pitch = Math.atan2(-Math.hypot(way[0], way[2]), way[1]) - Math.atan2(span[2], span[1]);
    pose[TAIL_YAW[k]!] = yaw;
    pose[TAIL_PITCH[k]!] = pitch;
    turn = turned(turn, yaw, pitch, 0);
    at = vec3.add(at, quat.rotate(turn, span));
  }
}

// ---- the tail's paths ----
/** A tail's path (TAIL_PITCH): each bone's heading and slope, root to tip. */
interface TailPath { readonly heading: readonly number[]; readonly slope: readonly number[] }
/** A slope down onto the floor (the floor stops it there). */
const DOWN = -1.2, BACK = Math.PI;
/**
 * Her tail's paths: sitting, round her left side to her front paws; loafing, along her left side; asleep, round her
 * and up over her nose; up, straight up with its tip hooked over (petted, rubbing, stretching); standing, raised back
 * and curving up, and walking, up in its question mark.
 */
const PATHS = {
  sit: { heading: [1.7, 0.75, 0, -0.9], slope: [DOWN, DOWN, DOWN, DOWN] },
  loaf: { heading: [2.2, 1.2, 0.5, 0.1], slope: [DOWN, DOWN, DOWN, DOWN] },
  curl: { heading: [2.4, 1.9, 1.2, 0.5], slope: [DOWN, DOWN, 0.47, 0.61] },
  up: { heading: [BACK, BACK, BACK, BACK], slope: [0.9, 1.3, 1.45, 1.9] },
  stand: { heading: [BACK, BACK, BACK, BACK], slope: [0.45, 0.7, 0.85, 1.1] },
  walk: { heading: [BACK, BACK, BACK, BACK], slope: [1.3, 1.35, 1.45, 2.15] },
} as const satisfies Record<string, TailPath>;
/** Writes `path` (eased `k` of the way to `to`) into `pose`'s tail channels. */
function tail(pose: PetPose, path: TailPath, to: TailPath = path, k = 0) {
  for (let i = 0; i < 4; i++) {
    pose[TAIL_YAW[i]!] = path.heading[i]! + (to.heading[i]! - path.heading[i]!) * k;
    pose[TAIL_PITCH[i]!] = path.slope[i]! + (to.slope[i]! - path.slope[i]!) * k;
  }
}

// ---- postures ----
/** Standing at `speed`, at cycle `p`; `moving` 0 still … 1 under way: the tail lifts into its question mark as she goes. */
function stand(pose: PetPose, p: number, speed: number, moving: number) {
  pose.fill(0);
  const g = clamp((speed - TROT_FROM) / (TROT_AT - TROT_FROM), 0, 1);
  const beat = Math.PI * 2 * p;
  pose[C.rootY] = -0.004 + moving * (g * 0.005 * Math.cos(2 * beat) - (1 - g) * 0.003 * Math.abs(Math.sin(2 * beat)));
  pose[C.chestRoll] = moving * (1 - g) * 0.04 * Math.sin(beat);
  pose[C.hipsYaw] = moving * (1 - g) * 0.07 * Math.sin(beat + 0.6);
  pose[C.neckPitch] = -0.02 + moving * 0.06;
  pose[C.headPitch] = 0.06 + moving * 0.03 * Math.sin(2 * beat);
  tail(pose, PATHS.stand, PATHS.walk, Math.min(1, moving * 1.5));
  for (const leg of LEGS) {
    const walk = footAt(GAITS.walk, leg, p), trot = footAt(GAITS.trot, leg, p);
    const fwd = moving * (walk[0] + (trot[0] - walk[0]) * g), lift = moving * (walk[1] + (trot[1] - walk[1]) * g);
    const curl = moving * (walk[2] + (trot[2] - walk[2]) * g);
    FRAME.reach(pose, leg, FRAME.ankle + lift, (leg.front ? FRAME.foot.front : FRAME.foot.hind) + fwd, curl);
  }
}

/**
 * Sitting up neat on her own legs (LegFrame.seat): her chest tipped up over the front paws and her rump tucked under
 * onto the floor, her neck and head keeping her big head level, her feet at SIT_FEET, the tail round her left side to
 * her front paws.
 */
function sit(pose: PetPose) {
  pose.fill(0);
  pose[C.rootY] = SEAT.rootY;
  pose[C.chestPitch] = SEAT.pitch;
  pose[C.hipsPitch] = SIT.hips;
  pose[C.neckPitch] = -0.55 * SEAT.pitch;
  pose[C.headPitch] = -0.45 * SEAT.pitch;
  tail(pose, PATHS.sit);
  for (const leg of LEGS) FRAME.reach(pose, leg, FRAME.ankle, leg.front ? SIT_FEET.front : SIT_FEET.hind, 0);
}

/** Rubbing along someone's shins `s` seconds after arriving: a cheek and a flank pushed past them, side to side, happy eyes, tail up. */
function rub(pose: PetPose, s: number) {
  pose.fill(0);
  const sweep = Math.sin(Math.PI * 2 * 0.55 * s), into = envelope(s, 0, RUB_SECONDS, 0.3, 0.4);
  pose[C.rootY] = -0.008 - 0.012 * Math.abs(sweep) * into;
  pose[C.chestYaw] = 0.35 * sweep * into;
  pose[C.hipsYaw] = -0.5 * sweep * into;
  pose[C.chestRoll] = 0.13 * sweep * into;
  pose[C.neckPitch] = -0.1;
  pose[C.neckYaw] = 0.42 * sweep * into;
  pose[C.headPitch] = -0.12;
  pose[C.headRoll] = 0.38 * sweep * into;
  pose[C.lowerLid] = LID.happy * into;
  pose[C.earLPitch] = pose[C.earRPitch] = -0.2 * into;
  tail(pose, PATHS.up);
  for (const leg of LEGS) FRAME.reach(pose, leg, FRAME.ankle, leg.front ? FRAME.foot.front : FRAME.foot.hind, 0);
}

/**
 * Petted, `s` seconds into the pat: she sits up into the hand and bumps her head up against it about once a second,
 * rubbing a cheek along it, happy eyes, ears easing out, tail straight up, front paws kneading.
 */
function petted(pose: PetPose, s: number) {
  pose.set(FIXED.sit);
  const bump = envelope(s, 0.05, 2.2, 0.25, 0.3), push = Math.max(0, Math.sin(Math.PI * 2 * 0.9 * s)) * bump;
  pose[C.rootY]! += 0.014 * bump;
  pose[C.chestPitch]! += -0.06 * bump;
  pose[C.neckPitch]! += -0.2 * bump - 0.12 * push;
  pose[C.headPitch]! += -0.15 * bump - 0.06 * push;
  pose[C.headRoll] = 0.3 * Math.sin(Math.PI * 2 * 0.45 * s) * bump;
  pose[C.lowerLid] = LID.happy * bump;
  pose[C.earLRoll] = -0.3 * bump; pose[C.earRRoll] = 0.3 * bump;
  pose[C.earLPitch] = pose[C.earRPitch] = -0.15 * bump;
  tail(pose, PATHS.sit, PATHS.up, bump);
  for (const leg of LEGS)
    if (leg.front) {
      const knead = bump * Math.max(0, Math.sin(Math.PI * 2 * 1.6 * s + (leg.side > 0 ? 0 : Math.PI)));
      FRAME.reach(pose, leg, FRAME.ankle + 0.012 * knead, FRAME.foot.front + 0.015, 0.4 * knead);
    } else FRAME.reach(pose, leg, FRAME.ankle, SIT_FEET.hind, 0);
}

/**
 * The loaf: her belly down on the floor (her chest joint the body's half-height up), every paw tucked under her (the
 * front ones peeping out under her chest), her head settled low over them, eyes half shut, the tail along her left side.
 */
function loaf(pose: PetPose) {
  pose.fill(0);
  pose[C.rootY] = LOW.belly - FRAME.chestY;
  pose[C.neckPitch] = 0.45;
  pose[C.headPitch] = -0.3;
  pose[C.lid] = LID.squint * 0.55;
  pose[C.earLRoll] = -0.12; pose[C.earRRoll] = 0.12;
  tail(pose, PATHS.loaf);
  tuck(pose);
}
/** Her paws tucked under her lying down, the front ones back under her chest, the hind ones folded under her haunches. */
function tuck(pose: PetPose) {
  for (const leg of LEGS) FRAME.reach(pose, leg, FRAME.ankle, leg.front ? FRAME.foot.front + 0.02 : FRAME.foot.hind + 0.05, 0);
  for (let k = 0; k < 3; k++) lift(pose);
}
/**
 * Lifts each paw that `pose` sets lower than it stands at rest (its ankle, or its toes), wherever her rolls and turns
 * carry it, its leg solved again that much higher: LegFrame.ground sees each leg in its side plane, which a body turned
 * as far as her curl turns hers (or turning into it) leaves well off.
 */
function lift(pose: PetPose) {
  for (const leg of LEGS) {
    const { chain, toes } = TO_PAW[leg.name], paw = chain[chain.length - 1]!.joint, { at, turn } = carried(pose, chain, paw);
    const low = Math.max(paw[1] - at[1], toes[1] - at[1] - quat.rotate(turn, vec3.sub(toes, paw))[1]);
    if (low < 1e-4) continue;
    const [y, z, pitch] = FRAME.ankleOf(pose, leg);
    FRAME.reach(pose, leg, y + low, z, pitch);
  }
}

/**
 * Asleep curled up nose to tail, her face to the room: rolled a little onto her right side, her body turned away to
 * her right and curved round to her left so her rump comes forward beside her, her cheek settled over her shoulder
 * rather than pitched out across the bed's front rim, her paws tucked in, the tail round her and up toward her nose.
 */
function curl(pose: PetPose) {
  pose.fill(0);
  pose[C.rootY] = LOW.belly - FRAME.chestY;
  pose[C.chestRoll] = 0.3;
  pose[C.chestYaw] = -0.85;
  pose[C.hipsYaw] = -1.35;
  pose[C.hipsRoll] = 0.15;
  pose[C.neckPitch] = 0.5;
  pose[C.neckYaw] = 1.8;
  pose[C.headPitch] = 0.35;
  pose[C.headYaw] = 0.7;
  pose[C.headRoll] = 0.4;
  pose[C.lid] = LID.closed;
  pose[C.earLPitch] = pose[C.earRPitch] = -0.35;
  pose[C.earLRoll] = 0.35; pose[C.earRRoll] = -0.35;
  tail(pose, PATHS.curl);
  tuck(pose);
}
/** Her fixed postures, solved once: sitting, loafing, curled up asleep. */
const FIXED = { sit: newPose(), loaf: newPose(), curl: newPose() } as const;
sit(FIXED.sit);
loaf(FIXED.loaf);
curl(FIXED.curl);

/**
 * Grooming, `s` s in (sitting, or from the loaf when `low`, her chest raised onto her elbows): her left front paw raised
 * to her mouth and licked, her head bowed over it and bobbing along it, her mouth parting; then the paw lifted to her
 * cheek and her head rubbed down over it, cheek, eye and ear, twice.
 */
function groom(pose: PetPose, s: number, low: boolean) {
  pose.set(low ? FIXED.loaf : FIXED.sit);
  const lick = envelope(s, 0, GROOM.wipe, 0.3, 0.25), wipe = envelope(s, GROOM.wipe - 0.1, MOMENTS.groom - GROOM.wipe + 0.1, 0.25, 0.4);
  const stroke = wipe * (0.5 - 0.5 * Math.cos(Math.PI * 2 * GROOM.strokes * (s - GROOM.wipe + 0.1)));
  if (low) {
    pose[C.rootY]! += 0.02;
    pose[C.chestPitch]! += -0.15;
    pose[C.neckPitch]! += -0.15;
    tuck(pose);
  }
  pose[C.neckPitch]! += 0.2;
  pose[C.neckYaw]! += 0.22;
  pose[C.headPitch]! += 0.22;
  pose[C.headYaw]! += 0.2;
  pose[C.lid] = LID.squint * 0.8;
  // The paw: just off her chin, lifted to her cheek as she wipes.
  const paw = carried(pose, TO_HEAD, GROOM.chin).at;
  FRAME.reach(pose, LEGS[0], paw[1] + GROOM.lift * wipe, paw[2], -1.2);
  // Licking, her head bobs along the paw and her mouth parts; wiping, it turns and tips down over the paw.
  const bob = Math.sin(Math.PI * 2 * GROOM.licks * s);
  pose[C.headPitch]! += 0.1 * bob * lick + 0.12 * stroke;
  pose[C.jaw] = 0.14 * lick * Math.max(0, bob);
  pose[C.headYaw]! += -0.3 * stroke;
  pose[C.headRoll]! += -0.4 * stroke;
}
/**
 * Grooming: licks a second, when the wiping starts (s), strokes a second; where the paw is held: just off her chin (rest,
 * model space, carried by her head), lifted this far (m) to her cheek as she wipes.
 */
const GROOM = { licks: 2.6, wipe: 2.2, strokes: 1.05, chin: vec3.add(CAT.tips.Jaw, [0, 0, 0.035]), lift: 0.04 } as const;

/**
 * Kneading, `s` s in (sitting, or from the loaf when `low`): her front paws treading the floor in turn, each lifting,
 * pressing down and curling its toes, her shoulders rocking with them, eyes half shut and happy, ears easing out.
 */
function knead(pose: PetPose, s: number, low: boolean) {
  pose.set(low ? FIXED.loaf : FIXED.sit);
  const beat = Math.PI * 2 * 1.4 * s;
  if (low) { pose[C.rootY]! += 0.012; pose[C.chestPitch]! += -0.08; } else pose[C.chestPitch]! += 0.08;
  pose[C.chestRoll]! += 0.05 * Math.sin(beat);
  pose[C.lid] = LID.squint * 0.6;
  pose[C.lowerLid] = LID.happy * 0.45;
  pose[C.earLRoll]! += -0.2; pose[C.earRRoll]! += 0.2;
  for (const leg of LEGS)
    if (leg.front) {
      const tread = Math.max(0, Math.sin(beat + (leg.side > 0 ? 0 : Math.PI)));
      FRAME.reach(pose, leg, FRAME.ankle + 0.022 * tread, FRAME.foot.front + (low ? 0.07 : 0.05), 0.5 * tread);
    } else if (low) FRAME.reach(pose, leg, FRAME.ankle, FRAME.foot.hind + 0.05, 0);
    else FRAME.reach(pose, leg, FRAME.ankle, SIT_FEET.hind, 0);
}

/**
 * The stretch, `s` s in (an idle moment, and once she has woken): her front paws walked far out along the floor, her
 * chest down low between them and her rump up on straight hind legs, the tail up; her head low and forward, lifting
 * into a big yawn at its deepest, eyes squeezed shut, ears back.
 */
function stretch(pose: PetPose, s: number) {
  pose.fill(0);
  const yawn = envelope(s, 0.5, 1.7, 0.4, 0.5);
  pose[C.rootY] = LOW.belly - 0.01 - FRAME.chestY;
  pose[C.chestPitch] = 0.42;
  pose[C.hipsPitch] = -0.3;
  pose[C.neckPitch] = -0.2;
  pose[C.headPitch] = -0.1 - 0.35 * yawn;
  pose[C.jaw] = 0.75 * yawn;
  pose[C.lid] = LID.closed * 0.95 * yawn;
  pose[C.earLPitch] = pose[C.earRPitch] = -0.5 * yawn;
  pose[C.earLRoll] = -0.25 * yawn; pose[C.earRRoll] = 0.25 * yawn;
  pose[C.squash] = -0.03 * yawn;
  tail(pose, PATHS.up);
  for (const leg of LEGS) FRAME.reach(pose, leg, FRAME.ankle, leg.front ? FRAME.foot.front + 0.15 : FRAME.foot.hind, leg.front ? 0.15 : 0);
}

// ---- the animator ----
type Moment = "groom" | "stretch" | "knead";
type Posture = "stand" | "sit" | "rub" | "petted" | "loaf" | "curl" | Moment;
const POSTURES: readonly Posture[] = ["stand", "sit", "rub", "petted", "loaf", "curl", "groom", "stretch", "knead"];
/** Idle, she sits; sitting for someone she has just come to, she rubs along their legs first. */
const POSTURE_OF: Readonly<Record<PetState, Posture>> = {
  IDLE: "sit", WANDER: "stand", COME: "stand", SIT: "sit", PETTED: "petted", LOAF: "loaf", SLEEP: "curl",
};
/**
 * How each posture is reached: a sit landing with a small bounce, quick into a rub or a pat, settling into a loaf or a
 * curl slow and soft, an idle moment smooth (and left at its own pace, so a raised paw is set down, not dropped).
 */
const PACE: Readonly<Record<Posture, Pace>> = {
  stand: { hz: 1.5, damping: 0.65 }, sit: { hz: 1.4, damping: 0.5 }, rub: { hz: 2, damping: 0.7 }, petted: { hz: 2.2, damping: 0.6 },
  loaf: { hz: 0.7, damping: 0.9 }, curl: { hz: 0.5, damping: 1 }, groom: { hz: 1.8, damping: 0.8 }, stretch: { hz: 1.2, damping: 0.8 },
  knead: { hz: 1.6, damping: 0.8 },
};
/** The squash (+) or stretch (−) a posture's overshoot gives, per unit of it: a sit lands, standing up stretches. */
const SETTLE: Readonly<Record<Posture, number>> = { stand: -0.3, sit: 0.4, rub: 0, petted: 0.2, loaf: 0.3, curl: 0.3, groom: 0, stretch: 0, knead: 0 };
/** Idle moments and their lengths (s); one every 6–12 s, sitting or loafing awake and still. */
const MOMENTS: Readonly<Record<Moment, number>> = { groom: 4.2, stretch: 2.8, knead: 3.6 };
/** The moments sitting and loafing, a kind as often as it is listed. */
const SITTING: readonly Moment[] = ["groom", "groom", "stretch", "knead"];
const LOAFING: readonly Moment[] = ["knead", "knead", "groom", "stretch"];
/** The breath's swell of the whole figure: awake, asleep, and a sigh's; its rates (Hz). */
const BREATH = { awake: 0.009, asleep: 0.016, sigh: 0.026, rate: { awake: 0.42, asleep: 0.2 } } as const;
/** Her head tips toward where she glances: this much roll (rad) per radian of the glance's yaw, at most `most`; her held tilt watching someone (rad). */
const TIP = { per: 0.85, most: 0.25, tilt: 0.25 } as const;
/** How her prick ears and her long tail lag and follow through; the tail's bones' shares of its swing, root to tip. */
const EAR_SWING: SwingStyle = { hz: 6, damping: 0.35, gain: 0.45 }, TAIL_SWING: SwingStyle = { hz: 3, damping: 0.35, gain: 0.5 };
const TAIL_FOLLOW = [0.35, 0.6, 0.9, 1.2] as const;
/** Asleep, a twitch (a paw, an ear, the tail's tip, her chin) every 3–8 s. */
type Twitch = "paw" | "ear" | "tail" | "chin";
const TWITCHES: readonly Twitch[] = ["paw", "ear", "ear", "tail", "tail", "chin"];

/** The cat's motion. */
export class CatAnimator implements PetAnimator {
  readonly pose = newPose();
  private readonly postures = new Postures<Posture>(POSTURES, "sit");
  private readonly poses: Readonly<Record<Posture, PetPose>> = {
    ...FIXED, stand: newPose(), rub: newPose(), petted: newPose(), groom: newPose(), stretch: newPose(), knead: newPose(),
  };
  private time = 0;
  private phase = 0;
  private moving = 0;
  private state: PetState | null = null;
  /** This SIT began on arriving from COME: it opens with the rub. */
  private cameOver = false;
  /** She has woken and not yet had her stretch. */
  private woke = false;
  /** The posture she last wanted and the pace the postures move at toward it. */
  private want: Posture = "sit";
  private pace: Pace = PACE.sit;
  /** The latest idle moment, held where it got to so its posture eases out from there. */
  private last: { kind: Moment; s: number; low: boolean } | null = null;
  /** Someone to look at last frame, and a cue for the held tilt this frame. */
  private watched = false;
  private cue = false;
  private look = { yaw: 0, pitch: 0 };
  private glance = { yaw: 0, pitch: 0, until: 0 };
  private ear = { side: 1, at: -10 };
  private slowBlinkAt = 5;
  private flickAt = -10;
  /** Her turning, summed, so her ears and tail lag a turn of the whole body too. */
  private heading = 0;
  private twitch: { kind: Twitch; at: number } = { kind: "paw", at: 5 };
  /** Glances, ear swivels and flicks draw on `next`; the life (blinks, breaths, tilts, moments, twitches) on `life`. */
  private readonly next: () => number;
  private readonly life: () => number;
  private readonly blinks: Blinks;
  private readonly breath: Breath;
  private readonly tilt: Tilt;
  private readonly tip = new Spring(2.2, 0.5);
  private readonly moments: Moments<Moment>;
  private readonly swings = {
    earPitch: new Swing(EAR_SWING), earRoll: new Swing(EAR_SWING), tailYaw: new Swing(TAIL_SWING), tailPitch: new Swing(TAIL_SWING),
  };

  constructor(seed: number) {
    this.next = random(seed);
    this.life = random(seed ^ 0x5bd1e995);
    this.blinks = new Blinks(4, 5, this.life, 3.8);
    this.breath = new Breath(BREATH.rate, this.life);
    this.tilt = new Tilt(this.life);
    this.moments = new Moments(MOMENTS, 6, 6, this.life);
  }

  update(dt: number, input: PetInput): PetPose {
    const t = (this.time += dt), next = this.next, life = this.life;
    // Her first glance before anything else draws on `next`, so her opening moments keep their rhythm.
    if (input.look === null && t > this.glance.until) {
      this.glance = { yaw: (next() - 0.5) * 1.4, pitch: (next() - 0.6) * 0.4, until: t + 2 + next() * 4 };
    }
    if (input.state !== this.state) {
      if (this.state === "SLEEP") this.woke = true;
      if (input.state === "SIT") this.cue = true;
      this.cameOver = this.state === "COME" && input.state === "SIT";
      this.state = input.state;
    }
    const pace = Math.max(input.speed, Math.abs(input.turning) * TURN_STEP);
    const trot = clamp((pace - TROT_FROM) / (TROT_AT - TROT_FROM), 0, 1);
    const stride = GAITS.walk.stride + (GAITS.trot.stride - GAITS.walk.stride) * trot;
    this.phase = (this.phase + (pace * dt) / stride) % 1;
    this.moving += (Math.min(1, pace / 0.2) - this.moving) * Math.min(1, dt * 10);
    this.heading += input.turning * dt;

    // Idle moments, sitting or loafing awake and still (not while she rubs along someone's legs, nor as a state begins:
    // a new state ends one); her stretch once she has woken, as soon as she may (she wakes to come over to someone).
    const rubbing = this.cameOver && input.state === "SIT" && input.stateAge < RUB_SECONDS, low = input.state === "LOAF";
    const may = (input.state === "IDLE" || input.state === "SIT" || low) && !rubbing && this.moving < 0.1 && input.stateAge > 1;
    if (this.woke && may) {
      this.moments.begin(t, "stretch");
      this.woke = false;
    }
    const moment = this.moments.now(t, may, () => {
      const list = low ? LOAFING : SITTING;
      return list[Math.floor(life() * list.length)]!;
    });
    if (moment) this.last = { kind: moment.kind, s: moment.s, low };
    const want: Posture = moment?.kind ?? (rubbing ? "rub" : POSTURE_OF[input.state]);
    if (want !== this.want) {
      this.pace = !moment && this.want in MOMENTS ? PACE[this.want] : PACE[want];
      this.want = want;
    }
    const P = this.postures, poses = this.poses, last = this.last;
    const at = (kind: Moment) => (last?.kind === kind ? last.s : 0);
    P.step(want, this.pace, dt);
    if (P.shows("stand")) stand(poses.stand, this.phase, pace, this.moving);
    if (P.shows("rub")) rub(poses.rub, input.state === "SIT" ? input.stateAge : RUB_SECONDS);
    if (P.shows("petted")) petted(poses.petted, input.state === "PETTED" ? input.stateAge : PET_SECONDS);
    if (P.shows("groom")) groom(poses.groom, at("groom"), last?.low ?? false);
    if (P.shows("stretch")) stretch(poses.stretch, at("stretch"));
    if (P.shows("knead")) knead(poses.knead, at("knead"), last?.low ?? false);
    const pose = this.pose;
    P.blend(pose, poses);

    // ---- overlays ----
    const W = P.weight, asleep = clamp(W.curl.x, 0, 1), awake = 1 - asleep;
    const fond = clamp(W.rub.x + W.petted.x, 0, 1), busy = clamp(W.groom.x + W.stretch.x + W.knead.x, 0, 1);
    const settled = clamp(W.sit.x + W.loaf.x, 0, 1) * (1 - this.moving);
    // Settling: a posture landing past its pose squashes her; standing up past it stretches her.
    for (const name of POSTURES) pose[C.squash]! += SETTLE[name] * P.over(name);
    // The breath: a swell of the whole body, deeper and slower asleep, with a sigh now and then that settles her head.
    const { wave, sigh } = this.breath.update(t, dt, asleep);
    pose[C.swell]! += BREATH.awake * wave * awake + (BREATH.asleep * wave + BREATH.sigh * sigh) * asleep;
    pose[C.chestPitch]! += 0.01 * (wave - 0.5) * awake;
    pose[C.neckPitch]! += 0.05 * sigh;
    // A meow as she sets off to come over.
    if (input.state === "COME") pose[C.jaw]! += 0.35 * envelope(input.stateAge, 0, 0.6, 0.08, 0.2);

    // The head: toward whoever she attends to, else a glance about now and then, her head tipped toward it; watching
    // someone, the dogs' held tilt (cued as she sits for them or they come into view), the high ear perked.
    const aim = input.look ?? this.glance, rate = Math.min(1, dt * (input.look ? 4 : 2));
    this.look.yaw += (clamp(aim.yaw, -1.1, 1.1) - this.look.yaw) * rate;
    this.look.pitch += (clamp(aim.pitch, -0.4, 0.4) - this.look.pitch) * rate;
    const attend = awake * (1 - fond * 0.8) * (1 - busy);
    pose[C.neckYaw]! += this.look.yaw * 0.35 * attend;
    pose[C.headYaw]! += this.look.yaw * 0.65 * attend;
    pose[C.neckPitch]! += this.look.pitch * 0.3 * attend;
    pose[C.headPitch]! += this.look.pitch * 0.7 * attend;
    const tipped = this.tip.step(input.look ? 0 : -clamp(TIP.per * this.glance.yaw, -TIP.most, TIP.most), dt);
    const watching = input.look !== null && awake > 0.5 && this.moving < 0.3 && fond < 0.5 && busy < 0.5;
    const roll = this.tilt.update(t, dt, watching && (this.cue || !this.watched), watching, TIP.tilt);
    this.watched = input.look !== null;
    this.cue = false;
    pose[C.headRoll]! += (tipped + roll) * attend;
    pose[roll > 0 ? C.earLPitch : C.earRPitch]! += Math.min(1, Math.abs(roll) / TIP.tilt) * 0.2 * attend;

    // The eyes: happy (the lower lids up) as her postures make them; the slow blink to whoever she watches while
    // settled, her eyes drifting shut into happy crescents, a moment closed, opening (a cat's "I love you", read as the
    // happy face rather than a sleepy one); quick blinks while they are open.
    if (t > this.slowBlinkAt + 1.6) this.slowBlinkAt = t + 6 + life() * 6;
    const slow = envelope(t, this.slowBlinkAt, 1.5, 0.5, 0.6) * settled * awake * (1 - busy) * (input.look ? 1 : 0.6);
    pose[C.lowerLid] = Math.min(pose[C.lowerLid]!, LID.happy * 0.97 * slow);
    const happy = pose[C.lowerLid]! / LID.happy;
    if (happy < 0.3) pose[C.lid] = Math.max(pose[C.lid]!, LID.closed * this.blinks.shut(t) * awake);

    // Ear swivels: one ear turns out to a sound for a moment every few seconds.
    if (t - this.ear.at > 3 + next() * 4 && awake > 0.5) this.ear = { side: next() < 0.5 ? 1 : -1, at: t };
    const swivel = envelope(t, this.ear.at, 1.1, 0.15, 0.25) * awake;
    pose[this.ear.side > 0 ? C.earLRoll : C.earRRoll]! += -0.45 * this.ear.side * swivel;
    pose[this.ear.side > 0 ? C.earLPitch : C.earRPitch]! += -0.15 * swivel;

    // The tail's tip (its path): a flick over the floor now and then while she sits or loafs, a slow sway as she walks,
    // a quiver while she rubs or is petted.
    if (t - this.flickAt > 2 + next() * 4) this.flickAt = t;
    const f = (t - this.flickAt) / 0.4, flick = f < 1 ? Math.sin(f * Math.PI * 2) * (1 - f) * settled * awake : 0;
    pose[T4Y]! += 0.8 * flick + 0.25 * this.moving * Math.sin(t * 1.4);
    pose[T3Y]! += 0.35 * flick;
    pose[T4P]! += 0.4 * Math.abs(flick);
    const quiver = 0.07 * fond * Math.sin(t * Math.PI * 2 * 9);
    pose[T4P]! += quiver;
    pose[T3P]! += quiver * 0.5;

    // Asleep: a twitch now and then: a paw, an ear flicked back, the tail's tip, her chin.
    if (asleep > 0.7 && t > this.twitch.at + 1.4) this.twitch = { kind: TWITCHES[Math.floor(life() * TWITCHES.length)]!, at: t + 3 + life() * 5 };
    const u = t - this.twitch.at;
    if (asleep > 0.7 && u > 0 && u < 0.6) {
      const jerk = u < 0.25 ? Math.sin(Math.PI * u / 0.25) : 0;
      if (this.twitch.kind === "paw") { pose[C.LF2]! += 0.5 * jerk; pose[C.LF1]! += 0.15 * jerk; }
      else if (this.twitch.kind === "ear") { pose[C.earLPitch]! += -0.5 * jerk; pose[C.earLRoll]! += -0.3 * jerk; }
      else if (this.twitch.kind === "tail") { pose[T4Y]! += 0.7 * jerk; pose[T3Y]! += 0.3 * jerk; }
      else pose[C.jaw]! += 0.07 * Math.abs(Math.sin(Math.PI * 2 * 4 * u)) * (1 - u / 0.6);
    }

    // The ears and the tail lag what moves them and follow through: the head's nods, turns and bob; the hips' and the
    // body's turns and bob, more toward the tail's tip.
    const height = pose[C.rootY]!;
    const nod = this.swings.earPitch.update(dt, pose[C.chestPitch]! + pose[C.neckPitch]! + pose[C.headPitch]!, height, 1);
    const sway = this.swings.earRoll.update(dt, pose[C.chestYaw]! + pose[C.neckYaw]! + pose[C.headYaw]! + this.heading, height, 0);
    pose[C.earLPitch]! += nod;
    pose[C.earRPitch]! += nod;
    pose[C.earLRoll]! += sway;
    pose[C.earRRoll]! += sway;
    const swish = this.swings.tailYaw.update(dt, pose[C.hipsYaw]! + pose[C.chestYaw]! + this.heading, height, 0);
    const bob = this.swings.tailPitch.update(dt, pose[C.hipsPitch]! + pose[C.chestPitch]!, height, 1);
    for (let k = 0; k < 4; k++) {
      pose[TAIL_YAW[k]!]! += TAIL_FOLLOW[k]! * swish;
      pose[TAIL_PITCH[k]!]! += TAIL_FOLLOW[k]! * bob;
    }
    lay(pose);
    lift(pose);
    FRAME.ground(pose);
    return pose;
  }
}

/** Each of her channels' bones: the shared ones and her last two tail bones. */
export const CAT_CHANNELS: readonly BoneChannel[] = [
  ...PET_BONE_CHANNELS,
  { bone: "Tail.3", pitch: T3P, yaw: T3Y },
  { bone: "Tail.4", pitch: T4P, yaw: T4Y },
];
