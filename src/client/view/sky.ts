// The sky a ground view is lit by (Engine's `skyFrom`): in a zone, Sol as the zone sees it from where it stands
// (content/systems/sol.ts), turned into its axes (shared/station-sun.ts `zonePose`): a station's rooms where it flies,
// turned as its hull is, open ground from its ground point, x east, y up and z south. Aboard, as seen from the ship,
// turned into the cabin's axes. One sun, one Earth, one Moon, the Milky Way where they stand: the windows, the bake and
// the helm agree. Engine and shared imports only, so stills (tools/) and the bake light rooms exactly as the game does.
import type { Quat } from "../../engine/math";
import { skyFrom, type SkyView, type Vec3d } from "../../engine/space";
import { conjugate } from "../../shared/flight";
import { SOL_SKY } from "../../shared/space";
import { zonePose } from "../../shared/station-sun";
import { zoneOfLayout, type LinkId, type RoomId } from "../../shared/world";
import { ZONE_ROOMS } from "../../shared/look";

const zoneSkies = new Map<string, SkyView>();
/** The sky over zone `zone`: Sol from where it stands, in its axes. */
export function zoneSky(zone: string): SkyView {
  let sky = zoneSkies.get(zone);
  if (!sky) {
    const { position, orientation } = zonePose(zone);
    zoneSkies.set(zone, sky = skyFrom(SOL_SKY, position, conjugate(orientation)));
  }
  return sky;
}

/** The sky through the windows of the room or link `id`: its station's. */
export const roomSky = (id: RoomId | LinkId): SkyView => zoneSky(zoneOfLayout(id));

/** Each of a zone's rooms' skies, by room (look.ts ZONE_ROOMS): what its bake is lit by, its station's in every room. */
export function roomSkies(zone: string): Partial<Record<RoomId, SkyView>> {
  const rooms = ZONE_ROOMS[zone];
  if (!rooms) throw new Error(`no rooms for zone ${zone}`);
  return Object.fromEntries(rooms.map(room => [room, zoneSky(zone)]));
}

/** Ship-frame sky for cabin lighting/reflections and asset previews; live windows use the system exterior's own sky. */
export function cabinSky(position: Vec3d, orientation: Readonly<Quat>): SkyView {
  return skyFrom(SOL_SKY, position, conjugate(orientation));
}

export const CABIN_SUN = { least: 25, graze: 3 } as const;
/**
 * The way to the sun a cabin is lit from: `toSun` (unit, the cabin's axes, y up out of the deck) lifted off the deck on
 * its own bearing, into `out`. Returns the share of the sun's light it keeps.
 */
export function cabinSun(toSun: ArrayLike<number>, out: [number, number, number]): number {
  const y = toSun[1]!, level = Math.hypot(toSun[0]!, toSun[2]!), least = (CABIN_SUN.least * Math.PI) / 180;
  if (Math.abs(y) >= Math.sin(least) || level < 1e-9) {
    out[0] = toSun[0]!; out[1] = y; out[2] = toSun[2]!;
    return 1;
  }
  const along = Math.cos(least) / level, share = Math.min(1, Math.abs(y) / Math.sin((CABIN_SUN.graze * Math.PI) / 180));
  out[0] = toSun[0]! * along; out[1] = y < 0 ? -Math.sin(least) : Math.sin(least); out[2] = toSun[2]! * along;
  return share * share * (3 - 2 * share);
}
