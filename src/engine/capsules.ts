// Capsule occlusion: each figure's body as a dozen capsules on its skeleton, posed every frame, which the ambient
// occlusion pass (gtao.ts) darkens the room's light with (the probes', the sky's) under and around the figure: the soft
// pool a person stands in, which screen-space occlusion sees only a sliver of. Grounding and contact only, never a
// shadow: the sun's and the lamps' shadows of a figure are its own silhouette in their maps.
import type { Mat4, Vec3 } from "./math";
import { wgsl } from "./shader";
import { isDrawn, type Instance } from "./world";

/** A capsule on a bone: the segment `a`–`b` in the bone's frame, swept by radius `r` (metres). */
export interface Capsule { readonly bone: string; readonly a: readonly number[]; readonly b: readonly number[]; readonly r: number }

/** What occludes: a posed model whose rig carries capsules (model.ts). */
export interface Figure {
  /** Any of its meshes is drawn. */
  readonly shown: boolean;
  /** How much of it is drawn (0–1, model.ts): its pool fades with it. */
  readonly cover: number;
  /** Its placement; the translation is where it stands. */
  readonly transform: Mat4;
  /** Writes its capsules in world space at float `at` (CAPSULE_FLOATS each); returns how many. */
  capsules(out: Float32Array, at: number): number;
}

/** Figures a frame, nearest the eye first: a crowd's farther ones stand where a pool would be a few pixels. */
export const CAPSULE_FIGURES = 16;
/**
 * How a figure's pool fades out (m) as it nears the first figure left out: each weighs the gap between its distance
 * and that one's over this, so the pair swapping places both weigh nothing as they swap.
 */
const CAPSULE_RANK_FADE = 3;
/** Capsules a figure may carry. */
export const FIGURE_CAPSULES = 16;
/**
 * Rigid meshes lit live in a baked scene (what moves, a cabin's decor) have no skeleton; keep their conservative contact
 * volumes separately from the figures, the nearest the eye first.
 */
const PROP_CAPSULES = 128;
export const CONTACT_CAPSULES = CAPSULE_FIGURES * FIGURE_CAPSULES + PROP_CAPSULES;
/** WGSL `Capsule`: a.xyz and the radius, b.xyz and its figure's weight. */
export const CAPSULE_FLOATS = 8;
const HEADER_FLOATS = 4;

/**
 * How a capsule occludes: as the sphere at its nearest point to the receiver, grown by `spread` (a body's pool is softer
 * and wider than its hull), the cosine-weighted share of the sky that sphere hides, at `strength` (a person is no
 * stone wall). The share is cut to nothing at `cutoff`, where the tiles stop looking (6 radii out).
 */
export const CAPSULE_AO = { spread: 1.35, strength: 0.85, cutoff: 1 / 36 } as const;

/** Shared by the occlusion pass: the capsule list and the occlusion of one capsule at a point (view space). */
export const capsuleModule = wgsl("capsules", /* wgsl */ `
struct Capsule { a: vec4f, b: vec4f }  // b.w: its figure's weight (rank and cover), 0 to 1
struct Capsules { count: u32, pad0: u32, pad1: u32, pad2: u32, list: array<Capsule> }

const CAPSULE_SPREAD = ${CAPSULE_AO.spread};
const CAPSULE_STRENGTH = ${CAPSULE_AO.strength};
const CAPSULE_CUTOFF = ${CAPSULE_AO.cutoff};

/** How far from its segment a capsule darkens anything: where its sphere's share falls to the cutoff. */
fn capsuleReach(radius: f32) -> f32 { return radius * CAPSULE_SPREAD * inverseSqrt(CAPSULE_CUTOFF); }

/** The share of the light about normal \`n\` at \`p\` that capsule \`c\` leaves (1 untouched), scaled by its weight. */
fn capsuleVisibility(p: vec3f, n: vec3f, c: Capsule) -> f32 {
  let ab = c.b.xyz - c.a.xyz;
  let t = clamp(dot(p - c.a.xyz, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0);
  let d = c.a.xyz + ab * t - p;
  let l2 = max(dot(d, d), 1e-8);
  let r = c.a.w * CAPSULE_SPREAD;
  // The sphere's angular size (sin² of its half-angle), and how far above the receiver's horizon it stands, softened
  // by that size so a sphere sinking below the horizon fades out rather than cutting off.
  let size = min(r * r / l2, 1.0);
  let sine = sqrt(size);
  let above = clamp((dot(n, d) * inverseSqrt(l2) + sine) / (1.0 + sine), 0.0, 1.0);
  return 1.0 - c.b.w * CAPSULE_STRENGTH * above * max(size - CAPSULE_CUTOFF, 0.0) / (1.0 - CAPSULE_CUTOFF);
}
`);

/** Shared CPU list: only live subjects, never the static geometry whose occlusion already belongs to its bake. */
export class CapsuleList {
  readonly data = new Float32Array(HEADER_FLOATS + CONTACT_CAPSULES * CAPSULE_FLOATS);
  private readonly header = new Uint32Array(this.data.buffer, 0, HEADER_FLOATS);
  private readonly shown: Figure[] = [];
  /** The figures written this frame, `feetCount` of them: where each stands (its transform's translation) and its weight, four floats each. */
  readonly feet = new Float32Array(CAPSULE_FIGURES * 4);
  feetCount = 0;
  private readonly distance = new Map<Figure, number>();
  private readonly props: Instance[] = [];
  private readonly propDistance = new Map<Instance, number>();

