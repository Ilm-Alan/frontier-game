// Space markers retain authored anchors, physical proximity and explicit navigation intent.
import { expect, test } from "bun:test";
import type { HudMarker } from "../../src/client/space/hud";
import { spaceMarkers } from "../../src/client/space/markers";
import { add, distance, type Quat, type Vec3 } from "../../src/shared/flight";
import { REACH } from "../../src/shared/reach";
import { SOL } from "../../src/shared/space";
import { rockSolid, SOL_MINEABLES } from "../../src/shared/mining";
import { resolveNavigationTarget } from "../../src/shared/waypoint";
import { CONTENT } from "../../src/shared/content";
import { hullBound } from "../../src/shared/enemy-hull";
import { boundaryDistance } from "../../src/shared/space-boundary";
import { Replica } from "../../src/client/net/replica";
import { SOL_RACE_GUIDES } from "../../src/client/space/race";
import { LOCAL_RANGE, motionAt, type Entity } from "../../src/shared/protocol/entities";
import { regionHolding, regionOf, SOL_REGION_EDGES } from "../../src/shared/deep-space";
import { placeMark } from "../../src/client/hud/symbols";

const markerFrame = (ship: Vec3, over: Partial<Parameters<typeof spaceMarkers>[0]> = {}): Parameters<typeof spaceMarkers>[0] => ({
  ship, hull: null, eye: ship, rotation: [0, 0, 0, 1] as Quat, course: null, target: null,
  quests: [], discovered: new Set(), visible: new Set(), rockPlates: { at: -Infinity, rocks: new Map() }, broken: new Set(), rockHealth: new Map(), ships: [], replica: new Replica(), now: 0,
  ownShip: null, inParty: () => false, playerLevel: 1,
  markerAt: () => ({ x: 400, y: 300, onScreen: true, angle: 0 }), ...over,
});

const warpBodies = SOL.bodies.filter(body => SOL.warpAnchors.has(body.id));

test("combat volumes never create phantom targets", () => {
  const owner = SOL.waypoints.get("PHOBOS_SHOAL")!, activity = owner.activities.find(activity => activity.kind === "COMBAT")!;
  const marks = spaceMarkers(markerFrame(activity.position, { discovered: new Set<string>(), visible: new Set<string>() }));
  expect(marks.some(mark => mark.id === activity.markerId)).toBe(false);
});

test("enemy markers read each live replica stance without losing selection or quest identity", () => {
  const position = SOL.waypoints.get("GANTRY_WORKS")!.position, replica = new Replica();
  const enemy: Entity = { id: "cutter", kind: "SPACE_ENEMY", name: "Pirate Cutter", motion: motionAt(position), asOf: 0,
    hostile: false, spaceEnemy: { enemyId: "PIRATE_CUTTER", engaged: null } };
  const objective = { id: "CUTTERS", kind: "DEFEAT" as const, place: { kind: "SPACE" as const, target: "GANTRY_WORKS" },
    target: "PIRATE_CUTTER", count: 2, label: "Defeat the pirates" };
  const frame = markerFrame(position, { replica, target: enemy.id,
    quests: [{ id: "GANTRY_WORKS", position, label: objective.label, objective }] });
  for (const hostile of [false, true, false]) for (const onScreen of [true, false]) for (const tapped of [false, true]) {
    replica.entities.set(enemy.id, { ...enemy, hostile, spaceEnemy: { ...enemy.spaceEnemy!, tapped } });
    frame.markerAt = () => ({ x: 400, y: 300, onScreen, angle: 0 });
    const shown = spaceMarkers(frame).find(mark => mark.id === enemy.id)!;
    expect(shown).toMatchObject({ kind: "HOSTILE", disposition: hostile ? "hostile" : "neutral", tapped,
      selected: true, questRelevant: true, onScreen });
  }
});

