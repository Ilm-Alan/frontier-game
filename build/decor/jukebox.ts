// `decor:jukebox` (content/items/decor.ts DECOR_JUKEBOX): a 1950s bubbler jukebox. A walnut body under a round arched
// top, its arch a band of warm glowing glass edged in chrome, orange bubble tubes up both front corners, a dark dome
// window over a record, a chrome selector strip of cream keys, and a lit grille behind chrome bars low on its front; no
// lettering. Built as decor.ts says: a floor piece, front +z, its origin the deck under its footprint's middle.
import type { CrossSection, Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import type { Part } from "../core/mesh";
import { glow, meshPart, tone } from "../core/paint";
import type { Vec2 } from "../core/types";
import { colourPart, post, swatchPart } from "./craft";
import { mixHex, woodPart } from "./surface";

/** Its size: half its width, its depth, the plinth, where the shoulders meet the arch and the arch's radius. */
const BOX = { half: 0.42, depth: 0.46, plinth: 0.07, shoulder: 1.08 } as const;
const WALNUT = mixHex(tone("wood", 0.05), tone("soil", 0.1), 0.5);
const WALNUT_LIGHT = mixHex(tone("wood", 0.25), tone("soil", 0.4), 0.4);
const CREAM = tone("armour", 0.92);

/** An upright arched outline: straight sides from `bottom` to `shoulder`, a half-circle of radius `half` over them. */
function arched(half: number, bottom: number, shoulder: number, segments = 40): CrossSection {
  const { CrossSection } = manifold();
  const points: Vec2[] = [[-half, bottom], [half, bottom]];
  for (let k = 0; k <= segments; k++) {
    const a = (k / segments) * Math.PI;
    points.push([half * Math.cos(a), shoulder + half * Math.sin(a)]);
  }
  return new CrossSection([points]);
}

export function jukebox(): Part[] {
  const { Manifold, CrossSection } = manifold();
  const { half, depth, plinth, shoulder } = BOX, front = depth / 2;
  /** A front-view shape pushed out from z `z0` to `z1`. */
  const slab = (cs: CrossSection, z0: number, z1: number): Manifold => Manifold.extrude(cs, z1 - z0).translate([0, 0, z0]);
  // The cabinet: the walnut body, a lighter walnut face set a little proud of it.
  const body = slab(arched(half, plinth, shoulder), -front, front - 0.03);
  const face = slab(arched(half - 0.05, plinth + 0.02, shoulder, 40), front - 0.03, front);
  // The arch: a band of glowing glass between chrome edges round the top.
  const outer = arched(half + 0.015, shoulder - 0.25, shoulder), band = arched(half - 0.035, shoulder - 0.25, shoulder);
  const inner = arched(half - 0.11, shoulder - 0.3, shoulder);
  const archGlass = slab(band.subtract(inner).subtract(CrossSection.square([2, 0.4]).translate([-1, shoulder - 0.65])), front - 0.01, front + 0.02);
  const archChrome = slab(outer.subtract(band).subtract(CrossSection.square([2, 0.4]).translate([-1, shoulder - 0.65])), front - 0.02, front + 0.025);
  const innerChrome = slab(inner.subtract(arched(half - 0.125, shoulder - 0.3, shoulder)).subtract(CrossSection.square([2, 0.4]).translate([-1, shoulder - 0.7])), front, front + 0.024);
  // The dome window over the record, the record and its gold label, and the tone arm.
  const windowShape = arched(half - 0.125, shoulder - 0.2, shoulder);
  const glass = slab(windowShape, front - 0.004, front + 0.004);
  const record = Manifold.cylinder(0.006, 0.17, 0.17, 48).translate([0, shoulder + 0.05, front + 0.004]);
  const label = Manifold.cylinder(0.008, 0.055, 0.055, 32).translate([0, shoulder + 0.05, front + 0.006]);
  const arm = Manifold.cube([0.018, 0.2, 0.01]).rotate([0, 0, -32]).translate([0.19, shoulder + 0.0, front + 0.012]);
  // The bubble tubes up the front corners, chrome caps at each end.
  const tubes = [-1, 1].map(s => post(shoulder - plinth - 0.18, 0.032).translate([s * (half - 0.02), plinth + 0.08, front - 0.005]));
  const caps = [-1, 1].flatMap(s => [plinth + 0.04, shoulder - 0.1].map(y => post(0.05, 0.042).translate([s * (half - 0.02), y, front - 0.005])));
  // The selector strip: a chrome bar under the window, a row of cream keys along it.
  const strip = Manifold.cube([2 * (half - 0.09), 0.1, 0.04]).translate([-(half - 0.09), shoulder - 0.34, front - 0.01]);
  const keys = Array.from({ length: 10 }, (_, k) => Manifold.cube([0.042, 0.03, 0.02]).translate([-0.255 + k * 0.057 - 0.021, shoulder - 0.305, front + 0.03]));
  // The grille: a warm lit panel behind chrome bars, framed in chrome.
  const grilleShape = arched(0.26, plinth + 0.14, shoulder - 0.62, 28);
  const grilleGlow = slab(grilleShape, front - 0.001, front + 0.004);
  const grilleFrame = slab(arched(0.29, plinth + 0.11, shoulder - 0.62, 28).subtract(grilleShape), front, front + 0.02);
  const bars = Manifold.union(Array.from({ length: 9 }, (_, k) => Manifold.cube([0.016, 0.7, 0.014]).translate([-0.2 + k * 0.05 - 0.008, plinth + 0.14, front + 0.006])))
    .intersect(slab(grilleShape, front, front + 0.03));
  // The plinth, dark, with a chrome kick strip.
  const base = Manifold.cube([2 * half + 0.02, plinth, depth + 0.02]).translate([-half - 0.01, 0, -front - 0.01]);
  const kick = Manifold.cube([2 * half + 0.03, 0.022, 0.012]).translate([-half - 0.015, plinth - 0.03, front + 0.01]);
  return [
    woodPart("jukebox-body", toMesh(body), WALNUT),
    woodPart("jukebox-face", toMesh(face), WALNUT_LIGHT),
    meshPart("jukebox-arch-glass", toMesh(archGlass), glow("lanternPaper"), false),
    swatchPart("jukebox-chrome", toMesh(Manifold.union([archChrome, innerChrome, strip, grilleFrame, ...caps, kick, arm])), "chrome"),
    colourPart("jukebox-window", toMesh(glass), "polished", tone("graphite", 0.05)),
    colourPart("jukebox-record", toMesh(record), "polished", tone("graphite", 0.02)),
    colourPart("jukebox-label", toMesh(label), "enamel", tone("ochre", 0.8)),
    meshPart("jukebox-tubes", toMesh(Manifold.union(tubes)), glow("heat"), false),
    colourPart("jukebox-keys", toMesh(Manifold.union(keys)), "enamel", CREAM),
    meshPart("jukebox-grille-glow", toMesh(grilleGlow), glow("displayEdge"), false),
    swatchPart("jukebox-bars", toMesh(bars), "chrome"),
    colourPart("jukebox-base", toMesh(base), "enamel", tone("graphite", 0.12)),
  ];
}
