import { RIGS, type RigKind } from "../../shared/rigs";
import { MOVES, type Clip, type CurveName } from "./clip";
import type { RigIk } from "./ik";
import { FootPlant } from "./plant";
import { CURVE_SLOT, Mixer, mirrorSlots, Pose } from "./pose";
import { eulerAt, multiplyAt, scaleAt, type Vec3 } from "./quat";
import { fireSupport } from "../presentation";

/** An upper-body stance: its states, the share of each bone it takes over locomotion, and its shots. */
export interface Stance {
  idle?: Clip;
  /** Quiet seconds between idle gestures; breathing and the lower-body idle continue underneath. */
  idleRest?: number;
  aim?: Clip;
  charge?: Clip;
  /** Ability-specific preparation, sampled from authoritative cast progress, never advanced on a local clock. */
  charges?: Readonly<Record<string, Clip>>;
  /** Per-bone share over locomotion (default 1 on every bone its clips key). */
  weights?: Readonly<Record<string, number>>;
  /**
   * Per-bone share over locomotion once the actor is under way, in place of the standing share, eased in with the
   * stride: a pose held still gives these bones back to the gait, so its arms and chest move with the run.
   */
  underWay?: Readonly<Record<string, number>>;
  /** Bones that hold only while the actor is braced (a contact at its work, not talking): scaled by `brace`. */
  braced?: readonly string[];
  /** Shots by ability id; additive recoil or an absolute upper-body strike. `default` for any other. */
  fire?: Readonly<Record<string, Clip>>;
  /** Turned over the pose while the stance holds (a bladed chest). */
  additive?: Clip;
  /**
 * The aim's shares while the stance is at the ready (its aim or charge), in place of the set's: a gun the chest
 * carries turns with the whole aim when the spine and chest take all of it.
   */
  track?: {
    yaw: Readonly<Record<string, number>>;
    pitch?: Readonly<Record<string, number>>;
    /** Carrier restoration has its own shares: arm aim must not rotate the carrier's authored torso frame. */
    carrier?: { bone: string; weights: Readonly<Record<string, number>>; aim: Clip; charge: Clip; charges?: Readonly<Record<string, Clip>> };
  };
  /** Played in place of the locomotion's idle while the stance is at the ready and the actor stands: its feet and hips. */
  stand?: Clip;
}
export interface Action {
  clip: Clip;
  layer: "full" | "upper" | "additive";
  /** Seconds to fade in, and out as it ends. */
  fade?: number;
  /** Holds its last frame until something replaces it (a windup, the defeat). */
  hold?: boolean;
  /** Hides the stance beneath (the defeat). */
  override?: boolean;
  /** A gesture's beat: seconds into its clip that it tells, where its sound and its effect land (an ability's `presentation.gesture`). */
  moment?: number;
}
export interface Spin {
  /** One revolution over its duration. */
  clip: Clip;
  /** Advances by metres travelled (a wheel's circumference per revolution) or by seconds. */
  per: "metre" | "second";
  /** A curve that scales its rate (absent: always its authored rate). */
  curve?: CurveName;
}
interface AirPose {
  takeoff: Clip;
  rise: Clip;
  apex: Clip;
  fall: Clip;
}
export interface AnimationSet {
  id: string;
  rig: RigKind;
  locomotion: {
    idle: Clip;
    /** Uniform travel directions around the facing, starting forward and proceeding left; walk → run at each. */
    cycles: readonly (readonly Clip[] | undefined)[];
    /**
 * Played standing while the heading turns, at the yaw rate's share of `rate` (radians a second they were authored
 * for); each way crossfades in and out on its own, so a reversal passes from one to the other. A turn from a stand
 * starts at `start` (a share of the cycle).
     */
    turn?: { left: Clip; right: Clip; rate: number; start?: number };
    /** Ground speed (m/s) from which the actor is under way: the stride crossfades in at it and back out below it. */
    moving: number;
    /**
 * Seconds standing still before the idle's business plays, a random wait within [min, max]: until then, and again
 * after each whole round of it, the idle holds its first pose (the stance; the breath goes on over it). Standing
 * still is on the ground, not under way, turning or playing a full-body action (a beam-in, a landing). An
 * interrupted round winds back to the start once that covers it whole. Without it the idle loops on from the start.
     */
    rest?: readonly [min: number, max: number];
    /**
     * The parts the gait carries (a hook, a fork): an additive loop on the stride's phase, authored at its `speed` and
     * weighted by the ground speed's share of it, over whatever holds those parts.
     */
    carry?: Clip;
    /**
     * Off: its gaits differ in footfall (a walk's double support, a run's float), so between two of them the one nearer
     * in speed (by ratio) plays alone, at the ground speed, rather than a blend whose feet agree with neither.
     */
    blend?: false;
  };
  /**
   * The bones the gait owns, with the root's offset, while the actor is under way or turning in place: a full-body
   * action plays over the rest of the body and never freezes or skates the feet. A death (`override`) still takes them.
   */
  legs?: readonly string[];
  /**
 * Jump size and travel direction are independent. Uniform angular samples each supply compact and energetic poses;
 * adjacent directions share a launch clock and flight phase. Mirroring the launch foot reflects the sampled angle
 * first, so it never reverses travel. Walking and backward jumps stay compact; running strafes keep the long leap.
 * Flight blends rise/apex/fall by vertical speed. A moving touchdown resumes the stride on the launch foot;
 * a stationary touchdown plays `land`, or `land-hard` above `hard` falling speed.
   */
  air?: {
    poses: readonly { compact: AirPose; leap: AirPose }[];
    speed: number; compactSpeed: number; leap: number; hard?: number;
    /** The gravity (m/s²) its take-off and leap are timed under: they carry the body to the top of that arc. */
    gravity: number;
  };
  /** A loop under everything. */
  breathe?: Clip;
  /**
 * The lean into a turn on the move (additive, authored turning left): weighted by the ground speed times the yaw
 * rate over `accel` (m/s²), soft-limited to ±1 (tanh), so a right turn plays it mirrored by its negative.
   */
  bank?: { clip: Clip; accel: number };
  stances: Readonly<Record<string, Stance>>;
  actions: Readonly<Record<string, Action>>;
  /** Aim yaw and pitch shared out over bones (each bone's share compounds down its chain); limits in radians. */
  aim?: {
    yaw: Readonly<Record<string, number>>;
    pitch?: Readonly<Record<string, number>>;
    limits: readonly [yaw: number, pitch: number];
    /**
     * Yaw the torso takes before a standing body turns the rest of the way to the aim. Under way the body keeps its
     * facing, so the legs show the true strafe or backpedal, and the torso and gun arm take the aim.
     */
    bodyYaw?: number;
    /**
     * Redistribute a rig's remaining torso demand to its aiming limbs, without changing the held item's target as far
     * as they reach; `moving` 0 standing, 1 under way.
     */
    solve?: (pose: Pose, moving: number) => void;
    /** The shares a head-only look takes (AnimatorInput `headOnly`): its neck and head only, the trunk and root kept as they stand or sit. */
    look?: { yaw: Readonly<Record<string, number>>; pitch?: Readonly<Record<string, number>>; limits: readonly [yaw: number, pitch: number] };
  };
  /** The living interact channel's right-hand reach toward an actual actor-frame interaction point. */
  interact?: (pose: Pose, target: Readonly<Vec3>, weight: number) => void;
  spins?: readonly Spin[];
  /** A machine's auto attack swings (additive) by the auto's verb: variants it picks between, never one three times running. */
  swings?: Readonly<Record<string, readonly Clip[]>>;
  /** The rig's IK (ik.ts RigIk): the planted feet and the support hand. */
  ik?: RigIk;
  /** Analytic living support after layers blend (deaths retain their authored fall). */
  ground?: (pose: Pose) => void;
}

