// Tycho's walked ground: a crater floor shaped for play, greyboxed place by place. One thin cliff stands round it as
// the zone's edge, cut by a bay under the sunward wall (the Dark). The floor is most of the zone and each part of it
// has its own landform: low rises that carry the hubs, a mountain of three summits with a ridge path to the highest,
// a trench to leap, a field of hummocks and boulders, low ridges that part the quarters, a worn trail. Every feature
// is placed by hand below. LOLA's measured shape of the crater (assets/data/tycho-lola-512ppd.i16) gives the rim's
// crest its rise and fall by bearing and the floor its small relief, never the plan.
// Axes x east, y up, z south, the origin at the floor's middle; y = 0 is the floor. Bearings run from east through
// south (90°), west (180°) and north (270°).
import { join } from "node:path";
import { SOLID, terrainHeight, terrainSlope, TERRAIN_UNIT, type Terrain } from "../../src/shared/terrain";
import type { AssetId } from "../core/types";
import { cliffValue, pylonSolids, terrainDocuments, type Pond, type TerrainMarks } from "./pack";
import { farmDocuments, farmSolids } from "./farm";
import { landingDocuments, landingSolids } from "./landing";
import { carveTube, tubeDocuments, tubeSolids } from "./tube";
import { carveMine, mineDocuments, mineSolids } from "./mine";
import { peakDocuments, peakSolids } from "./peak";
import { cableDocuments, cableSolids } from "./cable";
import { claimsDocuments, claimsSolids } from "./claims";
import { darkDocuments, darkSolids } from "./dark";
import { fenceDocuments, fenceSolids } from "./fence";
import { portDocuments, portSolids } from "./port";
import { wellDocuments, wellSolids } from "./well";
import { TERRAIN_SOURCES } from "./reads";
import { ROCK_TONE, STONE_SHAPES, stoneDocument, stoneReach, stoneSolids, type Stone, type StoneKind } from "./stones";
import { behindWall, standOn, wallDocuments, type Rim } from "./wall";

const ROOT = join(import.meta.dir, "../..");

/** The measured grid: little-endian int16 samples of half a metre above the 1737.4 km sphere, north row first. */
const SOURCE = { file: TERRAIN_SOURCES.tycho![0]!, columns: 2944, rows: 2112, metres: 0.5, perDegree: 512, north: -41.25, west: 345.75 } as const;
/** The Moon's radius the samples stand on, metres. */
const RADIUS = 1_737_400;
/** The real crater's centre: latitude (south negative) and east longitude, degrees. */
const CENTRE = { latitude: -43.31, longitude: 348.64 } as const;
/** Real metres to one zone metre where the survey's texture is taken. */
const SQUEEZE = 28;
/** The walked grid: 2.5 m squares over ±1010 m, past the rim's crest all round. */
const GRID = { cell: 2.5, x0: -1010, z0: -1010, width: 809, depth: 809 } as const;

const DEGREE = Math.PI / 180;
const TAU = Math.PI * 2;
const smooth = (t: number): number => { const u = Math.max(0, Math.min(1, t)); return u * u * (3 - 2 * u); };
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
type Knot = readonly [at: number, height: number];
type Spot = readonly [x: number, z: number];
/** The height at `at` along knots in rising order: straight between them, the end knots' beyond. */
function along(knots: readonly Knot[], at: number): number {
  if (at <= knots[0]![0]) return knots[0]![1];
  for (let i = 1; i < knots.length; i++) {
    const [r1, y1] = knots[i]!;
    if (at <= r1) { const [r0, y0] = knots[i - 1]!; return r1 === r0 ? y1 : lerp(y0, y1, (at - r0) / (r1 - r0)); }
  }
  return knots.at(-1)![1];
}
/**
 * How far (x, z) lies from a line of points, how far along it (0 at its start to 1 at its end) the nearest point is,
 * and which side of it the point lies on (1 to the left of its direction, −1 to the right).
 */
function off(line: readonly Spot[], x: number, z: number): { away: number; t: number; side: 1 | -1 } {
  let away = Infinity, t = 0, walked = 0, total = 0, side: 1 | -1 = 1;
  for (let i = 1; i < line.length; i++) total += Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]);
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1]!, [bx, bz] = line[i]!, dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz) || 1;
    const s = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (length * length))), d = Math.hypot(x - (ax + dx * s), z - (az + dz * s));
    if (d < away) { away = d; t = (walked + s * length) / total; side = dx * (z - az) - dz * (x - ax) < 0 ? 1 : -1; }
    walked += length;
  }
  return { away, t, side };
}
/** A smooth line through hand-placed points (each bend rounded, the line still passing through every point), as closer points. */
function curved(points: readonly Spot[], per = 8): Spot[] {
  const out: Spot[] = [], at = (i: number): Spot => points[Math.max(0, Math.min(points.length - 1, i))]!;
  for (let i = 0; i < points.length - 1; i++) for (let k = 0; k < per; k++) {
    const u = k / per, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const bend = (p: number, q: number, r: number, s: number): number => 0.5 * (2 * q + (r - p) * u + (2 * p - 5 * q + 4 * r - s) * u * u + (3 * q - p - 3 * r + s) * u * u * u);
    out.push([bend(a[0], b[0], c[0], d[0]), bend(a[1], b[1], c[1], d[1])]);
  }
  out.push(points.at(-1)!);
  return out;
}
/** The point a share `t` of the way along a line of points. */
function alongLine(line: readonly Spot[], t: number): Spot {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]);
  let left = t * total;
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1]!, [bx, bz] = line[i]!, length = Math.hypot(bx - ax, bz - az);
    if (left <= length || i === line.length - 1) return [Math.round(ax + (bx - ax) * left / length), Math.round(az + (bz - az) * left / length)];
    left -= length;
  }
  return line[0]!;
}
/** A repeatable stream of numbers in 0 … 1 for scattering what is not worth placing one by one. */
function stream(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---- the rim ----------------------------------------------------------------------------------------------------

/**
 * The rim: one cliff at the zone's edge. Its foot stands about 800 m out, nearer or farther by bearing in bays and
 * headlands (waves round it, share, phase), and far back in the Dark's bay under the sunward north-west wall, whose
 * shadow lies across the bay's floor. A short talus leads up to the cliff, which no captain climbs. Under the east
 * wall the talus is the Steps instead: slump blocks, each two terraces a captain walks up, each its own length and
 * depth with plain talus between, never one bench following the wall round.
 */
const RIM = {
  out: 800, scallops: [[2, 0.04, 0.4], [3, 0.03, 2.2], [5, 0.025, 1.9], [9, 0.012, 4.2], [14, 0.006, 0.8]] as const,
  bay: { bearing: 222, half: 25, deep: 200 },
  talus: 25, talusTop: 8, cliff: 80, crest: 165, crestSway: 12, skirt: 40, skirtDrop: 20,
  steps: {
    // Each block: the bearings it runs between (degrees), how far in it reaches as a share of `reach`, and how much
    // deeper its far end is than its near one, so its terraces run aslant of the wall.
    blocks: [[-37, -22, 0.7, 0.35], [-14, 4, 0.95, -0.3], [13, 24, 0.8, 0.4]], fade: 4, reach: 140,
    knots: [[140, 0], [125, 8], [75, 9], [62, 16], [25, 17], [0, 22]] as const satisfies readonly Knot[],
  },
} as const;
/** Where the cliff's foot stands at bearing `a` (radians), metres from the middle. */
function rimFoot(a: number): number {
  let share = 1;
  for (const [waves, amount, phase] of RIM.scallops) share += amount * Math.sin(waves * a + phase);
  const from = Math.abs(((a / DEGREE - RIM.bay.bearing) % 360 + 540) % 360 - 180);
  return RIM.out * share + RIM.bay.deep * smooth(1 - from / RIM.bay.half);
}
/** The Steps at bearing `a`: how much of a block the wall's foot has there (1 within one, fading out past its ends), and how far in that block reaches. */
function stepped(a: number): { share: number; reach: number } {
  const degrees = ((a / DEGREE + 180) % 360 + 360) % 360 - 180, { blocks, fade, reach } = RIM.steps;
  let share = 0, wide = 1;
  for (const [from, to, scale, skew] of blocks) {
    const within = smooth(Math.min(degrees - (from - fade), to + fade - degrees) / fade);
    if (within > share) { share = within; wide = scale * (1 + skew * (2 * Math.max(0, Math.min(1, (degrees - from) / (to - from))) - 1)); }
  }
  return { share, reach: reach * wide };
}
/** The rim's height at distance `r` and bearing `a`, its crest moved by `sway` (−1 … 1 of crestSway). */
function rim(r: number, a: number, sway: number): number {
  const foot = rimFoot(a), crest = RIM.crest + RIM.crestSway * sway, steps = stepped(a), wide = steps.reach / RIM.steps.reach;
  // The same knots with and without the Steps, so the wall's foot passes from one to the other without a seam; a
  // block's own depth moves its terraces, never the talus under the cliff.
  const low = RIM.steps.knots.map(([inward, height]): Knot =>
    [foot - (inward > RIM.talus ? inward * wide : inward), lerp(inward === 0 ? RIM.talusTop : 0, height, steps.share)]);
  return along([...low, [foot + RIM.cliff, crest], [foot + RIM.cliff + RIM.skirt, crest - RIM.skirtDrop]], r);
}
/** A spot `inward` metres in from the cliff's foot at `bearing` degrees. */
const fromRim = (bearing: number, inward: number): Spot => {
  const a = bearing * DEGREE, r = rimFoot(a) - inward;
  return [Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r)];
};

