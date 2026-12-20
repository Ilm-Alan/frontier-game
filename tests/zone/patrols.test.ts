import { afterEach, describe, expect, test } from "bun:test";
import { ENEMY_AGGRO } from "../../src/shared/enemy-aggro";
import type { ZoneShard } from "../../src/server/zone/shard";
import { worldFor } from "../../src/server/zone/world";
import { patrolWalk, roundStop } from "../../src/server/zone/patrol";
import { RUNNER_STORY, sampleTrack, STORIES } from "../../src/shared/crew-stories";
import { CONTENT, type SpawnPoint } from "../../src/shared/content";
import type { Vec3 } from "../../src/shared/protocol";
import { quatYaw } from "../../src/shared/protocol/entities";
import { bodyDistance, combatRadius, ENEMY_SPEED } from "../../src/shared/rules";
import { RADIUS } from "../../src/shared/ground";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { standAt } from "../harness/zone";

const ZONE = CONTENT.zones.FARADAY_STATION!;
const { navigation } = worldFor(ZONE);
const PATROLS = ZONE.spawns.flatMap(spawn => spawn.points.filter(point => point.patrol).map(point => ({ spawn, point })));
/** How near a patrol comes to an NPC's post: as near as a spawn may stand. */
const NPC_CLEARANCE = 4;
/** How near a patrol comes to anywhere the crew walks or carries something: two bodies and a step between. */
const CREW_CLEARANCE = 1.5;

const flat = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);
/** A point's rounds as the server walks them: from its spawn point, each walk to the next stop it rests at, once round. */
function rounds(point: SpawnPoint) {
  const patrol = point.patrol!, home = [...point.position] as Vec3, count = patrol.stops.length + 1, seen = new Set<number>();
  const walks: { from: Vec3; to: Readonly<Vec3>; path: Vec3[] }[] = [];
  for (let at = home, next = 1; ;) {
    const walk = patrolWalk(navigation, at, patrol, home, point.yaw, next);
    walks.push({ from: at, to: roundStop(patrol, home, point.yaw, walk.bound).position, path: walk.path });
    if (seen.has(walk.bound)) return walks;
    seen.add(walk.bound);
    at = walk.path.at(-1) ?? at;
    next = (walk.bound + 1) % count;
  }
}
/** Every quarter metre along a point's rounds. */
function trodden(point: SpawnPoint): Vec3[] {
  const out: Vec3[] = [];
  for (const { from, path } of rounds(point)) {
    let at = from;
    for (const next of path) {
      const steps = Math.max(1, Math.ceil(flat(at, next) / 0.25));
      for (let k = 0; k <= steps; k++) out.push(at.map((v, i) => v + (next[i]! - v) * k / steps) as Vec3);
      at = next;
    }
  }
  return out;
}
/** Fixed scheduled crew stay clear of patrol envelopes. */
const CREW = STORIES.flatMap(story => [...story.members.filter(member => member.id !== "sprinter"), ...story.props].flatMap(({ track }) =>
  Array.from({ length: Math.ceil(story.period * 4) }, (_, i) => sampleTrack(track, i / 4, story.period).at)));
/** The runner stops for nobody, so she passes every robot's rounds with her body, a step and its body between. */
const RUNNER = RUNNER_STORY.members[0]!.track, RUNNER_BODY = 0.45, RUNNER_SPACE = 0.12;
const RUNNER_PASSES = Array.from({ length: Math.ceil(RUNNER_STORY.period / 0.04) }, (_, i) => sampleTrack(RUNNER, i * 0.04, RUNNER_STORY.period).at);

describe("Faraday's patrols", () => {
  test("every leg is walked on supported floor and every stop is reached", () => {
    for (const { point } of PATROLS) {
      for (const { from, to, path } of rounds(point)) {
        expect(flat(path.at(-1) ?? from, to), `${point.id}: ${from} → ${to}`).toBeLessThan(0.3);
        let at = from;
        for (const next of path) {
          expect(navigation.walkSegment(at, next), `${point.id}: ${at} → ${next}`).toBe(true);
          at = next;
        }
        expect(navigation.walkable([...to]), `${point.id}: stop ${to}`).toBe(true);
        expect(navigation.floorUnder([...to]), `${point.id}: stop ${to} on the floor`).toBeCloseTo(to[1]);
      }
    }
  });

  test("the rounds keep clear of every NPC's post, every fixed crew walk and the runner's circuit", () => {
    for (const { spawn, point } of PATROLS) {
      const walked = trodden(point);
      for (const { npc, position } of ZONE.npcs)
        expect(Math.min(...walked.map(at => flat(at, position))), `${point.id}: ${npc}`).toBeGreaterThan(NPC_CLEARANCE);
      let nearest = Infinity;
      for (const at of walked) for (const crew of CREW) nearest = Math.min(nearest, flat(at, crew));
      expect(nearest, `${point.id}: the crew`).toBeGreaterThan(CREW_CLEARANCE);
      let runner = Infinity;
      for (const at of walked) for (const passing of RUNNER_PASSES) runner = Math.min(runner, flat(at, passing));
      expect(runner, `${point.id}: the runner`).toBeGreaterThan(RUNNER_BODY + RUNNER_SPACE + combatRadius({ kind: "ENEMY", enemyId: spawn.enemy }));
    }
  });

  test("Old Hoist walks the ring round the Heart", () => {
    const { point } = PATROLS.find(({ spawn }) => spawn.enemy === "OLD_HOIST")!;
    const heart = ZONE.interactables.find(({ id }) => id === "REACTOR_CORE")!.position;
    const walked = trodden(point);
    // Round the cradle on its walkway: never through the middle, never out among the pumps.
    for (const at of walked) expect(flat(at, heart), `${at}`).toBeGreaterThan(5.5);
    for (const at of walked) expect(flat(at, heart), `${at}`).toBeLessThan(7);
    // Round the whole of it: every quarter of the ring.
    expect(new Set(walked.map(at => Math.floor((Math.atan2(at[0] - heart[0], at[2] - heart[2]) + Math.PI) / (Math.PI / 2)) % 4)).size).toBe(4);
  });
});

