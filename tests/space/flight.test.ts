import { describe, expect, test } from "bun:test";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import {
  add, axisAngle, collisionShields, conjugate, contact, distance, dot, EMPTY_WORLD, flightStats, forwardOf, HANDLING, IDLE_INPUT, keelOffsets,
  multiply, normalize, restingState, scale, speedOf, steerToward, stepFlight, upOf, type Collider, type FlightInput, type FlightState, type FlightStats,
  type FlightWorld, type Quat, type Vec3,
} from "../../src/shared/flight";
import { bankOf, WORLD_UP } from "./attitude";

const STATS = flightStats(CONTENT.ships[STARTER_HULL]!, []);
/** Flight-path tests leave the persistent throttle unchanged. */
const input = (over: Partial<FlightInput> = {}): FlightInput => ({ ...IDLE_INPUT, ...over });
/** Steps `seconds` at the server's 10 Hz. */
function fly(state: FlightState, over: Partial<FlightInput>, seconds: number, stats: FlightStats = STATS, world?: FlightWorld): FlightState {
  for (let t = 0; t < seconds - 1e-9; t += 0.1) state = stepFlight(state, input(over), stats, 0.1, world).state;
  return state;
}
const degrees = (radians: number) => radians * 180 / Math.PI;
/** Angle between two directions, degrees. */
const apart = (a: readonly number[], b: readonly number[]) => degrees(Math.acos(Math.max(-1, Math.min(1, dot(normalize(a), normalize(b))))));
/** Angle between the velocity and the nose, degrees. */
const slip = (s: FlightState) => apart(s.velocity, forwardOf(s.orientation));
/** Flying at `speed` along +z, off the orbital brake. */
const cruising = (speed = STATS.maxSpeed): FlightState => ({ ...restingState([0, 0, 0], [0, 0, 0, 1]), throttle: 1, velocity: [0, 0, speed] });
const worldOf = (...colliders: Collider[]): FlightWorld => ({ colliders: (_c, _r, visit) => colliders.forEach(visit) });
/** The turn from attitude `a` to `b`: its angle (rad) and world axis. */
function turnBetween(a: Quat, b: Quat): { angle: number; axis: Vec3 } {
  const r = multiply(b, conjugate(a)), sign = r[3] < 0 ? -1 : 1;
  return { angle: 2 * Math.acos(Math.min(1, Math.abs(r[3]))), axis: normalize([r[0] * sign, r[1] * sign, r[2] * sign]) };
}
/** The most a keyboard-only 0.1 s step can turn the ship. */
const STEP_MOST = Math.hypot(STATS.pitchRate, STATS.yawRate, STATS.rollRate) * 0.1 + 1e-9;

