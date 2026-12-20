// The station's crew: stories keyed to the server clock, a runner's interval circuit among them. This pure schedule
// supplies positions, headings and acts; crew.ts draws and poses them. Every loop wraps at rest, and nobody appears or
// vanishes.
import type { Vec3 } from "./protocol";
import { WORLD_ID, ZONE_LAYOUTS } from "./world";
import { RUN_SPEED, WALK_SPEED } from "./ground";

export type Vec2 = readonly [x: number, z: number];
/** Headings (world.ts yaw, atan2(dx, dz)): the way a body faces. */
const NORTH = Math.PI, EAST = Math.PI / 2, SOUTH = 0, WEST = -Math.PI / 2;

/** A path's key: where the body is at `t` seconds into the loop, standing at height `y`. */
export interface Key {
  t: number; at: Vec2; y: number;
  /** The heading held over the leg that ends here (a turn on the spot, or a sideways carry); null follows the travel. */
  face: number | null;
  /** The leg that ends here is walked backward (the travel's reverse). */
  back: boolean;
  /** A prop's height share over the leg that ends here, 0 on the floor to 1 carried. */
  lift: number;
  /** Optional endpoint speed for the runner's continuous interval pacing; ordinary scheduled paths keep their hold ramps. */
  pace?: number;
}
/** Seconds a body takes to turn onto a leg's heading, and to reach a leg's pace from a standstill (and stop). */
export const PACE = { turn: 0.7, ramp: 0.5 } as const;

/** Builds a path leg by leg from its start at loop time 0. */
export class Path {
  readonly keys: Key[];
  constructor(at: Vec2, face: number, y = 0) {
    this.keys = [{ t: 0, at, y, face, back: false, lift: 0 }];
  }
  private get last() { return this.keys[this.keys.length - 1]!; }
  get time() { return this.last.t; }
  /** Stays put until loop time `until`, turning to `face` and easing a prop to `lift`. */
  hold(until: number, { face = null, lift = this.last.lift }: { face?: number | null; lift?: number } = {}) {
    const last = this.last;
    // Loop time only runs forward: tests/client/crew.test.ts checks every authored path's keys.
    this.keys.push({ ...last, t: until, face, back: false, lift });
    return this;
  }
  /** Walks through `points` at `speed` m/s: facing `face` throughout (sideways), or backward, or along the travel. */
  go(points: readonly Vec2[], speed: number, { face = null, back = false, y = this.last.y }: { face?: number | null; back?: boolean; y?: number } = {}) {
    for (const at of points) {
      const last = this.last;
      this.keys.push({ t: last.t + Math.hypot(at[0] - last.at[0], at[1] - last.at[1]) / speed, at, y, face, back, lift: last.lift });
    }
    return this;
  }
  /** Round a circle about `centre` of `radius`, from `from` to `to` radians (0 east, π/2 north; increasing runs anticlockwise from above). */
  arc(centre: Vec2, radius: number, from: number, to: number, speed: number) {
    const steps = Math.ceil(Math.abs(to - from) / (Math.PI / 12));
    return this.go(Array.from({ length: steps }, (_, i) => {
      const angle = from + ((to - from) * (i + 1)) / steps;
      return [centre[0] + radius * Math.cos(angle), centre[1] - radius * Math.sin(angle)] as const;
    }), speed);
  }
  /** Follows `carrier` from its sample at the path's time until `until`, `ahead` metres in front of it at its height. */
  carriedBy(carrier: Track, period: number, until: number, ahead: number) {
    const from = this.time;
    for (let t = from + 0.25; t < until + 0.125; t += 0.25) {
      const time = Math.min(t, until), s = sampleTrack(carrier, time, period);
      this.keys.push({
        t: time, at: [s.at[0] + Math.sin(s.heading) * ahead, s.at[2] + Math.cos(s.heading) * ahead], y: s.at[1],
        face: s.heading, back: false, lift: this.last.lift,
      });
    }
    return this;
  }
}

/** Something the schedule moves: a path of its own, or a place beside another's (a carrier at a crate's end). */
export type Track = { path: readonly Key[] } | { beside: Track; side: 1 | -1; gap: number };

/** What a body is doing: blends in and out over `ACT_FADE` seconds at each end of its interval. */
export type Act =
  | "hold" | "stumble" | "stretch" | "breathe" | "scratch" | "shrug" | "kneel" | "weld" | "pat" | "tend" | "wag"
  | "cheer" | "point" | "glass" | "rail" | "watch";
const ACT_FADE = 0.4;
type ActSpan = readonly [from: number, to: number, act: Act];

export interface Member {
  /** Also its figure: content/crew.ts selects the five fixed looks and held tools it wears on the person's skeleton. */
  id: string;
  track: Track;
  acts: readonly ActSpan[];
  /** What the member's eyes follow while it `watch`es: a prop or another member. */
  gaze?: string;
  /** What its hands take hold of while it `hold`s: one prop, or a prop for each stretch of the loop (`heldAt`). */
  holds?: string | readonly (readonly [from: number, to: number, prop: string])[];
}
export type PropKind = "crate" | "drone" | "irrigator" | "gardener";
export interface Prop { id: string; kind: PropKind; track: Track; acts: readonly ActSpan[] }
const STORY_IDS = ["arrivals", "recovery", "garden", "observation", "hub", "nine"] as const;
export type StoryId = (typeof STORY_IDS)[number];
export interface Story {
  id: StoryId;
  /** The loop's length in seconds: each story's own, so the station never ticks in step. */
  period: number;
  members: readonly Member[];
  props: readonly Prop[];
  /** Where each weld's sparks fly, as [from, to] loop seconds, and the tick between sparks. */
  sparks?: { at: string; spans: readonly (readonly [number, number])[]; every: number };
  /** `?debug&crew=<id>`: a camera on the story. */
  view: { eye: Vec3; target: Vec3 };
}