// ---- the features, each placed by hand --------------------------------------------------------------------------

/**
 * A rise: a level top (an ellipse `across` by `deep` from its middle) `height` over the floor, its sides falling over
 * `skirt` metres, gentle enough to walk. A `bluff` side (a bearing and half-width, degrees) falls over a few metres
 * instead: a face to slide down.
 */
interface Rise { at: Spot; across: number; deep: number; height: number; skirt: number; bluff?: { bearing: number; half: number; skirt: number } }
/** The Landing: the co-op's hub on a low rise at the south wall's foot, as Marshal's Refuge stands on its ledge. Its north face is a bluff to slide down. */
const LANDING_RISE: Rise = { at: fromRim(90, 70), across: 55, deep: 38, height: 20, skirt: 55, bluff: { bearing: 270, half: 40, skirt: 12 } };
/** Its apron: a lower level on the north-east side, where the road leaves it. */
const LANDING_APRON: Rise = { at: [LANDING_RISE.at[0] + 70, LANDING_RISE.at[1] - 40], across: 40, deep: 28, height: 10, skirt: 36 };
/** Brightline's claims camp, on a rise before the Dark's bay. */
const CAMP_RISE: Rise = { at: [-560, -250], across: 42, deep: 34, height: 10, skirt: 36 };
/** The old port: three graded terraces stepping up toward the north wall, the old pads' ground. */
const PORT_RISES: readonly Rise[] = [
  { at: fromRim(270, 125), across: 120, deep: 70, height: 6, skirt: 24 },
  { at: fromRim(270, 105), across: 88, deep: 46, height: 12, skirt: 22 },
  { at: fromRim(270, 88), across: 56, deep: 26, height: 18, skirt: 20 },
];
/** The Dark's digs: two worked terraces at the back of the bay, under the sunward wall. */
const DIG_RISES: readonly Rise[] = [
  { at: fromRim(RIM.bay.bearing, 78), across: 44, deep: 44, height: 6, skirt: 22 },
  { at: fromRim(RIM.bay.bearing, 38), across: 18, deep: 18, height: 12, skirt: 12 },
];
const RISES: readonly Rise[] = [LANDING_APRON, LANDING_RISE, CAMP_RISE, ...DIG_RISES, ...PORT_RISES];

/**
 * The mountain: a massif of knife ridges, never a cone. Each spine is a crest a captain walks (points with their
 * heights), level a few metres either side, and its upper flanks fall too steeply to climb: the crests are the ways up,
 * from the south-west, the north-east, the south-east and the north, and every flank is a slide. A flank is a
 * mountain's, never a roof's: steep for its upper part, then a talus apron a captain runs out on, with ribs and
 * gullies down it. The relay mast's crag stands over the highest crest, with a path cut round it; the post has a level
 * top on the second.
 */
const MOUNTAIN = {
  crest: 5, fall: Math.tan(58 * DEGREE),
  // The share of a crest's height its steep flank falls before the talus, the talus's slope, and its ribs: how far
  // one stands out from the flank and how far apart along the spine they come.
  steep: 0.62, talus: Math.tan(32 * DEGREE), rib: { out: 6, every: 45 },
  // Every crest climbs at a walk (about 30° to 35°), and the highest spine runs level past the post. A spur's end
  // starts under the floor, so its crest comes up out of the ground and is walked onto without a step.
  spines: [
    [[-200, 131, -14], [-125, 78, 45], [-58, 33, 92], [-32, 17, 92], [0, -5, 76], [60, -40, 98], [115, -78, 52], [203, -137, -14]],
    [[60, -40, 98], [100, 10, 70], [135, 55, 66], [213, 157, -14]],
    [[60, -40, 98], [45, -110, 50], [14, -212, -14]],
  ] as readonly (readonly Point[])[],
  // Each stands on its crest and falls away past its foot as steeply as the flanks, so it meets the ground without a step.
  crag: { at: [60, -40] as Spot, profile: [[0, 140], [16, 140], [44, 98], [112, -20]] as const satisfies readonly Knot[] },
  post: { at: [-45, 25] as Spot, profile: [[0, 92], [13, 92], [83, -20]] as const satisfies readonly Knot[] },
  /**
   * The crag's path: round it from the saddle's side (a bearing, degrees) through `turn` degrees, from where the
   * saddle's crest meets the crag (`foot` metres out) to its top's edge.
   */
  path: { from: 150, turn: 200, foot: 54, top: 17, width: 6, blend: 4 },
  /**
   * The north spur's path. The spur's crest runs up under the crag's flank and stops there, half the crag's height
   * below its path: this one is cut on from where the crest meets the flank (`from`, `foot` metres out), round the
   * crag's west side and up to the saddle's crest (`top` metres out), just outside where the crag's own path leaves it.
   */
  spur: { from: 258, turn: -108, foot: 71.6, top: 62, width: 6, blend: 4 },
  box: [-310, -310, 320, 260],
} as const;
/** The mountain's height at (x, z), under the floor where it has not risen out of it: the highest of its spines' flanks, the crag and the post's top. */
function mountain(x: number, z: number): number {
  let height = -Infinity;
  for (const [n, spine] of MOUNTAIN.spines.entries()) {
    // A spine's height here is its crest's at the nearest point of the whole line, less the fall of the flank from it: a
    // level stretch's end never caps the lower crest beside it.
    let away = Infinity, crest = 0, run = 0, before = 0;
    for (let i = 1; i < spine.length; i++) {
      const [ax, az, ah] = spine[i - 1]!, [bx, bz, bh] = spine[i]!, dx = bx - ax, dz = bz - az, long = Math.hypot(dx, dz);
      const s = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz))), d = Math.hypot(x - (ax + dx * s), z - (az + dz * s));
      if (d < away) { away = d; crest = lerp(ah, bh, s); run = before + long * s; }
      before += long;
    }
    const rib = MOUNTAIN.rib.out * (0.5 + 0.5 * Math.sin(run * TAU / MOUNTAIN.rib.every + n * 2.1)) * smooth(away / 20);
    const out = Math.max(0, away - MOUNTAIN.crest - rib), steep = Math.max(0, crest) * MOUNTAIN.steep, reach = steep / MOUNTAIN.fall;
    height = Math.max(height, crest - (out < reach ? out * MOUNTAIN.fall : steep + (out - reach) * MOUNTAIN.talus));
  }
  for (const { at, profile } of [MOUNTAIN.crag, MOUNTAIN.post]) {
    const d = Math.hypot(x - at[0], z - at[1]);
    height = Math.max(height, along(profile, d));
  }
  return height;
}

/**
 * The low ridges that part the floor's quarters, each a scarp: a long gentle back and a short steep face on its `scarp`
 * side (1 left of its line, −1 right), its crest rising and falling along it. A camp shows from the top of one.
 */
const RIDGES: readonly { line: readonly Spot[]; height: number; back: number; face: number; scarp: 1 | -1 }[] = [
  { line: curved([[-520, 450], [-420, 395], [-300, 385], [-200, 340], [-130, 345]]), height: 16, back: 75, face: 24, scarp: 1 },
  { line: curved([[140, 560], [230, 500], [310, 480], [380, 410], [420, 330]]), height: 14, back: 65, face: 20, scarp: 1 },
  { line: curved([[-280, -400], [-180, -455], [-60, -470], [50, -435], [140, -460], [230, -500]]), height: 18, back: 80, face: 26, scarp: -1 },
  // The Dark's gate: two ridges across the bay's mouth, run into the wall at their far ends, with the way in between them.
  { line: curved([[-634, -477], [-690, -420], [-761, -336], [-800, -290]]), height: 16, back: 45, face: 18, scarp: 1 },
  { line: curved([[-540, -581], [-470, -650], [-413, -722], [-380, -770]]), height: 16, back: 45, face: 18, scarp: -1 },
];

/**
 * The farm's trench: a collapsed lava tube across the east floor, too deep and steep to climb out of and narrow enough
 * to clear with a running jump. Its ends shelve out, and at each `ford` its walls lie back to a walk.
 */