export interface AnimatorInput {
  /** Ground velocity in the actor's frame, m/s: x toward its left, z ahead. */
  velocity: readonly [x: number, z: number];
  /** The heading's rate, radians a second (+ toward the left). */
  turn: number;
  /**
 * The turn pivots on the feet rather than stepping round them: standing, no turn in place plays and the planted
 * feet turn with the body under the stand (a person turned by the mouse or the game, never the turn keys:
 * "Turning").
   */
  pivot?: boolean;
  grounded: boolean;
  /** Vertical speed, m/s. */
  rise: number;
  /** The gravity of the ground it stands on, m/s² (absent: the one its set's take-offs are timed under). */
  gravity?: number;
  /** The upper-body stance (AnimationSet `stances`). */
  stance: string;
  /** At the ready (combat, aiming). */
  ready: boolean;
  /** The server cast's normalized progress; null stops preparation without implying a release. */
  charge: { abilityId: string; progress: number } | null;
  /** Where to look or point, radians off the facing (+ yaw toward the left, + pitch up); null looks ahead. */
  aim: { yaw: number; pitch: number } | null;
  /** Actual interaction point in the actor's frame; absent/null supplies no invented point. */
  interact?: Readonly<Vec3> | null;
  /** 0–1: a stance's braced bones hold by this share (a contact eases it to 0 while it talks). */
  brace: number;
  /** The aim turns only the set's `aim.look` bones, never the trunk or the root: a seated body's look, a contact's glance. */
  headOnly?: boolean;
  /** The actor root's world position and heading, for the planted feet (AnimationSet `ik`). */
  at: Readonly<Vec3>;
  heading: number;
}

interface Channel {
  clip: Clip; time: number; rate: number; weight: number; target: number; fade: number;
  hold: boolean; override: boolean; ended: boolean; name: string; mirror: boolean; mask: Float32Array | null;
}

const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const approach = (x: number, target: number, rate: number, dt: number) =>
  (x < target ? Math.min(target, x + rate * dt) : Math.max(target, x - rate * dt));
/** Whether a looping share crossed `t` going from `a` to `b`. */
const crossed = (a: number, b: number, t: number) => a !== b && (a <= b ? a < t && t <= b : a < t || t <= b);

/** A stance's fade between states, and between stances, in seconds. */
const STANCE_FADE = 0.18;
/**
 * Damage feedback stays subordinate to machine actions: a machine flinches at most every `interval` seconds, never over
 * its own attack; a telegraph's fallback tool kick plays at `recoil` weight.
 */
const MACHINE_REACTION = { interval: 0.65, recoil: 0.3 } as const;
/** Seconds a machine's auto swing gives way over, to its next swing or to a windup. */
const SWING_FADE = { handoff: 0.1, windup: 0.2 } as const;
/** The aim's two axes, and the shares of an axis no bone takes (Stance `track`). */
const AIM_AXES = ["yaw", "pitch"] as const;
const NO_SHARES: Readonly<Record<string, number>> = {};
/**
 * Ground velocity and yaw-rate smoothing under way, seconds. The velocity's direction and its speed ease separately:
 * averaging the vector alone shortens it across a change of direction, dropping a sprint into the walk for a moment;
 * the speed is restored up to `hold` times the averaged vector's length, so a reversal still passes through standing.
 * The lean into a turn eases again (`lean`) off the eased yaw rate, so it sets off and settles without a jerk.
 */
const SMOOTHING = { velocity: 0.09, turn: 0.12, lean: 0.1, hold: 2 } as const;

const FADE = 0.15;
/** Standing turns: below `speed` m/s, above `rate` rad/s. */
const TURNING = { speed: 0.6, rate: 0.35 } as const;
/**
 * Airborne this long (seconds) before the flight takes over from a stumble off a step; a flight's feet let go of the
 * floor over as long (a hop off a landing the flight has not yet faded out of lets go as gently as a jump from rest).
 */
const AIR_DELAY = 0.08;

/** The side a blow from (x, z) in the actor's frame lands on: within 45° of ahead the front, of behind the back. */
export function hitSide(x: number, z: number): "front" | "back" | "left" | "right" {
  if (Math.abs(z) >= Math.abs(x)) return z >= 0 ? "front" : "back";
  return x > 0 ? "left" : "right";
}

const gaitPools = new WeakMap<[Clip, number][], [Clip, number][]>();
/** Keeps each caller's output records resident when the active gait shrinks or stops. */
function gaitMove(out: [Clip, number][], pool: [Clip, number][], clip: Clip, weight: number): void {
  let move = pool[out.length];
  if (!move) pool[out.length] = move = [clip, weight];
  else { move[0] = clip; move[1] = weight; }
  out.push(move);
}

/**
 * The locomotion field for actor-space ground velocity. Uniform directions give a bounded blend angle (the person's
 * 16 directions are 22.5° apart); only the two neighbours participate. Returns metres covered per whole cycle.
 */
export function gait(locomotion: AnimationSet["locomotion"], vx: number, vz: number, out: [Clip, number][]): number {
  out.length = 0;
  const speed = Math.hypot(vx, vz);
  if (speed < 1e-3) return 0;
  let pool = gaitPools.get(out);
  if (!pool) gaitPools.set(out, pool = []);
  const { cycles } = locomotion, n = cycles.length;
  const angle = ((Math.atan2(vx, vz) / (Math.PI * 2)) % 1 + 1) % 1 * n;
  const lower = Math.floor(angle), t = angle - lower;
  let total = 0;
  if (cycles[lower]?.length) total += 1 - t;
  if (cycles[(lower + 1) % n]?.length) total += t;
  for (let k = 0; k < 2; k++) {
    const clips = cycles[(lower + k) % n], w = k === 0 ? 1 - t : t;
    if (!(w > 0) || !clips?.length) continue;
    const share = w / total;
    if (speed <= clips[0]!.speed || clips.length === 1) gaitMove(out, pool, clips[0]!, share);
    else if (speed >= clips[clips.length - 1]!.speed) gaitMove(out, pool, clips[clips.length - 1]!, share);
    else for (let i = 1; i < clips.length; i++) {
      if (speed > clips[i]!.speed) continue;
      const below = clips[i - 1]!, above = clips[i]!;
      if (locomotion.blend === false) gaitMove(out, pool, speed * speed < below.speed * above.speed ? below : above, share);
      else {
        const t = (speed - below.speed) / (above.speed - below.speed);
        gaitMove(out, pool, below, share * (1 - t));
        gaitMove(out, pool, above, share * t);
      }
      break;
    }
  }
  let stride = 0;
  for (let i = 0; i < out.length; i++) {
    const move = out[i]!, clip = move[0];
    stride += move[1] * clip.speed * clip.duration;
  }
  return stride;
}

const turn = new Float64Array(8);
const aimNames = new WeakMap<NonNullable<AnimationSet["aim"]>, readonly string[]>();
/**
 * Turns `pose` toward a look `yaw` (+ toward the left) and `pitch` (+ up), clamped to the set's limits and shared out
 * over its bones, at `weight`: each bone yawed about the model's up, then pitched about the turned lateral axis.
 */
export function lookToward(pose: Pose, aim: NonNullable<AnimationSet["aim"]>, yaw: number, pitch: number, weight: number): void {
  if (weight <= 0) return;
  const yawLimit = aim.limits[0], pitchLimit = aim.limits[1];
  yaw = Math.max(-yawLimit, Math.min(yawLimit, yaw)) * weight;
  pitch = Math.max(-pitchLimit, Math.min(pitchLimit, pitch)) * weight;
  let names = aimNames.get(aim);
  if (!names) {
    names = [...new Set([...Object.keys(aim.yaw), ...Object.keys(aim.pitch ?? NO_SHARES)])];
    aimNames.set(aim, names);
  }
  for (let i = 0; i < names.length; i++) {
    const name = names[i]!;
    const slot = pose.slot(name);
    eulerAt(turn, 0, 0, yaw * (aim.yaw[name] ?? 0), 0);
    eulerAt(turn, 4, -pitch * (aim.pitch?.[name] ?? 0), 0, 0);
    multiplyAt(turn, 0, turn, 0, turn, 4);
    multiplyAt(pose.rot, slot * 4, turn, 0, pose.rot, slot * 4);
  }
}