// ---- sampling --------------------------------------------------------------------------------------

export interface TrackSample {
  at: Vec3;
  heading: number;
  /** Metres per second over the ground. */
  velocity: [x: number, z: number];
  /** Metres walked since the loop began: the gait's phase. */
  travelled: number;
  lift: number;
}
const smooth = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};
const turnTo = (from: number, to: number, share: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * share;
const wrap = (t: number, period: number) => ((t % period) + period) % period;

/** Each leg's heading, the metres walked before it, and whether it starts and ends at a standstill. */
interface Leg { from: Key; to: Key; heading: number; before: number; length: number; easeIn: number; easeOut: number }
const legCache = new WeakMap<readonly Key[], Leg[]>();
function legsOf(path: readonly Key[]): Leg[] {
  const cached = legCache.get(path);
  if (cached) return cached;
  const moving = (a: Key, b: Key) => Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]) > 1e-4;
  const legs: Leg[] = [];
  let heading = path[0]!.face ?? 0, before = 0;
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1]!, to = path[i]!, length = Math.hypot(to.at[0] - from.at[0], to.at[1] - from.at[1]);
    if (length > 1e-4) heading = Math.atan2(to.at[0] - from.at[0], to.at[1] - from.at[1]) + (to.back ? Math.PI : 0);
    if (to.face !== null) heading = to.face;
    const duration = to.t - from.t, stoppedBefore = i === 1 || !moving(path[i - 2]!, from), stoppedAfter = i === path.length - 1 || !moving(to, path[i + 1]!);
    legs.push({
      from, to, heading, before, length,
      easeIn: length > 1e-4 && stoppedBefore ? Math.min(PACE.ramp, duration / 2) : 0,
      easeOut: length > 1e-4 && stoppedAfter ? Math.min(PACE.ramp, duration / 2) : 0,
    });
    before += length;
  }
  legCache.set(path, legs);
  return legs;
}
/** The share of a leg covered `s` seconds in, easing up to a steady pace and back down to a stop (a trapezoid). */
function covered(leg: Leg, s: number): number {
  const duration = leg.to.t - leg.from.t, { easeIn, easeOut } = leg;
  if (leg.from.pace !== undefined && leg.to.pace !== undefined) {
    // Integrate a smoothstep between endpoint speeds: continuous velocity and acceleration at every pace change.
    const u = Math.min(1, Math.max(0, s / duration)), a = leg.from.pace, b = leg.to.pace;
    return (a * u + (b - a) * (u * u * u - u * u * u * u / 2)) / ((a + b) / 2);
  }
  const pace = 1 / (duration - easeIn / 2 - easeOut / 2);
  if (s < easeIn) return (pace * s * s) / (2 * easeIn);
  if (s <= duration - easeOut) return pace * (easeIn / 2 + s - easeIn);
  const left = duration - s;
  return 1 - (pace * left * left) / (2 * easeOut);
}

function samplePath(path: readonly Key[], t: number, period: number): Omit<TrackSample, "velocity"> {
  const legs = legsOf(path);
  const time = wrap(t, period);
  // The first leg that ends after `time` (legs end in order): a long course has hundreds, sampled every frame.
  let low = 0, high = legs.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (time < legs[mid]!.to.t) high = mid;
    else low = mid + 1;
  }
  const index = low < legs.length ? low : legs.length - 1;
  const leg = legs[index]!, s = time - leg.from.t, share = leg.length > 1e-4 ? covered(leg, s) : 0;
  const previous = legs[(index + legs.length - 1) % legs.length]!.heading;
  const turn = smooth(0, Math.min(PACE.turn, leg.to.t - leg.from.t), s);
  const liftShare = smooth(0, leg.to.t - leg.from.t, s);
  return {
    at: [
      leg.from.at[0] + (leg.to.at[0] - leg.from.at[0]) * share,
      leg.from.y + (leg.to.y - leg.from.y) * share,
      leg.from.at[1] + (leg.to.at[1] - leg.from.at[1]) * share,
    ],
    heading: turnTo(previous, leg.heading, turn),
    travelled: leg.before + leg.length * share,
    lift: leg.from.lift + (leg.to.lift - leg.from.lift) * liftShare,
  };
}

function place(track: Track, t: number, period: number): Omit<TrackSample, "velocity"> {
  if ("path" in track) return samplePath(track.path, t, period);
  const lead = place(track.beside, t, period);
  // At the lead's side (its right, +side), facing it: a carrier at one end of a crate carried sideways.
  const across = lead.heading + Math.PI / 2;
  return {
    at: [lead.at[0] + Math.sin(across) * track.gap * track.side, lead.at[1], lead.at[2] + Math.cos(across) * track.gap * track.side],
    heading: lead.heading - (track.side * Math.PI) / 2, travelled: lead.travelled, lift: lead.lift,
  };
}

/** Where a track is `t` seconds into its loop (any time: it wraps), which way it faces and how fast it moves. */
export function sampleTrack(track: Track, t: number, period: number): TrackSample {
  const here = place(track, t, period), dt = 0.02;
  const ahead = place(track, t + dt, period), behind = place(track, t - dt, period);
  return { ...here, velocity: [(ahead.at[0] - behind.at[0]) / (2 * dt), (ahead.at[2] - behind.at[2]) / (2 * dt)] };
}

