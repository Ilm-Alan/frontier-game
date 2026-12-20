// The area registry: one entry per shape kind carrying its hit test, its reach and its words. An ability's area (the
// enemies a Self or Ground ability reaches) and an enemy attack's ground (the captains it catches) are the same shapes,
// laid by the same functions and drawn by the same telegraph (client/view/telegraphs.ts). A new shape is one entry here
// plus its member of `TelegraphShape` (content/types.ts) and its schema (content/validate-combat.ts).
import type { AbilityTarget, TelegraphShape } from "../content/types";
import { distanceText } from "../format";
import type { Vec3 } from "../protocol/envelope";

/** A shape laid on the ground: at `origin` facing `yaw` (radians about +y, 0 along +z). */
export type LaidShape = TelegraphShape & { origin: Vec3; yaw: number };
type Laid<K extends TelegraphShape["kind"]> = Extract<LaidShape, { kind: K }>;
type Authored<K extends TelegraphShape["kind"]> = Extract<TelegraphShape, { kind: K }>;

/** Where a shape is laid for an ability: `SELF` from the caster, `GROUND` at the point the press chose. */
export type AreaFrom = Extract<AbilityTarget, "SELF" | "GROUND">;

export interface AreaEntry<K extends TelegraphShape["kind"]> {
  /** Whether a point stands inside the shape (its edge counts). */
  inside(shape: Laid<K>, point: Readonly<Vec3>): boolean;
  /** The farthest any of its ground lies from its origin (m). */
  reach(shape: Authored<K>): number;
  /** The ability targets that may carry it: from the caster (SELF) or laid where the press chose (GROUND). */
  from: readonly AreaFrom[];
  /** What a tooltip says it reaches, from where: "every enemy within 5m of you". */
  words(shape: Authored<K>, from: AreaFrom): string;
}

/** A point's distance along the shape's facing, and across it, from its origin. */
function frame(shape: { origin: Vec3; yaw: number }, point: Readonly<Vec3>): { dx: number; dz: number; along: number; across: number } {
  const dx = point[0] - shape.origin[0], dz = point[2] - shape.origin[2];
  return { dx, dz, along: Math.sin(shape.yaw) * dx + Math.cos(shape.yaw) * dz, across: Math.abs(Math.cos(shape.yaw) * dx - Math.sin(shape.yaw) * dz) };
}

export const AREAS: { readonly [K in TelegraphShape["kind"]]: AreaEntry<K> } = {
  // A bar from the origin whose far end is rounded by half its width.
  LINE: {
    inside(shape, point) {
      const { along, across } = frame(shape, point), radius = shape.width / 2, tip = shape.length - radius;
      return along >= 0 && across <= radius && (along <= tip || Math.hypot(along - tip, across) <= radius);
    },
    reach: ({ length }) => length,
    from: ["SELF", "GROUND"],
    words: ({ length, width }, from) => from === "SELF"
      ? `every enemy in a line ${distanceText(width)} wide and ${distanceText(length)} long in front of you`
      : `every enemy in a line ${distanceText(width)} wide and ${distanceText(length)} long, laid from the chosen ground away from you`,
  },
  // A sector about the facing; a half-turn or more takes in the ground behind the origin too.
  CONE: {
    inside(shape, point) {
      const { dx, dz, along } = frame(shape, point), span = Math.hypot(dx, dz);
      return span <= shape.radius && along >= span * Math.cos(shape.arcDegrees * Math.PI / 360) - 1e-6;
    },
    reach: ({ radius }) => radius,
    from: ["SELF"],
    words: ({ radius, arcDegrees }) => `every enemy in a ${arcDegrees}° cone of ${distanceText(radius)} in front of you`,
  },
  CIRCLE: {
    inside: (shape, point) => Math.hypot(point[0] - shape.origin[0], point[2] - shape.origin[2]) <= shape.radius,
    reach: ({ radius }) => radius,
    from: ["SELF", "GROUND"],
    words: ({ radius }, from) => `every enemy within ${distanceText(radius)} of ${from === "SELF" ? "you" : "the chosen ground"}`,
  },
};

/** Whether `point` stands inside `shape`: its edge counts, and height is ignored. */
export function inArea(shape: LaidShape, point: Readonly<Vec3>): boolean {
  return (AREAS[shape.kind].inside as (shape: LaidShape, point: Readonly<Vec3>) => boolean)(shape, point);
}
/** The farthest any ground of `shape` lies from its origin (m). */
export function areaReach(shape: TelegraphShape): number {
  return (AREAS[shape.kind].reach as (shape: TelegraphShape) => number)(shape);
}
/** What a tooltip says a shape reaches. */
export function areaWords(shape: TelegraphShape, from: AreaFrom): string {
  return (AREAS[shape.kind].words as (shape: TelegraphShape, from: AreaFrom) => string)(shape, from);
}

/** `point` brought to within `range` metres of `from` along the line between them, on the floor plane (height is `from`'s). */
export function clampToRange(from: Vec3, point: Vec3, range: number): Vec3 {
  const dx = point[0] - from[0], dz = point[2] - from[2], span = Math.hypot(dx, dz);
  if (span <= range) return [point[0], from[1], point[2]];
  return [from[0] + dx / span * range, from[1], from[2] + dz / span * range];
}
/** A shape laid on its caster: centred on them, facing where they face. */
export function laidFrom(shape: TelegraphShape, position: Vec3, yaw: number): LaidShape {
  return { ...shape, origin: [position[0], position[1], position[2]], yaw };
}
/**
 * A shape laid on the ground at `point`, which is brought to within `range` metres of `from` (the press never reaches
 * farther): centred there, facing away from `from` (a line runs on from the point; a circle has no facing). Standing on
 * `from` it faces `fallback`.
 */
export function laidAt(shape: TelegraphShape, from: Vec3, point: Vec3, range: number, fallback: number): LaidShape {
  const at = clampToRange(from, point, range), dx = at[0] - from[0], dz = at[2] - from[2];
  return { ...shape, origin: at, yaw: Math.hypot(dx, dz) > 1e-6 ? Math.atan2(dx, dz) : fallback };
}
