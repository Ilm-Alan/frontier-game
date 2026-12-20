// The sun's one live map on WebGL2, the lean tier: the static casters' (what never moves) about the focus, drawn only
// when they change, the sun turns or the focus strays, never every frame. It shades what the bake does not light: what
// moves through a baked room (its window frames' and the pergola's stripes on a figure, as WebGPU's static map gives
// them), in a cabin (no baked sun) every surface, and on open ground the whole zone at once: its walls', mountains'
// and stones' shadows on the floor. Nothing that moves casts into it: a figure's one shadow here is its contact patch
// (contact.ts figureContact), and open space draws no sun shadow; standing exteriors keep their own immutable sun
// fields.
import type { Lighting } from "../engine/lighting";
import { mat4, vec3, type Vec3 } from "../engine/math";
import type { ShadowDetail } from "../engine/quality";
import { STATIC_SUN_TURN, sunCoverage, sunFit, type Fit } from "../engine/shadows";
import { createTexture } from "./gl";

export const STATIC_SUN_BINDING = 2;
/** The map's texels a side at each shadow detail; open ground's, which spans a whole zone, has twice as many. */
export const STATIC_SUN_SIZES: Readonly<Record<ShadowDetail, number>> = { LOW: 1024, HIGH: 2048 };
export const GROUND_SUN_SCALE = 2;
/** The share of its half width the focus may stray from the map's centre before it is fitted and drawn again about it. */
const STRAY = 0.25;
/** How far past open ground's casters its map reaches each way, as a share of their span: past the map's edge fade (8 % of it). */
const EDGE_PAD = 0.1;

export const staticSunGlsl = /* glsl */ `
uniform highp sampler2DArrayShadow u_staticSun;
layout(std140) uniform StaticSun {
  mat4 staticSunMatrix;
  // x: the map holds the static casters; y: its texel, metres.
  vec4 staticSunParams;
};
float staticSunTap(vec2 at, vec2 uv, vec2 slope, float depth) {
  // Each tap compares one texel (the array samples nearest; staticSunAt filters the four itself), so no hidden
  // hardware-PCF neighbour is compared against a different point on a grazing plane.
  // FP32 transform/interpolation round-off, including cancellation in at - uv, is larger than depth24's step.
  // Bound that arithmetic error in depth units; and the rasterizer's own depth at a texel centre strays up to half a
  // texel's run along the plane's slope.
  vec2 texel = 1.0 / vec2(textureSize(u_staticSun, 0).xy);
  float roundoff = 8.0 * 1.1920929e-7 * (1.0 + abs(depth) + dot(abs(slope), abs(at) + abs(uv))) + 0.5 * dot(abs(slope), texel);
  return texture(u_staticSun, vec4(at, 0.0, depth + dot(slope, at - uv) - roundoff - 2.0 / 16777215.0));
}
/**
 * The sun past the static casters at p (its surface normal n); 1 off the map. As WebGPU's (lighting.ts
 * mapVisibilityFixed), p is read a texel and a half out along n and a texel toward the sun, so a facet near the
 * terminator never meets its rougher neighbours within the filter. \`dpx\`, \`dpy\`: p's screen derivatives.
 */
float staticSunAt(vec3 p, vec3 n, vec3 dpx, vec3 dpy) {
  float texel = staticSunParams.y;
  vec3 clip = (staticSunMatrix * vec4(p + (n * 1.5 + sunDir.xyz) * texel, 1.0)).xyz;
  // The actual triangle's receiver plane, not its smooth lighting normal, gives the depth at each filtered texel.
  vec3 dx = (staticSunMatrix * vec4(dpx, 0.0)).xyz;
  vec3 dy = (staticSunMatrix * vec4(dpy, 0.0)).xyz;
  float determinant = dx.x * dy.y - dx.y * dy.x;
  vec2 slope = abs(determinant) > 1e-14
    ? 2.0 * vec2(dx.z * dy.y - dy.z * dx.y, dy.z * dx.x - dx.z * dy.x) / determinant : vec2(0.0);
  vec2 uv = clip.xy * 0.5 + 0.5;
  if (any(lessThanEqual(uv, vec2(0.0))) || any(greaterThanEqual(uv, vec2(1.0))) || clip.z <= 0.0 || clip.z >= 1.0) return 1.0;
  vec2 size = vec2(textureSize(u_staticSun, 0).xy);
  vec2 grid = uv * size - 0.5, base = floor(grid), blend = fract(grid);
  vec2 lo = (base + 0.5) / size, hi = lo + 1.0 / size;
  float low = mix(staticSunTap(lo, uv, slope, clip.z), staticSunTap(vec2(hi.x, lo.y), uv, slope, clip.z), blend.x);
  float high = mix(staticSunTap(vec2(lo.x, hi.y), uv, slope, clip.z), staticSunTap(hi, uv, slope, clip.z), blend.x);
  // Faded out toward the map's edge.
  float edge = min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y));
  return mix(1.0, mix(low, high, blend.y), smoothstep(0.0, 0.08, edge));
}
/** The static casters' sun at p (surface normal n), for what the bake does not light; 1 where the map holds none. */
float staticSun(vec3 p, vec3 n) {
  vec3 dpx = dFdx(p), dpy = dFdy(p);
  if (staticSunParams.x == 0.0) return 1.0;
  return staticSunAt(p, n, dpx, dpy);
}
`;

