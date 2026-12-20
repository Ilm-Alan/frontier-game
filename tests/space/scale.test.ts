// Bodies as real spheres, playable orbital shells and neighbouring zones: nothing placed inside a shell, every leg
// clear of them. Assert rules, never absolute system coordinates.
import { describe, expect, test } from "bun:test";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { hullBound } from "../../src/shared/enemy-hull";
import { SOL_SPAWNS } from "../../src/shared/fight";
import {
  add, contact, cross, distance, dot, flightPathEntry, flightStats, forwardOf, IDLE_INPUT, keelOffsets,
  lookRotation, normalize, restingState, rotate, scale, stepFlight, sub, type Collider, type Vec3,
} from "../../src/shared/flight";
import { raceGates, SOL_COURSES, SOL_RACES } from "../../src/shared/race";
import { SOL, spreadPose, systemWorld, toSun } from "../../src/shared/space";
import { KESTREL_AT, placeGantry } from "../../content/gantry-kestrel";
import { areaGap, fieldCells } from "../../src/shared/fields";
import { distanceText } from "../../src/shared/format";
import { random } from "../../src/shared/random";

const STATS = flightStats(CONTENT.ships[STARTER_HULL]!, []);
const HULL = Math.max(...Object.values(CONTENT.ships).map(ship => ship.radius + ship.keel));
const SURFACES = SOL.bodies.map(body => ({ id: body.id, position: body.position, radius: body.orbitalShell }));
/** A whole activity volume, not merely its centre, must remain in flyable space. */
function outside(id: string, position: Vec3, radius: number) {
  for (const body of SURFACES)
    expect(distance(position, body.position) - radius, `${id} clears ${body.id}`).toBeGreaterThan(body.radius);
}
function clearLeg(id: string, from: Vec3, to: Vec3, radius: number) {
  for (const body of SURFACES)
    expect(flightPathEntry(from, sub(to, from), radius, 1,
      { kind: "SPHERE", center: body.position, radius: body.radius }), `${id} clears ${body.id}`).toBeNull();
}

// The starter zone's direct journeys and the straight line to Highport must never pass through a body.
const STARTER_ROUTES = [
  ["ELLIS_YARD", "FARADAY"], ["FARADAY", "GANTRY_WORKS"], ["FARADAY", "GANTRY_ROCKS"], ["FARADAY", "OUTER_MARKER"],
  ["FARADAY", "KESTREL_WRECK"], ["FARADAY", "LAGRANGE_DRIFT"], ["FARADAY", "LUNAR_HIGHPORT"], ["LUNAR_HIGHPORT", "TRANQUILITY_BEACON"],
  ["FARADAY", "OUTER_SATELLITE_SNARE"], ["FARADAY", "OUTER_GIANTS_BERTH"], ["FARADAY", "TRANSFER_LIFEBOATS"],
  ["FARADAY", "TRANSFER_WATER_CANISTER"], ["LUNAR_HIGHPORT", "TRANSFER_WATER_CANISTER"],
  ["GANTRY_WORKS", "KESTREL_WRECK"], ["OUTER_MARKER", "KESTREL_TELESCOPE"], ["KESTREL_WRECK", "KESTREL_ENGINE_SOCKETS"],
] as const;

