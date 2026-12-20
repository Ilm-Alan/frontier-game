// The station as the baker sees it (the bake): every room pack's surfaces in
// station space, anchors (doors, the crane, the Heart, the vents) at rest, with what each triangle is, what it stops
// and which lightmap texel it reads; and every lamp the packs fitted to their emitters (build/core/lights.ts).
import type { Paint } from "../../src/shared/look";
import type { RoomId } from "../../src/shared/world";
import type { Pack } from "../../src/engine/pack";
import { LAMP_RECORD_FLOATS } from "../../src/engine/bake-format";
import { lampRecord } from "../../src/engine/lamp-record";
import { linearColor } from "../../src/shared/look";
import { STOPS } from "./trace";

/** A triangle's kind: lit by the bake (`surface`), giving light (`emitter`: dark to the bounce), or passing it (`glass`). */
export const KIND = { surface: 0, emitter: 1, glass: 2 } as const;

/** The pack file of a room (build/build.ts ASSETS, client view/station.ts `roomPackId`). */
export const roomPackId = (room: RoomId): string => `room-${room.toLowerCase().replaceAll("_", "-")}`;

/** The station's lamps are never tinted (nothing dims them). */
const UNTINTED = [1, 1, 1];

export interface Scene {
  /** 9 floats a triangle: its corners in station space. */
  corners: Float32Array;
  /** The pack's uvs at its corners, 6 floats a triangle (non-planar paint recipes read them). */
  uvs: Float32Array;
  /** Unit normals, 3 floats a triangle (the winding's). */
  normals: Float32Array;
  /** The mesh's vertex normals at its corners, 9 floats a triangle, placed as its corners are: where the mesh is
 * smooth-shaded the light of a curved chart follows them (worker.ts `onChart`). */
  shading: Float32Array;
  /** STOPS bits a triangle. */
  stops: Uint8Array;
  kind: Uint8Array;
  /** The triangle's paint, an index into `paints`. */
  paint: Uint32Array;
  paints: Paint[];
  /** Which room's pack holds the triangle (the zone's ZONE_ROOMS order), and its index among that pack's triangles. */
  room: Uint8Array;
  packTriangle: Uint32Array;
  /** Each of its rooms' pack triangle count (the length of its chart table). */
  packTriangles: number[];
  /** The lamps (bake-format.ts `lampRecords`): LAMP_RECORD_FLOATS floats each, placed as the engine places them; and
 * the room whose pack holds each. */
  lamps: Float32Array;
  lampRoom: Uint8Array;
}

