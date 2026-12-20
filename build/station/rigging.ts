// Overhead rigging (nothing floats): the runway rails machines ride, the hangers
// that carry them from the roof, bolted cleats and gussets, handrails and ladders for the people who service them,
// hazard edging on what moves, warning plates and the cable runs that feed it all. A `Rig` collects solids by material
// and hands them back as one part per material, so a landmark builds in whatever frame suits it and lands in the room
// with `placed`.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { concat, transform, type MeshData, type Paint, type Part } from "../core/mesh";
import { revolve, sweep } from "../core/shapes";
import type { Mat4, Vec2, Vec3 } from "../core/types";
import { flat, made, meshPart, PAINTS } from "../core/paint";
import { block } from "../core/primitives";

/** What a rig is made of, and whether that material is solid enough to shade the bake (thin rods and cables are not). */
const RIG_MATERIALS = {
  /** Blackened structural steel: rails, hangers' cleats, headers, brackets. */
  iron: [PAINTS.iron, true],
  /** Riveted graphite plate: frames and housings. */
  plate: [made("metal", "graphite", 0.5), true],
  /** Graphite paint: the dark half of hazard edging, gearboxes, lamp shades. */
  graphite: [PAINTS.graphite, true],
  /** Ochre working enamel: girders, saddles, the bright half of hazard edging. */
  ochre: [PAINTS.ochre, true],
  /** Enamelled chalk: motor housings and drums. */
  shell: [PAINTS.shell, true],
  /** Chrome: ram rods and the wear faces of what slides. */
  chrome: [PAINTS.chrome, true],
  /** Terracotta enamel: fuel and coolant lines. */
  terracotta: [PAINTS.terracotta, true],
  /** Bare steel where it wears: wheels, treads, wound rope, hooks. */
  steel: [PAINTS.steel, true],
  /** Black rubber: buffers and cable sheaths. */
  rubber: [PAINTS.rubber, true],
  /** Polished brass: bearing caps, bands, collars. */
  brass: [PAINTS.brass, false],
  /** Bolt heads, rivets, turnbuckles, wire rope and handrails: bare steel, too slight to shade. */
  fittings: [PAINTS.steel, false],
  /** Hanger rods and slim braces: blackened steel, too slight to shade. */
  rods: [PAINTS.iron, false],
  /** Power cable in black rubber sheath. */
  cable: [PAINTS.rubber, false],
  /** Insulating shroud in ochre: conductor bars, in the rubber's finish. */
  shroud: [{ ...flat("ochre", 0.62), recipe: PAINTS.rubber.recipe }, false],
  /** Grease where it gathers: wheel hubs, drum bearings, rope where it leaves the drum. */
  grease: [made("metal", "graphite", 0.18), false],
} as const satisfies Readonly<Record<string, readonly [Paint, boolean]>>;
export type RigMaterial = keyof typeof RIG_MATERIALS;

/** Solids and meshes by material, in the frame they were built in. */
export class Rig {
  readonly solids: { [M in RigMaterial]?: Manifold[] } = {};
  readonly meshes: { [M in RigMaterial]?: MeshData[] } = {};
  add(material: RigMaterial, ...solids: Manifold[]): this {
    (this.solids[material] ??= []).push(...solids);
    return this;
  }
  addMesh(material: RigMaterial, ...meshes: MeshData[]): this {
    (this.meshes[material] ??= []).push(...meshes);
    return this;
  }
  /** Everything moved by `m` into `into` (another rig, usually the room's). */
  placed(m: Mat4, into: Rig): Rig {
    for (const material of Object.keys(RIG_MATERIALS) as RigMaterial[]) {
      into.add(material, ...(this.solids[material] ?? []).map(solid => solid.transform(m)));
      into.addMesh(material, ...(this.meshes[material] ?? []).map(mesh => transform(mesh, m)));
    }
    return into;
  }
  /** One part per material, named `<name>-<material>`. */
  parts(name: string): Part[] {
    const { Manifold } = manifold();
    const out: Part[] = [];
    for (const material of Object.keys(RIG_MATERIALS) as RigMaterial[]) {
      const solids = this.solids[material] ?? [], meshes = this.meshes[material] ?? [];
      if (!solids.length && !meshes.length) continue;
      const all = [...(solids.length ? [toMesh(Manifold.union(solids))] : []), ...meshes];
      const [paint, occludes] = RIG_MATERIALS[material];
      out.push(meshPart(`${name}-${material}`, all.length === 1 ? all[0]! : concat(all, `${name}-${material}`), paint, occludes));
    }
    return out;
  }
}

