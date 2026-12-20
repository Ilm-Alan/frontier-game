// The farm's lava tube: the stretch of Tycho's trench south of the farm's ford whose roof never fell, and the bores
// that run off it under the floor. The trench is the tube's collapsed length; here the ground runs on over it, and a
// captain walks in under it from the ford along the trench's bed, or drops in through the skylight.
//
// The brief. A lava tube is a tunnel a river of lava left: a level bed between steep walls under a roof of the same
// rock a metre or two thick, the crater's dust lying on top of it as on any ground. Where the roof broke the tube is a
// trench; where it held, the only signs above are the collapse pits and the mouth at the break. The families kept
// their herd down here out of the sun, strung work lamps along the run, and kerbed the first pit and lined its shaft
// as their skylight. Since the machines turned, the stray scrappers have moved in: they nest in the east bore and its round
// den, where a second pit lets a shaft of sun in, and heap their nests with what they strip off the farm: cable, sacks,
// the loop's lamps and the herd's collars, with cable strung from them across the bores like webs. A low squeeze leads
// west to the farmhands' old store. Side bores, each bending off the run, the loop or the pen into a small dead-end
// chamber, hold a nest of their own, so a scrapper in one is out of sight of the next. The run ends in the shearing
// pen, Threshing Jack's, choked behind by the fall where the roof came down.
// Real sizes: beds 4 to 6 m across, 5 m under a roof 1.4 m thick; the den 16 m across, the pen 14 m.
//
// It is built of what open ground already has: the height grid, carved here (`carveTube`) into the run's, the bores'
// and the chambers' beds and walls, and a roof drawn over them. The roof is one sheet of the ground's own: its top is
// the floor the carving took away, painted as the floor is and meeting it at the same points, and its underside is the
// walls' own rock, run into them, so the walls and the roof are sealed wherever they meet. Bodies stand on its top and
// walk under it by its solids. A room set into the ground would have been a second kind of place with its own baked
// light, which open ground cannot yet hold.
//
// The roof was once a plank of hulls from lip to lip every two metres, on the trench's own walls: its slabs met the
// walls only along the lips, so wherever a wall leant back from its lip a crack of void showed between them, and the
// rock fall at the far end, nine boulders stacked under the roof's open end, let the sky through between them.
import { withManifoldScope } from "../core/manifold";
import type { AssetDocument, MeshData, Part } from "../core/mesh";
import { facetedBlob } from "../core/shapes";
import { rng } from "../core/random";
import type { AssetId, Vec3 } from "../core/types";
import { band, box, cylinder, lathe, ring, rod, roundedBox, sphere } from "../machines/kit/geometry";
import { crate, drums, hungLamp, skylight } from "../settlement/kit";
import { COOP, Yard } from "../settlement/yard";
import { SOLID, terrainHeight, type Terrain } from "../../src/shared/terrain";
import { FACE_ROCK, type GroundTone } from "./pack";
import { carve, concatMeshes, pitRadius, pushSlab, roofOf as roofOver, roofParts, roofSolids as roofSlabs, type Grid, type Knot, type Pit, type Roof, type Underground } from "./underground";

/**
 * The tube's plan, each bore a line of knots (one knot alone is a round chamber, its half width its radius). The run
 * follows the trench's own bed; the east bore leaves it, rounds through the den and comes back into it; the squeeze
 * runs west to the store, a dead end; and the side bores bend off into their chambers.
 */