test("an enemy's plate carries its level, coloured by the gap to yours, and a star for an elite or a boss alone", () => {
  const position = SOL.waypoints.get("GANTRY_WORKS")!.position, replica = new Replica();
  const frame = markerFrame(position, { replica, playerLevel: 4 });
  for (const [rank, star] of [[undefined, null], ["PRIME", null], ["ELITE", "elite"], ["BOSS", "boss"]] as const) {
    replica.entities.set("cutter", { id: "cutter", kind: "SPACE_ENEMY", name: "Pirate Cutter", motion: motionAt(position), asOf: 0, level: 9,
      hostile: true, rank, spaceEnemy: { enemyId: "PIRATE_CUTTER", engaged: null } });
    expect(spaceMarkers(frame).find(each => each.id === "cutter")).toMatchObject({ level: 9, difficulty: "deadly", star });
  }
});

test("quest guidance keeps its place marked, named by the work until discovered, while eligible live targets are accented too", () => {
  const place = SOL.waypoints.get("GANTRY_WORKS")!, replica = new Replica();
  const objective = { id: "CUTTERS", kind: "DEFEAT" as const, place: { kind: "SPACE" as const, target: place.id },
    target: "PIRATE_CUTTER", count: 2, label: "Defeat the pirates" };
  for (const [id, enemyId] of [["cutter-a", "PIRATE_CUTTER"], ["cutter-b", "PIRATE_CUTTER"], ["drone", "SCOUT_DRONE"]]) {
    replica.entities.set(id!, { id: id!, kind: "SPACE_ENEMY", name: enemyId!, motion: motionAt(place.position), asOf: 0,
      spaceEnemy: { enemyId: enemyId!, engaged: null } });
  }
  const frame = markerFrame(place.position, { replica, discovered: new Set([place.id]), target: "cutter-a",
    quests: [{ id: place.id, position: place.position, label: objective.label, objective }] });
  let marks = spaceMarkers(frame);
  expect(marks.filter(mark => mark.questRelevant).map(mark => mark.id).sort()).toEqual([place.id, "cutter-a", "cutter-b"].sort());
  expect(marks.find(mark => mark.id === "cutter-a")).toMatchObject({ kind: "HOSTILE", selected: true, name: "Pirate Cutter" });
  frame.discovered = new Set();
  expect(spaceMarkers(frame).find(mark => mark.id === place.id)).toMatchObject({ name: objective.label, known: true, questRelevant: true });
  frame.discovered = new Set([place.id]);
  replica.entities.get("cutter-a")!.derelict = true;
  replica.entities.delete("cutter-b");
  marks = spaceMarkers(frame);
  expect(marks.filter(mark => mark.questRelevant).map(mark => mark.id)).toEqual([place.id]);
  expect(marks.find(mark => mark.id === place.id)).toMatchObject({ kind: "WAYPOINT", icon: "works", name: place.name });
  frame.discovered = new Set();
  expect(spaceMarkers(frame).find(mark => mark.id === place.id)).toMatchObject({ name: objective.label, known: true });
  frame.quests = [];
  expect(spaceMarkers(frame).find(mark => mark.id === place.id)).toMatchObject({ name: "Undiscovered", known: false });
});

test("a place flown into by hand is named the moment the ship is inside it, before the shard's discovery arrives; a ride through it names nothing", () => {
  const place = SOL.waypoints.get("GANTRY_WORKS")!, undiscovered = { discovered: new Set<string>() };
  const inside = add(place.position, [0, place.radius + REACH.place.metres - 1, 0]), outside = add(place.position, [0, place.radius + REACH.place.metres + 1, 0]);
  const marked = (ship: Vec3, charting: boolean, visible = new Set<string>()) =>
    spaceMarkers(markerFrame(ship, { ...undiscovered, charting, visible })).find(mark => mark.id === place.id);
  expect(marked(inside, true)).toMatchObject({ name: place.name, known: true, icon: "works" });
  expect(marked(inside, false)).toMatchObject({ name: "Undiscovered", known: false });
  // Held in view past the boundary it never entered (a ride's end beside it): still unknown.
  expect(marked(outside, true, new Set([place.id]))).toMatchObject({ name: "Undiscovered", known: false });
});

