// An in-process client and server on one deterministic clock: the real system shard (behind the real gateway, so every
// message crosses the real encoder and decoder both ways), and a client made of the real prediction (Pilot, the
// FlightSamples send policy, MouselookSteer and HelmCamera). Frames come at a chosen rate with ±30% jitter; the link has a
// fixed one-way latency each way. The space scene cannot be built without a browser, so FlightClient mirrors its per-frame
// order (take the newest ship_state, send a report, fly on) around those real parts.
import { add, cloneState, distance, forwardOf, IDLE_INPUT, normalize, scale, speedOf, sub, type FlightInput, type FlightState, type Vec3 } from "../../src/shared/flight";
import { SOL_REGION_EDGES } from "../../src/shared/deep-space";
import { FlightSamples, Pilot, type FlightUpdate } from "../../src/shared/pilot";
import { encodeMessage, TICK_MS } from "../../src/shared/protocol";
import type { ShipStateEvent } from "../../src/shared/protocol";
import { SOL, SOL_WORLD } from "../../src/shared/space";
import { warpAtMaxSpeed } from "../../src/shared/warp";
import type { FlightStats } from "../../src/shared/flight";
import { HelmCamera } from "../../src/client/space/helm-camera";
import { mouselookKeys, MouselookSteer, type Steer } from "../../src/client/space/mouselook";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";
import type { Harness, ScriptedClient } from "../harness";
import { EARTH, startSystem } from "../harness/system";

export const FPS = [30, 144] as const;

/** A seeded generator, so a jittery run is the same run. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The start time (ms) of every frame in `[from, from + seconds)` at `fps`, each interval jittered by ±`jitter`. */
export function frameTimes(fps: number, seconds: number, seed: number, from = 0, jitter = 0.3): number[] {
  const rng = random(seed), times: number[] = [];
  for (let at = from; at < from + seconds * 1000; at += (1000 / fps) * (1 + (rng() * 2 - 1) * jitter)) times.push(at);
  return times;
}

/**
 * The server's clock (ticking every TICK_MS as the process does), the client's uplink held for `latency.up` ms and what
 * the server sent held back `latency.down` ms from the client's frames.
 */
export class Wire {
  /** Called after each shard tick, at the tick's time. */
  onTick: (() => void) | null = null;
  private tickAt: number;
  private immediate = true;
  private readonly outbox: { at: number; text: string }[] = [];
  private readonly deliver: (text: string) => void;
  private cursor = 0;
  constructor(readonly h: Harness, readonly client: ScriptedClient, readonly latency = { up: 25, down: 25 }) {
    this.tickAt = h.clock + TICK_MS;
    const transport = client.transport, original = transport.send.bind(transport);
    this.deliver = original;
    transport.send = text => {
      if (this.immediate) original(text);
      else this.outbox.push({ at: this.h.clock + this.latency.up, text });
    };
    this.cursor = client.received.length;
    this.immediate = false;
  }

  /** When the next shard tick falls (ms). */
  get nextTick(): number {
    return this.tickAt;
  }

  /** A command or dev op that reaches the shard at once, as the test arranges the world. */
  direct<T>(act: () => T): T {
    this.immediate = true;
    try { return act(); } finally { this.immediate = false; }
  }

  /** Runs the server to `time`: each uplink message when it arrives, each tick when it is due. */
  runTo(time: number) {
    for (;;) {
      const next = this.outbox[0];
      if (next && next.at < this.tickAt && next.at <= time) {
        this.h.clock = Math.max(this.h.clock, next.at);
        this.outbox.shift();
        this.deliver(next.text);
      } else if (this.tickAt <= time) {
        this.h.advance(this.tickAt - this.h.clock);
        this.tickAt += TICK_MS;
        this.onTick?.();
      } else break;
    }
    this.h.clock = Math.max(this.h.clock, time);
  }

  /** The messages that have reached the client by `time` and it has not yet read. */
  arrived(time: number) {
    const out = [];
    for (; this.cursor < this.client.received.length; this.cursor++) {
      const message = this.client.received[this.cursor]!;
      if (message.t + this.latency.down > time) break;
      out.push(message);
    }
    return out;
  }
}

/** Longest count of `times` within any half-open window of `span` ms. */
export function peak(times: readonly number[], span = 1000): number {
  let best = 0;
  for (let i = 0, j = 0; i < times.length; i++) {
    while (times[i]! - times[j]! >= span) j++;
    best = Math.max(best, i - j + 1);
  }
  return best;
}

