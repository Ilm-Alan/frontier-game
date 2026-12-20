// A cabin's pet (the pet you walk up to and pat), an entity of kind "PET" in the cabin's frame, there
// while anyone is aboard. It idles, sits and strolls about the room it is in (shared/space.ts cabinRoamPoints, in a clear
// straight line, never through a wall or a sofa), and lies down now and then, in its bed when the cabin has one. Whoever
// comes aboard, or walks up to it a while after it last sat for them, gets it trotting over to sit in front of them; it
// calls on whoever shares its room of its own accord every so often; a pat (`pet_pet`) gets a happy wiggle, then it sits
// for more. Left alone long enough it goes home (its bed, when the cabin has one), curls up and sleeps a while, then
// wakes on its own. Going to someone or home it finds its way round the furniture and through the doors (shared/space.ts
// cabinPath), and moves as a body does: it turns at a pace (standing to turn before it sets off), speeds up and eases
// to a stop, and rounds the corners of its way, so the client's gait always has a speed and a turn to stand on. With
// other pets aboard each keeps its own room: it rests and sits apart from the others, steers round them (and whoever
// stands aboard), waits its turn at a doorway another is walking through, and gives up a walk it is held up on too long.
// Each species keeps those states its own way (TEMPERAMENTS): the dog comes to everyone, every time; the cat comes only
// when she feels like it (otherwise she lets the caller be for a while), idles longer, loafs often, sleeps sooner and is
// harder to wake. Its state rides on the entity (`pet`); the client animates it from that and its motion (client/view/pet.ts).
import type { CabinDoor, CabinLayout, DecorItem, PetSpecies } from "../../shared/content";
import type { Vec3 } from "../../shared/flight";
import { yawQuat, type Entity } from "../../shared/protocol/entities";
import type { PetState } from "../../shared/protocol/space";
import { cabinWalkable, inRoom } from "../../shared/cabin-walk";
import { cabinClearLine, cabinPath, cabinRoamPoints, petInReach } from "../../shared/space";

export const PET = {
  /** Someone this near (m) it has not sat for in `again` seconds is worth coming over for. */
  notice: 2.5,
  again: 20,
  /** Seconds: the happy wiggle (or the head-bumps) of a pat. */
  petted: 2.4,
  /** It keeps this far from the walls and the furniture (m). */
  margin: 0.2,
  /** It tries this many of the deck's roam points for one in a clear line before resting instead. */
  picks: 6,
  /** A wander goes no further than this (m): a stroll round the room it is in, not a march across the house. */
  stroll: 3,
  /** Whoever shares its room within this (m) is company: it stays up for them, and may call on them. */
  watch: 6,
  /** A wander's goal keeps this far from whoever is about (m). */
  clear: 0.9,
  /** A corner of its way is cut once it is this near (m) and the way on is clear, so it goes round furniture on a curve. */
  round: 0.35,
  /** Off its heading by less than `full` (rad) it goes at its pace, by `none` or more it stands and turns first. */
  full: 0.25,
  none: 0.9,
  /** Within this (m) of its goal it has arrived. */
  arrive: 0.06,
  /** The most it may be stopped by a wall or a piece of furniture on one way before it gives up the walk, and over how long (s). */
  blocks: 4,
  blockedFor: 3,
  /** Pets keep this far apart, centre to centre (m): a body's length, so noses and tails never meet. */
  room: 0.6,
  /** It keeps this far from someone standing (m), save from the one it sits in front of. */
  person: 0.5,
  /** Going by another body it aims to clear it by this much more (m), looking this far ahead (m), trying headings this far apart (rad). */
  pass: 0.15,
  look: 1.5,
  swerve: 0.15,
  /** A resting place it picks keeps this far from where another pet rests or is going (m). */
  apart: 0.9,
  /** Held up by another body this long (s) it looks for a way round them; this long, it gives up the walk. */
  reroute: 1.2,
  patience: 3,
  /** A doorway takes one walking pet at a time: this far either side of its wall (m) and a body's width beyond its jambs. */
  doorway: 1.2,
  /** Held up by someone the far side of a doorway, it waits at least this far inside the room it is in (m). */
  threshold: 0.1,
} as const;

