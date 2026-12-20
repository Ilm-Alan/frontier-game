import { afterEach, describe, expect, test } from "bun:test";
import {
  ShardChannel, SHARD_CHANNEL_HEADER_BYTES, SHARD_CHANNEL_MAX_FRAME_BYTES, SHARD_CHANNEL_MAX_PENDING_BYTES,
  SHARD_CHANNEL_MAX_RECEIVE_BYTES, SHARD_CHANNEL_PACKET_BYTES, SHARD_CHANNEL_WRITE_BYTES,
} from "../../src/server/shard/channel";

/** Exercises the actual channel with the unbuffered write/partial-write contract, not a second transport codec. */
class TestSocket implements Pick<Bun.Socket<unknown>, "write" | "pause" | "resume" | "terminate"> {
  allowance = Infinity;
  perWrite = Infinity;
  closed = false;
  pauses = 0;
  resumes = 0;
  terminations = 0;
  readonly calls: number[] = [];
  readonly output: Uint8Array[] = [];

  write(data: Parameters<Bun.Socket<unknown>["write"]>[0], byteOffset = 0, byteLength?: number): number {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data)
      : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
    const requested = byteLength ?? bytes.byteLength - byteOffset;
    this.calls.push(requested);
    if (this.closed) return -1;
    const consumed = Math.min(requested, this.allowance, this.perWrite);
    if (consumed) this.output.push(bytes.slice(byteOffset, byteOffset + consumed));
    this.allowance -= consumed;
    return consumed;
  }
  pause(): void { this.pauses++; }
  resume(): void { this.resumes++; }
  terminate(): void { this.terminations++; this.closed = true; }
}

const channels: ShardChannel<unknown, unknown>[] = [];
afterEach(() => {
  for (const channel of channels) channel.close();
  channels.length = 0;
});

function setup(receive: (messages: unknown[]) => void | Promise<void> = () => {}) {
  const socket = new TestSocket();
  const failures: Error[] = [];
  const failure = Promise.withResolvers<Error>();
  // Only the test boundary casts: the public constructor remains Bun.Socket<unknown>.
  const channel = new ShardChannel<unknown, unknown>(socket as unknown as Bun.Socket<unknown>, receive, error => {
    failures.push(error);
    failure.resolve(error);
  });
  channels.push(channel);
  return { channel, socket, failures, failure: failure.promise };
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((bytes, part) => bytes + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.byteLength; }
  return result;
}

function header(length: number): Uint8Array {
  const bytes = new Uint8Array(SHARD_CHANNEL_HEADER_BYTES);
  new DataView(bytes.buffer).setUint32(0, length, false);
  return bytes;
}

function rawPacket(payload: Uint8Array): Uint8Array {
  return concat([header(payload.byteLength), payload]);
}

function packet(messages: unknown[]): Uint8Array {
  return rawPacket(new TextEncoder().encode(JSON.stringify(messages)));
}

function packets(parts: readonly Uint8Array[]): { bytes: number; messages: unknown[] }[] {
  const data = concat(parts);
  const frames: { bytes: number; messages: unknown[] }[] = [];
  let offset = 0;
  while (offset < data.byteLength) {
    expect(data.byteLength - offset).toBeGreaterThanOrEqual(SHARD_CHANNEL_HEADER_BYTES);
    const bytes = new DataView(data.buffer, data.byteOffset + offset, SHARD_CHANNEL_HEADER_BYTES).getUint32(0, false);
    offset += SHARD_CHANNEL_HEADER_BYTES;
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThanOrEqual(SHARD_CHANNEL_MAX_FRAME_BYTES);
    expect(offset + bytes).toBeLessThanOrEqual(data.byteLength);
    frames.push({ bytes, messages: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(offset, offset + bytes))) });
    offset += bytes;
  }
  return frames;
}

