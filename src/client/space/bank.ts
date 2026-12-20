import { SHIP_STOCK } from "../../../content/ships";
import { multiply, type Quat } from "../../shared/flight";

const AMPLITUDE = 0.85;
const SETTLE = 3.2;
const MAX_SLEW = Math.PI;

/**
 * Per-ship cosmetic roll: the hull leans by its yaw rate, read from the change of its attitude the same way for every ship,
 * your own included; simulation, server and camera attitudes stay unbanked.
 */
export class ShipBank {
  private bank = 0;
  private hasPrevious = false;
  private readonly previous: Quat = [0, 0, 0, 1];
  private readonly scratch: Quat = [0, 0, 0, 1];
  private readonly output: Quat = [0, 0, 0, 1];

  reset(): void {
    this.bank = 0;
    this.hasPrevious = false;
  }

  /** Returns a borrowed hull attitude, valid until the next call; never modifies `orientation`. `yaw`: a yaw rate, as a share of the hull's full rate (right positive), to use in place of the attitude's change (0: no lean, for a ride or a derelict). */
  step(orientation: Readonly<Quat>, dt: number, yaw?: number): Quat {
    const h = Math.max(0, dt);
    let signal = yaw ?? 0;
    if (yaw === undefined && this.hasPrevious && h > 0) {
      const previous = this.previous, delta = this.scratch;
      delta[0] = -previous[0]; delta[1] = -previous[1]; delta[2] = -previous[2]; delta[3] = previous[3];
      multiply(delta, orientation, delta);
      // Quaternion log in the previous body frame isolates yaw from pitch and deliberate roll.
      // q and -q describe the same attitude: always take the shortest relative rotation.
      const sign = delta[3] < 0 ? -1 : 1;
      const length = Math.hypot(delta[0], delta[1], delta[2]);
      if (length > 0) {
        const angle = 2 * Math.atan2(length, Math.abs(delta[3]));
        signal = -sign * delta[1] / length * angle / h / SHIP_STOCK.flight.yawRate;
      }
    }
    const previous = this.previous;
    previous[0] = orientation[0]; previous[1] = orientation[1]; previous[2] = orientation[2]; previous[3] = orientation[3];
    this.hasPrevious = true;

    const target = Math.max(-1, Math.min(1, signal)) * AMPLITUDE;
    // Exponential settling cannot overshoot, including after a long render frame.
    const change = (target - this.bank) * -Math.expm1(-SETTLE * h);
    this.bank += Math.max(-MAX_SLEW * h, Math.min(MAX_SLEW * h, change));
    const roll = this.scratch;
    roll[0] = 0; roll[1] = 0; roll[2] = Math.sin(this.bank / 2); roll[3] = Math.cos(this.bank / 2);
    return multiply(orientation, roll, this.output);
  }
}
