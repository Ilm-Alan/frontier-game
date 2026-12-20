// Client-side movement validated on the server: each motion sample is checked against
// a token-bucket speed budget, the frame's collision, and the jump arc, in any frame that walks (a zone, a ship cabin).
import type { Vec3 } from "../../shared/protocol/envelope";
import type { Motion, MotionAck } from "../../shared/protocol/entities";
import { JUMP_SPEED, SLIDE_DESCENT, SLIDE_SPEED, STEP_HEIGHT, WALK_SPEED, headBumped, type MoveInput } from "../../shared/ground";
import type { CommandMeta } from "./api";

/** A walkable frame's collision: what the client's own step runs against (zone geometry, a cabin's floor and walls). */
interface GroundCollision {
  /** Whether a body can move straight from `from` to `to` without passing through anything. */
  clearSweep(from: Vec3, to: Vec3): boolean;
  /** The height of the floor under a point (feet rest there when grounded). */
  groundHeight(at: Vec3): number;
  /**
 * The underside of what is over a body at `at`, Infinity in the open: a jump whose
 * head meets it falls from there, under the same rules in every walking frame.
 */
  ceilingHeight(at: Vec3): number;
  /** Gravity in the frame, m/s²: a jump rises against it and comes down under it alike. */
  readonly gravity: number;
  /** Whether a body touching the ground at `at` is on open ground too steep to stand on (it slides there). */
  steep(at: Vec3): boolean;
  /** Whether a straight walk or slide from `from` to `to` keeps to open ground the whole way, climbing none too steep to stand on. */
  follows(from: Vec3, to: Vec3): boolean;
  /** Whether the floor under `at` is open ground rather than a deck: ground that rises to meet a body still climbing its arc. */
  open(at: Vec3): boolean;
}
/**
 * A walkable frame's collision as its shard holds it: movement's, and the safety net's (ShardBase `free`) for a body
 * caught in it however that came about (a spot saved before the solids changed, a bug to come).
 */
export interface FrameCollision extends GroundCollision {
  /** Whether a body at `at` is caught: inside a solid, or off every floor. */
  stuck(at: Vec3): boolean;
  /** The nearest point to `at` where a body stands free on a floor, or null where none has room. */
  freeSpot(at: Vec3): Vec3 | null;
  /** One step of a body's own movement, as its client steps it: the shard finishes a silent body's jump or fall with it. */
  stepMovement(state: Motion, input: MoveInput, dt: number): Motion;
}
export interface MovementGuard {
  lastBudgetAt: number;
  budget: number;
  takeoffAt: number | null;
  takeoffY: number;
  launchSpeed: number;
  hold: SpeedHold;
}
/**
 * Slack on a walker's speed for the client and shard each working it out (a stride or a status read a moment apart), and
 * the seconds of travel the token bucket holds: one queued 100 ms sample plus a 250 ms catch-up frame after a render stall.
 * Momentum the shard already accepted (a jump's committed speed) carries no slack, so slack never compounds.
 * `heave` is the most rise and fall (m) one sample's path may hold, several times the longest fall a sample covers.
 */
export const MOVE_LIMIT = { tolerance: 1.05, burstSeconds: 0.35, heave: 60 } as const;
/** How far back (ms) a sample's reported send time is believed: past this a client's clock is taken as wrong. */
export const SENT_AGE_MS = 250;
export function newGuard(now: number): MovementGuard {
  return { lastBudgetAt: now, budget: 0.2, takeoffAt: null, takeoffY: 0, launchSpeed: JUMP_SPEED, hold: newHold(now) };
}

/** A client's top speed as the shard reckons it at its latest sample (`speedAt`, ms), and the faster one a drop replaced (speedLimit). */
export interface SpeedHold {
  speed: number;
  speedAt: number;
  held: number;
  /** When the drop is dated (ms). */
  heldAt: number;
}
export function newHold(now: number): SpeedHold {
  return { speed: 0, speedAt: now, held: 0, heldAt: -Infinity };
}
/**
 * The top speed a client's sample is held to, given the shard's `speed` now: the faster speed a drop replaced while the
 * sample was sent (`meta.sentAt`) before the client could have heard of that drop (`meta.latency`, one way). A slow, a
 * buff running out, a fight's start or a refit then never pulls back the movement already on its way. A drop is dated at
 * most one sample (`cadenceMs`, how often a moving client reports) after the faster speed was last seen, so a client that
 * sat quiet earns no grace from it.
 */
