// The probes' light about a point as WebGPU's pixels read it (gi.ts giCorner, giProbeLight), on the CPU: the
// compatibility renderer lights moving objects with the same samples.
import { NO_PROBE, type Bake } from "./bake-format";
import { DISTANCE, IRRADIANCE } from "./gi-common";

/** Every float16's value, by its bits. */
export const HALF = (() => {
  const table = new Float32Array(65536);
  for (let h = 0; h < 65536; h++) {
    const exponent = (h >> 10) & 0x1f, mantissa = h & 0x3ff, sign = h & 0x8000 ? -1 : 1;
    table[h] = exponent === 0 ? sign * mantissa * 2 ** -24 : exponent === 31 ? 0 : sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
  }
  return table;
})();
/** Every float16's square root (0 below zero), by its bits: the probes' light blends as its root (gi.ts giProbeLight). */
const ROOT = HALF.map(v => Math.sqrt(Math.max(v, 0)));

/** The directions a probe's map holds light about: its interior texels' (gi-common.ts `giOctDecode`), in texel order. */
export const PROBE_DIRECTIONS = Array.from({ length: IRRADIANCE * IRRADIANCE }, (_, i) => {
  const ex = ((i % IRRADIANCE) + 0.5) / IRRADIANCE * 2 - 1, ey = (Math.floor(i / IRRADIANCE) + 0.5) / IRRADIANCE * 2 - 1;
  let x = ex, y = ey;
  const z = 1 - Math.abs(ex) - Math.abs(ey), t = Math.max(-z, 0);
  x += x >= 0 ? -t : t;
  y += y >= 0 ? -t : t;
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length] as const;
});

/**
 * How far (m) the face of what moves stands out from its middle: where WebGPU reads the probes for the face turned
 * each way (its pixels', gi.ts giIrradianceUnder), seen head on.
 */
const SURFACE = 0.1;

/** Reads a bake's probes; `refresh` after probe parts arrive (Bake.probeRevision). */
export class ProbeReader {
  private usable = new Uint8Array(0);
  private revision = -1;
  private readonly corners = new Int32Array(8);
  private readonly weights = new Float64Array(8);

  constructor(readonly bake: Bake) { this.refresh(); }

  /** Takes the probes' current records (a buried probe, score 1 or more, lights nothing); true where they changed. */
  refresh(): boolean {
    const revision = this.bake.probeRevision ?? 0;
    if (revision === this.revision) return false;
    const active = this.bake.json.probes.active;
    if (this.usable.length !== active) this.usable = new Uint8Array(active);
    for (let slot = 0; slot < active; slot++) this.usable[slot] = this.bake.probeRecords[slot * 4 + 3]! < 1 ? 1 : 0;
    this.revision = revision;
    return true;
  }