const TRENCH_LINE = curved([[470, -300], [500, -100], [450, 100], [480, 300], [440, 470]]);
const TRENCH = {
  line: TRENCH_LINE, deep: 7, floor: 2.5, lip: 5, fordLip: 20, fords: [alongLine(TRENCH_LINE, 0.66), alongLine(TRENCH_LINE, 0.2)], fordReach: 26, ends: 0.1,
} as const;
/**
 * The haul trail: the groove the machines have worn from the south slopes through the boulder field to the old port.
 * Content walks its haulers along `line` (content/zones/tycho.ts).
 */
export const TRAIL = { line: curved([[-60, 560], [-250, 330], [-330, 150], [-300, -150], [-150, -450], [-40, -600]]), deep: 1.2, floor: 2, lip: 5 } as const;

/** The boulder field: hummocks to weave between and flat-topped blocks a jump lifts a captain onto, scattered over an ellipse. */
const BOULDERS = { at: [-330, 150] as Spot, across: 170, deep: 120, hummocks: 46, blocks: 16, seed: 71 } as const;

/** Small craters on the floor: natural arenas. Centre, radius; a bowl a fifth as deep as its radius, with a low rim. */
const CRATERS: readonly (readonly [x: number, z: number, radius: number])[] = [
  [-470, 610, 34], [330, 640, 26], [-640, -40, 26], [-200, 640, 22], [-80, -250, 24], [230, -610, 30],
  // The Chain in the north-east: a line of craters run together, one arena opening into the next.
  [240, -300, 34], [300, -335, 30], [365, -365, 36], [430, -400, 32], [495, -440, 34],
];

/**
 * The floor's pocks: small craters by the hundred, what makes a plain of dust the Moon's and never a desert's. Each a
 * shallow bowl a captain runs through without slowing, its rim raised a little; most a few strides across, a few
 * broad. `fresh` (0 … 1) is how new the blow is: a fresh one's rim and the ground about it are bright with what it
 * threw out, an old one's has greyed back into the plain.
 */
type Pock = readonly [x: number, z: number, radius: number, fresh: number];
/**
 * How many, their radius (m), their depth and their rim's height as shares of it, how far out the rim's fall reaches
 * (radii), how far from the middle they are scattered and how far they keep from each place (m).
 */
const POCKS = { count: 240, radius: [7, 26], deep: 0.14, rim: 0.05, reach: 1.9, within: 730, place: 30, seed: 4127 } as const;

export const PLACES = {
  // The pad stands toward the rise's north edge, over the bluff: a captain arrives with the floor laid out below.
  LANDING: [LANDING_RISE.at[0], LANDING_RISE.at[1] - 24],
  PUMP_STATION: [-40, 590],
  FARM: [400, 230],
  CROSSROADS: [0, 430],
  BOULDER_FIELD: BOULDERS.at,
  CLAIMS_CAMP: CAMP_RISE.at,
  THE_DARK: DIG_RISES[0]!.at,
  OLD_PORT: PORT_RISES[2]!.at,
  PEAK_POST: MOUNTAIN.post.at,
  RELAY_MAST: MOUNTAIN.crag.at,
} as const satisfies Record<string, Spot>;
/** The landing: where captains arrive, on its rise's level top. */
export const LANDING = { at: PLACES.LANDING, height: LANDING_RISE.height } as const;
/**
 * The flagged roads between them, each a line of points on the ground, bending through its hand-placed points: a route
 * flag stands every so often along one, and feet have packed a pale track along it.
 */
export const FLAGGED: readonly (readonly Spot[])[] = ([
  // The Landing's road leaves by its apron, so no flag stands where a captain arrives.
  [LANDING_APRON.at, [70, 560], PLACES.CROSSROADS],
  [PLACES.CROSSROADS, [200, 330], PLACES.FARM, TRENCH.fords[0]!],
  // To the mountain's south-west spur, round to its end where its crest comes up out of the floor, and up the crest
  // to the post: every point on the spine, so the road never leaves the crest for a flank.
  [PLACES.CROSSROADS, [-60, 260], [-175, 175], [-204, 134], [-182, 118], [-125, 78], [-58, 33], PLACES.PEAK_POST],
  // To the claims camp, and through the gate into the Dark.
  [PLACES.CROSSROADS, [-200, 300], [-420, 60], PLACES.CLAIMS_CAMP, [-587, -529], PLACES.THE_DARK],
  // East of the mountain and past the Chain's west end to the old port.
  [PLACES.CROSSROADS, [300, 200], [250, -120], [160, -330], [150, -500], PLACES.OLD_PORT],
] as const satisfies readonly (readonly Spot[])[]).map(road => curved(road, 6));

// ---- the survey's texture ---------------------------------------------------------------------------------------

/** The survey's height (real metres above the sphere) at a real point `east`, `south` metres from the crater's centre. */
async function surveyed(): Promise<(east: number, south: number) => number> {
  const bytes = await Bun.file(join(ROOT, SOURCE.file)).arrayBuffer();
  if (bytes.byteLength !== SOURCE.columns * SOURCE.rows * 2) throw new Error(`${SOURCE.file}: ${bytes.byteLength} bytes, not ${SOURCE.columns} × ${SOURCE.rows} samples`);
  const view = new DataView(bytes);
  const sample = (column: number, row: number) => view.getInt16((row * SOURCE.columns + column) * 2, true);
  const eastDegrees = 1 / (RADIUS * Math.cos(CENTRE.latitude * DEGREE) * DEGREE), southDegrees = 1 / (RADIUS * DEGREE);
  return (east, south) => {
    // Samples are cell-centred: sample (c, r) stands at (c + 0.5, r + 0.5) 512ths of a degree from the source's corner.
    const r = Math.max(0, Math.min(SOURCE.rows - 1.001, (SOURCE.north - (CENTRE.latitude - south * southDegrees)) * SOURCE.perDegree - 0.5));
    const c = Math.max(0, Math.min(SOURCE.columns - 1.001, (CENTRE.longitude + east * eastDegrees - SOURCE.west) * SOURCE.perDegree - 0.5));
    const r0 = Math.floor(r), c0 = Math.floor(c), fr = r - r0, fc = c - c0;
    const north = sample(c0, r0) + fc * (sample(c0 + 1, r0) - sample(c0, r0));
    const south2 = sample(c0, r0 + 1) + fc * (sample(c0 + 1, r0 + 1) - sample(c0, r0 + 1));
    return (north + fr * (south2 - north)) * SOURCE.metres;
  };
}

/** The real rim's crest by bearing, as −1 … 1 about its mean: where Tycho's rim stands high, so does the zone's. */
function rimSway(survey: (east: number, south: number) => number): (a: number) => number {
  const STEPS = 360, crest = new Float64Array(STEPS);
  for (let i = 0; i < STEPS; i++) {
    const a = (i / STEPS) * TAU;
    let top = -Infinity;
    for (let km = 36; km <= 50; km += 0.25) top = Math.max(top, survey(Math.cos(a) * km * 1000, Math.sin(a) * km * 1000));
    crest[i] = top;
  }
  const eased = Float64Array.from(crest, (_, i) => { let sum = 0; for (let k = -4; k <= 4; k++) sum += crest[(i + k + STEPS) % STEPS]!; return sum / 9; });
  const mean = eased.reduce((sum, v) => sum + v, 0) / STEPS, reach = Math.max(...eased.map(v => Math.abs(v - mean)));
  return a => {
    const at = ((a / TAU) % 1 + 1) % 1 * STEPS, i = Math.floor(at), f = at - i;
    return (lerp(eased[i % STEPS]!, eased[(i + 1) % STEPS]!, f) - mean) / reach;
  };
}

/**
 * The floor's relief from the survey squeezed onto the grid, metres at each grid point: its small bumps (what differs
 * from the 80 m round a point) and its long rolls (that 80 m against the 400 m round it), each kept to a share and a most.
 */
function relief(survey: (east: number, south: number) => number): Float32Array {
  const { cell, x0, z0, width, depth } = GRID, raw = new Float64Array(width * depth);
  for (let row = 0; row < depth; row++) for (let column = 0; column < width; column++)
    raw[row * width + column] = survey((x0 + column * cell) * SQUEEZE, (z0 + row * cell) * SQUEEZE) / SQUEEZE;
  // A summed table gives each point the mean of the square round it.
  const table = new Float64Array((width + 1) * (depth + 1));
  for (let row = 0; row < depth; row++) for (let column = 0; column < width; column++)
    table[(row + 1) * (width + 1) + column + 1] = raw[row * width + column]! + table[row * (width + 1) + column + 1]! + table[(row + 1) * (width + 1) + column]! - table[row * (width + 1) + column]!;
  const mean = (column: number, row: number, reach: number): number => {
    const c0 = Math.max(0, column - reach), c1 = Math.min(width, column + reach + 1), r0 = Math.max(0, row - reach), r1 = Math.min(depth, row + reach + 1);
    return (table[r1 * (width + 1) + c1]! - table[r0 * (width + 1) + c1]! - table[r1 * (width + 1) + c0]! + table[r0 * (width + 1) + c0]!) / ((c1 - c0) * (r1 - r0));
  };
  const near = Math.round(40 / cell), far = Math.round(200 / cell), out = new Float32Array(width * depth);
  const kept = (value: number, share: number, most: number): number => Math.max(-most, Math.min(most, value * share));
  for (let row = 0; row < depth; row++) for (let column = 0; column < width; column++) {
    const local = mean(column, row, near);
    out[row * width + column] = kept(raw[row * width + column]! - local, RELIEF.bumps[0], RELIEF.bumps[1]) + kept(local - mean(column, row, far), RELIEF.rolls[0], RELIEF.rolls[1]);
  }
  return out;
}
/** The survey's relief on the floor: its small bumps and its long rolls, each as [share kept, most metres]. */
const RELIEF = { bumps: [0.6, 3], rolls: [2, 10] } as const;