describe("responsive control", () => {
  test("pull raises the nose, roll right lowers the right wing, and yaw swings the nose right without rolling", () => {
    // Each key held `t` seconds turns about (t − rampSeconds/2) at its rate.
    const held = (t: number) => t - HANDLING.rampSeconds / 2;
    expect(forwardOf(fly(cruising(), { pitch: 1 }, 0.6).orientation)[1]).toBeGreaterThan(Math.sin(STATS.pitchRate * held(0.6)) * 0.9);
    const rolled = fly(cruising(), { roll: 1 }, 0.6);
    expect(bankOf(rolled.orientation, WORLD_UP)!).toBeGreaterThan(STATS.rollRate * held(0.6) * 0.9);
    const right = fly(cruising(), { yaw: 1 }, 1.2);
    expect(forwardOf(right.orientation)[0]).toBeLessThan(-Math.sin(STATS.yawRate * held(1.2)) * 0.9);
    expect(bankOf(right.orientation, WORLD_UP)!).toBeCloseTo(0, 9);
    // A turn keeps the nose level, and the ship goes where it points.
    expect(Math.abs(forwardOf(right.orientation)[1])).toBeLessThan(0.02);
    expect(slip(right)).toBeLessThan(1e-4);
  });
  test("let go of roll and the roll is held: nothing rolls the ship back, however long it flies", () => {
    const banked = fly(cruising(), { roll: 1 }, 0.35);
    const settled = fly(banked, {}, 1);
    const held = bankOf(settled.orientation, WORLD_UP)!;
    // The roll rate eases out within HANDLING.response, so the wings turn a few degrees past the let-go.
    expect(held).toBeGreaterThan(bankOf(banked.orientation, WORLD_UP)!);
    expect(held - bankOf(banked.orientation, WORLD_UP)!).toBeLessThan(STATS.rollRate * HANDLING.response * 1.2);
    expect(bankOf(fly(settled, {}, 5).orientation, WORLD_UP)!).toBeCloseTo(held, 6);
    // Left ways: a tap of the other way rolls back only as far as it is held.
    const tapped = fly(fly(settled, { roll: -1 }, 0.1), {}, 3);
    expect(bankOf(tapped.orientation, WORLD_UP)!).toBeLessThan(held - 0.05);
    expect(bankOf(tapped.orientation, WORLD_UP)!).toBeGreaterThan(held - 0.2);
  });
  test("yaw keeps the deliberately rolled ship's own up through the turn and release", () => {
    // Rolled about 50°, so the turn's swing shows on both world axes.
    const settled = fly(fly(cruising(), { roll: 1 }, 0.35), {}, 0.5);
    const before = settled.orientation;
    expect(bankOf(before, WORLD_UP)!).toBeGreaterThan(0.7);
    const turning = fly(settled, { yaw: 1 }, 1);
    // The nose swings in the rolled ship's own plane without any extra roll.
    expect(distance(upOf(turning.orientation), upOf(before))).toBeLessThan(1e-3);
    expect(Math.abs(dot(forwardOf(turning.orientation), upOf(before)))).toBeLessThan(1e-3);
    expect(dot(forwardOf(turning.orientation), [-1, 0, 0])).toBeGreaterThan(0.2);
    expect(dot(forwardOf(turning.orientation), [0, -1, 0])).toBeGreaterThan(0.2);
    const out = fly(turning, {}, 3);
    expect(distance(upOf(out.orientation), upOf(before))).toBeLessThan(0.01);
  });
  test("autopilot steering reaches a world-space aim from a deliberately rolled attitude", () => {
    let state = restingState([0, 0, 0], axisAngle([0, 0, 1], 1.1));
    const aim = normalize([-1, 1, 1]);
    for (let frame = 0; frame < 100; frame++)
      state = stepFlight(state, input(steerToward(state, aim)), STATS, 0.1).state;
    expect(dot(forwardOf(state.orientation), aim)).toBeGreaterThan(0.99999);
  });
  test("a rolled pull holds its bank, so bank-and-pull turns the ship; a loop stays a loop, upside down at its top", () => {
    const banked = fly(cruising(), { roll: 1 }, 0.6);
    const bank = bankOf(banked.orientation, WORLD_UP)!;
    expect(bank).toBeGreaterThan(1);
    const pulled = fly(banked, { pitch: 1 }, 0.5);
    expect(bankOf(pulled.orientation, WORLD_UP)!).toBeGreaterThan(bank * 0.8);
    // Banked past 60° to the right and pulling: the nose has swung right, not up.
    expect(-forwardOf(pulled.orientation)[0]).toBeGreaterThan(Math.abs(forwardOf(pulled.orientation)[1]));
    // Pulled over the top: inverted, and left inverted (no assist rolls the ship back upright).
    const over = fly(cruising(), { pitch: 1 }, Math.PI / STATS.pitchRate + HANDLING.rampSeconds / 2);
    expect(dot(upOf(over.orientation), WORLD_UP)).toBeLessThan(-0.9);
    expect(dot(upOf(fly(over, {}, 3).orientation), WORLD_UP)).toBeLessThan(-0.9);
  });
  test("the attitude is continuous under any keys: a minute of random combinations never turns a step past full rate", () => {
    let seed = 12345;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const axis = () => [-1, 0, 1][Math.floor(random() * 3)]!;
    let s = cruising(), over: Partial<FlightInput> = {};
    for (let t = 0; t < 60; t += 0.1) {
      if (random() < 0.3) over = { pitch: axis(), yaw: axis(), roll: axis() };
      const next = fly(s, over, 0.1);
      expect(turnBetween(s.orientation, next.orientation).angle).toBeLessThanOrEqual(STEP_MOST);
      expect(Number.isFinite(next.orientation[3])).toBe(true);
      s = next;
    }
  });
});

