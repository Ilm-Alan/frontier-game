import { writePack } from "../build/core/pack";
import type { AssetDocument } from "../build/core/mesh";
import { glow } from "../build/core/paint";
import { CameraSurfaces } from "../src/engine/camera-surfaces";
import { mat4 } from "../src/engine/math";
import { readPack } from "../src/engine/pack";
import type { Instance, MeshHandle } from "../src/engine/world";
import type { CameraSpace } from "../src/shared/camera";
import type { Box } from "../src/shared/ground";

/** Packs actual box surfaces: camera tests query rendered triangles, never movement collision boxes. */
export function cameraGeometry(boxes: readonly Box[]): CameraSpace {
  const parts: AssetDocument["parts"] = boxes.map(box => {
    const positions = new Float32Array(24);
    for (let corner = 0; corner < 8; corner++) for (let axis = 0; axis < 3; axis++)
      positions[corner * 3 + axis] = box.center[axis]! + (corner & (1 << axis) ? 1 : -1) * box.size[axis]! / 2;
    return { name: box.id, apart: true, occludes: false,
      paint: box.kind === "GLASS" ? { family: "glass", color: "#ffffff" } : glow("readout"),
      mesh: { positions, normals: new Float32Array(24), indices: new Uint32Array([
        0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4,
        2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5,
      ]) } };
  });
  const pack = readPack(writePack([{ id: "chest", root: "camera-fixture", anchors: [], parts, dark: true, rays: false }]).bytes.buffer, "camera fixture");
  const obstruction = new CameraSurfaces();
  for (const source of pack.json.roots[0]!.meshes) {
    const mesh: MeshHandle = { ...source, source, paint: pack.json.materials[source.material]! };
    const instance: Instance = { index: 0, mesh, world: mat4.create(), visible: true, cover: 1, tint: new Float32Array(12).fill(1),
      paint: new Float32Array([1, 1, 1]), glow: new Float32Array(3), castsShadow: false, dynamic: false, standing: false, baked: false };
    obstruction.add(pack, instance);
  }
  return { bounds: [], obstruction };
}
