// What the client reads of a build's own output is there: every root, bone, anchor and mesh the scenes look up by name
// in the packs and bakes, and every music track's measured loudness. The client reads them plainly; the build runs
// this as its last step, over the staged output, and publishes nothing that fails it.
import { assetPath } from "./assets";
import { MUSIC_METADATA, type MusicMetadata } from "../audio/build";
import { roomPackId } from "../bake/scene";
import { Rig } from "../../src/engine/model";
import { readPack, type Pack } from "../../src/engine/pack";
import { readStandingBake } from "../../src/engine/standing-bake";
import { petKind } from "../../src/client/view/pet";
import { drawnInRoom } from "../../src/client/view/station";
import { MUSIC_TRACKS } from "../../src/shared/audio-content";
import { CHEST_MODELS, CONTENT, isPlainFind, PLAIN_FINDS } from "../../src/shared/content";
import { FIELD_MODELS, HARDWARE } from "../../src/shared/fields";
import { HELD, heldRoot } from "../../src/shared/gear";
import { interiorPackId, interiorParts, interiorRoot } from "../../src/shared/interior";
import { ZONE_ROOMS } from "../../src/shared/look";
import { SOL_MINEABLES } from "../../src/shared/mining";
import { PERSON_PACK, PERSON_ROOT } from "../../src/shared/person";
import { PET_ROOTS, PETS_PACK } from "../../src/shared/pet-rig";
import { RIGS, type RigKind } from "../../src/shared/rigs";
import { SOL, SPACE_MODELS } from "../../src/shared/space";
import { STANDING_STRUCTURES } from "../../src/shared/standing-structures";
import { MOTION_PACK, MOVING_PARTS, motionRoot } from "../../src/shared/station-motion";
import { isSuitChannel } from "../../src/shared/suit";
import { weaponRoot } from "../../src/shared/weapon-model";
import { WINDOW_DRESSING } from "../../src/shared/window-dressing";

const rootOf = (source: Pack, name: string) => source.json.roots.find(root => root.name === name);
/** `name`'s root with meshes, else what is missing. */
const drawn = (source: Pack, name: string): string[] => rootOf(source, name)?.meshes.length ? [] : [`${source.json.id}: no meshes for root ${name}`];
/** The bones of `rig` that `name`'s skeleton lacks. */
function bones(source: Pack, name: string, rig: RigKind, more: readonly string[] = []): string[] {
  if (!rootOf(source, name)?.skeleton) return [`${source.json.id}/${name}: no skeleton`];
  const skeleton = new Rig(source, name);
  return [...RIGS[rig].bones.map(bone => bone.name), ...more].filter(bone => !skeleton.byName.has(bone)).map(bone => `${source.json.id}/${name}: no bone ${bone}`);
}

