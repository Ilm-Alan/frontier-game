// The TABLE spot's presets: a tabletop centrepiece. Each origin is the tabletop under its middle, its front +z, no wider
// than 0.3 m and no taller than 0.35 m. `decor:fruit-bowl`: a turned brass bowl heaped with apples and a pear.
// `decor:wildflower-jar`: a glass jar of wild flowers tied with twine. `decor:opal-table-lamp`: an opal globe on a chrome
// stem, the Fleet's lamp: a bulb inside the glass, its light left to pool on the table. `decor:holo-globe`: a projector's
// plinth and, above it, a planet and its ring in glowing cyan wire (readouts: they light nothing).
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { concat, type MeshData, type Part } from "../core/mesh";
import { flat, glow, lamp, meshPart, tone } from "../core/paint";
import type { Vec3 } from "../core/types";
import { aim, along, colourPart, limb, post, ring, smooth, swatchPart } from "./craft";
import { lathe, mixHex } from "./surface";

const DEG = Math.PI / 180;
const union = (parts: Manifold[]) => manifold().Manifold.union(parts);

// ---- fruit bowl ---------------------------------------------------------------------------------------------------

/** The bowl: the sphere its wall is turned from (radius, its bottom's height), the rim's radius and the wall's thickness. */
const BOWL = { sphere: 0.15, bottom: 0.036, rim: 0.14, wall: 0.004 } as const;
const BOWL_CENTRE = BOWL.bottom + BOWL.sphere;

/** The bowl's wall as a surface of revolution: foot, knopped stem, the sphere's wall and a rolled lip. */
function bowlSolid(): Manifold {
  const { sphere: R, rim, wall } = BOWL, inner = R - wall;
  const start = Math.asin(0.03 / R), end = Math.asin(rim / R), steps = 14;
  const wallAt = (radius: number, k: number): [number, number] => {
    const phi = start + ((end - start) * k) / steps;
    return [radius * Math.sin(phi), BOWL_CENTRE - radius * Math.cos(phi)];
  };
  const outer = Array.from({ length: steps + 1 }, (_, k) => wallAt(R, k)), inside = Array.from({ length: steps + 1 }, (_, k) => wallAt(inner, k));
  const [ro, yo] = outer[steps]!, [ri, yi] = inside[steps]!;
  const foot = smooth([[0.046, 0], [0.052, 0.004], [0.05, 0.01], [0.034, 0.015], [0.016, 0.02], [0.013, 0.026], [0.02, 0.03], [0.016, 0.034]], 3);
  const lip: [number, number][] = [[ro + 0.004, yo + 0.002], [ro + 0.0055, yo + 0.006], [ro + 0.003, yo + 0.0095], [ri + 0.0005, yo + 0.0095], [ri, yi]];
  const profile: [number, number][] = [[0, 0], ...foot, ...outer, ...lip, ...inside.reverse(), [0, inside[0]![1]]];
  // A beaded band round the bowl's belly.
  const bandY = 0.1, bandR = Math.sqrt(R * R - (BOWL_CENTRE - bandY) ** 2);
  return union([lathe(profile, 64), ring(bandR, 0.0035, 6, 64).translate([0, bandY, 0]), ring(0.047, 0.0028, 6, 40).translate([0, 0.012, 0])]);
}

/** An apple of radius `r`: a dimple at its stalk, a smaller one under it, its widest a little above the middle. */
function apple(r: number): Manifold {
  const profile: [number, number][] = [];
  for (let k = 0; k <= 22; k++) {
    const t = (k / 22) * Math.PI;
    const dimple = 0.22 * Math.exp(-((t / 0.4) ** 2)) - 0.1 * Math.exp(-(((Math.PI - t) / 0.34) ** 2));
    profile.push([r * Math.sin(t) * (1 + 0.07 * Math.cos(t)), r * (0.9 * Math.cos(t) - dimple)]);
  }
  return lathe(profile, 28);
}

/** A pear of height `h` (its stalk end up): a full belly, a long waist, a small neck. */
function pear(h: number): Manifold {
  const shape: [number, number][] = [[0, 0.015], [0.016, 0.004], [0.031, 0.025], [0.035, 0.05], [0.03, 0.074], [0.021, 0.094], [0.015, 0.112], [0.0125, 0.13], [0.011, 0.142], [0.004, 0.147], [0, 0.145]];
  return lathe(smooth(shape, 3).map(([r, y]): [number, number] => [r * (h / 0.147), y * (h / 0.147) - h * 0.45]), 28);
}

