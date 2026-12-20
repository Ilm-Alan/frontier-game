// `space-depots`: the three independent stations, each its own place, one root each
// (shared/space.ts SPACE_MODELS.depots). Every solid stands inside its authored colliders (shared/depot-shape.ts):
// boxes carry their fittings within their skin, ellipsoids are drawn ELLIPSOID_SKIN inside theirs so their seams and
// patch plates stand proud within it. Built from Faraday's kit and plating (faraday-kit.ts, plating.ts) under the same
// coplanar gate, each in its own finishes: the Works in heat-darkened enamel and copper, Highport in white insulation and
// frost, Deimos in mismatched plates. This is their shared kit; the stations are depot-works.ts, depot-ice.ts and
// depot-freeport.ts, gathered by depots.ts.
import type { Manifold } from "manifold-3d";
import type { Paint } from "../core/mesh";
import type { Vec3 } from "../core/types";
import { manifold } from "../core/manifold";
import { ELLIPSOID_SKIN } from "../../src/shared/depot-shape";
import type { StationBox, StationEllipsoid, StationRing } from "../../src/shared/station-shape";
import { flat, GLASS, glow, lampFace, tone } from "../core/paint";
import { RECIPES, recipeGain } from "../../src/shared/recipes";
import type { PaletteClass } from "../../src/shared/look";
import { type Assembly, authoredBox, bar, block, PAINT, revolveAny, torus } from "./faraday-kit";
import { boxMap, plated, ringMap, ringPeriods } from "./plating";
import type { Rig, RigMaterial } from "../station/rigging";

export const DEG = Math.PI / 180;

const srgbToLinear = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const linearToSrgb = (c: number) => c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
/** The plating's colour carrier at mid shade: a colour-tinted plate's colour is its tone over this, so it reads as the tone. */
const PLATE_GAIN = recipeGain(RECIPES["station-plate"], 0.5);

/** The tone `cls` at `t` darkened to `k` of its value, in the plating: a deep enamel below the class ramp's own range. */
function deep(cls: PaletteClass, t: number, k: number): Paint {
  const hex = tone(cls, t);
  const color = `#${[1, 3, 5].map(i => {
    const c = srgbToLinear(Number.parseInt(hex.slice(i, i + 2), 16) * k / 255) / PLATE_GAIN;
    return Math.round(255 * linearToSrgb(Math.min(1, c))).toString(16).padStart(2, "0");
  }).join("").toUpperCase()}`;
  return { family: "trim", recipe: "station-plate", tint: "colour", color };
}

/** The depots' own finishes beside Faraday's (faraday-kit.ts PAINT): the lit ones catalogue glows (src/shared/fixtures.ts). */
export const DEPOT_PAINT = {
  ...PAINT,
  // A depot's lamps seen but not casting (the Yard's floods and welding arcs are lamps: depot-yard.ts); its string lights' bulbs.
  light: glow("lampLens"),
  work: glow("workLens"),
  // Gantry Works: enamel darkened by the furnaces' heat, copper vessels, iron.
  scorched: plated("graphite", 0.4),
  scorchedLight: plated("armour", 0.5),
  copper: deep("terracotta", 0.34, 0.7),
  copperDark: deep("terracotta", 0.24, 0.5),
  // The dock office's terracotta enamel, a step deeper than Faraday's bands so it reads as the Works' own.
  office: deep("terracotta", 0.5, 0.8),
  iron: { ...flat("slate", 0.36), recipe: "metal" },
  slag: plated("graphite", 0.24),
  // The dish's facets: polished silver mirror plate.
  mirror: { family: "trim", recipe: "chrome" },
  molten: glow("molten"),
  moltenDim: glow("moltenDim"),
  furnaceWindow: glow("furnaceWindow"),
  // The pour's stream, the brightest light on the Works, a yellower molten than the moulds' iron (any emissive this hot
  // filling the view clips toward a pale peach, so it stays at molten's level); the gathered sun in the light pipe.
  pour: glow("pour"),
  sun: glow("sunPanel"),
  // Highport: the Ice Company's white insulation, frost, its blue livery and ochre stripe.
  insulation: plated("chalk", 0.86),
  frost: plated("chalk", 0.96),
  livery: deep("slate", 0.44, 0.75),
  liveryStripe: plated("ochre", 0.66),
  canister: flat("chalk", 0.92),
  canisterCap: { ...flat("slate", 0.72), recipe: "metal" },
  // Shared hardware: window glass, bare steel worn by hands and wheels, black iron.
  pane: GLASS,
  steel: { ...flat("slate", 0.7), recipe: "metal" },
  // Deimos: mismatched hulls and plates.
  liner: plated("chalk", 0.7),
  linerRed: deep("terracotta", 0.5, 0.8),
  gunmetal: plated("graphite", 0.36),
  tanker: deep("ochre", 0.4, 0.62),
  tug: plated("slate", 0.5),
  patchA: plated("armour", 0.58),
  patchB: plated("olive", 0.42),
  patchC: plated("deck", 0.5),
  weld: plated("graphite", 0.3),
  red: glow("signalRed"),
  amber: glow("signalAmber"),
  // Ellis: the spacewalker's welding arc, a blue-white point hotter than any lamp: a lamp (depot-yard.ts yardMovers).
  arc: lampFace("WELD_ARC"),
} as const satisfies Readonly<Record<string, Paint>>;
export type DepotFinish = keyof typeof DEPOT_PAINT;

