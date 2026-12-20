// The on-foot heading and follow camera: the one owner of the character's facing and
// of the camera round them (its heading, pitch and zoom). Each ground frame runs `steer` before movement,
// `follow` with the resulting horizontal speed, then `frame` round where the character now stands.
// Pure and clocked only by `dt`, so every motion draws the same path at any frame rate:
// - The mouse moves the camera directly, never through a spring. By default (mouseRoles) a right-drag turns the
// character with the camera (its facing is the camera's heading; pressing it turns the character to the camera) and a
// left-drag orbits the camera alone; "Swap camera controls" trades them without changing clicks.
// - The turn keys turn the character at TURN.rate, built to at an even angular acceleration over TURN.rampSeconds (a
// tap nudges, a hold turns), and stop the moment they are let go; the camera turns with them, rigidly (an orbiting drag
// holds it where it is).
// - The swing behind (FollowSwing), by "Adjust camera" (settings.cameraAdjust): never (the camera moves only when the
// player moves it, with the mouse or with the turn keys, which turn the player's own view with them), while moving
// (once the mouse-release grace has passed, it swings behind the moving body with no movement delay), or always (it
// settles behind a stopped body too). The helm's free look eases back with the same swing by "Adjust ship camera"
// (settings.shipCameraAdjust, helm-camera.ts); the ground never reads that setting nor the helm this one.
// - Nothing else turns or tilts the camera: talking, trading, targeting and the station's walls never do.
// Collision retracts the eye at once; after cover clears it recovers along the boom at CAMERA.recoverySpeed.
// Obstruction never changes the mouse angles or stored zoom; off-centre cover is allowed.
import { sweptCamera } from "../../shared/boom-eye";
import type { CameraAdjust } from "../input/settings";
import type { Boom, CameraPose, Framing } from "../../shared/camera";
import type { Vec3 } from "../../shared/protocol";
import { CAMERA } from "../../shared/rules";
import { finiteRange, readCharacterUi, writeCharacterUi } from "../character-ui-memory";

export const TURN = { rate: Math.PI, rampSeconds: 0.35 } as const;

/** The signed angle from `from` to `to`, within ±π. */
export const angleTo = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/**
 * The held mouse buttons (`PointerEvent.buttons`: 1 the left, 2 the right) as the camera's roles (SteerInput.buttons):
 * by default the right steers and the left orbits; `swap` (settings.swapCameraControls) the other way round.
 */
export function mouseRoles(buttons: number, swap: boolean): number {
  const left = buttons & 1, right = (buttons >> 1) & 1;
  return swap ? right | (left << 1) : left | (right << 1);
}
/** What the player does this frame. */
export interface SteerInput {
  dt: number;
  /** The turn keys: +1 turns right, −1 left. */
  turn: number;
  /** The mouse's roles held (mouseRoles): 1 orbits the camera, 2 steers the character with it. */
  buttons: number;
}

/**
 * The swing behind a moving body (CAMERA.follow), shared by ground and helm: mouse control grants `graceSeconds`
 * before automatic following, whether moving or stopped. Above `movingSpeed`, it eases in over `rampSeconds`.
 * Angular speed saturates smoothly at `maxSpeed` and eases out near alignment. Both the ramp and angular motion
 * integrate exactly over `dt`; mouse takeover cancels immediately, while stopping movement lets the swing ease out.
 */
export class FollowSwing {
  /** Mouse-release grace remaining, seconds. Only camera input starts it, never movement or placement. */
  private grace = 0;
  /** How far the swing has eased in, 0–1. */
  private swing = 0;

  reset() {
    this.grace = 0;
    this.swing = 0;
  }