export function fruitBowl(): Part[] {
  const { sphere: R, wall } = BOWL, inner = R - wall;
  /** Where a ball of radius `r` rests in the bowl at `radial` from its axis. */
  const rest = (radial: number, r: number) => BOWL_CENTRE - Math.sqrt((inner - r) ** 2 - radial * radial);
  const place = (m: Manifold, radial: number, angle: number, r: number, lift = 0, tilt: Vec3 = [0, 0, 0]): [Manifold, Vec3] => {
    const at: Vec3 = [radial * Math.sin(angle * DEG), rest(radial, r) + lift, radial * Math.cos(angle * DEG)];
    return [m.rotate(tilt).translate(at), at];
  };
  const reds: Manifold[] = [], russets: Manifold[] = [], greens: Manifold[] = [], stalks: Manifold[] = [];
  const stalk = (at: Vec3, r: number, tilt: Vec3) => stalks.push(post(r * 0.55, 0.0028, 0.0022, 6).translate([0, r * 0.52, 0]).rotate(tilt).translate(at));
  const fruit = (bucket: Manifold[], radial: number, angle: number, r: number, tilt: Vec3, lift = 0) => {
    const [m, at] = place(apple(r), radial, angle, r, lift, tilt);
    bucket.push(m);
    stalk(at, r, tilt);
  };
  fruit(reds, 0, 0, 0.036, [0, 0, 6]);
  fruit(reds, 0.082, 25, 0.0365, [14, 0, -10]);
  fruit(russets, 0.082, 115, 0.035, [-8, 0, 12]);
  fruit(greens, 0.082, 205, 0.036, [-14, 0, 6]);
  fruit(reds, 0.082, 295, 0.035, [6, 0, 16]);
  // The pear lies across the top, its stalk lifted toward the viewer's right.
  const pearAt: Vec3 = [0.004, 0.152, 0.018];
  const pearTilt: [number, number, number] = [10, 0, -72];
  const pearMesh = pear(0.1).rotate(pearTilt).translate(pearAt);
  const pearStalk = limb(along(5, t => [pearAt[0] + 0.043 + 0.012 * t, pearAt[1] + 0.0145 + 0.013 * t, pearAt[2] + 0.001 + 0.002 * t]), 0.0025, 5, 1);
  return [
    swatchPart("bowl-brass", toMesh(bowlSolid()), "brass"),
    colourPart("bowl-apples-red", toMesh(union(reds)), "enamel", mixHex(tone("crimson", 0.5), tone("terracotta", 0.5), 0.3)),
    colourPart("bowl-apples-russet", toMesh(union(russets)), "enamel", mixHex(tone("terracotta", 0.6), tone("ochre", 0.6), 0.55)),
    colourPart("bowl-apples-green", toMesh(union(greens)), "enamel", mixHex(tone("sage", 0.62), tone("ochre", 0.7), 0.4)),
    colourPart("bowl-pear", toMesh(pearMesh), "enamel", mixHex(tone("ochre", 0.74), tone("sage", 0.6), 0.45)),
    colourPart("bowl-stalks", concat([toMesh(union(stalks)), pearStalk], "bowl-stalks"), "wood", tone("wood", 0.28), false),
  ];
}

// ---- wildflower jar -----------------------------------------------------------------------------------------------

/** The jar's wall: its outer and inner turned profiles (radius, height), glass 4 mm thick. */
const JAR_OUTER: [number, number][] = [[0, 0], [0.039, 0], [0.047, 0.005], [0.05, 0.016], [0.05, 0.09], [0.046, 0.106], [0.039, 0.118], [0.0365, 0.128], [0.0385, 0.134], [0.0395, 0.139]];
const JAR_INNER: [number, number][] = [[0.0345, 0.139], [0.0335, 0.13], [0.0325, 0.12], [0.041, 0.106], [0.046, 0.092], [0.046, 0.016], [0.042, 0.009], [0, 0.008]];

/** A flower's star of `lobes` petals, `rOut` to its points and `rIn` between them, a little domed (its up +y). */
function star(lobes: number, rOut: number, rIn: number, sharp: number, thick: number): Manifold {
  const { CrossSection } = manifold();
  const section = new CrossSection([Array.from({ length: lobes * 6 }, (_, k): [number, number] => {
    const a = (2 * Math.PI * k) / (lobes * 6), r = rIn + (rOut - rIn) * Math.abs(Math.cos((lobes * a) / 2)) ** sharp;
    return [r * Math.cos(a), r * Math.sin(a)];
  })]);
  return section.extrude(thick, 0, 0, [0.82, 0.82], false).rotate([-90, 0, 0]);
}

