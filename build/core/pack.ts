// AssetDocument → engine pack: parts skinned, merged and creased, split into
// clusters of at most 124 triangles and 64 vertices, each with a bounding sphere and a normal cone.
//
// Layout: "FPK1", u32 JSON byte length, the JSON (PackJson), zero padding to 16, then the binary sections the JSON
// names, each 16-byte aligned. Vertex indices in `clusterVertices` are pack-global; triangles are three u8 corners
// packed in one u32 (a | b << 8 | c << 16) indexing their cluster's vertex list. `uvs`, `paints` and `details` hold
// records only for the parts that read them (src/shared/recipes.ts `surfaceReads`; a paint only where it is not
// neutral or carries bevel crests), each part naming its first (PackMesh).
import { MeshoptClusterizer } from "meshoptimizer";
import { assertAnchor } from "./anchors";
import {
  checkPaint, compose, creaseNormals, IDENTITY, invert, isSkinned, merge, multiply, PAINT_FAMILIES, paintKey, removeZeroAreaFaces, withValueUvs,
  type AnchorSpec, type AssetDocument, type Paint, type Part,
} from "./mesh";
import { cataloguedPart, emitterLights, occludersOf, type Occluders } from "./lights";
import type { AssetId, Mat4, SkinnedMeshData } from "./types";
import type { PackDecal, PackJson, PackMesh, PackRoot, PackSection } from "../../src/engine/pack-format";
import {
  DECAL_ONTO, DETAIL_RANGE, NEUTRAL_PAINT, PACK_MAGIC, PACK_VERSION, CLUSTER_MAX_TRIANGLES, CLUSTER_MAX_VERTICES, CLUSTER_WORDS, WEAR_CAUSES,
} from "../../src/engine/pack-format";
import { buildDecalGrid, type DecalGrid } from "../../src/shared/decal-grid";
import { SHAPE_POINTS } from "../../src/shared/shapes";
import { buildBvh } from "../../src/engine/bvh";
import { bevelEdges } from "./edges";
import { isRun, RECIPE_READS, recipeOf, surfaceReads } from "../../src/shared/recipes";

await MeshoptClusterizer.ready;

export interface PackStats { triangles: number; vertices: number; clusters: number; bytes: number }

export type Bones = Map<string, { index: number; world: Mat4 }>;

export function boneMatrices(doc: AssetDocument): Bones {
  const bones: Bones = new Map();
  doc.skeleton!.bones.forEach((bone, index) => {
    const parent = bone.parent === null ? null : bones.get(bone.parent);
    if (bone.parent !== null && !parent) throw new Error(`${doc.id}: bone ${bone.name} precedes its parent ${bone.parent}`);
    const local = compose(bone.position, bone.rotation);
    bones.set(bone.name, { index, world: parent ? multiply(parent.world, local) : local });
  });
  return bones;
}

/** A rigid part on its bone: every vertex joint = the bone, weight 1. */
export function skinned(part: Part, bones: Bones, id: AssetId): Part {
  if (isSkinned(part.mesh)) return part;
  const bone = part.bone ? bones.get(part.bone) : undefined;
  if (!bone) throw new Error(`${id}/${part.name}: every part of a skinned asset needs a known bone`);
  const count = part.mesh.positions.length / 3;
  const joints = new Uint16Array(count * 4), weights = new Float32Array(count * 4);
  for (let v = 0; v < count; v++) { joints[v * 4] = bone.index; weights[v * 4] = 1; }
  const { bone: _, ...rest } = part;
  const mesh: SkinnedMeshData = { ...part.mesh, joints, weights };
  return { ...rest, mesh };
}

/** Growable little-endian byte sink for one section. */
class Sink {
  private bytes = new Uint8Array(1 << 16);
  length = 0;
  reserve(extra: number): DataView {
    if (this.length + extra > this.bytes.length) {
      let size = this.bytes.length;
      while (size < this.length + extra) size *= 2;
      const next = new Uint8Array(size);
      next.set(this.bytes.subarray(0, this.length));
      this.bytes = next;
    }
    const view = new DataView(this.bytes.buffer, this.length, extra);
    this.length += extra;
    return view;
  }
  view(): Uint8Array { return this.bytes.subarray(0, this.length); }
}

const SECTIONS = [
  "positions", "normals", "uvs", "paints", "details", "occlusion", "skin", "clusters", "clusterVertices", "clusterTriangles", "inverseBinds",
  "decalCells", "bvhNodes", "bvhTriangles",
] as const;
type SectionName = (typeof SECTIONS)[number];