const BORES: readonly (readonly Knot[])[] = [
  // The run, from the mouth south to the pen.
  [[474.5, 250, -10.05, 2.6], [479, 268, -9.2, 2.8], [478, 287, -8.5, 2.6], [481, 303, -7.9, 2.9], [480, 320, -6.95, 2.6], [477.5, 335, -6.55, 3.2],
    [473, 352, -6.25, 3.8], [467.5, 371, -6.35, 3.3], [464, 389, -6.4, 2.9], [462, 400, -6.5, 3]],
  // The shearing pen.
  [[461, 401, -6.6, 7]],
  // The east bore out to the den, the den, and the bore back to the run.
  [[481, 303, -7.9, 2.8], [490, 306, -7.75, 2.7], [498, 312, -7.6, 2.8], [503, 317, -7.5, 3]],
  [[506, 322, -7.45, 8]],
  [[505, 329, -7.4, 2.8], [499, 342, -7.05, 2.7], [487, 349, -6.6, 2.7], [474, 350, -6.3, 2.7]],
  // The squeeze west, its roof hanging low, and the store at its end. Its bed is three grid rows across: at two, a
  // body walking it caught on the walls' triangles either side.
  [[477, 336, -6.55, 2.8, 0], [470, 339, -5.85, 3.6, 2.3], [464, 340, -5.8, 3.6, 2.3], [460, 341, -5.95, 3.2, 0.5]],
  [[455.5, 342, -6.05, 4.6]],
  // The side bores, each from a knot on its parent out to its chamber: north-east off the run by the skylight, west off
  // the run twice, east off the den, south off the loop's way back, west off the run past the squeeze, east off the pen.
  [[479, 268, -9.2, 2.6], [488, 266, -9.3, 2.5], [496, 262, -9.4, 2.6], [503, 258, -9.45, 2.6]],
  [[503, 258, -9.45, 4.5]],
  [[478, 287, -8.5, 2.4], [470, 285, -8.55, 2.5], [463, 281, -8.6, 2.5], [458, 276, -8.65, 2.5]],
  [[458, 276, -8.65, 3.8]],
  [[479, 298, -8.05, 2.4], [471, 301, -8.1, 2.5], [464, 305, -8.15, 2.5], [457, 311, -8.2, 2.5]],
  [[457, 311, -8.2, 4]],
  [[513, 325, -7.45, 2.6], [519, 329, -7.4, 2.5], [521, 334, -7.35, 2.5], [522, 339, -7.3, 2.5]],
  [[522, 339, -7.3, 3.8]],
  [[499, 342, -7.05, 2.5], [503, 350, -7, 2.5], [505, 359, -6.9, 2.5], [505, 368, -6.85, 2.5]],
  [[505, 368, -6.85, 4]],
  [[467.5, 371, -6.35, 2.4], [460, 372, -6.4, 2.5], [453, 369, -6.4, 2.5], [446, 368, -6.4, 2.5]],
  [[446, 368, -6.4, 4]],
  [[466, 403, -6.55, 2.4], [474, 405, -6.5, 2.5], [480, 402, -6.5, 2.5], [485, 397, -6.5, 2.5]],
  [[485, 397, -6.5, 3.8]],
];

/** Where the mouth is: the roof's north edge, a grid line. */
const MOUTH = 252.5;

/**
 * The fall that chokes the run past the pen: the rubble rising from the pen's bed to the floor's height along a ridge
 * across the trench through `at`, flat for `crest` metres either side of it (a grid square across, so the grid's points
 * hold its height) and falling away `slope` metres a metre beyond, as wide as `wide` either way along the ridge. The
 * trench runs on open south of it. `dir` is the trench's heading there (south-south-west).
 */
const FALL = { at: [457.2, 411.8] as const, dir: [-0.331, 0.944] as const, crest: 1.5, slope: 1.6, wide: 11 } as const;

/**
 * The collapse pits, each a ragged round hole through the roof: the skylight, which the farm kerbed, chained and
 * lined with a poured collar (`kerb`, the kerb's inner radius), and the den's, open to the sky.
 */
export const PITS: readonly Pit[] = [
  { at: [478.8, 268.2], radius: 2.25, ragged: 0.28, kerb: 2.6, key: "skylight" },
  { at: [503.5, 318.5], radius: 1.75, ragged: 0.3, key: "den" },
];
/** The plan's reach on the grid: the window the carving and the roof work in. */
const WINDOW = { x: [425, 540], z: [244, 430] } as const;

/** The tube as ground with a roof over it (build/terrain/underground.ts): roofed south of the mouth and north of the fall's crest. */
const TUBE: Underground = {
  key: "tube", bores: BORES, window: WINDOW, pits: PITS,
  roofed: (x, z) => z >= MOUTH && (x - FALL.at[0]) * FALL.dir[0] + (z - FALL.at[1]) * FALL.dir[1] <= 0,
};
const roofOf = (terrain: Terrain): Roof => roofOver(TUBE, terrain);

