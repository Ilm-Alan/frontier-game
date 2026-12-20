// A posable model: one root of a pack with a skeleton, its chosen meshes placed as skinned instances sharing one set of
// joints. Each frame the caller sets bone rotations (relative to the rest pose), the model's transform and which meshes
// show; `update` walks the hierarchy, writes the skinning matrices and moves the instances.
import { CAPSULE_FLOATS, FIGURE_CAPSULES, type Capsule, type Figure } from "./capsules";
import { mat4, quat, type Mat4, type Quat, type Vec3 } from "./math";
import type { Pack } from "./pack";
import type { SceneWorld } from "./scene";
import type { Instance, InstanceOptions, MeshHandle } from "./world";

export interface Bone {
  readonly name: string;
  readonly index: number;
  readonly parent: number;
  readonly restPosition: Vec3;
  readonly restRotation: Quat;
}

/**
 * The skeleton shared by every model of one root: its bones in parent-first order and their inverse binds, and the
 * capsules its models occlude the room's light with (capsules.ts), on its bones.
 */
export class Rig {
  readonly bones: readonly Bone[];
  readonly byName: ReadonlyMap<string, Bone>;
  readonly inverseBinds: Float32Array;
  readonly bindMatrices: readonly Mat4[];
  readonly capsules: readonly { bone: number; a: Vec3; b: Vec3; r: number }[];

  constructor(pack: Pack, rootName: string, capsules: readonly Capsule[] = []) {
    const root = pack.json.roots.find(candidate => candidate.name === rootName);
    if (!root?.skeleton) throw new Error(`${pack.json.id}/${rootName}: no skeleton`);
    const names = new Map<string, number>();
    this.bones = root.skeleton.bones.map((bone, index) => {
      names.set(bone.name, index);
      const parent = bone.parent === null ? -1 : names.get(bone.parent);
      if (parent === undefined) throw new Error(`${rootName}: bone ${bone.name} precedes its parent`);
      return { name: bone.name, index, parent, restPosition: bone.position, restRotation: bone.rotation };
    });
    this.byName = new Map(this.bones.map(bone => [bone.name, bone]));
    const offset = root.skeleton.inverseBindOffset * 16;
    this.inverseBinds = pack.inverseBinds.slice(offset, offset + this.bones.length * 16);
    this.bindMatrices = this.bones.map(bone => this.inverseBinds.subarray(bone.index * 16, bone.index * 16 + 16));
    if (capsules.length > FIGURE_CAPSULES) throw new Error(`${rootName}: ${capsules.length} capsules, at most ${FIGURE_CAPSULES}`);
    this.capsules = capsules.map(({ bone, a, b, r }) => {
      const index = names.get(bone);
      if (index === undefined) throw new Error(`${rootName}: a capsule on no bone ${bone}`);
      return { bone: index, a: [a[0]!, a[1]!, a[2]!], b: [b[0]!, b[1]!, b[2]!], r };
    });
  }
}

export class Model implements Figure {
  /** The model's placement in the world. Call `updateRoot`, or `update` if its pose also changed. */
  readonly transform: Mat4 = mat4.create();
  /** Each bone's rotation relative to its rest pose (identity = rest); set by the animation. */
  readonly rotations: Quat[];
  /** Each bone's scale in its own frame (1, 1, 1 = rest), which its children inherit: a pet's squash and stretch. */
  readonly scales: Vec3[];
  /** Each bone's model-space matrix after the last `update`: sockets hang things from these. */
  readonly boneMatrices: Float32Array;
  readonly instances: ReadonlyMap<MeshHandle, Instance>;
  /** Stable ownership shared with rigid equipment and replacement outfits. */
  readonly shadowOwner: object;
  private readonly placed: readonly Instance[];
  private readonly joints: number;
  private readonly skinning: Float32Array;
  private readonly scratch = mat4.create();
  private readonly appliedRoot = mat4.create();
  private readonly rotation: Quat = [0, 0, 0, 1];
  private readonly matrices: readonly Mat4[];
  private readonly skinMatrices: readonly Mat4[];

  constructor(
    private readonly world: SceneWorld,
    readonly rig: Rig,
    meshes: readonly MeshHandle[],
    options: Omit<InstanceOptions, "joints" | "dynamic" | "tint"> & {
      /** Resolved per-mesh paint-channel colours; omitted meshes use their authored paint defaults. */
      tints?: ReadonlyMap<MeshHandle, readonly number[]>;
    } = {},
  ) {
    const { tints, shadowOwner = {}, ...placed } = options;
    this.shadowOwner = shadowOwner;
    this.rotations = rig.bones.map(() => quat.identity());
    this.scales = rig.bones.map((): Vec3 => [1, 1, 1]);
    this.boneMatrices = new Float32Array(rig.bones.length * 16);
    this.skinning = new Float32Array(rig.bones.length * 16);
    this.matrices = rig.bones.map(bone => this.boneMatrices.subarray(bone.index * 16, bone.index * 16 + 16));
    this.skinMatrices = rig.bones.map(bone => this.skinning.subarray(bone.index * 16, bone.index * 16 + 16));
    this.joints = world.allocateJoints(rig.bones.length);
    this.instances = new Map(meshes.map(mesh => [mesh, world.addInstance(mesh, this.transform, { ...placed, dynamic: true, shadowOwner, joints: this.joints, tint: tints?.get(mesh) })]));
    this.placed = Array.from(this.instances.values());
    this.update();
    if (rig.capsules.length) world.occluders.add(this);
  }

