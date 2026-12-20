// The route a captain takes through the authored quests and what it earns and costs in time: the basis of the level
// table (rules.ts `PROGRESSION`). One captain keeps a whole quest log and always does the nearest thing it offers, so
// quests sharing a camp or a trip are done together, as a player does them.
import { CONTENT, type Objective, type Quest, type SpawnPoint, type Vec3 as GroundVec3 } from "../../src/shared/content";
import { regionOf } from "../../src/shared/deep-space";
import { SOL_SPAWNS } from "../../src/shared/fight";
import { contact, distance, lookRotation, normalize, scale, sub, type FlightState, type Vec3 } from "../../src/shared/flight";
import { flightPathState, warpRide } from "../../src/shared/flight-path";
import { RUN_SPEED } from "../../src/shared/ground";
import { SOL_MINEABLES } from "../../src/shared/mining";
import { objectiveOpen, spaceAnchor, wantsEnemy } from "../../src/shared/quests";
import { courseGates, raceSeconds, SOL_RACES } from "../../src/shared/race";
import { enemyStats, INCOME, incomePerHour, levelAt, levelThreshold, PROGRESSION, WORK_SECONDS } from "../../src/shared/rules";
import { ordinaryKillXp, ttkTargetSeconds } from "../../src/shared/power";
import { RANKS } from "../../src/shared/ranks";
import { SOL, SOL_WORLD, stationById, stationOfZone } from "../../src/shared/space";
import { WARP } from "../../src/shared/warp";
import { expectedShip } from "./expected";

/**
 * Printed allowances, seconds: simple, fixed and deliberately round. A ground kill is its level's target fight plus
 * `loot`, and `betweenKills` to the next in the same camp (a breath and the walk), so kills in a camp come about 16 s
 * apart at the first levels, as they did in recorded play; a ship kill about 20 s after the last, likewise. Talking
 * takes no time: accepting and handing in are instant for a captain who does not stop to read.
 */
const PACE = {
  walkFactor: 1.3, beam: 10, dock: 15, interactExtra: 3, trainingHit: 1.5,
  loot: 3, betweenKills: 5, primeRest: 30, shipKill: 20, rock: 30,
} as const;
/** How many levels above itself a captain takes a quest on the route; harder work waits for a later visit. */
const ACCEPT_ABOVE = 1;
export const ROUTE_ASSUMPTIONS = [
  `One captain with a full quest log does the nearest thing it offers next: accept, an open objective, or a hand-in. It takes a quest only within ${ACCEPT_ABOVE} level of its own, as a player leaves harder work for later, unless nothing else is left; then it takes the lowest offered. Quests wanting the same enemies share their kills; quests out the same way share the trip.`,
  `Walking: straight line x${PACE.walkFactor} at run speed ${RUN_SPEED} m/s. Beaming up or down ${PACE.beam} s, docking ${PACE.dock} s. Talking, accepting and handing in take no time.`,
  "Flight: straight line at the top speed expected at the captain's level. Warp wherever it is quicker: always to another region's arrival, and Quick Warp to the ship's own region's arrival when flying on from there beats flying straight.",
  `Ground fights: the level's target kill time (a Prime's twice it) + ${PACE.loot} s loot, ${PACE.betweenKills} s to the next kill in the camp, ${PACE.primeRest} s rest after a Prime. A chance drop needs its expected kills. No extra pulls, defeats or waits for a respawn.`,
  `Space: ${PACE.shipKill} s per ship kill, ${PACE.rock} s per rock broken and scooped, a race at its lap for the ship expected at the captain's level. Interactions: their channel + ${PACE.interactExtra} s. Training targets: ${PACE.trainingHit} s per landed hit.`,
  "A found-item quest begins on the kill its item is expected by, among kills the route makes anyway; only once nothing else is left does the captain go hunting for it.",
];