/**
 * Carves the tube into the height grid `heights` (before it is rounded to the grid's unit): each bore's bed, level
 * across with a little rise and fall, and its walls up from it to the floor; then the fall heaped across the trench.
 */
export function carveTube(heights: Float32Array, grid: Grid): void {
  const { cell, x0, z0, width } = grid;
  const c0 = Math.ceil((WINDOW.x[0] - x0) / cell), c1 = Math.floor((WINDOW.x[1] - x0) / cell), r0 = Math.ceil((WINDOW.z[0] - z0) / cell), r1 = Math.floor((WINDOW.z[1] - z0) / cell);
  const at = (x: number, z: number): number => heights[Math.round((z - z0) / cell) * width + Math.round((x - x0) / cell)]!;
  const [px, pz] = FALL.at, [dx, dz] = FALL.dir;
  // The fall's crest: the floor's height either side of the trench, past its lips.
  const crest = (at(px + dz * 14, pz - dx * 14) + at(px - dz * 14, pz + dx * 14)) / 2;
  carve(TUBE, heights, grid);
  for (let row = r0; row <= r1; row++) for (let column = c0; column <= c1; column++) {
    const x = x0 + column * cell, z = z0 + row * cell, i = row * width + column;
    const along = (x - px) * dx + (z - pz) * dz, across = Math.abs((x - px) * dz - (z - pz) * dx);
    if (across < FALL.wide) heights[i] = Math.max(heights[i]!, crest - FALL.slope * Math.max(0, Math.abs(along) - FALL.crest) - Math.max(0, across - FALL.wide + 3) * 2);
  }
}

/**
 * The rock lying on the beds: blocks fallen from the roof, each `[x, z, across, tall, along, turn]`, a body's height or
 * more, stood on and walked round; and the fall's boulders heaped at the pen's back against the rubble.
 */
const BLOCKS: readonly (readonly [number, number, number, number, number, number])[] = [
  [476.2, 292, 1.8, 1.6, 2.6, 0.4], [482.6, 326, 1.5, 1.3, 2, -0.3], [502.3, 339.9, 1.4, 1.2, 1.8, 1.1],
  [466.6, 381, 1.2, 1, 1.5, -0.6], [511.5, 316, 1.6, 1.5, 2.2, 0.9],
];

