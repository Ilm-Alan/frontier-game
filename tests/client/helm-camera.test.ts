import { describe, expect, test } from "bun:test";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import {
  conjugate, EMPTY_WORLD, flightStats, IDLE_INPUT, multiply, restingState, speedOf, stepFlight,
  type FlightState, type Quat,
} from "../../src/shared/flight";
import { CAMERA } from "../../src/shared/rules";
import { HelmCamera, type Turn } from "../../src/client/space/helm-camera";
import type { ShipCameraAdjust } from "../../src/client/input/settings";

const STATS = flightStats(CONTENT.ships[STARTER_HULL]!, []);
const NONE: Turn = { pitch: 0, yaw: 0, roll: 0 };
const MODES: readonly ShipCameraAdjust[] = ["ALWAYS", "MOVING_OR_TURNING", "TURNING"];

/** The angle between two orientations, radians (roll included). */
function between(a: readonly number[], b: readonly number[]) {
  const q = multiply(conjugate(a), b);
  return 2 * Math.atan2(Math.hypot(q[0]!, q[1]!, q[2]!), Math.abs(q[3]!));
}

interface Frame { ship: Quat; chase: Quat; look: number }

/** The helm as the scene runs a frame: the ship flies the keys, the camera eases and follows it. */
class Helm {
  state: FlightState = restingState([0, 20_000_000, 0], [0, 0, 0, 1]);
  readonly camera = new HelmCamera(1.2);
  readonly frames: Frame[] = [];
  holding = false;
  constructor(readonly fps: number, public adjust: ShipCameraAdjust = "ALWAYS") {}
  frame(keys: Turn = NONE, throttleUp = false) {
    const dt = 1 / this.fps;
    this.state = stepFlight(this.state, { ...IDLE_INPUT, ...keys, throttleUp }, STATS, dt, EMPTY_WORLD).state;
    const share = this.camera.ease(dt, this.adjust, speedOf(this.state), keys, this.state.spin, this.holding);
    const chase = [...this.camera.step(this.state.orientation, share)] as Quat;
    this.frames.push({ ship: [...this.state.orientation] as Quat, chase, look: this.camera.lookAngle });
  }
  run(seconds: number, keys: Turn = NONE, throttleUp = false) {
    for (let i = 0, n = Math.round(seconds * this.fps); i < n; i++) this.frame(keys, throttleUp);
  }
  get last() {
    return this.frames.at(-1)!;
  }
}

describe("key flight: the camera is rigid behind the ship", () => {
  test("a released key stops the camera with the ship: no snap, no drift", () => {
    for (const key of [{ ...NONE, yaw: 1 }, { ...NONE, pitch: -1 }, { ...NONE, roll: -1 }]) {
      const helm = new Helm(30);
      helm.run(1, key);
      const held = helm.frames.length;
      helm.run(2);
      const steps = helm.frames.map((frame, i) => i === 0 ? 0 : between(frame.chase, helm.frames[i - 1]!.chase));
      const ships = helm.frames.map((frame, i) => i === 0 ? 0 : between(frame.ship, helm.frames[i - 1]!.ship));
      // The camera moves exactly as far as the ship every frame, so the release cannot pull it anywhere.
      for (let i = 1; i < steps.length; i++) expect(Math.abs(steps[i]! - ships[i]!)).toBeLessThan(1e-9);
      // The turn dies away after the release, never reversing or jumping.
      for (let i = held + 1; i < steps.length; i++) expect(steps[i]!).toBeLessThanOrEqual(steps[i - 1]! + 1e-9);
      expect(steps.at(-1)!).toBeLessThan(1e-6);
      expect(between(helm.last.chase, helm.last.ship)).toBeLessThan(1e-9);
    }
  });
});

describe("free look", () => {
  test("turns the view about the ship and never the ship", () => {
    const helm = new Helm(60);
    helm.holding = true;
    helm.frame();
    const before = [...helm.state.orientation];
    helm.camera.look(0.4, 0.2);
    helm.frame();
    expect(between(helm.last.ship, before as Quat)).toBeLessThan(1e-9);
    expect(between(helm.last.chase, helm.last.ship)).toBeCloseTo(Math.hypot(0.4, 0.2), 1);
    expect(helm.camera.orbit({ yaw: 0, pitch: 0 })).toEqual({ yaw: 0.4, pitch: 0.2 });
    // Dragging left turns the view left, whatever else the keys do: the ship turns on, the view keeps its angle to it.
    helm.run(1, { ...NONE, yaw: 1 });
    expect(between(helm.last.chase, helm.last.ship)).toBeCloseTo(Math.hypot(0.4, 0.2), 1);
    expect(helm.camera.lookAngle).toBeCloseTo(Math.hypot(0.4, 0.2), 9);
  });

  /** Looks 0.9 rad aside with the ship doing `doing`, lets go, and reports the frame times the view started and finished closing. */
  function settle(adjust: ShipCameraAdjust, doing: "still" | "moving" | "turning") {
    const helm = new Helm(60, adjust);
    if (doing === "moving") {
      helm.run(4, NONE, true);
      expect(speedOf(helm.state)).toBeGreaterThan(1);
    }
    helm.holding = true;
    helm.camera.look(0.9, 0);
    helm.frame();
    helm.holding = false;
    const key = doing === "turning" ? { ...NONE, roll: 1 } : NONE;
    const start = helm.frames.length;
    helm.run(CAMERA.follow.graceSeconds + 4, key, doing === "moving");
    const first = helm.frames.findIndex((frame, i) => i >= start && frame.look < 0.9 - 1e-6);
    return { first: first < 0 ? Infinity : (first - start) / 60, end: helm.last.look };
  }

  test("eases back after the release grace, by Adjust ship camera", () => {
    const rows = {
      // [mode, still, moving, turning]: whether it eases back.
      ALWAYS: [true, true, true], MOVING_OR_TURNING: [false, true, true], TURNING: [false, false, true],
    } as const;
    for (const adjust of MODES) {
      ["still", "moving", "turning"].forEach((doing, i) => {
        const outcome = settle(adjust, doing as "still" | "moving" | "turning");
        if (rows[adjust][i]) {
          expect(outcome.end).toBeLessThan(0.05);
          // Not before the grace the mouse release grants.
          expect(outcome.first).toBeGreaterThanOrEqual(CAMERA.follow.graceSeconds - 1 / 30);
        } else expect(outcome.end).toBeCloseTo(0.9, 9);
      });
    }
  });
});
