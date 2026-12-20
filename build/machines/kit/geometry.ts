// The toolkit a machine model builds its parts from: enamel shells, drums, domes, chrome bands, rods and eyes, every solid in
// a machine's rest pose (metres, before the model's scale). A model file receives it as the argument of its `geometry`, so the
// file itself holds no runtime import of the generator and the client and the server can load every model for its scale,
// rig and clips (build/machines/kit/model.ts).
//
// The shape language: 1950s robots and service droids, Robby the Robot's and Gort's family. Rounded
// enamel shells (`rounded`, `drum`, `dome`) in chalk over graphite, polished chrome bands, bezels and joints, black
// rubber tyres and bellows, one big lens eye (`eye`) whose colour is the machine's disposition, grille mouths and
// antennae, and the tool that is its attack oversized in a saturated enamel. Named machines wear a chrome crest.
//
// Over those shells a machine carries its working parts at their real sizes (`studs`, `hose`, `ram`): the bolts and
// rivets that hold it together, the hoses and rams that move it, the hatches, caps and plates a mechanic uses. Each is
// a part with a name and a job, in iron where it is undone, brass where it carries oil or current, chrome where it
// slides; they gather at joints, openings and work sites and leave the enamel between them calm.
import type { Manifold } from "manifold-3d";
import { manifold } from "../../core/manifold";
import type { Vec2, Vec3 } from "../../core/types";
import { revolve, subtract } from "../../core/shapes";
import type { MachineLens, MachineSwatch } from "../../../src/shared/machine-paint";
import { WALKER_BOOT } from "../../../src/shared/machine-dimensions";

export { manifold, subtract };

/** The way a face looks: an axis, signed. */
export type Facing = "x" | "-x" | "y" | "-y" | "z" | "-z";
/**
 * How a part is painted: a swatch, at its MACHINE_PAINTS value range or at its own (ramp positions, 0 dark … 1 light),
 * the hazard hatch, or a lens drawn planar onto the face looking along `facing` (`"eye"`: the machine's eye lens,
 * amber when it is neutral and terracotta red when it is hostile, from content). `{ glow }` is lit from within, not
 * painted: `"eye"` the core of an eye lens in the same disposition colour (brighter on a named machine), `"cell"` a
 * power cell's warm gold.
 */
export type MachinePaint =
  | MachineSwatch
  | { swatch: MachineSwatch; value: readonly [number, number] }
  | "hazard"
  | { lens: MachineLens | "eye"; facing: Facing }
  | { glow: "eye" | "cell" };
export interface MachinePart {
  /** Unique within the machine. */
  name: string;
  bone: string;
  /** In the machine's rest pose, metres, before `scale`. */
  solid: Manifold;
  paint: MachinePaint;
  /** The part this one is mounted on; its solid must overlap that part's. Only the first part has none. */
  on?: string;
}

// ---- solids -----------------------------------------------------------------------------------------

const AXIS_ROTATION: Readonly<Record<Facing, Vec3>> = {
  x: [0, 0, -90], "-x": [0, 0, 90], y: [0, 0, 0], "-y": [180, 0, 0], z: [90, 0, 0], "-z": [-90, 0, 0],
};

/** Revolves a (radius, height) profile about +y, then turns +y to `axis` and moves it to `at`. */
export function lathe(profile: readonly Vec2[], at: Vec3, axis: Facing, segments = 12): Manifold {
  return revolve(profile as Vec2[], segments).rotate(AXIS_ROTATION[axis]).translate(at);
}

/** A quarter circle of `steps` from angle `from` to `to` (radians) about (cx, cy). */
function arc(cx: number, cy: number, r: number, from: number, to: number, steps: number): Vec2[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / steps;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as Vec2;
  });
}

/** A sphere of `radius` at `at`. */
export function sphere(radius: number, at: Vec3, segments = 10): Manifold {
  return manifold().Manifold.sphere(radius, segments).translate(at);
}

/**
 * The convex hull of spheres of `radius` at `points`: a soft enamel shell (a pebble, a capsule, a rounded slab or
 * a claw finger), every edge rounded over by `radius`.
 */
export function rounded(points: readonly Vec3[], radius: number, segments = 8): Manifold {
  return manifold().Manifold.hull(points.map(point => sphere(radius, point, segments)));
}