/** The tube's rock that is not the roof: the fallen blocks and the fall's boulders, as meshes painted as the walls are. */
function rockParts(roof: Roof, ground: (x: number, z: number) => number, tone: GroundTone): MeshData[] {
  const meshes: MeshData[] = [];
  const painted = (mesh: MeshData): MeshData => {
    const paints = new Uint32Array(mesh.positions.length / 3), byte = (gain: number) => Math.max(0, Math.min(255, Math.round(gain * 128)));
    for (let v = 0; v < paints.length; v++) {
      const [r, g, b] = tone(mesh.positions[v * 3]!, mesh.positions[v * 3 + 2]!);
      paints[v] = (byte(r) | byte(g) << 8 | byte(b) << 16 | 255 << 24) >>> 0;
    }
    return { ...mesh, uvs: undefined, paints };
  };
  for (const [k, [x, z, across, tall, along, turn]] of BLOCKS.entries()) {
    const bed = ground(x, z), blob = facetedBlob([0, 0, 0], [across / 2, tall / 2, along / 2], 1, `tube-block:${k}`);
    const c = Math.cos(turn), s = Math.sin(turn), p = blob.positions, q = blob.normals;
    for (let v = 0; v < p.length; v += 3) {
      const [px, py, pz] = [p[v]!, p[v + 1]!, p[v + 2]!], [nx, nz] = [q[v]!, q[v + 2]!];
      p[v] = x + px * c - pz * s; p[v + 1] = bed + tall * 0.42 + py; p[v + 2] = z + px * s + pz * c;
      q[v] = nx * c - nz * s; q[v + 2] = nx * s + nz * c;
    }
    meshes.push(painted(blob));
  }
  // The fall's boulders, heaped on the rubble from the pen's bed to the roof, the ridge behind them sealed by the ground.
  const random = rng("tube-fall"), [px, pz] = FALL.at, [dx, dz] = FALL.dir;
  for (let k = 0; k < 11; k++) {
    const across = (random() - 0.5) * 9, back = 2.6 + random() * 1.6;
    const x = px - dx * back + dz * across, z = pz - dz * back - dx * across, bed = ground(x, z);
    const size: Vec3 = [1.1 + random() * 1.1, 0.8 + random() * 0.9, 1 + random() * 1];
    const blob = facetedBlob([x, bed + size[1] * 0.35, z], size, 1, `tube-fall:${k}`);
    if (bed + size[1] * 0.35 - size[1] < roof.underAt(x, z)) meshes.push(painted(blob));
  }
  // Round an open pit, the rubble thrown up when its roof fell in: a ring of boulders on the floor at its rim.
  for (const pit of PITS) if (!pit.kerb) for (let k = 0; k < 14; k++) {
    const a = k / 14 * Math.PI * 2 + random() * 0.2, out = pitRadius(pit, a) + 0.75, x = pit.at[0] + Math.cos(a) * out, z = pit.at[1] + Math.sin(a) * out;
    const size: Vec3 = [0.7 + random() * 0.4, 0.55 + random() * 0.35, 0.6 + random() * 0.4];
    meshes.push(painted(facetedBlob([x, roof.topAt(x, z) + size[1] * 0.45, z], size, 1, `tube-pit:${pit.key}:${k}`)));
  }
  // Round a kerbed pit's collar, under the roof, the roof's broken edge where it fell away: slabs of it hanging from
  // the underside round the collar's foot, so from the bed the shaft reads as rock torn through and lined after.
  // Hung inside the hole they poked through the collar. Set 0.3 to 0.7 m out from the kerb whatever their size, the
  // bigger ones still did, a boulder standing in the shaft. Each now hangs its own reach clear of the collar's wall.
  for (const pit of PITS) if (pit.kerb) for (let k = 0; k < 22; k++) {
    const size: Vec3 = [0.35 + random() * 0.4, 0.35 + random() * 0.45, 0.4 + random() * 0.45];
    const a = k / 22 * Math.PI * 2 + (random() - 0.5) * 0.3, out = pit.kerb + 0.12 + Math.max(size[0], size[2]) + random() * 0.3, x = pit.at[0] + Math.cos(a) * out, z = pit.at[1] + Math.sin(a) * out;
    meshes.push(painted(facetedBlob([x, roof.underAt(x, z) - 0.1 - random() * 0.3, z], size, 1, `tube-pit:${pit.key}:${k}`)));
  }
  return meshes;
}

/**
 * Where the lamps hang from the roof, (x, z): along the run to the pen, at each end of the east loop, and in the store.
 * The scrappers pulled the rest of the loop's down into their nests; the den has the sun through its pit.
 */
const LAMPS: readonly (readonly [number, number])[] = [
  [477.5, 258], [478.5, 281], [480.5, 299], [480, 317], [477, 337], [472.5, 356], [468, 372], [464.5, 388], [463.5, 397], [458.5, 404],
  [489.5, 306.5], [486, 348.5], [457, 342.5],
];

/**
 * The scrappers' nests: each a heap at (x, z) of what they strip and drag down, coiled cable, sacks, a lamp's shade,
 * the herd's tags on their cord, and cable strung from it across the bore at head height and over, as a web is.
 * `strands`: the bearings (radians) the strung cable runs off toward the walls.
 */
