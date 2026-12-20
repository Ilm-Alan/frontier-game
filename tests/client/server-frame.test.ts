import { describe, expect, test } from "bun:test";
import { Connection, type ServerEvent } from "../../src/client/net/connection";
import type { MotionBatch } from "../../src/shared/protocol/entities";
import { encodeMotionWire } from "../../src/shared/protocol/motion-wire";
import {
  decodeServerFrame, encodeMessage, encodePayload, frameOp, serverFrame,
  type FrameOp, type ServerFrame, type ServerWire,
} from "../../src/shared/protocol/envelope";

const encoder = new TextEncoder();
const op = (name: string, payload: unknown): FrameOp => frameOp(name, encodePayload(name, payload));
function binary(wire: ServerWire): Uint8Array<ArrayBuffer> {
  if (typeof wire === "string") throw new Error("Expected a binary server frame");
  return wire;
}
/** Independently assemble the specified FRM1 layout, including deliberately malformed metadata. */
function packet(metadata: unknown, blocks: readonly Uint8Array[] = []): Uint8Array<ArrayBuffer> {
  const json = encoder.encode(typeof metadata === "string" ? metadata : JSON.stringify(metadata));
  const bytes = new Uint8Array(8 + json.byteLength + blocks.reduce((sum, block) => sum + 4 + block.byteLength, 0));
  bytes.set([0x46, 0x52, 0x4d, 0x01]);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, json.byteLength, true);
  bytes.set(json, 8);
  let offset = 8 + json.byteLength;
  for (const block of blocks) {
    view.setUint32(offset, block.byteLength, true);
    bytes.set(block, offset + 4);
    offset += 4 + block.byteLength;
  }
  return bytes;
}

const first: MotionBatch = { at: 123456789.12345679, m: [4294967295, 7, -3, 0, 67, -8192, 9007199254740991] };
const second: MotionBatch = { at: 123456790.98765433, m: [2, 1, 0, -1, 2, -3] };