// ---- frames ------------------------------------------------------------------------------------

const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v);
  return [v[0] / length, v[1] / length, v[2] / length];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** The frame whose +z runs along `dir` from `at` (its x and y square to it, y as near up as it can be). */
function along(at: Vec3, dir: Vec3): Mat4 {
  const z = unit(dir), x = unit(cross(Math.abs(z[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0], z)), y = cross(z, x);
  return [...x, 0, ...y, 0, ...z, 0, ...at, 1] as Mat4;
}
/** The horizontal frame turned `yaw` radians from +x toward +z about `at`: local +x runs (cos yaw, 0, sin yaw). */
export function yawFrame(at: Vec3, yaw: number): Mat4 {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, at[0], at[1], at[2], 1];
}

// ---- pieces ------------------------------------------------------------------------------------

/** A round bar from `from` to `to`. */
export function rod(from: Vec3, to: Vec3, r: number, sides = 8): Manifold {
  const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  return manifold().Manifold.cylinder(Math.hypot(...d), r, r, sides).transform(along(from, d));
}

/** A rigid pipe of radius `r` through `points`: a straight length each leg and a swelled elbow at each turn. */
export function pipeLine(rig: Rig, material: RigMaterial, points: readonly Vec3[], r: number): Rig {
  for (let i = 1; i < points.length; i++) rig.add(material, rod(points[i - 1]!, points[i]!, r, 16));
  for (const turn of points.slice(1, -1)) rig.add(material, manifold().Manifold.sphere(r * 1.18, 16).translate(turn));
  return rig;
}

/** Hex bolt heads (or rivets, `dome`) at `points`, standing `height` proud of a face whose outward normal is `normal`. */
export function bolts(points: readonly Vec3[], normal: Vec3, r = 0.03, height = 0.025): Manifold[] {
  return points.map(p => manifold().Manifold.cylinder(height, r, r * 0.85, 6).transform(along(p, normal)));
}

/**
 * An I-beam's section about its centreline: `depth` tall, flanges `width` wide and `flange` thick, web `web` thick,
 * as (across, up) points counter-clockwise.
 */
export interface BeamSection { depth: number; width: number; flange: number; web: number }
function iSection({ depth, width, flange, web }: BeamSection): Vec2[] {
  const h = depth / 2, w = width / 2, t = web / 2;
  return [[-w, -h], [w, -h], [w, -h + flange], [t, -h + flange], [t, h - flange], [w, h - flange], [w, h], [-w, h], [-w, h - flange], [-t, h - flange], [-t, -h + flange], [-w, -h + flange]];
}

/** A straight I-beam between `from` and `to` (level), its centreline through both. */
export function beam(from: Vec3, to: Vec3, section: BeamSection): Manifold {
  const { CrossSection } = manifold();
  const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  // The section's (x, y) is (across, up); extruded along z, then turned so z runs from `from` to `to` and y stays up.
  const z = unit(d), x = unit(cross([0, 1, 0], z)), y = cross(z, x);
  return new CrossSection([iSection(section)]).extrude(Math.hypot(...d)).transform([...x, 0, ...y, 0, ...z, 0, ...from, 1] as Mat4);
}

