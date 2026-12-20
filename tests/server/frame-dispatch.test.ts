import { afterEach, expect, test } from "bun:test";
import { startHarness, type Harness } from "../harness";
import { shard as plain, type PlainShard } from "../harness/plain-shard";
import type { Client } from "../../src/server/gateway/gateway";
import { DurableDelivery } from "../../src/server/persistence/delivery";
import {
  decodeServerFrame, serverFrame,
  type OutboundFrame, type ServerWire,
} from "../../src/shared/protocol/envelope";

let h: Harness;
afterEach(() => h?.stop());
const start = () => startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
const wire = (frame: OutboundFrame) => serverFrame(frame.sseq, frame.t, frame.epoch, frame.ops);

test("dispatch transfers its op array before a synchronous transport can reenter the gateway", async () => {
  h = await start();
  const { identity } = await h.register("Ada");
  const frames: OutboundFrame[] = [];
  let client: Client;
  client = h.gateway.open({
    send: frame => {
      frames.push(frame);
      if (frames.length !== 2) return;
      expect(client.unsent).toEqual([]);
      h.gateway.message(client, JSON.stringify({ op: "ping", seq: 2, t: h.now(), d: { clientTime: 22 } }));
    },
    close: () => {},
  }, identity);
  const arrival = frames[0]!;
  const arrivalWire = wire(arrival);
  expect(arrival.ops.length).toBeGreaterThan(0);
  expect(arrival).toMatchObject({ sseq: 1, t: h.now(), epoch: h.gateway.epoch });

  h.gateway.message(client, JSON.stringify({ op: "ping", seq: 1, t: h.now(), d: { clientTime: 11 } }));
  expect(frames).toHaveLength(3);
  expect(frames[1]!.sseq).toBe(arrival.ops.length + 1);
  expect(frames[2]!.sseq).toBe(arrival.ops.length + 2);
  expect(frames.slice(1).map(frame => frame.epoch)).toEqual([null, null]);
  expect(frames.slice(1).map(frame => decodeServerFrame(wire(frame)).m[0])).toEqual([
    ["pong", { clientTime: 11, serverTime: h.now(), probeId: expect.any(String) }],
    ["pong", { clientTime: 22, serverTime: h.now(), probeId: expect.any(String) }],
  ]);
  h.gateway.close(client);
  expect(client.unsent).toEqual([]);
  expect(wire(arrival)).toEqual(arrivalWire);
  expect(frames.slice(1).every(frame => frame.ops.length === 1)).toBe(true);
});

test("deferred native encoding retains gateway motion and disconnect dispatches through durable close", async () => {
  h = await start();
  const { identity } = await h.register("Ada");
  const commit = Promise.withResolvers<number>(), closed = Promise.withResolvers<void>();
  const frames: OutboundFrame[] = [], wires: ServerWire[] = [], errors: unknown[] = [], events: string[] = [];
  const delivery = new DurableDelivery({ hasPending: true, flush: () => commit.promise }, frame => {
    wires.push(wire(frame));
    events.push(`frame:${frame.sseq}`);
  }, error => errors.push(error));
  const client = h.gateway.open({
    send: frame => { frames.push(frame); delivery.send(frame); },
    close: () => delivery.close(() => { events.push("close"); closed.resolve(); }),
  }, identity);
  const arrivalWire = wire(frames[0]!);
  const zone = h.shard<PlainShard>("ZONE:FARADAY_STATION");
  const drone = zone.npc("DRONE", [3, 0, 0], identity.characterId);
  drone.motion = { ...drone.motion, position: [4, 0, 0] };
  h.advance(100);
  const motion = frames.find(frame => frame.ops.some(op => typeof op !== "string"))!;
  const motionWire = wire(motion);
  drone.motion = { ...drone.motion, position: [6, 0, 0] };
  h.advance(100);
  h.gateway.expire(identity.digest);
  expect(client.closed).toBe(true);
  expect(client.unsent).toEqual([]);
  expect(wires).toEqual([]);
  expect(events).toEqual([]);
  expect(errors).toEqual([]);
  expect(wire(frames[0]!)).toEqual(arrivalWire);
  expect(wire(motion)).toEqual(motionWire);
  expect(new Set(frames.map(frame => frame.ops)).size).toBe(frames.length);
  const expected = frames.map(frame => decodeServerFrame(wire(frame)));
  let next = 1;
  for (const [index, frame] of frames.entries()) {
    expect(frame.sseq).toBe(next);
    expect(frame.epoch).toBe(index === 0 ? h.gateway.epoch : null);
    next += frame.ops.length;
  }
  expect(expected.at(-1)!.m.at(-1)).toEqual(["disconnect", { reason: "SESSION_EXPIRED" }]);
  commit.resolve(1);
  await closed.promise;
  expect(wires.map(input => decodeServerFrame(input))).toEqual(expected);
  expect(wires.some(input => input instanceof Uint8Array)).toBe(true);
  expect(events).toEqual([...frames.map(frame => `frame:${frame.sseq}`), "close"]);
  expect(errors).toEqual([]);
});
