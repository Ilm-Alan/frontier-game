import { expect, test } from "bun:test";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { add, axisAngle, cloneState, cross, distance, dot, EMPTY_WORLD, flightStats, forwardOf, HANDLING, IDLE_INPUT, keelOffsets, lookRotation, multiply, normalize, restingState, scale, speedOf, stepFlight, sub, upOf, type FlightWorld, type Vec3 } from "../../src/shared/flight";
import { FLIGHT_PATH, flightPathAlong, flightPathPeak, flightPathState, warpRide, warpRoute, type FlightPathRide, type FlightPathRoute, type PathTurn } from "../../src/shared/flight-path";
import { noRideRoll, rideRollOf, stepRideRoll } from "../../src/shared/ride-roll";
import { localPoseUp, SOL, spreadPose, stationById } from "../../src/shared/space";
import { random } from "../../src/shared/random";

const FARADAY = stationById(SOL, "FARADAY")!;
const STOCK = flightStats(CONTENT.ships[STARTER_HULL]!, []);
const rideOf = (route: FlightPathRoute, destinationId = "MARS"): FlightPathRide =>
  ({ kind: "WARP", route, originId: "EARTH", destinationId, startedAt: 1000, arrivesAt: 1000 + route.seconds * 1000 });

test("a short route is triangular, never reverses, and rejects impossible braking, invalid accelerations or turns", () => {
  const peak = Math.sqrt(50 * 100 + 20 * 20 / 2), accelerating = (peak - 20) / 50, seconds = accelerating + peak / 50;
  const route: FlightPathRoute = {
    start: [0, 0, 0], departure: [0, 0, 0, 1], turns: [{ until: seconds, axis: [1, 0, 0], rate: 0 }], end: [0, 0, 100], seconds,
    startSpeed: 20, endSpeed: 0, acceleration: 50, turnRate: 1, alignSeconds: 0,
  };
  expect(flightPathAlong(route, accelerating).speed).toBeCloseTo(peak, 6);
  expect(flightPathPeak(route)).toBeCloseTo(peak, 9);
  let travelled = 0;
  for (let i = 0; i <= 100; i++) {
    const at = flightPathAlong(route, seconds * i / 100);
    expect(at.metres).toBeGreaterThanOrEqual(travelled);
    expect(at.speed).toBeGreaterThanOrEqual(0);
    travelled = at.metres;
  }
  expect(travelled).toBeCloseTo(100, 6);
  // 20 m/s takes 0.4 s to shed at 50 m/s².
  for (const invalid of [{ seconds: 0.3, turns: [{ until: 0.3, axis: [1, 0, 0], rate: 0 }] }, { acceleration: 0 }, { acceleration: -1 }, { acceleration: Infinity },
    { turnRate: 0 }, { turnRate: NaN },
    { turns: [] }, { turns: [{ until: seconds / 2, axis: [1, 0, 0], rate: 0 }] }, { turns: [{ until: seconds, axis: [2, 0, 0], rate: 0 }] },
    { turns: [{ until: seconds, axis: [1, 0, 0], rate: NaN }] },
    { turns: [{ until: seconds / 2, axis: [1, 0, 0], rate: 0 }, { until: seconds / 4, axis: [1, 0, 0], rate: 0 }, { until: seconds, axis: [1, 0, 0], rate: 0 }] }])
    expect(() => flightPathAlong({ ...route, ...invalid } as FlightPathRoute, 0)).toThrow("FLIGHT_PATH_UNAVAILABLE");
});

