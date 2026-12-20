import { afterEach, describe, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { type Harness } from "../harness";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";
import { addItems } from "../../src/server/character/character";
import { countItem } from "../../src/shared/loadout";
import { CONTENT, SHIP_STOCK } from "../../src/shared/content";
import { systemCores, inDeepSpace, inFatigueSpace, pastContent, regionOf, SOL_REGION_EDGES, type RegionEdge } from "../../src/shared/deep-space";
import { add, distance, dot, normalize, scale, sub, type Vec3 } from "../../src/shared/flight";
import { raceGates, SOL_COURSES, SOL_RACES } from "../../src/shared/race";
import { SOL_SPAWNS } from "../../src/shared/fight";
import { resolveSystem, SOL } from "../../src/shared/space";
import { waypointProximityRadius } from "../../src/shared/waypoint";
import { SOL_SOURCE } from "../../content/systems/sol";
import { checkSystem } from "../../src/shared/content/validate-space";
import { validateSpace } from "../../tools/lib/content-integration";

const MAX = SHIP_STOCK.defense;
/** Above Earth: locate the fatigue boundary, then step 100 m beyond it without leaving its region. */
const OUT: Vec3 = [0, 1, 0];
const INSIDE = (() => {
  let lastExit = 0;
  for (const edge of SOL_REGION_EDGES) {
    const along = dot(edge.center, OUT), perpendicularSquared = dot(edge.center, edge.center) - along * along;
    const discriminant = (edge.radius + edge.margin) ** 2 - perpendicularSquared;
    if (discriminant >= 0) lastExit = Math.max(lastExit, along + Math.sqrt(discriminant));
  }
  return scale(OUT, lastExit - 1e-6);
})();
const OUTSIDE = add(INSIDE, scale(OUT, 100));
let h: Harness;
afterEach(() => h?.stop());

async function flying() {
  h = await startSystem();
  const client = await h.newPlayer("Ada");
  const shipId = grantShip(h.db, client.id);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.take("shard_changed");
  client.dev("system.helm");
  const shard = h.shard<SystemShard>(EARTH), ship = shard.ships.get(shipId)!;
  return { client, shipId, shard, ship };
}

describe("Deep Space boundary", () => {
  test("everything authored declares its region by its anchor, and only that region's core holds it", () => {
    const hull = Math.max(...Object.values(CONTENT.ships).map(ship => ship.radius + ship.keel));
    const held = (id: string, center: Vec3, radius: number) => {
      const edge = SOL_REGION_EDGES.find(each => each.regionId === id)!;
      expect(distance(center, edge.center) + radius, id).toBeLessThanOrEqual(edge.radius + 1e-7);
      expect(regionOf(SOL, center).id, id).toBe(id);
    };
    for (const body of SOL.bodies) held(body.id, body.position, body.orbitalShell);
    for (const structure of SOL.structures) held(structure.body, structure.position, waypointProximityRadius(SOL.waypoints.get(structure.id)!));
    for (const station of SOL.stations) held(station.body, station.spread.center, station.spread.radius);
    for (const site of SOL.sites) held(SOL.bodyOf.get(site.id)!, site.position, waypointProximityRadius(SOL.waypoints.get(site.id)!));
    for (const field of SOL.fields)
      held(SOL.bodyOf.get(field.siteId ?? field.id)!, field.center, field.bounds + Math.max(0, ...field.layers.map(layer => layer.maxRadius), ...field.rocks.map(rock => rock.radius)));
    for (const course of [...SOL_RACES.values(), ...SOL_COURSES.values()])
      raceGates(course).forEach((gate, i) => held(SOL.bodyOf.get(course.gates[i]!.at.from)!, gate.position, gate.radius));
    for (const spawn of SOL_SPAWNS) held(spawn.body, spawn.position, spawn.radius);
    // A region's arrival holds a minute of stock flight round it inside its core, whichever way an arrival flies on.
    for (const point of SOL.warpAnchors.values()) held(point.id, point.spread.center, point.spread.radius + hull + SHIP_STOCK.flight.maxSpeed * 60);
  }, 3000);

  test("a place declared in one region but standing in another's fails the content check", () => {
    const earth = SOL.bodies.find(body => body.id === "EARTH")!, mars = SOL.bodies.find(body => body.id === "MARS")!;
    const stray = { id: "STRAY_WRECK", name: "Stray", level: 1, at: { from: "MARS", offset: sub(earth.position, mars.position) } };
    const source = { ...SOL_SOURCE, sites: [...SOL_SOURCE.sites, stray] }, system = resolveSystem(source);
    // As authored it is sound; only its resolved core shows where it stands.
    checkSystem(source, CONTENT);
    expect(() => validateSpace(system, [], systemCores(system, []).regions, CONTENT)).toThrow(/regions EARTH and MARS overlap/);
  });

  test("between cores, a point belongs to the region whose core surface is nearest", () => {
    const earth = SOL_REGION_EDGES.find(edge => edge.regionId === "EARTH")!, luna = SOL_REGION_EDGES.find(edge => edge.regionId === "LUNA")!;
    const toward = normalize(sub(luna.center, earth.center)), gap = distance(earth.center, luna.center) - earth.radius - luna.radius;
    expect(gap).toBeGreaterThan(0);
    expect(regionOf(SOL, add(earth.center, scale(toward, earth.radius + gap / 2 - 1))).id).toBe("EARTH");
    expect(regionOf(SOL, add(earth.center, scale(toward, earth.radius + gap / 2 + 1))).id).toBe("LUNA");
  });

  test("core and fatigue boundaries, and empty worlds", () => {
    const edges: RegionEdge[] = [
      { regionId: "B", center: [20, 0, 0], radius: 5, margin: 36000 },
      { regionId: "A", center: [-20, 0, 0], radius: 5, margin: 36000 },
    ];
    expect(pastContent(edges, [0, 0, 0])).toBe(15);
    expect(inDeepSpace(edges, [25, 0, 0])).toBe(false);
    expect(inDeepSpace(edges, [26, 0, 0])).toBe(true);
    expect(inFatigueSpace(edges, [36025, 0, 0])).toBe(false);
    expect(inFatigueSpace(edges, [36026, 0, 0])).toBe(true);
    const empty = systemCores({ ...SOL, bodies: [], structures: [], stations: [], sites: [], fields: [], warpAnchors: new Map(), waypoints: new Map(), bodyOf: new Map() }, []).regions;
    expect(empty).toEqual([]);
    expect(pastContent(empty, OUTSIDE)).toBe(0);
    expect(inDeepSpace(empty, OUTSIDE)).toBe(false);
    expect(inFatigueSpace(empty, OUTSIDE)).toBe(false);
  });
});

describe("Deep Space shard rule", () => {
  test("inside, including the boundary: no damage", async () => {
    const { client, ship } = await flying();
    client.dev("system.teleport", { position: INSIDE });
    h.advance(5000);
    expect(ship.defense.shields).toBe(MAX.shields);
  }, 3000);

  test("outside: equal intervals lose equal Shields without regeneration", async () => {
    const { client, ship } = await flying();
    client.dev("system.teleport", { position: OUTSIDE });
    h.advance(5000);
    const first = MAX.shields - ship.defense.shields;
    expect(first).toBeCloseTo(MAX.shields / 12, 8);
    h.advance(5000);
    expect(MAX.shields - ship.defense.shields - first).toBeCloseTo(first, 8);
    expect(client.has("ship_hit")).toBe(false);
    h.advance(5000);
    expect(client.all("ship_defense").at(-1)!.shields).toBe(Math.ceil(ship.defense.shields));
  }, 3000);

  test("back inside: damage stops immediately; re-entry drains at the same rate even without a pilot", async () => {
    const { client, ship } = await flying();
    client.dev("system.teleport", { position: OUTSIDE });
    h.advance(10_000);
    const damaged = ship.defense.shields;
    client.dev("system.teleport", { position: INSIDE });
    h.advance(1000);
    expect(ship.defense.shields).toBeGreaterThan(damaged);
    const recovered = ship.defense.shields;
    client.dev("system.teleport", { position: OUTSIDE });
    expect(client.command("helm_leave", {}).status).toBe("APPLIED");
    h.advance(1000);
    expect(recovered - ship.defense.shields).toBeCloseTo(MAX.shields / 60, 8);
  }, 3000);

  test("loss at 60 seconds: towing restores the ship without losing hold or bags", async () => {
    const { client, shard, ship } = await flying();
    client.dev("system.inventory", { items: { IRON_ORE: 4 } });
    const character = shard.players.get(client.id)!.character;
    addItems(character, [{ item: "FUSE_CLIP", quantity: 3 }]);
    client.dev("system.teleport", { position: OUTSIDE });
    h.advance(59_900);
    expect(client.has("ship_destroyed")).toBe(false);
    h.advance(200);
    expect(client.take("ship_destroyed")).toEqual({ items: {} });
    expect(countItem(character, "IRON_ORE")).toBe(4);
    expect(countItem(character, "FUSE_CLIP")).toBe(3);
    expect(h.db.query<{ count: number }, [string]>("SELECT SUM(count) AS count FROM character_items WHERE character_id = ? AND item_id = 'IRON_ORE'").get(client.id)!.count).toBe(4);
    expect(ship.derelict).not.toBeNull();
    expect(client.command("space_respawn", {}).status).toBe("APPLIED");
    expect(ship.defense).toEqual({ shields: MAX.shields });
    // A new captain has charted Faraday and Ellis Yard; the tow takes the nearer.
    const harbour = SOL.stations.filter(station => character.discoveries.has(station.id))
      .reduce((best, station) => distance(OUTSIDE, station.position) < distance(OUTSIDE, best.position) ? station : best);
    expect(distance(ship.state.position, harbour.spread.center)).toBeLessThanOrEqual(harbour.spread.radius);
    expect(ship.state.velocity).toEqual([0, 0, 0]);
    expect(ship.state.throttle).toBe(0);
    expect(ship.pilotId).toBe(client.id);
    expect(shard.mining.fragments.size).toBe(0);
  }, 3000);
});
