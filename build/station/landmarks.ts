// Landmark pieces: the person shapes a room reads by from its entrance.
import { DECAL_ONTO, type PackDecal } from "../../src/engine/pack-format";
import { toMesh } from "../core/manifold";
import { concat, type MeshData, type Part } from "../core/mesh";
import { mixHex } from "../decor/surface";
import { floorDecal, rounded } from "./decals";
import { flat, meshPart, PAINTS, tone } from "../core/paint";
import { block, slab } from "../core/primitives";

export interface Channel { x: number; from: number; to: number; width: number; rim: number }

/** Water sits this far above the floor: flush for walking, above it for the depth test. */
const WATER_LIFT = 0.004;
/** Warm mid-value wet stone: visible beneath the water without turning its sunlit bed into a pale slab. */
const BED = mixHex(tone("graphite", 1), tone("soil", 0.95), 0.25);
/**
 * A grate where the water enters and leaves: graphite bars along the flow over the dark sump they let it into, in a
 * frame. `frame` and `bar` widths, the bars' `pitch` and `height` (m, low enough to walk over).
 */
const GRATE = { length: 0.35, frame: 0.045, bar: 0.022, pitch: 0.065, height: 0.012 };
const SUMP = flat("graphite", 0.12);

/**
 * A water channel along z, flush with the floor so every cell over it stays walkable (a non-colliding shallow
 * mesh): open water between two chalk rims, and a graphite grate at each end where it enters and leaves. The water is
 * the surface alone: the engine draws the pool under it (src/engine/water.ts), its UVs running 0 → 1 across it.
 */
export function waterChannel(name: string, channel: Channel, y: number): Part[] {
  const { x, from, to, width, rim } = channel;
  const half = width / 2, lift = y + WATER_LIFT, grate = GRATE.length;
  const x0 = x - half, z0 = from + grate, z1 = to - grate;
  const surface: MeshData = slab(x0, z0, x + half, z1, lift);
  const uvs = new Float32Array(surface.positions.length / 3 * 2);
  for (let v = 0; v < uvs.length / 2; v++) {
    uvs[v * 2] = (surface.positions[v * 3]! - x0) / width;
    uvs[v * 2 + 1] = (surface.positions[v * 3 + 2]! - z0) / (z1 - z0);
  }
  const rims: MeshData[] = [
    slab(x - half - rim, from - rim, x - half, to + rim, lift),
    slab(x + half, from - rim, x + half + rim, to + rim, lift),
    slab(x - half, from - rim, x + half, from, lift),
    slab(x - half, to, x + half, to + rim, lift),
  ];
  // Each grate's frame, and its bars spread evenly across the opening inside it.
  const { frame, bar, pitch, height } = GRATE, top = lift + height, inner = width - 2 * frame;
  const bars = Math.round(inner / pitch), gap = (inner - bars * bar) / (bars + 1);
  const sumps: MeshData[] = [], irons: MeshData[] = [];
  for (const z of [from, z1]) {
    sumps.push(slab(x0 + frame, z + frame, x + half - frame, z + grate - frame, lift));
    irons.push(
      toMesh(block([x0, lift, z], [x + half, top, z + frame], 0.004)),
      toMesh(block([x0, lift, z + grate - frame], [x + half, top, z + grate], 0.004)),
      toMesh(block([x0, lift, z + frame], [x0 + frame, top, z + grate - frame], 0.004)),
      toMesh(block([x + half - frame, lift, z + frame], [x + half, top, z + grate - frame], 0.004)),
    );
    for (let i = 0; i < bars; i++) {
      const left = x0 + frame + gap + i * (bar + gap);
      irons.push(toMesh(block([left, lift, z + frame], [left + bar, top - 0.002, z + grate - frame], 0.003)));
    }
  }
  return [
    meshPart(`${name}-water`, { ...surface, uvs }, { family: "water", color: BED }, false),
    meshPart(`${name}-sumps`, concat(sumps, `${name} sumps`), SUMP),
    meshPart(`${name}-grates`, concat(irons, `${name} grates`), PAINTS.graphite),
    meshPart(`${name}-rims`, concat(rims, name), PAINTS.chalk),
  ];
}

/** The damp past a channel's rims, its soft edge, how damp, and how far its boxes reach above and below the floor. */
const DAMP = { width: 0.35, feather: 0.15, amount: 1, depth: 0.1 } as const;
/**
 * The damp round a channel (wear, cause: water): splashed and standing water darkening its rims and the floor
 * DAMP.width past them, with a pale mineral line where it dries. Four strips round the rims' bounds, each reaching
 * under the water by its feather (the water takes no decal) so a rim is damp to its inner edge. The end strips run
 * the ring's whole width, so the corners, where splashes meet, are the dampest.
 */
export function channelDamp(channel: Channel, y: number): PackDecal[] {
  const { x, from, to, width, rim } = channel;
  const { width: band, feather, amount, depth } = DAMP;
  const [x0, x1, z0, z1] = [x - width / 2 - rim - band, x + width / 2 + rim + band, from - rim - band, to + rim + band];
  const strips = [
    [x0, z0, x - width / 2 + feather, z1], [x + width / 2 - feather, z0, x1, z1],
    [x0, z0, x1, from + feather], [x0, to - feather, x1, z1],
  ] as const;
  return strips.map(([a, b, c, d]) => floorDecal([a, b, c, d], y, depth, DECAL_ONTO.floor | DECAL_ONTO.object, feather,
    { kind: "wear", cause: "water", shape: rounded(Math.max(c - a, d - b), Math.min(c - a, d - b), 0.05), amount }));
}
