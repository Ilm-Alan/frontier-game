// The world changes (content zones' `worldChanges`): what a captain's story changes in a zone, drawn for that captain
// alone. Each origin is the surface it stands on under its middle, its front +z. Each glows without lighting anything:
// a world change is never in a room's bake, so no light of its own may fall where other captains see none.
//
// Brief. `decor:old-brass-lamp`: Osamu's storm lantern, the one he flashed at the sky from Tycho's glass pond, set on
// Hester's sill at Highport once a captain carries it there. A hand lamp some 34 cm to its bail's grip: a turned brass
// oil font, two air tubes up its sides to the cap, a bulged glass globe lit warm in a cage of guard wires and hoops,
// a vented brass cap, and a wire bail with a dark grip. Old and handled: the brass is worn and the grip carries the
// painted marks the quest item's text names, three short and one long.
//
// Brief. `decor:replanted-seedling`: one of the three seedlings a captain plants in Juno's dug tree bed (Replanting),
// set in the hole Number Nine left. It is a young shrub a little bigger than those in Number Nine's crates, its leaves
// some 35 cm across on three or four woody stems. Round it lies the soil the planting turned: the loose heap the robot
// threw up, raked back over the hole and firmed. It is a low swell of the bed's own soil, crumbled over with paler dry
// clods, its foot easing into the bed. It runs about 50 cm from the trunk side to the curb, where it passes under, and
// 44 cm across, and stands 8 cm at its crest. In play it reads as a fresh planting: green over worked earth where the
// hole and its spoil were, none of which shows through. Its origin is the hole's middle on the bed's soil, its front +z
// out toward the curb.
//
// Brief. `decor:open-plum-jar`: the jar of Tycho plums a captain brings Osamu (A Taste of Home), opened on the crown of
// his upright piano at Sundown. A preserving jar of clear glass 12 cm tall and 9.6 cm across, its shoulder narrowing
// to a short neck with twine knotted round it and a blank kraft tag on the twine. Inside, dark plums the size of a
// walnut packed in two layers in deep purple syrup, one bobbing at the surface, and a chrome teaspoon standing in it.
// Beside the jar lies the cover he took off: a crumpled disc of kraft paper 12 cm across, its red sealing wax broken.
// In play it reads from the bar as a glass jar of something purple, opened, on the piano: a glint of glass and spoon
// over a dark purple fill. Its origin is the piano's top under the jar, its front +z toward the room.
import { manifold, toMesh } from "../core/manifold";
import { concat, type Part } from "../core/mesh";
import { rng } from "../core/random";
import type { Vec3 } from "../core/types";
import { CYAN_LIGHT, glow, lampFace, meshPart, tone } from "../core/paint";
import { LAMP_POST } from "../settlement/works";
import { FOLIAGE, paintedFoliage } from "../station/foliage";
import { shrub } from "../station/props/plants";
import { along, colourPart, limb, post, ring, smooth, swatchPart } from "./craft";
import { lathe, metalPart, mixHex } from "./surface";

/** The lantern's heights (m): the font's top, the globe's foot and crown, the cap's rim and top, and the bail's grip. */
const LANTERN = { font: 0.066, globe: 0.078, crown: 0.208, rim: 0.218, cap: 0.254, grip: 0.338, tubes: 0.07 } as const;

