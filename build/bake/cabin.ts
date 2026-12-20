// A cabin room design's baked light (the cabin bake; engine/cabin-light-format.ts the file): its bare shell, the
// design's core and every closure of its doorways and windows, path-traced at build time by the station's baker (unit.ts), alone
// and in its own frame, so a cabin places it anywhere and turned (engine/cabin-light.ts). It is lit by its own lamps
// alone: the sun is the cabin's live light (it turns with the ship) and its glazing looks out on dark space. Its doorways
// are closed as an unjoined room's are: a joined neighbour gives back about the light it takes, and what is placed in a
// room (its decor) is lit live from these probes. The bake is made once for each kind of fitting (the overheads, the
// coves, the accent fittings, each in the colour it is built in, and the lamps no mood sets), so the light shown takes
// each fitting's mood as its face does. Each layer's units are cached by everything they read, as a station room's are.
import { serialize, deserialize } from "bun:jsc";
import { join } from "node:path";
import { cacheRead, cacheWrite, CACHE, filesHash } from "../core/cache";
import { withBakeSlot } from "../core/generation";
import { readPack, type Pack } from "../../src/engine/pack";
import { NO_PROBE } from "../../src/engine/bake-format";
import { writeCabinLight, type CabinLightLayer } from "../../src/engine/cabin-light-format";
import { LIGHT_FIELD_FLOATS, type LightField } from "../../src/engine/light-field";
import { cabinLightField } from "../../src/client/view/light-field";
import { cabinLightId, interiorDesignParts, interiorPackId, interiorPartLayout, moodFitting } from "../../src/shared/interior";
import { CONTENT } from "../../src/shared/content";
import { CABIN_LOOK, SUN_TAN } from "../../src/shared/look";
import { CABIN_PROBE_SPACING, cabinProbeBoxes } from "../../src/shared/space";
import { assemble } from "./assemble";
import { BakeGpu } from "./gpu";
import { bakerCode, sceneHash } from "./keys";
import { stationScene, type Scene } from "./scene";
import type { RoomSky } from "./shared";
import { shared } from "./trace";
import { BAKE_KERNELS, bakeRoom, DRAFT, QUALITY, type Context, type Unit } from "./unit";

/** No sun reaches a shell's bake: it shines from straight below, under the deck (the cabin's is lit live). */
const NO_SUN: RoomSky = { sunDirection: [0, -1, 0], sunAngularRadius: Math.atan(SUN_TAN), bodies: [] };

interface CabinBakeOptions {
  /** A draft bake (unit.ts DRAFT), cached nowhere. */
  draft?: boolean;
  /** Bake every unit afresh, reading no cached one (they are still written). */
  cold?: boolean;
  log?: (line: string) => void;
}

/** A layer's key: the fitting class and the colour its lamps are built in. */
const layerKey = ({ fitting, color }: CabinLightLayer) => `${fitting ?? "lamp"}:${color}`;

type Mesh = Pack["json"]["roots"][number]["meshes"][number];
/** The layer a lamp-bearing mesh's lamps light. */
const meshLayer = (pack: Pack, mesh: Mesh): CabinLightLayer => ({ fitting: moodFitting(mesh.name), color: pack.json.materials[mesh.material]!.color ?? "#ffffff" });

/**
 * `packs` (each part of the design's, `interiorDesignParts` order) as the baker reads a scene: each part's root named as
 * a station room's (`room:<part>`), its lamps only those of `layer` (none: every lamp).
 */
function layerPacks(packs: readonly Pack[], names: readonly string[], layer: string | null): Pack[] {
  return packs.map((pack, r) => ({
    ...pack,
    json: {
      ...pack.json,
      roots: pack.json.roots.map(root => root.name !== pack.json.id ? root : {
        ...root, name: `room:${names[r]}`,
        meshes: root.meshes.map(mesh => !mesh.lights || layer === null ? mesh : { ...mesh, lights: layerKey(meshLayer(pack, mesh)) === layer ? mesh.lights : [] }),
      }),
    },
  }));
}

/** One layer of a design as the baker takes it: its scene's packs, each part's own scene, unit keys and cache ids, and its units once read or baked. */
interface Layer { layer: CabinLightLayer; ctx: Context; scenes: Scene[]; keys: string[]; ids: string[]; units: (Unit | null)[] }
/** A design laid out for its bake: its layers and its probes' grid. */
interface Design { design: string; names: string[]; layers: Layer[]; slots: Uint32Array; active: number; origin: [number, number, number]; counts: [number, number, number] }

