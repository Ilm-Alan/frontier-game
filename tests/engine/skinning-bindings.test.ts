import { expect, test } from "bun:test";
import type { Frame } from "../../src/engine/frame";
import { Skinning } from "../../src/engine/skinning";
import { CAPACITY, SKIN_SPAN } from "../../src/engine/world";

const buffer = (label: string) => ({ label }) as GPUBuffer;

test("skinning refreshes a grown joint palette before dispatch and retains its callback", async () => {
  const world: Parameters<typeof Skinning.create>[1] = {
    positions: buffer("positions"), normals: buffer("normals"), skin: buffer("skin"),
    joints: buffer("initial joints"), skinJobs: buffer("jobs"), skinJobCount: 2,
  };
  const layout = { label: "skinning layout" } as GPUBindGroupLayout;
  const pipeline = { label: "skinning", getBindGroupLayout: () => layout } as GPUComputePipeline;
  const groups = new Map<GPUBindGroup, GPUBuffer>();
  const device: Pick<GPUDevice, "features" | "createShaderModule" | "createComputePipelineAsync" | "createBindGroup"> = {
    features: new Set<string>(),
    createShaderModule: descriptor => ({ label: descriptor.label ?? "", getCompilationInfo: async () => ({ messages: [] }) }),
    createComputePipelineAsync: async () => pipeline,
    createBindGroup(descriptor: GPUBindGroupDescriptor) {
      const joint = Array.from(descriptor.entries).find(entry => entry.binding === 3)!.resource as GPUBufferBinding;
      const group = { label: `skinning group ${groups.size}` } as GPUBindGroup;
      groups.set(group, joint.buffer);
      return group;
    },
  };
  const callbacks: ((pass: GPUComputePassEncoder) => void)[] = [];
  const dispatched: { joints: GPUBuffer; rows: number; layers: number }[] = [];
  let bound: GPUBindGroup;
  const pass = {
    setPipeline(next: GPUComputePipeline) { expect(next).toBe(pipeline); },
    setBindGroup(index: number, group: GPUBindGroup) { expect(index).toBe(0); bound = group; },
    dispatchWorkgroups(x: number, y: number, z: number) {
      expect(x).toBe(SKIN_SPAN / 64);
      expect(y).toBeLessThanOrEqual(65535);
      expect(z).toBeLessThanOrEqual(65535);
      dispatched.push({ joints: groups.get(bound)!, rows: y, layers: z });
    },
  } as GPUComputePassEncoder;
  const frame: Pick<Frame, "compute"> = {
    compute(name, body) { expect(name).toBe("skinning"); callbacks.push(body); body(pass); },
  };
  const skinning = await Skinning.create(device as GPUDevice, world);
  const initial = world.joints;
  skinning.update(frame);
  skinning.update(frame);
  expect(groups.size).toBe(1);
  expect(dispatched).toEqual([{ joints: initial, rows: 2, layers: 1 }, { joints: initial, rows: 2, layers: 1 }]);
  expect(callbacks[0]).toBe(callbacks[1]);

  world.joints = buffer("grown joints");
  world.skinJobCount = 0;
  skinning.update(frame);
  expect(groups.size).toBe(1);
  expect(dispatched).toHaveLength(2);
  world.skinJobCount = 3;
  skinning.update(frame);
  expect(groups.size).toBe(2);
  expect(dispatched[2]).toEqual({ joints: world.joints, rows: 3, layers: 1 });
  expect(callbacks[2]).toBe(callbacks[0]);

  for (const count of [32769, 65536, CAPACITY.instances, CAPACITY.skinJobs]) {
    world.skinJobCount = count;
    skinning.update(frame);
    const { rows, layers } = dispatched.at(-1)!;
    expect(rows * layers).toBeGreaterThanOrEqual(count);
    expect(rows * (layers - 1)).toBeLessThan(count);
    expect(Math.floor((count - 1) / rows)).toBe(layers - 1);
    expect(groups.size).toBe(2);
    expect(callbacks.at(-1)).toBe(callbacks[0]);
  }
});
