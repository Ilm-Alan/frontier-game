// Civilian schedules are gateway-clock facts, not player-owned flight entities. Both peers evaluate these same splines.
// Traffic is non-solid; measured hull/load parts are used only for visual camera occlusion.
import { SOL_TRAFFIC_SOURCE } from "../../content/traffic";
import { CONTENT } from "./content";
import { add, distance, length, lookRotation, multiply, rotate, slerp, type Quat, type Vec3 } from "./flight";
import { SOL, type Pose, type StarSystem } from "./space";
import type { CargoLook } from "./haul";
import MEASURED_HULLS from "./hull-solids.json";

/** A hull's or load's part in its own axes, as build/ship/solids.ts measures it from the drawing. */
export type HullPart = { kind: "SPHERE"; center: Vec3; radius: number } | { kind: "BOX"; center: Vec3; orientation: Quat; half: Vec3 };
/** Every hull's parts by hull id, and every cargo look's (hung under the keel) by `cargo:<look>`. */
export type HullSolids = Record<string, HullPart[]>;
const HULL_SOLIDS = MEASURED_HULLS as unknown as HullSolids;

export interface TrafficSegment { seconds: number; points: [Vec3, Vec3, Vec3, Vec3] }
/**
 * A lane, in its schedule anchor's axes: the way out (`segments`), a dwell at the far berth, the way back, a dwell at
 * home. The way back retraces the way out, or with `aside` (m) runs it shifted by that much, its berth legs (first and
 * last segments) bending from each berth to the shifted line. `ends`: the places of its home and far berths (Sol's
 * structure or waypoint ids), what a station's board shows of it; a window's dressing lane names none.
 */
export interface TrafficLaneSource { id: string; dwellSeconds: number; segments: TrafficSegment[]; aside?: Vec3; ends?: readonly [home: string, far: string] }
export interface TrafficVehicle { id: string; lane: string; hull: string; cargo: CargoLook | null; phaseSeconds: number }
export interface TrafficSource { anchor: string; lanes: TrafficLaneSource[]; vehicles: TrafficVehicle[] }
/** A loaded lane: `back` the way back from the far berth (as long as the way out), `travelSeconds` each way's. */
export interface TrafficLane extends TrafficLaneSource { back: TrafficSegment[]; travelSeconds: number; cycleSeconds: number }
export interface Traffic { anchor: { position: Vec3; orientation: Quat }; lanes: ReadonlyMap<string, TrafficLane>; vehicles: ReadonlyMap<string, TrafficVehicle> }
/** Only sent on interest changes; lane geometry and vehicle looks are fixed content, never motion packets. */
export interface TrafficSchedule { epochMs: number; vehicles: string[] }
export interface TrafficPose { position: Vec3; orientation: Quat; power: number; warping: boolean; docked: boolean }

export const TRAFFIC = {
  epochMs: 0,
  interestMetres: 12_000,
  lingerMetres: 1000,
  maxNearby: 12,
  refreshMs: 1000,
} as const;

/** A system's civilian schedule, anchored to its orbital structure; the content check holds it (content/validate-space.ts). */
export function resolveTraffic(system: StarSystem, { anchor, ...schedule }: TrafficSource): Traffic {
  return resolveSchedule(system.structures.find(structure => structure.id === anchor)!, schedule);
}
/** A schedule's lanes (in `anchor`'s axes), each with its way back and its clocks, and vehicles. */
export function resolveSchedule(anchor: Pose, source: { lanes: readonly TrafficLaneSource[]; vehicles: readonly TrafficVehicle[] }): Traffic {
  const lanes = new Map<string, TrafficLane>();
  for (const lane of source.lanes) {
    const { id, segments, aside, dwellSeconds } = lane;
    // The way back: the way out reversed, each inner knot (with its handles, so the turns stay smooth) shifted aside.
    const shift = (knot: number): Vec3 => (aside && knot > 0 && knot < segments.length ? aside : [0, 0, 0]);
    const back = [...segments].reverse().map(({ seconds, points: [a, b, c, d] }, i): TrafficSegment => ({
      seconds, points: [add(d, shift(i)), add(c, shift(i)), add(b, shift(i + 1)), add(a, shift(i + 1))],
    }));
    const travelSeconds = segments.reduce((sum, s) => sum + s.seconds, 0);
    lanes.set(id, { id, segments, ...(aside ? { aside } : {}), ...(lane.ends ? { ends: lane.ends } : {}), back, dwellSeconds, travelSeconds, cycleSeconds: 2 * (travelSeconds + dwellSeconds) });
  }
  return { anchor: { position: [...anchor.position], orientation: [...anchor.orientation] }, lanes, vehicles: new Map(source.vehicles.map(vehicle => [vehicle.id, vehicle])) };
}
export const SOL_TRAFFIC = resolveTraffic(SOL, SOL_TRAFFIC_SOURCE);