/**
 * A vertical I-section post from `foot` up `height`: its flanges square to z (at z ± depth/2) and its web along z,
 * or `turned` a quarter so the flanges are square to x.
 */
export function post(foot: Vec3, height: number, section: BeamSection, turned = false): Manifold {
  const upright = new (manifold().CrossSection)([iSection(section)]).extrude(height).rotate([-90, 0, 0]);
  return (turned ? upright.rotate([0, 90, 0]) : upright).translate(...foot);
}

/** A ring I-beam (a circular runway) of centreline `radius` about the vertical through `centre`, its centreline at `centre`'s height. */
export function beamRing(centre: Vec3, radius: number, section: BeamSection, segments = 72): Manifold {
  return revolve(iSection(section).map(([u, v]) => [radius + u, v] as Vec2), segments).translate(...centre);
}

/**
 * A plate bolted to a face: `min`–`max` (one thin axis), a bolt at each corner `inset` in on the face whose normal is
 * `normal`. Adds the plate as `material` and the bolts as fittings.
 */
export function boltedPlate(rig: Rig, material: RigMaterial, min: Vec3, max: Vec3, normal: Vec3, inset = 0.06): Rig {
  rig.add(material, block(min, max, 0.008));
  const axis = normal.findIndex(c => Math.abs(c) > 0.5), face = normal[axis]! > 0 ? max[axis]! : min[axis]!;
  const [a, b] = [0, 1, 2].filter(k => k !== axis) as [number, number];
  const points: Vec3[] = [];
  for (const sa of [min[a]! + inset, max[a]! - inset]) for (const sb of [min[b]! + inset, max[b]! - inset]) {
    const p: Vec3 = [0, 0, 0];
    p[axis] = face; p[a] = sa; p[b] = sb;
    points.push(p);
  }
  return rig.add("fittings", ...bolts(points, normal));
}

/**
 * A hanger from the underside of the roof steel at height `top` down to a beam's top flange at `bottom`: a bolted cleat
 * plate and clevis under the steel, a drop rod with a turnbuckle a third of the way down, and a saddle clamp bolted
 * over the flange (`flange`: its width, and the level unit direction across it).
 */
export function hanger(rig: Rig, bottom: Vec3, top: number, flange: { width: number; across: Vec3 }, r = 0.05): Rig {
  // Built about the hanger's foot with x across the flange and z along it, then placed.
  const local = new Rig(), H = top - bottom[1], half = flange.width / 2 + 0.05;
  boltedPlate(local, "iron", [-0.18, H - 0.03, -0.18], [0.18, H, 0.18], [0, -1, 0], 0.05);
  local.add("iron", ...[-1, 1].map(s => block([s * 0.05 - 0.02, H - 0.2, -0.06], [s * 0.05 + 0.02, H - 0.03, 0.06], 0.005)));
  local.add("fittings", rod([-0.09, H - 0.13, 0], [0.09, H - 0.13, 0], 0.022));
  local.add("rods", rod([0, 0.06, 0], [0, H - 0.12, 0], r, 10));
  const t = H * (2 / 3);
  local.add("fittings", block([-r * 1.6, t - 0.22, -r * 1.6], [r * 1.6, t + 0.22, r * 1.6], 0.012),
    ...[-1, 1].map(s => manifold().Manifold.cylinder(0.05, r * 1.9, r * 1.9, 6, true).rotate([90, 0, 0]).translate(0, t + s * 0.26, 0)));
  local.add("iron", block([-half - 0.02, 0, -0.1], [half + 0.02, 0.07, 0.1], 0.01));
  local.add("fittings", ...bolts([[-(half - 0.02), 0.07, 0], [half - 0.02, 0.07, 0]], [0, 1, 0], 0.028, 0.03));
  const [ax, , az] = flange.across;
  return local.placed([ax, 0, az, 0, 0, 1, 0, 0, -az, 0, ax, 0, ...bottom, 1], rig);
}