const NESTS: readonly { at: readonly [number, number]; size: number; strands: readonly number[]; key: string }[] = [
  { at: [507.5, 324.5], size: 1.3, strands: [0.3, 1.9, 3.6, 5], key: "den" },
  { at: [501, 317], size: 0.9, strands: [2.4, 4.4], key: "den-west" },
  { at: [512, 320], size: 0.8, strands: [0, 5.6], key: "den-east" },
  { at: [492, 307.5], size: 0.7, strands: [1.2, 4.5], key: "east-bore" },
  { at: [494, 346.5], size: 0.8, strands: [1.4, 4.6], key: "south-bore" },
  { at: [479.5, 311], size: 0.6, strands: [0.1, 3.2], key: "run" },
  // One at the back of each side bore's chamber.
  { at: [505.5, 256.5], size: 0.9, strands: [0.8, 2.6, 4.9], key: "side-north-east" },
  { at: [456.5, 274.5], size: 0.8, strands: [1.6, 3.9], key: "side-north-west" },
  { at: [455.5, 312.5], size: 0.8, strands: [0.4, 2.8, 4.4], key: "side-west" },
  { at: [522.3, 341], size: 0.8, strands: [0.2, 3.3], key: "side-east" },
  { at: [505, 370], size: 0.9, strands: [1.1, 2.9, 5.2], key: "side-south" },
  { at: [444, 368], size: 0.8, strands: [1.4, 4.7], key: "side-pen-west" },
  { at: [486.5, 395.5], size: 0.8, strands: [0.6, 3.6], key: "side-pen-east" },
];

function nest(yard: Yard, roof: Roof, { at: [x, z], size, strands, key }: (typeof NESTS)[number]): void {
  const random = rng(`tube-nest:${key}`), p = yard.across("farm-tube").onGround(x, z), bed = yard.ground(x, z);
  p.add("rubber", () => Array.from({ length: 4 + Math.round(size * 3) }, (_, k) => {
    const a = random() * Math.PI * 2, out = random() * size * 0.8, r = 0.25 + random() * 0.25 * size;
    return ring(r - 0.05, r, 0.08, 0.01, [Math.cos(a) * out, 0.05 + k * 0.05, Math.sin(a) * out], "y", 12);
  }));
  p.add("sack", () => Array.from({ length: 2 + Math.round(size * 2) }, () => {
    const a = random() * Math.PI * 2, out = size * (0.5 + random() * 0.5);
    return roundedBox([0.7, 0.45, 0.5], 0.1, [Math.cos(a) * out, 0.2, Math.sin(a) * out], 5).rotate([0, random() * 180, 0]);
  }));
  // The herd's collars, unbuckled and laid on the heap, each with its brass tag; a lamp's shade knocked off the run.
  const collars = Array.from({ length: 2 + Math.round(size * 2) }, (): Vec3 => { const a = random() * Math.PI * 2, out = random() * size * 0.7; return [Math.cos(a) * out, 0.32 + random() * 0.12, Math.sin(a) * out]; });
  p.add("rubber", () => collars.map(at => band(0.16, 0.025, [0, 0, 0], "y", 12).rotate([random() * 30 - 15, 0, random() * 30 - 15]).translate(at)));
  p.add("brass", () => collars.map(at => box([0.06, 0.012, 0.08], 0.004, [at[0] + 0.17, at[1] - 0.01, at[2]])));
  p.add("frame", () => cylinder(0.3, 0.2, 0.02, [0, 0, 0], "y", 12).rotate([70, 0, 20]).translate([size * 0.7, 0.28, -size * 0.4]));
  // Strands up from the heap to the walls and the roof, sagging between.
  p.add("rubber", () => strands.flatMap((a, k) => {
    let reach = 1.5;
    while (reach < 9 && yard.ground(x + Math.cos(a) * reach, z + Math.sin(a) * reach) < bed + 2.6 + k % 2) reach += 0.5;
    const end: Vec3 = [Math.cos(a) * reach, Math.min(roof.underAt(x + Math.cos(a) * reach, z + Math.sin(a) * reach) - bed - 0.2, 2.6 + (k % 2) * 0.9), Math.sin(a) * reach];
    const mid: Vec3 = [end[0] * 0.5, end[1] * 0.55 - 0.3, end[2] * 0.5];
    return [rod([0, 0.6, 0], mid, 0.012, 4), rod(mid, end, 0.012, 4)];
  }));
  // Shreds of the stripped insulation strewn over and round the heap, in the co-op's ochre and red: the heaps were sacks
  // and coils alone, dark on the dark bed, and read from the den's mouth as boxes.
  p.add("trim", () => Array.from({ length: 6 + Math.round(size * 8) }, () => {
    const a = random() * Math.PI * 2, out = random() * size * 1.2;
    return box([0.3 + random() * 0.3, 0.015, 0.05], 0.004, [0, 0, 0]).rotate([0, random() * 360, random() * 20]).translate([Math.cos(a) * out, 0.03 + random() * 0.3, Math.sin(a) * out]);
  }));
  p.add("mark", () => Array.from({ length: 3 + Math.round(size * 4) }, () => {
    const a = random() * Math.PI * 2, out = random() * size * 1.2;
    return box([0.25, 0.015, 0.04], 0.004, [0, 0, 0]).rotate([0, random() * 360, 0]).translate([Math.cos(a) * out, 0.04 + random() * 0.25, Math.sin(a) * out]);
  }));
  // On the den's two big heaps, a work lamp off the loop dragged down still lit, lying on its side: its light on the
  // heap and the scrappers round it, so the den's nests read in its dark.
  if (key === "den" || key === "den-west") {
    const tip = random() * 360;
    p.add("frame", () => [lathe([[0, 0.22], [0.34, 0], [0.36, 0.03], [0.07, 0.26], [0, 0.26]], [0, 0, 0], "y", 12).rotate([0, 0, 100]).rotate([0, tip, 0]).translate([0, 0.62, 0]),
      rod([0, 0.62, 0], [Math.cos(tip * Math.PI / 180) * -0.6, 0.45, Math.sin(tip * Math.PI / 180) * 0.6], 0.02, 5)]);
    p.add("lamp", () => cylinder(0.2, 0.03, 0.008, [0, -0.03, 0], "y", 10).rotate([0, 0, 100]).rotate([0, tip, 0]).translate([0, 0.62, 0]));
  }
}