test("a Warp into another region marks only the planet ahead, and only if it was marked as the ride began, fading it out over the ride's first half", () => {
  for (const body of warpBodies) {
    const point = SOL.warpAnchors.get(body.id)!, edge = SOL_REGION_EDGES.find(each => each.regionId === body.id)!;
    // Even quest guidance to another body gives way on the ride.
    const others = [warpBodies.find(each => each !== body)!];
    const quests = others.map(each => ({ id: each.id, position: each.position, label: "Go there" }));
    const ship = add(edge.center, [0, edge.radius * 1.5, 0]);
    const off = spaceMarkers(markerFrame(ship, { quests }));
    for (const each of [body, ...others]) expect(off.find(mark => mark.id === each.id)?.fade).toBeUndefined();
    expect(off.some(mark => mark.id === body.id)).toBe(false);
    for (const each of others) expect(off.some(mark => mark.id === each.id)).toBe(true);
    for (const seconds of [4, 25]) for (const marked of [true, false]) {
      const warpingInto = { anchorId: point.id, startedAt: 1000, arrivesAt: 1000 + seconds * 1000, marked };
      for (const [elapsed, fade] of [[0, undefined], [0.25, 0.5], [0.45, 0.1], [0.5, null], [1, null]] as const) {
        const marks = spaceMarkers(markerFrame(ship, { quests, warpingInto, now: warpingInto.startedAt + elapsed * seconds * 1000 }));
        for (const each of others) expect(marks.some(mark => mark.id === each.id)).toBe(false);
        const ahead = marks.find(mark => mark.id === body.id);
        if (!marked || fade === null) expect(ahead).toBeUndefined();
        else if (fade === undefined) {
          expect(ahead).toMatchObject({ name: body.name });
          expect(ahead!.fade).toBeUndefined();
        }
        else expect(ahead?.fade).toBeCloseTo(fade, 6);
      }
    }
  }
});

test("a ride's planet unmarked at its start stays unmarked even when guidance or the course names it", () => {
  const body = warpBodies[0]!, ship = add(body.position, [0, body.radius * 50, 0]);
  const course = resolveNavigationTarget(SOL, { kind: "BODY", bodyId: body.id });
  const warpingInto = { anchorId: body.id, startedAt: 0, arrivesAt: 20_000, marked: false };
  const marks = spaceMarkers(markerFrame(ship, { course, warpingInto, quests: [{ id: body.id, position: body.position, label: "Go there" }] }));
  expect(marks.some(mark => mark.id === body.id)).toBe(false);
});

test("a Warp into another region keeps only enemies, player ships and the planet ahead marked", () => {
  const [rockId, rock] = [...SOL_MINEABLES][0]!, ship = add(rock.rock.position, [0, rockSolid(rock.rock) + 50, 0]);
  const into = warpBodies.find(body => regionHolding(SOL, ship) !== body.id)!, replica = new Replica();
  replica.entities.set("drone", { id: "drone", kind: "SPACE_ENEMY", name: "Scout Drone", motion: motionAt(ship), asOf: 0,
    spaceEnemy: { enemyId: "SCOUT_DRONE", engaged: null } });
  const entity: Entity & { ship: NonNullable<Entity["ship"]> } = { id: "stranger", kind: "SHIP", name: "Stranger", motion: motionAt(ship), asOf: 0,
    ship: { hull: "TEST", ownerId: "stranger", ownerName: "Stranger", cargo: null } };
  const frame = (anchorId: string | null) => markerFrame(ship, { replica, target: rockId, warpingInto: anchorId ? { anchorId, startedAt: 0, arrivesAt: 60_000, marked: true } : null,
    ships: [{ id: entity.id, entity, position: ship }], quests: [{ id: "guide", position: add(ship, [900, 0, 0]), label: "Go there" }] });
  const kinds = (marks: HudMarker[]) => new Set(marks.filter(mark => mark.id !== into.id).map(mark => mark.kind));
  expect(kinds(spaceMarkers(frame(null)))).toEqual(new Set(["WAYPOINT", "GUIDE", "RESOURCE", "HOSTILE", "SHIP"]));
  const riding = spaceMarkers(frame(SOL.warpAnchors.get(into.id)!.id));
  expect(kinds(riding)).toEqual(new Set(["HOSTILE", "SHIP"]));
  expect(riding.some(mark => mark.id === into.id)).toBe(true);
});