describe("ShardChannel framing", () => {
  test("fragmented headers and multibyte UTF-8 payloads are delivered once, as an array", () => {
    const received: unknown[][] = [];
    const { channel, failures } = setup(messages => { received.push(messages); });
    const messages = [{ name: "航路🛰️", text: "é\n🙂" }, null, 42];
    const bytes = packet(messages);
    for (let offset = 0; offset < bytes.byteLength; offset++) channel.accept(bytes.subarray(offset, offset + 1));
    expect(received).toEqual([messages]);
    expect(failures).toEqual([]);
  });

  test("coalesced frames and a trailing fragmented frame retain wire ordering", () => {
    const received: unknown[][] = [];
    const { channel } = setup(messages => { received.push(messages); });
    const last = packet([{ id: 3 }]);
    channel.accept(concat([packet([{ id: 1 }]), packet([{ id: 2 }]), last.subarray(0, 6)]));
    expect(received).toEqual([[{ id: 1 }], [{ id: 2 }]]);
    channel.accept(last.subarray(6));
    expect(received).toEqual([[{ id: 1 }], [{ id: 2 }], [{ id: 3 }]]);
  });

  test("output groups many viewer messages per packet, splitting only near the packet target", async () => {
    const messages = Array.from({ length: 1000 }, (_, id) => ({ t: "send", id: String(id), op: "entity_motion", d: "x".repeat(600) }));
    const sender = setup();
    await sender.channel.send(messages);
    await sender.channel.drained();
    const frames = packets(sender.socket.output);
    expect(frames.length).toBeGreaterThan(1);
    for (const frame of frames) {
      expect(frame.bytes).toBeLessThanOrEqual(SHARD_CHANNEL_PACKET_BYTES);
      expect(frame.messages.length).toBeGreaterThan(1);
    }
    expect(frames.flatMap(frame => frame.messages)).toEqual(messages);
    expect(sender.socket.calls.every(bytes => bytes <= SHARD_CHANNEL_WRITE_BYTES)).toBe(true);
    const received: unknown[][] = [];
    const receiver = setup(batch => { received.push(batch); });
    receiver.channel.accept(concat(sender.socket.output));
    expect(received).toEqual(frames.map(frame => frame.messages));
    expect(sender.channel.pendingBytes).toBe(0);
  });

  test("one large message can fill the exact frame limit but native writes remain at most 64 KiB", async () => {
    const { channel, socket } = setup();
    const message = "x".repeat(SHARD_CHANNEL_MAX_FRAME_BYTES - 4); // JSON string quotes plus array brackets.
    await channel.send([message]);
    await channel.drained();
    const frames = packets(socket.output);
    expect(frames.length).toBe(1);
    expect(frames[0]!.bytes).toBe(SHARD_CHANNEL_MAX_FRAME_BYTES);
    expect(frames[0]!.messages).toEqual([message]);
    expect(Math.max(...socket.calls)).toBe(SHARD_CHANNEL_WRITE_BYTES);
    expect(socket.calls.length).toBeGreaterThan(1);
    const received: unknown[][] = [];
    const receiver = setup(batch => { received.push(batch); });
    receiver.channel.accept(concat(socket.output));
    expect(received).toEqual([[message]]);
  });

  test("oversized ASCII/UTF-8 messages and unserializable values are rejected without admission", async () => {
    const { channel, socket, failures } = setup();
    const oversized = "x".repeat(SHARD_CHANNEL_MAX_FRAME_BYTES - 3);
    const multibyte = "界".repeat(Math.floor(SHARD_CHANNEL_MAX_FRAME_BYTES / 3));
    const circular: { self?: unknown } = {};
    circular.self = circular;
    for (const message of [oversized, multibyte, circular, undefined]) {
      expect(channel.trySend(message)).toBe(false);
      await expect(channel.send([message])).rejects.toThrow();
      expect(channel.pendingBytes).toBe(0);
    }
    expect(socket.calls).toEqual([]);
    expect(failures).toEqual([]);
    await channel.send([{ valid: true }]);
    expect(packets(socket.output).flatMap(frame => frame.messages)).toEqual([{ valid: true }]);
  });

  const invalidPackets: [string, Uint8Array][] = [
    ["zero declared length", header(0)],
    ["oversized declared length", header(SHARD_CHANNEL_MAX_FRAME_BYTES + 1)],
    ["unsigned maximum declared length", header(0xffffffff)],
    ["invalid JSON", rawPacket(new TextEncoder().encode("[1"))],
    ["non-array JSON", rawPacket(new TextEncoder().encode('{"id":1}'))],
    ["trailing JSON bytes", rawPacket(new TextEncoder().encode("[1]x"))],
    ["invalid UTF-8", rawPacket(new Uint8Array([0x5b, 0xc3, 0x28, 0x5d]))],
  ];
  test.each(invalidPackets)("strictly closes on %s", (_name, bytes) => {
    const received: unknown[][] = [];
    const { channel, socket, failures } = setup(messages => { received.push(messages); });
    channel.accept(bytes);
    channel.accept(packet([{ ignored: true }]));
    channel.disconnect();
    channel.close();
    expect(received).toEqual([]);
    expect(failures.length).toBe(1);
    expect(socket.terminations).toBe(1);
    expect(channel.trySend({ ignored: true })).toBe(false);
  });
});

