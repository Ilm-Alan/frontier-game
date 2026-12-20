// Authority-only dependency gate over the resolved registries: what content needs of code, art, sound and space as the
// game resolves them. Never imported by shared content or the browser bundle. tools/lib/content-check.ts runs it after
// the content files and the space sources pass, so every registry here resolves from checked data.
import type { Content } from "../../src/shared/content";
import { SOL, SPACE_MODELS, systemWorld, type StarSystem } from "../../src/shared/space";
import { raceGates, SOL_COURSES, SOL_RACES } from "../../src/shared/race";
import { raceBeaconPosition } from "../../src/shared/race-rules";
import { SOL_MINEABLES } from "../../src/shared/mining";
import { FIGHT, patrolReach, SOL_SPAWNS, type Spawn } from "../../src/shared/fight";
import { SOL_REGION_EDGES, type RegionEdge } from "../../src/shared/deep-space";
import { contact, distance, keelOffsets } from "../../src/shared/flight";
import { waypointProximityRadius } from "../../src/shared/waypoint";
import { MINING_FIELDS } from "../../content/mining";
import HULL_SOLIDS from "../../src/shared/hull-solids.json";
import { openGround, roomBoxes, terrainPackId, ZONE_LAYOUTS } from "../../src/shared/world";
import { decorPackId } from "../../src/engine/assets";
import { ROOM_LOOKS, ZONE_BAKES, ZONE_ROOMS } from "../../src/shared/look";
import { WINDOW_DRESSING } from "../../src/shared/window-dressing";
import { STANDING_STRUCTURES } from "../../src/shared/standing-structures";
import { MOTION_PACK } from "../../src/shared/station-motion";
import { ACOUSTICS, MIX, MUSIC_TRACKS, PLAYLISTS } from "../../src/shared/audio-content";
import { MUSIC_REGIONS, MUSIC_STATIONS, MUSIC_ZONES } from "../../src/shared/music";
import { channelOf, showsOf } from "../../src/shared/combat/effects";
import { abilityCarrier, UNARMED_WEAPON, type ShotLook } from "../../src/shared/content";
import { MODEL_SETS, CLIPS, PERSON_SET } from "../../src/client/anim";
import { EFFECT_IDS, FAMILY_IDS } from "../../src/client/view/effect-ids";
import { MARK_NAMES } from "../../src/client/hud/marks";
import { CHART_SIZE } from "../../src/client/space/chart";
import { STATUSES } from "../../src/shared/combat/statuses";
import { ASSETS, ZONE_BAKE_SOURCES } from "../../build/registry";
import { modelFile } from "../../build/machines/kit/files";
import { modelFile as weaponFile } from "../../build/weapons/kit/files";
import type { WeaponData, WeaponGeometry } from "../../build/weapons/kit/model";
import { WEAPON_GEOMETRIES } from "../../build/weapons/kit/geometries";
import { WEAPON_MODELS } from "../../src/shared/weapon-models";
import { painted, paintingFile, paintingIds, recordFile, showpieceOf } from "../../build/client/paintings";
import { PAINTED_KINDS, weaponPainting } from "../../src/shared/art";
import { SPACE_CALL } from "../../src/shared/patrol";
import type { MachineShape } from "../../build/machines/kit/model";
import { autoVerb, telegraphVerb } from "../../src/shared/enemy-verbs";
import { MACHINE_SHAPES } from "../../src/shared/machine-models";
import { CUE_IDS } from "../../build/audio/recipes";
import { shardsFor } from "../../src/server/shard/addresses";

export const SPACE_REFERENCES = {
  waypoints: SOL.waypoints, stations: new Set(SOL.stations.map(({ id }) => id)), races: new Set(SOL_RACES.keys()), courses: SOL_COURSES,
  bodies: new Set(SOL.bodies.filter(body => body.kind !== "SUN").map(({ id }) => id)),
};

