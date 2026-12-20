// The light field: the look each surface is lit under, as a property of where it
// stands, not of where the player or the camera is. A grid over the floor plane holds per cell the light a look sets on
// a surface (the sun's colour at the room's key, the sky's share of the shade, the cool fill, the accent trims'
// colour) and how high the rooms over it stand; the client fills it from its rooms, easing one room's look into the
// next across each doorway and along each link, so no surface's light ever steps. Past the rooms (the station's
// exterior through its windows, what lies behind a cabin's) a surface takes the field's outside look, open space's,
// eased in over a cell's width. Every pass that shades a surface reads it at the surface (`surfaceLook`, pushed a
// little off the surface along its normal, so a wall reads the room it faces); without a field (in space, the stills)
// a surface takes the frame's look from the light uniform.
import type { Look } from "./lighting";
import { wgsl } from "./shader";

/** Floats a cell: the sun's colour and the sky's share, the fill and the volume's bottom, the accent and its top. */
export const LIGHT_FIELD_FLOATS = 12;

/**
 * A look per cell of a grid over the floor plane (x, z), cells `cell` metres a side from `origin`, row by row along x,
 * each with the rooms' volume over it (`packVolume`); `outside` the look past the volume.
 */
export interface LightField {
  origin: [x: number, z: number]; cell: number; width: number; height: number; data: Float32Array; outside: Look;
  /**
   * The rooms' air: a box a hazy room (at most AIR_BOXES), each with its own even air. A ray takes each box's over the
   * length it runs inside it (`airBetween`): no texture and no march, so a room's haze costs a pixel a few slab tests.
   * Absent where no room has any.
   */
  air?: { boxes: readonly AirBox[] };
}

/** A room's air: the box (m) it fills, its scattering albedo (linear rgb) and its density a metre. */
export interface AirBox {
  min: readonly [number, number, number]; max: readonly [number, number, number]; albedo: readonly [number, number, number]; density: number;
}
/** The most rooms with air a field holds; tests/client/light-field-air.test.ts holds every zone to it. */
export const AIR_BOXES = 4;
/** Floats a box in the light uniform, three vec4s: its least corner and its density, its greatest corner, its albedo. */
export const AIR_BOX_FLOATS = 12;

/** Writes the part of `look` a surface is lit under into `out` at `offset` (LIGHT_FIELD_FLOATS floats, no volume). */
export function packSurfaceLook(look: Look, out: Float32Array, offset: number): void {
  // Layer 1's rgb was the constant fill, now unused (its w, a cell's volume bottom, is written with the cell: LightFieldMap).
  out.set([...look.sunColor, look.skyFill, 0, 0, 0, 0, ...look.accent, 0], offset);
}

/**
 * Writes the rooms' volume over a cell (the lowest and highest y their decks, walls and roofs reach) into its look at
 * `offset`; none where `bottom` passes `top`.
 */
export function packVolume(bottom: number, top: number, out: Float32Array, offset: number): void {
  out[offset + 7] = bottom > top ? 1 : bottom;
  out[offset + 11] = bottom > top ? 0 : top;
}

/**
 * A surface's look: `surfaceLook(P, N)`, the field's at P moved LOOK_REACH along N's horizontal part, bilinear between
 * cells; each cell's own look within its volume, eased into the outside look over a cell's width past its top or
 * bottom (`outside`: how much of it, 0 in the rooms, 1 past them). The frame's (the light uniform) without a field.
 * Reads the consumer's `light` and `lightField` (`texture_2d_array<f32>`, LightFieldMap's view).
 */
