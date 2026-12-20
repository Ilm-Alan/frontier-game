// Live contact occlusion: the station's static AO remains in its bake; live capsules dim the bounce near what moves. A
// figure's one shadow on WebGL2, where nothing moving casts one, is a patch round its feet (figureContact) at the
// strength of WebGPU's shadow fill, over every light alike.
// A capsule darkens only within its reach (capsules.ts capsuleReach), so each screen tile lists the capsules whose
// reach its pixels may see, as WebGPU's occlusion tiles do, and a surface's pixel tries only its tile's: the same
// capsules in the same order as the whole list, without the hundreds a crowded room's every pixel tried (Arrivals:
// 16.7 ms of a 48 ms frame).
import { CAPSULE_AO, CAPSULE_FIGURES, CAPSULE_FLOATS, CapsuleList, CONTACT_CAPSULES } from "../engine/capsules";
import { KEY_CONTACT, KEY_OPACITY } from "../engine/figure-key";
import type { Mat4, Vec3 } from "../engine/math";
import type { GlWorld } from "./world";

const f = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`);
const CONTACT_BINDING = 4;
const TILES_BINDING = 5;
/** A tile's capsule bits. */
const WORDS = Math.ceil(CONTACT_CAPSULES / 32);
/**
 * The screen's most tile columns and rows: as many rows as keep the ContactTiles block (its header, then a word of
 * figure bits and WORDS of capsule bits a tile) under WebGL2's least 16 KB, however many capsules a frame lists.
 */
const COLUMNS = 24, ROWS = Math.floor((16384 - 16) / (COLUMNS * (1 + WORDS) * 4));
const MASK_VEC4S = Math.ceil((COLUMNS * ROWS * WORDS) / 4);
/** The figures' feet (capsules.ts CapsuleList.feet) follow the capsules in the Contact block; a tile's figure bits come before its capsule bits. */
const FEET_AT = 16 + CONTACT_CAPSULES * 32;
const FIGURE_VEC4S = Math.ceil((COLUMNS * ROWS) / 4);
/** How far above and below a figure's feet (m) the floor takes its contact patch, the patch fading out over it. */
const FEET_RISE = 0.4;
/** The sphere about a figure's feet that holds its contact patch. */
const FEET_BOUND = Math.hypot(KEY_CONTACT[1], FEET_RISE) + 0.1;
/**
 * How far from its segment a capsule darkens anything, over its radius (capsules.ts capsuleReach), with a margin for
 * the shader's float rounding at the cutoff.
 */
const REACH = (CAPSULE_AO.spread / Math.sqrt(CAPSULE_AO.cutoff)) * 1.01;
/** The view depth (m) the bounds are clipped at: nearer than any camera's near plane, so nothing drawn lies before it. */
const EYE_CLIP = 1e-3;

export class GlContact {
  private readonly list = new CapsuleList();
  private readonly buffer: WebGLBuffer;
  private readonly tilesBuffer: WebGLBuffer;
  /** The Contact block's header, whose second word is how many figures' feet follow the capsules. */
  private readonly header = new Uint32Array(this.list.data.buffer, 0, 4);
  /** The ContactTiles block: tile width and height (pixels), columns and rows, each tile's figure bits, then its capsule bits. */
  private readonly tiles = new Uint32Array(4 + FIGURE_VEC4S * 4 + MASK_VEC4S * 4);
  /** A/B switch: off, every tile lists every capsule (each pixel tries the whole list, as before the tiles). */
  tiled = true;
  /** A bounding box's corners in clip space (x, y, w each). */
  private readonly corners = new Float64Array(24);
  /** The tile rectangle `reach` found: first and last column, first and last row. */
  private readonly rect = new Int32Array(4);

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.buffer);
    gl.bufferData(gl.UNIFORM_BUFFER, FEET_AT + this.list.feet.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, CONTACT_BINDING, this.buffer);
    this.tilesBuffer = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.tilesBuffer);
    gl.bufferData(gl.UNIFORM_BUFFER, this.tiles.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, TILES_BINDING, this.tilesBuffer);
  }

  bind(program: WebGLProgram): void {
    const gl = this.gl, block = gl.getUniformBlockIndex(program, "Contact");
    if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, block, CONTACT_BINDING);
    const tiles = gl.getUniformBlockIndex(program, "ContactTiles");
    if (tiles !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, tiles, TILES_BINDING);
  }

  /**
   * The tiles (`width` × `height` target, drawn through `viewProj`) the sphere about (x, y, z) of radius `bound` may
   * reach, into `rect`: false when none, culled when every corner of its box is past one side of the view, else
   * bounded by its corners before the eye's plane and its edges' crossings of it.
   */
  private reach(viewProj: Mat4, x: number, y: number, z: number, bound: number, width: number, height: number, tileWidth: number, tileHeight: number, columns: number, rows: number): boolean {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    if (this.tiled) {
      const k = this.corners, m = viewProj;
      let left = 0, right = 0, below = 0, above = 0, behind = 0;
      for (let corner = 0; corner < 8; corner++) {
        const px = x + (corner & 1 ? bound : -bound), py = y + (corner & 2 ? bound : -bound), pz = z + (corner & 4 ? bound : -bound);
        const cx = m[0]! * px + m[4]! * py + m[8]! * pz + m[12]!, cy = m[1]! * px + m[5]! * py + m[9]! * pz + m[13]!;
        const w = m[3]! * px + m[7]! * py + m[11]! * pz + m[15]!;
        k[corner * 3] = cx; k[corner * 3 + 1] = cy; k[corner * 3 + 2] = w;
        if (cx < -w) left++;
        if (cx > w) right++;
        if (cy < -w) below++;
        if (cy > w) above++;
        if (w < EYE_CLIP) behind++;
        else { x0 = Math.min(x0, cx / w); x1 = Math.max(x1, cx / w); y0 = Math.min(y0, cy / w); y1 = Math.max(y1, cy / w); }
      }
      if (left === 8 || right === 8 || below === 8 || above === 8 || behind === 8) return false;
      // The box's twelve edges (corners one bit apart) where they cross the clip plane.
      if (behind) for (let a = 0; a < 8; a++) for (let axis = 1; axis < 8; axis <<= 1) {
        const b = a | axis;
        if (b === a || (k[a * 3 + 2]! < EYE_CLIP) === (k[b * 3 + 2]! < EYE_CLIP)) continue;
        const t = (EYE_CLIP - k[a * 3 + 2]!) / (k[b * 3 + 2]! - k[a * 3 + 2]!);
        const cx = (k[a * 3]! + (k[b * 3]! - k[a * 3]!) * t) / EYE_CLIP, cy = (k[a * 3 + 1]! + (k[b * 3 + 1]! - k[a * 3 + 1]!) * t) / EYE_CLIP;
        x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cy); y1 = Math.max(y1, cy);
      }
      // To pixels, one more each side for rounding.
      x0 = (x0 * 0.5 + 0.5) * width - 1; x1 = (x1 * 0.5 + 0.5) * width + 1;
      y0 = (y0 * 0.5 + 0.5) * height - 1; y1 = (y1 * 0.5 + 0.5) * height + 1;
      if (x1 < 0 || y1 < 0 || x0 > width || y0 > height) return false;
    } else { x0 = 0; x1 = width; y0 = 0; y1 = height; }
    const r = this.rect;
    r[0] = Math.max(0, Math.floor(x0 / tileWidth)); r[1] = Math.min(columns - 1, Math.floor(x1 / tileWidth));
    r[2] = Math.max(0, Math.floor(y0 / tileHeight)); r[3] = Math.min(rows - 1, Math.floor(y1 / tileHeight));
    return true;
  }

  /**
   * This frame's capsules, and the tiles of the `width` × `height` target `viewProj` draws into that each reaches.
   * `figures`: the scene grounds its figures (lighting.ts `figureDimming`), so their feet are listed beside the capsules.
   */
  update(world: GlWorld, eye: Readonly<Vec3>, enabled: boolean, figures: boolean, viewProj: Mat4, width: number, height: number): void {
    const count = this.list.collect(enabled ? world.occluders : [], enabled ? world.instances : [], eye);
    const standing = count && figures ? this.list.feetCount : 0;
    this.header[1] = standing;
    const gl = this.gl;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.buffer);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, this.list.data, 0, 4 + count * CAPSULE_FLOATS);
    if (!count) return;
    if (standing) gl.bufferSubData(gl.UNIFORM_BUFFER, FEET_AT, this.list.feet, 0, standing * 4);
    const tiles = this.tiles, tileWidth = Math.ceil(width / COLUMNS), tileHeight = Math.ceil(height / ROWS);
    const columns = Math.ceil(width / tileWidth), rows = Math.ceil(height / tileHeight), used = 4 + FIGURE_VEC4S * 4 + columns * rows * WORDS;
    tiles[0] = tileWidth; tiles[1] = tileHeight; tiles[2] = columns; tiles[3] = rows;
    tiles.fill(0, 4, used);
    const data = this.list.data, rect = this.rect, masks = 4 + FIGURE_VEC4S * 4;
    for (let i = 0; i < count; i++) {
      const o = 4 + i * CAPSULE_FLOATS;
      const ax = data[o]!, ay = data[o + 1]!, az = data[o + 2]!, bx = data[o + 4]!, by = data[o + 5]!, bz = data[o + 6]!;
      const bound = Math.hypot(bx - ax, by - ay, bz - az) * 0.5 + data[o + 3]! * REACH;
      if (!this.reach(viewProj, (ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5, bound, width, height, tileWidth, tileHeight, columns, rows)) continue;
      const word = i >> 5, bit = 1 << (i & 31);
      for (let row = rect[2]!; row <= rect[3]!; row++) for (let column = rect[0]!; column <= rect[1]!; column++) tiles[masks + (row * columns + column) * WORDS + word]! |= bit;
    }
    // A figure's feet reach the tiles its contact patch may.
    for (let i = 0; i < standing; i++) {
      const feet = this.list.feet;
      if (!this.reach(viewProj, feet[4 * i]!, feet[4 * i + 1]!, feet[4 * i + 2]!, FEET_BOUND, width, height, tileWidth, tileHeight, columns, rows)) continue;
      const bit = 1 << i;
      for (let row = rect[2]!; row <= rect[3]!; row++) for (let column = rect[0]!; column <= rect[1]!; column++) tiles[4 + row * columns + column]! |= bit;
    }
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.tilesBuffer);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, tiles, 0, used);
  }
}

/**
 * Same capsule integral as WebGPU, in world space; no screen horizons over already baked static geometry. A pixel
 * tries its tile's capsules (GlContact.update), in the list's order, so the product is the whole list's.
 */
export const CONTACT_GLSL = /* glsl */ `
struct ContactCapsule { vec4 a; vec4 b; };
layout(std140) uniform Contact {
  uvec4 contactHeader; // the capsules' count, the figures' count
  ContactCapsule contactList[${CONTACT_CAPSULES}];
  vec4 contactFeet[${CAPSULE_FIGURES}]; // where a figure stands, and its weight
};
layout(std140) uniform ContactTiles {
  uvec4 contactTiling; // a tile's width and height (pixels), the columns and rows
  uvec4 contactFigures[${FIGURE_VEC4S}]; // a word a tile, a bit a figure
  uvec4 contactMasks[${MASK_VEC4S}]; // ${WORDS} words a tile, a bit a capsule
};
float contactVisibility(vec3 p, vec3 n) {
  float visibility = 1.0;
  uint count = contactHeader.x;
  if (count == 0u) return visibility;
  uvec2 tile = min(uvec2(gl_FragCoord.xy) / contactTiling.xy, contactTiling.zw - 1u);
  uint at = (tile.y * contactTiling.z + tile.x) * ${WORDS}u;
  for (uint word = 0u; word * 32u < count; word++) {
    uint bits = contactMasks[int((at + word) >> 2u)][int((at + word) & 3u)];
    for (uint i = word * 32u; bits != 0u; i++, bits >>= 1u) {
      if ((bits & 1u) == 0u) continue;
      ContactCapsule c = contactList[i];
      vec3 ab = c.b.xyz - c.a.xyz;
      float t = clamp(dot(p - c.a.xyz, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0);
      vec3 d = c.a.xyz + ab * t - p;
      float l2 = max(dot(d, d), 1e-8);
      float r = c.a.w * ${CAPSULE_AO.spread};
      float size = min(r * r / l2, 1.0);
      if (size <= ${CAPSULE_AO.cutoff}) continue;
      float sine = sqrt(size);
      float above = clamp((dot(n, d) * inversesqrt(l2) + sine) / (1.0 + sine), 0.0, 1.0);
      visibility *= 1.0 - c.b.w * ${CAPSULE_AO.strength} * above * (size - ${CAPSULE_AO.cutoff}) / (1.0 - ${CAPSULE_AO.cutoff});
    }
  }
  return visibility;
}
/**
 * The share of the light the figures' feet leave at p (surface normal n): the floor level with a figure's feet, within
 * KEY_CONTACT of them, takes a patch at KEY_OPACITY whatever way the sun lies: this tier's stand-in for the shadow a
 * figure casts on WebGPU, never darker than that shadow's fill.
 */
float figureContact(vec3 p, vec3 n) {
  if (contactHeader.y == 0u) return 1.0;
  uvec2 tile = min(uvec2(gl_FragCoord.xy) / contactTiling.xy, contactTiling.zw - 1u);
  uint at = tile.y * contactTiling.z + tile.x;
  uint bits = contactFigures[int(at >> 2u)][int(at & 3u)];
  float share = 1.0, floorFacing = clamp(n.y * 2.0 - 1.0, 0.0, 1.0);
  for (uint i = 0u; bits != 0u; i++, bits >>= 1u) {
    if ((bits & 1u) == 0u) continue;
    vec4 feet = contactFeet[i];
    float contact = (1.0 - smoothstep(${f(KEY_CONTACT[0])}, ${f(KEY_CONTACT[1])}, distance(p.xz, feet.xz)))
      * (1.0 - smoothstep(0.1, ${f(FEET_RISE)}, abs(p.y - feet.y)));
    share *= 1.0 - feet.w * ${f(KEY_OPACITY)} * contact * floorFacing;
  }
  return share;
}
`;