/** `design` from its parts' packs (`interiorDesignParts` order: its core, then each closure), its units' keys made. */
async function layOut(design: string, packs: readonly Pack[], options: CabinBakeOptions): Promise<Design> {
  const names = interiorDesignParts(design).map(interiorPackId);
  if (packs.length !== names.length || packs.some((pack, r) => pack.json.id !== names[r])) throw new Error(`cabin bake: ${design} takes ${names.join(", ")}`);
  const quality = options.draft ? DRAFT : QUALITY;
  // The layers, as the lamp-bearing meshes of every part are built.
  const layers = new Map<string, CabinLightLayer>();
  for (const pack of packs) for (const root of pack.json.roots) if (root.name === pack.json.id)
    for (const mesh of root.meshes) if (mesh.lights?.length) layers.set(layerKey(meshLayer(pack, mesh)), meshLayer(pack, mesh));
  if (!layers.size) layers.set("lamp:#ffffff", { fitting: null, color: "#ffffff" });

  // The design alone, every doorway open in its layout (its closures stand in them in the scene), its look with no sun.
  const layout = interiorPartLayout({ design, openPorts: CONTENT.rooms[design]!.ports.map(port => port.id) });
  const field = cabinLightField(layout.cabin), data = shared(Float32Array, 4, field.data.length);
  data.set(field.data);
  for (let o = 0; o < data.length; o += LIGHT_FIELD_FLOATS) data.fill(0, o, o + 3);
  const dark: LightField = { ...field, data };

  // The probes (gi.ts `gridOver`, at the cabin's spacing), all the core's.
  const boxes = cabinProbeBoxes(layout.cabin), spacing = CABIN_PROBE_SPACING;
  const lo = [0, 1, 2].map(k => Math.min(...boxes.map(box => box.min[k]!))), hi = [0, 1, 2].map(k => Math.max(...boxes.map(box => box.max[k]!)));
  const origin = lo.map(v => v + spacing / 2) as [number, number, number];
  const counts = [0, 1, 2].map(k => Math.max(1, Math.floor((hi[k]! - origin[k]!) / spacing) + 1)) as [number, number, number];
  const points = counts[0] * counts[1] * counts[2];
  const slots = new Uint32Array(points).fill(NO_PROBE), inside = shared(Uint8Array, 1, Math.ceil(points / 8)), own: number[] = [];
  for (let z = 0; z < counts[2]; z++) for (let y = 0; y < counts[1]; y++) for (let x = 0; x < counts[0]; x++) {
    const p = [origin[0] + x * spacing, origin[1] + y * spacing, origin[2] + z * spacing];
    const within = (margin: number) => boxes.some(box => [0, 1, 2].every(k => p[k]! >= box.min[k]! - margin && p[k]! <= box.max[k]! + margin));
    if (!within(spacing / 2)) continue;
    const index = x + counts[0] * (y + counts[1] * z);
    if (within(0)) inside[index >> 3] = inside[index >> 3]! | (1 << (index & 7));
    slots[index] = own.length;
    own.push(index);
  }
  const probes = names.map((_, r) => new Uint32Array(r === 0 ? own : []));
  // The design's rooms' maps (bake-format.ts `roomMaps`), the core's: each layer's light and mean apart, for the mood to sum.
  const roomBoxes = names.map((_, r) => (r === 0 ? boxes.map(({ min, max }, index) => ({ index, min, max })) : []));
  const exposure = CABIN_LOOK.exposure!;
  // Every part's scene holds the whole design: a closure's light is the room's it closes.
  const reach = names.map(() => names.map((_, q) => q)), roots = names.map(name => [`room:${name}`]);
  const code = JSON.stringify({ code: await bakerCode(), own: await filesHash(["build/bake/cabin.ts"]), bun: Bun.version, quality, spacing, origin, counts, sky: NO_SUN, roomBoxes, exposure });
  const fieldBytes = new Uint8Array(dark.data.buffer, dark.data.byteOffset, dark.data.byteLength);
  const cache = options.draft ? null : CACHE;
  return {
    design, names, slots, active: own.length, origin, counts,
    layers: await Promise.all([...layers].map(async ([key, layer], l) => {
      const lit = layerPacks(packs, names, layers.size > 1 ? key : null);
      const whole = sceneHash(new Bun.CryptoHasher("sha256"), stationScene(lit, reach[0]!, roots)).digest("hex");
      const keys = names.map((name, r) => new Bun.CryptoHasher("sha256").update(`${code}\0${design}\0${key}\0${name}\0${whole}\0`)
        .update(fieldBytes).update(new Uint8Array(probes[r]!.buffer)).update(new Uint8Array(inside.buffer)).digest("hex"));
      const ids = names.map((_, r) => `${cabinLightId(design)}-${l}-${r}`);
      const units = await Promise.all(names.map(async (_, r) => {
        if (!cache || options.cold) return null;
        const hit = await cacheRead(ids[r] as never, keys[r]!, "unit", cache);
        return hit ? deserialize(hit) as Unit : null;
      }));
      const ctx: Context = {
        packs: lit, rooms: names, quality, reach, probeOrigin: origin, probeCounts: counts, probeSpacing: spacing, probeInside: inside, probes, field: dark,
        roomBoxes, roomMapsApart: true, exposure, log: options.log ?? (() => {}), skies: names.map(() => NO_SUN),
      };
      return { layer, ctx, scenes: names.map((_, r) => stationScene(lit, [r], roots)), keys, ids, units };
    })),
  };
}

