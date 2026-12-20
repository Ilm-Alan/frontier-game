// Unix-socket shard transport. Bun.Socket.write is unbuffered: only bytes it consumes leave this queue.
export const SHARD_CHANNEL_WRITE_BYTES = 64 * 1024;
export const SHARD_CHANNEL_PACKET_BYTES = 256 * 1024;
export const SHARD_CHANNEL_MAX_FRAME_BYTES = 8 * 1024 * 1024;
/** Crowded control bursts may overlap a large authority publish; bound bytes, not the number of peers. */
export const SHARD_CHANNEL_MAX_PENDING_BYTES = 64 * 1024 * 1024;
export const SHARD_CHANNEL_HEADER_BYTES = 4;
/** Extra socket data retained while one packet's asynchronous receiver is running. */
export const SHARD_CHANNEL_MAX_RECEIVE_BYTES = SHARD_CHANNEL_MAX_FRAME_BYTES + SHARD_CHANNEL_HEADER_BYTES;

interface Frame { bytes: Buffer; offset: number; next: Frame | null }
interface Waiter { resolve(): void; reject(error: Error): void }
interface EncodedMessage { text: string; bytes: number }
const decoder = new TextDecoder("utf-8", { fatal: true });
const empty = new Uint8Array(0);

function errorOf(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
function encodeMessage(message: unknown): EncodedMessage {
  const text = JSON.stringify(message);
  if (text === undefined) throw new TypeError("Shard channel message is not JSON serializable");
  // Reject before allocating encoded storage; UTF-8 never uses fewer bytes than these UTF-16 code units.
  if (text.length + 2 > SHARD_CHANNEL_MAX_FRAME_BYTES) throw new RangeError("Shard channel message exceeds frame limit");
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes + 2 > SHARD_CHANNEL_MAX_FRAME_BYTES) throw new RangeError("Shard channel message exceeds frame limit");
  return { text, bytes };
}

/**
 * Four-byte big-endian byte length, followed by a UTF-8 JSON array. A batch is split into ordered arrays near
 * PACKET_BYTES; only an individually larger message may exceed that target. Callers await send/drained before
 * producing their next simulation operation, so an operation waiting for capacity is not another output queue.
 */
export class ShardChannel<Incoming, Outgoing> {
  private error: Error | null = null;
  private first: Frame | null = null;
  private last: Frame | null = null;
  private retainedBytes = 0;
  private blocked = false;
  private writing = false;
  private sending: Promise<void> | null = null;
  private capacity: (Waiter & { bytes: number }) | null = null;
  private readonly outputWaiters = new Set<Waiter>();
  private readonly header = new Uint8Array(SHARD_CHANNEL_HEADER_BYTES);
  private headerBytes = 0;
  private frameBytes = 0;
  private payload: Uint8Array | null = null;
  private payloadBytes = 0;
  private reading = false;
  private receiving = false;
  private paused = false;
  private deferred: Uint8Array | null = null;
  private deferredBytes = 0;

  constructor(private readonly socket: Bun.Socket<unknown>,
    private readonly receive: (messages: Incoming[]) => void | Promise<void>,
    private readonly failed: (error: Error) => void) {}

  /** Retained encoded allocations, including a partially written frame's prefix, bounded by MAX_PENDING_BYTES. */
  get pendingBytes(): number { return this.retainedBytes; }

  /** Synchronous, all-or-nothing admission for a gateway command; pressure or an invalid message returns false. */
  trySend(message: Outgoing): boolean {
    if (this.error || this.sending || this.retainedBytes >= SHARD_CHANNEL_MAX_PENDING_BYTES) return false;
    try {
      const encoded = encodeMessage(message);
      const bytes = encoded.bytes + 2;
      if (!this.hasCapacity(bytes + SHARD_CHANNEL_HEADER_BYTES)) return false;
      this.enqueue([encoded.text], bytes);
      return !this.error;
    } catch {
      return false;
    }
  }

  /** Encodes incrementally, awaiting bounded admission without dropping or coalescing messages. */
  send(messages: readonly Outgoing[]): Promise<void> {
    const previous = this.sending;
    const operation = previous
      ? previous.then(() => this.sendBatch(messages), () => this.sendBatch(messages))
      : this.sendBatch(messages);
    this.sending = operation;
    // Observe rejection even if disconnect wins the race with a caller attaching its own handler.
    void operation.then(() => {
      if (this.sending === operation) this.sending = null;
    }, () => {
      if (this.sending === operation) this.sending = null;
    });
    return operation;
  }

  /** Resolves after admitted output (and sends already in progress) has been consumed by socket.write. */
  drained(): Promise<void> {
    const operation = this.waitForOutput();
    void operation.catch(() => {});
    return operation;
  }