describe("ShardChannel output backpressure", () => {
  test("partial header/payload writes retry only on drain, without duplication or reordering", async () => {
    const { channel, socket } = setup();
    socket.allowance = 3;
    expect(channel.trySend({ id: 1 })).toBe(true);
    const firstBytes = packet([{ id: 1 }]).byteLength;
    expect(channel.pendingBytes).toBe(firstBytes); // The complete backing buffer is still retained.
    expect(socket.output[0]!.byteLength).toBe(3);
    expect(channel.trySend({ id: 2 })).toBe(true);
    expect(socket.calls.length).toBe(1);
    let drained = false;
    const done = channel.drained().then(() => { drained = true; });
    await Promise.resolve();
    expect(drained).toBe(false);
    socket.allowance = 1;
    channel.drain();
    expect(socket.calls.length).toBe(2);
    expect(channel.pendingBytes).toBe(firstBytes + packet([{ id: 2 }]).byteLength);
    socket.allowance = Infinity;
    socket.perWrite = 5;
    while (channel.pendingBytes) channel.drain();
    await done;
    expect(drained).toBe(true);
    expect(concat(socket.output)).toEqual(concat([packet([{ id: 1 }]), packet([{ id: 2 }])]));
    expect(socket.calls.every(bytes => bytes <= SHARD_CHANNEL_WRITE_BYTES)).toBe(true);
  });

  test("synchronous admission saturates below the retained-buffer cap and recovers on drain", async () => {
    const { channel, socket } = setup();
    socket.allowance = 0;
    const text = "x".repeat(SHARD_CHANNEL_PACKET_BYTES - 100);
    let admitted = 0;
    while (channel.trySend({ id: admitted, text })) {
      admitted++;
      expect(channel.pendingBytes).toBeLessThanOrEqual(SHARD_CHANNEL_MAX_PENDING_BYTES);
    }
    expect(admitted).toBeGreaterThan(1);
    expect(channel.pendingBytes).toBeGreaterThan(SHARD_CHANNEL_MAX_PENDING_BYTES - SHARD_CHANNEL_PACKET_BYTES);
    expect(socket.calls.length).toBe(1);
    expect(channel.trySend({ text })).toBe(false);
    socket.allowance = Infinity;
    channel.drain();
    await channel.drained();
    expect(channel.pendingBytes).toBe(0);
    expect(packets(socket.output).flatMap(frame => frame.messages).length).toBe(admitted);
    expect(channel.trySend({ id: "after-drain" })).toBe(true);
  });

  test("a batch exceeding the byte bound waits for drain and keeps FIFO ahead of later commands", async () => {
    const { channel, socket } = setup();
    socket.allowance = 0;
    const padding = "x".repeat(SHARD_CHANNEL_MAX_FRAME_BYTES - 256);
    const count = Math.floor(SHARD_CHANNEL_MAX_PENDING_BYTES / padding.length) + 1;
    const messages = Array.from({ length: count }, (_, id) => ({ id, padding }));
    let admitted = false;
    const sending = channel.send(messages).then(() => { admitted = true; });
    await Promise.resolve();
    expect(channel.pendingBytes).toBeLessThanOrEqual(SHARD_CHANNEL_MAX_PENDING_BYTES);
    expect(admitted).toBe(false);
    expect(channel.trySend({ id: "overtakes" })).toBe(false);
    const done = channel.drained();
    socket.allowance = Infinity;
    channel.drain();
    await sending;
    await done;
    expect(admitted).toBe(true);
    expect(channel.pendingBytes).toBe(0);
    expect(packets(socket.output).flatMap(frame => frame.messages)).toEqual(messages);
    expect(socket.calls.every(bytes => bytes <= SHARD_CHANNEL_WRITE_BYTES)).toBe(true);
  });

  test("concurrent send calls preserve invocation order across packet boundaries", async () => {
    const { channel, socket } = setup();
    const text = "x".repeat(200 * 1024);
    const first = channel.send([{ id: 1, text }, { id: 2, text }]);
    const second = channel.send([{ id: 3 }]);
    expect(channel.trySend({ id: "overtakes" })).toBe(false);
    await Promise.all([first, second]);
    await channel.drained();
    expect(packets(socket.output).flatMap(frame => frame.messages)).toEqual([{ id: 1, text }, { id: 2, text }, { id: 3 }]);
  });

  test("an empty batch writes nothing", async () => {
    const { channel, socket } = setup();
    await channel.send([]);
    await channel.drained();
    expect(socket.calls).toEqual([]);
    expect(channel.pendingBytes).toBe(0);
  });
});