/** A solid in a box's own axes moved to where the box stands (its tilt about +x, then its yaw about +y, then its centre). */
export function inFrame(frame: Pick<StationBox, "center" | "yaw" | "tilt">, m: Manifold): Manifold {
  return m.rotate([frame.tilt / DEG, 0, 0]).rotate([0, frame.yaw / DEG, 0]).translate(frame.center);
}
/** An ellipsoid's frame (its yaw only). */
export const ellipsoidFrame = (e: StationEllipsoid) => ({ center: e.center, yaw: e.yaw, tilt: 0 });

/** Fittings, glass and lamps gathered per finish, added as one body each. */
export class Kit {
  readonly bins = new Map<DepotFinish, Manifold[]>();
  put(finish: DepotFinish, ...solids: Manifold[]): void {
    const bin = this.bins.get(finish) ?? [];
    bin.push(...solids);
    this.bins.set(finish, bin);
  }
  /** Each finish's pieces; plated ones mapped flat in station axes. */
  flush(assembly: Assembly, prefix: string): void {
    const { Manifold } = manifold();
    for (const [finish, solids] of this.bins) {
      if (!solids.length) continue;
      const paint = DEPOT_PAINT[finish];
      assembly.add(`${prefix}-${finish}`, Manifold.union(solids), paint, boxMap([0, 0, 0]));
      // Glass lets the room behind it read; it shades nothing.
      if (paint.family === "glass") for (const part of assembly.parts) if (part.name.startsWith(`${prefix}-${finish}-`)) part.occludes = false;
    }
    this.bins.clear();
  }
}

/** One face's windows: the cutters for its body and each pane's glass, in the box's own axes. */
export interface Panes { cut: Manifold[]; glass: [DepotFinish, Manifold][] }
/** A box face: the axis it faces along (local) and its side. */
export type Face = "x+" | "x-" | "z+" | "z-" | "y+";
/**
 * Windows in a box face, `rows` their centres up the face (local y; along local x for the top), `step` apart across it
 * inside `margin` of its edges, each `w` × `h`. `finishOf(i, row)` picks each pane's light (null leaves it blind).
 * Each pane's glass is set 0.2 m back.
 */
