// Race (Race): time trials through gates. A course is a chain of ring gates authored in the star
// system's content (`races`): gate 0 the start line, the last the finish, each placed off an orbital hull (in its own axes) or a
// physical site (in the system's), facing from the gate before it to the gate after it. A gate counts when a ship's
// swept segment over a tick crosses its plane in either direction inside its radius, at the fraction along the
// segment where it crosses (sub-tick timing). The system shard runs races (server/system/race.ts); the client draws
// the gates and predicts the clock from the same numbers.
import { SOL_SOURCE } from "../../content/systems/sol";
import { SHIP_STOCK } from "../../content/ships";
import type { CourseSource, RaceSource } from "./content/types";
import { add, distance, dot, normalize, scale, sub, type FlightStats, type Vec3 } from "./flight";
import type { RaceMedal } from "./protocol/race";
import { raceFlight } from "./race-rules";
import { incomePerHour } from "./rules";
import { fromLocal, SOL, type StarSystem } from "./space";
import { withinBoundary } from "./space-boundary";

interface RaceGateSpec { at: { from: string; offset: Vec3 }; radius: number }
export interface Race {
  id: string; name: string; text: string;
  gates: RaceGateSpec[];
  /** The level it is built for, and a practice lap (seconds) at that level's expected flight (`raceFlight`). */
  level: number; expectedSeconds: number;
  /** Every finish pays these rewards, independent of elapsed time and medal: the purse is the income curve at its level over a practice lap and the return to its beacon. */
  xp: number; credits: number;
  /** Absolute slowest times (seconds) at its level's expected flight: expert gold, skilled silver, good flying bronze. */
  medals: { gold: number; silver: number; bronze: number };
  /** Once-only credits and XP per medal, 1×, 2× and 3× a finish's; a higher medal also earns every unpaid lower milestone. */
  bonuses: Record<"gold" | "silver" | "bronze", { credits: number; xp: number }>;
}
/** A gate in the system: its centre, its plane's unit normal, its radius (m). */
export interface Gate { position: Vec3; normal: Vec3; radius: number }

/** Seconds a lap's pay allows at stock flight to come back from the finish to the beacon and start again. */
export const REARM_SECONDS = 30;
const MEDAL_SCALES = { bronze: 1, silver: 2, gold: 3 } as const;

/**
 * A flying-start lap's seconds through `gates` for a pilot carving each gate on the widest arc it allows: inside the
 * gate's radius and within half of each leg. The ship's turn rate caps its speed on that arc, and it speeds up and brakes
 * between gates at its accel and brake. A quicker ship turns no faster, so tight courses gain less from its speed.
 */
export function lapSeconds(gates: readonly Gate[], flight: Pick<FlightStats, "maxSpeed" | "accel" | "brake" | "pitchRate" | "yawRate">): number {
  const turn = Math.min(flight.pitchRate, flight.yawRate), last = gates.length - 1;
  const legs = gates.slice(1).map((gate, i) => distance(gates[i]!.position, gate.position));
  const bends = gates.map((gate, i) => {
    if (i === 0 || i === last) return { speed: flight.maxSpeed, angle: 0 };
    const into = normalize(sub(gate.position, gates[i - 1]!.position)), out = normalize(sub(gates[i + 1]!.position, gate.position));
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(into, out))));
    if (angle < 1e-6) return { speed: flight.maxSpeed, angle };
    const radius = Math.min(gate.radius / (1 / Math.cos(angle / 2) - 1), Math.min(legs[i - 1]!, legs[i]!) / 2 / Math.tan(angle / 2));
    return { speed: Math.min(flight.maxSpeed, radius * turn), angle };
  });
  const speed = bends.map(bend => bend.speed);
  for (let i = 1; i <= last; i++) speed[i] = Math.min(speed[i]!, Math.sqrt(speed[i - 1]! ** 2 + 2 * flight.accel * legs[i - 1]!));
  for (let i = last - 1; i >= 0; i--) speed[i] = Math.min(speed[i]!, Math.sqrt(speed[i + 1]! ** 2 + 2 * flight.brake * legs[i]!));
  // Each arc, of radius speed / turn, takes angle / turn seconds and replaces `tangent` metres of either leg.
  const tangent = bends.map((bend, i) => speed[i]! / turn * Math.tan(bend.angle / 2));
  let seconds = bends.reduce((total, bend) => total + bend.angle / turn, 0);
  const { maxSpeed: top, accel, brake } = flight;
  for (let i = 0; i < last; i++) {
    const from = speed[i]!, to = speed[i + 1]!, s = Math.max(0, legs[i]! - tangent[i]! - tangent[i + 1]!);
    const peak = Math.max(from, to, Math.min(top, Math.sqrt((2 * accel * brake * s + brake * from * from + accel * to * to) / (accel + brake))));
    const ramps = (peak * peak - from * from) / (2 * accel) + (peak * peak - to * to) / (2 * brake);
    seconds += (peak - from) / accel + (peak - to) / brake + Math.max(0, s - ramps) / top;
  }
  return seconds;
}

