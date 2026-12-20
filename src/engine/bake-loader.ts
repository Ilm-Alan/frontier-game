import { fetchAsset, promote, type Priority } from "./assets";
import { applyBakeProbePart, readBake, readBakePatch, type Bake } from "./bake-format";

const loading = new WeakMap<Bake["json"], Map<string, Promise<void>>>();

/** Loads only the immutable lighting parts owned by the requested resident packs. */
export async function loadBakeParts(bake: Bake, packs: readonly string[], priority: Priority = "now"): Promise<void> {
  const parts = bake.json.parts, probeParts = bake.json.probeParts;
  if (!parts || !probeParts) throw new Error("The bake has no streamed lighting/probe parts");
  let held = loading.get(bake.json);
  if (!held) { held = new Map(); loading.set(bake.json, held); }
  const requests: Promise<void>[] = [];
  for (const pack of new Set(packs)) {
    const pixels = parts[pack], probes = probeParts[pack];
    if (!pixels) throw new Error(`The bake has no lighting for ${pack}`);
    if (!probes) throw new Error(`The bake has no probes for ${pack}`);
    for (const [names, probe] of [[pixels, false], [probes, true]] as const) for (const name of names) {
      let request = held.get(name);
      if (priority === "now") promote(name);
      if (!request) {
        request = (async () => {
          const response = await fetchAsset(name, priority);
          const buffer = await response.arrayBuffer();
          if (probe) applyBakeProbePart(bake, buffer, name);
          else (bake.patches ??= []).push(readBakePatch(buffer, name));
        })();
        held.set(name, request);
      }
      requests.push(request);
    }
  }
  await Promise.all(requests);
}

/** Metadata is shared by every room; pixel and exact probe transfers follow only the selected pack set. */
export async function loadBakedAsset(name: string, packs: readonly string[], priority: Priority = "now"): Promise<Bake> {
  const response = await fetchAsset(name, priority);
  const bake = readBake(await response.arrayBuffer(), name);
  await loadBakeParts(bake, packs, priority);
  return bake;
}
