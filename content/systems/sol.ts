import type { SystemSource } from "../../src/shared/content/types";
import { DEPOT_SHAPES, depotColliders } from "../../src/shared/depot-shape";
import { FARADAY_COLLIDERS, FARADAY_SHAPE } from "../../src/shared/station-shape";
import { add, axisAngle, conjugate, cross, dot, lookRotation, multiply, normalize, rotate, scale, sub, type Vec3 } from "../../src/shared/flight";
import { ORBITAL_SHELL, orbitPose, orbitUp, renamedGround, type BodyAxes, type GroundPoint } from "../../src/shared/orbit";
import { ELLIS_BOOSTER_OFFSET, ELLIS_BOOSTER_ROTATION, ELLIS_GREENHOUSE_OFFSET, ELLIS_GREENHOUSE_ROTATION } from "../ellis-approach";
import { LUNAR_DIRECTION, LUNAR_TURN, ORBIT_LANDMARK_ROTATION, OUTER_TRANSFER_PLACES, TRANSFER_LANDMARK_ROTATION } from "../outer-transfer";
import { placeGantry, placeKestrel, GANTRY_TURN, GANTRY_WORKS_AT, SPOIL_ROTATION, HOPPER_ROTATION, ENGINE_SOCKET_ROTATION } from "../gantry-kestrel";
import { EARTH_AXES, SOL_SUN } from "../../src/shared/sol-frame";
import { TYCHO } from "../zones/tycho";

/** Earth's play radius (m): the scale everything else follows. */
const EARTH_RADIUS = 10_000;
/** Play metres for a true length (km): in true ratio to Earth's radius. */
const playMetres = (km: number) => EARTH_RADIUS * km / 6371;
/** The distances between bodies, as a share of true. */
const SKY = 1 / 2;
/** The gaps between planets' orbits, as a share of true. */
const ORBIT_GAPS = SKY / 20;
/**
 * Mean Sun distances (million km), rounded from NASA's planetary fact sheet and Ceres facts:
 * https://nssdc.gsfc.nasa.gov/planetary/factsheet/
 * https://science.nasa.gov/dwarf-planets/ceres/facts/
 * Circular orbits on one plane at chosen angles (below), not an ephemeris.
 */
const ORBITAL_RADIUS = { VENUS: 108.2, EARTH: 149.6, MARS: 228, CERES: 413 } as const;
/** A hub's own body fills this much of its sky (degrees), independently of inter-region distance. */
const HUB_VIEWS = { LUNA: 35, MARS: 40, VENUS: 45, CERES: 45, SUN: 40 } as const;
const hubDistance = (r: number, body: keyof typeof HUB_VIEWS) => r / Math.sin(HUB_VIEWS[body] / 2 * Math.PI / 180);

const EARTH_R = playMetres(6371), LUNA_R = playMetres(1737.4), MARS_R = playMetres(3389.5), VENUS_R = playMetres(6051.8), CERES_R = playMetres(473);
/** The sun's radius: its true size (695,700 km) against its true distance, at the orbits' scale and doubled as the sky is. */
const SUN_R = playMetres(695_700) * ORBIT_GAPS / SKY;
/**
 * Sundown's height: low enough that the sun is a dome of fire standing on the deck's rail, some 54° across, and well
 * clear of the shell that stops a ship.
 */
const SUNDOWN_ALTITUDE = SUN_R / Math.sin(27 * Math.PI / 180) - ORBITAL_SHELL * SUN_R;
// Earth's axes and the sun: shared/sol-frame.ts, which the measured sky shares.
// The axes the Moon's neighbourhood was authored against (Highport's ground point names a spot on them); the Moon itself
// is turned to face Earth (LUNA_AXES), and what hangs over it stays where it was authored.
const LAID_OUT_LUNA_AXES: BodyAxes = { north: [0.029949, 0.998304, 0.049915], prime: [-0.361992, 0.05738, -0.930413] };
const VENUS_AXES: BodyAxes = { north: [0, -1, 0], prime: [1, 0, 0] };
/** A body at `position` as the orbit math reads it. */
const shelled = (position: Vec3, r: number, axes: BodyAxes) => ({ position, orbitalShell: ORBITAL_SHELL * r, ...axes });
/** A hub's orbit at its body's authored angular diameter. */
const hubOrbit = (r: number, body: keyof typeof HUB_VIEWS, ground: GroundPoint) => ({ ...ground, altitude: hubDistance(r, body) - ORBITAL_SHELL * r });

// Earth at the origin; its stations hang low over it, each at its own height above the surface (play metres).
const EARTH_AT: Vec3 = [0, 0, 0];
/** An Earth station's orbit: its ground point, and `height` m above Earth's surface (the orbit counts from the keep-out shell). */
const lowOver = (ground: GroundPoint, height: number) => ({ body: "EARTH" as const, ...ground, altitude: height - (ORBITAL_SHELL - 1) * EARTH_R });
// Faraday over eastern France with its rooms' north on Earth's. Ellis Yard and Gantry Works keep the ground points
// (and headings) they were laid out over, so each station's sun, its rooms' sun patches and the yard's sun-facing wing
// stay as tuned: lowering a station moves it straight down its own up and turns nothing. Ellis Yard stands over the
// Atlantic off Morocco and Portugal, Gantry Works over the Arctic Ocean north of Siberia.
const FARADAY_ORBIT = lowOver({ latitude: 48, longitude: 5, heading: 0 }, 3500);
const YARD_ORBIT = lowOver({ latitude: 34.99246761, longitude: -11.94409814, heading: 112.636 }, 3000);
const WORKS_ORBIT = lowOver({ latitude: 82.88183848, longitude: 127.81931405, heading: GANTRY_TURN }, 2500);
const EARTH_BODY = shelled(EARTH_AT, EARTH_R, EARTH_AXES);
const FARADAY_POSE = orbitPose(EARTH_BODY, FARADAY_ORBIT);
/**
 * Earth's arrival, in Faraday's axes: a kilometre west of Faraday and level with its wheel. Ellis Yard and Gantry Works
 * lie about 120° apart round Faraday, and a ride flown at the station from either drops out where its line passes
 * nearest the spread, so the spread stands between their two sides, swung toward the yard's: a Quick Warp from the yard
 * stops short with Faraday 35° off the nose, in view, and one from the Gantry road stops beside it (96° off) instead of
 * swerving past its hull to stop beyond it; a Warp home from the Moon stops with it 35° off. The spread keeps clear of
 * the Split Booster's and the Tethered Greenhouse's discovery reaches (a Warp in never finds either), of both Faraday
 * lanes and of the Faraday Loop's gates.
 */
const EARTH_WARP_FROM_FARADAY: Vec3 = [-1046, 0, -147];
/** From Faraday toward Gantry Works, in Faraday's axes: the first flight out of Faraday. */
const FARADAY_TO_WORKS = normalize(GANTRY_WORKS_AT);

// The Moon stands at SKY of its true distance from Earth, west of Faraday and seen from it about a degree across. All
// that is authored round it (Highport, its fields, spawns and caches) was laid out against the Moon 8.7° across from
// Faraday; that layout stays rigid and the whole of it moves with the Moon. Mars and Ceres keep their own outward side
// (OUTER_SIDE), where the Moon was first laid out.
const OUTER_SIDE = normalize([0.045397, 0.926916, -0.372513]);
/** The lunar turn in the system's axes, about Faraday. */
const LUNAR_SWING = multiply(multiply(FARADAY_POSE.orientation, LUNAR_TURN), conjugate(FARADAY_POSE.orientation));
const AUTHORED_LUNA_AXES: BodyAxes = { north: rotate(LUNAR_SWING, LAID_OUT_LUNA_AXES.north), prime: rotate(LUNAR_SWING, LAID_OUT_LUNA_AXES.prime) };
const AUTHORED_HIGHPORT_GROUND: GroundPoint = { latitude: -44.73, longitude: -20.3, heading: -155 };
const HIGHPORT_UP = orbitUp(AUTHORED_LUNA_AXES, AUTHORED_HIGHPORT_GROUND.latitude, AUTHORED_HIGHPORT_GROUND.longitude);
const LUNAR_BEARING = rotate(FARADAY_POSE.orientation, LUNAR_DIRECTION);
/** Where the Moon was laid out, near Faraday: the reference every Moon-side coordinate is measured from. */
const LAID_OUT_LUNA_AT = add(FARADAY_POSE.position, scale(LUNAR_BEARING, LUNA_R / Math.sin(8.7 / 2 * Math.PI / 180)));
const LAID_OUT_HIGHPORT_AT = add(LAID_OUT_LUNA_AT, scale(HIGHPORT_UP, hubDistance(LUNA_R, "LUNA")));
// The Moon's place: on Faraday's lunar bearing, its centre SKY of the real Earth–Moon distance from Earth's centre.
const LUNA_AT = (() => {
  const along = dot(FARADAY_POSE.position, LUNAR_BEARING), range = playMetres(384_400) * SKY;
  const d = -along + Math.sqrt(along * along - dot(FARADAY_POSE.position, FARADAY_POSE.position) + range * range);
  return add(FARADAY_POSE.position, scale(LUNAR_BEARING, d));
})();
// ---- the planets' places ----------------------------------------------------------------------------------------
// The planets keep their real arrangement round the sun at the orbit-gap scale: on the plane they share, the sun 1 AU
// (on that scale) from Earth, each on its own orbit. Venus stands 40° off the sun on its near side, as bright as it gets;
// Mars and Ceres stand round the far side from it, so Earth lies between Venus and Mars in its sky (161° apart), Mars
// between Earth and Ceres in its own, and Earth shows 34° off the sun from Mars, clear of its glare.
/** The plane the planets share: Earth's north less its part along the sun (Sol's frame keeps a solstice). */
const ECLIPTIC_POLE = normalize(sub(EARTH_AXES.north, scale(SOL_SUN, dot(EARTH_AXES.north, SOL_SUN))));
/** On that plane, square to the sun: the side Venus stands on. */
const ECLIPTIC_SIDE = (() => {
  const side: Vec3 = [0, 0.529999, -0.847998];
  return normalize(sub(sub(side, scale(SOL_SUN, dot(side, SOL_SUN))), scale(ECLIPTIC_POLE, dot(side, ECLIPTIC_POLE))));
})();
const orbitRadius = (id: keyof typeof ORBITAL_RADIUS) => playMetres(ORBITAL_RADIUS[id] * 1e6) * ORBIT_GAPS;
/** The sun's place: the centre the planets are arranged round, along Sol's frame's sun from Earth. */
const SUN_AT = add(EARTH_AT, scale(SOL_SUN, orbitRadius("EARTH")));
/**
 * The Moon faces Earth as a tidally locked moon does: longitude 0 under Earth and its equator through the sun, so its
 * painted near side is the face Earth and Faraday see, the sun skims its poles, and its north is the planets' side.
 */