/** A species' way with the states. */
interface Temperament {
  /** The chance it comes to someone calling (new aboard, or walking up after `again` s); else it lets them be for `again` s. */
  comes: number;
  /** Paces (m/s): a wander, a trot over. */
  wander: number;
  trot: number;
  /** How fast it turns (rad/s), speeds up and brakes (m/s²). */
  turn: number;
  accel: number;
  brake: number;
  /** It sits this far in front of whoever it came to (m), for this long (s). */
  sitAt: number;
  sit: number;
  /** Seconds idling between wanders (least, most). */
  idle: readonly [number, number];
  /** The chances, an idle over, that it lies down (loafs) or sits where it is instead of wandering; for how long (least, most s). */
  loaf: number;
  loafFor: readonly [number, number];
  sitIdle: number;
  sitFor: readonly [number, number];
  /** The chance a lie-down is at home (its bed) rather than where it is, when home is near. */
  homing: number;
  /** Seconds alone before it goes home to sleep, how long it sleeps undisturbed (least, most), and the near (m) that wakes it. */
  sleepAfter: number;
  nap: readonly [number, number];
  wake: number;
  /** Seconds between the calls it makes of its own accord on whoever shares its room (least, most). */
  visit: readonly [number, number];
}
export const TEMPERAMENTS: Readonly<Record<PetSpecies, Temperament>> = {
  DOG: {
    comes: 1, wander: 0.9, trot: 2.4, turn: 5, accel: 3.5, brake: 3, sitAt: 0.65, sit: 7, idle: [3, 7], loaf: 0.2, loafFor: [15, 40], sitIdle: 0.25, sitFor: [6, 12],
    homing: 0.6, sleepAfter: 45, nap: [90, 180], wake: 2, visit: [35, 80],
  },
  CAT: {
    comes: 0.5, wander: 0.6, trot: 1.6, turn: 4, accel: 2.5, brake: 2.2, sitAt: 0.3, sit: 9, idle: [5, 10], loaf: 0.5, loafFor: [15, 40], sitIdle: 0.2, sitFor: [8, 16],
    homing: 0.5, sleepAfter: 20, nap: [120, 240], wake: 1.1, visit: [60, 140],
  },
};

/** Distance on the floor. */
const flat = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Someone aboard, where they stand. */
export interface Walker { id: string; position: Vec3 }
/** Something it keeps its distance from: another pet or someone standing, how far (m, centre to centre), whether it is standing still, and its velocity. */
interface Body { id: string; at: readonly number[]; room: number; still: boolean; velocity: readonly number[] }

export class Pet {
  readonly entity: Entity;
  readonly temperament: Temperament;
  private goal: Vec3 | null = null;
  /** The corners on the way to `goal` round the furniture (cabinPath), the next first; empty for a straight line. */
  private corners: Vec3[] = [];
  /** The goal the corners were found for. */
  private routed: Vec3 | null = null;
  /** What it does on arriving at the goal: sleeps or lies down there (home), else rests. */
  private arrival: "SLEEP" | "LOAF" | null = null;
  private until: number;
  /** Where it faces, where it is turning to, and its pace over the floor now. */
  private yaw: number;
  private aim: number;
  private speed = 0;
  /** When someone last shared its room, and when it next calls on them. */
  private company: number;
  private visitAt: number;
  /** Who it last sat for or was petted by, and when. */
  private readonly seen = new Map<string, number>();
  /** Whom it last chose not to come to, and when (a cat's way). */
  private readonly ignored = new Map<string, number>();
  /** Times a wall or a piece of furniture stopped it on this walk, and when last. */
  private blocked = 0;
  private blockedAt = 0;
  private clock: number;
  /** Where home stands on the deck. */
  private readonly bed: Vec3;
  /** The cabin's pets (itself among them) and whoever is aboard, this tick. */
  private pack: readonly Pet[] = [];
  private walkers: readonly Walker[] = [];
  /**
   * Seconds it has gone on its walk without getting nearer the goal (held up by another body), the next of them it looks
   * for a way round, and the nearest it has got to the goal (as the goal stood then).
   */
  private held = 0;
  private rerouteAt: number = PET.reroute;
  private progress: { left: number; goal: Vec3 } | null = null;
  /** The hand it last swerved to round a body in its way (the sign of the turn off its line). */
  private hand: 1 | -1 = -1;
  /** The place round whoever it is going to that it picked to sit (its bearing from them and how far), while it stays clear. */
  private seat: { angle: number; reach: number } | null = null;

