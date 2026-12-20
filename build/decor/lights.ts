// The LIGHT spot's other presets (the paper lantern is lantern.ts), each hung from the ceiling at its origin. A light is
// a catalogue lamp (src/shared/fixtures.ts), its output in lumens, never its paint's. `decor:brass-lamp`: a library
// pendant, a brass dome over an opal bulb, its light thrown down onto the aisle. `decor:fairy-lights`: a string of
// warm bulbs looped in swags along the ceiling.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { concat, type MeshData, type Part } from "../core/mesh";
import type { Vec3 } from "../core/types";
import { flat, glow, lamp, meshPart, tone } from "../core/paint";
import { lathe, metalPart, mixHex, normalize, roundSection, tube, type PathPoint } from "./surface";

const BRASS = mixHex(tone("ochre", 0.5), tone("wood", 0.55), 0.35);

// ---- brass reading lamp ------------------------------------------------------------------------------------------

/** The pendant: its rod's length, the dome's top and mouth radii and height, and the bulb under it. */
const LAMP = { rod: 0.24, top: 0.03, mouth: 0.14, dome: 0.12, wall: 0.004, bulb: 0.03 } as const;

/** The dome's profile (radius, height below its top) grown by `grow`, from the crown to the mouth. */
function domeProfile(grow: number): [number, number][] {
  return Array.from({ length: 13 }, (_, k) => {
    const t = k / 12, r = LAMP.top + (LAMP.mouth - LAMP.top) * (0.35 * t + 0.65 * t ** 2.2);
    return [r + grow, -LAMP.dome * t ** 1.15];
  });
}
/** A thin shell of the dome between two growths, its crown closed over the axis, `lip` rolling its mouth. */
function domeShell(outer: number, inner: number, lip: boolean): Manifold {
  const mouth: [number, number][] = lip ? [[LAMP.mouth + outer + 0.006, -LAMP.dome + 0.002], [LAMP.mouth + outer + 0.004, -LAMP.dome - 0.006]] : [];
  return lathe([[0, 0.004 + outer], ...domeProfile(outer), ...mouth, ...domeProfile(inner).reverse(), [0, inner]], 48);
}

export function brassLamp(): Part[] {
  const { Manifold } = manifold();
  const top = -LAMP.rod;
  // Brass outside with a rolled lip, cream enamel inside.
  const dome = domeShell(0, -LAMP.wall / 2, true).translate([0, top, 0]);
  const liner = domeShell(-LAMP.wall / 2, -LAMP.wall, false).translate([0, top, 0]);
  const rose = lathe([[0, -0.014], [0.036, -0.014], [0.042, -0.004], [0.042, 0.03], [0, 0.03]], 36);
  const rod = Manifold.cylinder(LAMP.rod - 0.012, 0.0055, 0.0055, 12).rotate([90, 0, 0]).translate([0, -0.012, 0]);
  const knuckle = Manifold.sphere(0.012, 16).translate([0, top + 0.004, 0]);
  const socket = Manifold.cylinder(0.04, 0.016, 0.014, 20).rotate([90, 0, 0]).translate([0, top - 0.004, 0]);
  const bulb = Manifold.sphere(LAMP.bulb, 24).scale([1, 1.15, 1]).translate([0, top - 0.06, 0]);
  return [
    metalPart("lamp-brass", toMesh(Manifold.union([dome, rose, rod, knuckle]))),
    meshPart("lamp-liner", toMesh(liner), flat("chalk", 1)),
    meshPart("lamp-socket", toMesh(socket), flat("graphite", 0.35)),
    lamp("lamp-bulb", toMesh(bulb), "BRASS_PENDANT"),
  ];
}

// ---- fairy lights -----------------------------------------------------------------------------------------------------

/** The string: its hooks along the ceiling (z), how far each swag sags, a bulb every `spacing` m, the tails' drop. */
const FAIRY = { hooks: [-0.72, -0.24, 0.24, 0.72], sag: 0.11, spacing: 0.07, tail: 0.12, bulb: 0.0105 } as const;

export function fairyLights(): Part[] {
  const { Manifold } = manifold();
  // The wire's line: a short tail down from the first hook, a catenary swag between each pair of hooks, a tail after.
  const line: Vec3[] = [];
  const first = FAIRY.hooks[0]!, last = FAIRY.hooks[FAIRY.hooks.length - 1]!;
  for (let k = 6; k >= 1; k--) line.push([0.012 * Math.sin(k), -FAIRY.tail * (k / 6), first - 0.02 * (k / 6)]);
  for (let h = 0; h < FAIRY.hooks.length - 1; h++) {
    const a = FAIRY.hooks[h]!, b = FAIRY.hooks[h + 1]!, sag = FAIRY.sag * (h === 1 ? 0.8 : 1);
    for (let k = 0; k < 24; k++) {
      const t = k / 24, cosh = (x: number) => (Math.exp(x) + Math.exp(-x)) / 2, u = (t - 0.5) * 2;
      line.push([0.02 * Math.sin(t * Math.PI) * (h % 2 ? 1 : -1), -0.012 - sag * (1 - (cosh(1.4 * u) - 1) / (cosh(1.4) - 1)), a + (b - a) * t]);
    }
  }
  line.push([0, -0.012, last]);
  for (let k = 1; k <= 6; k++) line.push([0.012 * Math.sin(k), -0.012 - FAIRY.tail * (k / 6), last + 0.02 * (k / 6)]);
  const path: PathPoint[] = line.map((at, k) => {
    const next = line[Math.min(line.length - 1, k + 1)]!, before = line[Math.max(0, k - 1)]!;
    const tangent = normalize([next[0] - before[0], next[1] - before[1], next[2] - before[2]]);
    return { at, tangent, side: normalize([tangent[2] === 0 && tangent[0] === 0 ? 1 : -tangent[2], 0, tangent[0]]) };
  });
  const wire = tube(path, roundSection(0.0018, 5), () => 1, false, 1);
  // A bulb every `spacing` along the wire, hanging a little under it on a tiny cap.
  const bulbs: Manifold[] = [], caps: Manifold[] = [], hooks: Manifold[] = [];
  let walked = 0;
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1]!, b = line[k]!;
    walked += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (walked < FAIRY.spacing) continue;
    walked = 0;
    caps.push(Manifold.cylinder(0.008, 0.0045, 0.004, 8).rotate([90, 0, 0]).translate([b[0], b[1] - 0.002, b[2]]));
    bulbs.push(Manifold.sphere(FAIRY.bulb, 12).scale([1, 1.35, 1]).translate([b[0], b[1] - 0.019, b[2]]));
  }
  for (const z of FAIRY.hooks) hooks.push(Manifold.cylinder(0.022, 0.003, 0.003, 8).rotate([-90, 0, 0]).translate([0, -0.014, z]));
  return [
    meshPart("fairy-wire", concat([wire, toMesh(Manifold.union(hooks))] as MeshData[], "fairy-wire"), { family: "trim", recipe: "rough", tint: "colour", color: mixHex(tone("olive", 0.3), tone("graphite", 0.3), 0.5) }, false),
    meshPart("fairy-caps", toMesh(Manifold.union(caps)), { family: "trim", recipe: "polished", tint: "colour", color: BRASS }, false),
    meshPart("fairy-bulbs", toMesh(Manifold.union(bulbs)), glow("fairyBulb"), false),
  ];
}