export function speedLimit(hold: SpeedHold, speed: number, now: number, meta: CommandMeta, cadenceMs: number): number {
  if (speed < hold.speed) {
    // A second drop while the first may still be honoured keeps the faster of the two.
    hold.held = hold.heldAt > now - SENT_AGE_MS - meta.latency ? Math.max(hold.held, hold.speed) : hold.speed;
    hold.heldAt = Math.min(now, hold.speedAt + cadenceMs);
  }
  hold.speed = speed;
  hold.speedAt = now;
  const sent = Math.max(now - SENT_AGE_MS, Math.min(now, meta.sentAt));
  return hold.heldAt > sent - meta.latency ? Math.max(speed, hold.held) : speed;
}

/** How far round a point its ground's steepness is read, metres east and south: past the wire's rounding of a position. */
const NEAR = [[0, 0], [1e-5, 0], [-1e-5, 0], [0, 1e-5], [0, -1e-5]] as const;
/**
 * How far over its arc's height open ground may meet a body, metres: a hillside rises under it through one step of the
 * client's movement (the steepest ground that holds a walker, at a run), and the body lands that much up it.
 */
const MEET = 0.1;
/**
 * How far a slide's last step may carry a body up onto ground that holds it, metres: at the foot of a face the ground
 * that holds rises a little from the crease, and one step of the slide runs onto it. Never onto another face.
 */
const RUN_OUT = 0.06;
/**
 * Why a move from `previous` to `next` (through `path`) is refused at `now`, or undefined when it holds. `limit` is the
 * walker's speed (speedLimit), before MOVE_LIMIT's slack.
 */
