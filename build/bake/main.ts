import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { roomSkies } from "../../src/client/view/sky";
import { WORLD_ID } from "../../src/shared/world";
import type { BakeJson } from "../../src/engine/bake-format";
import { ZONE_BAKES } from "../core/asset-file";
import { writeWhole } from "../core/cache";
import { GENERATED_DIR } from "../core/paths";
import { pressureLine } from "../core/memory";
import { lowerPriority } from "../core/slots";
import { bakeStation, roomPacks } from "./bake";
import { draftBake } from "../core/draft";

lowerPriority();
const pressure = pressureLine();
if (pressure) console.error(pressure);
const { values } = parseArgs({ options: { draft: { type: "boolean", default: false }, cold: { type: "boolean", default: false }, packs: { type: "string" }, out: { type: "string" }, zone: { type: "string" } } });
const zone = values.zone ?? WORLD_ID;

const assets = join(GENERATED_DIR, "shot/assets");
const packs = await roomPacks(resolve(values.packs ?? assets), zone);
const out = resolve(values.out ?? join(assets, `${ZONE_BAKES[zone]}.bake`));
const draft = values.draft || draftBake();
if (draft && dirname(out) === resolve(assets)) throw new Error("bake: a draft goes to its own --out, never the shot daemon's assets");
const { bytes, parts } = await bakeStation(packs, { zone, skies: roomSkies(zone), parts: true, draft, cold: values.cold, log: console.log });
for (const [name, bytes] of Object.entries(parts)) await writeWhole(join(dirname(out), name), bytes);
await writeWhole(out, bytes);
console.log(`${out}: ${(bytes.byteLength / 1e6).toFixed(1)} MB`);
const headerLength = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, true);
const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLength))) as BakeJson;
console.log(`metadata sections (uncompressed bytes): ${Object.entries(header.sections).map(([name, section]) => `${name}=${section.bytes}`).join(" ")}`);
for (const { pack } of header.rooms) {
  const probeNames = header.probeParts![pack]!;
  console.log(`${pack}: probes ${probeNames.length} parts, ${probeNames.reduce((total, name) => total + parts[name]!.byteLength, 0)} uncompressed bytes`);
}