/**
 * The farm's gear the herd dragged down and the families left: feed troughs, a hay rack, crates and drums, and the
 * shearing pen's rails and wool. Each (x, z) on the bed, turned `yaw`.
 */
function gear(yard: Yard): void {
  const floor = yard.across("farm-tube");
  const trough = (x: number, z: number, yaw: number) => {
    const p = floor.onGround(x, z, yaw);
    p.add("steel", () => [box([1.8, 0.38, 0.5], 0.03, [0, 0.21, 0]), ...[-0.7, 0.7].map(dx => box([0.08, 0.12, 0.56], 0.01, [dx, 0.02, 0]))]);
    p.add("dust", () => box([1.66, 0.06, 0.38], 0.02, [0, 0.35, 0]));
    p.solid([-0.9, -1, -0.25], [0.9, 0.4, 0.25], SOLID.top);
  };
  const rack = (x: number, z: number, yaw: number) => {
    const p = floor.onGround(x, z, yaw);
    p.add("frame", () => [...[-0.9, 0.9].map(dx => rod([dx, 0, 0], [dx, 1.4, 0], 0.03, 6)), rod([-0.9, 1.4, 0], [0.9, 1.4, 0], 0.03, 6),
      ...Array.from({ length: 8 }, (_, k) => rod([-0.8 + k * 0.23, 0.5, -0.25], [-0.8 + k * 0.23, 1.35, 0], 0.012, 4))]);
    p.solid([-1, -1, -0.15], [1, 1.4, 0.15], SOLID.top);
  };
  trough(477.2, 274.5, 1.2); trough(482.3, 284, 1.7); rack(476.5, 297, 1.4);
  crate(floor.onGround(479.6, 330, 0.3), 1, 0.9, "wood"); drums(floor.onGround(475.5, 346, 0.6), 3, ["trim", "shell"], "tube-run");
  // The store at the squeeze's end: the farmhands' cases and drums.
  crate(floor.onGround(452.8, 340.5, 0.2), 1.1, 0.9, "wood"); crate(floor.onGround(453.6, 344.2, -0.4), 0.9, 0.8, "trim");
  drums(floor.onGround(458.2, 345.4, 0.9), 2, ["shell"], "tube-store");
  // The shearing pen: rails across its mouth with a gap to walk through, troughs, and the wool stacked at its back.
  const pen = [462.5, 396] as const;
  for (const [ax, az, bx, bz] of [[457.5, 394, 461.5, 395.3], [464.5, 396.2, 467.5, 397.2]] as const) {
    const p = floor.onGround(ax, az), dy = yard.ground(bx, bz) - yard.ground(ax, az);
    p.add("frame", () => [rod([0, 0, 0], [0, 1.3, 0], 0.05, 6), rod([bx - ax, dy, bz - az], [bx - ax, dy + 1.3, bz - az], 0.05, 6),
      ...[0.5, 1.1].map(y => rod([0, y, 0], [bx - ax, dy + y, bz - az], 0.03, 6))]);
  }
  trough(pen[0] - 4.5, pen[1] + 7.5, 0.3); trough(pen[0] + 3.6, pen[1] + 6, -0.5);
  // The wool, bales stacked and tumbled against the pen's back wall.
  const wool = floor.onGround(457.2, 405.5, -0.33), bales: readonly Vec3[] = [[0, 0.35, 0], [0.95, 0.35, 0.1], [1.85, 0.33, -0.15], [0.45, 1.03, 0.05], [1.4, 1.02, 0], [-0.9, 0.3, 0.55]];
  wool.add("sack", () => bales.map((at, k) => roundedBox([0.9, 0.7, 0.7], 0.14, [0, 0, 0], 5).rotate([k * 3 - 6, k * 17 - 30, k % 2 ? 4 : -3]).translate(at)));
  wool.solid([-1.4, -1, -0.45], [2.35, 1.4, 0.45], SOLID.top);
}

