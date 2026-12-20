// What a click or the pointer lands on, on foot: an upright capsule fitted to the body's
// width and height round every person, machine and training target, picked wherever the body shows from the eye
// (`bodySeen`, the test its nameplate and bubble share), through a doorway from the next room included. Work things
// use their drawn boxes and pads their horizontal discs; all candidates rank by distance along the ray. Pure.
import { isPlainFind, type PlainFind, type Zone } from "../../shared/content";
import type { Box } from "../../shared/ground";
import type { Entity, Vec3 } from "../../shared/protocol";
import { lineOfSight, type Sight } from "../../shared/rules";
import { interactableFocus, ZONE_LAYOUTS, zoneGeometry } from "../../shared/world";
import { PAD_RADIUS } from "../../shared/layout-kit";

/** An upright click volume's outer bounds: feet at `base`, full `height`, horizontal `radius`. */
export interface Capsule { base: Vec3; height: number; radius: number }
/** A training target's struck bag over its stand, when its room prop is not found: metres. */
const TRAINING_BODY = { width: 0.8, height: 1.75 } as const;
/** Minimum pointer coverage for tiny controls, CSS pixels. */
const WORK_PIXELS = 6;
/** A chest's focus: this far over where it stands, metres. */
const CHEST_FOCUS = 0.35;
/** A plain find's physical focus, halfway up its body: a sack's canvas, a stake's shaft. */
const PLAIN_FOCUS: Readonly<Record<PlainFind, number>> = { sack: 0.2, "survey-stake": 0.42 };

/** A body's positive width and height, with round caps compressed vertically for bodies wider than they are tall. */
export function bodyCapsule(base: Readonly<Vec3>, width: number, height: number): Capsule {
  return { base: [base[0], base[1], base[2]], height, radius: width / 2 };
}

/**
 * Where the ray from `eye` along unit `ray` passes within `capsule`: the distance along the ray of its closest approach
 * to the axis, and that nearest axis point written into `axis`; null when it misses or the capsule is behind the eye.
 */
export function capsuleHit(eye: Readonly<Vec3>, ray: Readonly<Vec3>, capsule: Capsule, axis: Vec3): number | null {
  // Fit the caps inside the outer height. Wide, short bodies become ellipsoids; scale y to intersect a round capsule.
  const cap = Math.min(capsule.radius, capsule.height / 2), stretch = capsule.radius / cap;
  const height = (capsule.height - 2 * cap) * stretch;
  const wx = eye[0] - capsule.base[0], wy = (eye[1] - capsule.base[1] - cap) * stretch, wz = eye[2] - capsule.base[2];
  const b = ray[1] * stretch, a = ray[0] * ray[0] + b * b + ray[2] * ray[2];
  const d = ray[0] * wx + b * wy + ray[2] * wz, e = wy, denom = a - b * b;
  let s = denom > 1e-9 ? (a * e - b * d) / denom : e;
  s = Math.max(0, Math.min(height, s));
  let t = Math.max(0, (s * b - d) / a);
  s = Math.max(0, Math.min(height, e + t * b));
  t = Math.max(0, (s * b - d) / a);
  const px = wx + ray[0] * t, py = wy + b * t - s, pz = wz + ray[2] * t;
  if (px * px + py * py + pz * pz > capsule.radius * capsule.radius) return null;
  axis[0] = capsule.base[0];
  axis[1] = capsule.base[1] + cap + s / stretch;
  axis[2] = capsule.base[2];
  return t;
}

/**
 * The walls as seen from the camera's eye. The camera keeps clear of drawn surfaces, not of these coarser proxies, so
 * its eye may sit inside one, in the gap before the drawn wall; that box hides nothing from it. Reused: `aim` it
 * before each use; like a BoxIndex, a query's result is valid until the next.
 */
export class EyeSight implements Sight {
  private walls!: Sight;
  private readonly at: Vec3 = [0, 0, 0];
  private readonly holding: Box[] = [];
  private readonly kept: Box[] = [];

  aim(walls: Sight, eye: Readonly<Vec3>): this {
    const at = this.at;
    at[0] = eye[0]; at[1] = eye[1]; at[2] = eye[2];
    this.walls = walls;
    this.holding.length = 0;
    for (const box of walls.along(at, at)) {
      if (Math.abs(at[0] - box.center[0]) < box.size[0] / 2 && Math.abs(at[1] - box.center[1]) < box.size[1] / 2
        && Math.abs(at[2] - box.center[2]) < box.size[2] / 2) this.holding.push(box);
    }
    return this;
  }

  along(from: Vec3, to: Vec3): readonly Box[] {
    const boxes = this.walls.along(from, to);
    if (!this.holding.length) return boxes;
    this.kept.length = 0;
    for (const box of boxes) if (!this.holding.includes(box)) this.kept.push(box);
    return this.kept;
  }
}

