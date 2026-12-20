import type { ShotHost, ShotSubject } from "../../tools/shot/page/subject";
import type { Quat, Vec3 } from "../../src/engine/math";
import type { Placement, SystemSky, Vec3d } from "../../src/engine/space";
import type { MeshHandle, PackHandle } from "../../src/engine/world";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { bodyHit, SOL, SOL_SKY, SPACE_MODELS, fromLocal, localPoseUp, toSun } from "../../src/shared/space";
import { lookRotation, multiply, rotate } from "../../src/shared/flight";
import { orbitUp } from "../../src/shared/orbit";
import { FARADAY_SHAPE } from "../../src/shared/station-shape";
import { DEPOT_SHAPES, YARD_HOOP } from "../../src/shared/depot-shape";
import type { OrbitalStructure } from "../../src/shared/space";
import { CHASE_BOOM, chaseScale, partRoots, paintTint } from "../../src/client/space/ships";
import { GALAXY_CORE, GALAXY_POLE, galacticDirection } from "../../src/shared/space-sky";
import { loadFaradayBake, loadStandingBake } from "../../src/client/space/lighting";
import { ELLIS_BOOSTER_OFFSET, ELLIS_GREENHOUSE_OFFSET } from "../../content/ellis-approach";
import { SOL_DEBRIS } from "../../src/client/space/debris";
import { SOL_SPAWNS } from "../../src/shared/fight";
import { BERTH_CARETAKERS, berthCaretakerPose, OUTER_TRANSFER_PLACES, TRANSFER_ICE_OFFSETS, TRANSFER_LANDMARK_ROTATION } from "../../content/outer-transfer";
import { hullRadius, SOL_TRAFFIC, trafficInterest, trafficPose } from "../../src/shared/traffic";
import { CARGO_HANG } from "../../src/client/space/ships";
import { placeGantry, placeKestrel } from "../../content/gantry-kestrel";
import { drawCacheLights } from "../../src/client/space/cache-lights";
import { STANDING_STRUCTURES } from "../../src/shared/standing-structures";
import { MOTION_PACK } from "../../src/shared/station-motion";
import { createStationMotion } from "../../src/client/space/station-motion";
import { createFieldView } from "../../src/client/space/field-view";

interface Placed { pack: string; root: string; at: Placement; tint?: readonly number[]; hull?: string }
interface Shot {
  /** The eye, the point it looks at, and its up (system frame). */
  eye: Vec3d; target: Vec3d; up?: Vec3;
  fovY: number;
  /** What stands in the scene besides the bodies, and where the sun is taken from (the shadows' focus). */
  place: readonly Placed[];
  focus: Vec3d;
  /** An authored comparison sky, without mutating the system's gameplay content. */
  sky?: SystemSky;
  cacheLights?: readonly string[];
  fields?: boolean;
}

const DEG = Math.PI / 180;
const add = (a: Vec3d, b: readonly number[]): Vec3d => [a[0] + b[0]!, a[1] + b[1]!, a[2] + b[2]!];
const sub = (a: Vec3d, b: Vec3d): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: readonly number[], s: number): Vec3 => [a[0]! * s, a[1]! * s, a[2]! * s];
const unit = (a: readonly number[]): Vec3 => scale(a, 1 / Math.hypot(a[0]!, a[1]!, a[2]!));
const cross = (a: readonly number[], b: readonly number[]): Vec3 =>
  [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];

const body = (id: string) => SOL.bodies.find(b => b.id === id)!;
const station = SOL.stations.find(s => s.id === "FARADAY")!;
const poi = (id: string) => SOL.sites.find(p => p.id === id)!;
/** A pose in a station's own axes (+y its up, −z north, +x east): `forward` the nose. */
const atStation = (local: readonly number[], forward: readonly number[], up: readonly number[] = [0, 1, 0], at: OrbitalStructure = station): Placement =>
  ({ position: fromLocal(at, local), rotation: multiply(at.orientation, lookRotation(forward, up)) });
/** A free camera in a station's axes looking from `eye` at `target`. */
const stationCamera = (eye: readonly number[], target: readonly number[], fovDeg: number, at: OrbitalStructure = station): Pick<Shot, "eye" | "target" | "up" | "fovY"> =>
  ({ eye: fromLocal(at, eye), target: fromLocal(at, target), up: rotate(at.orientation, [0, 1, 0]), fovY: fovDeg * DEG });

/**
 * Each depot's review set (`<key>-helm`, `-approach`, `-docked`, `-flyby`, `-side`), every pose in its own axes and scaled
 * by its radius, all from its review bearing: the Works from the south, where Faraday and the rocks lie and its whole
 * flow reads; Highport with the Moon beyond; Deimos from its sunlit side, Mars straight below it; Ellis from its open
 * cradle side, with the family habs behind the work frame. The approach is the establishing
 * shot from 4.5 radii, the helm the close one 120 m off its hull; then held over its first berth, flying past its flank,
 * and a free camera from the side.
 */
function depotShots(): Record<string, Shot> {
  const out: Record<string, Shot> = {};
  for (const [key, id] of [["works", "GANTRY_WORKS"], ["highport", "LUNAR_HIGHPORT"], ["deimos", "DEIMOS_FREEPORT"], ["yard", "ELLIS_YARD"], ["beam", "TYCHO_BEAM"], ["sundown", "SUNDOWN"]] as const) {
    const at = SOL.structures.find(s => s.id === id)!;
    if (at.model === "STATION") continue;
    const shape = DEPOT_SHAPES[at.model], R = shape.radius;
    const place: Placed[] = SPACE_MODELS.depots.roots[at.model].map(root => ({ pack: SPACE_MODELS.depots.pack, root, at: { position: at.position, rotation: at.orientation } }));
    const pose = (local: readonly number[], forward: readonly number[]) => atStation(local, forward, [0, 1, 0], at);
    const toSunHere = rotate([-at.orientation[0], -at.orientation[1], -at.orientation[2], at.orientation[3]], toSun(SOL, at.position));
    // Sundown is seen from its sun side, where its front and its deck are lit.
    const bearing = unit(key === "works" ? [0.35, 0, 0.94] : key === "deimos" ? [toSunHere[0], 0, toSunHere[2]] : key === "yard" ? [0.85, 0, 0.52]
      : key === "sundown" ? [0.55, 0, 0.84] : [0.5, 0, -0.866]);
    const side = [-bearing[2], 0, bearing[0]];
    const helmAt: Vec3 = [bearing[0] * (R + 120), 0.25 * R, bearing[2] * (R + 120)];
    const approachAt: Vec3 = [bearing[0] * 4.5 * R, 1.2 * R, bearing[2] * 4.5 * R];
    const views: Record<string, Placement> = {
      helm: pose(helmAt, [-helmAt[0], -helmAt[1], -helmAt[2]]),
      approach: pose(approachAt, [-approachAt[0], -approachAt[1] * 0.9, -approachAt[2]]),
      docked: pose(shape.berth.position, shape.berth.forward),
      flyby: pose([bearing[0] * 1.1 * R + side[0]! * 0.3 * R, 0.1 * R, bearing[2] * 1.1 * R + side[2]! * 0.3 * R], [-side[0]!, -0.05, -side[2]!]),
    };
    for (const [view, ship] of Object.entries(views)) out[`${key}-${view}`] = { ...chase(ship), place: [...place, ...starter(ship)], focus: ship.position };
    // Keep the port in view while the ship passes tangentially; a forward chase alone looks away from it.
    out[`${key}-flyby`] = { ...out[`${key}-flyby`]!, target: at.position, fovY: 65 * DEG };
    const sideEye = [2.4 * R * (0.6 * bearing[0] + 0.8 * side[0]!), 0.35 * R, 2.4 * R * (0.6 * bearing[2] + 0.8 * side[2]!)];
    out[`${key}-side`] = { ...stationCamera(sideEye, [0, 0, 0], 45, at), place, focus: at.position };
    const fitting = shape.boxes.find(b => b.name === (key === "works" ? "crew-block" : key === "highport" ? "harbour-office" : key === "yard" ? "hoop-cab" : key === "beam" ? "berth-arm"
      : key === "sundown" ? "hall" : "hab-south"))!;
    const hatch: Vec3 = [fitting.center[0], fitting.center[1] - fitting.half[1] + fitting.bevel + 1.3, fitting.center[2] + fitting.half[2]];
    out[`${key}-fittings`] = { ...stationCamera(add(hatch, [3, 1.5, 12]), hatch, 40, at), place, focus: fromLocal(at, hatch) };
    if (key === "yard") {
      const ship = pose(shape.berth.position, shape.berth.forward);
      // Held off the hoop's open bow beside the hull in its clamps; the whole yard from above its sunlit side; as the
      // concept painting stands (b-keel-three-quarter: south of the line, the hoop nearest); the family's hab under the
      // keel from the south-west; the open hangar from the north-east approach; the crane over the hull on the slip out
      // of the Berth's open bay; the hoop and its spacewalker.
      const [hx, hy, hz] = YARD_HOOP.center;
      out["yard-docked"] = { ...stationCamera([hx + 50, 18, 36], [hx - 1, hy, hz], 50, at), place: [...place, ...starter(ship)], focus: ship.position };
      out["yard-above"] = { ...stationCamera([110, 120, 170], [0, -6, 0], 50, at), place: [...place, ...starter(ship)], focus: at.position };
      out["yard-concept"] = { ...stationCamera([132, 6, 112], [-2, -7, 0], 50, at), place, focus: at.position };
      out["yard-family"] = { ...stationCamera([-58, -27, 44], [-22, -25, 0], 50, at), place, focus: at.position };
      out["yard-hangar"] = { ...stationCamera([6, 8, -82], [-32, -1, -24], 50, at), place, focus: at.position };
      out["yard-slip"] = { ...stationCamera([68, 9, 42], [35, 1, 0], 55, at), place, focus: at.position };
      out["yard-bay"] = { ...stationCamera([44, 2, 22], [16, -2, 0], 55, at), place, focus: at.position };
      out["yard-hoop"] = { ...stationCamera([hx + 26, 6, 48], [hx - 1, hy, hz], 55, at), place, focus: at.position };
      out["yard-walker"] = { ...stationCamera([hx + 13, 18, -31], [hx + 3, hy + 10.5, hz - 18.2], 40, at), place, focus: at.position };
    }
    if (key === "works") {
      // The south pour close from below its chain (the crucible's mood); the dish's bowl from in front of it; the shift
      // homes under the keel from the south-west.
      out["works-pour"] = { ...stationCamera([66, -14, 50], [50, -2, 28], 50, at), place, focus: at.position };
      out["works-dish"] = { ...stationCamera([90, 80, 90], [32, 82, 4], 55, at), place, focus: at.position };
      out["works-homes"] = { ...stationCamera([-58, -22, 26], [-40, -15, 0], 50, at), place, focus: at.position };
    }
  }
  return out;
}