export class Animator {
  readonly pose: Pose;
  /** Footfalls so far (the local player's footsteps), and whether the last stride's was the left foot's (a stride's left lands at phase 0). */
  footsteps = 0;
  footLeft = true;
  /** Landings from the air so far, and how fast the last came down (m/s). */
  landings = 0;
  landingSpeed = 0;
  /** Whether the defeat holds the pose. */
  dead = false;
  private readonly mixer: Mixer;
  private readonly mirror: Int16Array;
  private readonly moves: [Clip, number][] = [];
  private readonly full: Channel[] = [];
  private readonly upper: Channel[] = [];
  private readonly additive: Channel[] = [];
  private readonly stanceChannels = new Map<string, Channel>();
  private readonly stanceKeys: Record<string, { idle: string; aim: string; charge: string; charges: Readonly<Record<string, string>> }> = {};
  private readonly stanceOwners = new Map<string, Stance>();
  /** Each stance's standing mask, and the one last shown where its brace or the stride changes it. */
  private readonly masks = new Map<Stance, { standing: Float32Array; shown: Float32Array; braced: readonly number[]; underWay: readonly (readonly [slot: number, share: number])[] }>();
  private readonly stanceWeights = new Map<Stance, number>();
  private readonly aimChains: Record<string, readonly number[]> = {};
  private readonly aimTurn = new Float64Array(16);
  /** The ready stance's `stand` and how far it holds (the stance's ready channels' weight), from the last frame. */
  private standClip: Clip | null = null;
  private standWeight = 0;
  private readonly plant: FootPlant | null;
  private readonly spinTimes: Float64Array;
  /**
 * The ground velocity as the gait plays it: `course`'s direction (the eased vector) at the eased speed `pace`; a stop
 * holds both, and the stride's phase, while the stride fades out (`moveWeight`, eased to `moving`).
   */
  private velocity: [number, number] = [0, 0];
  private course: [number, number] = [0, 0];
  private pace = 0;
  private turn = 0;
  /** The eased yaw rate the feet step round: the turn's, or none while it pivots (AnimatorInput `pivot`). */
  private steps = 0;
  /** The lean into a turn as drawn (AnimationSet `bank`'s weight), eased off the eased yaw rate. */
  private lean = 0;
  private phase = 0;
  private moveWeight = 0;
  /** The turn in place each way (`turn.left`, `turn.right`): linear clocks crossfading over FADE, eased as they apply. */
  private turnLeft = 0;
  private turnRight = 0;
  private turnTime = 0;
  private idleTime: number;
  /**
 * The locomotion idle's own clock under `rest`: held at 0 until the actor has stood still `restWait` seconds
 * (`stillFor`), then one round (`looking`); `seed` draws each wait.
   */
  private lookTime = 0;
  private looking = false;
  private stillFor = 0;
  private restWait = 0;
  private seed: number;
  private breath: number;
  private airTime = 0;
  private airborne = false;
  /** The vertical speed falling (m/s) on the last airborne frame: how hard the touchdown lands. */
  private falling = 0;
  private flight = 0;
  /**
 * The flight's pose: −1 all fall, 0 the apex, 1 all rise, following the last airborne vertical speed at most 2/FADE
 * a second, so a hop off a landing the flight has not yet faded out of turns the fall into the rise, not cuts it.
   */
  private lift = 0;
  /**
 * The launch went off the left foot: mirror the stride lead, not the travel direction.
 * A moving landing resumes at u = 0.5.
   */
  private airMirror = false;
  /** The side the flight is drawn on: the jump's (`airMirror`), turned only while nothing shows the flight. */
  private flightMirror = false;
  /** Actor-local travel at launch (or the first drift); facing changes never reselect the jump pose. */
  private airAngle = 0;
  /** A standing launch has no course: its first drift fades in directly, rather than turning from invented forward. */
  private airDirectionWeight = 0;
  private airDirected = false;
  private airEnergy = 0;
  private airLeap = 0;
  /** Whether the defeat fell to the left (a revival gets up off that side). */
  private fellLeft = false;
  private aimYaw = 0;
  private aimPitch = 0;
  private aimWeight = 0;
  private bodyYaw = 0;
  private hits = 0;
  private hitRest = 0;
  private windup: Channel | null = null;
  /** The auto swing variant played last, and how many times running it has played again since. */
  private lastSwing = -1;
  private swingRepeats = 0;
  private readonly carrierPose: Pose | null = null;
  private readonly interactTarget: Vec3 = [0, 0, 0];
  private hasInteractTarget = false;
  /** The set's `legs` slots, and the full-body mask that hands them to the gait (rebuilt each frame by its share). */
  private readonly legSlots: Int16Array;
  private readonly legMask: Float32Array;
  /** The set actions playing over the whole body, oldest first. */
  get fullBody(): readonly string[] { return this.full.map(channel => channel.name); }

  /** `cadence` scales the idle's and breath's pace and `offset` (seconds) starts them apart: an actor's personality. */
  constructor(readonly set: AnimationSet, { cadence = 1, offset = 0, heading = 0 } = {}) {
    this.pose = new Pose(set.rig);
    this.mixer = new Mixer(set.rig);
    this.mirror = mirrorSlots(set.rig);
    this.plant = set.ik ? new FootPlant(set.ik, heading) : null;
    this.spinTimes = new Float64Array(set.spins?.length ?? 0);
    this.legSlots = Int16Array.from(set.legs ?? [], name => this.pose.slot(name));
    this.legMask = new Float32Array(this.pose.slots.size).fill(1);
    this.cadence = cadence;
    this.idleTime = offset;
    this.breath = offset * 0.7;
    this.seed = (Math.floor(offset * 104729) ^ 0x5bd1e995) >>> 0;
    this.restWait = this.nextRest();
    if (set.aim) {
      for (const name in set.aim.yaw) this.cacheAimChain(name);
      for (const name in set.aim.pitch ?? NO_SHARES) this.cacheAimChain(name);
    }
    for (const [id, stance] of Object.entries(set.stances)) {
      const keys = {
        idle: `${id}:idle`, aim: `${id}:aim`, charge: `${id}:charge`,
        charges: Object.fromEntries(Object.keys(stance.charges ?? {}).map(ability => [ability, `${id}:charge/${ability}`])),
      };
      this.stanceKeys[id] = keys;
      for (const key of [keys.idle, keys.aim, keys.charge, ...Object.values(keys.charges)]) this.stanceOwners.set(key, stance);
      if (stance.track) {
        for (const name in stance.track.yaw) this.cacheAimChain(name);
        for (const name in stance.track.pitch ?? NO_SHARES) this.cacheAimChain(name);
        if (stance.track.carrier) {
          this.cacheAimChain(stance.track.carrier.bone);
          for (const name in stance.track.carrier.weights) this.cacheAimChain(name);
          this.carrierPose ??= new Pose(set.rig);
        }
      }
    }
  }
  private readonly cadence: number;