test("a world is never marked for being near: only as your course or as quest guidance, and then at any distance and off the screen too", () => {
  const inView = { markerAt: () => ({ x: 400, y: 300, onScreen: true, angle: 0 }) }, away = { markerAt: () => ({ x: 44, y: 300, onScreen: false, angle: 1 }) };
  for (const body of SOL.bodies) {
    const altitude = (metres: number) => add(body.position, [0, body.orbitalShell + metres, 0]);
    const near = altitude(10), far = altitude(REACH.place.metres * 5);
    const course = resolveNavigationTarget(SOL, { kind: "BODY", bodyId: body.id });
    const guidance = [{ id: body.id, position: body.position, label: "Go there" }];
    for (const ship of [near, far]) {
      expect(spaceMarkers(markerFrame(ship, inView)).some(mark => mark.id === body.id)).toBe(false);
      const found = spaceMarkers(markerFrame(ship, { ...away, course })).filter(mark => mark.course);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ id: body.id, name: body.name, icon: placeMark(body.id), kind: "BODY", position: body.position, known: true, selected: true, navigation: true, onScreen: false });
      expect(spaceMarkers(markerFrame(ship, { ...away, quests: guidance })).find(mark => mark.id === body.id)).toMatchObject({ questRelevant: true, onScreen: false });
    }
  }
});

test("a world's distance runs to where it stops the flown hull, nose on, and it reads arrived there", () => {
  const hull = { radius: 4, keel: 7 };
  for (const body of SOL.bodies) {
    const course = resolveNavigationTarget(SOL, { kind: "BODY", bodyId: body.id });
    const marked = (centre: number) => spaceMarkers(markerFrame(add(body.position, [0, centre, 0]), { hull, course })).find(mark => mark.id === body.id)!;
    const stopped = body.orbitalShell + hull.radius + hull.keel;
    expect(marked(stopped + 250).distance).toBeCloseTo(250, 6);
    expect(marked(stopped + 250).arrived).toBe(false);
    // Nose on, the hull meets the shell here; belly on it sinks its keel's length nearer, and still reads arrived.
    for (const centre of [stopped, body.orbitalShell + hull.radius]) {
      expect(marked(centre).distance).toBeLessThan(0.5);
      expect(marked(centre).arrived).toBe(true);
    }
  }
});

test("a Warp candidate gains no marker of its own, and keeps its ring only where it is already marked", () => {
  for (const body of warpBodies) {
    const ship = add(body.position, [0, body.radius + REACH.place.metres * 5, 0]);
    expect(spaceMarkers(markerFrame(ship, { warpCandidate: body.id })).some(mark => mark.id === body.id)).toBe(false);
    const course = resolveNavigationTarget(SOL, { kind: "BODY", bodyId: body.id });
    expect(spaceMarkers(markerFrame(ship, { warpCandidate: body.id, course })).find(mark => mark.id === body.id)).toMatchObject({ warpCandidate: true, selected: true });
  }
});

test("quest guidance into another region marks that region's planet until the ship is in its region", () => {
  const place = SOL.waypoints.get("FARADAY")!, home = regionOf(SOL, place.position);
  const quests = [{ id: place.id, position: place.position, label: "Defeat Magpie", waypointId: place.id }];
  const away = { quests, discovered: new Set([place.id]), markerAt: () => ({ x: 44, y: 300, onScreen: false, angle: 1 }) };
  let elsewhere = 0;
  for (const body of warpBodies) {
    const guided = spaceMarkers(markerFrame(SOL.warpAnchors.get(body.id)!.spread.center, away)).filter(mark => mark.questRelevant);
    if (body.id === home.id) {
      expect(guided).toMatchObject([{ id: place.id, name: place.name }]);
      continue;
    }
    elsewhere++;
    expect(guided).toMatchObject([{ id: home.id, name: home.name, kind: "BODY", position: home.position, onScreen: false }]);
  }
  expect(elsewhere).toBeGreaterThan(0);
});