/** A box of `size` whose every edge and corner rounds over by `radius`, centred at `at`. */
export function roundedBox(size: Vec3, radius: number, at: Vec3, segments = 8): Manifold {
  const [hx, hy, hz] = size.map(s => s / 2 - radius) as Vec3;
  if (!(radius > 0) || Math.min(hx, hy, hz) < 0) throw new Error(`roundedBox: radius ${radius} does not fit ${size.join("×")}`);
  const corners: Vec3[] = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) corners.push([at[0] + x * hx, at[1] + y * hy, at[2] + z * hz]);
  return rounded(corners, radius, segments);
}

/** A drum along `axis`: a cylinder whose two rims round over by `round`, centred at `at`. */
export function drum(radius: number, length: number, round: number, at: Vec3, axis: "x" | "y" | "z", segments = 12): Manifold {
  const h = length / 2;
  if (!(round > 0) || round >= Math.min(radius, h)) throw new Error(`drum: round ${round} does not fit r ${radius} × ${length}`);
  return lathe([
    [0, -h], ...arc(radius - round, -h + round, round, -Math.PI / 2, 0, 2), ...arc(radius - round, h - round, round, 0, Math.PI / 2, 2), [0, h],
  ], at, axis, segments);
}

/** Half an ellipsoid, `radius` across its base disc at `at` and `height` tall along `axis`, in `steps` rings up its rise. */
export function dome(radius: number, height: number, at: Vec3, axis: Facing, segments = 12, steps = 4): Manifold {
  return lathe([[0, 0], ...arc(0, 0, 1, 0, Math.PI / 2, steps).map(([c, s]) => [radius * c, height * s] as Vec2)], at, axis, segments);
}

/**
 * A band round `axis`: a hexagonal tube `tube` thick on a circle `radius` across, centred at `at`. Chrome bands and
 * bezels: the hexagon's faces read as a chamfered, polished rim and each catches its own highlight.
 */
export function band(radius: number, tube: number, at: Vec3, axis: "x" | "y" | "z", segments = 12): Manifold {
  if (!(tube > 0 && tube < radius)) throw new Error(`band: tube ${tube} does not fit radius ${radius}`);
  return lathe(arc(radius, 0, tube, -Math.PI / 2, (3 * Math.PI) / 2, 6).slice(0, -1), at, axis, segments);
}

/** A round rod of `radius` from `a` to `b`, flat at both ends. */
export function rod(a: Vec3, b: Vec3, radius: number, segments = 10): Manifold {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], length = Math.hypot(...d);
  const n = d.map(v => v / length) as Vec3;
  const helper: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const w = cross(n, helper), wl = Math.hypot(...w), u: Vec3 = [w[0] / wl, w[1] / wl, w[2] / wl], v = cross(n, u);
  const points: Vec3[] = [];
  for (const end of [a, b])
    for (let i = 0; i < segments; i++) {
      const t = (2 * Math.PI * i) / segments, c = Math.cos(t) * radius, s = Math.sin(t) * radius;
      points.push([end[0] + u[0] * c + v[0] * s, end[1] + u[1] * c + v[1] * s, end[2] + u[2] * c + v[2] * s]);
    }
  return hull(points);
}

