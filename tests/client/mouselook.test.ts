import { describe, expect, test } from "bun:test";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import {
  conjugate, EMPTY_WORLD, flightStats, forwardOf, IDLE_INPUT, multiply, restingState, stepFlight,
  type FlightState, type Quat,
} from "../../src/shared/flight";
import { HelmCamera } from "../../src/client/space/helm-camera";
import { mouselookKeys, MouselookSteer, type HelmKeys } from "../../src/client/space/mouselook";
import { defaultBindings, held, setBindings } from "../../src/client/input/bindings";

const STATS = flightStats(CONTENT.ships[STARTER_HULL]!, []);
const FPS = [60, 120, 144] as const;
const MICE = [125, 500, 1000] as const;
const DEGREE = Math.PI / 180;
/** What the nose may pass the camera's line by: the hull brakes over a few hundredths of a second, and a stopped mouse is only known a frame late. */
const OVERSHOOT = 0.5 * DEGREE;

/** A seeded generator, so a jittery run is the same run. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (a: readonly number[], b: readonly number[]) => {
  const q = multiply(conjugate(a), b);
  return 2 * Math.atan2(Math.hypot(q[0]!, q[1]!, q[2]!), Math.abs(q[3]!));
};
const angle = (a: readonly number[], b: readonly number[]) => Math.acos(Math.max(-1, Math.min(1, a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!)));

interface Frame {
  t: number; dt: number; pitch: number; yaw: number; roll: number;
  spin: number[]; camera: Quat; twist: number; gap: number; turned: number;
}
type Sweep = (t: number) => readonly [yaw: number, pitch: number];

/**
 * The helm as the scene runs it in Mouselook: mouse events at `mouse` Hz turn the camera as they arrive, frames of `fps` ±30%
 * jitter read the steering, the ship flies the commands through the flight model, the camera rolls with the ship's own roll.
 */
class Helm {
  state: FlightState = restingState([0, 20_000_000, 0], [0, 0, 0, 1]);
  readonly camera = new HelmCamera(1.2);
  readonly steer = new MouselookSteer();
  readonly frames: Frame[] = [];
  private readonly rng: () => number;
  private t = 0;
  private nextEvent: number;
  constructor(readonly fps: number, readonly mouse: number, seed = 1, readonly jitter = 0.3) {
    this.rng = random(seed);
    this.nextEvent = 1 / mouse;
    this.camera.step(this.state.orientation, 0);
    this.camera.enter();
  }
  /** One frame, the mouse sweeping by `sweep` (rad/s, right and up positive) throughout it, A and D as `roll`. */
  frame(sweep: Sweep, roll = 0) {
    const dt = (1 / this.fps) * (1 + (this.rng() * 2 - 1) * this.jitter), end = this.t + dt, period = 1 / this.mouse;
    const before = [...this.camera.aim] as Quat;
    for (; this.nextEvent <= end; this.nextEvent += period) {
      const [yawRate, pitchRate] = sweep(this.nextEvent), yaw = yawRate * period, pitch = pitchRate * period;
      this.camera.mouseTurn(yaw, pitch);
      this.steer.turned(this.nextEvent, yaw, pitch);
    }
    const turned = between(before, this.camera.aim);
    const steered = { pitch: 0, yaw: 0, roll: 0 };
    this.steer.command(this.state.orientation, this.camera.aim, this.state.spin, STATS, dt, end, roll, steered);
    this.state = stepFlight(this.state, { ...IDLE_INPUT, pitch: steered.pitch, yaw: steered.yaw, roll: steered.roll }, STATS, dt, EMPTY_WORLD).state;
    this.camera.step(this.state.orientation, 0, dt, this.steer.takeRoll());
    this.t = end;
    this.frames.push({
      t: end, dt, pitch: steered.pitch, yaw: steered.yaw, roll: steered.roll,
      spin: [...this.state.spin], camera: [...this.camera.aim] as Quat,
      twist: this.steer.twist, gap: angle(forwardOf(this.state.orientation), forwardOf(this.camera.aim)), turned,
    });
  }
  run(seconds: number, sweep: Sweep = () => [0, 0], roll = 0) {
    for (const stop = this.t + seconds; this.t < stop;) this.frame(sweep, roll);
  }
  get last() {
    return this.frames.at(-1)!;
  }
}