test("a race course is its beacon's marker, with a bearing from anywhere, named only once its host place is found", () => {
  for (const [raceId, guide] of SOL_RACE_GUIDES) {
    const course = resolveNavigationTarget(SOL, { kind: "RACE", raceId })!;
    expect(course).toMatchObject({ waypointId: guide.beacon.waypointId, markerId: guide.beacon.id, position: guide.beacon.position });
    const away = { course, markerAt: () => ({ x: 44, y: 300, onScreen: false, angle: 1 }) }, far: Vec3 = [0, 80000, 0];
    for (const known of [false, true]) {
      const marks = spaceMarkers(markerFrame(far, { ...away, discovered: new Set(known ? [guide.beacon.waypointId!] : []) })).filter(mark => mark.course);
      expect(marks).toHaveLength(1);
      expect(marks[0]).toMatchObject({ id: guide.beacon.id, known, icon: known ? "race" : "unknown", navigation: true, onScreen: false, arrived: false });
    }
    // At 0 m, inside the race's boundary, it drops its range like any other place.
    const race = SOL.waypoints.get(guide.beacon.waypointId!)!.activities.find(activity => activity.kind === "RACE" && activity.raceId === raceId)!;
    expect(spaceMarkers(markerFrame(race.position, { ...away, discovered: new Set([guide.beacon.waypointId!]) })).find(mark => mark.course))
      .toMatchObject({ id: guide.beacon.id, distance: 0, arrived: true });
  }
});

test("local resources use collision-boundary range and retention, never revealing discoveries or retaining depleted nodes", () => {
  const node = [...SOL_MINEABLES.values()].find(node => node.kind === "ROCK")!;
  // Every other node is depleted, so the cap never hides this one.
  const id = node.rock.id, visible = new Set<string>(), discovered = new Set<string>(), broken = new Set([...SOL_MINEABLES.keys()].filter(other => other !== id));
  const at = (range: number, target: string | null = null) =>
    spaceMarkers(markerFrame(add(node.rock.position, [0, range + rockSolid(node.rock), 0]), { visible, discovered, broken, target })).find(mark => mark.id === id);
  expect(at(1501)).toBeUndefined();
  const shown = at(1499.999)!;
  expect(shown).toMatchObject({ kind: "RESOURCE", selected: false });
  expect(shown.distance).toBeCloseTo(1499.999, 5);
  expect(at(1599.999)).toBeDefined();
  expect(at(1601)).toBeUndefined();
  expect(at(1501)).toBeUndefined();
  expect(at(1499.999)).toBeDefined();
  broken.add(id);
  expect(at(0, id)).toBeUndefined();
  expect(visible.has(id)).toBe(false);
  broken.delete(id);
  expect(at(1550)).toBeUndefined();
  expect(at(5000, id)).toMatchObject({ selected: true });
  expect(visible.has(id)).toBe(false);
  expect(at(5000)).toBeUndefined();
  expect(discovered.size).toBe(0);
});

test("mineable bars follow authoritative damage, restoration and depletion, on the target and on any hurt rock, salvage or cache", () => {
  const nodes = [...SOL_MINEABLES.values()];
  const representatives = [
    nodes.find(node => node.kind === "ROCK" && !node.seam)!,
    nodes.find(node => node.kind === "ROCK" && node.seam)!,
    nodes.find(node => node.kind === "SALVAGE")!,
    nodes.find(node => node.kind === "CACHE")!,
  ];
  for (const node of representatives) {
    const id = node.rock.id, rockHealth = new Map<string, number>(), broken = new Set<string>();
    const frame = markerFrame(node.rock.position, { rockHealth, broken });
    const mark = (target: string | null = null) => spaceMarkers({ ...frame, target }).find(mark => mark.id === id);
    expect(mark()?.vital).toBeUndefined();
    expect(mark(id)?.vital).toEqual({ kind: "health", share: 1 });
    for (const [health, share] of [[.4, .4], [1, 1], [-.1, 0], [1.1, 1]] as const) {
      rockHealth.set(id, health);
      expect(mark(id)?.vital).toEqual({ kind: "health", share });
      // Untargeted, as a ground nameplate: the bar only while hurt.
      expect(mark()?.vital).toEqual(share < 1 ? { kind: "health", share } : undefined);
    }
    broken.add(id);
    rockHealth.delete(id);
    expect(mark(id)).toBeUndefined();
    expect(frame.visible.has(id)).toBe(false);
    broken.delete(id);
    expect(mark(id)?.vital).toEqual({ kind: "health", share: 1 });
  }
});

