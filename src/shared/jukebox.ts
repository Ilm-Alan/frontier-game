import { MUSIC_TRACKS, type MusicTrack } from "./audio-content";
import { placementsWithRole, placementWorld, type ShipInterior } from "./interior";
import type { Vec3 } from "./protocol/envelope";
import { REACH } from "./reach";

/**
 * How far the nearest jukebox in `interior` stands from `position` (cabin frame), or null when none is in reach. The
 * client judges its own position `slack` inside the reach the shard allows, as at a cabinet.
 */
export function jukeboxInReach(interior: ShipInterior, position: Readonly<Vec3>, side: "CLIENT" | "SERVER"): number | null {
  let nearest: number | null = null;
  const reach = REACH.jukebox.metres - (side === "CLIENT" ? REACH.jukebox.slack : 0);
  for (const placement of placementsWithRole(interior, "JUKEBOX")) {
    const at = placementWorld(interior, placement)!.position;
    const d = Math.hypot(position[0] - at[0], position[1] - at[1], position[2] - at[2]);
    if (d <= reach && (nearest === null || d < nearest)) nearest = d;
  }
  return nearest;
}

/** Why the owner can't set the cabin's music to `track` (null: the area's), or null when they can. */
export function jukeboxRefusal(interior: ShipInterior, track: MusicTrack | null, collected: ReadonlySet<MusicTrack>): "INVALID_TARGET" | "NOT_UNLOCKED" | null {
  if (!placementsWithRole(interior, "JUKEBOX").length) return "INVALID_TARGET";
  if (track !== null && (!Object.hasOwn(MUSIC_TRACKS, track) || !collected.has(track))) return "NOT_UNLOCKED";
  return null;
}

/** `interior` playing `track` (null: the area's music). */
export function withMusic(interior: ShipInterior, track: MusicTrack | null): ShipInterior {
  const { music: _, ...rest } = interior;
  return track === null ? rest : { ...rest, music: track };
}

/** What `interior` plays aboard: its jukebox's track while a jukebox stands placed, else null (the area's music). */
export function cabinMusic(interior: ShipInterior): MusicTrack | null {
  return interior.music !== undefined && placementsWithRole(interior, "JUKEBOX").length ? interior.music : null;
}