/** Earth seen from `distance` metres off its centre, `angle` radians round from the sun toward the station's side. */
function aroundEarth(distance: number, angle: number, lift: number): Vec3d {
  const earth = body("EARTH");
  const sun = toSun(SOL, earth.position), side = unit(cross([0, 1, 0], sun));
  const d = unit([0, 1, 2].map(k => sun[k]! * Math.cos(angle) + side[k]! * Math.sin(angle) + (k === 1 ? lift : 0)));
  return add(earth.position, scale(d, distance));
}

const rock = (root: string, position: Vec3d, radius: number, spin = 0): Placed =>
  ({ pack: SPACE_MODELS.rocks.pack, root, at: { position, rotation: lookRotation([Math.cos(spin), 0.3, Math.sin(spin)]), scale: radius } });
/** The rotation `q` applied to `v`. */
function turn(q: Readonly<Quat>, v: readonly number[]): Vec3 {
  const [x, y, z, w] = q, [vx, vy, vz] = [v[0]!, v[1]!, v[2]!];
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
}
/** The starter ship in its own paint, every root, at a pose. */
const starter = (at: Placement): Placed[] =>
  partRoots(STARTER_HULL).map(root => ({ pack: "ship", root, at, hull: STARTER_HULL }));
/** The helm's chase camera on a ship at `at` (src/client/space/index.ts CHASE at rest: looking straight along the nose, a 58° field). */
function chase(at: Placement, hullId = STARTER_HULL): Pick<Shot, "eye" | "target" | "up" | "fovY"> {
  const forward = turn(at.rotation, [0, 0, 1]), up = turn(at.rotation, [0, 1, 0]), size = chaseScale(hullId);
  const eye = add(at.position, add(scale(forward, -CHASE_BOOM.back * size), scale(up, CHASE_BOOM.up * size)));
  return { eye, target: add(eye, scale(forward, 100)), up, fovY: 58 * DEG };
}
/** Repeatable authored-scale review poses, shared by space stills and the planetary gameplay scenarios. */
export const PLANET_REVIEW: Readonly<Record<string, { position: Vec3d; forward: Vec3; description: string }>> = (() => {
  const earth = body("EARTH"), luna = body("LUNA"), mars = body("MARS");
  const highport = SOL.structures.find(s => s.id === "LUNAR_HIGHPORT")!;
  const deimos = SOL.structures.find(s => s.id === "DEIMOS_FREEPORT")!;
  const faradayPosition = fromLocal(station, [0, 350, -1000]);
  const moonPosition = add(highport.position, scale(unit(sub(highport.position, luna.position)), 2000));
  const marsPosition = add(deimos.position, scale(unit(sub(deimos.position, mars.position)), 2000));
  const earthPosition = add(luna.position, scale(unit(sub(earth.position, luna.position)), luna.orbitalShell + 600));
  const moonIn = unit(sub(luna.position, moonPosition)), marsIn = unit(sub(mars.position, marsPosition));
  const moonForward = unit(add(scale(unit(cross(moonIn, [0, 1, 0])), Math.cos(55 * DEG)), scale(moonIn, Math.sin(55 * DEG))));
  return {
    "planet-faraday": { position: faradayPosition, forward: unit(sub(station.position, faradayPosition)), description: "Faraday above Earth's broad limb through the Wayfarer gameplay camera" },
    "planet-moon": { position: moonPosition, forward: moonForward, description: "Moon approach at Highport, lunar horizon and crater relief through the Wayfarer gameplay camera" },
    "planet-mars": { position: marsPosition, forward: marsIn, description: "Mars's whole disc from Deimos through the Wayfarer gameplay camera" },
    "planet-earth-from-moon": { position: earthPosition, forward: unit(sub(earth.position, earthPosition)), description: "Earth from low orbit above the Moon's Earth-facing surface through the Wayfarer gameplay camera" },
    "sky-moon-faraday": { position: station.spread.center, forward: unit(sub(luna.position, station.spread.center)), description: "The western gibbous Moon from Faraday through the ordinary gameplay camera" },
    ...Object.fromEntries([0.25, 0.5, 0.75, 0.95].map(progress => {
      const end = add(luna.position, scale(unit(sub(station.position, luna.position)), luna.orbitalShell + 50));
      const position = add(station.spread.center, scale(sub(end, station.spread.center), progress));
      return [`sky-moon-approach-${Math.round(progress * 100)}`, { position, forward: unit(sub(luna.position, position)), description: "Moon approach, ordinary gameplay camera" }];
    })),
    // Nearly half way to the Moon, the whole Earth fits in the gameplay view.
    "sky-earth-departure": (() => {
      const position = add(station.spread.center, scale(sub(luna.position, station.spread.center), 0.47));
      return { position, forward: unit(sub(earth.position, position)), description: "Earth's whole globe nearly half way to the Moon, the ship turned back toward it, ordinary gameplay camera" };
    })(),
    // The same globe from the side, the sun square to the view: half day, half night, the terminator down the middle.
    // Its size follows the distance alone, so the same distance keeps it as wide.
    "sky-earth-terminator": (() => {
      const sun = toSun(SOL, earth.position);
      const side = unit([sun[2], 0, -sun[0]]);
      const position = add(earth.position, scale(side, Math.hypot(...sub(add(station.spread.center, scale(sub(luna.position, station.spread.center), 0.47)), earth.position))));
      return { position, forward: unit(sub(earth.position, position)), description: "Earth's whole globe with the sun square to the view: day, terminator and the night's city lights, ordinary gameplay camera" };
    })(),
    // Venus gibbous, the sun 50° off the eye (as Mars's review pose), and from the same place the nose on the sun.
    ...(() => {
      const venus = body("VENUS"), sun = toSun(SOL, venus.position), side = unit(cross(sun, [0, 1, 0]));
      const position = add(venus.position, scale(unit([0, 1, 2].map(k => sun[k]! * 0.64 + side[k]! * 0.77 + (k === 1 ? 0.25 : 0))), venus.orbitalShell * 4));
      return {
        "sky-venus": { position, forward: unit(sub(venus.position, position)), description: "Venus gibbous under its cloud bands, the sun 50° off the eye, ordinary gameplay camera" },
        ...Object.fromEntries(([
          ["arrival", sun, 1 / Math.sin(22.5 * DEG)],
          ["crescent", unit(add(scale(sun, -0.65), scale(side, 0.76))), 3.4],
          ["close", unit(add(scale(sun, 0.7), scale(side, 0.7))), 1.4],
        ] as const).map(([name, radial, distance]) => {
          const at = add(venus.position, scale(radial, venus.radius * distance));
          return [`sky-venus-${name}`, { position: at, forward: unit(sub(venus.position, at)), description: `Venus ${name}, opaque cloud deck through the ordinary gameplay camera` }];
        })),
        "sky-sun": { position, forward: toSun(SOL, position), description: "The sun's disc and halo from beside Venus, the nose on it, ordinary gameplay camera" },
      };
    })(),
    // Ceres as its region shows it: from its Warp arrival, from its Reach, close over Occator's bright spots, and
    // skimming its shell there with the nose down the sun's way toward the terminator.
    ...(() => {
      const ceres = body("CERES"), arrival = SOL.warpAnchors.get("CERES")!.spread.center, reach = SOL.sites.find(site => site.id === "CERES_REACH")!.position;
      const occator = { latitude: 19.82 * DEG, longitude: 239.33 * DEG };
      const over = unit(add(add(scale(ceres.prime, Math.cos(occator.latitude) * Math.cos(occator.longitude)), scale(cross(ceres.north, ceres.prime), Math.cos(occator.latitude) * Math.sin(occator.longitude))), scale(ceres.north, Math.sin(occator.latitude))));
      const close = add(ceres.position, scale(over, ceres.radius * 1.6)), skim = add(ceres.position, scale(over, ceres.orbitalShell * 1.05));
      const sun = toSun(SOL, ceres.position), downSun = unit(sub(scale(over, sun[0] * over[0] + sun[1] * over[1] + sun[2] * over[2]), sun));
      return {
        "sky-ceres-arrival": { position: arrival, forward: unit(sub(ceres.position, arrival)), description: "Ceres from its Warp arrival, the nose on it, ordinary gameplay camera" },
        "sky-ceres-reach": { position: reach, forward: unit(sub(ceres.position, reach)), description: "Ceres from the middle of Ceres Reach, the nose on it, ordinary gameplay camera" },
        "sky-ceres-close": { position: close, forward: unit(sub(ceres.position, close)), description: "Ceres close over Occator crater and its bright spots, ordinary gameplay camera" },
        "sky-ceres-skim": { position: skim, forward: unit(add(scale(downSun, Math.cos(20 * DEG)), scale(over, -Math.sin(20 * DEG)))), description: "Skimming Ceres's shell by Occator, the nose toward the terminator: the map's relief and the craters under it, ordinary gameplay camera" },
      };
    })(),
    // The Moon as its region shows it: whole from Highport's side and from Tranquility Beacon's, where the terminator
    // crosses it; over Tycho from a station's height and from low over it, the crater above the ship; and skimming
    // its shell by Tycho, the nose toward the terminator, and over the far south under a low sun, the nose across it.
    ...(() => {
      const beacon = [...SOL.structures, ...SOL.sites].find(place => place.id === "TRANQUILITY_BEACON")!.position;
      const beaconPosition = add(beacon, scale(unit(sub(beacon, luna.position)), 300));
      const sun = toSun(SOL, luna.position);
      const over = (latitude: number, longitude: number, height: number) => add(luna.position, scale(orbitUp(luna, latitude, longitude), luna.radius + height));
      const ground = (latitude: number, longitude: number) => over(latitude, longitude, 0);
      /** Just over the shell at a ground point, the nose 20° down: toward the terminator, or `across` the sun's way. */
      const skim = (latitude: number, longitude: number, across = false) => {
        const up = orbitUp(luna, latitude, longitude), downSun = unit(sub(scale(up, sun[0] * up[0] + sun[1] * up[1] + sun[2] * up[2]), sun));
        const level = across ? unit(cross(up, downSun)) : downSun;
        return { position: add(luna.position, scale(up, luna.orbitalShell + 10)), forward: unit(add(scale(level, Math.cos(20 * DEG)), scale(up, -Math.sin(20 * DEG)))) };
      };
      const high = over(-36, -11.36, 2600), low = over(-41, -11.36, 500);
      return {
        "sky-moon-highport": { position: moonPosition, forward: moonIn, description: "The Moon whole from beside Highport, the nose on it, ordinary gameplay camera" },
        "sky-moon-beacon": { position: beaconPosition, forward: unit(sub(luna.position, beaconPosition)), description: "The Moon from Tranquility Beacon, the terminator across it, ordinary gameplay camera" },
        "sky-moon-tycho": { position: high, forward: unit(sub(ground(-46, -11.36), high)), description: "Tycho and its rays from a station's height over the southern highlands, ordinary gameplay camera" },
        "sky-moon-tycho-low": { position: low, forward: unit(sub(ground(-45.5, -11.36), low)), description: "Tycho's rim, floor and central peak from low over it, ordinary gameplay camera" },
        "sky-moon-skim": { ...skim(-40, -11.36), description: "Skimming the Moon's shell by Tycho, the nose toward the terminator: the map's relief and the craters under it, ordinary gameplay camera" },
        "sky-moon-low-sun": { ...skim(-72, -88, true), description: "Skimming the Moon's far southern highlands under a low sun, the nose across it: long shadows on the map's relief and the craters under it, ordinary gameplay camera" },
      };
    })(),
    // The sun in the worlds' skies, the nose on it, and as its own region shows it: from its Warp arrival, two thirds
    // of the way in, across its limb from there, and skimming its shell.
    ...(() => {
      const sun = SOL.sun, arrival = SOL.warpAnchors.get("SUN")!.spread.center, out = unit(sub(arrival, sun.position)), across = unit(cross(out, sun.north));
      const near = add(sun.position, scale(out, sun.radius * 1.6)), skim = add(sun.position, scale(out, sun.orbitalShell * 1.03));
      const ceres = SOL.warpAnchors.get("CERES")!.spread.center;
      return {
        "sky-sun-faraday": { position: station.spread.center, forward: toSun(SOL, station.spread.center), description: "The sun from Faraday, the nose on it, ordinary gameplay camera" },
        "sky-sun-deimos": { position: marsPosition, forward: toSun(SOL, marsPosition), description: "The sun from Deimos, the nose on it, ordinary gameplay camera" },
        "sky-sun-ceres": { position: ceres, forward: toSun(SOL, ceres), description: "The sun from Ceres's Warp arrival, the nose on it, ordinary gameplay camera" },
        "sky-sun-arrival": { position: arrival, forward: scale(out, -1), description: "The sun from its Warp arrival, the nose on it, ordinary gameplay camera" },
        "sky-sun-near": { position: near, forward: scale(out, -1), description: "The sun's face two thirds of the way in from its arrival, ordinary gameplay camera" },
        "sky-sun-limb": { position: near, forward: unit(sub(add(sun.position, scale(across, sun.radius)), near)), description: "The sun's limb and what stands off it against space, ordinary gameplay camera" },
        "sky-sun-skim": { position: skim, forward: unit(add(scale(across, Math.cos(20 * DEG)), scale(out, -Math.sin(20 * DEG)))), description: "Skimming the sun's shell, the nose 20° down toward its horizon, ordinary gameplay camera" },
      };
    })(),
  };
})();

