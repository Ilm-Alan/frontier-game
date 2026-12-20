// Current-frame cabin coverage, not the preceding frame's depth: uncovered pixels and a 24-pixel guard band keep
// exterior shading. Only whole, static opaque placements can hide it; glass, fades, skinning and water never do.
import type { CabinPiece } from "./cabin-light";
import type { Frame } from "./frame";
import type { Camera } from "./lighting";
import { shaderModule } from "./shader";
import { CameraView } from "./view";
import type { Instance, MeshHandle } from "./world";

const SOURCE = /* wgsl */ `
@group(0) @binding(0) var<uniform> camera: mat4x4f;
@group(0) @binding(1) var<storage, read> transforms: array<mat4x4f>;
@vertex fn vertex(@location(0) position: vec3f, @location(1) owner: u32) -> @builtin(position) vec4f {
  let world = transforms[owner];
  if (world[3].w == 0.0) { return vec4f(2.0, 2.0, 2.0, 1.0); }
  return camera * (world * vec4f(position, 1.0));
}
`;
const REDUCE = /* wgsl */ `
@group(0) @binding(0) var depth: texture_depth_2d;
@group(0) @binding(1) var tiles: texture_storage_2d<r32uint, write>;
var<workgroup> exposed: atomic<u32>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u,
  @builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) tile: vec3u) {
  if (lane == 0u) { atomicStore(&exposed, 0u); }
  workgroupBarrier();
  if (all(id.xy < textureDimensions(depth)) && textureLoad(depth, vec2i(id.xy), 0) == 0.0) { atomicOr(&exposed, 1u); }
  workgroupBarrier();
  if (lane == 0u) { textureStore(tiles, vec2i(tile.xy), vec4u(atomicLoad(&exposed))); }
}
`;
const EXPAND = /* wgsl */ `
@group(0) @binding(0) var tiles: texture_2d<u32>;
@group(0) @binding(1) var mask: texture_storage_2d<r32uint, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(tiles);
  if (any(id.xy >= size)) { return; }
  var exposed = 0u;
  for (var y = -3; y <= 3; y++) { for (var x = -3; x <= 3; x++) {
    exposed |= textureLoad(tiles, clamp(vec2i(id.xy) + vec2i(x, y), vec2i(0), vec2i(size) - 1), 0).r;
  } }
  textureStore(mask, vec2i(id.xy), vec4u(exposed));
}
`;

export class WindowMask {
  readonly full: GPUTextureView;
  private readonly camera = new CameraView();
  private readonly uniform: GPUBuffer;
  private vertices: GPUBuffer | null = null;
  private indices: GPUBuffer | null = null;
  private transforms: GPUBuffer | null = null;
  private matrices = new Float32Array(0);
  private owners: { instance: Instance; mesh: MeshHandle }[] = [];
  private count = 0;
  private active = false;
  private drawGroup: GPUBindGroup | null = null;
  private depth: GPUTexture | null = null;
  private tiles: GPUTexture | null = null;
  private mask: GPUTexture | null = null;
  private maskView: GPUTextureView | null = null;
  private reduceGroup: GPUBindGroup | null = null;
  private expandGroup: GPUBindGroup | null = null;