const everywhere = (check: (fps: number, mouse: number, seed: number) => void) => {
  for (const fps of FPS) for (const mouse of MICE) check(fps, mouse, fps * 1000 + mouse);
};

describe("the ship follows a steady sweep of the mouse", () => {
  test("its commands never reverse while the camera sweeps at a steady rate", () => {
    everywhere((fps, mouse, seed) => {
      for (const [yawRate, pitchRate] of [[0.9, 0], [-1.2, 0.3], [0.5, -0.5], [0, 0.8]] as const) {
        const helm = new Helm(fps, mouse, seed);
        helm.run(0.3);
        helm.run(1.2, () => [yawRate, pitchRate]);
        const steady = helm.frames.filter(frame => frame.t > 0.3 + 0.45 && frame.t < 1.5);
        for (const [axis, rate] of [["yaw", yawRate], ["pitch", pitchRate]] as const) {
          if (rate === 0) continue;
          for (const frame of steady) {
            // The command stays on the sweep's side, and within what the hull turns (the keys' full rate).
            expect(Math.sign(frame[axis])).toBe(Math.sign(rate));
          }
        }
        // And the nose keeps up: behind the camera by what it needs to stop in (its braking distance), no more, however long the sweep goes on.
        for (const frame of steady) expect(frame.gap).toBeLessThan(7 * DEGREE);
      }
    });
  });
});

describe("the ship never turns faster than the keys", () => {
  test("each axis stays within [−1, 1] and the hull's rate, even through a flick", () => {
    everywhere((fps, mouse, seed) => {
      const helm = new Helm(fps, mouse, seed);
      // A hard flick right and up, a snap back, a long sweep behind.
      const flick: Sweep = t => t < 0.1 ? [14, 6] : t < 0.25 ? [-9, -3] : t < 0.7 ? [0, 0] : t < 1.4 ? [5, -2] : [0, 0];
      helm.run(2.5, flick);
      for (const frame of helm.frames) {
        expect(Math.abs(frame.pitch)).toBeLessThanOrEqual(1);
        expect(Math.abs(frame.yaw)).toBeLessThanOrEqual(1);
        expect(Math.abs(frame.spin[0]!)).toBeLessThanOrEqual(STATS.pitchRate + 1e-9);
        expect(Math.abs(frame.spin[1]!)).toBeLessThanOrEqual(STATS.yawRate + 1e-9);
      }
    });
  });
});

describe("the ship lands on the camera", () => {
  test("without overshoot or oscillation after the sweep stops", () => {
    everywhere((fps, mouse, seed) => {
      for (const rate of [0.4, 1.2, 2.5]) {
        for (const [yawSign, pitchSign] of [[1, 0], [-1, 0.5], [0, 1]] as const) {
          const helm = new Helm(fps, mouse, seed);
          helm.run(0.3);
          const stopAt = 0.3 + 0.35;
          helm.run(0.35, () => [rate * yawSign, rate * pitchSign]);
          expect(helm.last.t).toBeGreaterThanOrEqual(stopAt - 1e-9);
          helm.run(2);
          const after = helm.frames.filter(frame => frame.t > stopAt + 0.02);
          // The nose approaches the camera's line and stays there: its gap never grows again once it has begun to close.
          let least = Infinity;
          for (const frame of after) {
            expect(frame.gap).toBeLessThan(least + OVERSHOOT);
            least = Math.min(least, frame.gap);
          }
          expect(helm.last.gap).toBeLessThan(0.1 * DEGREE);
          expect(Math.hypot(...helm.last.spin.slice(0, 2))).toBeLessThan(0.01);
        }
      }
    });
  });

  test("a big diagonal flick turns the nose along the straight arc to the camera, without rolling or doubling back", () => {
    everywhere((fps, mouse, seed) => {
      for (const [yaw, pitch] of [[60, 30], [120, 40], [150, 60], [40, -40]] as const) {
        const helm = new Helm(fps, mouse, seed), flick = 0.08;
        const start = forwardOf(helm.state.orientation), noses: number[][] = [];
        let rolled = 0, least = 0, most = 0;
        while (helm.last === undefined || helm.last.t < 2.5) {
          helm.frame(t => t < flick ? [yaw * DEGREE / flick, pitch * DEGREE / flick] : [0, 0]);
          noses.push(forwardOf(helm.state.orientation));
          rolled += helm.last.spin[2]! * helm.last.dt;
          least = Math.min(least, rolled); most = Math.max(most, rolled);
        }
        const end = forwardOf(helm.camera.aim);
        const normal = [start[1]! * end[2]! - start[2]! * end[1]!, start[2]! * end[0]! - start[0]! * end[2]!, start[0]! * end[1]! - start[1]! * end[0]!];
        const size = Math.hypot(...normal);
        // The nose never leaves the plane of the arc from where it started to where the camera looks.
        for (const nose of noses) expect(Math.abs(nose[0]! * normal[0]! + nose[1]! * normal[1]! + nose[2]! * normal[2]!) / size).toBeLessThan(Math.sin(1 * DEGREE));
        // A flick asks no roll: the wings stay as they were, not rolled one way and back.
        expect(most - least).toBeLessThan(2 * DEGREE);
        // And each axis turns one way only.
        for (const axis of ["pitch", "yaw"] as const) {
          const signs = helm.frames.filter(frame => Math.abs(frame[axis]) > 0.05).map(frame => Math.sign(frame[axis]));
          expect(new Set(signs).size).toBeLessThanOrEqual(1);
        }
        expect(helm.last.gap).toBeLessThan(0.1 * DEGREE);
      }
    });
  });
});