  /**
 * The share (0–1) of the angle back behind to close over `dt`: `mode` allows it (never, while `speed` m/s of actual
 * travel exceeds CAMERA.follow.movingSpeed, or always), `holding` a mouse button holds the camera, `looked` the mouse
 * moved it this step. `angle` is the remaining angular distance in radians (the helm uses its yaw/pitch vector's length).
 */
  step(dt: number, mode: CameraAdjust, speed: number, holding: boolean, looked: boolean, angle: number): number {
    if (dt <= 0) return 0;
    const { graceSeconds, movingSpeed, rate, maxSpeed } = CAMERA.follow;
    if (holding || looked) {
      this.grace = graceSeconds;
      this.swing = 0;
      return 0;
    }
    const wait = Math.min(this.grace, dt);
    this.grace = Math.max(0, this.grace - dt);
    if (mode === "NEVER") {
      this.swing = 0;
      return 0;
    }
    const weighted = (mode === "ALWAYS" || speed > movingSpeed) && wait < dt ? this.ease(1, dt - wait) : this.ease(-1, dt);
    if (weighted <= 0 || angle === 0) return 0;
    // d(angle)/dt = -maxSpeed * tanh(rate * angle / maxSpeed), with time weighted by the ramp.
    // Unlike a hard speed clamp, this joins the cruise and settling phases without an acceleration corner.
    const scaled = Math.abs(angle) * rate / maxSpeed;
    return 1 - Math.asinh(Math.sinh(scaled) * Math.exp(-rate * weighted)) / scaled;
  }

  /**
 * Moves the ease `seconds` in `direction` (in, +1, or out, −1) over CAMERA.follow.rampSeconds; the seconds it held,
 * weighted by the eased weight (smoothstep, whose integral over the ease is s³ − s⁴/2).
 */
  private ease(direction: 1 | -1, seconds: number): number {
    const ramp = CAMERA.follow.rampSeconds, integral = (s: number) => s * s * s - (s * s * s * s) / 2;
    const from = this.swing, to = Math.max(0, Math.min(1, from + (direction * seconds) / ramp));
    this.swing = to;
    const easing = Math.abs(to - from) * ramp;
    return ramp * Math.abs(integral(to) - integral(from)) + (to === 1 ? seconds - easing : 0);
  }
}

export class FollowCamera {
  /** The character's heading: forward is (sin facing, 0, cos facing). */
  facing = Math.PI;
  /** The camera's heading round the player as the controls set it (the view looks along yaw + π, swung by `aside`). */
  yaw = 0;
  /** The view's elevation in degrees, as the mouse sets it, remembered per character in this browser. */
  pitch: number = CAMERA.pitchDegrees;
  /** The wheel's boom: the length the eye stands at wherever nothing behind it pushes it in. */
  zoom: number = CAMERA.boom;
  /**
 * The mouse's turn and tilt since the last step (radians, degrees), and whether the steering button held any of it
 * (a turn that lands in the frame the button is let go still turns the character).
 */
  private looked = 0;
  private tilted = 0;
  private steered = false;
  /** Camera input consumed by steer this frame, retained until follow runs after movement. */
  private lookedThisFrame = false;
  /** The turn keys' current rate, rad/s (+ turns left: facing grows). */
  private turnRate = 0;
  /** The buttons held last step. */
  private buttons = 0;
  /** The swing behind. */
  private readonly swing = new FollowSwing();
  /** This frame's reach up the boom (shorter than `zoom` where the world's edge or a solid pulls it in). */
  reach: number = CAMERA.boom;
  /** Recoil-free rendered reach and requested zoom from the previous frame; placement forgets both. */
  private recoveryReach: number | null = null;
  private framedZoom: number = CAMERA.boom;
  private readonly view: CameraPose & Boom = {
    eye: [0, 0, 0], target: [0, 0, 0], fovY: 0, elevation: 0, reach: CAMERA.boom, pitch: CAMERA.pitchDegrees,
  };
  private characterId: string | null = null;
  private savePitch: ReturnType<typeof setTimeout> | null = null;

  setCharacter(characterId: string | null) {
    if (characterId === this.characterId) return;
    this.flushPreferences();
    this.characterId = characterId;
    this.pitch = readCharacterUi(characterId, "camera-pitch", (value): value is number =>
      finiteRange(value, CAMERA.minPitchDegrees, CAMERA.maxPitchDegrees), CAMERA.pitchDegrees);
    this.zoom = readCharacterUi(characterId, "camera-zoom", (value): value is number =>
      finiteRange(value, CAMERA.minBoom, CAMERA.maxBoom), CAMERA.boom);
    this.looked = this.tilted = 0;
    this.recoveryReach = null;
  }

  flushPreferences() {
    if (this.savePitch === null) return;
    clearTimeout(this.savePitch);
    this.savePitch = null;
    writeCharacterUi(this.characterId, "camera-pitch",
      Math.max(CAMERA.minPitchDegrees, Math.min(CAMERA.maxPitchDegrees, this.pitch + this.tilted)));
  }

