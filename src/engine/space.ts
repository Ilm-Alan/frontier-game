// Space at system scale: float64 positions drawn about a floating origin, and the sky (the sun, the stars and the
// bodies) as seen from any point of a star system.
//
// The GPU works in float32 about the origin, which follows the camera: when the eye strays REBASE_DISTANCE from it,
// the origin moves to the eye and every placed instance, the camera's last-frame matrix and the particles shift by
// the same step, so the temporal passes see no motion and nothing near the eye is ever far from zero (a float32
// step at 2 km is a quarter of a millimetre). Bodies are analytic spheres the sky pass draws (sky.ts): their centres
// reach the GPU relative to the eye, so a planet 1,000 km off is as steady as one 20 km off.
import type { Camera, Lighting, StandingShadow } from "./lighting";
import { lightingOf } from "./look";
import { mat4, quat, vec3, type Mat4, type Quat, type Vec3 } from "./math";
import { sunBounds, sunLook } from "./shadows";
import { MAX_SKY_BODIES } from "./sky-view";
import type { LitMass } from "./sky-exposure";
import type { SceneWorld } from "./scene";
import { isDrawn, type Instance, type InstanceOptions, type MeshHandle } from "./world";
import { SPACE_LOOK } from "../shared/look";

const CAMERA_FORWARD: Vec3 = [0, 0, 1], CAMERA_UP: Vec3 = [0, 1, 0];

/** A float64 position in a star system's frame, metres (+y up). */
export type Vec3d = readonly [number, number, number];
export type BodyKind = "EARTH" | "LUNA" | "MARS" | "VENUS" | "CERES";

/** A major body: a sphere of `radius` at `position`, and its geographic axes. */
interface SystemBody { kind: BodyKind; position: Vec3d; radius: number; north: Readonly<Vec3>; prime: Readonly<Vec3> }
/** What a star system's sky holds (shared/space.ts `SOL_SKY`): its sun, a sphere of `radius` at `position`, and the bodies it lights. */
export interface SystemSky { sun: { position: Vec3d; radius: number }; bodies: readonly SystemBody[] }

/** A body's sphere about the eye, in the view's axes: its size on screen is plain perspective. */
export interface SkyBody { kind: BodyKind; center: Vec3; radius: number; north: Vec3; prime: Vec3; toSun: Vec3 }
/**
 * The sky from one point (`skyFrom`): toward the sun, its angular radius (radians), the bodies, farthest first, how many
 * of them stand beyond the sun (`behindSun`: it covers those, the nearer ones cover it), and the system's x and y axes
 * in the view's (the stars and the Milky Way hold still in the system as a ship or a room turns).
 */
export interface SkyView { sunDirection: Vec3; sunAngularRadius: number; behindSun: number; bodies: readonly SkyBody[]; axes: { x: Vec3; y: Vec3 } }

/** Where an object stands: position, rotation (local +z forward, +y up) and uniform scale. */
export interface Placement { position: Vec3d; rotation: Readonly<Quat>; scale?: number }
/** A mesh placed in system coordinates: `local` is its copy's matrix in its pack root (`MeshHandle.source.instances`), applied inside `at`. */
export interface SpaceInstance { readonly instance: Instance; at: Placement; readonly local: Mat4 | null }

/** The eye may stray this far (metres) from the origin before the origin moves to it. */
const REBASE_DISTANCE = 2048;

const IDENTITY: Quat = [0, 0, 0, 1];

/** Nearby flight interactions: a 1 km neighborhood includes the pilot and close passing traffic, not the 12 km
 * replication interest whose distant silhouettes do not need a ship-resolution live map. */
const STANDING_RECEIVER_RADIUS = 512;

/** What stands at one position and its conservative box in system coordinates. */
interface Structure { readonly key: string; readonly items: Set<SpaceInstance>; readonly min: number[]; readonly max: number[] }

/**
 * The sky seen from `observer` (system frame). `toRender` turns system axes into the view's (a station room's or a
 * ship cabin's: the inverse of the anchor's or the ship's rotation); identity in open space. The sun stands where it
 * is: seen from the observer, and lighting every body from that body's own side of it.
 */