/** A point of a lane: where, which way along (unnormalised), and how fast (m/s). */
interface LanePoint { position: Vec3; tangent: Vec3; speed: number }
/** One evaluator's retained intermediates and result; concurrent evaluations use separate owners. */
export class TrafficScratch {
  readonly pose: TrafficPose = { position: [0, 0, 0], orientation: [0, 0, 0, 1], power: 0, warping: false, docked: false };
  readonly arrived: LanePoint = { position: [0, 0, 0], tangent: [0, 0, 0], speed: 0 };
  readonly leaving: LanePoint = { position: [0, 0, 0], tangent: [0, 0, 0], speed: 0 };
  readonly orientation: Quat = [0, 0, 0, 1];
  readonly departure: Quat = [0, 0, 0, 1];
}

/** Cubic position and tangent. Clamp the tangent only at a stationary endpoint to preserve a stable berth attitude. */
function sample(segments: readonly TrafficSegment[], seconds: number, out: LanePoint = { position: [0, 0, 0], tangent: [0, 0, 0], speed: 0 }): LanePoint {
  let segment = segments[segments.length - 1]!;
  for (const next of segments) {
    segment = next;
    if (seconds <= next.seconds) break;
    seconds -= next.seconds;
  }
  const t = Math.max(0, Math.min(1, seconds / segment.seconds)), u = 1 - t, p = segment.points;
  const clamped = Math.max(0.0001, Math.min(0.9999, t));
  let vx = 0, vy = 0, vz = 0;
  for (let k = 0; k < 3; k++) {
    out.position[k] = u * u * u * p[0][k]! + 3 * u * u * t * p[1][k]! + 3 * u * t * t * p[2][k]! + t * t * t * p[3][k]!;
    const velocity = 3 * ((1 - t) ** 2 * (p[1][k]! - p[0][k]!) + 2 * (1 - t) * t * (p[2][k]! - p[1][k]!) + t * t * (p[3][k]! - p[2][k]!));
    if (k === 0) vx = velocity; else if (k === 1) vy = velocity; else vz = velocity;
    out.tangent[k] = 3 * ((1 - clamped) ** 2 * (p[1][k]! - p[0][k]!) + 2 * (1 - clamped) * clamped * (p[2][k]! - p[1][k]!) + clamped * clamped * (p[3][k]! - p[2][k]!));
  }
  out.speed = Math.hypot(vx, vy, vz) / segment.seconds;
  return out;
}

/** Absolute evaluation: joining late, an interest exit, reconnect or a different frame rate never resets a ship's phase. */
export function trafficPose(traffic: Traffic, vehicle: TrafficVehicle, serverMs: number, epochMs: number = TRAFFIC.epochMs, scratch?: TrafficScratch): TrafficPose {
  const lane = traffic.lanes.get(vehicle.lane)!;
  const cycle = lane.cycleSeconds, t = (((serverMs - epochMs) / 1000 + vehicle.phaseSeconds) % cycle + cycle) % cycle;
  const leg = lane.travelSeconds, dwell = lane.dwellSeconds;
  const moving = t < leg || (t >= leg + dwell && t < 2 * leg + dwell);
  let orientation: Quat, pose: LanePoint;
  if (moving) {
    pose = t < leg ? sample(lane.segments, t, scratch?.arrived) : sample(lane.back, t - leg - dwell, scratch?.arrived);
    orientation = lookRotation(pose.tangent, undefined, scratch?.orientation);
  } else {
    // Settle at the berth before turning for departure, all while held at the exact berth position.
    const far = t < leg + dwell, elapsed = far ? t - leg : t - (2 * leg + dwell);
    const arrived = far ? sample(lane.segments, leg, scratch?.arrived) : sample(lane.back, leg, scratch?.arrived);
    const leaving = far ? sample(lane.back, 0, scratch?.leaving) : sample(lane.segments, 0, scratch?.leaving);
    const turn = Math.max(0, Math.min(1, (elapsed - dwell + 4) / Math.min(4, dwell)));
    pose = arrived;
    orientation = slerp(lookRotation(arrived.tangent, undefined, scratch?.orientation), lookRotation(leaving.tangent, undefined, scratch?.departure), turn * turn * (3 - 2 * turn), scratch?.orientation);
  }
  const out = scratch?.pose ?? { position: [0, 0, 0] as Vec3, orientation: [0, 0, 0, 1] as Quat, power: 0, warping: false, docked: false };
  rotate(traffic.anchor.orientation, pose.position, out.position);
  add(traffic.anchor.position, out.position, out.position);
  multiply(traffic.anchor.orientation, orientation, out.orientation);
  out.power = moving ? Math.min(0.85, pose.speed / 180) : 0; out.warping = moving && pose.speed > 1000; out.docked = !moving;
  return out;
}