  /**
   * Fills `roots` (PROBE_DIRECTIONS × RGB) with the square root of the probes' light about (x, y, z) in each direction;
   * false where no probe lights any direction. `faces`: each direction's face is read as WebGPU's pixels read it
   * (gi.ts giCorner), SURFACE out from the middle and biased off it, its cell's probes weighted by trilinear distance,
   * facing and Chebyshev visibility, so a lit board behind a figure lights the faces turned to it, not its front; else
   * every direction blends the middle's cell trilinearly. Either way the square roots blend.
   */
  read(x: number, y: number, z: number, faces: boolean, roots: Float32Array): boolean {
    const { probeSlots, probeRecords, probeIrradiance, probeDistance, json } = this.bake;
    const { origin, spacing, counts } = json.probes;
    const texels = IRRADIANCE * IRRADIANCE, reach = SURFACE + spacing * 0.2;
    const corners = this.corners, weights = this.weights;
    roots.fill(0);
    let lit = false;
    for (let t = 0; t < PROBE_DIRECTIONS.length; t++) {
      const [dx, dy, dz] = PROBE_DIRECTIONS[t]!;
      // The face (P), and where the probes are read for it (giBiased, seen head on: N and V alike).
      const px = faces ? x + dx * SURFACE : x, py = faces ? y + dy * SURFACE : y, pz = faces ? z + dz * SURFACE : z;
      const bx = faces ? x + dx * reach : x, by = faces ? y + dy * reach : y, bz = faces ? z + dz * reach : z;
      if (faces || t === 0) {
        const gx = (bx - origin[0]) / spacing, gy = (by - origin[1]) / spacing, gz = (bz - origin[2]) / spacing;
        const fx = gx - Math.floor(gx), fy = gy - Math.floor(gy), fz = gz - Math.floor(gz);
        for (let i = 0; i < 8; i++) {
          const ox = i & 1, oy = (i >> 1) & 1, oz = (i >> 2) & 1;
          const ix = Math.min(Math.max(Math.floor(gx) + ox, 0), counts[0] - 1);
          const iy = Math.min(Math.max(Math.floor(gy) + oy, 0), counts[1] - 1);
          const iz = Math.min(Math.max(Math.floor(gz) + oz, 0), counts[2] - 1);
          const slot = probeSlots[ix + counts[0] * (iy + counts[1] * iz)]!;
          corners[i] = slot === NO_PROBE || !this.usable[slot] ? -1 : slot;
          let w = (ox ? fx : 1 - fx) * (oy ? fy : 1 - fy) * (oz ? fz : 1 - fz);
          if (faces && corners[i]! >= 0) {
            const qx = origin[0] + ix * spacing + probeRecords[slot * 4]!;
            const qy = origin[1] + iy * spacing + probeRecords[slot * 4 + 1]!;
            const qz = origin[2] + iz * spacing + probeRecords[slot * 4 + 2]!;
            // Facing: probes behind the face count less.
            const ex = qx - px, ey = qy - py, ez = qz - pz, el = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1;
            const facing = ((ex * dx + ey * dy + ez * dz) / el + 1) * 0.5;
            let v = facing * facing + 0.2;
            // Chebyshev visibility from the probe's hit-distance moments (its map's texel toward the read point).
            const tx = bx - qx, ty = by - qy, tz = bz - qz, d = Math.max(Math.sqrt(tx * tx + ty * ty + tz * tz), 1e-4);
            const s = Math.abs(tx) + Math.abs(ty) + Math.abs(tz) || 1;
            let u = tx / s, w2 = ty / s;
            if (tz < 0) [u, w2] = [(1 - Math.abs(w2)) * (u >= 0 ? 1 : -1), (1 - Math.abs(u)) * (w2 >= 0 ? 1 : -1)];
            const mu = Math.min(DISTANCE - 1, Math.floor((u * 0.5 + 0.5) * DISTANCE));
            const mv = Math.min(DISTANCE - 1, Math.floor((w2 * 0.5 + 0.5) * DISTANCE));
            const m = (slot * DISTANCE * DISTANCE + mv * DISTANCE + mu) * 2;
            const mean = HALF[probeDistance[m]!]!;
            if (d > mean) {
              const variance = Math.abs(HALF[probeDistance[m + 1]!]! - mean * mean), delta = d - mean;
              v *= Math.max((variance / (variance + delta * delta)) ** 3, 0);
            }
            v = Math.max(v, 1e-6);
            if (v < 0.2) v *= (v * v) / 0.04;
            w *= v;
          }
          weights[i] = w;
        }
      }
      let r = 0, g = 0, b = 0, total = 0;
      for (let i = 0; i < 8; i++) {
        const slot = corners[i]!, w = weights[i]!;
        if (slot < 0 || w <= 0) continue;
        const o = (slot * texels + t) * 3;
        r += ROOT[probeIrradiance[o]!]! * w; g += ROOT[probeIrradiance[o + 1]!]! * w; b += ROOT[probeIrradiance[o + 2]!]! * w;
        total += w;
      }
      if (total <= 0) continue;
      roots[t * 3] = r / total; roots[t * 3 + 1] = g / total; roots[t * 3 + 2] = b / total;
      lit = true;
    }
    return lit;
  }
}