/** A depot review pose: where the ship holds and its nose, an optional free eye on the station, and what it shows. */
export interface StationPose { station: string; position: Vec3d; forward: Vec3; camera?: { eye: Vec3d; target: Vec3d }; description: string }
/**
 * A depot as a captain meets it from Faraday, in the station's axes at fixed distances so a rebuild compares like for
 * like: flying in at `far` (its silhouette) and `inbound` metres (the helm approach), each `[distance, up]`, the nose
 * on `centre`; passing at `pass` along `along` with the eye 30 m behind it on `centre`; and the helm `close`, its nose
 * on `look` (`centre` without one).
 */
function stationReview(id: string, key: string, at: { centre: Vec3; far: readonly [number, number]; inbound: readonly [number, number]; pass: Vec3; along: Vec3; close: Vec3; look?: Vec3 },
  words: { far: string; inbound: string; pass: string; close: string }): Record<string, StationPose> {
  const depot = SOL.structures.find(s => s.id === id)!;
  const toDepot: Quat = [-depot.orientation[0], -depot.orientation[1], -depot.orientation[2], depot.orientation[3]];
  const home = rotate(toDepot, sub(station.position, depot.position)), level = unit([home[0], 0, home[2]]);
  const inbound = ([d, up]: readonly [number, number]) => {
    const local: Vec3 = [level[0] * d, up, level[2] * d];
    return { station: id, position: fromLocal(depot, local), forward: rotate(depot.orientation, unit(sub(at.centre, local))) };
  };
  const along = unit(at.along), eye: Vec3 = [at.pass[0] - along[0] * 30 + 6, at.pass[1] + 9, at.pass[2] - along[2] * 30 + 6];
  return {
    [`${key}-far`]: { ...inbound(at.far), description: words.far },
    [`${key}-inbound`]: { ...inbound(at.inbound), description: words.inbound },
    [`${key}-pass`]: {
      station: id, position: fromLocal(depot, at.pass), forward: rotate(depot.orientation, along),
      camera: { eye: fromLocal(depot, eye), target: fromLocal(depot, at.centre) }, description: words.pass,
    },
    [`${key}-close`]: { station: id, position: fromLocal(depot, at.close), forward: rotate(depot.orientation, unit(sub(at.look ?? at.centre, at.close))), description: words.close },
  };
}
/**
 * Ellis Yard and Gantry Works as a new captain meets them, as space:<name> stills.
 * The yard: 2 km and 320 m in from Faraday, past its sunlit east flank, close. The Works: 1.6
 * km and 450 m in from Faraday (the dish over the line), past its sunlit south side, and close off the pour.
 */
const STATION_REVIEW: Readonly<Record<string, StationPose>> = {
  ...stationReview("ELLIS_YARD", "yard", { centre: [-5, 0, 0], far: [2000, 105], inbound: [320, 30], pass: [100, 14, 100], along: [1, 0, -1], close: [125, 12, 110] }, {
    far: "Ellis Yard from 2 km on the way in from Faraday: its one silhouette word, Earth below",
    inbound: "The helm 320 m out on the way in from Faraday, the yard ahead",
    pass: "Flying past the yard's sunlit east flank, the eye kept on it",
    close: "The helm close off the yard's sunlit side: the hoop, the slip and crane, the line and the family's hab",
  }),
  ...stationReview("GANTRY_WORKS", "works", { centre: [20, 20, 0], far: [1600, 160], inbound: [450, 70], pass: [30, 4, 190], along: [-1, 0, 0.1], close: [100, 10, 92], look: [52, -6, 28] }, {
    far: "Gantry Works from 1.6 km on the way in from Faraday: the dish over the line, Earth below",
    inbound: "The helm 450 m out on the way in from Faraday, the Works ahead",
    pass: "Flying west past the Works' sunlit south side, the eye kept on it",
    close: "The helm close over the Works' sunlit south-east: the pour, its casting chain into the hall, the furnaces and the dish's tower",
  }),
};