  /** `cabin`: the home it roams (its hull's rooms). */
  constructor(id: string, item: DecorItem, home: Vec3, homeYaw: number, now: number, private readonly next: () => number, private readonly cabin: CabinLayout) {
    this.temperament = TEMPERAMENTS[item.pet!.species];
    this.yaw = this.aim = homeYaw;
    this.company = now;
    this.clock = now;
    this.bed = this.onDeck(home[0], home[2]);
    this.until = now + 1500;
    this.visitAt = now + this.span(this.temperament.visit) * 1000;
    this.entity = {
      id, kind: "PET", name: item.pet!.name, asOf: now,
      motion: { position: [...this.bed], velocity: [0, 0, 0], orientation: yawQuat(homeYaw), acceleration: [0, 0, 0], angularVelocity: [0, 0, 0], locomotion: "GROUNDED" },
      pet: { species: item.pet!.species, itemId: item.id, name: item.pet!.name, state: "IDLE", since: now, focus: null },
    };
  }

  get state(): PetState { return this.entity.pet!.state; }
  /** Where it is going, else where it is: the place it holds, which another pet never picks to rest. */
  get claim(): readonly number[] { return this.goal ?? this.entity.motion.position; }

  /** A pat from `playerId` standing at `at`; throws OUT_OF_RANGE beyond reach. */
  pat(playerId: string, at: Vec3, now: number) {
    if (!petInReach(at, this.entity.motion.position)) throw new Error("OUT_OF_RANGE");
    this.halt();
    this.face(at);
    this.become("PETTED", now, playerId, PET.petted);
  }

  /**
 * Dev (`system.pet`, the shot scenarios): straight into `state` now, moved to `at` first when given (SLEEP: at home),
 * `focus` the one it comes to, sits for or is petted by (and counts as already greeted).
 */
  force(state: PetState, now: number, focus: Walker, at?: Vec3) {
    const m = this.entity.motion;
    const to = state === "SLEEP" ? this.bed : at;
    if (to) this.entity.motion = { ...m, position: this.onDeck(to[0], to[2]), velocity: [0, 0, 0] };
    this.halt();
    this.seen.set(focus.id, now);
    this.company = now;
    if (state === "COME") this.come(focus, now);
    else if (state === "SIT" || state === "PETTED") {
      this.face(focus.position);
      this.become(state, now, focus.id, state === "SIT" ? this.temperament.sit : PET.petted);
    } else if (state === "SLEEP") this.nap(now);
    else if (state === "LOAF") this.loaf(now);
    else this.rest(now);
  }

