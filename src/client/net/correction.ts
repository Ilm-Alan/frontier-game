// Presentation only: prediction/authority changes immediately; the body and its camera shed the same old-pose offset.
import { conjugate, multiply, slerp, type Quat, type Vec3 } from "../../shared/flight";

type Pose = { position: Vec3; orientation: Quat };
const IDENTITY: Quat = [0, 0, 0, 1];
const CORRECTION_S = 0.1;

/** A correction preserves the currently displayed pose, including an unfinished earlier correction. */
export class PoseCorrection {
  private readonly offset: Vec3 = [0, 0, 0];
  private turn: Quat = [0, 0, 0, 1];
  private left = 0;
  private readonly out: Pose = { position: [0, 0, 0], orientation: [0, 0, 0, 1] };

  reset() {
    this.offset.fill(0);
    this.turn = [0, 0, 0, 1];
    this.left = 0;
  }

  rebase(before: Pose, after: Pose) {
    for (let k = 0; k < 3; k++) this.offset[k] = before.position[k]! + this.offset[k]! - after.position[k]!;
    this.turn = multiply(multiply(this.turn, before.orientation), conjugate(after.orientation));
    this.left = CORRECTION_S;
  }

  /** Advance once per rendered frame, never once per received packet. */
  step(dt: number) {
    const left = Math.max(0, this.left - Math.max(0, dt));
    const share = this.left > 0 ? left / this.left : 0;
    for (let k = 0; k < 3; k++) this.offset[k] = this.offset[k]! * share;
    slerp(IDENTITY, this.turn, share, this.turn);
    this.left = left;
  }

  /** Borrowed until the next call. Does not modify the simulated pose. */
  pose(state: Pose): Pose {
    for (let k = 0; k < 3; k++) this.out.position[k] = state.position[k]! + this.offset[k]!;
    multiply(this.turn, state.orientation, this.out.orientation);
    return this.out;
  }
}