describe("the camera belongs to the mouse", () => {
  test("it turns exactly as far as the mouse does each frame, whatever the ship is doing", () => {
    everywhere((fps, mouse, seed) => {
      const helm = new Helm(fps, mouse, seed);
      helm.run(2, t => [Math.sin(t * 5) * 3, Math.cos(t * 3) * 1.5]);
      for (const frame of helm.frames) {
        // The turn is the mouse's turn: no snap from the ship catching up, none from a frame's jitter.
        expect(frame.turned).toBeLessThanOrEqual(Math.hypot(3, 1.5) * (frame.dt + 1 / mouse) + 1e-9);
      }
      const jumps = helm.frames.map((frame, i) => i ? between(frame.camera, helm.frames[i - 1]!.camera) : 0);
      for (let i = 1; i < jumps.length; i++) expect(jumps[i]!).toBeCloseTo(helm.frames[i]!.turned, 6);
    });
  });

  test("it takes over where the view stood and gives it back to free look without a snap", () => {
    const camera = new HelmCamera(1.2);
    const ship: Quat = [0, 0, 0, 1];
    camera.look(0.5, 0.2);
    const before = [...camera.step(ship, 0, 1 / 60)] as Quat;
    camera.enter();
    expect(between(camera.aim, before)).toBeLessThan(1e-12);
    camera.mouseTurn(-0.6, 0.1);
    const turned = [...camera.step(ship, 0, 1 / 60, 0.2)] as Quat;
    camera.leave(ship);
    const handed = [...camera.step(ship, 0, 1 / 60)] as Quat;
    // The first frame of free look is within a hair of the last of Mouselook, and then eases back behind the ship.
    expect(between(handed, turned)).toBeLessThan(0.02);
    let last = handed, worst = 0;
    for (let i = 0; i < 600; i++) {
      const next = [...camera.step(ship, 1 - Math.exp(-4 / 60), 1 / 60)] as Quat;
      worst = Math.max(worst, between(next, last));
      last = next;
    }
    expect(worst).toBeLessThan(0.1);
    expect(between(last, ship)).toBeLessThan(1e-3);
  });

  test("a long random sweep (yaw, pitch and diagonals) keeps the ship's up on the camera's, and the roll command never oscillates", () => {
    for (const fps of FPS) for (const mouse of [125, 1000]) {
      const rng = random(fps + mouse);
      const helm = new Helm(fps, mouse, fps * 7 + mouse);
      // Sixty seconds of random segments, each a steady yaw, pitch or diagonal sweep, now and then a pause; A and D in two bursts.
      const segments: { until: number; yaw: number; pitch: number }[] = [];
      for (let t = 0; t < 60; t += 0.3 + rng() * 1.2) segments.push({ until: t + 0.3, yaw: (rng() - 0.5) * 5, pitch: rng() < 0.3 ? 0 : (rng() - 0.5) * 4 });
      const sweep: Sweep = t => { const segment = segments.find(s => t < s.until) ?? segments.at(-1)!; return [segment.yaw, segment.pitch]; };
      let worst = 0, reversals = 0, previous = 0, lastFlip = -1, lastFar = 0;
      const rollAt = (t: number) => (t > 20 && t < 20.6 ? 1 : t > 41 && t < 41.5 ? -1 : 0);
      while (helm.last === undefined || helm.last.t < 60) {
        const now = helm.last?.t ?? 0;
        helm.frame(sweep, rollAt(now));
        const frame = helm.last;
        expect(Math.abs(frame.roll)).toBeLessThanOrEqual(1);
        // Away from the key's roll and the moment after, the twist is small.
        const quiet = !(frame.t > 20 && frame.t < 22.5) && !(frame.t > 41 && frame.t < 43.5);
        // While the nose is catching up with a violent sweep (a gap of many degrees) the hull's turn is still making twist; a quarter second after it is within five degrees it is held.
        if (frame.gap >= 5 * DEGREE) lastFar = frame.t;
        if (quiet && frame.t > 1 && frame.t - lastFar > 0.3) worst = Math.max(worst, Math.abs(frame.twist));
        if (quiet && frame.gap < 10 * DEGREE && Math.abs(frame.roll) > 0.05 && Math.abs(previous) > 0.05 && Math.sign(frame.roll) !== Math.sign(previous)) {
          // A flip that follows another within a tenth of a second is chatter, a limit cycle, not a pass over the line.
          if (frame.t - lastFlip < 0.1) reversals++;
          lastFlip = frame.t;
        }
        previous = frame.roll;
      }
      expect(worst).toBeLessThan(1 * DEGREE);
      // And left alone it settles on the camera's up.
      helm.run(3);
      expect(Math.abs(helm.last.twist)).toBeLessThan(0.1 * DEGREE);
      // The hold does not hunt.
      expect(reversals).toBeLessThan(5);
      // Left alone after the last sweep its command has settled and stays settled.
      const settled = helm.frames.slice(-60);
      for (const frame of settled) expect(Math.abs(frame.roll)).toBeLessThan(0.01);
    }
  });
});

