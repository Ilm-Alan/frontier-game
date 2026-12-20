import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ZoneShard } from "../../src/server/zone/shard";
import { worldFor } from "../../src/server/zone/world";
import { zoneSlots } from "../../src/server/zone/encounters";
import { patrolWalk, roundStop } from "../../src/server/zone/patrol";
import { CONTENT, type Patrol, type Zone } from "../../src/shared/content";
import { ENEMY_AGGRO } from "../../src/shared/enemy-aggro";
import { WALK_SPEED } from "../../src/shared/ground";
import { REACH } from "../../src/shared/reach";
import type { Vec3 } from "../../src/shared/protocol";
import { quatYaw } from "../../src/shared/protocol/entities";
import { provideGrounds } from "../harness/ground";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { standAt } from "../harness/zone";

const flat = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const WALKERS = Object.values(CONTENT.zones).flatMap(zone => zone.npcs.flatMap(post => post.walk ? [{ zone, post, walk: post.walk }] : []));

/** A person's round as the server walks it from home: each walk to the next stop they rest at, once round, every quarter metre. */
function round(zone: Zone, home: Vec3, yaw: number, walk: Patrol) {
  const { navigation } = worldFor(zone), count = walk.stops.length + 1, seen = new Set<number>();
  const legs: { from: Vec3; to: Readonly<Vec3>; path: Vec3[] }[] = [];
  for (let at = home, next = 1; ;) {
    const leg = patrolWalk(navigation, at, walk, home, yaw, next);
    legs.push({ from: at, to: roundStop(walk, home, yaw, leg.bound).position, path: leg.path });
    if (seen.has(leg.bound)) break;
    seen.add(leg.bound);
    at = leg.path.at(-1) ?? at;
    next = (leg.bound + 1) % count;
  }
  const trodden: Vec3[] = [];
  for (const { from, path } of legs) {
    let at = from;
    for (const point of path) {
      const steps = Math.max(1, Math.ceil(flat(at, point) / 0.25));
      for (let k = 0; k <= steps; k++) trodden.push(at.map((v, i) => v + (point[i]! - v) * k / steps) as Vec3);
      at = point;
    }
  }
  return { legs, trodden, navigation };
}

describe("people's walks", () => {
  beforeAll(provideGrounds);

  test("Tycho has people who walk, and its chair and storekeeper keep their posts", () => {
    expect(WALKERS.filter(({ zone }) => zone.id === "TYCHO").length).toBeGreaterThanOrEqual(3);
    for (const id of ["TYCHO_CHAIR", "TYCHO_STOREKEEPER"]) expect(CONTENT.zones.TYCHO!.npcs.find(({ npc }) => npc === id)!.walk).toBeUndefined();
  });

  test("every walk reaches each stop on floor a person walks, stays near the post, and keeps a talking captain out of every hostile's notice", () => {
    for (const { zone, post, walk } of WALKERS) {
      const { legs, trodden, navigation } = round(zone, [...post.position], post.yaw, walk);
      for (const { from, to, path } of legs) {
        expect(flat(path.at(-1) ?? from, to), `${post.npc}: ${from} → ${to}`).toBeLessThan(0.3);
        let at = from;
        for (const next of path) {
          expect(navigation.walkSegment(at, next), `${post.npc}: ${at} → ${next}`).toBe(true);
          at = next;
        }
        expect(navigation.walkable([...to]), `${post.npc}: stop ${to}`).toBe(true);
        expect(navigation.floorUnder([...to]), `${post.npc}: stop ${to} on the floor`).toBeCloseTo(to[1]);
      }
      // Each hostile's ground: its spawn point and its rounds' stops, as far as it strolls, plus its notice.
      const hostiles = zoneSlots(zone.spawns).filter(slot => CONTENT.enemies[slot.enemyId]!.disposition === "HOSTILE").flatMap(slot =>
        [slot.position, ...(slot.patrol?.stops.map(stop => stop.position) ?? [])].map(at =>
          ({ id: slot.id, at, reach: (CONTENT.enemies[slot.enemyId]!.aggroRange ?? ENEMY_AGGRO.ground) + (slot.stroll ?? 0) })));
      for (const at of trodden) {
        expect(flat(at, post.position), `${post.npc} at ${at}`).toBeLessThanOrEqual(25);
        for (const hostile of hostiles)
          expect(flat(at, hostile.at) - hostile.reach, `${post.npc} at ${at} by ${hostile.id}`).toBeGreaterThan(REACH.talk.metres);
      }
    }
  });
});

