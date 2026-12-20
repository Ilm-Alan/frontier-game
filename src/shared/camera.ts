// The on-foot camera's lens and boom: where the boom puts the eye for a pose, a pitch and a length,
// and the solids it keeps out of. The eye itself, pushed along the boom by what it meets, is shared/boom-eye.ts.
import type { Vec3 } from "./protocol";
import type { Terrain } from "./terrain";
import { CAMERA } from "./rules";

const DEGREES = Math.PI / 180;

/** The person's view, on foot or on the creation screen: near clip in metres. */
export const PERSON_NEAR = 0.08;

/** The helm's chase camera: its height in degrees (`fieldOfView`). Flight and the exterior preview share it, so the sky is the same size in both. */
export const HELM_FOV_DEGREES = 58;
/** The widest any view spreads, degrees across: past it a super-ultrawide screen crops rather than stretch its sides. */
export const WIDEST_FOV_DEGREES = 105;
/** The tallest any view opens, degrees: past it a screen held upright sees less beside it rather than bend into a fish-eye. */
export const TALLEST_FOV_DEGREES = 100;
const WIDE = 16 / 9, SQUARE = 4 / 3;

/** A perspective view: the eye looks at `target`; `fovY` is the vertical field of view in degrees. */
export interface CameraPose { eye: Vec3; target: Vec3; fovY: number }

/**
 * The vertical field of view (degrees) of a view `degrees` tall on a 16:9 screen, at `aspect` (width over height). A
 * wider screen keeps the height and sees more beside it, up to `WIDEST_FOV_DEGREES` across, then holds that width; a
 * narrower one keeps 16:9's width down to 4:3. Narrower still (a phone held upright), the lens opens: what the screen
 * loses in width it gives up half as width seen and takes half as height, so the view neither closes to a slot nor
 * stretches, up to `TALLEST_FOV_DEGREES` tall.
 */
export function fieldOfView(degrees: number, aspect: number): number {
  const tall = Math.tan((degrees * DEGREES) / 2);
  if (aspect >= WIDE) return 2 * Math.atan(Math.min(tall, Math.tan((WIDEST_FOV_DEGREES * DEGREES) / 2) / aspect)) / DEGREES;
  if (aspect >= SQUARE) return 2 * Math.atan(tall * WIDE / aspect) / DEGREES;
  return 2 * Math.atan(Math.min(tall * WIDE / SQUARE * Math.sqrt(SQUARE / aspect), Math.tan((TALLEST_FOV_DEGREES * DEGREES) / 2))) / DEGREES;
}

/** The on-foot view's vertical field of view (degrees) at this aspect. */
export function verticalFov(aspect: number): number {
  return fieldOfView(CAMERA.verticalFovDegrees, aspect);
}

/** The angle, in degrees, the pivot ray leaves the view axis below it: `tan α = (2·pivotScreenY − 1)·tan(fovY/2)`. */
function pivotBelow(aspect: number): number {
  return Math.atan((2 * CAMERA.pivotScreenY - 1) * Math.tan((verticalFov(aspect) * DEGREES) / 2)) / DEGREES;
}

/**
 * The third-person view of a player standing at `player` (feet), looking along heading `yaw`
 * (forward is `(sin yaw, 0, cos yaw)`), pitched by `pitchDegrees`, from `boom` metres behind the pivot (restingBoom),
 * with nothing in the way.
 */
export function gameplayCamera(player: Vec3, yaw: number, pitchDegrees: number, boom: number, aspect: number): CameraPose {
  return boomCamera(player, yaw, restingBoom(pitchDegrees, boom, aspect), aspect);
}

/** A volume the eye may stand in: a box, its cut corners chamfered, or its fore end a rounded bow. */
export interface CameraBound { lo: Vec3; hi: Vec3; chamfer: number; bowRadius?: number }
/** A two-sided segment query over the scenery's rendered triangles and live instance transforms. */
export interface CameraObstruction {
  blocked(from: Readonly<Vec3>, to: Readonly<Vec3>): boolean;
}
/**
 * Walked room envelopes constrain the eye; rendered scenery supplies opaque obstruction, independently of body
 * collision. Open ground (`ground`, the zone's height grid) is a floor with no envelope: the eye keeps clear above it.
 */