/** Injectable real consumer registries, not a second list of content requirements. */
export const CONTENT_DEPENDENCIES = {
  layouts: ZONE_LAYOUTS, rooms: ZONE_ROOMS, bakes: ZONE_BAKES, looks: ROOM_LOOKS,
  dressing: WINDOW_DRESSING,
  windowRoots: {
    [SPACE_MODELS.station.windowPack]: [SPACE_MODELS.station.windowRoot],
    [SPACE_MODELS.depots.pack]: Object.values(SPACE_MODELS.depots.windowRoots).flatMap(roots => roots ?? []),
  } as Readonly<Record<string, readonly string[]>>,
  marks: new Set<string>(MARK_NAMES), chartSize: CHART_SIZE,
  system: SOL as StarSystem, regions: SOL_REGION_EDGES as readonly RegionEdge[],
  stations: SOL.stations, orbitalStructures: SOL.structures, bodies: SOL.bodies, waypoints: SOL.waypoints,
  fields: SOL.fields, mineables: SOL_MINEABLES, spawns: SOL_SPAWNS as readonly Spawn[], races: SOL_RACES, hullSolids: HULL_SOLIDS as Readonly<Record<string, unknown>>,
  zoneBakes: ZONE_BAKE_SOURCES, shards: shardsFor(),
  structures: STANDING_STRUCTURES, assets: ASSETS, models: MACHINE_SHAPES as Readonly<Record<string, MachineShape>>, animations: MODEL_SETS, clips: CLIPS,
  playerAnimation: PERSON_SET, weaponData: WEAPON_MODELS as Readonly<Record<string, WeaponData>>, geometries: WEAPON_GEOMETRIES as Readonly<Record<string, WeaponGeometry>>,
  paintings: { painted, showpiece: showpieceOf },
  statuses: STATUSES, effectIds: new Set<string>(EFFECT_IDS), families: new Set<string>(FAMILY_IDS),
  acoustics: ACOUSTICS, musicZones: MUSIC_ZONES, musicStations: MUSIC_STATIONS, musicRegions: MUSIC_REGIONS,
  musicTracks: MUSIC_TRACKS, playlists: PLAYLISTS, mix: MIX, cues: new Set<string>(CUE_IDS),
};
export type ContentDependencies = typeof CONTENT_DEPENDENCIES;

/**
 * What only the resolved system shows (content/validate-space.ts checks it as authored): every place's extent covers
 * its field, hull and cache; every field has pieces, its mined rocks placed and, grown, clear of their neighbours;
 * region cores stand apart; every patrol keeps within its place's proximity, its enemy at its place's level; and every
 * station's spread holds the largest hull, nose to tail, anywhere in it clear of every solid (shared/space.ts spreadPose).
 */