export type XpSource = "quest" | "kill" | "work";
/** One XP award along a route: the level the captain held when it landed and the route's clock then, seconds. */
export interface XpAward { source: XpSource; xp: number; level: number; at: number }
export interface RouteStep {
  quest: string; level: number;
  /** The captain's level when the quest was accepted and when it was handed in. */
  acceptLevel: number; turnInLevel: number;
  /** The route's clock at each, seconds. */
  acceptedAt: number; turnedInAt: number;
  /** XP held after the hand-in. */
  totalXp: number;
}
export interface Route {
  /** Quests in the order they were handed in. */
  steps: RouteStep[];
  xp: number; seconds: number; awards: XpAward[];
  /** `other`: interactions, docking, beaming, mining and races. */
  time: { walk: number; fly: number; fight: number; other: number };
  kills: { ground: number; space: number };
  /**
   * Credits the route pays, by the level the captain held when each landed (index 0 unused): hand-ins, each kill at
   * its level's ordinary kill times its rank's pay, and race purses. Ore goes to the quests that ask for it.
   */
  earned: number[];
}

type Where = { kind: "GROUND"; zone: string; at: GroundVec3 } | { kind: "SPACE"; at: Vec3; docked: string | null };
type Destination = { kind: "GROUND"; zone: string; at: GroundVec3 } | { kind: "SPACE"; at: Vec3 } | { kind: "DOCK"; station: string };
interface Leg { walk: number; fly: number; other: number; where: Where }

function groundSpot(zone: string, target: string): GroundVec3 {
  const z = CONTENT.zones[zone]!;
  const spot = z.npcs.find(({ npc }) => npc === target)?.position ?? z.interactables.find(({ id }) => id === target)?.position
    ?? z.training?.find(({ id }) => id === target)?.position ?? z.containers.find(({ id }) => id === target)?.position
    ?? z.cabinets?.find(({ id }) => id === target)?.position
    ?? z.spawns.find(({ enemy }) => enemy === target)?.points[0]?.approach ?? z.areas.find(({ id }) => id === target)?.anchor;
  if (!spot) throw new Error(`${zone}: no position for ${target}`);
  return spot;
}
const npcSpot = (npc: string): Destination => {
  const zone = CONTENT.npcs[npc]!.zone;
  return { kind: "GROUND", zone, at: groundSpot(zone, npc) };
};
const walkSeconds = (from: GroundVec3, to: GroundVec3) => Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) * PACE.walkFactor / RUN_SPEED;

