// What open space holds besides ships (the space view): station exteriors (Faraday's, or the
// depot's) at their anchors, the physical sites (landmarks, wrecks, beacons), and every field's
// pieces round the eye (field-view.ts), all from shared/space.ts and shared/fields.ts so they stand exactly where the
// flight model collides with them. The Split Booster's breakup (debris.ts) tumbles on the server clock and never
// collides, as the stations' and landmarks' moving parts and lamps keep it (station-motion.ts). The beacons' lamps and
// the wrecks' last lights blink, drawn no smaller than a few pixels however far, so a place reads from kilometres off.
import type { Sprite } from "../../engine/forward";
import type { SpaceInstance } from "../../engine/space";
import type { MeshHandle } from "../../engine/world";
import { add, distance, rightOf, rotate, scale, upOf, type Quat, type Vec3 } from "../../shared/flight";
import { SOL, SPACE_MODELS } from "../../shared/space";
import { SOL_RACE_BEACONS } from "./race";
import { beaconPose } from "./ring-light";
import type { SceneContext } from "../scenes/context";
import { loadFaradayBake, loadStandingBake } from "./lighting";
import type { Bake } from "../../engine/bake-format";
import type { PackHandle } from "../../engine/world";
import type { StandingBake } from "../../engine/standing-bake";
import { DEBRIS_SIZES_SEEN, debrisRotation, SOL_DEBRIS, type Debris } from "./debris";
import { STANDING_STRUCTURES } from "../../shared/standing-structures";
import { createBerthScenery, type BerthScenery } from "./berth-scenery";
import { drawCacheLights } from "./cache-lights";
import { createStationMotion, type StationMotion } from "./station-motion";
import { MOTION_PACK } from "../../shared/station-motion";
import type { LandmarkId } from "../../shared/landmarks";
import { lensCenter as outerLamp } from "../../shared/landmarks/outer-marker";
import { LAMP_AT as tranquilityLamp } from "../../shared/landmarks/tranquility-beacon";
import { createFieldView, type FieldViewState } from "./field-view";

/** Only nearby breakup pieces need a fresh tumble pose. */
const TUMBLE_REACH = 4000;
/** Lights farther than this are left dark; nearer, a light is drawn at least `angular` radians across. */
const LIGHTS = { reach: 30_000, angular: 0.0035 } as const;
/**
 * The sites' lights, in their models' own frames (before scale): `size` metres across, `color` linear
 * HDR, blinking `period` seconds with the light `on` for that share of it (1: steady), `flicker` for a failing light.
 */
interface Light { at: Vec3; size: number; color: [number, number, number]; period: number; on: number; flicker?: boolean }
const SITE_LIGHTS: Partial<Record<"BEACON" | "WRECK", readonly Light[]>> = {
  // build/space/beacon.ts: the amber lamp in its cage atop the mast, and the cyan running lights round the drum's waist.
  BEACON: [
    { at: [0, 4.6, 0], size: 2.4, color: [5, 3.1, 1.2], period: 2, on: 0.22 },
    { at: [0, 4.6, 0], size: 0.9, color: [1.6, 1, 0.45], period: 1, on: 1 },
    ...[0, 1, 2, 3, 4, 5].map((k): Light => ({ at: [Math.cos((k * Math.PI) / 3) * 1.25, 0.2, Math.sin((k * Math.PI) / 3) * 1.25], size: 0.35, color: [0.5, 1.5, 2], period: 1, on: 1 })),
  ],
  // build/space/wreck.ts: the red marker still blinking on the dead bridge of the bent bow, and two running lights failing,
  // aft at the starboard waist and on the bow.
  WRECK: [
    { at: [0.06, 7.1, -15.8], size: 1.6, color: [5, 0.9, 0.45], period: 1.4, on: 0.3 },
    { at: [5.6, 0.9, 12.5], size: 0.8, color: [1.8, 2.4, 2.8], period: 1, on: 1, flicker: true },
    { at: [-1.6, 6.3, -22.4], size: 0.8, color: [3, 2.2, 1.2], period: 1, on: 1, flicker: true },
  ],
};
const LANDMARK_LIGHTS: Partial<Record<LandmarkId, readonly Light[]>> = {
  "outer-marker": [
    { at: outerLamp, size: 3, color: [2.5, 1.7, 0.7], period: 3, on: 0.18 },
  ],
  "tranquility-beacon": [
    { at: tranquilityLamp, size: 2, color: [0.45, 1.2, 1.4], period: 1, on: 1 },
  ],
};

