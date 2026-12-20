import { outboundFrameBytes, type OutboundFrame } from "../../../shared/protocol/envelope";

export const PROXY_TOKEN_HEADER = "x-frontier-proxy-token";
export const PROXY_URL_HEADER = "x-frontier-proxy-url";
export const PROXY_PEER_HEADER = "x-frontier-proxy-peer";

export const SOCKET_LIMITS = Object.freeze({
  maxPayloadLength: 65536,
  idleTimeout: 60,
  backpressureLimit: 1048576,
  closeOnBackpressureLimit: true,
  /**
   * Each socket deflates what it is sent through its own 4 KB window, kept across frames: a frame mostly repeats the
   * op names, ids and ability ids of the last few, so a fight's frames go at about a quarter of their size. uWS names
   * that compressor by its memory a socket, 32 KB; its 4 KB one has a 512-byte window and only reached half. The
   * shared compressor, reset every frame, reached two thirds. Clients reset theirs each message: what they send is small.
   */
  perMessageDeflate: { compress: "32KB", decompress: "shared" } as const,
});
export const FANOUT_LIMITS = Object.freeze({
  batchBytes: 1024 * 1024,
  retainedBytes: 128 * 1024 * 1024,
  itemBytes: 8 * 1024 * 1024,
  pendingUpgrades: 4096,
  startupMs: 10_000,
  shutdownMs: 5000,
  upgradeMs: 10_000,
  closeMs: 100,
});

export type ToRoot =
  | { t: "authorize"; id: number; url: string; method: string; headers: [string, string][]; address: string }
  | { t: "cancel"; id: number }
  | { t: "open"; id: number }
  | { t: "message"; id: number; text: string }
  | { t: "close"; id: number };
export type ToWorker =
  | { t: "authorization"; id: number; status: 200 | 401 | 403 | 503; error?: string }
  | { t: "frame"; id: number; frame: OutboundFrame }
  | { t: "close"; id: number; code: number; reason: string };
export type FanoutItem = ToRoot | ToWorker;
export interface WorkerInit {
  t: "init";
  hostname: string;
  port: number;
  upstream: string;
  token: string;
  tls?: { key: string; cert: string };
  portChannel: MessagePort;
}
export type WorkerControl = { t: "ready"; port: number } | { t: "stopped" } | { t: "fatal"; error: string };
export type Batch<T> = { t: "batch"; sequence: number; bytes: number; items: T[] };
export type BatchAck = { t: "ack"; sequence: number };

/** Retained UTF-16 storage, including fixed object/array overhead, rather than network-byte statistics. */
export function fanoutItemBytes(item: FanoutItem): number {
  switch (item.t) {
    case "frame": return 96 + outboundFrameBytes(item.frame);
    case "authorize": {
      let bytes = 128 + 2 * (item.url.length + item.method.length + item.address.length);
      for (const [name, value] of item.headers) bytes += 64 + 2 * (name.length + value.length);
      return bytes;
    }
    case "message": return 96 + 2 * item.text.length;
    case "authorization": return 96 + 2 * (item.error?.length ?? 0);
    case "close": return 96 + ("reason" in item ? 2 * item.reason.length : 0);
    default: return 96;
  }
}

/**
 * One acknowledged batch per direction. Queued and in-flight objects both count against the same bound;
 * no per-item promises or unacknowledged postMessage stream can accumulate in the native MessagePort.
 */
export class FanoutChannel<Incoming extends FanoutItem, Outgoing extends FanoutItem> {
  private queue: ({ item: Outgoing; bytes: number } | undefined)[] = [];
  private cursor = 0;
  private retained = 0;
  private flight: { sequence: number; bytes: number } | undefined;
  private sentSequence = 0;
  private receivedSequence = 0;
  private scheduled = false;
  private closed = false;
  private readonly onMessage = (event: MessageEvent<Batch<Incoming> | BatchAck>) => this.receive(event.data);
  private readonly onMessageError = () => this.fail(new Error("Fanout message could not be decoded"));

