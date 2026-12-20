// The helm's Mouselook: the mouse turns the camera and the ship turns after it through the unchanged flight model; the keys' pitch and
// yaw become the throttle and the roll (`mouselookKeys`).
//
// The camera's direction is the mouse's alone (helm-camera.ts). Each frame the ship turns toward where the camera looks as one
// turn along the straight arc there, never pitch and yaw each on its own (a diagonal would set off at 45° whatever the
// angle, finish its shorter share first and slide the rest of the way). Along the arc: the camera's own angular speed
// (feedforward, measured from the mouse over MOUSELOOK.window) keeps the nose with a sweep, a full command closes a gap, and
// over the last MOUSELOOK.taper radians the command eases so the nose lands on the camera without overshoot or oscillation.
// The camera's sideways speed is matched as it is. The command keeps its direction while the turn builds and is scaled down
// whole, never clipped per axis, so a diagonal turns as fast as W+D and the nose stays on the line.
//
// Roll is held. The camera's up is the roll reference and only the roll keys (A and D, Q and E) change it (the camera rolls as a ship would from
// those keys alone, `rolled`). The hold works on the roll left once the nose is on the camera's line, which a turn along the arc
// never changes, so a flick rolls nothing and a real twist is taken out in one roll, never one way and back. While a roll key is
// held the key's command wins the axis and the reference rolls with it; let go, the hold resumes from where the reference was left.
import { forwardOf, HANDLING, multiply, rotate, spinToward, type FlightStats, type Quat, type Vec3 } from "../../shared/flight";

/** The regular flight keys, as actions (so a rebind follows): each is 1 while held. */
export interface HelmKeys {
  pitchUp: number; pitchDown: number; yawLeft: number; yawRight: number; rollLeft: number; rollRight: number;
  throttleUp: number; throttleDown: number;
}

/**
 * What the flight keys do in Mouselook, by action and not by physical key (so a rebind, Invert pitch included, carries over): yaw
 * left and right roll the ship (the roll keys do as ever, and either source moves the roll reference), pitch down accelerates and
 * pitch up brakes (the throttle keys do as ever). Pitch and yaw themselves are the mouse's.
 */
export function mouselookKeys(keys: Readonly<HelmKeys>): { roll: number; throttleUp: boolean; throttleDown: boolean } {
  return {
    roll: Math.max(-1, Math.min(1, keys.yawRight - keys.yawLeft + keys.rollRight - keys.rollLeft)),
    throttleUp: !!(keys.throttleUp || keys.pitchDown),
    throttleDown: !!(keys.throttleDown || keys.pitchUp),
  };
}

/** The mouse's turn for a pixel at Sensitivity 1, radians (the helm's drags use it too). */
export const LOOK_PER_PIXEL = 0.005;

/** The two numbers the dev panel tunes by feel (dev/flight.ts); the helm reads them every frame. */
export const MOUSELOOK = {
  /** The last angle the command eases over, radians, per axis: full rate beyond it, none on the camera's line. */
  taper: 4 * Math.PI / 180,
  /** The span of mouse movement the camera's angular speed is measured over, seconds. */
  window: 0.1,
};

/** The roll reference counts as at rest below this spin, rad/s: what is left of its coast is a hair of an angle. */
const REST_SPIN = 0.002;
/** The twist the roll hold leaves alone, radians (a twentieth of a degree). */
const TWIST_DEAD = 0.001;
/** How many frames' climb the turn may ask ahead of the spin it has: a frame may run longer than the last, which the pace is set by. */
const PACE_FRAMES = 1.5;

/** The newest mouse turns, enough for the longest window at the fastest mice (1000 Hz over a quarter second). */
const CAPACITY = 512;

/** The camera's angular speed from the mouse: yaw and pitch it was turned by, over a trailing span of seconds. */
class SweepRate {
  private readonly at = new Float64Array(CAPACITY);
  private readonly yaw = new Float64Array(CAPACITY);
  private readonly pitch = new Float64Array(CAPACITY);
  private count = 0;

  /** The mouse turned the camera `yaw` (right positive) and `pitch` (up positive) radians at `t` seconds. */
  add(t: number, yaw: number, pitch: number) {
    const i = this.count++ % CAPACITY;
    this.at[i] = t; this.yaw[i] = yaw; this.pitch[i] = pitch;
  }

  /** The turn since `now − span` seconds, radians, into `out` (yaw, pitch). */
  sum(now: number, span: number, out: [number, number]): [number, number] {
    let yaw = 0, pitch = 0;
    for (let n = this.count - 1; n >= Math.max(0, this.count - CAPACITY); n--) {
      const i = n % CAPACITY;
      if (this.at[i]! <= now - span) break;
      yaw += this.yaw[i]!; pitch += this.pitch[i]!;
    }
    out[0] = yaw; out[1] = pitch;
    return out;
  }

