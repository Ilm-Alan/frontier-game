// The entities a shard shows this client (entities.ts): entered whole, updated by their changed
// fields, moved by packed `entity_motion`, and drawn a little in the past (DRAW_DELAY_MS) on a path through their
// samples, so remote players and enemies glide between the 10 Hz relays.
import { MotionDecoder, type Entity, type Motion, type ServerEvents } from "../../shared/protocol";
import { GRAVITY } from "../../shared/ground";
import { DRAW_DELAY_MS, MAX_TRANSIT_MS } from "../../shared/rewind";

interface RemoteSample { motion: Motion; asOf: number }

/** Keep a recent transit high-water mark, forgetting spikes at 5 ms/s, with a bounded queue. */
const BUFFER = { decay: 0.005, correctionRate: 0.1 } as const;
/**
 * Past the newest sample (a lost or late packet, a stalled pilot), what the player was doing runs on for `fullS`, then
 * eases out over `easeS`; when samples catch up, the drawn motion eases back onto their path over `recoverS`. A turn
 * is a player's input and a body's travel is too (it stops at once), so both guesses are short. A ship's travel is its
 * momentum, not an input: it carries on as it was left, as the shard flies a silent pilot's ship.
 */
const RUN_ON = { fullS: 0.05, easeS: 0.1 } as const;
const EXTRAPOLATE = {
  body: { turn: RUN_ON, travel: RUN_ON, recoverS: 0.15 },
  ship: { turn: RUN_ON, travel: { fullS: Infinity, easeS: 0.1 }, recoverS: 0.4 },
} as const;
type Extrapolation = (typeof EXTRAPOLATE)[keyof typeof EXTRAPOLATE];
type RunOn = Extrapolation["travel"];
/** How long `seconds` past the newest sample a guess has eased out for (0 while it still runs at full rate). */
function slowingOf(seconds: number, { fullS, easeS }: RunOn): number {
  return Math.min(easeS, Math.max(0, seconds - fullS));
}
/** The seconds at full rate a guess has carried `seconds` past the newest sample, `slowing` of them easing out. */
function carried(seconds: number, slowing: number, { fullS, easeS }: RunOn): number {
  return Math.min(seconds, fullS) + slowing - slowing * slowing / (2 * easeS);
}
/** Below this speed (m/s) a sample stands still. */
const STILL = 1e-3;
/**
 * A player's samples are stamped when they reach the shard, so the uplink's jitter is in their times; between two
 * moving samples the time the move took (`|Δp|` over the mean ground speed) says better when the second was taken.
 * Its time follows that, pulled `gain` of the way to its stamp each sample and never more than `windowMs` off it.
 */
const RETIME = { gain: 0.1, windowMs: 20 } as const;
/** Samples kept per entity. */
const SAMPLES = 30;

type ReplicaChange =
  | { kind: "enter"; entity: Entity }
  | { kind: "update"; entity: Entity; placed: boolean }
  | { kind: "leave"; id: string };

function blankMotion(): Motion {
  return {
    position: [0, 0, 0], velocity: [0, 0, 0], orientation: [0, 0, 0, 1], acceleration: [0, 0, 0], angularVelocity: [0, 0, 0],
    locomotion: "GROUNDED",
  };
}

function copyMotion(from: Motion, out: Motion): Motion {
  for (let k = 0; k < 3; k++) {
    out.position[k] = from.position[k]!;
    out.velocity[k] = from.velocity[k]!;
    out.acceleration[k] = from.acceleration[k]!;
    out.angularVelocity[k] = from.angularVelocity[k]!;
  }
  for (let k = 0; k < 4; k++) out.orientation[k] = from.orientation[k]!;
  out.locomotion = from.locomotion;
  return out;
}

/** Spherical interpolation between unit quaternions `a` and `b` into `out`, the short way round. */
export function slerp(a: readonly number[], b: readonly number[], t: number, out: number[]): number[] {
  let dot = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]!;
  const sign = dot < 0 ? -1 : 1;
  dot *= sign;
  let wa: number, wb: number;
  if (dot > 0.9995) {
    wa = 1 - t;
    wb = t;
  } else {
    const angle = Math.acos(dot), sin = Math.sin(angle);
    wa = Math.sin((1 - t) * angle) / sin;
    wb = Math.sin(t * angle) / sin;
  }
  for (let k = 0; k < 4; k++) out[k] = a[k]! * wa + b[k]! * wb * sign;
  const length = Math.hypot(out[0]!, out[1]!, out[2]!, out[3]!) || 1;
  for (let k = 0; k < 4; k++) out[k] = out[k]! / length;
  return out;
}

