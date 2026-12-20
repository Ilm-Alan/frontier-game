// Open ground's walks (src/shared/navigation.ts `GroundWalks`), each zone's `terrain-<kebab id>-walks.bin`: what a body
// walks on to from every half-metre cell of the grid, found here so no search in play works a cell out. Only the
// authority reads them (src/server/assets.ts). Gzipped: a crater's sixteen million cells are nearly all alike.
import { gzipSync } from "node:zlib";
import { BoxIndex } from "../../src/shared/collision";
import { createNavigation, writeGroundWalks } from "../../src/shared/navigation";
import { groundSolids, readTerrain } from "../../src/shared/terrain";

/** The walks over the grid whose file is `terrain`, as their own file, gzipped: open ground is its grid and the solids on it. */
export function bakeWalks(terrain: Uint8Array): Uint8Array<ArrayBuffer> {
  const grid = readTerrain(terrain), boxes = groundSolids(grid), index = new BoxIndex(boxes, 2);
  return new Uint8Array(gzipSync(writeGroundWalks(createNavigation(() => index, grid).groundWalks(boxes))));
}