const LUNA_AXES: BodyAxes = (() => {
  const prime = normalize(sub(EARTH_AT, LUNA_AT)), pole = normalize(cross(prime, normalize(sub(SUN_AT, LUNA_AT))));
  return { north: dot(pole, ECLIPTIC_POLE) < 0 ? scale(pole, -1) : pole, prime };
})();
/** Highport's spot and heading on the turned Moon: the station hangs where it was authored. */
const HIGHPORT_GROUND = renamedGround(AUTHORED_LUNA_AXES, LUNA_AXES, AUTHORED_HIGHPORT_GROUND);

const HIGHPORT_LEAN = -80;
/** The Moon's arrival, 1.5 km over Highport as it hangs nadir-locked and 1.5 km south of it: in its leaned hull's axes. */
const LUNA_WARP_FROM_HIGHPORT = rotate(axisAngle([1, 0, 0], -HIGHPORT_LEAN * Math.PI / 180), [0, 1500, 1500]);
/** Tycho's beam point stands over the zone's own centre (content/zones/tycho.ts). */
const TYCHO_GROUND = { latitude: TYCHO.surface!.latitude, longitude: TYCHO.surface!.longitude, heading: 0 };
/** Tranquility Beacon over the Sea of Tranquility, upright over the Moon; its dish (+z) faces back from its heading, toward Tycho. */
const TRANQUILITY_POSE = orbitPose(shelled(LUNA_AT, LUNA_R, LUNA_AXES), hubOrbit(LUNA_R, "LUNA", { latitude: 8.5, longitude: 31.4, heading: 33 }));
/** A planet on its orbit, `degrees` round from Earth's side of the sun toward ECLIPTIC_SIDE. */
const onOrbit = (id: keyof typeof ORBITAL_RADIUS, degrees: number): Vec3 => {
  const turn = degrees * Math.PI / 180;
  return add(SUN_AT, scale(add(scale(SOL_SUN, -Math.cos(turn)), scale(ECLIPTIC_SIDE, Math.sin(turn))), orbitRadius(id)));
};
const VENUS_AT = (() => {
  const off = 40 * Math.PI / 180, earth = orbitRadius("EARTH"), venus = orbitRadius("VENUS");
  const ahead = earth * Math.cos(off) - Math.sqrt(venus * venus - (earth * Math.sin(off)) ** 2);
  return add(EARTH_AT, scale(add(scale(SOL_SUN, Math.cos(off)), scale(ECLIPTIC_SIDE, Math.sin(off))), ahead));
})();
const MARS_AT = onOrbit("MARS", -25);
const CERES_AT = onOrbit("CERES", -20);

/**
 * An outer world's neighbourhood is laid out against Earth's sun (SOL_SUN), then turned whole about the planets' pole
 * to stand the same way against its own: every place is lit from where the sun stands, and a world's sun lies round
 * the plane from Earth's by its place on its orbit.
 */
const turnedToSun = (at: Vec3) => {
  const sun = normalize(sub(SUN_AT, at)), turn = axisAngle(ECLIPTIC_POLE, Math.atan2(dot(cross(SOL_SUN, sun), ECLIPTIC_POLE), dot(SOL_SUN, sun)));
  return (v: Vec3): Vec3 => rotate(turn, v);
};
const atMars = turnedToSun(MARS_AT), atCeres = turnedToSun(CERES_AT);

// Each outer planet's own neighbourhood keeps the frame it was laid out in, away from the sun and toward the Moon's
// side (OUTER_SIDE), whatever its place: Deimos's road, its morning sun and the Belt's bearing stay as tuned.
const LAID_OUT_MARS_FRAME = normalize(add(scale(SOL_SUN, -1), scale(OUTER_SIDE, 1.5)));
/**
 * Mars's axes in that frame (along it, the sun across it, and their cross), so it turns with the sun: Deimos faces
 * its road under a morning sun, whatever hour Sol's frame keeps.
 */
const LAID_OUT_MARS_AXES: BodyAxes = (() => {
  const toward = scale(LAID_OUT_MARS_FRAME, -1), across = normalize(sub(SOL_SUN, scale(toward, dot(SOL_SUN, toward)))), third = cross(toward, across);
  const inFrame = ([a, b, c]: Vec3): Vec3 => add(add(scale(toward, a), scale(across, b)), scale(third, c));
  return { north: inFrame([-0.434123, 0.595112, -0.676298]), prime: inFrame([0.343969, -0.584347, -0.734998]) };
})();
const MARS_FRAME = atMars(LAID_OUT_MARS_FRAME);
const MARS_AXES: BodyAxes = { north: atMars(LAID_OUT_MARS_AXES.north), prime: atMars(LAID_OUT_MARS_AXES.prime) };
const DEIMOS_GROUND: GroundPoint = { latitude: -11.23, longitude: -55.64, heading: 70 };
const DEIMOS_UP = orbitUp(MARS_AXES, DEIMOS_GROUND.latitude, DEIMOS_GROUND.longitude);
const DEIMOS_AT = add(MARS_AT, scale(DEIMOS_UP, hubDistance(MARS_R, "MARS")));
const LAID_OUT_CERES_FRAME = normalize(add(scale(SOL_SUN, -1), scale(OUTER_SIDE, 0.5)));
const CERES_FRAME = atCeres(LAID_OUT_CERES_FRAME);
// The belt runs across Ceres's frame, Ceres's poles along it: its equator faces the road in. It is turned on its axis
// so Occator's bright spots (19.8°N, 239.3°E) stand in the sun on the side its arrival and its Reach both see.
const CERES_ALONG = atCeres(normalize(cross(LAID_OUT_CERES_FRAME, [0, 1, 0])));
const CERES_AXES: BodyAxes = (() => {
  const toDeimos = scale(CERES_FRAME, -1), turn = 70 * Math.PI / 180;
  return { north: CERES_ALONG, prime: add(scale(toDeimos, Math.cos(turn)), scale(cross(CERES_ALONG, toDeimos), Math.sin(turn))) };
})();
/** Ceres Reach lies beside Ceres, off its Deimos side, its whole field clear of the shell. */
const CERES_REACH_OFFSET = scale(normalize(add(scale(CERES_FRAME, -1), scale(CERES_ALONG, 0.4))), 6800);

// ---- regional terrain (fields) --------------------------------------------------------------
// A road tangent to Mars at Deimos, its side sunlit; the bands retain their dimensions, seeds and layers.
/** A road's frame: along `frame` level with the ground under `up`, its side, and its own up. */
const roadFrame = (frame: Vec3, up: Vec3) => {
  const along = normalize(sub(frame, scale(up, dot(frame, up)))), side = normalize(cross(along, up));
  return { along, side, up: cross(side, along) };
};
const { along: ROAD_ALONG, side: ROAD_SIDE, up: ROAD_UP } = roadFrame(MARS_FRAME, DEIMOS_UP);
/** The road as first laid out, against Earth's sun: the Moon's Rime, which took its bearings from it, keeps them. */
const LAID_OUT_ROAD = roadFrame(LAID_OUT_MARS_FRAME, orbitUp(LAID_OUT_MARS_AXES, DEIMOS_GROUND.latitude, DEIMOS_GROUND.longitude));
/** Mars terrain local to Deimos rather than scattered across interplanetary space. */
const onMarsRoad = (along: number, side = 0, up = 0) =>
  ({ from: "MARS", offset: add(sub(DEIMOS_AT, MARS_AT), add(scale(ROAD_ALONG, along), add(scale(ROAD_SIDE, side), scale(ROAD_UP, up)))) });
/** A direction in the regional road's frame, as a unit system vector. */
const roadward = (along: number, side: number, up: number) => normalize(add(scale(ROAD_ALONG, along), add(scale(ROAD_SIDE, side), scale(ROAD_UP, up))));
const LUNAR_ALONG = normalize(sub(LAID_OUT_HIGHPORT_AT, FARADAY_POSE.position));
const LUNAR_SIDE = normalize(cross(LUNAR_ALONG, rotate(FARADAY_POSE.orientation, [0, 1, 0])));
const LUNAR_UP = cross(LUNAR_SIDE, LUNAR_ALONG);
/** A point in the laid-out Faraday–Highport frame: `along` from Faraday toward Highport, then `side` and `up`. */
const inLunarFrame = (along: number, side = 0, up = 0): Vec3 =>
  add(FARADAY_POSE.position, add(scale(LUNAR_ALONG, along), add(scale(LUNAR_SIDE, side), scale(LUNAR_UP, up))));
/** A point in Faraday's axes. */
const besideFaraday = (local: Vec3): Vec3 => add(FARADAY_POSE.position, rotate(FARADAY_POSE.orientation, local));
/** A point of Earth's area, hung from Earth; of the Moon's (laid-out coordinates), hung from the Moon. Between the two areas lies open space. */
const nearEarth = (point: Vec3) => ({ from: "EARTH", offset: sub(point, EARTH_AT) });
const nearLuna = (point: Vec3) => ({ from: "LUNA", offset: sub(point, LAID_OUT_LUNA_AT) });
/** Mars-road coordinates expressed from the Breakers' activity anchor, in system axes. */
const fromBreakers = (along: number, side: number, up: number) => ({
  from: "THE_BREAKERS", offset: add(scale(ROAD_ALONG, along + 4000), add(scale(ROAD_SIDE, side - 3000), scale(ROAD_UP, up - 700))),
});
/** The Outer Marker and the Silent Telescope by it, in Faraday's axes. */
const OUTER_MARKER_OFFSET: Vec3 = [3200, -700, 5600];