export interface Keys {
  pitchUp: boolean; pitchDown: boolean; yawLeft: boolean; yawRight: boolean; rollLeft: boolean; rollRight: boolean;
  throttleUp: boolean; throttleDown: boolean;
}
const NO_KEYS: Keys = { pitchUp: false, pitchDown: false, yawLeft: false, yawRight: false, rollLeft: false, rollRight: false, throttleUp: false, throttleDown: false };
/** The flight actions in the order the scene masks them, to notice a key edge. */
const ACTIONS = ["pitchUp", "pitchDown", "yawRight", "yawLeft", "rollRight", "rollLeft", "throttleUp", "throttleDown"] as const satisfies readonly (keyof Keys)[];
/** A key edge at `at` ms (client time): the keys named change, the rest are as they were. */
export type KeyEvent = readonly [at: number, change: Partial<Keys>];

/** The mouse as the helm's Mouselook meets it: events at `hz`, sweeping `rates(t)` rad/s (yaw right and pitch up positive) for the camera and ship to follow. */
export interface Mouse { hz: number; rates: (seconds: number) => readonly [yaw: number, pitch: number] }

interface Rebase { at: number; position: number; velocity: number; speed: number }

class FlightClient {
  readonly pilot: Pilot;
  readonly sends: number[] = [];
  /** Where each key edge was pressed and the frame time its sample went out. */
  readonly edges: { at: number; sent: number | null }[] = [];
  /** What each shard state moved the pilot by, and the speed straight after it: nothing within a context. */
  readonly rebases: Rebase[] = [];
  /** The states reported in the current context, by sequence, as the wire carried them. */
  readonly reports = new Map<number, FlightState>();
  /** Shard states that refused a report. */
  corrections = 0;
  /** The speed each frame ends at. */
  readonly speeds: { at: number; speed: number }[] = [];
  inCombat = false;
  derelict: number | null = null;
  keys: Keys = { ...NO_KEYS };
  mouse: Mouse | null = null;
  private readonly samples = new FlightSamples();
  private readonly camera = new HelmCamera(1.2);
  private readonly look = new MouselookSteer();
  private readonly steered: Steer = { pitch: 0, yaw: 0, roll: 0 };
  private events: KeyEvent[] = [];
  private nextMouse = 0;
  private mask = 0;
  private frames = 0;
  private predicted: FlightInput = IDLE_INPUT;
  private authoritativeAt: number;
  private lastFrame = 0;
  constructor(readonly wire: Wire, readonly shipId: string, readonly stats: FlightStats, readonly selfId: string) {
    const event = [...wire.client.received].reverse().find(m => m.op === "ship_state" && (m.d as ShipStateEvent).shipId === shipId)!.d as ShipStateEvent;
    this.pilot = new Pilot(SOL, stats, SOL_WORLD, event.state, event.context, event.at);
    this.pilot.reconcile(event, event.at);
    this.authoritativeAt = event.at;
    this.inCombat = event.inCombat;
    this.derelict = event.derelict;
    this.lastFrame = wire.h.clock;
    this.camera.step(this.pilot.state.orientation, 0);
  }

  /** Schedules key edges; each fires at the first frame at or after its time. */
  press(...events: KeyEvent[]) {
    this.events = [...this.events, ...events].sort((a, b) => a[0] - b[0]);
  }
  /** Starts Mouselook: the camera and ship follow `mouse` from `at` ms. */
  steer(mouse: Mouse | null, at: number) {
    this.mouse = mouse;
    this.nextMouse = at;
    if (mouse) {
      this.camera.enter();
      this.look.reset();
    }
    this.samples.changed();
  }