describe("Sol scale and content rules", () => {
  test("bodies keep their true sizes relative to one another, with near-surface shells clear of each other", () => {
    const earth = SOL.bodies.find(body => body.id === "EARTH")!;
    for (const [id, km] of [["EARTH", 6371], ["LUNA", 1737.4], ["MARS", 3389.5], ["VENUS", 6051.8], ["CERES", 473]] as const) {
      const body = SOL.bodies.find(body => body.id === id)!;
      expect(body.radius / earth.radius, id).toBeCloseTo(km / 6371, 5);
      for (const other of SURFACES.filter(other => other.id !== id))
        expect(distance(body.position, other.position), `${id} clears ${other.id}`).toBeGreaterThan(body.orbitalShell + other.radius);
    }
  });

  test("the Moon's centre stands at half its true distance from Earth's, in Earth radii: twice its real size in the sky", () => {
    const earth = SOL.bodies.find(body => body.id === "EARTH")!, moon = SOL.bodies.find(body => body.id === "LUNA")!;
    expect(distance(moon.position, earth.position) / earth.radius).toBeCloseTo(384_400 / 6371 / 2, 6);
  });

  test("orbital structures, docking volumes and complete home spreads sit outside every body", () => {
    for (const structure of SOL.structures) outside(structure.id, structure.position, structure.radius + HULL);
    for (const station of SOL.stations) {
      outside(station.id, station.position, Math.max(station.radius, station.dock) + HULL);
      outside(`${station.id} spread`, station.spread.center, station.spread.radius + HULL);
      expect(distance(station.spread.center, station.position) + station.spread.radius, station.id).toBeLessThan(station.dock);
    }
  });

  test("Earth's stations hang at their declared heights, each with its neighbourhood carried along, in sight of one another over the horizon", () => {
    const earth = SOL.bodies.find(body => body.id === "EARTH")!, at = (id: string) => SOL.structures.find(structure => structure.id === id)!;
    const height = (id: string) => distance(at(id).position, earth.position) - earth.radius;
    for (const [id, metres] of [["FARADAY", 3500], ["ELLIS_YARD", 3000], ["GANTRY_WORKS", 2500]] as const) expect(height(id), id).toBeCloseTo(metres, 0);
    // The placement helpers stand Gantry's places and the debris neighbourhood on the Works' and its anchor's real positions.
    const faraday = at("FARADAY"), inSystem = (offset: Vec3) => add(faraday.position, rotate(faraday.orientation, offset));
    expect(distance(inSystem(placeGantry([903.91, 300.45, -2310.16])), at("GANTRY_WORKS").position)).toBeLessThan(0.01);
    expect(distance(earth.position, inSystem(KESTREL_AT)) - earth.radius).toBeCloseTo(3000, 0);
    const ids = ["ELLIS_YARD", "FARADAY", "GANTRY_WORKS"];
    for (const a of ids) for (const b of ids) if (a < b) {
      const from = at(a).position, along = sub(at(b).position, from);
      const reach = dot(sub(earth.position, from), along) / dot(along, along);
      expect(distance(add(from, scale(along, Math.max(0, Math.min(1, reach)))), earth.position), `${a} sees ${b}`).toBeGreaterThan(earth.radius);
    }
  });

  test("Deimos remains solid and anchors its local road without a recovery station", () => {
    const deimos = SOL.structures.find(structure => structure.id === "DEIMOS_FREEPORT")!;
    expect(deimos.colliders.length).toBeGreaterThan(0);
    expect(SOL.stations.some(station => station.id === deimos.id)).toBe(false);
    const world = systemWorld({ ...SOL, stations: [] }), solids = new Set<Collider>();
    world.colliders(deimos.position, deimos.radius, solid => solids.add(solid));
    for (const solid of deimos.colliders) expect(solids.has(solid)).toBe(true);
    const road = SOL.lanes.find(lane => lane.id === "MARS_ROAD")!;
    expect(road.points.length).toBeGreaterThan(2);
    expect(road.points[0]).toEqual(deimos.position);
    expect(road.points.at(-1)).toEqual(deimos.position);
  });

  test("places, complete fields and enemy spawn volumes remain outside body surfaces", () => {
    for (const poi of SOL.sites) {
      if (!poi.model && !poi.landmark && !poi.field && !poi.cache) {
        // Body-centred environmental extents have no physical geometry or navigation identity.
        expect(poi.colliders).toHaveLength(0);
        expect(SOL.waypoints.has(poi.id)).toBe(false);
      } else if (poi.field) {
        // A field's area, grown by its largest piece (a band's bounding sphere would be far looser than the band).
        const field = poi.field, grow = Math.max(0, ...field.layers.map(l => l.maxRadius), ...field.rocks.map(r => r.radius));
        for (const body of SURFACES) expect(areaGap(field, body.position) - grow, `${poi.id} clears ${body.id}`).toBeGreaterThan(body.radius + HULL);
      } else outside(poi.id, poi.position, poi.fieldRadius + HULL);
      for (const rock of [...poi.field?.rocks ?? [], ...poi.cache ? [poi.cache.rock] : []]) outside(rock.id, rock.position, rock.radius + HULL);
    }
    for (const spawn of SOL_SPAWNS) {
      outside(spawn.id, spawn.position, spawn.radius + hullBound(CONTENT.spaceEnemies[spawn.enemyId]!.hull));
    }
  });

  test("race and quest gate volumes and the legs joining them never cross a body", () => {
    for (const course of [...SOL_RACES.values(), ...SOL_COURSES.values()]) {
      const gates = raceGates(course);
      for (let i = 0; i < gates.length; i++) {
        const gate = gates[i]!;
        outside(`${course.id} gate ${i}`, gate.position, gate.radius + HULL);
        if (i) clearLeg(`${course.id} leg ${i}`, gates[i - 1]!.position, gate.position, HULL);
      }
    }
  });

  test.each(STARTER_ROUTES)("%s -> %s is a clear direct leg", (from, to) => {
    const origin = SOL.structures.find(station => station.id === from) ?? SOL.sites.find(site => site.id === from);
    const destination = SOL.structures.find(station => station.id === to) ?? SOL.sites.find(site => site.id === to);
    clearLeg(`${from} -> ${to}`, origin!.position, destination!.position, HULL);
  });

  test("the belt runs through Ceres and its Reach, and no belt rock stands at a shell", () => {
    const belt = SOL.fields.find(field => field.id === "THE_BELT")!, area = belt.area, ceres = SOL.bodies.find(body => body.id === "CERES")!;
    if (area.shape !== "BAND") throw new Error("the belt is a band");
    const within = (p: Vec3) => {
      const d = sub(p, belt.center);
      return Math.abs(dot(d, area.along)) < area.length && Math.abs(dot(d, area.across)) < area.width && Math.abs(dot(d, area.up)) < area.thickness;
    };
    const reach = SOL.sites.find(site => site.id === "CERES_REACH")!, halcyon = SOL.sites.find(site => site.id === "HALCYON_WRECK")!;
    for (const place of [ceres, reach, halcyon]) expect(within(place.position), place.id).toBe(true);
    let rocks = 0;
    fieldCells(belt, 0, ceres.position, 12_000, pieces => {
      for (const rock of pieces) {
        rocks++;
        outside(rock.id, rock.position, rock.radius + HULL);
      }
    });
    expect(rocks).toBeGreaterThan(20);
    expect(distance(reach.position, halcyon.position)).toBeLessThan(30000);
  });

  test("Occator's bright spots stand in daylight on the side Ceres's arrival and its Reach both see", () => {
    const ceres = SOL.bodies.find(body => body.id === "CERES")!, latitude = 19.82 * Math.PI / 180, longitude = 239.33 * Math.PI / 180;
    const occator = add(add(scale(ceres.prime, Math.cos(latitude) * Math.cos(longitude)), scale(cross(ceres.north, ceres.prime), Math.cos(latitude) * Math.sin(longitude))), scale(ceres.north, Math.sin(latitude)));
    // A third of the way in from the terminator and from each view's limb.
    expect(dot(occator, toSun(SOL, ceres.position)), "sun").toBeGreaterThan(0.5);
    for (const from of [SOL.warpAnchors.get("CERES")!.spread.center, SOL.sites.find(site => site.id === "CERES_REACH")!.position])
      expect(dot(occator, normalize(sub(from, ceres.position)))).toBeGreaterThan(0.5);
  });

  test("home hulls are usable without body or station penetration", () => {
    const world = systemWorld(SOL);
    for (const station of SOL.stations) {
      const poses = [1, 7, 63].map(seed => spreadPose(station, random(seed)));
      for (const pose of poses) {
        const forward = forwardOf(pose.orientation);
        for (const ship of Object.values(CONTENT.ships)) {
          for (const offset of keelOffsets(ship)) {
            const center = add(pose.position, scale(forward, offset));
            world.colliders(center, ship.radius + 1, solid => {
              const hit = contact(center, ship.radius, solid);
              expect(hit?.depth ?? 0, `${station.id} ${ship.id} hull clearance`).toBeLessThan(0.001);
            });
          }
        }
      }
    }
  });
});

