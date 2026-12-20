// The kit Faraday's orbital exterior is built from (build/space/exterior.ts): its finishes, the assembly that keeps every
// closed solid for the coplanar gate, and the shapes the wheel, the docking deck and the spine share. Lengths in metres,
// station axes (+y the wheel's axis, −z north, +x east).
import type { Manifold } from "manifold-3d";
import type { Body } from "../core/coplanar";
import type { Paint, Part } from "../core/mesh";
import type { Vec2, Vec3 } from "../core/types";
import type { StationBox, StationEllipsoid, StationRing } from "../../src/shared/station-shape";
import { coplanarOverlaps } from "../core/coplanar";
import { manifold, toMesh } from "../core/manifold";
import { revolve } from "../core/shapes";
import { flat, glow, lampFace } from "../core/paint";
import { block as chamfered } from "../core/primitives";
import { plate, plated, type PlateMap, type PlatePeriods } from "./plating";

/** Every finish on the exterior: enamel over the plates, bare structure, emissive lamps and panes. */
export const PAINT = {
  hull: plated("armour", 0.68),
  hullShade: plated("armour", 0.56),
  hullLight: plated("chalk", 0.74),
  band: plated("terracotta", 0.64),
  structure: plated("graphite", 0.45),
  tank: plated("chalk", 0.75),
  radiator: plated("chalk", 0.84),
  deck: plated("deck", 0.62),
  brass: { ...flat("ochre", 0.48), recipe: "polished" },
  rail: { ...flat("graphite", 0.36), recipe: "enamel" },
  rubber: { ...flat("graphite", 0.18), recipe: "rough" },
  solar: { ...flat("slate", 0.18), recipe: "dark-glass" },
  cellLine: flat("slate", 0.58),
  glass: { ...flat("slate", 0.22), recipe: "dark-glass" },
  mullion: flat("chalk", 0.8),
  leaf: { ...flat("sage", 0.5), recipe: "leaf" },
  leafDark: { ...flat("olive", 0.34), recipe: "leaf" },
  podOchre: plated("ochre", 0.62),
  podRust: plated("terracotta", 0.5),
  podCream: plated("chalk", 0.66),
  podTeal: plated("slate", 0.42),
  stripe: { ...flat("ochre", 0.7), recipe: "enamel" },
  // Lit faces are catalogue glows and lamps (src/shared/fixtures.ts): a room's light is a low level, short of white.
  window: glow("windowWarm"),
  windowCool: glow("windowCool"),
  windowDim: glow("windowDim"),
  bay: glow("bay"),
  bayMid: glow("bayMid"),
  baySheen: glow("baySheen"),
  bayDim: glow("bayDim"),
  growLight: glow("growLamp"),
  /** The deck's bollard lamps, and the collars' landing rings: lamps that light the hull (build/bake/exterior-scene.ts). */
  light: lampFace("DOCK_BOLLARD_LAMP"),
  collarLight: lampFace("COLLAR_RING_LIGHT"),
  // Running lamps use the ships' warm navigation colour, distinct from the practicals fitted by the exterior bake.
  signal: glow("runningWarm"),
  work: lampFace("SCAFFOLD_LAMP"),
  green: glow("signalGreen"),
  heat: glow("radiatorHeat"),
  beacon: glow("beaconLens"),
} as const satisfies Readonly<Record<string, Paint>>;
export type Finish = keyof typeof PAINT;

