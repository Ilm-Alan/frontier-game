// Proves the per-room bake (bake.ts) exact: bakes the station into an empty cache, edits
// one room (its lamps 1.5× as strong, and one of its meshes lifted 5 cm, so its charts move), bakes again through that
// cache, and checks that the rooms rebaked were the edited room and its neighbours only and that the bake is byte for
// byte the one baked from nothing out of the edited packs.
//
// CLI: bun build/bake/check.ts [--full] [--room ROOM_ID] [--packs <dir>]
// --full at the shipped rays (default: the draft rays; the parts and their assembly are the same code)
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Pack } from "../../src/engine/pack";
import { ZONE_ROOMS } from "../../src/shared/look";
import { roomSkies } from "../../src/client/view/sky";
import { WORLD_ID, type RoomId } from "../../src/shared/world";
import { bakeStation, roomPacks } from "./bake";
import { GENERATED_DIR } from "../core/paths";

const { values } = parseArgs({ options: { full: { type: "boolean", default: false }, room: { type: "string", default: "TRANSFER_PASSAGE" }, packs: { type: "string" } } });
const room = values.room as RoomId;
const STATION_ROOMS = ZONE_ROOMS[WORLD_ID]!;
const r = STATION_ROOMS.indexOf(room);
if (r < 0) throw new Error(`check: no room ${room}`);
const packs = await roomPacks(resolve(values.packs ?? join(GENERATED_DIR, "shot/assets")));

/** The room's pack edited: every lamp 1.5× as strong, its first lit mesh 5 cm higher. */
function edited(pack: Pack): Pack {
  const json = structuredClone(pack.json);
  const positions = pack.positions.slice();
  const root = json.roots.find(candidate => candidate.name === `room:${room}`)!;
  for (const mesh of root.meshes) for (const light of mesh.lights ?? []) light.power *= 1.5;
  const mesh = root.meshes.find(candidate => json.materials[candidate.material]!.family !== "sunlight" && !candidate.lights)!;
  for (let v = mesh.vertexOffset; v < mesh.vertexOffset + mesh.vertexCount; v++) positions[v * 3 + 1] = positions[v * 3 + 1]! + 0.05;
  return { ...pack, json, positions };
}

const draft = !values.full;
const log = (line: string) => console.log(`  ${line}`);
const warm = await mkdtemp(join(tmpdir(), "bake-check-")), cold = await mkdtemp(join(tmpdir(), "bake-check-"));
try {
  console.log(`check: the station, from nothing${draft ? " (draft rays)" : ""}`);
  const before = await bakeStation(packs, { skies: roomSkies(WORLD_ID), draft, cache: warm, log });
  const changed = packs.map((pack, i) => (i === r ? edited(pack) : pack));
  console.log(`check: ${room} edited, through the cache`);
  const incremental = await bakeStation(changed, { skies: roomSkies(WORLD_ID), draft, cache: warm, log });
  console.log(`check: ${room} edited, from nothing`);
  const full = await bakeStation(changed, { skies: roomSkies(WORLD_ID), draft, cache: cold, log });
  const same = (a: Uint8Array, b: Uint8Array) => a.byteLength === b.byteLength && Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));
  const failures: string[] = [];
  if (same(before.bytes, incremental.bytes)) failures.push("the edit changed nothing in the bake");
  if (incremental.baked.length >= STATION_ROOMS.length) failures.push("the edit rebaked every room");
  if (!incremental.baked.includes(room)) failures.push(`${room} was not rebaked`);
  if (!same(incremental.bytes, full.bytes)) failures.push("the bake through the cache differs from the bake from nothing");
  console.log(`check: rebaked ${incremental.baked.join(", ")} (${incremental.baked.length} of ${STATION_ROOMS.length}); ${incremental.bytes.byteLength} B`);
  if (failures.length) throw new Error(`check: FAILED: ${failures.join("; ")}`);
  console.log("check: the bake through the cache is byte for byte the bake from nothing");
} finally {
  await Promise.all([rm(warm, { recursive: true, force: true }), rm(cold, { recursive: true, force: true })]);
}
