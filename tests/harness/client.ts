// A scripted client that speaks the real protocol (text and binary frames) and keeps the replicated view a game client
// would: its session, its own entity, and every entity in its interest with decoded motion.
import { decodeServerFrame, encodeMessage, serverFrame, type CommandResult, type OutboundFrame } from "../../src/shared/protocol/envelope";
import type {
  ClientCommands, ControlledMotion, Entity, Motion, MotionBatch, MotionUpdate, ServerEvents, SessionReady, ShardAddress,
} from "../../src/shared/protocol/entities";
import { MotionDecoder, walkMotion, walkSample } from "../../src/shared/protocol/entities";
import { mergeShipState, type ShipStateEvent } from "../../src/shared/protocol/space";
import { Rows } from "../../src/shared/protocol/packed";

interface Received<K extends keyof ServerEvents = keyof ServerEvents> { op: K; d: ServerEvents[K]; sseq: number; t: number; epoch: string }
type Op = keyof ServerEvents;
/** How the client reaches the gateway: directly in-process, or a real WebSocket. */
export interface Transport { send(text: string): void; close(): void }

export class ScriptedClient {
  /** Every message received, in order. */
  readonly received: Received[] = [];
  /** Entities in this client's interest (its own entity excluded), as replicated. */
  readonly view = new Map<string, Entity>();
  session: SessionReady | null = null;
  /** The shard holding this character, from `shard_changed` / `session_ready`. */
  shard: ShardAddress | null = null;
  /** Its own entity as last placed by the server (snapshot, placement). */
  self: Entity | null = null;
  movement: ControlledMotion | null = null;
  /** Set when the server closed the connection (`disconnect`, or the transport closed). */
  closed: { reason: string } | null = null;
  private seq = 0;
  private readonly consumed = new WeakSet<Received>();
  private readonly decoder = new MotionDecoder();
  private readonly submitted = new Map<number, MotionUpdate>();
  private shipState: ShipStateEvent | null = null;
  private readonly waiters = new Set<() => void>();
  /** The connection's epoch, from its first frame. */
  private epoch = "";
  /** The connection's names for the shard's refs, and its combat rows read with them. */
  private readonly rows = new Rows();
  transport!: Transport;
  constructor(readonly name: string, private readonly clock: () => number) {}