/** Bounded interest, with a distance hysteresis band. No clock/spline reset on re-entry. */
export function trafficInterest(traffic: Traffic, position: Readonly<Vec3>, serverMs: number, previous: readonly string[] = []): string[] {
  const near: { id: string; distance: number }[] = [];
  for (const vehicle of traffic.vehicles.values()) {
    const d = distance(position, trafficPose(traffic, vehicle, serverMs).position);
    if (d <= TRAFFIC.interestMetres + (previous.includes(vehicle.id) ? TRAFFIC.lingerMetres : 0)) near.push({ id: vehicle.id, distance: d });
  }
  return near.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id)).slice(0, TRAFFIC.maxNearby).map(v => v.id).sort();
}

/** A ship on a lane through `place`, as its board shows it: the lane's other end, and on its way in, at the berth or on its way out. */
export interface BoardRow { vehicle: string; hull: string; other: string; state: "IN" | "HERE" | "OUT"; progress: number }

/**
 * Every scheduled ship whose lane ends at `place` (a structure or waypoint id), at server time `serverMs`: coming in
 * (its leg's share flown), berthed here, or leaving; one berthed at the other end is not shown. Berthed first, then
 * the arrivals soonest first, then the departures.
 */
export function trafficBoard(traffic: Traffic, place: string, serverMs: number, epochMs: number = TRAFFIC.epochMs): BoardRow[] {
  const rows: BoardRow[] = [];
  for (const vehicle of traffic.vehicles.values()) {
    const lane = traffic.lanes.get(vehicle.lane)!;
    if (!lane.ends || !lane.ends.includes(place)) continue;
    const home = lane.ends[0] === place, other = home ? lane.ends[1] : lane.ends[0];
    const cycle = lane.cycleSeconds, leg = lane.travelSeconds, dwell = lane.dwellSeconds;
    const t = (((serverMs - epochMs) / 1000 + vehicle.phaseSeconds) % cycle + cycle) % cycle;
    // The cycle: out home → far, held at far, back far → home, held at home.
    const phase = t < leg ? "OUTWARD" : t < leg + dwell ? "AT_FAR" : t < 2 * leg + dwell ? "BACK" : "AT_HOME";
    const flown = phase === "OUTWARD" ? t / leg : phase === "BACK" ? (t - leg - dwell) / leg : 0;
    const state = phase === (home ? "AT_HOME" : "AT_FAR") ? "HERE" : phase === (home ? "BACK" : "OUTWARD") ? "IN" : phase === (home ? "OUTWARD" : "BACK") ? "OUT" : null;
    if (state) rows.push({ vehicle: vehicle.id, hull: vehicle.hull, other, state, progress: flown });
  }
  const order = { HERE: 0, IN: 1, OUT: 2 } as const;
  return rows.sort((a, b) => order[a.state] - order[b.state] || (a.state === "IN" ? b.progress - a.progress : a.progress - b.progress) || a.vehicle.localeCompare(b.vehicle));
}

const partsByHull = new Map<string, Map<CargoLook, HullPart[]>>();

/** A vehicle's parts in its own axes: its hull's, and its load's under the keel. */
export function vehicleParts(vehicle: Pick<TrafficVehicle, "hull" | "cargo">): HullPart[] {
  const hull = HULL_SOLIDS[CONTENT.ships[vehicle.hull]!.model]!;
  if (!vehicle.cargo) return hull;
  let loads = partsByHull.get(vehicle.hull);
  if (!loads) { loads = new Map(); partsByHull.set(vehicle.hull, loads); }
  let parts = loads.get(vehicle.cargo);
  if (!parts) { parts = [...hull, ...HULL_SOLIDS[`cargo:${vehicle.cargo}`] ?? []]; loads.set(vehicle.cargo, parts); }
  return parts;
}

const radiusByHull = new Map<string, number>();

/** How far any part of a hull (without a load) reaches from its origin, metres: a sphere that holds the whole drawn ship. */
export function hullRadius(hullId: string): number {
  let radius = radiusByHull.get(hullId);
  if (radius === undefined) {
    radius = 0;
    for (const part of vehicleParts({ hull: hullId, cargo: null }))
      radius = Math.max(radius, length(part.center) + (part.kind === "SPHERE" ? part.radius : length(part.half)));
    radiusByHull.set(hullId, radius);
  }
  return radius;
}
