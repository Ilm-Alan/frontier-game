// Race's rules (Race): the gate math (plane side, radius, sub-tick fraction), gates only in order, the
// clock from gate 0 to the finish to the millisecond, the best kept and only improved, absolute medals, every finish's
// pay from the income curve at its level, once-only credit and XP milestones, pars scaled to its level's expected flight,
// unpaid cancellation and wingmate notices; and Sol's gate clearance
// and end-to-end completion by a reactive autopilot (not a medal benchmark).
import { REACH } from "../../src/shared/reach";
import { fightShip, inFight } from "../harness/combat";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { aboard, EARTH, startSystem } from "../harness/system";
import { type Harness } from "../harness";
import { Helm } from "../harness/helm";
import { Races, type RacesEnv, type RaceMover } from "../../src/server/system/race";
import { CHARACTER_SCHEMA } from "../../src/server/character/schema";
import type { SystemShard } from "../../src/server/system/shard";
import { shipOf } from "../../src/server/system/ships";
import { add, contact, cross, distance, dot, flightStats, forwardOf, IDLE_INPUT, normalize, scale, speedOf, steerToward, sub, type Vec3 } from "../../src/shared/flight";
import { CONTENT, SHIP_STOCK, STARTER_HULL } from "../../src/shared/content";
import { courseGates, gateCrossing, lapSeconds, medalOf, raceGates, raceSeconds, REARM_SECONDS, resolveRaces, SOL_COURSES, SOL_RACES, type Gate, type Race } from "../../src/shared/race";
import { checkRaces } from "../../src/shared/content/validate-space";
import { RACE, raceBeaconPosition, raceFlight } from "../../src/shared/race-rules";
import { SOL_SOURCE } from "../../content/systems/sol";
import { SOL, SOL_WORLD, spreadPose, stationById } from "../../src/shared/space";
import { random } from "../../src/shared/random";
import { RaceRun } from "../../src/client/space/race";
import { incomePerHour } from "../../src/shared/rules";

const LOOP = SOL_RACES.get("FARADAY_LOOP")!;
let h: Harness;
afterEach(() => h?.stop());
const shard = () => h.shard<SystemShard>(EARTH);
const beaconOf = (race: Race): Vec3 => {
  const gates = raceGates(race);
  return raceBeaconPosition(gates[0]!.position, gates[1]!.position, race.level);
};

describe("gate crossing", () => {
  const gate: Gate = { position: [0, 0, 0], normal: [1, 0, 0], radius: 20 };
  test("counts through the plane in either direction, within the radius, at the fraction it crosses", () => {
    expect(gateCrossing(gate, [-10, 0, 0], [30, 0, 0])).toBeCloseTo(0.25, 12);
    expect(gateCrossing(gate, [30, 0, 0], [-10, 0, 0])).toBeCloseTo(0.75, 12);
    expect(gateCrossing(gate, [-30, 0, 0], [-10, 0, 0])).toBeNull();
    expect(gateCrossing(gate, [5, 0, 0], [30, 0, 0])).toBeNull();
    expect(gateCrossing(gate, [-10, 19, 0], [10, 19, 0])).toBeCloseTo(0.5, 12);
    expect(gateCrossing(gate, [-10, 21, 0], [10, 21, 0])).toBeNull();
    expect(gateCrossing(gate, [-10, 20, 0], [10, 20, 0])).toBeCloseTo(0.5, 12);
    // Slanted: inside the radius where it crosses the plane, though both ends are far outside it.
    expect(gateCrossing(gate, [-100, -100, 0], [100, 100, 0])).toBeCloseTo(0.5, 12);
    expect(gateCrossing(gate, [-100, -60, 0], [100, 140, 0])).toBeNull();
  });
  test("arrival on the plane counts once, but stationary, coplanar and departing segments do not", () => {
    for (const side of [-1, 1]) {
      expect(gateCrossing(gate, [side * 10, 0, 0], [0, 0, 0])).toBe(1);
      expect(gateCrossing(gate, [0, 0, 0], [side * 10, 0, 0])).toBeNull();
      expect(gateCrossing(gate, [side * 10, 0, 0], [side * 10, 0, 0])).toBeNull();
    }
    expect(gateCrossing(gate, [0, 0, 0], [0, 0, 0])).toBeNull();
    expect(gateCrossing(gate, [0, -10, 0], [0, 10, 0])).toBeNull();
  });
});

