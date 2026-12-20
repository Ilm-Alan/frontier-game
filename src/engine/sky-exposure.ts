// How much light the sky's backdrop shows at: an eye exposed for a sunlit body, the sun or a lit station sees few and
// faint stars and a dim Milky Way, and one in deep space sees them all. The sky alone adapts: the frame's own
// exposure is fixed per place (look.ts), so what the sky shows beside a bright body is the backdrop's light times
// this, never a change to the bodies or the ground.
import { EARTH_LIGHT } from "../shared/earth-light";
import { vec3 } from "./math";
import type { Camera, Lighting } from "./lighting";
import type { SkyView } from "./space";

/**
 * `least`: the backdrop's light once lit sky fills `full` of the view; `grid`: the rays across the view that measure
 * it. `sun`: what the sun counts as lit view, the share of it `share` while it stands in the frame, fading to none over
 * `margin` (of the view's half width or height) beyond the frame's edge, where its glare still lights the eye.
 * `mass`: what a ray striking a lit structure's bounds counts as (a station is hollow). `eye`: the seconds an eye
 * takes to dim to a bright view and to come back up to a dark one.
 */
export const SKY_EXPOSURE = {
  least: 0.3, full: 0.5, grid: [12, 7],
  sun: { share: 0.3, margin: 0.5 }, mass: 0.5, eye: { dim: 0.35, recover: 1.5 },
} as const;

/** A lit structure's bounds about the render origin (a station in flight: space.ts `SpaceFrame.lighting`). */
export interface LitMass { min: readonly [number, number, number]; max: readonly [number, number, number] }

/** What the backdrop is drawn at: `stars` of the stars' own light (the ground's, instant) and `gain` over the whole backdrop. */
export interface SkyLight { stars: number; gain: number }

/** The backdrop's light at `share` of the view lit, 1 to SKY_EXPOSURE.least. */
export function lightAt(share: number): number {
  const t = Math.min(Math.max(share / SKY_EXPOSURE.full, 0), 1);
  return 1 - (1 - SKY_EXPOSURE.least) * t * t * (3 - 2 * t);
}

/** The ray `d` from `eye` into `box`: its distance, or Infinity past it or from within it. */
function boxAt(eye: readonly number[], d: readonly number[], box: LitMass): number {
  let near = 0, far = Infinity;
  for (let k = 0; k < 3; k++) {
    const inverse = 1 / d[k]!, a = (box.min[k]! - eye[k]!) * inverse, b = (box.max[k]! - eye[k]!) * inverse;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  return near > 0 && near <= far ? near : Infinity;
}

/**
 * The share of `camera`'s view of `sky` at `aspect` (width over height) that is lit: each ray weighed by its body's
 * light as `skyView` eases it toward the terminator, or by `mass` where a lit structure of `masses` stands nearer.
 */
function litShare(sky: SkyView, camera: Camera, aspect: number, masses: readonly LitMass[]): number {
  const forward = vec3.normalize(vec3.sub(camera.target, camera.eye));
  const right = vec3.normalize(vec3.cross(forward, camera.up ?? [0, 1, 0]));
  const up = vec3.cross(right, forward);
  const tanY = Math.tan(camera.fovY / 2), tanX = tanY * aspect, [columns, rows] = SKY_EXPOSURE.grid;
  let lit = 0;
  for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) {
    const x = ((i + 0.5) / columns * 2 - 1) * tanX, y = ((j + 0.5) / rows * 2 - 1) * tanY;
    const d = vec3.normalize([forward[0] + right[0] * x + up[0] * y, forward[1] + right[1] * x + up[1] * y, forward[2] + right[2] * x + up[2] * y]);
    let nearest = Infinity, ray = 0;
    for (const { center: c, radius, toSun } of sky.bodies) {
      const along = d[0] * c[0] + d[1] * c[1] + d[2] * c[2];
      const h = radius * radius - (c[0] * c[0] + c[1] * c[1] + c[2] * c[2] - along * along);
      if (h < 0 || along <= 0 || along - Math.sqrt(h) >= nearest) continue;
      nearest = along - Math.sqrt(h);
      const facing = ((d[0] * nearest - c[0]) * toSun[0] + (d[1] * nearest - c[1]) * toSun[1] + (d[2] * nearest - c[2]) * toSun[2]) / radius;
      ray = facing > 0 ? facing ** EARTH_LIGHT.dayPower : 0;
    }
    for (const mass of masses) {
      const t = boxAt(camera.eye, d, mass);
      if (t < nearest) { nearest = t; ray = SKY_EXPOSURE.mass; }
    }
    lit += ray;
  }
  return lit / (columns * rows);
}