export function panes(b: Pick<StationBox, "half">, face: Face, rows: readonly number[], step: number, w: number, h: number, margin: number,
  finishOf: (i: number, row: number) => DepotFinish | null): Panes {
  const [hx, hy, hz] = b.half, cut: Manifold[] = [], glass: [DepotFinish, Manifold][] = [];
  const along = face === "y+" || face[0] === "x" ? hz : hx, depth = face === "y+" ? hy : face[0] === "x" ? hx : hz, sign = face[1] === "+" ? 1 : -1;
  const count = Math.max(1, Math.floor((2 * (along - margin) - w) / step) + 1), start = -((count - 1) * step) / 2;
  rows.forEach((row, r) => {
    for (let i = 0; i < count; i++) {
      const finish = finishOf(i, r);
      if (!finish) continue;
      const u = start + i * step;
      const piece = (d0: number, d1: number): Manifold => {
        const lo = Math.min(sign * d0, sign * d1), hi = Math.max(sign * d0, sign * d1);
        if (face === "y+") return block([row - w / 2, lo, u - h / 2], [row + w / 2, hi, u + h / 2], 0);
        return face[0] === "x" ? block([lo, row - h / 2, u - w / 2], [hi, row + h / 2, u + w / 2], 0) : block([u - w / 2, row - h / 2, lo], [u + w / 2, row + h / 2, hi], 0);
      };
      cut.push(piece(depth - 0.45, depth + 1));
      glass.push([finish, piece(depth - 0.45, depth - 0.2)]);
    }
  });
  return { cut, glass };
}

/**
 * A box drawn with windows (`panes`), its pieces each in its frame: the body plated in `finish`, the glass gathered in
 * `kit`. Pass `extraCut` for other recesses cut in its own axes.
 */
export function windowedBox(assembly: Assembly, kit: Kit, b: StationBox, finish: DepotFinish, groups: Panes[], extraCut: Manifold[] = []): void {
  const { Manifold } = manifold();
  const cuts = [...groups.flatMap(g => g.cut), ...extraCut];
  const body = cuts.length ? authoredBox(b).subtract(inFrame(b, Manifold.union(cuts))) : authoredBox(b);
  assembly.add(b.name, body, DEPOT_PAINT[finish], boxMap(b.center, b.yaw, b.tilt));
  for (const g of groups) for (const [f, m] of g.glass) kit.put(f, inFrame(b, m));
}
/** A raised band round a box across its local `axis` at `at`, `width` wide, standing `grow` proud (within its skin). */
export function boxBand(b: StationBox, axis: 0 | 1 | 2, at: number, width: number, grow: number): Manifold {
  const grown = b.half.map(h => h + grow) as Vec3, lo = grown.map(h => -h - 1) as Vec3, hi = grown.map(h => h + 1) as Vec3;
  lo[axis] = at - width / 2; hi[axis] = at + width / 2;
  return inFrame(b, block(grown.map(h => -h) as Vec3, grown, b.bevel + grow * (2 - Math.SQRT2)).intersect(block(lo, hi, 0)));
}
/** A small lamp: a block of `size` centred at `at` in the box's own axes. */
export function lampAt(frame: Pick<StationBox, "center" | "yaw" | "tilt">, at: Vec3, size: Vec3): Manifold {
  return inFrame(frame, block([at[0] - size[0] / 2, at[1] - size[1] / 2, at[2] - size[2] / 2], [at[0] + size[0] / 2, at[1] + size[1] / 2, at[2] + size[2] / 2], 0));
}

/** A two-metre service hatch on a hab's lower south face, with a stepped frame and pressure-door hardware. */
export function serviceHatch(kit: Kit, b: StationBox, finish: DepotFinish): void {
  const y = -b.half[1] + b.bevel + 1.3, z = b.half[2];
  const plate = (x0: number, y0: number, x1: number, y1: number, back: number, rise: number) =>
    inFrame(b, block([x0, y + y0, z + back], [x1, y + y1, z + rise], 0.025));
  kit.put("weld", plate(-0.8, -1.1, 0.8, 1.1, -0.08, 0.08));
  kit.put(finish, plate(-0.65, -0.95, 0.65, 0.95, 0.06, 0.13));
  for (const h of [-0.65, 0.65]) kit.put("brass", plate(-0.72, h - 0.12, -0.52, h + 0.12, 0.07, 0.22));
  kit.put("brass", plate(0.28, -0.08, 0.53, 0.08, 0.12, 0.24));
  kit.put("light", lampAt(b, [0, y + 1.28, z + 0.1], [0.6, 0.14, 0.18]));
}