function shots(): Record<string, Shot> {
  const earth = body("EARTH"), luna = body("LUNA"), mars = body("MARS");
  const faraday: Placed[] = [SPACE_MODELS.station.root, SPACE_MODELS.station.glazing].map(root => ({ pack: SPACE_MODELS.station.pack, root, at: { position: station.position, rotation: station.orientation } }));
  const stationEye = fromLocal(station, [70, 25, -140]);
  // Stay on Earth's side of the full orbital hull, so growth of the wheel cannot cover this sky standard.
  const earthEye = add(station.position, scale(unit(sub(earth.position, station.position)), 2 * (FARADAY_SHAPE.wheel.radius + FARADAY_SHAPE.wheel.tube)));
  const field = poi("GANTRY_ROCKS"), kestrel = poi("KESTREL_WRECK");
  const far100 = aroundEarth(earth.orbitalShell + 100_000, 70 * DEG, 0.25);
  const low = aroundEarth(earth.orbitalShell + 3000, 80 * DEG, 0.1);
  const lowForward = unit(cross(unit(sub(low, earth.position)), [0, 1, 0]));
  const lunaUp = toSun(SOL, luna.position);
  const lunaSide = unit(cross(lunaUp, [0, 1, 0]));
  const lunaEye = add(luna.position, scale(unit([0, 1, 2].map(k => lunaUp[k]! * 0.8 + lunaSide[k]! * 0.6)), luna.orbitalShell + 1100));
  const lunaFar = add(luna.position, scale(unit([0, 1, 2].map(k => lunaUp[k]! * 0.5 + lunaSide[k]! * 0.86)), luna.orbitalShell * (22_000 / 3300)));
  const lunaAcross = unit(cross(sub(luna.position, lunaFar), [0, 1, 0]));
  const lunaLimb = add(luna.position, scale(lunaAcross, luna.radius));
  const behindLuna = add(lunaLimb, scale(unit(sub(luna.position, lunaFar)), 2500));
  // Mars gibbous: the sun 50° off the eye, so its terminator and crater shadows show beside the lit face.
  const marsSun = toSun(SOL, mars.position), marsSide = unit(cross(marsSun, [0, 1, 0]));
  const marsEye = add(mars.position, scale(unit([0, 1, 2].map(k => marsSun[k]! * 0.64 + marsSide[k]! * 0.77 + (k === 1 ? 0.25 : 0))), mars.orbitalShell * (26_000 / 6400)));
  const marsNear = add(marsEye, scale(unit(sub(mars.position, marsEye)), 60));
  // A passing course at a low-orbit altitude/radius through the Wayfarer's ordinary 58° chase camera.
  // Coming round the southern hemisphere puts the summer ice cap above the near horizon.
  const marsPassingRadial = unit(add(unit(sub(marsEye, mars.position)), scale(mars.north, -0.4)));
  const marsPassingPosition = add(mars.position, scale(marsPassingRadial, mars.orbitalShell * (1 + 300_000 / 3_390_000)));
  const marsToward = unit(sub(mars.position, marsPassingPosition));
  const marsAcross = unit(cross([0, 1, 0], marsToward));
  const marsPassing: Placement = {
    position: marsPassingPosition,
    rotation: lookRotation(add(scale(marsToward, Math.cos(28 * DEG)), scale(marsAcross, Math.sin(28 * DEG)))),
  };
  // The first helm frame: a ship at the heart of Faraday's launch spread (sol.ts `spread`), beyond the orbital wheel
  // and docking hardware, where new ships appear. This pose is independent of the room-window representation.
  const home = station.spread;
  const parked: Placement = { position: home.center, rotation: home.orientation };
  // Flying into Gantry Rocks from the station's side, as sp-rock does.
  const intoField = unit(sub(field.position, station.position));
  const flying: Placement = { position: add(field.position, scale(intoField, -150)), rotation: lookRotation(intoField) };
  // The Wayfarer up close off its port bow at the parked slot, Earth behind the eye and the sun above: its paint, its
  // lacquer and its chrome at arm's length.
  const port = turn(parked.rotation, [1, 0, 0]), bow = turn(parked.rotation, [0, 0, 1]), deck = turn(parked.rotation, [0, 1, 0]);
  const bowEye = add(parked.position, add(add(scale(port, 9), scale(bow, 13)), scale(deck, 3.5)));
  // Faraday's review set, every pose in its own axes and scaled by its wheel, so one set reads before and after a
  // change of scale: the helm turned from home onto the station, held at a docking collar, flying past the rim, and
  // free cameras from below and level from the side.
  const { wheel, berth } = FARADAY_SHAPE, reach = wheel.radius + wheel.tube;
  const homeLocal = rotate([-station.orientation[0], -station.orientation[1], -station.orientation[2], station.orientation[3]], sub(home.center, station.position));
  const approach = atStation(homeLocal, [-homeLocal[0], -0.15 * Math.hypot(homeLocal[0], homeLocal[2]), -homeLocal[2]]);
  // Further out along the same line, the nose dipped to the spine: hub, mast, cradle, freight yard and radiators.
  const backed: Vec3 = [homeLocal[0] * 1.45, homeLocal[1], homeLocal[2] * 1.45];
  const approachLow = atStation(backed, [-backed[0], -0.3 * Math.hypot(backed[0], backed[2]), -backed[2]]);
  const docked = atStation(berth.position, berth.forward);
  const past = -70 * DEG, flybyRadius = reach + 0.25 * wheel.radius;
  const flyby = atStation([flybyRadius * Math.cos(past), wheel.center[1] + 0.1 * wheel.radius, flybyRadius * Math.sin(past)], [-Math.sin(past), -0.08, Math.cos(past)]);
  const R = wheel.radius;
  return {
    ...Object.fromEntries(Object.entries(PLANET_REVIEW).map(([name, pose]) => {
      const at: Placement = { position: pose.position, rotation: lookRotation(pose.forward, localPoseUp(SOL, pose.position)) };
      return [name, { ...chase(at), place: [...(name === "planet-faraday" ? faraday : []), ...starter(at)], focus: at.position }];
    })),
    ...Object.fromEntries(["approach", "inside", "across"].map((view, i) => {
      const field = poi("OCHRE_VEIL").field!;
      if (field.area.shape !== "BAND") throw new Error("Ochre Veil review requires a band");
      const eye = add(field.center, add(scale(field.area.across, i === 0 ? -2200 : i === 1 ? -180 : 0), scale(field.area.up, i === 2 ? 1800 : 180)));
      const target = i === 1 ? add(field.center, scale(field.area.along, 2200)) : field.center;
      return [`ochre-${view}`, { eye, target, up: localPoseUp(SOL, eye), fovY: 58 * DEG, place: [], focus: eye, fields: true }];
    })),
    "earth-orbit": {
      eye: earthEye, target: add(earthEye, scale(unit(sub(earth.position, earthEye)), 100)), fovY: 60 * DEG,
      place: faraday, focus: station.position,
    },
    "earth-station": {
      eye: fromLocal(station, [-260, 90, 330]), target: station.position, fovY: 50 * DEG, place: faraday, focus: station.position,
    },
    // The orbital station from the east on approach, scaled by its wheel.
    "station-east": {
      ...stationCamera([2.4 * FARADAY_SHAPE.wheel.radius, 0.6 * FARADAY_SHAPE.wheel.radius, -1.5 * FARADAY_SHAPE.wheel.radius], [0, -0.2 * FARADAY_SHAPE.wheel.radius, 0], 50),
      place: faraday, focus: station.position,
    },
    "earth-100km": {
      eye: far100, target: earth.position, fovY: 40 * DEG,
      place: [rock("rock-m-1", add(far100, scale(unit(sub(earth.position, far100)), 90).map((v, k) => v + (k === 0 ? 25 : k === 1 ? -14 : 0))), 8, 1)],
      focus: far100,
    },
    "earth-limb": {
      eye: low, target: add(low, add(scale(lowForward, 1000), scale(unit(sub(earth.position, low)), 260))), up: unit(sub(low, earth.position)), fovY: 60 * DEG,
      place: [], focus: low,
    },
    "luna-close": {
      eye: lunaEye, target: add(luna.position, scale(lunaSide, luna.radius * 0.4)), fovY: 55 * DEG,
      place: [{ pack: SPACE_MODELS.wreck.pack, root: SPACE_MODELS.wreck.root, at: { position: add(lunaEye, scale(unit(sub(luna.position, lunaEye)), 120)), rotation: lookRotation([1, 0.2, 0.4]) } }],
      focus: lunaEye,
    },
    "luna-occlusion": {
      eye: lunaFar, target: lunaLimb, fovY: 12 * DEG,
      place: [{ pack: SPACE_MODELS.wreck.pack, root: SPACE_MODELS.wreck.root, at: { position: behindLuna, rotation: lookRotation(lunaAcross), scale: 30 } }],
      focus: lunaFar,
    },
    "mars": {
      eye: marsEye, target: mars.position, fovY: 35 * DEG,
      place: [{ pack: SPACE_MODELS.beacon.pack, root: SPACE_MODELS.beacon.root, at: { position: add(marsNear, [14, -6, 0]), rotation: lookRotation([0, 0, 1], [0.3, 1, 0]) } }],
      focus: marsEye,
    },
    "mars-flyby": { ...chase(marsPassing), place: starter(marsPassing), focus: marsPassing.position },
    // The fields as the helm draws them (field-view.ts): mined rocks with their ore, scenery plain, far ones as discs.
    "rock-field": {
      eye: add(field.position, [-520, 60, 380]), target: field.position, fovY: 60 * DEG, place: [], focus: field.position, fields: true,
    },
    "milky-way": {
      eye: stationEye, target: add(stationEye, scale(GALAXY_CORE, 100)), fovY: 70 * DEG, place: [], focus: stationEye,
    },
    // The measured sky's landmarks by galactic longitude and latitude: the Cygnus star cloud with the North America
    // nebula, the Carina nebula in its star clouds, Orion with Barnard's Loop, the Large and Small Magellanic Clouds.
    ...Object.fromEntries(([["sky-cygnus", 82, 0], ["sky-carina", 287.6, -0.6], ["sky-orion", 207, -17], ["sky-magellan", 290, -38]] as const).map(([name, lon, lat]) =>
      [name, { eye: stationEye, target: add(stationEye, scale(galacticDirection(lon, lat), 100)), fovY: 70 * DEG, place: [], focus: stationEye }])),
    "sky-pole": {
      eye: stationEye, target: add(stationEye, scale(GALAXY_POLE, 100)), fovY: 70 * DEG, place: [], focus: stationEye,
    },
    // A 10° field on the Galaxy's centre and its dust lanes: the sky's fine detail at a narrow field of view.
    "sky-narrow": {
      eye: stationEye, target: add(stationEye, scale(galacticDirection(4, 1.5), 100)), fovY: 10 * DEG, place: [], focus: stationEye,
    },
    "wreck": {
      eye: add(kestrel.position, scale(toSun(SOL, kestrel.position), 70).map((v, k) => v + (k === 1 ? 20 : 0))), target: kestrel.position, fovY: 50 * DEG,
      place: [{ pack: SPACE_MODELS.wreck.pack, root: SPACE_MODELS.wreck.root, at: { position: kestrel.position, rotation: kestrel.rotation } }],
      focus: kestrel.position,
    },
    "helm": { ...chase(parked), place: [...faraday, ...starter(parked)], focus: parked.position },
    "helm-rocks": { ...chase(flying), place: starter(flying), focus: flying.position, fields: true },
    "wayfarer-close": {
      eye: bowEye, target: add(parked.position, add(scale(bow, 3), scale(deck, 0.5))), up: deck, fovY: 45 * DEG,
      place: [...faraday, ...starter(parked)], focus: parked.position,
    },
    "faraday-approach": { ...chase(approach), place: [...faraday, ...starter(approach)], focus: approach.position },
    "faraday-approach-low": { ...chase(approachLow), place: [...faraday, ...starter(approachLow)], focus: approachLow.position },
    "faraday-docked": { ...chase(docked), place: [...faraday, ...starter(docked)], focus: docked.position },
    // The yard's helm in its arrival spread, nose on Faraday 4.2 km off over Earth's limb: the first flight as a captain sees it.
    "ellis-helm-faraday": (() => {
      const yard = SOL.structures.find(s => s.id === "ELLIS_YARD")!, spread = SOL.stations.find(s => s.id === "ELLIS_YARD")!.spread;
      const at: Placement = { position: spread.center, rotation: lookRotation(sub(station.position, spread.center), rotate(yard.orientation, [0, 1, 0])) };
      return { ...chase(at), place: [...faraday, ...starter(at)], focus: at.position };
    })(),
    // Hovering 7 m over the deck between collars, the sun high behind: the ship's shadow on the plating, for crispness.
    "faraday-deck-shadow": (() => {
      const low = atStation([-12, 83, 26], [0.35, -0.15, -0.92]);
      return { ...chase(low), place: [...faraday, ...starter(low)], focus: low.position };
    })(),
    "faraday-flyby": { ...chase(flyby), place: [...faraday, ...starter(flyby)], focus: flyby.position },
    "faraday-below": { ...stationCamera([1.1 * R, -1.9 * R, -2.3 * R], [0, -0.35 * R, 0], 50), place: faraday, focus: station.position },
    "faraday-side": { ...stationCamera([3.1 * R, 0.12 * R, -1.3 * R], [0, -0.3 * R, 0], 45), place: faraday, focus: station.position },
    // One wheel module close from outboard: the workshop at 255–270°, its bays, hoods, hoops and plating.
    "faraday-module": {
      ...stationCamera([(reach + 30) * Math.cos(258 * DEG), 10, (reach + 30) * Math.sin(258 * DEG)], [reach * Math.cos(263 * DEG), 2, reach * Math.sin(263 * DEG)], 45),
      place: faraday, focus: station.position,
    },
    // The mast's slewing dishes and the red lamp over the whips, close from the south-east (station-motion.ts).
    "faraday-mast": { ...stationCamera([34, 132, 30], [0, 116, 0], 40), place: faraday, focus: station.position },
    // The freight lift on the spine's north face and the shipyard boom's trolley, from the north-east.
    "faraday-lift": { ...stationCamera([46, -84, -62], [0, -94, -14], 45), place: faraday, focus: station.position },
    ...Object.fromEntries(Object.entries(STATION_REVIEW).map(([name, pose]) => {
      const depot = SOL.structures.find(s => s.id === pose.station)!;
      if (depot.model === "STATION") throw new Error(`${name}: ${pose.station} is not a depot`);
      const at: Placement = { position: pose.position, rotation: lookRotation(pose.forward, localPoseUp(SOL, pose.position)) };
      const place: Placed[] = SPACE_MODELS.depots.roots[depot.model].map(root => ({ pack: SPACE_MODELS.depots.pack, root, at: { position: depot.position, rotation: depot.orientation } }));
      const view = pose.camera ? { ...chase(at), eye: pose.camera.eye, target: pose.camera.target } : chase(at);
      return [name, { ...view, place: [...faraday, ...place, ...starter(at)], focus: at.position }];
    })),
  };
}