/**
 * Bakes each of `designs` from its parts' packs in `dir` (`<id>.pack`): what no cached unit holds on one GPU session,
 * on the machine's bake slot. Returns each design's file, its identity (its units' keys) and how many units it baked.
 */
export async function bakeCabinLights(dir: string, designs: readonly string[], options: CabinBakeOptions = {}): Promise<Map<string, { bytes: Uint8Array<ArrayBuffer>; hash: string; baked: number }>> {
  const log = options.log ?? (() => {}), started = performance.now();
  const laid = await Promise.all(designs.map(async design => layOut(design, await Promise.all(interiorDesignParts(design).map(async part => {
    const file = join(dir, `${interiorPackId(part)}.pack`);
    return readPack(await Bun.file(file).arrayBuffer(), file);
  })), options)));
  const missing = laid.flatMap(design => design.layers.flatMap(layer => layer.units.flatMap((unit, r) => (unit ? [] : [{ layer, r }]))));
  const baked = new Map<Layer, number>();
  if (missing.length) {
    log(`cabin bake: baking ${missing.length} unit${missing.length === 1 ? "" : "s"} of ${designs.length} design${designs.length === 1 ? "" : "s"}`);
    const bake = async () => {
      const gpu = await BakeGpu.open(BAKE_KERNELS);
      try {
        for (const [unit, { layer, r }] of missing.entries()) {
          const made = await bakeRoom(gpu, unit, r, layer.ctx);
          if (!options.draft) await cacheWrite(layer.ids[r] as never, layer.keys[r]!, "unit", serialize(made, { binaryType: "nodebuffer" }), CACHE);
          layer.units[r] = made;
          baked.set(layer, (baked.get(layer) ?? 0) + 1);
        }
      } finally {
        await gpu.close();
      }
    };
    await (options.draft ? bake() : withBakeSlot(bake));
  }
  const out = new Map<string, { bytes: Uint8Array<ArrayBuffer>; hash: string; baked: number }>();
  for (const { design, names, layers, slots, active, origin, counts } of laid) {
    const hasher = new Bun.CryptoHasher("sha256");
    for (const { keys } of layers) for (const key of keys) hasher.update(key);
    const bytes = writeCabinLight(layers.map(({ layer, units, scenes }) => ({
      ...layer,
      bytes: assemble(units as Unit[], scenes, slots, active, origin, counts, options.draft === true,
        names.map((pack, r) => ({ pack, triangles: scenes[r]!.packTriangles[0]! })), CABIN_PROBE_SPACING),
    })));
    out.set(design, { bytes, hash: hasher.digest("hex"), baked: layers.reduce((n, layer) => n + (baked.get(layer) ?? 0), 0) });
  }
  log(`cabin bake: ${designs.length} design${designs.length === 1 ? "" : "s"} in ${((performance.now() - started) / 1000).toFixed(1)} s`);
  return out;
}
