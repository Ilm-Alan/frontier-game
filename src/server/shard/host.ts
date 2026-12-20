// Shared shard execution and the in-process host. Dedicated authority processes use the same ordered messages
// through the framed Unix stream in process-host.ts; simulation has no transport dependency.
import type { SqlDatabase } from "../persistence/types";
import { encodePayload } from "../../shared/protocol/envelope";
import { shardKey, TICK_MS } from "../../shared/protocol/entities";
import type { DevOpInfo, FromShard, Shard, ShardAddress, ShardEnv, ShardModule, ToShard } from "./api";
import type { RecordedEvent } from "../analytics/events";

/**
 * Runs a shard: builds its env, applies gateway messages, and hands back what it emits in order. Emissions queue while
 * the shard runs and leave only after it returns, so a gateway reacting to one (a transfer calling `leave`) never
 * re-enters a shard mid-handler.
 */
export class ShardRunner {
  readonly shard: Shard;
  private readonly parties = new Map<string, readonly string[]>();
  private readonly queue: FromShard[] = [];
  private depth = 0;
  private flushing = false;
  private lastTick: number;
  /** The last payload encoded, so a broadcast loop encodes its one payload once. */
  private lastSent: { op: string; d: unknown; encoded: string } | null = null;
  /** Analytics recorded since the last delivery, sent at its end as one message. */
  private recorded: RecordedEvent[] = [];

  constructor(readonly address: ShardAddress, module: ShardModule, options: { db: SqlDatabase; dev: boolean; now(): number; wallNow?(): number },
    private readonly deliver: (messages: FromShard[]) => void) {
    const wallNow = options.wallNow ?? Date.now, place = shardKey(address);
    const env: ShardEnv = {
      address, db: options.db, dev: options.dev, now: options.now, wallNow,
      send: (id, op, d) => {
        if (this.lastSent?.op !== op || this.lastSent.d !== d) this.lastSent = { op, d, encoded: encodePayload(op, d) };
        this.emit({ t: "send", id, op, d: this.lastSent.encoded });
      },
      transfer: (id, to, arrival) => this.emit({ t: "transfer", id, to, arrival }),
      publish: (topic, d) => this.emit({ t: "publish", topic, d }),
      party: (id) => this.parties.get(id) ?? [id],
      record: (event) => {
        this.recorded.push({ ...event, at: wallNow(), place });
        if (this.depth === 0) this.flush();
      },
    };
    this.lastTick = options.now();
    this.shard = this.run(() => module.create(env));
    this.queue.push({ t: "ready", devOps: this.shard.devOps?.() ?? [] });
    this.flush();
  }
  /** Queues an emission; one made outside any handler (a test driving the shard directly) goes at once. */
  private emit(message: FromShard) {
    this.queue.push(message);
    if (this.depth > 0) return;
    this.lastSent = null;
    this.flush();
  }
  handle(message: ToShard) {
    this.run(() => {
      switch (message.t) {
        case "join": {
          const first = this.queue.length;
          try {
            this.shard.join(message.id, message.arrival);
            // The first snapshot packet can reach its client before later packets drain.
            this.queue.splice(first, 0, { t: "joined", id: message.id });
          } catch (error) {
            // A shard that cannot place a character hands it back rather than holding a socket nobody answers.
            console.error(`${shardKey(this.address)} could not join ${message.id}:`, error);
            this.queue.push({ t: "left", id: message.id, reason: "DISCONNECT" });
          }
          return;
        }
        case "leave":
          try {
            this.shard.leave(message.id, message.reason);
          } finally {
            this.queue.push({ t: "left", id: message.id, reason: message.reason });
          }
          return;
        case "command": return this.shard.command(message.id, message.op, message.d, message.seq, message.meta);
        case "feed": return this.shard.feed(message.topic, message.d);
        case "party":
          if (message.members.length > 1) this.parties.set(message.id, message.members);
          else this.parties.delete(message.id);
          return this.shard.feed("party", { id: message.id, members: message.members });
        case "shutdown":
          this.shard.shutdown();
          this.queue.push({ t: "stopped" });
          return;
      }
    });
  }
  tick(now: number) {
    const dt = Math.min(0.25, Math.max(0, (now - this.lastTick) / 1000));
    this.lastTick = now;
    this.run(() => this.shard.tick(now, dt));
  }
  private run<T>(body: () => T): T {
    this.depth++;
    try {
      return body();
    } catch (error) {
      console.error(`${shardKey(this.address)}:`, error);
      return undefined as T;
    } finally {
      this.depth--;
      this.lastSent = null;
      if (this.depth === 0) this.flush();
    }
  }
  private flush() {
    if (this.flushing) return;
    this.flushing = true;
    try {
      // What moves a character goes out after everything else the same call emitted (the command's own result, say):
      // the gateway drops a character's messages once its leave starts. A transfer moves one, and so does a ship boarding
      // the shard asks for, which the gateway answers with the journey aboard. Analytics go first, inside the session a `left` ends.
      while (this.queue.length || this.recorded.length) {
        if (this.recorded.length) this.queue.unshift({ t: "analytics", events: this.recorded.splice(0) });
        this.deliver(this.queue.splice(0).sort((a, b) => moves(a) - moves(b)));
      }
    } finally {
      this.flushing = false;
    }
  }
}

const moves = (message: FromShard): number => Number(message.t === "transfer" || message.t === "publish" && message.topic === "ship_visit_board");

/** The gateway's side of a shard, wherever it runs. */
export interface ShardHost {
  readonly address: ShardAddress;
  readonly key: string;
  /** Resolves with the shard's dev ops once it is running. */
  readonly ready: Promise<DevOpInfo[]>;
  post(message: ToShard): void;
  /** Persists everyone and stops. */
  stop(): Promise<void>;
}
/** Takes one delivery of a shard's messages, in order: everything one handler or tick emitted. */
type Receiver = (host: ShardHost, messages: FromShard[]) => void;

/** A shard in the gateway's process. Ticked by `tick` (the harness's clock), or every TICK_MS when `autoTick`. */
export class InProcessHost implements ShardHost {
  readonly key: string;
  readonly ready: Promise<DevOpInfo[]>;
  private readonly runner: ShardRunner;
  private readonly interval: Timer | undefined;
  private readonly now: () => number;
  constructor(readonly address: ShardAddress, module: ShardModule,
    options: { db: SqlDatabase; dev: boolean; now(): number; wallNow?(): number; autoTick: boolean }, receive: Receiver) {
    this.key = shardKey(address);
    this.now = options.now;
    let devOps: DevOpInfo[] = [];
    this.runner = new ShardRunner(address, module, options, (messages) => {
      for (const message of messages) if (message.t === "ready") devOps = message.devOps;
      receive(this, messages);
    });
    this.ready = Promise.resolve(devOps);
    this.interval = options.autoTick ? setInterval(() => this.tick(), TICK_MS) : undefined;
  }
  get shard() {
    return this.runner.shard;
  }
  post(message: ToShard) {
    this.runner.handle(message);
  }
  tick() {
    this.runner.tick(this.now());
  }
  async stop() {
    clearInterval(this.interval);
    this.runner.handle({ t: "shutdown" });
  }
}

