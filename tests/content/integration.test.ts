import { describe, expect, test } from "bun:test";
import { CONTENT, CONTENT_FILES, type Objective } from "../../src/shared/content";
import { loadContent } from "../../src/shared/content/validate";
import { CONTENT_DEPENDENCIES as live, SPACE_REFERENCES, validateContentIntegration } from "../../tools/lib/content-integration";
import { assertContentIntegration } from "../../tools/lib/content-check";
import type { ContentDependencies } from "../../tools/lib/content-integration";

function without<T extends object>(registry: T, id: string): T {
  const copy = { ...registry };
  Reflect.deleteProperty(copy, id);
  return copy;
}
const check = (patch: Partial<ContentDependencies>) => validateContentIntegration(CONTENT, { ...live, ...patch });

describe("authority content integration", () => {
  test("the content gate passes on the game's content, which the game then trusts unchecked", async () => {
    await assertContentIntegration();
  });

  test("an enemy reusing another's model needs that model's animation set", () => {
    const enemy = { ...CONTENT.enemies.MAINTENANCE_DRONE!, id: "NEW_ENEMY", model: "MAINTENANCE_DRONE" };
    const reused = loadContent({ ...CONTENT_FILES, "enemies.ts": [...Object.values(CONTENT.enemies), enemy] }, SPACE_REFERENCES).enemies.NEW_ENEMY!;
    expect(() => validateContentIntegration({ ...CONTENT, enemies: { NEW_ENEMY: reused, MAINTENANCE_DRONE: CONTENT.enemies.MAINTENANCE_DRONE! } },
      { ...live, models: { MAINTENANCE_DRONE: live.models.MAINTENANCE_DRONE! }, animations: without(live.animations, "MAINTENANCE_DRONE") }))
      .toThrow("content enemy NEW_ENEMY: missing animation set of build/machines/maintenance-drone.ts");
  });

  test("player shot, held status and animation support fail with their authored ability owner", () => {
    const pistol = CONTENT.weaponTypes.PISTOL!;
    expect(() => validateContentIntegration({ ...CONTENT, weaponTypes: { ...CONTENT.weaponTypes, PISTOL: { ...pistol, shot: { ...pistol.shot, palette: "no_such_family" } } } }))
      .toThrow("content weapon type PISTOL: missing colour family no_such_family");
    expect(() => check({ statuses: { ...live.statuses, OVERCLOCK: { ...live.statuses.OVERCLOCK, look: { effect: "no_such_effect", anchor: "head" } } } }))
      .toThrow("content status OVERCLOCK: missing held effect no_such_effect");
    const cues = new Set(live.cues);
    cues.delete("overclock_loop");
    expect(() => check({ cues })).toThrow("content status OVERCLOCK: missing audio cue overclock_loop");
    const stance = live.playerAnimation.stances.PISTOL!;
    expect(() => check({ playerAnimation: { ...live.playerAnimation, stances: { ...live.playerAnimation.stances,
      PISTOL: { ...stance, fire: without(without(stance.fire!, "FIRE"), "default") } } } }))
      .toThrow("content ability FIRE: missing player animation for weapon PISTOL");
    const redline = CONTENT.abilities.REDLINE!;
    expect(() => validateContentIntegration({ ...CONTENT, abilities: { ...CONTENT.abilities, REDLINE: { ...redline, presentation: undefined } } }))
      .toThrow("content ability REDLINE: missing self-cast gesture (presentation.gesture)");
    expect(() => validateContentIntegration({ ...CONTENT, abilities: { ...CONTENT.abilities, REDLINE: { ...redline, presentation: { gesture: "no_such_gesture" } } } }))
      .toThrow("content ability REDLINE: missing gesture no_such_gesture");
  });

  test("a new damaging ability inherits its weapon's shot, sound and animation; its overrides and absent held effects are valid", () => {
    const ability = { ...CONTENT.abilities.FIRE!, id: "NEW_SHOT" };
    const content = { ...CONTENT, abilities: { ...CONTENT.abilities, NEW_SHOT: ability } };
    // Painted, as content must be before it passes.
    const art: ContentDependencies = { ...live, paintings: { ...live.paintings, painted: (kind, id) => id === ability.id || live.paintings.painted(kind, id) } };
    expect(() => validateContentIntegration(content, art)).not.toThrow();
    const cued = { ...content, abilities: { ...content.abilities, NEW_SHOT: { ...ability, presentation: { shot: { travel: "no_such_cue" } } } } };
    expect(() => validateContentIntegration(cued, art)).toThrow("content ability NEW_SHOT: missing audio cue no_such_cue");
    expect(() => check({ statuses: { ...live.statuses, OVERCLOCK: { ...live.statuses.OVERCLOCK, look: null } } })).not.toThrow();
    const reused = { ...CONTENT, abilityPools: { ...CONTENT.abilityPools,
      PISTOL_SIGNATURE: { ...CONTENT.abilityPools.PISTOL_SIGNATURE!, weaponType: "SMG" } } };
    expect(() => validateContentIntegration(reused)).not.toThrow();
    const twoHand = live.playerAnimation.stances.SMG!;
    expect(() => validateContentIntegration(reused, { ...live, playerAnimation: { ...live.playerAnimation,
      stances: { ...live.playerAnimation.stances, SMG: { ...twoHand, fire: without(twoHand.fire!, "default") } } } }))
      .toThrow("content ability FIRE: missing player animation for weapon SMG");
  });

  test.each([
    ["geometry", { layouts: without(live.layouts, "ELLIS_YARD") }],
    ["generated bake asset yard-light", { zoneBakes: live.zoneBakes.filter(source => source.zone !== "ELLIS_YARD") }],
    ["authoritative zone shard", { shards: live.shards.filter(shard => shard.id !== "ELLIS_YARD") }],
    ["rooms", { rooms: without(live.rooms, "ELLIS_YARD") }],
    ["bake", { bakes: without(live.bakes, "ELLIS_YARD") }],
    ["room look YARD_WORKSHOP", { looks: without(live.looks, "YARD_WORKSHOP") }],
    ["room acoustics YARD_WORKSHOP", { acoustics: without(live.acoustics, "YARD_WORKSHOP") }],
    ["location music", { musicZones: without(live.musicZones, "ELLIS_YARD") }],
    ["window dressing", { dressing: without(live.dressing, "ELLIS_YARD") }],
    ["generated asset room-yard-workshop for zone ELLIS_YARD", { assets: live.assets.filter(asset => asset.id !== "room-yard-workshop") }],
    ["generated asset space-depots", { assets: live.assets.filter(asset => asset.id !== "space-depots") }],
  ] satisfies [string, Partial<ContentDependencies>][])('%s has a precise zone owner', (dependency, patch) => {
    expect(() => check(patch)).toThrow(`content zone ELLIS_YARD: missing ${dependency}`);
  });

  test("a nonempty bake name must name the actual generated bake, and window roots must exist", () => {
    expect(() => check({ bakes: { ...live.bakes, ELLIS_YARD: "unbuilt-light" } }))
      .toThrow("content zone ELLIS_YARD: missing generated bake asset unbuilt-light");
    const dressing = live.dressing.ELLIS_YARD!;
    expect(() => check({ dressing: { ...live.dressing, ELLIS_YARD: { ...dressing,
      exterior: { ...dressing.exterior, roots: [{ root: "missing-window-root", at: [0, 0, 0], yaw: 0 }] } } } }))
      .toThrow(`content zone ELLIS_YARD: missing window root ${dressing.exterior.pack}/missing-window-root`);
    expect(() => check({ stations: live.stations.map(station => station.id === "FARADAY" ? { ...station, zone: "MISSING_ZONE" } : station) }))
      .toThrow("content waypoint FARADAY activity TRANSPORTER:FARADAY: missing transporter destination FARADAY");
  });
  test("room geometry and room loading cannot silently diverge", () => {

    expect(() => check({ layouts: { ...live.layouts, ELLIS_YARD: live.layouts.ELLIS_YARD!.filter(room => room.id !== "YARD_WORKSHOP") } }))
      .toThrow("content zone ELLIS_YARD: missing room geometry YARD_WORKSHOP");
    expect(() => check({ rooms: { ...live.rooms, ELLIS_YARD: ["YARD_BERTH"] } }))
      .toThrow("content zone ELLIS_YARD: missing loaded room YARD_WORKSHOP");
  });

  test("location playlists require real, named tracks and complete geographic coverage", () => {
    const station = live.stations[0]!;
    expect(() => check({ musicStations: without(live.musicStations, station.id) }))
      .toThrow(`content structure ${station.id}: missing approach music`);
    expect(() => check({ musicRegions: without(live.musicRegions, "LUNA") }))
      .toThrow("content body LUNA: missing region music");
    expect(() => check({ playlists: { ...live.playlists, GANTRY: [] } }))
      .toThrow("content music area GANTRY: missing tracks");
    expect(() => check({ playlists: { ...live.playlists, GANTRY: ["music_wing_tense", "music_wing_tense"] } }))
      .toThrow("content music area GANTRY: missing unique tracks");
    expect(() => check({ playlists: { ...live.playlists, FARADAY: ["music_menu_anthem"] } }))
      .toThrow("content music area FARADAY: missing menu-only anthem");
    expect(() => check({ playlists: { ...live.playlists, MENU: ["music_cabin_felt"] } }))
      .toThrow("content music area MENU: missing anthem playlist");
    expect(() => check({ musicTracks: without(live.musicTracks, "music_station_piano") }))
      .toThrow("content music area FARADAY: missing track identity music_station_piano");
    const cues = new Set(live.cues);
    cues.delete("music_station_piano");
    expect(() => check({ cues })).toThrow("content music area FARADAY: missing audio cue music_station_piano");
    expect(() => check({ mix: without(live.mix, "music_station_piano") }))
      .toThrow("content music area FARADAY: missing audio mix music_station_piano");
    expect(() => check({ playlists: { ...live.playlists, FARADAY: ["music_station_hub"], SUNDOWN: ["music_cabin_felt", "music_cabin_dream"] } }))
      .toThrow("content music track music_station_piano: missing playlist");
  });

  test("generated machine, animation, auto, cast, special, death and audio edges are mandatory", () => {
    expect(() => check({ models: without(live.models, "MAINTENANCE_DRONE") }))
      .toThrow("content enemy MAINTENANCE_DRONE: missing machine model build/machines/maintenance-drone.ts");
    expect(() => check({ animations: without(live.animations, "MAINTENANCE_DRONE") }))
      .toThrow("content enemy MAINTENANCE_DRONE: missing animation set of build/machines/maintenance-drone.ts");
    const set = live.animations.MAINTENANCE_DRONE!;
    expect(() => check({ models: { ...live.models, MAINTENANCE_DRONE: { ...live.models.MAINTENANCE_DRONE!, rig: "HOVER" } } }))
      .toThrow("content enemy MAINTENANCE_DRONE: missing machine rig CART: build/machines/maintenance-drone.ts builds HOVER");
    expect(() => check({ animations: { ...live.animations, MAINTENANCE_DRONE: { ...set, actions: without(set.actions, "death:left") } } }))
      .toThrow("content enemy MAINTENANCE_DRONE: missing animation death:left");
    for (const [action, part] of [["LUNGE", "windup"], ["LUNGE:release", "release"]] as const) {
      expect(() => check({ animations: { ...live.animations, MAINTENANCE_DRONE: { ...set, actions: without(set.actions, action) } } }))
        .toThrow(`content enemy MAINTENANCE_DRONE: missing animation ${part} clip for LUNGE (${part}s.LUNGE in build/machines/maintenance-drone.ts)`);
    }
    expect(() => check({ animations: { ...live.animations, MAINTENANCE_DRONE: { ...set, swings: without(set.swings!, "JAB") } } }))
      .toThrow("content enemy MAINTENANCE_DRONE: missing swing clips for auto JAB (swings.JAB in build/machines/maintenance-drone.ts)");
    const cutter = live.animations.INDUSTRIAL_CUTTER!;
    expect(() => check({ animations: { ...live.animations, INDUSTRIAL_CUTTER: { ...cutter, actions: without(cutter.actions, "SWEEP:dash") } } }))
      .toThrow("content enemy INDUSTRIAL_CUTTER: missing animation dash clip for SWEEP (dashes.SWEEP in build/machines/industrial-cutter.ts)");
    const clips = new Map(live.clips);
    clips.delete(set.locomotion.idle.id);
    expect(() => check({ clips })).toThrow(`content enemy MAINTENANCE_DRONE: missing registered clip ${set.locomotion.idle.id}`);
    expect(() => check({ mix: without(live.mix, "drone_windup") })).toThrow("content enemy MAINTENANCE_DRONE: missing audio mix drone_windup");
    const cues = new Set(live.cues);
    cues.delete("drone_lunge");
    expect(() => check({ cues })).toThrow("content enemy MAINTENANCE_DRONE: missing audio cue drone_lunge");
    expect(() => check({ models: { ...live.models, ORPHAN: live.models.MAINTENANCE_DRONE! } }))
      .toThrow("content machine model build/machines/orphan.ts: missing enemy ORPHAN in content/enemies.ts");
    expect(() => check({ effectIds: new Set([...live.effectIds].filter(id => id !== "waterJet")) }))
      .toThrow("content enemy IRRIGATION_SPRAYER: missing effect waterJet for auto verb SQUIRT");
  });

  test("an enemy's own sound choices name cues that exist", () => {
    const sound = (sounds: { idleRate: number; defeat?: string; auto?: string }) => validateContentIntegration(loadContent({
      ...CONTENT_FILES, "enemies.ts": Object.values(CONTENT.enemies).map(enemy => enemy.id === "MAINTENANCE_DRONE" ? { ...enemy, sounds } : enemy),
    }, SPACE_REFERENCES));
    expect(() => sound({ idleRate: 1.2, defeat: "nowhere_defeat" })).toThrow("content enemy MAINTENANCE_DRONE: missing audio cue nowhere_defeat");
    expect(() => sound({ idleRate: 1.2, auto: "nowhere_jab" })).toThrow("content enemy MAINTENANCE_DRONE: missing audio cue nowhere_jab");
    expect(() => sound({ idleRate: 1.2, defeat: "welder_defeat", auto: "auto_swing" })).not.toThrow(/content enemy/);
  });

  test("authority validation resolves canonical waypoints, station events, races and marker courses", () => {
    for (const mode of ["waypoint", "dock", "race", "course"] as const) {
      const quests = structuredClone(Object.values(CONTENT.quests));
      const quest = quests.find(quest => quest.objectives.some(objective => objective.place.kind === "SPACE"))!;
      const id = quest.objectives.find(objective => objective.place.kind === "SPACE")!.id;
      quest.objectives = quest.objectives.map((objective): Objective => objective.id !== id ? objective : {
        id, kind: "GO", target: "MISSING_PLACE", place: { kind: "SPACE", target: mode === "dock" ? "MISSING_PLACE:DOCK" : "MISSING_PLACE" },
        count: mode === "course" ? 2 : 1, label: "Fly to the missing place",
        ...(mode === "race" ? { activity: "RACE" } : {}),
        ...(mode === "race" || mode === "dock" ? { feedback: "Destination reached" } : {}),
        ...(mode === "course" ? { sequence: ["MISSING_PLACE:0", "MISSING_PLACE:1"] } : {}),
      });
      expect(() => loadContent({ ...CONTENT_FILES, "quests.ts": quests }, SPACE_REFERENCES)).toThrow("MISSING_PLACE");
    }
  });

  test("waypoint activities must resolve actual loaded resource, spawn and race registries", () => {
    expect(() => check({ races: new Map([...live.races].filter(([id]) => id !== "FARADAY_LOOP")) }))
      .toThrow("waypoint FARADAY activity RACE:FARADAY_LOOP: missing timed race FARADAY_LOOP");
    expect(() => check({ spawns: live.spawns.filter(spawn => spawn.id !== "SPILL_SKIFFS") }))
      .toThrow("waypoint HAULERS_SPILL activity COMBAT:SPILL_SKIFFS: missing spawn SPILL_SKIFFS");
    expect(() => check({ mineables: new Map([...live.mineables].filter(([, mineable]) => mineable.sourceId !== "KESTREL_TELESCOPE")) }))
      .toThrow("waypoint KESTREL_TELESCOPE activity GATHERING:CACHE:KESTREL_TELESCOPE: missing mineable source KESTREL_TELESCOPE");
  });

  test("race ownership is explicit and its displayed target must match the real beacon", () => {
    const faraday = live.waypoints.get("FARADAY")!, ellis = live.waypoints.get("ELLIS_YARD")!;
    const race = faraday.activities.find(activity => activity.kind === "RACE")!;
    const waypoints = new Map(live.waypoints);
    waypoints.set(ellis.id, { ...ellis, position: race.position, activities: [...ellis.activities,
      { ...race, markerId: `activity:${ellis.id}:${race.id}` }] });
    expect(() => check({ waypoints })).toThrow("unique activity ownership of RACE:FARADAY_LOOP");
    waypoints.set(ellis.id, { ...ellis, position: race.position });
    expect(() => check({ waypoints })).not.toThrow();
    waypoints.set(faraday.id, { ...faraday, activities: faraday.activities.map(activity => activity === race
      ? { ...activity, position: ellis.position } : activity) });
    expect(() => check({ waypoints })).toThrow("race beacon FARADAY_LOOP");
    waypoints.set(faraday.id, { ...faraday, activities: faraday.activities.map(activity => activity === race
      ? { ...activity, markerId: ellis.id } : activity) });
    expect(() => check({ waypoints })).toThrow("marker identity activity:FARADAY:RACE:FARADAY_LOOP");
  });
});