  reset() {
    this.count = 0;
  }
}

/** One axis's measured speed: the window's mean, held back to nothing the moment the mouse has stopped. */
function measured(whole: number, recent: number, window: number, span: number): number {
  const rate = whole / window, now = recent / span;
  if (rate * now <= 0) return 0;
  // A mouse still turning at half the window's mean or better counts in full; a stopped one cuts the stale mean off at once.
  return rate * Math.min(1, 2 * Math.abs(now) / Math.abs(rate));
}

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

/** The ship's pitch and yaw commands, each in [−1, 1] (up and right positive), and the roll that holds the ship's up on the camera's (right wing down positive). */
export interface Steer { pitch: number; yaw: number; roll: number }

export class MouselookSteer {
  private readonly sweep = new SweepRate();
  private readonly whole: [number, number] = [0, 0];
  private readonly recent: [number, number] = [0, 0];
  private readonly rate: Vec3 = [0, 0, 0];
  private readonly relative: Quat = [0, 0, 0, 1];
  private readonly inverse: Quat = [0, 0, 0, 1];
  private readonly body: Vec3 = [0, 0, 0];
  private readonly forward: Vec3 = [0, 0, 1];
  /** Which way the nose swings when the camera is exactly behind it, kept until it is not. */
  private behind = 1;
  /** The last command's workings, for the helm trace: the angle left to turn (rad), and the camera's pitch and yaw rates (rad/s). */
  gap = 0;
  /** The ship's twist about its nose against the camera's up, radians (right wing down positive), for the trace. */
  twist = 0;
  /** The roll reference's own turn rate from the roll keys alone, rad/s, and the roll it has made since `takeRoll`. */
  private referenceSpin = 0;
  private rolled = 0;
  readonly sweepRate: [number, number] = [0, 0];

  /** The mouse turned the camera `yaw` (right positive) and `pitch` (up positive) radians at `t` seconds. */
  turned(t: number, yaw: number, pitch: number) {
    this.sweep.add(t, yaw, pitch);
  }

  reset() {
    this.sweep.reset();
    this.behind = 1;
    this.referenceSpin = 0;
    this.rolled = 0;
  }

  /** The roll the camera has made from the roll keys since the last call, radians: what the camera rolls by. */
  takeRoll(): number {
    const rolled = this.rolled;
    this.rolled = 0;
    return rolled;
  }