test("Warp follows its tangent, carries the pilot's attitude, and hands back plain flight without a pose, attitude or velocity jump", () => {
  const arrival = SOL.warpAnchors.get("MARS")!, pose = spreadPose(arrival, random("warp-profile"));
  const from = restingState(add(pose.position, [0, 10000, 0]),
    multiply(pose.orientation, multiply(axisAngle([0, 1, 0], .35), axisAngle([0, 0, 1], .25))));
  from.velocity = [0, 0, STOCK.maxSpeed];
  const route = warpRoute(SOL, from, "MARS", STOCK, "AIMED");
  const ride = rideOf(route);
  expect(route.startSpeed).toBe(STOCK.maxSpeed);
  const departure = flightPathState(ride, ride.startedAt);
  expect(speedOf(departure)).toBeCloseTo(route.startSpeed, 6);
  expect(dot(forwardOf(departure.orientation), forwardOf(from.orientation))).toBeCloseTo(1, 6);
  expect(departure.position).toEqual(from.position);
  const next = flightPathState(ride, ride.startedAt + 1);
  expect(distance(next.position, departure.position)).toBeLessThan(1);
  expect(Math.abs(speedOf(next) - speedOf(departure))).toBeLessThan(route.acceleration * 0.002);
  const end = flightPathState(ride, ride.arrivesAt);
  // On the spread's edge nearest the nose's line, to rounding.
  expect(distance(end.position, arrival.spread.center)).toBeLessThanOrEqual(arrival.spread.radius + 1e-6);
  const finalLeg = normalize(end.velocity);
  // No planned facing: it ends as the ride left it, the departure's attitude turned along the route with its roll carried.
  expect(dot(upOf(end.orientation), finalLeg)).toBeCloseTo(0, 10);
  // The ride hands the ship back in plain flight: full throttle along the arrival's nose at the ship's own top speed.
  expect(route.endSpeed).toBe(STOCK.maxSpeed);
  expect(speedOf(end)).toBeCloseTo(STOCK.maxSpeed, 9);
  expect(end).toMatchObject({ throttle: 1 });
  expect(dot(normalize(end.velocity), forwardOf(end.orientation))).toBeCloseTo(1, 12);
  // Past its end it carries on straight at that speed, for a catch-up window at most.
  const late = flightPathState(ride, ride.arrivesAt + 100), later = flightPathState(ride, ride.arrivesAt + 5000);
  expect(distance(late.position, end.position)).toBeCloseTo(STOCK.maxSpeed * 0.1, 6);
  expect(distance(later.position, end.position)).toBeCloseTo(STOCK.maxSpeed * 0.25, 6);
  expect(later.velocity).toEqual(end.velocity);
  for (let at = ride.startedAt; at < ride.arrivesAt; at += 10) {
    const state = flightPathState(ride, at), next = flightPathState(ride, at + 1);
    expect(dot(forwardOf(state.orientation), normalize(state.velocity))).toBeCloseTo(1, 8);
    const angle = 2 * Math.acos(Math.min(1, Math.abs(dotQuat(state.orientation, next.orientation))));
    expect(angle).toBeLessThan(0.004);
  }
  const before = flightPathState(ride, ride.arrivesAt - 0.001);
  expect(distance(before.position, end.position)).toBeLessThan(1e-3);
  expect(distance(before.velocity, end.velocity)).toBeLessThan(0.1);
  // The nose moves no more in that last microsecond than the ride's last turn swings it (and acos's rounding near 1).
  const swung = 2 * Math.acos(Math.min(1, Math.abs(dotQuat(before.orientation, end.orientation))));
  expect(swung).toBeLessThanOrEqual(Math.abs(route.turns.at(-1)!.rate) * 1e-6 * 1.01 + 1e-7);
  expect(flightPathState(ride, ride.arrivesAt)).toEqual(end);
  const unchanged = cloneState(from);
  expect(() => warpRoute(SOL, from, "LUNAR_HIGHPORT", STOCK, "AIMED")).toThrow("WARP_UNAVAILABLE");
  expect(() => warpRoute({ ...SOL, warpAnchors: new Map() }, from, "MARS", STOCK, "AIMED")).toThrow("WARP_UNAVAILABLE");
  expect(from).toEqual(unchanged);
  expect(warpRide(SOL, from, "MARS", STOCK, EMPTY_WORLD, "AIMED")).toEqual({ route, seconds: route.seconds });
  expect(() => warpRoute(SOL, from, "MARS", { ...STOCK, warpPace: 0 }, "AIMED")).toThrow("WARP_UNAVAILABLE");
});