  /** The character id (from the first snapshot). */
  get id(): string {
    if (!this.self) throw new Error(`${this.name} has no session yet`);
    return this.self.id;
  }
  /** Sends a client op; returns its seq. */
  send<K extends keyof ClientCommands>(op: K, d: ClientCommands[K]): number;
  send(op: string, d: Record<string, unknown>): number;
  send(op: string, d: unknown): number {
    const seq = ++this.seq;
    if (op === "motion_update") this.submitted.set(seq, structuredClone(d as MotionUpdate));
    this.transport.send(JSON.stringify({ op, seq, t: this.clock(), d }));
    return seq;
  }
  /** Reports `motion` as the client walking does (`motion_update`), under the current movement context unless given one. */
  sendMotion(motion: Motion, contextId = this.movement!.contextId): number {
    return this.send("motion_update", { contextId, motion: walkSample(motion) });
  }
  /** Sends an op and returns its `command_result` (in-process: answered synchronously). */
  command<K extends keyof ClientCommands>(op: K, d: ClientCommands[K]): CommandResult;
  command(op: string, d: Record<string, unknown>): CommandResult;
  command(op: string, d: Record<string, unknown>): CommandResult {
    const seq = this.send(op, d);
    return this.find("command_result", (r) => r.ack === seq) ??
      fail(`${this.name}: no command_result for ${op} (seq ${seq}); received ${this.recentOps()}`);
  }
  /** Sends a dev op and returns its result (throws on ok:false). */
  dev(op: string, args: Record<string, unknown> = {}): unknown {
    const id = this.seq + 1;
    this.send("dev", { id, op, args });
    const result = this.find("dev_result", (r) => r.id === id) ?? fail(`${this.name}: no dev_result for ${op}`);
    if (!result.ok) throw new Error(`${op}: ${result.error}`);
    return result.result;
  }
  /** The next unconsumed message of `op` (matching `test`), consumed; throws when none has arrived. */
  take<K extends Op>(op: K, test?: (d: ServerEvents[K]) => boolean): ServerEvents[K] {
    return this.find(op, test) ?? fail(`${this.name}: no ${op} received; recent: ${this.recentOps()}`);
  }
  /** Whether an unconsumed `op` (matching `test`) has arrived, without consuming it. */
  has<K extends Op>(op: K, test?: (d: ServerEvents[K]) => boolean): boolean {
    return this.received.some((m) => !this.consumed.has(m) && m.op === op && (!test || test(m.d as ServerEvents[K])));
  }
  /** Waits (real time, for socket transports) for the next unconsumed `op`. */
  async next<K extends Op>(op: K, test?: (d: ServerEvents[K]) => boolean, timeoutMs = 3000): Promise<ServerEvents[K]> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = this.find(op, test);
      if (found) return found;
      if (Date.now() > deadline) fail(`${this.name}: timed out waiting for ${op}; recent: ${this.recentOps()}`);
      const { promise, resolve } = Promise.withResolvers<void>();
      this.waiters.add(resolve);
      setTimeout(resolve, 25);
      await promise;
      this.waiters.delete(resolve);
    }
  }
  /** Every message of `op` received so far (consumed or not). */
  all<K extends Op>(op: K): ServerEvents[K][] {
    return this.received.filter((m) => m.op === op).map((m) => m.d as ServerEvents[K]);
  }
  /** Skips everything received so far. */
  drain() {
    for (const message of this.received) this.consumed.add(message);
  }
  /** The replicated entity named `name` in view. */
  sees(name: string): Entity | undefined {
    return [...this.view.values()].find((entity) => entity.name === name);
  }
  close() {
    this.transport.close();
  }

  /** The in-process socket edge uses the same encoder as a native WebSocket adapter. */
  receiveFrame(frame: OutboundFrame) {
    this.receive(serverFrame(frame.sseq, frame.t, frame.epoch, frame.ops));
  }

  /** A server text or binary frame: each of its ops in order. */
  receive(input: string | ArrayBuffer | ArrayBufferView) {
    const frame = decodeServerFrame(input);
    this.epoch = frame.epoch ?? this.epoch;
    for (const [i, [op, raw]] of frame.m.entries()) {
      const d = this.rows.read(op, raw);
      let message = { op, d, sseq: frame.sseq + i, t: frame.t, epoch: this.epoch } as Received;
      if (op === "session_ready") this.shipState = (d as SessionReady).space?.state ?? null;
      else if (op === "shard_changed" || op === "disconnect") this.shipState = null;
      else if (op === "ship_state") this.shipState = d as ShipStateEvent;
      else if (op === "ship_state_delta") {
        if (!this.shipState) throw new Error("ship_state_delta before a ship state baseline");
        this.shipState = mergeShipState(this.shipState, d as ServerEvents["ship_state_delta"]);
        message = { ...message, op: "ship_state", d: this.shipState };
      }
      this.received.push(message);
      this.apply(message);
    }
    for (const wake of this.waiters) wake();
  }
  private apply({ op, d }: Received) {
    switch (op) {
      case "session_ready": {
        const session = d as SessionReady;
        this.session = session;
        this.shard = session.shard;
        this.self = session.player;
        this.movement = session.movement;
        this.submitted.clear();
        this.view.clear();
        this.decoder.clear();
        return;
      }
      case "shard_changed": {
        this.shard = (d as ServerEvents["shard_changed"]).to;
        this.view.clear();
        this.decoder.clear();
        return;
      }
      case "player_placed": {
        const placed = d as ServerEvents["player_placed"];
        this.self = placed.entity;
        this.movement = placed.movement;
        this.submitted.clear();
        this.view.clear();
        this.decoder.clear();
        return;
      }
      case "motion_ack": {
        const ack = d as ServerEvents["motion_ack"];
        const pending = this.submitted.get(ack.ack);
        for (const seq of this.submitted.keys()) if (seq <= ack.ack) this.submitted.delete(seq);
        if (!this.movement || ack.contextId !== this.movement.contextId) return;
        const motion = ack.motion ?? (pending?.contextId === ack.contextId ? JSON.parse(encodeMessage(walkMotion(pending.motion))) as Motion : null);
        if (!motion) return;
        this.movement = { ...this.movement, contextId: ack.contextId, asOf: ack.asOf, motion };
        if (this.self) this.self = { ...this.self, motion, asOf: ack.asOf };
        return;
      }
      case "entity_enter": {
        const { ref, entity } = d as ServerEvents["entity_enter"];
        this.view.set(entity.id, entity);
        this.decoder.enter(ref, entity);
        return;
      }
      case "entity_update": {
        const update = d as ServerEvents["entity_update"];
        const held = update.id === this.self?.id ? this.self : this.view.get(update.id);
        if (!held) return;
        Object.assign(held, update);
        if (update.motion) this.decoder.place(update.id, update.motion);
        return;
      }
      case "entity_leave":
        this.view.delete((d as ServerEvents["entity_leave"]).id);
        this.decoder.leave((d as ServerEvents["entity_leave"]).id);
        return;
      case "entity_motion":
        for (const sample of this.decoder.decode(d as MotionBatch)) {
          const held = this.view.get(sample.id);
          if (held) {
            held.motion = sample.motion;
            held.asOf = sample.asOf;
          }
        }
        return;
      case "combat_hit": {
        const hit = d as ServerEvents["combat_hit"];
        const target = hit.targetId === this.self?.id ? this.self : this.view.get(hit.targetId);
        if (target) target.shields = hit.shields;
        return;
      }
      case "disconnect":
        this.closed = { reason: (d as ServerEvents["disconnect"]).reason };
        return;
    }
  }
  private find<K extends Op>(op: K, test?: (d: ServerEvents[K]) => boolean): ServerEvents[K] | undefined {
    for (const message of this.received) {
      if (this.consumed.has(message) || message.op !== op || (test && !test(message.d as ServerEvents[K]))) continue;
      this.consumed.add(message);
      return message.d as ServerEvents[K];
    }
    return undefined;
  }
  private recentOps() {
    return this.received.slice(-12).map((m) => m.op).join(", ") || "nothing";
  }
}
function fail(message: string): never {
  throw new Error(message);
}