describe("server frame wire", () => {
  test("ordinary-only batches retain the original JSON text and payload precision", () => {
    const payload = { n: 1.23456, position: [1.2345678, 2, 3], label: "Étoile 🚀" };
    const encoded = encodePayload("example", payload);
    expect(encoded).toBe(encodeMessage(payload));
    expect(frameOp("example", encoded)).toBe(`["example",${encoded}]`);
    const wire = serverFrame(17, 1.236, "epoch\"one", [frameOp("example", encoded), op("empty", {})]);
    expect(wire).toBe(`{"sseq":17,"t":1.24,"epoch":"epoch\\\"one","m":[["example",${encoded}],["empty",{}]]}`);
    expect(decodeServerFrame(wire)).toEqual({
      sseq: 17, t: 1.24, epoch: 'epoch"one', m: [["example", JSON.parse(encoded)], ["empty", {}]],
    });
    expect(serverFrame(19, 2, null, [])).toBe('{"sseq":19,"t":2,"m":[]}');
  });

  test("mixed and multiple motion ops use exact FRM1 bytes, metadata, and block ordering", () => {
    // This deliberately noncanonical ordinary JSON must be spliced, not parsed and re-encoded.
    const ordinary = '["notice", {"label":"Étoile 🚀", "n":1.23456789012345}]';
    const ops: FrameOp[] = [ordinary, op("entity_motion", first), op("command_result", { ack: 8, status: "APPLIED" }), op("entity_motion", second)];
    const bytes = binary(serverFrame(51, 9876.54321, "first-epoch", ops));
    const metadata = '{"sseq":51,"t":9876.54,"epoch":"first-epoch","m":[' + ordinary + ',["entity_motion",null],["command_result",{"ack":8,"status":"APPLIED"}],["entity_motion",null]]}';
    const blocks = [first, second].map(batch => encodeMotionWire(batch));
    expect(bytes).toEqual(packet(metadata, blocks));
    const expected: ServerFrame = { sseq: 51, t: 9876.54, epoch: "first-epoch", m: [
      ["notice", { label: "Étoile 🚀", n: 1.23456789012345 }], ["entity_motion", first],
      ["command_result", { ack: 8, status: "APPLIED" }], ["entity_motion", second],
    ] };
    expect(decodeServerFrame(bytes)).toEqual(expected);
    expect(decodeServerFrame(bytes.buffer)).toEqual(expected);
    const padded = new Uint8Array(bytes.byteLength + 19);
    padded.set(bytes, 7);
    expect(decodeServerFrame(padded.subarray(7, 7 + bytes.byteLength))).toEqual(expected);
    expect(decodeServerFrame(new DataView(padded.buffer, 7, bytes.byteLength))).toEqual(expected);
    expect(decodeServerFrame(binary(serverFrame(55, 9877, null, [op("entity_motion", second)])))).toEqual({
      sseq: 55, t: 9877, m: [["entity_motion", second]],
    });
  });

  test("raw binary application bytes are smaller than the same numeric motion JSON", () => {
    const batch: MotionBatch = { at: 1720000000000.125, m: [] };
    for (let ref = 1; ref <= 999; ref++) batch.m.push(ref, 15, -25, 16, -9, 3, -7, 0, 12, -4, 5);
    const wire = binary(serverFrame(100, 1720000000010, null, [op("entity_motion", batch)]));
    const old = JSON.stringify({ sseq: 100, t: 1720000000010, m: [["entity_motion", batch]] });
    expect(wire.byteLength).toBeLessThan(encoder.encode(old).byteLength);
    expect(decodeServerFrame(wire).m).toEqual([["entity_motion", batch]]);
  });

  test("rejects every truncation, invalid magic, and out-of-bounds metadata or motion lengths", () => {
    const bytes = binary(serverFrame(1, 2, null, [op("entity_motion", first), op("entity_motion", second)]));
    for (let end = 0; end < bytes.byteLength; end++) expect(() => decodeServerFrame(bytes.subarray(0, end))).toThrow();
    const magic = bytes.slice();
    magic[3] = 2;
    expect(() => decodeServerFrame(magic)).toThrow();
    const metadata = bytes.slice();
    new DataView(metadata.buffer).setUint32(4, 0xffffffff, true);
    expect(() => decodeServerFrame(metadata)).toThrow();
    const motion = bytes.slice();
    const view = new DataView(motion.buffer);
    view.setUint32(8 + view.getUint32(4, true), 0xffffffff, true);
    expect(() => decodeServerFrame(motion)).toThrow();
  });

  test("text and binary metadata reject invalid envelopes and operation tuples alike", () => {
    const valid = { sseq: 1, t: 0, m: [["notice", {}]] };
    const malformed = [
      "{", "null", "[]", "{}",
      JSON.stringify({ ...valid, sseq: 0 }),
      JSON.stringify({ ...valid, sseq: -1 }),
      JSON.stringify({ ...valid, sseq: 1.5 }),
      JSON.stringify({ ...valid, sseq: Number.MAX_SAFE_INTEGER + 1 }),
      JSON.stringify({ ...valid, sseq: "1" }),
      JSON.stringify({ ...valid, t: null }),
      JSON.stringify({ ...valid, t: "0" }),
      '{"sseq":1,"t":1e999,"m":[]}',
      JSON.stringify({ ...valid, epoch: null }),
      JSON.stringify({ ...valid, m: "not-an-array" }),
      JSON.stringify({ ...valid, m: [null] }),
      JSON.stringify({ ...valid, m: [[3, {}]] }),
      JSON.stringify({ ...valid, m: [["notice"]] }),
      JSON.stringify({ ...valid, m: [["notice", {}, "extra"]] }),
    ];
    for (const metadata of malformed) {
      expect(() => decodeServerFrame(metadata)).toThrow();
      expect(() => decodeServerFrame(packet(metadata))).toThrow();
    }
  });

  test("rejects malformed metadata, missing placeholders, extra blocks, and malformed motion bodies", () => {
    const metadata = { sseq: 1, t: 2, m: [["entity_motion", null]] };
    const block = encodeMotionWire(first);
    const malformed: Uint8Array[] = [
      packet("{"), packet("null"), packet({ sseq: 1, t: 2 }), packet({ ...metadata, m: [null] }),
      packet({ ...metadata, m: [[3, null]] }), packet({ ...metadata, m: [["entity_motion"]] }),
      packet({ ...metadata, m: [["entity_motion", first]] }, [block]), packet(metadata),
      packet(metadata, [new Uint8Array(0)]), packet(metadata, [block, block]),
      packet({ ...metadata, m: [["ordinary", null]] }, [block]),
    ];
    const invalidUtf8 = packet("0");
    invalidUtf8[8] = 0xff;
    malformed.push(invalidUtf8);
    const trailing = new Uint8Array(packet(metadata, [block]).byteLength + 1);
    trailing.set(packet(metadata, [block]));
    malformed.push(trailing);
    for (const bytes of malformed) expect(() => decodeServerFrame(bytes)).toThrow();
  });

  test("the browser requests ArrayBuffer frames and dispatches mixed ops in sequence at most once", () => {
    class Socket {
      static OPEN = 1;
      static made: Socket;
      binaryType = "blob";
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((event: { data: ServerWire | ArrayBuffer }) => void) | null = null;
      onclose: (() => void) | null = null;
      constructor() { Socket.made = this; }
      send(_text: string) {}
      close() { this.readyState = 3; }
    }
    const saved = { WebSocket: globalThis.WebSocket, location: globalThis.location };
    const events: ServerEvent[] = [];
    let connection: Connection | undefined;
    try {
      Object.assign(globalThis, { WebSocket: Socket, location: { protocol: "http:", host: "localhost" } });
      connection = new Connection({ message: event => events.push(event), status() {}, lost() {}, ended() {} }, "server-frame-test-build");
      connection.open();
      const socket = Socket.made;
      expect(socket.binaryType).toBe("arraybuffer");
      socket.onmessage?.({ data: serverFrame(1, 10, "browser-epoch", [op("session_ready", { build: "server-frame-test-build" })]) });
      events.length = 0;
      const batch: MotionBatch = { at: 11.123456789, m: [] };
      const wire = binary(serverFrame(2, 20.125, null, [op("command_result", { ack: 1, status: "APPLIED" }), op("entity_motion", batch)]));
      socket.onmessage?.({ data: wire.buffer });
      socket.onmessage?.({ data: wire.buffer });
      socket.onmessage?.({ data: serverFrame(4, 30, null, [op("command_result", { ack: 2, status: "APPLIED" })]) });
      expect(events.map(({ op, t }) => [op, t])).toEqual([["command_result", 20.13], ["entity_motion", 20.13], ["command_result", 30]]);
      expect(events[1]!.d).toEqual(batch);
    } finally {
      connection?.close();
      Object.assign(globalThis, saved);
    }
  });
});