export interface Scenery {
  /** Every exterior asset loaded and its scenery instances constructed, before arrival can reveal. */
  readonly ready: Promise<void>;
  /** Reinstates the shared exterior's resident transport after a scene is mounted. */
  light(): void;
  /** Streams fields and draws lights over `pixels` CSS pixels high; call once a frame before rendering. */
  update(eye: Vec3, view: Quat, fovY: number, pixels: number, seconds: number, serverSeconds: number): void;
  /** The rocks broken now (mining.ts ids): hidden until they come back. The set is read again on each call. */
  setBroken(broken: ReadonlySet<string>): void;
  /** A bolt bit rock `id`, leaving `health` of `max`: it flashes, and glows warmer the nearer it is to breaking. */
  hit(id: string, health: number, max: number): void;
  visible(on: boolean): void;
  /** Matched profiling toggle: permanent landmark shells/caretakers, never route terrain or ore. */
  landmarks(on?: boolean): { enabled: boolean; placed: number; visible: number };
  /** Matched profiling toggle: the booster's breakup, drawn and turning or neither; omit to inspect. */
  debris(on?: boolean): boolean;
  /** Matched profiling toggle: the stations' and landmarks' moving parts and lamps (station-motion.ts); omit to inspect. */
  motion(on?: boolean): boolean | null;
  /** Matched profiling toggle: every field's pieces (field-view.ts), and what it draws now; omit to inspect. */
  fields(on?: boolean): FieldViewState;
  dispose(): void;
}