/** How much of `act` a body is doing `t` seconds into its loop, 0–1, eased in and out at each span's ends. */
export function actWeight(acts: readonly ActSpan[], act: Act, t: number, period: number): number {
  const time = wrap(t, period);
  let weight = 0;
  for (const [from, to, name] of acts) {
    if (name !== act) continue;
    for (const shift of [-period, 0, period])
      weight += smooth(from - ACT_FADE / 2, from + ACT_FADE / 2, time + shift) - smooth(to - ACT_FADE / 2, to + ACT_FADE / 2, time + shift);
  }
  return Math.min(1, Math.max(0, weight));
}

/** Seconds since the start of the span of `act` a body is in or fading out of at `t` (one-shots play by it); 0 outside one. */
export function actClock(acts: readonly ActSpan[], act: Act, t: number, period: number): number {
  const time = wrap(t, period);
  for (const [from, to, name] of acts) {
    if (name !== act) continue;
    for (const shift of [-period, 0, period])
      if (time + shift >= from - ACT_FADE / 2 && time + shift < to + ACT_FADE / 2) return time + shift - from;
  }
  return 0;
}

/** A story's loop time on the server clock. */
export const loopTime = (story: Story, serverMs: number) => wrap(serverMs / 1000, story.period);
/** The prop a member's hands are on `t` seconds into its story's loop, if any. */
export function heldAt(member: Member, t: number): string | undefined {
  const { holds } = member;
  return holds === undefined || typeof holds === "string" ? holds : holds.find(([from, to]) => t >= from && t < to)?.[2];
}

// ---- the stories -----------------------------------------------------------------------------------

/**
 * Walking, strolling, carrying, scurrying and chasing paces, metres per second. The people's walks are shares of the
 * walk cycle's own pace (WALK_SPEED, anim/person/locomotion WALK), so the cycle plays near the cadence it was made for.
 */
const WALK = WALK_SPEED * 0.9, STROLL = WALK_SPEED * 0.55, CARRY = WALK_SPEED * 0.7, SCURRY = 2.6, CHASE = 3;
/**
 * A runner's pace: the player's run, the pace the person's run cycle is authored for (anim/person/locomotion RUN), so
 * the stride is the run itself. Any slower, the gait blends the walk in and a runner shuffles in a crouch.
 */
const RUN = RUN_SPEED;

/** A course's corner: where its two straights would meet, and the radius its turn rounds it at. */
type Corner = readonly [x: number, z: number, radius: number];
/**
 * The points along a course through `points`, each corner rounded into an arc tangent to both straights in steps of
 * at most 3.75°, so a runner's heading keeps to its travel (a coarser polygon lags it into the side-stepping cycles).
 * A point on a straight line is passed through.
 */
function fillet(points: readonly (Vec2 | Corner)[]): Vec2[] {
  const direction = (a: Vec2 | Corner, b: Vec2 | Corner) => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { length, x: (b[0] - a[0]) / length, z: (b[1] - a[1]) / length };
  };
  const turns = points.map((point, i) => {
    if (i === 0 || i === points.length - 1) return { turn: 0, reach: 0 };
    const u = direction(points[i - 1]!, point), w = direction(point, points[i + 1]!), radius = point[2] ?? 0;
    const turn = Math.atan2(u.x * w.z - u.z * w.x, u.x * w.x + u.z * w.z);
    return { turn, reach: radius * Math.tan(Math.abs(turn) / 2) };
  });
  // Two turns whose reaches overlap on the straight between them step the body backward (tests/client/crew.test.ts).
  const out: Vec2[] = [];
  points.forEach((point, i) => {
    const { turn, reach } = turns[i]!;
    if (reach === 0) { out.push([point[0], point[1]]); return; }
    // From the arc's start, `reach` short of the corner, round its centre `radius` off the straight on the inside.
    const u = direction(points[i - 1]!, point), radius = point[2]!, inside = Math.sign(turn);
    const start: Vec2 = [point[0] - u.x * reach, point[1] - u.z * reach];
    const centre: Vec2 = [start[0] - u.z * inside * radius, start[1] + u.x * inside * radius];
    const from = Math.atan2(start[0] - centre[0], start[1] - centre[1]), steps = Math.ceil(Math.abs(turn) / (Math.PI / 48));
    // Two turns that meet without a straight between share a point: it is passed once (a standstill otherwise).
    for (let k = 0; k <= steps; k++) {
      const angle = from - (turn * k) / steps, at: Vec2 = [centre[0] + radius * Math.sin(angle), centre[1] + radius * Math.cos(angle)];
      const last = out[out.length - 1]!;
      if (Math.hypot(at[0] - last[0], at[1] - last[1]) > 1e-6) out.push(at);
    }
  });
  return out;
}
/** A crate's carriers stand this far either side of its middle. */
const CARRIER_GAP = 0.72;

/**
 * 1. Arrivals: two porters shuttle cargo between the stack by the Arrivals desk and the Berth Link. They carry a crate
 * out and set it down in the link, lift the one waiting beside it and carry that back, then rest by the stack before
 * the next: every trip moves cargo one way, and a crate set down stays put until a later round takes it. Three crates
 * go round two places at each end, so the loop is six rounds. Once a loop the tail stumbles and they set the crate
 * down to get their breath. They keep to the east of the passage door and its inside corner: the west is the runner's.
 * Before this they carried one crate out and straight back every 47 seconds, which read as nothing but back and forth.
 */
