// World-space navigation facts and a uniform orthographic projection. Pure; starmap.ts owns drawing.
import type { Vec3 } from "../../shared/flight";
import type { SpaceBoundary } from "../../shared/space-boundary";
import type { LevelRange } from "../../shared/content/types";
import { SOL, type Body, type StarSystem } from "../../shared/space";
import { regionOf } from "../../shared/deep-space";
import { SOL_RACES } from "../../shared/race";
import type { NavigationTarget } from "../../shared/waypoint";
import { distanceText } from "../../shared/format";
import { copyTable, say, template } from "../../shared/copy";

const CHART_TIP = copyTable("chart tip", "tooltip", {
  LEVEL: template((level: number) => `Level ${level}`, [3]),
  LEVELS: template((low: number, high: number) => `Levels ${low}–${high}`, [5, 7]),
  AWAY: template((distance: string) => `${distance} away`, ["40km"]),
});
import { SPACE_EAST, SPACE_NORTH, SPACE_UP } from "../../shared/space-navigation";

export const CHART_SIZE = { width: 1000, height: 600 } as const;
export const CHART_MAX_ZOOM = 8;
/** A stop's id: the waypoint's or body's own, or `race:` and its race's id. */
export const stopKey = (target: NavigationTarget): string =>
  target.kind === "BODY" ? target.bodyId : target.kind === "RACE" ? `race:${target.raceId}` : target.waypointId;
export interface Stop {
  id: string;
  target: NavigationTarget;
  name: string;
  level: number;
  levels: LevelRange;
  position: Vec3;
  /** What its distance is measured to, as at the helm: a body's shell, where a ship is stopped, a place's or race's authored extent. */
  boundary: SpaceBoundary;
  body: Body | null;
  /** Set for a race's stop, at its start beacon: the place whose discovery reveals it and the race activity it stands for. */
  race: { placeId: string; activityId: string } | null;
  /** The warp region it lies in (its planetary root's id): the star map shows one region at a time. */
  region: string;
}
export interface Chart {
  system: StarSystem;
  stops: ReadonlyMap<string, Stop>;
}

/** Flat, absolute north-up projection. Pan and zoom cannot change its astronomical axes. */
export interface ChartProjection {
  center: Vec3;
  readonly east: Readonly<Vec3>;
  readonly north: Readonly<Vec3>;
  readonly normal: Readonly<Vec3>;
  metresPerUnit: number;
}
/** Screen x, screen y, and signed metres above the camera plane. */
export type ChartPosition = [number, number, number];
export function chartProjection(center: Vec3, metresPerUnit = 18): ChartProjection {
  return { center: [...center], east: SPACE_EAST, north: SPACE_NORTH, normal: SPACE_UP, metresPerUnit };
}
export function projectPoint(projection: ChartProjection, position: readonly number[], out: ChartPosition = [0, 0, 0]): ChartPosition {
  const x = position[0]! - projection.center[0], y = position[1]! - projection.center[1], z = position[2]! - projection.center[2];
  const { east, north, normal, metresPerUnit } = projection;
  out[0] = CHART_SIZE.width / 2 + (x * east[0] + y * east[1] + z * east[2]) / metresPerUnit;
  out[1] = CHART_SIZE.height / 2 - (x * north[0] + y * north[1] + z * north[2]) / metresPerUnit;
  out[2] = x * normal[0] + y * normal[1] + z * normal[2];
  return out;
}

/** Keeps the viewport inside the overview's planar extent, without changing axes or camera depth. */
export function clampChartProjection(projection: ChartProjection, overview: ChartProjection): void {
  projection.metresPerUnit = Math.max(overview.metresPerUnit / CHART_MAX_ZOOM, Math.min(overview.metresPerUnit, projection.metresPerUnit));
  const dx = projection.center[0] - overview.center[0], dy = projection.center[1] - overview.center[1], dz = projection.center[2] - overview.center[2];
  const width = (overview.metresPerUnit - projection.metresPerUnit) * CHART_SIZE.width / 2;
  const height = (overview.metresPerUnit - projection.metresPerUnit) * CHART_SIZE.height / 2;
  const east = dx * projection.east[0] + dy * projection.east[1] + dz * projection.east[2];
  const north = dx * projection.north[0] + dy * projection.north[1] + dz * projection.north[2];
  const shiftEast = Math.max(-width, Math.min(width, east)) - east;
  const shiftNorth = Math.max(-height, Math.min(height, north)) - north;
  if (!shiftEast && !shiftNorth) return;
  for (let axis = 0; axis < 3; axis++) {
    projection.center[axis] = projection.center[axis]! + projection.east[axis]! * shiftEast + projection.north[axis]! * shiftNorth;
  }
}