  private channel(clip: Clip, name: string, fade: number, extra: Partial<Channel> = {}): Channel {
    return { clip, time: 0, rate: 1, weight: 0, target: 1, fade, hold: false, override: false, ended: false, name, mirror: false, mask: null, ...extra };
  }
  /** Plays set action `name`; `seconds` stretches it to that length (a windup lasts its cast). */
  play(name: string, { seconds, mirror = false }: { seconds?: number; mirror?: boolean } = {}): void {
    const action = this.set.actions[name]!;
    if (this.dead && name !== "revive") return;
    const channel = this.channel(action.clip, name, action.fade ?? 0.12, {
      hold: !!action.hold, override: !!action.override, mirror,
      rate: seconds ? action.clip.duration / Math.max(0.001, seconds) : 1,
    });
    if (action.layer === "additive") {
      channel.weight = 1;
      this.additive.push(channel);
    } else if (action.layer === "upper") {
      for (const other of this.upper) { other.target = 0; other.fade = channel.fade; }
      channel.mask = action.clip.mask;
      this.upper.push(channel);
    } else this.playFull(channel);
  }
  /** Crossfades a full-body channel over the ones playing. */
  private playFull(channel: Channel): void {
    for (const other of this.full) { other.target = 0; other.fade = channel.fade; }
    this.full.push(channel);
  }
  /** A cast's windup, `seconds` long, held at its end until it releases or is cut short. */
  windUp(verb: string, seconds: number): void {
    if (this.set.rig !== "PERSON") {
      this.discardHits();
      for (const c of this.additive) if (c.name === "swing") { c.target = 0; c.fade = SWING_FADE.windup; }
    }
    this.play(verb, { seconds });
    this.windup = this.full[this.full.length - 1] ?? null;
  }
  /**
   * The windup lands into its move's dash (`<verb>:dash`, where the set has one), stretched to the dash's `seconds`
   * and held on its last frame until `release` recovers from it.
   */
  dash(seconds: number): void {
    const windup = this.windup;
    if (!windup || !this.set.actions[`${windup.name}:dash`]) return;
    this.play(`${windup.name}:dash`, { seconds });
    this.windup = this.full[this.full.length - 1]!;
  }
  /** The windup (or its dash) lands: its strike and recovery (`<verb>:release`) take over from its last frame. */
  release(): void {
    const windup = this.windup;
    this.windup = null;
    if (!windup) return;
    const verb = windup.name.replace(/:dash$/, "");
    if (this.set.actions[`${verb}:release`]) this.play(`${verb}:release`);
    else { windup.target = 0; windup.hold = false; }
  }
  /** The windup is cut short: it drops where it stood, without its strike, under a stagger. */
  interrupt(): void {
    const windup = this.windup;
    this.windup = null;
    if (!windup) return;
    const stagger = this.set.actions.stagger;
    windup.rate = 0;
    windup.target = 0;
    windup.fade = stagger?.clip.duration ?? 0.4;
    if (stagger) this.play("stagger");
  }
  /** Holds looping set action `name` on while `on` (a channel's upper-body work), fading it out when not. */
  loop(name: string, on: boolean): void {
    const layer = this.set.actions[name]?.layer === "full" ? this.full : this.set.actions[name]?.layer === "upper" ? this.upper : this.additive;
    const playing = layer.find(channel => channel.name === name && channel.target > 0);
    if (on && !playing) this.play(name);
    else if (!on && playing) playing.target = 0;
  }
  private discardHits(): void {
    for (let i = this.additive.length - 1; i >= 0; i--)
      if (this.additive[i]!.name === "hit" || this.additive[i]!.name.startsWith("hit:")) this.additive.splice(i, 1);
  }
  /**
   * A machine's auto (`abilityId` a verb in its set's `swings`) swings one of its variants over the stance, handing over
   * from any swing still playing. Player fallback recoil is declared per ability; omitted ids and the explicit "default"
   * key preview the stance.
   */
  fire(stance: string, abilityId?: string): void {
    const swings = abilityId === undefined ? undefined : this.set.swings?.[abilityId];
    if (swings) {
      if (this.dead) return;
      this.discardHits();
      for (const c of this.additive) if (c.name === "swing") { c.target = 0; c.fade = SWING_FADE.handoff; }
      this.additive.push(this.channel(this.swingOf(swings), "swing", 0, { weight: 1 }));
      return;
    }
    const fire = this.set.stances[stance]?.fire;
    const player = this.set.rig === "PERSON";
    const support = !abilityId || abilityId === "default" ? "generic" : fireSupport(abilityId);
    if (player && support === "none") return;
    const clip = fire ? fire[abilityId ?? "default"] ?? fire.default : this.set.actions.recoil?.clip;
    if (!clip || this.dead) return;
    if (clip.additive) {
      const machine = this.set.rig !== "PERSON", fallback = clip === (fire?.default ?? this.set.actions.recoil?.clip);
      if (machine) {
        this.discardHits();
        // A charged strike already has a full-body release; don't kick the tool a second time.
        if (fallback && this.full.some(channel => channel.target > 0)) return;
        for (let i = this.additive.length - 1; i >= 0; i--)
          if (this.additive[i]!.name === "recoil" && this.additive[i]!.clip === clip) this.additive.splice(i, 1);
      }
      const weight = machine && fallback ? MACHINE_REACTION.recoil : 1;
      this.additive.push(this.channel(clip, "recoil", 0, { weight, target: weight }));
    }
    else {
      for (const other of this.upper) { other.target = 0; other.fade = 0.05; }
      this.upper.push(this.channel(clip, abilityId ?? "strike", 0.05, { mask: clip.mask }));
    }
  }
  /**
 * A flinch from where the blow came (`from`: its direction in the actor's frame, x toward its left, z ahead): the
 * set's `hit:back`, `hit:left` or `hit:right` when it has them, else `hit`, alternating sides.
   */
  hit(from?: readonly [x: number, z: number]): void {
    if (!this.set.actions.hit || this.dead) return;
    const machine = this.set.rig !== "PERSON";
    if (machine && (this.hitRest > 0 || this.full.some(channel => channel.target > 0)
      || this.additive.some(channel => (channel.name === "recoil" || channel.name === "swing") && !channel.ended))) return;
    const side = from ? hitSide(from[0], from[1]) : "front";
    if (side !== "front" && this.set.actions[`hit:${side}`]) this.play(`hit:${side}`);
    else this.play("hit", { mirror: this.hits++ % 2 === 1 });
    if (machine) this.hitRest = MACHINE_REACTION.interval;
  }
  /** An auto swing variant from the actor's own sequence, never the same one three times running. */
  private swingOf(variants: readonly Clip[]): Clip {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    let pick = Math.floor((this.seed / 2 ** 32) * variants.length);
    if (pick === this.lastSwing && this.swingRepeats >= 1) pick = (pick + 1) % variants.length;
    this.swingRepeats = pick === this.lastSwing ? this.swingRepeats + 1 : 0;
    this.lastSwing = pick;
    return variants[pick]!;
  }
  /** The defeat: played from the blow, or (`settled`) already lying still. `left` falls to the other side. */
  kill(settled = false, left = false): void {
    if (this.dead) return;
    const name = left && this.set.actions["death:left"] ? "death:left" : "death";
    this.fellLeft = name === "death:left";
    this.windup = null;
    this.play(name);
    this.dead = true;
    this.additive.length = 0;
    for (const channel of this.upper) channel.target = 0;
    if (settled) this.settle();
  }
  /** A defeat nobody watched: the fall skipped, lying still at once. */
  settle(): void {
    if (!this.dead) return;
    const death = this.full[this.full.length - 1]!;
    if (this.full.length === 1 && death.time === death.clip.duration) return;
    this.full.length = 0;
    this.full.push(death);
    death.time = death.clip.duration;
    death.weight = 1;
  }
  revive(): void {
    if (!this.dead) return;
    this.dead = false;
    if (this.set.actions.revive) this.play(this.fellLeft && this.set.actions["revive:left"] ? "revive:left" : "revive");
    else for (const channel of this.full) channel.target = 0;
  }
  /** The next wait before the idle's business (`locomotion.rest`), drawn from the actor's own sequence. */
  private nextRest(): number {
    const rest = this.set.locomotion.rest;
    if (!rest) return 0;
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return rest[0] + (rest[1] - rest[0]) * (this.seed / 2 ** 32);
  }