/** A poppy's cup: a thin crinkled bowl of four petals opening upward. */
function poppy(r: number): Manifold {
  const profile = smooth([[0, 0], [0.011, 0.002], [0.02, 0.01], [0.025, 0.022], [0.027, 0.032], [0.0235, 0.032], [0.02, 0.022], [0.012, 0.011], [0, 0.008]], 3);
  return lathe(profile, 20).scale([r / 0.027, r / 0.027, r / 0.027]);
}

export function wildflowerJar(): Part[] {
  const { Manifold } = manifold();
  const jar = lathe([...smooth(JAR_OUTER, 3), ...smooth(JAR_INNER, 3)], 40);
  // The screw band round the neck, a turn of twine under it, and a kraft tag hanging at the front.
  const band = lathe([[0.0372, 0.1175], [0.0412, 0.1175], [0.0422, 0.1185], [0.0422, 0.1305], [0.0412, 0.1315], [0.0372, 0.1315]], 40);
  const twine = ring(0.0415, 0.0024, 5, 28).translate([0, 0.1145, 0]);
  const tag = Manifold.cube([0.03, 0.038, 0.0022], true).rotate([0, 0, 8]).translate([0.006, 0.1, 0.049]);
  const tagThread = limb(along(4, t => [0.003 - 0.004 * t, 0.124 - 0.014 * t, 0.0385 + 0.008 * t]), 0.0009, 4, 1);
  // Heads: kind, where (relative to the jar's axis), height of the head above the table.
  type Head = { kind: "daisy" | "poppy" | "corn" | "butter"; x: number; z: number; y: number };
  const heads: Head[] = [
    { kind: "daisy", x: -0.01, z: 0.01, y: 0.255 }, { kind: "daisy", x: 0.06, z: 0.03, y: 0.215 }, { kind: "daisy", x: -0.065, z: -0.01, y: 0.2 },
    { kind: "poppy", x: 0.028, z: -0.03, y: 0.24 }, { kind: "poppy", x: -0.045, z: 0.05, y: 0.225 }, { kind: "poppy", x: 0.08, z: -0.03, y: 0.185 },
    { kind: "corn", x: -0.025, z: -0.04, y: 0.225 }, { kind: "corn", x: 0.04, z: 0.055, y: 0.19 }, { kind: "corn", x: -0.08, z: 0.04, y: 0.175 },
    { kind: "butter", x: 0.01, z: 0.06, y: 0.18 }, { kind: "butter", x: 0.065, z: 0.0, y: 0.235 },
  ];
  const stems: MeshData[] = [], parts = { petal: [] as Manifold[], gold: [] as Manifold[], red: [] as Manifold[], dark: [] as Manifold[], blue: [] as Manifold[] };
  heads.forEach((h, k) => {
    const a = (k / heads.length) * 2 * Math.PI, foot: Vec3 = [Math.cos(a) * 0.018, 0.012, Math.sin(a) * 0.018];
    const c: Vec3 = [h.x * 0.06, h.y * 0.5, h.z * 0.06], end: Vec3 = [h.x, h.y, h.z];
    const curve = along(14, t => [0, 1, 2].map(i => (1 - t) ** 2 * foot[i]! + 2 * t * (1 - t) * c[i]! + t * t * end[i]!) as Vec3);
    stems.push(limb(curve, 0.003, 5, 1));
    const last = curve[curve.length - 1]!, prev = curve[curve.length - 3]!;
    const up: Vec3 = [last[0] - prev[0] + h.x * 0.3, 0.9, last[2] - prev[2] + h.z * 0.3];
    if (h.kind === "daisy") {
      parts.petal.push(aim(star(12, 0.026, 0.015, 0.7, 0.004), up, last));
      parts.gold.push(aim(Manifold.sphere(0.0085, 12).scale([1, 0.6, 1]).translate([0, 0.004, 0]), up, last));
    } else if (h.kind === "poppy") {
      parts.red.push(aim(poppy(0.022), up, last));
      parts.dark.push(aim(Manifold.sphere(0.0058, 10).translate([0, 0.01, 0]), up, last));
    } else if (h.kind === "corn") {
      parts.blue.push(aim(star(8, 0.018, 0.007, 0.9, 0.005), up, last));
      parts.dark.push(aim(Manifold.sphere(0.005, 8).translate([0, 0.005, 0]), up, last));
    } else parts.gold.push(aim(poppy(0.015), up, last));
  });
  // Grasses: slim blades from the jar's mouth, arching out.
  const blades = [[-0.05, 0.02, 0.26], [0.05, -0.03, 0.29], [0.0, 0.065, 0.22], [-0.03, -0.07, 0.25], [0.085, 0.045, 0.2], [-0.09, 0.0, 0.18]].map(([x, z, top], k) =>
    limb(along(12, t => [x! * t ** 1.6 + 0.006 * Math.sin(k + t * 5), 0.012 + (top! - 0.012) * t, z! * t ** 1.6]), t => 0.0036 * (1 - t) ** 0.8 + 0.0004, 4, 1));
  return [
    meshPart("jar-glass", toMesh(jar), { family: "glass" }, false),
    swatchPart("jar-band", toMesh(band), "brass", false),
    colourPart("jar-twine", toMesh(twine), "cloth", mixHex(tone("wood", 0.75), tone("ochre", 0.7), 0.4), false),
    colourPart("jar-tag", concat([toMesh(tag), tagThread], "jar-tag"), "matte", mixHex(tone("wood", 0.78), tone("armour", 0.8), 0.4), false),
    colourPart("jar-stems", concat([...stems, ...blades], "jar-stems"), "leaf", mixHex(tone("sage", 0.5), tone("olive", 0.5), 0.4), false),
    colourPart("jar-daisies", toMesh(union(parts.petal)), "matte", tone("armour", 0.96), false),
    colourPart("jar-gold", toMesh(union(parts.gold)), "enamel", tone("ochre", 0.8), false),
    colourPart("jar-poppies", toMesh(union(parts.red)), "matte", tone("crimson", 0.62), false),
    colourPart("jar-cornflowers", toMesh(union(parts.blue)), "matte", mixHex(tone("cyan", 0.5), tone("slate", 0.4), 0.4), false),
    colourPart("jar-hearts", toMesh(union(parts.dark)), "matte", tone("graphite", 0.18), false),
  ];
}

