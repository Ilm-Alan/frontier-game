import { describe, expect, test } from "bun:test";
import type { EntityRef } from "../../src/shared/protocol/ids";
import {
  MotionDecoder, motionAt, packMotion, packSharedMotion, quantizeMotion, yawQuat,
  type Motion, type MotionBatch,
} from "../../src/shared/protocol/entities";
import { decodeMotionWire, encodeMotionWire } from "../../src/shared/protocol/motion-wire";

const raw = (batch: MotionBatch) => encodeMotionWire(batch);
const roundtrip = (batch: MotionBatch) => decodeMotionWire(raw(batch));
function stream(payload: number[], count = 1, at = 123.456789012345) {
  const bytes = new Uint8Array(12 + payload.length), header = new DataView(bytes.buffer);
  header.setFloat64(0, at, true);
  header.setUint32(8, count, true);
  bytes.set(payload, 12);
  return bytes;
}
function relay(decoder: MotionDecoder, last: Int32Array, motion: Motion, ref = 7, at = 1000, asOf = at) {
  const m: number[] = [];
  packMotion(m, ref, last, quantizeMotion(motion), asOf, at);
  return decoder.decode(roundtrip({ at, m }));
}
function expectQuantized(motion: Motion, q: Int32Array) {
  expect(motion.position).toEqual([q[0]! / 100, q[1]! / 100, q[2]! / 100]);
  expect(motion.velocity).toEqual([q[4]! / 100, q[5]! / 100, q[6]! / 100]);
  expect(motion.locomotion).toBe(q[7] ? "AIRBORNE" : "GROUNDED");
  if (q[8] || q[9] || q[10] || q[11]) {
    const rotation = [q[8]! / 10_000, q[9]! / 10_000, q[10]! / 10_000, q[11]! / 10_000];
    const norm = Math.hypot(...rotation) || 1;
    expect(motion.orientation).toEqual([rotation[0]! / norm, rotation[1]! / norm, rotation[2]! / norm, rotation[3]! / norm]);
  } else expect(motion.orientation).toEqual(yawQuat(q[3]! / 1000));
}

describe("compact motion wire", () => {
  test("preserves scalar time, empty batches, signs, ordering, and every safe-integer boundary", () => {
    const values = [0, -1, 1, 63, -63, 64, -64, 8191, -8191, 8192, -8192,
      0x7fff_ffff, -0x8000_0000, 0xffff_ffff, -0xffff_ffff, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER];
    // Exercise both sides of every varint length transition, not just int32 boundaries.
    for (let bits = 6; bits <= 48; bits += 7) {
      const boundary = 2 ** bits;
      values.push(boundary - 1, boundary, boundary + 1, -boundary + 1, -boundary, -boundary - 1);
    }
    const batch = { at: 1_765_432_109_876.1233, m: values };
    expect(roundtrip(batch)).toEqual(batch);
    expect(roundtrip({ at: Number.MIN_VALUE, m: [] })).toEqual({ at: Number.MIN_VALUE, m: [] });
    expect(Object.is(roundtrip({ at: -0, m: [] }).at, -0)).toBe(true);
    expect(roundtrip({ at: Number.MAX_VALUE, m: [3, 2, 1] })).toEqual({ at: Number.MAX_VALUE, m: [3, 2, 1] });
  });

  test("rejects truncated, overflowing, negative-zero and noncanonical varints and trailing bytes", () => {
    for (const payload of [
      [0x80], [0x80, 0x80], // continuation without a final byte
      [1], // negative zero
      [0x80, 0], [0x81, 0], [0x82, 0], [0x80, 0x81, 0], // overlong zero/sign/nonzero
      [0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 32], // 2^53
      [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 32],
      [0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 1], // ninth byte
      [0, 0], // count excludes a trailing integer
    ]) expect(() => decodeMotionWire(stream(payload))).toThrow();
    expect(() => decodeMotionWire(stream([0, 0x80], 2))).toThrow();
    const valid = raw({ at: 0, m: [Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER] });
    for (let end = 12; end < valid.length; end++) expect(() => decodeMotionWire(valid.subarray(0, end))).toThrow();
  });
});