/** `a · b` into `out` (which may be either). */
function multiply(a: readonly number[], b: readonly number[], out: number[]): number[] {
  const [ax, ay, az, aw] = a as [number, number, number, number], [bx, by, bz, bw] = b as [number, number, number, number];
  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}

/** Body-local angular velocity between two orientations; packed motion does not carry spin. */
function spinBetween(a: readonly number[], b: readonly number[], seconds: number, out: number[]) {
  const ax = -a[0]!, ay = -a[1]!, az = -a[2]!, aw = a[3]!;
  let x = aw * b[0]! + ax * b[3]! + ay * b[2]! - az * b[1]!;
  let y = aw * b[1]! - ax * b[2]! + ay * b[3]! + az * b[0]!;
  let z = aw * b[2]! + ax * b[1]! - ay * b[0]! + az * b[3]!;
  let w = aw * b[3]! - ax * b[0]! - ay * b[1]! - az * b[2]!;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const length = Math.hypot(x, y, z);
  const scale = length > 1e-9 ? 2 * Math.atan2(length, w) / (length * seconds) : 0;
  out[0] = x * scale;
  out[1] = y * scale;
  out[2] = z * scale;
}

/** Continue a body-local spin by postmultiplying its axis-angle, without temporary quaternions. */
function turnOn(motion: Motion, seconds: number) {
  const [vx, vy, vz] = motion.angularVelocity, speed = Math.hypot(vx, vy, vz);
  if (speed < 1e-9) return;
  const angle = speed * seconds / 2, scale = Math.sin(angle) / speed;
  const x = vx * scale, y = vy * scale, z = vz * scale, w = Math.cos(angle);
  const q = motion.orientation, [ax, ay, az, aw] = q;
  q[0] = aw * x + ax * w + ay * z - az * y;
  q[1] = aw * y - ax * z + ay * w + az * x;
  q[2] = aw * z + ax * y - ay * x + az * w;
  q[3] = aw * w - ax * x - ay * y - az * z;
}

const IDENTITY = [0, 0, 0, 1] as const;
const speedOf = (motion: Motion) => Math.hypot(motion.velocity[0], motion.velocity[1], motion.velocity[2]);
const moving = (motion: Motion) => speedOf(motion) > STILL;

/**
 * Adds `sample` to an entity's samples. A move that follows a still sample began `|Δp| / |v|` before it arrived, so a
 * still sample goes in at that moment (the move starts from where it stood, then); a stop likewise ended `|Δp| / |v|`
 * after the last moving sample, so the stop's position goes in there. A player's run is retimed (RETIME).
 */
function push(samples: RemoteSample[], sample: RemoteSample, retime: boolean) {
  const last = samples.at(-1);
  let asOf = sample.asOf;
  if (last && sample.asOf > last.asOf) {
    const from = last.motion, to = sample.motion;
    const dx = to.position[0] - from.position[0], dz = to.position[2] - from.position[2];
    const distance = Math.hypot(dx, to.position[1] - from.position[1], dz);
    const ground = (Math.hypot(from.velocity[0], from.velocity[2]) + Math.hypot(to.velocity[0], to.velocity[2])) / 2;
    if (!moving(from) && moving(to)) {
      const began = sample.asOf - 1000 * distance / speedOf(to);
      if (began > last.asOf) samples.push({ motion: copyMotion(from, blankMotion()), asOf: began });
    } else if (moving(from) && !moving(to)) {
      const ended = last.asOf + 1000 * distance / speedOf(from);
      // It stops where the new sample stands, still turned as it ran: its turn there takes the rest of the time.
      if (ended < sample.asOf) {
        const stop = copyMotion(to, blankMotion());
        for (let k = 0; k < 4; k++) stop.orientation[k] = from.orientation[k]!;
        samples.push({ motion: stop, asOf: ended });
      }
    } else if (retime && moving(from) && ground > STILL) {
      const taken = last.asOf + 1000 * Math.hypot(dx, dz) / ground;
      asOf = Math.max(last.asOf + 1, sample.asOf - RETIME.windowMs,
        Math.min(sample.asOf + RETIME.windowMs, taken + (sample.asOf - taken) * RETIME.gain));
    }
  }
  samples.push(asOf === sample.asOf ? sample : { motion: sample.motion, asOf });
  if (samples.length > SAMPLES) samples.splice(0, samples.length - SAMPLES);
}

