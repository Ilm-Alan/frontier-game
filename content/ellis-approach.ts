import { axisAngle, lookRotation, multiply, normalize, type Quat, type Vec3 } from "../src/shared/flight";
import { random } from "../src/shared/random";

// The first flight, Ellis Yard to Faraday, runs 4.2 km north-east and down (Earth curves away under it; the yard is 3.0
// km up, Faraday 3.5), and nothing in orbit lines up with it. Offsets are in Faraday's axes (+y up from Earth, −z north,
// +x east); rotations are composed onto Faraday's attitude, as content/systems/sol.ts places them.
const FARADAY_ATTITUDE: Quat = [-0.10053306, 0.89814699, -0.2862449, 0.31825924];

/**
 * The Split Booster: 2.2 km off the line's side away from the sun and 300 m under it, halfway out, across the line from the
 * greenhouse. Seen from the line but found only by turning off to it: its discovery reach stays clear of the line, the
 * yard's marker rings and Earth's Warp arrival.
 */
export const ELLIS_BOOSTER_OFFSET: Vec3 = [-3113, -938, -338];
/** Turned as it came apart: its stage's axis follows nothing, neither the line nor the station nor any place. */
export const ELLIS_BOOSTER_ROTATION = multiply(FARADAY_ATTITUDE, multiply(axisAngle([0, 1, 0], 0.36), axisAngle([0, 0, 1], 1.0)));
/**
 * The Tethered Greenhouse: a kilometre off the sun side and 650 m under the line, dark against Earth, its one window
 * turned up to the line. Under halfway out, so it is found from the line flown by hand and never from Earth's Warp arrival.
 */
export const ELLIS_GREENHOUSE_OFFSET: Vec3 = [-935, -1278, 2208];
export const ELLIS_GREENHOUSE_ROTATION = multiply(FARADAY_ATTITUDE, lookRotation([-1450, 520, -570]));

/** The booster's breakup pieces' models (build/space/landmarks/booster-debris.ts), each about a metre across before its size. */
export const BOOSTER_DEBRIS_MODELS = ["booster-debris-panel", "booster-debris-shard", "booster-debris-frame", "booster-debris-strake", "booster-debris-bottle"] as const;
export type BoosterDebrisModel = (typeof BOOSTER_DEBRIS_MODELS)[number];
/** One piece: `offset` and its turning `axis` in Faraday's axes, `size` metres across, `rotation` at time 0 (onto Faraday's attitude), turning `rate` rad/s. */
export interface DebrisPiece { model: BoosterDebrisModel; offset: Vec3; size: number; rotation: Quat; axis: Vec3; rate: number }

/**
 * Where the stage's breakup has drifted: along its orbit (a descending pass heading 113°, east-south-east, 63° across
 * the line), not down the route. Pieces thrown back dropped a little lower and ran ahead, pieces thrown forward rose
 * and fell behind, so the cloud is a long thin streak tilted through the stage, lumped in knots where pieces left
 * together and thinning to strays between them. Sizes fall off as a power law (many door-sized scraps, a few sheets
 * the size of a ship); each tumbles slowly about its own fixed axis, smaller ones faster. Nothing is lit: dead
 * hardware stays dead. None of it collides, so nothing in it is a moving solid.
 */
export const BOOSTER_DEBRIS: readonly DebrisPiece[] = (() => {
  const ORBIT: Vec3 = [Math.sin(113 * Math.PI / 180), 0, -Math.cos(113 * Math.PI / 180)];
  const ACROSS: Vec3 = normalize([ORBIT[2], 0, -ORBIT[0]]);
  /** Metres the streak falls per metre ahead along the orbit: its trailing arm climbs away north-west, its leading arm comes down to the line's height far off on the sun side. */
  const TILT = 0.22;
  /** Knots: where along the orbit (m from the stage), how many pieces and how far they spread (m, along the orbit; half of it across and a third up). */
  const KNOTS: readonly [number, number, number][] = [
    [-1380, 26, 130], [-930, 64, 100], [-560, 30, 60], [-140, 44, 70], [90, 90, 60], [420, 40, 40], [760, 80, 110], [1230, 50, 80], [1640, 22, 50], [2050, 24, 120],
  ];
  const STRAYS = 130, STRAY_FROM = -1700, STRAY_TO = 2300;
  const rand = random("ellis-booster-debris");
  const normal = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  const pieces: DebrisPiece[] = [];
  const piece = (along: number, across: number, up: number) => {
    // Pareto sizes from 1.4 m (exponent 1.25), capped at 22 m: the stage was 70 m across, so its skin came away in big sheets too.
    const s = Math.min(22, 1.4 * (1 - rand()) ** (-1 / 1.25)), turn = rand();
    // Large pieces are skin and frame; the bottles and scraps stay small.
    const model = s > 4 ? BOOSTER_DEBRIS_MODELS[Math.floor(rand() * 3)]! : BOOSTER_DEBRIS_MODELS[Math.floor(rand() * BOOSTER_DEBRIS_MODELS.length)]!;
    const offset: Vec3 = [
      ELLIS_BOOSTER_OFFSET[0] + ORBIT[0] * along + ACROSS[0] * across,
      ELLIS_BOOSTER_OFFSET[1] - TILT * along + up,
      ELLIS_BOOSTER_OFFSET[2] + ORBIT[2] * along + ACROSS[2] * across,
    ];
    const axis = normalize([normal(), normal(), normal()]);
    const start = normalize([normal(), normal(), normal()]);
    pieces.push({
      model, offset, size: Math.round(s * 100) / 100,
      rotation: multiply(FARADAY_ATTITUDE, axisAngle(start, rand() * 2 * Math.PI)), axis,
      rate: (0.03 + 0.1 * turn) / Math.sqrt(Math.max(1, s)),
    });
  };
  for (const [at, count, spread] of KNOTS) for (let i = 0; i < count; i++) piece(at + normal() * spread, normal() * spread / 2, normal() * spread / 3);
  for (let i = 0; i < STRAYS; i++) piece(STRAY_FROM + rand() * (STRAY_TO - STRAY_FROM), normal() * 120, normal() * 70);
  return pieces;
})();