test("between planets a Warp's seconds grow with the doublings of its distance, not the distance; a hop is over sooner; every ride is fastest midway", () => {
  const arrival = SOL.warpAnchors.get("MARS")!, out = normalize([1, 0.2, 0.3]);
  const ride = (metres: number, stats = STOCK) => {
    const start = add(arrival.spread.center, scale(out, metres)), nose = lookRotation(sub(arrival.spread.center, start));
    return warpRoute(SOL, { ...restingState(start, nose), velocity: scale(forwardOf(nose), STOCK.maxSpeed), throttle: 1 }, "MARS", stats, "AIMED");
  };
  const length = (metres: number) => 2 * FLIGHT_PATH.warpHalvingSeconds * Math.log2(1 + metres / FLIGHT_PATH.warpReach);
  // 3,500 km and a thousand times that: each takes its length, ten doublings (≈20 s) apart, both under a minute.
  const near = ride(3_500_000).seconds, far = ride(3_500_000_000).seconds;
  expect(near).toBeCloseTo(length(3_500_000), 0);
  expect(far - near).toBeCloseTo(2 * FLIGHT_PATH.warpHalvingSeconds * Math.log2(1000), 0);
  expect(far).toBeLessThan(60);
  // A hop within a region speeds up at the brisk acceleration: over sooner than its length.
  expect(ride(4000).seconds).toBeLessThan(length(4000));
  // A faster warp pace (sandbox tuning) shortens every ride by its pace.
  expect(ride(3_500_000_000, { ...STOCK, warpPace: 1.2 }).seconds).toBeCloseTo(far / 1.2, 0);
  // Whatever its length, a ride never holds a speed: it speeds up to its top speed at its midpoint and slows from there.
  for (const metres of [1500, 40_000, 400_000, 3_500_000, 3_500_000_000]) {
    const route = ride(metres), peak = flightPathPeak(route);
    expect(flightPathAlong(route, route.seconds / 2).speed / peak, `${metres} m`).toBeCloseTo(1, 9);
    for (const share of [0.25, 0.75]) expect(flightPathAlong(route, route.seconds * share).speed, `${metres} m at ${share}`).toBeLessThan(peak * 0.51 + STOCK.maxSpeed);
  }
});

const dotQuat = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, axis) => sum + value * b[axis]!, 0);
/** The seconds into `route` at which it has come `metres`. */
const secondsAlong = (route: FlightPathRoute, metres: number) => {
  let low = 0, high = route.seconds;
  for (let i = 0; i < 60; i++) if (flightPathAlong(route, (low + high) / 2).metres < metres) low = (low + high) / 2; else high = (low + high) / 2;
  return low;
};