function arrivals(): Story {
  const stack: Vec2 = [8.9, -7.6], link: Vec2 = [6.9, -15.4];
  /** Where crates stand at each end: two places, each walked straight in to from the end's standing point and out again. */
  const places = { stack: [[8.2, -9.9], [10.2, -9.6]], link: [[5.9, -17.6], [7.9, -17.6]] } as const satisfies Record<string, readonly Vec2[]>;
  // The lane out: south of the east bench to where a stumble sets the crate down, then in at the east of the passage
  // door, round its inside corner and through to the link.
  const breather: Vec2 = [5.2, -6.7];
  const first = fillet([stack, [7, -6.7, 2.5], breather]).slice(1);
  const onward = fillet([breather, [3.6, -6.7, 2.5], [0.8, -10.3, 2.5], [0.8, -15.2, 2], link]).slice(1);
  const home = [...[...first, ...onward].slice(0, -1).reverse(), stack];
  const heading = (from: Vec2, to: Vec2) => Math.atan2(to[0] - from[0], to[1] - from[1]);
  /** Seconds: stood over a crate before it comes up, a lift or a lowering, the pause in the link, the rest at the stack. */
  const SETTLE = 1.3, LIFT = 1, PAUSE = 5, IDLE = 26;
  /** The pace in to a place and out of it: two metres from a stand to a stand, which at the carrying pace peaks at a trot. */
  const SHUFFLE = CARRY * 0.6;

  // The carried track: where the pair's middle is, and how high what they hold. At the stack the crate's far side is to
  // its place (they back in and walk out forward), in the link its near side, so nothing ever turns end for end.
  const carry = new Path(stack, heading(places.stack[1], stack));
  const crates = [0, 1, 2].map(i => ({ id: `crate-${i + 1}`, carried: [] as { from: number; to: number }[], acts: [] as ActSpan[] }));
  const lead: ActSpan[] = [], tail: ActSpan[] = [], held: [number, number, string][] = [];
  let grip = 0, facing = heading(places.stack[1], stack);
  const release = (at: number) => { for (const acts of [lead, tail]) acts.push([grip, at, "hold"]); };
  /**
   * Along `points`, backward for `back`. A track turns to a new heading in 0.7 s whatever the angle, which whips a
   * carrier round a wide one: past half a radian they swing round on the spot first, half a radian a step.
   */
  const walk = (points: readonly Vec2[], back = false, speed = CARRY) => {
    const start = carry.keys[carry.keys.length - 1]!.at, turned = back ? Math.PI : 0;
    const to = heading(start, points[0]!) + turned, turn = Math.atan2(Math.sin(to - facing), Math.cos(to - facing));
    const steps = Math.ceil(Math.abs(turn) / 0.5);
    if (steps > 1) for (let k = 1; k <= steps; k++) carry.hold(carry.time + 0.8, { face: facing + (turn * k) / steps });
    carry.go(points, speed, { back });
    facing = heading(points[points.length - 2] ?? start, points[points.length - 1]!) + turned;
  };
  /** In to `place` and the crate there up: from the moment they stand over it, the carried track is the crate's own. */
  const lift = (crate: number, place: Vec2, back: boolean) => {
    walk([place], back, SHUFFLE);
    carry.hold(carry.time + SETTLE);
    crates[crate]!.carried.push({ from: carry.keys.length - 1, to: -1 });
    grip = carry.time - 1.2;
    carry.hold(carry.time + LIFT, { lift: 1 });
  };
  /** In to `place` and the crate down, where it stays. */
  const lower = (crate: number, place: Vec2, back: boolean) => {
    walk([place], back, SHUFFLE);
    carry.hold(carry.time + 0.5).hold(carry.time + LIFT, { lift: 0 });
    const span = crates[crate]!.carried.at(-1)!;
    span.to = carry.keys.length - 1;
    release(carry.time + 0.4);
    held.push([carry.keys[span.from]!.t - 1.6, carry.time + 0.8, crates[crate]!.id]);
  };

  /** Which crate stands at each place (null: none). Each round takes from one stack place and brings back to it. */
  const standing = { stack: [0, 1] as (number | null)[], link: [null, 2] as (number | null)[] };
  for (let round = 0; round < 6; round++) {
    const from = round % 2, out = standing.stack[from]!, empty = standing.link.indexOf(null), back = standing.link[1 - empty]!;
    lift(out, places.stack[from]!, true);
    walk([stack], false, SHUFFLE);
    walk(first);
    if (round === 0) {
      // The tail stumbles on the way; they set it down, get their breath, and take it up again.
      const down = carry.time, stumble = down - 1.5;
      tail.push([stumble, stumble + 1, "stumble"]);
      crates[out]!.acts.push([stumble, stumble + 1, "stumble"]);
      carry.hold(down + 1.2, { lift: 0 }).hold(down + 7.8).hold(down + 8.8, { lift: 1 });
      release(down + 1.6);
      lead.push([down + 2, down + 6.8, "stretch"]);
      tail.push([down + 1.8, down + 6.4, "breathe"]);
      grip = down + 7.2;
    }
    walk(onward);
    lower(out, places.link[empty]!, false);
    standing.stack[from] = null;
    standing.link[empty] = out;
    // A word over the crate just set down, a different one each round.
    const paused = carry.time;
    carry.hold(paused + PAUSE);
    if (round % 3 === 0) lead.push([paused + 0.8, paused + 4.4, "stretch"]), tail.push([paused + 0.8, paused + 4.2, "breathe"]);
    else if (round % 3 === 1) lead.push([paused + 0.8, paused + 3, "watch"], [paused + 3.4, paused + 4.6, "shrug"]), tail.push([paused + 0.8, paused + 3.2, "scratch"], [paused + 3.4, paused + 4.6, "shrug"]);
    else lead.push([paused + 0.8, paused + 4.2, "breathe"]), tail.push([paused + 1, paused + 4.4, "breathe"]);
    walk([link], true, SHUFFLE);
    lift(back, places.link[1 - empty]!, false);
    standing.link[1 - empty] = null;
    walk([link], true, SHUFFLE);
    walk(home, true);
    lower(back, places.stack[from]!, true);
    standing.stack[from] = back;
    walk([stack], false, SHUFFLE);
    // The rest by the stack: one stretches while the other gets their breath, then a look and a shrug before the next.
    const idle = carry.time, [one, other] = round % 2 ? [tail, lead] : [lead, tail];
    carry.hold(idle + IDLE);
    one.push([idle + 2, idle + 8, "stretch"], [idle + 13, idle + 17, "watch"], [idle + 17.5, idle + 19, "shrug"]);
    other.push([idle + 1.5, idle + 7.5, "breathe"], [idle + 12.5, idle + 15.5, "scratch"], [idle + 17.5, idle + 19, "shrug"]);
  }
  const period = Math.ceil(carry.time);
  carry.hold(period);

  /** A crate's own track: standing at its place, and the carried track's own keys for as long as it is carried. */
  const crateTrack = (index: number, at: Vec2, face: number): Track => {
    const keys: Key[] = [{ t: 0, at, y: 0, face, back: false, lift: 0 }];
    for (const { from, to } of crates[index]!.carried) {
      keys.push({ ...keys[keys.length - 1]!, t: carry.keys[from]!.t, face: null, back: false });
      for (let i = from + 1; i <= to; i++) keys.push(carry.keys[i]!);
    }
    keys.push({ ...keys[keys.length - 1]!, t: period, face: null, back: false });
    return { path: keys };
  };
  const tracks = [
    crateTrack(0, places.stack[0], heading(places.stack[0], stack)), crateTrack(1, places.stack[1], heading(places.stack[1], stack)),
    crateTrack(2, places.link[1], heading(link, places.link[1])),
  ];
  const track = { path: carry.keys };
  return {
    id: "arrivals", period,
    members: [
      { id: "arrivals-lead", track: { beside: track, side: 1, gap: CARRIER_GAP }, holds: held, acts: lead, gaze: "arrivals-tail" },
      { id: "arrivals-tail", track: { beside: track, side: -1, gap: CARRIER_GAP }, holds: held, acts: tail, gaze: "arrivals-lead" },
    ],
    props: crates.map(({ id, acts }, i) => ({ id, kind: "crate", track: tracks[i]!, acts })),
    // Aimed short of the stack: a member under the line from eye to target is cleared from the shot (view/crew.ts CAMERA_CLEAR).
    view: { eye: [3.4, 3.4, -3.2], target: [7.4, 0.9, -7] },
  };
}