/**
 * The floor's hills, each set down for a reason: to stand beside a road and make a pass of it, to hide a camp until a
 * captain tops it, to give a knoll to look out from. Centre, radius and height; all walked over. From eye level an
 * airless plain has no trees to break it, so its hills are what gives a walk its near and its far.
 */
const HILLS: readonly (readonly [x: number, z: number, radius: number, height: number])[] = [
  // South: a knoll behind the pump station, one east of the Landing's road, the south-west's high ground.
  [-140, 540, 80, 16], [170, 620, 70, 14], [-330, 560, 90, 18], [120, 500, 50, 9],
  // West: either side of the camp's road, and the far ground past the boulder field.
  [-380, -100, 70, 16], [-640, 60, 70, 15], [-520, 190, 85, 20], [-620, 420, 70, 16],
  // North: between the camp and the old port, and under the mountain's north side.
  [-420, -420, 75, 16], [-160, -330, 70, 15], [60, -330, 60, 13], [-200, -620, 80, 17], [330, -560, 65, 14],
  // East: between the mountain and the trench, and past the trench under the Steps.
  [360, 20, 60, 14], [590, 120, 60, 14], [600, -120, 70, 16], [560, 420, 70, 15], [480, 600, 60, 13],
];

// ---- shaping ----------------------------------------------------------------------------------------------------

/** How much of a rise's level top (x, z) has: 1 on the top, falling to 0 across its skirt. */
function risen({ at, across, deep, skirt, bluff }: Rise, x: number, z: number): number {
  const dx = x - at[0], dz = z - at[1], d = Math.hypot(dx / across, dz / deep);
  if (d <= 1) return 1;
  // Metres beyond the top's edge along the line from its middle.
  const beyond = Math.hypot(dx, dz) * (1 - 1 / d);
  let fall = skirt;
  if (bluff) {
    const from = Math.abs(((Math.atan2(dz, dx) / DEGREE - bluff.bearing) % 360 + 540) % 360 - 180);
    fall = lerp(skirt, bluff.skirt, smooth(1.5 - from / bluff.half));
  }
  return 1 - smooth(beyond / fall);
}

type Point = readonly [x: number, z: number, y: number];
/** Lays a road along `points` (each with its height): level across its width, eased into the ground over `blend` beside it. */
function road(heights: Float32Array, points: readonly Point[], width: number, blend: number): void {
  const { cell, x0, z0, width: columns, depth } = GRID, reach = width / 2 + blend;
  const near = new Float32Array(heights.length).fill(Infinity), level = new Float32Array(heights.length);
  for (let i = 1; i < points.length; i++) {
    const [ax, az, ay] = points[i - 1]!, [bx, bz, by] = points[i]!, dx = bx - ax, dz = bz - az, length2 = dx * dx + dz * dz || 1;
    const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - x0) / cell)), c1 = Math.min(columns - 1, Math.ceil((Math.max(ax, bx) + reach - x0) / cell));
    const r0 = Math.max(0, Math.floor((Math.min(az, bz) - reach - z0) / cell)), r1 = Math.min(depth - 1, Math.ceil((Math.max(az, bz) + reach - z0) / cell));
    for (let row = r0; row <= r1; row++) for (let column = c0; column <= c1; column++) {
      const x = x0 + column * cell, z = z0 + row * cell, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2));
      const away = Math.hypot(x - (ax + dx * t), z - (az + dz * t)), index = row * columns + column;
      if (away < near[index]!) { near[index] = away; level[index] = lerp(ay, by, t); }
    }
  }
  for (let i = 0; i < heights.length; i++)
    if (near[i]! < reach) heights[i] = lerp(level[i]!, heights[i]!, smooth((near[i]! - width / 2) / blend));
}

/** The boulder field's scatter: hummocks (a centre, a radius and a height) and blocks (a centre, a half-size and a height), none crowding another. */
function boulders(): { hummocks: readonly [number, number, number, number][]; blocks: readonly [number, number, number, number][] } {
  const next = stream(BOULDERS.seed), hummocks: [number, number, number, number][] = [], blocks: [number, number, number, number][] = [];
  const spot = (): Spot => {
    const a = next() * TAU, r = Math.sqrt(next());
    return [BOULDERS.at[0] + Math.cos(a) * r * BOULDERS.across, BOULDERS.at[1] + Math.sin(a) * r * BOULDERS.deep];
  };
  for (let tries = 0; blocks.length < BOULDERS.blocks && tries < 400; tries++) {
    const [x, z] = spot(), half = 3 + next() * 3.5, height = 2.5 + next() * 3;
    // Blocks keep a clear way between them, and the place's own middle clear for its mast.
    if (Math.hypot(x - BOULDERS.at[0], z - BOULDERS.at[1]) < 22 || blocks.some(([bx, bz, bh]) => Math.hypot(x - bx, z - bz) < half + bh + 12)) continue;
    blocks.push([x, z, half, height]);
  }
  for (let tries = 0; hummocks.length < BOULDERS.hummocks && tries < 800; tries++) {
    const [x, z] = spot(), radius = 8 + next() * 14;
    if (blocks.some(([bx, bz, bh]) => Math.hypot(x - bx, z - bz) < radius + bh + 6)) continue;
    hummocks.push([x, z, radius, radius * (0.25 + next() * 0.2)]);
  }
  return { hummocks, blocks };
}

let pocked: readonly Pock[] | undefined;
/** The floor's pocks, each clear of every road, place and landform that has its own shape. The same for every caller. */
function pocks(): readonly Pock[] {
  if (pocked) return pocked;
  const next = stream(POCKS.seed), found: Pock[] = [], [least, most] = POCKS.radius;
  const lines = [...FLAGGED, TRAIL.line].map(line => ({ line, clear: 3 })).concat([{ line: TRENCH.line, clear: TRENCH.fordLip }], RIDGES.map(ridge => ({ line: ridge.line, clear: Math.max(ridge.back, ridge.face) })))
    .map(each => ({ ...each, box: [Math.min(...each.line.map(p => p[0])), Math.min(...each.line.map(p => p[1])), Math.max(...each.line.map(p => p[0])), Math.max(...each.line.map(p => p[1]))] as const }));
  for (let tries = 0; found.length < POCKS.count && tries < POCKS.count * 40; tries++) {
    // Most are small: a few broad ones among many a few strides across.
    const a = next() * TAU, r = Math.sqrt(next()) * POCKS.within, x = Math.cos(a) * r, z = Math.sin(a) * r, radius = least + (most - least) * next() ** 2, fresh = next();
    const reach = radius * POCKS.reach, steps = stepped(a);
    if (r + reach > rimFoot(a) - lerp(RIM.talus, steps.reach, steps.share) - 65) continue;
    if (x + reach > MOUNTAIN.box[0] && x - reach < MOUNTAIN.box[2] && z + reach > MOUNTAIN.box[1] && z - reach < MOUNTAIN.box[3] && mountain(x, z) > -reach) continue;
    if (found.some(([px, pz, other]) => Math.hypot(x - px, z - pz) < (radius + other) * 1.3)) continue;
    if (CRATERS.some(([cx, cz, other]) => Math.hypot(x - cx, z - cz) < other * 1.8 + reach)) continue;
    if (HILLS.some(([hx, hz, other]) => Math.hypot(x - hx, z - hz) < other * 1.1 + reach)) continue;
    if (Math.hypot((x - BOULDERS.at[0]) / (BOULDERS.across + 25 + reach), (z - BOULDERS.at[1]) / (BOULDERS.deep + 25 + reach)) < 1) continue;
    if (Object.values(PLACES).some(([px, pz]) => Math.hypot(x - px, z - pz) < POCKS.place + reach)) continue;
    if (PONDS.some(([px, pz, other]) => Math.hypot(x - px, z - pz) < other * 1.3 + POND.margin + POND.shore + reach)) continue;
    if ([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([i, j]) => RISES.some(rise => risen(rise, x + i! * reach, z + j! * reach) > 0))) continue;
    if (lines.some(({ line, clear, box }) => x > box[0] - clear - reach && x < box[2] + clear + reach && z > box[1] - clear - reach && z < box[3] + clear + reach && off(line, x, z).away < clear + reach)) continue;
    found.push([x, z, radius, fresh]);
  }
  return pocked = found;
}

