// Station life at the helm (shared/station-motion.ts): the stations' and landmarks' moving
// parts placed from the `space-motion` pack and posed on the server clock, and their lamps drawn as light points.
// A part reads its structure's baked sun field where it stands and casts nothing (engine/space.ts `place`), so the
// structure's bake stays right; nothing here collides.
import type { SceneRenderer } from "../../engine/scene";
import type { SpaceInstance } from "../../engine/space";
import type { MeshHandle } from "../../engine/world";
import { add, cross, distance, multiply, normalize, rightOf, rotate, scale, sub, upOf, type Quat, type Vec3 } from "../../shared/flight";
import { STANDING_STRUCTURES, type StandingStructure } from "../../shared/standing-structures";
import { glowLight } from "../../shared/look";
import { MOTION_LAMPS, MOTION_SPRAYS, MOVING_PARTS, motionRoot, type MotionSpray, type MovingPart, type PartPose } from "../../shared/station-motion";

/** Parts farther than this from the eye hold their last pose. */
const POSE_REACH = 7000;
/**
 * A lamp is drawn at least `angular` radians across (about two pixels at 1080p) and out to `reach` of its size's
 * metres (`farthest` at most), fading over the last fifth, so small lamps never speckle a far station.
 */
const LAMPS = { angular: 0.0018, reach: 1600, farthest: 30_000 } as const;
/** Sprays (molten streams, heat, sparks) are drawn only this near: their points are under a pixel further out. */
const SPRAY_REACH = 1800;
/** A steady 0–1 for spray point `k` and its `n`th round: the same everywhere. */
const jitter = (k: number, n: number) => { const s = Math.sin(k * 12.9898 + n * 78.233) * 43758.5453; return s - Math.floor(s); };

interface PlacedPart { part: MovingPart; structure: StandingStructure; items: SpaceInstance[]; pose: PartPose | null; level: number }

export interface StationMotion {
  /** Poses the near parts for server time `seconds` and draws the lamps for an eye at `eye` turned by `view`. */
  update(eye: Readonly<Vec3>, view: Readonly<Quat>, seconds: number): void;
  visible(on: boolean): void;
  /** Matched profiling toggle: every moving part and lamp, or none; omit to inspect. */
  enabled(on?: boolean): boolean;
  /** Shows or hides one structure's parts and lamps with its scenery. */
  structure(id: string, on: boolean): void;
  dispose(): void;
}

/** Where a point at `p` in a part's rest axes stands in its structure's axes, posed by `pose`. */
function posed(part: MovingPart, pose: PartPose, p: Vec3): Vec3 {
  return add(add(part.pivot, pose.shift), rotate(pose.turn, sub(p, part.pivot)));
}