/**
 * 2. Recovery Deck: a mechanic kneels at a little maintenance drone by the east cradle and welds; the drone wakes,
 * trundles a circuit round the cradle, and comes back to be patted before it parks for another fix.
 */
function recovery(): Story {
  const period = 48;
  const home: Vec2 = [7.6, -36.1], bench: Vec2 = [7.6, -35.3], aside: Vec2 = [6.6, -34.1], patted: Vec2 = [5.9, -34.6];
  /** From beside the drone's resting place, the mechanic turns to it. */
  const toDrone = Math.atan2(patted[0] - aside[0], patted[1] - aside[1]);
  const drone = new Path(home, SOUTH)
    .hold(15.2, { face: NORTH })
    .go([[7.6, -39.1], [3, -39.1], [3, -34.6], patted], 1)
    .hold(34.4, { face: EAST })
    .go([[6.9, -35.3], home], 0.8)
    .hold(period, { face: SOUTH });
  const mechanic = new Path(bench, NORTH)
    .hold(13.4).go([aside], 0.9).hold(15.4, { face: WEST })
    .hold(30.4, { face: WEST })
    // Clear of the drone's nose (0.39 m ahead of its middle at its scale) with room for a crouching knee.
    .go([[patted[0] + 0.7, patted[1] + 0.5]], 0.6)
    .hold(36.6, { face: toDrone }).go([bench], 0.9).hold(period, { face: NORTH });
  return {
    id: "recovery", period,
    members: [{
      id: "mechanic",
      track: { path: mechanic.keys }, gaze: "drone",
      acts: [[0, 12.8, "kneel"], [0.8, 4, "weld"], [5.4, 8.6, "weld"], [9.6, 11.8, "weld"], [15.2, 30.2, "watch"],
        [31.9, 34, "pat"], [39.4, period, "kneel"]],
    }],
    props: [{ id: "drone", kind: "drone", track: { path: drone.keys }, acts: [[12.6, 38.4, "cheer"], [31.9, 34, "pat"]] }],
    sparks: { at: "drone", spans: [[0.8, 4], [5.4, 8.6], [9.6, 11.8]], every: 0.3 },
    view: { eye: [4.2, 2.6, -31.6], target: [7.2, 0.5, -36.6] },
  };
}

/**
 * 3. Garden Terrace: a gardener tends the east planters while the irrigation bot waters them, until the bot spins and
 * bolts; the gardener chases it round the tree bed, scoops it up, carries it home and wags a finger at it.
 */