  /** One rendered frame at client time `now`: the newest snapshot rebases the pilot, then the sample goes out, then it flies on. */
  frame(now: number) {
    this.wire.runTo(now);
    const dt = Math.max(0, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.frames++;
    while (this.events.length && this.events[0]![0] <= now) {
      const [at, change] = this.events.shift()!;
      const before = ACTIONS.map(a => this.keys[a]).join();
      this.keys = { ...this.keys, ...change };
      if (ACTIONS.map(a => this.keys[a]).join() !== before) {
        this.samples.changed();
        this.edges.push({ at, sent: null });
      }
    }
    this.mouseEvents(now);
    const pending = this.newest();
    if (pending) this.reconcile(pending, now);
    this.sendSample(now, dt);
    this.predictTo(now);
    this.speeds.push({ at: now, speed: speedOf(this.pilot.state) });
    if (this.mouse) this.camera.step(this.pilot.state.orientation, 0, dt, this.look.takeRoll());
  }

  /** Whether the client's prediction is at the speed Warp needs. */
  fast() {
    return warpAtMaxSpeed(this.pilot.state, this.stats);
  }

  private mouseEvents(now: number) {
    const mouse = this.mouse;
    if (!mouse) return;
    for (const period = 1000 / mouse.hz; this.nextMouse <= now; this.nextMouse += period) {
      const [yawRate, pitchRate] = mouse.rates(this.nextMouse / 1000);
      this.camera.mouseTurn(yawRate * period / 1000, pitchRate * period / 1000);
      this.look.turned(this.nextMouse / 1000, yawRate * period / 1000, pitchRate * period / 1000);
    }
  }

  private inputNow(dt: number, now: number): FlightInput {
    const k = (on: boolean) => on ? 1 : 0, keys = this.keys;
    if (this.mouse) {
      const remap = mouselookKeys({
        pitchUp: k(keys.pitchUp), pitchDown: k(keys.pitchDown), yawLeft: k(keys.yawLeft), yawRight: k(keys.yawRight),
        rollLeft: k(keys.rollLeft), rollRight: k(keys.rollRight), throttleUp: k(keys.throttleUp), throttleDown: k(keys.throttleDown),
      });
      const own = this.pilot.state;
      this.look.command(own.orientation, this.camera.aim, own.spin, this.stats, dt, now / 1000, remap.roll, this.steered);
      return { pitch: this.steered.pitch, yaw: this.steered.yaw, roll: this.steered.roll, throttleUp: remap.throttleUp, throttleDown: remap.throttleDown };
    }
    return {
      pitch: k(keys.pitchUp) - k(keys.pitchDown), yaw: k(keys.yawRight) - k(keys.yawLeft), roll: k(keys.rollRight) - k(keys.rollLeft),
      throttleUp: keys.throttleUp, throttleDown: keys.throttleDown,
    };
  }

  private sendSample(now: number, dt: number) {
    if (this.derelict !== null) return;
    this.predictTo(now);
    const wanted = this.inputNow(dt, now);
    let mask = 0;
    for (let i = 0; i < ACTIONS.length; i++) mask |= (this.keys[ACTIONS[i]!] ? 1 : 0) << i;
    if (mask !== this.mask) this.samples.changed();
    this.mask = mask;
    this.predicted = wanted;
    if (!this.samples.due(now, this.frames)) return;
    // The shard reads what the real connection sends: the message as the encoder writes it.
    const report = JSON.parse(encodeMessage(this.pilot.report(wanted))) as FlightUpdate;
    this.reports.set(report.seq, report.state);
    this.wire.client.send("flight_update", report);
    this.sends.push(now);
    for (const edge of this.edges) if (edge.sent === null) edge.sent = now;
  }

  private predictTo(now: number) {
    if (this.derelict === null) this.pilot.predict(this.predicted, now);
  }

  /** The newest ship_state of this ship that has reached the client: the scene keeps only that one each frame. */
  private newest(): ShipStateEvent | null {
    let best: ShipStateEvent | null = null;
    for (const message of this.wire.arrived(this.lastFrame)) {
      if (message.op !== "ship_state") continue;
      const event = message.d as ShipStateEvent;
      if (event.shipId !== this.shipId) continue;
      if (!best || event.context > best.context || event.context === best.context && (event.at > best.at || event.at === best.at && event.ack >= best.ack)) best = event;
    }
    return best;
  }

  private reconcile(event: ShipStateEvent, now: number) {
    const placed = event.context !== this.pilot.context;
    if (event.context >= this.pilot.context && event.at >= this.authoritativeAt) {
        this.inCombat = event.inCombat;
    }
    const steered = event.derelict !== null || this.derelict !== null;
    this.predictTo(now);
    const before = cloneState(this.pilot.state);
    const adopt = steered || event.pilotId !== this.selfId;
    if (!this.pilot.reconcile(event, event.derelict !== null ? event.at : now, adopt)) return;
    this.derelict = event.derelict;
    this.authoritativeAt = event.at;
    if (placed) this.reports.clear();
    if (placed && event.corrected) this.corrections++;
    if ((placed && !event.corrected) || steered) {
      this.predicted = IDLE_INPUT;
      this.samples.reset();
      this.mask = 0;
    }
    const after = this.pilot.state;
    this.rebases.push({ at: now, position: distance(before.position, after.position), velocity: distance(before.velocity, after.velocity), speed: speedOf(after) });
  }
}

/** The direction of region `id`'s Warp aim, its planet, from `position`. */
const aimFrom = (id: string, position: Vec3): Vec3 => normalize(sub(SOL.bodies.find(body => body.id === id)!.position, position));
const earth = SOL_REGION_EDGES.find(edge => edge.regionId === "EARTH")!, luna = SOL_REGION_EDGES.find(edge => edge.regionId === "LUNA")!;
/** Open space just outside Earth's core on its far side from the Moon's, Mars clear of the Moon on the nose. */
const OUTSIDE = add(earth.center, scale(normalize(sub(earth.center, luna.center)), earth.radius + 5000));

export interface Flight {
  h: Harness;
  client: ScriptedClient;
  shard: SystemShard;
  ship: SystemShard["ships"] extends Map<string, infer S> ? S : never;
  wire: Wire;
  pilot: FlightClient;
}

/**
 * Ada at the helm of her starter ship in open space, the Pilot a client would build from her first ship_state: at the
 * hull's full speed and throttle, nose toward Mars, unless `speed` says otherwise.
 */
export async function startFlight(options: { speed?: number; position?: Vec3; latency?: { up: number; down: number } } = {}): Promise<Flight> {
  const h = await startSystem();
  const client = await h.newPlayer("Ada"), shipId = grantShip(h.db, client.id);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.dev("system.helm");
  const shard = h.shard<SystemShard>(EARTH), ship = shard.ships.get(shipId)!;
  const stage = (speed = ship.stats.maxSpeed, position: Vec3 = OUTSIDE) => {
    client.dev("system.teleport", { position, forward: aimFrom("MARS", position), speed });
    ship.state.throttle = speed / ship.stats.maxSpeed;
    // The throttle set by hand goes out as a placement of the shard's own: a pilot is never handed their flight back.
    shard["placed"](ship);
  };
  stage(options.speed, options.position);
  h.advance(TICK_MS);
  const wire = new Wire(h, client, options.latency);
  // A real connection syncs its clock with the gateway (ping, pong, clock_ack) before it flies, so the shard knows when each sample was sent and not just when
  // it arrived. The client and the server share this clock, so the offset it learns is none.
  wire.direct(() => {
    client.send("ping", { clientTime: h.clock });
    client.send("clock_ack", { probeId: client.take("pong").probeId, queuedMs: 0 });
  });
  const pilot = new FlightClient(wire, shipId, ship.stats, client.id);
  return { h, client, shard, ship, wire, pilot };
}

/** Runs `frames` (client times, ms) through the client. */
export function fly(flight: Flight, times: readonly number[]) {
  for (const at of times) flight.pilot.frame(at);
}

/** How far the shard's state is from the report it took, and how many reports it refused. */
export interface Settled { position: number; velocity: number; speed: number; throttle: number; nose: number; corrections: number }

/**
 * Lets the world settle (the controls as they stand, frames at 60 fps with jitter) for `seconds`, then takes one frame at
 * a shard tick: the shard's state against the report of the pilot's it holds.
 */
export function settle(flight: Flight, seconds: number, seed = 7): Settled {
  const { pilot, ship, wire } = flight;
  fly(flight, frameTimes(60, seconds, seed, flight.h.clock + 1));
  pilot.frame(wire.nextTick);
  const own = pilot.reports.get(ship.seq);
  if (!own) throw new Error(`the shard holds report ${ship.seq} of context ${ship.context}, which the pilot never sent in its context ${pilot.pilot.context}`);
  return {
    position: distance(own.position, ship.state.position), velocity: distance(own.velocity, ship.state.velocity),
    speed: Math.abs(speedOf(own) - speedOf(ship.state)), throttle: Math.abs(own.throttle - ship.state.throttle),
    nose: distance(forwardOf(own.orientation), forwardOf(ship.state.orientation)), corrections: pilot.corrections,
  };
}
