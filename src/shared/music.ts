import { PLAYLISTS, type MusicArea, type MusicTrack } from "./audio-content";
import { regionOf } from "./deep-space";
import { distance } from "./flight";
import { SOL, type StarSystem } from "./space";
import { waypointProximityRadius } from "./waypoint";
import { CONTENT } from "./content";

/** Collectible recordings, in first-playlist order; the menu's anthem is not a world discovery. */
export const WORLD_MUSIC_TRACKS: readonly MusicTrack[] = [...new Set(
  Object.entries(PLAYLISTS).flatMap(([area, tracks]) => area === "MENU" ? [] : tracks),
)];

/** Ground zones keep one identity across all their public rooms and machine wings. */
export const MUSIC_ZONES: Readonly<Record<string, MusicArea>> =
  Object.fromEntries(Object.values(CONTENT.zones).map(zone => [zone.id, zone.presentation.music]));
/** A station's approach music reaches this many times its discovery reach, so flying through its region passes through it. */
export const MUSIC_APPROACH_SCALE = 5;
/** Approaches belong to orbital structures, whether or not they offer a transporter. */
export const MUSIC_STATIONS: Readonly<Record<string, MusicArea>> = {
  ...Object.fromEntries(SOL.stations.map(station => [station.id, MUSIC_ZONES[station.zone]!])), DEIMOS_FREEPORT: "MARS",
};
/** Each travel region's music. */
export const MUSIC_REGIONS: Readonly<Record<string, MusicArea>> = {
  EARTH: "FARADAY", LUNA: "MOON", MARS: "MARS", VENUS: "VENUS", CERES: "CERES", SUN: "SUN",
};

/** Ground: zone id. Aboard or flying: null zone and the ship's system position, never cabin-local coordinates. */
export function musicArea(zoneId: string | null, position: readonly number[] | null, system: StarSystem = SOL): MusicArea | null {
  if (zoneId !== null) return MUSIC_ZONES[zoneId] ?? null;
  if (!position) return null;
  let approach: MusicArea | null = null, best = 1;
  for (const station of system.structures) {
    const area = MUSIC_STATIONS[station.id], waypoint = system.waypoints.get(station.id);
    if (!area || !waypoint) continue;
    const score = distance(position, station.position) / (waypointProximityRadius(waypoint) * MUSIC_APPROACH_SCALE);
    if (score <= best) { best = score; approach = area; }
  }
  if (approach) return approach;
  if (!system.bodies.length) return null;
  const region = regionOf(system, position);
  return MUSIC_REGIONS[region.id] ?? null;
}
