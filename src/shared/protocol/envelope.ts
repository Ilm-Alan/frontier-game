// The wire envelope and the validation primitives every protocol module builds its ops from.
// Client → server `{ op, seq, t, d }`; server → client frames `{ sseq, t, epoch?, m: [[op, d], …] }`. Every client
// payload is checked exactly, primitive by primitive, before anything acts on it: arrays, boxed or coercible values,
// missing required fields and unknown fields are never commands.
import type { MotionBatch } from "./entities";
import { decodeMotionWire, encodeMotionWire } from "./motion-wire";

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

interface ClientMessage<T = unknown> {
  op: string;
  /** Strictly increasing per connection; a command's `command_result.ack`. */
  seq: number;
  /** The client's action time (ms), before outbound pacing; converted with the `ping` / `clock_ack` offset. */
  t: number;
  d: T;
}
/**
 * One server WebSocket message: the ops a client got from one batch (a shard's delivery, an arrival), in order.
 * The ops are numbered `sseq`, `sseq + 1`, … and were sent at `t`; `epoch` comes with a connection's first frame.
 */
export interface ServerFrame {
  /** Per-connection sequence number of the first op. */
  sseq: number;
  /** Server time (ms) when sent. */
  t: number;
  /** Changes when the gateway restarts: a client seeing a new epoch drops what it holds. */
  epoch?: string;
  /** `[op, d]` each. */
  m: [string, unknown][];
}

/** An encoded ordinary op, or compact motion bytes carried as base64 across JSON authority streams. */
export type FrameOp = string | { readonly motion: string };
/** Motion-containing batches are true binary WebSocket messages; ordinary batches remain JSON text. */
export type ServerWire = string | Uint8Array<ArrayBuffer>;

/** Immutable dispatch owned by the transport; only the socket edge assembles its text or binary wire frame. */
export interface OutboundFrame {
  readonly sseq: number;
  readonly t: number;
  readonly epoch: string | null;
  readonly ops: readonly FrameOp[];
}

/** Conservative retained-memory accounting, not network bytes: UTF-16 strings plus frame, array and op overhead. */
export function outboundFrameBytes(frame: OutboundFrame): number {
  let bytes = 128 + (frame.epoch === null ? 0 : 2 * frame.epoch.length);
  for (const op of frame.ops) bytes += typeof op === "string" ? 32 + 2 * op.length : 64 + 2 * op.motion.length;
  return bytes;
}

/** A client payload validator: true only for an exact, well-typed payload. */
type Validator = (d: Record<string, unknown>) => boolean;
/** A module's client ops and their validators (entities.ts ENTITY_COMMANDS, zone.ts, space.ts). */
export type Commands = Readonly<Record<string, Validator>>;

