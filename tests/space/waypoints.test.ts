import { describe, expect, test } from "bun:test";
import { REACH } from "../../src/shared/reach";
import { SOL_SOURCE } from "../../content/systems/sol";
import { distance, type Collider } from "../../src/shared/flight";
import { SOL_MINEABLES } from "../../src/shared/mining";
import { raceGates, SOL_RACES } from "../../src/shared/race";
import { raceBeaconPosition } from "../../src/shared/race-rules";
import { discoveriesAt, SOL, systemWorld } from "../../src/shared/space";
import { checkedSystem } from "./checked-system";
import { crossesWaypointDiscovery, resolveNavigationTarget, waypointProximityRadius, withinWaypointProximity, type WaypointSource } from "../../src/shared/waypoint";
import { systemLayoutKey } from "../../src/server/system/layout";

const replaceWaypoint = (id: string, patch: Partial<WaypointSource>) => ({
  ...SOL_SOURCE,
  waypoints: SOL_SOURCE.waypoints.map(waypoint => waypoint.id === id ? { ...waypoint, ...patch } : waypoint),
});

describe("authored waypoint activity edges", () => {
  test("rejects unknown physical owners, bodies included, and duplicate waypoints", () => {
    expect(() => checkedSystem(replaceWaypoint("FARADAY", { id: "MISSING_PLACE" }))).toThrow(/waypoint MISSING_PLACE.*physical owner/);
    expect(() => checkedSystem(replaceWaypoint("FARADAY", { id: "LUNA" }))).toThrow(/waypoint LUNA.*physical owner/);
    expect(() => checkedSystem({ ...SOL_SOURCE, waypoints: [...SOL_SOURCE.waypoints, SOL_SOURCE.waypoints[0]!] })).toThrow(/waypoint FARADAY.*duplicate/);
  });

  test("site extents are authored, station extents derive from the dock, and a structure's extent covers its hull", () => {
    const system = checkedSystem(replaceWaypoint("KESTREL_TELESCOPE", { radius: 420 }));
    expect(system.waypoints.get("KESTREL_TELESCOPE")!.radius).toBe(420);
    for (const station of system.stations) expect(system.waypoints.get(station.id)!.radius).toBe(station.dock);
    expect(() => checkedSystem(replaceWaypoint("FARADAY", { radius: 900 }))).toThrow(/waypoint FARADAY.*transporter approach/);
    const freeport = SOL.structures.find(structure => structure.id === "DEIMOS_FREEPORT")!;
    expect(() => checkedSystem(replaceWaypoint("DEIMOS_FREEPORT", { radius: freeport.radius - 1 }))).toThrow(/waypoint DEIMOS_FREEPORT.*radius/);
    for (const radius of [0, -1, SOL.sites.find(site => site.id === "KESTREL_TELESCOPE")!.fieldRadius - 1]) {
      expect(() => checkedSystem(replaceWaypoint("KESTREL_TELESCOPE", { radius }))).toThrow(/waypoint KESTREL_TELESCOPE.*radius/);
    }
    const missing = { ...SOL_SOURCE, waypoints: SOL_SOURCE.waypoints.map(waypoint => {
      if (waypoint.id !== "KESTREL_TELESCOPE") return waypoint;
      const { radius, ...rest } = waypoint;
      return rest;
    }) };
    expect(() => checkedSystem(missing)).toThrow(/waypoint KESTREL_TELESCOPE.*radius/);
  });

  test("rejects missing field, cache, encounter and timed-race targets with their owner and edge", () => {
    for (const activities of [
      [{ kind: "GATHERING", fieldId: "MISSING_FIELD" }],
      [{ kind: "GATHERING", cacheId: "ELLIS_GREENHOUSE" }],
      [{ kind: "COMBAT", spawnId: "MISSING_SPAWN" }],
      [{ kind: "RACE", raceId: "ELLIS_RINGS" }],
    ] as const) {
      expect(() => checkedSystem(replaceWaypoint("FARADAY", { activities }))).toThrow(/waypoint FARADAY/);
      expect(() => checkedSystem(replaceWaypoint("FARADAY", { activities }))).toThrow(/MISSING_FIELD|ELLIS_GREENHOUSE|MISSING_SPAWN|ELLIS_RINGS/);
    }
  });

  test("rejects duplicate activity identity, including a race claimed by a different owner", () => {
    const faraday = SOL_SOURCE.waypoints.find(waypoint => waypoint.id === "FARADAY")!;
    expect(() => checkedSystem(replaceWaypoint("FARADAY", { activities: [...faraday.activities, faraday.activities[0]!] }))).toThrow(/waypoint FARADAY.*already owned/);
    expect(() => checkedSystem(replaceWaypoint("ELLIS_YARD", { activities: [{ kind: "RACE", raceId: "FARADAY_LOOP" }] }))).toThrow(/waypoint ELLIS_YARD.*RACE:FARADAY_LOOP.*FARADAY/);
  });

  test("a docking volume without a real destination cannot advertise a transporter", () => {
    expect(() => checkedSystem(replaceWaypoint("DEIMOS_FREEPORT", { activities: [{ kind: "TRANSPORTER", stationId: "DEIMOS_FREEPORT" }] }))).toThrow(/waypoint DEIMOS_FREEPORT.*transporter destination/);
    const noDestination = { ...SOL_SOURCE, structures: SOL_SOURCE.structures.map(structure => structure.id === "FARADAY" ? { ...structure, zone: undefined } : structure) };
    expect(() => checkedSystem(noDestination)).toThrow(/waypoint FARADAY.*transporter destination/);
  });

  test("transporter connections require an arrival spread and cannot share a ground zone", () => {
    const missingSpread = { ...SOL_SOURCE, structures: SOL_SOURCE.structures.map(structure =>
      structure.id === "FARADAY" ? { ...structure, spread: undefined } : structure) };
    expect(() => checkedSystem(missingSpread)).toThrow(/waypoint FARADAY.*spread/);
    const sharedZone = { ...SOL_SOURCE, structures: SOL_SOURCE.structures.map(structure =>
      structure.id === "ELLIS_YARD" ? { ...structure, zone: "FARADAY_STATION" } : structure) };
    expect(() => checkedSystem(sharedZone)).toThrow(/waypoint ELLIS_YARD.*zone FARADAY_STATION.*already has a station/);
  });

  test("a station's spread that a solid reaches into fails the content check: a ship drawn anywhere in it arrives clear", () => {
    const grown = (radius: number) => ({ ...SOL_SOURCE, structures: SOL_SOURCE.structures.map(structure =>
      structure.id === "FARADAY" ? { ...structure, spread: { ...structure.spread!, radius } } : structure) });
    expect(() => checkedSystem(grown(48))).not.toThrow();
    // Faraday's spread stands 420 m out from the station's centre: grown to reach it, its hull is inside.
    expect(() => checkedSystem(grown(420))).toThrow(/station FARADAY: its spread.*meets a/);
  });

  test("removing a transporter must remove its service configuration, not its physical hull", () => {
    const waypoint = SOL_SOURCE.waypoints.find(waypoint => waypoint.id === "FARADAY")!;
    const disconnected = replaceWaypoint(waypoint.id, {
      radius: 580, activities: waypoint.activities.filter(activity => activity.kind !== "TRANSPORTER"),
    });
    expect(() => checkedSystem(disconnected)).toThrow(/TRANSPORTER:FARADAY.*has no owning waypoint/);
    const system = checkedSystem({ ...disconnected, structures: disconnected.structures.map(structure => {
      if (structure.id !== waypoint.id) return structure;
      const { zone, spread, ...physical } = structure;
      return physical;
    }) });
    expect(system.stations.some(station => station.id === waypoint.id)).toBe(false);
    const hull = system.structures.find(structure => structure.id === waypoint.id)!;
    const colliders: Collider[] = [];
    systemWorld(system).colliders(hull.position, hull.radius, collider => colliders.push(collider));
    expect(hull.colliders.every(collider => colliders.includes(collider))).toBe(true);
    expect(system.waypoints.get(waypoint.id)!.activities.map(activity => activity.kind)).toEqual(["RACE"]);
    expect(systemLayoutKey(system)).toBe(systemLayoutKey(SOL));
  });

  test("removing an owner cannot orphan a resource, encounter group or timed race", () => {
    for (const id of ["KESTREL_TELESCOPE", "OUTER_GIANTS_BERTH", "GANTRY_ROCKS"]) {
      expect(() => checkedSystem({ ...SOL_SOURCE, waypoints: SOL_SOURCE.waypoints.filter(waypoint => waypoint.id !== id), exploration: [] })).toThrow(/has no owning waypoint/);
      expect(() => checkedSystem(replaceWaypoint(id, { activities: [] }))).toThrow(/has no owning waypoint/);
    }
  });

  test("declarations, not nearby scenery, own every race and encounter", () => {
    const start = SOL_SOURCE.races.find(race => race.id === "FARADAY_LOOP")!.gates[0]!;
    const spawn = SOL_SOURCE.spawns.find(spawn => spawn.id === "COLOSSUS")!;
    const system = checkedSystem({ ...SOL_SOURCE, sites: [...SOL_SOURCE.sites,
      { id: "CLOSER_RACE_SCENERY", name: "Near the first ring", level: 1, at: start.at },
      { id: "CLOSER_SPAWN_SCENERY", name: "Near the encounter", level: 1, at: spawn.at },
    ] });
    const loop = SOL_RACES.get("FARADAY_LOOP")!, gates = raceGates(loop);
    expect(system.waypoints.get("FARADAY")!.activities.find(activity => activity.kind === "RACE")!.position).toEqual(raceBeaconPosition(gates[0]!.position, gates[1]!.position, loop.level));
    expect(system.waypoints.get("OUTER_GIANTS_BERTH")!.activities.some(activity => activity.kind === "COMBAT" && activity.spawnId === spawn.id)).toBe(true);
    expect(system.waypoints.has("CLOSER_RACE_SCENERY")).toBe(false);
    expect(system.waypoints.has("CLOSER_SPAWN_SCENERY")).toBe(false);
  });

  test("each race activity anchors its separate activation beacon, not its first timed ring", () => {
    for (const waypoint of SOL.waypoints.values()) for (const activity of waypoint.activities) {
      if (activity.kind !== "RACE") continue;
      const race = SOL_RACES.get(activity.raceId)!, gates = raceGates(race);
      expect(activity.position).toEqual(raceBeaconPosition(gates[0]!.position, gates[1]!.position, race.level));
      expect(activity.position).not.toEqual(gates[0]!.position);
    }
  });
});

