import type { TrafficSource } from "../src/shared/traffic";
import { conjugate, rotate, sub, type Vec3 } from "../src/shared/flight";
import { fromLocal, SOL } from "../src/shared/space";
import { leg, STOP } from "../src/shared/traffic-kit";
import { STARTER_HULL } from "./ships";
import { aroundFaraday, placeGantry } from "./gantry-kestrel";

const FARADAY = SOL.structures.find(structure => structure.id === "FARADAY")!;
/** A point in an orbital hull's axes (its berths and approach knots), in Faraday's. */
const at = (id: string, local: Vec3): Vec3 => rotate(conjugate(FARADAY.orientation), sub(fromLocal(SOL.structures.find(structure => structure.id === id)!, local), FARADAY.position));
/** A velocity in an orbital hull's axes, in Faraday's. */
const along = (id: string, local: Vec3): Vec3 => rotate(conjugate(FARADAY.orientation), rotate(SOL.structures.find(structure => structure.id === id)!.orientation, local));
const YARD_BERTH = at("ELLIS_YARD", [-120, 68, -150]), YARD_KNOT = at("ELLIS_YARD", [-1400, -650, -300]);
// The far berths stand a hull's reach clear of the depot below (the hauler turns in place over Gantry Works' pier).
const WORKS_ABOVE = at("GANTRY_WORKS", [-72, 130, 0]), WORKS_BERTH = at("GANTRY_WORKS", [-72, 35, 0]), WORKS_DOWN = along("GANTRY_WORKS", [0, -36, 0]);
/** Faraday's shipyard runabouts stand off Ellis Yard's east side, past the hoop under the keel's end, and leave north-east. */
const RUNABOUT_HOLD = at("ELLIS_YARD", [110, -34, 60]), RUNABOUT_OUT = at("ELLIS_YARD", [180, 10, -420]), RUNABOUT_LEAVE = along("ELLIS_YARD", [32, 2, -50]);

/**
 * Fixed services in Faraday's axes; each far end (a berth and its approach) in its own station's axes, so it follows that
 * station. Upper freight bypass and separate collars leave races and pilot spreads alone. Every civilian is a moving
 * solid: it flies under stock normal speed, its berth stands its whole reach (turning in place)
 * clear of the docking deck, and each way back runs aside of the way out (AWAY above it, unless a lane says otherwise),
 * so no two ever meet.
 */
