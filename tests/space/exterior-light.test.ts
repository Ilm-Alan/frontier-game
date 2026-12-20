import { expect, test } from "bun:test";
import { exteriorEnvironment, exteriorProbeGrid, exteriorScene, exteriorTexel, EXTERIOR_ROOTS } from "../../build/bake/exterior-scene";
import { buildCharts } from "../../build/bake/charts";
import { writePack } from "../../build/core/pack";
import type { AssetDocument } from "../../build/core/mesh";
import { PAINT } from "../../build/space/faraday-kit";
import { glow } from "../../build/core/paint";
import { readPack } from "../../src/engine/pack";
import { SOL, SOL_SKY, SPACE_MODELS } from "../../src/shared/space";
import { mat4, quat, vec3, type Vec3 } from "../../src/engine/math";
import { skyFrom, type Placement, type Vec3d } from "../../src/engine/space";
import { spaceBakeMatrix } from "../../src/engine/space-bake";
import { KIND } from "../../build/bake/scene";
import { STOPS } from "../../build/bake/trace";
import { chartSeed, SEED_ROOM } from "../../build/bake/shared";
import { compactExteriorCharts, hiddenExteriorCharts, insideOpaqueBox } from "../../build/bake/exterior-charts";
import { UNIT_CHART, type Unit } from "../../build/bake/unit";
import { LAMP_RECORD_FLOATS, NO_CHART, SUN_TILE_BYTES, SUN_LIT } from "../../src/engine/bake-format";
import { FARADAY_SHAPE } from "../../src/shared/station-shape";

function triangle(root: string, y: number, emissive = false): AssetDocument {
  return { id: "station-exterior", root, dark: true, rays: false, anchors: [], parts: [{
    name: root, paint: emissive ? PAINT.window : { family: "trim", recipe: "matte", tint: "colour", color: "#C8C0B0" }, occludes: !emissive,
    mesh: { positions: new Float32Array([0, y, 0, 0, y, 4, 4, y, 0]), normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) },
  }] };
}

test("exterior scene retains orbital pack triangle order and excludes room-window geometry", () => {
  const bytes = writePack([triangle(SPACE_MODELS.station.windowRoot, 900), triangle(EXTERIOR_ROOTS[1], 80, true), triangle(EXTERIOR_ROOTS[0], 76)]).bytes;
  const pack = readPack(bytes.buffer, "fixture"), scene = exteriorScene(pack);
  expect(scene.packTriangles).toEqual([3]);
  expect([...scene.room]).toEqual([0, 0]);
  expect([...scene.packTriangle]).toEqual([2, 1]);
  expect(scene.corners[1]).toBe(76);
  expect(scene.corners[10]).toBe(80);
  expect(scene.kind[1]).toBe(KIND.emitter);
  expect(scene.stops[1]! & STOPS.bounce).toBe(STOPS.bounce);
  const { charts } = buildCharts(scene);
  expect(charts.length).toBe(1);
  expect(exteriorTexel(scene, charts[0]!)).toBe(0.25);
});

test("exterior signals stay visible but do not enter fitted lighting or radiating window gathers", () => {
  const doc = triangle(EXTERIOR_ROOTS[0], 76);
  for (const [i, paint] of [PAINT.work, PAINT.window, PAINT.signal, PAINT.green, PAINT.beacon, glow("readout")].entries())
    doc.parts.push({ ...triangle(EXTERIOR_ROOTS[0], 80 + i * 4, true).parts[0]!, name: `emitter-${i}`, paint });
  const scene = exteriorScene(readPack(writePack([doc, triangle(EXTERIOR_ROOTS[1], 120)]).bytes.buffer, "exterior-signals"));
  expect(scene.lamps).toHaveLength(LAMP_RECORD_FLOATS);
  for (let t = 0; t < scene.kind.length; t++) if (scene.kind[t] === KIND.emitter) {
    const color = scene.paints[scene.paint[t]!]!.color;
    expect(Boolean(scene.stops[t]! & STOPS.bounce)).toBe(color === PAINT.window.color);
  }
});