  /** The socket's drain callback is the only retry after a partial/zero native write. */
  drain(): void {
    if (this.error) return;
    this.blocked = false;
    this.flush();
  }

  /** Feed the socket's binary data callback here. No packet after an async callback runs until it settles. */
  accept(data: Uint8Array): void {
    if (this.error || data.byteLength === 0) return;
    if (this.reading || this.receiving) {
      try { this.retainInput(data, false); } catch (error) { this.fail(errorOf(error)); }
      return;
    }
    this.readInput(data);
  }

  /** Socket close/end cleanup; reports the disconnect once and rejects all outstanding work. */
  disconnect(): void {
    this.fail(new Error("Shard channel disconnected"));
  }

  /** Intentional local shutdown does not report a transport failure. */
  close(): void {
    this.stop(new Error("Shard channel closed"), false);
  }

  private hasCapacity(bytes: number): boolean {
    return this.retainedBytes + bytes <= SHARD_CHANNEL_MAX_PENDING_BYTES;
  }

  private async sendBatch(messages: readonly Outgoing[]): Promise<void> {
    if (this.error) throw this.error;
    let group: string[] = [];
    let bytes = 2; // Array brackets.
    for (const message of messages) {
      if (this.error) throw this.error;
      const encoded = encodeMessage(message);
      if (group.length && bytes + 1 + encoded.bytes > SHARD_CHANNEL_PACKET_BYTES) {
        await this.admit(group, bytes);
        group = [];
        bytes = 2;
      }
      bytes += encoded.bytes + Number(group.length > 0);
      group.push(encoded.text);
      if (bytes >= SHARD_CHANNEL_PACKET_BYTES) {
        await this.admit(group, bytes);
        group = [];
        bytes = 2;
      }
    }
    if (group.length) await this.admit(group, bytes);
    if (this.error) throw this.error;
  }

  private async admit(group: readonly string[], bytes: number): Promise<void> {
    const allocation = bytes + SHARD_CHANNEL_HEADER_BYTES;
    if (!this.hasCapacity(allocation)) {
      const wait = Promise.withResolvers<void>();
      this.capacity = { bytes: allocation, resolve: wait.resolve, reject: wait.reject };
      await wait.promise;
    }
    if (this.error) throw this.error;
    this.enqueue(group, bytes);
    if (this.error) throw this.error;
  }

  private enqueue(group: readonly string[], bytes: number): void {
    const buffer = Buffer.allocUnsafe(bytes + SHARD_CHANNEL_HEADER_BYTES);
    buffer.writeUInt32BE(bytes, 0);
    let offset = SHARD_CHANNEL_HEADER_BYTES;
    buffer[offset++] = 0x5b;
    for (let i = 0; i < group.length; i++) {
      if (i) buffer[offset++] = 0x2c;
      offset += buffer.write(group[i]!, offset, "utf8");
    }
    buffer[offset] = 0x5d;
    const frame: Frame = { bytes: buffer, offset: 0, next: null };
    if (this.last) this.last.next = frame;
    else this.first = frame;
    this.last = frame;
    this.retainedBytes += buffer.byteLength;
    this.flush();
  }

  private flush(): void {
    if (this.writing || this.blocked || this.error) return;
    this.writing = true;
    try {
      while (this.first && !this.error) {
        const frame = this.first;
        const bytes = Math.min(SHARD_CHANNEL_WRITE_BYTES, frame.bytes.byteLength - frame.offset);
        const consumed = this.socket.write(frame.bytes, frame.offset, bytes);
        if (!Number.isInteger(consumed) || consumed < 0 || consumed > bytes) {
          throw new Error("Shard channel socket write failed");
        }
        frame.offset += consumed;
        if (frame.offset === frame.bytes.byteLength) {
          this.first = frame.next;
          if (!this.first) this.last = null;
          this.retainedBytes -= frame.bytes.byteLength;
          const capacity = this.capacity;
          if (capacity && this.hasCapacity(capacity.bytes)) {
            this.capacity = null;
            capacity.resolve();
          }
        }
        if (consumed < bytes) {
          this.blocked = true;
          break;
        }
      }
      if (!this.first) {
        for (const waiter of this.outputWaiters) waiter.resolve();
        this.outputWaiters.clear();
      }
    } catch (error) {
      this.fail(errorOf(error));
    } finally {
      this.writing = false;
    }
  }

  private async waitForOutput(): Promise<void> {
    while (this.sending) await this.sending;
    if (this.error) throw this.error;
    if (!this.first) return;
    const wait = Promise.withResolvers<void>();
    this.outputWaiters.add(wait);
    await wait.promise;
  }

