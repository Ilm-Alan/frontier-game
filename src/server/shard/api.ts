// The authority contract is independent of in-process calls or framed process streams.
import type { SqlDatabase } from "../persistence/types";
import type { AnalyticsEvent, RecordedEvent } from "../analytics/events";
import type { Arrival, ShardAddress } from "../../shared/protocol/entities";

export type { Arrival, ShardAddress };
export type LeaveReason = "DISCONNECT" | "TRANSFER" | "LOGOUT";
/** What the gateway's clock sync knows about a command: when the client sent it (server ms) and the one-way latency. */
export interface CommandMeta { sentAt: number; latency: number }
/** A dev op a shard answers (`zone.<name>` / `system.<name>`), described for the sandbox panels; `inert`: it only moves or reads. */
export interface DevOpInfo { name: string; args: string; inert: boolean }

/** Pad boarding is authorized by the live ship authority, not the station's cached window feed. */
export interface ShipBoardingRequest {
  id: string;
  requestId: number;
  ownerId: string;
  shipId: string;
  zoneId: string;
}

/** What a shard is given. */
export interface ShardEnv {
  address: ShardAddress;
  db: SqlDatabase;
  dev: boolean;
  /** The server clock (ms), the same in the gateway and every shard process. */
  now(): number;
  /** Restart-independent epoch milliseconds, for persisted deadlines (not simulation). */
  wallNow(): number;
  /** To one character's socket. The payload is encoded on the wire as `encodePayload` does. */
  send(characterId: string, op: string, d: unknown): void;
  /** Hands the character to another shard. Call after persisting; the gateway calls `leave(id, "TRANSFER")` next. */
  transfer(characterId: string, to: ShardAddress, arrival: Arrival): void;
  /**
 * To the gateway. `window` ({ zoneId, ships }) goes to `ZONE:<zoneId>`'s feed; `party_vitals` and `party_loot` ({ id, … })
 * to the character's other party members' sockets; `party_quests` ({ id, quests }, from the character's own shard) to
 * their party's `party_sync`; any other topic to every other shard's `feed(topic, d)`.
 */
  publish(topic: string, d: unknown): void;
  /** The character's current party, themselves included (just themselves when solo). */
  party(characterId: string): readonly string[];
  /** A gameplay analytics event (analytics/events.ts), stamped with the time and this shard; sent with the handler's output. */
  record(event: AnalyticsEvent): void;
}

/** What a shard implements. */
export interface Shard {
  /** Load and place the character; answer with a `session_ready`. */
  join(characterId: string, arrival: Arrival): void;
  /** Take the character out; persist it before returning. */
  leave(characterId: string, reason: LeaveReason): void;
  /** A client op (anything the gateway does not answer itself), `seq` its sequence number for `command_result`. */
  command(characterId: string, op: string, d: Record<string, unknown>, seq: number, meta: CommandMeta): void;
  tick(now: number, dt: number): void;
  /** From the gateway: window ships, `party` ({ id, members }) changes, other shards' topics. */
  feed(topic: string, d: unknown): void;
  /** Persist everyone. */
  shutdown(): void;
  /** The dev ops this shard answers (`--dev`). */
  devOps?(): DevOpInfo[];
}

/** A shard kind's module (`src/server/zone/index.ts`, `src/server/system/index.ts` export `shard`). */
export interface ShardModule {
  /** `CREATE TABLE IF NOT EXISTS …` statements this shard needs, the character tables it uses included. */
  schema: readonly string[];
  create(env: ShardEnv): Shard;
}

/** Gateway → shard. */
export type ToShard =
  | { t: "join"; id: string; arrival: Arrival }
  | { t: "leave"; id: string; reason: LeaveReason }
  | { t: "command"; id: string; op: string; d: Record<string, unknown>; seq: number; meta: CommandMeta }
  | { t: "feed"; topic: string; d: unknown }
  | { t: "party"; id: string; members: string[] }
  | { t: "shutdown" };
/** Shard → gateway. `send` carries its payload already encoded. */
export type FromShard =
  | { t: "ready"; devOps: DevOpInfo[] }
  | { t: "send"; id: string; op: string; d: string }
  | { t: "transfer"; id: string; to: ShardAddress; arrival: Arrival }
  | { t: "publish"; topic: string; d: unknown }
  | { t: "left"; id: string; reason: LeaveReason }
  | { t: "joined"; id: string }
  | { t: "analytics"; events: RecordedEvent[] }
  | { t: "stopped" };