  private constructor(private readonly device: GPUDevice, private readonly draw: GPURenderPipeline,
    private readonly reduce: GPUComputePipeline, private readonly expand: GPUComputePipeline) {
    this.uniform = device.createBuffer({ label: "window camera", size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const full = device.createTexture({ label: "full shading", size: [1, 1], format: "r32uint", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: full }, new Uint32Array([1]), {}, [1, 1]);
    this.full = full.createView();
  }

  static async create(device: GPUDevice): Promise<WindowMask> {
    const [vertex, reduce, expand] = await Promise.all([SOURCE, REDUCE, EXPAND].map((code, i) => shaderModule(device, `window mask ${i}`, code)));
    const [draw, reduction, expansion] = await Promise.all([
      device.createRenderPipelineAsync({ label: "window coverage", layout: "auto", vertex: { module: vertex!, entryPoint: "vertex", buffers: [{
        arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "uint32" }],
      }] }, primitive: { topology: "triangle-list", cullMode: "back" }, depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" } }),
      device.createComputePipelineAsync({ label: "window tiles", layout: "auto", compute: { module: reduce!, entryPoint: "main" } }),
      device.createComputePipelineAsync({ label: "window guard", layout: "auto", compute: { module: expand!, entryPoint: "main" } }),
    ]);
    return new WindowMask(device, draw, reduction, expansion);
  }

  /** The cabin's opaque geometry (its rooms' parts and its decor), or none. */
  place(placed: readonly CabinPiece[] | null): void {
    this.vertices?.destroy(); this.indices?.destroy(); this.transforms?.destroy();
    this.vertices = this.indices = this.transforms = null;
    this.owners = []; this.count = 0; this.active = false; this.drawGroup = null;
    if (!placed) return;
    let vertices = 0, triangles = 0;
    for (const placement of placed) for (const instance of placement.instances) {
      const mesh = instance.mesh, family = mesh.paint.family;
      if (instance.dynamic || instance.skin || mesh.drawingLod || family === "glass" || family === "foliage" || family === "water") continue;
      this.owners.push({ instance, mesh }); vertices += mesh.vertexCount; triangles += mesh.triangleCount;
    }
    if (!triangles) return;
    const positions = new Float32Array(vertices * 4), words = new Uint32Array(positions.buffer), indices = new Uint32Array(triangles * 3);
    const packs = new Map(placed.flatMap(p => p.instances.map(instance => [instance, p.pack] as const)));
    let vertex = 0, index = 0;
    for (let owner = 0; owner < this.owners.length; owner++) {
      const { instance, mesh } = this.owners[owner]!, pack = packs.get(instance)!, source = mesh.source;
      for (let v = 0; v < mesh.vertexCount; v++) {
        const from = (source.vertexOffset + v) * 3, to = (vertex + v) * 4;
        positions[to] = pack.positions[from]!; positions[to + 1] = pack.positions[from + 1]!; positions[to + 2] = pack.positions[from + 2]!;
        words[to + 3] = owner;
      }
      for (let c = source.clusterOffset; c < source.clusterOffset + source.clusterCount; c++) {
        const start = pack.clusters[c * 8 + 5]!, first = pack.clusters[c * 8 + 6]!, count = pack.clusters[c * 8 + 7]! >>> 8;
        for (let t = 0; t < count; t++) {
          const packed = pack.clusterTriangles[first + t]!;
          for (let k = 0; k < 3; k++) indices[index++] = vertex + pack.clusterVertices[start + ((packed >>> (8 * k)) & 255)]! - source.vertexOffset;
        }
      }
      vertex += mesh.vertexCount;
    }
    const upload = (label: string, data: Float32Array | Uint32Array, usage: GPUBufferUsageFlags) => {
      const buffer = this.device.createBuffer({ label, size: data.byteLength, usage, mappedAtCreation: true });
      new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(data.buffer)); buffer.unmap(); return buffer;
    };
    this.vertices = upload("window vertices", positions, GPUBufferUsage.VERTEX);
    this.indices = upload("window triangles", indices, GPUBufferUsage.INDEX);
    this.matrices = new Float32Array(this.owners.length * 16);
    this.transforms = upload("window transforms", this.matrices, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.count = index;
    this.drawGroup = this.device.createBindGroup({ layout: this.draw.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: this.uniform } }, { binding: 1, resource: { buffer: this.transforms } },
    ] });
  }

  prepare(camera: Camera | null, width: number, height: number, rect: readonly [number, number], phase: number, taa: boolean): GPUTextureView {
    this.active = camera !== null && this.count > 0;
    if (!this.active) return this.full;
    const [w, h] = rect;
    if (!this.depth || this.depth.width !== w || this.depth.height !== h) {
      this.depth?.destroy(); this.tiles?.destroy(); this.mask?.destroy();
      this.depth = this.device.createTexture({ label: "window coverage", size: [w, h], format: "depth32float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      const size = [Math.ceil(w / 8), Math.ceil(h / 8)];
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING;
      this.tiles = this.device.createTexture({ label: "window tiles", size, format: "r32uint", usage });
      this.mask = this.device.createTexture({ label: "window mask", size, format: "r32uint", usage });
      this.maskView = this.mask.createView();
      this.reduceGroup = this.device.createBindGroup({ layout: this.reduce.getBindGroupLayout(0), entries: [
        { binding: 0, resource: this.depth.createView() }, { binding: 1, resource: this.tiles.createView() },
      ] });
      this.expandGroup = this.device.createBindGroup({ layout: this.expand.getBindGroupLayout(0), entries: [
        { binding: 0, resource: this.tiles.createView() }, { binding: 1, resource: this.maskView },
      ] });
    }
    let changed = false;
    for (let i = 0; i < this.owners.length; i++) {
      const { instance, mesh } = this.owners[i]!;
      // A changed LOD is not the mesh in this coverage buffer. Omitting it is conservative.
      const visible = instance.visible && instance.cover === 1 && !instance.dynamic && instance.mesh === mesh;
      for (let k = 0; k < 16; k++) {
        const value = k === 15 && !visible ? 0 : instance.world[k]!;
        if (this.matrices[i * 16 + k] !== value) { this.matrices[i * 16 + k] = value; changed = true; }
      }
    }
    if (changed) this.device.queue.writeBuffer(this.transforms!, 0, this.matrices);
    this.device.queue.writeBuffer(this.uniform, 0, this.camera.write(camera!, width, height, rect, phase, taa).viewProj);
    return this.maskView!;
  }

  record(frame: Frame): void {
    if (!this.active) return;
    frame.render("window coverage", { colorAttachments: [], depthStencilAttachment: {
      view: this.depth!.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store",
    } }, pass => {
      pass.setPipeline(this.draw); pass.setBindGroup(0, this.drawGroup!); pass.setVertexBuffer(0, this.vertices!);
      pass.setIndexBuffer(this.indices!, "uint32"); pass.drawIndexed(this.count);
    });
    const w = this.tiles!.width, h = this.tiles!.height;
    frame.compute("window tiles", pass => { pass.setPipeline(this.reduce); pass.setBindGroup(0, this.reduceGroup!); pass.dispatchWorkgroups(w, h); });
    frame.compute("window guard", pass => { pass.setPipeline(this.expand); pass.setBindGroup(0, this.expandGroup!); pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); });
  }
}