export function validateMove(ground: GroundCollision, previous: Motion, next: Motion, guard: MovementGuard, now: number,
  path: Vec3[] = [], limit: number): MotionAck["reason"] | undefined {
  const groundSpeed = limit * MOVE_LIMIT.tolerance, gravity = ground.gravity;
  let speed = groundSpeed;
  const arc = new Arc(gravity);
  const previousIntent = previous.airborneVelocity;
  // Steepness changes at a line and the wire rounds a position (six decimals), so a point that close to one is read
  // both ways, each to the mover's good: `faces` is how much of the ground just round `at` is too steep to stand on
  // (none, some, all). A body touching ground that may be steep may be sliding: in the air's state, down the hill at
  // the hill's pace. Only ground steep all round refuses a stand, and holds a slide to going down.
  const faces = (at: Vec3): 0 | 1 | 2 => {
    let steep = 0;
    for (const [dx, dz] of NEAR) if (ground.steep([at[0] + dx, at[1], at[2] + dz])) steep++;
    return steep === 0 ? 0 : steep === NEAR.length ? 2 : 1;
  };
  const touches = (at: Vec3): boolean => Math.abs(at[1] - ground.groundHeight(at)) < 0.001;
  const slides = (at: Vec3): boolean => touches(at) && faces(at) > 0;
  const slidFrom = previous.locomotion === "AIRBORNE" && guard.takeoffAt === null && slides(previous.position);
  const slid = slidFrom || slides(next.position) || path.some(slides);
  if (slid) speed = Math.max(speed, SLIDE_SPEED * MOVE_LIMIT.tolerance);
  // A collision or an expired speed effect cannot erase accepted momentum. Never derive the budget from the
  // submitted intent: it must first pass the current cap and the same-arc commitment checks below.
  if (previous.locomotion === "AIRBORNE")
    speed = Math.max(speed, previousIntent ? Math.hypot(...previousIntent) : Math.hypot(previous.velocity[0], previous.velocity[2]));
  guard.budget = Math.min(speed * MOVE_LIMIT.burstSeconds, guard.budget + Math.max(0, now - guard.lastBudgetAt) / 1000 * speed);
  guard.lastBudgetAt = now;
  const distance = Math.hypot(next.position[0] - previous.position[0], next.position[2] - previous.position[2]);
  if (distance > guard.budget + 0.001 || Math.hypot(next.velocity[0], next.velocity[2]) > speed + 0.01) return "SPEED";
  // The whole walk is priced before any of it is swept: a path too long for the budget, or with more rise and fall than
  // any sample holds, costs the shard no sweep.
  const points = [...path, next.position];
  let travelled = 0, heave = 0, point = previous.position;
  for (const target of points) {
    travelled += Math.hypot(target[0] - point[0], target[2] - point[2]);
    heave += Math.abs(target[1] - point[1]);
    point = target;
  }
  if (travelled > guard.budget + 0.001) return "SPEED";
  if (heave > MOVE_LIMIT.heave) return "AIR_STATE";
  point = previous.position;
  let takeoffY = guard.takeoffAt === null ? previous.position[1] : guard.takeoffY;
  const jumpSpeed = JUMP_SPEED, rise = jumpSpeed ** 2 / (2 * gravity) + 0.02;
  let maxY = takeoffY + rise;
  let firstGround: Vec3 | undefined;
  let lastGround: Vec3 | undefined;
  // A head bump (shared/world.ts headBumped) cuts a rise short: the first since the latest support, and the one before
  // the first support (the arc a landing in this sample ends).
  let bump: Vec3 | undefined;
  let landingBump: Vec3 | undefined;
  // Supported rises are steps, or a walk up open ground that holds a walker. Only a jump's arc lifts the feet higher,
  // and a packet that starts on the ground cannot hold a whole arc, so its footing may only step up from the start;
  // after a landing (checked by canLand below), further rises are steps too, never another unchecked jump hidden in
  // the same packet or a walk up a crate's side. A hop the head cuts short can fit in one, though: off the support,
  // against a ceiling within a jump's reach, and down onto footing no higher than the bump.
  // A slide is footing that only goes down: nothing that touches the ground after it, until a body stands, is higher.
  let support = guard.takeoffAt === null ? previous.position : undefined;
  let sliding = slidFrom && faces(previous.position) === 2, maySlide = slidFrom, faced = slidFrom;
  const met = (at: Vec3): number => (touches(at) && ground.open(at) ? MEET : 0);
  // A body in the air can be sampled within a hair of ground that holds a walker (an arc comes back to the height it
  // left at that very instant; a leap up a hillside skims it): still on its arc there, not a landing and a fresh
  // takeoff. The path's last point is that same sample.
  const skimming = next.locomotion === "AIRBORNE" && touches(next.position) && faces(next.position) === 0;
  const last = (at: Vec3): boolean => at[0] === next.position[0] && at[1] === next.position[1] && at[2] === next.position[2];
  for (const target of points) {
    if (target[1] < ground.groundHeight(target) - 0.001 || target[1] > maxY + met(target)) return "AIR_STATE";
    if (!ground.clearSweep(point, target)) return "COLLISION";
    if (touches(target) && !(skimming && last(target))) {
      const steep = faces(target);
      if (support !== undefined && sliding) {
        if (target[1] > support[1] + (steep === 0 ? RUN_OUT : 1e-6)) return "AIR_STATE";
      } else if (support !== undefined && steep === 0) {
        const hop = bump !== undefined && bump[1] - support[1] <= rise && target[1] <= bump[1] + 1e-6;
        if (target[1] - support[1] > STEP_HEIGHT + 1e-6 && !hop && !ground.follows(support, target)) return "AIR_STATE";
      }
      support = target;
      sliding = steep === 2;
      maySlide = steep > 0;
      faced ||= steep > 0;
      if (!firstGround) landingBump = bump;
      bump = undefined;
      firstGround ??= target;
      lastGround = target;
      maxY = Math.max(maxY, target[1] + rise);
    } else if (!bump && headBumped(target, ground.ceilingHeight(target))) bump = target;
    point = target;
  }
  const intent = next.airborneVelocity;
  const sameArc = previous.locomotion === "AIRBORNE" && !lastGround;
  if (intent) {
    if (next.locomotion !== "AIRBORNE") return "AIR_STATE";
    const committedX = previousIntent?.[0] ?? previous.velocity[0];
    const committedZ = previousIntent?.[1] ?? previous.velocity[2];
    if (sameArc && (committedX !== 0 || committedZ !== 0)) {
      // Wire precision is six decimals; neither a collision nor a changed buff permits steering or braking.
      if (Math.abs(intent[0] - committedX) > 0.000002 || Math.abs(intent[1] - committedZ) > 0.000002) return "AIR_STATE";
    } else if (Math.hypot(...intent) > (sameArc ? Math.min(WALK_SPEED * MOVE_LIMIT.tolerance, groundSpeed) : slid ? speed : groundSpeed) + 0.000002) return "SPEED";
  } else if (sameArc && previousIntent) return "AIR_STATE";
  const [y, vy] = [next.position[1], next.velocity[1]];
  // Feet never below the floor under them (a cabin's floor can sit below the frame's origin); a fall is no faster than
  // one from the arc's top to that floor, a slide's descent no faster than the steepest face gives.
  const floor = ground.groundHeight(next.position);
  const resting = next.locomotion === "AIRBORNE" && slides(next.position);
  if (y < floor - 0.001 || y > maxY + met(next.position) || vy > jumpSpeed + 0.15) return "AIR_STATE";
  // A fall is no faster than one from the arc's top to that floor; one that left a slide began with the slide's descent.
  // A body touching a face slides no faster than the steepest gives, or is that fall passing a hair off it.
  const fell = Math.sqrt(2 * gravity * Math.max(0, maxY - floor) + (slid || guard.launchSpeed < 0 ? SLIDE_DESCENT ** 2 : 0));
  if (resting ? vy > 0 || vy < -Math.max(SLIDE_DESCENT, fell) - 0.15 : vy < -fell - 0.15) return "AIR_STATE";
  let takeoff = guard.takeoffAt;
  let launchSpeed = guard.launchSpeed;
  // A bump ends the arc's rise where the arc meets its height, and the body falls from rest there. Only a rise is cut
  // short: on a fall (a bumped arc's included) a head against a ceiling is just a point of that fall.
  const cutRise = (at: Vec3): void => {
    if (takeoff === null || launchSpeed <= 0) return;
    takeoff += arc.meet(launchSpeed, at[1] - takeoffY) * 1000;
    takeoffY = at[1];
    launchSpeed = 0;
  };
  if (landingBump) cutRise(landingBump);
  // Landing and walking off an edge can both occur between two wire samples. A supported waypoint records that
  // transition without inventing airtime. But an arc can pass within a hair of ground that holds a walker and not
  // land (the lip of a bank it rises past): a sample that still lies on the arc in flight keeps that arc.
  const skimmed = takeoff !== null && !faced && !landingBump && !bump
    && Math.abs(arc.height(takeoffY, launchSpeed, vy) - y) <= 0.3 && Math.abs(arc.speed(launchSpeed, (now - takeoff) / 1000) - vy) <= 3;
  if (next.locomotion === "AIRBORNE" && lastGround && !skimmed) {
    if (takeoff !== null && !canLand(arc, takeoff, takeoffY, launchSpeed, firstGround![1], now, ground.open(firstGround!))) return "AIR_STATE";
    takeoff = null;
    takeoffY = lastGround[1];
  }
  if (resting) launchSpeed = 0;
  else if (next.locomotion === "AIRBORNE") {
    if (takeoff === null && maySlide) {
      // Off the lip of a slide the fall starts with the slide's own descent: the drop and the speed now give both
      // how fast that was and how long ago.
      const left = -Math.sqrt(Math.max(0, vy * vy - 2 * gravity * (takeoffY - y))), age = (left - vy) / gravity;
      if (vy <= 0 && left >= -SLIDE_DESCENT - 0.15 && age >= -0.01 && age <= 0.25) {
        launchSpeed = left;
        takeoff = now - age * 1000;
      } else if (sliding) return "AIR_STATE";
    }
    if (takeoff === null) {
      // Walking off the platform starts a fall; jumping starts with lift. A jump bumped already has fallen -vy / g
      // since the bump, after rising to it.
      launchSpeed = y > takeoffY || vy > 0 || bump ? jumpSpeed : 0;
      const age = bump
        ? -vy / gravity + arc.meet(jumpSpeed, bump[1] - takeoffY)
        : arc.phase(launchSpeed, vy);
      if (age < -0.01 || age > 0.25 || (previous.locomotion !== "GROUNDED" && !lastGround)) return "AIR_STATE";
      takeoff = now - age * 1000;
    }
    if (bump) cutRise(bump);
    const age = (now - takeoff) / 1000;
    // Velocity identifies the sample's phase on the arc; arrival time only bounds how far that phase may drift.
    // Using receipt time for height turns ordinary packet-delay variation into a false falling-jump correction.
    const expectedY = arc.height(takeoffY, launchSpeed, vy);
    const flightTime = arc.landing(takeoffY, launchSpeed, floor);
    if (age > flightTime + 0.2 || Math.abs(expectedY - y) > 0.3 || Math.abs(arc.speed(launchSpeed, age) - vy) > 3)
      return "AIR_STATE";
  } else {
    // Nobody stands on ground too steep to: there a body slides, in the air's state.
    if (Math.abs(y - ground.groundHeight(next.position)) > 0.001 || vy !== 0 || faces(next.position) === 2) return "AIR_STATE";
    // A landing may be followed by steps in the same sample. Its first support, not the final height, must be
    // reachable by the preceding ballistic arc.
    if (takeoff !== null && !canLand(arc, takeoff, takeoffY, launchSpeed, firstGround?.[1] ?? y, now, ground.open(firstGround ?? next.position))) return "AIR_STATE";
    takeoff = null;
  }
  guard.takeoffAt = takeoff;
  guard.takeoffY = takeoffY;
  guard.launchSpeed = launchSpeed;
  guard.budget = Math.max(0, guard.budget - travelled);
}