export function oldBrassLamp(): Part[] {
  const { Manifold } = manifold();
  const font = lathe(smooth([[0, 0], [0.076, 0], [0.083, 0.007], [0.085, 0.028], [0.079, 0.05], [0.062, 0.061], [0.036, LANTERN.font], [0, LANTERN.font]], 3), 48);
  const collar = lathe([[0.03, LANTERN.font - 0.002], [0.046, LANTERN.font - 0.002], [0.046, LANTERN.globe], [0.03, LANTERN.globe]], 40);
  const globe = lathe(smooth([[0, LANTERN.globe], [0.034, LANTERN.globe], [0.052, 0.105], [0.059, 0.142], [0.053, 0.18], [0.037, 0.203], [0.031, LANTERN.crown], [0, LANTERN.crown]], 4), 40);
  const cap = lathe(smooth([[0, LANTERN.crown - 0.004], [0.052, LANTERN.crown - 0.004], [0.066, LANTERN.rim], [0.062, 0.228], [0.042, 0.243], [0.024, 0.25], [0, LANTERN.cap]], 3), 48);
  const vent = post(0.016, 0.014, 0.012, 20).translate([0, LANTERN.cap - 0.004, 0]);
  // The guard: four bowed wires round the globe, two hoops about its belly.
  const wires = [0, 1, 2, 3].map(k => {
    const a = (k + 0.5) * Math.PI / 2;
    return limb(along(10, t => {
      const y = LANTERN.globe + 0.004 + t * (LANTERN.crown - LANTERN.globe - 0.006), r = 0.044 + 0.022 * Math.sin(Math.PI * t);
      return [Math.cos(a) * r, y, Math.sin(a) * r];
    }), 0.0022, 5);
  });
  const hoops = [0.118, 0.166].map(y => ring(0.064, 0.0024, 5, 40).translate([0, y, 0]));
  // The air tubes, up each side from the font's shoulder to the cap's rim.
  const tubes = [-1, 1].map(s => post(LANTERN.rim - 0.046, 0.0075, 0.0068, 12).translate([s * LANTERN.tubes, 0.046, 0]));
  const elbows = [-1, 1].map(s => Manifold.sphere(0.0095, 12).translate([s * LANTERN.tubes, LANTERN.rim, 0]));
  // The bail: a wire hooped from the cap's sides over the top, a dark grip at its crown with the painted marks on it.
  const bail = limb(along(24, t => {
    const a = Math.PI * (1 - t);
    return [Math.cos(a) * LANTERN.tubes, LANTERN.rim + (LANTERN.grip - LANTERN.rim) * Math.sin(a), 0];
  }), 0.0028, 6);
  const grip = Manifold.cylinder(0.064, 0.0075, 0.0075, 16, true).rotate([0, 90, 0]).translate([0, LANTERN.grip, 0]);
  const mark = (from: number, to: number) => Manifold.cube([to - from, 0.004, 0.009], true).translate([(from + to) / 2, LANTERN.grip + 0.0062, 0]);
  const marks = [mark(-0.028, -0.021), mark(-0.017, -0.01), mark(-0.006, 0.001), mark(0.006, 0.027)];
  const brass = [font, collar, cap, vent, ...tubes, ...elbows];
  return [
    swatchPart("lamp-brass", toMesh(Manifold.union(brass)), "brass"),
    colourPart("lamp-guard", concat([toMesh(Manifold.union(hoops)), ...wires], "lamp-guard"), "polished", tone("graphite", 0.45)),
    swatchPart("lamp-bail", bail, "brass"),
    colourPart("lamp-grip", toMesh(grip), "wood", tone("wood", 0.22)),
    colourPart("lamp-marks", toMesh(Manifold.union(marks)), "matte", tone("chalk", 0.85)),
    meshPart("lamp-globe", toMesh(globe), glow("lanternGlass"), false),
  ];
}

/**
 * The turned soil's sizes (m): its half-width across, its height, how far it runs in toward the trunk and out under
 * the curb from its crest, and how far out from the hole the crest stands (over the robot's spoil heap, which it
 * buries: build/station/props/bed.ts DUG); its clods, how many and their radii. The seedling's leaf radius is a little
 * over the crates' (seedling-crate.ts), so it shows over the curb.
 */
const REPLANTED = {
  across: 0.22, height: 0.08, inward: 0.4, outward: 0.3, crest: 0.12, clods: 42, clod: [0.012, 0.026], seedling: 0.18,
} as const;

