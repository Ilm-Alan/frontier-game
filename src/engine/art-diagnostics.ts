// Opt-in geometry inspection. Reads the world's actual cluster and posed vertex pools; ordinary frames never
// allocate this pass. Backface orientation deliberately rasterizes both sides, without the game's cone cull.
import type { Frame } from "./frame";
import type { Gpu } from "./gpu";
import type { Camera } from "./lighting";
import { compose, shaderModule, wgsl } from "./shader";
import { CameraView } from "./view";
import { sceneModule } from "./wgsl";
import type { GpuWorld, Instance, PackHandle } from "./world";

export type ArtDiagnosticMode = "clay" | "wireframe" | "silhouette" | "normals" | "orientation" | "density";
const MODES: Record<ArtDiagnosticMode, number> = { clay: 0, wireframe: 1, silhouette: 2, normals: 3, orientation: 4, density: 5 };

/** One row per actual placed triangle, preserving winding and repeated mesh placements. No vertex duplication. */
function artTriangleRows(packs: readonly PackHandle[], instances: readonly Instance[]): Uint32Array {
  const sources = new Map(packs.flatMap(handle => [...handle.roots.values()].flatMap(meshes => meshes.map(mesh => [mesh, handle.pack] as const))));
  const rows = new Uint32Array(instances.reduce((count, instance) => count + instance.mesh.triangleCount, 0) * 4);
  let at = 0;
  for (const instance of instances) {
    const mesh = instance.mesh, pack = sources.get(mesh);
    if (!pack) throw new Error(`Art geometry has no pack for ${mesh.name}`);
    for (let c = 0; c < mesh.clusterCount; c++) {
      const count = pack.clusters[(mesh.source.clusterOffset + c) * 8 + 7]! >>> 8;
      for (let t = 0; t < count; t++) {
        rows[at++] = mesh.clusterOffset + c;
        rows[at++] = instance.index;
        rows[at++] = t;
        rows[at++] = 0;
      }
    }
  }
  if (at !== rows.length) throw new Error("Art triangle count does not match cluster geometry");
  return rows;
}

const artModule = wgsl("art diagnostics", /* wgsl */ `
struct Art { matrix: mat4x4f, key: vec4f, params: vec4u }
@group(0) @binding(0) var<uniform> art: Art;
@group(1) @binding(5) var<storage, read> normals: array<u32>;
@group(2) @binding(0) var<storage, read> triangles: array<vec4u>;
struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  @location(1) @interpolate(linear) bary: vec3f,
}
fn octDecode(packed: u32) -> vec3f {
  let e = unpack2x16snorm(packed);
  var n = vec3f(e, 1.0 - abs(e.x) - abs(e.y));
  let t = max(-n.z, 0.0);
  n.x += select(t, -t, n.x >= 0.0);
  n.y += select(t, -t, n.y >= 0.0);
  return normalize(n);
}
@vertex fn vertex(@builtin(vertex_index) index: u32) -> Vertex {
  let row = triangles[index / 3u];
  let instance = instances[row.y];
  let corners = triangleVertices(clusterAt(row.x), row.z);
  let corner = index % 3u;
  let v = instanceVertex(instance, corners[corner], false);
  let p = instance.world * vec4f(vertexPosition(v), 1.0);
  // Inverse-transpose normal, including non-uniform instance scaling.
  let a = instance.world[0].xyz; let b = instance.world[1].xyz; let c = instance.world[2].xyz;
  let n = octDecode(normals[v]);
  let determinant = dot(a, cross(b, c));
  let normal = normalize((cross(b, c) * n.x + cross(c, a) * n.y + cross(a, b) * n.z) / determinant);
  var bary = vec3f(0.0); bary[corner] = 1.0;
  return Vertex(art.matrix * p, normal, bary);
}
@fragment fn fragment(v: Vertex, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let n = normalize(v.normal);
  let widths = max(fwidth(v.bary), vec3f(0.000001));
  let edge = min(min(v.bary.x / widths.x, v.bary.y / widths.y), v.bary.z / widths.z);
  let dx = dpdx(v.bary.xy); let dy = dpdy(v.bary.xy);
  // Linear barycentrics give exact projected triangle area: 1/(2 |dB/dpixel|).
  let perThousandPixels = 2000.0 * abs(dx.x * dy.y - dx.y * dy.x);
  var color = vec3f(0.65) * (0.25 + 0.75 * max(dot(n, art.key.xyz), 0.0));
  if (art.params.x == 1u) { color = mix(vec3f(0.035), color, smoothstep(0.65, 1.4, edge)); }
  if (art.params.x == 2u) { color = vec3f(0.0); }
  if (art.params.x == 3u) { color = n * 0.5 + 0.5; }
  if (art.params.x == 4u) { color = select(vec3f(1.0, 0.12, 0.08), vec3f(0.12, 0.55, 0.95), front); }
  if (art.params.x == 5u) {
    let heat = clamp(log2(max(perThousandPixels, 0.125) / 0.125) / 10.0, 0.0, 1.0);
    color = mix(mix(vec3f(0.1, 0.2, 0.9), vec3f(0.1, 0.9, 0.4), min(heat * 2.0, 1.0)), vec3f(1.0, 0.12, 0.03), max(heat * 2.0 - 1.0, 0.0));
    color *= mix(0.5, 1.0, smoothstep(0.65, 1.4, edge));
  }
  return vec4f(color, 1.0);
}
`, [sceneModule]);
const SOURCE = compose("", [artModule]);