// ---- opal table lamp ----------------------------------------------------------------------------------------------

/** The lamp: its globe's radius, the cup's height under it, and its bulb's radius. */
const LAMP = { globe: 0.075, cup: 0.135, bulb: 0.02 } as const;

export function opalTableLamp(): Part[] {
  const { Manifold } = manifold();
  const base = lathe([[0, 0], [0.07, 0], [0.075, 0.004], [0.075, 0.013], [0.07, 0.018], [0, 0.018]], 48);
  const teal = ring(0.0585, 0.0026, 6, 48).translate([0, 0.0185, 0]);
  const pedestal = lathe(smooth([[0, 0.0175], [0.052, 0.0175], [0.052, 0.021], [0.042, 0.026], [0.022, 0.034], [0.0125, 0.046], [0.0095, 0.062], [0, 0.062]], 3), 40);
  const stem = post(LAMP.cup - 0.02, 0.0085, 0.0085, 16).translate([0, 0.05, 0]);
  const knuckle = Manifold.sphere(0.0155, 20).scale([1, 0.85, 1]).translate([0, 0.078, 0]);
  const collar = ring(0.0105, 0.004, 6, 20).translate([0, 0.115, 0]);
  const c = LAMP.cup;
  const cup = lathe(smooth([[0, c - 0.006], [0.015, c - 0.004], [0.026, c + 0.012], [0.034, c + 0.028], [0.0375, c + 0.034], [0.0345, c + 0.035], [0.03, c + 0.028], [0.021, c + 0.014], [0.011, c + 0.004], [0, c + 0.003]], 3), 36);
  // The globe: a sphere of opal glass seated in the cup, its flat foot hidden there.
  const foot = 0.03, R = LAMP.globe, phi0 = Math.PI - Math.asin(foot / R), centre = c + 0.03 + Math.sqrt(R * R - foot * foot);
  const globe = lathe([[0, centre + R], ...Array.from({ length: 16 }, (_, k): [number, number] => {
    const phi = ((k + 1) / 17) * phi0;
    return [R * Math.sin(phi), centre + R * Math.cos(phi)];
  }), [foot, centre + R * Math.cos(phi0)], [0, centre + R * Math.cos(phi0)]], 40);
  // The bulb inside the globe: the lamp, its opal glass the diffuser round it.
  const bulb = toMesh(Manifold.sphere(LAMP.bulb, 16).translate([0, centre, 0]));
  return [
    swatchPart("lamp-base", toMesh(base), "arctic"),
    swatchPart("lamp-chrome", toMesh(union([pedestal, stem, knuckle, collar, cup])), "chrome"),
    meshPart("lamp-teal", toMesh(teal), flat("cyan", 0.55), false),
    meshPart("lamp-opal", toMesh(globe, 50), glow("opalGlass"), false),
    lamp("lamp-bulb", bulb, "OPAL_GLOBE_LAMP"),
  ];
}