/**
 * The path through `samples` at `time` into `out`. Between two moving samples the track is the cubic whose ends hold
 * both samples' velocities, so speed and direction of travel never step at a sample; a segment that starts or ends
 * still is straight. Height curves only in flight (a body on the ground climbs steps and slopes with no vertical
 * velocity), else it runs straight; a segment that leaves the floor or meets it runs on the jump's arc (`arc`).
 * Heading turns the short way between the two samples. Past the newest sample the motion runs on as `extrapolate`
 * says; before the oldest it holds.
 */
function pathAt(samples: readonly RemoteSample[], time: number, gravity: number, extrapolate: Extrapolation, out: Motion): Motion {
  const first = samples[0]!, last = samples.at(-1)!;
  if (time >= last.asOf) {
    copyMotion(last.motion, out);
    const seconds = (time - last.asOf) / 1000, { turn, travel } = extrapolate;
    const turning = slowingOf(seconds, turn), moving = slowingOf(seconds, travel);
    const previous = samples.at(-2);
    if (previous && last.asOf > previous.asOf)
      spinBetween(previous.motion.orientation, last.motion.orientation, (last.asOf - previous.asOf) / 1000, out.angularVelocity);
    turnOn(out, carried(seconds, turning, turn));
    const run = carried(seconds, moving, travel), turnLeft = 1 - turning / turn.easeS, travelLeft = 1 - moving / travel.easeS;
    for (let k = 0; k < 3; k++) {
      out.position[k] = last.motion.position[k]! + last.motion.velocity[k]! * run;
      out.velocity[k] = last.motion.velocity[k]! * travelLeft;
      out.angularVelocity[k] = out.angularVelocity[k]! * turnLeft;
    }
    return out;
  }
  if (time <= first.asOf) return copyMotion(first.motion, out);
  let i = samples.length - 1;
  while (samples[i - 1]!.asOf >= time) i--;
  const a = samples[i - 1]!.motion, b = samples[i]!.motion;
  const span = Math.max(1, samples[i]!.asOf - samples[i - 1]!.asOf) / 1000;
  const f = Math.max(0, Math.min(1, (time - samples[i - 1]!.asOf) / 1000 / span));
  copyMotion(b, out);
  const curved = moving(a) && moving(b), flying = a.locomotion === "AIRBORNE" && b.locomotion === "AIRBORNE";
  const f2 = f * f, f3 = f2 * f;
  // A velocity that would carry it more than three times the way between the samples runs the cubic past the second
  // and back (a body that slowed sharply between them): each end's is held to that, so the track never doubles back.
  const reach = 3 * Math.hypot(b.position[0] - a.position[0], flying ? b.position[1] - a.position[1] : 0, b.position[2] - a.position[2]) / span;
  const speedA = Math.hypot(a.velocity[0], flying ? a.velocity[1] : 0, a.velocity[2]), sa = speedA > reach ? reach / speedA : 1;
  const speedB = Math.hypot(b.velocity[0], flying ? b.velocity[1] : 0, b.velocity[2]), sb = speedB > reach ? reach / speedB : 1;
  for (let k = 0; k < 3; k++) {
    const pa = a.position[k]!, pb = b.position[k]!, curve = curved && (k !== 1 || flying);
    const va = a.velocity[k]! * (curve ? sa : 1), vb = b.velocity[k]! * (curve ? sb : 1);
    if (curve) {
      out.position[k] = (2 * f3 - 3 * f2 + 1) * pa + (f3 - 2 * f2 + f) * va * span + (3 * f2 - 2 * f3) * pb + (f3 - f2) * vb * span;
      out.velocity[k] = ((6 * f2 - 6 * f) * (pa - pb)) / span + (3 * f2 - 4 * f + 1) * va + (3 * f2 - 2 * f) * vb;
    } else {
      out.position[k] = pa + (pb - pa) * f;
      out.velocity[k] = k === 1 ? va + (vb - va) * f : (pb - pa) / span;
    }
  }
  if (a.locomotion !== b.locomotion) arc(a, b, f * span, span, gravity, out);
  slerp(a.orientation, b.orientation, f, out.orientation);
  spinBetween(a.orientation, b.orientation, span, out.angularVelocity);
  return out;
}

/**
 * The height through a segment that leaves the floor or meets it (one end AIRBORNE), `s` of its `span` seconds in,
 * into `out`: on the jump's arc under the ground world's `gravity` through the end in the air, back or on to where it
 * meets the other end's floor, and on that floor before it leaves or once it lands; AIRBORNE exactly while above it.
 * (Straight, the body read as landed while still up to a fifth of a metre in the air, and sank onto the floor after.)
 * An arc that would meet the floor outside the segment (its stamps a little off) is squeezed into it.
 */