function ellisLandmarkShots(): Record<string, Shot> {
  const place: Placed[] = [
    ...[SPACE_MODELS.station.root, SPACE_MODELS.station.glazing].map(root => ({ pack: SPACE_MODELS.station.pack, root, at: { position: station.position, rotation: station.orientation } })),
    ...SOL.sites.filter(p => p.landmark).map(p => ({ pack: SPACE_MODELS.landmarks.pack, root: p.landmark!, at: { position: p.position, rotation: p.rotation, scale: p.scale } })),
    ...SOL_DEBRIS.map(piece => ({ pack: SPACE_MODELS.landmarks.pack, root: piece.model, at: { position: piece.position, rotation: piece.rotation, scale: piece.size } })),
  ];
  const out: Record<string, Shot> = {};
  // The straight line from the yard, in Faraday's axes: the ship flies it toward Faraday, and nothing lies on it.
  const o = station.orientation, yard = rotate([-o[0], -o[1], -o[2], o[3]], sub(SOL.structures.find(s => s.id === "ELLIS_YARD")!.position, station.position));
  const onLine = (fromFaraday: number) => atStation(scale(yard, fromFaraday), scale(yard, -1));
  for (const [key, id, along] of [
    ["booster", "ELLIS_SPLIT_BOOSTER", 0.8],
    ["greenhouse", "ELLIS_GREENHOUSE", 0.72],
  ] as const) {
    const landmark = poi(id), ship = onLine(along);
    // A pilot's mouse-look orbit while the hull keeps flying the Ellis–Faraday bearing.
    const flyby = chase({ position: ship.position, rotation: lookRotation(sub(landmark.position, ship.position), rotate(station.orientation, [0, 1, 0])) });
    out[`ellis-${key}-flight`] = { ...flyby, target: landmark.position, place: [...place, ...starter(ship)], focus: ship.position };
    const local = key === "booster" ? ELLIS_BOOSTER_OFFSET : ELLIS_GREENHOUSE_OFFSET;
    out[`ellis-${key}-close`] = key === "greenhouse"
      ? { ...stationCamera(add(local, [-380, 260, 40]), local, 52), place, focus: landmark.position }
      : { ...stationCamera(add(local, [220, 180, 350]), local, 52), place, focus: landmark.position };
  }
  // Coming up under the booster's breakup, the pilot looking up at where it crosses over the line; and the streak
  // across the sky from the sun side.
  const under = onLine(0.84), crossing = fromLocal(station, add(ELLIS_BOOSTER_OFFSET, [180, -40, 80]));
  const look = chase({ position: under.position, rotation: lookRotation(sub(crossing, under.position), rotate(station.orientation, [0, 1, 0])) });
  out["ellis-debris-flight"] = { ...look, target: crossing, place: [...place, ...starter(under)], focus: under.position };
  out["ellis-debris-side"] = { ...stationCamera(add(ELLIS_BOOSTER_OFFSET, [1300, -500, 1700]), add(ELLIS_BOOSTER_OFFSET, [300, -60, 120]), 60), place, focus: fromLocal(station, ELLIS_BOOSTER_OFFSET) };
  return out;
}