/** Octahedral unit vector → two snorm16 in one u32. */
function octahedral(x: number, y: number, z: number): number {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / l, v = y / l;
  if (z < 0) {
    const pu = u, pv = v;
    u = (1 - Math.abs(pv)) * (pu >= 0 ? 1 : -1);
    v = (1 - Math.abs(pu)) * (pv >= 0 ? 1 : -1);
  }
  const su = Math.round(Math.max(-1, Math.min(1, u)) * 32767) & 0xffff;
  const sv = Math.round(Math.max(-1, Math.min(1, v)) * 32767) & 0xffff;
  return (su | (sv << 16)) >>> 0;
}

const snorm8 = (value: number) => Math.round(Math.max(-1, Math.min(1, value)) * 127) & 0xff;

/** Detail coordinates (tiles) → two unorm16 of DETAIL_RANGE in one u32, as WGSL's pack2x16unorm lays them. */
function detailWord(u: number, v: number, where: string): number {
  if (!(u >= 0 && u < DETAIL_RANGE && v >= 0 && v < DETAIL_RANGE)) throw new Error(`${where}: detail coordinates (${u}, ${v}) outside [0, ${DETAIL_RANGE})`);
  return (Math.round((u / DETAIL_RANGE) * 65535) | (Math.round((v / DETAIL_RANGE) * 65535) << 16)) >>> 0;
}

