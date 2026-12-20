// Fixed-sun depth fields reuse the baker's exact pack/anchor/occluder scene. No chart authoring or runtime drawing.
import type { Pack } from "../../src/engine/pack";
import { mat4, quat, type Mat4, type Vec3 } from "../../src/engine/math";
import { sunFit } from "../../src/engine/shadows";
import { writeStandingBake, type StandingBake, type StandingBakeStructure } from "../../src/engine/standing-bake";
import { STANDING_STRUCTURES } from "../../src/shared/standing-structures";
import { MOTION_PACK } from "../../src/shared/station-motion";
import { SOL, toSun } from "../../src/shared/space";
import { CACHE, cacheRead, cacheWrite, filesHash } from "../core/cache";
import { withBakeSlot } from "../core/generation";
import { STANDING_SUN_ASSET } from "../core/asset-file";
import { stationScene } from "./scene";
import { STOPS } from "./trace";

const WIDTH = 4096;
/** Sub-metre shape shadows at helm distances: each field's power-of-two raster reaches 35 cm a texel or finer. */
const TEXEL = 0.35;
/**
 * A large silhouette's cropped tile stays within 3 MiB (1536 × 1024 texels), at the finest power-of-two raster that
 * fits, rather than buying invisible detail. A cap on the raster's side starved long silhouettes: the Silent
 * Telescope's wings held it to 46 cm, and its barrel, taking the sun 17° off its axis, drew each texel's step 3×
 * longer along it, as teeth beside its bands.
 */
const TILE_TEXELS = 1536 * 1024;

/** A pack holding only `roots`, its pack-local copies expanded as the ordinary bake expands anchored parts. Their triangle ids need no lightmap chart. */
function sunPack(pack: Pack, roots: readonly string[]): Pack {
  const json = { ...pack.json, roots: pack.json.roots.filter(root => roots.includes(root.name)).map(root => {
    const anchors = [...root.anchors];
    const meshes = root.meshes.flatMap((mesh, index) => {
      if (!mesh.instances) return [mesh];
      const anchor = mesh.anchor ? root.anchors.find(row => row.name === mesh.anchor) : undefined;
      return mesh.instances.map((copy, instance) => {
        const name = `sun-copy:${index}:${instance}`;
        const matrix = anchor ? Array.from(mat4.multiply(mat4.create(), new Float32Array(anchor.matrix), new Float32Array(copy))) : copy;
        // Only matrix/name/extras are read by the ordinary scene assembly.
        anchors.push({ name, matrix: Array.from(matrix), extras: { anchor: name } });
        const { instances: _, ...rest } = mesh;
        return { ...rest, anchor: name };
      });
    });
    return { ...root, anchors, meshes };
  }) };
  return { ...pack, json };
}
/** A structure's casters: its roots, and its moving parts' rest poses from the motion pack (`movers`). */
function sunScene(pack: Pack, roots: readonly string[], motion: Pack | undefined, movers: readonly string[]) {
  if (!movers.length) return stationScene([sunPack(pack, roots)], [0], [roots]);
  if (!motion) throw new Error(`standing sun: missing ${MOTION_PACK} for ${movers.join(", ")}`);
  return stationScene([sunPack(pack, roots), sunPack(motion, movers)], [0, 1], [roots, movers]);
}