test("Warp goes round whole objects past its first 3 km, passes loose solids at speed and goes round them by its end, and flies into anything nearer", () => {
  // Aimed as a Warp is, 3,000 km out with its nose on the arrival: an interplanetary ride, fast enough mid-way to cross a
  // 200 m rock within a frame and still slow by its ends.
  const arrival = SOL.warpAnchors.get("MARS")!, start = add(arrival.spread.center, scale(normalize([1, 0.2, 0.3]), 3_000_000));
  const nose = lookRotation(sub(arrival.spread.center, start));
  const from = { ...restingState(start, nose), velocity: scale(forwardOf(nose), STOCK.maxSpeed), throttle: 1 };
  const route = warpRoute(SOL, from, "MARS", STOCK, "AIMED"), ride = rideOf(route);
  // A ball of `radius` at `center`: a whole object (a planet's shell, a station), a loose one (a field's rock, a place's
  // piece) or a bare solid in a world with no objects.
  const ball = (center: Vec3, radius: number, kind: "whole" | "loose" | "bare"): FlightWorld => ({
    colliders: (_at, _reach, visit) => visit({ kind: "SPHERE", center, radius }),
    ...kind === "bare" ? {} : { objects: (_at: Vec3, _reach: number, visit: (center: Vec3, radius: number, loose: boolean) => void) => visit(center, radius, kind === "loose") },
  });
  const length = flightPathAlong(route, route.seconds).metres;
  const along = (metres: number) => flightPathState(ride, ride.startedAt + secondsAlong(route, metres) * 1000).position;
  // Gone round: the ride arrives whole, its hull clear of every ball all the way.
  const goesRound = (balls: readonly [Vec3, number][], world: FlightWorld, label: string) => {
    const { route: round, seconds } = warpRide(SOL, from, "MARS", STOCK, world, "AIMED");
    expect(seconds, label).toBe(round.seconds);
    expect(round.turns.length, label).toBeGreaterThan(route.turns.length);
    const roundRide = rideOf(round);
    for (let at = roundRide.startedAt; at <= roundRide.arrivesAt; at += 5) {
      const state = flightPathState(roundRide, at);
      for (const offset of keelOffsets(STOCK)) for (const [center, radius] of balls)
        expect(distance(add(state.position, scale(forwardOf(state.orientation), offset)), center), label).toBeGreaterThan(radius + STOCK.radius);
    }
    expect(distance(flightPathState(roundRide, roundRide.arrivesAt).position, arrival.spread.center), label).toBeLessThanOrEqual(arrival.spread.radius + 1e-6);
    return round;
  };
  // A whole object is gone round wherever it lies past the first 3 km, in the middle as by the arrival.
  const middle = along(length / 2), round = goesRound([[middle, 200]], ball(middle, 200, "whole"), "whole, middle");
  goesRound([[along(length - 1500), 200]], ball(along(length - 1500), 200, "whole"), "whole, by the arrival");
  // It never slows to turn: its speed is its ramps alone, up to the peak and down again, however it turns.
  for (let t = 0; t <= round.seconds; t += round.seconds / 200)
    expect(flightPathAlong(round, t).speed).toBeCloseTo(Math.min(round.startSpeed + round.acceleration * t, round.endSpeed + round.acceleration * (round.seconds - t)), 3);
  // A loose or bare solid the hull crosses within a frame at Warp speed is passed through on the ride's own course...
  for (const kind of ["loose", "bare"] as const)
    expect(warpRide(SOL, from, "MARS", STOCK, ball(middle, 200, kind), "AIMED"), kind).toEqual({ route, seconds: route.seconds });
  // ...and so is a small one met early, judged at the speed where the hull comes into it, not where the ride started.
  const early = along(300), crossing = flightPathAlong(route, secondsAlong(route, 300)).speed;
  expect(2 * 8 + 2 * (STOCK.keel + STOCK.radius)).toBeLessThan(crossing / 60);
  expect(warpRide(SOL, from, "MARS", STOCK, ball(early, 8, "loose"), "AIMED")).toEqual({ route, seconds: route.seconds });
  // The same size by the arrival, where the ride is slow again, is gone round, and so is one too big to cross unseen.
  goesRound([[along(length - 1500), 200]], ball(along(length - 1500), 200, "loose"), "loose, by the arrival");
  goesRound([[middle, 5000]], ball(middle, 5000, "loose"), "loose, too big");
  // Two met one after the other, the second too soon after going round the first to turn again: one way round both.
  const first = along(length - 1700), second = along(length - 1500);
  const pair: FlightWorld = {
    colliders: (_at, _reach, visit) => { visit({ kind: "SPHERE", center: first, radius: 120 }); visit({ kind: "SPHERE", center: second, radius: 120 }); },
    objects: (_at, _reach, visit) => { visit(first, 120, true); visit(second, 120, true); },
  };
  goesRound([[first, 120], [second, 120]], pair, "two in a row");
  // Anything it may not pass within its first 3 km, a station 1.5 km off as a wall on the nose, it flies into: knocked
  // out just short of it, on its own course, handing back top speed with the solid a moment ahead.
  for (const [metres, radius] of [[1500, 200], [330, 300]] as const) {
    const wall = add(start, scale(forwardOf(nose), metres));
    const { route: taken, seconds } = warpRide(SOL, from, "MARS", STOCK, ball(wall, radius, "whole"), "AIMED");
    expect(taken, `${metres} m`).toEqual(route);
    expect(seconds, `${metres} m`).toBeLessThan(route.seconds);
    const knocked = flightPathState({ ...ride, arrivesAt: ride.startedAt + seconds * 1000 }, ride.startedAt + seconds * 1000);
    const gap = distance(knocked.position, wall) - radius - STOCK.radius - STOCK.keel;
    expect(gap, `${metres} m`).toBeGreaterThan(0);
    expect(gap, `${metres} m`).toBeLessThan(2 * STOCK.maxSpeed);
    expect(speedOf(knocked), `${metres} m`).toBeCloseTo(STOCK.maxSpeed, 9);
  }
});