test("wheel charts use metre grids, not a single outside texel or room-scale tiles", () => {
  const pack = readPack(writePack([triangle(EXTERIOR_ROOTS[0], 0), triangle(EXTERIOR_ROOTS[1], 2, true)]).bytes.buffer, "fixture");
  const scene = exteriorScene(pack), { charts } = buildCharts(scene);
  expect(exteriorTexel(scene, charts[0]!)).toBe(1);
});

test("bake sun and body directions are Sol's fixed sky transformed to station-local axes", () => {
  const station = SOL.structures.find(s => s.id === "FARADAY")!, world = skyFrom(SOL_SKY, station.position);
  const local = exteriorEnvironment();
  const sun = quat.rotate(station.orientation, local.sun);
  for (let k = 0; k < 3; k++) expect(sun[k]!).toBeCloseTo(world.sunDirection[k]!, 5);
  for (const body of local.bodies) {
    const worldBody = world.bodies.find(b => b.radius === body.radius)!;
    const direction = quat.rotate(station.orientation, vec3.normalize(body.center));
    const expected = vec3.normalize(worldBody.center);
    for (let k = 0; k < 3; k++) expect(direction[k]!).toBeCloseTo(expected[k]!, 5);
  }
  expect(local.sunTan).toBeCloseTo(Math.tan(world.sunAngularRadius), 8);
});

test("docking probe slots remain compact and station-local", () => {
  const grid = exteriorProbeGrid();
  expect(grid.active).toBeGreaterThan(1000);
  expect(grid.active).toBeLessThan(3000);
  expect(grid.origin[1]).toBeGreaterThan(60);
  expect(grid.counts[0]).toBeLessThan(20);
  expect(grid.counts[2]).toBeLessThan(20);
  expect([...grid.slots]).toEqual([...grid.entries]);
});

test("separated authored working boxes leave empty slots instead of filling their shared bounds", () => {
  const grid = exteriorProbeGrid([
    { min: [0, 0, 0], max: [16, 16, 16] },
    { min: [48, 0, 0], max: [64, 16, 16] },
  ]);
  expect(grid.counts).toEqual([8, 2, 2]);
  expect(grid.active).toBe(24); // Includes the normal half-cell sampling halo, not just box interiors.
  expect([...grid.inside]).toEqual([0xc3, 0xc3, 0xc3, 0xc3]);
  expect(grid.slots[3]).toBe(0xffffffff);
  expect(grid.slots[6]).not.toBe(0xffffffff);
  expect(grid.entries.length).toBe(grid.active);
});

test("rotated bake points retain sub-metre detail at float64 system positions across rebases", () => {
  const rotation = quat.axisAngle(vec3.normalize([1, 2, 3]), 1.2);
  const at: Placement = { position: [1e12 + 0.125, -8e11 + 0.25, 7e11 + 0.5], rotation, scale: 1 };
  const point: Vec3 = [4.25, 83.5, -12.125], systemOffset = quat.rotate(rotation, point);
  for (const shift of [[10, 100, -20], [2100, -160, 2500]] as const) {
    const origin: Vec3d = [at.position[0] + shift[0], at.position[1] + shift[1], at.position[2] + shift[2]];
    const renderPoint: Vec3 = [systemOffset[0] - shift[0], systemOffset[1] - shift[1], systemOffset[2] - shift[2]];
    const local = mat4.transformPoint(spaceBakeMatrix(mat4.create(), at, origin), renderPoint);
    for (let k = 0; k < 3; k++) expect(local[k]!).toBeCloseTo(point[k]!, 3);
  }
  expect(() => spaceBakeMatrix(mat4.create(), { ...at, scale: 2 }, at.position)).toThrow("scale 1");
});