  private advance(list: Channel[], dt: number): void {
    for (let k = list.length - 1; k >= 0; k--) {
      const c = list[k]!, before = c.time, d = c.clip.duration;
      c.time += dt * c.rate;
      if (c.clip.loop) {
        if (c.weight > 0.5) for (const e of c.clip.events) if (crossed((before / d) % 1, (c.time / d) % 1, e.t)) this.footsteps++;
      } else {
        for (const e of c.clip.events) if (e.t * d >= before && e.t * d < c.time) this.footsteps++;
        if (c.time >= d) {
          c.time = d;
          if (!c.hold && !c.ended) { c.ended = true; c.target = 0; }
        }
      }
      c.weight = approach(c.weight, c.target, 1 / Math.max(0.01, c.fade), dt);
      if (c.weight <= 0 && c.target <= 0) {
        if (c === this.windup) this.windup = null;
        list.splice(k, 1);
      }
    }
  }
  /** Adjacent travel samples share one phase and the launch foot, independently of compact/energetic blending. */
  private mixAir(phase: keyof AirPose, time: number, weight: number, mirror: Int16Array | null): void {
    const air = this.set.air!, poses = air.poses, count = poses.length;
    const directed = smooth(this.airDirectionWeight);
    if (directed < 1) {
      const neutral = poses[0]!.compact[phase];
      this.mixer.add(neutral, phase === "takeoff" ? time * neutral.duration : time, weight * (1 - directed), null, mirror);
      if (directed === 0) return;
      weight *= directed;
    }
    const angle = mirror ? -this.airAngle : this.airAngle;
    const cursor = ((angle / (2 * Math.PI) % 1 + 1) % 1) * count;
    const index = Math.floor(cursor), fraction = cursor - index;
    for (let i = 0; i < 2; i++) {
      const family = poses[(index + i) % count]!;
      const share = weight * (i === 0 ? 1 - fraction : fraction);
      if (share <= 0) continue;
      const compact = family.compact[phase], leap = family.leap[phase];
      this.mixer.add(compact, phase === "takeoff" ? time * compact.duration : time, share * (1 - this.airLeap), null, mirror);
      this.mixer.add(leap, phase === "takeoff" ? time * leap.duration : time, share * this.airLeap, null, mirror);
    }
  }

  /** A stance's share of each bone: its standing mask, its `braced` bones scaled by `brace`, eased to its `underWay` shares by the stride's weight `moving`. */
  private stanceMask(stance: Stance, brace: number, moving: number): Float32Array {
    let mask = this.masks.get(stance);
    if (!mask) {
      const standing = new Float32Array(this.pose.slots.size);
      for (const state of [stance.idle, stance.aim, stance.charge, ...Object.values(stance.charges ?? {})]) if (state) for (let i = 0; i < standing.length; i++) standing[i] = Math.max(standing[i]!, state.mask[i]!);
      for (const [name, weight] of Object.entries(stance.weights ?? {})) standing[this.pose.slot(name)] = weight;
      mask = {
        standing, shown: new Float32Array(standing.length), braced: (stance.braced ?? []).map(name => this.pose.slot(name)),
        underWay: Object.entries(stance.underWay ?? {}).map(([name, share]) => [this.pose.slot(name), share] as const),
      };
      this.masks.set(stance, mask);
    }
    const striding = moving > 0 && mask.underWay.length > 0;
    if (!mask.braced.length && !striding) return mask.standing;
    const { shown } = mask;
    shown.set(mask.standing);
    for (const slot of mask.braced) shown[slot] = shown[slot]! * brace;
    if (striding) for (const [slot, share] of mask.underWay) shown[slot] = shown[slot]! + (share - shown[slot]!) * moving;
    return shown;
  }