/** How long a lap of `race` takes a captain of `level` flying their expected upgrades, against its practice lap. */
export function raceSeconds(race: Race, level: number, system: StarSystem = SOL): number {
  const gates = raceGates(race, system);
  return race.expectedSeconds * lapSeconds(gates, raceFlight(level)) / lapSeconds(gates, raceFlight(race.level));
}

/** Gates use orbital hull-local axes or a physical site's system-space offset, independent of transporters. */
function gatePosition(system: StarSystem, at: RaceGateSpec["at"]): Vec3 {
  const structure = system.structures.find(structure => structure.id === at.from);
  return structure ? fromLocal(structure, at.offset) : add(system.sites.find(p => p.id === at.from)!.position, at.offset);
}

const centis = (seconds: number) => Math.round(seconds * 100) / 100;
/**
 * A system's races as flown. Each authors its practice lap and medals at stock flight; they are scaled to the flight its
 * level expects (`raceFlight`, through `lapSeconds` on its own gates), and its purse is the income curve at its level
 * over that lap and the return to its beacon. The content check holds the sources (content/validate-space.ts).
 */
export function resolveRaces(system: StarSystem, sources: readonly RaceSource[]): ReadonlyMap<string, Race> {
  return new Map(sources.map(source => {
    const { level, xp } = source, gates = source.gates.map(({ at, radius }) => ({ at: { from: at.from, offset: [...at.offset] as Vec3 }, radius }));
    const flight = raceFlight(level), course = raceGates({ gates }, system);
    const pace = lapSeconds(course, flight) / lapSeconds(course, SHIP_STOCK.flight);
    const expectedSeconds = centis(source.expectedSeconds * pace);
    const credits = Math.max(1, Math.round(incomePerHour(level) * (expectedSeconds + REARM_SECONDS * SHIP_STOCK.flight.maxSpeed / flight.maxSpeed) / 3600));
    const race: Race = {
      id: source.id, name: source.name, text: source.text,
      level, expectedSeconds, xp, credits, gates,
      medals: { gold: centis(source.medals.gold * pace), silver: centis(source.medals.silver * pace), bronze: centis(source.medals.bronze * pace) },
      bonuses: Object.fromEntries((["gold", "silver", "bronze"] as const).map(medal =>
        [medal, { credits: credits * MEDAL_SCALES[medal], xp: xp * MEDAL_SCALES[medal] }])) as Race["bonuses"],
    };
    return [race.id, race];
  }));
}
export const SOL_RACES = resolveRaces(SOL, SOL_SOURCE.races);

/** A quest's marker rings (a RING objective's target): flown in order, no clock, never listed as a race. */
export interface Course { id: string; name: string; gates: RaceGateSpec[] }
/** A system's courses. */
export function resolveCourses(sources: readonly CourseSource[]): ReadonlyMap<string, Course> {
  return new Map(sources.map(({ id, name, gates }) => [id, { id, name, gates: gates.map(({ at, radius }) => ({ at: { from: at.from, offset: [...at.offset] as Vec3 }, radius })) }]));
}
export const SOL_COURSES = resolveCourses(SOL_SOURCE.courses);
const courseGateCache = new Map<string, Gate[]>();
/** A course's gates in Sol, or null for no such course. */
export function courseGates(id: string): Gate[] | null {
  const course = SOL_COURSES.get(id);
  if (!course) return null;
  let gates = courseGateCache.get(id);
  if (!gates) courseGateCache.set(id, gates = raceGates(course));
  return gates;
}

/** A course's gates in the system: each facing from the gate before it to the gate after it (the start toward gate 1, the finish from the one before). */
export function raceGates(race: { gates: readonly RaceGateSpec[] }, system: StarSystem = SOL): Gate[] {
  const at = race.gates.map(g => gatePosition(system, g.at));
  return race.gates.map((g, i) => ({
    position: at[i]!, radius: g.radius,
    normal: normalize(sub(at[Math.min(i + 1, at.length - 1)]!, at[Math.max(i - 1, 0)]!)),
  }));
}

/**
 * Where along the segment `from` → `to` (0–1) a ship crosses `gate` in either direction, within its radius.
 * Arrival on the plane counts; starting on it does not, so staying on or departing it cannot count again.
 */
export function gateCrossing(gate: Gate, from: readonly number[], to: readonly number[]): number | null {
  const start = dot(sub(from, gate.position), gate.normal), end = dot(sub(to, gate.position), gate.normal);
  if (!((start < 0 && end >= 0) || (start > 0 && end <= 0))) return null;
  const f = start / (start - end);
  const at = add(from, scale(sub(to, from), f));
  return withinBoundary(at, gate.position, gate.radius, 0) ? f : null;
}

/** The medal a time (ms) wins on a course: the best whose threshold it is within; null slower than bronze. */
export function medalOf(race: Race, ms: number): RaceMedal | null {
  const s = ms / 1000;
  return s <= race.medals.gold ? "GOLD" : s <= race.medals.silver ? "SILVER" : s <= race.medals.bronze ? "BRONZE" : null;
}