function garden(): Story {
  const period = 58;
  const planters = ZONE_LAYOUTS[WORLD_ID]!.find(({ id }) => id === "GARDEN_TERRACE")!.props.filter(({ id }) => id.startsWith("garden-planter-east-"));
  const stance = (z: number): Vec2 => {
    const planter = planters.find(({ at }) => at[2] === z)!;
    return [planter.at[0] - planter.footprint[0] / 2 - 0.45, z];
  };
  const north = stance(25), south = stance(31), home: Vec2 = [14.3, 27.9];
  const bed: Vec2 = [4.5, 26], radius = 2;
  // Pass on the aisle side of the parked bot; the straight planter-to-planter line cuts through its tank.
  const gardener = new Path(north, EAST).hold(10.6).go([[13.2, 26.4], [13.2, 29.5], south], WALK);
  const southTending = gardener.time + PACE.turn + ACT_FADE / 2;
  gardener.hold(24.6, { face: EAST })
    .hold(25.6, { face: WEST }).hold(27).go([[6.5, 26]], CHASE + 0.2).arc(bed, radius, 0, 3 * Math.PI - 0.3, CHASE);
  // Stopped just short of the bot where it stalled (the circle's west point), facing it.
  const caught = gardener.keys[gardener.keys.length - 1]!.at;
  gardener.hold(37.8, { face: Math.atan2(bed[0] - radius - caught[0], bed[1] - caught[1]) });
  // The bot's spin: a third of a turn at a time, each the short way round, twice round.
  const bot = new Path(home, NORTH).hold(12, { face: SOUTH }).hold(24, { face: SOUTH });
  for (let i = 1; i <= 6; i++) bot.hold(24 + i * 0.2, { face: SOUTH + (i * 2 * Math.PI) / 3 });
  bot.go([[7, 27.2], [6.5, 26]], SCURRY).arc(bed, radius, 0, 3 * Math.PI, SCURRY).hold(36.6).hold(37.6, { lift: 1 });
  gardener.go([[3.2, 28.2], [6.8, 28.2], [home[0] - 0.75, home[1]]], WALK);
  const homeAt = gardener.time;
  gardener.hold(homeAt + 1, { face: EAST }).hold(homeAt + 2.2);
  bot.carriedBy({ path: [...gardener.keys, { ...gardener.keys[0]!, t: period }] }, period, homeAt + 1, 0.46)
    .hold(homeAt + 2, { lift: 0 }).go([home], 0.4).hold(period, { face: NORTH });
  gardener.hold(homeAt + 4.8).go([north], WALK);
  const tending = gardener.time + PACE.turn + ACT_FADE / 2;
  gardener.hold(period, { face: EAST });
  return {
    id: "garden", period,
    members: [{
      id: "gardener",
      track: { path: gardener.keys }, gaze: "irrigator", holds: "irrigator",
      acts: [[0, 10.2, "kneel"], [0.4, 9.8, "tend"], [southTending, 24.4, "kneel"], [southTending + 0.4, 24, "tend"], [24.6, 26.8, "watch"],
        [25.2, 26.6, "shrug"], [36.6, homeAt + 2.6, "hold"], [homeAt + 2.8, homeAt + 4.4, "wag"], [tending, period, "kneel"], [tending + 0.4, period, "tend"]],
    }],
    props: [{ id: "irrigator", kind: "irrigator", track: { path: bot.keys }, acts: [[24, 36.6, "cheer"]] }],
    view: { eye: [12.5, 5, 33.5], target: [8.5, 0.5, 25.5] },
  };
}

/** 4. Observation: two crew stroll along the north window; one points out Earth, the other frames the view over a supporting palm on the rail. */
function observation(): Story {
  const period = 40;
  const railZ = ZONE_LAYOUTS[WORLD_ID]!.find(({ id }) => id === "OBSERVATION")!.props.find(({ id }) => id === "observation-rail")!.at[2];
  const pointer = new Path([19.3, railZ + .55], NORTH).hold(3).go([[23.6, railZ + .55]], STROLL).hold(9.8, { face: 2.36 }).hold(26, { face: 2.2 })
    .hold(26.6, { face: WEST }).go([[19.3, railZ + .55]], STROLL).hold(period, { face: NORTH });
  const watcher = new Path([20.3, railZ + .45], NORTH).hold(3.4).go([[24.8, railZ + .45]], STROLL).hold(10.4, { face: WEST })
    .hold(12.4, { face: NORTH }).hold(26.6).go([[20.3, railZ + .45]], STROLL).hold(period, { face: NORTH });
  return {
    id: "observation", period,
    members: [
      {
        id: "pointer",
        track: { path: pointer.keys }, gaze: "watcher", acts: [[10.4, 15.6, "point"], [16, 22, "watch"], [35, 39.4, "rail"]],
      },
      {
        id: "watcher",
        track: { path: watcher.keys }, gaze: "pointer", acts: [[10, 12.2, "watch"], [13, 21, "glass"], [34.6, 39.6, "rail"]],
      },
    ],
    props: [],
    view: { eye: [26.2, 4.2, railZ + 3.05], target: [23.4, 1.3, railZ + .05] },
  };
}

/**
 * 5. Interval training: from the Reactor Heart's door round the Freight Lock and up the Cargo Spine, a recovery round
 * the Observation cradle, the Court to its alcove, the Cutting Yard, then straight through Arrivals and round a broad
 * Garden circuit, and back up the Spine's west lane and the Heavy Lift Bay to the Reactor Heart's door. Three stopping
 * places, none of them in Arrivals; turns and approaches are slower than the long running legs. She keeps the loop's
 * clock as the rest of the crew do, and stops for nobody: her lanes keep off where the crew walk and captains stand.
 */