// ---- holo globe ---------------------------------------------------------------------------------------------------

/** The projected planet: its radius and its centre's height over the table; the ring's radii. */
const HOLO = { planet: 0.095, centre: 0.205, ringIn: 0.125, ringOut: 0.158, tilt: 23 } as const;

export function holoGlobe(): Part[] {
  const { Manifold } = manifold();
  const plinth = lathe(smooth([[0, 0], [0.098, 0], [0.104, 0.004], [0.104, 0.014], [0.097, 0.02], [0.072, 0.025], [0.054, 0.034], [0.046, 0.05], [0.045, 0.062], [0, 0.062]], 3), 56);
  const lacquer = swatchPart("holo-plinth", toMesh(plinth), "arctic");
  // The emitter: a chrome cup at the top of the plinth and its collar, a glowing lens in it and a glowing groove round the foot.
  const cup = lathe(smooth([[0.0, 0.058], [0.04, 0.058], [0.051, 0.064], [0.056, 0.072], [0.052, 0.076], [0.048, 0.073], [0.04, 0.069], [0.03, 0.066], [0, 0.066]], 3), 40);
  const collar = ring(0.1, 0.0032, 6, 56).translate([0, 0.019, 0]);
  const lens = lathe([[0, 0.0665], [0.03, 0.0665], [0.03, 0.0675], [0, 0.0675]], 32);
  const groove = ring(0.081, 0.0022, 5, 56).translate([0, 0.025, 0]);
  // The planet: three parallels and four meridians in wire about a dim core, tilted on its axis.
  const R = HOLO.planet, wire = 0.0022;
  const parallels = [0, 38, -38].map(lat => ring(R * Math.cos(lat * DEG), wire, 5, 40).translate([0, R * Math.sin(lat * DEG), 0]));
  const meridians = [0, 45, 90, 135].map(yaw => ring(R, wire, 5, 40).rotate([90, yaw, 0]));
  const tilt = (m: Manifold) => m.rotate([0, 0, HOLO.tilt]).translate([0, HOLO.centre, 0]);
  const grid = tilt(union([...parallels, ...meridians]));
  const core = tilt(Manifold.sphere(R * 0.965, 28));
  // The ring: a dim band between two bright wires, tilted across the planet.
  const band = lathe([[HOLO.ringIn, -0.0012], [HOLO.ringOut, -0.0012], [HOLO.ringOut, 0.0012], [HOLO.ringIn, 0.0012]], 56);
  const wires = union([ring(HOLO.ringIn, 0.0028, 5, 56), ring(HOLO.ringOut, 0.0028, 5, 56), ring(HOLO.ringIn + 0.012, 0.0016, 4, 56)]);
  const slant = (m: Manifold) => m.rotate([-16, 0, HOLO.tilt]).translate([0, HOLO.centre, 0]);
  // The beam: four slim rods leaning in from the lens' rim to the planet's south pole.
  const beams = Array.from({ length: 4 }, (_, k) => {
    const a = (k / 4) * 2 * Math.PI + Math.PI / 4, top = HOLO.centre - R * 0.93;
    return limb([[Math.cos(a) * 0.034, 0.068, Math.sin(a) * 0.034], [Math.cos(a) * 0.018, (0.068 + top) / 2, Math.sin(a) * 0.018], [Math.cos(a) * 0.004, top, Math.sin(a) * 0.004]], 0.0018, 4, 1);
  });
  return [
    lacquer,
    swatchPart("holo-chrome", toMesh(union([cup, collar])), "chrome"),
    meshPart("holo-lens", toMesh(union([lens, groove])), glow("holoWire"), false),
    meshPart("holo-wire", toMesh(union([grid, slant(wires)])), glow("holoWire"), false),
    meshPart("holo-core", toMesh(core), glow("holoCore"), false),
    meshPart("holo-band", toMesh(slant(band)), glow("holoBand"), false),
    meshPart("holo-beams", concat(beams, "holo-beams"), glow("holoBeams"), false),
  ];
}