/** Fits only fixed regional geography: its places, its bodies at their true radii and where a Warp into it drops out, so an arriving captain is on the chart; never the moving ship. */
export function fitRegion(chart: Chart, plane: ChartProjection, region: string): ChartProjection {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  const point: ChartPosition = [0, 0, 0];
  const projection = { ...plane, metresPerUnit: 1 };
  const include = (position: Vec3, radius = 0) => {
    projectPoint(projection, position, point);
    const x = point[0] - CHART_SIZE.width / 2, y = point[1] - CHART_SIZE.height / 2;
    left = Math.min(left, x - radius); right = Math.max(right, x + radius);
    top = Math.min(top, y - radius); bottom = Math.max(bottom, y + radius);
  };
  for (const stop of chart.stops.values()) if (stop.region === region) include(stop.position, stop.body?.radius ?? 0);
  const arrival = chart.system.warpAnchors.get(region);
  if (arrival) include(arrival.spread.center, arrival.spread.radius);
  const x = (left + right) / 2, y = -(top + bottom) / 2;
  return { ...plane, center: [plane.center[0] + plane.east[0] * x + plane.north[0] * y, plane.center[1] + plane.east[1] * x + plane.north[1] * y, plane.center[2] + plane.east[2] * x + plane.north[2] * y], metresPerUnit: Math.max(1, (right - left) / (CHART_SIZE.width - 160), (bottom - top) / (CHART_SIZE.height - 120)) };
}

/** The view of `overview` that shows the box (`overview`'s units) as large as the chart allows. */
export function frameBox(overview: ChartProjection, left: number, top: number, right: number, bottom: number): ChartProjection {
  const scale = Math.max((right - left) / CHART_SIZE.width, (bottom - top) / CHART_SIZE.height);
  const x = ((left + right) / 2 - CHART_SIZE.width / 2) * overview.metresPerUnit, y = (CHART_SIZE.height / 2 - (top + bottom) / 2) * overview.metresPerUnit;
  const { center, east, north } = overview;
  return { ...overview, center: [center[0] + east[0] * x + north[0] * y, center[1] + east[1] * x + north[1] * y, center[2] + east[2] * x + north[2] * y],
    metresPerUnit: overview.metresPerUnit * scale };
}

/**
 * Where a region's symbol stands on the chart's edge: on the ray from the chart's centre along the bearing from `from` to
 * `to` in the chart's own north-up plane, `inset` units inside the chart's edge. Coincident points read as due north.
 */
export function edgeSymbolAt(projection: ChartProjection, from: Vec3, to: Vec3, inset: number, out: [number, number] = [0, 0]): [number, number] {
  let dx = 0, dy = 0;
  for (let axis = 0; axis < 3; axis++) {
    const delta = to[axis]! - from[axis]!;
    dx += delta * projection.east[axis]!;
    dy -= delta * projection.north[axis]!;
  }
  if (Math.hypot(dx, dy) < 1e-9) dy = -1;
  const reach = Math.min((CHART_SIZE.width / 2 - inset) / Math.abs(dx || 1e-12), (CHART_SIZE.height / 2 - inset) / Math.abs(dy || 1e-12));
  out[0] = CHART_SIZE.width / 2 + dx * reach;
  out[1] = CHART_SIZE.height / 2 + dy * reach;
  return out;
}

/**
 * Parts edge symbols that stand too close: each of `points` (edgeSymbolAt's, `inset` units inside the chart's edge) slides
 * along the side of the chart its bearing met until neighbours' centres are `spacing` apart measured along the edge, in
 * the order their bearings gave. A touching group moves the least it can as a whole, about its middle; pressed against a
 * corner it stops there and spreads along its side.
 */