  constructor(private readonly port: MessagePort, private readonly consume: (items: Incoming[]) => void,
    private readonly onFailure: (error: Error) => void) {
    port.addEventListener("message", this.onMessage);
    port.addEventListener("messageerror", this.onMessageError);
    port.start();
  }
  get retainedBytes(): number { return this.retained; }
  get inFlightBatches(): number { return this.flight ? 1 : 0; }

  /** False means the caller must fail closed; this never throws into a Gateway Connection.send. */
  send(item: Outgoing): boolean {
    if (this.closed) return false;
    let bytes: number;
    try { bytes = fanoutItemBytes(item); }
    catch (error) { this.fail(asError(error)); return false; }
    if (bytes > FANOUT_LIMITS.itemBytes || this.retained + bytes > FANOUT_LIMITS.retainedBytes) return false;
    this.queue.push({ item, bytes });
    this.retained += bytes;
    this.schedule();
    return true;
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.queue = [];
    this.cursor = 0;
    this.retained = 0;
    this.flight = undefined;
    this.port.removeEventListener("message", this.onMessage);
    this.port.removeEventListener("messageerror", this.onMessageError);
    this.port.close();
  }
  private schedule(): void {
    if (this.scheduled || this.flight || this.closed) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (this.closed || this.flight || this.cursor === this.queue.length) return;
      const items: Outgoing[] = [];
      let bytes = 0;
      while (this.cursor < this.queue.length) {
        const entry = this.queue[this.cursor]!;
        if (items.length && bytes + entry.bytes > FANOUT_LIMITS.batchBytes) break;
        items.push(entry.item);
        bytes += entry.bytes;
        this.queue[this.cursor++] = undefined;
      }
      // Release the original references before cloning. Only the acknowledged byte reservation stays in flight.
      if (this.cursor === this.queue.length) { this.queue = []; this.cursor = 0; }
      else if (this.cursor >= 1024 && this.cursor >= this.queue.length / 2) {
        this.queue = this.queue.slice(this.cursor);
        this.cursor = 0;
      }
      const sequence = ++this.sentSequence;
      this.flight = { sequence, bytes };
      try { this.port.postMessage({ t: "batch", sequence, bytes, items } satisfies Batch<Outgoing>); }
      catch (error) { this.fail(asError(error)); }
    });
  }
  private receive(message: Batch<Incoming> | BatchAck): void {
    if (this.closed) return;
    try {
      if (message.t === "ack") {
        if (!this.flight || message.sequence !== this.flight.sequence) throw new Error("Invalid fanout acknowledgement");
        this.retained -= this.flight.bytes;
        this.flight = undefined;
        this.schedule();
        return;
      }
      if (message.t !== "batch" || message.sequence !== this.receivedSequence + 1 || !message.items.length)
        throw new Error("Invalid fanout batch order");
      let bytes = 0;
      for (const item of message.items) {
        const size = fanoutItemBytes(item);
        if (size > FANOUT_LIMITS.itemBytes) throw new Error("Oversized fanout item");
        bytes += size;
      }
      if (bytes !== message.bytes || bytes > Math.max(FANOUT_LIMITS.batchBytes, FANOUT_LIMITS.itemBytes) ||
        bytes > FANOUT_LIMITS.batchBytes && message.items.length !== 1) throw new Error("Invalid fanout batch size");
      this.receivedSequence = message.sequence;
      this.consume(message.items);
      if (!this.closed) this.port.postMessage({ t: "ack", sequence: message.sequence } satisfies BatchAck);
    } catch (error) { this.fail(asError(error)); }
  }
  private fail(error: Error): void {
    if (this.closed) return;
    this.close();
    this.onFailure(error);
  }
}

export function asError(error: unknown): Error { return error instanceof Error ? error : new Error(String(error)); }