/**
 * Where up a body its chest and knees are, as shares of its height (the crown is its top). Its two sides are looked for
 * at the chest, out at its edge: an arm or a shoulder past a wall's edge is the body showing.
 */
const BODY_SIGHT = { chest: 0.7, knees: 0.25 } as const;
const sightPoint: Vec3 = [0, 0, 0];

/**
 * Whether a body shows from `eye` past the walls in `occluders`: its chest, either edge of it, its crown or its knees.
 * One test owns an actor's nameplate, its bubble and the pointer, so whoever shows is named and can be clicked, and a
 * body mostly behind a wall's edge keeps both.
 */
export function bodySeen(eye: Readonly<Vec3>, capsule: Capsule, occluders: Sight): boolean {
  const { base, height, radius } = capsule, to = sightPoint;
  to[0] = base[0]; to[1] = base[1] + height * BODY_SIGHT.chest; to[2] = base[2];
  if (lineOfSight(eye, to, occluders)) return true;
  // The sides stand level across the eye's line to the body; an eye straight overhead has none.
  const dx = base[0] - eye[0], dz = base[2] - eye[2], away = Math.hypot(dx, dz);
  if (away > 1e-6) {
    const out = radius / away;
    for (const side of [out, -out]) {
      to[0] = base[0] - dz * side; to[2] = base[2] + dx * side;
      if (lineOfSight(eye, to, occluders)) return true;
    }
    to[0] = base[0]; to[2] = base[2];
  }
  to[1] = base[1] + height;
  if (lineOfSight(eye, to, occluders)) return true;
  to[1] = base[1] + height * BODY_SIGHT.knees;
  return lineOfSight(eye, to, occluders);
}

/** A training target's click volume, sized by the room prop that draws it, in zone `zoneId`. */
export function trainingCapsule(entity: Entity, zone: Zone | undefined): Capsule {
  const prop = zone?.training?.find(({ id }) => id === entity.trainingId)?.prop;
  const slot = prop ? ZONE_LAYOUTS[zone!.id]?.flatMap(({ props }) => props).find(({ id }) => id === prop) : undefined;
  const width = slot ? Math.max(slot.footprint[0], slot.footprint[2]) : TRAINING_BODY.width;
  return bodyCapsule(entity.motion.position, width, slot ? slot.footprint[1] : TRAINING_BODY.height);
}

/**
 * The nearest training target whose click volume the ray from `eye` along `ray` passes through and shows past
 * `occluders`, with how far along the ray; null when none.
 */
export function pickTraining(entities: Iterable<Entity>, zone: Zone | undefined, eye: Readonly<Vec3>, ray: Readonly<Vec3>,
  occluders: Sight): { id: string; distance: number } | null {
  let best: { id: string; distance: number } | null = null;
  const axis: Vec3 = [0, 0, 0];
  for (const entity of entities) {
    if (entity.kind !== "TRAINING") continue;
    const capsule = trainingCapsule(entity, zone);
    const distance = capsuleHit(eye, ray, capsule, axis);
    if (distance === null || (best && distance >= best.distance)) continue;
    if (bodySeen(eye, capsule, occluders)) best = { id: entity.id, distance };
  }
  return best;
}

/**
 * The physical focus the pointer finds a work thing by (an interactable's derived surface point or a chest's middle),
 * written into `out`; false for anything picked by its body (people, machines, training targets) or not found.
 */
export function workFocus(entity: Entity, zone: Zone | undefined, out: Vec3): boolean {
  if (entity.kind === "OBJECT") {
    if (!zone) return false;
    const object = zone.interactables.find(({ id }) => id === entity.objectId);
    if (!object) return false;
    const focus = interactableFocus(zone.id, object);
    out[0] = focus[0];
    out[1] = focus[1];
    out[2] = focus[2];
    return true;
  }
  if (entity.kind !== "CHEST") return false;
  out[0] = entity.motion.position[0];
  const find = zone?.chests.find(({ id }) => id === entity.chestId) ?? zone?.containers.find(({ id }) => id === entity.chestId);
  out[1] = entity.motion.position[1] + (find && isPlainFind(find.model) ? PLAIN_FOCUS[find.model] : CHEST_FOCUS);
  out[2] = entity.motion.position[2];
  return true;
}

/** Ray entry into a rigidly placed model box; the matrix is the same one used to draw it. */
export function drawnBoxHit(eye: Readonly<Vec3>, ray: Readonly<Vec3>, min: ArrayLike<number>, max: ArrayLike<number>,
  world: ArrayLike<number>): number | null {
  let near = 0, far = Infinity;
  const x = eye[0] - world[12]!, y = eye[1] - world[13]!, z = eye[2] - world[14]!;
  for (let k = 0; k < 3; k++) {
    const j = k * 4;
    const origin = x * world[j]! + y * world[j + 1]! + z * world[j + 2]!;
    const direction = ray[0] * world[j]! + ray[1] * world[j + 1]! + ray[2] * world[j + 2]!;
    if (Math.abs(direction) < 1e-9) {
      if (origin < min[k]! || origin > max[k]!) return null;
      continue;
    }
    const a = (min[k]! - origin) / direction, b = (max[k]! - origin) / direction;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (near > far) return null;
  }
  return far > 0 ? near : null;
}

