// Compatibility local lamps: the pack/bake records are shared with WebGPU, while a bounded depth array
// shadows illuminating emitters of every shape from static geometry alone: no figure, prop or other mover casts into
// any lamp's map. Static bake light is never added twice, and a baked lamp's static shadows are in the bake: it takes no
// map. A lamp carried by what moves (it would draw its faces every frame) takes none either. The strongest
// GL_LAMP_MAPS lamps at the focus take a map of six faces, drawn when a lamp takes its slot, moves, or the static world
// changes. A still room draws no lamp face at all.
import type { Bake } from "../engine/bake-format";
import { BEAM } from "../engine/lamp-beam";
import { lampRecord } from "../engine/lamp-record";
import { FACES } from "../engine/lamp-shadows";
import { lightInfluence, shadowLight } from "../engine/light-local";
import { mat4, type Mat4, type Vec3 } from "../engine/math";
import { isDrawn, type Instance } from "../engine/world";
import type { GlWorld } from "./world";

/** What a lamp's face draws: the static casters (renderer.ts drawStaticCasters), clearing first. */
export type LampCasters = (matrix: Mat4) => void;

export const GL_LAMPS = 128;
/** The strongest GL_LAMP_MAPS lamps at the focus shadow what never moves (not a baked or carried lamp's). */
export const GL_LAMP_MAPS = 32;
/** A layer's texels a side: four faces pack into one. */
const LAYER_SIZE = 256;
export const GL_LAMP_SIZE = LAYER_SIZE / 2;
const LAMP_LAYERS = Math.ceil((GL_LAMP_MAPS * 6) / 4);
/** A map's lamp as last drawn: its maps' origin, reach and the static version then. */
const KEY = 5;
/** The widest a cube face's directions stand from its axis (its corners): 54.7°. */
const CORNER = Math.acos(1 / Math.sqrt(3));
export const LAMP_BINDING = 3;
/**
 * Open space's lamps: the few that give the eye most (the nearest station's floods and work lamps), each easing in and
 * out over the slots' 0.25 s as the choice changes. WebGPU lights hardware in orbit with every lamp; this budget keeps
 * the compatibility frame to a handful of lamps and their cube shadows.
 */