export function spreadEdgeSymbols(points: readonly [number, number][], inset: number, spacing: number): void {
  const count = points.length;
  if (count < 2) return;
  // The edge as one loop, clockwise from its top-left corner: where each side starts along it, and its whole length.
  const width = CHART_SIZE.width - 2 * inset, height = CHART_SIZE.height - 2 * inset;
  const corners = [0, width, width + height, 2 * width + height, 2 * (width + height)], loop = corners[4]!;
  const side = points.map(([x, y]) => {
    const across = (x - CHART_SIZE.width / 2) / width, down = (y - CHART_SIZE.height / 2) / height;
    return Math.abs(down) >= Math.abs(across) ? down < 0 ? 0 : 2 : across > 0 ? 1 : 3;
  });
  const along = points.map(([x, y], index) => {
    const on = side[index]!, from = [x - inset, y - inset, inset + width - x, inset + height - y][on]!;
    return corners[on]! + Math.max(0, Math.min(corners[on + 1]! - corners[on]!, from));
  });
  const order = along.map((_, index) => index).sort((a, b) => along[a]! - along[b]!);
  // Start after the loop's widest empty stretch, so the rest reads as a line; those before it are a lap on.
  let first = 0, widest = -1;
  for (let i = 0; i < count; i++) {
    const gap = (along[order[i]!]! - along[order[(i + count - 1) % count]!]! + loop) % loop;
    if (gap > widest) { widest = gap; first = i; }
  }
  const symbol = (i: number) => order[(first + i) % count]!, lap = (i: number) => first + i >= count ? loop : 0;
  // With each symbol's due share of the spacing taken off, the line must only never run backwards: neighbours out of
  // order pool at their mean, each pool absorbing the ones before it that it now passes.
  const total: number[] = [], size: number[] = [];
  for (let i = 0; i < count; i++) {
    total.push(along[symbol(i)]! + lap(i) - i * spacing); size.push(1);
    while (size.length > 1 && total.at(-2)! / size.at(-2)! > total.at(-1)! / size.at(-1)!) {
      const sum = total.pop()!, members = size.pop()!;
      total[total.length - 1]! += sum; size[size.length - 1]! += members;
    }
  }
  const place: number[] = [];
  for (let pool = 0; pool < total.length; pool++) for (let member = 0; member < size[pool]!; member++)
    place.push(total[pool]! / size[pool]! + place.length * spacing);
  // Held to its own side: forwards off the corner behind it, then back off the corner ahead.
  for (let i = 0; i < count; i++) place[i] = Math.max(place[i]!, corners[side[symbol(i)]!]! + lap(i), i ? place[i - 1]! + spacing : -Infinity);
  for (let i = count - 1; i >= 0; i--) place[i] = Math.min(place[i]!, corners[side[symbol(i)]! + 1]! + lap(i), i < count - 1 ? place[i + 1]! - spacing : Infinity);
  for (let i = 0; i < count; i++) {
    const point = points[symbol(i)]!, on = side[symbol(i)]!, from = place[i]! - lap(i) - corners[on]!;
    point[0] = on === 0 ? inset + from : on === 1 ? inset + width : on === 2 ? inset + width - from : inset;
    point[1] = on === 0 ? inset : on === 1 ? inset + from : on === 2 ? inset + height : inset + height - from;
  }
}

export function loadChart(system: StarSystem, raceLevels: ReadonlyMap<string, { level: number }>): Chart {
  const stops = new Map<string, Stop>();
  for (const body of system.bodies) {
    const target: NavigationTarget = { kind: "BODY", bodyId: body.id };
    stops.set(stopKey(target), { id: stopKey(target), target, name: body.name, level: body.level, levels: body.levels, position: body.position,
      boundary: { position: body.position, radius: body.orbitalShell }, body, race: null, region: regionOf(system, body.position).id });
  }
  for (const waypoint of system.waypoints.values()) {
    stops.set(waypoint.id, { id: waypoint.id, target: { kind: "WAYPOINT", waypointId: waypoint.id }, name: waypoint.name, level: waypoint.level, levels: waypoint.levels,
      position: waypoint.position, boundary: { position: waypoint.position, radius: waypoint.radius }, body: null, race: null,
      region: regionOf(system, waypoint.position).id });
  }
  for (const waypoint of system.waypoints.values()) for (const activity of waypoint.activities) {
    if (activity.kind !== "RACE") continue;
    const target: NavigationTarget = { kind: "RACE", raceId: activity.raceId };
    const raceLevel = raceLevels.get(activity.raceId)?.level ?? waypoint.level;
    stops.set(stopKey(target), { id: stopKey(target), target, name: activity.name, level: raceLevel, levels: [raceLevel, raceLevel],
      position: activity.position, boundary: { position: activity.position, radius: activity.radius }, body: null,
      race: { placeId: waypoint.id, activityId: activity.id },
      region: regionOf(system, activity.position).id });
  }
  return { system, stops };
}
export const SOL_CHART = loadChart(SOL, SOL_RACES);

export interface ChartTip { title: string; lines: { text: string; tone: "muted" | "accent" }[] }
export interface StopView {
  known: boolean;
  metres: number;
}

/** Discovery hides identity, not distance or level. Where the distance would read 0m (inside the stop's boundary, or resting against a world) there is none to give, as at the helm. */
export function stopTip(stop: Stop, view: StopView): ChartTip {
  const [low, high] = stop.levels;
  const levelLine = low === high ? say(CHART_TIP, "LEVEL", low) : say(CHART_TIP, "LEVELS", low, high);
  const lines: ChartTip["lines"] = [{ text: levelLine, tone: "muted" }];
  if (view.metres >= 0.5) lines.push({ text: say(CHART_TIP, "AWAY", distanceText(view.metres, "chart")), tone: "accent" });
  return { title: view.known ? stop.name : "Undiscovered", lines };
}