  /** Steps `dt` seconds of `input` and poses the rig; returns the pose. */
  update(dt: number, input: AnimatorInput): Pose {
    dt = Math.min(Math.max(dt, 0), 0.1);
    this.hitRest = Math.max(0, this.hitRest - dt);
    const { set, pose, mixer } = this, { locomotion } = set, dead = this.dead;
    const aim = dead ? null : input.aim, aimConfig = set.aim;
    const aimEase = 1 - Math.exp(-dt / 0.1);
    if (aim) {
      this.aimYaw += (aim.yaw - this.aimYaw) * aimEase;
      this.aimPitch += (aim.pitch - this.aimPitch) * aimEase;
    }
    this.aimWeight = approach(this.aimWeight, aim ? 1 : 0, 4, dt);
    // Release one target, not both its angles and weight at once. Double decay outruns the body turn and makes
    // the gun arm counter-aim behind a still-facing torso during the charge→ready transition.
    if (!aim && this.aimWeight === 0) { this.aimYaw = 0; this.aimPitch = 0; }
    const previousBodyYaw = this.bodyYaw;
    if (aimConfig?.bodyYaw !== undefined) {
      const yaw = Math.max(-aimConfig.limits[0], Math.min(aimConfig.limits[0], this.aimYaw)), torso = aimConfig.bodyYaw;
      const target = input.headOnly ? 0 : (yaw - Math.max(-torso, Math.min(torso, yaw))) * this.aimWeight * (1 - smooth(this.moveWeight));
      // Aim is already eased. A second low-pass leaves the body fighting its own carrier during fade-in.
      // Follow that continuous target directly, with a 6 rad/s turn-rate ceiling for discontinuous retargets.
      this.bodyYaw += Math.max(-6 * dt, Math.min(6 * dt, target - this.bodyYaw));
      // The velocity filter's history lives in the same moving frame as its new sample.
      const delta = this.bodyYaw - previousBodyYaw, c = Math.cos(delta), s = Math.sin(delta);
      const x = this.course[0], z = this.course[1];
      this.course[0] = c * x - s * z;
      this.course[1] = s * x + c * z;
    }
    // Under way, the ground velocity's direction and speed ease apart (SMOOTHING). A set-off takes them at once and
    // starts the stride on its first step (the left foot coming down); a stop holds them, and the stride where it
    // stood, while the stride fades out to the stand.
    const c = Math.cos(this.bodyYaw), s = Math.sin(this.bodyYaw);
    const ix = dead ? 0 : c * input.velocity[0] - s * input.velocity[1];
    const iz = dead ? 0 : s * input.velocity[0] + c * input.velocity[1], wanted = Math.hypot(ix, iz);
    const going = wanted >= locomotion.moving;
    if (going && this.moveWeight === 0) {
      this.course[0] = ix;
      this.course[1] = iz;
      this.pace = wanted;
      this.phase = 0;
    } else if (going) {
      const k = 1 - Math.exp(-dt / SMOOTHING.velocity);
      this.course[0] += (ix - this.course[0]) * k;
      this.course[1] += (iz - this.course[1]) * k;
      this.pace += (wanted - this.pace) * k;
    }
    const along = Math.hypot(this.course[0], this.course[1]), scale = along > 1e-6 ? Math.min(this.pace / along, SMOOTHING.hold) : 0;
    this.velocity[0] = this.course[0] * scale;
    this.velocity[1] = this.course[1] * scale;
    this.turn += ((dead ? 0 : input.turn) - this.turn) * (1 - Math.exp(-dt / SMOOTHING.turn));
    this.steps += ((dead || input.pivot ? 0 : input.turn) - this.steps) * (1 - Math.exp(-dt / SMOOTHING.turn));
    const vx = this.velocity[0], vz = this.velocity[1], speed = Math.hypot(vx, vz);

    let touchdown = false;
    const air = set.air;
    if (air && !dead) {
      if (!input.grounded) {
        const fresh = this.airTime === 0;
        if (fresh) {
          this.airAngle = 0;
          this.airDirectionWeight = 0;
          this.airDirected = false;
          this.airEnergy = smooth((wanted - air.compactSpeed) / (air.leap - air.compactSpeed));
        }
        if (!this.airDirected && wanted > 0.001) {
          this.airAngle = Math.atan2(ix, iz);
          this.airDirected = true;
          if (fresh) this.airDirectionWeight = 1;
        }
        if (this.airDirected)
          this.airDirectionWeight = approach(this.airDirectionWeight, 1, 1 / FADE, dt);
        // Backward launches stay compact; turns cannot shrink an established forward leap.
        this.airLeap = this.airEnergy * (1 - smooth(Math.max(0, -Math.cos(this.airAngle)) * Math.SQRT2));
        if (!this.airborne && input.rise > 1) {
          const launch = set.actions.takeoff!.clip, leap = set.actions.leap!.clip;
          // Match the planted launch foot without turning a leftward pose into a rightward one.
          this.airMirror = going && this.phase < 0.5;
          // The one-shot carries the body to the top of its arc, which lighter ground puts later: it plays that much
          // slower, so the flight under it is at its apex when it ends (played short, it ran out in mid-rise and the
          // body went back to the rise's pose).
          this.play("takeoff", {
            seconds: (launch.duration + (leap.duration - launch.duration) * this.airLeap) * air.gravity / (input.gravity ?? air.gravity),
            mirror: this.airMirror,
          });
          this.airborne = true;
        }
        this.airTime += dt;
        this.falling = -input.rise;
        if (this.airTime > AIR_DELAY) this.airborne = true;
      } else {
        if (this.airborne) { this.landings++; this.landingSpeed = this.falling; }
        if (this.airborne && going) {
          this.phase = this.airMirror ? 0.5 : 0;
          this.footsteps++;
          this.footLeft = !this.airMirror;
          for (const c of this.full) if (c.name === "takeoff" || c.name === "leap") { c.target = 0; c.fade = FADE; }
        } else if (this.airborne) {
          touchdown = true;
          this.play(air.hard !== undefined && this.falling > air.hard && set.actions["land-hard"] ? "land-hard" : "land", { mirror: this.airMirror });
          this.full[this.full.length - 1]!.weight = 1;
        }
        this.airborne = false;
        this.airTime = 0;
      }
    }
    // A set-off cuts the standing landing short, and the beam-in (a player walks off the transporter's pad at once).
    if (going) for (const c of this.full) if ((c.name === "land" || c.name === "land-hard" || c.name === "respawn") && c.target > 0) { c.target = 0; c.fade = FADE; }
    this.flight = approach(this.flight, this.airborne ? 1 : 0, this.airborne ? 8 : 1 / FADE, dt);
    const flown = smooth(this.flight);
    if (air) this.lift = approach(this.lift, Math.max(-1, Math.min(1, -this.falling / air.speed)), 2 / FADE, dt);

    // Locomotion: the stride crossfades in at a set-off and out at a stop over FADE; a reversal passes through standing.
    this.moveWeight = approach(this.moveWeight, going ? smooth(speed / locomotion.moving) : 0, 1 / FADE, dt);
    const moving = smooth(this.moveWeight);
    const stride = gait(locomotion, vx, vz, this.moves);
    const before = this.phase;
    if (going && stride > 0 && !this.airborne) this.phase = (this.phase + dt * speed / stride) % 1;
    // Footfalls where the stride's leading clip sets them down (its `footstep` events); a gait without them (wheels,
    // tracks, fans) has none.
    if (moving > 0.3 && !this.airborne) {
      let lead: Clip | null = null, most = 0;
      for (let i = 0; i < this.moves.length; i++) if (this.moves[i]![1] > most) { lead = this.moves[i]![0]; most = this.moves[i]![1]; }
      if (lead) for (const e of lead.events) if (crossed(before, this.phase, e.t)) { this.footsteps++; this.footLeft = e.t < 0.25 || e.t >= 0.75; }
    }
    // Turning in place: each way's clip crossfades in and out over FADE, so a reversal passes from one to the other
    // rather than cutting across; both run on one clock, by the yaw the feet step round. A turn from a stand starts the
    // clock at the clip's `start`, so the first step is the leading foot's, never a long one from where it stood. A
    // turn they don't step (the mouse's) plays none: the planted feet pivot with the body under the stand (`pivot`).
    const turning = !dead && !!locomotion.turn && wanted < TURNING.speed && Math.abs(this.steps) > TURNING.rate;
    if (turning && this.turnLeft === 0 && this.turnRight === 0 && locomotion.turn?.start !== undefined)
      this.turnTime = locomotion.turn.start * locomotion.turn.left.duration;
    this.turnLeft = approach(this.turnLeft, turning && this.steps > 0 ? 1 : 0, 1 / FADE, dt);
    this.turnRight = approach(this.turnRight, turning && this.steps < 0 ? 1 : 0, 1 / FADE, dt);
    if (locomotion.turn) this.turnTime += dt * Math.abs(this.steps) / locomotion.turn.rate;
    const pivot = !dead && !!input.pivot;
    this.idleTime += dt * this.cadence;
    const rest = locomotion.rest;
    if (!rest) this.lookTime = this.idleTime;
    else {
      const still = !dead && !going && !this.airborne && this.flight === 0 && this.moveWeight === 0
        && this.turnLeft === 0 && this.turnRight === 0 && this.full.length === 0;
      // Interrupted, a round plays on while it still shows and winds back to its start once something covers it whole
      // (the stride, the flight, a full-body action), so it never resumes mid-look after a beam-down or a run.
      let hidden = this.moveWeight >= 1 || this.flight >= 1;
      for (const c of this.full) if (c.weight >= 1) hidden = true;
      if (this.looking) this.lookTime += dt * this.cadence;
      if (this.looking && (this.lookTime >= locomotion.idle.duration || (!still && hidden))) {
        this.lookTime = 0;
        this.looking = false;
        this.stillFor = 0;
        this.restWait = this.nextRest();
      } else if (!this.looking) {
        this.stillFor = still ? this.stillFor + dt : 0;
        this.looking = this.stillFor >= this.restWait;
      }
    }

    pose.reset();
    mixer.begin();
    const left = smooth(this.turnLeft), right = smooth(this.turnRight);
    const idleWeight = (1 - moving) * Math.max(0, 1 - left - right);
    // At the ready, standing: the stance's own stand (its feet and hips) in place of the idle (last frame's readiness).
    const stand = this.standClip ? Math.min(1, this.standWeight) : 0;
    mixer.add(locomotion.idle, this.lookTime, idleWeight * (1 - stand));
    if (this.standClip && stand > 0) mixer.add(this.standClip, this.idleTime, idleWeight * stand);
    if (locomotion.turn) {
      mixer.add(locomotion.turn.left, this.turnTime, (1 - moving) * left);
      mixer.add(locomotion.turn.right, this.turnTime, (1 - moving) * right);
    }
    for (let i = 0; i < this.moves.length; i++) {
      const move = this.moves[i]!, clip = move[0];
      mixer.add(clip, this.phase * clip.duration, move[1] * moving);
    }
    mixer.apply(pose);

    // Full body: the flight under the one-shots, its pose by `lift` (a touchdown stops the vertical speed dead, so the
    // flight fades out of the fall it landed from). Its feet hang free only in the air, letting go over AIR_DELAY: on
    // the ground the stride's curves say which foot bears weight, so the foot a running landing comes down on is held.
    // It turns to the jump's side only unseen: with no flight showing, or under a whole take-off or leap (a hop off a
    // landing springs off the other foot from the one the flight came down on).
    if (this.flightMirror !== this.airMirror) {
      let hidden = this.flight <= 0;
      for (const c of this.full) if ((c.name === "takeoff" || c.name === "leap") && c.weight >= 1) hidden = true;
      if (hidden) this.flightMirror = this.airMirror;
    }
    if (air && this.flight > 0) {
      mixer.begin();
      const mirror = this.flightMirror ? this.mirror : null;
      this.mixAir("apex", this.idleTime, 1 - Math.abs(this.lift), mirror);
      this.mixAir(this.lift > 0 ? "rise" : "fall", this.idleTime, Math.abs(this.lift), mirror);
      mixer.apply(pose, flown, this.airborne ? flown * Math.min(1, this.airTime / AIR_DELAY) : 0);
    }
    this.advance(this.full, dt);
    this.advance(this.upper, dt);
    this.advance(this.additive, dt);
    let override = 0;
    const machine = set.rig !== "PERSON";
    // Under way or turning in place, the gait keeps its legs and the root's offset under every full-body action but a
    // death: the body above strikes and recovers while the feet go on stepping.
    const gaitShare = dead ? 0 : Math.min(1, moving + left + right);
    for (let i = 0; i < this.legSlots.length; i++) this.legMask[this.legSlots[i]!] = 1 - gaitShare;
    const yielding = this.legSlots.length > 0 && gaitShare > 0;
    mixer.begin();
    for (const c of this.full) {
      const mask = yielding && !c.override ? this.legMask : null, moves = mask ? 1 - gaitShare : 1;
      if (air && c.name === "takeoff") {
        this.mixAir("takeoff", c.time / c.clip.duration, c.weight, c.mirror ? this.mirror : null);
      } else mixer.add(c.clip, c.time, c.weight, mask, c.mirror ? this.mirror : null, moves);
      // A machine's full-body actions (windups, releases, its death) own the whole body: its stance at the ready yields to them.
      if (c.override || machine) override = Math.min(1, override + c.weight);
    }
    mixer.apply(pose);

    // Upper body: the stance's state, then its one-shots.
    const stance = set.stances[input.stance];
    const chargeClip = input.charge && (stance?.charges?.[input.charge.abilityId] ?? stance?.charge);
    const state = !stance || dead ? null
      : chargeClip ? "charge" : input.ready && stance.aim ? "aim" : stance.idle ? "idle" : null;
    const selected = state === "charge" ? chargeClip! : state ? stance![state]! : null;
    const driven = state === "charge" && !!stance?.charges?.[input.charge!.abilityId];
    const keys = this.stanceKeys[input.stance];
    const want = state && keys ? driven ? keys.charges[input.charge!.abilityId]! : keys[state] : null;
    for (const [key, c] of this.stanceChannels) {
      c.target = key === want ? 1 : 0;
      c.weight = approach(c.weight, c.target, 1 / STANCE_FADE, dt);
      // Non-looping preparation freezes where cancelled while it fades; no local clock can release it.
      if (!c.hold) c.time += dt;
      if (key === want && driven) c.time = Math.max(0, Math.min(1, input.charge!.progress)) * c.clip.duration;
      if (c.weight <= 0 && c.target <= 0) this.stanceChannels.delete(key);
    }
    if (want && stance && selected && !this.stanceChannels.has(want)) {
      // Existing states already faded this frame; begin the replacement by the same step, preserving their total.
      const time = driven ? Math.max(0, Math.min(1, input.charge!.progress)) * selected.duration : this.idleTime;
      const c = this.channel(selected, want, STANCE_FADE, { time, hold: driven, weight: Math.min(1, dt / STANCE_FADE) });
      this.stanceChannels.set(want, c);
    }
    mixer.begin();
    this.stanceWeights.clear();
    this.standClip = null;
    this.standWeight = 0;
    let ready = 0, track: Stance["track"];
    for (const [key, c] of this.stanceChannels) {
      const owner = this.stanceOwners.get(key)!;
      const idle = key.endsWith(":idle");
      const time = idle && owner.idleRest
        ? Math.max(0, c.time % (c.clip.duration + owner.idleRest) - owner.idleRest) : c.time;
      mixer.add(c.clip, time, c.weight, this.stanceMask(owner, input.brace, moving));
      this.stanceWeights.set(owner, (this.stanceWeights.get(owner) ?? 0) + c.weight);
      if (owner.stand && !idle) { this.standClip = owner.stand; this.standWeight += c.weight; }
      if (owner.track && !idle) { ready += c.weight; track = owner.track; }
    }
    mixer.apply(pose, 1 - override);
    const stabilising = !!track?.carrier && ready > 0;
    if (stabilising) this.motionDeltas(dt, moving, speed, flown);
    this.restoreReadyCarrier(track, Math.min(1, ready) * (1 - override));
    mixer.begin();
    for (const c of this.upper) mixer.add(c.clip, c.time, c.weight, c.mask);
    mixer.apply(pose, 1 - override);
    if (!stabilising) this.motionDeltas(dt, moving, speed, flown);

    // Intentional actions and recoil follow carrier stabilisation.
    for (const c of this.additive) mixer.additive(pose, c.clip, c.time, c.weight, c.mirror ? this.mirror : null);
    for (const [owner, weight] of this.stanceWeights) if (owner.additive) mixer.additive(pose, owner.additive, this.idleTime, Math.min(1, weight) * (1 - override));
    this.aimDeltas(track, ready, !!input.headOnly);
    if (this.bodyYaw) {
      eulerAt(this.aimTurn, 0, 0, this.bodyYaw, 0);
      multiplyAt(pose.rot, pose.root * 4, this.aimTurn, 0, pose.rot, pose.root * 4);
      // Model offsets and ankle goals are positional channels in the virtual actor frame.
      for (let o = 0; o < MOVES.length * 3; o += 3) {
        const x = pose.move[o]!, z = pose.move[o + 2]!;
        pose.move[o] = c * x + s * z;
        pose.move[o + 2] = -s * x + c * z;
      }
    }

    // Spinning parts return to the authored corpse orientation as it lands, regardless of their phase at death.
    const spins = set.spins ?? [];
    for (let i = 0; i < spins.length; i++) {
      const spin = spins[i]!;
      const weight = dead ? 1 - Math.max(0, Math.min(1, pose.curveOf("ground"))) : 1;
      if (weight === 0) continue;
      // A metre spin plays at the clip's authored speed (m/s); a second spin at its authored rate; either scaled by its curve.
      const rate = (spin.per === "metre" ? wanted / spin.clip.speed : 1) * (spin.curve ? pose.curve[CURVE_SLOT[spin.curve]]! : 1);
      this.spinTimes[i] = this.spinTimes[i]! + dt * rate;
      mixer.begin().add(spin.clip, this.spinTimes[i]!, 1).apply(pose, weight);
    }

    if (set.ik) {
      set.ik.supportHand(pose, pose.curve[CURVE_SLOT.support]!);
      // A stop's feet ride the stride's fade onto the stance; turning in place, the turn's clip steps them round at its
      // pace; standing, both bear weight.
      const footwork = !input.grounded ? "AIRBORNE" : going ? "MOVING" : moving > 0 ? "SETTLING" : left + right > 0 ? "TURNING" : "STANDING";
      const pace = locomotion.turn ? Math.abs(this.steps) / locomotion.turn.rate : 1;
      this.plant!.apply(pose, dt, input.at, input.heading, footwork, touchdown, pivot, pace);
    }
    if (!dead) set.ground?.(pose);
    if (set.interact && !dead) {
      let weight = 0;
      for (const channel of this.full) if (channel.name === "interact") weight += channel.weight;
      if (weight > 0) {
        if (input.interact) {
          for (let k = 0; k < 3; k++) this.interactTarget[k] = input.interact[k]!;
          this.hasInteractTarget = true;
        }
        if (this.hasInteractTarget) set.interact(pose, this.interactTarget, Math.min(1, weight));
      } else this.hasInteractTarget = false;
    } else this.hasInteractTarget = false;
    return pose;
  }