export function skyFrom(sky: SystemSky, observer: Vec3d, toRender: Readonly<Quat> = IDENTITY): SkyView {
  const turn = (v: Readonly<Vec3>): Vec3 => quat.rotate(toRender, v);
  const sun = sky.sun.position;
  const away: Vec3 = [sun[0] - observer[0], sun[1] - observer[1], sun[2] - observer[2]], sunDistance = vec3.length(away);
  const bodies = sky.bodies
    .map(body => {
      const at = body.position, center: Vec3 = [at[0] - observer[0], at[1] - observer[1], at[2] - observer[2]];
      return {
        kind: body.kind, center: turn(center), radius: body.radius,
        north: turn(vec3.normalize(body.north)), prime: turn(vec3.normalize(body.prime)),
        toSun: turn(vec3.normalize([sun[0] - at[0], sun[1] - at[1], sun[2] - at[2]])), distance: vec3.length(center),
      };
    })
    .sort((a, b) => a.distance - b.distance)
    .slice(0, MAX_SKY_BODIES)
    .reverse();
  return {
    sunDirection: turn(vec3.normalize(away)), sunAngularRadius: Math.asin(Math.min(1, sky.sun.radius / sunDistance)),
    behindSun: bodies.filter(body => body.distance > sunDistance).length,
    bodies: bodies.map(({ distance: _, ...body }) => body), axes: { x: turn([1, 0, 0]), y: turn([0, 1, 0]) },
  };
}

/** What the renderer does when the origin moves by `delta` (metres, float64 difference): shifts its histories. */
type RebaseHandler = (delta: Vec3) => void;

/**
 * The renderer's floating origin and the instances placed in system coordinates (`renderer.space`). Call `camera`
 * once a frame, before moving anything: it moves the origin when the eye has strayed, and returns the engine camera.
 */
export class SpaceFrame {
  private readonly origin: [number, number, number] = [0, 0, 0];
  private readonly placed = new Set<SpaceInstance>();
  /** Render-layer membership; the same exterior instances serve flight and cabin windows. */
  readonly instances = new Set<Instance>();
  /** Bumped whenever `instances` gains or loses one (a renderer that marks each instance's layer redoes that only then). */
  membership = 0;
  private eye: Vec3d = [0, 0, 0];
  /** Standing structures by position and the structure each standing instance belongs to. */
  private readonly structures = new Map<string, Structure>();
  private readonly standingOf = new Map<SpaceInstance, Structure>();
  /** Moves whenever a standing caster is placed, moved or goes, or the origin moves: the static map is drawn again. */
  private standingVersion = 0;
  private readonly scratch = mat4.create();
  /** Dev: live standing shadows onto moving subjects; self shadows come from resident bakes. */
  standingShadows = true;
  /** The lit structures' bounds `lighting` hands the eye (pooled; `litMasses`). */
  private readonly masses: { min: Vec3; max: Vec3 }[] = [];

  constructor(private readonly world: SceneWorld, private readonly onRebase: RebaseHandler) {}

  /** Where the GPU's zero stands in the system (float64). */
  get originAt(): Vec3d { return [...this.origin]; }

  /** A system position relative to the origin: what the GPU and the engine's `Camera` take. */
  local(p: Vec3d): Vec3 { return [p[0] - this.origin[0], p[1] - this.origin[1], p[2] - this.origin[2]]; }

  /** A placement's world matrix about the origin, with a mesh copy's `local` matrix inside it. */
  matrix(at: Placement, out: Mat4 = mat4.create(), local: Readonly<Mat4> | null = null): Mat4 {
    const s = at.scale ?? 1;
    mat4.compose(out, this.local(at.position), at.rotation, [s, s, s]);
    return local ? mat4.multiply(out, out, local) : out;
  }