test("a ride's turns build and ease as the keys do, then hold their rates whatever its speed, with tangent velocity and deterministic reconnect poses", () => {
  const pose = spreadPose(FARADAY, random("corner"));
  // From rest to 600 m/s in 4 s and back to rest: a turn on the way up and one the other way across the top speed and
  // down, each building from rest at the hull's rate per HANDLING.rampSeconds and easing to rest by its end at that
  // rate per twice HANDLING.response, however fast the ship is going.
  const turnRate = 1.4, up = turnRate / HANDLING.rampSeconds, down = turnRate / (2 * HANDLING.response);
  const draft: FlightPathRoute = {
    start: pose.position, departure: lookRotation([1, 0, 0], [0, 0, 1]),
    turns: [{ until: 3, axis: [0, 0, 1], rate: 0.5 }, { until: 8, axis: [0, 0, 1], rate: -0.3 }], end: pose.position, seconds: 8,
    startSpeed: 0, endSpeed: 0, acceleration: 150, turnRate, alignSeconds: 0,
  };
  const eased = (t: number, from: number, until: number, rate: number) => Math.min(rate, up * (t - from), down * (until - t));
  const rateAt = (t: number) => t < 3 ? eased(t, 0, 3, 0.5) : eased(t, 3, 8, 0.3);
  const corners = [0, 0.5 / up, 3 - 0.5 / down, 3, 3 + 0.3 / up, 8 - 0.3 / down, 8];
  // Its own end, where a whole ride is placed on arrival.
  const route = { ...draft, end: flightPathState(rideOf(draft), 9000 - 1e-6).position };
  const ride = rideOf(route), decoded = JSON.parse(JSON.stringify(ride)) as FlightPathRide;
  for (let elapsed = 0.001; elapsed < route.seconds - 0.001; elapsed += 0.01) {
    const at = ride.startedAt + elapsed * 1000;
    const state = flightPathState(ride, at), next = flightPathState(ride, at + 0.1), previous = flightPathState(ride, at - 0.1);
    const angle = 2 * Math.acos(Math.min(1, Math.abs(dotQuat(state.orientation, next.orientation))));
    // Measured from the attitude, a rate under 0.01 rad/s is lost in acos's rounding near 1.
    if (corners.every(corner => Math.abs(elapsed - corner) > 1e-3) && rateAt(elapsed) > 0.01) expect(angle / 1e-4, `at ${elapsed} s`).toBeCloseTo(rateAt(elapsed + 5e-5), 4);
    expect(dot(forwardOf(state.orientation), normalize(state.velocity))).toBeCloseTo(1, 10);
    const measured = scale(sub(next.position, previous.position), 5000);
    expect(distance(measured, state.velocity)).toBeLessThan(0.02);
    expect(flightPathState(decoded, at)).toEqual(state);
  }
  // Its speed is the ramps' alone: 1,200 m up and 1,200 m down.
  expect(flightPathAlong(route, route.seconds).metres).toBeCloseTo(2400, 8);
  expect(flightPathAlong(route, 4).speed).toBe(600);
  const before = flightPathState(ride, ride.arrivesAt - 0.001), after = flightPathState(ride, ride.arrivesAt);
  expect(distance(before.position, after.position)).toBeLessThan(1e-6);
  expect(distance(before.velocity, after.velocity)).toBeLessThan(0.001);
  expect(Math.abs(dotQuat(before.orientation, after.orientation))).toBeCloseTo(1, 12);
});

test("near-vertical arrival legs retain a finite orthonormal attitude", () => {
  const arrival = SOL.warpAnchors.get("MARS")!, up = upOf(arrival.spread.orientation);
  for (const sign of [-1, 1]) {
    const from = restingState(add(arrival.spread.center, scale(up, sign * 10000)), arrival.spread.orientation);
    const route = warpRoute(SOL, from, "MARS", STOCK, "AIMED");
    const end = flightPathState(rideOf(route), 1e12);
    const direction = normalize(end.velocity);
    expect(end.orientation.every(Number.isFinite)).toBe(true);
    expect(Math.hypot(...end.orientation)).toBeCloseTo(1, 12);
    expect(dot(forwardOf(end.orientation), direction)).toBeCloseTo(1, 12);
    expect(dot(upOf(end.orientation), direction)).toBeCloseTo(0, 12);
  }
});