describe("integer replica baselines", () => {
  test("a shared pose copies the earlier record's full baseline before independent motion resumes", () => {
    const decoder = new MotionDecoder(), ship = motionAt([1, 2, 3], yawQuat(0.2)), captain = motionAt([9, 8, 7], yawQuat(1.4));
    decoder.enter(7 as EntityRef, { id: "ship", motion: ship });
    decoder.enter(8 as EntityRef, { id: "captain", motion: captain });
    const held = quantizeMotion(ship), tilted = motionAt([4, 5, 6], [0.2, 0.1, 0.3, 0.9]), m: number[] = [];
    packMotion(m, 7, held, quantizeMotion(tilted), 990, 1000);
    packSharedMotion(m, 8, 7, 995, 1000);
    const samples = decoder.decode(roundtrip({ at: 1000, m }));
    expect(samples.map(({ id, asOf }) => [id, asOf])).toEqual([["ship", 990], ["captain", 995]]);
    expect(samples[1]!.motion).toEqual(samples[0]!.motion);
    const captainBaseline = held.slice(), walking = motionAt([4.01, 5, 6], yawQuat(0.4));
    expectQuantized(relay(decoder, captainBaseline, walking, 8, 1100)[0]!.motion, quantizeMotion(walking));
    expectQuantized(relay(decoder, held, motionAt([5, 5, 6], tilted.orientation), 7, 1100)[0]!.motion,
      quantizeMotion(motionAt([5, 5, 6], tilted.orientation)));
  });

  test("packs grouped differences and full uint32 refs without int32 delta truncation", () => {
    const before = motionAt([-21_474_836.48, 4, 21_474_836.47], yawQuat(-0.5));
    before.velocity = [-3, 4, 5];
    const after = motionAt([21_474_836.47, 4, -21_474_836.48], yawQuat(0.7));
    after.velocity = [3, 4, 5];
    after.locomotion = "AIRBORNE";
    const held = quantizeMotion(before), next = quantizeMotion(after), m: number[] = [];
    expect(packMotion(m, 0xffff_ffff, held, next, 990, 1000)).toBe(true);
    expect(m).toEqual([0xffff_ffff, 15, 0xffff_ffff, 0, -0xffff_ffff, next[3]! + 500, 600, 0, 0, -10]);
    expect(held).toEqual(next);
    const decoder = new MotionDecoder();
    decoder.enter(0xffff_ffff as EntityRef, { id: "edge", motion: before });
    const sample = decoder.decode(roundtrip({ at: 1000, m }))[0]!;
    expect(sample.id).toBe("edge");
    expect(sample.asOf).toBe(990);
    expectQuantized(sample.motion, next);
    expect(packMotion([], 0xffff_ffff, held, next, 1100, 1100)).toBe(false);
  });

  test("retains unchanged Motion groups and does not accumulate floating-point position drift", () => {
    const initial = motionAt([1234.000001, 0.123456, -99.000001], yawQuat(0.123456));
    initial.velocity = [1.234567, 2.345678, -3.456789];
    const decoder = new MotionDecoder(), held = quantizeMotion(initial);
    decoder.enter(7 as EntityRef, { id: "walker", motion: initial });
    const airborne = { ...initial, locomotion: "AIRBORNE" as const };
    const unchanged = relay(decoder, held, airborne)[0]!.motion;
    expect(unchanged.position).toBe(initial.position);
    expect(unchanged.velocity).toBe(initial.velocity);
    expect(unchanged.orientation).toBe(initial.orientation);
    expect(unchanged.acceleration).toEqual([0, 0, 0]);
    expect(unchanged.angularVelocity).toEqual([0, 0, 0]);
    for (let i = 1; i <= 2048; i++) {
      const next = { ...airborne, position: [1234 + i / 100, 0.12, -99 - i / 100] as Motion["position"] };
      const sample = relay(decoder, held, next)[0]!.motion;
      expect(sample.position).toEqual([held[0]! / 100, held[1]! / 100, held[2]! / 100]);
      expect(sample.orientation).toBe(initial.orientation);
      expect(sample.velocity).toBe(initial.velocity);
    }
  });

  test("tilted rotations retain the unsent yaw, upright resets the quaternion sentinel, and tilting resumes exactly", () => {
    const initial = motionAt([0, 0, 0], yawQuat(0.5));
    const decoder = new MotionDecoder(), held = quantizeMotion(initial);
    decoder.enter(7 as EntityRef, { id: "ship", motion: initial });
    for (let i = 1; i <= 256; i++) {
      const motion = motionAt([i / 100, 0, -i / 100], [0.2 + i / 100_000, 0.3 + i / 100_000, -0.1, 0.92]);
      motion.velocity = [i / 100, 0, -i / 100];
      const expected = quantizeMotion(motion), sample = relay(decoder, held, motion)[0]!.motion;
      expect(held[3]).toBe(500);
      expectQuantized(sample, expected);
    }
    const upright = motionAt([3, 0, -3], yawQuat(0.5));
    const reset: number[] = [];
    packMotion(reset, 7, held, quantizeMotion(upright), 1100, 1100);
    expect(reset[1]! & 2).toBe(2);
    expect(reset[5]).toBe(0); // same yaw still travels, dropping the former tilt
    expect(Array.from(held.subarray(8))).toEqual([0, 0, 0, 0]);
    expectQuantized(decoder.decode(roundtrip({ at: 1100, m: reset }))[0]!.motion, quantizeMotion(upright));
    const tiltedAgain = motionAt([4, 0, -4], [0.1, -0.3, 0.2, 0.92]);
    expectQuantized(relay(decoder, held, tiltedAgain)[0]!.motion, quantizeMotion(tiltedAgain));
    const newYaw = motionAt([5, 0, -5], yawQuat(-1.25));
    expectQuantized(relay(decoder, held, newYaw)[0]!.motion, quantizeMotion(newYaw));
  });

  test("place, leave, reenter, ref replacement and clear reset only their own baseline", () => {
    const decoder = new MotionDecoder(), initial = motionAt([1, 2, 3]);
    decoder.enter(7 as EntityRef, { id: "one", motion: initial });
    const placed = motionAt([100, -200, 300], yawQuat(0.7));
    decoder.place("missing", placed);
    decoder.place("one", placed);
    const after = motionAt([100.01, -200.02, 300.03], yawQuat(0.8));
    expectQuantized(relay(decoder, quantizeMotion(placed), after)[0]!.motion, quantizeMotion(after));
    decoder.leave("one");
    expect(relay(decoder, quantizeMotion(after), initial)).toEqual([]);
    decoder.enter(8 as EntityRef, { id: "one", motion: placed });
    expect(relay(decoder, quantizeMotion(placed), after, 7)).toEqual([]);
    expectQuantized(relay(decoder, quantizeMotion(placed), after, 8)[0]!.motion, quantizeMotion(after));
    decoder.enter(8 as EntityRef, { id: "two", motion: initial });
    decoder.leave("one"); // a displaced id must not delete the new holder of its old ref
    expect(relay(decoder, quantizeMotion(initial), placed, 8)[0]!.id).toBe("two");
    decoder.clear();
    expect(relay(decoder, quantizeMotion(placed), after, 8)).toEqual([]);
  });
});