/** A triangular gusset in the vertical plane through `corner`, its legs `a` and `b` long along unit `da` and `db`, `thickness` thick. */
export function gusset(corner: Vec3, da: Vec3, db: Vec3, a: number, b: number, thickness = 0.03): Manifold {
  const n = unit(cross(da, db)), h = thickness / 2;
  const tip = (d: Vec3, l: number, s: number): Vec3 => [corner[0] + d[0] * l + n[0] * s * h, corner[1] + d[1] * l + n[1] * s * h, corner[2] + d[2] * l + n[2] * s * h];
  return manifold().Manifold.hull([-1, 1].flatMap(s => [tip(da, 0, s), tip(da, a, s), tip(db, b, s)]));
}

/**
 * Diagonal hazard edging over the box `min`–`max`: ochre and graphite stripes `pitch` wide at 45°, slanting across the
 * faces square to `axis` (0 x, 1 y, 2 z). Moving parts only.
 */
export function hazard(rig: Rig, min: Vec3, max: Vec3, axis: 0 | 1 | 2, pitch = 0.16): Rig {
  const { Manifold } = manifold();
  const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]], centre: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const box = Manifold.cube(size, true);
  const [a, b] = [0, 1, 2].filter(k => k !== axis) as [number, number];
  const reach = (size[a]! + size[b]!) / Math.SQRT2, big = 2 * Math.max(...size) + 1;
  for (let k = Math.floor(-reach / pitch); k * pitch < reach; k++) {
    // A slab `pitch` thick along `a`, through everything else, then turned 45° about `axis`.
    const slabSize: Vec3 = [big, big, big];
    slabSize[a] = pitch;
    const offset: Vec3 = [0, 0, 0];
    offset[a] = (k + 0.5) * pitch;
    const turn: Vec3 = [0, 0, 0];
    turn[axis] = 45;
    const stripe = box.intersect(Manifold.cube(slabSize, true).translate(...offset).rotate(turn));
    if (stripe.isEmpty()) continue;
    rig.add(k % 2 === 0 ? "ochre" : "graphite", stripe.translate(...centre));
  }
  return rig;
}

/**
 * A warning plate on a face (no words): an ochre plate `size` across centred at
 * `at` on the face whose outward normal is `normal`, a raised graphite triangle on it, a bolt at each corner.
 */
export function warningPlate(rig: Rig, at: Vec3, normal: Vec3, size = 0.26): Rig {
  const m = along(at, normal), h = size / 2;
  rig.add("ochre", block([-h, -h, 0], [h, h, 0.012], 0.004).transform(m));
  const { CrossSection } = manifold();
  const triangle = new CrossSection([[[-h * 0.62, -h * 0.5], [h * 0.62, -h * 0.5], [0, h * 0.62]]]);
  rig.add("graphite", triangle.extrude(0.006).translate(0, 0, 0.012).transform(m));
  // Seat fasteners into the plate, rather than leaving coincident contact faces after rotation/float conversion.
  rig.add("fittings", ...bolts([-1, 1].flatMap(sx => [-1, 1].map(sy => [sx * (h - 0.025), sy * (h - 0.025), 0.011] as Vec3)), [0, 0, 1], 0.011, 0.008)
    .map(bolt => bolt.transform(m)));
  return rig;
}

/**
 * A handrail along level `path` (its points at deck height): posts every `pitch` or so, a top rail at `height` and a
 * knee rail at half, bare steel worn by hands.
 */
export function handrail(rig: Rig, path: readonly Vec3[], height = 1.0, pitch = 1.0): Rig {
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]!, b = path[i + 1]!, length = Math.hypot(b[0] - a[0], b[2] - a[2]), count = Math.max(1, Math.round(length / pitch));
    for (let k = i === 0 ? 0 : 1; k <= count; k++) {
      const f = k / count, p: Vec3 = [a[0] + (b[0] - a[0]) * f, a[1], a[2] + (b[2] - a[2]) * f];
      rig.add("fittings", rod(p, [p[0], p[1] + height + 0.02, p[2]], 0.022, 8));
    }
    for (const y of [height, height / 2]) rig.add("fittings", rod([a[0], a[1] + y, a[2]], [b[0], b[1] + y, b[2]], 0.025, 8));
  }
  return rig;
}