  /**
   * One tick among the cabin's `walkers` and its `pack` of pets (itself among them). Returns whether its public fields
   * (the state) changed; its motion is a new object whenever it moved or turned.
   */
  tick(now: number, dt: number, walkers: readonly Walker[], pack: readonly Pet[]): boolean {
    const p = this.entity.motion.position, before = this.entity.pet!, t = this.temperament, yaw = this.yaw;
    this.clock = now;
    this.walkers = walkers;
    this.pack = pack;
    const sharing = this.sharing(walkers);
    if (sharing) this.company = now;
    for (const id of this.seen.keys()) if (!walkers.some(w => w.id === id)) this.seen.delete(id);
    for (const [id, at] of this.ignored) if (now - at > PET.again * 1000 || !walkers.some(w => w.id === id)) this.ignored.delete(id);
    const focus = walkers.find(w => w.id === before.focus) ?? null;
    // Someone new aboard, or someone walking up to it a while after it last sat for them (and not just let be).
    const caller = walkers.find(w => !this.ignored.has(w.id)
      && (!this.seen.has(w.id) || (flat(w.position, p) <= PET.notice && now - this.seen.get(w.id)! > PET.again * 1000)));
    const lonely = now - this.company > t.sleepAfter * 1000;
    // Someone standing on it, other than whoever it sits for: up it gets and out of their way.
    const crowded = walkers.some(w => w.id !== before.focus && flat(w.position, p) < PET.person - 0.15);
    // Whom it calls on when its time comes: whoever shares its room, else whoever is aboard.
    const visit = now >= this.visitAt ? sharing ?? walkers[0] ?? null : null;
    switch (this.state) {
      case "PETTED":
        if (focus) this.face(focus.position);
        if (now >= this.until) this.become("SIT", now, focus?.id ?? null, t.sit);
        break;
      case "SIT": {
        // Sat for someone, it watches them until they leave; sat of its own accord, it faces the way it was going and sits it out.
        const attended = before.focus !== null;
        if (focus) this.face(focus.position);
        if (!attended && caller) this.call(caller, now);
        else if (!attended && crowded) this.makeWay(now);
        else if (!attended && lonely) this.goHome(now, "SLEEP");
        else if (now >= this.until || (attended && (!focus || flat(focus.position, p) > PET.notice + 1))) this.rest(now);
        break;
      }
      case "COME": {
        if (!focus) { this.rest(now); break; }
        this.headFor(this.sitSpot(focus));
        if (this.walk(t.trot, dt)) {
          this.face(focus.position);
          this.become("SIT", now, focus.id, t.sit);
        }
        break;
      }
      case "SLEEP": {
        const waker = walkers.find(w => flat(w.position, p) <= t.wake && !this.ignored.has(w.id));
        if (waker) this.call(waker, now);
        else if (now >= this.until) {
          // Awake of its own accord: it has had its sleep, and is up for a while before it is sleepy again.
          this.company = now;
          this.rest(now);
        }
        break;
      }
      case "WANDER":
        if (caller) this.call(caller, now);
        else if (this.walk(t.wander, dt)) {
          const arrival = this.arrival;
          if (arrival === "SLEEP") this.nap(now);
          else if (arrival === "LOAF") this.loaf(now);
          else this.rest(now);
        }
        break;
      case "LOAF":
        if (caller) this.call(caller, now);
        else if (crowded) this.makeWay(now);
        else if (lonely) {
          // Drowsy, it drops off where it lies if that is home, else goes there first.
          if (flat(p, this.bed) < 0.15) this.nap(now);
          else this.goHome(now, "SLEEP");
        } else if (now >= this.until) this.rest(now);
        break;
      case "IDLE":
        if (caller) this.call(caller, now);
        else if (crowded) this.makeWay(now);
        else if (visit && flat(visit.position, p) > PET.notice) this.call(visit, now);
        else if (now >= this.until) {
          if (lonely) this.goHome(now, "SLEEP");
          else this.occupy(now);
        }
        break;
    }
    // Standing, it turns toward where it faces (unless a walk it has just given up turned it this tick); walking, `walk` has turned it.
    if (!this.goal) {
      this.speed = 0;
      if (this.yaw === yaw) this.turn(dt, 1);
      const m = this.entity.motion, q = yawQuat(this.yaw);
      if (m.velocity.some(v => v !== 0) || Math.abs(m.orientation[1] - q[1]) + Math.abs(m.orientation[3] - q[3]) > 1e-4)
        this.entity.motion = { ...m, velocity: [0, 0, 0], orientation: q };
    }
    this.entity.asOf = now;
    return this.entity.pet !== before;
  }

  /** Seconds, a random one of `range` (least, most). */
  private span([low, high]: readonly [number, number]): number {
    return low + (high - low) * this.next();
  }
  /** The nearest person in its room within PET.watch, or null. */
  private sharing(walkers: readonly Walker[]): Walker | null {
    const p = this.entity.motion.position;
    let best: Walker | null = null, far: number = PET.watch;
    for (const w of walkers) {
      const d = flat(w.position, p);
      if (d < far && this.cabin.rooms.some(room => inRoom(room, p[0], p[2], 0) && inRoom(room, w.position[0], w.position[2], 0))) { best = w; far = d; }
    }
    return best;
  }