describe("the server walks them", () => {
  let h: Harness;
  afterEach(() => h?.stop());
  const bot = (zone: ZoneShard, pointId: string) => [...zone.encounters.bots.values()].find(b => b.spawn.slot.id.endsWith(`:${pointId}`))!;

  test("a patrol walks its rounds stop by stop, turned onto each leg before it sets off, and comes back to its spawn point", async () => {
    h = await startGame();
    const client = await h.newPlayer("Ada"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
    standAt(h, client, [0, 0, 6]);
    const drone = bot(zone, "recovery-drone-charger"), patrol = drone.spawn.slot.patrol!;
    const stops = [...patrol.stops.map(stop => stop.position), drone.home];
    let next = 0, moving = 0;
    for (let t = 0; t < 90_000 && next < stops.length; t += 100) {
      h.advance(100);
      const { position, velocity, orientation } = drone.entity.motion, speed = Math.hypot(velocity[0], velocity[2]);
      expect(drone.entity.state).toBe("IDLE");
      expect(speed).toBeLessThanOrEqual(ENEMY_SPEED.walk + 1e-6);
      if (speed > 0.1) {
        moving++;
        const off = Math.atan2(velocity[0], velocity[2]) - quatYaw(orientation);
        expect(Math.abs(Math.atan2(Math.sin(off), Math.cos(off))), `walking sideways at ${position}`).toBeLessThan(0.15);
      }
      if (flat(position, stops[next]!) < 0.05) next++;
    }
    expect(next).toBe(stops.length);
    expect(moving).toBeGreaterThan(0);
  });

  test("Old Hoist walks round its ring without stopping, resting only where it looks the cradle over", async () => {
    h = await startGame();
    const client = await h.newPlayer("Ada"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
    standAt(h, client, [0, 0, 6]);
    const hoist = bot(zone, "old-hoist"), patrol = hoist.spawn.slot.patrol!;
    const looks = patrol.stops.filter(stop => stop.pause).map(stop => stop.position), heart: Vec3 = [0, 0, -108];
    const quarters = new Set<number>();
    let moving = 0;
    // About two laps: 16 s of walking each, and 15 s turning to the cradle, looking and turning away.
    for (let t = 0; t < 60_000; t += 100) {
      h.advance(100);
      const { position, velocity, orientation } = hoist.entity.motion, speed = Math.hypot(velocity[0], velocity[2]);
      expect(hoist.entity.state).toBe("IDLE");
      quarters.add(Math.floor((Math.atan2(position[0] - heart[0], position[2] - heart[2]) + Math.PI) / (Math.PI / 2)) % 4);
      if (speed > 0.1) {
        moving++;
        const off = Math.atan2(velocity[0], velocity[2]) - quatYaw(orientation);
        expect(Math.abs(Math.atan2(Math.sin(off), Math.cos(off))), `walking sideways at ${position}`).toBeLessThan(0.15);
      } else if (moving) expect(Math.min(...looks.map(look => flat(position, look))), `standing at ${position}`).toBeLessThan(0.05);
    }
    expect(quarters.size).toBe(4);
    expect(moving).toBeGreaterThan(250);
  });

  test("Old Hoist goes for a player who comes within its notice in the peaceful station; a neutral machine does not", async () => {
    h = await startGame();
    const client = await h.newPlayer("Ada"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
    client.dev("zone.god", { on: true });
    const hoist = bot(zone, "old-hoist"), drone = bot(zone, "recovery-drone-charger");
    expect(zone.encounters.peaceful).toBe(true);
    expect(zone.encounters.hostile(hoist, client.id)).toBe(true);
    expect(zone.encounters.hostile(drone, client.id)).toBe(false);
    // Beside a working drone: it carries on.
    standAt(h, client, [drone.entity.motion.position[0] + 2, 0, drone.entity.motion.position[2]]);
    h.advance(2000);
    expect(drone.entity.state).toBe("IDLE");
    expect(zone.encounters.inCombat(client.id)).toBe(false);
    // Farther up the approach, outside its notice: it walks on.
    standAt(h, client, [0, 0, -78]);
    expect(bodyDistance([0, 0, -78], hoist.entity.motion.position, RADIUS, combatRadius(hoist.entity))).toBeGreaterThan(hoist.enemy.aggroRange ?? ENEMY_AGGRO.ground);
    expect(hoist.entity.state).toBe("IDLE");
    // Just off the ring beside it, in its sight: it turns on them.
    const at = hoist.entity.motion.position, heart: Vec3 = [0, 0, -108], out = flat(at, heart);
    standAt(h, client, [at[0] + (at[0] - heart[0]) / out * 2.5, 0, at[2] + (at[2] - heart[2]) / out * 2.5]);
    h.advance(500);
    expect(hoist.entity.state).toBe("ACTIVE");
    expect(hoist.threat.has(client.id)).toBe(true);
    expect(zone.encounters.inCombat(client.id)).toBe(true);
  });

  test("after a fight a patrol goes back to where it left its rounds and walks on to the stop it was bound for", async () => {
    h = await startGame();
    const client = await h.newPlayer("Ada"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
    client.dev("zone.god", { on: true });
    const drone = bot(zone, "recovery-drone-charger"), patrol = drone.spawn.slot.patrol!;
    h.advance(6000);
    expect(flat(drone.entity.motion.position, drone.home)).toBeGreaterThan(0.5);
    standAt(h, client, [...drone.entity.motion.position].map((v, i) => i === 0 ? v - 2 : v) as Vec3);
    const left = [...drone.entity.motion.position] as Vec3, bound = drone.beat.stop;
    zone.encounters.engage(drone, client.id, h.now());
    h.advance(500);
    expect(drone.entity.state).toBe("ACTIVE");
    // Its player gone (recalled): with nobody left it evades, back to where the fight took it off its rounds.
    zone.encounters.forget(client.id);
    for (let t = 0; t < 20_000 && drone.entity.state !== "IDLE"; t += 100) h.advance(100);
    expect(drone.entity.state).toBe("IDLE");
    expect(flat(drone.entity.motion.position, left)).toBeLessThan(0.05);
    expect(drone.beat.stop).toBe(bound);
    // It walks on from there, never by way of its spawn point.
    const to = roundStop(patrol, drone.home, drone.spawn.slot.yaw, bound).position;
    let reached = false;
    for (let t = 0; t < 60_000 && !reached; t += 100) {
      h.advance(100);
      reached = flat(drone.entity.motion.position, to) < 0.05;
      if (bound !== 0 && !reached) expect(flat(drone.entity.motion.position, drone.home)).toBeGreaterThan(0.05);
    }
    expect(reached).toBe(true);
  });

  test("a fight far along a round is leashed to where it began, never to the spawn point", async () => {
    h = await startGame({ start: "TYCHO" });
    const client = await h.newPlayer("Ada"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "TYCHO" });
    client.dev("zone.god", { on: true });
    const mule = bot(zone, "east-mule-1"), leash = (mule.enemy.aggroRange ?? ENEMY_AGGRO.ground) * ENEMY_AGGRO.leashMultiplier;
    // Stood on its rounds farther from its spawn point than its leash, as a long round takes it.
    const far: Vec3 = [mule.home[0], mule.home[1], mule.home[2] - leash - 30];
    far[1] = zone.encounters.world.navigation.floorUnder([far[0], far[1] + 30, far[2]]);
    mule.entity.motion = { ...mule.entity.motion, position: [...far] };
    standAt(h, client, [far[0] + 4, far[1], far[2]]);
    zone.encounters.engage(mule, client.id, h.now());
    h.advance(8000);
    expect(mule.entity.state).toBe("ACTIVE");
    expect(flat(mule.entity.motion.position, far)).toBeLessThan(leash);
    zone.encounters.forget(client.id);
    for (let t = 0; t < 30_000 && mule.entity.state !== "IDLE"; t += 100) h.advance(100);
    expect(mule.entity.state).toBe("IDLE");
    expect(flat(mule.entity.motion.position, far)).toBeLessThan(0.05);
  });

  test("a herd on open ground holds its rounds with nobody near, and walks them once a captain comes near", async () => {
    h = await startGame({ start: "TYCHO" });
    const client = await h.newPlayer("Ada"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "TYCHO" });
    // At the old port, across the whole floor from the herd.
    standAt(h, client, [0, 18, -693]);
    const mule = bot(zone, "east-mule-1"), home = [...mule.entity.motion.position];
    for (let t = 0; t < 30_000; t += 100) h.advance(100);
    expect(flat(mule.entity.motion.position, home)).toBeLessThan(0.05);
    // Up on the Landing's pad, in sight of it and outside its notice.
    standAt(h, client, [0, 20, 693]);
    let walked = 0;
    for (let t = 0; t < 30_000 && walked < 1; t += 100) {
      h.advance(100);
      walked = flat(mule.entity.motion.position, home);
    }
    expect(walked).toBeGreaterThanOrEqual(1);
  });
});