test("a ride's roll turns the ship about its nose at flight's own handling and never moves the route", () => {
  const arrival = SOL.warpAnchors.get("MARS")!, pose = spreadPose(arrival, random("warp-profile"));
  const from = restingState(add(pose.position, [0, 10000, 0]), pose.orientation);
  from.velocity = [0, 0, STOCK.maxSpeed];
  const ride = rideOf(warpRoute(SOL, from, "MARS", STOCK, "AIMED"));
  // Held for a second, it builds exactly what the same roll builds on a free ship, and eases out like it.
  const roll = noRideRoll(), free = restingState([0, 0, 0], [0, 0, 0, 1]);
  stepRideRoll(roll, { roll: 1 }, STOCK, 1);
  free.orientation = stepFlight(free, { ...IDLE_INPUT, roll: 1 }, STOCK, 1).state.orientation;
  expect(distance(roll.orientation, free.orientation)).toBeLessThan(1e-9);
  expect(roll.spin[2]).toBeGreaterThan(0);
  const spin = roll.spin[2]!;
  stepRideRoll(roll, { roll: 0 }, STOCK, 5);
  expect(roll.spin[2]).toBeLessThan(spin / 100);
  expect(roll.spin[0]).toBe(0);
  expect(roll.spin[1]).toBe(0);
  for (const at of [ride.startedAt, ride.startedAt + 3000, ride.startedAt + ride.route.seconds * 500, ride.arrivesAt, ride.arrivesAt + 1e6]) {
    const plain = flightPathState(ride, at), rolled = flightPathState(ride, at, roll);
    expect(rolled.position).toEqual(plain.position);
    expect(rolled.velocity).toEqual(plain.velocity);
    expect(distance(forwardOf(rolled.orientation), forwardOf(plain.orientation))).toBeLessThan(1e-12);
    expect(distance(upOf(rolled.orientation), upOf(plain.orientation))).toBeGreaterThan(0.1);
    expect(rolled.spin).toEqual([0, 0, roll.spin[2]!]);
    // Read back from the pose a peer replicated, it is the roll that made it.
    expect(distance(rideRollOf(ride, rolled, at).orientation, roll.orientation)).toBeLessThan(1e-9);
  }
});

/** The ship's roll about its nose (radians) from the level attitude at that nose against `up`. */
const bankOf = (orientation: readonly number[], up: readonly number[]) => {
  const nose = forwardOf(orientation), level = upOf(lookRotation(nose, up)), own = upOf(orientation);
  return Math.atan2(dot(nose, cross(level, own)), dot(level, own));
};

test("a warp keeps the pilot's roll: nothing turns the ship to a planned facing, through the ride or at its end", () => {
  const arrival = SOL.warpAnchors.get("MARS")!, pose = spreadPose(arrival, random("warp-bank"));
  const start = add(pose.position, [3000, 12000, -9000]), toward = normalize(sub(pose.position, start)), up = localPoseUp(SOL, start);
  for (const bank of [-1.1, 2.6]) {
    // Nosed straight at the arrival, the ship has no turn to make: it flies in as it left, bank and all.
    const from = restingState(start, multiply(axisAngle(toward, bank), lookRotation(toward, up)));
    from.velocity = scale(toward, STOCK.maxSpeed);
    const ride = rideOf(warpRoute(SOL, from, "MARS", STOCK, "AIMED"));
    for (const at of [ride.startedAt, ride.startedAt + ride.route.seconds * 500, ride.arrivesAt, ride.arrivesAt + 1e6]) {
      const state = flightPathState(ride, at);
      expect(1 - Math.abs(dotQuat(state.orientation, from.orientation)), `bank ${bank} at ${at}`).toBeLessThan(1e-12);
      expect(Math.cos(bankOf(state.orientation, up) - bank)).toBeCloseTo(1, 9);
    }
    // The pilot's own roll on the ride stays on top of it at the end and after, for plain flight to take up.
    const rolled = noRideRoll();
    stepRideRoll(rolled, { roll: 1 }, STOCK, 0.5);
    for (const at of [ride.arrivesAt - 0.001, ride.arrivesAt, ride.arrivesAt + 1e6]) {
      const state = flightPathState(ride, at, rolled);
      expect(1 - Math.abs(dotQuat(state.orientation, multiply(from.orientation, rolled.orientation)))).toBeLessThan(1e-12);
    }
  }
});