function hub(): Story {
  const sprinter = new Path([0, -98.5], SOUTH);
  const rests: { from: Key; to: Key; act: Act }[] = [];
  const last = () => sprinter.keys[sprinter.keys.length - 1]!;
  const rest = (seconds: number, act: Act, face: number) => {
    const from = last();
    from.pace = 0;
    sprinter.hold(sprinter.time + seconds, { face });
    rests.push({ from, to: last(), act });
  };
  const go = (points: readonly (Vec2 | Corner)[], pace: number) => {
    const course = fillet([last().at, ...points]);
    for (let i = 1; i < course.length; i++) {
      const from = course[i - 1]!, to = course[i]!, length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      // Straight subdivisions let acceleration finish before a long leg ends, without changing its geometry.
      const steps = Math.ceil(length);
      for (let step = 1; step <= steps; step++) {
        sprinter.go([[from[0] + (to[0] - from[0]) * step / steps, from[1] + (to[1] - from[1]) * step / steps]], pace);
        last().pace = pace;
      }
    }
  };

  rest(5, "breathe", SOUTH);
  // Back up the axis, then west along the bay's south end between the hauler's lane and the pallet stacks into the
  // Freight Lock, a small turn short of the welders' seams at its west end and back the same way, then up the axis and
  // the west lane up the Spine, between the conveyor and Magpie's whole walk (the Spine is widened to leave it).
  go([[0, -92]], WALK);
  go([[0, -86.1, 3], [-27.5, -86.1, 1.2], [-27.5, -83.6, 1.2], [-19, -83.6, 2], [-14, -86.1, 2], [0, -86.1, 3], [0, -68, 3],
    [-3.3, -62, 2], [-3.3, -50, 3], [0.1, -42, 3], [0.1, -30]], RUN);
  // Cross between the two drone rows, not through the charger's paused endpoint, then in at the Observation door and
  // along the aisle north of the cradle: clear of where a captain stands to talk to the Shipwright, whom she used to
  // pass at arm's length.
  go([[0.1, -25.8, 2], [6, -25.8, 2], [9, -24, 1.5], [11, -24, 1.5], [11, -30.6, 1.5], [15.5, -30.6, 2], [18, -33]], WALK);
  rest(5, "stretch", NORTH);
  // Recover along the view, round the cradle's east apron and south side, and out by the door she came in at. The
  // Berth Link is the porters': she walked ten metres of their lane there, and through them and their crate most loops.
  go([[25.3, -33, 2], [25.3, -19.8, 2], [11, -19.8, 1.4], [11, -24, 1.4], [9, -24, 1.5], [7.5, -24.9]], WALK);
  // South through the Transfer Passage at a run, down its west side: the porters keep to the door's east and the
  // inside corner, so the two lanes never meet. Then across the Court north of the cutter's entire working row; turn
  // only beyond it, walking into the alcove door.
  go([[6, -25.8, 2], [0.1, -25.8, 2], [0.1, -20.5, 3], [-1.3, -14.5, 3], [-1.3, -11.5, 3], [1.2, -4.5, 3], [1.2, -0.8, 3], [-31, -0.8]], RUN);
  go([[-33, -0.8, 1.8], [-35, 3, 1.8], [-38.5, 3]], WALK);
  rest(5, "breathe", EAST);
  go([[-35, 3, 1.8], [-33, -0.8, 1.8], [-31, -0.8]], WALK);
  // Down through the Court's south end into the Cutting Yard (the Court's south wall is open to it), round its west side
  // and the cutters' tables past the bench, back up the east lane and along the north of the Court; then through
  // Arrivals without a stop and round the Garden, west of the water and tree beds, away from the stationary sprayers
  // at the terrace edges and clear of the west lawn sprayer's walk; and north again through Arrivals, up the Cargo
  // Spine's west lane, out through the Heavy Lift Bay's door and straight down the axis in the bay's open middle.
  go([[-27, -0.8, 3], [-26, 18.5, 3], [-33, 22, 2], [-34, 34, 2], [-21, 34, 2], [-21, 23, 2], [-25, 18.5, 2], [-22, 1, 3],
    [-17, -0.8, 3], [1.2, -0.8, 3],
    [1.2, 20, 3], [-10.3, 20, 4], [-10.3, 34.5, 4], [-1.2, 34.5, 4], [-1.2, 20, 3],
    [1.2, 17, 3], [1.2, -4.5, 3], [-1.3, -11.5, 3], [-1.3, -14.5, 3], [0.1, -20.5, 3], [0.1, -42, 3],
    [-3.3, -50, 3], [-3.3, -62, 2], [0, -68, 2], [0, -98.5]], RUN);
  // She comes to a stop where the loop began: its opening rest is this one's.
  last().pace = 0;

  const keys = sprinter.keys;
  const distance = (a: Key, b: Key) => Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]);
  // A bend is taken at the pace its radius allows, a tight doorway turn near a walk and the broad Garden bends at the
  // full run, and a dogleg (a few degrees of lane change) is not slowed for at all. Braking to a walk for every one,
  // and taking seconds to get back up, kept her at a half-run her gait is not made for: she ran for two seconds of a
  // loop.
  const CORNER = 12.5, DOGLEG = 0.35;
  const turns = keys.map((b, i) => {
    const a = keys[i - 1], c = keys[i + 1];
    if (!a || !c || distance(a, b) < 1e-6 || distance(b, c) < 1e-6) return 0;
    return Math.atan2(
      (b.at[0] - a.at[0]) * (c.at[1] - b.at[1]) - (b.at[1] - a.at[1]) * (c.at[0] - b.at[0]),
      (b.at[0] - a.at[0]) * (c.at[0] - b.at[0]) + (b.at[1] - a.at[1]) * (c.at[1] - b.at[1]),
    );
  });
  for (let from = 1; from < keys.length - 1; from++) {
    if (Math.abs(turns[from]!) <= 1e-4) continue;
    let to = from, swept = 0;
    while (Math.abs(turns[to]!) > 1e-4 && Math.sign(turns[to]!) === Math.sign(turns[from]!)) swept += Math.abs(turns[to++]!);
    if (swept >= DOGLEG) for (let i = from; i < to; i++) {
      const radius = Math.min(distance(keys[i - 1]!, keys[i]!), distance(keys[i]!, keys[i + 1]!)) / (2 * Math.sin(Math.abs(turns[i]!) / 2));
      keys[i]!.pace = Math.min(keys[i]!.pace!, Math.max(WALK, Math.min(RUN, Math.sqrt(CORNER * radius))));
    }
    from = to - 1;
  }
  // A two-way acceleration envelope anticipates slower corners and rests; no instantaneous run/walk switches.
  const acceleration = 2.6;
  for (let i = 1; i < keys.length; i++)
    keys[i]!.pace = Math.min(keys[i]!.pace!, Math.sqrt(keys[i - 1]!.pace! ** 2 + 2 * acceleration * distance(keys[i - 1]!, keys[i]!)));
  for (let i = keys.length - 2; i >= 0; i--)
    keys[i]!.pace = Math.min(keys[i]!.pace!, Math.sqrt(keys[i + 1]!.pace! ** 2 + 2 * acceleration * distance(keys[i]!, keys[i + 1]!)));
  let time = 0, previousTime = keys[0]!.t;
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1]!, b = keys[i]!, length = distance(a, b), authoredTime = b.t;
    time += length > 1e-6 ? 2 * length / (a.pace! + b.pace!) : authoredTime - previousTime;
    previousTime = authoredTime;
    b.t = time;
  }
  const period = sprinter.time;
  return {
    id: "hub", period,
    members: [{
      id: "sprinter", track: { path: keys },
      acts: rests.map(({ from, to, act }) => [from.t + 0.3, to.t - 0.3, act]),
    }],
    props: [],
    view: { eye: [7.5, 4.5, 20], target: [1.2, 0.8, 12] },
  };
}