function outerTransferLandmarkShots(): Record<string, Shot> {
  const place: Placed[] = [
    ...[SPACE_MODELS.station.root, SPACE_MODELS.station.glazing].map(root => ({ pack: SPACE_MODELS.station.pack, root, at: { position: station.position, rotation: station.orientation } })),
    ...SOL.sites.filter(p => p.landmark).map(p => ({ pack: SPACE_MODELS.landmarks.pack, root: p.landmark!, at: { position: p.position, rotation: p.rotation, scale: p.scale } })),
    ...SOL.structures.filter(at => at.model !== "STATION").flatMap(at => SPACE_MODELS.depots.roots[at.model as Exclude<OrbitalStructure["model"], "STATION">].map(root => ({ pack: SPACE_MODELS.depots.pack, root, at: { position: at.position, rotation: at.orientation } }))),
    ...SOL.sites.filter(p => p.model === "BEACON").map(p => ({ pack: SPACE_MODELS.beacon.pack, root: SPACE_MODELS.beacon.root, at: { position: p.position, rotation: p.rotation, scale: p.scale } })),
    ...SOL.sites.filter(p => p.cache).map(p => ({ pack: SPACE_MODELS.rocks.pack, root: p.cache!.rock.model, at: { position: p.cache!.rock.position, rotation: p.cache!.rock.rotation, scale: p.cache!.rock.radius } })),
    ...TRANSFER_ICE_OFFSETS.map(offset => ({ pack: SPACE_MODELS.landmarks.pack, root: "transfer-ice", at: { position: fromLocal(station, offset), rotation: TRANSFER_LANDMARK_ROTATION } })),
  ];
  const berth = poi("OUTER_GIANTS_BERTH");
  for (let i = 0; i < BERTH_CARETAKERS.length; i++) {
    const pose = berthCaretakerPose(i, 0);
    place.push({ pack: SPACE_MODELS.landmarks.pack, root: "berth-service-drone", at: {
      position: add(berth.position, rotate(berth.rotation, pose.position)), rotation: multiply(berth.rotation, pose.rotation),
    } });
  }
  const closeEyes: Vec3[] = [[180, 180, 260], [0, 85, 240], [180, 90, 360], [180, 90, 250]];
  const out: Record<string, Shot> = {};
  const iceOrigin = fromLocal(station, TRANSFER_ICE_OFFSETS[2]!);
  const iceAt = (local: Vec3) => add(iceOrigin, rotate(TRANSFER_LANDMARK_ROTATION, local));
  const iceTarget = iceAt([330, -90, -460]);
  const iceShip: Placement = {
    position: iceAt([430, 15, -760]),
    rotation: lookRotation(sub(iceTarget, iceAt([430, 15, -760])), rotate(TRANSFER_LANDMARK_ROTATION, [0, 1, 0])),
  };
  out["lunar-ice-flight"] = {
    ...chase(iceShip), place: [...place, ...starter(iceShip)], focus: iceShip.position,
  };
  for (const [i, entry] of OUTER_TRANSFER_PLACES.entries()) {
    const landmark = poi(entry.id), up = rotate(station.orientation, [0, 1, 0]);
    const approach = add(landmark.position, rotate(landmark.rotation, [150, 90, -1400]));
    const ship: Placement = { position: approach, rotation: lookRotation(sub(landmark.position, approach), up) };
    const flyby = chase({ position: ship.position, rotation: lookRotation(sub(landmark.position, ship.position), up) });
    out[`${entry.key}-flight`] = { ...flyby, target: landmark.position, place: [...place, ...starter(ship)], focus: landmark.position };
    const localTarget: Vec3 = i === 3 ? [10, 0, 90] : [0, 0, 0];
    out[`${entry.key}-close`] = {
      eye: add(landmark.position, rotate(landmark.rotation, closeEyes[i]!)),
      target: add(landmark.position, rotate(landmark.rotation, localTarget)),
      up: rotate(landmark.rotation, [0, 1, 0]), fovY: 52 * DEG, place, focus: landmark.position,
    };
    // Real next stops and real scheduled courier poses, seen over the landmark shoulder through the flight camera.
    const courier = SOL_TRAFFIC.vehicles.get("civil:snare-courier:0")!;
    const courierPose = trafficPose(SOL_TRAFFIC, courier, (i === 3 ? 100 : 91) * 1000);
    const onward = i === 0 ? poi("OUTER_MARKER").position : i === 1 ? station.position : courierPose.position;
    const direction = unit(sub(onward, landmark.position)), side = unit(cross(direction, up));
    const position = add(add(add(landmark.position, scale(direction, -600)), scale(side, 150)), scale(up, 45));
    const routeShip: Placement = { position, rotation: lookRotation(sub(onward, position), up) };
    const scheduled = partRoots(courier.hull).map(root => ({
      pack: "ship", root, at: { position: courierPose.position, rotation: courierPose.orientation }, hull: courier.hull,
    }));
    out[`${entry.key}-route`] = { ...chase(routeShip), target: onward, place: [...place, ...scheduled, ...starter(routeShip)], focus: landmark.position };
  }
  return out;
}

/** Fixed socket payloads and the berth's service drones, with their permanent surroundings. */
function gatheringShots(): Record<string, Shot> {
  const out: Record<string, Shot> = {};
  for (const landmark of SOL.sites) {
    if (!landmark.cache) continue;
    const payload = landmark.cache.rock, key = landmark.id.toLowerCase();
    const place: Placed[] = [
      { pack: SPACE_MODELS.landmarks.pack, root: landmark.landmark!, at: { position: landmark.position, rotation: landmark.rotation, scale: landmark.scale } },
      { pack: SPACE_MODELS.rocks.pack, root: payload.model, at: { position: payload.position, rotation: payload.rotation, scale: payload.radius } },
    ];
    out[`${key}-cache-close`] = { eye: add(payload.position, rotate(landmark.rotation, [14, 9, 17])), target: payload.position,
      up: rotate(landmark.rotation, [0, 1, 0]), fovY: 58 * DEG, place, focus: payload.position, cacheLights: [landmark.id] };
    out[`${key}-cache-flight`] = { eye: add(landmark.position, rotate(landmark.rotation, [80, -80, 270])), target: landmark.position,
      up: rotate(landmark.rotation, [0, 1, 0]), fovY: 58 * DEG, place, focus: landmark.position, cacheLights: [landmark.id] };
    out[`${key}-cache-distant`] = { eye: add(landmark.position, rotate(landmark.rotation, [400, -400, 1350])), target: landmark.position,
      up: rotate(landmark.rotation, [0, 1, 0]), fovY: 58 * DEG, place, focus: landmark.position, cacheLights: [landmark.id] };
  }
  const berth = SOL.sites.find(p => p.id === "OUTER_GIANTS_BERTH");
  const spawn = SOL_SPAWNS.find(s => s.id === "COLOSSUS");
  if (berth && spawn) {
    // Staged at its spawn's centre, over the cradle's saddle.
    const position = spawn.position, rotation = berth.rotation;
    const place: Placed[] = [
      { pack: SPACE_MODELS.landmarks.pack, root: berth.landmark!, at: { position: berth.position, rotation, scale: berth.scale } },
      { pack: SPACE_MODELS.enemies.pack, root: CONTENT.spaceEnemies[spawn.enemyId]!.model, at: { position, rotation } },
    ];
    for (let i = 0; i < BERTH_CARETAKERS.length; i++) {
      const pose = berthCaretakerPose(i, 0);
      place.push({ pack: SPACE_MODELS.landmarks.pack, root: "berth-service-drone", at: {
        position: add(berth.position, rotate(rotation, pose.position)), rotation: multiply(rotation, pose.rotation),
      } });
    }
    out["berth-rare-close"] = { eye: add(position, rotate(rotation, [50, 25, 65])), target: position,
      up: rotate(rotation, [0, 1, 0]), fovY: 58 * DEG, place, focus: position };
    out["berth-rare-flight"] = { eye: add(position, rotate(rotation, [50, 35, 160])), target: position,
      up: rotate(rotation, [0, 1, 0]), fovY: 58 * DEG, place, focus: position };
  }
  return out;
}

/** Gantry's working remains and the Kestrel repair story, at their real authored flight distances; and the Silent Telescope by the Outer Marker. */
function gantryKestrelLandmarkShots(): Record<string, Shot> {
  const wreck = poi("KESTREL_WRECK"), marker = poi("OUTER_MARKER"), up = rotate(station.orientation, [0, 1, 0]);
  const place: Placed[] = [
    ...[SPACE_MODELS.station.root, SPACE_MODELS.station.glazing].map(root => ({ pack: SPACE_MODELS.station.pack, root, at: { position: station.position, rotation: station.orientation } })),
    ...SOL.sites.filter(p => p.landmark).map(p => ({ pack: SPACE_MODELS.landmarks.pack, root: p.landmark!, at: { position: p.position, rotation: p.rotation, scale: p.scale } })),
    { pack: SPACE_MODELS.wreck.pack, root: SPACE_MODELS.wreck.root, at: { position: wreck.position, rotation: wreck.rotation, scale: wreck.scale } },
    ...["GANTRY_ROCKS", "GANTRY_SPOIL_STACKS", "GANTRY_SPILLED_HOPPER", "KESTREL_TELESCOPE"].map(poi).flatMap(p => [...p.field?.rocks ?? [], ...p.cache ? [p.cache.rock] : []])
      .map(r => ({ pack: SPACE_MODELS.rocks.pack, root: r.model, at: { position: r.position, rotation: r.rotation, scale: r.radius } })),
  ];
  const works = SOL.structures.find(s => s.id === "GANTRY_WORKS")!;
  for (const root of SPACE_MODELS.depots.roots.WORKS) place.push({ pack: SPACE_MODELS.depots.pack, root, at: { position: works.position, rotation: works.orientation } });
  const hauler = SOL_TRAFFIC.vehicles.get("civil:gantry-hauler:0")!, freightPose = trafficPose(SOL_TRAFFIC, hauler, 225_000);
  for (const root of partRoots(hauler.hull))
    place.push({ pack: "ship", root, at: { position: freightPose.position, rotation: freightPose.orientation }, hull: hauler.hull });
  if (hauler.cargo) place.push({ pack: SPACE_MODELS.cargo.pack, root: SPACE_MODELS.cargo.roots[hauler.cargo],
    at: { position: add(freightPose.position, rotate(freightPose.orientation, CARGO_HANG)), rotation: freightPose.orientation } });
  const mount = poi("KESTREL_ENGINE_SOCKETS");
  // A fixed art staging of the same four Kestrel actors; runtime cargo follows their replicated poses.
  for (let i = 0; i < 4; i++) {
    const position = add(mount.position, rotate(mount.rotation, [-80 + i * 50, 35 + i % 2 * 15, 65 + i * 15]));
    const rotation = mount.rotation;
    place.push({ pack: SPACE_MODELS.enemies.pack, root: "enemy:SCOUT_DRONE", at: { position, rotation } });
  }
  const out: Record<string, Shot> = {};
  for (const [key, id, road, close] of [
    ["spoil", "GANTRY_SPOIL_STACKS", [560, 187, -1430], [200, 130, 240]],
    ["hopper", "GANTRY_SPILLED_HOPPER", [1250, 850, -1500], [260, 180, 340]],
    ["telescope", "KESTREL_TELESCOPE", null, [260, -140, 360]],
    ["sockets", "KESTREL_ENGINE_SOCKETS", [-2050, 600, -2680], [200, 120, 300]],
  ] as const) {
    const landmark = poi(id);
    // The telescope is met flying out from the Outer Marker, 700 m short of it.
    const from = add(landmark.position, scale(unit(sub(marker.position, landmark.position)), 700));
    const ship: Placement = road === null ? { position: from, rotation: lookRotation(sub(landmark.position, from), up) }
      : atStation(key === "spoil" || key === "hopper" ? placeGantry([...road]) : placeKestrel([...road]), [0, 0, -1]);
    const target = key === "hopper" ? add(landmark.position, rotate(landmark.rotation, [10, -90, 85])) : landmark.position;
    const flyby = chase({ position: ship.position, rotation: lookRotation(sub(target, ship.position), up) });
    out[`gantry-${key}-flight`] = { ...flyby, target, place: [...place, ...starter(ship)], focus: ship.position, cacheLights: key === "telescope" ? [id] : [] };
    out[`gantry-${key}-close`] = { eye: add(landmark.position, rotate(landmark.rotation, [...close])), target: landmark.position,
      up: rotate(landmark.rotation, [0, 1, 0]), fovY: 52 * DEG, place, focus: landmark.position, cacheLights: key === "telescope" ? [id] : [] };
    // The telescope's third view: along its underside from behind and below, to the cache under its barrel.
    const onwardPosition = add(landmark.position, rotate(landmark.rotation, key === "spoil" ? [0, 90, -550] : key === "hopper" ? [160, 80, -450] : key === "telescope" ? [40, -150, -330] : [85, -30, -430]));
    const onwardShip: Placement = { position: onwardPosition, rotation: landmark.rotation };
    const onwardTarget = key === "spoil" ? works.position : key === "telescope" ? landmark.cache!.rock.position : key === "hopper" ? freightPose.position : add(landmark.position, rotate(landmark.rotation, [0, 0, 100]));
    out[`gantry-${key}-onward`] = { ...chase(onwardShip), target: onwardTarget, place: [...place, ...starter(onwardShip)], focus: landmark.position, cacheLights: key === "telescope" ? [id] : [] };
  }
  return out;
}