describe("persistent throttle and brake", () => {
  test("rest has zero throttle and idle never launches", () => {
    const rest = restingState([0, 0, 0], [0, 0, 0, 1]);
    expect(rest.throttle).toBe(0);
    const idle = fly(rest, {}, 5);
    expect(idle.position).toEqual(rest.position);
    expect(speedOf(idle)).toBe(0);
  });
  test("release retains partial throttle and reaches its speed target at full acceleration", () => {
    const partial = { ...restingState([0, 0, 0], [0, 0, 0, 1]), throttle: 0.5 };
    const moving = fly(partial, {}, 0.1);
    expect(speedOf(moving)).toBeCloseTo(Math.min(STATS.accel * 0.1, STATS.maxSpeed / 2), 6);
    const settled = fly(partial, {}, STATS.maxSpeed / STATS.accel + 2);
    expect(settled.throttle).toBe(0.5);
    expect(speedOf(settled)).toBeCloseTo(STATS.maxSpeed / 2, 6);
    expect(speedOf(fly(settled, {}, 3))).toBeCloseTo(STATS.maxSpeed / 2, 6);
  });
  test("lowering the speed request brakes immediately and release preserves the selected cruising speed", () => {
    const slowing = fly(cruising(), { throttleDown: true }, 0.4);
    expect(speedOf(slowing)).toBeCloseTo(STATS.maxSpeed - STATS.brake * 0.4, 7);
    expect(slowing.throttle * STATS.maxSpeed).toBeCloseTo(speedOf(slowing), 7);
    expect(speedOf(fly(slowing, {}, 2))).toBeCloseTo(speedOf(slowing), 7);
    const stopped = fly(slowing, { throttleDown: true }, 2);
    expect(speedOf(stopped)).toBe(0);
    expect(stopped.throttle).toBe(0);
  });
  test("release at zero clears braking without launching; up launches again", () => {
    const stopped = fly({ ...cruising(), throttle: 0 }, { throttleDown: true }, 1);
    const released = fly(stopped, {}, 0.1);
    expect(released.throttle).toBe(0);
    expect(speedOf(released)).toBe(0);
    expect(speedOf(fly(released, { throttleUp: true }, 0.1))).toBeGreaterThan(0);
  });
});