/** A straight test course off Faraday along its local +x: gates at these distances (m). */
function straightRace(at: number[]): Race {
  return {
    id: "TEST_STRAIGHT", name: "Straight", text: "A line.",
    gates: at.map(x => ({ at: { from: "FARADAY", offset: [x, 500, 0] as Vec3 }, radius: 30 })),
    level: 5, expectedSeconds: 40, xp: 517, credits: 107,
    medals: { gold: 10, silver: 20, bronze: 30 },
    bonuses: { bronze: { credits: 107, xp: 517 }, silver: { credits: 214, xp: 1034 }, gold: { credits: 321, xp: 1551 } },
  };
}
/** Races on a bare database, recording what they send and pay; `cap` limits the XP the character can still take. */
function racesFor(race: Race, witnesses: string[] = [], cap = Infinity) {
  const db = new Database(":memory:");
  for (const statement of CHARACTER_SCHEMA) db.exec(statement);
  const sent: { to: string; op: string; d: Record<string, unknown> }[] = [];
  const finished: string[] = [], credited: number[] = [], xp: number[] = [];
  const env: RacesEnv = {
    db, send: (to, op, d) => void sent.push({ to, op, d: d as Record<string, unknown> }),
    credit: (_id, credits) => void credited.push(credits),
    xp: (_id, amount) => (xp.push(amount), Math.min(amount, cap)),
    witnesses: () => witnesses,
    finished: (id, raceId) => void finished.push(`${id}:${raceId}`),
  };
  const reload = () => new Races(env, new Map([[race.id, race]]));
  return { races: reload(), sent, credited, xp, finished, reload };
}
/** Flies `ada` straight along the course's line from `from` m at `speed` m/s, ticking 0.1 s from server ms `t0`, for `ticks`. */
function flyStraight(races: Races, gates: Gate[], from: number, speed: number, t0: number, ticks: number) {
  const axis = normalize(sub(gates.at(-1)!.position, gates[0]!.position)), origin = gates[0]!.position;
  const at = (s: number) => add(origin, scale(axis, from + speed * s));
  for (let i = 0; i < ticks; i++) {
    const mover: RaceMover = { characterId: "ada", name: "Ada", from: at(i * 0.1), to: at((i + 1) * 0.1), fromAt: t0 + i * 100, toAt: t0 + (i + 1) * 100, flying: true };
    races.tick(t0 + (i + 1) * 100, [mover]);
  }
}