function arc(a: Motion, b: Motion, s: number, span: number, gravity: number, out: Motion) {
  const landing = a.locomotion === "AIRBORNE", air = landing ? a : b, floor = (landing ? b : a).position[1];
  // Along the arc away from the end in the air: forward in time to a landing, back in time to a take-off.
  const y = air.position[1], v = landing ? air.velocity[1] : -air.velocity[1];
  const meet = (v + Math.sqrt(Math.max(0, v * v + 2 * gravity * (y - floor)))) / gravity;
  const squeeze = Math.max(1, meet / span), t = (landing ? s : span - s) * squeeze;
  if (t >= meet) {
    out.position[1] = floor;
    out.velocity[1] = 0;
    out.locomotion = "GROUNDED";
  } else {
    out.position[1] = y + v * t - gravity * t * t / 2;
    out.velocity[1] = (landing ? v - gravity * t : gravity * t - v) * squeeze;
    out.locomotion = "AIRBORNE";
  }
}

/** One remote entity's samples and what was last drawn of it. */
interface Track {
  samples: RemoteSample[];
  /** The motion `motionAt` returns, reused. */
  out: Motion;
  /** The path re-read at the last drawn time once samples catch up with a run-on. */
  probe: Motion;
  /** The last time drawn, where it was drawn, and the newest sample's time then. */
  drawnAt: number;
  queriedAt: number;
  drawn: { position: number[]; orientation: number[] };
  newestAtDraw: number;
  /** What the drawn motion was off the path when samples caught up (at `offsetAt`): eased out over its `recoverS`. */
  offset: { position: number[]; turn: number[] };
  offsetAt: number;
  turn: number[];
}

function newTrack(sample: RemoteSample): Track {
  return {
    samples: [sample], out: blankMotion(), probe: blankMotion(),
    drawnAt: -Infinity, queriedAt: -Infinity, drawn: { position: [0, 0, 0], orientation: [0, 0, 0, 1] }, newestAtDraw: Infinity,
    offset: { position: [0, 0, 0], turn: [0, 0, 0, 1] }, offsetAt: -Infinity, turn: [0, 0, 0, 1],
  };
}

export class Replica {
  readonly entities = new Map<string, Entity>();
  private readonly decoder = new MotionDecoder();
  private readonly tracks = new Map<string, Track>();
  /** The local player's id: its own motion is predicted, never interpolated. */
  selfId: string | null = null;
  /** The gravity (m/s²) of the ground world its entities stand in, a zone's or a cabin's: their jumps arc under it. */
  gravity = GRAVITY;
  private transitMs = 0;
  private receivedAt = -Infinity;

  /** Observe an authoritative frame stamp against estimated server time on arrival, before scene-loading queues. */
  received(stampedAt: number, serverNow: number) {
    const transit = Math.max(0, Math.min(MAX_TRANSIT_MS, serverNow - stampedAt));
    const elapsed = Math.max(0, serverNow - this.receivedAt);
    this.transitMs = Math.max(transit, this.transitMs - elapsed * BUFFER.decay);
    this.receivedAt = serverNow;
  }

  /** A new frame of reference (a snapshot or a placement): only `self` is known. */
  reset(self: Entity) {
    this.clear();
    this.selfId = self.id;
    this.entities.set(self.id, self);
  }

  /** Entity lifetimes reset independently of link timing, which survives placements and scene switches. */
  clear() {
    this.entities.clear();
    this.tracks.clear();
    this.decoder.clear();
    this.selfId = null;
  }