/**
 * The walked grid, held to the grid file's whole centimetres as its readers will see it, so the drawn pack and the
 * walked file are the same ground.
 */
export async function buildTerrain(): Promise<Terrain> {
  const survey = await surveyed(), sway = rimSway(survey), small = relief(survey), field = boulders();
  const { cell, x0, z0, width, depth } = GRID, heights = new Float32Array(width * depth);
  // Each line feature is looked at only within its own reach of the ground.
  type Reach = readonly [number, number, number, number];
  const reachOf = (line: readonly Spot[], pad: number): Reach => [
    Math.min(...line.map(p => p[0])) - pad, Math.min(...line.map(p => p[1])) - pad, Math.max(...line.map(p => p[0])) + pad, Math.max(...line.map(p => p[1])) + pad];
  const within = ([a, b, c, d]: Reach, x: number, z: number): boolean => x >= a && x <= c && z >= b && z <= d;
  const ridgeReach = RIDGES.map(ridge => reachOf(ridge.line, Math.max(ridge.back, ridge.face)));
  const trenchReach = reachOf(TRENCH.line, TRENCH.fordLip + TRENCH.fordReach * 1.4), trailReach = reachOf(TRAIL.line, TRAIL.lip);
  const fieldReach: Reach = [BOULDERS.at[0] - BOULDERS.across - 25, BOULDERS.at[1] - BOULDERS.deep - 25, BOULDERS.at[0] + BOULDERS.across + 25, BOULDERS.at[1] + BOULDERS.deep + 25];
  for (let row = 0; row < depth; row++) for (let column = 0; column < width; column++) {
    const x = x0 + column * cell, z = z0 + row * cell, r = Math.hypot(x, z), a = Math.atan2(z, x);
    // The floor: the survey's relief, fading out before the rim's talus and its Steps.
    const foot = rimFoot(a), steps = stepped(a), edge = foot - lerp(RIM.talus, steps.reach, steps.share);
    let height = small[row * width + column]! * (1 - smooth((r - (edge - 65)) / 60));
    for (const [i, [hx, hz, radius, tall]] of HILLS.entries()) {
      if (Math.abs(x - hx) > radius * 1.35 || Math.abs(z - hz) > radius * 1.35) continue;
      // No hill is round: its outline swells and pinches by bearing, each its own way.
      const bearing = Math.atan2(z - hz, x - hx), d = Math.hypot(x - hx, z - hz) / (radius * (1 + 0.2 * Math.sin(2 * bearing + i * 1.7) + 0.1 * Math.sin(3 * bearing + i * 0.9)));
      if (d < 1) height += tall * 0.5 * (1 + Math.cos(Math.PI * d));
    }
    for (const [i, ridge] of RIDGES.entries()) {
      if (!within(ridgeReach[i]!, x, z)) continue;
      const { away, t, side } = off(ridge.line, x, z), half = side === ridge.scarp ? ridge.face : ridge.back;
      if (away < half) height += ridge.height * (0.8 + 0.2 * Math.sin(t * 9 + ridge.height)) * 0.5 * (1 + Math.cos(Math.PI * away / half)) * smooth(Math.min(t, 1 - t) * 6);
    }
    // The mountain stands through the floor, its rock bare of the floor's relief.
    const rock = within(MOUNTAIN.box, x, z) && mountain(x, z) > height;
    if (rock) height = mountain(x, z);
    // The rises level the ground they stand on.
    for (const rise of RISES) { const m = risen(rise, x, z); if (m > 0) height = Math.max(height, lerp(height, rise.height, m)); }
    // The trench and the trail are cut into the floor.
    if (within(trenchReach, x, z)) {
      const { away, t } = off(TRENCH.line, x, z);
      let ford = 0;
      for (const [fx, fz] of TRENCH.fords) ford = Math.max(ford, smooth(1.4 - Math.hypot(x - fx, z - fz) / TRENCH.fordReach));
      const lip = lerp(TRENCH.lip, TRENCH.fordLip, ford);
      if (away < lip) height -= TRENCH.deep * smooth(Math.min(t, 1 - t) / TRENCH.ends) * (1 - smooth((away - TRENCH.floor) / (lip - TRENCH.floor)));
    }
    if (!rock && within(trailReach, x, z)) {
      const { away, t } = off(TRAIL.line, x, z);
      if (away < TRAIL.lip) height -= TRAIL.deep * smooth(Math.min(t, 1 - t) * 12) * (1 - smooth((away - TRAIL.floor) / (TRAIL.lip - TRAIL.floor)));
    }
    if (within(fieldReach, x, z)) {
      for (const [hx, hz, radius, tall] of field.hummocks) {
        const d = Math.hypot(x - hx, z - hz);
        if (d < radius) height += tall * 0.5 * (1 + Math.cos(Math.PI * d / radius));
      }
      for (const [bx, bz, half, tall] of field.blocks) {
        // A flat top with sides that fall in two metres: a block to jump onto, never to walk up.
        const d = Math.max(Math.abs(x - bx), Math.abs(z - bz));
        if (d < half + 2) height += tall * (1 - smooth((d - half) / 2));
      }
    }
    // Craters run together where they overlap: the deepest bowl there, and a lip only outside every bowl.
    let bowl = 0, lip = 0, inside = false;
    for (const [cx, cz, radius] of CRATERS) {
      const d = Math.hypot(x - cx, z - cz) / radius;
      if (d < 1) { inside = true; bowl = Math.min(bowl, -0.2 * radius * (1 - d * d)); }
      else if (d < 1.8) lip = Math.max(lip, radius * 0.035 * Math.exp(-(((d - 1) / 0.28) ** 2)));
    }
    height += inside ? bowl : lip;
    // The rim rises from its talus outward; inside it the floor keeps its own hollows.
    heights[row * width + column] = r > edge ? Math.max(height, rim(r, a, sway(a))) : height;
  }
  // The pocks are pressed into the finished floor, before the ponds find their levels in it.
  for (const [px, pz, radius] of pocks()) {
    const reach = radius * POCKS.reach;
    for (let row = Math.max(0, Math.ceil((pz - reach - z0) / cell)); row <= Math.min(depth - 1, Math.floor((pz + reach - z0) / cell)); row++)
      for (let column = Math.max(0, Math.ceil((px - reach - x0) / cell)); column <= Math.min(width - 1, Math.floor((px + reach - x0) / cell)); column++) {
        const d = Math.hypot(x0 + column * cell - px, z0 + row * cell - pz) / radius;
        // One curve from the bowl's middle over the rim's crest and out, so a foot never meets a step.
        if (d < POCKS.reach) heights[row * width + column]! += radius * (d < 1 ? POCKS.rim * d * d - POCKS.deep * (1 - d * d) : POCKS.rim * Math.exp(-(((d - 1) / 0.35) ** 2)));
      }
  }
  // The north spur's path: from where the spur's crest meets the crag's flank, round the crag's west side to the saddle.
  {
    const { at } = MOUNTAIN.crag, { from, turn, foot, top: edge, width: wide, blend } = MOUNTAIN.spur, points: Point[] = [], steps = 24;
    const ground = (px: number, pz: number): number => heights[Math.round((pz - z0) / cell) * width + Math.round((px - x0) / cell)]!;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, bearing = (from + turn * t) * DEGREE, out = lerp(foot, edge, t);
      points.push([at[0] + Math.cos(bearing) * out, at[1] + Math.sin(bearing) * out, 0]);
    }
    const start = ground(points[0]![0], points[0]![1]), end = ground(points[steps]![0], points[steps]![1]);
    road(heights, points.map(([px, pz], i) => [px, pz, lerp(start, end, i / steps)] as const), wide, blend);
  }
  // The crag's path: round it from the saddle's side to the top's edge, rising from the crest it leaves to the top.
  {
    const { at, profile } = MOUNTAIN.crag, { from, turn, foot, top: edge, width: wide, blend } = MOUNTAIN.path, points: Point[] = [], steps = 32;
    const ground = (px: number, pz: number): number => heights[Math.round((pz - z0) / cell) * width + Math.round((px - x0) / cell)]!;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, bearing = (from + turn * t) * DEGREE, out = lerp(foot, edge, t);
      points.push([at[0] + Math.cos(bearing) * out, at[1] + Math.sin(bearing) * out, 0]);
    }
    const start = ground(points[0]![0], points[0]![1]), top = profile[0][1];
    road(heights, points.map(([px, pz], i) => [px, pz, lerp(start, top, i / steps)] as const), wide, blend);
  }
  // The ponds lie level, each in the lowest of its own ground, with a shore down to it.
  for (const [n, [px, pz, radius]] of PONDS.entries()) {
    const reach = radius * 1.3 + POND.margin + POND.shore, c0 = Math.ceil((px - reach - x0) / cell), c1 = Math.floor((px + reach - x0) / cell), r0 = Math.ceil((pz - reach - z0) / cell), r1 = Math.floor((pz + reach - z0) / cell);
    const each = (visit: (i: number, beyond: number) => void): void => {
      for (let row = r0; row <= r1; row++) for (let column = c0; column <= c1; column++) {
        const dx = x0 + column * cell - px, dz = z0 + row * cell - pz;
        visit(row * width + column, Math.hypot(dx, dz) - pondRim(n, radius, Math.atan2(dz, dx)));
      }
    };
    let level = Infinity;
    each((i, beyond) => { if (beyond < 0) level = Math.min(level, heights[i]!); });
    level = Math.round((level - POND.sunk) / TERRAIN_UNIT) * TERRAIN_UNIT;
    each((i, beyond) => { heights[i] = lerp(level, heights[i]!, smooth((beyond - POND.margin) / POND.shore)); });
  }
  // The lava tube's bores and chambers under the farm's floor, and the fall that chokes the trench past them; and the
  // old mine's adit, gallery and stopes under the shelf behind the port.
  carveTube(heights, GRID);
  carveMine(heights, GRID);
  for (let i = 0; i < heights.length; i++) heights[i] = Math.round(heights[i]! / TERRAIN_UNIT) * Math.fround(TERRAIN_UNIT);
  const ground: Terrain = { ...GRID, heights };
  // What stands or lies on it: the stones, the pylons' posts, the ponds' glass, the Landing's, the farm's and the
  // claims camp's buildings, the lava tube's roof, the Dark's digs, the fence's yard, the old cable's meters, the old
  // port, the old mine's roof and the peak's post and mast.
  return { ...ground, solids: new Float32Array([...stoneSolids(ground, standing(ground)), ...pylonSolids(ground, marks()), ...pondSolids(ground), ...landingSolids(ground), ...farmSolids(ground), ...tubeSolids(ground), ...wellSolids(ground), ...claimsSolids(ground), ...darkSolids(ground), ...fenceSolids(ground), ...cableSolids(ground), ...portSolids(ground), ...mineSolids(ground), ...peakSolids(ground)]) };
}