/** Why a command was refused. Modules add their own reasons (any upper-case id); these are the shared ones. */
export const COMMAND_REASONS = [
  "INVALID_INPUT", "INVALID_TARGET", "WRONG_SCENE", "NOT_ALLOWED", "BUSY", "TRANSFERRING",
  "NOT_IN_PARTY", "PARTY_UNAVAILABLE", "ALREADY_INVITED", "INVITATION_EXPIRED", "LEADER_ONLY", "RATE_LIMITED", "NO_SUCH_CAPTAIN",
  "FRIENDS_FULL", "FRIEND_SELF", "ALREADY_FRIENDS", "FRIEND_ALREADY_REQUESTED", "SHARD_UNAVAILABLE",
] as const;
type CommandReason = (typeof COMMAND_REASONS)[number] | (string & {});
/** The reason an Error thrown by a handler names (`throw new Error("ON_COOLDOWN")`), else INVALID_INPUT. */
export function commandReason(error: unknown): CommandReason {
  return error instanceof Error && /^[A-Z][A-Z0-9_]*$/.test(error.message) ? error.message : "INVALID_INPUT";
}
/** The answer to a command, `ack` its `seq`. Modules add their own fields (a cast's action id and times). */
export interface CommandResult {
  ack: number;
  status: "APPLIED" | "QUEUED" | "REJECTED";
  reason?: CommandReason;
  [field: string]: unknown;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
/** Exactly the `required` keys, plus any of the `optional` ones, and nothing else. */
export function shape(d: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean {
  for (const key of required) if (!Object.hasOwn(d, key)) return false;
  for (const key of Object.keys(d)) if (!required.includes(key) && !optional.includes(key)) return false;
  return true;
}
/** A non-empty string of at most `max` characters. */
export const text = (value: unknown, max = 128): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;
/** An id: upper-case letters, digits, underscores, dashes or colons, at most 64 characters (content ids, uuids). */
export const id = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_:-]{1,64}$/.test(value);
/** A positive safe integer up to `max`. */
export const count = (value: unknown, max = 1000): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= max;
export const finite = (value: unknown, limit = Infinity): value is number =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
export const bool = (value: unknown): value is boolean => typeof value === "boolean";
export const oneOf = <T extends string>(value: unknown, options: readonly T[]): value is T =>
  typeof value === "string" && (options as readonly string[]).includes(value);
/** An array of `length` finite numbers each below `limit` in magnitude. */
export function vector(value: unknown, length: number, limit = 100_000): value is number[] {
  return Array.isArray(value) && value.length === length && value.every((n) => finite(n) && Math.abs(n) < limit);
}
/** Present and valid, or absent. */
export const optional = (d: Record<string, unknown>, key: string, valid: (value: unknown) => boolean) =>
  !Object.hasOwn(d, key) || valid(d[key]);

/**
 * JSON with wire precision: numbers to 2 decimals, except positions, orientations, paths, airborne commitments and the
 * throttle of a ship's flight state (6), with its velocity, drift, spin and attitude whole (and a pilot's flight sample's attitude). A peer that rebases on a flight state has to fly on from it as the shard does: a throttle or
 * velocity rounded to hundredths sets a different steady speed (a hundredth of throttle is a metre and a half a second), and one rounded to millionths
 * is a vector a fraction short of the hull's maximum, which Warp's readiness (an exact maximum) would read as not at speed.
 * Committed `flightPath` rides retain full precision for continuous route clocks.
 */
export function encodeMessage(message: unknown): string {
  const precise = new WeakSet<object>();
  const whole = new WeakSet<object>();
  let travel: WeakSet<object> | undefined;
  return JSON.stringify(message, function (this: object, key, value: unknown) {
    if (value !== null && typeof value === "object" && (key === "flightPath" || travel?.has(this))) {
      travel ??= new WeakSet<object>();
      travel.add(value);
    }
    // A flight state's attitude and a pilot's flight sample's go whole, like the velocity they steer: the shard and the pilot must take the same
    // nose, or a millionth of an angle is a ten-thousandth of a metre a second of drift at full speed.
    if (key === "orientation" && Array.isArray(value) && (precise.has(this) || "input" in this && "seq" in this && "context" in this)) whole.add(value);
    else if ((key === "orientation" || key === "position" || key === "airborneVelocity") && Array.isArray(value)) precise.add(value);
    if (key === "state" && value !== null && typeof value === "object" && "throttle" in value && "spin" in value) precise.add(value);
    if ((key === "velocity" || key === "drift" || key === "spin") && Array.isArray(value) && precise.has(this)) whole.add(value);
    if (key === "path" && Array.isArray(value))
      for (const point of value) if (Array.isArray(point)) precise.add(point);
    // A placed piece's numbers go precise: a wall's grid runs in quarters from a corner and a piece's width in
    // hundredths, so its centre may sit on a thousandth, and the rules (shared/interior.ts) judge it on its grid.
    if (value !== null && typeof value === "object" && "item" in value && "room" in value && "turn" in value) precise.add(value);
    if (key === "at" && Array.isArray(value) && precise.has(this)) precise.add(value);
    if (typeof value === "number") {
      if (travel?.has(this) || whole.has(this)) return value;
      const scale = precise.has(this) ? 1_000_000 : 100;
      return Math.round(value * scale) / scale;
    }
    return value;
  });
}
/** Pack once at authority; base64 keeps bounded JSON IPC queues from retaining expanded numeric arrays. The hot combat events arrive already packed as rows (packed.ts). */
export function encodePayload(op: string, d: unknown): string {
  if (op !== "entity_motion") return encodeMessage(d);
  const bytes = encodeMotionWire(d as MotionBatch);
  if (bytes.toBase64) return bytes.toBase64();
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
/** One op of a server frame, its payload already encoded with `encodePayload`. */
export const frameOp = (op: string, encoded: string): FrameOp =>
  op === "entity_motion" ? { motion: encoded } : `[${JSON.stringify(op)},${encoded}]`;

const frameEncoder = new TextEncoder();
const frameDecoder = new TextDecoder("utf-8", { fatal: true });
export const FRAME_MAGIC = 0x014d5246;

/** A server frame of ops built with `frameOp`; `epoch` on a connection's first frame only. */
export function serverFrame(sseq: number, t: number, epoch: string | null, ops: readonly FrameOp[]): ServerWire {
  const hasMotion = ops.some(op => typeof op !== "string");
  const encodedOps = hasMotion
    ? ops.map(op => typeof op === "string" ? op : '["entity_motion",null]').join(",")
    : ops.join(",");
  const metadata = `{"sseq":${sseq},"t":${Math.round(t * 100) / 100},${epoch === null ? "" : `"epoch":${JSON.stringify(epoch)},`}"m":[${encodedOps}]}`;
  if (!hasMotion) return metadata;
  const motions: Uint8Array[] = [];
  let motionBytes = 0;
  for (const op of ops) {
    if (typeof op === "string") continue;
    const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(op.motion) : Uint8Array.from(atob(op.motion), c => c.charCodeAt(0));
    motions.push(bytes);
    motionBytes += 4 + bytes.byteLength;
  }
  const json = frameEncoder.encode(metadata);
  const wire = new Uint8Array(8 + json.byteLength + motionBytes);
  const view = new DataView(wire.buffer);
  view.setUint32(0, FRAME_MAGIC, true);
  view.setUint32(4, json.byteLength, true);
  wire.set(json, 8);
  let offset = 8 + json.byteLength;
  for (const bytes of motions) {
    view.setUint32(offset, bytes.byteLength, true);
    wire.set(bytes, offset + 4);
    offset += 4 + bytes.byteLength;
  }
  return wire;
}

/** Metadata-only observers embed this self-contained parser without allocating peer motion samples. */
export function readServerFrameHeader(input: string | ArrayBuffer | ArrayBufferView, decoder?: TextDecoder): {
  frame: ServerFrame; bytes: Uint8Array | null; view: DataView | null; offset: number;
} {
  let bytes: Uint8Array | null = null, view: DataView | null = null, offset = 0;
  let metadata: string;
  if (typeof input === "string") metadata = input;
  else {
    bytes = ArrayBuffer.isView(input)
      ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      : new Uint8Array(input);
    if (bytes.byteLength < 8) throw new TypeError("Truncated server frame header");
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(0, true) !== FRAME_MAGIC) throw new TypeError("Invalid server frame magic");
    const metadataLength = view.getUint32(4, true);
    if (metadataLength > bytes.byteLength - 8) throw new TypeError("Truncated server frame metadata");
    offset = 8 + metadataLength;
    metadata = (decoder ?? new TextDecoder("utf-8", { fatal: true })).decode(bytes.subarray(8, offset));
  }
  const frame: unknown = JSON.parse(metadata);
  if (frame === null || typeof frame !== "object" || Array.isArray(frame) ||
    !("sseq" in frame) || typeof frame.sseq !== "number" || !Number.isSafeInteger(frame.sseq) || frame.sseq < 1 ||
    !("t" in frame) || typeof frame.t !== "number" || !Number.isFinite(frame.t) ||
    ("epoch" in frame && typeof frame.epoch !== "string") || !("m" in frame) || !Array.isArray(frame.m))
    throw new TypeError("Invalid server frame metadata");
  for (const entry of frame.m)
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string")
      throw new TypeError("Invalid server frame op");
  return { frame: frame as ServerFrame, bytes, view, offset };
}

/** Decode text or FRM1 binary frames, replacing motion placeholders in their original op order. Rows stay packed: a connection's `Rows` reads them in order (packed.ts). */
export function decodeServerFrame(input: string | ArrayBuffer | ArrayBufferView): ServerFrame {
  const header = readServerFrameHeader(input, frameDecoder);
  if (!header.bytes) return header.frame;
  const { frame, bytes } = header, view = header.view!;
  let offset = header.offset;
  for (const entry of frame.m) {
    if (entry[0] !== "entity_motion") continue;
    if (entry[1] !== null) throw new TypeError("Invalid server frame motion placeholder");
    if (bytes.byteLength - offset < 4) throw new TypeError("Missing server frame motion block");
    const length = view.getUint32(offset, true);
    offset += 4;
    if (length > bytes.byteLength - offset) throw new TypeError("Truncated server frame motion block");
    entry[1] = decodeMotionWire(bytes.subarray(offset, offset + length));
    offset += length;
  }
  if (offset !== bytes.byteLength) throw new TypeError("Trailing server frame bytes");
  return frame as unknown as ServerFrame;
}

/** The envelope of a client message, before its payload is checked. */
export function validEnvelope(message: unknown): message is ClientMessage<Record<string, unknown>> {
  return isRecord(message) && typeof message.op === "string" && message.op.length > 0 && message.op.length <= 64 &&
    typeof message.seq === "number" && Number.isSafeInteger(message.seq) && message.seq >= 1 &&
    finite(message.t) && isRecord(message.d) && Object.keys(message).length === 4;
}
