// Compute skinning: each job poses up to SKIN_SPAN vertices of one skinned instance's mesh (four joints a vertex) into
// its copy in the dynamic pool, positions and normals both, in the mesh's model space; the instance's world transform
// does the rest.
import type { Frame } from "./frame";
import { compose, shaderModule, wgsl } from "./shader";
import { SKIN_SPAN, type GpuWorld } from "./world";

const WORKGROUP = 64;
/** Job rows per layer, below the core dispatch limit of 65535 workgroups per dimension. */
const JOB_ROWS = 1 << 15;

const skinningModule = wgsl("skinning", /* wgsl */ `
struct Job { source: u32, dest: u32, count: u32, skin: u32, joints: u32, total: u32, pad1: u32, pad2: u32 }
@group(0) @binding(0) var<storage, read_write> positions: array<f32>;
@group(0) @binding(1) var<storage, read_write> normals: array<u32>;
@group(0) @binding(2) var<storage, read> skin: array<vec2u>;
@group(0) @binding(3) var<storage, read> joints: array<mat4x4f>;
@group(0) @binding(4) var<storage, read> jobs: array<Job>;

fn octDecode(packed: u32) -> vec3f {
  let e = unpack2x16snorm(packed);
  var n = vec3f(e, 1.0 - abs(e.x) - abs(e.y));
  let t = max(-n.z, 0.0);
  n.x += select(t, -t, n.x >= 0.0);
  n.y += select(t, -t, n.y >= 0.0);
  return normalize(n);
}

fn octEncode(n: vec3f) -> u32 {
  var p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
  if (n.z < 0.0) { p = (1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0)); }
  return pack2x16snorm(p);
}

@compute @workgroup_size(${WORKGROUP})
fn main(@builtin(global_invocation_id) id: vec3u) {
  let jobIndex = id.y + id.z * ${JOB_ROWS}u;
  if (jobIndex >= jobs[0].total) { return; }
  let job = jobs[jobIndex];
  if (id.x >= job.count) { return; }
  let source = job.source + id.x;
  let dest = job.dest + id.x;
  let record = skin[job.skin + id.x];
  let index = vec4u(record.x & 0xffu, (record.x >> 8u) & 0xffu, (record.x >> 16u) & 0xffu, record.x >> 24u) + job.joints;
  let weight = unpack4x8unorm(record.y);
  let m = joints[index.x] * weight.x + joints[index.y] * weight.y + joints[index.z] * weight.z + joints[index.w] * weight.w;
  let p = m * vec4f(positions[source * 3u], positions[source * 3u + 1u], positions[source * 3u + 2u], 1.0);
  positions[dest * 3u] = p.x;
  positions[dest * 3u + 1u] = p.y;
  positions[dest * 3u + 2u] = p.z;
  normals[dest] = octEncode(normalize((m * vec4f(octDecode(normals[source]), 0.0)).xyz));
}
`);

type SkinningWorld = Pick<GpuWorld, "positions" | "normals" | "skin" | "joints" | "skinJobs" | "skinJobCount">;

export class Skinning {
  private group: GPUBindGroup;
  private readonly jointsBinding: GPUBufferBinding;
  private readonly descriptor: GPUBindGroupDescriptor;
  private readonly dispatch = (pass: GPUComputePassEncoder): void => {
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.group);
    const count = this.world.skinJobCount;
    pass.dispatchWorkgroups(SKIN_SPAN / WORKGROUP, Math.min(count, JOB_ROWS), Math.ceil(count / JOB_ROWS));
  };

  private constructor(private readonly device: GPUDevice, private readonly pipeline: GPUComputePipeline, private readonly world: SkinningWorld) {
    this.jointsBinding = { buffer: world.joints };
    this.descriptor = {
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: world.positions } },
        { binding: 1, resource: { buffer: world.normals } },
        { binding: 2, resource: { buffer: world.skin } },
        { binding: 3, resource: this.jointsBinding },
        { binding: 4, resource: { buffer: world.skinJobs } },
      ],
    };
    this.group = device.createBindGroup(this.descriptor);
  }

  static async create(device: GPUDevice, world: SkinningWorld): Promise<Skinning> {
    const module = await shaderModule(device, "skinning", compose("", [skinningModule]));
    const pipeline = await device.createComputePipelineAsync({ label: "skinning", layout: "auto", compute: { module, entryPoint: "main" } });
    return new Skinning(device, pipeline, world);
  }

  update(frame: Pick<Frame, "compute">): void {
    if (!this.world.skinJobCount) return;
    if (this.jointsBinding.buffer !== this.world.joints) {
      this.jointsBinding.buffer = this.world.joints;
      this.group = this.device.createBindGroup(this.descriptor);
    }
    frame.compute("skinning", this.dispatch);
  }
}