const AWAY: Vec3 = [0, 60, 0];
/** Each collar berth stands a hull's reach and 2 m clear of Faraday's docking deck and what rises from it. */
const COLLAR = { wayfarer: 96, voyager: 97, pioneer: 110 } as const;
export const SOL_TRAFFIC_SOURCE: TrafficSource = {
  anchor: "FARADAY",
  lanes: [{
    id: "ELLIS_FARADAY",
    ends: ["ELLIS_YARD", "FARADAY"],
    dwellSeconds: 10,
    aside: AWAY,
    // Four ships on a 200 s cycle: one passage every 25 s. A phasing arc, never the straight line between the stations:
    // out on the yard's Faraday-facing side, below the booster debris and clear of the first marker ring's departure line,
    // then climbing to Faraday's approach.
    segments: [
      leg(22, YARD_BERTH, YARD_KNOT, STOP, [93, 24, -28]),
      leg(23, YARD_KNOT, [-1133, -818, 1847], [93, 24, -28], [109, 44, -57]),
      leg(22, [-1133, -818, 1847], [-1050, 400, 900], [109, 44, -57], [84.6, -18.8, -75.2]),
      // Collar 0, nose down, above the working docking deck.
      leg(18, [-1050, 400, 900], [40.650699, 190, 16.838071], [84.6, -18.8, -75.2], [0, -24, 0]),
      leg(5, [40.650699, 190, 16.838071], [40.650699, COLLAR.wayfarer, 16.838071], [0, -24, 0], STOP),
    ],
  }, {
    id: "FARADAY_WORKS",
    ends: ["FARADAY", "GANTRY_WORKS"],
    dwellSeconds: 10,
    aside: AWAY,
    segments: [
      // Collar 3; lift vertically before turning out over the wheel.
      leg(5, [-40.650699, COLLAR.pioneer, 16.838071], [-40.650699, 270, 16.838071], STOP, [0, 72, 0]),
      leg(16, [-40.650699, 270, 16.838071], aroundFaraday([900, 700, -200]), [0, 72, 0], aroundFaraday([30, 0, -40])),
      // Freight leaves the starter hubs for the separate industrial neighbourhood, then skirts the Needle locally.
      // The longer crossing keeps civilian speeds below normal flight; the direct player shortcut stays empty.
      leg(200, aroundFaraday([900, 700, -200]), placeGantry([1250, 700, -1900]), aroundFaraday([30, 0, -40]), aroundFaraday([-30, -12, -40])),
      leg(13, placeGantry([1250, 700, -1900]), WORKS_ABOVE, aroundFaraday([-30, -12, -40]), WORKS_DOWN),
      leg(5, WORKS_ABOVE, WORKS_BERTH, WORKS_DOWN, STOP),
    ],
  }, {
    id: "FARADAY_SNARE",
    ends: ["FARADAY", "OUTER_SATELLITE_SNARE"],
    dwellSeconds: 10,
    // The way back runs beside the way out, not on it.
    aside: [60, 0, 40],
    // Two couriers work Earth orbit's outer salvage.
    segments: [
      // Collar 7, separate from both other services and the pilot waiting spread.
      leg(5, [40.650699, COLLAR.voyager, -16.838071], [40.650699, 260, -16.838071], STOP, [0, 64, 0]),
      // Out north-west, clear of the Works haulers climbing north, then west to the snare.
      leg(11, [40.650699, 260, -16.838071], [-500, 650, -700], [0, 64, 0], [-90, 30, -70]),
      leg(50, [-500, 650, -700], [-5900, -600, -900], [-90, 30, -70], [-110, -25, -4]),
      leg(20, [-5900, -600, -900], [-6750, -800, -950], [-110, -25, -4], STOP),
    ],
  }, {
    id: "ELLIS_CRADLE",
    ends: ["ELLIS_YARD", "FARADAY"],
    dwellSeconds: 20,
    // The way back runs aside of the way in and 30 m over it, leaving the cradle near level; the two runabouts pass
    // each other out on the yard's side, never under the wheel.
    aside: [25, 30, 25],
    // Flight traffic: parts from Ellis Yard for the hull in Faraday's shipyard cradle under the wheel, two runabouts on
    // a 294 s cycle. Room windows never show it: their passers-by are dressing (shared/window-dressing.ts).
    segments: [
      leg(15, RUNABOUT_HOLD, RUNABOUT_OUT, STOP, RUNABOUT_LEAVE),
      // Out under the line on its north-west side, 1.3 km off it: not the straight way.
      leg(48, RUNABOUT_OUT, [-2355, -920, 214], RUNABOUT_LEAVE, [80, 35, -56]),
      // In low from the north-west, under Earth's arrival and under the loop race's west gates.
      leg(30, [-2355, -920, 214], [-800, -380, -560], [80, 35, -56], [52, 21, -4]),
      // Under the wheel's north-west arc, west of the pilots' waiting spread, to the cradle's west side: the loop race
      // passes under the wheel on the spine's other side.
      leg(12, [-800, -380, -560], [-330, -160, -390], [52, 21, -4], [21, 3, 23]),
      leg(22, [-330, -160, -390], [-36, -112, -66], [21, 3, 23], STOP),
    ],
  }],
  vehicles: [
    ...[0, 50, 100, 150].map((phaseSeconds, i) => ({ id: `civil:ellis-shuttle:${i}`, lane: "ELLIS_FARADAY", hull: "NIGHT_RUNNER_WAYFARER", cargo: null, phaseSeconds })),
    ...[12.5, 137, 261.5, 386].map((phaseSeconds, i) => ({ id: `civil:gantry-hauler:${i}`, lane: "FARADAY_WORKS", hull: "SURVEY_PIONEER", cargo: i % 2 ? "CASES" as const : "CRATES" as const, phaseSeconds })),
    ...[25, 121].map((phaseSeconds, i) => ({ id: `civil:snare-courier:${i}`, lane: "FARADAY_SNARE", hull: "POSTMASTER", cargo: null, phaseSeconds })),
    ...[0, 147].map((phaseSeconds, i) => ({ id: `civil:shipyard-runabout:${i}`, lane: "ELLIS_CRADLE", hull: STARTER_HULL, cargo: null, phaseSeconds })),
  ],
};
