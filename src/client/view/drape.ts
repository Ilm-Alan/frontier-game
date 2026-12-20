// A level quad laid over open ground: the drawn ground's own triangles under it (src/shared/terrain-drawn.ts), so paint
// on it (a telegraph, the selection ring) lies on a slope rather than cutting into it or floating off it.
import type { Vec3 } from "../../engine/math";
import type { GroundWorld } from "../../shared/ground";
import { terrainHeight, type Terrain } from "../../shared/terrain";
import { drawnFine, fineHeight, SCARP } from "../../shared/terrain-drawn";

/** A level texture sprite (forward.ts Sprite) that `layOnGround` lays: its flat quad, and the triangles it drapes on. */
export interface Drapable {
  center: Vec3;
  right: Vec3;
  up: Vec3;
  shape: "texture" | "drape";
  drape: { positions: Float32Array; vertices: number };
}

const LAY = {
  /**
   * How far (m) the paint's origin may stand off open ground for the paint to lie on that ground: whoever stands on a
   * stone's top or a deck keeps the flat paint at their feet.
   */
  onGround: 0.5,
  /** How far over the ground a top may stand and still take the paint (a pond's glass is 4 cm over it). */
  stepUp: 0.3,
} as const;
const probe: Vec3 = [0, 0, 0];

/**
 * Lays `sprite`, a level quad standing `lift` over the floor at `origin`, as a "drape" over the open ground there,
 * and onto any low top standing within a step over that ground. Anywhere else (a deck, a stone's top, no open ground)
 * it stays the flat "texture" quad it was placed as.
 */
export function layOnGround(sprite: Drapable, world: GroundWorld | null, origin: Readonly<Vec3>, lift: number): void {
  const terrain = world?.terrain;
  sprite.shape = "texture";
  if (!terrain || !world.open(origin as Vec3) || Math.abs(origin[1] - terrainHeight(terrain, origin[0], origin[2])) > LAY.onGround) return;
  const { drape } = sprite;
  drape.vertices = drapeQuad(terrain, sprite.center, sprite.right, sprite.up, lift, drape.positions);
  if (drape.vertices * 3 > drape.positions.length) {
    drape.positions = new Float32Array(drape.vertices * 3);
    drapeQuad(terrain, sprite.center, sprite.right, sprite.up, lift, drape.positions);
  }
  // Drawn on the grid alone, paint reaching from the shore onto a pond's glass lay under the glass, out of sight. A
  // top over the walked ground takes it; the open ground keeps its drawn height, which may lie under the walked.
  const corners = drape.positions;
  for (let i = 0; i < drape.vertices; i++) {
    probe[0] = corners[i * 3]!; probe[1] = corners[i * 3 + 1]! + LAY.stepUp; probe[2] = corners[i * 3 + 2]!;
    const floor = world.groundHeight(probe, Math.max(probe[1], terrainHeight(terrain, probe[0], probe[2]) + LAY.stepUp));
    if (floor > terrainHeight(terrain, probe[0], probe[2]) + 1e-4) corners[i * 3 + 1] = Math.max(corners[i * 3 + 1]!, floor + lift);
  }
  sprite.shape = "drape";
}

/**
 * The triangles of every grid square the level quad `center` ± `right` ± `up` reaches (`right` and `up` level and at
 * right angles), as the ground is drawn: the square's two halves cut along the ground's own diagonal (terrain.ts), or
 * near a face its fine squares, so they meet the drawn ground exactly, each corner `lift` metres over it. Writes x, y,
 * z for each corner into `out` from its start, as far as it holds. Returns how many corners the quad takes, written
 * or not: more than `out` holds, and the caller grows it and lays it again.
 */
export function drapeQuad(terrain: Terrain, center: Readonly<Vec3>, right: Readonly<Vec3>, up: Readonly<Vec3>, lift: number, out: Float32Array): number {
  const { x0, z0, cell, width, depth, heights } = terrain;
  const reachX = Math.abs(right[0]) + Math.abs(up[0]), reachZ = Math.abs(right[2]) + Math.abs(up[2]);
  const c0 = Math.max(0, Math.floor((center[0] - reachX - x0) / cell)), c1 = Math.min(width - 2, Math.floor((center[0] + reachX - x0) / cell));
  const r0 = Math.max(0, Math.floor((center[2] - reachZ - z0) / cell)), r1 = Math.min(depth - 2, Math.floor((center[2] + reachZ - z0) / cell));
  const rr = right[0] * right[0] + right[2] * right[2], uu = up[0] * up[0] + up[2] * up[2];
  let corners = 0;
  /** A square `size` metres a side at (`west`, `north`), its corners' heights given, as its two halves. */
  const square = (west: number, north: number, size: number, nw: number, ne: number, sw: number, se: number) => {
    if ((corners + 6) * 3 <= out.length) {
      const east = west + size, south = north + size;
      let o = corners * 3;
      // North-east half (north-west, north-east, south-east), then south-west half (north-west, south-east, south-west).
      out[o++] = west; out[o++] = nw + lift; out[o++] = north;
      out[o++] = east; out[o++] = ne + lift; out[o++] = north;
      out[o++] = east; out[o++] = se + lift; out[o++] = south;
      out[o++] = west; out[o++] = nw + lift; out[o++] = north;
      out[o++] = east; out[o++] = se + lift; out[o++] = south;
      out[o++] = west; out[o++] = sw + lift; out[o++] = south;
    }
    corners += 6;
  };
  for (let row = r0; row <= r1; row++) {
    for (let column = c0; column <= c1; column++) {
      // A square the quad's box reaches but the quad itself misses (it lies past one of the quad's sides) is skipped.
      let rightLow = Infinity, rightHigh = -Infinity, upLow = Infinity, upHigh = -Infinity;
      for (let k = 0; k < 4; k++) {
        const dx = x0 + (column + (k & 1)) * cell - center[0], dz = z0 + (row + (k >> 1)) * cell - center[2];
        const a = (dx * right[0] + dz * right[2]) / rr, b = (dx * up[0] + dz * up[2]) / uu;
        rightLow = Math.min(rightLow, a); rightHigh = Math.max(rightHigh, a);
        upLow = Math.min(upLow, b); upHigh = Math.max(upHigh, b);
      }
      if (rightLow > 1 || rightHigh < -1 || upLow > 1 || upHigh < -1) continue;
      const west = x0 + column * cell, north = z0 + row * cell;
      if (!drawnFine(terrain, column, row)) {
        const at = row * width + column;
        square(west, north, cell, heights[at]!, heights[at + 1]!, heights[at + width]!, heights[at + width + 1]!);
        continue;
      }
      const split = SCARP.split, size = cell / split;
      for (let j = 0; j < split; j++) for (let i = 0; i < split; i++) {
        const fc = column * split + i, fr = row * split + j;
        square(west + i * size, north + j * size, size,
          fineHeight(terrain, fc, fr), fineHeight(terrain, fc + 1, fr), fineHeight(terrain, fc, fr + 1), fineHeight(terrain, fc + 1, fr + 1));
      }
    }
  }
  return corners;
}