  /** Applies a replication op; what changed for the view, or null (motion only moves samples, other ops are ignored). */
  apply<K extends keyof ServerEvents>(op: K, d: ServerEvents[K]): ReplicaChange | null {
    switch (op) {
      case "phase_shift": {
        const { sourceId, movement } = d as ServerEvents["phase_shift"];
        return this.apply("entity_update", { id: sourceId, motion: movement.motion, asOf: movement.asOf });
      }
      case "entity_enter": {
        const { ref, entity } = d as ServerEvents["entity_enter"];
        this.entities.set(entity.id, entity);
        this.decoder.enter(ref, entity);
        this.tracks.set(entity.id, newTrack({ motion: entity.motion, asOf: entity.asOf }));
        return { kind: "enter", entity };
      }
      case "entity_update": {
        const { id, ...changed } = d as ServerEvents["entity_update"];
        const held = this.entities.get(id);
        if (!held) return null;
        const entity: Entity = { ...held, ...changed };
        this.entities.set(id, entity);
        // A motion in an update is a placement (a respawn, a reset): the entity goes there rather than gliding.
        const placed = !!changed.motion;
        if (placed) {
          this.decoder.place(id, entity.motion);
          this.tracks.set(id, newTrack({ motion: entity.motion, asOf: entity.asOf }));
        }
        return { kind: "update", entity, placed };
      }
      case "combat_hit": {
        const { targetId, shields } = d as ServerEvents["combat_hit"];
        return this.apply("entity_update", { id: targetId, shields });
      }
      case "entity_leave": {
        const { id } = d as ServerEvents["entity_leave"];
        if (!this.entities.delete(id)) return null;
        this.decoder.leave(id);
        this.tracks.delete(id);
        return { kind: "leave", id };
      }
      case "entity_motion": {
        for (const sample of this.decoder.decode(d as ServerEvents["entity_motion"])) {
          const entity = this.entities.get(sample.id);
          if (entity) {
            entity.motion = sample.motion;
            entity.asOf = sample.asOf;
          }
          const track = this.tracks.get(sample.id);
          if (track) push(track.samples, sample, entity?.kind === "PLAYER");
        }
        return null;
      }
      default:
        return null;
    }
  }

  /** The entities with motion to draw, other than the local player. */
  *remotes(): IterableIterator<string> {
    for (const id of this.tracks.keys()) if (id !== this.selfId) yield id;
  }

  /**
   * Where entity `id` is drawn at server time `serverNow`: behind the relay cadence and measured transit.
   * A bounded rate adjustment grows/shrinks the buffer without rewinding or freezing presentation. A draw past the
   * newest sample runs on; when samples catch up, it eases back onto their path. The returned motion is reused.
   */
  motionAt(id: string, serverNow: number): Motion | null {
    const track = this.tracks.get(id), entity = this.entities.get(id);
    if (!track || !entity) return null;
    if (serverNow <= track.queriedAt) return track.out;
    const target = serverNow - this.transitMs - (entity.kind === "PLAYER" ? DRAW_DELAY_MS.relayed : DRAW_DELAY_MS.ticked);
    const elapsed = serverNow - track.queriedAt;
    const forward = track.drawnAt + elapsed;
    const limit = elapsed * BUFFER.correctionRate;
    const time = Number.isFinite(track.queriedAt) ? forward + Math.max(-limit, Math.min(limit, target - forward)) : target;
    track.queriedAt = serverNow;
    const extrapolate = entity.kind === "SHIP" ? EXTRAPOLATE.ship : EXTRAPOLATE.body;
    const newest = track.samples.at(-1)!.asOf, out = pathAt(track.samples, time, this.gravity, extrapolate, track.out);
    const { drawn, offset } = track;
    if (track.drawnAt > track.newestAtDraw && newest !== track.newestAtDraw && time >= track.drawnAt) {
      const probe = pathAt(track.samples, track.drawnAt, this.gravity, extrapolate, track.probe);
      for (let k = 0; k < 3; k++) offset.position[k] = drawn.position[k]! - probe.position[k]!;
      const inverse = track.turn;
      inverse[0] = -probe.orientation[0];
      inverse[1] = -probe.orientation[1];
      inverse[2] = -probe.orientation[2];
      inverse[3] = probe.orientation[3];
      multiply(drawn.orientation, inverse, offset.turn);
      track.offsetAt = track.drawnAt;
    }
    const u = Math.max(0, Math.min(1, (time - track.offsetAt) / 1000 / extrapolate.recoverS));
    const weight = 1 - u * u * (3 - 2 * u);
    if (weight > 0) {
      for (let k = 0; k < 3; k++) out.position[k] = out.position[k]! + offset.position[k]! * weight;
      multiply(slerp(IDENTITY, offset.turn, weight, track.turn), out.orientation, out.orientation);
    }
    track.drawnAt = time;
    track.newestAtDraw = newest;
    for (let k = 0; k < 3; k++) drawn.position[k] = out.position[k]!;
    for (let k = 0; k < 4; k++) drawn.orientation[k] = out.orientation[k]!;
    return out;
  }

  /**
   * Where and when entity `id` was last drawn: the server time `motionAt` read its path at, and the motion it returned
   * (reused, so read at once). Null before it has been drawn.
   */
  seen(id: string): { at: number; motion: Motion } | null {
    const track = this.tracks.get(id);
    return track && Number.isFinite(track.drawnAt) ? { at: track.drawnAt, motion: track.out } : null;
  }
}