/**
 * Every hostile craft beside the starter Wayfarer, sunlit in open space on Gantry Rocks' approach. `enemy-lineup` stands
 * them in a row, smallest hull first, noses a third of the way round toward the eye and the sun over its shoulder, so their
 * sizes read against the ship the player flies; `enemy-chase` is the helm's chase camera on the Wayfarer with them ahead
 * at the distances they are fought from.
 */
function enemyShots(): Record<string, Shot> {
  const field = poi("GANTRY_ROCKS");
  const centre = add(field.position, scale(unit(sub(field.position, station.position)), -150));
  const level = (v: readonly number[], degrees: number): Vec3 => {
    const c = Math.cos(degrees * DEG), s = Math.sin(degrees * DEG);
    return [v[0]! * c + v[2]! * s, v[1]!, -v[0]! * s + v[2]! * c];
  };
  const UP: Vec3 = [0, 1, 0];
  const sun = toSun(SOL, centre), away = unit([-sun[0], 0, -sun[2]]);
  const enemies = ["SCOUT_DRONE", "SCAVENGER_SKIFF", "BRIGHTLINE_DRONE", "PIRATE_CUTTER", "BRIGHTLINE_CUTTER", "PIRATE_MARAUDER", "COLOSSUS"] as const;
  const root = (id: typeof enemies[number]): Placed => ({ pack: SPACE_MODELS.enemies.pack, root: CONTENT.spaceEnemies[id]!.model, at: { position: centre, rotation: [0, 0, 0, 1] } });
  // The row: each craft's half length along the nose (its hull's), a little overlapped end to end (no craft fills its
  // length), the Wayfarer first at half its 20.8 m.
  const halves = [10.4, ...enemies.map(id => CONTENT.spaceEnemies[id]!.hull[2])];
  const gap = 4, total = halves.reduce((sum, r) => sum + 1.8 * r + gap, -gap);
  const lookRow = level(away, 28), along = unit(cross(lookRow, UP));
  const heading = unit([0, 1, 2].map(k => along[k]! * Math.cos(35 * DEG) - lookRow[k]! * Math.sin(35 * DEG)));
  const rowRotation = lookRotation(heading, UP);
  const placeRow: Placed[] = [];
  let x = -total / 2;
  for (const [k, r] of halves.entries()) {
    const position = add(centre, scale(along, x + 0.9 * r));
    x += 1.8 * r + gap;
    const at: Placement = { position, rotation: rowRotation };
    if (k === 0) placeRow.push(...starter(at));
    else placeRow.push({ ...root(enemies[k - 1]!), at });
  }
  const distance = 185;
  const out: Record<string, Shot> = {};
  out["enemy-lineup"] = {
    eye: add(centre, add(scale(lookRow, -distance), [0, 0.2 * distance, 0])), target: centre, up: UP, fovY: 46 * DEG,
    place: placeRow, focus: centre,
  };
  // The chase: the Wayfarer nose on to the sun's far side with each enemy turned back toward it.
  const ahead = level(away, 25), side = unit(cross(UP, ahead));
  const ship: Placement = { position: centre, rotation: lookRotation(ahead, UP) };
  const pose = ([lateral, lift, depth]: readonly [number, number, number]) => add(centre, add(scale(ahead, depth), add(scale(side, lateral), [0, lift, 0])));
  const placeChase: Placed[] = [...starter(ship)];
  for (const [id, at] of [
    ["SCOUT_DRONE", [-30, 6, 240]], ["SCAVENGER_SKIFF", [14, 10, 210]], ["BRIGHTLINE_DRONE", [48, -5, 280]], ["PIRATE_CUTTER", [-80, 16, 340]],
    ["BRIGHTLINE_CUTTER", [85, 24, 400]], ["PIRATE_MARAUDER", [6, 38, 490]], ["COLOSSUS", [-150, 56, 680]],
  ] as const) {
    const position = pose(at);
    placeChase.push({ ...root(id), at: { position, rotation: lookRotation(unit(sub(centre, position)), UP) } });
  }
  out["enemy-chase"] = { ...chase(ship), place: placeChase, focus: centre };
  return out;
}

/** Scheduled traffic stills through the engine's ordinary Wayfarer chase. */
const TRAFFIC_REVIEW = [
  { place: "gantry-hauler", vehicleId: "civil:gantry-hauler:0", seconds: 225, offset: [-65, 20, 45] as Vec3, description: "Freight Pioneer with its mounted load descending into Gantry Works" },
  { place: "faraday-courier", vehicleId: "civil:snare-courier:0", seconds: 80, offset: [-60, 20, 10] as Vec3, description: "Courier leaving Faraday for the satellite snare" },
];

function trafficShots(): Record<string, Shot> {
  const out: Record<string, Shot> = {};
  for (const { place: name, vehicleId, seconds, offset } of TRAFFIC_REVIEW) {
    const target = trafficPose(SOL_TRAFFIC, SOL_TRAFFIC.vehicles.get(vehicleId)!, seconds * 1000);
    const position = add(target.position, rotate(station.orientation, offset));
    const ship: Placement = { position, rotation: lookRotation(unit(sub(target.position, position)), rotate(station.orientation, [0, 1, 0])) };
    const place: Placed[] = SOL.structures.flatMap(at => (at.model === "STATION" ? [SPACE_MODELS.station.root, SPACE_MODELS.station.glazing] : SPACE_MODELS.depots.roots[at.model]).map(root => ({
      pack: at.model === "STATION" ? SPACE_MODELS.station.pack : SPACE_MODELS.depots.pack,
      root, at: { position: at.position, rotation: at.orientation },
    })));
    for (const id of trafficInterest(SOL_TRAFFIC, position, seconds * 1000)) {
      const vehicle = SOL_TRAFFIC.vehicles.get(id)!, pose = trafficPose(SOL_TRAFFIC, vehicle, seconds * 1000);
      const at: Placement = { position: pose.position, rotation: pose.orientation };
      for (const root of partRoots(vehicle.hull)) place.push({ pack: "ship", root, at, hull: vehicle.hull });
      if (vehicle.cargo) place.push({ pack: SPACE_MODELS.cargo.pack, root: SPACE_MODELS.cargo.roots[vehicle.cargo],
        at: { position: add(at.position, rotate(pose.orientation, CARGO_HANG)), rotation: at.rotation } });
    }
    out[`traffic-${name}`] = { ...chase(ship), place: [...place, ...starter(ship)], focus: ship.position };
    out[`traffic-${name}-close`] = { eye: add(target.position, rotate(station.orientation, scale(offset, 0.45))), target: target.position,
      up: rotate(station.orientation, [0, 1, 0]), fovY: 52 * DEG, place, focus: target.position };
  }
  return out;
}