/** Ordinary-depth triangle rasterization, both faces. All interpolation is affine in this orthographic view. */
export function rasterSun(corners: Float32Array, stops: Uint8Array, matrix: Mat4, size: number): Uint16Array {
  const depth = new Uint16Array(size * size).fill(65535);
  const p = new Float64Array(9);
  for (let triangle = 0; triangle < stops.length; triangle++) {
    if (!(stops[triangle]! & STOPS.sun)) continue;
    for (let vertex = 0; vertex < 3; vertex++) {
      const at = triangle * 9 + vertex * 3, x = corners[at]!, y = corners[at + 1]!, z = corners[at + 2]!;
      p[vertex * 3] = (matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!) * size / 2 + size / 2;
      p[vertex * 3 + 1] = (matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!) * size / 2 + size / 2;
      p[vertex * 3 + 2] = matrix[2]! * x + matrix[6]! * y + matrix[10]! * z + matrix[14]!;
    }
    const ax = p[0]!, ay = p[1]!, bx = p[3]!, by = p[4]!, cx = p[6]!, cy = p[7]!;
    const determinant = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(determinant) < 1e-12) continue;
    const inverse = 1 / determinant;
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(size - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(size - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const a = ((by - cy) * (x + 0.5 - cx) + (cx - bx) * (y + 0.5 - cy)) * inverse;
      const b = ((cy - ay) * (x + 0.5 - cx) + (ax - cx) * (y + 0.5 - cy)) * inverse;
      const c = 1 - a - b;
      if (a < -1e-8 || b < -1e-8 || c < -1e-8) continue;
      const z = Math.round(Math.min(1, Math.max(0, a * p[2]! + b * p[5]! + c * p[8]!)) * 65535);
      const at = y * size + x;
      if (z < depth[at]!) depth[at] = z;
    }
  }
  return depth;
}

/** The XY spans, in clip units, of what stops the sun under `matrix`: a field's crop at raster `size` is about span × size / 2 texels a side. */
function sunSpan(corners: Float32Array, stops: Uint8Array, matrix: Mat4): [number, number] {
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (let triangle = 0; triangle < stops.length; triangle++) {
    if (!(stops[triangle]! & STOPS.sun)) continue;
    for (let at = triangle * 9; at < triangle * 9 + 9; at += 3) {
      const x = corners[at]!, y = corners[at + 1]!, z = corners[at + 2]!;
      const px = matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!, py = matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!;
      left = Math.min(left, px); right = Math.max(right, px); bottom = Math.min(bottom, py); top = Math.max(top, py);
    }
  }
  return right < left ? [0, 0] : [right - left, top - bottom];
}

/** Remove empty projected borders, retaining a clear texel so comparisons cannot read another structure's field. */
export function cropSun(depth: Uint16Array, matrix: Mat4, size: number) {
  let left = size, bottom = size, right = -1, top = -1;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (depth[y * size + x]! < 65535) {
    left = Math.min(left, x); right = Math.max(right, x);
    bottom = Math.min(bottom, y); top = Math.max(top, y);
  }
  if (right < left) return { depth: new Uint16Array([65535]), matrix, width: 1, height: 1 };
  left = Math.max(0, left - 1); right = Math.min(size - 1, right + 1);
  bottom = Math.max(0, bottom - 1); top = Math.min(size - 1, top + 1);
  const width = right - left + 1, height = top - bottom + 1;
  const cropped = new Uint16Array(width * height);
  for (let row = 0; row < height; row++) cropped.set(depth.subarray((bottom + row) * size + left, (bottom + row) * size + left + width), row * width);
  const transform = new Float32Array(matrix);
  for (let column = 0; column < 4; column++) {
    transform[column * 4] = matrix[column * 4]! * size / width;
    transform[column * 4 + 1] = matrix[column * 4 + 1]! * size / height;
  }
  transform[12] = transform[12]! + (size - 2 * left - width) / width;
  transform[13] = transform[13]! + (size - 2 * bottom - height) / height;
  return { depth: cropped, matrix: transform, width, height };
}

