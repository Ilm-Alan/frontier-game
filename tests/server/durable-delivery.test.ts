import { expect, test } from "bun:test";
import { DurableDelivery } from "../../src/server/persistence/delivery";
import {
  decodeServerFrame, encodePayload, frameOp, outboundFrameBytes, serverFrame,
  type OutboundFrame, type ServerWire,
} from "../../src/shared/protocol/envelope";

const frame = (text: string, sseq = 1): OutboundFrame => ({
  sseq, t: sseq * 100, epoch: sseq === 1 ? "epoch" : null, ops: [frameOp("notice", encodePayload("notice", { text }))],
});

function pipeline(flush: () => Promise<number>, pending = true) {
  const writes: OutboundFrame[] = [], wires: ServerWire[] = [], errors: unknown[] = [], events: string[] = [];
  const store = { hasPending: pending, flush };
  const delivery = new DurableDelivery(store, frame => {
    writes.push(frame);
    wires.push(serverFrame(frame.sseq, frame.t, frame.epoch, frame.ops));
    events.push(`frame:${frame.sseq}`);
  }, error => errors.push(error));
  return { delivery, store, writes, wires, errors, events, finish: () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    delivery.close(() => { events.push("close"); resolve(); });
    return promise;
  } };
}

test("idle delivery is synchronous and avoids a durability promise", async () => {
  let flushes = 0;
  const p = pipeline(() => { flushes++; return Promise.resolve(0); }, false);
  const ready = frame("ready");
  p.delivery.send(ready);
  expect(p.writes).toEqual([ready]);
  expect(p.writes[0]).toBe(ready);
  expect(flushes).toBe(0);
  await p.finish();
  p.delivery.send(frame("after close"));
  expect(p.writes).toEqual([ready]);
});

test("mixed binary frames and close remain ordered behind every durable barrier", async () => {
  const first = Promise.withResolvers<number>(), second = Promise.withResolvers<number>();
  let calls = 0;
  const p = pipeline(() => ++calls === 1 ? first.promise : calls === 2 ? second.promise : Promise.resolve(3));
  const ready = frame("first");
  const motion = { at: 123.456789, m: [2, 1, 0, -1, 2, -3] };
  const mixed: OutboundFrame = { sseq: 2, t: 200, epoch: null, ops: [
    frameOp("notice", encodePayload("notice", { text: "before" })),
    frameOp("entity_motion", encodePayload("entity_motion", motion)),
    frameOp("command_result", encodePayload("command_result", { ack: 7, status: "APPLIED" })),
  ] };
  const end: OutboundFrame = { sseq: 5, t: 300, epoch: null, ops: [frameOp("disconnect", encodePayload("disconnect", { reason: "REPLACED" }))] };
  p.delivery.send(ready);
  p.store.hasPending = false;
  p.delivery.send(mixed);
  p.delivery.send(end);
  const finished = p.finish();
  expect(p.writes).toEqual([]);
  expect(p.wires).toEqual([]);
  // Later durability may finish first, but cannot overtake the original dispatch.
  second.resolve(2);
  await Promise.resolve();
  expect(p.events).toEqual([]);
  first.resolve(1);
  await finished;
  expect(p.writes).toEqual([ready, mixed, end]);
  expect(p.writes[1]).toBe(mixed);
  expect(p.events).toEqual(["frame:1", "frame:2", "frame:5", "close"]);
  expect(typeof p.wires[0]).toBe("string");
  expect(p.wires[1]).toBeInstanceOf(Uint8Array);
  expect(typeof p.wires[2]).toBe("string");
  expect(p.wires.map(wire => decodeServerFrame(wire))).toEqual([
    { sseq: 1, t: 100, epoch: "epoch", m: [["notice", { text: "first" }]] },
    { sseq: 2, t: 200, m: [["notice", { text: "before" }], ["entity_motion", motion], ["command_result", { ack: 7, status: "APPLIED" }]] },
    { sseq: 5, t: 300, m: [["disconnect", { reason: "REPLACED" }]] },
  ]);
  expect(p.errors).toEqual([]);
});

test("a rejected later barrier is handled immediately and cannot publish success", async () => {
  const first = Promise.withResolvers<number>(), second = Promise.withResolvers<number>();
  let calls = 0;
  const p = pipeline(() => ++calls === 1 ? first.promise : second.promise);
  const durable = frame("durable");
  p.delivery.send(durable);
  p.delivery.send(frame("lost write", 2));
  const error = new Error("owner exited");
  second.reject(error);
  await Promise.resolve();
  first.resolve(1);
  await p.finish();
  expect(p.writes).toEqual([durable]);
  expect(p.errors).toEqual([error]);
});

test("synchronous flush failure fails closed without escaping gateway send", async () => {
  const error = new Error("closed replica");
  const p = pipeline(() => { throw error; });
  expect(() => p.delivery.send(frame("not durable"))).not.toThrow();
  await p.finish();
  expect(p.writes).toEqual([]);
  expect(p.errors).toEqual([error]);
});

test("retained UTF-16 output and metadata are bounded, including a blocked first dispatch", async () => {
  const commit = Promise.withResolvers<number>();
  const p = pipeline(() => commit.promise);
  const large = frame("a".repeat(256 * 1024));
  expect(outboundFrameBytes(large)).toBeGreaterThan(512 * 1024);
  p.delivery.send(large);
  expect(p.errors).toEqual([]);
  p.delivery.send(large);
  expect(p.errors).toHaveLength(1);
  p.delivery.send(frame("after failure"));
  expect(p.errors).toHaveLength(1);
  expect(String(p.errors[0])).toContain("bounded queue");
  commit.resolve(1);
  await p.finish();
  expect(p.writes).toEqual([]);
});

test("many small encoded ops count their retained overhead before admission", async () => {
  let flushes = 0;
  const p = pipeline(() => { flushes++; return Promise.resolve(1); });
  const oversized: OutboundFrame = { sseq: 1, t: 0, epoch: null, ops: Array.from({ length: 30_000 }, () => frameOp("empty", "{}")) };
  expect(outboundFrameBytes(oversized)).toBeGreaterThan(1024 * 1024);
  p.delivery.send(oversized);
  await p.finish();
  expect(flushes).toBe(0);
  expect(p.writes).toEqual([]);
  expect(p.errors).toHaveLength(1);
});
