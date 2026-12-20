// The local player's own motion on foot (client-side, server-validated). Each frame steps the motion
// at once from the input and keeps the frame; samples go out as `motion_update` under the movement context; each
// `motion_ack` drops the frames it covered, and a correction replays the frames still unacknowledged from the server's
// motion. Ordinary corrections ease out in presentation; collisions and new contexts reset it.
import type { ControlledMotion, Motion, MotionAck, MotionUpdate, Vec3 } from "../../shared/protocol";
import { encodeMessage, walkSample } from "../../shared/protocol";
import { PoseCorrection } from "./correction";
import { MOVING_SEND_MS } from "../../shared/rewind";

export interface MoveInput { x: number; z: number; jump: boolean; yaw: number }
/** One step of on-foot movement in the current frame (the zone's or the cabin's); `path` collects the route walked. */
export type Stepper = (motion: Motion, input: MoveInput, dt: number, path: Vec3[]) => Motion;

/** Movement heartbeats use ten Hz; changing facing is throttled separately from discrete controls. */
export const SEND = { movingMs: MOVING_SEND_MS, changedMs: 55, idleMs: 1000 } as const;
/** Frames kept for replay; past `keep` the oldest go (a stalled link asks for the state instead). */
const FRAMES = { max: 300, keep: 240, staleMs: 2000 } as const;
/** Route points an update carries; walking offline keeps only these between sends. */
const PATH_POINTS = 32;

interface Frame { id: number; input: MoveInput; dt: number; t: number }

type AckOutcome = "KEPT" | "REPLAYED" | "RESYNC" | "IGNORED";

export class Prediction {
  motion: Motion;
  contextId = "";
  private frames: Frame[] = [];
  private path: Vec3[] = [];
  private frameId = 0;
  /** Sequence → covered frame and immutable submitted pose, for accepted acknowledgements during correction replay. */
  private readonly inFlight = new Map<number, { frame: number; motion: Motion }>();
  /** Draining acknowledgements for packets sent from a state the server has since corrected. */
  private reconciling = false;
  private lastSend = -Infinity;
  private lastSignature = "";
  /** Discrete input bursts must also fit the shard's twenty-motion-per-second guard. */
  private sendTokens = 3;
  private tokenAt = -Infinity;
  private readonly correction = new PoseCorrection();
  private readonly visualMotion: Motion;

  constructor(private stepper: Stepper, motion: Motion) {
    this.motion = motion;
    this.visualMotion = structuredClone(motion);
  }

  /** A new movement context (a snapshot or a placement), stepped by `stepper` from now on. */
  reset(movement: ControlledMotion, stepper: Stepper) {
    this.stepper = stepper;
    this.contextId = movement.contextId;
    this.motion = structuredClone(movement.motion);
    this.frames = [];
    this.path = [];
    this.inFlight.clear();
    this.reconciling = false;
    this.correction.reset();
    this.lastSend = -Infinity;
    this.lastSignature = "";
    this.sendTokens = 3;
    this.tokenAt = -Infinity;
  }

  /** Steps the motion by one frame's input at client time `time` (ms). */
  step(input: MoveInput, dt: number, time: number) {
    this.motion = this.stepper(this.motion, input, dt, this.path);
    if (this.path.length > 2 * PATH_POINTS) this.path.splice(0, this.path.length - PATH_POINTS);
    this.frames.push({ id: ++this.frameId, input, dt, t: time });
    if (this.frames.length > FRAMES.max) this.frames = this.frames.slice(-FRAMES.keep);
  }

  /** A control hold freezes even airborne motion; roots may still turn the body. */
  hold(orientation: Motion["orientation"]) {
    this.motion = { ...this.motion, orientation, velocity: [0, 0, 0], acceleration: [0, 0, 0], angularVelocity: [0, 0, 0] };
  }

  /**
 * The update to send now at `time`, or null: none while reconciling, otherwise on the cadences in SEND (or at once
 * when `gapMs` is given and that long has passed). The caller sends it and reports the sequence with `sent`.
 */
  due(time: number, gapMs?: number): MotionUpdate | null {
    if (this.reconciling) return null;
    const signature = `${this.motion.velocity.map((v) => v.toFixed(2)).join()},${this.motion.orientation[1].toFixed(3)},${this.motion.locomotion}`;
    const since = time - this.lastSend;
    const moving = Math.hypot(...this.motion.velocity) > 0;
    const send = gapMs !== undefined
      ? since >= gapMs
      : (moving && since >= SEND.movingMs) || (signature !== this.lastSignature && since >= SEND.changedMs) || since > SEND.idleMs;
    if (!send) return null;
    this.sendTokens = Math.min(3, this.sendTokens + Math.max(0, time - this.tokenAt) * 0.016);
    this.tokenAt = time;
    if (this.sendTokens < 1) return null;
    this.sendTokens--;
    this.lastSend = time;
    this.lastSignature = signature;
    const update: MotionUpdate = { contextId: this.contextId, motion: walkSample(this.motion) };
    if (this.path.length) update.path = this.path.slice(-PATH_POINTS);
    return update;
  }

  /** The update from `due` went out as `seq` (0: it did not). */
  sent(seq: number) {
    if (!seq) return;
    this.inFlight.set(seq, { frame: this.frameId, motion: this.motion });
    this.path = [];
  }

  /**
 * The server's answer. Accepted packets consume their frames; a correction restarts from the server's motion and
 * replays every frame not yet acknowledged. RESYNC: frames have waited too long, ask for the state.
 */
  ack(ack: MotionAck, now: number): AckOutcome {
    if (ack.contextId !== this.contextId) return "IGNORED";
    const sent = this.inFlight.get(ack.ack);
    if (!sent) return "IGNORED";
    if (ack.corrected && !ack.motion) return "RESYNC";
    const covered = sent.frame;
    // A rejected packet did not advance the server: its frames still need replay from the last accepted state.
    const replay = ack.corrected || this.reconciling;
    if (!ack.corrected) this.frames = this.frames.filter((frame) => frame.id > covered);
    for (const [seq, pending] of this.inFlight) if (pending.frame <= covered) this.inFlight.delete(seq);
    let outcome: AckOutcome = "KEPT";
    if (replay) {
      if (this.frames.length && now - this.frames[0]!.t > FRAMES.staleMs) return "RESYNC";
      const before = this.motion;
      // An accepted sample is the submitted pose at wire precision, even while draining an earlier correction.
      this.motion = ack.motion ? structuredClone(ack.motion) : JSON.parse(encodeMessage(sent.motion)) as Motion;
      this.path = [];
      for (const frame of this.frames) this.motion = this.stepper(this.motion, frame.input, frame.dt, this.path);
      if (ack.reason === "COLLISION") this.correction.reset();
      else this.correction.rebase(before, this.motion);
      outcome = "REPLAYED";
    }
    // Later in-flight packets were based on the rejected state: drain their acknowledgements before sending again.
    this.reconciling = replay && this.inFlight.size > 0;
    return outcome;
  }

  /** The motion to draw this frame: the predicted one, plus what remains of an eased correction. */
  visual(dt: number): Motion {
    this.correction.step(dt);
    Object.assign(this.visualMotion, this.motion, this.correction.pose(this.motion));
    return this.visualMotion;
  }
}