/** An ellipsoid as drawn, `out` beyond its drawn skin (ELLIPSOID_SKIN inside its collider), in its own axes. */
export function ellipsoidLocal(e: Pick<StationEllipsoid, "half">, out = 0, segments = 64): Manifold {
  return manifold().Manifold.sphere(1, segments).scale(e.half.map(h => h - ELLIPSOID_SKIN + out) as Vec3);
}
/**
 * A band round an ellipsoid across its local `axis` at `at`, `width` wide, standing `out` proud of its drawn skin,
 * `segments` round (proud enough that its chords stay outside the skin's).
 */
export function ellipsoidBand(e: StationEllipsoid, axis: 0 | 1 | 2, at: number, width: number, out: number, segments = 64): Manifold {
  const reach = Math.max(...e.half) + 1, lo: Vec3 = [-reach, -reach, -reach], hi: Vec3 = [reach, reach, reach];
  lo[axis] = at - width / 2; hi[axis] = at + width / 2;
  return inFrame(ellipsoidFrame(e), ellipsoidLocal(e, out, segments).intersect(block(lo, hi, 0)));
}
/** The drawn point on an ellipsoid's skin along local direction `d`, and its outward normal. */
export function onEllipsoid(e: Pick<StationEllipsoid, "half">, d: Vec3): { at: Vec3; normal: Vec3 } {
  const h = e.half.map(v => v - ELLIPSOID_SKIN), n = Math.hypot(...d), u = d.map(v => v / n);
  const t = 1 / Math.sqrt(u.reduce((s, v, k) => s + (v / h[k]!) ** 2, 0)), at = u.map(v => v * t) as Vec3;
  const g = at.map((v, k) => v / h[k]! ** 2), gn = Math.hypot(...g);
  return { at, normal: g.map(v => v / gn) as Vec3 };
}
/**
 * A plate `size` (across, along, thick) laid on an ellipsoid's skin along `d`, from `sink` below the skin to `thick`
 * above it, its across axis turned toward local +y's cross with the normal. In the ellipsoid's own axes.
 */
export function skinPlate(e: Pick<StationEllipsoid, "half">, d: Vec3, w: number, l: number, sink: number, rise: number): Manifold {
  const { at, normal } = onEllipsoid(e, d), { Manifold } = manifold();
  // The plate's local frame: +z the normal; yaw and pitch it there.
  const yaw = Math.atan2(normal[0], normal[2]) / DEG, pitch = -Math.asin(Math.max(-1, Math.min(1, normal[1]))) / DEG;
  return Manifold.cube([w, l, sink + rise], false).translate([-w / 2, -l / 2, -sink]).rotate([pitch, 0, 0]).rotate([0, yaw, 0]).translate(at);
}

/** Where the shared rigging (build/station/rigging.ts) lands in the depots' finishes. */
const RIG_FINISH: Readonly<Record<RigMaterial, DepotFinish>> = {
  iron: "iron", plate: "structure", graphite: "structure", ochre: "stripe", shell: "hullLight", steel: "steel", rubber: "rubber",
  brass: "brass", fittings: "steel", rods: "iron", cable: "rubber", shroud: "stripe", grease: "iron", chrome: "steel", terracotta: "band",
};
/** A rig's solids (handrails, ladders, hazard edging, warning plates, gussets) into the kit, moved by `place`. */
export function rigInto(kit: Kit, rig: Rig, place: (m: Manifold) => Manifold = m => m): void {
  for (const [material, solids] of Object.entries(rig.solids) as [RigMaterial, Manifold[]][]) for (const solid of solids) kit.put(RIG_FINISH[material], place(solid));
}

/** A solid of revolution about +y from (radius, height) points, `sides` round, its first flat facing +x when `turn` is 0. */
export function lathed(profile: readonly (readonly [number, number])[], sides: number, turn = 0): Manifold {
  const solid = revolveAny(profile.map(([r, y]) => [r, y]), sides);
  return turn ? solid.rotate([0, turn, 0]) : solid;
}
/** A flat ring about +y: `r0` to `r1` out, from `y0` to `y1`. */
export function hoop(r0: number, r1: number, y0: number, y1: number, sides = 48): Manifold {
  return lathed([[r0, y0], [r1, y0], [r1, y1], [r0, y1]], sides);
}