export interface CameraSpace { bounds: readonly CameraBound[]; obstruction?: CameraObstruction; ground?: Terrain }
/** No scenery or room envelope: the creation screen and unconfined camera measurements. */
export const OPEN_SPACE: CameraSpace = { bounds: [] };

/**
 * The boom as the pivot sees it: the elevation of the pivot→eye line in degrees, the eye's distance along it, and the
 * view's pitch in degrees (+ up).
 */
export interface Boom { elevation: number; reach: number; pitch: number }

/** Geometry and presentation inputs resolved together before the follow camera draws the frame. */
export interface Framing extends CameraSpace {
  aspect: number;
  /** Presentation recoil in metres along the original boom, before collision; never changes the stored zoom. */
  kick?: number;
}

export function restingBoom(pitchDegrees: number, boom: number, aspect: number, out: Boom = { elevation: 0, reach: 0, pitch: 0 }): Boom {
  out.elevation = Math.max(CAMERA.elevation.min, Math.min(CAMERA.elevation.max, pivotBelow(aspect) - pitchDegrees));
  out.reach = boom;
  out.pitch = pitchDegrees;
  return out;
}

/**
 * How much of the player's own body (figure, pack and weapon) is drawn with the eye at `eye`, from 1 (whole) to 0
 * (gone): it dithers out as the eye closes on the body, the line from the feet `feet` up to the pivot, over
 * CAMERA.bodyFade. So it fades as the boom zooms in on the face, and as the floor pushes the eye in under the player
 * looking up.
 */
export function bodyCover(eye: Readonly<Vec3>, feet: Readonly<Vec3>): number {
  const rise = Math.max(0, Math.min(CAMERA.pivotHeight, eye[1] - feet[1]));
  const distance = Math.hypot(eye[0] - feet[0], eye[1] - feet[1] - rise, eye[2] - feet[2]);
  const { gone, whole } = CAMERA.bodyFade;
  return Math.max(0, Math.min(1, (distance - gone) / (whole - gone)));
}

/** The unit ray from the pivot out to the eye for heading `yaw` and the boom's `elevation` (degrees). */
export function boomRay(yaw: number, elevationDegrees: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const elevation = elevationDegrees * DEGREES;
  out[0] = -Math.sin(yaw) * Math.cos(elevation);
  out[1] = Math.sin(elevation);
  out[2] = -Math.cos(yaw) * Math.cos(elevation);
  return out;
}

/**
 * The view from `boom.reach` metres up the pivot→eye line at `boom.elevation`, behind heading `yaw`, pitched by
 * `boom.pitch`: within CAMERA.elevation the pivot stays centred at CAMERA.pivotScreenY, so a shorter boom is the same
 * view zoomed in, the player where the eye expects them. `target` is one metre along the view.
 */
export function boomCamera(player: Readonly<Vec3>, yaw: number, boom: Boom, aspect: number, out: CameraPose = { eye: [0, 0, 0], target: [0, 0, 0], fovY: 0 }): CameraPose {
  const elevation = boom.elevation * DEGREES, pitch = boom.pitch * DEGREES;
  const back = boom.reach * Math.cos(elevation);
  out.eye[0] = player[0] - Math.sin(yaw) * back;
  out.eye[1] = player[1] + CAMERA.pivotHeight + boom.reach * Math.sin(elevation);
  out.eye[2] = player[2] - Math.cos(yaw) * back;
  out.target[0] = out.eye[0] + Math.sin(yaw) * Math.cos(pitch);
  out.target[1] = out.eye[1] + Math.sin(pitch);
  out.target[2] = out.eye[2] + Math.cos(yaw) * Math.cos(pitch);
  out.fovY = verticalFov(aspect);
  return out;
}