function build(yard: Yard, roof: Roof): void {
  const root = "farm-tube", ground = (x: number, z: number) => yard.ground(x, z);
  // The skylight over its pit, its open side to the farm, its collar run down past the roof's underside wherever that
  // hangs lowest round the shaft, its rope snapped two and a half metres over the bed: out of a jumping captain's reach.
  for (const pit of PITS) if (pit.kerb) {
    const top = roof.topAt(pit.at[0], pit.at[1]), r = pit.kerb + 0.1;
    const lowest = Math.min(...Array.from({ length: 24 }, (_, k) => roof.underAt(pit.at[0] + Math.cos(k / 24 * Math.PI * 2) * r, pit.at[1] + Math.sin(k / 24 * Math.PI * 2) * r)));
    skylight(yard.pieceAt(root, [pit.at[0], top, pit.at[1]], Math.PI), top - lowest + 0.12, pit.kerb, top - ground(pit.at[0], pit.at[1]) - 2.5);
  }
  // The lamps along the run, the run's cable between them, clipped round a shaft it would cross: strung straight, it
  // ran across the skylight's open shaft in mid-air.
  const hung = LAMPS.map(([x, z]) => [x, roof.underAt(x, z), z] as Vec3);
  for (const at of hung) hungLamp(yard.pieceAt(root, at));
  const run = hung.slice(0, 10), cable: Vec3[] = [run[0]!];
  for (let i = 1; i < run.length; i++) {
    const a = run[i - 1]!, b = run[i]!;
    for (const pit of PITS) {
      const clear = (pit.kerb ?? pit.radius + pit.ragged) + 0.9, ax = b[0] - a[0], az = b[2] - a[2];
      const t = Math.max(0, Math.min(1, ((pit.at[0] - a[0]) * ax + (pit.at[1] - a[2]) * az) / (ax * ax + az * az)));
      const cx = a[0] + ax * t - pit.at[0], cz = a[2] + az * t - pit.at[1], off = Math.hypot(cx, cz);
      if (off >= clear) continue;
      // Round the side the straight line passed nearer, in the direction it runs, a clip every thirty-odd degrees.
      const side = off > 1e-3 ? Math.atan2(cz, cx) : Math.atan2(ax, -az), way = Math.sign(az * cx - ax * cz) || 1;
      for (const turn of [-1.2, -0.6, 0, 0.6, 1.2]) {
        const x = pit.at[0] + Math.cos(side + turn * way) * clear, z = pit.at[1] + Math.sin(side + turn * way) * clear;
        cable.push([x, roof.underAt(x, z), z]);
      }
    }
    cable.push(b);
  }
  yard.across(root).add("rubber", () => cable.slice(1).map((at, i) => rod([cable[i]![0], cable[i]![1] - 0.05, cable[i]![2]], [at[0], at[1] - 0.05, at[2]], 0.02, 4)));
  for (const each of NESTS) nest(yard, roof, each);
  gear(yard);
  // The fallen blocks are stood on and walked round: a box inside each.
  for (const [x, z, across, tall, along, turn] of BLOCKS) {
    const bed = ground(x, z), c = Math.abs(Math.cos(turn)), s = Math.abs(Math.sin(turn)), hx = (across * c + along * s) * 0.3, hz = (across * s + along * c) * 0.3;
    yard.across(root).solid([x - hx, bed - 1, z - hz], [x + hx, bed + tall * 0.85, z + hz], SOLID.top);
  }
  // Under the den's pit, the rubble that came down with it, banked in dust; round it on the floor above, the rubble
  // thrown up, a wall no body passes or stands on, and too high for anything in the den to see over to the floor round it.
  const den = PITS.find(pit => !pit.kerb)!, [dx, dz] = den.at;
  yard.across(root).add("dust", () => [sphere(1, [0, 0, 0], 14).scale([2.4, 0.55, 2]).translate([dx + 0.4, ground(dx, dz) - 0.1, dz + 0.3])]);
  for (let x = dx - 4; x < dx + 4; x += 0.5) for (let z = dz - 4; z < dz + 4; z += 0.5) {
    const mx = x + 0.25, mz = z + 0.25, d = Math.hypot(mx - dx, mz - dz), rim = pitRadius(den, Math.atan2(mz - dz, mx - dx));
    if (d > rim + 0.15 && d < rim + 1.4) yard.across(root).solid([x, roof.topAt(mx, mz) - 0.5, z], [x + 0.5, roof.topAt(mx, mz) + 1.3, z + 0.5], SOLID.wall);
  }
}