/** A decal a renderer can draw (src/engine/pack-format.ts PackDecal): a unit, square box, known marks, shapes it holds. */
function checkDecal(decal: PackDecal, where: string): void {
  const { center, u, v, half, onto, feather, mark } = decal;
  const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  if (![...center, ...u, ...v, ...half, feather].every(Number.isFinite)) throw new Error(`${where}: a decal's box is not finite`);
  if (Math.abs(dot(u, u) - 1) > 1e-3 || Math.abs(dot(v, v) - 1) > 1e-3 || Math.abs(dot(u, v)) > 1e-3) throw new Error(`${where}: u and v must be unit and square`);
  if (half.some(h => h <= 0)) throw new Error(`${where}: half extents must be positive`);
  if (!Number.isInteger(onto) || onto < 1 || onto > DECAL_ONTO.floor + DECAL_ONTO.wall + DECAL_ONTO.object) throw new Error(`${where}: onto ${onto} is not DECAL_ONTO bits`);
  if (feather < 0) throw new Error(`${where}: feather ${feather} is negative`);
  const unit = (value: number, what: string) => {
    if (!(value >= 0 && value <= 1)) throw new Error(`${where}: ${what} ${value} is outside [0, 1]`);
  };
  if (mark.kind === "wear") {
    if (!WEAR_CAUSES.includes(mark.cause)) throw new Error(`${where}: unknown wear cause ${mark.cause}`);
    unit(mark.amount, "amount");
  } else {
    unit(mark.opacity, "opacity");
    unit(mark.rough, "rough");
  }
  if (mark.kind === "paint" && !/^#[0-9a-fA-F]{6}$/.test(mark.color)) throw new Error(`${where}: colour ${mark.color} is not #RRGGBB`);
  if (mark.kind === "paint" && mark.worn !== undefined && !(mark.worn >= 0 && mark.worn <= half[0])) throw new Error(`${where}: worn ${mark.worn} is outside [0, half along u]`);
  if (mark.kind === "image" && !mark.image) throw new Error(`${where}: an image decal names no image`);
  if (mark.kind !== "image" && mark.shape.kind === "polygon" && (mark.shape.points.length < 3 || mark.shape.points.length > SHAPE_POINTS))
    throw new Error(`${where}: a polygon of ${mark.shape.points.length} points (3 to ${SHAPE_POINTS})`);
}

export function writePack(input: AssetDocument | readonly AssetDocument[]): { bytes: Uint8Array<ArrayBuffer>; stats: PackStats } {
  const docs: readonly AssetDocument[] = "id" in input ? [input] : input;
  const id = docs[0]?.id;
  if (!id) throw new Error("writePack: no documents");
  const occluded = docs.some(doc => doc.parts.some(part => part.mesh.occlusion) || doc.anchors.some(anchor => anchor.children?.some(child => child.mesh.occlusion)));

  const sinks = Object.fromEntries(SECTIONS.map(name => [name, new Sink()])) as Record<SectionName, Sink>;
  const materials: Paint[] = [];
  const materialIndex = new Map<string, number>();
  const materialFor = (paint: Paint, where: string) => {
    const key = paintKey(paint);
    let index = materialIndex.get(key);
    if (index === undefined) {
      if (!PAINT_FAMILIES.includes(paint.family)) throw new Error(`${id}: unknown paint family ${paint.family}`);
      checkPaint(paint, where);
      index = materials.length;
      materials.push({ ...paint });
      materialIndex.set(key, index);
    }
    return index;
  };

  let vertexCount = 0, clusterCount = 0, triangleCount = 0, clusterVertexCount = 0, skinCount = 0;
  const roots: PackRoot[] = [];
  const rootNames = new Set<string>();
  // The static surfaces rays meet (global illumination): corners, and v0, v1, v2, material per triangle.
  const rayCorners: number[] = [];
  const rayRecords: number[] = [];

  /** `lit`: where an emissive part's mesh sits in its root, and what can hide its faces, for its lights. */
  const writeMesh = (part: Part, extra: Partial<PackMesh>, lit: { toRoot: Mat4; occluders: Occluders | null } | null, rays: boolean): PackMesh => {
    const { mesh } = cataloguedPart(part, id);
    if (part.paint.recipe && !mesh.uvs && (part.paint.family === "trim" || part.paint.family === "actor" || part.paint.family === "foliage"))
      throw new Error(`${id}: ${part.name} paints ${part.paint.recipe} but has no UVs`);
    const vertices = mesh.positions.length / 3;
    // A run recipe's bevel crests (build/core/edges.ts): each vertex's edge share in its paint's spare alpha byte, as
    // 128 + 127 × edge (128, the neutral alpha, reads as no edge: src/engine/wgsl.ts `vertexEdge`).
    const reads = surfaceReads(part.paint);
    const edges = part.paint.recipe && isRun(recipeOf(part.paint.recipe)) ? bevelEdges(mesh) : null;
    const vertexOffset = vertexCount;
    const positions = sinks.positions.reserve(vertices * 12);
    const normals = sinks.normals.reserve(vertices * 4);
    const paintOf = (v: number) => {
      const paint = mesh.paints?.[v] ?? NEUTRAL_PAINT, edge = edges?.[v] ?? 0;
      return edge > 0 ? ((paint & 0x00ffffff) | ((128 + Math.round(127 * edge)) << 24)) >>> 0 : paint;
    };
    let painted = false;
    for (let v = 0; v < vertices && !painted; v++) painted = paintOf(v) !== NEUTRAL_PAINT;
    const records = {
      ...(reads & RECIPE_READS.uv && mesh.uvs ? { uvs: sinks.uvs.length / 8 } : {}),
      ...(painted ? { paints: sinks.paints.length / 4 } : {}),
      ...(reads & RECIPE_READS.detail && mesh.detail ? { details: sinks.details.length / 4 } : {}),
    };
    const uvs = records.uvs !== undefined ? sinks.uvs.reserve(vertices * 8) : null;
    const paints = painted ? sinks.paints.reserve(vertices * 4) : null;
    const details = records.details !== undefined ? sinks.details.reserve(vertices * 4) : null;
    const occlusion = occluded ? sinks.occlusion.reserve(vertices * 4) : null;
    for (let v = 0; v < vertices; v++) {
      for (let c = 0; c < 3; c++) positions.setFloat32(v * 12 + c * 4, mesh.positions[v * 3 + c]!, true);
      normals.setUint32(v * 4, octahedral(mesh.normals[v * 3]!, mesh.normals[v * 3 + 1]!, mesh.normals[v * 3 + 2]!), true);
      if (uvs) { uvs.setFloat32(v * 8, mesh.uvs![v * 2]!, true); uvs.setFloat32(v * 8 + 4, mesh.uvs![v * 2 + 1]!, true); }
      if (paints) paints.setUint32(v * 4, paintOf(v), true);
      if (details) details.setUint32(v * 4, detailWord(mesh.detail![v * 2]!, mesh.detail![v * 2 + 1]!, `${id}/${part.name}`), true);
      if (occlusion) occlusion.setUint32(v * 4, mesh.occlusion?.[v] ?? 0, true);
    }
    let skinOffset: number | undefined;
    if (isSkinned(mesh)) {
      skinOffset = skinCount;
      const skin = sinks.skin.reserve(vertices * 8);
      // Weights in 255ths by largest remainder, so their bytes keep the weights' total (255 for a normalised vertex):
      // each rounded alone leaves some a 255th over or under, which scales the posed point by as much about the model's
      // origin (millimetres on a body; metres a kilometre out where the world transform carries the scale too).
      const scaled = new Float64Array(4), bytes = new Uint8Array(4);
      for (let v = 0; v < vertices; v++) {
        let total = 0, given = 0;
        for (let k = 0; k < 4; k++) {
          const joint = mesh.joints[v * 4 + k]!;
          if (joint > 255) throw new Error(`${id}/${part.name}: joint ${joint} exceeds 255`);
          skin.setUint8(v * 8 + k, joint);
          scaled[k] = Math.max(0, Math.min(1, mesh.weights[v * 4 + k]!)) * 255;
          bytes[k] = Math.floor(scaled[k]!);
          total += scaled[k]!;
          given += bytes[k]!;
        }
        for (let left = Math.min(Math.round(total), 255) - given; left > 0; left--) {
          let most = 0;
          for (let k = 1; k < 4; k++) if (scaled[k]! - bytes[k]! > scaled[most]! - bytes[most]!) most = k;
          bytes[most]!++;
        }
        for (let k = 0; k < 4; k++) skin.setUint8(v * 8 + 4 + k, bytes[k]!);
      }
      skinCount += vertices;
    }
    vertexCount += vertices;
    const material = materialFor(part.paint, `${id}/${part.name}`);
    if (rays && !isSkinned(mesh) && !extra.anchor && !extra.instances && part.paint.family !== "glass" && part.paint.family !== "sunlight") {
      for (let t = 0; t < mesh.indices.length; t += 3) {
        for (let k = 0; k < 3; k++) {
          const v = mesh.indices[t + k]!;
          rayCorners.push(mesh.positions[v * 3]!, mesh.positions[v * 3 + 1]!, mesh.positions[v * 3 + 2]!);
          rayRecords.push(vertexOffset + v);
        }
        rayRecords.push(material);
      }
    }

    const clusterOffset = clusterCount;
    let meshTriangles = 0;
    if (mesh.indices.length) {
      const built = MeshoptClusterizer.buildMeshlets(mesh.indices, mesh.positions, 3, CLUSTER_MAX_VERTICES, CLUSTER_MAX_TRIANGLES, 0.25);
      const bounds = MeshoptClusterizer.computeMeshletBounds(built, mesh.positions, 3);
      const clusters = sinks.clusters.reserve(built.meshletCount * CLUSTER_WORDS * 4);
      for (let m = 0; m < built.meshletCount; m++) {
        const vertexStart = built.meshlets[m * 4]!, triangleStart = built.meshlets[m * 4 + 1]!;
        const clusterVertices = built.meshlets[m * 4 + 2]!, clusterTriangles = built.meshlets[m * 4 + 3]!;
        const b = bounds[m]!;
        const o = m * CLUSTER_WORDS * 4;
        clusters.setFloat32(o, b.centerX, true);
        clusters.setFloat32(o + 4, b.centerY, true);
        clusters.setFloat32(o + 8, b.centerZ, true);
        clusters.setFloat32(o + 12, b.radius, true);
        // The cutoff rounds up and gains a step: the axis's own rounding may otherwise reject a cluster that faces the eye.
        const cutoff = Math.min(127, Math.ceil(b.coneCutoff * 127) + 1) & 0xff;
        clusters.setUint32(o + 16, (snorm8(b.coneAxisX) | (snorm8(b.coneAxisY) << 8) | (snorm8(b.coneAxisZ) << 16) | (cutoff << 24)) >>> 0, true);
        clusters.setUint32(o + 20, clusterVertexCount, true);
        clusters.setUint32(o + 24, triangleCount, true);
        clusters.setUint32(o + 28, (clusterVertices | (clusterTriangles << 8)) >>> 0, true);
        const list = sinks.clusterVertices.reserve(clusterVertices * 4);
        for (let v = 0; v < clusterVertices; v++) list.setUint32(v * 4, vertexOffset + built.vertices[vertexStart + v]!, true);
        const tris = sinks.clusterTriangles.reserve(clusterTriangles * 4);
        for (let t = 0; t < clusterTriangles; t++) {
          const a = built.triangles[triangleStart + t * 3]!, bb = built.triangles[triangleStart + t * 3 + 1]!, c = built.triangles[triangleStart + t * 3 + 2]!;
          tris.setUint32(t * 4, (a | (bb << 8) | (c << 16)) >>> 0, true);
        }
        clusterVertexCount += clusterVertices;
        triangleCount += clusterTriangles;
        meshTriangles += clusterTriangles;
      }
      clusterCount += built.meshletCount;
    }

    let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < vertices; v++) for (let c = 0; c < 3; c++) {
      const value = mesh.positions[v * 3 + c]!;
      if (value < min[c]!) min[c] = value;
      if (value > max[c]!) max[c] = value;
    }
    if (!vertices) min = max = [0, 0, 0];
    const lights = lit && part.light && part.paint.family === "emissive" && !isSkinned(mesh) ? emitterLights(mesh, part.light, lit.toRoot, lit.occluders) : [];
    return {
      name: part.name, material, ...(part.extras ? { extras: { ...part.extras } } : {}),
      vertexOffset, vertexCount: vertices, ...(skinOffset !== undefined ? { skinOffset } : {}), ...records,
      clusterOffset, clusterCount: clusterCount - clusterOffset, triangleCount: meshTriangles,
      boundsMin: min as PackMesh["boundsMin"], boundsMax: max as PackMesh["boundsMax"],
      ...(part.occludes ? {} : { occludes: false }),
      ...(lights.length ? { lights } : {}),
      ...extra,
    };
  };

  for (const doc of docs) {
    if (doc.id !== id) throw new Error(`${id}: one pack holds one asset, got a document of ${doc.id}`);
    const name = doc.root ?? rootName(doc.id);
    if (rootNames.has(name)) throw new Error(`${id}: two roots named ${name}`);
    rootNames.add(name);
    const bones: Bones = doc.skeleton ? boneMatrices(doc) : new Map();
    const anchorWorld = (anchor: AnchorSpec) => {
      const local = compose(anchor.position, anchor.rotation);
      if (!anchor.bone) return local;
      const bone = bones.get(anchor.bone);
      if (!bone) throw new Error(`${doc.id}/${anchor.name}: unknown bone ${anchor.bone}`);
      return multiply(bone.world, local);
    };

    const root: PackRoot = { name, meshes: [], anchors: [], ...(doc.extras ? { extras: { ...doc.extras } } : {}) };
    if (doc.skeleton) {
      const inverse = sinks.inverseBinds.reserve(bones.size * 64);
      const offset = (sinks.inverseBinds.length - bones.size * 64) / 64;
      for (const bone of doc.skeleton.bones) {
        const { index, world } = bones.get(bone.name)!;
        invert(world).forEach((value, i) => inverse.setFloat32(index * 64 + i * 4, value, true));
      }
      root.skeleton = {
        bones: doc.skeleton.bones.map(bone => ({ name: bone.name, parent: bone.parent, position: [...bone.position], rotation: [...bone.rotation] })),
        inverseBindOffset: offset,
      };
    }
    const prepared = doc.parts.map(part => (doc.skeleton ? skinned(part, bones, doc.id) : part));
    // Parts marked `apart` keep their own mesh and name here (the engine view lights or hides them alone).
    const parts = [...merge(prepared.filter(part => !part.apart)), ...prepared.filter(part => part.apart).map(withValueUvs)]
      .map(part => {
        const mesh = removeZeroAreaFaces(part.smooth ? part.mesh : creaseNormals(part.mesh));
        return mesh === part.mesh ? part : { ...part, mesh };
      }).filter(part => part.mesh.indices.length);
    // Only opted-in emissive fixtures become lights; the document's surfaces determine which way they face.
    const occluders = doc.dark ? null : occludersOf(doc, anchorWorld);
    const lit = (toRoot: Mat4) => (doc.skeleton || doc.dark ? null : { toRoot, occluders });
    for (const part of parts)
      root.meshes.push(writeMesh(part, part.instances ? { instances: part.instances.map(m => [...m]) } : {}, lit(part.instances?.[0] ?? IDENTITY), doc.rays !== false));
    for (const anchor of doc.anchors) {
      assertAnchor(anchor);
      const world = anchorWorld(anchor);
      root.anchors.push({
        name: anchor.name, extras: { ...anchor.extras }, matrix: [...world],
        ...(anchor.bone ? { bone: anchor.bone, local: [...compose(anchor.position, anchor.rotation)] } : {}),
      });
      // Unmerged: an anchor's children move apart (a crane's bridge, trolley and load), so each keeps its own mesh and name.
      for (const child of anchor.children ?? []) {
        const mesh = removeZeroAreaFaces(creaseNormals(withValueUvs(child).mesh));
        if (mesh.indices.length)
          root.meshes.push(writeMesh({ ...child, mesh }, { anchor: anchor.name }, lit(world), doc.rays !== false));
      }
    }
    if (doc.decals?.length) {
      doc.decals.forEach((decal, i) => checkDecal(decal, `${doc.id}/${name} decal ${i}`));
      let grid: DecalGrid;
      try {
        grid = buildDecalGrid(doc.decals);
      } catch (error) {
        throw new Error(`${doc.id}/${name}: ${(error as Error).message}`);
      }
      const cell = sinks.decalCells.length / 16, target = sinks.decalCells.reserve(grid.cells.byteLength);
      grid.cells.forEach((slot, i) => target.setUint16(i * 2, slot, true));
      root.decals = structuredClone(doc.decals);
      root.decalGrid = { origin: grid.origin, size: grid.size, cell };
    }
    roots.push(root);
  }

  let bvhNodeCount = 0, bvhTriangleCount = 0;
  if (rayRecords.length) {
    const { nodes, order } = buildBvh(new Float32Array(rayCorners));
    const target = sinks.bvhNodes.reserve(nodes.byteLength);
    new Uint8Array(target.buffer, target.byteOffset, target.byteLength).set(new Uint8Array(nodes.buffer));
    const triangles = sinks.bvhTriangles.reserve(order.length * 16);
    order.forEach((t, i) => { for (let k = 0; k < 4; k++) triangles.setUint32(i * 16 + k * 4, rayRecords[t * 4 + k]!, true); });
    bvhNodeCount = nodes.length / 8;
    bvhTriangleCount = order.length;
  }
  const sections = {} as Record<SectionName, PackSection>;
  let offset = 0;
  for (const name of SECTIONS) {
    offset = Math.ceil(offset / 16) * 16;
    sections[name] = { offset, bytes: sinks[name].length };
    offset += sinks[name].length;
  }
  const json: PackJson = {
    version: PACK_VERSION, id, materials, roots, sections,
    counts: {
      vertices: vertexCount, clusters: clusterCount, triangles: triangleCount, clusterVertices: clusterVertexCount, skinVertices: skinCount,
      bvhNodes: bvhNodeCount, bvhTriangles: bvhTriangleCount,
    },
  };
  const text = new TextEncoder().encode(JSON.stringify(json));
  const head = Math.ceil((8 + text.length) / 16) * 16;
  const bytes = new Uint8Array(head + offset);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, PACK_MAGIC, true);
  view.setUint32(4, text.length, true);
  bytes.set(text, 8);
  for (const name of SECTIONS) bytes.set(sinks[name].view(), head + sections[name].offset);
  return { bytes, stats: { triangles: triangleCount, vertices: vertexCount, clusters: clusterCount, bytes: bytes.byteLength } };
}

