// Reads an engine pack (build/core/pack.ts) into its header and zero-copy views of its sections.
import { PACK_MAGIC, PACK_VERSION, type PackJson } from "./pack-format";

export interface Pack {
  readonly json: PackJson;
  readonly positions: Float32Array;
  readonly normals: Uint32Array;
  /** The UVs of the meshes that carry them (PackMesh `uvs`): two f32 a vertex. */
  readonly uvs: Float32Array;
  /** The paints of the meshes that carry them (PackMesh `paints`; build/core/types.ts MeshDataBase.paints): an RGBA8 gain on its albedo, × 128 (128 is 1). */
  readonly paints: Uint32Array;
  /**
   * The detail coordinates of the meshes that carry them (PackMesh `details`; build/core/types.ts MeshDataBase.detail):
   * two unorm16 of DETAIL_RANGE tiles (pack-format.ts) a vertex.
   */
  readonly details: Uint32Array;
  /**
   * Each vertex's baked occlusion (build/core/occlusion.ts `OCCLUSION_WORD`), 0 where its mesh has none; empty when no
   * mesh of the pack has it.
   */
  readonly occlusion: Uint32Array;
  readonly skin: Uint32Array;
  readonly clusters: Uint32Array;
  readonly clusterVertices: Uint32Array;
  readonly clusterTriangles: Uint32Array;
  readonly inverseBinds: Float32Array;
  /** Every root's decal grid cells (pack-format.ts PackRoot `decalGrid`): four words a cell. */
  readonly decalCells: Uint32Array;
  readonly bvhNodes: Float32Array;
  readonly bvhTriangles: Uint32Array;
}

export function readPack(buffer: ArrayBuffer, url: string): Pack {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== PACK_MAGIC) throw new Error(`${url}: not an engine pack`);
  const length = view.getUint32(4, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length))) as PackJson;
  if (json.version !== PACK_VERSION) throw new Error(`${url}: pack version ${json.version}, engine reads ${PACK_VERSION}`);
  const head = Math.ceil((8 + length) / 16) * 16;
  const section = <T>(name: keyof PackJson["sections"], make: new (buffer: ArrayBuffer, offset: number, length: number) => T, bytesPer: number) => {
    const { offset, bytes } = json.sections[name];
    return new make(buffer, head + offset, bytes / bytesPer);
  };
  return {
    json,
    positions: section("positions", Float32Array, 4),
    normals: section("normals", Uint32Array, 4),
    uvs: section("uvs", Float32Array, 4),
    paints: section("paints", Uint32Array, 4),
    details: section("details", Uint32Array, 4),
    occlusion: section("occlusion", Uint32Array, 4),
    skin: section("skin", Uint32Array, 4),
    clusters: section("clusters", Uint32Array, 4),
    clusterVertices: section("clusterVertices", Uint32Array, 4),
    clusterTriangles: section("clusterTriangles", Uint32Array, 4),
    inverseBinds: section("inverseBinds", Float32Array, 4),
    decalCells: section("decalCells", Uint32Array, 4),
    bvhNodes: section("bvhNodes", Float32Array, 4),
    bvhTriangles: section("bvhTriangles", Uint32Array, 4),
  };
}

export async function loadPack(url: string): Promise<Pack> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return readPack(await response.arrayBuffer(), url);
}