  private readInput(data: Uint8Array): void {
    this.reading = true;
    try {
      let input: Uint8Array | null = data;
      while (input && !this.error && !this.receiving) {
        const consumed = this.consume(input);
        if (!this.error && consumed < input.byteLength) this.retainInput(input.subarray(consumed), true);
        input = this.receiving ? null : this.takeInput();
      }
      if (!this.error && !this.receiving && this.paused) {
        this.paused = false;
        this.socket.resume();
      }
    } catch (error) {
      this.fail(errorOf(error));
    } finally {
      this.reading = false;
    }
  }

  private consume(data: Uint8Array): number {
    let offset = 0;
    while (offset < data.byteLength && !this.error && !this.receiving) {
      if (this.frameBytes === 0) {
        while (this.headerBytes < SHARD_CHANNEL_HEADER_BYTES && offset < data.byteLength) {
          this.header[this.headerBytes++] = data[offset++]!;
        }
        if (this.headerBytes < SHARD_CHANNEL_HEADER_BYTES) break;
        this.headerBytes = 0;
        this.frameBytes = this.header[0]! * 0x1000000 + this.header[1]! * 0x10000 + this.header[2]! * 0x100 + this.header[3]!;
        if (this.frameBytes === 0 || this.frameBytes > SHARD_CHANNEL_MAX_FRAME_BYTES) {
          throw new RangeError("Shard channel declared frame exceeds limit or is empty");
        }
      }
      const available = data.byteLength - offset;
      let packet: Uint8Array;
      if (!this.payload && available >= this.frameBytes) {
        packet = data.subarray(offset, offset + this.frameBytes);
        offset += this.frameBytes;
      } else {
        this.payload ??= new Uint8Array(this.frameBytes);
        const bytes = Math.min(available, this.frameBytes - this.payloadBytes);
        this.payload.set(data.subarray(offset, offset + bytes), this.payloadBytes);
        this.payloadBytes += bytes;
        offset += bytes;
        if (this.payloadBytes < this.frameBytes) break;
        packet = this.payload;
      }
      this.frameBytes = 0;
      this.payload = null;
      this.payloadBytes = 0;
      const messages: unknown = JSON.parse(decoder.decode(packet));
      if (!Array.isArray(messages)) throw new TypeError("Shard channel packet must be an array");
      const work = this.receive(messages as Incoming[]);
      if (work) {
        this.receiving = true;
        // Both handlers are installed before pausing, including when receive has already rejected.
        void Promise.resolve(work).then(() => {
          if (this.error) return;
          this.receiving = false;
          this.readInput(this.takeInput() ?? empty);
        }, error => this.fail(errorOf(error))).catch(error => this.fail(errorOf(error)));
        if (!this.error) {
          this.paused = true;
          this.socket.pause();
        }
      }
    }
    return offset;
  }

  private retainInput(data: Uint8Array, prepend: boolean): void {
    if (data.byteLength === 0) return;
    const bytes = this.deferredBytes + data.byteLength;
    if (bytes > SHARD_CHANNEL_MAX_RECEIVE_BYTES) throw new RangeError("Shard channel receive backlog exceeds limit");
    if (!this.deferred || this.deferred.byteLength < bytes) {
      const capacity = Math.min(SHARD_CHANNEL_MAX_RECEIVE_BYTES,
        Math.max(bytes, (this.deferred?.byteLength ?? SHARD_CHANNEL_WRITE_BYTES) * 2));
      const buffer = new Uint8Array(capacity);
      if (this.deferred) buffer.set(this.deferred.subarray(0, this.deferredBytes), prepend ? data.byteLength : 0);
      this.deferred = buffer;
    } else if (prepend) {
      this.deferred.copyWithin(data.byteLength, 0, this.deferredBytes);
    }
    this.deferred.set(data, prepend ? 0 : this.deferredBytes);
    this.deferredBytes = bytes;
  }

  private takeInput(): Uint8Array | null {
    if (!this.deferred) return null;
    const data = this.deferred.subarray(0, this.deferredBytes);
    this.deferred = null;
    this.deferredBytes = 0;
    return data;
  }

  private fail(error: Error): void { this.stop(error, true); }

  private stop(error: Error, notify: boolean): void {
    if (this.error) return;
    this.error = error;
    this.first = this.last = null;
    this.retainedBytes = 0;
    this.payload = this.deferred = null;
    this.deferredBytes = 0;
    const capacity = this.capacity;
    this.capacity = null;
    capacity?.reject(error);
    for (const waiter of this.outputWaiters) waiter.reject(error);
    this.outputWaiters.clear();
    try { this.socket.terminate(); } finally { if (notify) this.failed(error); }
  }
}
