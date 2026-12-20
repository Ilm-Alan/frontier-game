// Faraday transport in station-local metres. Orbital roots share one pack placement; ground vistas never enter it.
import { serialize, deserialize } from "bun:jsc";
import { SPACE_LOOK } from "../../src/shared/look";
import { lightingOf } from "../../src/engine/look";
import { packSurfaceLook, type LightField } from "../../src/engine/light-field";
import type { Pack } from "../../src/engine/pack";
import { CACHE, cacheRead, cacheWrite } from "../core/cache";
import { EXTERIOR_BAKE_ASSET } from "../core/asset-file";
import { withBakeSlot } from "../core/generation";
import { BAKE_KERNELS, bakeRoom, DRAFT, QUALITY, type Context, type Unit } from "./unit";
import { assemble } from "./assemble";
import { BakeGpu } from "./gpu";
import { bakerCode, bakerReads, sceneHash } from "./keys";
import { exteriorScene, exteriorEnvironment, exteriorProbeGrid, exteriorTexel, EXTERIOR_GRID } from "./exterior-scene";
import { compactExteriorCharts } from "./exterior-charts";

/**
 * Faraday's hull's light, cached by what it reads (keys.ts `unitKeys`): the producer's code, exterior-scene.ts and what its
 * charts' texels and probes are laid out by (station-shape.ts), and as data the scene (what it reads of the hull's
 * paints and UVs, its lamps), the system's sky and the space look. So content, a recipe's brushwork or a generator's
 * code that leaves the hull's pack as it was rebakes nothing.
 */
export async function bakeExterior(pack: Pack, options: { draft?: boolean; cold?: boolean; cache?: string; parts?: boolean; log?: (line: string) => void } = {}): Promise<{ bytes: Uint8Array<ArrayBuffer>; parts: Record<string, Uint8Array<ArrayBuffer>>; hash: string }> {
  const scene = exteriorScene(pack), environment = exteriorEnvironment(), probes = exteriorProbeGrid();
  const quality = { ...(options.draft ? DRAFT : QUALITY), outside: 1 };
  const look = lightingOf(SPACE_LOOK);
  look.skyFill = 1;
  const data = new Float32Array(12);
  packSurfaceLook(look, data, 0);
  const field: LightField = { origin: [0, 0], cell: 1, width: 1, height: 1, data, outside: look };
  const code = await bakerCode(["build/bake/exterior-charts.ts", "src/shared/station-shape.ts"], ["build/bake/exterior-scene.ts"]);
  const hasher = sceneHash(new Bun.CryptoHasher("sha256"), scene);
  hasher.update(JSON.stringify([code, Bun.version, quality, bakerReads(), EXTERIOR_GRID, environment, look, probes.origin, probes.counts, pack.json.id, pack.json.counts.triangles]));
  for (const array of [data, probes.slots, probes.entries, probes.inside]) hasher.update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
  const hash = hasher.digest("hex"), cache = options.cache ?? (options.draft ? null : CACHE);
  const read = () => cache && !options.cold ? cacheRead(EXTERIOR_BAKE_ASSET, hash, "unit", cache) : Promise.resolve(null);
  const assembled = (unit: Unit) => {
    const parts: Record<string, Uint8Array<ArrayBuffer>> = {};
    const bytes = assemble([unit], [scene], probes.slots, probes.active, probes.origin, probes.counts, options.draft === true,
      [{ pack: pack.json.id, triangles: pack.json.counts.triangles }], EXTERIOR_GRID.spacing,
      options.parts ? { id: EXTERIOR_BAKE_ASSET, files: parts } : undefined);
    return { bytes, parts, hash };
  };
  const hit = await read();
  if (hit) return assembled(deserialize(hit) as Unit);
  if (cache) options.log?.("faraday-light: stale, rebuilding");
  const ctx: Context = { packs: [pack], rooms: [pack.json.id], quality, reach: [[0]], probeOrigin: probes.origin, probeCounts: probes.counts, probeInside: probes.inside,
    probes: [probes.entries], field, log: options.log ?? (() => {}),
    exterior: { scene, environment, texel: chart => exteriorTexel(scene, chart), ...EXTERIOR_GRID },
  };
  const bake = async () => {
    const gpu = await BakeGpu.open(BAKE_KERNELS);
    try {
      const unit = compactExteriorCharts(scene, await bakeRoom(gpu, 0, 0, ctx));
      if (cache) await cacheWrite(EXTERIOR_BAKE_ASSET, hash, "unit", serialize(unit, { binaryType: "nodebuffer" }), cache);
      return assembled(unit);
    } finally { await gpu.close(); }
  };
  if (options.draft) return bake();
  // Another tree may have baked it while this one waited for the slot.
  return withBakeSlot(async () => {
    const baked = await read();
    return baked ? assembled(deserialize(baked) as Unit) : bake();
  });
}