/** Actual individual closed solids for the coplanar gate, each with its plating, before material merging. */
export class Assembly {
  readonly bodies: Body[] = [];
  readonly parts: Part[] = [];
  /** Consumes `solid` into JS meshes; plated paints take their UVs from `map`. No native handle is retained. */
  add(name: string, solid: Manifold, paint: Paint, map?: PlateMap, periods?: PlatePeriods): void {
    try {
      if (solid.isEmpty()) return;
      if (paint.recipe === "station-plate" && !map) throw new Error(`${name}: a plated paint needs a plate map`);
      // Disconnected pieces must not allocate a station-sized voxel bound in the coplanar check.
      const components = solid.decompose();
      try {
        for (const [index, component] of components.entries()) {
          const raw = toMesh(component), mesh = map && paint.recipe === "station-plate" ? plate(raw, map, periods) : raw, componentName = `${name}-${index}`;
          this.bodies.push({ name: componentName, mesh, closed: true });
          this.parts.push({ name: componentName, mesh, paint, occludes: paint.family !== "emissive" });
        }
      } finally {
        for (const component of components) component.delete();
      }
    } finally {
      solid.delete();
    }
  }
  check(): void {
    const fights = coplanarOverlaps(this.bodies);
    if (fights.length)
      throw new Error(`generateExterior: faces in one plane (z-fighting):\n${fights.map(({ a, b, area, at, normal }) =>
        `  ${a} | ${b}: ${(area * 1e4).toFixed(1)} cm² at ${at.map(c => c.toFixed(3)).join(", ")} facing ${normal.map(c => c.toFixed(2)).join(", ")}`).join("\n")}`);
  }
}
/** A box from `min` to `max`, its edges chamfered by `bevel` (sharp at 0: a cutter, an inlay). */
export function block(min: Vec3, max: Vec3, bevel: number): Manifold {
  if (bevel > 0) return chamfered(min, max, bevel);
  return manifold().Manifold.cube([max[0] - min[0], max[1] - min[1], max[2] - min[2]], true).translate((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
}

export const DEG = Math.PI / 180;
const radiansToDegrees = 180 / Math.PI;

export function authoredBox(shape: Pick<StationBox, "center" | "half" | "yaw" | "tilt" | "bevel">): Manifold {
  const [x, y, z] = shape.half;
  return block([-x, -y, -z], [x, y, z], shape.bevel).rotate(shape.tilt * radiansToDegrees, 0, 0).rotate(0, shape.yaw * radiansToDegrees, 0).translate(shape.center);
}
export function ellipsoid(shape: Pick<StationEllipsoid, "center" | "half">, segments = 64): Manifold {
  return manifold().Manifold.sphere(1, segments).scale(shape.half).translate(shape.center);
}
export function torus(shape: Pick<StationRing, "center" | "radius" | "tube" | "segments">, around = 48): Manifold {
  const profile: Vec2[] = Array.from({ length: around }, (_, k) => {
    const a = k * 2 * Math.PI / around;
    return [shape.radius + shape.tube * Math.cos(a), shape.tube * Math.sin(a)];
  });
  return revolve(profile, shape.segments).translate(shape.center);
}
/** `revolve` of a profile whichever way it winds (a clockwise one would revolve to nothing). */
export function revolveAny(profile: Vec2[], segments: number): Manifold {
  let area = 0;
  for (let k = 0; k < profile.length; k++) {
    const [x0, y0] = profile[k]!, [x1, y1] = profile[(k + 1) % profile.length]!;
    area += x0 * y1 - x1 * y0;
  }
  return revolve(area < 0 ? [...profile].reverse() : profile, segments);
}
/** A vertical cylinder of `radius` from `y0` to `y1` at (x, z), `sides` round. */
export function drum(x: number, z: number, radius: number, y0: number, y1: number, sides = 32): Manifold {
  return manifold().Manifold.cylinder(y1 - y0, radius, radius, sides).rotate(-90, 0, 0).translate(x, y0, z);
}
/** A bar of `thickness` square from `a` to `b`. */
export function bar(a: Vec3, b: Vec3, thickness: number): Manifold {
  const { Manifold } = manifold(), d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], length = Math.hypot(...d);
  const yaw = Math.atan2(-d[2], d[0]) * radiansToDegrees, pitch = Math.asin(d[1] / length) * radiansToDegrees;
  return Manifold.cube([length, thickness, thickness], true).rotate(0, 0, pitch).rotate(0, yaw, 0)
    .translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}
/** A point on a ring's tube: `a` round the ring (0 east, toward +z), `phi` round its section (0 outboard, 90° up). */
export function onTube(shape: Pick<StationRing, "center" | "radius" | "tube">, a: number, phi: number, out = 0): Vec3 {
  const r = shape.radius + (shape.tube + out) * Math.cos(phi);
  return [shape.center[0] + r * Math.cos(a), shape.center[1] + (shape.tube + out) * Math.sin(phi), shape.center[2] + r * Math.sin(a)];
}
/** A box `size` (normal, along the ring, across the section) laid on a ring's tube at (a, phi), its base `out` off the skin. */
export function tubeTile(shape: Pick<StationRing, "center" | "radius" | "tube">, a: number, phi: number, size: Vec3, out: number, bevel = 0): Manifold {
  const { Manifold } = manifold();
  const box = bevel > 0 ? block([-size[0] / 2, -size[2] / 2, -size[1] / 2], [size[0] / 2, size[2] / 2, size[1] / 2], bevel) : Manifold.cube([size[0], size[2], size[1]], true);
  return box.translate(shape.tube + out + size[0] / 2, 0, 0).rotate(0, 0, phi * radiansToDegrees)
    .translate(shape.radius, 0, 0).rotate(0, -a * radiansToDegrees, 0).translate(shape.center);
}
/** The wedge between two angles round +y (radians, 0 east toward +z), `reach` out, `half` tall either side of y = 0. */
export function wedge(from: number, to: number, reach: number, half: number): Manifold {
  const { CrossSection } = manifold();
  const steps = Math.max(2, Math.ceil((to - from) / (2 * DEG)));
  const points: Vec2[] = [[0, 0]];
  for (let k = 0; k <= steps; k++) { const a = from + (to - from) * k / steps; points.push([reach * Math.cos(a), -reach * Math.sin(a)]); }
  return new CrossSection([points.reverse()]).extrude(2 * half).translate(0, 0, -half).rotate(-90, 0, 0);
}
/** The annular shell of a ring's tube between section angles (degrees) and radii off its centre, all the way round. */
export function tubeShell(shape: Pick<StationRing, "radius" | "tube" | "segments">, fromDeg: number, toDeg: number, inner: number, outer: number, steps = 12): Manifold {
  const profile: Vec2[] = [];
  for (let k = 0; k <= steps; k++) { const phi = (fromDeg + (toDeg - fromDeg) * k / steps) * DEG; profile.push([shape.radius + outer * Math.cos(phi), outer * Math.sin(phi)]); }
  for (let k = steps; k >= 0; k--) { const phi = (fromDeg + (toDeg - fromDeg) * k / steps) * DEG; profile.push([shape.radius + inner * Math.cos(phi), inner * Math.sin(phi)]); }
  return revolveAny(profile, shape.segments);
}
/** A rib across a ring's tube at `a`: the section's sector between angles (degrees) and radii, `width` along the ring. */
export function tubeRib(shape: Pick<StationRing, "center" | "radius">, a: number, fromDeg: number, toDeg: number, inner: number, outer: number, width: number, steps = 12): Manifold {
  const { CrossSection } = manifold(), points: Vec2[] = [];
  for (let k = 0; k <= steps; k++) { const phi = (fromDeg + (toDeg - fromDeg) * k / steps) * DEG; points.push([outer * Math.cos(phi), outer * Math.sin(phi)]); }
  for (let k = steps; k >= 0; k--) { const phi = (fromDeg + (toDeg - fromDeg) * k / steps) * DEG; points.push([inner * Math.cos(phi), inner * Math.sin(phi)]); }
  return new CrossSection([points]).extrude(width).translate(0, 0, -width / 2)
    .translate(shape.radius, 0, 0).rotate(0, -a * radiansToDegrees, 0).translate(shape.center[0], shape.center[1], shape.center[2]);
}
/** `tubeShell` only between ring angles `a0` and `a1` (radians), revolved over that arc alone rather than cut from a whole ring. */
export function tubeArcShell(shape: Pick<StationRing, "radius">, fromDeg: number, toDeg: number, inner: number, outer: number, a0: number, a1: number, steps = 12): Manifold {
  const { CrossSection } = manifold(), points: Vec2[] = [];
  for (let k = 0; k <= steps; k++) { const phi = (fromDeg + (toDeg - fromDeg) * k / steps) * DEG; points.push([shape.radius + outer * Math.cos(phi), outer * Math.sin(phi)]); }
  for (let k = steps; k >= 0; k--) { const phi = (fromDeg + (toDeg - fromDeg) * k / steps) * DEG; points.push([shape.radius + inner * Math.cos(phi), inner * Math.sin(phi)]); }
  const span = (a1 - a0) * radiansToDegrees;
  // A partial revolve sweeps from +x toward −z: from −span to 0 in ring angle, then turned to end at a1.
  return new CrossSection([points]).revolve(Math.max(4, Math.ceil(span * 512 / 360)), span).rotate([-90, 0, 0]).rotate(0, -a1 * radiansToDegrees, 0);
}