// A smooth dome of one colour read in play as a brown boulder in the bed, as the robot's spoil heaps do; a flat-topped
// swell, darker than the bed, read as a cookie lying on it. The soil is a swell the bed's own colour instead, its foot
// easing into the bed's soil and running on under the curb, crumbled over with paler clods.
export function replantedSeedling(): Part[] {
  const { Manifold } = manifold();
  const { across, height, inward, outward, crest, seedling } = REPLANTED;
  const random = rng("replanted-seedling");
  /** The swell's spread at (x, z): 0 at its crest, 1 at its foot; it runs further toward the trunk than the curb. */
  const spread = (x: number, z: number) => (x / across) ** 2 + ((z - crest) / (z < crest ? inward : outward)) ** 2;
  /** Its height over the soil there: a bell whose foot meets the soil flat, so no rim shows where the swell ends. */
  const rise = (q: number) => height * Math.max(0, 1 - q) ** 1.5;
  // Sunk a little, so its thin foot passes under the bed's soil rather than lying on it.
  const swell = Manifold.sphere(1, 32).warp((v: Vec3) => {
    const q = v[0] * v[0] + v[2] * v[2];
    v[1] = (v[1] > 0 ? rise(q) : v[1] * 0.01) - 0.004;
    v[0] *= across;
    v[2] = crest + v[2] * (v[2] < 0 ? inward : outward);
  });
  const clods = Array.from({ length: REPLANTED.clods }, () => {
    const a = random() * Math.PI * 2, r = Math.sqrt(random()) * 0.75, size = REPLANTED.clod[0] + random() * (REPLANTED.clod[1] - REPLANTED.clod[0]);
    const x = Math.cos(a) * r * across, z = crest + Math.sin(a) * r * (Math.sin(a) < 0 ? inward : outward);
    return Manifold.sphere(1, 6).scale([size, size * 0.6, size * 0.85]).rotate([0, random() * 360, 0])
      .translate([x, rise(spread(x, z)) - size * 0.2, z]);
  });
  // The seedling stands in the hole's middle, on the swell's slope there.
  const plant = shrub([0, rise(spread(0, 0)) - 0.006, 0], seedling, 0.8, "replanted-seedling", random);
  return [
    meshPart("replanted-soil", toMesh(swell), { family: "trim", recipe: "rough", tint: "colour", color: tone("soil", 0.42) }),
    meshPart("replanted-clods", toMesh(Manifold.union(clods)), { family: "trim", recipe: "rough", tint: "colour", color: tone("soil", 0.62) }),
    meshPart("replanted-stems", concat(plant.stems, "replanted-stems"), FOLIAGE, false),
    meshPart("replanted-leaves", paintedFoliage(plant.leaves), FOLIAGE),
  ];
}

/** The plum jar's heights (m): the syrup's surface, the twine round the neck and the rim; the plums' radius. */
const PLUM_JAR = { syrup: 0.082, twine: 0.113, rim: 0.122, plum: 0.02 } as const;
const PLUM_JAR_OUTER: [number, number][] = [[0, 0], [0.04, 0], [0.046, 0.004], [0.048, 0.014], [0.048, 0.088], [0.044, 0.1], [0.038, 0.108], [0.036, 0.118], [0.038, PLUM_JAR.rim]];
const PLUM_JAR_INNER: [number, number][] = [[0.033, PLUM_JAR.rim], [0.032, 0.112], [0.04, 0.1], [0.044, 0.088], [0.044, 0.014], [0.04, 0.008], [0, 0.007]];