/**
 * 6. Recovery Deck, the west charging bay: Number Nine, the station's first garden robot, too old for a radio to have
 * turned it (the NIGHT_GARDENER adventure), keeps Juno's seedlings in old parts crates beside the bay. It sleeps on the
 * bay's apron, wakes and rolls to the east crate and digs, then the west crate, then turns about to the one standing out
 * on the deck by its lantern, and back to sleep. It never leaves its garden: the soil trail tells the way it came.
 */
function nine(): Story {
  const SLOW = 0.45, dock: Vec2 = [-7.2, -21.25];
  const east: Vec2 = [-9.2, -21.3], west: Vec2 = [-10.35, -21.35], front: Vec2 = [-10.3, -21.95];
  const path = new Path(dock, NORTH).hold(14, { face: NORTH }).go([east], SLOW);
  const atEast = path.time + PACE.turn;
  path.hold(atEast + 12, { face: SOUTH }).go([west], SLOW);
  const atWest = path.time + PACE.turn;
  path.hold(atWest + 10, { face: SOUTH }).go([front], SLOW);
  const atFront = path.time + PACE.turn * 2;
  path.hold(atFront + 9, { face: NORTH }).go([[-8.6, -21.8], [-7.6, -21.6], dock], SLOW);
  const period = path.time + 2 + PACE.turn;
  path.hold(period, { face: NORTH });
  return {
    id: "nine", period, members: [],
    props: [{
      id: "nine", kind: "gardener", track: { path: path.keys },
      acts: [[0, 13, "breathe"], [atEast, atEast + 12, "tend"], [atWest, atWest + 10, "tend"], [atFront, atFront + 9, "tend"], [period - 1.2, period, "breathe"]],
    }],
    view: { eye: [-6.2, 2.2, -24.6], target: [-9.4, 0.3, -21.4] },
  };
}

export const RUNNER_STORY = hub();
export const STORIES: readonly Story[] = [arrivals(), recovery(), garden(), observation(), RUNNER_STORY, nine()];

// Ellis Yard: one of the yard's stray maintenance drones on its round, in sight for good. It eyes the engine mount in
// Mara's welding jig, noses at the nicked bolts on the parts tray, rolls along the workshop's north walk and out
// through the Berth doorway to watch the hull on the slip, comes back to peer up at Mara's bench, and returns to the jig.
const JIG: Vec2 = [11.9, -20.5];
const yardDrone = new Path(JIG, WEST).hold(6)
  .go([[12.4, -21]], 1.05);
yardDrone.hold(yardDrone.time + 13, { face: NORTH })
  .go([[12.2, -18], [14.5, -17.4], [18, -17.2], [21.5, -16.6], [24.6, -16.2], [27.5, -16.4], [28, -13.6]], 1.05);
yardDrone.hold(yardDrone.time + 7, { face: SOUTH })
  .go([[26.5, -15.8], [24.6, -16.2], [21.5, -16.6], [18, -17.2], [15.4, -17.5]], 1.05);
yardDrone.hold(yardDrone.time + 4, { face: NORTH })
  .go([[13.2, -17.6], [11.9, -19], JIG], 1.05);
yardDrone.hold(yardDrone.time + 3, { face: WEST });
/** The yard drone's round and its schedule, keyed to the server clock like the station's crew; the machine that rolls it is Ellis Yard's `roamer`. */
export const YARD_DRONE = { track: { path: yardDrone.keys } as Track, period: yardDrone.time };