/** Nearest visible drawn work surface. Chests supply their live mesh boxes, including opening lids. */
export function pickWork(entities: Iterable<Entity>, zone: Zone | undefined, eye: Readonly<Vec3>, ray: Readonly<Vec3>,
  occluders: Sight, x: number, y: number, project: (at: Vec3, screen: { x: number; y: number }) => boolean,
  chestHit: (id: string, eye: Readonly<Vec3>, ray: Readonly<Vec3>) => number | null = () => null): { id: string; distance: number } | null {
  let best: { id: string; distance: number } | null = null;
  const focus: Vec3 = [0, 0, 0], hit: Vec3 = [0, 0, 0], screen = { x: 0, y: 0 };
  const world = new Float64Array(16), min: Vec3 = [0, 0, 0], max: Vec3 = [0, 0, 0];
  world[5] = world[15] = 1;
  const accept = (id: string, distance: number | null, through?: string) => {
    if (distance === null || distance <= 0 || distance >= (best?.distance ?? Infinity)) return;
    for (let k = 0; k < 3; k++) hit[k] = eye[k]! + ray[k]! * distance;
    if (lineOfSight(eye, hit, occluders, through)) best = { id, distance };
  };
  for (const entity of entities) {
    if (!workFocus(entity, zone, focus)) continue;
    if (entity.kind === "CHEST") {
      accept(entity.id, chestHit(entity.id, eye, ray));
      continue;
    }
    const object = zone!.interactables.find(({ id }) => id === entity.objectId)!;
    let prop: string | undefined, distance: number | null = null;
    // Measured solids retain raised screens and other parts outside a prop's nominal footprint.
    for (const box of zoneGeometry(zone!.id).boxes) {
      if (box.kind === "FLOOR" || box.kind === "CEILING"
        || Math.abs(object.position[0] - box.center[0]) > box.size[0] / 2
        || Math.abs(object.position[1] + object.height - box.center[1]) > box.size[1] / 2
        || Math.abs(object.position[2] - box.center[2]) > box.size[2] / 2) continue;
      world[0] = world[10] = 1; world[2] = world[8] = 0;
      for (let k = 0; k < 3; k++) { world[12 + k] = box.center[k]!; min[k] = -box.size[k]! / 2; max[k] = box.size[k]! / 2; }
      const found = drawnBoxHit(eye, ray, min, max, world);
      if (found !== null && (distance === null || found < distance)) { distance = found; prop = box.id; }
    }
    for (const room of ZONE_LAYOUTS[zone!.id] ?? []) for (const slot of room.props) {
      const c = Math.cos(slot.yaw), s = Math.sin(slot.yaw);
      const dx = object.position[0] - slot.at[0], dz = object.position[2] - slot.at[2];
      if (Math.abs(dx * c - dz * s) > slot.footprint[0] / 2 + 0.05
        || Math.abs(dx * s + dz * c) > slot.footprint[2] / 2 + 0.05
        || object.position[1] + object.height < slot.at[1]
        || object.position[1] + object.height > slot.at[1] + slot.footprint[1] + 0.05) continue;
      world[0] = world[10] = c; world[2] = -s; world[8] = s;
      world[12] = slot.at[0]; world[13] = slot.at[1]; world[14] = slot.at[2];
      min[0] = -slot.footprint[0] / 2; min[1] = 0; min[2] = -slot.footprint[2] / 2;
      max[0] = -min[0]; max[1] = slot.footprint[1]; max[2] = -min[2];
      const found = drawnBoxHit(eye, ray, min, max, world);
      if (found !== null && (distance === null || found < distance)) { distance = found; prop = slot.id; }
    }
    // A small screen-space minimum for tiny or unbacked controls, never a world-space focus ball.
    if (distance === null && project(focus, screen) && Math.hypot(screen.x - x, screen.y - y) < WORK_PIXELS)
      distance = (focus[0] - eye[0]) * ray[0] + (focus[1] - eye[1]) * ray[1] + (focus[2] - eye[2]) * ray[2];
    accept(entity.id, distance, prop);
  }
  if (zone && Math.abs(ray[1]) > 1e-9) for (const pad of zone.pads) {
    const distance = (pad.position[1] - eye[1]) / ray[1];
    const dx = eye[0] + ray[0] * distance - pad.position[0], dz = eye[2] + ray[2] * distance - pad.position[2];
    if (dx * dx + dz * dz <= PAD_RADIUS * PAD_RADIUS) accept(`pad-${pad.id}`, distance);
  }
  return best;
}