  /**
   * The commands that turn the ship (attitude `ship`, turn rates `spin`, rad/s, about its pitch, yaw and roll) toward where
   * the camera (attitude `view`) looks, held for the frame's `dt` seconds, as of `now` seconds.
   */
  command(ship: Readonly<Quat>, view: Readonly<Quat>, spin: readonly number[], stats: Pick<FlightStats, "pitchRate" | "yawRate" | "rollRate">,
    dt: number, now: number, keyRoll: number, out: Steer): Steer {
    const { window, taper } = MOUSELOOK, span = window / 5;
    // The camera in the ship's own frame, and where it looks there.
    const inverse = this.inverse;
    inverse[0] = -ship[0]!; inverse[1] = -ship[1]!; inverse[2] = -ship[2]!; inverse[3] = ship[3]!;
    const relative = multiply(inverse, view, this.relative);
    const look = forwardOf(relative, this.forward);
    const side = Math.hypot(look[0]!, look[1]!), angle = Math.atan2(side, look[2]!);

    // The camera's angular speed from the mouse, as pitch and yaw rates about the ship's axes.
    this.sweep.sum(now, window, this.whole);
    this.sweep.sum(now, span, this.recent);
    const yawRate = measured(this.whole[0], this.recent[0], window, span), pitchRate = measured(this.whole[1], this.recent[1], window, span);
    this.rate[0] = -pitchRate; this.rate[1] = -yawRate; this.rate[2] = 0;
    rotate(relative, this.rate, this.body);
    const cameraPitch = -this.body[0]!, cameraYaw = -this.body[1]!;
    this.gap = angle;
    this.sweepRate[0] = cameraPitch; this.sweepRate[1] = cameraYaw;

    // The arc's direction, as the shares of pitch (up) and yaw (right) in one unit of turn.
    let upward: number, rightward: number;
    if (side > 1e-6) {
      upward = look[1]! / side;
      rightward = -look[0]! / side;
      if (Math.abs(rightward * angle) > 1e-3) this.behind = Math.sign(rightward);
    } else if (look[2]! < 0) {
      // Dead astern: either way is as short; keep the one chosen, so noise does not flip it.
      upward = 0;
      rightward = this.behind;
    } else {
      // On the line: along the camera's sweep, else the hull's own turn (to brake it), else any way.
      const moving = Math.hypot(cameraPitch, cameraYaw) > 1e-9;
      const p = moving ? cameraPitch : spin[0]!, y = moving ? cameraYaw : spin[1]!, n = Math.hypot(p, y);
      upward = n > 1e-9 ? p / n : 0;
      rightward = n > 1e-9 ? y / n : 1;
    }
    // The hull's full rate along the arc: its larger share turns at that axis's full rate, as W+D does on a diagonal.
    const full = 1 / Math.max(Math.abs(upward) / stats.pitchRate, Math.abs(rightward) / stats.yawRate);
    const have = spin[0]! * upward + spin[1]! * rightward, ahead = cameraPitch * upward + cameraYaw * rightward;
    let along = full * this.axis(angle, have, ahead, full, taper, dt);
    // Asked no faster than the hull's turn can build, so neither share outruns the other and the nose sets off along the line.
    along = clamp(along, (along * have > 0 ? Math.abs(have) : 0) + PACE_FRAMES * full * dt / HANDLING.rampSeconds);
    const pitch = (upward * along + cameraPitch - ahead * upward) / stats.pitchRate;
    const yaw = (rightward * along + cameraYaw - ahead * rightward) / stats.yawRate;
    const over = Math.max(1, Math.abs(pitch), Math.abs(yaw));
    out.pitch = pitch / over;
    out.yaw = yaw / over;

    // The roll reference turns as a ship's roll would from the keys alone (the flight model's own rule, in its own substeps).
    const count = Math.max(1, Math.round(dt / HANDLING.substep)), h = dt / count;
    for (let i = 0; i < count; i++) {
      this.referenceSpin = spinToward(this.referenceSpin, keyRoll * stats.rollRate, stats.rollRate, h);
      this.rolled += this.referenceSpin * h;
    }
    // The camera's twist about the nose with the swing there taken out: the roll left once the nose is on the camera's line.
    const sign = relative[3]! < 0 ? -1 : 1, z = relative[2]! * sign, w = relative[3]! * sign;
    // The cosine of half the swing: near a half turn the twist is undefined, and the hold fades out there rather than guess.
    const plane = Math.hypot(z, w);
    this.twist = plane > 1e-6 ? 2 * Math.atan2(z, w) : 0;
    const weight = Math.min(1, plane / 0.3);
    // A twist under a twentieth of a degree is left alone: correcting it would only kick the roll (the model spins up in whole
    // substeps) and rock the wings by more than it cures.
    const gap = this.twist * weight, left = Math.abs(gap) > TWIST_DEAD ? gap - Math.sign(gap) * TWIST_DEAD : 0;
    const hold = this.axis(left, spin[2]!, this.referenceSpin, stats.rollRate, taper * 0.5, dt, 1.1);
    // The keys' net command (opposite keys cancel to nothing, as no key) is the ship's own until the reference has coasted to rest: ship and
    // reference then coast alike, so the hold has nothing to pull back. The hold takes the axis from there, to clear what the turning left.
    out.roll = keyRoll !== 0 || Math.abs(this.referenceSpin) > REST_SPIN ? keyRoll : hold;
    return out;
  }

  /**
   * One axis: `gap` radians still to turn, at turn rate `have` against the camera's own `ahead` (rad/s), the hull's `full`
   * rate. The camera's speed is matched; a full command closes a gap wider than the taper; within it the command eases to the
   * line the nose would coast onto if the command stopped now (it stops within HANDLING.response), so it lands there.
   */
  private axis(gap: number, have: number, ahead: number, full: number, taper: number, dt: number, frames = 2): number {
    // Eased no faster than a frame can follow, so a short taper stays steady at a low frame rate.
    const width = Math.max(taper, frames * full * dt);
    // Where the nose ends up if the command stops now: it keeps going for HANDLING.response, and the camera's next frame is not
    // known yet, so a frame more. Below the speed at which the flight model brakes within one substep it stops dead.
    const quick = full * HANDLING.substep / HANDLING.rampSeconds * Math.exp(HANDLING.substep / HANDLING.response);
    const coast = gap - Math.sign(have) * Math.max(0, Math.abs(have) - quick) * (HANDLING.response + dt);
    return clamp((ahead + full * clamp(coast / width, 1)) / full, 1);
  }
}