// ---- the glass ponds --------------------------------------------------------------------------------------------

/**
 * Ponds of impact glass: where a blow's melt pooled in a hollow and set, black and level, a mirror to the sun and the
 * sky in a land with no water. Each is a clearing: something dark and smooth to come upon among the dust and the
 * stones, and firm footing to fight on. Centre and radius (m); none is round (`pondRim`).
 */
const PONDS: readonly (readonly [x: number, z: number, radius: number])[] = [
  // By the crossroads, in the Thicket, north-east of the mountain (the Mirror, the widest), west under the wall,
  // in the south-west crater's bowl, past the trench, and before the old port.
  [95, 455, 22], [-395, 500, 17], [330, -150, 32], [-560, -20, 20], [-470, 610, 13], [560, -250, 24], [20, -540, 18],
];
/** A pond's bed (m): how far under its lowest ground it lies, the level ground kept past its rim, the shore's width down to it, and its glass's height over the bed. */
const POND = { sunk: 0.3, margin: 3, shore: 9, glass: 0.04 } as const;
/**
 * A pond's shore. Its rim breaks along its whole round in ever smaller bays and points (`ragged`: each wave's share of
 * the radius, its waves round the pond); and at a few bearings a spit of dust runs out over the glass (`spits` of
 * them by turns, each `long` and `wide` metres). A rim of three long waves read as a clean pale-ringed puddle.
 */
const SHORE = { ragged: [[0.035, 9], [0.022, 14], [0.014, 23], [0.008, 37]], spits: [2, 3], long: [2.2, 4.2], wide: 1.4 } as const;
/** How far pond `n`'s rim lies from its middle at bearing `a`. */
function pondRim(n: number, radius: number, a: number): number {
  let r = radius * (1 + 0.16 * Math.sin(2 * a + n * 1.9) + 0.09 * Math.sin(3 * a + n * 0.7) + 0.05 * Math.sin(5 * a + n * 2.3));
  SHORE.ragged.forEach(([share, waves], k) => { r += radius * share * Math.sin(waves * a + n * (1.3 + k * 1.7)); });
  const spits = SHORE.spits[n % SHORE.spits.length]!;
  for (let j = 0; j < spits; j++) {
    // Spread round the pond, never evenly.
    const bearing = (n * 2.39 + j * TAU / spits + 0.6 * Math.sin(n * 3.1 + j)) % TAU, long = lerp(SHORE.long[0], SHORE.long[1], 0.5 + 0.5 * Math.sin(n * 1.7 + j * 2.3));
    const turn = (((a - bearing) % TAU) + TAU * 1.5) % TAU - Math.PI;
    r -= long * Math.exp(-((turn * radius / SHORE.wide) ** 2));
  }
  return r;
}
/** Points round a pond's rim: enough that its smallest bays and its spits keep their shape. */
const POND_ROUND = 360;
/** The ponds as they lie on `terrain`: each one's glass just over its bed. */
const ponds = (terrain: Terrain): Pond[] => PONDS.map(([x, z, radius], n) => ({
  at: [x, z], level: terrainHeight(terrain, x, z) + POND.glass,
  rim: Array.from({ length: POND_ROUND }, (_, k): Spot => { const a = k / POND_ROUND * TAU, r = pondRim(n, radius, a); return [x + Math.cos(a) * r, z + Math.sin(a) * r]; }),
}));
/**
 * The ponds' glass as solids (src/shared/terrain.ts `Terrain.solids`): a body stands on the sheet itself, which takes
 * no dust or print. Each half-metre row of a pond is one strip, from under its bed to the glass's top.
 */
function pondSolids(terrain: Terrain): number[] {
  const out: number[] = [], step = 0.5;
  PONDS.forEach(([px, pz, radius], n) => {
    const reach = radius * 1.3, top = Math.round((terrainHeight(terrain, px, pz) + POND.glass) * 100) / 100;
    const inside = (x: number, z: number): boolean => Math.hypot(x - px, z - pz) < pondRim(n, radius, Math.atan2(z - pz, x - px));
    for (let z = Math.floor((pz - reach) / step) * step; z < pz + reach; z += step) {
      let from: number | null = null;
      for (let x = Math.floor((px - reach) / step) * step; x <= px + reach + step; x += step) {
        const glass = x < px + reach && inside(x + step / 2, z + step / 2);
        if (glass && from === null) from = x;
        if (!glass && from !== null) { out.push(from, z, x, z + step, top - 1, top, SOLID.glass); from = null; }
      }
    }
  });
  return out;
}

/**
 * The plan's marks on the ground. The Landing is marked by its own pad, where a captain arrives: no mast stands on it,
 * nor on the pump station, the farm or the claims camp now that their own buildings do.
 */
function marks(): TerrainMarks {
  const { LANDING: _pad, ...marked } = PLACES;
  return { places: marked, flagged: FLAGGED, built: ["PUMP_STATION", "FARM", "CLAIMS_CAMP", "THE_DARK", "OLD_PORT", "PEAK_POST", "RELAY_MAST"] };
}

// ---- the standing stones ----------------------------------------------------------------------------------------

/**
 * A stand: stones of the kit scattered over an ellipse (its middle, half-widths east-west and north-south), `count` of
 * them, picked among `kinds` by weight, scaled between `scale`'s ends with most near the small end.
 */
interface Stand { at: Spot; across: number; deep: number; count: number; kinds: readonly (readonly [StoneKind, number])[]; scale: readonly [number, number]; seed: number }
/**
 * The stone forest: what stands on the floor the way woods stand in a green country, so a walk has a near and a far,
 * a road has something to pass between, and a camp is come upon rather than seen from a kilometre off. Each stand is
 * set down for its place and is its own kind of wood: a thicket of needles to lose the way in, a palisade of fins, a
 * field of fallen slabs. Between them the plain is open, with a lone stone here and there.
 */