export function openPlumJar(): Part[] {
  const { Manifold } = manifold();
  const glass = lathe([...smooth(PLUM_JAR_OUTER, 3), ...smooth(PLUM_JAR_INNER, 3)], 40);
  // The syrup: a core between the plums and a skin at its surface, so the plums show against the glass.
  const syrup = Manifold.union([post(PLUM_JAR.syrup - 0.011, 0.03).translate([0, 0.008, 0]), post(0.003, 0.043).translate([0, PLUM_JAR.syrup - 0.003, 0])]);
  const plum = (a: number, y: number, out: number) =>
    Manifold.sphere(PLUM_JAR.plum, 16).scale([1, 0.9, 1]).translate([Math.cos(a) * out, y, Math.sin(a) * out]);
  const plums = Manifold.union([
    ...[0, 1, 2, 3].map(k => plum((k + 0.2) * Math.PI / 2, 0.03, 0.022)),
    ...[0, 1, 2, 3].map(k => plum((k + 0.7) * Math.PI / 2, 0.062, 0.022)),
    plum(0.4, PLUM_JAR.syrup + 0.002, 0.01),
  ]);
  const spoon = limb(along(6, t => [0.008 + 0.024 * t, 0.06 + 0.11 * t, -0.004 - 0.008 * t]), 0.0026, 6);
  const twine = ring(0.0378, 0.0022, 5, 28).translate([0, PLUM_JAR.twine, 0]);
  const tag = Manifold.cube([0.026, 0.034, 0.002], true).rotate([0, 0, 8]).translate([0.006, 0.09, 0.05]);
  const tagThread = limb(along(4, t => [0.003 - 0.004 * t, PLUM_JAR.twine - 0.002 - 0.006 * t, 0.038 + 0.011 * t]), 0.0009, 4, 1);
  // The cover he took off, lying flat to the jar's side: crumpled kraft paper and its broken seal.
  const cover = Manifold.cylinder(0.002, 0.058, 0.058, 32).rotate([-90, 0, 0]).warp((v: Vec3) => {
    const r = Math.hypot(v[0], v[2]);
    v[1] += 0.005 * (r / 0.058) ** 2 * Math.sin(Math.atan2(v[2], v[0]) * 5);
  }).translate([0.112, 0, 0.01]);
  const wax = Manifold.union([
    Manifold.sphere(1, 16).scale([0.024, 0.006, 0.02]).translate([0.107, 0.004, 0.012]),
    Manifold.sphere(1, 12).scale([0.012, 0.004, 0.009]).translate([0.147, 0.004, 0.03]),
  ]);
  const kraft = mixHex(tone("wood", 0.75), tone("ochre", 0.7), 0.4);
  // The plums' purple, which no palette class holds: a palette crimson and slate mixed read brown under Sundown's amber.
  return [
    meshPart("plum-jar-glass", toMesh(glass), { family: "glass" }, false),
    colourPart("plum-jar-syrup", toMesh(syrup), "enamel", "#6A2457"),
    colourPart("plum-jar-plums", toMesh(plums), "enamel", "#3B1E3F"),
    metalPart("plum-jar-spoon", spoon, "chrome", false),
    colourPart("plum-jar-twine", toMesh(twine), "cloth", mixHex(tone("wood", 0.5), tone("ochre", 0.45), 0.4), false),
    colourPart("plum-jar-tag", concat([toMesh(tag), tagThread], "plum-jar-tag"), "matte", mixHex(tone("wood", 0.78), tone("armour", 0.8), 0.4), false),
    colourPart("plum-jar-cover", toMesh(cover), "matte", kraft),
    colourPart("plum-jar-wax", toMesh(wax), "enamel", tone("crimson", 0.45)),
  ];
}

/**
 * A company lamp post relit (content/zones/tycho.ts worldChanges, Lamps in the Dark): only its lantern's glass and its
 * charge dial, lit, set over the dead ones of the post a captain has charged (build/settlement/works.ts `lampPost`,
 * which is the post without them). A shade larger than the dead glass so it covers it. Its origin is the post's foot
 * and its front +z the post's own front, where its lantern hangs.
 */
export function litPostLamp(): Part[] {
  const { Manifold } = manifold(), { tall, reach } = LAMP_POST;
  const glass = Manifold.cylinder(0.25, 0.116, 0.116, 12, true).rotate([-90, 0, 0]).translate([0, tall - 0.14, reach]);
  const dial = Manifold.cylinder(0.016, 0.057, 0.057, 12, true).translate([0.1, 0.82, 0.219]);
  return [meshPart("post-lamp-glass", toMesh(glass), lampFace("DOWNLIGHT"), false), meshPart("post-lamp-dial", toMesh(dial), CYAN_LIGHT, false)];
}