/** How far `turns`, building and easing by `turnRate`, swing the nose in all, and the fastest any of them turns it (rad, rad/s). */
const swingOf = (turns: readonly PathTurn[], turnRate: number) => turns.reduce(({ swing, fastest }, turn, i) => {
  const span = turn.until - (turns[i - 1]?.until ?? 0), lag = (HANDLING.rampSeconds + 2 * HANDLING.response) / turnRate;
  const peak = Math.min(Math.abs(turn.rate), span / lag);
  return { swing: swing + peak * (span - peak * lag / 2), fastest: Math.max(fastest, peak) };
}, { swing: 0, fastest: 0 });

/** 200 km out from Mars's arrival, nosed `degrees` off it and banked: its line passes wide, and the spread's nearest point to it. */
function offAim(degrees: number) {
  const mars = SOL.bodies.find(body => body.id === "MARS")!, { center, radius } = SOL.warpAnchors.get("MARS")!.spread;
  const start = add(center, scale(normalize(sub(center, mars.position)), 200_000)), toward = normalize(sub(center, start));
  const across = normalize(cross(toward, [0, 1, 0]));
  const nose = multiply(axisAngle(across, degrees * Math.PI / 180), multiply(axisAngle(toward, 0.7), lookRotation(toward, [0, 1, 0])));
  const from = { ...restingState(start, nose), velocity: scale(forwardOf(nose), STOCK.maxSpeed), throttle: 1 };
  const pass = add(start, scale(forwardOf(nose), dot(sub(center, start), forwardOf(nose))));
  return { center, toward, nose, from, arrival: add(center, scale(normalize(sub(pass, center)), radius)) };
}
const HULL_RATE = Math.min(STOCK.pitchRate, STOCK.yawRate);
/** It hands the ship back at `arrival`, along its nose at top speed, without a jump. */
function handsBackAt(ride: FlightPathRide, arrival: Vec3) {
  const end = flightPathState(ride, ride.arrivesAt), before = flightPathState(ride, ride.arrivesAt - 0.001);
  expect(distance(before.position, arrival)).toBeLessThan(1e-3);
  expect(distance(end.position, arrival)).toBeLessThan(1e-6);
  expect(dot(normalize(end.velocity), forwardOf(end.orientation))).toBeCloseTo(1, 12);
  expect(speedOf(end)).toBeCloseTo(STOCK.maxSpeed, 9);
  expect(distance(before.velocity, end.velocity)).toBeLessThan(0.1);
}

test("an aimed Warp nosed off its arrival jumps at once and turns onto it as it rides, one gentle turn", () => {
  const { nose, from, arrival } = offAim(16);
  const route = warpRoute(SOL, from, "MARS", STOCK, "AIMED"), ride = rideOf(route);
  const departure = flightPathState(ride, ride.startedAt);
  expect(distance(departure.velocity, from.velocity)).toBeLessThan(1e-6);
  expect(1 - Math.abs(dotQuat(departure.orientation, nose))).toBeLessThan(1e-12);
  expect(route.alignSeconds).toBe(0);
  expect(route.turns).toHaveLength(1);
  expect(Math.abs(route.turns[0]!.rate)).toBeLessThan(HULL_RATE / 10);
  handsBackAt(ride, arrival);
});

