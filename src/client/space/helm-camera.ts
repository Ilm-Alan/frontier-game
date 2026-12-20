// The helm's camera: rigid behind the ship, turned by free look; or, in Mouselook, turned by the mouse alone.
//
// The keys fly the ship; the camera is the ship's own attitude (its real roll included, never the hull's cosmetic bank,
// bank.ts), so a key turns the view with the ship and releasing it stops both together. Either mouse drag is free look:
// it turns the view about the ship (yaw about its up, then pitch about the view's right) and, once released, eases back
// behind it with the shared swing (scenes/follow-camera.ts FollowSwing) by "Adjust ship camera".
//
// Mouselook (mouselook.ts) takes the camera off the ship: its attitude is its own, turned about its own axes by the mouse
// (direction only) and rolled by the roll keys and nothing else, so it never snaps whatever the ship does to follow.
// Leaving Mouselook hands the view back to free look where it stands, the odd twist it may carry fading out.
import { axisAngle, conjugate, forwardOf, multiply, normalizeQuat, rightOf, slerp, type Quat } from "../../shared/flight";
import { FollowSwing } from "../scenes/follow-camera";
import type { ShipCameraAdjust } from "../input/settings";

/** The ship counts as turning above this spin, rad/s, about any axis. */
const TURNING_SPIN = 0.03;
/** Seconds for the twist a view left Mouselook with to fade out (its time constant). */
const UNTWIST_SECONDS = 0.15;

/** The turn keys' axes, each in [−1, 1]: pitch up, yaw right and roll right positive. */
export interface Turn { pitch: number; yaw: number; roll: number }
/** The camera's free-look turn about the ship's attitude (left and up positive, radians). */
export interface Orbit { yaw: number; pitch: number }
/** Whether the ship is turning: a pitch, yaw or roll key is held, or the hull is still spinning. */
function turning(keys: Readonly<Turn>, spin: readonly number[]): boolean {
  return keys.pitch !== 0 || keys.yaw !== 0 || keys.roll !== 0 || Math.hypot(spin[0]!, spin[1]!, spin[2]!) > TURNING_SPIN;
}

export class HelmCamera {
  /** The camera's orientation in the world, as drawn this frame. */
  readonly chase: Quat = [0, 0, 0, 1];
  /** The swing back behind the ship (the ground's), by Adjust ship camera. */
  private readonly swing = new FollowSwing();
  /** Free look: where it stands, and its turn since the last frame. */
  private lookYaw = 0;
  private lookPitch = 0;
  private freeYaw = 0;
  private freePitch = 0;
  private readonly axis: [number, number, number] = [0, 0, 0];
  private readonly turn: Quat = [0, 0, 0, 1];
  private readonly offset: Quat = [0, 0, 0, 1];
  /** Mouselook: the camera's own attitude, turned the moment the mouse moves. */
  private mouse = false;
  private readonly aimed: Quat = [0, 0, 0, 1];
  /** What the view carried out of Mouselook that free look cannot hold, fading to nothing. */
  private readonly twist: Quat = [0, 0, 0, 1];
  private readonly step4: Quat = [0, 0, 0, 1];

  /** `pitchMax`: how far above or below the ship free look lifts the view, radians. */
  constructor(private readonly pitchMax: number) {}

  /** Mouselook has the camera. */
  get mouselook(): boolean {
    return this.mouse;
  }

  /** The camera's attitude as Mouselook holds it (its direction is where the ship turns to). */
  get aim(): Readonly<Quat> {
    return this.aimed;
  }

  /** Free look turned the camera since the last frame. */
  get looking(): boolean {
    return this.freeYaw !== 0 || this.freePitch !== 0;
  }

  /** How far free look has turned the camera from the ship's attitude, radians. */
  get lookAngle(): number {
    return Math.hypot(this.lookYaw, this.lookPitch);
  }

  /** The camera's free-look turn, as yaw and pitch. */
  orbit(out: Orbit): Orbit {
    out.yaw = this.lookYaw;
    out.pitch = this.lookPitch;
    return out;
  }

  /** A free-look drag's turn of the view (left and up positive, radians), applied by the next `step`. */
  look(yaw: number, pitch: number) {
    this.freeYaw += yaw;
    this.freePitch += pitch;
  }

  /** Puts free look `yaw` and `pitch` about the ship. */
  place(yaw: number, pitch: number) {
    this.lookYaw = yaw;
    this.lookPitch = pitch;
  }

  /** Back behind the ship, free look and all. */
  reset() {
    this.lookYaw = this.lookPitch = this.freeYaw = this.freePitch = 0;
    this.mouse = false;
    this.twist[0] = this.twist[1] = this.twist[2] = 0; this.twist[3] = 1;
    this.swing.reset();
  }