describe("collisions with static geometry", () => {
  test("a rock met nose first stops the nose at its surface and bounces the ship off, above normal speed too", () => {
    const rock: Collider = { kind: "SPHERE", center: [0, 0, 60], radius: 3 };
    let s = cruising(STATS.maxSpeed * 2);
    let closest = Infinity;
    for (let t = 0; t < 1; t += 0.1) {
      s = stepFlight(s, input(), STATS, 0.1, worldOf(rock)).state;
      for (const o of keelOffsets(STATS)) closest = Math.min(closest, distance([s.position[0], s.position[1], s.position[2] + o], rock.center));
    }
    // The nose sphere, a keel ahead of the origin, never sinks in.
    expect(closest).toBeGreaterThan(STATS.radius + 3 - 0.01);
    expect(s.position[2] + STATS.keel).toBeLessThan(60 - 3);
  });
  test("head-on bounce briefly releases grip, then engines pull again", () => {
    const wall: Collider = { kind: "BOX", center: [0, 0, 40], orientation: [0, 0, 0, 1], half: [50, 50, 0.5] };
    const start = { ...cruising(), position: [0, 0, 40 - 0.5 - STATS.radius - STATS.keel - 0.01] as Vec3 };
    const hit = stepFlight(start, input(), STATS, HANDLING.substep, worldOf(wall));
    expect(hit.impact).toBeCloseTo(STATS.maxSpeed, 6);
    expect(hit.state.stun).toBeGreaterThan(0);
    expect(hit.state.stun).toBeLessThanOrEqual(0.18);
    expect(hit.state.velocity[2]).toBeCloseTo(-STATS.maxSpeed * HANDLING.restitution, 6);
    const recovered = fly(hit.state, {}, 0.4, STATS, worldOf(wall));
    expect(recovered.stun).toBe(0);
    expect(recovered.velocity[2]).toBeGreaterThan(hit.state.velocity[2]);
  });
  test("glancing contact keeps tangent and reflects only inward speed; fast rebound is capped", () => {
    const wall: Collider = { kind: "BOX", center: [0, 0, 40], orientation: [0, 0, 0, 1], half: [10000, 10000, 0.5] };
    const hit = (velocity: Vec3) => stepFlight({
      ...cruising(), position: [0, 0, 40 - 0.5 - STATS.radius - STATS.keel - 0.01],
      velocity, stun: 0.18,
    }, input(), { ...STATS, accel: 0, driftGrip: 0 }, HANDLING.substep, worldOf(wall));
    const head = hit([0, 0, 60]), glance = hit([60, 0, 20]);
    expect(head.state.velocity[2]).toBeCloseTo(-60 * HANDLING.restitution, 6);
    expect(glance.state.velocity[0]).toBeCloseTo(60 * HANDLING.friction, 6);
    expect(glance.state.velocity[2]).toBeCloseTo(-20 * HANDLING.restitution, 6);
    expect(glance.impact).toBeLessThan(head.impact);
    const fast = hit([0, 0, STATS.maxSpeed * 10]);
    expect(speedOf(fast.state)).toBeCloseTo(STATS.maxSpeed, 6);
    expect(fast.state.velocity[2]).toBeLessThan(0);
  });
  test("collision shield bite is a share of full Shields by the square of inward speed over the ship's own top speed, nonfatal, never reviving", () => {
    const share = HANDLING.shieldBite, max = 1000, defense = { shields: max };
    for (const top of [150, 180]) {
      defense.shields = max;
      collisionShields(defense, max, top, top);
      expect(defense.shields).toBeCloseTo(max * (1 - share), 6);
      defense.shields = max;
      collisionShields(defense, max, top, top / 2);
      expect(defense.shields).toBeCloseTo(max * (1 - share / 4), 6);
    }
    defense.shields = max / 2;
    collisionShields(defense, max, 150, 150);
    expect(defense.shields).toBe(1);
    collisionShields(defense, max, 150, 300);
    expect(defense.shields).toBe(1);
    defense.shields = 0.4;
    collisionShields(defense, max, 150, 150);
    expect(defense.shields).toBe(0.4);
    defense.shields = 1;
    collisionShields(defense, max, 150, -100);
    expect(defense.shields).toBe(1);
    defense.shields = 0;
    collisionShields(defense, max, 150, 150);
    expect(defense.shields).toBe(0);
  });
  test("a rock passed side-on just beyond the hull's thickness is untouched", () => {
    const beside: Collider = { kind: "SPHERE", center: [STATS.radius + 3 + 0.5, 0, 60], radius: 3 };
    const open = fly(cruising(), {}, 1.2, STATS, EMPTY_WORLD);
    const passed = fly(cruising(), {}, 1.2, STATS, worldOf(beside));
    expect(passed.position).toEqual(open.position);
    expect(passed.velocity).toEqual(open.velocity);
  });
});

