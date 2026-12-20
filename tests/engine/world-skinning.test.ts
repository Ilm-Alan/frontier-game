import { expect, test } from "bun:test";
import { mat4 } from "../../src/engine/math";
import { CAPACITY, GpuWorld, SKIN_SPAN, type Instance, type MeshHandle } from "../../src/engine/world";
import { DEVICE_BUFFER_FLOOR } from "../../src/engine/gpu";

type Buffer = { label: string; size: number; bytes?: Uint8Array; destroy(): void };
type Upload = { buffer: GPUBuffer; offset: number; bytes: Uint8Array };

/** Snapshot writes immediately: flush reuses its CPU arrays after queue.writeBuffer. A stand-in at the least device the engine takes. */
function stage(jointLimit = DEVICE_BUFFER_FLOOR) {
  Object.assign(globalThis, { GPUBufferUsage: { STORAGE: 0x80, COPY_DST: 8, UNIFORM: 0x40 } });
  const buffers: Buffer[] = [], uploads: Upload[] = [];
  const device = {
    limits: { maxStorageBufferBindingSize: jointLimit, maxBufferSize: DEVICE_BUFFER_FLOOR },
    createBuffer(descriptor: { label: string; size: number }) {
      const buffer: Buffer = { ...descriptor, destroy() {} };
      buffers.push(buffer);
      return buffer;
    },
    queue: {
      writeBuffer(buffer: GPUBuffer, offset: number, data: ArrayBufferView, start = 0, length?: number) {
        const elementBytes = "BYTES_PER_ELEMENT" in data ? Number(data.BYTES_PER_ELEMENT) : 1;
        const bytes = new Uint8Array(data.buffer, data.byteOffset + start * elementBytes,
          length === undefined ? data.byteLength - start * elementBytes : length * elementBytes).slice();
        uploads.push({ buffer, offset, bytes });
        const target = buffer as unknown as Buffer;
        if (target.label === "joints") {
          target.bytes ??= new Uint8Array(target.size);
          target.bytes.set(bytes, offset);
        }
      },
      onSubmittedWorkDone: () => Promise.resolve(),
    },
  } as unknown as GPUDevice;
  const world = new GpuWorld(device, () => 0);
  const mesh = {
    name: "skin fixture", material: 0, paint: { family: "trim", recipe: "matte", ramp: "chalk" },
    clusterOffset: 0, clusterCount: 0, triangleCount: 1, vertexOffset: 17, vertexCount: SKIN_SPAN + 3,
    boundsMin: [-1, -1, -1], boundsMax: [1, 1, 1], source: {}, skinOffset: 23,
  } as unknown as MeshHandle;
  const record = (instance: Instance): { floats: Float32Array; words: Uint32Array } => {
    const at = instance.index * 60 * 4;
    for (let i = uploads.length - 1; i >= 0; i--) {
      const write = uploads[i]!;
      if (write.buffer !== world.instances || write.offset > at || write.offset + write.bytes.byteLength < at + 60 * 4) continue;
      const offset = write.bytes.byteOffset + at - write.offset;
      return { floats: new Float32Array(write.bytes.buffer, offset, 60), words: new Uint32Array(write.bytes.buffer, offset, 60) };
    }
    throw new Error("missing instance upload");
  };
  const add = (joints = world.allocateJoints(1), shadowOwner?: object) => world.addInstance(mesh, mat4.create(), { joints, shadowOwner });
  return { world, mesh, buffers, uploads, record, add };
}

test("hide releases held skin and reveal reallocates and dispatches without a new palette", () => {
  const { world, mesh, record, add } = stage();
  const instance = add();
  world.flush(); world.flush();
  expect(world.stats().posedVertices).toBe(mesh.vertexCount * 2);
  world.setVisible(instance, false); world.flush();
  expect(instance.skin!.posed).toBeNull();
  expect(world.stats().posedVertices).toBe(0);
  expect(world.skinJobCount).toBe(0);
  world.setVisible(instance, true); world.flush();
  expect(instance.skin!.posed).not.toBeNull();
  expect(world.stats().posedVertices).toBe(mesh.vertexCount * 2);
  expect(world.skinJobCount).toBe(2);
  expect(record(instance).words[39]).toBe(record(instance).words[37]!);
  world.flush();
  expect(world.skinJobCount).toBe(0);
});

test("joint storage grows beyond its initial capacity preserving flushed and pending matrices within storage limits", () => {
  const { world, buffers, add } = stage();
  const first = world.allocateJoints(CAPACITY.joints), pose = mat4.create();
  pose[12] = 37; pose[13] = -9;
  world.setJoints(first, pose); world.flush();
  const old = world.joints, revision = world.jointsRevision;
  const pending = mat4.create(); pending[14] = 81;
  world.setJoints(first + CAPACITY.joints - 1, pending);
  const next = world.allocateJoints(3);
  expect(next).toBe(CAPACITY.joints);
  expect(world.joints).not.toBe(old);
  expect(world.jointsRevision).toBeGreaterThan(revision);
  const tail = new Float32Array(3 * 16);
  for (let i = 0; i < tail.length; i++) tail[i] = i + 0.25;
  world.setJoints(next, tail);
  const instance = add(first);
  world.flush();
  const bytes = (world.joints as unknown as Buffer).bytes!;
  const matrices: Float32Array = new Float32Array(bytes.buffer);
  expect(Array.from(matrices.slice(first * 16, first * 16 + 16))).toEqual(Array.from(pose));
  expect(Array.from(matrices.slice((CAPACITY.joints - 1) * 16, CAPACITY.joints * 16))).toEqual(Array.from(pending));
  expect(Array.from(matrices.slice(next * 16, (next + 3) * 16))).toEqual(Array.from(tail));
  expect(instance.skin!.posed).not.toBeNull();
  expect(world.skinJobCount).toBe(2);
  for (const buffer of buffers) expect(buffer.size).toBeLessThanOrEqual(DEVICE_BUFFER_FLOOR);
  expect(world.allocateJoints(1)).toBe(next + 3);
});

test("an exterior flush cannot consume the cabin's pending transform or animation history", () => {
  const { world, record, add } = stage();
  const cabin = add(), exterior = add();
  const residents = new Set([exterior]);
  world.flush();
  const posed = cabin.skin!.posed;
  cabin.world[12] = 8;
  world.touch(cabin);
  world.setJoints(cabin.skin!.joints, mat4.create());
  world.renderLayer(residents, true);
  world.flush();
  expect(record(cabin).floats[12]).toBe(0);
  expect(cabin.skin!.posed).toBe(posed);
  world.renderLayer(residents, false);
  world.flush();
  const moved = record(cabin).floats;
  expect(moved[12]).toBe(8);
  expect(moved[28]).toBe(0);
  expect(world.skinJobCount).toBeGreaterThan(0);
  world.renderLayer(residents, true); world.flush();
  world.renderLayer(residents, false); world.flush();
  const held = record(cabin).floats;
  expect(held[12]).toBe(8);
  expect(held[28]).toBe(8);
  expect(cabin.skin!.posed).toBe(posed);
});

