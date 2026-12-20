// Faraday's scene and sampling inputs, independent of caching and transport.
import { SOL, SOL_SKY, SPACE_MODELS } from "../../src/shared/space";
import { FARADAY_SHAPE } from "../../src/shared/station-shape";
import { linearColor, SPACE_LOOK } from "../../src/shared/look";
import { earthshineColor, skyLight } from "../../src/shared/space-sky";
import type { Quat, Vec3 } from "../../src/engine/math";
import { skyFrom } from "../../src/engine/space";
import { lightingOf } from "../../src/engine/look";
import { NO_PROBE, LAMP_RECORD_FLOATS } from "../../src/engine/bake-format";
import { lampRecord } from "../../src/engine/lamp-record";
import type { Pack } from "../../src/engine/pack";
import { emitterLights, lampKindOf, Occluders } from "../core/lights";
import { PAINT } from "../space/faraday-kit";
import { KIND, stationScene, type Scene } from "./scene";
import { STOPS, shared } from "./trace";
import type { ExteriorEnvironment } from "./shared";
import type { Chart } from "./charts";
import type { ProbeBox } from "../../src/engine/gi";

export const EXTERIOR_ROOTS = [SPACE_MODELS.station.root, SPACE_MODELS.station.glazing] as const;
export const EXTERIOR_GRID = { spacing: 8, classify: 1, sun: 0.25, lampCell: 16 } as const;
const faraday = SOL.structures.find(station => station.id === "FARADAY")!;
const localRotation: Quat = [-faraday.orientation[0], -faraday.orientation[1], -faraday.orientation[2], faraday.orientation[3]];
const triple = (v: readonly number[]): Vec3 => [v[0]!, v[1]!, v[2]!];

/**
 * Fixed system sky expressed in the same axes as the charts and directional probe maps (shared/space-sky.ts), the
 * bodies' light cooled as open space's shade takes Earthshine (space-sky.ts `earthshineColor`).
 */
export function exteriorEnvironment(): ExteriorEnvironment {
  const view = skyFrom(SOL_SKY, faraday.position, localRotation);
  const original = lightingOf(SPACE_LOOK);
  const sky = skyLight(view, original.sunColor, original.bodyLight!, SPACE_LOOK.exposure!);
  for (const body of sky.bodies) body.albedo = earthshineColor(body.albedo);
  return { sun: view.sunDirection, sunTan: Math.tan(view.sunAngularRadius), exposure: SPACE_LOOK.exposure!, ...sky };
}

/** The only authored exterior-probe bounds source. A yard adds its shared probeBounds as another entry here. */
export function exteriorProbeBoxes(): ProbeBox[] {
  const deck = FARADAY_SHAPE.dockDeck;
  return [{
    min: [deck.center[0] - deck.half[0] - 12, deck.center[1] - deck.half[1], deck.center[2] - deck.half[2] - 12],
    max: [deck.center[0] + deck.half[0] + 12, deck.center[1] + deck.half[1] + 52, deck.center[2] + deck.half[2] + 12],
  }];
}

/** Sparse union of working volumes, never a station-wide populated cube. */
export function exteriorProbeGrid(boxes: readonly ProbeBox[] = exteriorProbeBoxes()) {
  const min = triple([0, 1, 2].map(k => Math.min(...boxes.map(box => box.min[k]!))));
  const max = triple([0, 1, 2].map(k => Math.max(...boxes.map(box => box.max[k]!))));
  const spacing = EXTERIOR_GRID.spacing;
  const origin = triple(min.map(v => v + spacing / 2));
  const counts = triple(max.map((v, k) => Math.floor((v - origin[k]!) / spacing) + 1));
  const points = counts[0] * counts[1] * counts[2];
  const slots = new Uint32Array(points).fill(NO_PROBE), entries: number[] = [];
  const inside = shared(Uint8Array, 1, Math.ceil(points / 8));
  for (let z = 0; z < counts[2]; z++) for (let y = 0; y < counts[1]; y++) for (let x = 0; x < counts[0]; x++) {
    const p = [origin[0] + x * spacing, origin[1] + y * spacing, origin[2] + z * spacing];
    const within = (margin: number) => boxes.some(box => [0, 1, 2].every(k => p[k]! >= box.min[k]! - margin && p[k]! <= box.max[k]! + margin));
    if (!within(spacing / 2)) continue;
    const i = x + counts[0] * (y + counts[1] * z);
    slots[i] = entries.length;
    entries.push(i);
    if (within(0)) inside[i >> 3] = inside[i >> 3]! | (1 << (i & 7));
  }
  return { origin, counts, slots, entries: new Uint32Array(entries), inside, active: entries.length };
}

