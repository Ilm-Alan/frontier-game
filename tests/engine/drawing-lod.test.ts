import { expect, test } from "bun:test";
import { DrawingLods, type DrawingLod } from "../../src/engine/drawing-lod";
import type { Camera } from "../../src/engine/lighting";
import { mat4 } from "../../src/engine/math";
import { GpuWorld, type Instance, type MeshHandle } from "../../src/engine/world";
import { GlWorld } from "../../src/engine-gl/world";
import { writePack } from "../../build/core/pack";
import type { AssetDocument } from "../../build/core/mesh";
import { readPack } from "../../src/engine/pack";

function stage() {
  const near = { name: "hull" } as MeshHandle, far = { name: "hull-far" } as MeshHandle;
  const lod: DrawingLod = { near, far, error: 1, center: [0, 0, 0], radius: 2 };
  near.drawingLod = far.drawingLod = lod;
  const instance = { mesh: near, world: mat4.create(), visible: true, cover: 1,
    tint: new Float32Array([0.2, 0.4, 0.6, 1]), paint: new Float32Array([1, 1, 1]), glow: new Float32Array([0.1, 0, 0]) } as Instance;
  const camera: Camera = { eye: [0, 0, 100], target: [0, 0, 0], fovY: Math.PI / 2, near: 0.1 };
  const choices: MeshHandle[] = [];
  const details = new DrawingLods((item, mesh) => { choices.push(mesh); item.mesh = mesh; });
  details.add(instance);
  const at = (distance: number) => { camera.eye[2] = distance; details.update(camera, 1000); };
  return { near, far, instance, camera, details, choices, at };
}

test("detail follows projected error with hysteresis, not distance alone", () => {
  const { near, far, instance, at, choices } = stage();
  at(1000); expect(instance.mesh).toBe(near);
  at(2200); expect(instance.mesh).toBe(far);
  at(1800); expect(instance.mesh).toBe(far);
  at(1300); expect(instance.mesh).toBe(far);
  at(1200); expect(instance.mesh).toBe(near);
  expect(choices).toEqual([far, near]);
});

function pack() {
  const document: AssetDocument = { id: "ship", root: "hull", anchors: [], dark: true, rays: false,
    parts: [{ name: "hull", apart: true, smooth: true, occludes: true, paint: { family: "trim", recipe: "matte", tint: "colour", color: "#888888" },
      mesh: { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1]),
        normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), indices: new Uint32Array([0, 2, 1, 1, 2, 3]) } }] };
  const coarse: AssetDocument = { ...document, root: "hull:far", extras: { drawingLodOf: "hull" },
    parts: document.parts.map(part => ({ ...part, extras: { drawingLodError: 1 },
      mesh: { ...part.mesh, indices: new Uint32Array([0, 2, 1]) } })) };
  return readPack(writePack([document, coarse]).bytes.buffer, "rigid drawing fixture");
}

function gpuWorld() {
  Object.assign(globalThis, { GPUBufferUsage: { STORAGE: 0x80, COPY_DST: 8, UNIFORM: 0x40 } });
  const device = {
    createBuffer: () => ({ destroy() {} }),
    queue: { writeBuffer() {}, onSubmittedWorkDone: () => Promise.resolve() },
  } as unknown as GPUDevice;
  return new GpuWorld(device, () => 0);
}

function glWorld() {
  const gl = {
    TEXTURE0: 0x84c0, TEXTURE_2D: 0x0de1, RGBA32F: 0x8814, RGBA32UI: 0x8d70,
    createTexture: () => ({}), activeTexture() {}, bindTexture() {}, texParameteri() {}, texStorage2D() {},
    createVertexArray: () => ({}), createBuffer: () => ({}), bindVertexArray() {}, bindBuffer() {}, bufferData() {},
    enableVertexAttribArray() {}, vertexAttribIPointer() {}, vertexAttribPointer() {}, deleteVertexArray() {}, deleteBuffer() {},
  } as unknown as WebGL2RenderingContext;
  return new GlWorld(gl, { joints: 0, decals: 1, decalGrid: 2 }, () => 0, () => {});
}

for (const [label, create] of [["WebGPU", gpuWorld], ["WebGL", glWorld]] as const)
  test(`${label} links packed variants, swaps actual geometry, and releases removed instances before pack reuse`, () => {
    const world = create(), source = pack(), handle = world.addPack(source);
    const near = handle.roots.get("hull")![0]!, far = handle.roots.get("hull:far")![0]!;
    expect(near.drawingLod?.far).toBe(far);
    expect(far.drawingLod?.near).toBe(near);
    expect(far.triangleCount).toBeLessThan(near.triangleCount);
    const instance = world.addInstance(near, mat4.create(), { dynamic: true, standing: true, shadowOwner: {}, sunBake: 3 });
    instance.tint[0] = 0.2; instance.paint[1] = 0.3; instance.glow[2] = 0.4;
    world.setCover(instance, 0.5);
    const before = { ...instance }, version = world.staticVersion;
    const camera: Camera = { eye: [0, 0, 3000], target: [0, 0, 0], fovY: Math.PI / 2, near: 0.1 };
    world.details.update(camera, 1000);
    expect(instance).toEqual({ ...before, mesh: far });
    expect(world.staticVersion).toBe(version + 1);
    if (world instanceof GlWorld) {
      expect(world.instanceMeshes[instance.index]).toBe(world.meshOf(far));
      expect(world.instanceMeshes[instance.index]!.count).toBe(far.triangleCount * 3);
    }
    expect(() => world.removePack(handle)).toThrow(/still placed/);
    world.details.update(camera, 4000);
    expect(instance.mesh).toBe(near);
    world.removeInstance(instance);
    world.removePack(handle);
    instance.visible = true;
    world.details.update(camera, 1000);
    expect(instance.mesh).toBe(near);
    const reloaded = world.addPack(source), replacement = world.addInstance(reloaded.roots.get("hull")![0]!);
    expect(replacement.index).toBe(instance.index);
    expect(replacement.mesh).not.toBe(near);
    world.details.update(camera, 1000);
    expect(replacement.mesh).toBe(reloaded.roots.get("hull:far")![0]!);
    world.removeInstance(replacement);
    world.removePack(reloaded);
    if (world instanceof GlWorld) expect(world.held).toEqual({ packs: 0, bytes: 0 });
    else expect(world.packCount).toBe(0);
  });