/** Column-major 4×4 times a point. */
function transform(m: ArrayLike<number>, x: number, y: number, z: number, out: Float32Array, at: number): void {
  out[at] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
  out[at + 1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
  out[at + 2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
}

/** A pack's octahedral normal (two snorm16 in a u32, x low: build/core/pack.ts) turned by `m`'s rotation, unit, into `out` at `at`. */
function placedNormal(m: ArrayLike<number>, packed: number, out: Float32Array, at: number): void {
  const ex = Math.max(-1, ((packed << 16) >> 16) / 32767), ey = Math.max(-1, (packed >> 16) / 32767);
  const z = 1 - Math.abs(ex) - Math.abs(ey), t = Math.max(-z, 0);
  const x = ex + (ex >= 0 ? -t : t), y = ey + (ey >= 0 ? -t : t);
  const nx = m[0]! * x + m[4]! * y + m[8]! * z, ny = m[1]! * x + m[5]! * y + m[9]! * z, nz = m[2]! * x + m[6]! * y + m[10]! * z;
  const length = Math.hypot(nx, ny, nz) || 1;
  out[at] = nx / length; out[at + 1] = ny / length; out[at + 2] = nz / length;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/**
 * The scene from packs, each placement drawing its `roots` (`room:<ROOM>` for a zone's rooms), or from the indices `rooms` alone.
 * Painted sunlight is left out (the station draws none); every room mesh stands where the station places it (view/station.ts):
 * in station space, or at its anchor's rest matrix.
 */
export function stationScene(packs: readonly Pack[], rooms: readonly number[], roots: readonly (readonly string[])[]): Scene {
  if (packs.length !== roots.length) throw new Error(`bake: ${packs.length} packs for ${roots.length} placements`);
  if (rooms.length > 1) return joinScenes(rooms.map(r => stationScene(packs, [r], roots)));
  // At most every triangle of the rooms' drawn meshes (a degenerate one is dropped).
  let most = 0;
  for (const r of rooms) for (const name of roots[r]!) for (const mesh of packs[r]!.json.roots.find(candidate => candidate.name === name)?.meshes ?? []) {
    if (packs[r]!.json.materials[mesh.material]!.family === "sunlight") continue;
    for (let c = mesh.clusterOffset; c < mesh.clusterOffset + mesh.clusterCount; c++) most += packs[r]!.clusters[c * 8 + 7]! >>> 8;
  }
  const corners = new Float32Array(most * 9), normals = new Float32Array(most * 3), shading = new Float32Array(most * 9), uvs = new Float32Array(most * 6);
  const stops = new Uint8Array(most), kind = new Uint8Array(most), paint = new Uint32Array(most), room = new Uint8Array(most), packTriangle = new Uint32Array(most);
  let n = 0;
  const lampRoom: number[] = [];
  const paints: Paint[] = [], paintIndex = new Map<string, number>();
  const lamps: Float32Array[] = [];
  const packTriangles: number[] = [];
  const p = new Float32Array(9), q = new Float32Array(6), s = new Float32Array(9);
  for (const r of rooms) {
    const pack = packs[r]!;
    packTriangles.push(pack.json.counts.triangles);
    for (const name of roots[r]!) {
    const root = pack.json.roots.find(candidate => candidate.name === name);
    if (!root) throw new Error(`bake: ${pack.json.id} has no ${name}`);
    for (const mesh of root.meshes) {
      const material = pack.json.materials[mesh.material]!;
      if (material.family === "sunlight") continue;
      if (mesh.instances) throw new Error(`bake: ${name}/${mesh.name} is instanced; a lightmap needs one placement per triangle`);
      if (mesh.skinOffset !== undefined) throw new Error(`bake: ${name}/${mesh.name} is skinned`);
      const row = mesh.anchor ? root.anchors.find(anchor => anchor.name === mesh.anchor) : undefined;
      if (mesh.anchor && !row) throw new Error(`bake: ${name}/${mesh.name}: no anchor ${mesh.anchor}`);
      const matrix = row?.matrix ?? IDENTITY;
      const key = JSON.stringify(material);
      let index = paintIndex.get(key);
      if (index === undefined) { index = paints.length; paints.push(material); paintIndex.set(key, index); }
      const what = material.family === "glass" ? KIND.glass : material.family === "emissive" ? KIND.emitter : KIND.surface;
      // Glass passes the bounce's rays (as the probes' BVH leaves it out) and stops the sun and the lamps where it
      // casts (world.ts: glass casts unless the mesh says it occludes nothing); an emitter stops all but its lamps'
      // rays; what occludes nothing (glazing, glowing strips) stops nothing.
      const stop = mesh.occludes === false ? 0
        : what === KIND.glass ? STOPS.sun | STOPS.lamp : what === KIND.emitter ? STOPS.bounce | STOPS.sun : STOPS.bounce | STOPS.sun | STOPS.lamp;
      for (let c = mesh.clusterOffset; c < mesh.clusterOffset + mesh.clusterCount; c++) {
        const vertexStart = pack.clusters[c * 8 + 5]!, triangleStart = pack.clusters[c * 8 + 6]!, count = pack.clusters[c * 8 + 7]! >>> 8;
        for (let t = 0; t < count; t++) {
          const packed = pack.clusterTriangles[triangleStart + t]!;
          for (let k = 0; k < 3; k++) {
            const v = pack.clusterVertices[vertexStart + ((packed >>> (8 * k)) & 255)]!;
            transform(matrix, pack.positions[v * 3]!, pack.positions[v * 3 + 1]!, pack.positions[v * 3 + 2]!, p, k * 3);
            placedNormal(matrix, pack.normals[v]!, s, k * 3);
            // A mesh without UVs (a field or tile: pack-format.ts PackMesh `uvs`) reads 0.
            q[k * 2] = mesh.uvs !== undefined ? pack.uvs[(mesh.uvs + v - mesh.vertexOffset) * 2]! : 0;
            q[k * 2 + 1] = mesh.uvs !== undefined ? pack.uvs[(mesh.uvs + v - mesh.vertexOffset) * 2 + 1]! : 0;
          }
          const e1x = p[3]! - p[0]!, e1y = p[4]! - p[1]!, e1z = p[5]! - p[2]!, e2x = p[6]! - p[0]!, e2y = p[7]! - p[1]!, e2z = p[8]! - p[2]!;
          const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
          const length = Math.hypot(nx, ny, nz);
          if (length < 1e-12) continue;
          corners.set(p, n * 9); shading.set(s, n * 9); uvs.set(q, n * 6);
          normals[n * 3] = nx / length; normals[n * 3 + 1] = ny / length; normals[n * 3 + 2] = nz / length;
          stops[n] = stop; kind[n] = what; paint[n] = index; room[n] = r; packTriangle[n] = triangleStart + t;
          n++;
        }
      }
      if (!mesh.lights) continue;
      const color = material.color ? linearColor(material.color) : [1, 1, 1];
      for (const light of mesh.lights) {
        const record = new Float32Array(LAMP_RECORD_FLOATS);
        lampRecord(light, matrix, color, UNTINTED, record, 0);
        lamps.push(record);
        lampRoom.push(r);
      }
    }
    }
  }
  const lampRecords = new Float32Array(lamps.length * LAMP_RECORD_FLOATS);
  lamps.forEach((record, i) => lampRecords.set(record, i * LAMP_RECORD_FLOATS));
  return {
    corners: corners.slice(0, n * 9), uvs: uvs.slice(0, n * 6), normals: normals.slice(0, n * 3), shading: shading.slice(0, n * 9),
    stops: stops.slice(0, n), kind: kind.slice(0, n), paint: paint.slice(0, n), paints, room: room.slice(0, n), packTriangle: packTriangle.slice(0, n), packTriangles,
    lamps: lampRecords, lampRoom: new Uint8Array(lampRoom),
  };
}

/** Rooms' scenes (`stationScene`, each of one room) as one, in turn: their paints shared where they are the same. */
export function joinScenes(scenes: readonly Scene[]): Scene {
  if (scenes.length === 1) return scenes[0]!;
  const paints: Paint[] = [], paintIndex = new Map<string, number>();
  const join = <T extends Float32Array | Uint8Array | Uint32Array>(make: new (n: number) => T, of: (scene: Scene) => T): T => {
    const out = new make(scenes.reduce((n, scene) => n + of(scene).length, 0));
    let at = 0;
    for (const scene of scenes) { out.set(of(scene), at); at += of(scene).length; }
    return out;
  };
  const paint = join(Uint32Array, scene => scene.paint);
  let at = 0;
  for (const scene of scenes) {
    const index = scene.paints.map(material => {
      const key = JSON.stringify(material);
      let p = paintIndex.get(key);
      if (p === undefined) { p = paints.length; paints.push(material); paintIndex.set(key, p); }
      return p;
    });
    for (let t = 0; t < scene.paint.length; t++) paint[at + t] = index[scene.paint[t]!]!;
    at += scene.paint.length;
  }
  return {
    corners: join(Float32Array, scene => scene.corners), uvs: join(Float32Array, scene => scene.uvs), normals: join(Float32Array, scene => scene.normals),
    shading: join(Float32Array, scene => scene.shading), stops: join(Uint8Array, scene => scene.stops), kind: join(Uint8Array, scene => scene.kind),
    paint, paints, room: join(Uint8Array, scene => scene.room), packTriangle: join(Uint32Array, scene => scene.packTriangle),
    packTriangles: scenes.flatMap(scene => scene.packTriangles), lamps: join(Float32Array, scene => scene.lamps), lampRoom: join(Uint8Array, scene => scene.lampRoom),
  };
}

/**
 * Whether lamp `l` of `lamps` lights anything in the box lo–hi: its reach about its capsule meets the box (kernels.ts
 * `lampReach` is nothing past it).
 */
export function lampMeets(lamps: Float32Array, l: number, lo: readonly number[], hi: readonly number[]): boolean {
  const o = l * LAMP_RECORD_FLOATS, reach = lamps[o + 3]! + Math.hypot(lamps[o + 8]!, lamps[o + 9]!, lamps[o + 10]!);
  let far = 0;
  for (let k = 0; k < 3; k++) {
    const p = lamps[o + k]!, out = Math.max(lo[k]! - p, 0, p - hi[k]!);
    far += out * out;
  }
  return far < reach * reach;
}

/**
 * The lamps of `scene` that light room `room` (its pack's bounds lo–hi): all its own, and those of its neighbours whose
 * reach meets its bounds. A neighbour's lamp that reaches none of the room lights it only by the bounce off the
 * neighbour's far walls, and leaving it out keeps the room's bake (and its key) free of it.
 */
export function lampsReaching(scene: Pick<Scene, "lamps" | "lampRoom">, room: number, lo: readonly number[], hi: readonly number[]): Pick<Scene, "lamps" | "lampRoom"> {
  const kept: number[] = [];
  for (let l = 0; l < scene.lampRoom.length; l++) if (scene.lampRoom[l] === room || lampMeets(scene.lamps, l, lo, hi)) kept.push(l);
  if (kept.length === scene.lampRoom.length) return { lamps: scene.lamps, lampRoom: scene.lampRoom };
  const lamps = new Float32Array(kept.length * LAMP_RECORD_FLOATS);
  kept.forEach((l, i) => lamps.set(scene.lamps.subarray(l * LAMP_RECORD_FLOATS, (l + 1) * LAMP_RECORD_FLOATS), i * LAMP_RECORD_FLOATS));
  return { lamps, lampRoom: Uint8Array.from(kept, l => scene.lampRoom[l]!) };
}
