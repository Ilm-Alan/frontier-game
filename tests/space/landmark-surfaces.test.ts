import { expect, test } from "bun:test";
import { SHIPS, STARTER_HULL } from "../../content/ships";
import { add, axisAngle, contact, flightPathEntry, length, multiply, rotate, scale, sub, type Vec3 } from "../../src/shared/flight";
import { SOL, systemWorld } from "../../src/shared/space";

const wayfarerRadius = SHIPS.find(ship => ship.id === STARTER_HULL)!.radius;
/** Probes of the site with that id or landmark model, in its own authored coordinates. */
function deployed(key: string) {
  const site = SOL.sites.find(site => site.id === key || site.landmark === key)!;
  const world = systemWorld(SOL);
  const at = (p: Vec3) => add(site.position, rotate(site.rotation, scale(p, site.scale)));
  return {
    touches(p: Vec3) {
      const center = at(p);
      let hit = false;
      world.colliders(center, 0.3, solid => { if (contact(center, 0.3, solid)) hit = true; });
      return hit;
    },
    blocked(from: Vec3, to: Vec3, radius = wayfarerRadius) {
      const start = at(from), end = at(to), move = sub(end, start);
      let hit = false;
      world.colliders(scale(add(start, end), 0.5), length(move) / 2 + radius, solid => {
        if (flightPathEntry(start, move, radius, 1, solid) !== null) hit = true;
      });
      return hit;
    },
  };
}

function bothSides(asset: { blocked(from: Vec3, to: Vec3): boolean }, outside: Vec3, inside: Vec3) {
  expect(asset.blocked(outside, inside)).toBe(true);
  expect(asset.blocked(inside, outside)).toBe(true);
}

test("snare wings collide in their drawn tilted planes without a folded-wing air envelope", () => {
  const site = deployed("satellite-snare");
  expect(site.touches([102.8903, 20.6929, -24.3185])).toBe(true);
  expect(site.touches([-42, 14, -5])).toBe(false);
  expect(site.touches([-39, 25, 30])).toBe(true);
});

test("greenhouse drum sides, domes, keel and tug remain substantial at deployed scale", () => {
  const site = deployed("greenhouse-tug");
  for (const p of [[15.5, 0, 14], [0, 0, -24], [0, -17, -3], [-18, -3, -5], [58, -18, 0]] as Vec3[]) expect(site.touches(p), `${p}`).toBe(true);
  expect(site.blocked([25, 0, 14], [0, 0, 14])).toBe(true);
  expect(site.touches([32, 0, 0])).toBe(false);
});

test("berth saddle and rear rack preserve Wayfarer-sized empty passages", () => {
  const site = deployed("giants-berth");
  expect(site.blocked([0, 15, 0], [0, -12, 0])).toBe(false);
  expect(site.blocked([15, -20, -85], [15, -20, -45])).toBe(false);
  for (const p of [[0, -29, 0], [0, -39, -3], [-52, -23, -63], [35, -25, -70], [0, -43, -64]] as Vec3[]) expect(site.touches(p), `${p}`).toBe(true);
});

test("lifeboat center and fracture stay open while cache lip and empty-slip rails collide", () => {
  const site = deployed("lifeboat-ring");
  expect(site.blocked([0, 0, -40], [0, 0, 40])).toBe(false);
  expect(site.blocked([80, -80, -40], [80, -80, 40])).toBe(false);
  expect(site.blocked([72, -41, 55], [72, -41, 0])).toBe(false);
  // Enter the inhabited annular corridor through the fracture, stopping before the first floor rib at 12 degrees.
  const corridor = (degrees: number): Vec3 => [104 * Math.cos(degrees * Math.PI / 180), 104 * Math.sin(degrees * Math.PI / 180), 0];
  expect(site.blocked(corridor(-4), corridor(8))).toBe(false);
  expect(site.blocked(corridor(8), corridor(16))).toBe(true);
  expect(site.touches(corridor(6))).toBe(false);
  expect(site.touches([104 * Math.cos(Math.PI / 30), 104 * Math.sin(Math.PI / 30), 12])).toBe(true);
  for (const p of [[0, -90, 40], [84, -52, 20], [-104, 0, 0]] as Vec3[]) expect(site.touches(p), `${p}`).toBe(true);
});

test("all six engine bores and stripped side-truss air remain open beside solid webs and rails", () => {
  const site = deployed("engine-sockets");
  for (const x of [-11, 0, 11]) for (const y of [-7, 7]) expect(site.blocked([x, y, -8], [x, y, 10]), `${x},${y}`).toBe(false);
  expect(site.touches([19, 0, -45])).toBe(false);
  for (const p of [[0, 0, 0], [5.5, 7, 0], [21, 0, 5], [17.5, -16.5, -52.5], [0, -16, -83]] as Vec3[]) expect(site.touches(p), `${p}`).toBe(true);
});