/**
 * A box's skeleton as a lattice along its longest local axis: four chords at its corners (`chord` square, in
 * `chordFinish`), a batten frame every `bay` and a diagonal across each face per bay (in `braceFinish`), all inside
 * the box's own half extents, a splice collar every fourth bay. Truss keels, galleries' strongbacks and booms.
 */
export function boxTruss(kit: Kit, b: Pick<StationBox, "center" | "half" | "yaw" | "tilt">, chordFinish: DepotFinish, braceFinish: DepotFinish, chord: number, bay: number): void {
  const long = b.half.indexOf(Math.max(...b.half)), [a1, a2] = ([0, 1, 2] as const).filter(k => k !== long) as [0 | 1 | 2, 0 | 1 | 2];
  const L = b.half[long]!, e1 = b.half[a1]! - chord / 2, e2 = b.half[a2]! - chord / 2, brace = chord * 0.55;
  const at = (t: number, u: number, v: number): Vec3 => {
    const p: Vec3 = [0, 0, 0];
    p[long] = t; p[a1] = u; p[a2] = v;
    return p;
  };
  const corners = [[-e1, -e2], [e1, -e2], [e1, e2], [-e1, e2]] as const;
  for (const [u, v] of corners) kit.put(chordFinish, inFrame(b, bar(at(-L, u, v), at(L, u, v), chord)));
  const count = Math.max(1, Math.round(2 * L / bay)), step = 2 * L / count;
  for (let k = 0; k <= count; k++) {
    const t = -L + k * step;
    for (let c = 0; c < 4; c++) {
      const [u0, v0] = corners[c]!, [u1, v1] = corners[(c + 1) % 4]!;
      kit.put(braceFinish, inFrame(b, bar(at(t, u0, v0), at(t, u1, v1), brace)));
      if (k < count) {
        const flip = (k + c) % 2 === 0;
        kit.put(braceFinish, inFrame(b, bar(at(t + (flip ? 0 : step), u0, v0), at(t + (flip ? step : 0), u1, v1), brace * 0.8)));
      }
    }
    if (k % 4 === 0) for (const [u, v] of corners) {
      const lo = at(t - chord * 0.6, u - chord * 0.75, v - chord * 0.75), hi = at(t + chord * 0.6, u + chord * 0.75, v + chord * 0.75);
      kit.put("iron", inFrame(b, block(lo.map((x, i) => Math.min(x, hi[i]!)) as Vec3, lo.map((x, i) => Math.max(x, hi[i]!)) as Vec3, chord * 0.12)));
    }
  }
}

/** A window opening on a box face, in face terms: `u` across the face (local z on x faces, local x on z faces), `y` up. */
export interface Glazing { face: "x+" | "x-" | "z+" | "z-"; u: readonly [number, number]; y: readonly [number, number]; step: number }
/**
 * Real glazing in a box face (openings are geometry): a stepped graphite surround,
 * a brass bezel, mullions every `step`, glass panes set into a deep reveal with a cool reflected stroke, a sill, and
 * behind them the room: lit by `light` with a dark valance at its head, or dark when null. Returns the opening's
 * cutter in the box's own axes for its body. A walked room's window is the same from outside; the room's own window
 * views lose what stands inside its walls (depots.ts `cutDepot`).
 */