export function validateSpace(system: StarSystem, spawns: readonly Spawn[], regions: readonly RegionEdge[], content: Pick<Content, "spaceEnemies" | "ships">): void {
  const fail = (where: string, message: string): never => { throw new Error(`content/systems: ${where}: ${message}`); };
  const hull = Object.values(content.ships).reduce((most, ship) => ({ radius: Math.max(most.radius, ship.radius), keel: Math.max(most.keel, ship.keel) }), { radius: 0, keel: 0 });
  const hullReach = Math.max(...keelOffsets(hull).map(Math.abs)) + hull.radius, world = systemWorld(system);
  for (const station of system.stations) {
    const { center, radius } = station.spread, ball = radius + hullReach;
    let met: string | null = null;
    world.colliders(center, ball, solid => { if (!met && contact(center, ball, solid)) met = `${solid.kind.toLowerCase()} at ${solid.center.map(Math.round).join(", ")}`; });
    if (met) fail(`station ${station.id}`, `its spread, grown by the largest hull's ${hullReach.toFixed(1)} m reach, meets a ${met}`);
  }
  for (const waypoint of system.waypoints.values()) {
    const site = system.sites.find(site => site.id === waypoint.id);
    if (site && !(waypoint.radius >= site.fieldRadius)) fail(`waypoint ${waypoint.id}`, "radius must be positive and cover the place's field, hull and cache");
  }
  for (const field of system.fields) {
    const where = `field ${field.id}`;
    if (!field.rocks.length && !field.layers.length) fail(where, "a field needs rocks or strew");
    if (field.ore && !field.rocks.length) fail(where, "only named rocks are mined");
    for (const index of Object.values(MINING_FIELDS[field.id]?.rocks ?? {}).flat()) {
      const rock = field.rocks.find(rock => rock.id === `${field.id}:${index}`);
      if (!rock) {
        if (field.ore) fail(where, `${field.id}:${index}: mining rock does not exist`);
        continue;
      }
      for (const other of field.rocks)
        if (other !== rock && distance(other.position, rock.position) < other.radius + rock.radius) fail(where, `mined rock ${rock.id} grows into a neighbour`);
    }
  }
  for (const a of regions) for (const b of regions)
    if (a.regionId < b.regionId && distance(a.center, b.center) <= a.radius + b.radius) fail(system.id, `regions ${a.regionId} and ${b.regionId} overlap`);
  for (const spawn of spawns) {
    const spawnFail = (message: string): never => { throw new Error(`content/systems spawns: ${spawn.id}: ${message}`); };
    const owner = [...system.waypoints.values()].find(w => w.activities.some(a => a.kind === "COMBAT" && a.spawnId === spawn.id)) ?? spawnFail("no waypoint owns it");
    const reach = distance(spawn.position, owner.position) + patrolReach(spawn), enemy = content.spaceEnemies[spawn.enemyId]!;
    if (reach > waypointProximityRadius(owner))
      spawnFail(`patrols ${Math.round(reach)} m from ${owner.id}, beyond its ${Math.round(waypointProximityRadius(owner))} m proximity`);
    const [low, high] = owner.levels;
    const fits = low < high ? enemy.level >= low && enemy.level <= high : Math.abs(enemy.level - low) <= FIGHT.levelFit;
    if (!fits) spawnFail(`${enemy.id} (level ${enemy.level}) does not fit ${owner.id} (${low < high ? `levels ${low}–${high}` : `level ${low}`})`);
  }
  // Hostile camps of one faction stand beyond each other's call, as a camp's own members do (patrol.ts territorySpacing):
  // starting a fight in one never calls the next.
  const hostile = spawns.filter(spawn => (spawn.disposition ?? content.spaceEnemies[spawn.enemyId]!.disposition) === "HOSTILE");
  for (const [i, a] of hostile.entries()) for (const b of hostile.slice(i + 1)) {
    const faction = content.spaceEnemies[a.enemyId]!.faction, gap = distance(a.position, b.position) - patrolReach(a) - patrolReach(b);
    if (faction === content.spaceEnemies[b.enemyId]!.faction && gap <= SPACE_CALL)
      fail(`spawns ${a.id} and ${b.id}`, `hostile ${faction} patrols ${Math.round(gap)} m apart, inside the ${SPACE_CALL} m call`);
  }
}