describe("a race's clock, best and rewards", () => {
  const race = straightRace([0, 1000, 2500]);
  const gates = raceGates(race);
  test("arming leaves the clock stopped until a physical first-ring crossing, excluding the approach", () => {
    const { races, sent } = racesFor(race);
    races.arm("ada", race.id, 100);
    flyStraight(races, gates, -50, 0, 100, 110);
    expect(races.run("ada")).toEqual({ raceId: race.id, gate: 0, startedAt: null });
    expect(sent.some(m => m.op === "race_gate")).toBe(false);
    // A later ring cannot start the clock, even after explicit activation.
    flyStraight(races, gates, 990, 250, 11_100, 1);
    expect(races.run("ada")).toEqual({ raceId: race.id, gate: 0, startedAt: null });
    flyStraight(races, gates, -10, 250, 12_000, 1);
    expect(races.run("ada")).toMatchObject({ raceId: race.id, gate: 1 });
    expect(races.run("ada")!.startedAt).toBeCloseTo(12_040, 6);
    expect(sent.filter(m => m.op === "race_armed")).toHaveLength(1);
    flyStraight(races, gates, 15, 250, 12_100, 100);
    expect(sent.find(m => m.op === "race_done")!.d.ms).toBe(10_000);
  });

  test("start to finish is timed to the millisecond between ticks; gates out of order don't count", () => {
    const { races, sent } = racesFor(race);
    // Gate 1 first (flown from just before it): nothing.
    flyStraight(races, gates, 985, 150, 0, 2);
    expect(sent.filter(m => m.op === "race_gate")).toEqual([]);
    expect(races.run("ada")).toBeNull();
    races.arm("ada", race.id, 1000);
    // From 37 m before gate 0 at 137 m/s (crossings mid-tick, never on a tick).
    flyStraight(races, gates, -37, 137, 1000, 220);
    const gateEvents = sent.filter(m => m.op === "race_gate").map(m => m.d);
    expect(gateEvents.map(d => d.index)).toEqual([0, 1, 2]);
    expect(gateEvents[0]).toEqual({ raceId: race.id, index: 0, at: null, split: null });
    expect(gateEvents[1]!.at).toBe(Math.round(1000 / 137 * 1000));
    const done = sent.find(m => m.op === "race_done")!.d;
    expect(done).toMatchObject({ raceId: race.id, ms: Math.round(2500 / 137 * 1000), medal: "SILVER", byName: null });
    expect(done.best).toBe(done.ms);
    expect(races.run("ada")).toBeNull();
  });

  test("reverse passages preserve gate order, aperture and sub-tick timing on the client and server", () => {
    const { races, sent } = racesFor(race), predicted = new RaceRun(race, 0, null, gates);
    races.arm("ada", race.id, 1000);
    const pass = (index: number, t0: number, miss = false) => {
      const gate = gates[index]!, side = normalize(cross(gate.normal, [0, 1, 0]));
      const centre = miss ? add(gate.position, scale(side, gate.radius + 10)) : gate.position;
      const from = add(centre, scale(gate.normal, 30)), to = add(centre, scale(gate.normal, -10));
      const crossings = predicted.fly(from, to, t0, t0 + 100);
      const before = sent.length;
      races.tick(t0 + 100, [{ characterId: "ada", name: "Ada", from, to, fromAt: t0, toAt: t0 + 100, flying: true }]);
      const events = sent.slice(before).filter(m => m.op === "race_gate");
      expect(events.map(m => m.d.index)).toEqual(crossings.map(c => c.index));
      for (let i = 0; i < crossings.length; i++) {
        const crossing = crossings[i]!;
        expect(crossing.at).toBeCloseTo(t0 + 75, 6);
        expect(events[i]!.d.at).toBe(crossing.index === 0 ? null : Math.round(crossing.at - predicted.startedAt!));
      }
      return crossings.map(c => c.index);
    };
    expect(pass(1, 1000)).toEqual([]); // A later ring cannot start the run.
    expect(pass(0, 1200, true)).toEqual([]);
    expect(pass(0, 1400)).toEqual([0]);
    expect(pass(0, 1600)).toEqual([]); // Crossing an already credited ring cannot count twice.
    expect(pass(2, 1800)).toEqual([]);
    expect(pass(1, 2000, true)).toEqual([]);
    expect(pass(1, 2400)).toEqual([1]);
    expect(pass(2, 3400)).toEqual([2]);
    expect(sent.filter(m => m.op === "race_gate").map(m => m.d.index)).toEqual([0, 1, 2]);
    expect(sent.find(m => m.op === "race_done")!.d.ms).toBe(2000);
    expect(predicted.finished).toBe(2000);
    expect(races.run("ada")).toBeNull();
  });

  test("every finish pays the same work; each medal's credit and XP milestones pay once", () => {
    const { races, sent, credited, xp, finished } = racesFor(race, ["bo"]);
    const credits = race.credits, award = race.xp, bronze = race.bonuses.bronze;
    const higherCredits = race.bonuses.silver.credits + race.bonuses.gold.credits;
    const higherXp = race.bonuses.silver.xp + race.bonuses.gold.xp;
    const run = (speed: number) => {
      sent.length = 0;
      races.arm("ada", race.id, 0);
      flyStraight(races, gates, -10, speed, 0, Math.ceil(2600 / speed * 10));
      return sent;
    };
    expect(run(100).find(m => m.op === "race_done" && m.to === "ada")!.d).toMatchObject({ ms: 25000, best: 25000, medal: "BRONZE", credits, xp: award, bonusCredits: bronze.credits, bonusXp: bronze.xp });
    expect(run(100).find(m => m.op === "race_done")!.d).toMatchObject({ medal: "BRONZE", credits, xp: award, bonusCredits: 0, bonusXp: 0 });
    // A slow, unmedalled completion is still work, but never improves the best.
    expect(run(50).find(m => m.op === "race_done")!.d).toMatchObject({ ms: 50000, best: 25000, medal: null, credits, xp: award, bonusCredits: 0, bonusXp: 0 });
    expect(races.bests("ada")).toEqual({ [race.id]: 25000 });
    // Gold skips silver: both unpaid higher milestones arrive together.
    const fast = run(250);
    expect(fast.find(m => m.op === "race_gate" && m.d.index === 1)!.d).toMatchObject({ at: 4000, split: -6000 });
    expect(fast.find(m => m.op === "race_done" && m.to === "ada")!.d).toMatchObject({ ms: 10000, best: 10000, medal: "GOLD", credits, xp: award, bonusCredits: higherCredits, bonusXp: higherXp });
    expect(fast.find(m => m.op === "race_done" && m.to === "bo")!.d).toMatchObject({ ms: 10000, medal: "GOLD", credits, xp: award, bonusCredits: higherCredits, bonusXp: higherXp, byName: "Ada" });
    expect(run(250).find(m => m.op === "race_done")!.d).toMatchObject({ medal: "GOLD", credits, xp: award, bonusCredits: 0, bonusXp: 0 });
    expect(credited).toEqual([credits + bronze.credits, credits, credits, credits + higherCredits, credits]);
    expect(xp).toEqual([award + bronze.xp, award, award, award + higherXp, award]);
    expect(finished).toEqual(Array(5).fill(`ada:${race.id}`));
    expect(races.bests("ada")).toEqual({ [race.id]: 10000 });
  });

  test("first gold pays every unpaid milestone; recreating the service cannot repay them", () => {
    const { races, sent, credited, xp, reload } = racesFor(race);
    races.arm("ada", race.id, 0);
    flyStraight(races, gates, -10, 250, 0, 110);
    const restored = reload();
    expect(restored.bests("ada")).toEqual({ [race.id]: 10000 });
    restored.arm("ada", race.id, 0);
    flyStraight(restored, gates, -10, 250, 0, 110);
    expect(sent.filter(m => m.op === "race_done").map(m => [m.d.bonusCredits, m.d.bonusXp])).toEqual([[6 * race.credits, 6 * race.xp], [0, 0]]);
    expect(credited).toEqual([7 * race.credits, race.credits]);
    expect(xp).toEqual([7 * race.xp, race.xp]);
  });

  test("a finish reports the XP actually paid: base first, then bonus, none past the level cap", () => {
    const report = (cap: number) => {
      const { races, sent } = racesFor(race, [], cap);
      races.arm("ada", race.id, 0);
      flyStraight(races, gates, -10, 250, 0, 110);
      const done = sent.find(m => m.op === "race_done")!.d;
      return [done.xp, done.bonusXp];
    };
    expect(report(Infinity)).toEqual([race.xp, 6 * race.xp]);
    expect(report(race.xp + 5)).toEqual([race.xp, 5]);
    expect(report(0)).toEqual([0, 0]);
  });

  test("medal thresholds are inclusive and ordered", () => {
    expect(medalOf(race, 10000)).toBe("GOLD");
    expect(medalOf(race, 10001)).toBe("SILVER");
    expect(medalOf(race, 20000)).toBe("SILVER");
    expect(medalOf(race, 30000)).toBe("BRONZE");
    expect(medalOf(race, 30001)).toBeNull();
    expect(() => checkRaces(SOL, [{ ...race, medals: { gold: 20, silver: 10, bronze: 30 } }])).toThrow(/gold < silver < bronze/);
    expect(() => checkRaces(SOL, [{ ...race, expectedSeconds: 0 }])).toThrow(/expectedSeconds/);
    expect(() => checkRaces(SOL, [{ ...race, level: 0 }])).toThrow(/level/);
    expect(() => checkRaces(SOL, [{ ...race, xp: Number.NaN }])).toThrow();
    // The purse and milestones are derived, never authored.
    const { credits: _credits, bonuses: _bonuses, ...authored } = race;
    expect(() => checkRaces(SOL, [authored])).not.toThrow();
    expect(() => checkRaces(SOL, [{ ...authored, credits: 10 }])).toThrow(/unknown field/);
    expect(() => checkRaces(SOL, [{ ...authored, bonuses: race.bonuses }])).toThrow(/unknown field/);
  });

  test("a race is built for the flight its level expects: its lap and medals scale, its purse follows the income curve", () => {
    const source = SOL_SOURCE.races.find(race => race.id === "FARADAY_LOOP")!;
    const at = (level: number) => resolveRaces(SOL, [{ ...source, level }]).get(source.id)!;
    // Before the first upgrade tier a race flies stock: its pars are as authored.
    expect(at(1).medals).toEqual(source.medals);
    expect(at(1).expectedSeconds).toBe(source.expectedSeconds);
    for (const level of [1, 5, 12, 18]) {
      const race = at(level), gates = raceGates(race), flight = raceFlight(level);
      const pace = lapSeconds(gates, flight) / lapSeconds(gates, SHIP_STOCK.flight);
      expect(race.medals.gold).toBeCloseTo(source.medals.gold * pace, 2);
      expect(race.medals.bronze).toBeCloseTo(source.medals.bronze * pace, 2);
      expect(race.expectedSeconds).toBeCloseTo(source.expectedSeconds * pace, 2);
      expect(race.credits).toBe(Math.round(incomePerHour(level) * (race.expectedSeconds + REARM_SECONDS * SHIP_STOCK.flight.maxSpeed / flight.maxSpeed) / 3600));
      expect(race.bonuses).toEqual({ bronze: { credits: race.credits, xp: race.xp }, silver: { credits: 2 * race.credits, xp: 2 * race.xp },
        gold: { credits: 3 * race.credits, xp: 3 * race.xp } });
      // A captain of the race's own level flies its practice lap; a lower one, in a slower ship, takes longer.
      expect(raceSeconds(race, level)).toBeCloseTo(race.expectedSeconds, 6);
      if (level > 1) expect(raceSeconds(race, 1)).toBeGreaterThan(race.expectedSeconds);
    }
    // A higher level's quicker ship sets quicker pars, and its beacon stands far enough back for it to reach full speed.
    expect(at(18).medals.gold).toBeLessThan(at(5).medals.gold);
    expect(at(5).medals.gold).toBeLessThan(at(1).medals.gold);
    const gates = raceGates(at(1)), lead = (level: number) => distance(gates[0]!.position, raceBeaconPosition(gates[0]!.position, gates[1]!.position, level));
    expect(lead(18)).toBeGreaterThan(lead(1));
  });

  test("a lap's time: a straight course is its length at top speed; a quicker ship that turns no faster gains less through hairpins", () => {
    const course = (points: Vec3[]): Gate[] => points.map((position, i) => ({ position, radius: 30,
      normal: normalize(sub(points[Math.min(i + 1, points.length - 1)]!, points[Math.max(i - 1, 0)]!)) }));
    const straight = course([[0, 0, 0], [0, 0, 1000], [0, 0, 2000]]);
    const fast = { ...SHIP_STOCK.flight, maxSpeed: 2 * SHIP_STOCK.flight.maxSpeed };
    expect(lapSeconds(straight, SHIP_STOCK.flight)).toBeCloseTo(2000 / SHIP_STOCK.flight.maxSpeed, 6);
    expect(lapSeconds(straight, fast)).toBeCloseTo(1000 / SHIP_STOCK.flight.maxSpeed, 6);
    const hairpins = course([[0, 0, 0], [0, 0, 400], [200, 0, 0], [400, 0, 400], [600, 0, 0]]);
    const stock = lapSeconds(hairpins, SHIP_STOCK.flight), quick = lapSeconds(hairpins, fast);
    expect(quick).toBeLessThan(stock);
    expect(quick).toBeGreaterThan(stock / 2);
  });

  test("Warp and the 10-minute limit end it unpaid", () => {
    const { races, sent, credited, xp } = racesFor(race);
    races.arm("ada", race.id, 0);
    races.tick(100, [{ characterId: "ada", name: "Ada", from: [0, 0, 0], to: [0, 0, 0], fromAt: 0, toAt: 100, flying: false }]);
    expect(sent.at(-1)).toMatchObject({ op: "race_ended", d: { reason: "FLIGHT_PATH" } });
    races.arm("ada", race.id, 0);
    races.tick(600_100, []);
    expect(sent.at(-1)).toMatchObject({ op: "race_ended", d: { reason: "TIMEOUT" } });
    expect(sent.some(m => m.op === "race_done")).toBe(false);
    expect(credited).toEqual([]);
    expect(xp).toEqual([]);
  });

  test("flying beyond RACE.leaveReach of every gate leaves it unpaid, armed or running, never nearer", () => {
    const { races, sent } = racesFor(race);
    const axis = normalize(sub(gates.at(-1)!.position, gates[0]!.position)), origin = gates[0]!.position;
    const side = normalize(cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    const fly = (from: Vec3, to: Vec3, t: number) =>
      races.tick(t, [{ characterId: "ada", name: "Ada", from, to, fromAt: t - 100, toAt: t, flying: true }]);
    // Armed, before gate 0: backing away from the start is still the race until past the reach.
    races.arm("ada", race.id, 0);
    fly(add(origin, scale(axis, -2980)), add(origin, scale(axis, -RACE.leaveReach + 5)), 100);
    expect(races.run("ada")).toMatchObject({ raceId: race.id, startedAt: null });
    fly(add(origin, scale(axis, -RACE.leaveReach + 5)), add(origin, scale(axis, -RACE.leaveReach - 5)), 200);
    expect(sent.at(-1)).toMatchObject({ op: "race_ended", d: { raceId: race.id, reason: "LEFT" } });
    expect(races.run("ada")).toBeNull();
    // Running: the clock starts at gate 0, then flying off sideways leaves it.
    races.arm("ada", race.id, 1000);
    flyStraight(races, gates, -10, 250, 1000, 1);
    expect(races.run("ada")?.startedAt).not.toBeNull();
    fly(add(origin, scale(axis, 15)), add(origin, add(scale(axis, 500), scale(side, RACE.leaveReach + 100))), 1200);
    expect(sent.at(-1)).toMatchObject({ op: "race_ended", d: { reason: "LEFT" } });
    expect(sent.some(m => m.op === "race_done")).toBe(false);
  });

  test("a finish crossing at the deadline is unpaid, even if that tick would complete the course", () => {
    const { races, sent, credited, xp } = racesFor(race);
    races.arm("ada", race.id, 0, gates.length - 1);
    const finish = gates.at(-1)!;
    races.tick(600_100, [{
      characterId: "ada", name: "Ada",
      from: add(finish.position, scale(finish.normal, -10)), to: add(finish.position, scale(finish.normal, 10)),
      fromAt: 599_900, toAt: 600_100, flying: true,
    }]);
    expect(sent.at(-1)).toMatchObject({ op: "race_ended", d: { reason: "TIMEOUT" } });
    expect(sent.some(m => m.op === "race_done")).toBe(false);
    expect(credited).toEqual([]);
    expect(xp).toEqual([]);
  });
});

describe("races on the system shard", () => {
  test("explicit nearby activation preserves flight and controls until the first physical ring crossing", async () => {
    h = await startSystem();
    const { client, shipId } = await aboard(h, "Ada");
    expect(client.command("race_begin", { raceId: LOOP.id })).toMatchObject({ status: "REJECTED", reason: "NOT_AT_HELM" });
    client.dev("system.helm");
    expect(client.command("race_begin", { raceId: LOOP.id })).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
    expect(client.command("race_begin", { raceId: "MISSING" })).toMatchObject({ status: "REJECTED", reason: "NO_RACE" });
    const start = raceGates(LOOP)[0]!, beacon = beaconOf(LOOP), ship = shard().ships.get(shipId)!, helm = new Helm(client, ms => h.advance(ms), () => h.now());
    client.dev("system.teleport", { position: add(beacon, scale(start.normal, -REACH.race.metres - 1)), speed: 0 });
    expect(client.command("race_begin", { raceId: LOOP.id })).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
    client.dev("system.teleport", { position: add(start.position, scale(start.normal, -50)), forward: start.normal, speed: 150 });
    helm.fly({ throttleUp: true }, 1000);
    expect(shard().races.run(client.id)).toBeNull();
    expect(client.has("race_armed")).toBe(false);
    client.dev("system.teleport", { position: add(beacon, scale(start.normal, -50)), forward: scale(start.normal, -1), speed: 150 });
    fightShip(shard(), ship);
    expect(client.command("race_begin", { raceId: LOOP.id })).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
    shard().enemies.forget(ship.id);
    const controls = { ...IDLE_INPUT, throttleUp: true, yaw: 0.3 };
    helm.fly(controls, 100);
    expect(ship.input).toEqual(controls);
    const before = structuredClone({ state: ship.state, input: ship.input, context: ship.context, seq: ship.seq }), armedAt = h.now();
    expect(client.command("race_begin", { raceId: LOOP.id }).status).toBe("APPLIED");
    expect(client.take("race_armed")).toMatchObject({ raceId: LOOP.id, gate: 0, startedAt: null, best: null });
    expect({ state: ship.state, input: ship.input, context: ship.context, seq: ship.seq }).toEqual(before);
    expect(ship.flightPath).toBeNull();
    expect(client.has("race_gate")).toBe(false);
    expect(client.command("race_begin", { raceId: LOOP.id })).toMatchObject({ status: "REJECTED", reason: "ALREADY_RACING" });
    helm.fly(controls, 100);
    expect(distance(ship.state.position, before.state.position)).toBeGreaterThan(0);
    expect(ship.input).toEqual(controls);
    expect(ship.context).toBe(before.context);
    expect(speedOf(ship.state)).toBeGreaterThan(0);
    expect(shard().races.run(client.id)).toEqual({ raceId: LOOP.id, gate: 0, startedAt: null });
    client.dev("system.teleport", { position: add(start.position, scale(start.normal, -50)), forward: start.normal, speed: 150 });
    const approachAt = h.now();
    helm.fly({ throttleUp: true }, 1000);
    const run = shard().races.run(client.id)!;
    expect(run.gate).toBe(1);
    expect(run.startedAt).toBeGreaterThan(approachAt);
    expect(run.startedAt).toBeGreaterThan(armedAt);
    expect(run.startedAt).toBeLessThan(h.now());
    expect(client.take("race_gate")).toEqual({ raceId: LOOP.id, index: 0, at: null, split: null });
    expect(client.has("race_armed")).toBe(false);
    expect(client.command("helm_leave", {}).status).toBe("APPLIED");
    expect(client.take("race_ended")).toEqual({ raceId: LOOP.id, reason: "INTERACTION" });
    expect(shard().races.run(client.id)).toBeNull();
    expect(ship.pilotId).toBeNull();
    expect(shard().players.get(client.id)!.frame.id).toBe(`cabin:${shipId}`);
    expect(client.command("helm_leave", {})).toMatchObject({ status: "REJECTED", reason: "NOT_AT_HELM" });
  });

  test("opening the transporter list or a refused beam down keeps a run; a beam down ends it before the transfer", async () => {
    h = await startSystem();
    const { client, shipId } = await aboard(h, "Ada");
    client.dev("system.helm");
    const active = shard(), ship = active.ships.get(shipId)!, home: Vec3 = [...ship.state.position];
    active.races.arm(client.id, LOOP.id, h.now());
    const run = active.races.run(client.id), station = stationById(SOL, "FARADAY")!;
    client.dev("system.teleport", { position: add(station.position, [0, station.dock + 100, 0]), speed: 0 });
    expect(client.command("beam_down", { padId: "ARRIVALS_PAD" })).toMatchObject({ status: "REJECTED", reason: "NOT_DOCKED" });
    client.dev("system.teleport", { position: home, speed: 0 });
    fightShip(shard(), ship);
    expect(client.command("beam_down", { padId: "ARRIVALS_PAD" })).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
    shard().enemies.forget(ship.id);
    // Docked and out of a fight, the list opens unblocked by Interact or the panel; only a beam ends the run.
    expect(client.command("transport", {})).toMatchObject({ status: "APPLIED", navigation: { blocked: null } });
    expect(client.command("navigation", {}).status).toBe("APPLIED");
    expect(client.all("navigation").at(-1)).toMatchObject({ blocked: null });
    expect(client.command("beam_down", { padId: "MISSING" })).toMatchObject({ status: "REJECTED", reason: "PAD_LOCKED" });
    expect(active.races.run(client.id)).toEqual(run);
    expect(client.has("race_ended")).toBe(false);
    const receivedBefore = client.received.length;
    expect(client.command("beam_down", { padId: "ARRIVALS_PAD" }).status).toBe("APPLIED");
    expect(client.take("race_ended")).toEqual({ raceId: LOOP.id, reason: "INTERACTION" });
    expect(active.races.run(client.id)).toBeNull();
    expect(client.session!.shard).toEqual({ kind: "ZONE", id: "FARADAY_STATION" });
    expect(client.has("race_done")).toBe(false);
    const events = client.received.slice(receivedBefore).map(message => message.op);
    expect(events.indexOf("race_ended")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("shard_changed")).toBeGreaterThan(events.indexOf("race_ended"));
  });

  test("departing while armed drops the race and saves the current stopped pose", async () => {
    h = await startSystem();
    const { client, shipId } = await aboard(h, "Ada");
    client.dev("system.helm");
    const start = raceGates(LOOP)[0]!, beacon = beaconOf(LOOP), active = shard(), ship = active.ships.get(shipId)!;
    client.dev("system.teleport", { position: add(beacon, scale(start.normal, -50)), speed: 0 });
    expect(client.command("race_begin", { raceId: LOOP.id }).status).toBe("APPLIED");
    h.advance(500);
    const at: Vec3 = [...ship.state.position];
    client.close();
    expect(active.ships.has(shipId)).toBe(true);
    expect(active.races.run(client.id)).toBeNull();
    h.advance(10_000);
    expect(active.ships.has(shipId)).toBe(false);
    const saved = shipOf(h.db, client.id)!;
    expect(saved.state.position).toEqual(at);
    expect(saved.state.velocity).toEqual([0, 0, 0]);
    expect(saved.state.throttle).toBe(0);
  });

  test("leaving ends the run unpaid, and leaving again does nothing", async () => {
    h = await startSystem();
    const { client } = await aboard(h, "Ada");
    client.dev("system.helm");
    client.dev("system.teleport", { position: add(beaconOf(LOOP), scale(raceGates(LOOP)[0]!.normal, -50)), speed: 0 });
    expect(client.command("race_begin", { raceId: LOOP.id }).status).toBe("APPLIED");
    client.take("race_armed");
    expect(client.command("race_leave", {}).status).toBe("APPLIED");
    expect(client.take("race_ended")).toEqual({ raceId: LOOP.id, reason: "INTERACTION" });
    expect(shard().races.run(client.id)).toBeNull();
    expect(client.command("race_leave", {}).status).toBe("APPLIED");
    expect(client.has("race_ended")).toBe(false);
    expect(client.has("race_done")).toBe(false);
  });

  test("every finish pays work and only first gold pays milestones; nearby wingmates hear it without receiving pay", async () => {
    h = await startSystem();
    const { client: ada } = await aboard(h, "Ada", { level: 18 });
    const { client: bo } = await aboard(h, "Bo");
    ada.command("party_invite", { name: "bo" });
    bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId });
    ada.dev("system.helm");
    const finish = LOOP.gates.length - 1;
    const helm = new Helm(ada, (ms) => h.advance(ms));
    // Armed at the finish's approach: a second's run, gold.
    const fly = () => {
      ada.dev("system.race", { raceId: LOOP.id, gate: finish });
      helm.fly({ throttleUp: true }, 2000);
      return ada.take("race_done");
    };
    const first = fly();
    const credits = LOOP.credits;
    const bonusCredits = LOOP.bonuses.bronze.credits + LOOP.bonuses.silver.credits + LOOP.bonuses.gold.credits;
    const bonusXp = LOOP.bonuses.bronze.xp + LOOP.bonuses.silver.xp + LOOP.bonuses.gold.xp;
    expect(first).toMatchObject({ raceId: LOOP.id, medal: "GOLD", credits, xp: LOOP.xp, bonusCredits, bonusXp, byName: null });
    expect(Math.abs(first.ms - 1000)).toBeLessThan(10);
    const updates = ada.all("character_update");
    expect(updates.filter(u => u.credits !== undefined).at(-1)!.credits).toBe(credits + bonusCredits);
    expect(bo.take("race_done")).toMatchObject({ raceId: LOOP.id, ms: first.ms, byName: "Ada" });
    expect(bo.all("character_update").some(u => u.credits !== undefined && u.credits > 0)).toBe(false);
    // Again: ordinary completion pay, no first-medal credits or XP.
    expect(fly()).toMatchObject({ medal: "GOLD", credits, bonusCredits: 0, bonusXp: 0 });
    expect(shard().players.get(ada.id)!.character.credits).toBe(2 * credits + bonusCredits);
  });
});