describe("ShardChannel receive backpressure and shutdown", () => {
  test("async receivers pause input and serialize coalesced and subsequently delivered packets", async () => {
    const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const entered = Array.from({ length: 4 }, () => Promise.withResolvers<void>());
    const received: unknown[][] = [];
    let active = 0, maximumActive = 0;
    const { channel, socket, failures } = setup(messages => {
      const index = received.length;
      received.push(messages);
      entered[index]!.resolve();
      const gate = gates[index];
      if (gate) {
        active++;
        maximumActive = Math.max(maximumActive, active);
        return gate.promise.then(() => { active--; });
      }
    });
    channel.accept(concat([packet([1]), packet([2]), packet([3])]));
    expect(received).toEqual([[1]]);
    expect(socket.pauses).toBe(1);
    expect(socket.resumes).toBe(0);
    channel.accept(packet([4])); // An already-delivered data event is retained, not processed while paused.
    gates[0]!.resolve();
    await entered[1]!.promise;
    expect(received).toEqual([[1], [2]]);
    expect(socket.pauses).toBe(2);
    expect(socket.resumes).toBe(0);
    gates[1]!.resolve();
    await entered[3]!.promise;
    expect(received).toEqual([[1], [2], [3], [4]]);
    expect(maximumActive).toBe(1);
    expect(socket.resumes).toBe(1);
    expect(failures).toEqual([]);
  });

  test("already-delivered input during an async callback has a hard byte bound", async () => {
    const gate = Promise.withResolvers<void>();
    const { channel, socket, failures } = setup(() => gate.promise);
    channel.accept(packet([1]));
    channel.accept(new Uint8Array(SHARD_CHANNEL_MAX_RECEIVE_BYTES));
    expect(failures).toEqual([]);
    channel.accept(new Uint8Array(1));
    expect(failures.length).toBe(1);
    expect(failures[0]!.message).toContain("receive backlog");
    expect(socket.terminations).toBe(1);
    gate.resolve();
    await gate.promise;
    expect(socket.resumes).toBe(0);
  });

  test("synchronous and asynchronous receiver failures terminate once", async () => {
    const sync = setup(() => { throw new Error("sync receiver failed"); });
    sync.channel.accept(packet([1]));
    expect(sync.failures[0]!.message).toBe("sync receiver failed");
    expect(sync.socket.terminations).toBe(1);
    const gate = Promise.withResolvers<void>();
    const async = setup(() => gate.promise);
    async.channel.accept(concat([packet([1]), packet([2])]));
    gate.reject(new Error("async receiver failed"));
    expect((await async.failure).message).toBe("async receiver failed");
    async.channel.disconnect();
    expect(async.failures.length).toBe(1);
    expect(async.socket.resumes).toBe(0);
    expect(async.socket.terminations).toBe(1);
  });

  test("disconnect rejects capacity-blocked sends and drain promises without repeated failure callbacks", async () => {
    const { channel, socket, failures } = setup();
    socket.allowance = 0;
    const message = "x".repeat(SHARD_CHANNEL_MAX_FRAME_BYTES - 4);
    const sending = channel.send([message, message]);
    const done = channel.drained();
    await Promise.resolve();
    channel.disconnect();
    // Cross an event-loop turn before observing: native unhandled-rejection reporting is not a fake clock.
    const nextTurn = Promise.withResolvers<void>();
    setImmediate(nextTurn.resolve);
    await nextTurn.promise;
    await expect(sending).rejects.toThrow("disconnected");
    await expect(done).rejects.toThrow("disconnected");
    channel.disconnect();
    channel.drain();
    channel.close();
    expect(channel.pendingBytes).toBe(0);
    expect(channel.trySend({ ignored: true })).toBe(false);
    await expect(channel.send([{ ignored: true }])).rejects.toThrow("disconnected");
    expect(failures.length).toBe(1);
    expect(socket.terminations).toBe(1);
  });

  test("explicit close rejects an output waiter and does not report intentional shutdown as failure", async () => {
    const { channel, socket, failures } = setup();
    socket.allowance = 0;
    expect(channel.trySend({ id: 1 })).toBe(true);
    const done = channel.drained();
    channel.close();
    await expect(done).rejects.toThrow("closed");
    channel.disconnect();
    expect(failures).toEqual([]);
    expect(socket.terminations).toBe(1);
    expect(channel.pendingBytes).toBe(0);
  });

  test("native write failure closes immediately and rejects later output", async () => {
    const { channel, socket, failures } = setup();
    socket.closed = true;
    expect(channel.trySend({ id: 1 })).toBe(false);
    expect(failures.length).toBe(1);
    expect(failures[0]!.message).toContain("socket write failed");
    expect(channel.pendingBytes).toBe(0);
    await expect(channel.drained()).rejects.toThrow("socket write failed");
    expect(socket.terminations).toBe(1);
  });
});