/** `position`, then points about it at growing distances, each only where a ship flies clear of every solid: a rock's or a hull's own centre is no place to Warp from. */
function* clearAbout(position: Vec3, clearance: number): Generator<Vec3> {
  for (let metres = 0; metres <= 3200; metres = metres ? metres * 2 : 100) {
    for (const [x, y, z] of metres ? [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const : [[0, 0, 0]] as const) {
      const at: Vec3 = [position[0] + x * metres, position[1] + y * metres, position[2] + z * metres];
      let clear = true;
      SOL_WORLD.colliders(at, clearance, collider => { if (contact(at, clearance, collider)) clear = false; });
      if (clear) yield at;
    }
  }
}
const rides = new Map<string, { seconds: number; end: Vec3 } | null>();
/**
 * Warp from about `from` at full speed to `region`'s arrival: its seconds, the flight to a clear start among them, and
 * where it drops out; null where none can be ridden. A ride knocked out short of something is taken up again from
 * where it left the captain.
 */
function warpLeg(from: Vec3, region: string, level: number): { seconds: number; end: Vec3 } | null {
  const point = SOL.warpAnchors.get(region);
  if (!point) return null;
  const { flight } = expectedShip(level), key = `${from.join(",")}:${region}:${JSON.stringify(flight)}`;
  const known = rides.get(key);
  if (known !== undefined) return known;
  const ridden = (at: Vec3): { seconds: number; end: Vec3 } | null => {
    const direction = normalize(sub(point.spread.center, at));
    const state: FlightState = { position: at, orientation: lookRotation(direction), velocity: scale(direction, flight.maxSpeed),
      spin: [0, 0, 0], drift: [0, 0, 0], throttle: 1, stun: 0 };
    try {
      const { route, seconds } = warpRide(SOL, state, region, flight, SOL_WORLD, regionOf(SOL, at).id === region ? "QUICK" : "AIMED");
      const end = flightPathState({ kind: "WARP", route, originId: "", destinationId: region, startedAt: 0, arrivesAt: seconds * 1000 }, seconds * 1000).position;
      return distance(end, at) < 1 ? null : { seconds, end };
    } catch {
      return null;
    }
  };
  let ride: { seconds: number; end: Vec3 } | null = null, tried = 0;
  for (const start of clearAbout(from, flight.radius + flight.keel + 2)) {
    let at = start, seconds = distance(from, start) / flight.maxSpeed;
    for (let again = 0; again < 4 && distance(at, point.spread.center) > point.spread.radius; again++) {
      const next = ridden(at);
      if (!next) break;
      seconds += next.seconds;
      at = next.end;
    }
    if (at !== start) { ride = { seconds, end: at }; break; }
    if (++tried >= 8) break;
  }
  rides.set(key, ride);
  return ride;
}
/** Seconds to fly `from` to `to` as a captain of `level` does: by Warp to `to`'s region's arrival where that is quicker, always from another region. */
function flightSeconds(from: Vec3, to: Vec3, level: number): number {
  const speed = expectedShip(level).flight.maxSpeed, flown = distance(from, to) / speed;
  const region = regionOf(SOL, to).id, home = regionOf(SOL, from).id === region;
  const point = SOL.warpAnchors.get(region);
  if (!point || home && distance(from, point.spread.center) <= WARP.quickMinimum) return flown;
  const ride = warpLeg(from, region, level);
  if (!ride) return flown;
  const warped = ride.seconds + distance(ride.end, to) / speed;
  return home ? Math.min(flown, warped) : warped;
}

function travel(from: Where, to: Destination, level: number): Leg {
  const leg: Leg = { walk: 0, fly: 0, other: 0, where: from };
  const walk = (at: GroundVec3) => {
    const here = leg.where as Extract<Where, { kind: "GROUND" }>;
    leg.walk += walkSeconds(here.at, at);
    leg.where = { ...here, at };
  };
  if (leg.where.kind === "GROUND" && (to.kind !== "GROUND" || to.zone !== leg.where.zone)) {
    const zone = CONTENT.zones[leg.where.zone]!, here = leg.where.at, station = stationOfZone(SOL, zone.id)!;
    walk(zone.pads.reduce((best, pad) => walkSeconds(here, pad.position) < walkSeconds(here, best.position) ? pad : best).position);
    leg.other += PACE.beam;
    leg.where = { kind: "SPACE", at: [...station.spread.center], docked: station.id };
  }
  if (leg.where.kind === "SPACE") {
    const station = to.kind === "GROUND" ? stationOfZone(SOL, to.zone)! : to.kind === "DOCK" ? stationById(SOL, to.station)! : null;
    if (!station) {
      leg.fly += flightSeconds(leg.where.at, (to as Extract<Destination, { kind: "SPACE" }>).at, level);
      leg.where = { kind: "SPACE", at: (to as Extract<Destination, { kind: "SPACE" }>).at, docked: null };
    } else if (leg.where.docked !== station.id) {
      leg.fly += flightSeconds(leg.where.at, station.spread.center, level);
      leg.other += PACE.dock;
      leg.where = { kind: "SPACE", at: [...station.spread.center], docked: station.id };
    }
    if (to.kind === "GROUND") {
      leg.other += PACE.beam;
      leg.where = { kind: "GROUND", zone: to.zone, at: CONTENT.zones[to.zone]!.pads.find(({ main }) => main)!.position };
    }
  }
  if (to.kind === "GROUND") walk(to.at);
  return leg;
}

interface CampPoint { enemy: string; point: SpawnPoint }
/** The ground spawn points an objective's kills come from: its enemies', a Prime, an elite or a boss only where it is the objective's own. */
function groundPoints(zone: string, wanted: (enemy: string) => boolean, own: readonly string[]): CampPoint[] {
  return CONTENT.zones[zone]!.spawns.filter(({ enemy }) => wanted(enemy) && (CONTENT.enemies[enemy]!.rank === "NORMAL" || own.includes(enemy)))
    .flatMap(({ enemy, points }) => points.map(point => ({ enemy, point })));
}
const dropSource = (objective: Objective) => objective.kind === "GET" && objective.source?.kind === "DROP" ? objective.source : null;
const killWork = (objective: Objective) => objective.kind === "DEFEAT" || !!dropSource(objective);
/** The patrol a space objective's kills come from: its enemy's at the objective's place, else its enemy's anywhere. */
function patrolOf(objective: Objective) {
  const enemies = dropSource(objective)?.enemies ?? [objective.target], place = SOL.waypoints.get(objective.place.target);
  const theirs = SOL_SPAWNS.filter(spawn => enemies.includes(spawn.enemyId));
  return theirs.find(spawn => place?.activities.some(activity => activity.kind === "COMBAT" && activity.spawnId === spawn.id)) ?? theirs[0] ?? null;
}
/** The rocks a mining objective breaks at its place: its rock source's ore in the fields and caches the place gathers from. */
function rocksOf(objective: Objective) {
  const ore = objective.source?.kind === "ROCK" ? objective.source.ore : null;
  const place = SOL.waypoints.get(objective.place.target);
  if (!ore || !place) return [];
  return [...SOL_MINEABLES.values()].filter(rock => rock.ore === ore && place.activities.some(activity =>
    activity.kind === "GATHERING" && ("fieldId" in activity ? activity.fieldId : activity.cacheId) === rock.sourceId));
}

type Candidate =
  | { kind: "TURN_IN" | "ACCEPT" | "HUNT"; quest: Quest; to: Destination }
  | { kind: "WORK"; quest: Quest; objective: Objective; to: Destination };
const ORDER = { TURN_IN: 0, ACCEPT: 1, WORK: 2, HUNT: 3 } as const;
const MET = 1e-9;

/**
 * The route through every authored quest, or the story's alone (`optional: false`), from the first giver's side.
 * No grinding, exploring or racing beyond what the quests ask.
 */
export function walkRoute({ optional = true } = {}): Route {
  const quests = CONTENT.questList.filter(quest => optional || !quest.optional);
  const first = quests.find(quest => quest.giver)!, startZone = CONTENT.npcs[first.giver!]!.zone;
  let where: Where = { kind: "GROUND", zone: startZone, at: CONTENT.zones[startZone]!.start?.position ?? groundSpot(startZone, first.giver!) };
  let xp = 0, clock = 0;
  const time = { walk: 0, fly: 0, fight: 0, other: 0 }, kills = { ground: 0, space: 0 };
  const awards: XpAward[] = [], steps: RouteStep[] = [], earned: number[] = Array(PROGRESSION.levelCap + 1).fill(0);
  const completed = new Set<string>(), active = new Map<string, Record<string, number>>();
  const accepted = new Map<string, { level: number; at: number }>(), found = new Map<string, number>();
  const spend = (bucket: keyof typeof time, seconds: number) => { time[bucket] += seconds; clock += seconds; };
  const gain = (source: XpSource, amount: number) => {
    if (!amount) return;
    awards.push({ source, xp: amount, level: levelAt(xp), at: clock });
    xp += amount;
  };
  const pay = (credits: number) => { earned[levelAt(xp)]! += credits; };
  const accept = (quest: Quest) => {
    active.set(quest.id, {});
    accepted.set(quest.id, { level: levelAt(xp), at: clock });
  };
  const open = (quest: Quest, objective: Objective) => {
    const progress = active.get(quest.id)!;
    return (progress[objective.id] ?? 0) < objective.count - MET && objectiveOpen(quest, objective, progress);
  };
  const credit = (quest: Quest, objective: Objective, amount: number) => {
    const progress = active.get(quest.id)!, now = (progress[objective.id] ?? 0) + amount;
    progress[objective.id] = now >= objective.count - MET ? objective.count : now;
  };
  /** Everything a kill of `enemy` in `place` still serves: open objectives of the log, and found-item quests yet to begin. */
  const served = (enemy: string, place: "GROUND" | "SPACE", zone?: string) => ({
    objectives: quests.flatMap(quest => active.has(quest.id) ? quest.objectives.filter(objective => objective.place.kind === place
      && (objective.place.kind !== "GROUND" || objective.place.zone === zone) && killWork(objective) && wantsEnemy(objective, enemy)
      && open(quest, objective)).map(objective => ({ quest, objective })) : []),
    starters: quests.filter(quest => quest.starter && !active.has(quest.id) && !completed.has(quest.id)
      && quest.prerequisites.every(id => completed.has(id))
      && (quest.starter.enemies.includes(enemy) || quest.starter.enemies.includes(CONTENT.enemies[enemy]?.family ?? ""))),
  });
  const killed = (enemy: string, place: "GROUND" | "SPACE", zone: string | undefined, amount: number, level: number) => {
    const { objectives, starters } = served(enemy, place, zone);
    kills[place === "GROUND" ? "ground" : "space"]++;
    pay(incomePerHour(level) / INCOME.killsPerHour * RANKS[(place === "GROUND" ? CONTENT.enemies : CONTENT.spaceEnemies)[enemy]!.rank].pay);
    gain("kill", amount);
    for (const { quest, objective } of objectives) credit(quest, objective, (dropSource(objective)?.percent ?? 100) / 100);
    for (const quest of starters) {
      const drops = (found.get(quest.id) ?? 0) + (quest.starter!.percent ?? 100) / 100;
      found.set(quest.id, drops);
      if (drops >= 1 - MET) accept(quest);
    }
  };
  /** Fight through a ground camp until nothing in the log, and no found item, wants its enemies. */
  const fightGround = (zone: string, points: readonly CampPoint[]) => {
    const wanted = (enemy: string) => { const { objectives, starters } = served(enemy, "GROUND", zone); return objectives.length + starters.length > 0; };
    for (let n = 0, fought = 0; points.some(({ enemy }) => wanted(enemy)); n++) {
      const { enemy, point } = points[n % points.length]!;
      if (!wanted(enemy)) continue;
      const rank = CONTENT.enemies[enemy]!.rank;
      if (fought++) spend("fight", PACE.betweenKills);
      spend("fight", ttkTargetSeconds(point.level) * RANKS[rank].kill + PACE.loot);
      killed(enemy, "GROUND", zone, enemyStats(CONTENT.enemies[enemy]!, point.level).xp, point.level);
      if (rank === "PRIME") spend("fight", PACE.primeRest);
      where = { kind: "GROUND", zone, at: point.approach };
    }
  };
  const fightSpace = (enemy: string) => {
    const wanted = () => { const { objectives, starters } = served(enemy, "SPACE"); return objectives.length + starters.length > 0; };
    while (wanted()) {
      spend("fight", PACE.shipKill);
      killed(enemy, "SPACE", undefined, CONTENT.spaceEnemies[enemy]!.xp, CONTENT.spaceEnemies[enemy]!.level);
    }
  };
  const destination = (objective: Objective): Destination => {
    const place = objective.place;
    if (place.kind === "GROUND") {
      if (killWork(objective)) {
        const own = dropSource(objective)?.enemies ?? [objective.target];
        return { kind: "GROUND", zone: place.zone, at: groundPoints(place.zone, enemy => wantsEnemy(objective, enemy), own)[0]!.point.approach };
      }
      const container = objective.kind === "GET" && objective.source?.kind === "CONTAINER" ? objective.source.container : null;
      return { kind: "GROUND", zone: place.zone, at: groundSpot(place.zone, container ?? place.target) };
    }
    if (objective.target === `${place.target}:DOCK`) return { kind: "DOCK", station: place.target };
    if (killWork(objective)) return { kind: "SPACE", at: patrolOf(objective)!.position };
    return { kind: "SPACE", at: rocksOf(objective)[0]?.rock.position ?? spaceAnchor(objective)! };
  };
  const work = (quest: Quest, objective: Objective) => {
    const place = objective.place, level = levelAt(xp);
    if (place.kind === "GROUND") {
      if (killWork(objective)) {
        fightGround(place.zone, groundPoints(place.zone, enemy => wantsEnemy(objective, enemy), dropSource(objective)?.enemies ?? [objective.target]));
        return;
      }
      if (objective.kind === "HIT") spend("fight", objective.count * PACE.trainingHit);
      else if (objective.kind === "USE") spend("other", WORK_SECONDS + PACE.interactExtra);
      // An arcade goal: about a minute and a half of play for each.
      else if (objective.kind === "SCORE") spend("other", objective.count * 90);
      else if (objective.kind === "GET" && objective.source?.kind === "CONTAINER") {
        const container = objective.source.container, find = CONTENT.zones[place.zone]!.containers.find(({ id }) => id === container)!;
        if (find.others) {
          // A scattered find: an opening at each place, and the walk from each to the next.
          const places = [find, ...find.others].slice(0, objective.count);
          spend("other", places.length * (WORK_SECONDS + PACE.interactExtra));
          places.slice(1).forEach((to, k) => spend("walk", walkSeconds(places[k]!.position, to.position)));
        } else {
          // One opening gives every item the log wants from it.
          spend("other", WORK_SECONDS + PACE.interactExtra);
          for (const other of quests) if (active.has(other.id)) for (const o of other.objectives)
            if (o.kind === "GET" && o.source?.kind === "CONTAINER" && o.source.container === container && open(other, o)) credit(other, o, o.count);
        }
      }
      credit(quest, objective, objective.count);
      return;
    }
    if (objective.activity === "RACE") {
      const course = SOL_RACES.get(objective.target)!;
      spend("other", raceSeconds(course, level));
      pay(course.credits);
      gain("work", course.xp);
    } else if (objective.sequence) {
      const speed = expectedShip(level).flight.maxSpeed;
      for (const gate of courseGates(place.target)!) {
        spend("fly", distance((where as Extract<Where, { kind: "SPACE" }>).at, gate.position) / speed);
        where = { kind: "SPACE", at: gate.position, docked: null };
      }
    } else if (killWork(objective)) {
      fightSpace(patrolOf(objective)!.enemyId);
      return;
    } else if (objective.kind === "GET") {
      // A rock's own item: one a rock. Ore and salvage: every fragment of each rock broken.
      const rocks = rocksOf(objective), whole = objective.source?.kind === "ROCK";
      for (let n = 0, held = 0; rocks.length && held < objective.count; n++) {
        const rock = rocks[n % rocks.length]!;
        spend("other", PACE.rock);
        gain("work", rock.xp * rock.fragments);
        held += whole ? 1 : rock.fragments;
      }
    }
    credit(quest, objective, objective.count);
  };
  const hunt = (quest: Quest): { to: Destination; fight: () => void } => {
    const enemies = quest.starter!.enemies, patrol = SOL_SPAWNS.find(spawn => enemies.includes(spawn.enemyId));
    if (patrol) return { to: { kind: "SPACE", at: patrol.position }, fight: () => fightSpace(patrol.enemyId) };
    const wanted = (enemy: string) => enemies.includes(enemy) || enemies.includes(CONTENT.enemies[enemy]!.family ?? "");
    const zone = Object.values(CONTENT.zones).find(zone => zone.spawns.some(({ enemy }) => wanted(enemy)))!;
    const points = groundPoints(zone.id, wanted, enemies);
    return { to: { kind: "GROUND", zone: zone.id, at: points[0]!.point.approach }, fight: () => fightGround(zone.id, points) };
  };

  for (let turn = 0; ; turn++) {
    if (turn > 10_000) throw new Error("route does not end");
    const candidates: Candidate[] = [], above: Quest[] = [], level = levelAt(xp);
    for (const quest of quests) {
      if (completed.has(quest.id)) continue;
      const progress = active.get(quest.id);
      if (!progress) {
        if (!quest.giver || !quest.prerequisites.every(id => completed.has(id))) continue;
        if (quest.level <= level + ACCEPT_ABOVE) candidates.push({ kind: "ACCEPT", quest, to: npcSpot(quest.giver) });
        else above.push(quest);
      } else if (quest.objectives.every(({ id, count }) => (progress[id] ?? 0) >= count)) candidates.push({ kind: "TURN_IN", quest, to: npcSpot(quest.turnIn) });
      else for (const objective of quest.objectives) if (open(quest, objective)) candidates.push({ kind: "WORK", quest, objective, to: destination(objective) });
    }
    // With nothing at its level left, the captain takes the lowest work offered rather than stop.
    const lowest = Math.min(...above.map(quest => quest.level));
    if (!candidates.length) for (const quest of above) if (quest.level === lowest) candidates.push({ kind: "ACCEPT", quest, to: npcSpot(quest.giver!) });
    if (!candidates.length) {
      const lost = quests.find(quest => quest.starter && !active.has(quest.id) && !completed.has(quest.id) && quest.prerequisites.every(id => completed.has(id)));
      if (!lost) break;
      candidates.push({ kind: "HUNT", quest: lost, to: hunt(lost).to });
    }
    const next = candidates.map(candidate => ({ candidate, leg: travel(where, candidate.to, level) }))
      .map(option => ({ ...option, seconds: option.leg.walk + option.leg.fly + option.leg.other }))
      .reduce((best, option) => option.seconds < best.seconds - 1e-6
        || Math.abs(option.seconds - best.seconds) <= 1e-6 && ORDER[option.candidate.kind] < ORDER[best.candidate.kind] ? option : best);
    spend("walk", next.leg.walk); spend("fly", next.leg.fly); spend("other", next.leg.other);
    where = next.leg.where;
    const { candidate } = next, quest = candidate.quest;
    if (candidate.kind === "ACCEPT") accept(quest);
    else if (candidate.kind === "WORK") work(quest, candidate.objective);
    else if (candidate.kind === "HUNT") hunt(quest).fight();
    else {
      const taken = accepted.get(quest.id)!, turnInLevel = levelAt(xp);
      pay(quest.rewards.credits);
      gain("quest", quest.rewards.xp);
      active.delete(quest.id);
      completed.add(quest.id);
      steps.push({ quest: quest.id, level: quest.level, acceptLevel: taken.level, turnInLevel, acceptedAt: taken.at, turnedInAt: clock, totalXp: xp });
    }
  }
  return { steps, xp, seconds: clock, awards, time, kills, earned };
}

/** The route's clock, seconds, when it first holds `xp`; null where it never does. */
export function secondsAt(route: Route, xp: number): number | null {
  let held = 0;
  for (const award of route.awards) if ((held += award.xp) >= xp) return award.at;
  return xp <= 0 ? 0 : null;
}
/** Minutes a route spends at `level`, from reaching it to the next; `partial` where the route ends inside it. Null where it never reaches it. */
export function levelSpan(route: Route, level: number): { minutes: number; at: number; partial: boolean } | null {
  const from = secondsAt(route, levelThreshold(level)), next = secondsAt(route, levelThreshold(level + 1));
  if (from === null) return null;
  return { minutes: ((next ?? route.seconds) - from) / 60, at: from / 60, partial: next === null };
}
/** XP an hour of fighting on-level ground enemies and nothing else: a kill, its loot and the walk to the next. */
export const groundGrindXpPerHour = (level: number) =>
  ordinaryKillXp(level) * 3600 / (ttkTargetSeconds(level) + PACE.loot + PACE.betweenKills);