test("exterior chart seeds exceed a room stride without changing room seeds or losing f32 bits", () => {
  expect(chartSeed(8, 17)).toBe(8 * SEED_ROOM + 17);
  expect(() => chartSeed(0, SEED_ROOM)).toThrow("charts");
  const seeds = [SEED_ROOM - 1, SEED_ROOM, SEED_ROOM + 1, 500_000].map(index => chartSeed(0, index, true));
  expect([...new Float32Array(seeds)]).toEqual(seeds);
  expect(new Set(seeds).size).toBe(seeds.length);
  expect(() => chartSeed(0, 1 << 24, true)).toThrow("exact float32");
});

test("exterior compaction removes only provably buried charts and preserves visible texels, sun tiles and probes", () => {
  const doc = triangle(EXTERIOR_ROOTS[0], 69);
  doc.parts.push(...[76, 77].map(y => ({ ...triangle(EXTERIOR_ROOTS[0], y).parts[0]!, name: `surface-${y}` })));
  const scene = exteriorScene(readPack(writePack([doc, triangle(EXTERIOR_ROOTS[1], 80, true)]).bytes.buffer, "fixture"));
  const triangleCharts = new Uint32Array([0, 1, 2, NO_CHART]);
  expect([...hiddenExteriorCharts(scene, triangleCharts, 3)]).toEqual([1, 0, 0]);
  expect(insideOpaqueBox(scene, 0, { ...FARADAY_SHAPE.dockDeck, tilt: 0.1 })).toBe(false);
  const charts = new Float32Array(3 * UNIT_CHART);
  for (let c = 0; c < 3; c++) charts.set([1, 0, 0, 0, 0, 1, 1, 1, 0, 0, 2, 1, c, 1, 1, 16, 0, 0], c * UNIT_CHART);
  const sun = new Uint8Array(2 * SUN_TILE_BYTES);
  sun.fill(47, SUN_TILE_BYTES);
  const unit: Unit = { charts, triangleCharts, lampLight: new Uint32Array([10, 11, 12, 13, 14, 15]),
    indirect: new Uint32Array([20, 21, 22, 23, 24, 25]), direction: Uint8Array.from({ length: 24 }, (_, i) => i),
    lightKey: new Uint8Array([0, 1, 2, 3, 4, 5]),
    sunCells: new Uint32Array([0, 1, SUN_LIT]), sun, tiles: 2,
    probes: new Uint32Array([0]), probeRecords: new Float32Array([0, 0, 0, 0]), probeIrradiance: new Uint16Array([123]),
    probeDistance: new Uint16Array([456]), roomMapBoxes: new Uint32Array(0), roomMapRecords: new Float32Array(0), roomMaps: new Uint32Array(0), stats: {} };
  const compact = compactExteriorCharts(scene, unit);
  expect([...compact.triangleCharts]).toEqual([NO_CHART, 0, 1, NO_CHART]);
  expect([...compact.lampLight]).toEqual([12, 13, 14, 15]);
  expect([...compact.indirect]).toEqual([22, 23, 24, 25]);
  expect([...compact.direction]).toEqual([...unit.direction.subarray(8)]);
  expect([...compact.lightKey]).toEqual([2, 3, 4, 5]);
  expect([...compact.sunCells]).toEqual([0, SUN_LIT]);
  expect(compact.charts[12]).toBe(0);
  expect(compact.charts[UNIT_CHART + 12]).toBe(1);
  expect(compact.tiles).toBe(1);
  expect([...compact.sun]).toEqual(Array(SUN_TILE_BYTES).fill(47));
  expect(compact.probeIrradiance).toBe(unit.probeIrradiance);
  expect(compact.probeDistance).toBe(unit.probeDistance);
  expect(unit.triangleCharts[0]).toBe(0);
  expect(compact.stats.hiddenCharts).toBe(1);
  expect(compact.stats.hiddenLightTexels).toBe(2);
  expect(compact.stats.hiddenSunTiles).toBe(1);
});