/** A steel ladder from `foot` up to `head` (directly above), its stiles `width` apart across unit `across`, rungs every 0.3 m. */
export function ladder(rig: Rig, foot: Vec3, head: Vec3, across: Vec3, width = 0.45): Rig {
  const at = (p: Vec3, s: number, y: number): Vec3 => [p[0] + across[0] * s, y, p[2] + across[2] * s];
  for (const s of [-width / 2, width / 2]) {
    const [x, , z] = at(foot, s, 0);
    rig.add("fittings", block([x - 0.02, foot[1], z - 0.02], [x + 0.02, head[1], z + 0.02], 0.006));
  }
  for (let y = foot[1] + 0.3; y < head[1] - 0.1; y += 0.3) rig.add("fittings", rod(at(foot, -width / 2, y), at(foot, width / 2, y), 0.016, 6));
  return rig;
}

/**
 * A cable run through `points`, sagging `sag` metres (a catenary's look, as a parabola) between each pair of them, in a
 * round sheath of radius `r`.
 */
export function cableRun(points: readonly Vec3[], r: number, sag = 0): MeshData {
  const path: Vec3[] = [points[0]!];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!, b = points[i + 1]!, steps = sag > 0 ? 10 : 1;
    for (let k = 1; k <= steps; k++) {
      const f = k / steps;
      path.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f - 4 * sag * f * (1 - f), a[2] + (b[2] - a[2]) * f]);
    }
  }
  const ring: Vec2[] = Array.from({ length: 8 }, (_, k) => [Math.cos((k * Math.PI) / 4) * r, Math.sin((k * Math.PI) / 4) * r]);
  return sweep(ring, path);
}

// ---- cranes and rams ---------------------------------------------------------------------------

/** A box girder's section: its ochre web box `web` wide between iron flange plates `flange` wide and `plate` thick. */
export interface GirderSection { web: number; flange: number; plate: number }

/**
 * A box girder along x from `u0` to `u1`, centred on z `v`, from `bottom` to `top`: an ochre web box between iron
 * flange plates proud of it either side (2 cm short of its ends), and iron stiffeners up the faces toward each of
 * `faces` at every `stiffeners` x.
 */
export function boxGirder(rig: Rig, [u0, u1]: readonly [number, number], v: number, [bottom, top]: readonly [number, number],
  { web, flange, plate }: GirderSection, stiffeners: readonly number[], faces: readonly (-1 | 1)[]): Rig {
  const w = web / 2, f = flange / 2;
  rig.add("ochre", block([u0, bottom, v - w], [u1, top, v + w], 0.03));
  rig.add("iron", block([u0 + 0.02, bottom - plate, v - f], [u1 - 0.02, bottom, v + f], 0.01), block([u0 + 0.02, top, v - f], [u1 - 0.02, top + plate, v + f], 0.01));
  for (const s of faces) for (const u of stiffeners)
    rig.add("iron", block([u - 0.03, bottom, s > 0 ? v + w : v - w - 0.03], [u + 0.03, top, s > 0 ? v + w + 0.03 : v - w], 0.006));
  return rig;
}

/** A trolley's rail along x from `u0` to `u1` on z `v`, its foot at `y`: a bare steel bar with a hazard-edged stop past each end. */
export function trolleyRail(rig: Rig, [u0, u1]: readonly [number, number], y: number, v: number): Rig {
  rig.add("steel", block([u0, y, v - 0.035], [u1, y + 0.05, v + 0.035], 0.008));
  hazard(rig, [u1, y, v - 0.07], [u1 + 0.12, y + 0.18, v + 0.07], 2, 0.06);
  return hazard(rig, [u0 - 0.12, y, v - 0.07], [u0, y + 0.18, v + 0.07], 2, 0.06);
}