/** The moving parts and lamps of every standing structure, from the motion pack's `roots` (the helm's, and the space review shots'). */
export function createStationMotion(renderer: SceneRenderer, roots: ReadonlyMap<string, readonly MeshHandle[]>): StationMotion {
  const space = renderer.space, world = renderer.world;
  const structures = new Map(STANDING_STRUCTURES.map((structure, index) => [structure.id, { structure, field: index + 1 }]));
  let shown = true, on = true;
  /** Structures whose parts and lamps are hidden with them (`structure`). */
  const hidden = new Set<string>();
  const placed: PlacedPart[] = MOVING_PARTS.flatMap(part => {
    const { structure, field } = structures.get(part.structure)!;
    const meshes = roots.get(motionRoot(part.id))!;
    const items = meshes.flatMap(mesh => space.placeCopies(mesh, { position: structure.position, rotation: structure.rotation, scale: structure.scale },
      { castsShadow: false, standing: true, sunBake: field }));
    return [{ part, structure, items, pose: null, level: 1 }];
  });
  const byId = new Map(placed.map(p => [p.part.id, p]));

  function show(p: PlacedPart) {
    const visible = shown && on && p.level > 0 && !hidden.has(p.structure.id);
    for (const item of p.items) world.setVisible(item.instance, visible);
  }
  function pose(p: PlacedPart, seconds: number) {
    const now = p.part.pose(seconds), { structure } = p, s = structure.scale;
    p.pose = now;
    const origin = posed(p.part, now, [0, 0, 0]);
    const at = { position: add(structure.position, rotate(structure.rotation, scale(origin, s))), rotation: multiply(structure.rotation, now.turn), scale: s };
    for (const item of p.items) space.move(item, at);
    if (now.level !== p.level) {
      const was = p.level;
      p.level = now.level;
      for (const item of p.items) {
        item.instance.paint.fill(Math.max(0, now.level));
        world.touch(item.instance);
      }
      if ((was > 0) !== (now.level > 0)) show(p);
    }
  }
  /** A point's place in the system now: `p` in its structure's axes, riding `part`'s pose when it has one. */
  function placeAt(part: string | undefined, p: Vec3, structure: StandingStructure): Vec3 {
    const rider = part ? byId.get(part) : undefined;
    const local = rider?.pose ? posed(rider.part, rider.pose, p) : p;
    return add(structure.position, rotate(structure.rotation, scale(local, structure.scale)));
  }
  function drawLamps(eye: Readonly<Vec3>, view: Readonly<Quat>, seconds: number) {
    const right = rightOf(view), up = upOf(view);
    for (const lamp of MOTION_LAMPS) {
      const { structure } = structures.get(lamp.structure)!, size = lamp.size * structure.scale;
      const reach = Math.min(LAMPS.farthest, size * LAMPS.reach);
      if (hidden.has(lamp.structure) || distance(structure.position, eye) > reach + 2000) continue;
      const level = lamp.level(seconds);
      if (level <= 0) continue;
      const at = placeAt(lamp.part, lamp.at, structure), gap = distance(at, eye), fade = Math.min(1, (reach - gap) / (reach * 0.2)) * level;
      if (fade <= 0) continue;
      const half = Math.max(size, gap * LAMPS.angular) / 2;
      renderer.forward.add({
        center: space.local(at), right: scale(right, half), up: scale(up, half),
        color: [...scale(glowLight(lamp.glow), fade), 1], shape: "disc", blend: "add", softness: 1,
      });
    }
  }
  /** One light point of a spray: `at` (structure axes), `half` metres across at least the lamps' angular floor, `glow` its colour's share; a streak when `trail` (the point a moment before) is given. */
  function point(spray: MotionSpray, structure: StandingStructure, eye: Readonly<Vec3>, right: Vec3, up: Vec3, at: Vec3, half: number, glow: number, trail?: Vec3) {
    const where = placeAt(spray.part, at, structure), gap = distance(where, eye), fade = glow * Math.min(1, (SPRAY_REACH - gap) / (SPRAY_REACH * 0.2));
    if (fade <= 0) return;
    const r = Math.max(half * structure.scale, gap * LAMPS.angular / 2), color: [number, number, number, number] = [...scale(glowLight(spray.glow), fade), 1];
    if (trail) {
      const from = placeAt(spray.part, trail, structure), along = scale(sub(where, from), 0.5), across = normalize(cross(along, sub(eye, where)));
      renderer.forward.add({ center: space.local(scale(add(where, from), 0.5)), right: add(along, scale(normalize(along), r)), up: scale(across, r), color, shape: "disc", blend: "add", softness: 1 });
      return;
    }
    renderer.forward.add({ center: space.local(where), right: scale(right, r), up: scale(up, r), color, shape: "disc", blend: "add", softness: 1 });
  }
  function drawSprays(eye: Readonly<Vec3>, view: Readonly<Quat>, seconds: number) {
    const right = rightOf(view), up = upOf(view);
    for (const spray of MOTION_SPRAYS) {
      const { structure } = structures.get(spray.structure)!;
      if (hidden.has(spray.structure) || distance(structure.position, eye) > SPRAY_REACH + 1000) continue;
      const level = spray.level(seconds);
      if (level <= 0) continue;
      const { path, count, size, speed, height } = spray;
      if (spray.kind === "flow") {
        // Blobs evenly down the path's length, running at `speed`.
        const legs = path.slice(1).map((p, k) => distance(path[k]!, p)), total = legs.reduce((a, b) => a + b, 0);
        for (let k = 0; k < count; k++) {
          let s = ((seconds * speed / total + k / count) % 1) * total, leg = 0;
          while (leg < legs.length - 1 && s > legs[leg]!) s -= legs[leg++]!;
          const t = Math.min(1, s / legs[leg]!), a = path[leg]!, b = path[leg + 1]!;
          point(spray, structure, eye, right, up, add(a, scale(sub(b, a), t)), size * (0.4 + 0.2 * jitter(k, 0)), level);
        }
      } else if (spray.kind === "rise") {
        // Wisps from points along the path's first leg, each lifting `height` in its own round, swelling and fading.
        const a = path[0]!, b = path[path.length - 1]!, round = height / speed;
        for (let k = 0; k < count; k++) {
          const phase = (seconds / round + jitter(k, 1)) % 1, base = add(a, scale(sub(b, a), (k + jitter(k, 2)) / count));
          const sway = 0.25 * size * phase, at: Vec3 = [base[0] + sway * Math.sin(seconds * 1.7 + k * 2.1), base[1] + phase * height, base[2] + sway * Math.cos(seconds * 1.3 + k * 1.7)];
          point(spray, structure, eye, right, up, at, size * (0.5 + 0.5 * phase), level * Math.sin(Math.PI * phase));
        }
      } else {
        // Sparks thrown from the first point in a cone about the second, each its own short life.
        const origin = path[0]!, axis = normalize(sub(path[1]!, origin)), side = normalize(cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), other = cross(axis, side);
        for (let k = 0; k < count; k++) {
          const clock = seconds / height + jitter(k, 3), n = Math.floor(clock), phase = clock - n;
          const spin = 2 * Math.PI * jitter(k, n), spread = 0.9 * jitter(n, k), pace = speed * height * (0.5 + jitter(k + 7, n));
          const dir = add(scale(axis, Math.cos(spread)), add(scale(side, Math.sin(spread) * Math.cos(spin)), scale(other, Math.sin(spread) * Math.sin(spin))));
          const at = add(origin, scale(dir, pace * phase)), trail = add(origin, scale(dir, pace * Math.max(0, phase - 0.12)));
          point(spray, structure, eye, right, up, at, size / 2, level * (1 - phase) * (1 - phase), trail);
        }
      }
    }
  }

  return {
    update(eye, view, seconds) {
      if (!shown || !on) return;
      for (const p of placed) if (!hidden.has(p.structure.id) && (!p.pose || distance(eye, p.structure.position) < POSE_REACH)) pose(p, seconds);
      drawLamps(eye, view, seconds);
      drawSprays(eye, view, seconds);
    },
    visible(next) {
      shown = next;
      for (const p of placed) show(p);
    },
    enabled(next) {
      if (next !== undefined && next !== on) {
        on = next;
        for (const p of placed) show(p);
      }
      return on;
    },
    structure(id, next) {
      if (hidden.has(id) !== next) return;
      if (next) hidden.delete(id);
      else hidden.add(id);
      for (const p of placed) if (p.structure.id === id) show(p);
    },
    dispose() {
      for (const p of placed) for (const item of p.items) space.remove(item);
      placed.length = 0;
    },
  };
}