/** A rubber bellows from `a` to `b`: a core of `inner` radius ringed by `ribs` discs out to `outer`. */
export function bellows(a: Vec3, b: Vec3, inner: number, outer: number, ribs: number): Manifold {
  const at = (t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  // Each rib a short disc half a pitch long, centred in its pitch.
  return manifold().Manifold.union([rod(a, b, inner, 8), ...Array.from({ length: ribs }, (_, i) =>
    rod(at((i + 0.25) / ribs), at((i + 0.75) / ribs), outer, 10))]);
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// ---- working parts: fasteners, hoses and rams ----------------------------------------------------------------

/** Where a fastener stands: a point on a surface and the way the surface faces there. */
export interface Site { at: Vec3; normal: Vec3 }

/**
 * Fastener heads at `sites`, each standing `proud` of its surface and sunk as deep into it, so a row mounts as one part
 * on what it fastens. `kind` "bolt": a hexagon `across` its flats, flat-topped, for joints a mechanic undoes.
 * "rivet": a low dome `across` its foot, for sheet seams and strap bands.
 */
export function studs(sites: readonly Site[], across: number, proud: number, kind: "bolt" | "rivet" = "bolt"): Manifold {
  const sides = 6, radius = kind === "bolt" ? across / Math.sqrt(3) : across / 2;
  return manifold().Manifold.union(sites.map(({ at, normal }) => {
    const length = Math.hypot(...normal), n = normal.map(c => c / length) as Vec3;
    const helper: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const w = cross(n, helper), wl = Math.hypot(...w), u: Vec3 = [w[0] / wl, w[1] / wl, w[2] / wl], v = cross(n, u);
    // Rings of the head up its height: a bolt's two full rings, a rivet's foot, shoulder and crown. A rivet is a few
    // centimetres across: six sides carry its dome.
    const rings: readonly (readonly [height: number, share: number])[] = kind === "bolt"
      ? [[-proud, 1], [proud * 0.75, 1], [proud, 0.82]] : [[-proud, 1], [proud * 0.45, 0.88], [proud, 0.35]];
    return hull(rings.flatMap(([height, share]) => Array.from({ length: sides }, (_, i): Vec3 => {
      const t = (2 * Math.PI * i) / sides, c = Math.cos(t) * radius * share, s = Math.sin(t) * radius * share;
      return [at[0] + u[0] * c + v[0] * s + n[0] * height, at[1] + u[1] * c + v[1] * s + n[1] * height, at[2] + u[2] * c + v[2] * s + n[2] * height];
    })));
  }));
}

/**
 * `count` sites evenly round `axis` through `at`, `radius` out, the first `phase` radians round (about y: from +z
 * toward +x; about x: from +y toward +z; about z: from +x toward +y). `facing` "out": a band's fasteners, facing away
 * from the axis; 1 or -1: a flange's, facing along the axis that way.
 */
export function ringSites(radius: number, count: number, at: Vec3, axis: "x" | "y" | "z", facing: "out" | 1 | -1, phase = 0): Site[] {
  return Array.from({ length: count }, (_, i) => {
    const t = phase + (2 * Math.PI * i) / count, c = Math.cos(t), s = Math.sin(t);
    const radial: Vec3 = axis === "y" ? [s, 0, c] : axis === "x" ? [0, c, s] : [c, s, 0];
    const along: Vec3 = axis === "y" ? [0, 1, 0] : axis === "x" ? [1, 0, 0] : [0, 0, 1];
    return {
      at: [at[0] + radial[0] * radius, at[1] + radial[1] * radius, at[2] + radial[2] * radius],
      normal: facing === "out" ? radial : along.map(value => value * facing) as Vec3,
    };
  });
}

/** A hose, cable or bent tube of `radius` through `points`, curving smoothly from each to the next. */
export function hose(points: readonly Vec3[], radius: number, segments = 8): Manifold {
  const { Manifold } = manifold(), last = points.length - 1, STEPS = 4;
  const path: Vec3[] = [];
  for (let i = 0; i < last; i++) {
    const p0 = points[Math.max(i - 1, 0)]!, p1 = points[i]!, p2 = points[i + 1]!, p3 = points[Math.min(i + 2, last)]!;
    for (let step = 0; step < STEPS; step++) {
      const t = step / STEPS, t2 = t * t, t3 = t2 * t;
      path.push([0, 1, 2].map(c => 0.5 * (2 * p1[c]! + (p2[c]! - p0[c]!) * t + (2 * p0[c]! - 5 * p1[c]! + 4 * p2[c]! - p3[c]!) * t2
        + (3 * p1[c]! - p0[c]! - 3 * p2[c]! + p3[c]!) * t3)) as Vec3);
    }
  }
  path.push(points[last]!);
  return Manifold.union(path.slice(1).map((point, i) => Manifold.hull([sphere(radius, path[i]!, segments), sphere(radius, point, segments)])));
}

/**
 * A hydraulic ram from `a` to `b`: `barrel`, its cylinder `bore` in radius from a knuckle at `a` over `share` of the
 * way to a gland collar at its mouth, and `rod`, its polished rod on to a knuckle at `b`. The knuckles are for the pins
 * that carry it; the rod starts inside the barrel, so it mounts on it.
 */
export function ram(a: Vec3, b: Vec3, bore: number, share = 0.58): { barrel: Manifold; rod: Manifold } {
  const { Manifold } = manifold();
  const at = (t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  return {
    barrel: Manifold.union([sphere(bore * 1.3, a, 12), rod(a, at(share), bore, 12), rod(at(share - 0.07), at(share), bore * 1.22, 12)]),
    rod: Manifold.union([rod(at(share - 0.1), at(0.985), bore * 0.5, 10), sphere(bore * 1.15, b, 16)]),
  };
}

/**
 * The one big lens eye: a chrome bezel ring standing on the face it is mounted on, the domed lens in
 * it painted in the machine's disposition colour, and a glowing core at the lens's heart. `at` is the lens's base
 * centre on the face, `radius` the glass's.
 */
export function eye(name: string, bone: string, on: string, at: Vec3, radius: number, facing: "x" | "-x" | "y" | "z"): MachinePart[] {
  const axis = facing === "-x" ? "x" : facing, sign = facing === "-x" ? -1 : 1, index = { x: 0, y: 1, z: 2 }[axis];
  const along = (d: number) => at.map((value, c) => (c === index ? value + sign * d : value)) as Vec3;
  const tube = radius * 0.2;
  return [
    { name: `${name}-bezel`, bone, on, paint: "chrome", solid: band(radius + tube * 0.6, tube, along(tube * 0.3), axis, 18) },
    { name: `${name}-lens`, bone, on: `${name}-bezel`, paint: { lens: "eye", facing }, solid: dome(radius * 1.02, radius * 0.45, along(-tube * 0.4), facing, 18) },
    { name: `${name}-core`, bone, on: `${name}-lens`, paint: { glow: "eye" }, solid: dome(radius * 0.36, radius * 0.5, along(0), facing, 10) },
  ];
}

/** A box with every edge chamfered by `bevel`, centred at `at`, turned by `rotate` degrees (x, then y, then z). */
export function box(size: Vec3, bevel: number, at: Vec3, rotate: Vec3 = [0, 0, 0]): Manifold {
  const [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2];
  if (!(bevel > 0) || bevel >= Math.min(hx, hy, hz)) throw new Error(`box: bevel ${bevel} does not fit ${size.join("×")}`);
  const corners: Vec3[] = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
    corners.push([x * (hx - bevel), y * (hy - bevel), z * hz]);
    corners.push([x * (hx - bevel), y * hy, z * (hz - bevel)]);
    corners.push([x * hx, y * (hy - bevel), z * (hz - bevel)]);
  }
  return manifold().Manifold.hull(corners).rotate(rotate).translate(at);
}

/** A cylinder along `axis` with both rims chamfered by `bevel`, centred at `at`. */
export function cylinder(radius: number, length: number, bevel: number, at: Vec3, axis: "x" | "y" | "z", segments = 16): Manifold {
  const h = length / 2;
  if (!(bevel > 0) || bevel >= Math.min(radius, h)) throw new Error(`cylinder: bevel ${bevel} does not fit r ${radius} × ${length}`);
  return revolve([[0, -h], [radius - bevel, -h], [radius, -h + bevel], [radius, h - bevel], [radius - bevel, h], [0, h]], segments)
    .rotate(AXIS_ROTATION[axis]).translate(at);
}

/** A chamfered beam from `a` to `b`: the hull of two `section`-sized chamfered boxes at its ends. */
export function strut(a: Vec3, b: Vec3, section: readonly [number, number], bevel: number): Manifold {
  const { Manifold } = manifold();
  return Manifold.hull([box([section[0], section[1], section[0]], bevel, a), box([section[0], section[1], section[0]], bevel, b)]);
}

/** The convex hull of points. */
export function hull(points: readonly Vec3[]): Manifold {
  return manifold().Manifold.hull(points as Vec3[]);
}

/** A tube along `axis`, `inner`–`outer` radius and `length` long, its four rims chamfered by `bevel`. */
export function ring(inner: number, outer: number, length: number, bevel: number, at: Vec3, axis: "x" | "y" | "z", segments = 16): Manifold {
  const h = length / 2;
  if (!(bevel > 0) || bevel >= Math.min((outer - inner) / 2, h)) throw new Error(`ring: bevel ${bevel} does not fit ${inner}–${outer} × ${length}`);
  return revolve([
    [inner + bevel, -h], [outer - bevel, -h], [outer, -h + bevel], [outer, h - bevel],
    [outer - bevel, h], [inner + bevel, h], [inner, h - bevel], [inner, -h + bevel],
  ], segments).rotate(AXIS_ROTATION[axis]).translate(at);
}

const WALKER_SIDES = [["L", 1], ["R", -1]] as const;
/** Hip, knee and ankle joint centres (RIGS.WALKER's Thigh, Shin and Foot bones, before scale), per side sign. */
const HIP = (dx: number): Vec3 => [dx * 0.5, 1.0, 0];
const KNEE = (dx: number): Vec3 => [dx * 0.5, 0.5, 0.12];
const ANKLE = (dx: number): Vec3 => [dx * 0.5, 0.2, 0.04];
/** Each joint's ball, finely faceted so it turns under the link that kisses it (KISS deep) without biting into it. */
const BALL = { hip: 0.17, knee: 0.13, ankle: 0.1, segments: 24 } as const;
const KISS = 0.006;
/** The point `d` from `a` toward `b`. */
const toward = (a: Vec3, b: Vec3, d: number): Vec3 => {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  return [a[0] + ((b[0] - a[0]) * d) / length, a[1] + ((b[1] - a[1]) * d) / length, a[2] + ((b[2] - a[2]) * d) / length];
};

/**
 * The walkers' pelvis and legs: a graphite pelvis, then per side a chrome hip ball, an enamel thigh, a chrome knee
 * ball, a rubber bellows shin, a chrome ankle and a rounded graphite boot with a hazard toe cap. `thigh` paints the
 * thighs (the walkers' family colour on the legs). The thighs swing outside the pelvis, tapering into their hip balls;
 * the shin's ribs start below the knee ball (the knee folds 1.3 rad dying), and the boot's top sits low enough under
 * the ankle for the shin to lean 0.8 rad over it.
 *
 * How a leg is put together: the hip ball turns in a socket flange bolted to the pelvis's side and is held by a hub cap
 * on its outer end; the thigh's fairing has a bolted cover over the knee drive; the knee's pin shows as a capped nut on
 * its outer end; the boot stands on a rubber sole with cleats down both edges; an inspection plate is bolted across the
 * pelvis's front. Everything added turns about its own joint's axis or lies on its link's outer side, where no other
 * link passes: the socket flange stays under the cab's ring (y < 1.17) and inside the thigh's inner face.
 */
export function walkerLegs(thigh: "chalk" | "ochre"): MachinePart[] {
  const { Manifold } = manifold();
  const out: MachinePart[] = [];
  out.push({ name: "pelvis", bone: "Hips", paint: "graphite", solid: roundedBox([0.74, 0.34, 0.62], 0.12, [0, 1.05, 0]) });
  out.push({ name: "belly-plate", bone: "Hips", paint: "iron", on: "pelvis", solid: box([0.4, 0.16, 0.024], 0.006, [0, 1.05, 0.31]) });
  out.push({ name: "belly-bolts", bone: "Hips", paint: "chrome", on: "belly-plate",
    solid: studs([-1, 1].flatMap(x => [-1, 1].map((y): Site => ({ at: [x * 0.17, 1.05 + y * 0.055, 0.322], normal: [0, 0, 1] }))), 0.022, 0.008) });
  for (const [side, dx] of WALKER_SIDES) {
    const hip = HIP(dx), knee = KNEE(dx), ankle = ANKLE(dx);
    const thighTop: Vec3 = [hip[0], hip[1] - 0.06, 0], thighEnd = toward(knee, hip, BALL.knee + 0.115 - KISS);
    const shinTop = toward(knee, ankle, 0.1), shinEnd = toward(ankle, knee, BALL.ankle - KISS);
    out.push({ name: `hip-socket.${side}`, bone: "Hips", paint: "chrome", on: "pelvis", solid: ring(0.14, 0.165, 0.05, 0.006, [dx * 0.36, hip[1], 0], "x", 20) });
    out.push({ name: `hip-socket-bolts.${side}`, bone: "Hips", paint: "iron", on: `hip-socket.${side}`,
      solid: studs(ringSites(0.1525, 8, [dx * 0.385, hip[1], 0], "x", dx), 0.016, 0.006) });
    out.push({ name: `hip.${side}`, bone: `Thigh.${side}`, paint: "chrome", on: "pelvis", solid: sphere(BALL.hip, hip, BALL.segments) });
    out.push({ name: `hip-cap.${side}`, bone: `Thigh.${side}`, paint: "chrome", on: `hip.${side}`, solid: cylinder(0.085, 0.03, 0.006, [dx * 0.675, hip[1], 0], "x", 18) });
    out.push({ name: `hip-nut.${side}`, bone: `Thigh.${side}`, paint: "iron", on: `hip-cap.${side}`,
      solid: Manifold.union([studs([{ at: [dx * 0.69, hip[1], 0], normal: [dx, 0, 0] }], 0.055, 0.012), studs(ringSites(0.064, 6, [dx * 0.69, hip[1], 0], "x", dx), 0.014, 0.005)]) });
    out.push({ name: `thigh.${side}`, bone: `Thigh.${side}`, paint: thigh, on: `hip.${side}`,
      solid: Manifold.hull([sphere(0.09, thighTop, 16), sphere(0.115, thighEnd, BALL.segments)]) });
    // The cover over the knee drive: the thigh's own skin a centimetre proud on its outer side, bolted at its corners.
    const along = (t: number): Vec3 => [thighTop[0], thighTop[1] + (thighEnd[1] - thighTop[1]) * t, thighTop[2] + (thighEnd[2] - thighTop[2]) * t];
    const lean = Math.atan2(thighEnd[2] - thighTop[2], thighTop[1] - thighEnd[1]), mid = along(0.52);
    out.push({ name: `thigh-cover.${side}`, bone: `Thigh.${side}`, paint: thigh, on: `thigh.${side}`,
      solid: Manifold.hull([sphere(0.105, along(0.2), 16), sphere(0.123, along(0.85), 16)])
        .intersect(box([0.08, 0.14, 0.1], 0.012, [mid[0] + dx * 0.115, mid[1], mid[2]], [(-lean * 180) / Math.PI, 0, 0])) });
    out.push({ name: `thigh-cover-bolts.${side}`, bone: `Thigh.${side}`, paint: "iron", on: `thigh-cover.${side}`,
      solid: studs([-1, 1].flatMap(u => [-1, 1].map((w): Site => ({
        at: [mid[0] + dx * 0.114, mid[1] + u * 0.05 * Math.cos(lean) + w * 0.032 * Math.sin(lean), mid[2] - u * 0.05 * Math.sin(lean) + w * 0.032 * Math.cos(lean)],
        normal: [dx, 0, 0],
      }))), 0.02, 0.008) });
    out.push({ name: `knee.${side}`, bone: `Shin.${side}`, paint: "chrome", on: `thigh.${side}`, solid: sphere(BALL.knee, knee, BALL.segments) });
    out.push({ name: `knee-cap.${side}`, bone: `Shin.${side}`, paint: "chrome", on: `knee.${side}`, solid: cylinder(0.07, 0.03, 0.006, [dx * 0.635, knee[1], knee[2]], "x", 16) });
    out.push({ name: `knee-nut.${side}`, bone: `Shin.${side}`, paint: "iron", on: `knee-cap.${side}`,
      solid: studs([{ at: [dx * 0.65, knee[1], knee[2]], normal: [dx, 0, 0] }], 0.05, 0.011) });
    out.push({ name: `shin.${side}`, bone: `Shin.${side}`, paint: "rubber", on: `knee.${side}`,
      solid: Manifold.union([rod(knee, toward(knee, ankle, 0.12), 0.07, 8), bellows(shinTop, shinEnd, 0.085, 0.125, 3)]) });
    out.push({ name: `ankle.${side}`, bone: `Foot.${side}`, paint: "chrome", on: `shin.${side}`, solid: sphere(BALL.ankle, ankle, BALL.segments) });
    const bootZ = ankle[2] + WALKER_BOOT.ahead;
    out.push({ name: `foot.${side}`, bone: `Foot.${side}`, paint: "graphite", on: `ankle.${side}`, solid: roundedBox([...WALKER_BOOT.size], WALKER_BOOT.round, [ankle[0], WALKER_BOOT.y, bootZ]) });
    out.push({ name: `sole.${side}`, bone: `Foot.${side}`, paint: "rubber", on: `foot.${side}`, solid: Manifold.union([
      box([WALKER_BOOT.size[0] + 0.03, 0.04, WALKER_BOOT.size[2] + 0.03], 0.01, [ankle[0], 0.02, bootZ]),
      ...[-0.24, -0.12, 0, 0.12, 0.24].map(z => box([WALKER_BOOT.size[0] + 0.07, 0.04, 0.06], 0.01, [ankle[0], 0.02, bootZ + z])),
    ]) });
    out.push({ name: `toe.${side}`, bone: `Foot.${side}`, paint: "hazard", on: `foot.${side}`, solid: roundedBox([0.34, 0.09, 0.12], 0.04, [ankle[0], 0.065, ankle[2] + 0.38]) });
  }
  return out;
}
