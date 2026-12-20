// `decor:fern` (a decor upgrade for the cabin's PLANT spots): a Boston fern in a terracotta pot on its saucer, sized for
// a bench end or a locker top (the pot 0.23 m across, the fronds 0.7 m). Arching fronds of paired leaflets rise from the
// soil, the inner ones upright and the outer ones spilling over the rim, in the station's foliage paint (the ramp's dark
// olive under a frond, its sage on top, as props/plants.ts paints its shrubs). Its origin is the base of the saucer. The light
// build (a home's fixed decor) has fewer, coarser fronds and a coarser pot.
import { toMesh } from "../core/manifold";
import type { MeshData, Part } from "../core/mesh";
import { rng } from "../core/random";
import { revolve } from "../core/shapes";
import type { Vec3 } from "../core/types";
import { flat, meshPart, tone } from "../core/paint";
import { FLAT_RANGE } from "../../src/shared/recipes";
import { FOLIAGE } from "../station/foliage";
import { normalize } from "./surface";

/** The pot's profile (radius, height): its foot, its tapered wall, a thick rolled lip and the soil line inside. */
const POT: [number, number][] = [[0, 0.012], [0.074, 0.012], [0.097, 0.128], [0.104, 0.13], [0.114, 0.137], [0.116, 0.164], [0.108, 0.17], [0.097, 0.166], [0.093, 0.148], [0, 0.148]];
const SAUCER: [number, number][] = [[0, 0], [0.108, 0], [0.12, 0.02], [0.112, 0.022], [0.1, 0.009], [0, 0.009]];
/** Soil level, and the fronds' lengths. */
const SOIL = 0.152;
const FROND = { length: [0.24, 0.4] } as const;
/**
 * How finely the fern is built: its fronds, their leaflets' spacing, greatest length and width, and the pot's, the
 * saucer's and the soil's segments. The light build spaces its leaflets twice as far and grows them to keep the fullness.
 */
const DETAIL = {
  full: { fronds: 66, spacing: 0.0085, leaflet: 0.044, width: 0.014, pot: 40, soil: 32 },
  light: { fronds: 30, spacing: 0.019, leaflet: 0.054, width: 0.026, pot: 20, soil: 20 },
} as const;
type Detail = (typeof DETAIL)[keyof typeof DETAIL];
/** The foliage ramp's rows painted light uses (station/foliage.ts FOLIAGE_ROWS): undersides dark, tops light. */
const ROWS = [0.12, 0.92] as const;

const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** One frond: a rachis arching out from `root` at azimuth `azimuth`, leaflets in pairs along it. */
function frond(detail: Detail, root: Vec3, azimuth: number, rise: number, length: number, bend: number, shade: number, out: { positions: number[]; normals: number[]; uvs: number[]; indices: number[] }) {
  const out2D: Vec3 = [Math.sin(azimuth), 0, Math.cos(azimuth)];
  const steps = Math.round(length / detail.spacing);
  let at = root, angle = rise;
  const side = normalize(cross([0, 1, 0], out2D));
  for (let k = 1; k <= steps; k++) {
    const t = k / steps;
    // The rachis bows down the further out it runs, faster at the tip.
    angle = rise - bend * t ** 1.4;
    const tangent = normalize([out2D[0] * Math.cos(angle), Math.sin(angle), out2D[2] * Math.cos(angle)]);
    at = add(at, tangent, detail.spacing);
    if (t < 0.12) continue;
    // Leaflets longest a little past the middle, short at the base and the tip.
    const size = detail.leaflet * Math.sin(Math.PI * Math.min(1, (t - 0.08) / 0.95)) ** 0.75;
    const up = normalize(cross(side, tangent));
    for (const sign of [-1, 1]) {
      // Swept forward along the frond and a little down, as a Boston fern's pinnae hang.
      const dir = normalize(add(add(tangent, side, sign * 2.3), up, -0.55));
      const tip = add(at, dir, size), wide = detail.width * (0.6 + 0.4 * Math.min(1, size / detail.leaflet));
      const across = normalize(cross(up, dir));
      const a = add(add(at, dir, size * 0.42), across, wide / 2), b = add(add(at, dir, size * 0.42), across, -wide / 2);
      const base = out.positions.length / 3;
      const lift = normalize(add(up, dir, -0.15));
      for (const p of [at, a, b, tip]) {
        out.positions.push(...p);
        out.normals.push(...lift);
        // Painted light: a frond's facets by height over the pot and how squarely they face up (station/foliage.ts paintedFoliage).
        const height = Math.min(1, Math.max(0, (p[1] - 0.05) / 0.35)), facing = 0.5 + 0.5 * lift[1];
        out.uvs.push(shade, ROWS[0] + (ROWS[1] - ROWS[0]) * Math.min(1, 0.3 * height + 0.7 * facing * facing));
      }
      out.indices.push(base, base + 1, base + 3, base, base + 3, base + 2);
    }
  }
}

export function fern(light = false): Part[] {
  const random = rng(0x06f4b431); // fixed seed: keeps the approved layout
  const detail = DETAIL[light ? "light" : "full"];
  const leaves = { positions: [] as number[], normals: [] as number[], uvs: [] as number[], indices: [] as number[] };
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let k = 0; k < detail.fronds; k++) {
    // Inner fronds stand tall; the outer ones lean out and spill over the lip.
    const inner = 1 - k / detail.fronds;
    const azimuth = k * golden + (random() - 0.5) * 0.4;
    const r = 0.012 + 0.05 * Math.sqrt(1 - inner) * random();
    const root: Vec3 = [Math.sin(azimuth) * r, SOIL, Math.cos(azimuth) * r];
    const rise = 0.5 + 0.85 * inner + (random() - 0.5) * 0.25;
    const length = FROND.length[0] + (FROND.length[1] - FROND.length[0]) * (0.3 + 0.7 * random()) * (0.7 + 0.3 * (1 - inner));
    const bend = 1.5 + 1.1 * (1 - inner) + random() * 0.5;
    frond(detail, root, azimuth, rise, length, bend, random(), leaves);
  }
  const foliage: MeshData = {
    positions: new Float32Array(leaves.positions), normals: new Float32Array(leaves.normals),
    uvs: new Float32Array(leaves.uvs), indices: new Uint32Array(leaves.indices),
  };
  const soil = toMesh(revolve([[0, SOIL - 0.01], [0.095, SOIL - 0.01], [0.095, SOIL], [0, SOIL + 0.006]], detail.soil));
  return [
    meshPart("fern-saucer", toMesh(revolve(SAUCER, detail.pot)), flat("terracotta", 0.5)),
    meshPart("fern-pot", toMesh(revolve(POT, detail.pot)), flat("terracotta", 0.62)),
    meshPart("fern-soil", soil, { family: "trim", recipe: "matte", tint: "colour", color: tone("soil", 0.3), range: FLAT_RANGE }),
    meshPart("fern-fronds", foliage, FOLIAGE),
  ];
}