/**
 * The share of the view the sun's glare lights: all of SKY_EXPOSURE.sun.share while it stands in the frame, fading
 * out past the frame's edge, none while it is behind the eye or behind a body (a body's night side eclipses it).
 */
function sunShare(sky: SkyView, camera: Camera, aspect: number): number {
  const forward = vec3.normalize(vec3.sub(camera.target, camera.eye));
  const right = vec3.normalize(vec3.cross(forward, camera.up ?? [0, 1, 0]));
  const up = vec3.cross(right, forward);
  const toSun = sky.sunDirection, ahead = vec3.dot(toSun, forward);
  if (ahead <= 0) return 0;
  for (const { center, radius } of sky.bodies) {
    const along = vec3.dot(center, toSun);
    if (along > 0 && radius * radius >= vec3.dot(center, center) - along * along) return 0;
  }
  const tanY = Math.tan(camera.fovY / 2);
  const beyond = Math.max(Math.abs(vec3.dot(toSun, right)) / ahead / (tanY * aspect), Math.abs(vec3.dot(toSun, up)) / ahead / tanY) - 1;
  const u = Math.min(Math.max(beyond / SKY_EXPOSURE.sun.margin, 0), 1);
  return SKY_EXPOSURE.sun.share * (1 - u * u * (3 - 2 * u));
}

/**
 * The stars' light a ground view shows (a window onto the sky): 1 to SKY_EXPOSURE.least by the share of the view the
 * bodies' day fills, at once, the Milky Way untouched.
 */
export function starExposure(sky: SkyView, camera: Camera, aspect: number): number {
  return lightAt(litShare(sky, camera, aspect, []));
}

/**
 * The backdrop's light an eye in open space settles at for `camera`'s view: the sun, the bodies' day and the lit
 * structures' bounds fill a share of it, 1 in deep space to SKY_EXPOSURE.least.
 */
export function skyExposureTarget(sky: SkyView, camera: Camera, aspect: number, masses: readonly LitMass[]): number {
  return lightAt(litShare(sky, camera, aspect, masses) + sunShare(sky, camera, aspect));
}

/**
 * The eye's light after `seconds` toward `target` from `level`: it dims to a brighter view quickly and comes back up
 * slowly, each as an exponential, so it never overshoots and a shot's frame steps reach the same value.
 */
export function adaptSkyExposure(level: number, target: number, seconds: number): number {
  const time = target < level ? SKY_EXPOSURE.eye.dim : SKY_EXPOSURE.eye.recover;
  return target + (level - target) * Math.exp(-seconds / time);
}

/**
 * One renderer's eye. A view in open space adapts (`light`); one without (the ground's windows) shows the stars as
 * `starExposure` and the Milky Way whole. A cut, or a clock that has not moved forward, takes the view's own value.
 */
export class SkyEye {
  /** The light of the last frame (reused: no allocation per frame). */
  readonly light: SkyLight = { stars: 1, gain: 1 };
  private level = 1;
  private at = NaN;

  cut(): void { this.at = NaN; }

  /** The light `lighting` shows `camera`'s view at, at the clock's `now` (ms). */
  see(lighting: Lighting, camera: Camera, aspect: number, now: number): SkyLight {
    const light = this.light, adapts = lighting.adaptation;
    if (!adapts) {
      light.stars = starExposure(lighting.sky, camera, aspect); light.gain = 1;
      return light;
    }
    const target = skyExposureTarget(lighting.sky, camera, aspect, adapts.masses), seconds = (now - this.at) / 1000;
    this.level = seconds >= 0 ? adaptSkyExposure(this.level, target, seconds) : target;
    this.at = now;
    light.stars = 1; light.gain = this.level;
    return light;
  }
}