test("Outer Marker's open vane mounts and missing counter-vane remain flyable beside solid hardware", () => {
  const site = deployed("outer-marker");
  expect(site.touches([9, 17, 0])).toBe(false);
  expect(site.blocked([-30, -20, -40], [-30, -20, 40])).toBe(false);
  for (const p of [[0, 9, 0], [33, 17, 0], [-31, 22, -3], [0, 48, 0]] as Vec3[]) expect(site.touches(p), `${p}`).toBe(true);
  expect(site.blocked([33, 17, -40], [33, 17, 40])).toBe(true);
});

test("Tranquility's reflector aperture admits a ship while its rim and optical head stop flight", () => {
  const site = deployed("tranquility-beacon");
  expect(site.blocked([22, 18, -40], [22, 18, 40])).toBe(false);
  expect(site.touches([22, 18, 0])).toBe(false);
  for (const p of [[40, 9, 0], [0, 49, 0], [0, -43, 0], [0, 9, 5]] as Vec3[]) expect(site.touches(p), `${p}`).toBe(true);
  expect(site.blocked([0, 9, -40], [0, 9, 40])).toBe(true);
});

test("deployed telescope leaves its optical path and cradle open but catches wing corners and raised cover", () => {
  const scope = deployed("KESTREL_TELESCOPE");
  expect(scope.touches([0, 0, 0])).toBe(false);
  expect(scope.touches([0, -24, -8])).toBe(false);
  expect(scope.blocked([0, 0, -48], [0, 0, 40])).toBe(false);
  expect(scope.blocked([0, -24, -20], [0, -24, 8])).toBe(false);
  bothSides(scope, [-64, -4, 7], [-64, 4, 7]);
  const angle = -18 * Math.PI / 180;
  const wing = (y: number): Vec3 => [23 + 41 * Math.cos(angle) - y * Math.sin(angle), 41 * Math.sin(angle) + y * Math.cos(angle), 7];
  bothSides(scope, wing(-4), wing(4));
  bothSides(scope, [16, 0, 25], [5, 0, 25]);
  bothSides(scope, [-27, 0, 36], [-15, 0, 36]);
  expect(scope.touches([-5, -10, -38])).toBe(true);
});

test("deployed cracked hopper keeps mouth and torn gap clear while both tapered halves, gate and cradle stop flight", () => {
  const hopper = deployed("GANTRY_SPILLED_HOPPER");
  expect(hopper.touches([-15, 10, 0])).toBe(false);
  expect(hopper.blocked([-15, 35, 0], [-15, 0, 0])).toBe(false);
  expect(hopper.blocked([5, 10, -38], [5, 10, -20])).toBe(false);
  bothSides(hopper, [-40, -10, 10], [-18, -10, 10]);
  const angle = -13 * Math.PI / 180;
  const right = (x: number): Vec3 => [11 + x * Math.cos(angle) + 10 * Math.sin(angle), -4 + x * Math.sin(angle) - 10 * Math.cos(angle), 18];
  bothSides(hopper, right(40), right(18));
  bothSides(hopper, [9, -54, 34], [9, -36, 34]);
  bothSides(hopper, [-38.9, -20, -48], [-38.9, -20, -18]);
});

test("deployed water tank opens around its pipe and keeps near-mouth walls, petals, rear closure and tug solid", () => {
  const tank = deployed("TRANSFER_WATER_CANISTER");
  expect(tank.touches([15, 0, -12])).toBe(false);
  expect(tank.blocked([15, 0, -40], [15, 0, 35])).toBe(false);
  expect(tank.touches([29, 0, 22])).toBe(true);
  bothSides(tank, [36, 0, 28], [20, 0, 28]);
  bothSides(tank, [15, 0, -70], [15, 0, -45]);
  bothSides(tank, [8, 0, -12], [0, 0, -12]);
  bothSides(tank, [0, 40, 35], [0, 23, 35]);
  expect(tank.touches([37, -15, 78])).toBe(true);
});

test("Split Booster leaves its broken shell and stage bore open while its walls, nozzle and hatch stop flight", () => {
  const booster = deployed("ELLIS_SPLIT_BOOSTER");
  const stageRotation = multiply(axisAngle([0, 0, 1], -8 * Math.PI / 180), axisAngle([0, 1, 0], 12 * Math.PI / 180));
  const stage = (point: Vec3) => add([15, -8, 35], rotate(stageRotation, point));
  for (const point of [[0, 0, -35], [0, -4, -35], stage([0, 0, 0]), [21, -8, 67]] as Vec3[]) {
    expect(booster.touches(point), `empty space ${point}`).toBe(false);
  }
  for (const point of [[0, -10.5, -30], stage([10.3, 0, 0]), [28.5, -8, 67], [-17, 16, -24]] as Vec3[]) {
    expect(booster.touches(point), `visible surface ${point}`).toBe(true);
  }
  expect(booster.blocked(stage([0, 0, -26]), stage([0, 0, 26]), 1)).toBe(false);
  expect(booster.blocked([0, 8, -35], [0, -4, -35], 1)).toBe(false);
  expect(booster.blocked(stage([20, 0, 0]), stage([0, 0, 0]), 1)).toBe(true);
  expect(booster.blocked([0, -20, -35], [0, -4, -35], 1)).toBe(true);
});
