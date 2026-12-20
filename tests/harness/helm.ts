// Scripted helm flies its own ship and reports it, as the game client does; shard states rebase it only across contexts.
import { IDLE_INPUT, type FlightInput, type FlightState } from "../../src/shared/flight";
import { flightPathState } from "../../src/shared/flight-path";
import { Pilot, SAMPLE_MS } from "../../src/shared/pilot";
import type { ServerEvents, SessionReady, ShipStateEvent } from "../../src/shared/protocol";
import { rideRollOf, RollPilot } from "../../src/shared/ride-roll";
import { SOL, SOL_WORLD } from "../../src/shared/space";
import type { ScriptedClient } from "./client";

export class Helm {
  private pilot: Pilot | null = null;
  /** Only on a committed ride: the pilot's roll, the one control it leaves them. */
  private rolling: RollPilot | null = null;
  private session: SessionReady | null = null;
  private read = 0;
  private flightPath: ShipStateEvent["flightPath"] = null;
  private clock = 0;
  private heldInput: FlightInput = { ...IDLE_INPUT };
  /** Without an explicit server clock, received frame/state timestamps keep existing harness helpers in sync. */
  constructor(private readonly client: ScriptedClient, private readonly advance: (ms: number) => void, private readonly now?: () => number) {}

  /** The predicted ship now, or the committed travel path at the authoritative clock with the pilot's roll on it. */
  get state(): FlightState {
    const pilot = this.sync();
    if (!this.flightPath) return pilot.state;
    this.rolling?.predict(this.heldInput, this.now?.() ?? this.clock);
    return flightPathState(this.flightPath, this.now?.() ?? this.clock, this.rolling?.state);
  }
  /** Flies under `input` for `ms`, reporting each heartbeat, as the client does. */
  fly(input: Partial<FlightInput>, ms: number) {
    let pilot = this.sync();
    let controls = { ...IDLE_INPUT, ...input };
    for (let elapsed = 0; elapsed < ms; elapsed += SAMPLE_MS) {
      const step = Math.min(SAMPLE_MS, ms - elapsed), at = this.now?.() ?? this.clock;
      const context = pilot.context, session = this.session;
      // A committed ride takes roll alone.
      const flying = this.flightPath ? this.rolling : pilot, sent = this.flightPath ? { ...IDLE_INPUT, roll: controls.roll } : controls;
      if (flying) {
        flying.predict(this.heldInput, at);
        this.client.send("flight_update", flying.report(sent));
        this.heldInput = sent;
        flying.predict(sent, at + step);
      }
      this.advance(step);
      this.clock = Math.max(this.clock, at + step);
      pilot = this.sync();
      if (pilot.context !== context || this.session !== session) controls = { ...IDLE_INPUT };
    }
  }

  /** Every shard state is read; transfers and reconnects create a fresh pilot, and a new context takes the shard's state. */
  private sync(): Pilot {
    const session = this.client.session;
    this.clock = Math.max(this.clock, this.client.received.at(-1)?.t ?? 0, this.now?.() ?? 0);
    if (session !== this.session || !this.pilot) {
      const space = session?.space;
      if (!space) throw new Error(`${this.client.name} is not at a helm`);
      this.session = session;
      this.clock = Math.max(this.clock, space.state.at);
      this.pilot = new Pilot(SOL, space.stats, SOL_WORLD, space.state.state, space.state.context, space.state.at);
      this.pilot.reconcile(space.state, space.state.at);
      this.heldInput = { ...IDLE_INPUT };
      this.flightPath = space.state.flightPath;
      this.rolling = this.ride(space.state, space.state.at);
      this.read = this.client.received.map((m) => m.op).lastIndexOf("session_ready") + 1;
    }
    for (; this.read < this.client.received.length; this.read++) {
      const { op, d } = this.client.received[this.read]!;
      if (op === "ship_state") {
        const event = d as ServerEvents["ship_state"];
        if (event.shipId !== this.session!.space!.ship.id) continue;
        this.clock = Math.max(this.clock, event.at);
        const now = event.flightPath ? event.at : this.now?.() ?? this.clock;
        const placed = event.context !== this.pilot.context, wasRiding = this.flightPath !== null;
        // Free flight leaves the attitude to the pilot, flown up to now; a route or another captain's helm takes the shard's.
        if (!event.flightPath) this.pilot.predict(this.heldInput, now);
        if (!this.pilot.reconcile(event, now, event.flightPath !== null || event.pilotId !== this.client.id)) continue;
        if (placed || wasRiding !== (event.flightPath !== null)) this.heldInput = { ...IDLE_INPUT };
        this.flightPath = event.flightPath;
        if (!event.flightPath) this.rolling = null;
        else if (!this.rolling || placed) this.rolling = this.ride(event, this.now?.() ?? this.clock);
        else this.rolling.reconcile({ state: rideRollOf(event.flightPath, event.state, event.at), context: event.context, ack: event.ack, input: event.input, at: event.at }, this.now?.() ?? this.clock, event.pilotId !== this.client.id);
      }
      if (op === "flight_tuning") this.pilot.stats = (d as ServerEvents["flight_tuning"]).stats;
    }
    return this.pilot;
  }

  private ride(event: ShipStateEvent, now: number): RollPilot | null {
    if (!event.flightPath) return null;
    const roll = rideRollOf(event.flightPath, event.state, event.at);
    const rolling = new RollPilot(SOL, this.pilot!.stats, SOL_WORLD, roll, event.context, event.at);
    rolling.reconcile({ state: roll, context: event.context, ack: event.ack, input: event.input, at: event.at }, now);
    return rolling;
  }
}
