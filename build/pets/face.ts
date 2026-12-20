// A pet's eyes, lids and smile, shared by all four: a big glossy eye (skin.ts's `eye` paint:
// an iris round a black pupil, round catch-lights) standing out of the face, and two fur lids hinged at its centre
// (pet-rig.ts `Lid.*`, `LowerLid.*`), each a cap just over the eye, swung out of the way at rest and shrunk inside the
// eye while open (pet.ts PetFigure tucks them). Either one shut covers the eye with a dark lash line across it, and the
// line's curve is the mood, as a cartoon's: the upper lid swings down from the brow with its line curving down (‿: a
// blink, sleepy, asleep), the lower one up from the cheek with its line arched (^: the happy eyes, petted, arriving).
// The smile is a thin dark stroke on the muzzle; an open mouth's tongue is a soft grooved leaf from inside it, curled
// down over the chin.
import type { Manifold } from "manifold-3d";
import { LIDS } from "../../src/shared/pet-rig";
import type { Vec3 } from "../core/types";
import { M, unit, type Sphere } from "./forms";
import type { PetPaint, PetShell } from "./skin";

/** Just outside the eye; shallow vertically, with wider horizontal coverage for oblique shut-eye views. */
const CAP = { radius: 1.05, span: 64, side: 95 } as const;
/**
 * The lash lines across a shut lid, in degrees about the eye's axis: the line's height at its middle and at its ends
 * (above the axis +), its reach to either side, and its thickness (of the eye's radius): the sleepy one curving down,
 * the happy one arched.
 */
const LASH = { sleepy: { middle: -24, ends: -6 }, happy: { middle: 8, ends: -14 }, reach: 56, thickness: 0.09 } as const;

interface EyeSpec {
  /** The eye's centre (the lids' joint) and radius, on the pet's left (the right mirrors it). */
  at: readonly [number, number, number];
  radius: number;
  /** The head's centre it looks out of: its axis runs from there through its centre. */
  from: Vec3;
  /** Its iris's colour and width (m), the lids' fur, and the lash's colour. */
  iris: string;
  irisWidth: number;
  lid: PetPaint;
  lash: string;
}

/** Points of a direction at `elevation` and `azimuth` (degrees) about axis `f` (x across to the left, y up). */
function frame(f: Vec3) {
  const side = Math.hypot(f[2], f[0]), x: Vec3 = [f[2] / side, 0, -f[0] / side];
  const y: Vec3 = [f[1] * x[2] - f[2] * x[1], f[2] * x[0] - f[0] * x[2], f[0] * x[1] - f[1] * x[0]];
  return (elevation: number, azimuth: number): Vec3 => {
    const e = (elevation * Math.PI) / 180, a = (azimuth * Math.PI) / 180, c = Math.cos(e);
    return [0, 1, 2].map(k => f[k]! * c * Math.cos(a) + x[k]! * c * Math.sin(a) + y[k]! * Math.sin(e)) as Vec3;
  };
}

/** The original closed cap topology, widened azimuthally without deepening its vertical opening. */
function cap(at: Vec3, f: Vec3, r: number): Manifold {
  const turn: Vec3 = [(Math.asin(-f[1]) * 180) / Math.PI, (Math.atan2(f[0], f[2]) * 180) / Math.PI, 0];
  const cut = r * Math.cos((CAP.span * Math.PI) / 180);
  return M().sphere(r, 40).intersect(M().cube([4 * r, 4 * r, 2 * r], true).translate([0, 0, cut + r])).warp(p => {
    const radial = Math.hypot(p[0], p[2]), angle = Math.atan2(p[0], p[2]) * CAP.side / CAP.span;
    p[0] = radial * Math.sin(angle);
    p[2] = radial * Math.cos(angle);
  }).rotate(turn).translate(at);
}

/** Turns `solid` by `degrees` of pitch about the line through `at` along x (+ swings its top forward and down). */
const pitched = (solid: Manifold, at: Vec3, degrees: number) => solid.translate([-at[0], -at[1], -at[2]]).rotate([degrees, 0, 0]).translate(at);

