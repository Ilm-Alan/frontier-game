// The baked clip bank: every clip the game plays, derived at build time (build/clips/clips.ts) and read back at startup
// (anim/bank-load.ts) into the same Clip shape `defineClip` compiles, so a page load solves no leg or arm.
//
// File (little-endian): `FCLP`, the header's byte length (u32), the header (JSON: each clip's fields, its channels' slots, key
// counts and where their times start), the distinct key times (f64), then every channel's values as f32 (rotations, moves,
// then curves, clip after clip), stored byte plane by byte plane so the wire compression finds the runs (a float's high
// bytes change slowly along a clip's keys). Values come back widened to f64 within f32's rounding (a relative 6e-8); times
// and everything else are exact.
import type { RigKind } from "../../shared/rigs";
import { rigSlots, type Channel, type Clip, type ClipDef } from "./clip";

/** The bank's logical asset name (`assets/manifest.json`). */
export const CLIP_BANK = "clips.bin";

const MAGIC = 0x504c4346;
const WIDTHS = { rotations: 4, moves: 3, curves: 1 } as const;
type Kind = keyof typeof WIDTHS;
const KINDS = Object.keys(WIDTHS) as Kind[];

/** A channel's place in the header: its slot, its key count and where its times begin in the time table. */
type ChannelHeader = readonly [slot: number, count: number, times: number];
interface ClipHeader {
  id: string; rig: RigKind; duration: number; loop: 0 | 1; speed: number; additive: 0 | 1;
  /** The mask where it differs from 1 on a keyed slot and 0 on the others. */
  mask: readonly (readonly [slot: number, value: number])[];
  events: readonly (readonly [t: number, event: Clip["events"][number]["event"]])[];
  rotations: readonly ChannelHeader[]; moves: readonly ChannelHeader[]; curves: readonly ChannelHeader[];
}
interface Header { times: number; values: number; clips: readonly ClipHeader[] }

/** A clip read back from the bank: the compiled form, with no authored `def` (the keys were solved and the def left behind at build). */
class BakedClip implements Clip {
  constructor(
    readonly id: string, readonly rig: RigKind, readonly duration: number, readonly loop: boolean, readonly speed: number,
    readonly additive: boolean, readonly rotations: readonly Channel[], readonly moves: readonly Channel[],
    readonly curves: readonly Channel[], readonly mask: Float32Array, readonly events: Clip["events"],
  ) {}

  get def(): ClipDef {
    throw new Error(`${this.id} comes from the baked bank, which holds no authored def`);
  }
}

export function encodeClips(clips: readonly Clip[]): Uint8Array {
  const times: number[] = [], seen = new Map<string, number>();
  const values: Float32Array[] = [];
  const timesOf = (channel: Channel): number => {
    const key = Buffer.from(channel.times.buffer, channel.times.byteOffset, channel.times.byteLength).toString("latin1");
    let at = seen.get(key);
    if (at === undefined) {
      at = times.length;
      seen.set(key, at);
      times.push(...channel.times);
    }
    return at;
  };
  const headers = clips.map((clip): ClipHeader => {
    const keyed = new Set(clip.rotations.map(channel => channel.slot)), mask: [number, number][] = [];
    for (let slot = 0; slot < rigSlots(clip.rig).size; slot++) if (clip.mask[slot] !== (keyed.has(slot) ? 1 : 0)) mask.push([slot, clip.mask[slot]!]);
    const channels = (kind: Kind) => clip[kind].map((channel): ChannelHeader => {
      if (channel.width !== WIDTHS[kind]) throw new Error(`${clip.id}: a ${kind} channel of width ${channel.width}`);
      values.push(Float32Array.from(channel.values));
      return [channel.slot, channel.times.length, timesOf(channel)];
    });
    const [rotations, moves, curves] = KINDS.map(channels) as [ChannelHeader[], ChannelHeader[], ChannelHeader[]];
    return {
      id: clip.id, rig: clip.rig, duration: clip.duration, loop: clip.loop ? 1 : 0, speed: clip.speed, additive: clip.additive ? 1 : 0,
      mask, events: clip.events.map(({ t, event }) => [t, event] as const), rotations, moves, curves,
    };
  });
  const count = values.reduce((sum, part) => sum + part.length, 0);
  const planes = new Uint8Array(count * 4);
  let at = 0;
  for (const part of values) {
    const bytes = new Uint8Array(part.buffer, part.byteOffset, part.byteLength);
    for (let i = 0; i < part.length; i++) for (let b = 0; b < 4; b++) planes[b * count + at + i] = bytes[i * 4 + b]!;
    at += part.length;
  }
  const header = new TextEncoder().encode(JSON.stringify({ times: times.length, values: count, clips: headers } satisfies Header));
  const out = new Uint8Array(8 + header.length + (8 - (8 + header.length) % 8) % 8 + times.length * 8 + planes.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, header.length, true);
  out.set(header, 8);
  const timesAt = 8 + header.length + (8 - (8 + header.length) % 8) % 8;
  new Float64Array(out.buffer, timesAt, times.length).set(times);
  out.set(planes, timesAt + times.length * 8);
  return out;
}

export function decodeClips(bytes: Uint8Array): Map<string, Clip> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== MAGIC) throw new Error("not a clip bank");
  const length = view.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))) as Header;
  const timesAt = 8 + length + (8 - (8 + length) % 8) % 8, valuesAt = timesAt + header.times * 8;
  // The times and values are copied to aligned buffers of their own: the file's byte offset is not a multiple of 8.
  const times = new Float64Array(bytes.slice(timesAt, valuesAt).buffer);
  const count = header.values, planes = bytes.subarray(valuesAt, valuesAt + count * 4);
  const [p0, p1, p2, p3] = [0, 1, 2, 3].map(b => planes.subarray(b * count, (b + 1) * count)) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  const words = new Uint32Array(count);
  for (let i = 0; i < count; i++) words[i] = p0[i]! | p1[i]! << 8 | p2[i]! << 16 | p3[i]! << 24;
  const floats = new Float32Array(words.buffer), values = new Float64Array(count);
  for (let i = 0; i < count; i++) values[i] = floats[i]!;
  let next = 0;
  const clips = new Map<string, Clip>();
  for (const clip of header.clips) {
    const channels = (kind: Kind) => clip[kind].map(([slot, n, from]): Channel => {
      const width = WIDTHS[kind], at = next;
      next += n * width;
      return { slot, width, times: times.subarray(from, from + n), values: values.subarray(at, next) };
    });
    const [rotations, moves, curves] = KINDS.map(channels) as [Channel[], Channel[], Channel[]];
    const mask = new Float32Array(rigSlots(clip.rig).size);
    for (const { slot } of rotations) mask[slot] = 1;
    for (const [slot, value] of clip.mask) mask[slot] = value;
    clips.set(clip.id, new BakedClip(clip.id, clip.rig, clip.duration, !!clip.loop, clip.speed, !!clip.additive, rotations, moves, curves,
      mask, clip.events.map(([t, event]) => ({ t, event }))));
  }
  if (next !== count) throw new Error(`the clip bank holds ${count} values, its clips use ${next}`);
  return clips;
}
