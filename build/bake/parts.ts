// Sparse transport groups retain the original packed-atlas word addresses, never chart-local coordinates.
import { NO_PROBE, PROBE_PART_BYTES, writeBakePatch, writeBakeProbePart } from "../../src/engine/bake-format";

export interface WordRun { at: number; count: number }
export interface BakePartsOutput { id: string; files: Record<string, Uint8Array<ArrayBuffer>> }
/** Payload limits leave room for the patch's job table within core GPU storage/dispatch limits. */
export const PART_WORDS = 16 * 1024 * 1024 / 4;
export const PART_JOBS = 16_000;

/** Merge word coverage: runs that touch or overlap become one. */
export function mergeWordRuns(runs: readonly WordRun[]): WordRun[] {
  const sorted = [...runs].sort((a, b) => a.at - b.at), merged: WordRun[] = [];
  for (const run of sorted) {
    if (!run.count) continue;
    const previous = merged[merged.length - 1];
    if (previous && run.at <= previous.at + previous.count)
      previous.count = Math.max(previous.count, run.at + run.count - previous.at);
    else merged.push({ ...run });
  }
  return merged;
}

/** Materialize only after assembly, from the bake's final words. */
export function writeBakeParts(output: BakePartsOutput, coverage: ReadonlyMap<string, readonly WordRun[]>, word: (at: number) => number): Record<string, string[]> {
  const parts: Record<string, string[]> = {};
  for (const [pack, ranges] of coverage) {
    const names = parts[pack] = [] as string[];
    let runs: { at: number; data: Uint32Array }[] = [], words = 0;
    const flush = () => {
      if (!runs.length) return;
      const name = `${output.id}-${pack}-part-${names.length}.bake`;
      output.files[name] = writeBakePatch(runs);
      names.push(name);
      runs = []; words = 0;
    };
    for (const run of mergeWordRuns(ranges)) {
      let at = run.at, left = run.count;
      while (left) {
        if (words === PART_WORDS || runs.length === PART_JOBS) flush();
        const count = Math.min(left, PART_WORDS - words), data = new Uint32Array(count);
        for (let i = 0; i < count; i++) data[i] = word(at + i);
        runs.push({ at, data });
        words += count; at += count; left -= count;
      }
    }
    flush();
  }
  return parts;
}

/**
 * Every cell corner reachable from the pack's geometry or its owned probes. The two-cell halo covers interpolation,
 * giBiased's 0.2-cell displacement, and actors' faces/rounded CPU readings, including across room/link boundaries.
 * Owned probe points also cover empty floor space and guarantee the union of all packs restores every slot.
 */
export function bakeProbeSupport(
  corners: Float32Array, owned: Uint32Array, slots: Uint32Array, origin: readonly number[], counts: readonly number[], spacing: number,
): Uint32Array {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const include = (x: number, y: number, z: number) => {
    const p = [x, y, z];
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, p[k]!); hi[k] = Math.max(hi[k]!, p[k]!); }
  };
  for (let i = 0; i < corners.length; i += 3) include(corners[i]!, corners[i + 1]!, corners[i + 2]!);
  for (const index of owned) {
    const x = index % counts[0]!, y = Math.floor(index / counts[0]!) % counts[1]!, z = Math.floor(index / (counts[0]! * counts[1]!));
    include(origin[0]! + x * spacing, origin[1]! + y * spacing, origin[2]! + z * spacing);
  }
  if (lo[0] === Infinity) return new Uint32Array();
  const first = lo.map((v, k) => Math.max(0, Math.min(counts[k]! - 1, Math.floor((v - origin[k]!) / spacing) - 2)));
  const last = hi.map((v, k) => Math.max(0, Math.min(counts[k]! - 1, Math.floor((v - origin[k]!) / spacing) + 3)));
  const needed: number[] = [];
  for (let z = first[2]!; z <= last[2]!; z++) for (let y = first[1]!; y <= last[1]!; y++) for (let x = first[0]!; x <= last[0]!; x++) {
    const slot = slots[x + counts[0]! * (y + counts[1]! * z)]!;
    if (slot !== NO_PROBE) needed.push(slot);
  }
  return Uint32Array.from(needed.sort((a, b) => a - b));
}

/** Group identical support membership: each pack still fetches exactly its slots, while neighbours share transport. */
export function writeBakeProbeParts(
  output: BakePartsOutput, support: ReadonlyMap<string, Uint32Array>, irradiance: Uint16Array, distance: Uint16Array,
): Record<string, string[]> {
  const parts: Record<string, string[]> = {}, perPart = Math.floor(PART_WORDS * 4 / PROBE_PART_BYTES);
  const packs = [...support.keys()], owners = new Map<number, number[]>();
  for (let index = 0; index < packs.length; index++) {
    parts[packs[index]!] = [];
    for (const slot of support.get(packs[index]!)!) {
      const membership = owners.get(slot);
      if (membership) membership.push(index);
      else owners.set(slot, [index]);
    }
  }
  const groups = new Map<string, { members: number[]; slots: number[] }>();
  for (const [slot, members] of owners) {
    const key = members.join(",");
    let group = groups.get(key);
    if (!group) { group = { members, slots: [] }; groups.set(key, group); }
    group.slots.push(slot);
  }
  let shared = 0;
  for (const { members, slots } of groups.values()) {
    const owner = members.length === 1 ? packs[members[0]!]! : `shared-${shared++}`;
    const sorted = Uint32Array.from(slots.sort((a, b) => a - b));
    for (let first = 0; first < sorted.length; first += perPart) {
      const name = `${output.id}-${owner}-probes-part-${first / perPart}.bake`;
      output.files[name] = writeBakeProbePart(sorted.subarray(first, first + perPart), irradiance, distance);
      for (const index of members) parts[packs[index]!]!.push(name);
    }
  }
  return parts;
}
