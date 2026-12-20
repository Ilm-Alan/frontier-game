// Remove only lightmap storage enclosed in opaque authored solids. Transport geometry and ray seeds stay intact.
import { FARADAY_SHAPE, type StationBox } from '../../src/shared/station-shape';
import { NO_CHART, SUN_LIT, SUN_SHADE, SUN_TILE_BYTES } from '../../src/engine/bake-format';
import { UNIT_CHART, type Unit } from './unit'
import type { Scene } from './scene';

// These boxes are solid in the orbital generator (not the open mast, freight racks or window-cut hub).
const solidBoxes = [FARADAY_SHAPE.dockDeck, FARADAY_SHAPE.upperNeck, FARADAY_SHAPE.lowerNeck,
  FARADAY_SHAPE.spine, FARADAY_SHAPE.solarBoom, FARADAY_SHAPE.shield, ...FARADAY_SHAPE.spokes];

/** The inset box is strictly inside the generator's chamfered hull, including under any material split faces. */
export function insideOpaqueBox(scene: Scene, triangle: number, box: StationBox): boolean {
  const cos = Math.cos(box.yaw), sin = Math.sin(box.yaw);
  return [0, 1, 2].every(v => {
    const p = triangle * 9 + v * 3;
    const x = scene.corners[p]! - box.center[0], y = scene.corners[p + 1]! - box.center[1], z = scene.corners[p + 2]! - box.center[2];
    const local = [cos * x - sin * z, y, sin * x + cos * z];
    // All eligible authored boxes have zero tilt. Keep the proof fail-closed if that changes.
    return box.tilt === 0 && local.every((value, k) => Math.abs(value) < box.half[k]! - box.bevel - 0.01);
  });
}

/** A chart is eligible only if every one of its vertices lies strictly inside the same known opaque convex solid. */
export function hiddenExteriorCharts(scene: Scene, triangleCharts: Uint32Array, count: number): Uint8Array {
  const candidates = new Uint32Array(count).fill((1 << solidBoxes.length) - 1);
  const present = new Uint8Array(count);
  for (let t = 0; t < scene.kind.length; t++) {
    const c = triangleCharts[scene.packTriangle[t]!]!;
    if (c === NO_CHART) continue;
    present[c] = 1;
    for (let b = 0; b < solidBoxes.length; b++)
      if ((candidates[c]! & (1 << b)) && !insideOpaqueBox(scene, t, solidBoxes[b]!)) candidates[c] = candidates[c]! & ~(1 << b);
  }
  return Uint8Array.from(candidates, (mask, c) => Number(present[c] === 1 && mask !== 0));
}

/** Keeps retained texels and probe maps verbatim; no density, quality, visibility-ray or distance heuristic. */
export function compactExteriorCharts(scene: Scene, unit: Unit): Unit {
  const count = unit.charts.length / UNIT_CHART, hidden = hiddenExteriorCharts(scene, unit.triangleCharts, count);
  const remap = new Uint32Array(count).fill(NO_CHART), offsets = new Uint32Array(count);
  let kept = 0, texels = 0, cells = 0, sourceTexels = 0;
  for (let c = 0; c < count; c++) {
    const o = c * UNIT_CHART, size = unit.charts[o + 10]! * unit.charts[o + 11]!;
    offsets[c] = sourceTexels; sourceTexels += size;
    if (hidden[c]) continue;
    remap[c] = kept++; texels += size;
    if (unit.charts[o + 12]! >= 0) cells += unit.charts[o + 13]! * unit.charts[o + 14]!;
  }
  if (kept === count) return unit;
  const charts = new Float32Array(kept * UNIT_CHART), lampLight = new Uint32Array(texels), indirect = new Uint32Array(texels);
  const direction = new Uint8Array(texels * 4), lightKey = new Uint8Array(texels);
  const sunCells = new Uint32Array(cells), tileRemap = new Map<number, number>();
  let to = 0, first = 0;
  for (let c = 0; c < count; c++) {
    if (hidden[c]) continue;
    const o = c * UNIT_CHART, dst = remap[c]! * UNIT_CHART, from = offsets[c]!, size = unit.charts[o + 10]! * unit.charts[o + 11]!;
    charts.set(unit.charts.subarray(o, o + UNIT_CHART), dst);
    lampLight.set(unit.lampLight.subarray(from, from + size), to); indirect.set(unit.indirect.subarray(from, from + size), to);
    direction.set(unit.direction.subarray(from * 4, (from + size) * 4), to * 4); lightKey.set(unit.lightKey.subarray(from, from + size), to);
    to += size;
    const old = unit.charts[o + 12]!;
    if (old < 0) continue;
    charts[dst + 12] = first;
    const length = unit.charts[o + 13]! * unit.charts[o + 14]!;
    for (let i = 0; i < length; i++) {
      const cell = unit.sunCells[old + i]!;
      if (cell === SUN_LIT || cell === SUN_SHADE) sunCells[first++] = cell;
      else {
        if (!tileRemap.has(cell)) tileRemap.set(cell, tileRemap.size);
        sunCells[first++] = tileRemap.get(cell)!;
      }
    }
  }
  const sun = new Uint8Array(Math.max(1, tileRemap.size) * SUN_TILE_BYTES);
  for (const [old, next] of tileRemap) sun.set(unit.sun.subarray(old * SUN_TILE_BYTES, (old + 1) * SUN_TILE_BYTES), next * SUN_TILE_BYTES);
  return { ...unit, charts, triangleCharts: Uint32Array.from(unit.triangleCharts, c => c === NO_CHART ? c : remap[c]!),
    lampLight, indirect, direction, lightKey, sunCells, tiles: tileRemap.size, sun,
    stats: { ...unit.stats, charts: kept, hiddenCharts: count - kept, hiddenLightTexels: sourceTexels - texels,
      hiddenSunTiles: unit.tiles - tileRemap.size } };
}