/** Every fault in the built output under `assets` (a build's `assets` directory with its manifest), named; none is clean. */
export async function builtOutputFaults(assets: string): Promise<string[]> {
  const faults: string[] = [];
  const packs = new Map<string, Pack | null>();
  /** Pack `id`, or null with its absence named. */
  const pack = async (id: string): Promise<Pack | null> => {
    if (!packs.has(id)) {
      const path = assetPath(assets, `${id}.pack`);
      packs.set(id, path ? readPack(await Bun.file(path).arrayBuffer(), path) : null);
      if (!path) faults.push(`no ${id}.pack`);
    }
    return packs.get(id)!;
  };

  // space/field-view.ts: every field piece, ore and seam rock has its root.
  const fieldRoots = new Set<string>();
  for (const id of [SPACE_MODELS.rocks.pack, SPACE_MODELS.wreck.pack, SPACE_MODELS.cargo.pack])
    for (const root of (await pack(id))?.json.roots ?? []) fieldRoots.add(root.name);
  const models = new Set<string>([
    ...Object.values(FIELD_MODELS.rocks).flat(), ...Object.values(FIELD_MODELS.ice).flat(), ...FIELD_MODELS.scrap, ...FIELD_MODELS.hulks,
    ...FIELD_MODELS.cargo, ...HARDWARE, ...SOL.fields.flatMap(field => field.rocks.map(rock => rock.model)),
    ...SOL.sites.flatMap(site => site.cache ? [site.cache.rock.model] : []),
  ]);
  for (const m of SOL_MINEABLES.values()) if (m.seam || m.kind === "ROCK") models.add(`${m.rock.model}${m.seam ? ":seam" : ":ore"}`);
  faults.push(...[...models].filter(model => !fieldRoots.has(model)).map(model => `space fields: no root ${model}`));

  // space/station-motion.ts: every moving station part has its motion root.
  const motion = await pack(MOTION_PACK);
  if (motion) faults.push(...MOVING_PARTS.flatMap(part => drawn(motion, motionRoot(part.id))));

  // space/scenery.ts: the space sun bake lists every standing structure.
  const sunBake = assetPath(assets, "space-sun.bake");
  if (!sunBake) faults.push("no space-sun.bake");
  else {
    const baked = new Set(readStandingBake(await Bun.file(sunBake).arrayBuffer(), sunBake).json.structures.map(entry => entry.id));
    faults.push(...STANDING_STRUCTURES.filter(structure => !baked.has(structure.id)).map(structure => `space-sun.bake: no standing structure ${structure.id}`));
  }

  // view/station.ts: every zone's room pack holds its room and every anchor its meshes ride.
  for (const room of Object.values(ZONE_ROOMS).flat()) {
    const id = roomPackId(room), name = `room:${room}`, source = await pack(id);
    if (!source) continue;
    const root = rootOf(source, name);
    faults.push(...drawn(source, name));
    for (const mesh of root?.meshes ?? [])
      if (mesh.anchor && !root!.anchors.some(anchor => anchor.name === mesh.anchor)) faults.push(`${id}/${name}/${mesh.name}: no anchor ${mesh.anchor}`);
  }

  // view/station.ts: every windowed zone's exterior pack holds the roots its dressing stands outside.
  for (const dressing of Object.values(WINDOW_DRESSING)) {
    const source = await pack(dressing.exterior.pack);
    if (source) for (const { root } of dressing.exterior.roots) faults.push(...drawn(source, root));
  }

  // view/actors.ts: the person, machines and weapons hold every root, bone and anchor the actors read.
  const person = await pack(PERSON_PACK), machines = await pack("machines"), weapons = await pack("weapons");
  if (person) faults.push(
    ...bones(person, PERSON_ROOT, "PERSON", ["Socket.Head", "Socket.Hand.R"]),
    ...drawn(person, PERSON_ROOT),
    ...(rootOf(person, PERSON_ROOT)?.meshes ?? []).flatMap(mesh => isSuitChannel(mesh.name.slice(0, mesh.name.indexOf(":"))) ? [] : [`${PERSON_PACK}: ${mesh.name} is no suit paint channel`]),
    ...HELD.flatMap(id => drawn(person, heldRoot(id))),
  );
  // A person who fights wears the person pack's suit: only machines have a root of their own.
  if (machines) for (const enemy of Object.values(CONTENT.enemies)) {
    if (enemy.rig === "PERSON") continue;
    const name = `machine:${enemy.model ?? enemy.id}`, root = rootOf(machines, name);
    if (!root) { faults.push(`machines: no root ${name}`); continue; }
    faults.push(...drawn(machines, name), ...bones(machines, name, enemy.rig as RigKind));
    const skeleton = root.skeleton && new Rig(machines, name);
    for (const kind of ["muzzle", "head"]) {
      const anchor = root.anchors.find(candidate => candidate.extras.anchor === kind);
      if (!anchor?.bone || !anchor.local || !skeleton?.byName.has(anchor.bone)) faults.push(`machines/${name}: no ${kind} anchor on a bone`);
    }
  }
  if (weapons) for (const name of new Set(Object.values(CONTENT.weaponTypes).map(type => weaponRoot(type.id)))) {
    const root = rootOf(weapons, name);
    if (!root?.meshes.some(mesh => weapons.json.materials[mesh.material]!.family !== "emissive")) faults.push(`weapons/${name}: no body`);
    if (!root?.anchors.some(anchor => anchor.extras.anchor === "muzzle")) faults.push(`weapons/${name}: no muzzle anchor`);
  }

  // view/chests.ts: every chest model has its root, every placed chest its lid, and each plain find its body.
  const chest = await pack("chest");
  if (chest) {
    faults.push(...CHEST_MODELS.flatMap(name => rootOf(chest, name) ? [] : [`chest: no root ${name}`]));
    // A plain find lies as it is, drawn whole: every other placed find opens by its lids.
    const placed = new Set(Object.values(CONTENT.zones).flatMap(zone => [...zone.chests, ...zone.containers].map(found => found.model)));
    for (const name of placed) if (!isPlainFind(name))
      if (!rootOf(chest, name)?.anchors.some(anchor => anchor.extras.anchor === "lid")) faults.push(`chest/${name}: no lid`);
    for (const [name, body] of Object.entries(PLAIN_FINDS))
      if (!rootOf(chest, name)?.meshes.some(mesh => mesh.name === body)) faults.push(`chest/${name}: no ${body}`);
  }

  // view/cabin-model.ts: every interior part's pack holds its root.
  for (const part of interiorParts()) {
    const source = await pack(interiorPackId(part));
    if (source) faults.push(...drawn(source, interiorRoot(part)));
  }

  // view/pet.ts: the pets pack holds every pet root and the bones its channels turn.
  const pets = await pack(PETS_PACK);
  if (pets) for (const name of Object.keys(PET_ROOTS)) {
    if (!rootOf(pets, name)?.skeleton) { faults.push(`${PETS_PACK}/${name}: no skeleton`); continue; }
    const skeleton = new Rig(pets, name);
    faults.push(...drawn(pets, name), ...petKind(name).channels.filter(({ bone }) => !skeleton.byName.has(bone)).map(({ bone }) => `${PETS_PACK}/${name}: no bone ${bone}`));
  }

  // view/training.ts: every training target's prop rides its swing anchor in its zone's room packs.
  for (const zone of Object.values(CONTENT.zones)) {
    if (!zone.training?.length) continue;
    const swings = new Set<string>();
    for (const room of ZONE_ROOMS[zone.id] ?? []) {
      const source = await pack(roomPackId(room));
      if (!source) continue;
      const root = rootOf(source, `room:${room}`);
      for (const mesh of root?.meshes ?? []) if (drawnInRoom(source.json.materials[mesh.material]!.family) && mesh.anchor && root!.anchors.some(anchor => anchor.name === mesh.anchor)) swings.add(mesh.anchor);
    }
    for (const target of zone.training) if (!swings.has(`${target.prop}-swing`)) faults.push(`${zone.id}/${target.id}: no ${target.prop}-swing anchor`);
  }

  // audio.ts: every music track has its measured loudness.
  const music = assetPath(assets, MUSIC_METADATA);
  if (!music) faults.push(`no ${MUSIC_METADATA}`);
  else {
    const levels = await Bun.file(music).json() as Record<string, MusicMetadata>;
    faults.push(...Object.keys(MUSIC_TRACKS).filter(cue => !(levels[cue]?.rms! > 0)).map(cue => `${MUSIC_METADATA}: ${cue} has no measured loudness`));
  }
  return faults;
}

/** The build's last step: throws naming every fault in the staged output, so it is never published. */
export async function assertBuiltOutput(assets: string): Promise<void> {
  const faults = await builtOutputFaults(assets);
  if (faults.length) throw new Error(`the built output is incomplete:\n${faults.slice(0, 40).map(fault => `  ${fault}`).join("\n")}` +
    (faults.length > 40 ? `\n  … ${faults.length - 40} more` : ""));
}