/**
 * An arc's arithmetic under gravity `g`: one that leaves height h0 at upward speed v0 (0 or below for a fall, or a
 * slide's descent) rises to its top and comes down as fast as it rose.
 */
class Arc {
  constructor(readonly g: number) {}
  /** The arc's highest point. */
  top(h0: number, v0: number): number {
    return v0 > 0 ? h0 + (v0 * v0) / (2 * this.g) : h0;
  }
  /** Seconds along the arc at which the vertical speed is `vy`. */
  phase(v0: number, vy: number): number {
    return (v0 - vy) / this.g;
  }
  /** The height at the point of the arc where the vertical speed is `vy`. */
  height(h0: number, v0: number, vy: number): number {
    return h0 + (v0 * v0 - vy * vy) / (2 * this.g);
  }
  /** The vertical speed `age` seconds along the arc. */
  speed(v0: number, age: number): number {
    return v0 - this.g * age;
  }
  /** Seconds until the arc comes down to `floor`. */
  landing(h0: number, v0: number, floor: number): number {
    if (v0 > 0) return v0 / this.g + Math.sqrt((2 * Math.max(0, this.top(h0, v0) - floor)) / this.g);
    return (v0 + Math.sqrt(v0 * v0 + 2 * this.g * Math.max(0, h0 - floor))) / this.g;
  }
  /** Seconds until a rise from speed `v0` climbs `height` (the whole rise when it never gets that high). */
  meet(v0: number, height: number): number {
    return (v0 - Math.sqrt(Math.max(0, v0 * v0 - 2 * this.g * height))) / this.g;
  }
}

/**
 * Whether an arc that left `height` at `speed` upward can have come down to `floor` by `now`. A deck is landed on from
 * above, on the arc's way down; `rising` ground (open ground, a hillside) can meet the body on its way up too, and
 * as much as MEET over the arc.
 */
function canLand(arc: Arc, takeoff: number, height: number, speed: number, floor: number, now: number, rising: boolean): boolean {
  const age = (now - takeoff) / 1000;
  if (rising) {
    // Ground at or below the start is met at once; higher ground on the way up, if the arc reaches it.
    const target = floor - MEET;
    if (target <= height) return true;
    return target <= arc.top(height, speed) && age >= arc.meet(speed, target - height) - 0.15;
  }
  const reaches = speed > 0 ? arc.top(height, speed) >= floor : speed * speed + 2 * arc.g * (height - floor) >= 0;
  return reaches && age >= arc.landing(height, speed, floor) - 0.15;
}