/** A real-scale passing hull at the Moon's visible limb, with the unmodified gameplay chase camera. */
function apparentLimbShots(): Record<string, Shot> {
  const moon = body("LUNA"), radial = toSun(SOL, moon.position);
  const position = add(moon.position, scale(radial, moon.orbitalShell + 60));
  const toward = scale(radial, -1), side = unit(cross(toward, [0, 1, 0]));
  const forward = unit(add(scale(toward, Math.cos(55 * DEG)), scale(side, Math.sin(55 * DEG))));
  const player: Placement = { position, rotation: lookRotation(forward, radial) };
  const camera = chase(player);
  const center = unit(sub(moon.position, camera.eye));
  const angle = Math.asin(moon.radius / Math.hypot(...sub(moon.position, camera.eye)));
  const ray = unit(add(scale(center, Math.cos(angle - 0.015)), scale(side, Math.sin(angle - 0.015))));
  const hit = bodyHit(moon, camera.eye, ray)!;
  return Object.fromEntries(["front", "behind", "outside"].map(state => {
    const direction = state === "outside"
      ? unit(add(scale(center, Math.cos(angle + 0.015)), scale(side, Math.sin(angle + 0.015)))) : ray;
    const passing: Placement = {
      position: add(camera.eye, scale(direction, state === "front" ? hit - 80 : hit + 80)),
      rotation: lookRotation(side, radial),
    };
    return [`sky-limb-${state}`, { ...camera, place: [...starter(player), ...starter(passing)], focus: position }];
  }));
}

/** The shots `space:<name>` takes, by name. */
const SPACE_SHOTS: Readonly<Record<string, Shot>> = { ...shots(), ...apparentLimbShots(), ...depotShots(), ...ellisLandmarkShots(), ...gatheringShots(), ...outerTransferLandmarkShots(), ...gantryKestrelLandmarkShots(), ...enemyShots(), ...trafficShots() };

/** How fast the `drift` view's eye slides across (m/s), from where it stood at the view's first frame. */
const DRIFT = 1;

/**
 * One space shot: places its objects (each pack once in the world), takes away the probes (open space), and draws it
 * from its eye. Views: the shot as named; `nudged` (the eye 3 cm across, the frame after: what shimmers between the
 * two is float precision, at whatever distance the shot stands from the system's origin); and `drift`, the eye
 * sliding across at DRIFT, so `--frames` N, N + 1, … show a strip of it in motion (what shimmers there is faces drawn
 * twice in one plane).
 */
export async function spaceSubject(host: ShotHost, name: string): Promise<ShotSubject> {
  let shot = SPACE_SHOTS[name];
  // `space:helm:<SHIP>`: same light and parked pose as helm, through that painted ship's gameplay chase camera.
  if (name.startsWith("helm:")) {
    const [, hullId = ""] = name.split(":");
    const hull = CONTENT.ships[hullId];
    if (!hull) throw new Error(`space:${name}: no such hull (${Object.keys(CONTENT.ships).join(", ")})`);
    const base = SPACE_SHOTS.helm!, at = base.place.find(p => p.pack === "ship")!.at;
    shot = {
      ...base, ...chase(at, hullId),
      place: [...base.place.filter(p => p.pack !== "ship"),
        ...partRoots(hullId).map(root => ({ pack: "ship", root, at, hull: hullId }))],
    };
  }
  // `space:earth-ground:<lat>,<lon>[,<km above the ground>[,<bearing>[,<pitch below the horizon>]]]`: the 58° gameplay lens
  // over that place of Earth, at the page clock's start (Earth unturned, the clouds at their first phase); defaults 3.5 km, east, 35°.
  if (name.startsWith("earth-ground:")) {
    const [lat = NaN, lon = NaN, km = 3.5, bearing = 90, pitch = 35] = name.slice("earth-ground:".length).split(",").map(Number);
    if (![lat, lon, km, bearing, pitch].every(Number.isFinite)) throw new Error(`space:${name}: expected earth-ground:<lat>,<lon>[,<km>[,<bearing>[,<pitch>]]]`);
    const earth = body("EARTH"), prime = earth.prime, pole = earth.north, east = cross(pole, prime);
    const up = unit(add(add(scale(prime, Math.cos(lat * DEG) * Math.cos(lon * DEG)), scale(east, Math.cos(lat * DEG) * Math.sin(lon * DEG))), scale(pole, Math.sin(lat * DEG))));
    // The local north (the pole's direction along the ground) and east there; the heading is a bearing clockwise from north.
    const along = pole[0] * up[0] + pole[1] * up[1] + pole[2] * up[2];
    const north = unit([pole[0] - up[0] * along, pole[1] - up[1] * along, pole[2] - up[2] * along]);
    const heading = add(scale(north, Math.cos(bearing * DEG)), scale(cross(north, up), Math.sin(bearing * DEG)));
    const eye = add(earth.position, scale(up, earth.radius + km * 1000));
    const look = unit(add(scale(heading, Math.cos(pitch * DEG)), scale(up, -Math.sin(pitch * DEG))));
    shot = { eye, target: add(eye, scale(look, 100)), up, fovY: 58 * DEG, place: [], focus: eye };
    // Earth held still, so the stills differ only by the clouds' own motion.
    host.renderer.earthTurnSpeed = 0;
  }
  if (!shot) throw new Error(`space:${name}: no such shot (${Object.keys(SPACE_SHOTS).join(", ")})`);
  const { renderer } = host;
  const handles = new Map<string, PackHandle>();
  for (const id of new Set(shot.place.map(p => p.pack))) handles.set(id, (await host.pack(id)).handle);
  const mesh = (placed: Placed): readonly MeshHandle[] => {
    const meshes = handles.get(placed.pack)!.roots.get(placed.root);
    if (!meshes) throw new Error(`space:${name}: ${placed.pack} has no root ${placed.root}`);
    return meshes;
  };
  renderer.placeProbes([], 0);
  const forward = unit(sub(shot.target, shot.eye));
  const rotation = lookRotation(forward, shot.up ?? [0, 1, 0]);
  const across = unit(cross(shot.up ?? [0, 1, 0], forward));
  const eyeOf = (view: number, seconds: number): Vec3d =>
    view === 1 ? add(shot.eye, scale(across, 0.03)) : view === 2 ? add(shot.eye, scale(across, DRIFT * seconds)) : shot.eye;
  /** The page clock at the view's first frame: `drift` slides from there. */
  let start: number | null = null;
  // The origin starts at the eye, as a client arriving there would have it.
  renderer.space.camera(shot.eye, rotation, shot.fovY, 0.1);
  const standing = shot.place.map(p => shot.sky ? -1 : STANDING_STRUCTURES.findIndex(structure =>
    structure.pack === p.pack && structure.roots.includes(p.root) && structure.scale === (p.at.scale ?? 1) &&
    structure.position.every((value, axis) => value === p.at.position[axis]) &&
    structure.rotation.every((value, axis) => value === p.at.rotation[axis])));
  if (standing.some(index => index >= 0)) renderer.placeStandingBaked(await loadStandingBake());
  // The stations' moving parts stand with them, posed on the shot's clock (station-motion.ts).
  const motion = standing.some(index => index >= 0) ? createStationMotion(renderer, (await host.pack(MOTION_PACK)).handle.roots) : null;
  for (const [index, p] of shot.place.entries()) {
    const tint = p.tint ?? (p.hull ? paintTint(p.hull) : undefined);
    for (const m of mesh(p)) {
      const placed = renderer.space.placeCopies(m, p.at, { castsShadow: true, standing: standing[index]! >= 0, sunBake: standing[index]! + 1, ...(tint && (!p.hull || m.paint.tint === "schemePrimary") ? { tint } : {}) });
      if (p.pack === SPACE_MODELS.station.pack && (p.root === SPACE_MODELS.station.root || p.root === SPACE_MODELS.station.glazing))
        for (const item of placed) renderer.world.setBaked(item.instance, true);
    }
  }
  const stationPack = handles.get(SPACE_MODELS.station.pack);
  if (stationPack) {
    const anchor = shot.place.find(p => p.pack === SPACE_MODELS.station.pack)!.at;
    renderer.placeSpaceBaked(await loadFaradayBake(), [stationPack], { position: anchor.position, rotation: anchor.rotation });
  }
  const fieldRoots = new Map<string, readonly MeshHandle[]>();
  if (shot.fields) for (const id of [SPACE_MODELS.rocks.pack, SPACE_MODELS.wreck.pack, SPACE_MODELS.cargo.pack]) {
    for (const [root, meshes] of (await host.pack(id)).handle.roots) fieldRoots.set(root, meshes);
  }
  const fields = shot.fields ? createFieldView({ renderer }, () => fieldRoots) : null;
  let previous = 0;
  const eye: Vec3 = [0, 0, 0];
  return {
    views: ["view", "nudged", "drift"],
    enter(): void { renderer.cut(); start = null; previous = 0; },
    draw(view, seconds, width, height): void {
      start ??= seconds;
      const position = eyeOf(view, seconds - start);
      eye[0] = position[0]; eye[1] = position[1]; eye[2] = position[2];
      const camera = renderer.space.camera(eye, rotation, shot.fovY, 0.1);
      if (shot.cacheLights) drawCacheLights(renderer, eye, rotation, seconds - start, undefined, shot.cacheLights);
      motion?.update(eye, rotation, seconds);
      fields?.update(eye, rotation, shot.fovY, height / devicePixelRatio, Math.max(0, seconds - previous), seconds);
      previous = seconds;
      const resolution = host.options.resolution === "native" ? devicePixelRatio : Number(host.options.resolution ?? 100) / 100;
      renderer.render(camera, renderer.space.lighting(shot.sky ?? SOL_SKY, shot.focus, hullRadius(STARTER_HULL)), width, height, Math.min(1, resolution / devicePixelRatio));
    },
  };
}