  /** Breathing, the gait's carry and whole-root bank: under a stabilised gun carrier, otherwise in their original additive order. */
  private motionDeltas(dt: number, moving: number, speed: number, flown: number): void {
    const { set, pose, mixer, dead } = this;
    if (set.breathe && !dead) mixer.additive(pose, set.breathe, this.breath += dt * this.cadence, 1 - 0.6 * moving);
    const carry = set.locomotion.carry;
    if (carry && moving > 0 && !dead) mixer.additive(pose, carry, this.phase * carry.duration, moving * (1 - flown) * speed / carry.speed);
    if (set.bank) {
      const lean = dead ? 0 : Math.tanh(this.turn * speed / set.bank.accel) * moving * (1 - flown);
      this.lean += (lean - this.lean) * (1 - Math.exp(-dt / SMOOTHING.lean));
      mixer.additive(pose, set.bank.clip, 0, this.lean);
    }
  }

  private cacheAimChain(name: string): void {
    if (this.aimChains[name]) return;
    const chain: number[] = [];
    let bone = RIGS[this.set.rig].bones.find(b => b.name === name);
    while (bone) {
      chain.unshift(this.pose.slot(bone.name));
      const parent = bone.parent;
      bone = parent ? RIGS[this.set.rig].bones.find(b => b.name === parent) : undefined;
    }
    this.aimChains[name] = chain;
  }