export function exteriorScene(pack: Pack): Scene {
  const scene = stationScene([pack], [0], [EXTERIOR_ROOTS]);
  // Only the hull's lamps (catalogue kinds) and architectural windows/heat illuminate it. Signals remain visible glow.
  const radiatingColors = new Set<string>([
    PAINT.window, PAINT.windowCool, PAINT.windowDim, PAINT.bay, PAINT.bayMid, PAINT.baySheen, PAINT.bayDim, PAINT.growLight, PAINT.heat,
  ].map(radiator => radiator.color!));
  const occluding: number[] = [];
  for (let t = 0; t < scene.kind.length; t++) if (scene.kind[t] === KIND.surface && scene.stops[t])
    for (let k = 0; k < 9; k++) occluding.push(scene.corners[t * 9 + k]!);
  const occluders = new Occluders(new Float32Array(occluding));
  const records: Float32Array[] = [];
  for (let p = 0; p < scene.paints.length; p++) {
    const paint = scene.paints[p]!;
    if (paint.family !== "emissive") continue;
    const kind = lampKindOf(paint), fitted = kind !== undefined;
    const radiating = radiatingColors.has(paint.color!);
    const vertices: number[] = [], normals: number[] = [];
    for (let t = 0; t < scene.kind.length; t++) {
      if (scene.paint[t] !== p) continue;
      if (!fitted) {
        scene.stops[t] = radiating ? scene.stops[t]! | STOPS.bounce : scene.stops[t]! & ~STOPS.bounce;
        continue;
      }
      for (let k = 0; k < 9; k++) vertices.push(scene.corners[t * 9 + k]!);
      for (let k = 0; k < 3; k++) normals.push(...scene.normals.subarray(t * 3, t * 3 + 3));
    }
    if (!fitted || !vertices.length) continue;
    const mesh = { positions: new Float32Array(vertices), normals: new Float32Array(normals), indices: Uint32Array.from({ length: vertices.length / 3 }, (_, i) => i) };
    for (const light of emitterLights(mesh, { kind }, null, occluders)) {
      const record = new Float32Array(LAMP_RECORD_FLOATS);
      lampRecord(light, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], linearColor(paint.color!), [1, 1, 1], record, 0);
      records.push(record);
    }
  }
  scene.lamps = new Float32Array(records.length * LAMP_RECORD_FLOATS);
  records.forEach((record, i) => scene.lamps.set(record, i * LAMP_RECORD_FLOATS));
  scene.lampRoom = new Uint8Array(records.length);
  return scene;
}

/** Every triangle of a fine chart must lie within the docking region; the wheel and spine use 1m texels. */
export function exteriorTexel(scene: Scene, chart: Chart): number {
  const deck = FARADAY_SHAPE.dockDeck;
  return chart.triangles.every(t => [0, 1, 2].every(v => {
    const p = t * 9 + v * 3;
    return Math.abs(scene.corners[p]! - deck.center[0]) <= deck.half[0] + 12 &&
      scene.corners[p + 1]! >= deck.center[1] - deck.half[1] - 2 && scene.corners[p + 1]! <= deck.center[1] + deck.half[1] + 60 &&
      Math.abs(scene.corners[p + 2]! - deck.center[2]) <= deck.half[2] + 12;
  })) ? 0.25 : 1;
}