test("player ships enter at the space presence range, retain 100 metres beyond, and selection never bypasses range", () => {
  const id = "player-range", visible = new Set<string>(), position: Vec3 = [0, 0, 0], reach = REACH.ship.metres;
  const entity: Entity & { ship: NonNullable<Entity["ship"]> } = {
    id, kind: "SHIP", name: "Pilot", motion: motionAt(position), asOf: 0,
    ship: { hull: "TEST", ownerId: "pilot", ownerName: "Pilot", cargo: null },
  };
  const ships = [{ id, entity, position }];
  const at = (range: number, target: string | null = null, history = visible) =>
    spaceMarkers(markerFrame([0, range, 0], { visible: history, ships, target })).find(mark => mark.id === id);
  expect(at(reach + 1, id)).toBeUndefined();
  expect(visible.has(id)).toBe(false);
  expect(at(reach)).toMatchObject({ kind: "SHIP", name: "Pilot", selected: false, distance: reach });
  expect(at(reach + 100, id)).toMatchObject({ selected: true, distance: reach + 100 });
  expect(at(reach + 100, null, new Set())).toBeUndefined();
  expect(at(reach + 101, id)).toBeUndefined();
  expect(visible.has(id)).toBe(false);
  expect(at(reach + 1)).toBeUndefined();
  expect(at(reach)).toBeDefined();
  entity.derelict = true;
  expect(at(0, id)).toBeUndefined();
  expect(visible.has(id)).toBe(false);
  entity.derelict = false;
  expect(at(reach + 50)).toBeUndefined();
  expect(at(reach)).toBeDefined();
  entity.lingering = true;
  expect(at(0, id)).toBeUndefined();
  expect(visible.has(id)).toBe(false);
  entity.lingering = false;
  expect(at(reach + 50, id)).toBeUndefined();
  expect(at(reach, id)).toMatchObject({ selected: true });
  spaceMarkers(markerFrame(position, { visible }));
  expect(visible.has(id)).toBe(false);
  expect(at(reach + 50)).toBeUndefined();
});

test("enemy markers give the space presence range from the collision boundary with 100 metres retention and no stale respawn history", () => {
  const replica = new Replica(), visible = new Set<string>(), id = "enemy-range", reach = LOCAL_RANGE.space;
  const entity: Entity = { id, kind: "SPACE_ENEMY", name: "Marauder", motion: motionAt([0, 0, 0]), asOf: 0,
    spaceEnemy: { enemyId: "PIRATE_MARAUDER", engaged: null } };
  replica.entities.set(id, entity);
  const at = (range: number, target: string | null = null) =>
    spaceMarkers(markerFrame([0, 0, -(range + hullBound(CONTENT.spaceEnemies.PIRATE_MARAUDER!.hull))], { visible, replica, target })).find(mark => mark.id === id);
  expect(at(reach + 1)).toBeUndefined();
  const shown = at(reach)!;
  expect(shown.kind).toBe("HOSTILE");
  expect(shown.distance).toBe(reach);
  expect(at(reach + 100)).toBeDefined();
  expect(at(reach + 101)).toBeUndefined();
  expect(at(reach + 1)).toBeUndefined();
  expect(at(9000, id)).toMatchObject({ selected: true });
  expect(visible.has(id)).toBe(false);
  expect(at(reach)).toBeDefined();
  replica.entities.delete(id);
  expect(at(reach)).toBeUndefined();
  expect(visible.has(id)).toBe(false);
  replica.entities.set(id, entity);
  expect(at(reach + 50)).toBeUndefined();
  expect(at(reach)).toBeDefined();
  entity.derelict = true;
  expect(at(0)).toBeUndefined();
  expect(visible.has(id)).toBe(false);
});

