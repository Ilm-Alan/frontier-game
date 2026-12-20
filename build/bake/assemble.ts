import { BAKE_VERSION, CHART_FLOATS, LIGHT_WORDS, NO_CHART, ROOM_MAP_RECORD_FLOATS, ROOM_MAP_WORDS, SUN_LIT, SUN_SHADE, SUN_TILE_BYTES, SUN_TILE_WORDS, writeBake, type BakeJson } from "../../src/engine/bake-format";
import { pack, type Grid } from "./charts";
import type { Scene } from "./scene";
import { ATLAS_WIDTH, UNIT_CHART, PROBE_SPACING, type Unit } from "./unit";
import { bakeProbeSupport, writeBakeParts, writeBakeProbeParts, type BakePartsOutput, type WordRun } from "./parts";

/**
 * The bake from its rooms' parts: every room's charts packed into one light atlas (as a bake of the whole station
 * packs them), their tiles, cells, lamps and probes in turn, and their rooms' maps in the order of the zone's boxes.
 */
export function assemble(
  units: readonly Unit[], scenes: readonly Scene[], slots: Uint32Array, active: number, origin: [number, number, number],
  counts: [number, number, number], draft: boolean, placement: BakeJson["rooms"], spacing = PROBE_SPACING, output?: BakePartsOutput,
): Uint8Array<ArrayBuffer> {
  const W = ATLAS_WIDTH;
  const grids: Grid[] = units.flatMap(unit => Array.from({ length: unit.charts.length / UNIT_CHART }, (_, c) => {
    const g = unit.charts.subarray(c * UNIT_CHART + 6, c * UNIT_CHART + 12);
    return { texel: [g[0]!, g[1]!], origin: [g[2]!, g[3]!], width: g[4]!, height: g[5]!, x: 0, y: 0 } satisfies Grid;
  }));
  const H = pack(grids, W);
  const tiles = units.reduce((n, unit) => n + unit.tiles, 0);
  if (H > 16384) throw new Error(`bake: light atlas ${H} rows overflows 16384`);
  const chartCount = grids.length;
  const cellCount = units.reduce((n, unit) => n + unit.sunCells.length, 0);
  const lampBase: number[] = [];
  scenes.reduce((base, scene) => { lampBase.push(base); return base + scene.lampRoom.length; }, 0);
  const lampRecords = new Float32Array(scenes.reduce((n, scene) => n + scene.lamps.length, 0));
  scenes.forEach((scene, r) => lampRecords.set(scene.lamps, lampBase[r]! * 16));
  const lampLight = new Uint32Array(W * H), indirect = new Uint32Array(W * H), direction = new Uint8Array(W * H * 4);
  const lightKey = new Uint8Array(W * H);
  const charts = new Float32Array(chartCount * CHART_FLOATS), sunCells = new Uint32Array(cellCount), sun = new Uint8Array(tiles * SUN_TILE_BYTES);
  const triangleCharts = new Uint32Array(scenes.reduce((n, scene) => n + scene.packTriangles[0]!, 0));
  const probeRecords = new Float32Array(active * 4), probeIrradiance = new Uint16Array(active * 64 * 3), probeDistance = new Uint16Array(active * 144 * 2);
  // Each room map's place: the rank of its box among the boxes baked.
  const mapOrder = units.flatMap(unit => [...unit.roomMapBoxes]).sort((a, b) => a - b), mapCount = mapOrder.length;
  const roomMapRecords = new Float32Array(mapCount * ROOM_MAP_RECORD_FLOATS), roomMaps = new Uint32Array(mapCount * ROOM_MAP_WORDS);
  const stats: Record<string, number> = { charts: chartCount, lightTexels: W * H, sunCells: cellCount, sunTiles: tiles, lamps: lampRecords.length / 16, probes: active, roomMaps: mapCount };
  // A one-texel axis is read at its middle; otherwise chart metres to texels: its scale and offset into `charts` at `at`.
  const axis = (texel: number, origin: number, size: number, place: number, at: number) => {
    charts[at] = size === 1 ? 0 : 1 / texel;
    charts[at + 1] = size === 1 ? place + 0.5 : place - origin / texel;
  };
  let chartBase = 0, cellBase = 0, tileBase = 0, triangleBase = 0;
  const coverage = new Map<string, WordRun[]>(), sunAt = 8 + W * H * LIGHT_WORDS, mapsAt = sunAt + tiles * SUN_TILE_WORDS;
  units.forEach((unit, r) => {
    const pack = placement[r]!.pack, runs = output ? coverage.get(pack) ?? [] : undefined;
    if (runs) coverage.set(pack, runs);
    let j = 0;
    for (let c = 0; c < unit.charts.length / UNIT_CHART; c++) {
      const u = c * UNIT_CHART, g = grids[chartBase + c]!, o = (chartBase + c) * CHART_FLOATS;
      for (let k = 0; k < 6; k++) charts[o + k] = unit.charts[u + k]!;
      axis(g.texel[0], g.origin[0], g.width, g.x, o + 6);
      axis(g.texel[1], g.origin[1], g.height, g.y, o + 8);
      if (unit.charts[u + 12]! < 0) charts.set([-1, 0, 0, 0, 0, 0], o + 10);
      else {
        charts[o + 10] = unit.charts[u + 12]! + cellBase;
        for (let k = 1; k < 6; k++) charts[o + 10 + k] = unit.charts[u + 12 + k]!;
      }
      if (runs) for (let y = 0; y < g.height; y++)
        runs.push({ at: 8 + ((g.y + y) * W + g.x) * LIGHT_WORDS, count: g.width * LIGHT_WORDS });
      const { lampLight: lamps, indirect: bounce, lightKey: keys, direction: turns } = unit;
      for (let y = 0; y < g.height; y++) for (let x = 0, i = (g.y + y) * W + g.x; x < g.width; x++, i++, j++) {
        lampLight[i] = lamps[j]!; indirect[i] = bounce[j]!; lightKey[i] = keys[j]!;
        direction[i * 4] = turns[j * 4]!; direction[i * 4 + 1] = turns[j * 4 + 1]!; direction[i * 4 + 2] = turns[j * 4 + 2]!; direction[i * 4 + 3] = turns[j * 4 + 3]!;
      }
    }
    unit.triangleCharts.forEach((chart, t) => { triangleCharts[triangleBase + t] = chart === NO_CHART ? NO_CHART : chart + chartBase; });
    unit.sunCells.forEach((cell, i) => { sunCells[cellBase + i] = cell === SUN_SHADE || cell === SUN_LIT ? cell : cell + tileBase; });
    sun.set(unit.sun.subarray(0, unit.tiles * SUN_TILE_BYTES), tileBase * SUN_TILE_BYTES);
    if (runs) runs.push({ at: sunAt + tileBase * SUN_TILE_WORDS, count: unit.tiles * SUN_TILE_WORDS });
    unit.probes.forEach((index, k) => {
      const p = slots[index]!;
      probeRecords.set(unit.probeRecords.subarray(k * 4, (k + 1) * 4), p * 4);
      probeIrradiance.set(unit.probeIrradiance.subarray(k * 192, (k + 1) * 192), p * 192);
      probeDistance.set(unit.probeDistance.subarray(k * 288, (k + 1) * 288), p * 288);
    });
    unit.roomMapBoxes.forEach((box, k) => {
      const m = mapOrder.indexOf(box);
      roomMapRecords.set(unit.roomMapRecords.subarray(k * ROOM_MAP_RECORD_FLOATS, (k + 1) * ROOM_MAP_RECORD_FLOATS), m * ROOM_MAP_RECORD_FLOATS);
      roomMaps.set(unit.roomMaps.subarray(k * ROOM_MAP_WORDS, (k + 1) * ROOM_MAP_WORDS), m * ROOM_MAP_WORDS);
      if (runs) runs.push({ at: mapsAt + m * ROOM_MAP_WORDS, count: ROOM_MAP_WORDS });
    });
    for (const name of ["sceneCharts", "coarseTexels", "sunCharts"]) stats[name] = (stats[name] ?? 0) + unit.stats[name]!;
    for (const name of ["hiddenCharts", "hiddenLightTexels", "hiddenSunTiles"])
      if (unit.stats[name] !== undefined) stats[name] = (stats[name] ?? 0) + unit.stats[name]!;
    chartBase += unit.charts.length / UNIT_CHART; cellBase += unit.sunCells.length; tileBase += unit.tiles;
    triangleBase += scenes[r]!.packTriangles[0]!;
  });
  if (draft) stats.draft = 1;
  const json: Omit<BakeJson, "sections"> = {
    version: BAKE_VERSION,
    rooms: [...placement],
    charts: chartCount, lamps: lampRecords.length / 16, light: { width: W, height: H }, sun: { tiles },
    probes: { origin, spacing, counts, active }, stats,
  };
  if (output) {
    json.parts = writeBakeParts(output, coverage, at => {
      if (at >= mapsAt) return roomMaps[at - mapsAt]!;
      if (at >= sunAt) {
        const i = (at - sunAt) * 4;
        return sun[i]! | (sun[i + 1]! << 8) | (sun[i + 2]! << 16) | (sun[i + 3]! << 24);
      }
      const i = Math.floor((at - 8) / LIGHT_WORDS), channel = (at - 8) % LIGHT_WORDS;
      if (channel === 0) return lampLight[i]!;
      if (channel === 1) return indirect[i]!;
      if (channel === 2) {
        const d = i * 4;
        return direction[d]! | (direction[d + 1]! << 8) | (direction[d + 2]! << 16) | (direction[d + 3]! << 24);
      }
      return lightKey[i]!;
    });
    const support = new Map<string, Uint32Array>();
    units.forEach((unit, r) => {
      const pack = placement[r]!.pack;
      // Both renderers reject buried probes before sampling; their immutable maps need not travel.
      const needed = bakeProbeSupport(scenes[r]!.corners, unit.probes, slots, origin, counts, spacing)
        .filter(slot => probeRecords[slot * 4 + 3]! < 1);
      const previous = support.get(pack);
      support.set(pack, previous ? Uint32Array.from([...new Set([...previous, ...needed])].sort((a, b) => a - b)) : needed);
    });
    json.probeParts = writeBakeProbeParts(output, support, probeIrradiance, probeDistance);
  }
  return writeBake(json, {
    triangleCharts, charts, lampRecords, sunCells,
    lampLight: output ? new Uint32Array(0) : lampLight,
    indirect: output ? new Uint32Array(0) : indirect, direction: output ? new Uint8Array(0) : direction,
    lightKey: output ? new Uint8Array(0) : lightKey, sun: output ? new Uint8Array(0) : sun,
    probeSlots: slots, probeRecords,
    probeIrradiance: output ? new Uint16Array(0) : probeIrradiance,
    probeDistance: output ? new Uint16Array(0) : probeDistance,
    roomMapRecords, roomMaps: output ? new Uint32Array(0) : roomMaps,
  });
}