/**
 * The roof's solids (build/terrain/underground.ts `roofSolids`), and the fall's rubble across the trench, which hides
 * the pen from the trench beyond.
 */
function roofSolids(terrain: Terrain, roof: Roof): number[] {
  const out = roofSlabs(TUBE, terrain, roof);
  // The fall's rubble, from under the beds to just under its crest, across the trench along the ridge.
  const [px, pz] = FALL.at, [dx, dz] = FALL.dir;
  for (let k = -8; k <= 8; k++) {
    const x = px + dz * k * 1.2, z = pz - dx * k * 1.2;
    pushSlab(out, [x - 0.7, roof.deepest - 0.6, z - 0.7], [x + 0.7, terrainHeight(terrain, x, z) - 1.2, z + 0.7]);
  }
  return out;
}

/** The tube's solids (src/shared/terrain.ts `Terrain.solids`, SOLID_NUMBERS each): its roof, stood on and walked under, the fall, and what stands in it. */
export function tubeSolids(terrain: Terrain): number[] {
  const yard = new Yard(terrain, COOP, false), roof = roofOf(terrain);
  build(yard, roof);
  return [...roofSolids(terrain, roof), ...yard.solids];
}

/** The tube's documents in pack `id`: its roof and rock, painted as the ground round them (`tone`), and what stands in it. */
export function tubeDocuments(id: AssetId, terrain: Terrain, tone: GroundTone): AssetDocument[] {
  return withManifoldScope(() => {
    const yard = new Yard(terrain, COOP, true), roof = roofOf(terrain);
    yard.keepWhole("farm-tube");
    build(yard, roof);
    const rock: Part = { name: "tube-rock", mesh: concatMeshes(rockParts(roof, (x, z) => terrainHeight(terrain, x, z), tone)), paint: FACE_ROCK, occludes: true };
    // A piece of the ground's one surface, its paint running on from the chunks round it without a seam (a root named
    // as a chunk is drawn so, src/client/view/station.ts); under any other name its top showed its edge across the floor.
    return [...yard.documents(id), { id, root: "chunk-tube", anchors: [], rays: false, parts: [...roofParts(TUBE, terrain, roof, tone), rock] }];
  });
}
