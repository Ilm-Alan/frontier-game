// The sun a place is lit by, read from the station's light field on the CPU: the compatibility renderer has no field
// texture, so each draw carries the sun of the look where it stands (WebGPU's `surfaceLook` at its middle:
// light-field.ts, the same bilinear cells, the same volume, the outside look past it).
import { LIGHT_FIELD_FLOATS, type LightField } from "../engine/light-field";
import type { Vec3 } from "../engine/math";

/** The sun's colour (RGB, into `out`) a surface standing at (x, y, z) is lit under: its cells' look inside the rooms' volume, the outside look past it. */
export function fieldSun(field: LightField, x: number, y: number, z: number, out: Vec3): Vec3 {
  const { width, height, data, cell } = field, scale = 1 / cell;
  const gx = Math.min(Math.max((x - field.origin[0]) * scale - 0.5, 0), width - 1);
  const gz = Math.min(Math.max((z - field.origin[1]) * scale - 0.5, 0), height - 1);
  const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j;
  let r = 0, g = 0, b = 0, outside = 0;
  for (let k = 0; k < 4; k++) {
    const east = (k & 1) !== 0, south = k >= 2;
    const at = (Math.min(south ? j + 1 : j, height - 1) * width + Math.min(east ? i + 1 : i, width - 1)) * LIGHT_FIELD_FLOATS;
    const weight = (east ? fx : 1 - fx) * (south ? fz : 1 - fz);
    const bottom = data[at + 7]!, top = data[at + 11]!;
    // The cell's volume: from its bottom to its top, eased out over a cell's width past either.
    const past = bottom > top ? 1 : Math.min(Math.max(Math.max(bottom - y, y - top) * scale + 0.5, 0), 1);
    const own = weight * (1 - past);
    r += data[at]! * own; g += data[at + 1]! * own; b += data[at + 2]! * own;
    outside += weight * past;
  }
  const [sr, sg, sb] = field.outside.sunColor;
  out[0] = r + sr * outside; out[1] = g + sg * outside; out[2] = b + sb * outside;
  return out;
}