describe("Sol's courses", () => {
  const stats = flightStats(CONTENT.ships[STARTER_HULL]!, []);
  /** The disc's points (rings of 32 every 1/8 of its radius): none within the hull's radius of a solid. */
  const discHits = (gate: Gate) => {
    const u = normalize(cross(gate.normal, Math.abs(gate.normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), v = cross(gate.normal, u);
    const hits: string[] = [];
    for (let ring = 0; ring <= 8; ring++) for (let k = 0; k < (ring ? 32 : 1); k++) {
      const a = k / 32 * 2 * Math.PI, r = ring / 8 * gate.radius;
      const p = add(gate.position, add(scale(u, Math.cos(a) * r), scale(v, Math.sin(a) * r)));
      SOL_WORLD.colliders(p, stats.radius + 1, c => { if (contact(p, stats.radius, c)) hits.push(p.map(Math.round).join(",")); });
    }
    return hits;
  };
  test("three courses, each gate's disc clear of every solid", () => {
    for (const race of SOL_RACES.values()) for (const [i, gate] of raceGates(race).entries())
      expect({ race: race.id, gate: i, hits: discHits(gate) }).toEqual({ race: race.id, gate: i, hits: [] });
  });
  test("every quest marker course's discs are clear of every solid", () => {
    for (const course of SOL_COURSES.values()) for (const [i, gate] of courseGates(course.id)!.entries())
      expect({ course: course.id, gate: i, hits: discHits(gate) }).toEqual({ course: course.id, gate: i, hits: [] });
  });
  test("a Warp never arrives on a race's beacon: each stands outside every arrival's spread by its reach", () => {
    for (const race of SOL_RACES.values()) for (const arrival of SOL.warpAnchors.values()) {
      const clear = distance(beaconOf(race), arrival.spread.center) - arrival.spread.radius;
      expect({ race: race.id, arrival: arrival.id, clear: clear > REACH.race.metres }).toEqual({ race: race.id, arrival: arrival.id, clear: true });
    }
  });
  test("Your Ship's first ring is straight off the nose of every ship that comes out at Ellis Yard", () => {
    const [first] = courseGates("ELLIS_RINGS")!, yard = stationById(SOL, "ELLIS_YARD")!;
    for (let seed = 0; seed < 50; seed++) {
      const pose = spreadPose(yard, random(seed)), nose = forwardOf(pose.orientation);
      expect({ seed, crosses: gateCrossing(first!, pose.position, add(pose.position, scale(nose, 1000))) !== null }).toEqual({ seed, crosses: true });
    }
  });

  {
    const race = LOOP, edge = REACH.race.metres;
    test(`${race.id} launches from rest at the beacon's forward interaction edge at stock top speed before the first ring`, async () => {
        h = await startSystem();
        const { client, shipId } = await aboard(h, "Ada");
        client.dev("system.helm");
        const gates = raceGates(race), start = gates[0]!;
        const beacon = raceBeaconPosition(start.position, gates[1]!.position, race.level);
        // Stay one micrometre inside the edge to avoid world-coordinate roundoff rejecting a diagonal boundary.
        const direction = normalize(sub(start.position, beacon)), launch = add(beacon, scale(direction, edge ? edge - 1e-6 : 0));
        client.dev("system.teleport", { position: launch, forward: direction, speed: 0 });
        // Let Ceres's launch transfer to its authoritative region before beginning.
        h.advance(100);
        const active = h.shard<SystemShard>(client.session!.shard), ship = active.ships.get(shipId)!;
        const helm = new Helm(client, ms => h.advance(ms));
        expect(speedOf(ship.state)).toBe(0);
        expect(ship.state.throttle).toBe(0);
        expect(client.command("race_begin", { raceId: race.id }).status).toBe("APPLIED");
        expect(client.take("race_armed")).toMatchObject({ raceId: race.id, gate: 0, startedAt: null });
        let atMaxBeforeCrossing = false, crossed = false;
        for (let elapsed = 0; elapsed < 10_000 && !crossed; elapsed += 100) {
          expect(active.races.run(client.id)).toEqual({ raceId: race.id, gate: 0, startedAt: null });
          expect(client.has("race_gate")).toBe(false);
          // Record full speed while still strictly before the plane, not on the crossing tick.
          if (Math.abs(speedOf(ship.state) - ship.stats.maxSpeed) < 1e-6) {
            expect(dot(sub(ship.state.position, start.position), start.normal)).toBeLessThan(0);
            atMaxBeforeCrossing = true;
          }
          const from: Vec3 = [...ship.state.position], fromAt = ship.stateAt;
          helm.fly({ throttleUp: true }, 100);
          expect(inFight(shard(), ship)).toBe(false);
          expect(ship.state.stun).toBe(0);
          const along = dot(sub(ship.state.position, launch), direction);
          // The pilot's attitude is flown at the wire's precision (1e-6): a straight launch holds to a millimetre.
          expect(distance(ship.state.position, add(launch, scale(direction, along)))).toBeLessThan(1e-3);
          const fraction = gateCrossing(start, from, ship.state.position);
          if (fraction === null) {
            expect(active.races.run(client.id)).toEqual({ raceId: race.id, gate: 0, startedAt: null });
            continue;
          }
          crossed = true;
          expect(atMaxBeforeCrossing).toBe(true);
          expect(speedOf(ship.state)).toBeCloseTo(ship.stats.maxSpeed, 6);
          const run = active.races.run(client.id)!;
          expect(run.gate).toBe(1);
          expect(run.startedAt).toBeCloseTo(fromAt + fraction * (ship.stateAt - fromAt), 6);
          expect(client.take("race_gate")).toEqual({ raceId: race.id, index: 0, at: null, split: null });
        }
        expect(crossed).toBe(true);
      });

  }
  {
    const race = SOL_RACES.get("GANTRY_NEEDLE")!;
    test(`${race.id} is flown end to end by a reactive autopilot and pays regardless of medal`, async () => {
      h = await startSystem();
      const { client, shipId } = await aboard(h, "Ada");
      client.dev("system.helm");
      const gates = raceGates(race), start = gates[0]!;
      client.dev("system.teleport", { position: beaconOf(race), forward: start.normal, speed: 0 });
      // Teleportation hands the ship to the course's region on the next server tick.
      h.advance(100);
      expect(client.command("race_begin", { raceId: race.id }).status).toBe("APPLIED");
      const active = h.shard<SystemShard>(client.session!.shard), ship = active.ships.get(shipId)!;
      const helm = new Helm(client, (ms) => h.advance(ms));
      for (let t = 0; t < race.expectedSeconds * 20 && !client.has("race_done"); t++) {
        const next = gates[active.races.run(client.id)?.gate ?? 0]!, aim = normalize(sub(next.position, helm.state.position));
        // A gate more than 35° off the nose is behind a turn tighter than full speed can make: ease off for it, as a
        // pilot does, rather than circle it.
        const ahead = dot(forwardOf(helm.state.orientation), aim) > Math.cos(35 * Math.PI / 180);
        helm.fly({ ...steerToward(helm.state, aim), throttleUp: ahead, throttleDown: !ahead }, 100);
      }
      const done = client.take("race_done");
      expect(client.all("race_gate").map(g => g.index)).toEqual(gates.map((_, i) => i));
      expect(done.credits).toBe(race.credits);
      expect(distance(ship.state.position, gates.at(-1)!.position)).toBeLessThan(500);
    });
  }
});