/** Both eyes and their lids, as shells on `Head`, `Lid.*` and `LowerLid.*`. */
export function eyes(spec: EyeSpec): PetShell[] {
  const out: PetShell[] = [];
  for (const [side, sx] of [["L", 1], ["R", -1]] as const) {
    const at: Vec3 = [sx * spec.at[0], spec.at[1], spec.at[2]], f = unit([at[0] - sx * spec.from[0], at[1] - spec.from[1], at[2] - spec.from[2]]);
    const r = spec.radius, toward = frame(f);
    out.push({ name: `eye.${side}`, paint: { kind: "eye", color: spec.iris, centre: at, axis: f, iris: spec.irisWidth }, solid: M().sphere(r, 40).translate(at), bones: ["Head"], softness: 0.03 });
    // Each lid shut over the eye with its lash line, then swung away to rest: the upper up into the brow, the lower
    // down into the cheek. A line is one hull per segment (a union of thin hulls meets in slivers that are not closed).
    for (const [name, bone, line, rest, scale] of [["lid", `Lid.${side}`, LASH.sleepy, -LIDS.upper, 1], ["lower-lid", `LowerLid.${side}`, LASH.happy, LIDS.lower, 0.995]] as const) {
      out.push({ name: `${name}.${side}`, paint: spec.lid, solid: pitched(cap(at, f, r * CAP.radius * scale), at, rest), bones: [bone], softness: 0.03 });
      const lash = Array.from({ length: 9 }, (_, i): Sphere => {
        const a = -LASH.reach + (i * 2 * LASH.reach) / 8, t = (a / LASH.reach) ** 2, d = toward(line.middle + (line.ends - line.middle) * t, a);
        return [at[0] + d[0] * r * CAP.radius * scale, at[1] + d[1] * r * CAP.radius * scale, at[2] + d[2] * r * CAP.radius * scale, r * LASH.thickness];
      });
      for (let k = 0; k + 1 < lash.length; k++)
        out.push({ name: `${name}.lash.${side}${k}`, paint: { kind: "fur", color: spec.lash }, bones: [bone], softness: 0.03,
          solid: pitched(M().hull([lash[k]!, lash[k + 1]!].map(([x, y, z, s]) => M().sphere(s, 8).translate([x, y, z]))), at, rest) });
    }
  }
  return out;
}

/** A smile drawn on a muzzle: a thin stroke down from under the nose, parting into a soft curve each way. */
interface SmileSpec {
  /** The point on the muzzle's surface at (x, y), standing a hair off it. */
  on: (x: number, y: number) => Vec3;
  /** The stroke's top under the nose and where it parts (heights), the left corner (x, y), how far each curve sags below the line from its parting to its corner, the stroke's radius, its colour. */
  top: number;
  parting: number;
  corner: readonly [number, number];
  sag: number;
  radius: number;
  colour: string;
  bone: string;
}

/** The smile's strokes: one hull per short segment (a union of thin hulls meets in slivers), the philtrum then each curve. */
export function smile(spec: SmileSpec): PetShell[] {
  const { on, top, parting, corner: [cx, cy], sag, radius } = spec;
  const curve = (sx: number) => Array.from({ length: 7 }, (_, i) => {
    const t = i / 6;
    return on(sx * cx * t, parting + (cy - parting) * t - sag * 4 * t * (1 - t));
  });
  const strokes = [[on(0, top), on(0, parting)], curve(1), curve(-1)];
  return strokes.flatMap((points, s) => points.slice(1).map((b, k): PetShell => ({
    name: `smile.${s}.${k}`, paint: { kind: "fur", color: spec.colour },
    solid: M().hull([points[k]!, b].map(p => M().sphere(radius, 8).translate(p))), bones: [spec.bone], softness: 0.03,
  })));
}

/**
 * A tongue out of an open mouth, on the jaw: its root inside the mouth (midline y, z) leaving `leaves` degrees below
 * straight ahead, `length` m along its middle, curling down `curl` degrees over it, so it lies on the chin and hangs
 * over its front; half as wide as `width` at its root and at its tip, `thickness` thick, its top creased down its
 * middle `groove` of that.
 */
export interface TongueSpec {
  root: readonly [number, number];
  leaves: number;
  length: number;
  curl: number;
  width: readonly [number, number];
  thickness: number;
  groove: number;
}

/** The tongue (TongueSpec): a flattened ellipsoid bent along a circular arc, its plan widening to a round tip. */
export function tongue({ root: [y0, z0], leaves, length, curl, width: [root, tip], thickness, groove }: TongueSpec): Manifold {
  const start = (leaves * Math.PI) / 180, k = (curl * Math.PI) / 180 / length;
  return M().sphere(1, 48).warp(v => {
    // u: 0 at the root's end, 1 at the tip's; the midline's angle below ahead there and its point.
    const u = (v[2] + 1) / 2, s = u * length, phi = start + k * s;
    const y = k ? y0 + (Math.cos(phi) - Math.cos(start)) / k : y0 - s * Math.sin(start);
    const z = k ? z0 + (Math.sin(phi) - Math.sin(start)) / k : z0 + s * Math.cos(start);
    const half = (root + (tip - root) * Math.sin((Math.min(u, 0.8) / 0.8) * (Math.PI / 2))) / 2;
    const up = (v[1] > 0 ? v[1] * (1 - groove * Math.exp(-((v[0] / 0.35) ** 2))) : v[1]) * (thickness / 2);
    v[0] *= half;
    v[1] = y + up * Math.cos(phi);
    v[2] = z + up * Math.sin(phi);
  });
}