/** What a set of held physical keys asks of the helm in Mouselook, through the live bindings (by action). */
function flown(...codes: string[]) {
  const keys = new Set(codes);
  const now = (action: Parameters<typeof held>[1]) => held(keys, action) ? 1 : 0;
  const read: HelmKeys = {
    pitchUp: now("flightPitchUp"), pitchDown: now("flightPitchDown"), yawLeft: now("flightYawLeft"), yawRight: now("flightYawRight"),
    rollLeft: now("flightRollLeft"), rollRight: now("flightRollRight"), throttleUp: now("flightThrottleUp"), throttleDown: now("flightThrottleDown"),
  };
  return mouselookKeys(read);
}

describe("the flight keys in Mouselook are remapped by action", () => {
  test("with the default bindings D and A roll, W accelerates and S brakes, and Q, E, Shift and Space are as ever", () => {
    setBindings(defaultBindings());
    expect(flown("KeyD")).toEqual({ roll: 1, throttleUp: false, throttleDown: false });
    expect(flown("KeyA")).toEqual({ roll: -1, throttleUp: false, throttleDown: false });
    expect(flown("KeyW")).toEqual({ roll: 0, throttleUp: true, throttleDown: false });
    expect(flown("KeyS")).toEqual({ roll: 0, throttleUp: false, throttleDown: true });
    expect(flown("KeyE")).toEqual({ roll: 1, throttleUp: false, throttleDown: false });
    expect(flown("KeyQ")).toEqual({ roll: -1, throttleUp: false, throttleDown: false });
    expect(flown("ShiftLeft")).toEqual({ roll: 0, throttleUp: true, throttleDown: false });
    expect(flown("Space")).toEqual({ roll: 0, throttleUp: false, throttleDown: true });
    // Either roll source rolls, and both together are still within [−1, 1]; opposite ones cancel.
    expect(flown("KeyD", "KeyE").roll).toBe(1);
    expect(flown("KeyD", "KeyQ").roll).toBe(0);
    expect(flown("KeyW", "KeyD")).toEqual({ roll: 1, throttleUp: true, throttleDown: false });
    expect(flown()).toEqual({ roll: 0, throttleUp: false, throttleDown: false });
  });
});