test("every enemy and player ship in range and in view is drawn, however many", () => {
  const open: Vec3 = [0, 80000, 0], replica = new Replica(), DRONES = 20, SHIPS = 5;
  for (let i = 0; i < DRONES; i++) replica.entities.set(`drone-${i}`, { id: `drone-${i}`, kind: "SPACE_ENEMY", name: "SCOUT_DRONE",
    motion: motionAt(add(open, [0, 0, 100 + 50 * i])), asOf: 0, spaceEnemy: { enemyId: "SCOUT_DRONE", engaged: null } });
  const ships = Array.from({ length: SHIPS }, (_, i) => {
    const id = `ship-${i}`, position = add(open, [0, 20, 100 + 50 * i]);
    const entity: Entity & { ship: NonNullable<Entity["ship"]> } = { id, kind: "SHIP", name: id, motion: motionAt(position), asOf: 0,
      ship: { hull: "TEST", ownerId: `captain-${i}`, ownerName: id, cargo: null } };
    return { id, entity, position };
  });
  const drawn = spaceMarkers(markerFrame(open, { replica, ships })).filter(mark => mark.kind === "HOSTILE" || mark.kind === "SHIP");
  expect(drawn).toHaveLength(DRONES + SHIPS);
});

test("rocks in view share six plates beside the target, nearest first, and fade in and out as they trade them", () => {
  const centre = SOL.waypoints.get("GANTRY_ROCKS")!.position;
  const byRange = (from: Vec3) => [...SOL_MINEABLES.values()].sort((a, b) => distance(a.rock.position, from) - distance(b.rock.position, from));
  const far = byRange(centre)[60]!, rockPlates = { at: -Infinity, rocks: new Map() };
  const rocks = (frame: Parameters<typeof spaceMarkers>[0]) => spaceMarkers(frame).filter(mark => mark.kind === "RESOURCE");
  // Six of a hundred rocks in view, and the target besides; whole on arrival.
  const first = rocks(markerFrame(centre, { rockPlates, target: far.rock.id, now: 1000 }));
  expect(first).toHaveLength(7);
  expect(first.some(mark => mark.id === far.rock.id)).toBe(true);
  expect(first.every(mark => mark.fade === undefined)).toBe(true);
  // Flown to the far rock, its neighbours take the plates over 0.3 s: a tenth of a second in, both sets show, part faded.
  const elsewhere = far.rock.position, before = new Set(first.map(mark => mark.id));
  const mid = rocks(markerFrame(elsewhere, { rockPlates, now: 1100 }));
  const leaving = mid.filter(mark => before.has(mark.id) && mark.fade !== undefined), coming = mid.filter(mark => !before.has(mark.id));
  expect(leaving.length).toBeGreaterThan(0);
  for (const mark of leaving) expect(mark.fade).toBeCloseTo(2 / 3, 5);
  for (const mark of coming) expect(mark.fade).toBeCloseTo(1 / 3, 5);
  const settled = rocks(markerFrame(elsewhere, { rockPlates, now: 1400 }));
  expect(settled).toHaveLength(6);
  expect(settled.every(mark => mark.fade === undefined)).toBe(true);
});