export class ArtDiagnostics {
  private depth: GPUTexture | null = null;
  private readonly uniform: GPUBuffer;
  private readonly data = new Float32Array(24);
  private readonly words = new Uint32Array(this.data.buffer);
  private readonly cameraView = new CameraView();
  private readonly rect: [number, number] = [0, 0];
  private readonly geometry: GPUBindGroup;
  private readonly params: GPUBindGroup;
  private table!: GPUBindGroup;
  private triangleBuffer: GPUBuffer | null = null;
  triangles = 0;
  private constructor(private readonly gpu: Gpu, private readonly pipeline: GPURenderPipeline, rows: Uint32Array, world: GpuWorld) {
    const { device } = gpu;
    this.uniform = device.createBuffer({ label: "art diagnostics", size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.params = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.uniform } }] });
    const geometry = [[0, world.positions], [1, world.geometry], [4, world.instances], [5, world.normals]] as const;
    this.geometry = device.createBindGroup({ layout: pipeline.getBindGroupLayout(1),
      entries: geometry.map(([binding, buffer]) => ({ binding, resource: { buffer } })) });
    this.upload(rows);
  }
  private upload(rows: Uint32Array): void {
    this.triangleBuffer?.destroy();
    const { device, queue } = this.gpu;
    const buffer = device.createBuffer({ label: "art triangle references", size: Math.max(16, rows.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    if (rows.length) queue.writeBuffer(buffer, 0, rows);
    this.triangleBuffer = buffer;
    this.triangles = rows.length / 4;
    this.table = device.createBindGroup({ layout: this.pipeline.getBindGroupLayout(2), entries: [{ binding: 0, resource: { buffer } }] });
  }
  static async create(gpu: Gpu, world: GpuWorld, packs: readonly PackHandle[], instances: readonly Instance[]): Promise<ArtDiagnostics> {
    const module = await shaderModule(gpu.device, "art diagnostics", SOURCE);
    const pipeline = await gpu.device.createRenderPipelineAsync({ label: "art diagnostics", layout: "auto", vertex: { module, entryPoint: "vertex" }, fragment: { module, entryPoint: "fragment", targets: [{ format: gpu.format }] }, primitive: { topology: "triangle-list", cullMode: "none" }, depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" } });
    const rows = artTriangleRows(packs, instances);
    return new ArtDiagnostics(gpu, pipeline, rows, world);
  }
  replace(packs: readonly PackHandle[], instances: readonly Instance[]): void { this.upload(artTriangleRows(packs, instances)); }
  draw(frame: Frame, camera: Camera, width: number, height: number, mode: ArtDiagnosticMode, key: readonly [number, number, number]): void {
    if (!this.depth || this.depth.width !== width || this.depth.height !== height) {
      this.depth?.destroy();
      this.depth = this.gpu.device.createTexture({ label: "art depth", size: [width, height], format: "depth32float", usage: GPUTextureUsage.RENDER_ATTACHMENT });
    }
    this.rect[0] = width; this.rect[1] = height;
    this.data.set(this.cameraView.write(camera, width, height, this.rect, 0).unjittered);
    this.data.set(key, 16); this.words[20] = MODES[mode];
    this.gpu.queue.writeBuffer(this.uniform, 0, this.data);
    const background = mode === "silhouette" ? 1 : 0.18;
    frame.render("art diagnostics", { colorAttachments: [{ view: this.gpu.context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: [background, background, background, 1] }], depthStencilAttachment: { view: this.depth.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" } }, pass => {
      pass.setPipeline(this.pipeline); pass.setBindGroup(0, this.params); pass.setBindGroup(1, this.geometry); pass.setBindGroup(2, this.table); pass.draw(this.triangles * 3);
    });
  }
}