  /**
 * Places a mesh at system coordinates (`local`: the copy of it to place, a matrix inside `at`). It may move (a
 * dynamic instance: its shadow follows it) and follows the origin. One placed `standing` and casting never moves: it
 * joins the structure standing at its position, whose bounds select live casters for nearby moving subjects
 * (`lighting`). One `standing` that casts nothing (a station's moving part, shared/station-motion.ts) only reads its
 * structure's baked field where it stands, and may move.
 */
  place(mesh: MeshHandle, at: Placement, options: InstanceOptions = {}, local: Mat4 | null = null): SpaceInstance {
    const item: SpaceInstance = { instance: this.world.addInstance(mesh, this.matrix(at, mat4.create(), local), { ...options, dynamic: true }), at, local };
    this.placed.add(item);
    this.instances.add(item.instance);
    this.membership++;
    if (item.instance.standing && item.instance.castsShadow) {
      const key = at.position.join(",");
      let structure = this.structures.get(key);
      if (!structure) this.structures.set(key, structure = { key, items: new Set(), min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
      structure.items.add(item);
      this.standingOf.set(item, structure);
      this.grow(structure, item);
    }
    return item;
  }

  /** Places every copy of a mesh its pack root holds (`MeshHandle.source.instances`; one, when it holds none). */
  placeCopies(mesh: MeshHandle, at: Placement, options: InstanceOptions = {}): SpaceInstance[] {
    return (mesh.source.instances ?? [null]).map(copy => this.place(mesh, at, options, copy ? new Float32Array(copy) : null));
  }

  move(item: SpaceInstance, at: Placement): void {
    item.at = at;
    this.matrix(at, item.instance.world, item.local);
    this.world.touch(item.instance);
    const structure = this.standingOf.get(item);
    if (structure) this.grow(structure, item);
  }

  remove(item: SpaceInstance): void {
    this.placed.delete(item);
    this.instances.delete(item.instance);
    this.membership++;
    this.world.removeInstance(item.instance);
    const structure = this.standingOf.get(item);
    if (!structure) return;
    this.standingOf.delete(item);
    structure.items.delete(item);
    this.standingVersion++;
    if (structure.items.size) return;
    this.structures.delete(structure.key);
  }

  /** Widens a structure's box (float64, system coordinates) by a standing part where it stands now. */
  private grow(structure: Structure, item: SpaceInstance): void {
    const { at, local } = item, { boundsMin: lo, boundsMax: hi } = item.instance.mesh, s = at.scale ?? 1;
    const turn = mat4.compose(this.scratch, [0, 0, 0], at.rotation, [s, s, s]);
    if (local) mat4.multiply(turn, turn, local);
    for (let corner = 0; corner < 8; corner++) {
      const p = mat4.transformPoint(turn, [corner & 1 ? hi[0] : lo[0], corner & 2 ? hi[1] : lo[1], corner & 4 ? hi[2] : lo[2]]);
      for (let k = 0; k < 3; k++) {
        structure.min[k] = Math.min(structure.min[k]!, at.position[k]! + p[k]!);
        structure.max[k] = Math.max(structure.max[k]!, at.position[k]! + p[k]!);
      }
    }
    this.standingVersion++;
  }

  /**
 * The engine camera for an eye at `eye` turned by `rotation` (looking along its local +z, its +y up). Moves the
 * origin to the eye first when it has strayed REBASE_DISTANCE.
 */
  camera(eye: Vec3d, rotation: Readonly<Quat>, fovY: number, near: number, out: Camera = { eye: [0, 0, 0], target: [0, 0, 0], up: [0, 0, 0], fovY, near }): Camera {
    const o = this.origin;
    if (Math.hypot(eye[0] - o[0], eye[1] - o[1], eye[2] - o[2]) > REBASE_DISTANCE) this.rebase(eye);
    this.eye = eye;
    const local = out.eye;
    local[0] = eye[0] - o[0]; local[1] = eye[1] - o[1]; local[2] = eye[2] - o[2];
    quat.rotate(rotation, CAMERA_FORWARD, out.target);
    for (let k = 0; k < 3; k++) out.target[k] = out.target[k]! + local[k]!;
    quat.rotate(rotation, CAMERA_UP, out.up ??= [0, 0, 0]);
    out.fovY = fovY; out.near = near; out.orthographic = undefined;
    return out;
  }

  /** Moves the origin to `to` and everything placed with it; the renderer shifts its histories by the same step. */
  rebase(to: Vec3d): void {
    const delta: Vec3 = [to[0] - this.origin[0], to[1] - this.origin[1], to[2] - this.origin[2]];
    this.origin[0] = to[0]; this.origin[1] = to[1]; this.origin[2] = to[2];
    for (const item of this.placed) {
      if (item.local) this.matrix(item.at, item.instance.world, item.local);
      else {
        // Only translation changes. Rebuild it from the float64 placement, not the preceding
        // float32 matrix: repeated Warp rebases must not accumulate position error.
        const matrix = item.instance.world, position = item.at.position;
        matrix[12] = position[0] - to[0];
        matrix[13] = position[1] - to[1];
        matrix[14] = position[2] - to[2];
      }
      this.world.shiftPrevious(item.instance, delta);
    }
    this.standingVersion++;
    this.onRebase(delta);
  }

  /**
 * Open space's lighting: the same orbital look used beyond room windows, the sun from where the focus stands, the
 * sky from the last camera eye, moving casters' sun cascades about the focus (sized by the focus ship's bounding
 * radius `focusRadius`, metres), and standing casters that can shadow nearby flight.
 */
  lighting(sky: SystemSky, focus: Vec3d, focusRadius: number): Lighting {
    const sun = sky.sun.position, sunDirection = vec3.normalize([sun[0] - focus[0], sun[1] - focus[1], sun[2] - focus[2]]);
    return {
      ...lightingOf(SPACE_LOOK),
      sunDirection,
      shadowCenter: this.local(focus),
      shadowRadius: focusRadius,
      standing: this.standing(focus, sunDirection),
      sky: skyFrom(sky, this.eye),
      adaptation: { masses: this.litMasses() },
    };
  }

  /**
   * The bounds (about the origin) of every shown standing structure: the stations and the like a view may fill with
   * sunlit hull, which the eye adapts to (sky-exposure.ts). Pooled, rewritten each frame.
   */
  private litMasses(): readonly LitMass[] {
    const masses = this.masses, o = this.origin;
    let count = 0;
    for (const structure of this.structures.values()) {
      let shown = false;
      for (const item of structure.items) if (isDrawn(item.instance)) { shown = true; break; }
      if (!shown) continue;
      const mass = masses[count++] ??= { min: [0, 0, 0], max: [0, 0, 0] };
      for (let k = 0; k < 3; k++) { mass.min[k] = structure.min[k]! - o[k]!; mass.max[k] = structure.max[k]! - o[k]!; }
    }
    masses.length = count;
    return masses;
  }

  /** Every shown standing caster intersecting the receiver footprint swept toward the sun, at any distance. */
  private standing(focus: Vec3d, toSun: Vec3): StandingShadow | null {
    if (!this.standingShadows) return null;
    const r = STANDING_RECEIVER_RADIUS, center = this.local(focus);
    const receiverMin: Vec3 = [center[0] - r, center[1] - r, center[2] - r];
    const receiverMax: Vec3 = [center[0] + r, center[1] + r, center[2] + r];
    const look = sunLook(toSun), receiver = sunBounds(look, receiverMin, receiverMax), o = this.origin;
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const structure of this.structures.values()) {
      let shown = false;
      for (const item of structure.items) if (item.instance.castsShadow && isDrawn(item.instance)) { shown = true; break; }
      if (!shown) continue;
      const lo: Vec3 = [structure.min[0]! - o[0], structure.min[1]! - o[1], structure.min[2]! - o[2]];
      const hi: Vec3 = [structure.max[0]! - o[0], structure.max[1]! - o[1], structure.max[2]! - o[2]];
      const projected = sunBounds(look, lo, hi);
      if (projected.max[0] < receiver.min[0] || projected.min[0] > receiver.max[0] ||
          projected.max[1] < receiver.min[1] || projected.min[1] > receiver.max[1] ||
          projected.max[2] < receiver.min[2]) continue;
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis]!, lo[axis]!);
        max[axis] = Math.max(max[axis]!, hi[axis]!);
      }
    }
    return min[0] === Infinity ? null : { min, max, receiverMin, receiverMax, version: this.standingVersion };
  }
}