const STANDS: readonly Stand[] = [
  // The Landing's gate: spires either side of the road down from the pad, the first thing a captain walks between.
  { at: [-100, 650], across: 50, deep: 40, count: 6, kinds: [["needle", 3], ["block", 1]], scale: [0.65, 1.1], seed: 11 },
  { at: [115, 610], across: 55, deep: 45, count: 7, kinds: [["needle", 3], ["fin", 1], ["block", 1]], scale: [0.65, 1.15], seed: 12 },
  // The Thicket: the south-west's needle wood, over its hill and down to the ridge.
  { at: [-360, 520], across: 170, deep: 105, count: 64, kinds: [["needle", 5], ["fin", 2], ["block", 1], ["slab", 1]], scale: [0.55, 1.25], seed: 21 },
  // The boulder field's own stone: blocks to jump between and slabs to walk under.
  { at: [-330, 150], across: 150, deep: 100, count: 14, kinds: [["block", 4], ["slab", 2], ["fin", 1]], scale: [0.7, 1.2], seed: 31 },
  // The camp's palisade: fins along its west side, between it and the wall.
  { at: [-645, -260], across: 45, deep: 125, count: 10, kinds: [["fin", 4], ["needle", 1]], scale: [0.7, 1.1], seed: 41 },
  // The Dark: tall needles in the bay's shadow, their tips alone in the sun.
  { at: [-700, -610], across: 90, deep: 75, count: 14, kinds: [["needle", 4], ["slab", 1]], scale: [0.85, 1.4], seed: 51 },
  // The old port's graveyard: fallen slabs either side of its apron.
  { at: [-115, -640], across: 80, deep: 60, count: 9, kinds: [["slab", 3], ["block", 2], ["fin", 1]], scale: [0.7, 1.2], seed: 61 },
  { at: [125, -640], across: 80, deep: 60, count: 8, kinds: [["slab", 3], ["block", 2], ["fin", 1]], scale: [0.7, 1.2], seed: 62 },
  // The Chain's teeth: fins and needles among the craters' rims.
  { at: [365, -365], across: 190, deep: 105, count: 16, kinds: [["fin", 3], ["needle", 2], ["block", 1]], scale: [0.6, 1.1], seed: 71 },
  // The Far Stand, east of the trench under the Steps.
  { at: [625, 280], across: 80, deep: 110, count: 14, kinds: [["needle", 4], ["fin", 1], ["block", 1]], scale: [0.6, 1.2], seed: 81 },
  // The mountain's foothills: a few at the foot of each side.
  { at: [-195, 215], across: 60, deep: 50, count: 6, kinds: [["needle", 3], ["block", 1], ["slab", 1]], scale: [0.6, 1], seed: 91 },
  { at: [250, 70], across: 60, deep: 55, count: 7, kinds: [["needle", 3], ["block", 1], ["slab", 1]], scale: [0.6, 1], seed: 92 },
  { at: [150, -240], across: 60, deep: 50, count: 6, kinds: [["needle", 3], ["block", 1], ["slab", 1]], scale: [0.6, 1], seed: 93 },
  // The Sentinels, between the camp and the old port.
  { at: [-300, -545], across: 110, deep: 70, count: 12, kinds: [["needle", 3], ["fin", 2]], scale: [0.6, 1.2], seed: 101 },
  // The south-east's wood, over its hills.
  { at: [440, 520], across: 105, deep: 85, count: 13, kinds: [["needle", 3], ["fin", 2], ["block", 1]], scale: [0.6, 1.15], seed: 111 },
  // The west's, under the wall.
  { at: [-650, 255], across: 65, deep: 120, count: 10, kinds: [["needle", 2], ["fin", 2], ["slab", 1], ["block", 1]], scale: [0.6, 1.15], seed: 121 },
  // Beside the roads, so each passes between stones somewhere along its way: the farm's first bend, the port road
  // by the Mirror and again north of the Chain, and the camp's road under the west hills.
  { at: [112, 372], across: 70, deep: 50, count: 9, kinds: [["needle", 3], ["fin", 1], ["block", 1]], scale: [0.6, 1.1], seed: 131 },
  { at: [262, -128], across: 55, deep: 70, count: 9, kinds: [["needle", 3], ["slab", 1], ["block", 1]], scale: [0.6, 1.1], seed: 132 },
  { at: [152, -418], across: 55, deep: 60, count: 8, kinds: [["fin", 2], ["needle", 2], ["block", 1]], scale: [0.6, 1.1], seed: 133 },
  { at: [-472, -105], across: 70, deep: 70, count: 9, kinds: [["needle", 3], ["fin", 1], ["block", 1]], scale: [0.6, 1.1], seed: 134 },
];
/**
 * Stones set down one by one. The Finger stands north of the crossroads between its roads, the tallest on the floor:
 * the signpost seen from every road, in line with the Landing's road and the mountain behind it.
 */
const SET_STONES: readonly Stone[] = [{ kind: "needle", shape: 0, at: [30, 350], yaw: 0.6, scale: 1.35 }];
/** Lone stones over the rest of the floor: how many, how far each keeps from every other stone (m), and their scale. */
const LONE = { count: 75, apart: 50, within: 700, scale: [0.45, 0.9], seed: 907 } as const;
/**
 * Cobbles strewn along each pond's shore in a few clusters (`clusters` by turns, each of up to `most`), spread `along`
 * metres of it and lying `out` metres past its rim, where the melt's edge rafted them as it set.
 */
const POND_ROCKS = { clusters: [2, 3], most: 4, along: 7, out: [0.6, 2.6], scale: [0.8, 1.35], seed: 301 } as const;
/** What stones keep clear of (m), measured from a stone's own rock: roads, the haul trail, the trench's lips, each place, and ground steeper than `slope` (degrees). */
const CLEAR = { road: 9, trail: 6, trench: 18, place: 36, slope: 18, height: 26 } as const;

/** Tycho's stones, each on ground that holds it and clear of every road and place. The same for every caller. */
function standing(terrain: Terrain): Stone[] {
  const stones: Stone[] = [], reaches: number[] = [], steep = Math.tan(CLEAR.slope * DEGREE);
  const bounds = (line: readonly Spot[]) => [Math.min(...line.map(p => p[0])), Math.min(...line.map(p => p[1])), Math.max(...line.map(p => p[0])), Math.max(...line.map(p => p[1]))] as const;
  const lines = [...FLAGGED.map(line => ({ line, clear: CLEAR.road })), { line: TRAIL.line, clear: CLEAR.trail }, { line: TRENCH.line, clear: CLEAR.trench }].map(each => ({ ...each, box: bounds(each.line) }));
  const fits = (x: number, z: number, reach: number, apart: number, shore: boolean): boolean => {
    // Its rock is most of its reach across; its rubble lies about the rest.
    const core = reach * 0.7;
    if (terrainHeight(terrain, x, z) > CLEAR.height) return false;
    for (let k = 0; k < 5; k++) {
      const a = k * TAU / 4, d = k === 4 ? 0 : core;
      if (terrainSlope(terrain, x + Math.cos(a) * d, z + Math.sin(a) * d) > steep) return false;
    }
    if (RISES.some(rise => risen(rise, x, z) > 0)) return false;
    if (Object.values(PLACES).some(([px, pz]) => Math.hypot(x - px, z - pz) < CLEAR.place + core)) return false;
    if (!shore && PONDS.some(([px, pz, radius]) => Math.hypot(x - px, z - pz) < radius * 1.3 + POND.shore + core)) return false;
    for (const { line, clear, box } of lines) {
      const pad = clear + core;
      if (x < box[0] - pad || z < box[1] - pad || x > box[2] + pad || z > box[3] + pad) continue;
      if (off(line, x, z).away < pad) return false;
    }
    return !stones.some((other, i) => Math.hypot(x - other.at[0], z - other.at[1]) < Math.max(apart, (reach + reaches[i]!) * 0.7));
  };
  const stand = (next: () => number, kinds: Stand["kinds"], scale: readonly [number, number], spot: () => Spot, count: number, apart: number, shore = false): void => {
    const total = kinds.reduce((sum, [, weight]) => sum + weight, 0);
    for (let made = 0, tries = 0; made < count && tries < count * 60; tries++) {
      const [x, z] = spot();
      let pick = next() * total, kind = kinds[0]![0];
      for (const [name, weight] of kinds) { if (pick < weight) { kind = name; break; } pick -= weight; }
      const stone: Stone = { kind, shape: Math.floor(next() * STONE_SHAPES[kind]), at: [Math.round(x * 2) / 2, Math.round(z * 2) / 2], yaw: Math.round(next() * 64) / 64 * TAU, scale: Math.round(lerp(scale[0], scale[1], next() ** 1.6) * 100) / 100 };
      const reach = stoneReach(stone);
      if (!fits(stone.at[0], stone.at[1], reach, apart, shore)) continue;
      stones.push(stone); reaches.push(reach); made++;
    }
  };
  for (const stone of SET_STONES) {
    const reach = stoneReach(stone);
    if (!fits(stone.at[0], stone.at[1], reach, 0, false)) throw new Error(`Tycho: the ${stone.kind} set at (${stone.at.join(", ")}) stands on a road, a place or ground that will not hold it`);
    stones.push(stone); reaches.push(reach);
  }
  for (const { at, across, deep, count, kinds, scale, seed } of STANDS) {
    const next = stream(seed);
    stand(next, kinds, scale, () => { const a = next() * TAU, r = Math.sqrt(next()); return [at[0] + Math.cos(a) * r * across, at[1] + Math.sin(a) * r * deep]; }, count, 0);
  }
  const next = stream(LONE.seed);
  stand(next, [["needle", 3], ["fin", 2], ["slab", 1], ["block", 2]], LONE.scale, () => { const a = next() * TAU, r = Math.sqrt(next()) * LONE.within; return [Math.cos(a) * r, Math.sin(a) * r]; }, LONE.count, LONE.apart);
  PONDS.forEach(([px, pz, radius], n) => {
    const rafted = stream(POND_ROCKS.seed + n);
    for (let c = 0; c < POND_ROCKS.clusters[n % POND_ROCKS.clusters.length]!; c++) {
      const centre = rafted() * TAU;
      stand(rafted, [["cobble", 1]], POND_ROCKS.scale, () => {
        const a = centre + (rafted() - 0.5) * POND_ROCKS.along / radius, r = pondRim(n, radius, a) + lerp(POND_ROCKS.out[0], POND_ROCKS.out[1], rafted());
        return [px + Math.cos(a) * r, pz + Math.sin(a) * r];
      }, 1 + Math.floor(rafted() * POND_ROCKS.most), 0, true);
    }
  });
  return stones;
}