const TELESCOPE_OFFSET: Vec3 = [4700, -1550, 5050];
const TELESCOPE_ROTATION = (() => {
  const at = besideFaraday(TELESCOPE_OFFSET), toSun = normalize(sub(SUN_AT, at)), toMarker = normalize(sub(besideFaraday(OUTER_MARKER_OFFSET), at));
  const flank = normalize(sub(toMarker, scale(toSun, dot(toMarker, toSun)))), tilt = 17 * Math.PI / 180;
  return lookRotation(sub(scale(toSun, Math.cos(tilt)), scale(flank, Math.sin(tilt))), scale(flank, -1));
})();

export const SOL_SOURCE: SystemSource = {
  id: "SOL",
  name: "Sol System",
  // The sun last: a body like the rest, at the centre the planets are arranged round, its poles the planets' plane's.
  bodies: [
    { id: "EARTH", name: "Earth", kind: "EARTH", level: [1, 4], position: EARTH_AT, radius: EARTH_R, ...EARTH_AXES },
    { id: "LUNA", name: "Luna", kind: "LUNA", level: [4, 9], position: LUNA_AT, radius: LUNA_R, ...LUNA_AXES },
    { id: "MARS", name: "Mars", kind: "MARS", level: [9, 13], position: MARS_AT, radius: MARS_R, ...MARS_AXES },
    { id: "VENUS", name: "Venus", kind: "VENUS", level: 15, position: VENUS_AT, radius: VENUS_R, ...VENUS_AXES },
    { id: "CERES", name: "Ceres", kind: "CERES", level: [18, 20], position: CERES_AT, radius: CERES_R, ...CERES_AXES },
    // The sun's region holds Sundown and its barge, both level 5.
    { id: "SUN", name: "Sol", kind: "SUN", level: 5, position: SUN_AT, radius: SUN_R, north: ECLIPTIC_POLE, prime: scale(SOL_SUN, -1) },
  ],
  warpAnchors: [
    // Each region's one unmarked arrival. A 400 m spread lets a short hop's nose line pass through it and fly straight,
    // with no turn; Earth's keeps its lane clearance from the Faraday–Ellis Yard traffic at that size.
    { id: "EARTH", radius: 400, at: { from: "FARADAY", offset: EARTH_WARP_FROM_FARADAY } },
    { id: "LUNA", radius: 400, at: { from: "LUNAR_HIGHPORT", offset: LUNA_WARP_FROM_HIGHPORT } },
    { id: "MARS", radius: 400, at: { from: "DEIMOS_FREEPORT", offset: [0, 5000, 0] } },
    { id: "VENUS", radius: 400, at: { from: "VENUS", offset: scale(normalize(sub(SUN_AT, VENUS_AT)), hubDistance(VENUS_R, "VENUS")) } },
    { id: "CERES", radius: 400, at: { from: "CERES", offset: scale(normalize(cross(CERES_ALONG, CERES_FRAME)), 10000) } },
    // The sun's own stands off Sundown, over its deck and a little out from the sun: the whole house lies under an arrival.
    { id: "SUN", radius: 400, at: { from: "SUNDOWN", offset: [400, 1500, -500] } },
  ],
  fields: [
    // A band of scattered rock across Ceres's frame, Ceres and its Reach in its middle.
    {
      id: "THE_BELT", name: "The Belt", level: 18, kind: "ROCK", at: { from: "CERES", offset: [0, 0, 0] },
      area: { shape: "BAND", along: CERES_ALONG, across: CERES_FRAME, length: 14000, width: 8000, thickness: 8000 },
      seed: 9157, strew: [{ density: 0.07, minRadius: 8, maxRadius: 110 }],
    },
    // Lone rocks along Deimos's local road, never across the empty Moon–Mars transfer.
    {
      id: "MARS_ROAD_DRIFT", name: "Mars Road Drift", level: 10, kind: "ROCK", at: onMarsRoad(-11000),
      area: { shape: "TUBE", to: onMarsRoad(11000), radius: 4200 }, seed: 91873,
      strew: [{ density: 0.09, minRadius: 25, maxRadius: 120 }, { density: 0.8, minRadius: 3, maxRadius: 15 }],
      tint: "#F7E6D8", clump: { size: 5000, gaps: 0.2 }, lane: { share: 1, ramp: 0 },
    },
    // Frozen spill on the Moon's Earthward side, round its lifeboat wrecks and harbour ice.
    {
      id: "LUNAR_HARBOUR_FROST", name: "Harbour Frost", level: 4, kind: "ICE", at: nearLuna(inLunarFrame(25_500)),
      area: { shape: "TUBE", to: nearLuna(inLunarFrame(28_500)), radius: 3500 }, seed: 24161,
      strew: [{ density: 0.2, minRadius: 20, maxRadius: 70 }, { density: 1.5, minRadius: 3, maxRadius: 12 }],
      clump: { size: 3000, gaps: 0.3 }, lane: { share: 1, ramp: 0 },
    },
  ],
  // Clear local roads. The Deimos road leaves and returns to its hub; no road fills the interplanetary transfer.
  lanes: [
    { id: "FARADAY_YARD", from: "FARADAY", to: "ELLIS_YARD", via: [{ from: "FARADAY", offset: [0, 1200, 0] }, { from: "ELLIS_YARD", offset: [0, 1200, 0] }], clear: 300 },
    // Descend beyond the Works' north end, then approach level: a 300 m tube directly above grazes the dish's rim.
    { id: "FARADAY_WORKS", from: "FARADAY", to: "GANTRY_WORKS", via: [{ from: "FARADAY", offset: [0, 1200, 0] }, { from: "GANTRY_WORKS", offset: [0, 1200, -600] }, { from: "GANTRY_WORKS", offset: [0, 0, -600] }], clear: 300 },
    { id: "MARS_ROAD", from: "DEIMOS_FREEPORT", to: "DEIMOS_FREEPORT", via: [onMarsRoad(0, 0, 1200), onMarsRoad(-11000), onMarsRoad(-11000, -8000), onMarsRoad(11000, -8000), onMarsRoad(11000), onMarsRoad(0, 0, 1200)], clear: 300 },
  ],
  structures: [
    {
      id: "FARADAY",
      name: "Faraday Station",
      zone: "FARADAY_STATION",
      level: 1,
      model: "STATION",
      // Its symbol (client/hud/marks.ts) and its centre in the regional chart overview, null at its geographic anchor (client/space/chart-placements.ts).
      mark: "station", chart: [336, 139],
      // Earth's hub, 3.5 km up over eastern France with its rooms' north on Earth's: Earth fills the sky below the wheel
      // (96° across, its horizon 42° down), in Sol's one morning sun (half past seven local solar below, at the June
      // solstice: 32° up in the east from the wheel; shared/sol-frame.ts). Its rooms' windows show this sky
      // (shared/station-sun.ts, view/sky.ts `zoneSky`).
      orbit: FARADAY_ORBIT,
      radius: FARADAY_SHAPE.radius,
      // Ships beamed up to, towed or new: 420 m out toward Gantry Works, north of the wheel and 200 m below its plane,
      // nosed straight at the Works with Earth's limb below the chase view. The station stands 165 m clear of the ball
      // behind it; the cradle runabouts and the loop race keep 250 m and more off.
      spread: { center: scale(FARADAY_TO_WORKS, 420), radius: 48, yaw: Math.atan2(FARADAY_TO_WORKS[0], FARADAY_TO_WORKS[2]), pitch: Math.asin(FARADAY_TO_WORKS[1]) },
      colliders: FARADAY_COLLIDERS,
    },
    {
      id: "ELLIS_YARD",
      name: "Ellis Yard",
      zone: "ELLIS_YARD",
      level: 1,
      model: "YARD",
      mark: "yard", chart: [439, 102],
      // 3.0 km up and 4.2 km from Faraday (28 s at 150 m/s), over the Atlantic off Morocco and Portugal. The yard and its
      // local arrival/course frame turn together so a new pilot beams up facing Faraday's side; YARD_SUN keeps the wing
      // facing the same sun.
      orbit: YARD_ORBIT,
      radius: DEPOT_SHAPES.YARD.radius,
      // The arrival ball rotates with the yard. Its nose keeps the bearing it was laid out on, to Faraday's side and
      // 20° below the yard's horizon (Faraday itself now stands 2° below it, 17° above the nose, inside the chase view);
      // the first marker ring of Your Ship follows the same departure line, clear of the yard.
      spread: { center: [165, 16, 150], radius: 12, yaw: -1.8675, pitch: -0.33576 },
      colliders: depotColliders("YARD"),
    },
    {
      id: "GANTRY_WORKS",
      name: "Gantry Works",
      zone: "GANTRY_WORKS",
      level: 2,
      model: "WORKS",
      mark: "works", chart: [398, 366],
      // 2.5 km up, 10.2 km from Faraday and 12.9 km from Ellis Yard, all three in sight over each other's horizon.
      orbit: WORKS_ORBIT,
      radius: DEPOT_SHAPES.WORKS.radius,
      // Towed ships wait south of the refinery, facing out.
      spread: { center: [-55, 40, 210], radius: 48, yaw: 0, pitch: 0 },
      colliders: depotColliders("WORKS"),
    },
    {
      id: "LUNAR_HIGHPORT",
      name: "Lunar Highport",
      zone: "LUNAR_HIGHPORT",
      level: 4,
      model: "ICE",
      mark: "depot", chart: [360, 110],
      // The Moon's hub, about 600 km from Faraday, over the south-western near side, leaned (HIGHPORT_LEAN) so the
      // Moon's centre stands 10° below level out of the office's north windows and Tycho about level, ahead in the lamp
      // keeper's east bay. Earth stands some 60° overhead, out of every window.
      orbit: { body: "LUNA", ...hubOrbit(LUNA_R, "LUNA", HIGHPORT_GROUND), lean: HIGHPORT_LEAN },
      radius: DEPOT_SHAPES.ICE.radius,
      // Towed ships wait north-east above the harbour arms, facing out.
      spread: { center: [110, 80, -130], radius: 48, yaw: 2.439335722080786, pitch: 0 },
      colliders: depotColliders("ICE"),
    },
    {
      id: "TYCHO_BEAM",
      name: "Tycho Relay",
      zone: "TYCHO",
      level: 5,
      model: "BEAM",
      mark: "beam", chart: null,
      // The co-op's transporter relay, straight over Tycho at a hub's height, its emitter down at the crater's floor.
      orbit: { body: "LUNA", ...hubOrbit(LUNA_R, "LUNA", TYCHO_GROUND) },
      radius: DEPOT_SHAPES.BEAM.radius,
      // Towed ships wait north of the drum, clear of the wings and the berth.
      spread: { center: [0, 30, -45], radius: 20, yaw: 0, pitch: 0 },
      colliders: depotColliders("BEAM"),
    },
    {
      id: "DEIMOS_FREEPORT",
      name: "Deimos Freeport",
      level: 10,
      model: "FREEPORT",
      mark: "freeport", chart: [479, 455],
      // Mars's hub, Mars whole and 40° across; the long transfer from the Moon is empty.
      orbit: { body: "MARS", ...hubOrbit(MARS_R, "MARS", DEIMOS_GROUND) },
      radius: DEPOT_SHAPES.FREEPORT.radius,
      colliders: depotColliders("FREEPORT"),
    },
    {
      id: "SUNDOWN",
      name: "Sundown",
      zone: "SUNDOWN",
      level: 5,
      model: "SUNDOWN",
      mark: "sundown", chart: [770, 314],
      // The sun's one place, on Earth's side of it a little north of the line between them. It flies on its side, its
      // deck's south rail toward the sun: from the deck the sun stands half set over the rail and never moves, and
      // Earth is a blue point low in the north behind the hall.
      orbit: { body: "SUN", latitude: 14, longitude: 0, heading: 0, altitude: SUNDOWN_ALTITUDE, lean: 97 },
      radius: DEPOT_SHAPES.SUNDOWN.radius,
      // Towed ships wait east of the deck and above it, clear of the berths.
      spread: { center: [98, 46, -24], radius: 30, yaw: 0, pitch: 0 },
      colliders: depotColliders("SUNDOWN"),
    },
  ],
  sites: [
    {
      id: "ELLIS_SPLIT_BOOSTER", name: "Split Booster", level: 1,
      at: { from: "FARADAY", offset: ELLIS_BOOSTER_OFFSET },
      rotation: ELLIS_BOOSTER_ROTATION,
      landmark: "split-booster", scale: 3,
      field: { kind: "DEBRIS", area: { shape: "BALL", radius: 145, flatten: 0.3 }, seed: 8721, rocks: { count: 5, minRadius: 3, maxRadius: 5, model: "salvage-plate" },
        ore: { common: "SCRAP_PLATE", seam: "SCRAP_PLATE", seamShare: 0 } },
    },
    {
      id: "ELLIS_GREENHOUSE", name: "Tethered Greenhouse", model: "WRECK", level: 1,
      at: { from: "FARADAY", offset: ELLIS_GREENHOUSE_OFFSET },
      rotation: ELLIS_GREENHOUSE_ROTATION,
      landmark: "greenhouse-tug", scale: 4,
    },
    {
      id: "GANTRY_SPOIL_STACKS", name: "Abandoned Spoil", level: 2,
      at: { from: "FARADAY", offset: placeGantry([1120, 270, -1550]) },
      rotation: SPOIL_ROTATION, landmark: "spoil-stacks", scale: 1.5,
      field: { kind: "ROCK", area: { shape: "BALL", radius: 100, flatten: 0.35 }, seed: 73203, rocks: { count: 6, minRadius: 4, maxRadius: 8 },
        ore: { common: "IRON_ORE", seam: "IRON_ORE", seamShare: 0 } },
    },
    {
      id: "GANTRY_SPILLED_HOPPER", name: "Cracked Hopper", level: 3,
      at: { from: "FARADAY", offset: placeGantry([1640, 650, -1820]) },
      rotation: HOPPER_ROTATION, landmark: "cracked-hopper", scale: 2,
      field: { kind: "DEBRIS", area: { shape: "BALL", radius: 105, flatten: 0.3 }, seed: 73204, rocks: { count: 4, minRadius: 3, maxRadius: 5, model: "salvage-plate" },
        ore: { common: "SCRAP_PLATE", seam: "BURNT_CAPACITOR", seamShare: 0.35 } },
    },
    // It keeps the id it had in the Kestrel's debris, which saves name. Its debris drifts beside the barrel, never in it:
    // three pieces a captain breaks for The Last Pictures' plate.
    {
      id: "KESTREL_TELESCOPE", name: "Silent Telescope", model: "WRECK", level: 3,
      at: { from: "FARADAY", offset: TELESCOPE_OFFSET },
      rotation: TELESCOPE_ROTATION, landmark: "dead-telescope", scale: 3,
      cache: { offset: [0, -25, 20], radius: 9, item: "BURNT_CAPACITOR", fragments: 4, lamp: [4.5, -26, 23] },
      field: { kind: "DEBRIS", area: { shape: "BALL", radius: 110, flatten: 0.4 }, seed: 73302, rocks: { count: 3, minRadius: 3, maxRadius: 4, model: "salvage-plate" },
        ore: { common: "MIRROR_SHARD", seam: "MIRROR_SHARD", seamShare: 0 } },
    },
    {
      id: "KESTREL_ENGINE_SOCKETS", name: "Empty Engine Mounts", model: "WRECK", level: 3,
      at: { from: "FARADAY", offset: placeKestrel([-3000, 1000, -3450]) },
      rotation: ENGINE_SOCKET_ROTATION, landmark: "engine-sockets", scale: 2.5,
    },
    {
      id: "OUTER_SATELLITE_SNARE", name: "Tangled Satellites", level: 4,
      at: { from: "FARADAY", offset: OUTER_TRANSFER_PLACES[0]!.offset },
      rotation: ORBIT_LANDMARK_ROTATION, landmark: "satellite-snare",
      field: { kind: "DEBRIS", area: { shape: "BALL", radius: 85, flatten: 0.3 }, seed: 9371, rocks: { count: 3, minRadius: 3, maxRadius: 5, model: "salvage-plate" },
        ore: { common: "SCRAP_PLATE", seam: "SCRAP_PLATE", seamShare: 0 } },
    },
    {
      id: "OUTER_GIANTS_BERTH", name: "Giant's Berth", model: "WRECK", level: 9,
      at: nearLuna(besideFaraday(OUTER_TRANSFER_PLACES[1]!.offset)),
      rotation: ORBIT_LANDMARK_ROTATION, landmark: "giants-berth",
    },
    {
      id: "TRANSFER_LIFEBOATS", name: "Lifeboat Ring", model: "WRECK", level: 4,
      at: nearLuna(besideFaraday(OUTER_TRANSFER_PLACES[2]!.offset)),
      rotation: TRANSFER_LANDMARK_ROTATION, landmark: "lifeboat-ring",
      cache: { offset: [0, -78, 40], radius: 9, item: "BURNT_CAPACITOR", fragments: 4, lamp: [0, -87, 52.8] },
    },
    {
      id: "TRANSFER_WATER_CANISTER", name: "Frozen Water Trail", model: "WRECK", level: 5,
      at: nearLuna(besideFaraday(OUTER_TRANSFER_PLACES[3]!.offset)),
      rotation: TRANSFER_LANDMARK_ROTATION, landmark: "water-canister",
    },
    {
      id: "GANTRY_ROCKS",
      name: "Gantry Rocks",
      level: 2,
      at: { from: "FARADAY", offset: placeGantry([420, 140, -1050]) },
      field: { kind: "ROCK", area: { shape: "BALL", radius: 560, flatten: 0.55 }, seed: 1201, rocks: { count: 230, minRadius: 4, maxRadius: 40 },
        ore: { common: "IRON_ORE", seam: "COBALT_ORE", seamShare: 0.12 } },
    },
    // The Works road's patrol places, each a small drift off the road's clear line, at about 0:23, 0:44 and 1:03
    // flying from Faraday (the road is 13.6 km, 1:31 to the Works): something to read and fight on the way, never across the flown line.
    {
      id: "SLAG_DRIFT", name: "Slag Drift", level: 2, at: { from: "GANTRY_WORKS", offset: [-1205, -705, -8655] },
      field: { kind: "ROCK", area: { shape: "BALL", radius: 300, flatten: 0.5 }, seed: 51071, tint: "#8C8780", lane: { share: 1, ramp: 0 },
        strew: [{ density: 400, minRadius: 10, maxRadius: 40 }, { density: 3000, minRadius: 2, maxRadius: 8 }, { density: 6000, minRadius: 0.3, maxRadius: 1.5 }] },
    },
    // A hauler broken open on the road, its crates in a slow cloud round it.
    {
      id: "HAULERS_SPILL", name: "Hauler's Spill", model: "WRECK", level: 2, at: { from: "GANTRY_WORKS", offset: [-711, -1600, -5072] },
      rotation: [0.18, 0.52, -0.11, 0.827], scale: 1.5,
      field: { kind: "CARGO", area: { shape: "BALL", radius: 250, flatten: 0.6 }, seed: 51073, lane: { share: 1, ramp: 0 },
        strew: [{ density: 3000, minRadius: 2, maxRadius: 3 }, { density: 8000, minRadius: 0.3, maxRadius: 1.2 }] },
    },
    {
      id: "THE_SCRAPLINE", name: "The Scrapline", level: 3, at: { from: "GANTRY_WORKS", offset: [526, 74, -2872] },
      field: { kind: "DEBRIS", area: { shape: "BALL", radius: 300, flatten: 0.4 }, seed: 51079, lane: { share: 1, ramp: 0 },
        strew: [{ density: 150, minRadius: 20, maxRadius: 35 }, { density: 1500, minRadius: 4, maxRadius: 12 }, { density: 5000, minRadius: 0.3, maxRadius: 1.4 }] },
    },
    {
      id: "OUTER_MARKER",
      name: "Outer Marker",
      landmark: "outer-marker",
      level: 2,
      at: { from: "FARADAY", offset: OUTER_MARKER_OFFSET },
    },
    {
      id: "KESTREL_WRECK",
      name: "Wreck of the Kestrel",
      model: "WRECK",
      level: 3,
      at: { from: "FARADAY", offset: placeKestrel([-2400, 450, -3100]) },
      rotation: [0.12, 0.62, -0.18, 0.754],
      scale: 2.2,
      field: { kind: "ROCK", area: { shape: "BALL", radius: 230, flatten: 0.45 }, seed: 3307, rocks: { count: 60, minRadius: 2, maxRadius: 9 } },
    },
    // Out on the Moon's trailing flank, 10 km from its centre and off the Earth line.
    {
      id: "LAGRANGE_DRIFT",
      name: "Lagrange Drift",
      level: 4,
      at: { from: "LUNA", offset: [3455, -7634, 5457] },
      field: { kind: "ROCK", area: { shape: "BALL", radius: 2600, flatten: 0.5 }, seed: 4407, rocks: { count: 140, minRadius: 6, maxRadius: 95 },
        ore: { common: "NICKEL_ORE", seam: "STARGLASS", seamShare: 0.12 } },
    },
    // Small abandoned hulls: the tug in Earth's area, the rest in the Moon's.
    {
      id: "LUNAR_TUG", name: "Orbit Tug Lifeboats", model: "WRECK", landmark: "lifeboat-ring", level: 3,
      at: nearEarth(inLunarFrame(7500, 1100)), rotation: ORBIT_LANDMARK_ROTATION, scale: 1,
      cache: { offset: [0, -78, 40], radius: 9, item: "BURNT_CAPACITOR", fragments: 4, lamp: [0, -87, 52.8] },
    },
    {
      id: "LUNAR_LIGHTER", name: "Ice Lighter Lifeboats", model: "WRECK", landmark: "lifeboat-ring", level: 4,
      at: nearLuna(inLunarFrame(24500, 1100)), scale: 1,
      cache: { offset: [0, -78, 40], radius: 9, item: "BURNT_CAPACITOR", fragments: 4, lamp: [0, -87, 52.8] },
    },
    {
      id: "HIGHPORT_TENDER", name: "Harbour Tender Lifeboats", model: "WRECK", landmark: "lifeboat-ring", level: 4,
      at: nearLuna(inLunarFrame(32500, 1100)), scale: 1,
      cache: { offset: [0, -78, 40], radius: 9, item: "BURNT_CAPACITOR", fragments: 4, lamp: [0, -87, 52.8] },
    },
    // A pirate stash guarded by the three cutters above it, 2.7 km past Breakwater Ice from Highport: five Gun Coils, and
    // three crates of what they took off the lane, one of them holding The Last Pictures' case. Level 5.
    {
      id: "LUNAR_STASH", name: "Pirate Stash", model: "WRECK", landmark: "lifeboat-ring", level: 5,
      at: nearLuna(inLunarFrame(26000, -2200, 300)), scale: 1,
      cache: { offset: [0, -78, 40], radius: 9, item: "GUN_COIL", fragments: 5, lamp: [0, -87, 52.8] },
      field: { kind: "CARGO", area: { shape: "BALL", radius: 90, flatten: 0.4 }, seed: 73213, rocks: { count: 3, minRadius: 2.5, maxRadius: 3, model: "cargo:CRATES" },
        ore: { common: "STOLEN_CARGO", seam: "STOLEN_CARGO", seamShare: 0 } },
    },
    // Patrol places: spent stages and frost in Earth's area, ice off the Moon's harbour.
    {
      id: "SPENT_STAGES", name: "Spent Stages", level: 2, at: nearEarth(inLunarFrame(3750, -1100, 300)),
      field: { kind: "DEBRIS", area: { shape: "BALL", radius: 300, flatten: 0.4 }, seed: 52081,
        strew: [{ density: 150, minRadius: 20, maxRadius: 35 }, { density: 1500, minRadius: 4, maxRadius: 12 }, { density: 5000, minRadius: 0.3, maxRadius: 1.4 }] },
    },
    {
      id: "FROST_VERGE", name: "Frost Verge", level: 3, at: nearEarth(inLunarFrame(5600, 2400, 300)),
      field: { kind: "ICE", area: { shape: "BALL", radius: 300, flatten: 0.5 }, seed: 52087, tint: "#F2F7FF",
        strew: [{ density: 150, minRadius: 10, maxRadius: 30 }, { density: 1500, minRadius: 2, maxRadius: 8 }, { density: 6000, minRadius: 0.3, maxRadius: 1.5 }] },
    },
    {
      id: "BREAKWATER_ICE", name: "Breakwater Ice", level: 4, at: nearLuna(inLunarFrame(28500, -1100, 300)),
      field: { kind: "ICE", area: { shape: "BALL", radius: 300, flatten: 0.5 }, seed: 52091, tint: "#F2F7FF",
        strew: [{ density: 150, minRadius: 10, maxRadius: 35 }, { density: 1500, minRadius: 2, maxRadius: 8 }, { density: 6000, minRadius: 0.3, maxRadius: 1.5 }] },
    },
    // Over the Sea of Tranquility at Highport's height: Sima's second bearing, far round the near side from her first,
    // so the two cross sharply, and away from the lane's pirates. Its dish faces Tycho, where they cross.
    {
      id: "TRANQUILITY_BEACON",
      name: "Tranquility Beacon",
      landmark: "tranquility-beacon",
      level: 4,
      at: { from: "LUNA", offset: sub(TRANQUILITY_POSE.position, LUNA_AT) }, rotation: TRANQUILITY_POSE.orientation,
    },
    // Orbital destinations over Tycho (levels 5–8): one sweeping asteroid belt grading from L5 yard drones on its
    // inner edge to L6 skiffs and L7 Brightline surveyors, then a broken freighter graveyard (L7–8) leading to Giant's Berth (L9).
    {
      id: "TYCHO_BELT", name: "Tycho Belt", level: [5, 7],
      at: { from: "LUNA", offset: [-4200, -7600, -1800] },
      field: { kind: "ROCK", area: { shape: "BALL", radius: 2200, flatten: 0.45 }, seed: 53089, rocks: { count: 150, minRadius: 6, maxRadius: 85 },
        ore: { common: "NICKEL_ORE", seam: "COBALT_ORE", seamShare: 0.14 } },
    },
    {
      id: "RIM_WRECKAGE", name: "Rim Wreckage", model: "WRECK", level: [7, 8],
      at: { from: "LUNA", offset: [-7400, -10860, 2152] },
      rotation: [0.16, -0.38, 0.22, 0.884], scale: 3.2,
      field: { kind: "CARGO", area: { shape: "BALL", radius: 750, flatten: 0.5 }, seed: 53113,
        rocks: { count: 48, minRadius: 5, maxRadius: 28 },
        strew: [{ density: 2200, minRadius: 2, maxRadius: 3.5 }, { density: 5500, minRadius: 0.3, maxRadius: 1.2 }] },
    },
    // The old road's terrain now belongs to its level's region: L9 on the Moon's outer side, L10–11 around Deimos.
    // Ice shed off the Moon's far side; the whole band turns with the lunar neighbourhood.
    {
      id: "THE_RIME", name: "The Rime", level: 9,
      at: { from: "LUNA", offset: rotate(LUNAR_SWING, add(scale(OUTER_SIDE, 10000), scale(LAID_OUT_ROAD.side, 3000))) },
      field: {
        kind: "ICE", area: { shape: "BAND", along: rotate(LUNAR_SWING, LAID_OUT_ROAD.side), across: rotate(LUNAR_SWING, LAID_OUT_ROAD.along), length: 6000, width: 1700, thickness: 2600 }, seed: 40913,
        strew: [
          { density: 4, minRadius: 25, maxRadius: 140 }, { density: 70, minRadius: 5, maxRadius: 25 },
          { density: 140, minRadius: 2, maxRadius: 5 }, { density: 2600, minRadius: 0.2, maxRadius: 0.9 },
        ],
        tint: "#F2F7FF", clump: { size: 1400, gaps: 0.35 },
      },
    },
    // Hulls from the old Moon-Mars traffic, drifted together off the road, that Brightline holds the licence to strip: a
    // graveyard of freighters whole and broken, tanks and girder frames up to 300 m long, in knots that read from the lane.
    {
      id: "THE_BREAKERS", name: "The Breakers", level: [9, 10], at: onMarsRoad(-4000, 3000, 700),
      field: {
        kind: "DEBRIS", area: { shape: "BALL", radius: 2300, flatten: 0.55 }, seed: 52261,
        strew: [
          { density: 6, minRadius: 60, maxRadius: 150 }, { density: 10, minRadius: 20, maxRadius: 45 },
          { density: 600, minRadius: 2, maxRadius: 6 }, { density: 1800, minRadius: 0.3, maxRadius: 1.4 },
        ],
        tint: "#E9E2D6", clump: { size: 800, gaps: 0.45 },
      },
    },
    // A broken ribbon of pale mineral dust across the road: transparent, band-aligned wisps, nothing to hit.
    {
      id: "OCHRE_VEIL", name: "The Ochre Veil", level: [9, 11], at: onMarsRoad(3000, -600, 400),
      field: {
        kind: "DUST", area: { shape: "BAND", along: roadward(0, 1, 0.55), across: ROAD_ALONG, length: 9000, width: 1300, thickness: 700 }, seed: 61117,
        strew: [{ density: 70, minRadius: 60, maxRadius: 220 }, { density: 2400, minRadius: 0.2, maxRadius: 0.8 }],
        tint: "#E6DDD0", clump: { size: 2200, gaps: 0.4 }, lane: { share: 0.5, ramp: 800 },
      },
    },
    // A bulk freighter Red Shadow caught and gutted, five times the Kestrel's size (about 250 m), its containers spilled
    // in a slow cloud round it: 1.2 km off the lane, turned mostly broadside to it, a landmark from the road.
    {
      id: "SCATTERED_FREIGHT", name: "Scattered Freight", model: "WRECK", level: 11, at: onMarsRoad(8500, -1200, -200),
      rotation: [0.21, -0.44, 0.13, 0.862], scale: 5,
      field: {
        kind: "CARGO", area: { shape: "BALL", radius: 950, flatten: 0.6 }, seed: 70321,
        strew: [{ density: 380, minRadius: 2, maxRadius: 3 }, { density: 1500, minRadius: 0.3, maxRadius: 1.2 }],
        clump: { size: 380, gaps: 0.25 },
      },
    },
    // Rubble off Mars's moons, a red band across Deimos's local road: rocks up to 200 m.
    {
      id: "THE_SCREE", name: "The Scree", level: [9, 11], at: onMarsRoad(-8000, -500, 600),
      field: {
        kind: "ROCK", area: { shape: "BAND", along: ROAD_UP, across: ROAD_ALONG, length: 8500, width: 3000, thickness: 5000 }, seed: 83357,
        strew: [
          { density: 0.5, minRadius: 60, maxRadius: 200 }, { density: 5, minRadius: 20, maxRadius: 60 },
          { density: 40, minRadius: 5, maxRadius: 20 }, { density: 130, minRadius: 2, maxRadius: 5 },
          { density: 2400, minRadius: 0.2, maxRadius: 0.9 },
        ],
        tint: "#F4C6A8", clump: { size: 1700, gaps: 0.5 }, lane: { share: 0.03, ramp: 900 },
      },
    },
    {
      id: "PHOBOS_SHOAL",
      name: "Phobos Shoal",
      level: [12, 13],
      // Four minutes out from Deimos (its axes), off Mars's limb.
      at: { from: "DEIMOS_FREEPORT", offset: [-4920, -3609, 35563] },
      field: { kind: "ROCK", area: { shape: "BALL", radius: 3400, flatten: 0.35 }, seed: 7790, rocks: { count: 170, minRadius: 8, maxRadius: 120 },
        ore: { common: "TITANIUM_ORE", seam: "IRIDIUM_ORE", seamShare: 0.12 } },
    },
    {
      id: "CERES_REACH",
      name: "Ceres Reach",
      level: 18,
      at: { from: "CERES", offset: CERES_REACH_OFFSET },
      field: { kind: "ROCK", area: { shape: "BALL", radius: 5200, flatten: 0.4 }, seed: 3133, rocks: { count: 230, minRadius: 10, maxRadius: 160 },
        ore: { common: "PLATINUM_ORE", seam: "PALLADIUM_ORE", seamShare: 0.12 } },
    },
    {
      id: "HALCYON_WRECK",
      name: "Wreck of the Halcyon",
      model: "WRECK",
      level: 20,
      at: { from: "CERES_REACH", offset: [7400, 1500, 9200] },
      rotation: [-0.3, 0.21, 0.08, 0.927],
      scale: 1.6,
    },

    {
      id: "SUN_DIPPER", name: "Sun Dipper", model: "WRECK", level: 5,
      at: { from: "SUNDOWN", offset: [1060, 330, 2350] }, rotation: [0.12, 0.3, -0.08, 0.94], scale: 2,
      field: { kind: "DEBRIS", area: { shape: "BALL", radius: 110, flatten: 0.3 }, seed: 51910, rocks: { count: 9, minRadius: 3, maxRadius: 5, model: "salvage-plate" },
        ore: { common: "SCRAP_PLATE", seam: "BURNT_CAPACITOR", seamShare: 0.5 } },
    },
  ],
  // Geographic extents stay independent of activity anchors; shared place proximity adds the approach reach.
  waypoints: [
    { id: "FARADAY", activities: [{ kind: "RACE", raceId: "FARADAY_LOOP" }, { kind: "TRANSPORTER", stationId: "FARADAY" }] },
    { id: "ELLIS_YARD", activities: [{ kind: "TRANSPORTER", stationId: "ELLIS_YARD" }] },
    { id: "GANTRY_WORKS", activities: [{ kind: "TRANSPORTER", stationId: "GANTRY_WORKS" }] },
    { id: "LUNAR_HIGHPORT", activities: [{ kind: "TRANSPORTER", stationId: "LUNAR_HIGHPORT" }] },
    { id: "TYCHO_BEAM", activities: [{ kind: "TRANSPORTER", stationId: "TYCHO_BEAM" }] },
    { id: "SUNDOWN", activities: [{ kind: "TRANSPORTER", stationId: "SUNDOWN" }] },
    { id: "DEIMOS_FREEPORT", radius: 340, activities: [] },
    { id: "ELLIS_SPLIT_BOOSTER", radius: 260, activities: [{ kind: "GATHERING", fieldId: "ELLIS_SPLIT_BOOSTER" }] },
    { id: "ELLIS_GREENHOUSE", radius: 360, activities: [] },
    { id: "GANTRY_SPOIL_STACKS", radius: 250, activities: [{ kind: "GATHERING", fieldId: "GANTRY_SPOIL_STACKS" }, { kind: "COMBAT", spawnId: "GANTRY_SPOIL_DRONES" }] },
    { id: "GANTRY_SPILLED_HOPPER", radius: 300, activities: [{ kind: "GATHERING", fieldId: "GANTRY_SPILLED_HOPPER" }] },
    { id: "KESTREL_TELESCOPE", radius: 300, activities: [{ kind: "GATHERING", cacheId: "KESTREL_TELESCOPE" }, { kind: "GATHERING", fieldId: "KESTREL_TELESCOPE" }, { kind: "COMBAT", spawnId: "TELESCOPE_DRONES" }] },
    { id: "KESTREL_ENGINE_SOCKETS", radius: 300, activities: [] },
    { id: "OUTER_SATELLITE_SNARE", radius: 340, activities: [{ kind: "GATHERING", fieldId: "OUTER_SATELLITE_SNARE" }] },
    { id: "OUTER_GIANTS_BERTH", radius: 300, activities: [{ kind: "COMBAT", spawnId: "COLOSSUS" }] },
    { id: "TRANSFER_LIFEBOATS", radius: 350, activities: [{ kind: "GATHERING", cacheId: "TRANSFER_LIFEBOATS" }] },
    { id: "TRANSFER_WATER_CANISTER", radius: 150, activities: [] },
    { id: "OUTER_MARKER", radius: 100, activities: [] },
    { id: "TRANQUILITY_BEACON", radius: 100, activities: [] },
    { id: "GANTRY_ROCKS", radius: 700, activities: [{ kind: "GATHERING", fieldId: "GANTRY_ROCKS" }, { kind: "RACE", raceId: "GANTRY_NEEDLE" }] },
    { id: "SLAG_DRIFT", radius: 400, activities: [{ kind: "COMBAT", spawnId: "WORKS_ROAD_DRONES" }] },
    { id: "HAULERS_SPILL", radius: 350, activities: [{ kind: "COMBAT", spawnId: "SPILL_SKIFFS" }] },
    { id: "THE_SCRAPLINE", radius: 400, activities: [{ kind: "COMBAT", spawnId: "WORKS_ROAD_PICKETS" }] },
    { id: "KESTREL_WRECK", radius: 450, activities: [{ kind: "COMBAT", spawnId: "KESTREL_DRONES" }] },
    { id: "LAGRANGE_DRIFT", radius: 3200, activities: [{ kind: "GATHERING", fieldId: "LAGRANGE_DRIFT" }] },
    { id: "LUNAR_TUG", radius: 300, activities: [{ kind: "GATHERING", cacheId: "LUNAR_TUG" }, { kind: "COMBAT", spawnId: "TUG_DRONES" }] },
    { id: "LUNAR_LIGHTER", radius: 300, activities: [{ kind: "GATHERING", cacheId: "LUNAR_LIGHTER" }, { kind: "COMBAT", spawnId: "LIGHTER_CUTTERS" }] },
    { id: "HIGHPORT_TENDER", radius: 300, activities: [{ kind: "GATHERING", cacheId: "HIGHPORT_TENDER" }, { kind: "COMBAT", spawnId: "TENDER_CUTTERS" }] },
    { id: "LUNAR_STASH", radius: 300, activities: [{ kind: "GATHERING", cacheId: "LUNAR_STASH" }, { kind: "GATHERING", fieldId: "LUNAR_STASH" }, { kind: "COMBAT", spawnId: "LUNAR_AMBUSH" }] },
    { id: "SPENT_STAGES", radius: 400, activities: [{ kind: "COMBAT", spawnId: "SPENT_STAGES_DRONES" }] },
    { id: "FROST_VERGE", radius: 400, activities: [{ kind: "COMBAT", spawnId: "LUNAR_FROST_DRONES" }] },
    { id: "BREAKWATER_ICE", radius: 400, activities: [{ kind: "COMBAT", spawnId: "LUNAR_HARBOUR_CUTTERS" }] },
    { id: "TYCHO_BELT", radius: 3000, activities: [
      { kind: "GATHERING", fieldId: "TYCHO_BELT" },
      { kind: "COMBAT", spawnId: "TYCHO_BELT_DRONES" },
      { kind: "COMBAT", spawnId: "TYCHO_BELT_SKIFFS" },
      { kind: "COMBAT", spawnId: "TYCHO_BELT_SURVEYORS" },
    ] },
    { id: "RIM_WRECKAGE", radius: 2000, activities: [{ kind: "COMBAT", spawnId: "RIM_SURVEYORS" }, { kind: "COMBAT", spawnId: "RIM_CORSAIRS" }] },
    { id: "THE_RIME", radius: 7000, activities: [] },
    { id: "OCHRE_VEIL", radius: 9500, activities: [{ kind: "COMBAT", spawnId: "MARS_ROAD_SURVEYORS" }, { kind: "COMBAT", spawnId: "MARS_ROAD_SCAVENGERS" }, { kind: "COMBAT", spawnId: "MARS_ROAD_CREWS" }, { kind: "COMBAT", spawnId: "MARS_ROAD_RELAY_DRONES" }] },
    { id: "THE_BREAKERS", radius: 2600, activities: [{ kind: "COMBAT", spawnId: "BREAKERS_DRONES" }, { kind: "COMBAT", spawnId: "BREAKERS_CUTTERS" }] },
    { id: "SCATTERED_FREIGHT", radius: 1200, activities: [{ kind: "COMBAT", spawnId: "FREIGHT_RAIDERS" }] },
    { id: "THE_SCREE", radius: 10_600, activities: [{ kind: "COMBAT", spawnId: "SCREE_RAIDERS" }, { kind: "COMBAT", spawnId: "MARS_ROAD_WORKERS" }, { kind: "COMBAT", spawnId: "MARS_ROAD_PICKETS" }] },
    { id: "PHOBOS_SHOAL", radius: 4200, activities: [{ kind: "GATHERING", fieldId: "PHOBOS_SHOAL" }, { kind: "COMBAT", spawnId: "SHADOW_CUTTERS" }, { kind: "COMBAT", spawnId: "SHADOW_MARAUDER" }] },
    { id: "CERES_REACH", radius: 6000, activities: [{ kind: "GATHERING", fieldId: "CERES_REACH" }, { kind: "RACE", raceId: "CERES_SLALOM" }] },
    { id: "HALCYON_WRECK", radius: 100, activities: [] },
    { id: "SUN_DIPPER", radius: 300, activities: [{ kind: "GATHERING", fieldId: "SUN_DIPPER" }] },
  ],
  exploration: [
    { id: "YARD_LIGHTS", places: ["FARADAY", "ELLIS_YARD", "ELLIS_SPLIT_BOOSTER", "ELLIS_GREENHOUSE", "OUTER_MARKER", "KESTREL_TELESCOPE"], at: [1220, 540], radius: [235, 215] },
    { id: "GANTRY_YARDS", places: ["GANTRY_WORKS", "GANTRY_ROCKS", "GANTRY_SPOIL_STACKS", "GANTRY_SPILLED_HOPPER", "SLAG_DRIFT", "HAULERS_SPILL", "THE_SCRAPLINE"], at: [1050, 600], radius: [120, 100] },
    { id: "KESTREL_DEBRIS", places: ["KESTREL_WRECK", "KESTREL_ENGINE_SOCKETS"], at: [1350, 600], radius: [120, 100] },
    { id: "ICE_DRIFT", places: ["OUTER_SATELLITE_SNARE", "LUNAR_TUG", "SPENT_STAGES", "FROST_VERGE"], at: [1020, 290], radius: [170, 120] },
    { id: "LUNAR_LIGHTS", places: ["LUNAR_HIGHPORT", "TYCHO_BEAM", "TRANQUILITY_BEACON", "THE_RIME", "HIGHPORT_TENDER", "BREAKWATER_ICE", "LAGRANGE_DRIFT",
      "TYCHO_BELT", "RIM_WRECKAGE",
      "OUTER_GIANTS_BERTH", "TRANSFER_LIFEBOATS", "TRANSFER_WATER_CANISTER", "LUNAR_LIGHTER", "LUNAR_STASH"], at: [660, 345], radius: [180, 125] },
    { id: "MARTIAN_TRAFFIC", places: ["DEIMOS_FREEPORT", "PHOBOS_SHOAL", "THE_BREAKERS", "SCATTERED_FREIGHT", "THE_SCREE", "OCHRE_VEIL"], at: [420, 600], radius: [180, 155] },
    { id: "BELT_DEBRIS", places: ["CERES_REACH", "HALCYON_WRECK"], at: [160, 400], radius: [115, 135] },
    { id: "SUNWARD_RUN", places: ["SUNDOWN", "SUN_DIPPER"], at: [700, 90], radius: [90, 70] },
  ],
  // Members patrol alone, each round its own territory (shared/fight.ts placeTerritories): neutral ones at least 500 m
  // apart for readable single pulls, hostile ones far enough apart that fighting one never reaches its neighbours' aggro
  // range, and each about 250 m beyond that from its nearest, so a camp's spread follows from its count, never authored.
  // Every patrol comes back by its enemy's rank (rules.ts `respawnSeconds`): an ordinary one or a Prime after three
  // minutes, sooner with captains near, an elite or a boss after five minutes whoever is near. Every patrol keeps within its owning place's proximity, and
  // its enemy's level fits that place's (the content check holds both).
  spawns: [
    { id: "KESTREL_DRONES", enemyId: "RELAY_DRONE", at: { from: "KESTREL_WRECK", offset: [0, 320, 0] }, count: 5 },
    {
      id: "COLOSSUS",
      enemyId: "COLOSSUS",
      // Over the cradle's saddle, its 33 m hull clear of the landmark and its spares.
      at: { from: "OUTER_GIANTS_BERTH", offset: rotate(ORBIT_LANDMARK_ROTATION, [0, 85, 20]) },
      count: 1,
    },
    // Red Shadow above and below the Phobos Shoal's miners, clear of its rocks and of each other's aggro; the Marauder
    // is their boss.
    { id: "SHADOW_CUTTERS", enemyId: "SHADOW_CUTTER", at: { from: "PHOBOS_SHOAL", offset: [0, 3100, 0] }, count: 5 },
    { id: "SHADOW_MARAUDER", enemyId: "PIRATE_MARAUDER", at: { from: "PHOBOS_SHOAL", offset: [0, -3200, 0] }, count: 1 },
    // Working crews leave through traffic alone; Red Shadow's freight and Scree stretches stay dangerous, one raider at a time.
    // The Breakers' crews work its field's upper and lower faces, where its scrap thins enough to patrol.
    { id: "BREAKERS_DRONES", enemyId: "BRIGHTLINE_DRONE", disposition: "NEUTRAL", at: { from: "THE_BREAKERS", offset: [0, 1600, 0] }, count: 5 },
    { id: "BREAKERS_CUTTERS", enemyId: "BRIGHTLINE_CUTTER", disposition: "NEUTRAL", at: { from: "THE_BREAKERS", offset: [-500, -1600, 400] }, count: 5 },
    { id: "FREIGHT_RAIDERS", enemyId: "SHADOW_RAIDER", at: { from: "SCATTERED_FREIGHT", offset: [0, 150, 0] }, count: 5 },
    { id: "SCREE_RAIDERS", enemyId: "SHADOW_RAIDER", at: { from: "THE_SCREE", offset: atMars([2500, -1200, 1800]) }, count: 5 },
    // Above the small approach wrecks: outside their hulls, spoil rocks and the Works' clear tube.
    { id: "GANTRY_SPOIL_DRONES", enemyId: "SCOUT_DRONE", at: { from: "GANTRY_SPOIL_STACKS", offset: rotate(FARADAY_POSE.orientation, [0, 650, 0]) }, count: 4 },
    { id: "TELESCOPE_DRONES", enemyId: "SCOUT_DRONE", at: { from: "KESTREL_TELESCOPE", offset: rotate(FARADAY_POSE.orientation, [0, 600, 0]) }, count: 4 },
    // The crews at the abandoned hulls sit 500 m above each, without automatic aggro.
    { id: "TUG_DRONES", enemyId: "SCOUT_DRONE", at: { from: "LUNAR_TUG", offset: scale(LUNAR_UP, 500) }, count: 4 },
    { id: "LIGHTER_CUTTERS", enemyId: "PIRATE_CUTTER", disposition: "NEUTRAL", at: { from: "LUNAR_LIGHTER", offset: scale(LUNAR_UP, 500) }, count: 5 },
    { id: "TENDER_CUTTERS", enemyId: "PIRATE_CUTTER", disposition: "NEUTRAL", at: { from: "HIGHPORT_TENDER", offset: scale(LUNAR_UP, 500) }, count: 5 },
    // The return leg's outer shoulder, 1 km sideways and above its clear tube, beyond the solid drift.
    { id: "MARS_ROAD_WORKERS", enemyId: "BRIGHTLINE_CUTTER", disposition: "NEUTRAL", at: fromBreakers(-6000, -7000, 1000), count: 5 },
    { id: "MARS_ROAD_SURVEYORS", enemyId: "BRIGHTLINE_DRONE", disposition: "NEUTRAL", at: fromBreakers(0, -7000, 1000), count: 4 },
    { id: "MARS_ROAD_SCAVENGERS", enemyId: "SHADOW_RAIDER", disposition: "NEUTRAL", at: fromBreakers(6000, -7000, 1000), count: 5 },
    // Eventful roads, each patrol at its own place off its road's clear line and clear of every solid: Faraday–Gantry at
    // about 0:23, 0:44 and 1:03 flying; the Mars return leg's long straight at about 2:25, 4:30 and 5:00. Working crews
    // stay neutral. Off Highport the one hostile patrol is the three cutters guarding a pirate stash past Breakwater Ice.
    { id: "WORKS_ROAD_DRONES", enemyId: "SCOUT_DRONE", at: { from: "SLAG_DRIFT", offset: [0, 0, 0] }, count: 4 },
    // Red Shadow's skiffs picking over the hauler's spilled cargo leave passers be; Picked Over sends captains after them.
    { id: "SPILL_SKIFFS", enemyId: "SCAVENGER_SKIFF", at: { from: "HAULERS_SPILL", offset: [0, 0, 0] }, count: 5 },
    { id: "WORKS_ROAD_PICKETS", enemyId: "SCOUT_DRONE", at: { from: "THE_SCRAPLINE", offset: [0, 0, 0] }, count: 4 },
    { id: "SPENT_STAGES_DRONES", enemyId: "SCOUT_DRONE", at: { from: "SPENT_STAGES", offset: [0, 0, 0] }, count: 4 },
    { id: "LUNAR_FROST_DRONES", enemyId: "SCOUT_DRONE", at: { from: "FROST_VERGE", offset: [0, 0, 0] }, count: 4 },
    // The stash's own cutters, three of them, guarding its crates.
    { id: "LUNAR_AMBUSH", enemyId: "STASH_CUTTER", at: { from: "LUNAR_STASH", offset: scale(LUNAR_UP, 400) }, count: 3 },
    { id: "LUNAR_HARBOUR_CUTTERS", enemyId: "BLOCKADE_CUTTER", at: { from: "BREAKWATER_ICE", offset: [0, 0, 0] }, count: 5 },
    // Tycho Belt (levels 5–7): yard drones on the Tycho-facing rim, claim skiffs along the mid flank, Brightline surveyors above the far edge.
    { id: "TYCHO_BELT_DRONES", enemyId: "YARD_DRONE", at: { from: "TYCHO_BELT", offset: [-800, 1200, -1200] }, count: 5 },
    { id: "TYCHO_BELT_SKIFFS", enemyId: "CLAIM_SKIFF", at: { from: "TYCHO_BELT", offset: [1300, -900, -600] }, count: 5 },
    { id: "TYCHO_BELT_SURVEYORS", enemyId: "BRIGHTLINE_SURVEYOR", at: { from: "TYCHO_BELT", offset: [600, 1500, 1100] }, count: 5 },
    // Rim Wreckage (levels 7–8): Brightline surveyors on the outer debris, hostile Red Shadow corsairs guarding the freighter core.
    { id: "RIM_SURVEYORS", enemyId: "BRIGHTLINE_SURVEYOR", at: { from: "RIM_WRECKAGE", offset: [-900, 450, -500] }, count: 4 },
    { id: "RIM_CORSAIRS", enemyId: "SHADOW_CORSAIR", at: { from: "RIM_WRECKAGE", offset: [550, -150, 450] }, count: 6 },
    { id: "MARS_ROAD_PICKETS", enemyId: "BRIGHTLINE_DRONE", disposition: "NEUTRAL", at: fromBreakers(-9500, -7000, 1000), count: 4 },
    { id: "MARS_ROAD_CREWS", enemyId: "BRIGHTLINE_CUTTER", disposition: "NEUTRAL", at: fromBreakers(10500, -7000, 1000), count: 5 },
    { id: "MARS_ROAD_RELAY_DRONES", enemyId: "BRIGHTLINE_DRONE", disposition: "NEUTRAL", at: fromBreakers(12000, -4000, 600), count: 4 },
  ],
  // Laps and medals are stock-flight seconds; each race is scaled to the flight its level expects and paid from the
  // income curve over its lap (shared/race.ts resolveRaces), each medal's once-only milestone 1×, 2× or 3× a finish's pay.
  races: [
    {
      id: "FARADAY_LOOP",
      name: "The Faraday Loop",
      text: "Race one lap around Faraday Station. Fly over the greenhouse, past the parked ships and under the wheel. The dockhands will time you.",
      // 5.75 km centre line / 150 m/s = 38.3 s before turns. Flying-start medals require tight lines through
      // the apertures and anticipation of the stock 80°/s turns.
      // Reports estimate a 65 s practice lap; medals require anticipation rather than reactive pursuit.
      // It starts and finishes east of the station, across it from Earth's arrival: over the north-west greenhouse
      // arc past the queued freighters, round the south arc, under the wheel south-west of the spine (the cradle and
      // its runabouts are on the north side), then back over the north arc above the home spread.
      gates: [
        { at: { from: "FARADAY", offset: [520, 80, -200] }, radius: 45 },
        { at: { from: "FARADAY", offset: [250, 110, -550] }, radius: 45 },
        { at: { from: "FARADAY", offset: [-184, 90, -154] }, radius: 45 },
        { at: { from: "FARADAY", offset: [-560, 70, -80] }, radius: 45 },
        { at: { from: "FARADAY", offset: [-540, 30, 420] }, radius: 45 },
        { at: { from: "FARADAY", offset: [-240, 10, 640] }, radius: 45 },
        { at: { from: "FARADAY", offset: [180, 30, 650] }, radius: 45 },
        { at: { from: "FARADAY", offset: [560, -30, 300] }, radius: 45 },
        { at: { from: "FARADAY", offset: [110, -80, 160] }, radius: 45 },
        { at: { from: "FARADAY", offset: [-190, -80, 20] }, radius: 45 },
        { at: { from: "FARADAY", offset: [-560, -60, -240] }, radius: 45 },
        { at: { from: "FARADAY", offset: [-300, 50, -580] }, radius: 45 },
        { at: { from: "FARADAY", offset: [180, 70, -580] }, radius: 45 },
        { at: { from: "FARADAY", offset: [300, 75, -260] }, radius: 45 },
      ],
      level: 3, expectedSeconds: 65, xp: 89,
      medals: { gold: 40.25, silver: 44.3, bronze: 50.4 },
    },
    {
      id: "GANTRY_NEEDLE",
      name: "The Gantry Needle",
      text: "Fly three passes through the gaps in Gantry Rocks. Hitting a rock will slow you down, but the clock won't stop.",
      gates: [
        { at: { from: "GANTRY_ROCKS", offset: [-900, 380, 380] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [-500, 200, 250] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [-250, 80, 120] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [-30, 20, -60] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [280, -90, 20] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [480, -40, 300] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [800, 100, 450] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [900, 250, 0] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [600, 200, -450] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [250, 120, -300] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [0, 80, -150] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [-280, 0, -260] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [-580, -90, -100] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [-850, -250, 250] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [-700, -300, 650] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [-300, -180, 500] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [0, -150, 300] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [300, -200, 100] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [500, -80, -200] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [250, 40, -500] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [-100, 150, -400] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [-450, 250, -50] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [-800, 350, 250] }, radius: 35 },
        { at: { from: "GANTRY_ROCKS", offset: [-1000, 380, 320] }, radius: 35 },
      ],
      // 8.92 km / 150 m/s = 59.49 s before turns; medal timing starts at the first ring crossing.
      level: 5, expectedSeconds: 98, xp: 99,
      medals: { gold: 61.75, silver: 68.75, bronze: 76.75 },
    },
    {
      id: "CERES_SLALOM",
      name: "The Ceres Slalom",
      text: "A slalom down a chain of belt rocks in Ceres Reach, hugging each one on alternate sides. Fly out there first: the race beacon waits at the head of the chain.",
      gates: [
        { at: { from: "CERES_REACH", offset: [1879, 204, 1862] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [2085, -448, 1697] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [2338, -1142, 1738] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [3077, -1384, 1971] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [4026, -645, 2130] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [3474, 339, 1642] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [3036, 734, 1394] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [2634, 669, 2011] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [2132, 157, 2813] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [1391, -103, 3015] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [951, -580, 1980] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [214, -408, 1360] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [-306, 296, 1140] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [-908, 472, 1243] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [-1652, 850, 890] }, radius: 30 },
        { at: { from: "CERES_REACH", offset: [-2295, 1150, 888] }, radius: 30 },
      ],
      // 13.32 km / 150 m/s = 88.78 s before turns; medal timing starts at the first ring crossing.
      level: 18, expectedSeconds: 145, xp: 104,
      medals: { gold: 94.75, silver: 105.75, bronze: 118.75 },
    },
  ],
  courses: [
    {
      id: "ELLIS_RINGS",
      name: "Ellis Yard's marker rings",
      // The local loop turns with the yard and tilts onto its Faraday-facing departure: first ring off the launch nose,
      // then a wide loop around the far side and back inside the dock.
      gates: [
        { at: { from: "ELLIS_YARD", offset: [-151.3, -99.38, 53.72] }, radius: 45 },
        { at: { from: "ELLIS_YARD", offset: [-612.13, -199.96, 118.52] }, radius: 45 },
        { at: { from: "ELLIS_YARD", offset: [-867.71, -173.85, 483.76] }, radius: 45 },
        { at: { from: "ELLIS_YARD", offset: [-675.06, -130.17, 904.57] }, radius: 45 },
        { at: { from: "ELLIS_YARD", offset: [-222.46, -24.54, 1082.31] }, radius: 45 },
        { at: { from: "ELLIS_YARD", offset: [263.3, 61.65, 961.01] }, radius: 45 },
        { at: { from: "ELLIS_YARD", offset: [506.81, 133.36, 555.97] }, radius: 45 },
        { at: { from: "ELLIS_YARD", offset: [319.36, 72.63, 106.75] }, radius: 45 },
      ],
    },
    {
      id: "GANTRY_INSPECTION",
      name: "Gantry Works inspection rings",
      // One loop around the Works in its own axes, clear of the dish and arms (solids span about ±132 by ±106 m). Its
      // first ring stands about 230 m off the noses of towed ships waiting south, facing them; the second lies further
      // out on the same line so the first faces along it, before the loop swings east and round.
      gates: [
        { at: { from: "GANTRY_WORKS", offset: [-40, 45, 440] }, radius: 35 },
        { at: { from: "GANTRY_WORKS", offset: [40, 65, 630] }, radius: 35 },
        { at: { from: "GANTRY_WORKS", offset: [290, 100, 610] }, radius: 35 },
        { at: { from: "GANTRY_WORKS", offset: [440, 130, 300] }, radius: 35 },
        { at: { from: "GANTRY_WORKS", offset: [330, 100, -100] }, radius: 35 },
        { at: { from: "GANTRY_WORKS", offset: [80, -10, -330] }, radius: 35 },
        { at: { from: "GANTRY_WORKS", offset: [-230, 70, -210] }, radius: 35 },
        { at: { from: "GANTRY_WORKS", offset: [-300, 90, 140] }, radius: 35 },
      ],
    },
  ],
};