  /** Where it stands for `x`, `z`: there if clear deck inside a room (never in a doorway: shared/cabin-walk.ts cabinWalkable), else the nearest roam point. */
  private onDeck(x: number, z: number): Vec3 {
    const { cabin } = this;
    if (cabinWalkable(cabin, x, z, PET.margin) && cabin.rooms.some(room => inRoom(room, x, z, PET.margin))) return [x, cabin.floor, z];
    let best: readonly [number, number] = [x, z], far = Infinity;
    for (const point of cabinRoamPoints(cabin)) {
      const d = Math.hypot(point[0] - x, point[1] - z);
      if (d < far) { far = d; best = point; }
    }
    return [best[0], cabin.floor, best[1]];
  }
  /**
   * A roam point in the room it is in, within PET.stroll, it can walk to from `p` in a straight line over clear deck
   * and past the other pets standing about, keeping off whoever is about and from where the other pets rest or are
   * going, or null.
   */
  private roamGoal(p: readonly number[]): Vec3 | null {
    const room = this.cabin.rooms.find(candidate => inRoom(candidate, p[0]!, p[2]!, 0));
    const points = cabinRoamPoints(this.cabin).filter(([x, z]) => Math.hypot(x - p[0]!, z - p[2]!) <= PET.stroll && (!room || inRoom(room, x, z, 0))
      && !this.walkers.some(w => Math.hypot(x - w.position[0], z - w.position[2]) < PET.clear)
      && !this.taken(x, z, PET.apart));
    for (let i = 0; i < PET.picks && points.length; i++) {
      const [x, z] = points[Math.floor(this.next() * points.length)]!, steps = Math.ceil(Math.hypot(x - p[0]!, z - p[2]!) / 0.25);
      let clear = true;
      for (let s = 1; s <= steps && clear; s++) {
        const sx = p[0]! + ((x - p[0]!) * s) / steps, sz = p[2]! + ((z - p[2]!) * s) / steps;
        clear = cabinWalkable(this.cabin, sx, sz, PET.margin) && !this.taken(sx, sz, PET.room);
      }
      if (clear) return [x, this.cabin.floor, z];
    }
    return null;
  }
  /** Whether another pet is going to, or stands (resting, or waiting on its way), within `within` m of (x, z). */
  private taken(x: number, z: number, within: number): boolean {
    return this.pack.some(pet => {
      const { position, velocity } = pet.entity.motion;
      return pet !== this && (Math.hypot(x - pet.claim[0]!, z - pet.claim[2]!) < within
        || (velocity[0] === 0 && velocity[2] === 0 && Math.hypot(x - position[0], z - position[2]) < within));
    });
  }
  private become(state: PetState, now: number, focus: string | null, seconds: number) {
    this.entity.pet = { ...this.entity.pet!, state, since: now, focus };
    this.until = now + seconds * 1000;
    if (focus && (state === "SIT" || state === "PETTED")) this.seen.set(focus, now);
  }
  private rest(now: number) {
    this.halt();
    this.become("IDLE", now, null, this.span(this.temperament.idle));
  }
  private loaf(now: number) {
    this.halt();
    this.become("LOAF", now, null, this.span(this.temperament.loafFor));
  }
  private nap(now: number) {
    this.halt();
    this.become("SLEEP", now, null, this.span(this.temperament.nap));
  }
  /** What an idle over leads to: lying down (at home when it is near), sitting where it is, or a stroll; else more idling. */
  private occupy(now: number) {
    const t = this.temperament, p = this.entity.motion.position, roll = this.next();
    if (roll < t.loaf) {
      const away = flat(p, this.bed);
      if (away > 0.5 && away <= 9 && this.next() < t.homing) this.goHome(now, "LOAF");
      else this.loaf(now);
    } else if (roll < t.loaf + t.sitIdle) {
      this.halt();
      this.become("SIT", now, null, this.span(t.sitFor));
    } else {
      const goal = this.roamGoal(p);
      if (goal) {
        this.goal = goal;
        this.become("WANDER", now, null, 0);
      } else this.rest(now);
    }
  }
  /** Someone stands on it: it strolls off somewhere clear, if there is anywhere. */
  private makeWay(now: number) {
    const goal = this.roamGoal(this.entity.motion.position);
    if (!goal) return;
    this.halt();
    this.goal = goal;
    this.become("WANDER", now, null, 0);
  }
  /**
   * Where it sits for `focus`: `sitAt` in front of them on its own side, or the nearest place round them (further out
   * when they are ringed) clear of where the other pets sit or are going; the place it picked, as they move, while that
   * stays clear.
   */
  private sitSpot(focus: Walker): Vec3 {
    const t = this.temperament, p = this.entity.motion.position, f = focus.position, { cabin } = this;
    const place = (angle: number, reach: number): Vec3 | null => {
      const x = f[0] + Math.sin(angle) * reach, z = f[2] + Math.cos(angle) * reach;
      if (!cabinWalkable(cabin, x, z, PET.margin) || !cabin.rooms.some(room => inRoom(room, x, z, PET.margin))) return null;
      if (this.taken(x, z, PET.room + 0.05)) return null;
      return [x, cabin.floor, z];
    };
    // Far off yet, it heads for its own side of them; near, it keeps to the place it picked.
    const kept = this.seat && flat(p, f) < 2 && place(this.seat.angle, this.seat.reach);
    if (kept) return kept;
    const away = Math.atan2(p[0] - f[0], p[2] - f[2]);
    for (const reach of [t.sitAt, t.sitAt + PET.room])
      for (let k = 0; k <= 9; k++)
        for (const hand of k ? [1, -1] : [1]) {
          const angle = away + hand * k * 0.3, spot = place(angle, reach);
          if (!spot) continue;
          this.seat = { angle, reach };
          return spot;
        }
    this.seat = null;
    return this.onDeck(f[0] + Math.sin(away) * t.sitAt, f[2] + Math.cos(away) * t.sitAt);
  }
  /** Off home, to sleep or lie down there. */
  private goHome(now: number, arrival: "SLEEP" | "LOAF") {
    this.headFor(this.bed);
    this.arrival = arrival;
    this.become("WANDER", now, null, 0);
  }
  /** Someone calls (or wakes) it: it comes, or (as its temperament has it) lets them be a while and stays as it is. */
  private call(to: Walker, now: number) {
    if (this.temperament.comes >= 1 || this.next() < this.temperament.comes) this.come(to, now);
    else {
      this.ignored.set(to.id, now);
      this.visitAt = now + this.span(this.temperament.visit) * 1000;
    }
  }
  private come(to: Walker, now: number) {
    this.seen.set(to.id, now);
    this.arrival = null;
    this.visitAt = now + this.span(this.temperament.visit) * 1000;
    this.become("COME", now, to.id, 0);
  }
  private halt() {
    this.goal = null;
    this.corners = [];
    this.routed = null;
    this.arrival = null;
    this.blocked = 0;
    this.held = 0;
    this.rerouteAt = PET.reroute;
    this.progress = null;
    this.seat = null;
  }
  /**
 * Heads for `to`: straight there when the line is clear, else by the corners of a way round (found again only once the
 * goal has moved on half a metre from the one they were found for, as a caller walks).
 */
  private headFor(to: Vec3) {
    this.goal = to;
    if (this.routed && flat(this.routed, to) < 0.5 && (this.corners.length || cabinClearLine(this.cabin, this.entity.motion.position, to, PET.margin))) return;
    const way = cabinPath(this.cabin, this.entity.motion.position, to, PET.margin);
    this.corners = way ? way.slice(0, -1) : [];
    this.routed = to;
  }
  private face(at: readonly number[]) {
    const p = this.entity.motion.position;
    if (flat(at, p) > 1e-3) this.aim = Math.atan2(at[0]! - p[0], at[2]! - p[2]);
  }
  /** Turns toward `aim` at its turning pace (`rate` of it); the heading error it had. */
  private turn(dt: number, rate: number): number {
    const error = wrap(this.aim - this.yaw), step = this.temperament.turn * rate * dt;
    this.yaw = wrap(this.yaw + Math.max(-step, Math.min(step, error)));
    return error;
  }
  /**
   * Moves toward the goal (by its corners, when it has any) at up to `pace`: turning first when it is facing well off, going
   * faster as it lines up, easing to a stop at the goal, and rounding corners; true once there. It keeps its room from the
   * other pets and whoever stands aboard: it steers round one in its way, eases to a stop behind one it cannot get round
   * (and short of a doorway another pet is walking through), looks for a way round them when held up a while, and gives
   * up the walk when held up long, never in a doorway.
   */
  private walk(pace: number, dt: number): boolean {
    const t = this.temperament, m = this.entity.motion, p = m.position;
    if (!this.goal) return true;
    let target = this.corners[0] ?? this.goal;
    // A corner is passed on a curve once it is near and the way on is clear (or at once on reaching it).
    while (this.corners.length && (flat(target, p) < 0.05 || flat(target, p) < PET.round && cabinClearLine(this.cabin, p, this.corners[1] ?? this.goal, PET.margin))) {
      this.corners.shift();
      target = this.corners[0] ?? this.goal;
    }
    const d = flat(target, p);
    let left = d;
    for (let i = 1; i < this.corners.length; i++) left += flat(this.corners[i - 1]!, this.corners[i]!);
    if (this.corners.length) left += flat(this.corners.at(-1)!, this.goal);
    if (left < PET.arrive) {
      this.goal = null;
      this.routed = null;
      this.speed = 0;
      this.held = 0;
      this.rerouteAt = PET.reroute;
      this.progress = null;
      return true;
    }
    const bodies = this.bodies();
    this.aim = this.steer(p, Math.atan2(target[0] - p[0], target[2] - p[2]), d, bodies);
    const off = Math.abs(this.turn(dt, 1)), lined = Math.max(0, Math.min(1, 1 - (off - PET.full) / (PET.none - PET.full)));
    // The pace it can stop from by the goal, the one its heading allows, and the one it can stop from short of a body in its way.
    const way = this.free(p, bodies), clear = Math.sqrt(2 * 0.45 * t.brake * Math.max(0, way - 0.03));
    const stop = Math.sqrt(2 * 0.45 * t.brake * Math.max(0, left - 0.04)) + 0.12, want = Math.min(pace * lined, stop, clear);
    this.speed += Math.max(-t.brake * dt, Math.min(t.accel * dt, want - this.speed));
    // Held up: no nearer its goal (as that goal stands, when it moves on with someone walking) for a while.
    if (!this.progress || flat(this.progress.goal, this.goal) > 0.3 || left < this.progress.left - 0.1) {
      this.progress = { left, goal: this.goal };
      this.held = 0;
      this.rerouteAt = PET.reroute;
    } else this.held += dt;
    // Held up a while it looks for a way round whoever stands still in its way; it gives up the walk there when there is
    // none, when it is within a body's length of where it was going (near enough), or when held up long.
    let stay = this.held >= PET.patience;
    if (!stay && this.held >= this.rerouteAt) {
      this.rerouteAt += PET.reroute;
      stay = left < PET.room || !this.goRound(bodies);
    }
    if (stay) {
      if (this.cabin.rooms.some(room => inRoom(room, p[0], p[2], 0))) {
        this.halt();
        this.speed = 0;
        return true;
      }
      // Held up in a doorway, it backs out to the nearest clear deck in a room.
      this.halt();
      this.headFor(this.onDeck(p[0], p[2]));
      this.become("WANDER", this.clock, null, 0);
      return false;
    }
    if (way < this.speed * dt) this.speed = way / dt;
    const step = Math.min(this.speed * dt, left), dx = Math.sin(this.yaw), dz = Math.cos(this.yaw);
    const x = p[0] + dx * step, z = p[2] + dz * step;
    // A wall or a piece of furniture in the way stops it: it finds its way round from here, and gives up the walk if that keeps failing.
    if (step > 0 && !cabinWalkable(this.cabin, x, z, PET.margin)) {
      this.speed = 0;
      if (this.clock - this.blockedAt > PET.blockedFor * 1000) this.blocked = 0;
      this.blockedAt = this.clock;
      if (++this.blocked > PET.blocks) {
        this.goal = null;
        this.corners = [];
        this.routed = null;
        return true;
      }
      const to = this.goal;
      this.routed = null;
      this.headFor(to);
      this.entity.motion = { ...m, velocity: [0, 0, 0], orientation: yawQuat(this.yaw) };
      return false;
    }
    this.entity.motion = { ...m, position: [x, this.cabin.floor, z], velocity: [dx * this.speed, 0, dz * this.speed], orientation: yawQuat(this.yaw) };
    return false;
  }
  /**
   * The bodies it keeps its room from: the other pets, and whoever stands aboard (the one it is going to sit for,
   * closer); `still` unless a pet on its way somewhere.
   */
  private bodies(): Body[] {
    const focus = this.entity.pet!.focus, bodies: Body[] = [];
    for (const pet of this.pack)
      if (pet !== this) bodies.push({ id: pet.entity.id, at: pet.entity.motion.position, room: PET.room, still: !pet.goal, velocity: pet.entity.motion.velocity });
    for (const w of this.walkers)
      bodies.push({ id: w.id, at: w.position, room: w.id === focus ? Math.min(PET.person, this.temperament.sitAt - 0.05) : PET.person, still: true, velocity: [0, 0, 0] });
    return bodies;
  }
  /**
   * The heading nearest `aim` (the target `reach` m off) that takes it by the bodies on its way, clear of each by
   * PET.pass beyond its room (no more than its target is, and, already nearer, no nearer), over clear deck: swerving to
   * the hand it last swerved to first (else the one that has two meeting head-on both turn the same way and pass). With
   * no such heading it keeps to `aim` and its pace stops it short of the body (`free`). It does not try to get round a
   * body its target stands within the room of, nor a pet walking on ahead its way: it follows.
   */
  private steer(p: readonly number[], aim: number, reach: number, bodies: readonly Body[]): number {
    const span = Math.min(reach, PET.look), ax = Math.sin(aim), az = Math.cos(aim), tx = p[0]! + ax * reach, tz = p[2]! + az * reach;
    const ahead: { body: Body; need: number }[] = [];
    for (const body of bodies) {
      const fromTarget = Math.hypot(body.at[0]! - tx, body.at[2]! - tz);
      if (fromTarget >= body.room + 0.02 && body.velocity[0]! * ax + body.velocity[2]! * az < 0.2)
        ahead.push({ body, need: Math.min(body.room + PET.pass, fromTarget - 0.01) });
    }
    const clear = (heading: number) => {
      const fx = Math.sin(heading), fz = Math.cos(heading);
      for (const { body, need } of ahead) {
        const rx = body.at[0]! - p[0]!, rz = body.at[2]! - p[2]!, along = rx * fx + rz * fz;
        if (along <= 0) continue;
        const across = rx * fz - rz * fx, closest = Math.hypot(along - Math.min(along, span), across);
        if (closest < Math.max(body.room + 0.01, Math.min(need, Math.hypot(rx, rz) - 0.02))) return false;
      }
      return true;
    };
    if (clear(aim)) {
      this.hand = -1;
      return aim;
    }
    for (let k = 1; k * PET.swerve <= Math.PI / 2; k++)
      for (const hand of [this.hand, -this.hand as 1 | -1]) {
        const heading = aim + hand * k * PET.swerve;
        if (clear(heading) && this.open(p, heading, span)) {
          this.hand = hand;
          return heading;
        }
      }
    return aim;
  }
  /** Whether the deck ahead of `p` along `heading` is clear for its next steps (up to `span` m). */
  private open(p: readonly number[], heading: number, span: number): boolean {
    const dx = Math.sin(heading), dz = Math.cos(heading);
    for (const s of [0.3, 0.6]) if (s <= span && !cabinWalkable(this.cabin, p[0]! + dx * s, p[2]! + dz * s, PET.margin)) return false;
    return true;
  }
  /**
   * How far (m) it can go on as it faces before it would come within its room of a body (never nearer than it is), or
   * into a doorway another pet is walking through. Where a body would hold it up between two rooms it is held up in the
   * room before instead: it never waits in a doorway.
   */
  private free(p: readonly number[], bodies: readonly Body[]): number {
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    let way = Infinity;
    for (const body of bodies) {
      const rx = body.at[0]! - p[0]!, rz = body.at[2]! - p[2]!, along = rx * fx + rz * fz, across = rx * fz - rz * fx;
      if (along > 0 && Math.abs(across) < body.room) way = Math.min(way, Math.max(0, along - Math.sqrt(body.room ** 2 - across ** 2)));
    }
    const roomed = (s: number) => this.cabin.rooms.some(room => inRoom(room, p[0]! + fx * s, p[2]! + fz * s, PET.threshold));
    if (way < PET.look && roomed(0)) while (way > 0 && !roomed(way)) way = Math.max(0, way - 0.05);
    this.cabin.doors.forEach(door => {
      // Only a doorway too narrow for two to pass.
      if (door.width - 2 * PET.margin >= 2 * PET.room || inDoorway(door, p[0]!, p[2]!)
        || !this.pack.some(pet => pet !== this && pet.goal && inDoorway(door, pet.entity.motion.position[0], pet.entity.motion.position[2]))) return;
      for (let s = 0.05; s < Math.min(way, PET.look); s += 0.05) if (inDoorway(door, p[0]! + fx * s, p[2]! + fz * s)) { way = s - 0.05; break; }
    });
    return way;
  }
  /** Finds a way to the goal round the bodies standing still about it; whether there is one. */
  private goRound(bodies: readonly Body[]): boolean {
    if (!this.goal) return false;
    const furniture = [...this.cabin.furniture];
    for (const { at, room, still } of bodies) {
      if (!still) continue;
      const h = room - PET.margin;
      furniture.push({ kind: "STOOL", box: [at[0]! - h, at[2]! - h, at[0]! + h, at[2]! + h], height: 0 });
    }
    const way = cabinPath({ ...this.cabin, furniture }, this.entity.motion.position, this.goal, PET.margin);
    if (!way) return false;
    this.corners = way.slice(0, -1);
    this.routed = this.goal;
    return true;
  }
}

/** Whether (x, z) is in `door`'s way: through it, or near enough either side to be stepping in or out. */
function inDoorway({ at: [dx, dz], width, normal }: CabinDoor, x: number, z: number): boolean {
  const across = normal === "X" ? Math.abs(z - dz) : Math.abs(x - dx), through = normal === "X" ? Math.abs(x - dx) : Math.abs(z - dz);
  return across <= width / 2 + PET.room / 2 && through <= PET.doorway;
}