export const GL_OPEN_LAMPS = 8;
const OPEN_SLOTS = GL_OPEN_LAMPS * 2;
const STRIDE = 20;
const NEAR = 0.05;
/** Where a lamp's maps look from: its middle, just clear of its face along its facing (lamp-shadows.ts originOf). */
const ORIGIN_CLEAR = 0.02;
/** A light's key in open space's choice: its instance's slot and its index among that instance's lights. */
const LIGHT_KEYS = 4096;
export class GlLamps {
  readonly data = new Float32Array(4 + GL_LAMPS * STRIDE);
  private readonly buffer: WebGLBuffer;
  private readonly framebuffer: WebGLFramebuffer;
  private readonly projection = mat4.create();
  private readonly view = mat4.create();
  private readonly matrix = mat4.create();
  private readonly eye: Vec3 = [0, 0, 0];
  private readonly target: Vec3 = [0, 0, 0];
  private readonly slots = new Int16Array(GL_LAMP_MAPS).fill(-1);
  private readonly weights = new Float32Array(GL_LAMPS);
  private readonly desired = new Uint8Array(GL_LAMPS);
  private readonly scores = new Float32Array(GL_LAMPS);
  /** The lamps a map slot may go to: the best GL_LAMP_MAPS of those with what never moves to shadow (not a baked lamp, nor a carried one), best first. */
  private readonly candidates: number[] = [];
  /** Each record's lamp is carried by what moves (its instance dynamic): its maps would draw again each frame it moves. */
  private readonly carried = new Uint8Array(GL_LAMPS);
  /** Open space's chosen lights by stable record slot: each slot's key, instance and eased share. */
  private readonly openKeys = new Int32Array(OPEN_SLOTS).fill(-1);
  private readonly openInstances: (Instance | undefined)[] = new Array(OPEN_SLOTS);
  private readonly openWeights = new Float32Array(OPEN_SLOTS);
  private readonly bestKeys = new Int32Array(GL_OPEN_LAMPS);
  private readonly bestScores = new Float32Array(GL_OPEN_LAMPS);
  private readonly scratch = new Float32Array(16);
  /** Each map's lamp as its faces were drawn (KEY floats; NaN: none yet), and each face to draw again. */
  private readonly keys = new Float64Array(GL_LAMP_MAPS * KEY).fill(NaN);
  private readonly stale = new Uint8Array(GL_LAMP_MAPS * 6).fill(1);
  private at = 0;
  enabled = true;
  /** A/B switch: off, the lamps light but cast no shadow (no face is drawn or read). */
  shadows = true;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly unit: number) {
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.buffer);
    gl.bufferData(gl.UNIFORM_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, LAMP_BINDING, this.buffer);
    gl.activeTexture(gl.TEXTURE0 + unit);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.DEPTH_COMPONENT24, LAYER_SIZE, LAYER_SIZE, LAMP_LAYERS);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    this.framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.texture = texture;
  }
  private readonly texture: WebGLTexture;

  /**
   * Gathers this frame's lamps (`bake`'s and the drawn instances' fitted lights) and shadows illuminating emitters with
   * static geometry alone. `live`: every placed instance's lights shine (aboard, and on open space's portrait: the
   * creation pad's emitter); `view`: open space at the helm, where the GL_OPEN_LAMPS reaching into the view's planes
   * that give `eye` most shine. The lamps contributing most at `focus` take the maps. `draw` draws a face's static
   * casters.
   */
  draw(world: GlWorld, bake: Bake | null, live: boolean, view: Float64Array | null, eye: Readonly<Vec3>, focus: Readonly<Vec3>,
    now: number, draw: LampCasters, bakeWorld?: Float32Array): void {
    const gl = this.gl, d = this.data;
    gl.bindBufferBase(gl.UNIFORM_BUFFER, LAMP_BINDING, this.buffer);
    gl.activeTexture(gl.TEXTURE0 + this.unit);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
    const dt = this.at ? Math.min((now - this.at) / 250, 1) : 1;
    this.at = now;
    let count = 0;
    if (this.enabled && (bake || live)) {
      if (bake) for (let i = 0; i < Math.min(GL_LAMPS, bake.json.lamps); i++) {
        for (let k = 0; k < 16; k++) d[4 + count * STRIDE + k] = bake.lampRecords[i * 16 + k]!;
        if (bakeWorld) {
          const at = 4 + count * STRIDE, m = bakeWorld;
          for (let offset = 0; offset <= 12; offset += offset === 0 ? 8 : 4) {
            const x = d[at + offset]!, y = d[at + offset + 1]!, z = d[at + offset + 2]!;
            for (let k = 0; k < 3; k++) d[at + offset + k] = m[k]! * x + m[k + 4]! * y + m[k + 8]! * z + (offset === 0 ? m[k + 12]! : 0);
          }
        }
        d[4 + count * STRIDE + 17] = 1;
        this.carried[count] = 0;
        count++;
      }
      for (let i = 0; i < world.instances.length && count < GL_LAMPS; i++) {
        const instance = world.instances[i];
        if (!instance || !isDrawn(instance) || (bake && instance.baked) || instance.skin) continue;
        const lights = instance.mesh.source.lights;
        if (!lights) continue;
        for (const light of lights) {
          if (count >= GL_LAMPS) break;
          const o = 4 + count * STRIDE;
          lampRecord(light, instance.world, world.instanceMeshes[i]!.color, instance.tint, d, o);
          d[o + 17] = 0;
          this.carried[count] = instance.dynamic ? 1 : 0;
          count++;
        }
      }
    }
    if (this.enabled && view && !bake && !live) count = this.gatherOpen(world, view, eye, dt);
    else this.openKeys.fill(-1);
    // Only the best GL_LAMP_MAPS of those that may take a map are kept, in rank order as they are found.
    this.candidates.length = 0;
    for (let i = 0; i < count; i++) {
      const o = 4 + i * STRIDE;
      d[o + 16] = -1; d[o + 18] = 0;
      // A baked lamp's static shadows are the bake's, and a lamp carried by what moves would draw its faces again every
      // frame it moves: neither takes a map.
      if (!shadowLight(d, o) || !this.shadows || d[o + 17]! > 0 || this.carried[i]) continue;
      this.scores[i] = -lightInfluence(d, o, focus[0], focus[1], focus[2]);
      this.rank(i);
    }
    this.ease(count, dt);
    d[0] = count;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.buffer);
    // The records past `count` are never read.
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, d, 0, 4 + count * STRIDE);
    const version = world.staticVersion, keys = this.keys, p = this.projection;
    let scissor = false;
    for (let map = 0; map < GL_LAMP_MAPS; map++) {
      const owner = this.slots[map]!, f = map * 6;
      // A map given up holds nothing current: whatever takes it, its faces are read again only once drawn again.
      if (owner < 0) { this.stale.fill(1, f, f + 6); continue; }
      const o = 4 + owner * STRIDE, far = d[o + 3]!, eye = this.eye;
      for (let k = 0; k < 3; k++) eye[k] = d[o + k]! + d[o + 12 + k]! * ORIGIN_CLEAR;
      // A face the lamp's light never passes through is never drawn: what it holds is never lit.
      const lit = this.lit(o);
      const at = map * KEY;
      if (keys[at] !== eye[0] || keys[at + 1] !== eye[1] || keys[at + 2] !== eye[2] || keys[at + 3] !== far || keys[at + 4] !== version) {
        keys[at] = eye[0]; keys[at + 1] = eye[1]; keys[at + 2] = eye[2]; keys[at + 3] = far; keys[at + 4] = version;
        this.stale.fill(1, f, f + 6);
      }
      // Ordinary finite 0..1 depth, converted to GL clip depth by surfaceVertex.
      p.fill(0); p[0] = 1; p[5] = 1; p[10] = far / (NEAR - far); p[11] = -1; p[14] = NEAR * far / (NEAR - far);
      for (let face = 0; face < 6; face++) {
        if (!this.stale[f + face] || !(lit & (1 << face))) continue;
        this.stale[f + face] = 0;
        const basis = FACES[face]!;
        for (let k = 0; k < 3; k++) this.target[k] = eye[k]! + basis.look[k]!;
        mat4.lookAt(this.view, eye, this.target, basis.up);
        mat4.multiply(this.matrix, p, this.view);
        // A face is a quarter of its layer, the scissor keeping its clear off the others.
        const index = f + face, layer = Math.floor(index / 4);
        const size = GL_LAMP_SIZE, x = (index % 2) * size, y = (Math.floor(index / 2) % 2) * size;
        if (!scissor) { gl.enable(gl.SCISSOR_TEST); scissor = true; }
        gl.viewport(x, y, size, size);
        gl.scissor(x, y, size, size);
        this.attach(this.framebuffer, this.texture, layer);
        draw(this.matrix);
      }
    }
    if (scissor) gl.disable(gl.SCISSOR_TEST);
  }

  /**
   * Puts lamp `lamp` into `candidates` where its score ranks it (stronger first, the lower record first among equals,
   * lamps coming in record order), dropping the weakest once GL_LAMP_MAPS are held: no lamp past them takes a map.
   */
  private rank(lamp: number): void {
    const candidates = this.candidates, scores = this.scores, score = scores[lamp]!;
    if (candidates.length === GL_LAMP_MAPS) {
      if (!(score < scores[candidates[GL_LAMP_MAPS - 1]!]!)) return;
      candidates.pop();
    }
    let at = candidates.length;
    candidates.push(lamp);
    while (at > 0 && scores[candidates[at - 1]!]! > score) {
      candidates[at] = candidates[at - 1]!;
      at--;
    }
    candidates[at] = lamp;
  }

  /**
   * The faces (a bit each, FACES' order) the light of the lamp whose record starts at `o` passes through: every face of
   * a lamp without a facing, else those reaching within its pattern (lamp-shadows.ts `views`: its cone, or its wrap), a
   * face's directions lying within CORNER of its axis.
   */
  private lit(o: number): number {
    const d = this.data, nx = d[o + 12]!, ny = d[o + 13]!, nz = d[o + 14]!;
    if (nx * nx + ny * ny + nz * nz <= 0.25) return 63;
    const cone = d[o + 15]!, floor = (cone > -1.5 ? cone : -d[o + 11]!) + 0.02;
    if (floor <= -1) return 63;
    // A face is lit when the angle from the facing to its axis, less CORNER, is inside the pattern's half angle.
    const reach = Math.cos(Math.min(Math.PI, Math.acos(Math.min(1, floor)) + CORNER));
    let bits = 0;
    for (let face = 0; face < 6; face++) {
      const along = face < 2 ? nx : face < 4 ? ny : nz;
      if ((face & 1 ? -along : along) > reach) bits |= 1 << face;
    }
    return bits;
  }

  /** Draws into `texture`'s `layer` through `framebuffer`. */
  private attach(framebuffer: WebGLFramebuffer, texture: WebGLTexture, layer: number): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, texture, 0, layer);
  }

  private ease(count: number, dt: number): void {
    const d = this.data, desired = this.desired, slots = this.slots, weights = this.weights, candidates = this.candidates;
    desired.fill(0);
    for (let i = 0; i < Math.min(slots.length, candidates.length); i++) desired[candidates[i]!] = 1;
    for (let slot = 0; slot < slots.length; slot++) {
      const owner = slots[slot]!;
      if (owner < 0) continue;
      if (owner >= count) { weights[owner] = 0; slots[slot] = -1; continue; }
      weights[owner] = Math.max(0, Math.min(1, weights[owner]! + (desired[owner] ? dt : -dt)));
      if (weights[owner] === 0) slots[slot] = -1;
    }
    for (const candidate of candidates) {
      if (!desired[candidate] || slots.includes(candidate)) continue;
      const slot = slots.indexOf(-1);
      if (slot < 0) break;
      slots[slot] = candidate; weights[candidate] = dt;
    }
    for (let slot = 0; slot < slots.length; slot++) {
      const owner = slots[slot]!;
      if (owner < 0) continue;
      d[4 + owner * STRIDE + 16] = slot; d[4 + owner * STRIDE + 18] = weights[owner]!;
    }
  }

  /**
   * Open space's records: the drawn instances' lights ranked by their pool (a facing lamp's half its reach out along its
   * facing and half its reach across, otherwise its reach about it): only pools meeting the `view` (its frustum planes,
   * frustum() in renderer.ts), by peak over the square of the pool's distance from `eye`, no nearer than its radius (its
   * size and brightness on screen). The GL_OPEN_LAMPS best keep stable slots, each easing by `dt`. Returns the records
   * written (a free slot's reach is zero: it lights nothing).
   */
  private gatherOpen(world: GlWorld, view: Float64Array, eye: Readonly<Vec3>, dt: number): number {
    const d = this.data, r = this.scratch, keys = this.bestKeys, scores = this.bestScores;
    keys.fill(-1); scores.fill(0);
    for (let i = 0; i < world.instances.length; i++) {
      const instance = world.instances[i];
      if (!instance || !isDrawn(instance) || instance.skin) continue;
      const lights = instance.mesh.source.lights;
      if (!lights) continue;
      for (let k = 0; k < lights.length && k < LIGHT_KEYS; k++) {
        const peak = lampRecord(lights[k]!, instance.world, world.instanceMeshes[i]!.color, instance.tint, r, 0);
        const facing = r[12]! * r[12]! + r[13]! * r[13]! + r[14]! * r[14]! > 0.5, out = facing ? r[3]! * 0.5 : 0, radius = r[3]! - out;
        const x = r[0]! + r[12]! * out, y = r[1]! + r[13]! * out, z = r[2]! + r[14]! * out;
        let seen = true;
        for (let p = 0; p < view.length && seen; p += 4) seen = view[p]! * x + view[p + 1]! * y + view[p + 2]! * z + view[p + 3]! >= -radius;
        if (!seen) continue;
        const score = peak / Math.max((x - eye[0]) ** 2 + (y - eye[1]) ** 2 + (z - eye[2]) ** 2, radius * radius);
        if (!(score > scores[GL_OPEN_LAMPS - 1]!)) continue;
        let at = GL_OPEN_LAMPS - 1;
        for (; at > 0 && score > scores[at - 1]!; at--) { scores[at] = scores[at - 1]!; keys[at] = keys[at - 1]!; }
        scores[at] = score; keys[at] = i * LIGHT_KEYS + k;
      }
    }
    const slots = this.openKeys, instances = this.openInstances, weights = this.openWeights;
    for (let s = 0; s < OPEN_SLOTS; s++) {
      const key = slots[s]!;
      if (key < 0) continue;
      const instance = world.instances[Math.floor(key / LIGHT_KEYS)];
      if (instance !== instances[s] || !instance || !isDrawn(instance)) { slots[s] = -1; continue; }
      weights[s] = Math.max(0, Math.min(1, weights[s]! + (keys.includes(key) ? dt : -dt)));
      if (weights[s] === 0) slots[s] = -1;
    }
    for (const key of keys) {
      if (key < 0 || slots.includes(key)) continue;
      const s = slots.indexOf(-1);
      if (s < 0) break;
      slots[s] = key; instances[s] = world.instances[Math.floor(key / LIGHT_KEYS)]; weights[s] = dt;
    }
    let count = 0;
    for (let s = 0; s < OPEN_SLOTS; s++) {
      const o = 4 + s * STRIDE, key = slots[s]!;
      d[o + 17] = 0;
      this.carried[s] = 0;
      if (key < 0) { d[o + 3] = 0; d[o + 4] = d[o + 5] = d[o + 6] = 0; d[o + 7] = 1; continue; }
      const i = Math.floor(key / LIGHT_KEYS), instance = instances[s]!;
      lampRecord(instance.mesh.source.lights![key % LIGHT_KEYS]!, instance.world, world.instanceMeshes[i]!.color, instance.tint, d, o);
      this.carried[s] = instance.dynamic ? 1 : 0;
      // Its reach stays the full light's, so a share easing out never draws it in (lights.ts records).
      for (let k = o + 4; k < o + 7; k++) d[k] = d[k]! * weights[s]!;
      count = s + 1;
    }
    return count;
  }
}