  /** Mouselook takes the camera where it stands: the view as last drawn becomes its own. */
  enter() {
    this.mouse = true;
    for (let k = 0; k < 4; k++) this.aimed[k] = this.chase[k]!;
    this.lookYaw = this.lookPitch = this.freeYaw = this.freePitch = 0;
    this.twist[0] = this.twist[1] = this.twist[2] = 0; this.twist[3] = 1;
    this.swing.reset();
  }

  /**
   * The mouse turned the camera `yaw` (right positive) and `pitch` (up positive) radians: the direction only, never a roll,
   * about the camera's own axes and at once, so the ship's steering always reads where the camera looks now.
   */
  mouseTurn(yaw: number, pitch: number) {
    this.rotate(-pitch, -yaw, 0);
  }

  /** The body-local turn the flight model applies (pitch about −x, yaw right about −y, roll about the nose), as a rotation vector. */
  private rotate(x: number, y: number, z: number) {
    const angle = Math.hypot(x, y, z);
    if (angle < 1e-12) return;
    const k = Math.sin(angle / 2) / angle, turn = this.step4;
    turn[0] = x * k; turn[1] = y * k; turn[2] = z * k; turn[3] = Math.cos(angle / 2);
    normalizeQuat(multiply(this.aimed, turn, this.offset), this.aimed);
  }

  /**
   * Mouselook gives the camera back to free look, about the ship's `attitude`: the view stands where it was and eases back
   * behind the ship as any free look does. The roll it differs from free look's by fades out over a moment.
   */
  leave(attitude: Readonly<Quat>) {
    if (!this.mouse) return;
    this.mouse = false;
    const inverse = conjugate(attitude);
    const look = forwardOf(multiply(inverse, this.aimed));
    this.lookPitch = Math.max(-this.pitchMax, Math.min(this.pitchMax, Math.asin(Math.max(-1, Math.min(1, look[1]!)))));
    this.lookYaw = Math.hypot(look[0]!, look[2]!) > 1e-6 ? Math.atan2(look[0]!, look[2]!) : 0;
    this.freeYaw = this.freePitch = 0;
    this.swing.reset();
    this.place(this.lookYaw, this.lookPitch);
    this.compose(attitude, this.chase);
    multiply(conjugate(this.chase), this.aimed, this.twist);
  }

  /** The attitude turned by free look as it stands, into `out`. */
  private compose(attitude: Readonly<Quat>, out: Quat): Quat {
    const turned = axisAngle([0, 1, 0], this.lookYaw, this.turn);
    multiply(axisAngle(rightOf(turned, this.axis), this.lookPitch, this.offset), turned, this.offset);
    return multiply(attitude, this.offset, out);
  }

  /**
   * The share (0–1) of free look to ease back over `dt` seconds (call before `step`, which takes the frame's drag):
   * `holding` a mouse button holds the view; after its release grace the swing runs by `adjust`: always, while the ship
   * moves (`speed`, m/s) or turns, or only while it turns (`keys`, `spin`).
   */
  ease(dt: number, adjust: ShipCameraAdjust, speed: number, keys: Readonly<Turn>, spin: readonly number[], holding: boolean): number {
    // The swing's own movement threshold judges the speed it is given: a turning ship passes it however slow it flies.
    const driven = turning(keys, spin) ? Infinity : adjust === "MOVING_OR_TURNING" ? speed : 0;
    return this.swing.step(dt, adjust === "ALWAYS" ? "ALWAYS" : "MOVING", driven, holding, this.looking, this.lookAngle);
  }

  /**
   * One frame's camera over `dt` seconds. Free look: the ship's `attitude` turned by free look, `share` (0–1) of the way back
   * eased; the turn stays within a half turn either way, so the way back behind is always the short one. Mouselook: its own
   * attitude, rolled by `roll` radians (the roll the roll keys made this frame, the only thing that turns it here besides the mouse). Returns the camera.
   */
  step(attitude: Readonly<Quat>, share: number, dt = 0, roll = 0): Readonly<Quat> {
    if (this.mouse) {
      this.rotate(0, 0, roll);
      for (let k = 0; k < 4; k++) this.chase[k] = this.aimed[k]!;
      return this.chase;
    }
    if (this.freeYaw !== 0) {
      const yaw = this.lookYaw + this.freeYaw;
      this.lookYaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    }
    this.lookPitch = Math.max(-this.pitchMax, Math.min(this.pitchMax, this.lookPitch + this.freePitch));
    this.freeYaw = this.freePitch = 0;
    this.lookYaw *= 1 - share;
    this.lookPitch *= 1 - share;
    this.compose(attitude, this.chase);
    if (this.twist[3] < 1) {
      slerp(this.twist, [0, 0, 0, 1], 1 - Math.exp(-dt / UNTWIST_SECONDS), this.twist);
      if (this.twist[3] > 0.999999) { this.twist[0] = this.twist[1] = this.twist[2] = 0; this.twist[3] = 1; }
      multiply(this.chase, this.twist, this.chase);
    }
    return this.chase;
  }
}