/**
 * The pack with its BVH sections emptied (they are last, so the bytes before them stay as they are): for a pack the
 * client never adds with `rays` (src/engine/assets.ts RAY_PACKS). The build ships these;.generated/assets and the shot
 * daemon keep the full packs, which the baker and the studio trace.
 */
export function stripRays(pack: Uint8Array): Uint8Array<ArrayBuffer> {
  const length = new DataView(pack.buffer, pack.byteOffset, pack.byteLength).getUint32(4, true);
  const json = JSON.parse(new TextDecoder().decode(pack.subarray(8, 8 + length))) as PackJson;
  const end = json.sections.bvhNodes.offset;
  json.sections.bvhNodes = { offset: end, bytes: 0 };
  json.sections.bvhTriangles = { offset: end, bytes: 0 };
  json.counts.bvhNodes = 0;
  json.counts.bvhTriangles = 0;
  const text = new TextEncoder().encode(JSON.stringify(json));
  const from = Math.ceil((8 + length) / 16) * 16, head = Math.ceil((8 + text.length) / 16) * 16;
  const bytes = new Uint8Array(head + end);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, PACK_MAGIC, true);
  view.setUint32(4, text.length, true);
  bytes.set(text, 8);
  bytes.set(pack.subarray(from, from + end), head);
  return bytes;
}

/** Root names: room-garden-terrace → room:GARDEN_TERRACE; single-root assets keep their id; a document's `root` wins. */
export function rootName(id: AssetId): string {
  const room = /^room-(.+)$/.exec(id)?.[1];
  if (room) return `room:${room.replaceAll("-", "_").toUpperCase()}`;
  const dev = /^dev-(.+)$/.exec(id)?.[1];
  return dev ? `dev:${dev}` : id;
}