  get shown(): boolean {
    for (let i = 0; i < this.placed.length; i++) {
      const instance = this.placed[i]!;
      if (instance.visible && instance.cover > 0) return true;
    }
    return false;
  }

  /** How much of it is drawn (0–1): its drawn meshes' greatest cover, so one fading out goes to 0 with its covers. */
  get cover(): number {
    let cover = 0;
    for (let i = 0; i < this.placed.length; i++) {
      const instance = this.placed[i]!;
      if (instance.visible && instance.cover > 0) cover = Math.max(cover, instance.cover);
    }
    return Math.min(1, cover);
  }

  /** Its rig's capsules, posed and placed (capsules.ts `Figure`). */
  capsules(out: Float32Array, at: number): number {
    const m = this.scratch;
    for (let i = 0; i < this.rig.capsules.length; i++) {
      const { bone, a, b, r } = this.rig.capsules[i]!;
      mat4.multiply(m, this.transform, this.matrices[bone]!);
      const o = at + i * CAPSULE_FLOATS;
      for (let axis = 0; axis < 3; axis++) {
        out[o + axis] = m[axis]! * a[0] + m[4 + axis]! * a[1] + m[8 + axis]! * a[2] + m[12 + axis]!;
        out[o + 4 + axis] = m[axis]! * b[0] + m[4 + axis]! * b[1] + m[8 + axis]! * b[2] + m[12 + axis]!;
      }
      out[o + 3] = r;
    }
    return this.rig.capsules.length;
  }

  /** Shows or hides one of the model's meshes. */
  show(mesh: MeshHandle, visible: boolean): void {
    const instance = this.instances.get(mesh);
    if (instance) this.world.setVisible(instance, visible);
  }

  /** Draws one of the model's meshes at `cover` (Instance.cover): a fade. */
  fade(mesh: MeshHandle, cover: number): void {
    const instance = this.instances.get(mesh);
    if (instance) this.world.setCover(instance, cover);
  }

  /** A bone's world matrix, for what hangs from it (a weapon in the grip, a label over the head). */
  boneWorld(name: string, out: Mat4 = mat4.create()): Mat4 {
    const bone = this.rig.byName.get(name);
    if (!bone) throw new Error(`no bone ${name}`);
    return mat4.multiply(out, this.transform, this.matrices[bone.index]!);
  }

  /** Poses the skeleton from `rotations` and `scales`, writes the skinning matrices and places every mesh at `transform`. */
  update(): void {
    const { bones, bindMatrices } = this.rig;
    const local = this.scratch;
    for (let i = 0; i < bones.length; i++) {
      const bone = bones[i]!;
      const a = bone.restRotation, b = this.rotations[bone.index]!, q = this.rotation;
      const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
      q[0] = aw * bx + ax * bw + ay * bz - az * by;
      q[1] = aw * by - ax * bz + ay * bw + az * bx;
      q[2] = aw * bz + ax * by - ay * bx + az * bw;
      q[3] = aw * bw - ax * bx - ay * by - az * bz;
      mat4.compose(local, bone.restPosition, q, this.scales[bone.index]!);
      const target = this.matrices[bone.index]!;
      if (bone.parent < 0) target.set(local);
      else mat4.multiply(target, this.matrices[bone.parent]!, local);
      mat4.multiply(this.skinMatrices[bone.index]!, target, bindMatrices[bone.index]!);
    }
    this.world.setJoints(this.joints, this.skinning);
    this.updateRoot();
  }

  /** Moves changed roots and their sockets without rebuilding the skeleton or uploading a joint palette. */
  updateRoot(): void {
    let changed = false;
    for (let k = 0; k < 16; k++) {
      if (this.transform[k] !== this.appliedRoot[k]) { changed = true; break; }
    }
    if (!changed) return;
    this.appliedRoot.set(this.transform);
    for (let i = 0; i < this.placed.length; i++) {
      const instance = this.placed[i]!;
      instance.world.set(this.transform);
      this.world.touch(instance);
    }
  }

  /** Takes every mesh out of the world and gives its joints back. */
  dispose(): void {
    this.world.occluders.delete(this);
    for (let i = 0; i < this.placed.length; i++) this.world.removeInstance(this.placed[i]!);
    this.world.releaseJoints(this.joints, this.rig.bones.length);
  }
}