describe("truthful canonical navigation", () => {
  test("area selection resolves its exact anchor, never a nearby activity", () => {
    const station = SOL.stations.find(station => station.id === "FARADAY")!;
    const target = { kind: "WAYPOINT", waypointId: "FARADAY" } as const;
    const place = resolveNavigationTarget(SOL, target)!;
    expect(place).toEqual({ waypointId: station.id, markerId: station.id, name: station.name, position: station.position });
    expect(place.position).toBe(station.position);
    const race = SOL.waypoints.get(station.id)!.activities.find(activity => activity.kind === "RACE")!;
    expect(distance(race.position, place.position)).toBeGreaterThan(0);
    expect(resolveNavigationTarget(SOL, target)).toEqual(place);
    expect(resolveNavigationTarget(SOL, { kind: "WAYPOINT", waypointId: "MISSING_PLACE" })).toBeNull();
    expect(resolveNavigationTarget(SOL, null)).toBeNull();
  });

  test("activity ordering cannot change the place name, anchor or saved collision layout", () => {
    const source = SOL_SOURCE.waypoints.find(waypoint => waypoint.id === "FARADAY")!;
    const system = checkedSystem(replaceWaypoint("FARADAY", { activities: [...source.activities].reverse() }));
    expect(resolveNavigationTarget(system, { kind: "WAYPOINT", waypointId: "FARADAY" })).toEqual(resolveNavigationTarget(SOL, { kind: "WAYPOINT", waypointId: "FARADAY" }));
    expect(systemLayoutKey(system)).toBe(systemLayoutKey(SOL));
  });

  test("a discovery-only habitat retains its physical hull and exact navigation anchor without activities", () => {
    const site = SOL.sites.find(site => site.id === "ELLIS_GREENHOUSE")!;
    const colliders: Collider[] = [];
    systemWorld(SOL).colliders(site.position, site.fieldRadius + 500, collider => colliders.push(collider));
    expect(site.colliders.length).toBeGreaterThan(0);
    expect(site.colliders.every(collider => colliders.includes(collider))).toBe(true);
    const waypoint = SOL.waypoints.get(site.id)!;
    expect(waypoint.activities).toEqual([]);
    expect(SOL.stations.some(station => station.id === site.id)).toBe(false);
    expect([...SOL_MINEABLES.values()].some(mineable => mineable.sourceId === site.id)).toBe(false);
    expect(resolveNavigationTarget(SOL, { kind: "WAYPOINT", waypointId: site.id })).toEqual({
      waypointId: site.id, markerId: site.id, name: site.name, position: site.position,
    });
    expect(discoveriesAt(SOL, site.position)).toContain(waypoint);
    for (const radius of [0, -1, site.fieldRadius - 1]) {
      expect(() => checkedSystem(replaceWaypoint(site.id, { radius }))).toThrow(/waypoint ELLIS_GREENHOUSE.*radius/);
    }
  });

  test("exhausting a field removes its resource solids, not its permanent activity or discovery", () => {
    const waypoint = SOL.waypoints.get("GANTRY_ROCKS")!;
    const rocks = [...SOL_MINEABLES.values()].filter(mineable => mineable.sourceId === waypoint.id);
    const broken = new Set(rocks.map(mineable => mineable.rock.id));
    expect(broken.size).toBeGreaterThan(0);
    const colliders: Collider[] = [];
    systemWorld(SOL, broken).colliders(waypoint.position, waypointProximityRadius(waypoint), collider => colliders.push(collider));
    expect(rocks.every(mineable => !colliders.some(collider => collider.center === mineable.rock.position))).toBe(true);
    expect(discoveriesAt(SOL, waypoint.position)).toContain(waypoint);
    expect(waypoint.activities.some(activity => activity.kind === "GATHERING")).toBe(true);
  });

  test("discovery includes only its own proximity boundary and swept tangency, not a remote race beacon", () => {
    const original = SOL.waypoints.get("FARADAY")!;
    const waypoint = { ...original, position: [0, 0, 0] as [number, number, number], radius: 10,
      activities: original.activities.filter(activity => activity.kind === "RACE").map(activity => ({ ...activity, position: [5000, 0, 0] as [number, number, number] })) };
    const reach = waypointProximityRadius(waypoint);
    expect(reach).toBe(10 + REACH.place.metres);
    expect(withinWaypointProximity(waypoint, [reach, 0, 0])).toBe(true);
    expect(crossesWaypointDiscovery(waypoint, [reach, 0, 0], [reach, 0, 0])).toBe(true);
    expect(crossesWaypointDiscovery(waypoint, [reach + 0.001, 0, 0], [reach + 0.001, 0, 0])).toBe(false);
    expect(crossesWaypointDiscovery(waypoint, [-2000, 0, 0], [2000, 0, 0])).toBe(true);
    expect(crossesWaypointDiscovery(waypoint, [-2000, reach, 0], [2000, reach, 0])).toBe(true);
    expect(crossesWaypointDiscovery(waypoint, [-2000, reach + 0.001, 0], [2000, reach + 0.001, 0])).toBe(false);
    expect(crossesWaypointDiscovery(waypoint, [5000, 0, 0], [5000, 0, 0])).toBe(false);
    expect(crossesWaypointDiscovery(waypoint, [4800, 0, 0], [5200, 0, 0])).toBe(false);
  });
});