describe("orbital-shell sliding", () => {
  const shell: Collider = { kind: "SPHERE", center: [0, 0, 0], radius: 10, response: "SLIDE" };
  const world = worldOf(shell);
  const stats = { ...STATS, radius: 1, keel: 0, accel: 0, driftGrip: 0, maxSpeed: 6000 };
  const state = (position: Vec3, velocity: Vec3): FlightState => ({
    ...restingState(position, [0, 0, 0, 1]), throttle: 1, velocity, drift: [...velocity],
  });
  const clear = (s: FlightState, hull: FlightStats = stats, solid: Collider = shell) => {
    for (const offset of keelOffsets(hull)) {
      const center = add(s.position, scale(forwardOf(s.orientation), offset));
      expect(contact(center, hull.radius, solid)?.depth ?? 0).toBeLessThan(1e-5);
    }
  };

  test("a swept glancing crossing deflects at first contact and spends the rest of the substep on the tangent", () => {
    // Both endpoints of the unconstrained movement are outside; penetration-only collision misses this crossing.
    const hit = stepFlight(state([-20, 5, 0], [6000, 0, 0]), input(), stats, HANDLING.substep, world);
    const x = -Math.sqrt(11 ** 2 - 5 ** 2), normal: Vec3 = [x / 11, 5 / 11, 0];
    const inward = 6000 * normal[0], velocity: Vec3 = [6000 - normal[0] * inward, -normal[1] * inward, 0];
    const remaining = HANDLING.substep - (x + 20) / 6000;
    expect(distance(hit.state.velocity, velocity)).toBeLessThan(1e-8);
    expect(distance(hit.state.position, add([x, 5, 0], scale(velocity, remaining)))).toBeLessThan(2e-6);
    expect(hit.impact).toBeCloseTo(-inward, 6);
    expect(hit.state.stun).toBe(0);
    clear(hit.state);
  });

  test("a swept head-on crossing cannot tunnel and removes only the unavailable inward motion", () => {
    const hit = stepFlight(state([-20, 0, 0], [6000, 0, 0]), input(), stats, HANDLING.substep, world);
    expect(hit.state.position[0]).toBeCloseTo(-11, 5);
    expect(speedOf(hit.state)).toBe(0);
    expect(hit.impact).toBe(6000);
    expect(hit.state.stun).toBe(0);
    clear(hit.state);
  });

  test("penetrating starts recover before motion without deleting tangent or outward velocity", () => {
    for (const inward of [-60, 0, 60]) {
      const hit = stepFlight(state([-10, 0, 0], [inward, 20, 0]), input(), stats, HANDLING.substep, world);
      expect(hit.state.velocity).toEqual([Math.min(0, inward), 20, 0]);
      expect(hit.state.position[1]).toBeCloseTo(20 * HANDLING.substep, 9);
      expect(hit.impact).toBe(Math.max(0, inward));
      clear(hit.state);
    }
    const center = stepFlight(state([0, 0, 0], [20, 0, 0]), input(), stats, HANDLING.substep, world);
    expect(center.state.velocity).toEqual([20, 0, 0]);
    clear(center.state);
  });

  test("client substeps and server ticks agree while glancing, steering and braking at a shell", () => {
    const body: Collider = { kind: "SPHERE", center: [0, 0, 0], radius: 1000, response: "SLIDE" };
    const world = worldOf(body);
    let server = state([0, 0, -1000 - STATS.radius - STATS.keel - 0.1], [60, 0, 60]), client = server;
    let serverImpact = 0, clientImpact = 0;
    for (let i = 0; i < 10; i++) {
      const controls = input({ yaw: 0.5, pitch: i < 5 ? 0.2 : 0, throttleDown: i >= 5 });
      const tick = stepFlight(server, controls, STATS, 0.1, world);
      server = tick.state; serverImpact = Math.max(serverImpact, tick.impact);
      for (let j = 0; j < 12; j++) {
        const frame = stepFlight(client, controls, STATS, HANDLING.substep, world);
        client = frame.state; clientImpact = Math.max(clientImpact, frame.impact);
        clear(client, STATS, body);
      }
    }
    expect(serverImpact).toBeGreaterThan(0);
    expect(clientImpact).toBeCloseTo(serverImpact, 6);
    expect(distance(server.position, client.position)).toBeLessThan(1e-6);
    expect(distance(server.velocity, client.velocity)).toBeLessThan(1e-6);
    expect(client.orientation).toEqual(server.orientation);
    expect(client.throttle).toBeCloseTo(server.throttle, 9);
    expect(client.stun).toBe(0);
  });
});

describe("client and server agree", () => {
  test("changing inputs, throttle release and a knock: ten server steps equal 1/120 s client steps", () => {
    const world: FlightWorld = { colliders: (_c, _r, visit) => visit({ kind: "SPHERE", center: [-5, 0, 80], radius: 15 }) };
    // Raise, release, then lower the persistent throttle.
    const inputs = Array.from({ length: 10 }, (_, i) => input({
      pitch: Math.sin(i) * 0.7, yaw: 0.6, roll: i % 3 === 0 ? 0 : -0.4,
      throttleUp: i < 3, throttleDown: i >= 7,
    }));
    let server = cruising(), client = cruising(), serverImpact = 0, clientImpact = 0;
    for (const over of inputs) {
      const step = stepFlight(server, over, STATS, 0.1, world);
      server = step.state;
      serverImpact = Math.max(serverImpact, step.impact);
      for (let i = 0; i < 12; i++) {
        const sub = stepFlight(client, over, STATS, HANDLING.substep, world);
        client = sub.state;
        clientImpact = Math.max(clientImpact, sub.impact);
      }
    }
    expect(serverImpact).toBeGreaterThan(0);
    expect(clientImpact).toBeCloseTo(serverImpact, 6);
    expect(distance(server.position, client.position)).toBeLessThan(1e-6);
    expect(distance(server.velocity, client.velocity)).toBeLessThan(1e-6);
    expect(distance(server.orientation, client.orientation)).toBeLessThan(1e-9);
    expect(client.stun).toBeCloseTo(server.stun, 9);
  });
});