export class StaticSun {
  private texture: WebGLTexture;
  private readonly framebuffer: WebGLFramebuffer;
  private readonly uniform: WebGLBuffer;
  /** The StaticSun block: the matrix, then the params. */
  private readonly data = new Float32Array(20);
  private readonly low: Vec3 = [0, 0, 0];
  private readonly high: Vec3 = [0, 0, 0];
  private readonly halves = [0, 0, 0];
  fit: Fit = { matrix: mat4.create(), texel: 1, depthRange: 1 };
  /** Whether the map holds the current casters, and what they were drawn for. */
  private drawn = false;
  private readonly center: Vec3 = [0, 0, 0];
  private readonly toSun: Vec3 = [0, 0, 0];
  private version = -1;
  private half = 0;
  /** The map's texels a side. */
  private size: number;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly unit: number, size: number) {
    this.size = size;
    this.texture = this.make();
    this.framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.uniform = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.uniform);
    gl.bufferData(gl.UNIFORM_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, STATIC_SUN_BINDING, this.uniform);
  }

  private make(): WebGLTexture {
    const gl = this.gl, texture = createTexture(gl, this.unit, gl.TEXTURE_2D_ARRAY, "nearest");
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.DEPTH_COMPONENT24, this.size, this.size, 1);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    return texture;
  }

  /** Remakes the map `size` texels a side (a changed shadow detail), drawn again before it is read. */
  resize(size: number): void {
    if (size === this.size) return;
    this.gl.deleteTexture(this.texture);
    this.size = size;
    this.texture = this.make();
    this.drawn = false;
  }

  /** Binds the map's framebuffer to draw into. */
  target(): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, this.texture, 0, 0);
    gl.viewport(0, 0, this.size, this.size);
  }

  /** Binds the map to its unit for the frame's reads. */
  bind(): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + this.unit);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
  }

  /**
   * Fits the map; returns whether the static casters must be drawn into it now. `version`: the world's static casters
   * (null where the map serves nothing: open space, or the switch off). `near`: a cabin's map spans the sun's nearest
   * coverage (shadows.ts `sunCoverage`), a baked room's the next, as what moves strays farther there. `whole`: open
   * ground's map spans every static caster between these corners instead, wherever the focus stands, so a crater's
   * wall shades the floor a kilometre from it.
   */
  update(lighting: Lighting, version: number | null, near: boolean, whole?: { low: Vec3; high: Vec3 }): boolean {
    if (version === null) {
      if (this.data[16] === 0) return false;
      this.drawn = false;
      this.data[16] = 0;
    } else {
      const toSun = vec3.normalize(lighting.sunDirection), c = lighting.shadowCenter, s = this.center;
      const half = whole ? -1 : sunCoverage(lighting.shadowRadius, this.halves)[near ? 0 : 1]!;
      const redraw = !this.drawn || version !== this.version || half !== this.half
        || vec3.dot(toSun, this.toSun) < STATIC_SUN_TURN || (!whole && Math.hypot(c[0] - s[0], c[1] - s[1], c[2] - s[2]) > half * STRAY);
      if (!redraw) return false;
      if (whole) {
        // Padded across so the fade toward the map's edge (staticSunAt) falls outside the casters, never on the
        // zone's own corners: a bay at the rim keeps its wall's shadow.
        for (let k = 0; k < 3; k++) {
          const pad = k === 1 ? 0 : (whole.high[k]! - whole.low[k]!) * EDGE_PAD;
          this.low[k] = whole.low[k]! - pad; this.high[k] = whole.high[k]! + pad;
        }
        this.fit = sunFit(toSun, this.low, this.high, this.size);
      } else {
        this.low[0] = c[0] - half; this.high[0] = c[0] + half;
        this.low[1] = c[1] - half; this.high[1] = c[1] + half;
        this.low[2] = c[2] - half; this.high[2] = c[2] + half;
        this.fit = sunFit(toSun, this.low, this.high, this.size);
      }
      s[0] = c[0]; s[1] = c[1]; s[2] = c[2];
      this.toSun[0] = toSun[0]; this.toSun[1] = toSun[1]; this.toSun[2] = toSun[2];
      this.version = version;
      this.half = half;
      this.drawn = true;
      this.data.set(this.fit.matrix);
      this.data[16] = 1;
      this.data[17] = this.fit.texel;
    }
    const gl = this.gl;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.uniform);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, this.data);
    return this.drawn;
  }
}
