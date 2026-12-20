import type { Vec3 } from "./math";
import { wgsl } from "./shader";
import type { StandingBake } from "./standing-bake";
import { StandingBakeFrames, STANDING_FRAME_FLOATS, STANDING_LEVEL_REACH, STANDING_LEVEL_TAPS } from "./standing-bake-frame";

/** The atlas and structure frames stay resident; only a rebase writes their metadata. */
export class StandingBakeGpu {
  atlas: GPUTexture;
  table: GPUBuffer;
  private frames: StandingBakeFrames | null = null;
  private loaded: StandingBake | null = null;

  constructor(private readonly device: GPUDevice) {
    this.atlas = device.createTexture({ label: "empty standing sun", size: [1, 1], format: "r16uint", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: this.atlas }, new Uint16Array([65535]), { bytesPerRow: 2 }, [1, 1]);
    this.table = device.createBuffer({ label: "empty standing sun frames", size: STANDING_FRAME_FLOATS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const header = new Float32Array(STANDING_FRAME_FLOATS);
    header[22] = 1;
    device.queue.writeBuffer(this.table, 0, header);
  }

  load(bake: StandingBake, origin: Readonly<Vec3>): void {
    if (this.loaded === bake) return;
    const frames = new StandingBakeFrames(bake);
    frames.rebase(origin);
    const atlas = this.device.createTexture({ label: "standing sun depth", size: [bake.json.width, bake.json.height], format: "r16uint", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.device.queue.writeTexture({ texture: atlas }, bake.depth, { bytesPerRow: bake.json.width * 2 }, [bake.json.width, bake.json.height]);
    const table = this.device.createBuffer({ label: "standing sun frames", size: frames.data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(table, 0, frames.data);
    this.atlas.destroy(); this.table.destroy();
    this.frames = frames; this.atlas = atlas; this.table = table;
    this.loaded = bake;
  }

  rebase(origin: Readonly<Vec3>): void {
    if (!this.frames) return;
    this.frames.rebase(origin);
    this.device.queue.writeBuffer(this.table, 0, this.frames.data);
  }
}

/**
 * Consumers declare standingDepth and standingFrames at their pass's bindings. Ordinary depth, compared by hand (an
 * integer atlas has no hardware filtering): the 3×3 texels round the point, each at its own centre on the receiver
 * plane, weighed by a tent (two bilinear taps half a texel either side, averaged), so a close-up edge is soft rather
 * than stepped by the field's texels; at helm distances the penumbra stays under a pixel. A grazing receiver meets
 * the field's texels 1/|N·L| longer along its depth gradient, so each texel step of an edge across that gradient
 * would print as a tooth (the Silent Telescope's barrel beside its bands, the sun 17° off its axis): there the tent
 * repeats at whole-texel steps along the receiver's level line, the line the edge runs along, over up to
 * STANDING_LEVEL_REACH texels, averaging the steps out. A receiver facing the sun keeps the single tent.
 */
export const standingBakeModule = wgsl("standing sun fields", /* wgsl */ `
struct StandingFrame { matrix: mat4x4f, rect: vec4f, params: vec4f }
/** The tent round field texel coordinate q, comparing each texel at its centre on the receiver plane through p (depth z, slope per texel). */
fn standingTent(rect: vec4f, q: vec2f, p: vec2f, z: f32, slope: vec2f) -> f32 {
  let at = q - 1.0;
  let base = vec2i(floor(at));
  let f = fract(at);
  let wx = vec3f(1.0 - f.x, 1.0, f.x) * 0.5;
  let wy = vec3f(1.0 - f.y, 1.0, f.y) * 0.5;
  var seen = 0.0;
  for (var j = 0; j < 3; j++) {
    for (var i = 0; i < 3; i++) {
      let cell = clamp(base + vec2i(i, j), vec2i(0), vec2i(rect.zw) - 1);
      let corrected = z + dot(slope, vec2f(cell) + 0.5 - p);
      let nearest = f32(textureLoad(standingDepth, vec2i(rect.xy) + cell, 0).r) / 65535.0;
      if (corrected - 2.0 / 65535.0 <= nearest) { seen += wx[i] * wy[j]; }
    }
  }
  return seen;
}
fn standingSunVisibility(index: u32, P: vec3f, N: vec3f, L: vec3f) -> f32 {
  if (standingFrames[0].params.z == 0.0) { return 1.0; }
  // A named field is required resident before reveal: never turn a missing field into unshadowed hardware.
  if (index == 0u || index > u32(standingFrames[0].params.w)) { return 0.0; }
  let field = standingFrames[index];
  let biased = P + N * field.params.x * 0.5 + L * field.params.x * 0.25;
  let clip = field.matrix * vec4f(biased, 1.0);
  let uv = clip.xy * 0.5 + 0.5;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) || clip.z < 0.0 || clip.z > 1.0) { return 1.0; }
  let size = field.rect.zw;
  // Compare at each stored texel's centre on the receiver plane, not at a different point on a grazing hull.
  let rowX = vec3f(field.matrix[0].x, field.matrix[1].x, field.matrix[2].x);
  let rowY = vec3f(field.matrix[0].y, field.matrix[1].y, field.matrix[2].y);
  let rowZ = vec3f(field.matrix[0].z, field.matrix[1].z, field.matrix[2].z);
  let plane = vec3f(dot(N, rowX) * size.x * field.params.x * 0.5,
    dot(N, rowY) * size.y * field.params.x * 0.5, -dot(N, rowZ) * field.params.y);
  let denominator = select(-1.0, 1.0, plane.z >= 0.0) * max(abs(plane.z), 0.02) * field.params.y;
  let slope = plane.xy * field.params.x / denominator;
  let p = uv * size;
  // plane.xy is the receiver's depth gradient across the field and |plane.z| its |N·L|; the level line is across it.
  let gradient = length(plane.xy);
  let level = select(vec2f(1.0, 0.0), vec2f(-plane.y, plane.x) / max(gradient, 1e-6), gradient > 1e-6);
  let reach = clamp(2.0 / max(abs(plane.z), 1e-3) - 2.0, 0.0, ${STANDING_LEVEL_REACH.toFixed(1)});
  var seen = 0.0;
  var total = 0.0;
  for (var k = -${STANDING_LEVEL_TAPS}; k <= ${STANDING_LEVEL_TAPS}; k++) {
    let weight = clamp(reach * 0.5 + 0.5 - abs(f32(k)), 0.0, 1.0);
    if (weight > 0.0) {
      seen += weight * standingTent(field.rect, p + level * f32(k), p, clip.z, slope);
      total += weight;
    }
  }
  return seen / total;
}
`);