describe("the server walks them", () => {
  let h: Harness;
  afterEach(() => h?.stop());
  const post = (npc: string) => CONTENT.zones.TYCHO!.npcs.find(placed => placed.npc === npc)!;
  async function tycho() {
    h = await startGame({ start: "TYCHO" });
    const client = await h.newPlayer("Ada"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "TYCHO" });
    client.dev("zone.god", { on: true });
    // On the Landing's pad, clear of every walk.
    standAt(h, client, [0, 20, 693]);
    return { client, zone };
  }
  /** Ticks until `done` holds (at most `ms`), 100 ms at a time; whether it did. */
  const until = (done: () => boolean, ms: number) => {
    for (let t = 0; t < ms; t += 100) {
      if (done()) return true;
      h.advance(100);
    }
    return done();
  };

  test("the cook walks her round stop by stop at a walk, turned onto each stretch, and comes home", async () => {
    const { zone } = await tycho();
    const cook = zone.npcs.get("TYCHO_COOK")!, { position: home, walk } = post("TYCHO_COOK");
    const stops = [...walk!.stops.map(stop => stop.position), home];
    let next = 0, moving = 0;
    for (let t = 0; t < 120_000 && next < stops.length; t += 100) {
      h.advance(100);
      const { position, velocity, orientation } = cook.motion, speed = Math.hypot(velocity[0], velocity[2]);
      expect(speed).toBeLessThanOrEqual(WALK_SPEED + 1e-6);
      if (speed > 0.1) {
        moving++;
        expect(Math.abs(wrap(Math.atan2(velocity[0], velocity[2]) - quatYaw(orientation))), `walking sideways at ${position}`).toBeLessThan(0.35);
      }
      if (flat(position, stops[next]!) < 0.05) next++;
    }
    expect(next).toBe(stops.length);
    expect(moving).toBeGreaterThan(0);
  });

  test("a captain who talks to her mid-walk stops her, turned to face them, until the talk ends and a while after", async () => {
    const { client, zone } = await tycho();
    const cook = zone.npcs.get("TYCHO_COOK")!, { position: home, walk } = post("TYCHO_COOK");
    // Mid-stretch, metres from home and from every stop.
    const stops = [home, ...walk!.stops.map(stop => stop.position)];
    expect(until(() => stops.every(stop => flat(cook.motion.position, stop) > 4) && Math.hypot(cook.motion.velocity[0], cook.motion.velocity[2]) > 0.1, 60_000)).toBe(true);
    const at = cook.motion.position;
    standAt(h, client, [at[0] + 1.5, at[1], at[2] + 1]);
    const stopped: Vec3 = [...cook.motion.position];
    expect(client.command("interact", { entityId: "npc-TYCHO_COOK" }).status).toBe("APPLIED");
    h.advance(20_000);
    // Stood where the talk found her, a step at most: the tick it came in may have carried her on.
    expect(flat(cook.motion.position, stopped)).toBeLessThan(WALK_SPEED * 0.1 + 1e-6);
    const there: Vec3 = [...cook.motion.position];
    const captain = zone.players.get(client.id)!.entity.motion.position;
    expect(Math.abs(wrap(quatYaw(cook.motion.orientation) - Math.atan2(captain[0] - there[0], captain[2] - there[2])))).toBeLessThan(0.05);
    expect(client.command("talk_end", {}).status).toBe("APPLIED");
    h.advance(4000);
    expect(flat(cook.motion.position, there)).toBe(0);
    expect(until(() => flat(cook.motion.position, there) > 0.5, 6000)).toBe(true);
  });

  test("talk reach and a TALK step follow the linesman to his stop, away from his post", async () => {
    const { client, zone } = await tycho();
    client.dev("zone.quest", { questId: "THREE_SHORT_ONE_LONG", state: "ACTIVE" });
    const teo = zone.npcs.get("TYCHO_LINESMAN")!, { position: home, walk } = post("TYCHO_LINESMAN");
    const mast = walk!.stops[0]!.position;
    expect(until(() => flat(teo.motion.position, mast) < 0.05, 60_000)).toBe(true);
    expect(flat(mast, home)).toBeGreaterThan(REACH.talk.metres + 1);
    // At his post he is out of reach.
    standAt(h, client, [...home]);
    expect(client.command("interact", { entityId: "npc-TYCHO_LINESMAN" }).status).not.toBe("APPLIED");
    standAt(h, client, [mast[0] + 1.5, mast[1], mast[2]]);
    expect(client.command("interact", { entityId: "npc-TYCHO_LINESMAN" }).status).toBe("APPLIED");
    expect(client.command("quest_talk", { questId: "THREE_SHORT_ONE_LONG", objectiveId: "TEO" }).status).toBe("APPLIED");
    expect(zone.players.get(client.id)!.c.quests.get("THREE_SHORT_ONE_LONG")?.TEO).toBe(1);
  });
});
