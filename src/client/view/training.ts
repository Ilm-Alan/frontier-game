// A zone's training targets (content `training`): each one's struck part is its room prop's
// `<prop>-swing` anchor (build/station/training-bag.ts), rocked on its spring by every blow that lands and settling back.
// Effects aim at its struck point as they would at an actor's chest. Presentation only: the server never moves it.
import { mat4, quat, type Mat4, type Vec3 } from "../../engine/math";
import { CONTENT } from "../../shared/content";
import type { Station } from "./station";

/**
 * The rock: a damped spring about the pivot (natural frequency in rad/s: a heavy bag's slow second-long sway; damping
 * ratio: it rocks a few times before it settles), a blow's kick (rad/s: about 5° at the top of its first swing) and
 * the most it leans (rad), so a flurry rocks it harder without laying it over or its bottom cap into the drum.
 */
const SWAY = { omega: 7, damping: 0.12, kick: 0.65, lean: 0.2 } as const;
/** Where a blow lands above the pivot: the bag's sensor ring, metres. */
const STRUCK_HEIGHT = 0.82;
/** The struck part's drawn box (metres), for effects sized to their target. */
const SIZE: Readonly<Vec3> = [0.6, 1.4, 0.6];

export interface TrainingTargets {
  /** A blow from `from` (null: straight on) lands on target `id` now. */
  struck(id: string, from: Readonly<Vec3> | null): void;
  /** Writes target `id`'s struck point into `out`; false when it is not drawn here. */
  anchor(id: string, out: Vec3): boolean;
  /** Target `id`'s drawn size into `out`; false when it is not drawn here. */
  size(id: string, out: Vec3): boolean;
  /** Steps every target's rock by `dt` seconds. */
  update(dt: number): void;
}

interface Swing {
  place(world: Readonly<Mat4>): void;
  rest: Mat4;
  pivot: Vec3;
  /** The lean (radians toward +x and +z) and its rate. */
  lean: [number, number];
  rate: [number, number];
  moving: boolean;
}

export function createTrainingTargets(station: Station, zoneId: string): TrainingTargets {
  const swings = new Map<string, Swing>();
  for (const target of CONTENT.zones[zoneId]?.training ?? []) {
    // The build's output check (build/client/output-check.ts) holds every target's prop to its swing anchor.
    const anchor = station.anchors.get(`${target.prop}-swing`)!;
    swings.set(target.id, {
      place: at => anchor.place(at), rest: anchor.rest, pivot: [anchor.rest[12]!, anchor.rest[13]!, anchor.rest[14]!],
      lean: [0, 0], rate: [0, 0], moving: false,
    });
  }
  const turn = mat4.create(), world = mat4.create();
  /** The lean as a rotation: about the horizontal axis square to it, tipping the top along it. */
  const tilt = (s: Swing) => {
    const [x, z] = s.lean, angle = Math.hypot(x, z);
    return angle < 1e-6 ? quat.identity() : quat.axisAngle([z / angle, 0, -x / angle], angle);
  };
  return {
    struck(id, from) {
      const s = swings.get(id);
      if (!s) return;
      let dx = 0, dz = 1;
      if (from) {
        const fx = s.pivot[0] - from[0], fz = s.pivot[2] - from[2], d = Math.hypot(fx, fz);
        if (d > 1e-3) { dx = fx / d; dz = fz / d; }
      }
      s.rate[0] += dx * SWAY.kick;
      s.rate[1] += dz * SWAY.kick;
      s.moving = true;
    },
    anchor(id, out) {
      const s = swings.get(id);
      if (!s) return false;
      const up = quat.rotate(tilt(s), [0, STRUCK_HEIGHT, 0]);
      out[0] = s.pivot[0] + up[0]; out[1] = s.pivot[1] + up[1]; out[2] = s.pivot[2] + up[2];
      return true;
    },
    size(id, out) {
      if (!swings.has(id)) return false;
      out[0] = SIZE[0]; out[1] = SIZE[1]; out[2] = SIZE[2];
      return true;
    },
    update(dt) {
      const k = SWAY.omega * SWAY.omega, c = 2 * SWAY.damping * SWAY.omega;
      for (const s of swings.values()) {
        if (!s.moving) continue;
        // Semi-implicit steps of at most 5 ms keep the spring stable through a long frame.
        for (let left = Math.min(dt, 0.1); left > 0; left -= 0.005) {
          const h = Math.min(left, 0.005);
          for (const i of [0, 1] as const) {
            s.rate[i] += (-k * s.lean[i] - c * s.rate[i]) * h;
            s.lean[i] += s.rate[i] * h;
          }
        }
        const angle = Math.hypot(s.lean[0], s.lean[1]);
        if (angle > SWAY.lean) for (const i of [0, 1] as const) s.lean[i] *= SWAY.lean / angle;
        if (angle < 1e-4 && Math.hypot(s.rate[0], s.rate[1]) < 1e-3) {
          s.lean = [0, 0]; s.rate = [0, 0]; s.moving = false;
          s.place(s.rest);
          continue;
        }
        // About the pivot: the turn, then the rest pose.
        const q = tilt(s), moved = quat.rotate(q, s.pivot);
        mat4.compose(turn, [s.pivot[0] - moved[0], s.pivot[1] - moved[1], s.pivot[2] - moved[2]], q, [1, 1, 1]);
        s.place(mat4.multiply(world, turn, s.rest));
      }
    },
  };
}