// Keep these focused on body math while still using systemWorld's actual large-sphere broadphase.
const BODY_WORLD = systemWorld({ ...SOL, structures: [], stations: [], sites: [], fields: [] });

describe("authored orbital-shell collision rules", () => {
  test.each(SOL.bodies)("$id blocks inward travel while preserving tangential motion and attitude", body => {
    const solid: Collider = { kind: "SPHERE", center: body.position, radius: body.orbitalShell, response: "SLIDE" };
    const orientation = lookRotation([0, 0, -1]);
    const state = {
      ...restingState(add(body.position, [0, 0, body.orbitalShell + STATS.radius + STATS.keel + 0.1]), orientation),
      throttle: 1, velocity: [STATS.maxSpeed * 0.5, 0, -STATS.maxSpeed * 0.5] as Vec3,
    };
    const hit = stepFlight(state, IDLE_INPUT, { ...STATS, accel: 0, driftGrip: 0 }, 0.1, BODY_WORLD);
    expect(hit.impact).toBeGreaterThan(0);
    expect(hit.state.velocity[0]).toBeGreaterThan(STATS.maxSpeed * 0.49);
    expect(hit.state.position[0]).toBeGreaterThan(state.position[0] + STATS.maxSpeed * 0.049);
    expect(hit.state.stun).toBe(0);
    expect(hit.state.throttle).toBe(1);
    expect(hit.state.orientation).toEqual(orientation);
    for (const offset of keelOffsets(STATS)) {
      const center = add(hit.state.position, scale(forwardOf(hit.state.orientation), offset));
      expect(contact(center, STATS.radius, solid)?.depth ?? 0).toBeLessThan(0.0001);
    }
  });
});