export function createScenery(ctx: SceneContext): Scenery {
  const space = ctx.renderer.space, world = ctx.renderer.world;
  const all = new Set<SpaceInstance>();
  const localTerrain: { position: Vec3; items: SpaceInstance[]; visible: boolean; landmark: boolean; debris?: true; structure?: string }[] = [];
  /** The Split Booster's breakup pieces, each turned on the server clock while near (debris.ts). */
  const debris: { piece: Debris; items: SpaceInstance[] }[] = [];
  /** The fields' models: the rocks' pack, the hulk's and the freight's roots together (fields.ts FIELD_MODELS). */
  const pieceRoots = new Map<string, readonly MeshHandle[]>();
  const fields = createFieldView(ctx, () => pieceRoots);
  let berthScenery: BerthScenery | null = null;
  let stationMotion: StationMotion | null = null;
  let shown = true, disposed = false;
  let landmarksShown = true, debrisShown = true;
  let broken: ReadonlySet<string> = new Set();
  let stationBake: Bake | null = null, stationPack: PackHandle | null = null;
  let standingBake: StandingBake | null = null;
  const lightSpace = () => {
    if (standingBake && shown && !disposed) ctx.renderer.placeStandingBaked(standingBake);
    if (stationBake && stationPack && shown && !disposed) {
      const station = SOL.structures.find(candidate => candidate.id === "FARADAY")!;
      ctx.renderer.placeSpaceBaked(stationBake, [stationPack], { position: station.position, rotation: station.orientation });
    }
  };

  /** `standing`: hardware that never moves (a station, a depot, a landmark, a wreck), whose parts shadow one another (space.ts). */
  const place = (meshes: readonly MeshHandle[], position: Vec3, rotation: Quat, scale = 1, standing = false, sunBake = 0) => meshes.flatMap(mesh =>
    space.placeCopies(mesh, { position, rotation, scale }, { castsShadow: true, standing, sunBake }).map(item => {
      world.setVisible(item.instance, shown);
      all.add(item);
      return item;
    }));
  const load = async (pack: string) => (await ctx.pack(pack)).handle.roots;

  const ready = (async () => {
    const [stationRoots, depotRoots, rockRoots, wreckRoots, beaconRoots, landmarkRoots, cargoRoots, motionRoots, orbitalLight, sunlight] = await Promise.all([
      load(SPACE_MODELS.station.pack), load(SPACE_MODELS.depots.pack), ctx.pack(SPACE_MODELS.rocks.pack).then(pack => pack.handle.roots),
      ctx.pack(SPACE_MODELS.wreck.pack).then(pack => pack.handle.roots), load(SPACE_MODELS.beacon.pack), load(SPACE_MODELS.landmarks.pack),
      ctx.pack(SPACE_MODELS.cargo.pack).then(pack => pack.handle.roots), load(MOTION_PACK), loadFaradayBake(), loadStandingBake(),
    ]);
    if (disposed) return;
    for (const roots of [rockRoots, wreckRoots, cargoRoots]) for (const [root, meshes] of roots ?? []) pieceRoots.set(root, meshes);
    standingBake = sunlight;
    const rootPacks: Record<string, ReadonlyMap<string, readonly MeshHandle[]> | null> = { [SPACE_MODELS.station.pack]: stationRoots, [SPACE_MODELS.depots.pack]: depotRoots, [SPACE_MODELS.wreck.pack]: wreckRoots, [SPACE_MODELS.landmarks.pack]: landmarkRoots };
    for (const structure of STANDING_STRUCTURES) {
      const index = sunlight.json.structures.findIndex(entry => entry.id === structure.id);
      const meshes = structure.roots.flatMap(root => rootPacks[structure.pack]?.get(root) ?? []);
      const items = place(meshes, structure.position, structure.rotation, structure.scale, true, index + 1);
      if (structure.id === "station:FARADAY") for (const item of items) {
        world.setBaked(item.instance, true);
      }
      const poi = structure.id.startsWith("site:") ? SOL.sites.find(poi => `site:${poi.id}` === structure.id) : null;
      if (poi?.landmark || structure.id.startsWith("ice:"))
        localTerrain.push({ position: structure.position, items, visible: true, landmark: !!poi?.landmark, structure: structure.id });
    }
    ctx.renderer.placeStandingBaked(sunlight);
    if (motionRoots) {
      stationMotion = createStationMotion(ctx.renderer, motionRoots);
      stationMotion.visible(shown);
    }
    if (orbitalLight) {
      stationBake = orbitalLight;
      stationPack = (await ctx.pack(SPACE_MODELS.station.pack)).handle;
      if (disposed) return;
      lightSpace();
    }
    for (const poi of SOL.sites) if (poi.model === "BEACON") place(beaconRoots?.get(SPACE_MODELS.beacon.root) ?? [], poi.position, poi.rotation, poi.scale);
    // Each race's start beacon stands whether or not its race runs. It is never solid: it stands on the line into the
    // first gate, where a ship flying in from behind it would strike it.
    for (const beacon of SOL_RACE_BEACONS.values()) {
      const { position, rotation } = beaconPose(beacon);
      place(beaconRoots?.get(SPACE_MODELS.beacon.root) ?? [], position, rotation);
    }
    const berth = SOL.sites.find(p => p.id === "OUTER_GIANTS_BERTH");
    if (berth && landmarkRoots) berthScenery = createBerthScenery(ctx, berth, landmarkRoots.get("berth-service-drone") ?? [], place);
    const boosterDebris: SpaceInstance[] = [];
    for (const piece of SOL_DEBRIS) {
      const items = place(landmarkRoots?.get(piece.model) ?? [], piece.position, debrisRotation(piece, ctx.now() / 1000), piece.size);
      debris.push({ piece, items });
      boosterDebris.push(...items);
    }
    const booster = SOL.sites.find(p => p.id === "ELLIS_SPLIT_BOOSTER")!;
    localTerrain.push({ position: booster.position, items: boosterDebris, visible: true, landmark: false, debris: true });
  })();

  let clock = 0;
  /** One model's lights at its pose, blinking on the shared clock, sized to stay visible from afar. */
  function drawSet(lights: readonly Light[], position: Vec3, rotation: Quat, size: number, eye: Vec3, right: Vec3, up: Vec3) {
    if (distance(position, eye) > LIGHTS.reach) return;
    for (const [i, light] of lights.entries()) {
      const phase = (clock / light.period + i * 0.37) % 1;
      let level = phase < light.on ? 1 : 0;
      if (light.flicker) level = Math.max(0, Math.sin(clock * 13.1 + i) + Math.sin(clock * 7.3 + i * 2) + Math.sin(clock * 2.9) * 1.2) > 0.4 ? 1 : 0.15;
      if (level <= 0) continue;
      const at = add(position, rotate(rotation, scale(light.at, size)));
      const half = Math.max(light.size * size, distance(at, eye) * LIGHTS.angular) / 2;
      const sprite: Sprite = {
        center: space.local(at), right: scale(right, half), up: scale(up, half),
        color: [light.color[0] * level, light.color[1] * level, light.color[2] * level, 1], shape: "disc", blend: "add", softness: 1,
      };
      ctx.renderer.forward.add(sprite);
    }
  }
  /** Each site's lights. */
  function drawLights(eye: Vec3, view: Quat) {
    const right = rightOf(view), up = upOf(view);
    for (const poi of SOL.sites) {
      const lights = poi.landmark ? landmarksShown ? LANDMARK_LIGHTS[poi.landmark] : undefined
        : poi.model === "BEACON" || poi.model === "WRECK" ? SITE_LIGHTS[poi.model] : undefined;
      if (lights) drawSet(lights, poi.position, poi.rotation, poi.scale, eye, right, up);
    }
  }

  return {
    ready,
    light: lightSpace,
    update(eye, view, fovY, pixels, seconds, serverSeconds) {
      clock = serverSeconds;
      if (shown && landmarksShown) drawCacheLights(ctx.renderer, eye, view, serverSeconds, broken);
      berthScenery?.(eye, shown && landmarksShown);
      for (const terrain of localTerrain) {
        const visible = shown && (!terrain.landmark || landmarksShown) && (!terrain.debris || debrisShown) && distance(eye, terrain.position) < 9000;
        if (terrain.visible === visible) continue;
        terrain.visible = visible;
        for (const item of terrain.items) world.setVisible(item.instance, visible);
        if (terrain.structure) stationMotion?.structure(terrain.structure, visible);
      }
      stationMotion?.update(eye, view, serverSeconds);
      if (shown) drawLights(eye, view);
      for (const { piece, items } of debris) {
        if (!shown || !debrisShown || distance(eye, piece.position) > Math.min(TUMBLE_REACH, piece.size * DEBRIS_SIZES_SEEN)) continue;
        const at = { position: piece.position, rotation: debrisRotation(piece, serverSeconds), scale: piece.size };
        for (const item of items) space.move(item, at);
      }
      fields.update(eye, view, fovY, pixels, seconds, serverSeconds);
    },
    setBroken(next) {
      broken = next;
      fields.setBroken(next);
    },
    hit(id, health, max) {
      fields.hit(id, health, max);
    },
    landmarks(on) {
      if (on !== undefined) {
        landmarksShown = on;
        for (const terrain of localTerrain) {
          if (!terrain.landmark) continue;
          terrain.visible = false;
          for (const item of terrain.items) world.setVisible(item.instance, false);
          if (terrain.structure) stationMotion?.structure(terrain.structure, false);
        }
        berthScenery?.(null, shown && on);
      }
      let placed = 0, visible = 0;
      for (const terrain of localTerrain) {
        if (!terrain.landmark) continue;
        placed += terrain.items.length;
        if (terrain.visible) visible += terrain.items.length;
      }
      return { enabled: landmarksShown, placed, visible };
    },
    debris(on) {
      if (on !== undefined) debrisShown = on;
      return debrisShown;
    },
    motion(on) {
      return stationMotion?.enabled(on) ?? null;
    },
    fields(on) {
      return fields.enabled(on);
    },
    visible(on) {
      shown = on;
      for (const item of all) world.setVisible(item.instance, on);
      for (const terrain of localTerrain) terrain.visible = on;
      fields.visible(on);
      berthScenery?.(null, on && landmarksShown);
      stationMotion?.visible(on);
    },
    dispose() {
      disposed = true;
      for (const item of all) space.remove(item);
      fields.dispose();
      stationMotion?.dispose();
      all.clear();
    },
  };
}