  /**
   * Writes this frame's list: the capsules of the shown figures nearest `eye`, at most CAPSULE_FIGURES of them, then
   * the live props'. Returns how many capsules. A figure ranks by its distance over its cover (one fading out falls
   * back through the ranks), and weighs its cover times how far it stands inside the first figure left out, over
   * CAPSULE_RANK_FADE: continuous in every figure's place and cover, so none switches its pool on or off.
   */
  collect(figures: Iterable<Figure>, props: Iterable<Instance | undefined>, eye: Readonly<Vec3>): number {
    const shown = this.shown, distance = this.distance, data = this.data;
    shown.length = 0;
    distance.clear();
    for (const figure of figures) {
      if (!figure.shown || figure.cover <= 0) continue;
      const t = figure.transform;
      distance.set(figure, Math.hypot(t[12]! - eye[0], t[13]! - eye[1], t[14]! - eye[2]) / figure.cover);
      shown.push(figure);
    }
    if (shown.length > CAPSULE_FIGURES) shown.sort((a, b) => distance.get(a)! - distance.get(b)!);
    const cut = shown.length > CAPSULE_FIGURES ? distance.get(shown[CAPSULE_FIGURES]!)! : Infinity;
    let count = 0;
    this.feetCount = 0;
    for (let i = 0; i < Math.min(shown.length, CAPSULE_FIGURES); i++) {
      const figure = shown[i]!;
      const weight = figure.cover * Math.min((cut - distance.get(figure)!) / CAPSULE_RANK_FADE, 1);
      if (weight <= 0) continue;
      const feet = 4 * this.feetCount++, t = figure.transform;
      this.feet[feet] = t[12]!; this.feet[feet + 1] = t[13]!; this.feet[feet + 2] = t[14]!; this.feet[feet + 3] = weight;
      const at = HEADER_FLOATS + count * CAPSULE_FLOATS;
      const written = figure.capsules(data, at);
      for (let c = 0; c < written; c++) data[at + c * CAPSULE_FLOATS + 7] = weight;
      count += written;
    }
    const rigid = this.props, distances = this.propDistance;
    rigid.length = 0;
    distances.clear();
    for (const instance of props) {
      if (!instance || instance.standing || instance.baked || instance.skin || !instance.castsShadow
        || instance.mesh.source.occludes === false || !isDrawn(instance)) continue;
      const w = instance.world;
      distances.set(instance, Math.hypot(w[12]! - eye[0], w[13]! - eye[1], w[14]! - eye[2]) / instance.cover);
      rigid.push(instance);
    }
    if (rigid.length > PROP_CAPSULES) rigid.sort((a, b) => distances.get(a)! - distances.get(b)!);
    const propCut = rigid.length > PROP_CAPSULES ? distances.get(rigid[PROP_CAPSULES]!)! : Infinity;
    for (let i = 0; i < Math.min(rigid.length, PROP_CAPSULES); i++) {
      const instance = rigid[i]!, lo = instance.mesh.boundsMin, hi = instance.mesh.boundsMax, w = instance.world;
      // Inscribe the capsule, rather than using the bounding sphere: a tall thin prop must not spread a body's
      // broad pool across its surroundings. Long furniture stays a narrow volume, not a filled bounding box.
      const x = (hi[0] - lo[0]) * 0.5, y = (hi[1] - lo[1]) * 0.5, z = (hi[2] - lo[2]) * 0.5;
      const radius = Math.min(x, y, z);
      if (radius <= 0) continue;
      const axis = x >= y && x >= z ? 0 : y >= z ? 1 : 2;
      const extent = Math.max(x, y, z) - radius;
      const at = HEADER_FLOATS + count * CAPSULE_FLOATS;
      for (let k = 0; k < 3; k++) {
        const center = w[12 + k]! + w[k]! * (lo[0] + x) + w[4 + k]! * (lo[1] + y) + w[8 + k]! * (lo[2] + z);
        const along = w[axis * 4 + k]! * extent;
        data[at + k] = center - along;
        data[at + 4 + k] = center + along;
      }
      data[at + 3] = radius * Math.min(Math.hypot(w[0]!, w[1]!, w[2]!), Math.hypot(w[4]!, w[5]!, w[6]!), Math.hypot(w[8]!, w[9]!, w[10]!));
      data[at + 7] = instance.cover * Math.min((propCut - distances.get(instance)!) / CAPSULE_RANK_FADE, 1);
      count++;
    }
    this.header[0] = count;
    return count;
  }
}

/** The frame's contact volumes, uploaded for the tiled occlusion pass. */
export class CapsuleOccluders extends CapsuleList {
  readonly buffer: GPUBuffer;

  constructor(device: GPUDevice) {
    super();
    this.buffer = device.createBuffer({ label: "capsules", size: this.data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  }

  update(queue: GPUQueue, figures: Iterable<Figure>, props: Iterable<Instance | undefined>, eye: Readonly<Vec3>): number {
    const count = this.collect(figures, props, eye);
    queue.writeBuffer(this.buffer, 0, this.data, 0, HEADER_FLOATS + count * CAPSULE_FLOATS);
    return count;
  }
}
