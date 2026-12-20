// Resident fixed-sun fields follow the floating origin, never the camera or a live shadow fit.
import { mat4, type Vec3 } from "./math";
import type { StandingBake } from "./standing-bake";

/** One mat4, atlas rectangle, and (world texel, world depth range, enabled, structure count). Index zero is the header. */
export const STANDING_FRAME_FLOATS = 24;
/**
 * The renderer's lookups repeat their tent at whole-texel steps along a grazing receiver's level line, the reach
 * growing as 2(1/|N·L| − 1) texels up to this, so an edge's texel steps, drawn 1/|N·L| longer on that receiver, average out.
 */
export const STANDING_LEVEL_REACH = 4;
/** The whole-texel tent steps either side of the point that STANDING_LEVEL_REACH can weigh. */
export const STANDING_LEVEL_TAPS = Math.ceil(STANDING_LEVEL_REACH / 2 - 0.5);
export class StandingBakeFrames {
  readonly data: Float32Array;
  readonly records: readonly Float32Array[];
  private readonly local = mat4.create();
  private readonly clip = mat4.create();
  private readonly zero: Vec3 = [0, 0, 0];
  private readonly unit: Vec3 = [1, 1, 1];

  constructor(readonly bake: StandingBake) {
    this.data = new Float32Array((bake.json.structures.length + 1) * STANDING_FRAME_FLOATS);
    this.records = Array.from({ length: bake.json.structures.length + 1 }, (_, i) => this.data.subarray(i * STANDING_FRAME_FLOATS, (i + 1) * STANDING_FRAME_FLOATS));
    this.data[22] = 1;
    this.data[23] = bake.json.structures.length;
    bake.json.structures.forEach((structure, i) => {
      const record = this.records[i + 1]!;
      record.set(structure.rect, 16);
      record[20] = structure.texel * structure.scale;
      record[21] = structure.depthRange * structure.scale;
    });
  }

  rebase(origin: Readonly<Vec3>): void {
    const local = this.local;
    this.bake.json.structures.forEach((structure, i) => {
      mat4.compose(local, this.zero, structure.rotation, this.unit);
      // Inverse placement: transpose rotation and divide by scale. Subtract the authoritative positions in float64.
      const a = local[1]!, b = local[2]!, c = local[6]!;
      local[1] = local[4]!; local[2] = local[8]!; local[6] = local[9]!;
      local[4] = a; local[8] = b; local[9] = c;
      const scale = structure.scale;
      for (let column = 0; column < 3; column++) for (let row = 0; row < 3; row++) local[column * 4 + row] = local[column * 4 + row]! / scale;
      const x = origin[0] - structure.position[0], y = origin[1] - structure.position[1], z = origin[2] - structure.position[2];
      local[12] = local[0]! * x + local[4]! * y + local[8]! * z;
      local[13] = local[1]! * x + local[5]! * y + local[9]! * z;
      local[14] = local[2]! * x + local[6]! * y + local[10]! * z;
      this.clip.set(structure.matrix);
      mat4.multiply(this.clip, this.clip, local);
      const record = this.records[i + 1]!;
      for (let k = 0; k < 16; k++) record[k] = this.clip[k]!;
    });
  }
}