export const LAMP_BLOCK = `layout(std140) uniform Lamps { vec4 lampCount; vec4 lampData[${GL_LAMPS * 5}]; };`;
export const LAMP_SHADER = /* glsl */ `
uniform highp sampler2DArrayShadow u_lampMaps;
${LAMP_BLOCK}
// The nearest texel and its eight neighbours under a quadratic B-spline (three texels wide, weights summing to one), as
// four bilinear comparisons each placed to carry its pair's weights: an edge eases across a face's texels instead
// of stepping, within the texel and a half the receiver's offset clears (as WebGPU's taps). \`at\`: the point on the face
// (0..1), \`size\` its texels a side, \`corner\` where it sits in its layer; the taps stay inside it.
float lampFace(vec2 at, float size, vec2 corner, float layer, float depth) {
  vec2 grid = at * size - 0.5, nearest = floor(grid + 0.5), u = grid - nearest;
  vec2 w0 = 0.5 * (0.5 - u) * (0.5 - u), w2 = 0.5 * (0.5 + u) * (0.5 + u), half1 = 0.5 * (0.75 - u * u);
  vec2 low = w0 + half1, high = w2 + half1;
  vec2 lo = (corner + clamp(nearest - 0.5 + half1 / low, vec2(0.5), vec2(size - 0.5))) / ${LAYER_SIZE}.0;
  vec2 hi = (corner + clamp(nearest + 0.5 + w2 / high, vec2(0.5), vec2(size - 0.5))) / ${LAYER_SIZE}.0;
  return low.y * (low.x * texture(u_lampMaps, vec4(lo, layer, depth)) + high.x * texture(u_lampMaps, vec4(hi.x, lo.y, layer, depth)))
    + high.y * (low.x * texture(u_lampMaps, vec4(lo.x, hi.y, layer, depth)) + high.x * texture(u_lampMaps, vec4(hi, layer, depth)));
}
float localLampShadow(int i, vec3 P, vec3 N) {
  int o = i * 5;
  int slot = int(lampData[o + 4].x);
  if (slot < 0) return 1.0;
  vec3 origin = lampData[o].xyz + lampData[o + 3].xyz * ${ORIGIN_CLEAR};
  vec3 ray = P - origin;
  float distance = max(max(abs(ray.x), abs(ray.y)), abs(ray.z));
  float texel = 2.0 * distance / ${GL_LAMP_SIZE}.0;
  ray += N * texel * 1.5 - ray / max(length(ray), 1e-4) * texel;
  vec3 a = abs(ray);
  int face; vec2 uv; float z;
  if (a.x >= a.y && a.x >= a.z) { face = ray.x > 0.0 ? 0 : 1; uv = vec2(ray.x > 0.0 ? ray.z : -ray.z, ray.y); z = a.x; }
  else if (a.y >= a.z) { face = ray.y > 0.0 ? 2 : 3; uv = vec2(-ray.x, ray.y > 0.0 ? -ray.z : ray.z); z = a.y; }
  else { face = ray.z > 0.0 ? 4 : 5; uv = vec2(ray.z > 0.0 ? -ray.x : ray.x, ray.y); z = a.z; }
  float far = lampData[o].w;
  float depth = far / (far - ${NEAR}) * (1.0 - ${NEAR} / max(z, ${NEAR}));
  vec2 at = uv / max(z, 1e-4) * 0.5 + 0.5;
  // A face is a quarter of a layer (lamps.ts draw).
  int index = slot * 6 + face;
  vec2 corner = vec2(float(index % 2), float((index / 2) % 2)) * ${GL_LAMP_SIZE}.0;
  return mix(1.0, lampFace(at, ${GL_LAMP_SIZE}.0, corner, float(index / 4), depth), lampData[o + 4].z);
}
vec3 ggx(vec3 n, vec3 v, vec3 l, float roughness, vec3 f0);
vec3 localLamps(vec3 P, vec3 N, vec3 V, float roughness, vec3 f0, bool bakedReceiver, out vec3 specular) {
  vec3 sum = vec3(0.0);
  specular = vec3(0.0);
  for (int i = 0; i < ${GL_LAMPS}; i++) {
    if (i >= int(lampCount.x)) break;
    int o = i * 5;
    if (bakedReceiver && lampData[o + 4].y > 0.0) continue;
    vec4 position = lampData[o], color = lampData[o + 1], axis = lampData[o + 2], normal = lampData[o + 3];
    vec3 A = position.xyz - axis.xyz - P, B = position.xyz + axis.xyz - P;
    vec3 ab = B - A;
    vec3 nearest = A + ab * clamp(-dot(A, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0);
    float d = length(nearest);
    if (d >= position.w) continue;
    float pattern = 1.0;
    if (dot(normal.xyz, normal.xyz) > 0.5) {
      float c = dot(normal.xyz, -nearest / max(d, 1e-4));
      if (normal.w > -1.5) {
        float u = clamp((1.0 - c) / max(1.0 - normal.w, 1e-6), 0.0, 1.0);
        pattern = exp(-${BEAM.fall}.0 * axis.w * u) * smoothstep(0.0, ${BEAM.edge}, 1.0 - u);
      } else pattern = clamp((c + axis.w) / (1.0 + axis.w), 0.0, 1.0);
    }
    float d0 = max(length(A), 1e-4), d1 = max(length(B), 1e-4);
    float nl = clamp((dot(N, A) / d0 + dot(N, B) / d1) * 0.5, 0.0, 1.0);
    float window = max(1.0 - pow(d / position.w, 4.0), 0.0);
    vec3 radiance = color.rgb * (window * window * pattern * localLampShadow(i, P, N));
    sum += radiance * (2.0 * nl / (d0 * d1 + dot(A, B) + 2.0 * color.w * color.w));
    vec3 L = nearest / max(d, 1e-4);
    float r = max(roughness, 0.04);
    float a = r * r;
    float widened = min(a + (color.w + length(axis.xyz)) / max(2.0 * d, 1e-4), 1.0);
    float energy = (a * a) / max(widened * widened, 1e-6);
    specular += radiance * ggx(N, V, L, sqrt(widened), f0) * max(dot(N, L), 0.0) * energy / max(d * d + color.w * color.w, 1e-4);
  }
  return sum;
}
`;