// ---- the ground's paint -----------------------------------------------------------------------------------------

/** Smooth noise in 0 … 1 over lattice `cell` metres, its own for each `seed`. */
function noise(x: number, z: number, cell: number, seed: number): number {
  const hash = (i: number, j: number): number => {
    let n = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed, 1274126177);
    n = Math.imul(n ^ (n >>> 13), 1103515245);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const u = x / cell, v = z / cell, i = Math.floor(u), j = Math.floor(v), a = smooth(u - i), b = smooth(v - j);
  return lerp(lerp(hash(i, j), hash(i + 1, j), a), lerp(hash(i, j + 1), hash(i + 1, j + 1), a), b);
}

/**
 * The ground's paint by place, a gain on the regolith's colour: broad tones, as a painter lays a landscape in before
 * its detail. The floor's dust drifts lighter and darker in patches a few hundred metres across, a breath warmer
 * here and cooler there, never far from grey. Rock shows where the ground is too steep to hold dust: darker, in
 * level bands down a cliff. A summit is pale. A crater's bowl is dark and its rim bright with what the blow threw
 * out; a fresh pock has a pale splash round it. Feet have packed a pale track along every flagged road, and the
 * machines' haul trail is a dark rut.
 */
const TONES = {
  // The dust's patches (metres across, share of its value), its finer mottle and its drift from warm to cool.
  patches: [280, 0.2], mottle: [60, 0.08], drift: [360, 0.035],
  // Rock: the slopes it comes in between (degrees), whole before the ground is too steep to stand on (50°), so the
  // dust gives way to rock before the face and the face's edge never shows as the grid's teeth.
  rock: { from: 26, to: 42 },
  // A summit's pallor: the heights it comes in between, and its gain.
  summit: { from: 45, to: 135, gain: 1.2 },
  crater: { bowl: 0.86, rim: 1.12 },
  // A pock: its bowl's gain, its rim's lift, a fresh one's further lift, and how much further (radii) a fresh one's splash reaches.
  pock: { bowl: 0.84, rim: 0.1, splash: 0.2, halo: 1.6 },
  road: { half: 1.6, fade: 2.4, gain: [1.18, 1.17, 1.14] },
  trail: { half: 2.2, fade: 2.5, gain: 0.8 },
} as const;
function groundTone(terrain: Terrain): (x: number, z: number) => readonly [number, number, number] {
  const out: [number, number, number] = [1, 1, 1], reach = TONES.road.half + TONES.road.fade;
  const bounds = (line: readonly Spot[], pad: number) => [Math.min(...line.map(p => p[0])) - pad, Math.min(...line.map(p => p[1])) - pad, Math.max(...line.map(p => p[0])) + pad, Math.max(...line.map(p => p[1])) + pad] as const;
  const roads = FLAGGED.map(line => ({ line, box: bounds(line, reach) })), trail = { line: TRAIL.line, box: bounds(TRAIL.line, TONES.trail.half + TONES.trail.fade) };
  const inside = (box: readonly [number, number, number, number], x: number, z: number) => x >= box[0] && z >= box[1] && x <= box[2] && z <= box[3];
  return (x, z) => {
    // The slope over two grid points either way: a rib a point wide never flickers between rock and dust.
    const e = 2 * terrain.cell, height = terrainHeight(terrain, x, z);
    const slope = Math.hypot(terrainHeight(terrain, x + e, z) - terrainHeight(terrain, x - e, z), terrainHeight(terrain, x, z + e) - terrainHeight(terrain, x, z - e)) / (2 * e);
    let value = 1 + TONES.patches[1] * (noise(x, z, TONES.patches[0], 11) - 0.5) + TONES.mottle[1] * (noise(x, z, TONES.mottle[0], 23) - 0.5);
    value *= lerp(1, TONES.summit.gain, smooth((height - TONES.summit.from) / (TONES.summit.to - TONES.summit.from)));
    for (const [cx, cz, radius] of CRATERS) {
      const d = Math.hypot(x - cx, z - cz) / radius;
      if (d > 1.6) continue;
      // Dark in the bowl, bright on the rim and a little way out.
      value *= lerp(TONES.crater.bowl, 1, smooth((d - 0.6) / 0.3)) * lerp(1, TONES.crater.rim, smooth((d - 0.8) / 0.2) * (1 - smooth((d - 1.05) / 0.5)));
    }
    for (const [cx, cz, radius, fresh] of pocks()) {
      const far = radius * (1.6 + TONES.pock.halo * fresh), dx = x - cx, dz = z - cz;
      if (dx > far || dx < -far || dz > far || dz < -far) continue;
      const d = Math.hypot(dx, dz) / radius;
      // A shade in the bowl; a pale rim, and round a fresh one the pale splash of what it threw out.
      value *= lerp(TONES.pock.bowl, 1, smooth((d - 0.4) / 0.5)) * (1 + (TONES.pock.rim + TONES.pock.splash * fresh * fresh) * smooth((d - 0.7) / 0.3) * (1 - smooth((d - 1) * radius / (far - radius))));
    }
    const warm = TONES.drift[1] * (noise(x, z, TONES.drift[0], 37) - 0.5);
    out[0] = value * (1 + warm); out[1] = value; out[2] = value * (1 - warm);
    let track = 0;
    for (const road of roads) if (inside(road.box, x, z)) track = Math.max(track, 1 - smooth((off(road.line, x, z).away - TONES.road.half) / TONES.road.fade));
    for (let k = 0; k < 3; k++) out[k] = out[k]! * lerp(1, TONES.road.gain[k]!, track);
    if (inside(trail.box, x, z)) {
      const rut = 1 - smooth((off(trail.line, x, z).away - TONES.trail.half) / TONES.trail.fade);
      for (let k = 0; k < 3; k++) out[k] = out[k]! * lerp(1, TONES.trail.gain, rut);
    }
    // Rock where dust does not lie, coming in as the ground steepens: the stones' and the cliffs' own rock, in the
    // cliffs' beds, so a slope turns to the face above it without a seam. It darkens the floor's own paint rather than
    // replacing it: laid over it, a slope lost its patches and pocks and read as a plain sheet under the pocked floor.
    const { from, to } = TONES.rock, rock = smooth((slope - Math.tan(from * DEGREE)) / (Math.tan(to * DEGREE) - Math.tan(from * DEGREE)));
    if (rock > 0) {
      const band = cliffValue(x, height, z);
      for (let k = 0; k < 3; k++) out[k] = out[k]! * lerp(1, ROCK_TONE[k]! * band, rock);
    }
    return out;
  };
}

/** The rim as the plan draws it: its cliff's foot and its crest by bearing. Its wall stands where the walked ground ends (build/terrain/wall.ts `standOn`). */
const RIM_PLAN: Rim = { foot: rimFoot, crest: a => rimFoot(a) + RIM.cliff };

/**
 * The drawn ground, pack `id` (build/terrain/pack.ts), painted by place, with its stones standing on it, the Landing's
 * buildings on their rise (build/terrain/landing.ts) and the plan's places and flagged roads marked. Past the cliff's
 * foot the rim's wall is drawn in the grid's place.
 */
export async function generateTerrain(id: AssetId) {
  const terrain = await buildTerrain(), rim = standOn(terrain, RIM_PLAN), tone = groundTone(terrain);
  return [
    ...terrainDocuments(id, terrain, { marks: marks(), tone, ponds: ponds(terrain), drawn: (x, z) => !behindWall(rim, x, z) }),
    ...wallDocuments(id, terrain, rim), stoneDocument(id, terrain, standing(terrain)),
    ...landingDocuments(id, terrain), ...farmDocuments(id, terrain), ...tubeDocuments(id, terrain, tone), ...wellDocuments(id, terrain), ...claimsDocuments(id, terrain), ...darkDocuments(id, terrain),
    ...fenceDocuments(id, terrain), ...cableDocuments(id, terrain), ...portDocuments(id, terrain), ...mineDocuments(id, terrain, tone),
    ...peakDocuments(id, terrain),
  ];
}
