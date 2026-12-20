// Where the sun stands for a zone: the space model's one sun (content/systems/sol.ts), seen from where the zone is and
// as its axes are turned. A station's rooms stand where it flies, their axes its hull's, so its windows, its baked light
// and the helm agree; open ground stands at its ground point on its world, x east, y up and z south.
import { conjugate, rotate } from "./flight";
import { orbitPose } from "./orbit";
import { SOL, stationOfZone, toSun, type Pose, type Station } from "./space";
import { CONTENT } from "./content";
import { zoneOfLayout, type LinkId, type RoomId, type Side } from "./world";

type Vec3 = [number, number, number];

/** The station whose rooms zone `zone` holds. */
export const zoneStation = (zone: string): Station => stationOfZone(SOL, zone)!;

const poses = new Map<string, Pose>();
/**
 * Where zone `zone`'s axes stand in Sol: on open ground (its `surface`), its ground point on its world's sphere, turned
 * so x points east, y up and z south; otherwise its station's pose.
 */
export function zonePose(zone: string): Pose {
  let pose = poses.get(zone);
  if (!pose) {
    const surface = CONTENT.zones[zone]?.surface;
    const body = surface && SOL.bodies.find(each => each.id === surface.body)!;
    // A station's frame over the ground point with no heading turns its rooms' north (−z) to the world's north; put
    // down on the sphere, it is the ground's own.
    poses.set(zone, pose = body ? orbitPose(body, { ...surface!, heading: 0, altitude: body.radius - body.orbitalShell }) : zoneStation(zone));
  }
  return pose;
}

const suns = new Map<string, Vec3>();
/** Toward the sun in zone `zone`'s axes. */
export function zoneSun(zone: string): Vec3 {
  let sun = suns.get(zone);
  if (!sun) {
    const { position, orientation } = zonePose(zone);
    suns.set(zone, sun = rotate(conjugate(orientation), toSun(SOL, position)) as Vec3);
  }
  return sun;
}

/** Toward the sun in the axes of the room or link `id`. */
export const roomSun = (id: RoomId | LinkId): Vec3 => zoneSun(zoneOfLayout(id));

/** The outward normal of each wall (world.ts: north −z, east +x). */
const OUTWARD: Readonly<Record<Side, readonly [number, number]>> = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
/** The walls the sun `sun` (room axes) shines in through: those turned toward it. */
export function sunSides(sun: readonly number[]): Side[] {
  return (Object.keys(OUTWARD) as Side[]).filter(side => OUTWARD[side][0] * sun[0]! + OUTWARD[side][1] * sun[2]! > 1e-6);
}
