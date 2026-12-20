import { expect, test } from "bun:test";
import { earthshine, GALAXY_CORE, GALAXY_POLE, galacticDirection, skyHarmonics, skyIrradiance, skyLight, skyRadiance, type SkyLight, type SkyViewIn } from "../../src/shared/space-sky";
import { linearColor, SKY, SKY_FIELD } from "../../src/shared/look";
import { ECLIPTIC_POLE } from "../../src/shared/sol-frame";
import { SOL, toSun } from "../../src/shared/space";
import { rotate } from "../../src/shared/flight";
import { WORKS_DISH, YARD_SUN } from "../../src/shared/depot-shape";
import { FARADAY_SHAPE } from "../../src/shared/station-shape";

const DEG = Math.PI / 180;
const angle = (a: readonly number[], b: readonly number[]) =>
  Math.acos(Math.min(1, (a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!) / Math.hypot(a[0]!, a[1]!, a[2]!) / Math.hypot(b[0]!, b[1]!, b[2]!))) / DEG;
/** The sun in a station's own axes, from where it flies. */
const sunAt = (id: string) => {
  const { orientation: q, position } = SOL.structures.find(s => s.id === id)!;
  return rotate([-q[0], -q[1], -q[2], q[3]], toSun(SOL, position));
};

const EMPTY_SKY: SkyLight = {
  bodies: [], bodySun: [2, 2, 2], space: [0.02, 0.03, 0.04],
  field: { gain: 0, toSun: [0, 0, -1], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], air: null },
};

test("a uniform sky gives the same diffuse light to opposing faces", () => {
  const harmonics = skyHarmonics(EMPTY_SKY, new Float64Array(27));
  for (const normal of [[0, 0, 1], [0, 0, -1], [1, 0, 0]]) {
    const light = skyIrradiance(harmonics, normal);
    for (let channel = 0; channel < 3; channel++) expect(light[channel]).toBeCloseTo(EMPTY_SKY.space[channel]!, 6);
  }
});

test("a lit body replaces background radiance and lights the face pointing toward it", () => {
  const sky: SkyLight = { ...EMPTY_SKY,
    bodies: [{ center: [0, 0, 10], radius: 5, toSun: [0, 0, -1], albedo: [0.5, 0.25, 0.1] }],
  };
  const radiance = [0, 0, 0];
  skyRadiance(sky, 0, 0, 1, radiance);
  expect(radiance).toEqual([1, 0.5, 0.2]);
  skyRadiance(sky, 0, 0, -1, radiance);
  expect(radiance).toEqual([0.02, 0.03, 0.04]);
  const harmonics = skyHarmonics(sky, new Float64Array(27));
  const toward = skyIrradiance(harmonics, [0, 0, 1]), away = skyIrradiance(harmonics, [0, 0, -1]);
  expect(toward[0]).toBeGreaterThan(away[0]);
  expect(toward[0]).toBeGreaterThan(EMPTY_SKY.space[0]);
});

test("the body a surface eye stands on lends nothing to its sky, a rounding error over its radius included", () => {
  const radius = 1_737_400, view = (bodies: SkyViewIn["bodies"]): SkyViewIn => ({ sunDirection: [0, 1, 0], axes: { x: [1, 0, 0], y: [0, 1, 0] }, bodies });
  const harmonics = (bodies: SkyViewIn["bodies"]) => skyHarmonics(skyLight(view(bodies), [1, 1, 1], 1, 1), new Float64Array(27));
  const bare = harmonics([]);
  for (const over of [-1e-10, 0, 1e-10, 1e-9]) {
    const stood = harmonics([{ kind: "LUNA", center: [0, -radius * (1 + over), 0], radius, toSun: [0, 1, 0] }]);
    for (let k = 0; k < 27; k++) expect(stood[k]).toBeCloseTo(bare[k]!, 9);
  }
});

test("the environmental mean keeps shade coloured opposite a directional sky lobe", () => {
  const harmonics = new Float64Array(27);
  harmonics.set([0.03, 0.04, 0.05]);
  harmonics.set([0.024, 0.032, 0.04], 6);
  const toward = earthshine(harmonics, [0, 0, 1]), away = earthshine(harmonics, [0, 0, -1]);
  for (let channel = 0; channel < 3; channel++) {
    expect(away[channel]!).toBeGreaterThan(0);
    expect(toward[channel]!).toBeGreaterThan(away[channel]!);
  }
  expect(away[2]).toBeGreaterThan(away[0]);
});