export const lightFieldModule = wgsl("light field", /* wgsl */ `
struct SurfaceLook { sun: vec3f, skyFill: f32, accent: vec3f, outside: f32 }
/** Metres off the surface the field is read: a wall reads the room it faces, never the one behind it. */
const LOOK_REACH = 0.3;

fn surfaceLook(P: vec3f, N: vec3f) -> SurfaceLook {
  if (light.field.w <= 0.0) {
    return SurfaceLook(light.sunColor.rgb, light.accent.w, light.accent.rgb, 0.0);
  }
  // The texture's last row holds the outside look (LightFieldMap).
  let cells = vec2i(textureDimensions(lightField)) - vec2i(0, 1);
  let g = clamp((P.xz + N.xz * LOOK_REACH - light.field.xy) * light.field.z - 0.5, vec2f(0.0), vec2f(cells - 1));
  let i = vec2i(floor(g));
  let j = min(i + 1, cells - 1);
  let f = g - floor(g);
  var a = vec4f(0.0);
  var c = vec4f(0.0);
  var outside = 0.0;
  for (var k = 0; k < 4; k++) {
    let east = (k & 1) != 0;
    let south = k >= 2;
    let cell = vec2i(select(i.x, j.x, east), select(i.y, j.y, south));
    let weight = select(1.0 - f.x, f.x, east) * select(1.0 - f.y, f.y, south);
    let sun = textureLoad(lightField, cell, 0, 0);
    let fill = textureLoad(lightField, cell, 1, 0);
    let accent = textureLoad(lightField, cell, 2, 0);
    // The cell's volume: from its bottom (fill.w) to its top (accent.w); none where the bottom passes the top.
    let past = select(clamp(max(fill.w - P.y, P.y - accent.w) * light.field.z + 0.5, 0.0, 1.0), 1.0, fill.w > accent.w);
    let own = weight * (1.0 - past);
    a += sun * own;
    // (the fill's channels, layer 1's rgb, are unused)
    c += accent * own;
    outside += weight * past;
  }
  // The outside look's sky share is held per unit of its bodies' sun (LightFieldMap). The sky map shows the bodies at
  // open space's radiance for the frame's exposure (look.ts lightingOf's bodyKey, the same in every room), so dividing by
  // the frame's body sun lights what stands outside by Earth as open space shows it, wherever the camera stands.
  let bodies = dot(light.sunColor.rgb * light.sunColor.w, vec3f(0.2126, 0.7152, 0.0722));
  let away = vec2i(0, cells.y);
  let awaySun = textureLoad(lightField, away, 0, 0);
  a += vec4f(awaySun.rgb * outside, awaySun.w / max(bodies, 1e-4) * outside);
  c += textureLoad(lightField, away, 2, 0) * outside;
  return SurfaceLook(a.rgb, a.w, c.rgb, outside);
}

/**
 * The air along the ray from \`start\` to \`end\`: the albedo (rgb) of what it passes through, weighted by its density, and
 * its optical depth (w, the density's integral along it). Each room's air is even through its box, so its share is its
 * density times the length of the ray inside the box: exact, and the same from frame to frame.
 */
fn airBetween(start: vec3f, end: vec3f) -> vec4f {
  let ray = end - start;
  let slope = select(ray, vec3f(1e-6), abs(ray) < vec3f(1e-6));
  let reach = length(ray);
  var albedo = vec3f(0.0);
  var depth = 0.0;
  for (var b = 0u; b < u32(light.air.x); b++) {
    let least = light.airBoxes[3u * b];
    let a = (least.xyz - start) / slope;
    let c = (light.airBoxes[3u * b + 1u].xyz - start) / slope;
    let enter = max(max(max(min(a.x, c.x), min(a.y, c.y)), min(a.z, c.z)), 0.0);
    let leave = min(min(min(max(a.x, c.x), max(a.y, c.y)), max(a.z, c.z)), 1.0);
    let through = max(leave - enter, 0.0) * reach * least.w;
    albedo += light.airBoxes[3u * b + 2u].rgb * through;
    depth += through;
  }
  return vec4f(albedo / max(depth, 1e-9), depth);
}
`);

/**
 * The field on the GPU: three layers of the grid (rgba32float: the sun, the fill and the accent), each a row longer
 * than it for the outside look in its first texel, the light uniform's `field` vector for it, and its air's boxes.
 */
export class LightFieldMap {
  private texture: GPUTexture;
  view: GPUTextureView;
  /** The light uniform's `field`: origin x, z, cells a metre, 1 with a field (0: the frame's look everywhere). */
  params: [number, number, number, number] = [0, 0, 0, 0];
  /** The light uniform's air: how many rooms hold any (0: clear), and each one's box (AIR_BOX_FLOATS; packLight). */
  readonly air = { count: 0, boxes: new Float32Array(AIR_BOXES * AIR_BOX_FLOATS) };

  constructor(private readonly device: GPUDevice) {
    this.texture = this.make(1, 1);
    this.view = this.texture.createView({ dimension: "2d-array" });
  }

  private make(width: number, height: number): GPUTexture {
    return this.device.createTexture({
      label: "light field", size: [width, height, 3], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
  }

  /** Takes a field (null: none); returns whether the view changed (its readers bind it again). */
  set(field: LightField | null): boolean {
    this.air.count = 0;
    this.air.boxes.fill(0);
    if (!field) {
      this.params = [0, 0, 0, 0];
      return false;
    }
    if (field.air) {
      field.air.boxes.forEach(({ min, max, albedo, density }, i) => this.air.boxes.set([...min, density, ...max, 0, ...albedo, 0], i * AIR_BOX_FLOATS));
      this.air.count = field.air.boxes.length;
    }
    const { width, height, data } = field;
    if (data.length !== width * height * LIGHT_FIELD_FLOATS) throw new Error(`light field: ${data.length} floats for ${width} × ${height} cells`);
    const rows = height + 1;
    const changed = this.texture.width !== width || this.texture.height !== rows;
    if (changed) {
      this.texture.destroy();
      this.texture = this.make(width, rows);
      this.view = this.texture.createView({ dimension: "2d-array" });
    }
    // The outside look's sky share per unit of its bodies' sun (`surfaceLook` divides by the frame's), and the share
    // itself in the fill layer's spare float (gi.ts `giSkyScale` takes it back out).
    const outside = new Float32Array(LIGHT_FIELD_FLOATS);
    packSurfaceLook(field.outside, outside, 0);
    const [r, g, b] = field.outside.sunColor;
    outside[3] = outside[3]! * (0.2126 * r + 0.7152 * g + 0.0722 * b) * (field.outside.bodyLight ?? 1);
    outside[4] = field.outside.skyFill;
    const layer = new Float32Array(width * rows * 4);
    for (let k = 0; k < 3; k++) {
      for (let c = 0; c < width * height; c++) layer.set(data.subarray(c * LIGHT_FIELD_FLOATS + k * 4, c * LIGHT_FIELD_FLOATS + k * 4 + 4), c * 4);
      layer.set(outside.subarray(k * 4, k * 4 + 4), width * height * 4);
      this.device.queue.writeTexture({ texture: this.texture, origin: [0, 0, k] }, layer, { bytesPerRow: width * 16, rowsPerImage: rows }, [width, rows, 1]);
    }
    this.params = [field.origin[0], field.origin[1], 1 / field.cell, 1];
    return changed;
  }
}