test("rocks a quest's core samples come from take the six plates first, and off the screen only the nearest of them keeps a bearing", () => {
  const centre = SOL.waypoints.get("GANTRY_ROCKS")!.position, iron = (id: string) => SOL_MINEABLES.get(id)?.ore === "IRON_ORE";
  const from = (at: Vec3) => (a: { rock: { position: Vec3 } }, b: { rock: { position: Vec3 } }) => distance(a.rock.position, at) - distance(b.rock.position, at);
  // Beside the field's middle cobalt rock, so a rock the quest doesn't want is the nearest of all.
  const ship = [...SOL_MINEABLES.values()].filter(rock => rock.ore === "COBALT_ORE").sort(from(centre))[0]!.rock.position;
  const objective = CONTENT.quests.ROCK_HOUNDS!.objectives.find(({ id }) => id === "SAMPLES")!;
  const quest = [{ id: "ORE", position: centre, label: objective.label, objective }];
  const rocks = (over: Partial<Parameters<typeof spaceMarkers>[0]>) => spaceMarkers(markerFrame(ship, over)).filter(mark => mark.kind === "RESOURCE");
  expect(rocks({}).some(mark => !iron(mark.id))).toBe(true);
  // In view: six plates however many iron rocks are near, every one iron and accented.
  const shown = rocks({ quests: quest });
  expect(shown).toHaveLength(6);
  expect(shown.every(mark => iron(mark.id) && mark.questRelevant)).toBe(true);
  // Behind the view: one bearing, to the nearest iron.
  const behind = rocks({ quests: quest, markerAt: () => ({ x: 0, y: 300, onScreen: false, angle: Math.PI }) });
  const closest = [...SOL_MINEABLES.values()].filter(rock => rock.ore === "IRON_ORE")
    .sort((a, b) => boundaryDistance(ship, a.rock.position, rockSolid(a.rock)) - boundaryDistance(ship, b.rock.position, rockSolid(b.rock)))[0]!;
  expect(behind.map(mark => mark.id)).toEqual([closest.rock.id]);
});

test("off the screen only the target, enemies fighting you, quest work, party ships and your course keep a bearing", () => {
  const open: Vec3 = [0, 80000, 0], replica = new Replica();
  const enemy = (id: string, engaged: string | null = null, enemyId = "SCOUT_DRONE") => replica.entities.set(id, { id, kind: "SPACE_ENEMY", name: id,
    motion: motionAt(add(open, [0, 0, -300])), asOf: 0, spaceEnemy: { enemyId, engaged } });
  enemy("idle");
  enemy("fighting", "own");
  enemy("targeted");
  enemy("wanted", null, "PIRATE_CUTTER");
  const objective = { id: "CUTTERS", kind: "DEFEAT" as const, place: { kind: "SPACE" as const, target: "GANTRY_WORKS" },
    target: "PIRATE_CUTTER", count: 1, label: "Defeat the pirates" };
  const ships = ["stranger", "wingmate"].map(id => ({ id, position: add(open, [0, 0, -300]),
    entity: { id, kind: "SHIP" as const, name: id, motion: motionAt(add(open, [0, 0, -300])), asOf: 0,
      ship: { hull: "TEST", ownerId: `captain-${id}`, ownerName: id, cargo: null } } }));
  // Everything stands behind the view; the projection says so.
  const frame = markerFrame(open, { replica, ships, ownShip: "own", target: "targeted", inParty: id => id === "captain-wingmate",
    quests: [{ id: "CUTTERS", position: open, label: objective.label, objective }],
    markerAt: () => ({ x: 0, y: 300, onScreen: false, angle: Math.PI }) });
  const physical = () => spaceMarkers(frame).filter(mark => mark.kind === "HOSTILE" || mark.kind === "SHIP").map(mark => mark.id).sort();
  expect(physical()).toEqual(["fighting", "targeted", "wanted", "wingmate"]);
  // Only the enemy engaged with you is drawn as fighting; quest work and the target keep their own look.
  expect(spaceMarkers(frame).filter(mark => mark.fighting).map(mark => mark.id)).toEqual(["fighting"]);
  // The same things in view all show.
  frame.markerAt = () => ({ x: 400, y: 300, onScreen: true, angle: 0 });
  expect(physical()).toEqual(["fighting", "idle", "stranger", "targeted", "wanted", "wingmate"]);
});

test("a place nearby shows only in view, while your course keeps its bearing", () => {
  const place = SOL.waypoints.get("GANTRY_ROCKS")!, ship = place.position;
  const behind = { markerAt: () => ({ x: 0, y: 300, onScreen: false, angle: Math.PI }) };
  expect(spaceMarkers(markerFrame(ship, behind)).some(mark => mark.id === place.id)).toBe(false);
  const course = resolveNavigationTarget(SOL, { kind: "WAYPOINT", waypointId: place.id });
  expect(spaceMarkers(markerFrame(ship, { ...behind, course })).some(mark => mark.id === place.id)).toBe(true);
  expect(spaceMarkers(markerFrame(ship)).some(mark => mark.id === place.id)).toBe(true);
});