test("the CPU's Milky Way is the painted galaxy's level, its core brighter by the fitted ratio, and none off the plane", () => {
  const sky: SkyLight = { ...EMPTY_SKY, space: [0, 0, 0], field: { ...EMPTY_SKY.field, gain: 1, toSun: GALAXY_CORE.map(c => -c) as [number, number, number] } };
  const light = (d: readonly number[]) => { const out = [0, 0, 0]; skyRadiance(sky, d[0]!, d[1]!, d[2]!, out); return out; };
  const tone = linearColor(SKY_FIELD.galaxy.tone);
  const core = light(GALAXY_CORE), pole = light(GALAXY_POLE);
  for (let k = 0; k < 3; k++) {
    expect(core[k]).toBeCloseTo(tone[k]! * SKY.galaxy.level * SKY_FIELD.galaxy.share * SKY_FIELD.galaxy.core, 3);
    expect(pole[k]!).toBeLessThan(core[k]! * 1e-2);
  }
});

// The sky stands as it truly does at the June solstice over Sol's Earth: the measured stars turned so Polaris sits over
// Earth's pole and the sun lies on the ecliptic, opposite the Galaxy's core; what was built to face the sun faces it.
test("the sky's frame is the June solstice's over Earth, and sun-facing hardware faces the sun", () => {
  const earth = SOL.bodies.find(b => b.id === "EARTH")!, sun = toSun(SOL, earth.position);

  expect(angle(galacticDirection(123.28, 26.46), earth.north)).toBeLessThan(1);
  expect(angle(galacticDirection(186.4, 0), sun)).toBeLessThan(1);
  expect(Math.abs(90 - angle(sun, ECLIPTIC_POLE))).toBeLessThan(0.2);
  expect(angle(sun, earth.north)).toBeCloseTo(90 - 23.4, 0);
  expect(angle(sun, GALAXY_CORE)).toBeGreaterThan(170);
  expect(angle(YARD_SUN, sunAt("ELLIS_YARD"))).toBeLessThan(0.5);
  const { yaw, tilt } = WORKS_DISH;
  expect(angle([Math.sin(tilt) * Math.sin(yaw), Math.cos(tilt), Math.sin(tilt) * Math.cos(yaw)], sunAt("GANTRY_WORKS"))).toBeLessThan(1);
  // Faraday's wings turn only about their east-west boom: square to the sun as far as that turn reaches.
  const faraday = sunAt("FARADAY"), wing = FARADAY_SHAPE.solarWings[0]!.tilt;
  expect(Math.abs(wing - Math.atan2(faraday[2], faraday[1])) / DEG).toBeLessThan(0.5);
});

// Each hub's view is authored against the sun: a turn of Sol's hour that leaves one of these in the dark or into the
// glare is caught here, not by a player arriving at a black Mars.
test("every hub keeps its sun up, the Moon lit across from Faraday, and the planets inner and outer", () => {
  const elevation = (id: string) => Math.asin(sunAt(id)[1]) / DEG;
  expect(elevation("FARADAY")).toBeGreaterThan(20);
  expect(elevation("FARADAY")).toBeLessThan(45);
  for (const id of ["ELLIS_YARD", "GANTRY_WORKS", "LUNAR_HIGHPORT", "DEIMOS_FREEPORT"]) expect(elevation(id)).toBeGreaterThan(10);
  const at = (id: string) => SOL.structures.find(s => s.id === id)!.position;
  const seen = (from: readonly number[], body: string) => angle(SOL.bodies.find(b => b.id === body)!.position.map((c, k) => c - from[k]!), toSun(SOL, from));
  const faradayAt = at("FARADAY");
  // Bright gibbous, not a crescent or an almost-full disc that loses its terminator.
  expect(seen(faradayAt, "LUNA")).toBeGreaterThan(120);
  expect(seen(faradayAt, "LUNA")).toBeLessThan(150);
  const q = SOL.structures.find(s => s.id === "FARADAY")!.orientation;
  const moon = rotate([-q[0], -q[1], -q[2], q[3]], SOL.bodies.find(b => b.id === "LUNA")!.position.map((c, k) => c - faradayAt[k]!));
  const moonHeight = Math.asin(moon[1] / Math.hypot(...moon)) / DEG;
  expect(moonHeight).toBeGreaterThan(10);
  expect(moonHeight).toBeLessThan(25);
  expect(moon[0]).toBeLessThan(-Math.hypot(...moon) * 0.9);
  expect(seen(faradayAt, "MARS")).toBeGreaterThan(90);
  expect(seen(faradayAt, "VENUS")).toBeLessThan(47);
  // A new pilot's first trips, Faraday to Ellis Yard and to Gantry Works, are flown with the sun behind.
  expect(angle(at("ELLIS_YARD").map((c, k) => c - faradayAt[k]!), toSun(SOL, faradayAt))).toBeGreaterThan(110);
  expect(angle(at("GANTRY_WORKS").map((c, k) => c - faradayAt[k]!), toSun(SOL, faradayAt))).toBeGreaterThan(95);
});