test("a Quick Warp nosed off its arrival comes about as the pilot's own keys turn the hull, at its own speed, then jumps straight there; nosed away, a half turn, never a loop", () => {
  const { center, toward, nose, from, arrival } = offAim(60);
  const route = warpRoute(SOL, from, "MARS", STOCK, "QUICK"), ride = rideOf(route);
  const angleFrom = (state: { orientation: readonly number[] }) => Math.acos(Math.min(1, dot(forwardOf(state.orientation), forwardOf(nose))));
  const departure = flightPathState(ride, ride.startedAt);
  expect(distance(departure.velocity, from.velocity)).toBeLessThan(1e-6);
  expect(1 - Math.abs(dotQuat(departure.orientation, nose))).toBeLessThan(1e-12);
  // Its nose comes round as a held turn key brings a free ship's round, building to the hull's rate and stopping as a
  // released key does, at the ship's own speed, until it bears on the arrival; then the nose holds.
  const end = flightPathState(ride, ride.arrivesAt), total = angleFrom(end);
  const about = flightPathState(ride, ride.startedAt + route.alignSeconds * 1000).position;
  expect(total).toBeCloseTo(Math.acos(dot(forwardOf(nose), normalize(sub(arrival, about)))), 9);
  expect(swingOf(route.turns, route.turnRate).fastest).toBeCloseTo(HULL_RATE, 12);
  const flying = { ...restingState([0, 0, 0], [0, 0, 0, 1]), velocity: [0, 0, STOCK.maxSpeed] as Vec3, throttle: 1 };
  const keyed = (seconds: number) => Math.acos(Math.min(1, forwardOf(stepFlight(flying, { ...IDLE_INPUT, yaw: 1 }, STOCK, seconds).state.orientation)[2]));
  for (let elapsed = 0.05; elapsed < route.alignSeconds - 0.15; elapsed += 0.05) {
    const at = flightPathState(ride, ride.startedAt + elapsed * 1000);
    expect(Math.abs(angleFrom(at) - keyed(elapsed)), `coming about at ${elapsed} s`).toBeLessThan(0.01);
    expect(speedOf(at), `coming about at ${elapsed} s`).toBeCloseTo(STOCK.maxSpeed, 9);
  }
  for (let elapsed = route.alignSeconds + 0.25; elapsed < route.seconds; elapsed += 0.25)
    expect(angleFrom(flightPathState(ride, ride.startedAt + elapsed * 1000)), `jumping at ${elapsed} s`).toBeCloseTo(total, 9);
  handsBackAt(ride, arrival);
  // Nosed straight away from an arrival 2 km off, it comes about by a half turn and the little its arc carries it aside.
  const away = add(center, scale(toward, -2000)), behind = { ...restingState(away, lookRotation(scale(toward, -1), [0, 1, 0])), velocity: scale(toward, -STOCK.maxSpeed), throttle: 1 };
  const backRoute = warpRoute(SOL, behind, "MARS", STOCK, "QUICK"), back = swingOf(backRoute.turns, backRoute.turnRate);
  expect(back.swing).toBeGreaterThan(Math.PI);
  expect(back.swing).toBeLessThan(Math.PI + 0.15);
  expect(back.fastest).toBeCloseTo(HULL_RATE, 12);
});

test("a Warp whose nose's line passes through the arrival's spread never turns: it drops out where it comes nearest the point", () => {
  const arrival = SOL.warpAnchors.get("MARS")!, mars = SOL.bodies.find(body => body.id === "MARS")!, centre = arrival.spread.center;
  const start = add(centre, scale(normalize(sub(centre, mars.position)), 1500)), toward = normalize(sub(centre, start));
  // 5° off at 1.5 km passes 131 m from the point, inside its spread.
  const nose = multiply(axisAngle(normalize(cross(toward, [0, 1, 0])), 5 * Math.PI / 180), lookRotation(toward, [0, 1, 0]));
  const from = { ...restingState(start, nose), velocity: scale(forwardOf(nose), STOCK.maxSpeed), throttle: 1 };
  for (const kind of ["AIMED", "QUICK"] as const) {
    const ride = rideOf(warpRoute(SOL, from, "MARS", STOCK, kind));
    for (let at = ride.startedAt; at <= ride.arrivesAt; at += 20)
      expect(1 - Math.abs(dotQuat(flightPathState(ride, at).orientation, nose)), `${kind} at ${at}`).toBeLessThan(1e-12);
    const end = flightPathState(ride, ride.arrivesAt);
    expect(distance(end.position, centre)).toBeCloseTo(1500 * Math.sin(5 * Math.PI / 180), 6);
    // From here on it would only draw away: it is moving square to the point, along its nose, at top speed.
    expect(dot(end.velocity, sub(centre, end.position))).toBeCloseTo(0, 3);
    expect(dot(normalize(end.velocity), forwardOf(nose))).toBeCloseTo(1, 12);
    expect(speedOf(end)).toBeCloseTo(STOCK.maxSpeed, 9);
  }
});