  /** A placement: the character faces `facing` with the camera straight behind; the next frame frames at once. */
  place(facing: number) {
    this.facing = facing;
    this.yaw = facing - Math.PI;
    this.looked = this.tilted = 0;
    this.lookedThisFrame = false;
    this.turnRate = 0;
    this.swing.reset();
    this.recoveryReach = null;
  }

  /** A mouse drag: `yaw` radians round the player and `pitch` degrees of tilt, taken at the next step; `steer`: the steering button held. */
  look(yaw: number, pitch: number, steer: boolean) {
    this.looked += yaw;
    this.tilted += pitch;
    this.steered ||= steer && yaw !== 0;
    // Mouse events schedule at most one write per quarter-second; the frame loop never writes storage.
    if (pitch !== 0 && this.characterId && this.savePitch === null)
      this.savePitch = setTimeout(() => this.flushPreferences(), 250);
  }

  /** The wheel: metres more (or fewer, negative) boom. */
  zoomBy(metres: number) {
    const previous = this.zoom;
    this.zoom = Math.max(CAMERA.minBoom, Math.min(CAMERA.maxBoom, this.zoom + metres));
    if (this.zoom !== previous) writeCharacterUi(this.characterId, "camera-zoom", this.zoom);
  }

  /** The player's input for a frame: the facing and the camera's heading and pitch, before the character moves. */
  steer(input: SteerInput) {
    const { dt, buttons } = input;
    if (dt <= 0) return;
    const holding = buttons !== 0, steering = (buttons & 2) !== 0;
    const looked = this.looked, steered = this.steered;
    // The mouse, at once.
    this.yaw += looked;
    this.pitch = Math.max(CAMERA.minPitchDegrees, Math.min(CAMERA.maxPitchDegrees, this.pitch + this.tilted));
    this.lookedThisFrame = looked !== 0 || this.tilted !== 0;
    this.looked = this.tilted = 0;
    this.steered = false;
    // The turn keys: the rate builds toward the full turn at an even angular acceleration (exactly integrated), and
    // stops dead when let go or turned the other way, then builds again from rest.
    const target = -input.turn * TURN.rate;
    let turned = 0;
    if (target === 0 || this.turnRate * target < 0) this.turnRate = 0;
    if (target !== 0) {
      const accel = Math.sign(target) * TURN.rate / TURN.rampSeconds;
      const building = Math.min(dt, (target - this.turnRate) / accel);
      turned = (this.turnRate + accel * building / 2) * building + target * (dt - building);
      this.turnRate = building < dt ? target : this.turnRate + accel * dt;
    }
    this.facing += turned;
    if (!holding) this.yaw += turned;
    // The steering button: from its press, the character faces where the camera looks.
    if (steered || (steering && !(this.buttons & 2))) this.facing = this.yaw + Math.PI;
    this.buttons = buttons;
  }

  /** After movement: swing behind using actual horizontal speed, never movement input or vertical motion. */
  follow(dt: number, speed: number, mode: CameraAdjust) {
    const angle = angleTo(this.yaw, this.facing - Math.PI);
    const share = this.swing.step(dt, mode, speed, this.buttons !== 0, this.lookedThisFrame, angle);
    if (share > 0) this.yaw += angle * share;
  }

  /** The view round the drawn feet, retracting at once and recovering outward over `dt` seconds. */
  frame(feet: Readonly<Vec3>, framing: Framing, dt: number): CameraPose {
    const recovering = this.recoveryReach !== null && this.recoveryReach < this.framedZoom;
    let pose = sweptCamera(feet, this.yaw + Math.PI, this.pitch, this.zoom, framing.aspect, framing, this.view);
    if (recovering) {
      const reach = this.recoveryReach! + CAMERA.recoverySpeed * Math.max(0, dt);
      // A clear longer pose does not prove a shorter one safe: its screen-centre ray is different.
      if (pose.reach > reach)
        pose = sweptCamera(feet, this.yaw + Math.PI, this.pitch, reach, framing.aspect, framing, this.view);
    }
    this.recoveryReach = pose.reach;
    this.framedZoom = this.zoom;
    // Presentation recoil is collision-solved too, but never becomes recovery state or stored wheel zoom.
    if (framing.kick)
      pose = sweptCamera(feet, this.yaw + Math.PI, this.pitch, pose.reach + framing.kick, framing.aspect, framing, this.view);
    this.reach = pose.reach;
    return pose;
  }
}