export function glazedWindow(kit: Kit, b: Pick<StationBox, "center" | "half" | "yaw" | "tilt">, g: Glazing, light: DepotFinish | null, frame: DepotFinish = "structure"): Manifold {
  const xFace = g.face[0] === "x", sign = g.face[1] === "+" ? 1 : -1, depth = b.half[xFace ? 0 : 2]!;
  /** A block in face terms: across u0–u1, up y0–y1, out w0–w1 from the face plane (positive outward). */
  const fb = (u0: number, u1: number, y0: number, y1: number, w0: number, w1: number, bevel = 0): Manifold => {
    const n0 = sign * (depth + w0), n1 = sign * (depth + w1), lo = Math.min(n0, n1), hi = Math.max(n0, n1);
    return inFrame(b, xFace ? block([lo, y0, u0], [hi, y1, u1], bevel) : block([u0, y0, lo], [u1, y1, hi], bevel));
  };
  const [u0, u1] = g.u, [y0, y1] = g.y, width = u1 - u0, height = y1 - y0;
  /** A point in face terms, in the box's local axes. */
  const fp = (u: number, y: number, w: number): Vec3 => xFace ? [sign * (depth + w), y, u] : [u, y, sign * (depth + w)];
  const cut = (xFace ? (lo: number, hi: number) => block([lo, y0, u0], [hi, y1, u1], 0) : (lo: number, hi: number) => block([u0, y0, lo], [u1, y1, hi], 0))(
    Math.min(sign * (depth - 1.3), sign * (depth + 1)), Math.max(sign * (depth - 1.3), sign * (depth + 1)));
  // The surround: a ring standing proud, stepped back to a brass bezel that laps the opening.
  const ring = (grow: number, inner: number, w0: number, w1: number) => fb(u0 - grow, u1 + grow, y0 - grow, y1 + grow, w0, w1, Math.min(0.06, (w1 - w0) / 3))
    .subtract(fb(u0 - inner, u1 + inner, y0 - inner, y1 + inner, w0 - 1, w1 + 1));
  kit.put(frame, ring(0.34, 0.03, -0.05, 0.16));
  kit.put("brass", ring(0.12, -0.05, 0.16, 0.22));
  kit.put("steel", fb(u0 - 0.2, u1 + 0.2, y0 - 0.32, y0 - 0.06, 0.1, 0.42, 0.04));
  const count = Math.max(1, Math.round(width / g.step)), pane = width / count;
  for (let k = 0; k < count; k++) {
    const a = u0 + k * pane, c0 = a + 0.04, c1 = a + pane - 0.04;
    kit.put("pane", fb(c0, c1, y0 + 0.04, y1 - 0.04, -0.22, -0.17));
    // Small cool reflected strokes carry the glass over its room (yardWindow's read), not a flat light card.
    kit.put("baySheen", inFrame(b, bar(fp(c0 + pane * 0.14, y0 + height * 0.5, -0.15), fp(c0 + pane * 0.34, y0 + height * 0.78, -0.15), 0.05)),
      inFrame(b, bar(fp(c0 + pane * 0.3, y0 + height * 0.42, -0.15), fp(c0 + pane * 0.4, y0 + height * 0.56, -0.15), 0.035)));
    kit.put(light ?? "structure", fb(c0, c1, y0 + 0.04, y1 - 0.04, -1.24, -1.19));
    // The room behind: a dark valance at its head and the dark line of a counter or bunk across its foot.
    kit.put("rubber", fb(c0, c1, y1 - Math.min(0.5, height * 0.22), y1 - 0.04, -1.14, -1.1));
    kit.put("structure", fb(c0, c1, y0 + 0.04, y0 + Math.min(0.9, height * 0.24), -1.0, -0.8));
    if (k) kit.put(frame, fb(a - 0.07, a + 0.07, y0 - 0.02, y1 + 0.02, -0.4, 0.12));
  }
  if (height > 3) kit.put(frame, fb(u0 - 0.02, u1 + 0.02, y0 + height * 0.66 - 0.07, y0 + height * 0.66 + 0.07, -0.4, 0.12));
  return cut;
}

/** A box plated plain in `finish`. */
export function plainBox(assembly: Assembly, b: StationBox, finish: DepotFinish): void {
  assembly.add(b.name, authoredBox(b), DEPOT_PAINT[finish], boxMap(b.center, b.yaw, b.tilt));
}
/** A collar: its brass lip. */
export function collarLip(assembly: Assembly, ring: StationRing): void {
  assembly.add(ring.name, torus(ring), DEPOT_PAINT.brass, ringMap(ring.center, ring.radius, ring.tube), ringPeriods(ring.radius, ring.tube));
}

