// What stands outside each zone's windows: set dressing in the zone's own coordinates (its rooms' axes, the frame its
// station's sky is turned into), never read from where its station flies (content/systems/sol.ts orbit and spread may
// move freely). Each zone declares where its exterior model's window roots stand, the berths its waiting ships are
// drawn at (the player's own first) and the passers-by on the shared server clock (shared/traffic.ts schedules, every
// client alike). Lit live by the station's sun and casting no shadows: the rooms keep their baked light.
import type { Quat, Vec3 } from "./flight";
import { CONTENT, type ZoneWindows } from "./content";
import { SPACE_MODELS } from "./space";
import { STATION_KIT } from "./standards";
import { resolveSchedule, type Traffic } from "./traffic";
import { WALL_THICKNESS, ZONE_LAYOUTS } from "./world";

/** One root of a zone's exterior pack, its origin standing at `at` (zone coordinates), turned `yaw` degrees about +y. */
export interface ExteriorRoot { root: string; at: Vec3; yaw: number }
/** Where a waiting ship is drawn: its centre (zone coordinates), its nose turned `yaw` degrees from +z toward +x. */
export interface Berth { at: Vec3; yaw: number }
export interface WindowDressing {
  /**
 * The exterior model seen through the windows: its pack and the roots drawn from it, and `movers`, the standing
 * structure (shared/standing-structures.ts id) whose moving parts (shared/station-motion.ts) stand with it, posed on
 * the server clock as the helm sees them: a depot's exterior is its flight model, its machines left to the motion pack.
   */
  exterior: { pack: string; roots: readonly ExteriorRoot[]; movers?: string };
  /** In order: the player's own ship takes the first (the hero berth), the ships docked at the station the rest. */
  berths: readonly Berth[];
  /** The ships passing the windows, in zone coordinates (an anchor at the zone's origin); null for none. */
  traffic: Traffic | null;
}

/**
 * Metres from the zone's origin within which a passer-by is drawn: a hull is a score of pixels across there, and
 * further out a fleck whose draw (behind the walls too, where only the frustum culls) costs more than it shows.
 */
export const DRESSING_RANGE = 1000;

/** A zone's exterior as the pack and roots the generators and the window view draw: the station's own, or a depot's window roots (SPACE_MODELS.depots.windowRoots). */
function exteriorOf({ model, at, yaw, movers }: ZoneWindows["exterior"]): WindowDressing["exterior"] {
  if (model === "STATION") return { pack: SPACE_MODELS.station.windowPack, roots: [{ root: SPACE_MODELS.station.windowRoot, at: [...at], yaw }] };
  return {
    pack: SPACE_MODELS.depots.pack, roots: SPACE_MODELS.depots.windowRoots[model]!.map(root => ({ root, at: [...at], yaw })), ...(movers ? { movers } : {}),
  };
}

/** What stands outside `zone`'s windows, from its windows (content/zones/*). */
export const windowDressingOf = ({ id, windows }: { id: string; windows: ZoneWindows }): WindowDressing => ({
  exterior: exteriorOf(windows.exterior),
  berths: windows.berths.map(({ at, yaw }) => ({ at: [...at], yaw })),
  traffic: windows.traffic && resolveSchedule({ position: [0, 0, 0], orientation: [0, 0, 0, 1] }, windows.traffic),
});
/** Every windowed zone's window dressing, by zone id: open ground has no windows, so nothing stands outside them. */
export const WINDOW_DRESSING: Readonly<Record<string, WindowDressing>> =
  Object.fromEntries(Object.values(CONTENT.zones).flatMap(({ id, windows }) => windows ? [[id, windowDressingOf({ id, windows })]] : []));

/** A windowed zone's window dressing. */
export const dressingOf = (zone: string): WindowDressing => WINDOW_DRESSING[zone]!;

/**
 * How a depot zone's exterior model stands in the zone, its window roots together: the generator cuts the rooms out of
 * the model where this brings them (build/space/depots.ts). Turned by whole quarter turns, so the rooms' walls stay on
 * the model's axes (the content check holds the turn, content/validate-space.ts).
 */
export const exteriorPlacement = (zone: string): ExteriorRoot => dressingOf(zone).exterior.roots[0]!;

/** A turn of `yaw` degrees about +y. */
export function yawQuatDegrees(yaw: number): Quat {
  const half = (yaw * Math.PI) / 360;
  return [0, Math.sin(half), 0, Math.cos(half)];
}

/**
 * Whether a ship whose hull reaches `hullReach` metres from `position` (zone coordinates) stays clear of every room,
 * link and its plating in `zone`: dressing never flies through the rooms.
 */
export function clearOfRooms(zone: string, position: readonly number[], hullReach: number): boolean {
  const x = position[0]!, y = position[1]!, z = position[2]!, slab = STATION_KIT.slabThickness;
  for (const { floor, ceiling } of ZONE_LAYOUTS[zone] ?? [])
    if (x >= floor.minX - WALL_THICKNESS - hullReach && x <= floor.maxX + WALL_THICKNESS + hullReach
      && y >= floor.y - slab - hullReach && y <= floor.y + ceiling + slab + hullReach
      && z >= floor.minZ - WALL_THICKNESS - hullReach && z <= floor.maxZ + WALL_THICKNESS + hullReach) return false;
  return true;
}