/**
 * A hook block with its crosshead's underside at `at`, `scale` times the Reactor crane's: hazard-edged sheave cheeks
 * with a rounded ochre head, a brass sheave pin, a graphite crosshead and swivel nut, and a forged steel hook on its
 * shank opening toward +x. Returns where its ropes meet the sheave and the hook's lowest point, as heights over `at`.
 */
export function hookBlock(rig: Rig, at: Vec3, scale = 1): { sheave: number; bottom: number } {
  const { Manifold } = manifold();
  const block_ = new Rig(), sheave = 1.05, eye = -0.48;
  hazard(block_, [-0.3, 0.25, -0.15], [0.3, sheave, 0.25], 2, 0.14);
  block_.add("ochre", Manifold.cylinder(0.36, 0.28, 0.28, 24).translate(0, sheave, -0.13));
  block_.add("brass", Manifold.cylinder(0.44, 0.08, 0.08, 16).translate(0, sheave, -0.17));
  block_.add("graphite", block([-0.24, 0, -0.12], [0.24, 0.25, 0.22], 0.02));
  block_.add("graphite", Manifold.cylinder(0.06, 0.1, 0.1, 6).rotate([-90, 0, 0]).translate(0, -0.06, 0.05));
  const arc: Vec3[] = Array.from({ length: 16 }, (_, k) => {
    const a = ((90 + k * 19) * Math.PI) / 180;
    return [0.17 * Math.cos(a), eye + 0.17 * Math.sin(a), 0.05];
  });
  block_.add("steel", rod([0, -0.06, 0.05], [0, eye + 0.17, 0.05], 0.06, 12),
    ...arc.slice(1).map((p, k) => rod(arc[k]!, p, 0.05 - k * 0.0015, 12)), ...arc.map((p, k) => Manifold.sphere(0.05 - k * 0.0015, 12).translate(...p)));
  block_.placed([scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, ...at, 1], rig);
  return { sheave: sheave * scale, bottom: (eye - 0.22) * scale };
}

/**
 * A hydraulic ram from `from` (its barrel's foot) to `to` (its rod's eye), `r` round: a clevis and cross pin at each
 * end (pins square to `pin`'s direction off the ram), a `barrel` barrel over the first `extended` share of its length
 * with a graphite gland where the chrome rod leaves it.
 */
export function ram(rig: Rig, from: Vec3, to: Vec3, r: number, { extended = 0.55, barrel = "ochre" as RigMaterial, pin = [1, 0, 0] as Vec3 } = {}): Rig {
  const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]], length = Math.hypot(...d);
  const at = (f: number): Vec3 => [from[0] + d[0] * f, from[1] + d[1] * f, from[2] + d[2] * f];
  const eye = Math.min(0.2, (r * 1.6) / length), across = unit(cross(d, cross(pin, d)));
  for (const [p, f] of [[from, eye], [to, 1 - eye]] as const) {
    rig.add("iron", rod(p, at(f), r * 0.75, 10));
    rig.add("fittings", rod([p[0] - across[0] * r * 1.1, p[1] - across[1] * r * 1.1, p[2] - across[2] * r * 1.1], [p[0] + across[0] * r * 1.1, p[1] + across[1] * r * 1.1, p[2] + across[2] * r * 1.1], r * 0.3, 8));
  }
  rig.add(barrel, rod(at(eye * 0.8), at(extended), r, 16));
  rig.add("graphite", rod(at(extended - 0.02), at(extended + 0.03), r * 1.14, 16));
  return rig.add("chrome", rod(at(extended), at(1 - eye * 0.8), r * 0.48, 12));
}