/** Read numeric units without pinning the surrounding destination-label wording. */
function distanceMetres(label: string): number {
  const match = label.match(/^([\d,.]+)\s*(m|km|Mm)$/);
  expect(match).not.toBeNull();
  return Number(match![1]!.replaceAll(",", "")) * (match![2] === "Mm" ? 1_000_000 : match![2] === "km" ? 1000 : 1);
}

describe("honest space distance readouts", () => {
  test.each([
    [999_999, 1_000_000], [1_000_000, 1_000_000], [1_200_000, 1_200_000],
    [9_999_499, 9_999_000], [9_999_500, 10_000_000], [10_000_000, 10_000_000],
  ] as const)("%s metres keeps four kilometre digits without rounding to five", (metres, rounded) => {
    const label = distanceText(metres, "space");
    expect(distanceMetres(label)).toBe(rounded);
    expect(label.match(/[a-zA-Z]+$/)?.[0]).toBe(metres >= 9_999_500 ? "Mm" : "km");
  });

  test.each([850, 9999, 10_000, 10_001, 36_224.3])(
    "%s metres changes units without changing scale", metres => {
      const shown = distanceMetres(distanceText(metres, "space"));
      const rounding = metres < 10_000 ? 0.5 : metres < 100_000 ? 50 : 500;
      expect(Math.abs(shown - metres)).toBeLessThanOrEqual(rounding);
    },
  );
});