/** Stops at the first broken edge, naming its authored owner and exact missing dependency. */
export function validateContentIntegration(content: Content, deps: ContentDependencies = CONTENT_DEPENDENCIES): void {
  validateSpace(deps.system, deps.spawns, deps.regions, content);
  const need = (owner: string, dependency: string, present: unknown) => {
    if (!present) throw new Error(`content ${owner}: missing ${dependency}`);
  };
  const owners = new Map<string, string>();
  const own = (owner: string, target: string) => {
    need(owner, `unique activity ownership of ${target} (already owned by ${owners.get(target)})`, !owners.has(target));
    owners.set(target, owner);
  };
  const samePosition = (a: readonly number[], b: readonly number[]) => a.every((n, i) => n === b[i]);

  const shown = paintingIds(content);
  for (const kind of PAINTED_KINDS) for (const id of shown[kind])
    need(`${kind} ${id}`, `painting ${paintingFile(kind, id)} with its request record ${recordFile(kind, id)}`, deps.paintings.painted(kind, id));
  for (const waypoint of deps.waypoints.values()) for (const activity of waypoint.activities) {
    const owner = `waypoint ${waypoint.id} activity ${activity.id}`;
    const markerId = activity.kind === "TRANSPORTER" || activity.kind === "GATHERING" && "fieldId" in activity
      ? waypoint.id : `activity:${waypoint.id}:${activity.id}`;
    need(owner, `marker identity ${markerId}`, activity.markerId === markerId);
    switch (activity.kind) {
      case "GATHERING": {
        const sourceId = "fieldId" in activity ? activity.fieldId : activity.cacheId;
        const resources = [...deps.mineables.values()].filter(mineable => mineable.sourceId === sourceId &&
          ("cacheId" in activity ? mineable.kind === "CACHE" : mineable.kind !== "CACHE"));
        need(owner, `mineable source ${sourceId}`, resources.length);
        const field = "fieldId" in activity ? deps.fields.find(field => field.id === activity.fieldId) : undefined;
        const position = "cacheId" in activity ? resources[0]?.rock.position : field?.center;
        const name = "cacheId" in activity ? "Salvage cache" : field?.name;
        need(owner, `gathering position ${sourceId}`, position && samePosition(activity.position, position));
        need(owner, `gathering name ${sourceId}`, activity.name === name);
        need(owner, `gathering identity ${sourceId}`, activity.id === `GATHERING:${"cacheId" in activity ? "CACHE" : "FIELD"}:${sourceId}`);
        // A site's cache and its field share the site's id: each is its own source, owned once.
        own(owner, activity.id);
        break;
      }
      case "COMBAT": {
        const spawn = deps.spawns.find(spawn => spawn.id === activity.spawnId);
        need(owner, `spawn ${activity.spawnId}`, spawn);
        const enemy = spawn && content.spaceEnemies[spawn.enemyId];
        need(owner, `loot-bearing enemy for ${activity.spawnId}`, enemy && content.loot[enemy.loot]);
        need(owner, `spawn position ${activity.spawnId}`, spawn && samePosition(activity.position, spawn.position));
        need(owner, `enemy name ${activity.spawnId}`, activity.name === enemy?.name);
        need(owner, `combat identity ${activity.spawnId}`, activity.id === `COMBAT:${activity.spawnId}`);
        own(owner, `COMBAT:${activity.spawnId}`);
        break;
      }
      case "RACE": {
        const race = deps.races.get(activity.raceId);
        need(owner, `timed race ${activity.raceId}`, race);
        const gates = race && raceGates(race);
        need(owner, `race beacon ${activity.raceId}`, race && gates && samePosition(activity.position, raceBeaconPosition(gates[0]!.position, gates[1]!.position, race.level)));
        need(owner, `race name ${activity.raceId}`, activity.name === race?.name);
        need(owner, `race identity ${activity.raceId}`, activity.id === `RACE:${activity.raceId}`);
        own(owner, `RACE:${activity.raceId}`);
        break;
      }
      case "TRANSPORTER": {
        const station = deps.stations.find(station => station.id === activity.stationId);
        const zone = station ? content.zones[station.zone] : undefined;
        need(owner, `transporter destination ${activity.stationId}`, zone && zone.pads.length);
        need(owner, `station position ${activity.stationId}`, station && samePosition(activity.position, station.position));
        need(owner, `station name ${activity.stationId}`, activity.name === station?.name);
        need(owner, `transporter identity ${activity.stationId}`, activity.id === `TRANSPORTER:${activity.stationId}`);
        own(owner, `TRANSPORTER:${activity.stationId}`);
        break;
      }
    }
  }
  for (const mineable of deps.mineables.values())
    need(`resource ${mineable.sourceId}`, "owning waypoint", owners.has(`GATHERING:${mineable.kind === "CACHE" ? "CACHE" : "FIELD"}:${mineable.sourceId}`));
  for (const spawn of deps.spawns) need(`spawn ${spawn.id}`, "owning waypoint", owners.has(`COMBAT:${spawn.id}`));
  for (const race of deps.races.values()) need(`race ${race.id}`, "owning waypoint", owners.has(`RACE:${race.id}`));
  for (const station of deps.stations) need(`station ${station.id}`, "owning waypoint", owners.has(`TRANSPORTER:${station.id}`));
  // A quest item from rocks needs rocks of its ore in the field its place gathers from.
  for (const quest of content.questList) for (const o of quest.objectives) {
    if (o.kind !== "GET" || o.source?.kind !== "ROCK") continue;
    const source = o.source, fields = new Set(o.place.kind === "SPACE" ? deps.waypoints.get(o.place.target)?.activities
      .flatMap(activity => activity.kind === "GATHERING" && "fieldId" in activity ? [activity.fieldId] : []) : []);
    need(`quest ${quest.id} objective ${o.id}`, `rocks of ${source.ore} at ${o.place.target}`,
      [...deps.mineables.values()].some(rock => rock.ore === source.ore && fields.has(rock.sourceId)));
  }
  const asset = (owner: string, id: string, zone?: string) =>
    need(owner, `generated asset ${id}${zone ? ` for zone ${zone}` : ""}`, deps.assets.some(source => source.id === id && (!zone || source.zone === zone)));
  const cue = (owner: string, id: string) => {
    need(owner, `audio cue ${id}`, deps.cues.has(id));
    need(owner, `audio mix ${id}`, Object.hasOwn(deps.mix, id));
  };
  const usedTracks = new Set<string>();
  for (const [area, tracks] of Object.entries(deps.playlists)) {
    const owner = `music area ${area}`;
    need(owner, "tracks", tracks.length);
    need(owner, "unique tracks", new Set(tracks).size === tracks.length);
    for (const id of tracks) {
      need(owner, `track identity ${id}`, Object.hasOwn(deps.musicTracks, id));
      need(owner, "menu-only anthem", area === "MENU" || id !== "music_menu_anthem");
      cue(owner, id);
      usedTracks.add(id);
    }
  }
  need("music area MENU", "anthem playlist", deps.playlists.MENU?.length === 1 && deps.playlists.MENU[0] === "music_menu_anthem");
  for (const ship of Object.values(content.ships))
    need(`ship ${ship.id}`, `measured hull solids for model ${ship.model} (src/shared/hull-solids.json)`, deps.hullSolids[ship.model]);
  for (const [id, name] of Object.entries(deps.musicTracks)) {
    const owner = `music track ${id}`;
    need(owner, "display name", name.trim().length);
    cue(owner, id);
    need(owner, "playlist", usedTracks.has(id));
  }
  for (const id of deps.cues)
    if (id.startsWith("music_")) need(`music track ${id}`, "catalog identity", Object.hasOwn(deps.musicTracks, id));
  const area = (owner: string, id: string | undefined) =>
    need(owner, `music playlist ${id}`, id && Object.hasOwn(deps.playlists, id));
  for (const structure of deps.orbitalStructures) {
    const owner = `structure ${structure.id}`;
    need(owner, "approach music", deps.musicStations[structure.id]);
    // Every place has artwork and a chart centre (client/hud/symbols.ts, client/space/chart-placements.ts): both are its record's.
    need(owner, `a symbol named ${structure.mark} (client/hud/marks.ts)`, deps.marks.has(structure.mark));
    need(owner, "a chart centre inside the overview, or null", structure.chart === null
      || (structure.chart[0] >= 0 && structure.chart[0] <= deps.chartSize.width && structure.chart[1] >= 0 && structure.chart[1] <= deps.chartSize.height));
    area(owner, deps.musicStations[structure.id]);
  }
  for (const body of deps.bodies) {
    const owner = `body ${body.id}`;
    need(owner, "region music", deps.musicRegions[body.id]);
    area(owner, deps.musicRegions[body.id]);
  }
  for (const station of deps.stations)
    need(`station ${station.id}`, `zone ${station.zone}`, content.zones[station.zone]);
  for (const zone of Object.values(content.zones)) {
    const owner = `zone ${zone.id}`, layouts = deps.layouts[zone.id], rooms = deps.rooms[zone.id];
    need(owner, "geometry", layouts);
    need(owner, "rooms", rooms);
    need(owner, "authoritative zone shard", deps.shards.some(shard => shard.kind === "ZONE" && shard.id === zone.id));
    need(owner, "location music", deps.musicZones[zone.id]);
    area(owner, deps.musicZones[zone.id]);
    // A zone is a station's rooms, or open ground (its height grid and drawn ground built by build/terrain): a world's
    // surface, or the decks of the station that carries it.
    const station = deps.stations.find(each => each.zone === zone.id);
    need(owner, "a station that carries it, or a surface to stand on", station || zone.surface);
    if (openGround(zone)) asset(owner, terrainPackId(zone.id));
    // A world change is drawn for one captain alone, so it stands where nobody walks: on or within a wall's sill or a
    // colliding prop (a part a prop lacks, set in place), or outside every room, behind glass. On open ground it rests
    // on or in what the ground's build stands there, which is built after this check runs: a test holds it to that
    // (tests/client/interact-anchor.test.ts).
    for (const change of zone.worldChanges ?? []) {
      const keeper = `${owner} world change ${change.id}`, [x, y, z] = change.position;
      asset(keeper, decorPackId(change.model));
      if (openGround(zone)) continue;
      const rests = layouts!.flatMap(roomBoxes).some(({ kind, center, size }) => (kind === "WALL" || kind === "FIXTURE")
        && y >= center[1] - size[1] / 2 - 0.02 && y <= center[1] + size[1] / 2 + 0.02
        && Math.abs(x - center[0]) <= size[0] / 2 && Math.abs(z - center[2]) <= size[2] / 2);
      const outside = !layouts!.some(({ floor }) => x >= floor.minX && x <= floor.maxX && z >= floor.minZ && z <= floor.maxZ);
      need(keeper, "a sill or a prop to rest on or in, or a place outside the rooms behind glass, never floor anyone walks", rests || outside);
    }
    if (!rooms!.length) continue;
    need(owner, "bake", deps.bakes[zone.id]);
    need(owner, `generated bake asset ${deps.bakes[zone.id]}`, deps.zoneBakes.some(source => source.zone === zone.id && source.id === deps.bakes[zone.id]));
    for (const room of rooms!) {
      need(owner, `room geometry ${room}`, layouts!.some(layout => layout.kind === "room" && layout.id === room));
      asset(owner, `room-${room.toLowerCase().replaceAll("_", "-")}`, zone.id);
      need(owner, `room look ${room}`, deps.looks[room]);
      need(owner, `room acoustics ${room}`, deps.acoustics[room]);
    }
    for (const layout of layouts!)
      if (layout.kind === "room") need(owner, `loaded room ${layout.id}`, rooms!.some(room => room === layout.id));
    const windows = zone.windows;
    need(owner, "windows", windows);
    need(owner, `orbital station whose model is its window exterior's ${windows!.exterior.model}`, station?.model === windows!.exterior.model);
    // A model is cut along one zone's rooms (build/space/depots.ts, station-windows) and drawn round them: two zones on one cannot both stand in it.
    const sharing = Object.values(content.zones).filter(other => other.id !== zone.id && other.windows?.exterior.model === windows!.exterior.model);
    need(owner, `its own window exterior model (${windows!.exterior.model} is also ${sharing.map(other => other.id).join(", ")}'s: a model is cut along one zone's rooms, so a zone on a new model needs that model's art)`, sharing.length === 0);
    const dressing = deps.dressing[zone.id];
    need(owner, "window dressing", dressing);
    asset(owner, dressing!.exterior.pack);
    need(owner, "window exterior roots", dressing!.exterior.roots.length);
    for (const { root } of dressing!.exterior.roots)
      need(owner, `window root ${dressing!.exterior.pack}/${root}`, deps.windowRoots[dressing!.exterior.pack]?.includes(root));
    if (dressing!.exterior.movers) {
      need(owner, `standing structure ${dressing!.exterior.movers}`, deps.structures.some(structure => structure.id === dressing!.exterior.movers));
      asset(owner, MOTION_PACK);
    }
  }
  // A world track's collection entry names where it plays: a zone, or a body's region.
  for (const area of Object.keys(deps.playlists)) if (area !== "MENU")
    need(`music area ${area}`, "a zone or region it plays in", Object.values(deps.musicZones).some(music => music === area) || deps.bodies.some(body => deps.musicRegions[body.id] === area));
  for (const id of Object.keys(deps.models))
    need(`machine model ${modelFile(id)}`, `enemy ${id} in content/enemies.ts, with no model of its own`, content.enemies[id] && !content.enemies[id]!.model);
  for (const enemy of Object.values(content.enemies)) {
    const owner = `enemy ${enemy.id}`, model = enemy.model ?? enemy.id, file = modelFile(model);
    // A person who fights plays the person's set; its stance and gestures are held to it below, after the weapons'.
    if (enemy.rig === "PERSON") continue;
    asset(owner, "machines");
    const machine = deps.models[model];
    need(owner, `machine model ${file} (exporting \`model\`)`, machine);
    need(owner, `machine rig ${enemy.rig}: ${file} builds ${machine!.rig}`, machine!.rig === enemy.rig);
    const set = deps.animations[model];
    need(owner, `animation set of ${file}`, set);
    need(owner, `animation rig ${enemy.rig}`, set!.rig === enemy.rig);
    const clip = (id: string, reference: { id: string; rig: string } | undefined) => {
      need(owner, `animation ${id}`, reference);
      need(owner, `registered clip ${reference!.id}`, deps.clips.get(reference!.id) === reference);
      need(owner, `clip rig ${enemy.rig} for ${reference!.id}`, reference!.rig === enemy.rig);
    };
    clip("idle", set!.locomotion.idle);
    need(owner, "forward locomotion", set!.locomotion.cycles[0]?.length);
    for (const cycle of set!.locomotion.cycles) for (const value of cycle ?? []) clip(value.id, value);
    if (set!.locomotion.turn) {
      clip("turn left", set!.locomotion.turn.left);
      clip("turn right", set!.locomotion.turn.right);
    }
    for (const [name, action] of Object.entries(set!.actions)) clip(name, action.clip);
    for (const stance of Object.values(set!.stances))
      for (const value of [stance.idle, stance.aim, stance.charge, stance.additive, stance.stand, ...Object.values(stance.fire ?? {})])
        if (value) clip(value.id, value);
    for (const spin of set!.spins ?? []) clip(spin.clip.id, spin.clip);
    for (const action of ["death:left", "death", "stagger", "hit", "recoil"]) clip(action, set!.actions[action]?.clip);
    for (const attack of enemy.attacks) {
      const verb = telegraphVerb(attack.verb);
      need(owner, `attack verb ${attack.verb} in src/shared/enemy-verbs.ts as a telegraphed attack`, verb);
      cue(owner, verb!.windup);
      if (verb!.release) cue(owner, verb!.release);
      clip(`windup clip for ${attack.verb} (windups.${attack.verb} in ${file})`, set!.actions[attack.verb]?.clip);
      clip(`release clip for ${attack.verb} (releases.${attack.verb} in ${file})`, set!.actions[`${attack.verb}:release`]?.clip);
      if (attack.dash) clip(`dash clip for ${attack.verb} (dashes.${attack.verb} in ${file})`, set!.actions[`${attack.verb}:dash`]?.clip);
    }
    const auto = autoVerb(enemy.auto.verb);
    need(owner, `auto verb ${enemy.auto.verb} in src/shared/enemy-verbs.ts as an auto`, auto);
    const swings = set!.swings?.[enemy.auto.verb];
    need(owner, `swing clips for auto ${enemy.auto.verb} (swings.${enemy.auto.verb} in ${file})`, swings?.length);
    for (const swing of swings ?? []) clip(`auto ${enemy.auto.verb}`, swing);
    cue(owner, enemy.sounds.auto ?? auto!.cue);
    if (auto!.look) need(owner, `effect ${auto!.look.trail} for auto verb ${enemy.auto.verb}`, deps.effectIds.has(auto!.look.trail));
    cue(owner, "machine_idle");
    cue(owner, enemy.sounds.defeat ?? "machine_defeat");
  }
  // A shot's look is data (a weapon type's `shot`, an ability's `presentation.shot`): its effects are ones the renderer draws,
  // its family one it has a palette for, its travel a cue the mixer has.
  const shot = (owner: string, look: Partial<ShotLook>) => {
    for (const effect of [look.trail, look.strike]) if (effect) need(owner, `effect ${effect}`, deps.effectIds.has(effect));
    if (look.palette) need(owner, `colour family ${look.palette}`, deps.families.has(look.palette));
    if (look.travel) cue(owner, look.travel);
  };
  // A weapon type is its record and one model file (build/weapons/<type>.ts): its geometry, muzzle and stance.
  for (const type of Object.values(content.weaponTypes)) {
    const owner = `weapon type ${type.id}`, file = weaponFile(type.id), data = deps.weaponData[type.id];
    cue(owner, type.sounds.fire);
    if (type.sounds.autoHit) cue(owner, type.sounds.autoHit);
    shot(owner, type.shot);
    need(owner, `weapon model ${file}`, data);
    if (data) {
      need(owner, `model root (export const root in ${file})`, data.root);
      need(owner, `muzzle (export const muzzle in ${file})`, data.muzzle);
      need(owner, `geometry (export function geometry in ${file})`, deps.geometries[type.id]);
    }
    // A weapon says where it stands in its painting, in the painting's own record.
    for (const item of Object.values(content.items))
      if (item.kind === "WEAPON" && item.type === type.id)
        need(`item ${item.id}`, `showpiece extent ("showpiece": { "extent": [top, bottom] } in ${recordFile("item", weaponPainting(item))})`, deps.paintings.showpiece(weaponPainting(item)));
    need(owner, `stance (export function person in ${file})`, deps.playerAnimation.stances[type.id]);
  }
  cue("weapon type FISTS", UNARMED_WEAPON.fire);
  shot("weapon type FISTS", UNARMED_WEAPON.shot);
  need("weapon type FISTS", `stance (export function person in ${weaponFile(UNARMED_WEAPON.id)})`, deps.playerAnimation.stances[UNARMED_WEAPON.id]);
  // A status is its registry entry's: its held look is an effect the renderer draws and its loop a cue the mixer has.
  for (const [statusId, entry] of Object.entries(deps.statuses)) {
    const owner = `status ${statusId}`;
    if (entry.look) need(owner, `held effect ${entry.look.effect}`, deps.effectIds.has(entry.look.effect));
    if (entry.sound.loop) cue(owner, entry.sound.loop.cue);
  }
  for (const ability of Object.values(content.abilities)) {
    const owner = `ability ${ability.id}`, presentation = ability.presentation;
    if (ability.sound) cue(owner, ability.sound);
    if (presentation?.shot) shot(owner, presentation.shot);
    for (const effect of [presentation?.rear, presentation?.release?.effect]) if (effect) need(owner, `effect ${effect}`, deps.effectIds.has(effect));
    if (presentation?.release?.on === "START") need(owner, "sound (a cast that shows itself as it takes hold is heard by its sound cue, client/audio.ts startCast)", ability.sound);
    if (presentation?.release?.palette) need(owner, `colour family ${presentation.release.palette}`, deps.families.has(presentation.release.palette));
    // A gesture is a person action: a shared one (person/actions.ts) or a weapon model's own (its `person().actions`).
    const gesture = presentation?.gesture ? deps.playerAnimation.actions[presentation.gesture]?.clip : undefined;
    if (presentation?.gesture) {
      need(owner, `gesture ${presentation.gesture} (a person action: person/actions.ts, or a weapon model's person().actions)`, gesture);
      if (gesture) need(owner, `registered clip ${gesture.id}`, deps.clips.has(gesture.id));
    }
    if (ability.target === "SELF" && showsOf(ability).length) {
      need(owner, "self-cast gesture (presentation.gesture)", presentation?.gesture);
      if (channelOf(ability)) need(owner, "looping recharge animation", gesture && gesture.loop);
    }
    const typeId = abilityCarrier(Object.values(content.abilityPools), ability.id);
    if (ability.target === "SELF" || typeId === undefined) continue;
    const stance = deps.playerAnimation.stances[typeId];
    const clip = stance && (stance.fire?.[ability.id] ?? stance.fire?.default);
    need(owner, `player animation for weapon ${typeId} (fire.${ability.id} or fire.default in ${weaponFile(typeId)})`, clip);
    if (clip) need(owner, `registered clip ${clip.id}`, deps.clips.has(clip.id));
  }
  // A person who fights plays the person's set: its weapon type's stance, and on it the gesture its record names for
  // each of its verbs.
  for (const enemy of Object.values(content.enemies)) {
    if (enemy.rig !== "PERSON") continue;
    const owner = `enemy ${enemy.id}`, { weapon, gestures } = enemy.person!, stance = deps.playerAnimation.stances[weapon];
    need(owner, `weapon stance ${weapon} in the person's animation set`, stance?.aim);
    const shot = (verb: string) => {
      const clip = gestures[verb] === undefined ? undefined : stance!.fire?.[gestures[verb]];
      need(owner, `shot ${gestures[verb]} of the ${weapon} stance (${weaponFile(weapon)}), the gesture of its verb ${verb}`, clip);
      need(owner, `registered clip ${clip!.id}`, deps.clips.has(clip!.id));
    };
    for (const attack of enemy.attacks) {
      const verb = telegraphVerb(attack.verb);
      need(owner, `attack verb ${attack.verb} in src/shared/enemy-verbs.ts as a telegraphed attack`, verb);
      cue(owner, verb!.windup);
      if (verb!.release) cue(owner, verb!.release);
      shot(attack.verb);
    }
    const auto = autoVerb(enemy.auto.verb);
    need(owner, `auto verb ${enemy.auto.verb} in src/shared/enemy-verbs.ts as an auto`, auto);
    shot(enemy.auto.verb);
    cue(owner, enemy.sounds.auto ?? auto!.cue);
    if (auto!.look) need(owner, `effect ${auto!.look.trail} for auto verb ${enemy.auto.verb}`, deps.effectIds.has(auto!.look.trail));
    for (const action of ["death:left", "death", "stagger", "hit"]) need(owner, `person animation ${action}`, deps.playerAnimation.actions[action]);
    cue(owner, enemy.sounds.defeat!);
    cue(owner, enemy.sounds.impact!);
  }
}