export async function bakeStanding(packs: ReadonlyMap<string, Pack>, options: { cold?: boolean; cache?: string; log?: (line: string) => void } = {}) {
  const log = options.log ?? (() => {}), cache = options.cache ?? CACHE;
  // Geometry and sky are hashed as data; runtime shader edits do not invalidate an offline depth field.
  const code = await filesHash(["build/bake/standing.ts", "build/bake/scene.ts", "build/bake/trace.ts", "src/engine/shadows.ts", "src/engine/math.ts", "src/engine/standing-bake.ts"]);
  const hash = new Bun.CryptoHasher("sha256").update(JSON.stringify([code, STANDING_STRUCTURES, SOL.sun.position])).digest("hex");
  const packHash = new Bun.CryptoHasher("sha256").update(hash);
  for (const [id, pack] of packs) {
    packHash.update(id).update(JSON.stringify(pack.json));
    for (const array of [pack.positions, pack.clusters, pack.clusterVertices, pack.clusterTriangles]) packHash.update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
  }
  const key = packHash.digest("hex");
  const hit = !options.cold && await cacheRead(STANDING_SUN_ASSET, key, "bake", cache);
  if (hit) { log(`${STANDING_SUN_ASSET}: cached ${(hit.byteLength / 1048576).toFixed(2)} MiB`); return { bytes: hit, hash: key }; }
  log(`${STANDING_SUN_ASSET}: stale, rebuilding`);
  return withBakeSlot(async () => {
    const tiles: { metadata: StandingBakeStructure; depth: Uint16Array }[] = [];
    let x = 0, y = 0, row = 0;
    for (const structure of STANDING_STRUCTURES) {
      const start = performance.now(), pack = packs.get(structure.pack);
      if (!pack) throw new Error(`${structure.id}: missing ${structure.pack}`);
      const scene = sunScene(pack, structure.roots, packs.get(MOTION_PACK), structure.movers);
      const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < scene.corners.length; i++) {
        const axis = i % 3;
        min[axis] = Math.min(min[axis]!, scene.corners[i]!);
        max[axis] = Math.max(max[axis]!, scene.corners[i]!);
      }
      const toward = toSun(SOL, structure.position);
      const inverse: [number, number, number, number] = [-structure.rotation[0], -structure.rotation[1], -structure.rotation[2], structure.rotation[3]];
      const localSun = quat.rotate(inverse, toward), length = Math.hypot(...localSun);
      for (let axis = 0; axis < 3; axis++) localSun[axis] = localSun[axis]! / length;
      const preliminary = sunFit(localSun, min, max, 1);
      const [spanX, spanY] = sunSpan(scene.corners, scene.stops, preliminary.matrix);
      let size = Math.min(WIDTH, Math.max(64, 2 ** Math.ceil(Math.log2(preliminary.texel * structure.scale / TEXEL))));
      while (size > 64 && (spanX * size / 2 + 3) * (spanY * size / 2 + 3) > TILE_TEXELS) size /= 2;
      const fit = sunFit(localSun, min, max, size);
      const field = cropSun(rasterSun(scene.corners, scene.stops, fit.matrix, size), fit.matrix, size);
      const metadata: StandingBakeStructure = { ...structure, roots: [...structure.roots], rect: [0, 0, field.width, field.height], matrix: Array.from(field.matrix), texel: fit.texel, depthRange: fit.depthRange };
      tiles.push({ metadata, depth: field.depth });
      log(`${structure.id}: ${field.width}×${field.height} (${size}² source), ${(field.depth.byteLength / 1048576).toFixed(3)} MiB, ${(fit.texel * structure.scale).toFixed(3)} m/texel, ${((performance.now() - start) / 1000).toFixed(3)} s`);
    }
    // Largest rows first: registry order remains the instance index, independent of atlas packing.
    for (const { metadata } of [...tiles].sort((a, b) => b.metadata.rect[3] - a.metadata.rect[3])) {
      const [, , width, height] = metadata.rect;
      if (x + width > WIDTH) { x = 0; y += row; row = 0; }
      metadata.rect[0] = x; metadata.rect[1] = y;
      x += width; row = Math.max(row, height);
    }
    const height = y + row;
    if (height > 8192) throw new Error(`standing sun atlas ${WIDTH}×${height} exceeds 8192 rows`);
    const bake: StandingBake = { json: { version: 1, width: WIDTH, height, structures: tiles.map(tile => tile.metadata) }, depth: new Uint16Array(WIDTH * height).fill(65535) };
    for (const { metadata, depth } of tiles) {
      const [tx, ty, width, height] = metadata.rect;
      for (let row = 0; row < height; row++) bake.depth.set(depth.subarray(row * width, (row + 1) * width), (ty + row) * WIDTH + tx);
    }
    const bytes = writeStandingBake(bake);
    await cacheWrite(STANDING_SUN_ASSET, key, "bake", bytes, cache);
    log(`${STANDING_SUN_ASSET}: ${tiles.length} structures, ${WIDTH}×${height}, ${(bake.depth.byteLength / 1048576).toFixed(2)} MiB resident`);
    return { bytes, hash: key };
  });
}
