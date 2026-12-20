import { axisAngle, lookRotation, multiply, rotate, type Quat, type Vec3 } from "../src/shared/flight";

/** The orbital structure whose axes these offsets are in. */
export const TRANSFER_ANCHOR = "FARADAY";
/** Faraday's axes in the system's (+y its up, −z north, +x east). */
const FARADAY_AXES: Quat = [-0.10053306, 0.89814699, -0.2862449, 0.31825924];
/** Moon bearing west, 15° above Faraday's horizontal: opposite the morning sun, a waning gibbous landmark. */
export const LUNAR_DIRECTION: Vec3 = [-Math.cos(15 * Math.PI / 180), Math.sin(15 * Math.PI / 180), 0];
/** Turn the authored lunar neighbourhood from its original high north-west bearing into the western sky. */
export const LUNAR_TURN: Quat = (() => {
  const was = [-0.292985, 0.923252, -0.248527], to = LUNAR_DIRECTION;
  const axis = [was[1]! * to[2]! - was[2]! * to[1]!, was[2]! * to[0]! - was[0]! * to[2]!, was[0]! * to[1]! - was[1]! * to[0]!];
  const length = Math.hypot(axis[0]!, axis[1]!, axis[2]!);
  return axisAngle(axis.map(c => c / length), Math.atan2(length, was[0]! * to[0]! + was[1]! * to[1]! + was[2]! * to[2]!));
})();
/** An offset as it was laid out (Faraday's axes), turned with the Moon. */
export const turnedWithMoon = (offset: Vec3): Vec3 => rotate(LUNAR_TURN, offset);
/** Faraday's axes turned with the Moon. */
export const ORBIT_LANDMARK_ROTATION: Quat = multiply(FARADAY_AXES, LUNAR_TURN);
/** The transfer stories stand tilted up, then turned 40° about their own up so no axis lines up with a place. */
export const TRANSFER_LANDMARK_ROTATION = multiply(ORBIT_LANDMARK_ROTATION, multiply(lookRotation([-0.1024, 0.994, -0.0441], [0, 1, 0]), axisAngle([0, 1, 0], 40 * Math.PI / 180)));
/** Side branches in Faraday's axes; landmark attitudes remain authored. The snare is Earth's; the rest are the Moon's. */
export const OUTER_TRANSFER_PLACES = [
  { id: "OUTER_SATELLITE_SNARE", key: "outer-snare", root: "satellite-snare", offset: [-7170, -898, -977], rotation: ORBIT_LANDMARK_ROTATION },
  { id: "OUTER_GIANTS_BERTH", key: "outer-berth", root: "giants-berth", offset: [-28754, -4112, -130], rotation: ORBIT_LANDMARK_ROTATION },
  { id: "TRANSFER_LIFEBOATS", key: "transfer-lifeboats", root: "lifeboat-ring", offset: [-18493, 11555, 1679], rotation: TRANSFER_LANDMARK_ROTATION },
  { id: "TRANSFER_WATER_CANISTER", key: "transfer-water", root: "water-canister", offset: [-44980, 6793, 5767], rotation: TRANSFER_LANDMARK_ROTATION },
] satisfies { id: string; key: string; root: string; offset: Vec3; rotation: Quat }[];

/** Ice shoulders, never places or discovery entries; each keeps the direct flight aperture open. */
export const TRANSFER_ICE_OFFSETS: Vec3[] = ([
  [-1256, 13778, -550],
  [-1200, 15311, -466],
  [-1125, 17401, -353],
  [-1355, 20214, -445],
  [-1954, 26215, -723],
] as Vec3[]).map(turnedWithMoon);
/** Opaque ice/debris shoulders leave a 350 m centre aperture, well outside the docking harbour. */
export const TRANSFER_ICE_SLIVERS = Array.from({ length: 48 }, (_, i) => ({
  center: [(i % 2 ? -1 : 1) * (240 + (Math.sin(i * 2.4) * 0.5 + 0.5) * 180), -95 + Math.sin(i * 1.7) * 45, -650 + i / 47 * 1300] as Vec3,
  size: [18 + i % 4 * 7, 10 + i % 3 * 6, 32 + i % 5 * 12] as Vec3,
}));

/** Circular caretaker scenery uses one universal clock and fixed phases, not a random orbit or rare-spawn lifecycle. */
export const BERTH_CARETAKERS = [0.15, 2.24, 4.34] as const;
export function berthCaretakerPose(index: number, seconds: number): { position: Vec3; rotation: Quat } {
  const angle = seconds * 0.045 + BERTH_CARETAKERS[index]!;
  const position: Vec3 = [Math.cos(angle) * 79, 14 + Math.sin(angle * 2) * 11, Math.sin(angle) * 58];
  return { position, rotation: lookRotation([-Math.sin(angle) * 79, Math.cos(angle * 2) * 22, Math.cos(angle) * 58], [0, 1, 0]) };
}