  /** A cached bone chain's actor-space turn; `parent` stops before the target's pose, after its rest turn. */
  private aimFrame(name: string, offset: number, parent = false): void {
    const { pose, aimTurn } = this, chain = this.aimChains[name]!;
    for (let k = 0; k < 4; k++) aimTurn[offset + k] = pose.rot[pose.root * 4 + k]!;
    for (let i = 0; i < chain.length; i++) {
      const slot = chain[i]!;
      multiplyAt(aimTurn, offset, aimTurn, offset, RIGS[this.set.rig].bones[slot]!.rotation, 0);
      if (!parent || i < chain.length - 1) multiplyAt(aimTurn, offset, aimTurn, offset, pose.rot, slot * 4);
    }
  }

  /** Apply `aimTurn[0..4]` about actor axes, converted through the bone's current parent frame. */
  private worldAimTurn(name: string, weight: number): void {
    const { aimTurn, pose } = this, slot = pose.slot(name) * 4;
    this.aimFrame(name, 8, true);
    scaleAt(aimTurn, 4, aimTurn, 0, weight);
    aimTurn[12] = -aimTurn[8]!; aimTurn[13] = -aimTurn[9]!; aimTurn[14] = -aimTurn[10]!; aimTurn[15] = aimTurn[11]!;
    multiplyAt(aimTurn, 12, aimTurn, 12, aimTurn, 4);
    multiplyAt(aimTurn, 12, aimTurn, 12, aimTurn, 8);
    multiplyAt(pose.rot, slot, aimTurn, 12, pose.rot, slot);
  }

  /** Restore the blended ready states' authored carrier, including charge breathing, over gait/root bank. */
  private restoreReadyCarrier(track: Stance["track"], weight: number): void {
    if (!track?.carrier || weight <= 0) return;
    const { aimTurn, mixer, carrierPose } = this;
    if (!carrierPose) return;
    let total = 0;
    for (const [key, c] of this.stanceChannels)
      if (!key.endsWith(":idle") && this.stanceOwners.get(key)!.track?.carrier) total += c.weight;
    mixer.begin();
    for (const [key, c] of this.stanceChannels) {
      if (key.endsWith(":idle")) continue;
      const carrier = this.stanceOwners.get(key)!.track?.carrier;
      if (carrier) mixer.add(carrier.charges?.[c.clip.id] ?? (key.endsWith(":charge") ? carrier.charge : carrier.aim), c.time, c.weight / total);
    }
    mixer.apply(carrierPose.reset());
    this.aimFrame(track.carrier.bone, 4);
    aimTurn[4] = -aimTurn[4]!; aimTurn[5] = -aimTurn[5]!; aimTurn[6] = -aimTurn[6]!;
    multiplyAt(aimTurn, 0, carrierPose.rot, carrierPose.slot(track.carrier.bone) * 4, aimTurn, 4);
    for (const name in track.carrier.weights) this.worldAimTurn(name, track.carrier.weights[name]! * weight);
  }

  /** Ready aim about actor up and its yawed lateral axis, not the strafe's tilted parent axes. */
  private worldLookToward(shares: NonNullable<AnimationSet["aim"]>, yaw: number, pitch: number, weight: number): void {
    if (weight <= 0) return;
    yaw = Math.max(-shares.limits[0], Math.min(shares.limits[0], yaw)) * weight;
    pitch = Math.max(-shares.limits[1], Math.min(shares.limits[1], pitch)) * weight;
    const { aimTurn } = this;
    for (const name in shares.yaw) if (shares.yaw[name]) {
      eulerAt(aimTurn, 0, 0, yaw * shares.yaw[name]!, 0);
      this.worldAimTurn(name, 1);
    }
    for (const name in shares.pitch) if (shares.pitch[name]) {
      eulerAt(aimTurn, 0, 0, yaw, 0);
      eulerAt(aimTurn, 4, -pitch * shares.pitch[name]!, 0, 0);
      multiplyAt(aimTurn, 0, aimTurn, 0, aimTurn, 4);
      eulerAt(aimTurn, 4, 0, -yaw, 0);
      multiplyAt(aimTurn, 0, aimTurn, 0, aimTurn, 4);
      this.worldAimTurn(name, 1);
    }
  }

  /** The aim's shares this frame: the set's, blended toward a ready stance's `track`. */
  private readonly tracked = { yaw: {} as Record<string, number>, pitch: {} as Record<string, number>, limits: [0, 0] as readonly [number, number] };
  private aimDeltas(track: Stance["track"], ready: number, headOnly: boolean): void {
    const config = this.set.aim;
    if (!config) return;
    if (headOnly && config.look) {
      lookToward(this.pose, config.look, this.aimYaw, this.aimPitch, this.aimWeight * (1 - this.pose.curve[CURVE_SLOT.lockAim]!));
      return;
    }
    let shares: NonNullable<AnimationSet["aim"]> = config;
    if (track && ready > 0) {
      const w = Math.min(1, ready), { tracked } = this;
      tracked.limits = config.limits;
      for (const axis of AIM_AXES) {
        const from = config[axis] ?? NO_SHARES, to = track[axis] ?? NO_SHARES, out = tracked[axis];
        for (const name in from) out[name] = from[name]! + ((to[name] ?? 0) - from[name]!) * w;
        for (const name in to) out[name] = (from[name] ?? 0) + (to[name]! - (from[name] ?? 0)) * w;
      }
      shares = tracked;
    }
    const weight = this.aimWeight * (1 - this.pose.curve[CURVE_SLOT.lockAim]!);
    // bodyYaw is already weighted; leave precisely the residual aim in the visual body's frame.
    const yaw = this.aimYaw - (this.aimWeight > 0 ? this.bodyYaw / this.aimWeight : 0);
    if (track?.carrier && ready > 0) this.worldLookToward(shares, yaw, this.aimPitch, weight);
    else lookToward(this.pose, shares, yaw, this.aimPitch, weight);
    // The carrier still holds after a cast releases its aim, and while ready channels fade out.
    if (weight > 0 || (!this.dead && track?.carrier && ready > 0)) config.solve?.(this.pose, smooth(this.moveWeight));
  }
}
