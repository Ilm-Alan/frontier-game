// A pet's shells as skinned pack parts. Each shell is a closed solid in the rest pose, skinned
// smoothly to the few bones it may follow: a vertex weighs each by how near it lies to that bone's span (its joint to
// its tip), falling off over the shell's `softness`, so the fur bends across a joint instead of cracking at it, while
// an ear or a lid stays on its one bone. Fur is the material pass's `fur` tint (soft plush, no sheet) in the shell's
// own colour, its value (UV v: 0 the dark foot, 1 the light top) rising with height and with how far a face turns up,
// never below the paint's `floor` (a white coat keeps to the light top, so it stays white in shade); a fur's `coat`
// paints its markings on the one form (a corgi's cream blaze, a tabby's stripes, a blush), each vertex's colour a gain
// on the paint's own, so a marking's edge is soft paint, never a seam between two shells. Eyes are a pet's eye (the
// material pass's `eye` tint: an iris round a pupil laid out by the eye's own disc, round catch-lights); the nose is
// the visor's dark glass. A shell whose outline is bumpier than the form it should read as (Marshmallow's coat,
// bichon.ts) shades with that smooth form's normals and casts no shadow: the smooth form, hidden inside it, casts for
// it, so its bumps never shadow each other. Shells paint and cast in one part per paint and casting.
//
// Each shell is generated finely and evenly, then simplified to what the studio's face view shows (SIMPLIFY): its
// outline within a surface tolerance, its shading normals and its coat's paint within theirs. So the triangles gather
// where the paint changes (an eye's rim, the edge of a blaze, a tabby's stripes) and where the form turns, and thin out
// over an even, gently curved flank. A shell never strays by more than a share of its own size, so a small one (an
// eye, a lid, a smile's stroke) keeps its shape.
import type { Manifold } from "manifold-3d";
import { MeshoptSimplifier } from "meshoptimizer";
import type { RigDefinition } from "../../src/shared/rigs";
import { linearColor } from "../../src/shared/look";
import { toMesh } from "../core/manifold";
import { assertClosed, concat, paintKey, type AssetDocument, type Paint, type Part } from "../core/mesh";
import type { SkinnedMeshData, Vec3 } from "../core/types";

await MeshoptSimplifier.ready;

/** A colour in linear RGB. */
export type Linear = readonly [number, number, number];
/**
 * Fur in its colour, its painted value at least `floor` (0 its dark foot, 1 its light top), its `coat` the colour at
 * each point of it (rest space, linear; unset: the paint's own); glass; or an eye, its iris in `color`, looking out
 * along `axis` from `centre`, the iris `iris` m across its face.
 */
export type PetPaint =
  | { kind: "fur"; color: string; floor?: number; coat?: (p: Vec3) => Linear }
  | { kind: "glass"; color: string }
  | { kind: "eye"; color: string; centre: Vec3; axis: Vec3; iris: number };
export interface PetShell {
  name: string;
  paint: PetPaint;
  solid: Manifold;
  /** The bones it may follow. */
  bones: readonly string[];
  /** Metres over which a vertex's weight passes from one bone's span to the next. */
  softness: number;
  /** The smooth form's normal at a vertex (unit), when it shades as a smoother form than its outline; undefined keeps the surface's own. */
  normals?: (p: Vec3) => Vec3 | undefined;
  /** False: it casts no shadow (a lumpy coat, whose smooth form inside it casts for it). Glass and eyes never cast. */
  casts?: boolean;
}

/** The pet's height span for the painted value's rise (paws dark, back and ears light). */
const SPAN = [0, 0.48] as const;
/** Of the value, how much comes from height (the rest from the face turning up). */
const HEIGHT_SHARE = 0.45;
/** Normals split only at sharper edges than this: the shells shade as soft forms. */
const CREASE_DEGREES = 80;
/** A coat's gain per channel is stored as RGBA8 at 128 to 1 (pack-format NEUTRAL_PAINT), so it reaches 255/128. */
const GAIN_MAX = 255 / 128;
/**
 * How far the simplified surface may stray from the full shell (m, and at most `share` of the shell's own half-size:
 * an eye's chords stay well inside its shut lid), and how firmly it holds its shading normals and its coat's paint and
 * painted value (in √linear, about sRGB) against that (meshoptimizer's attribute weights, set by eye: the face's and the
 * tabby's markings read as the full shells' in the studio). It strays at most about a pixel in the studio's face view.
 */
const SIMPLIFY = { surface: 6e-4, share: 0.012, normal: 0.3, paint: 0.5 } as const;
/** A vertex's attributes the simplifier holds: its normal, its coat's colour (√linear) and its painted value. */
const ATTRIBUTES = 7;
/** How many times the simplifier halves its tolerance to keep a shell closed (`simplified`). */
const RETRIES = 4;

/** Distance from `p` to the segment a–b. */
function toSegment(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const length = ab[0]! ** 2 + ab[1]! ** 2 + ab[2]! ** 2;
  const t = length > 0 ? Math.max(0, Math.min(1, (ap[0]! * ab[0]! + ap[1]! * ab[1]! + ap[2]! * ab[2]!) / length)) : 0;
  return Math.hypot(ap[0]! - ab[0]! * t, ap[1]! - ab[1]! * t, ap[2]! - ab[2]! * t);
}

/** A shell skinned in full, with what simplifying it holds (ATTRIBUTES), its half-size, and the part it paints in. */
interface SkinnedShell { name: string; mesh: SkinnedMeshData; attributes: Float32Array; size: number; key: string; paint: Paint; casts: boolean; smooth: boolean }

/**
 * `shell` of root `label` on `rig` (`joints`: its bones' joints in the rest pose), each bone's span running from its
 * joint to `tips[bone]`, skinned in full. Throws on a shell that is not a closed manifold, names a bone the rig lacks,
 * or paints a coat its paint's colour can't reach.
 */
function skinnedShell(label: string, shell: PetShell, rig: RigDefinition, joints: ReadonlyMap<string, Vec3>, tips: Readonly<Record<string, readonly number[]>>): SkinnedShell {
  const name = `${label}/${shell.name}`;
  const status = shell.solid.status();
  if (status !== "NoError") throw new Error(`${name}: not a closed manifold (${status})`);
  const spans = shell.bones.map(bone => {
    const i = rig.bones.findIndex(candidate => candidate.name === bone), tip = tips[bone];
    if (i < 0 || !tip) throw new Error(`${name}: the rig has no bone ${bone}`);
    return { i, a: joints.get(bone)!, b: tip as Vec3 };
  });
  const mesh = toMesh(shell.solid, CREASE_DEGREES);
  assertClosed(mesh, name);
  const count = mesh.positions.length / 3, { paint: own } = shell;
  const boneIds = new Uint16Array(count * 4), weights = new Float32Array(count * 4), uvs = new Float32Array(count * 2);
  const attributes = new Float32Array(count * ATTRIBUTES), low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  const base = linearColor(own.color), coat = own.kind === "fur" && own.coat ? new Uint32Array(count) : undefined;
  // An eye's own frame: x to the pet's left across its face, y up it, both over the iris's radius.
  const eye = own.kind === "eye" ? (() => {
    const [fx, fy, fz] = own.axis, sideLength = Math.hypot(fz, fx);
    const x: Vec3 = [fz / sideLength, 0, -fx / sideLength], y: Vec3 = [fy * x[2] - fz * x[1], fz * x[0] - fx * x[2], fx * x[1] - fy * x[0]];
    return { x, y, r: own.iris / 2 };
  })() : null;
  for (let v = 0; v < count; v++) {
    const p: Vec3 = [mesh.positions[v * 3]!, mesh.positions[v * 3 + 1]!, mesh.positions[v * 3 + 2]!];
    for (let c = 0; c < 3; c++) { low[c] = Math.min(low[c]!, p[c]!); high[c] = Math.max(high[c]!, p[c]!); }
    const near = spans.map(({ i, a, b }) => ({ i, d: toSegment(p, a, b) }));
    const closest = Math.min(...near.map(({ d }) => d));
    const ranked = near.map(({ i, d }) => ({ i, w: Math.exp(-(((d - closest) / shell.softness) ** 2)) })).sort((x, y) => y.w - x.w).slice(0, 4);
    const total = ranked.reduce((sum, { w }) => sum + w, 0);
    ranked.forEach(({ i, w }, k) => { boneIds[v * 4 + k] = i; weights[v * 4 + k] = w / total; });
    const smooth = shell.normals?.(p);
    if (smooth) mesh.normals.set(smooth, v * 3);
    if (own.kind === "fur") {
      const rise = (p[1] - SPAN[0]) / (SPAN[1] - SPAN[0]), up = 0.5 + 0.5 * mesh.normals[v * 3 + 1]!, floor = own.floor ?? 0;
      uvs[v * 2 + 1] = floor + (1 - floor) * Math.max(0, Math.min(1, HEIGHT_SHARE * rise + (1 - HEIGHT_SHARE) * up));
    } else if (eye && own.kind === "eye") {
      const d = [p[0] - own.centre[0], p[1] - own.centre[1], p[2] - own.centre[2]];
      uvs[v * 2] = (d[0]! * eye.x[0] + d[1]! * eye.x[1] + d[2]! * eye.x[2]) / eye.r;
      uvs[v * 2 + 1] = (d[0]! * eye.y[0] + d[1]! * eye.y[1] + d[2]! * eye.y[2]) / eye.r;
    }
    const colour = coat && own.kind === "fur" && own.coat ? own.coat(p) : base;
    if (coat) {
      let packed = 0x80000000;
      for (let c = 0; c < 3; c++) {
        const gain = colour[c]! / base[c]!;
        if (gain > GAIN_MAX + 1e-6) throw new Error(`${name}: its coat is brighter than its paint ${own.color} can carry (${gain.toFixed(2)}×)`);
        packed |= Math.round(Math.min(GAIN_MAX, gain) * 128) << (c * 8);
      }
      coat[v] = packed >>> 0;
    }
    attributes.set(mesh.normals.subarray(v * 3, v * 3 + 3), v * ATTRIBUTES);
    for (let c = 0; c < 3; c++) attributes[v * ATTRIBUTES + 3 + c] = Math.sqrt(colour[c]!);
    attributes[v * ATTRIBUTES + 6] = own.kind === "fur" ? uvs[v * 2 + 1]! : 0;
  }
  const paint: Paint = own.kind === "fur" ? { family: "actor", tint: "fur", color: own.color }
    : { family: "actor", tint: own.kind === "eye" ? "eye" : "visor", color: own.color };
  // A shell with its own normals is a smooth part (the pack writes them as they are, never creased).
  const casts = shell.casts !== false && own.kind === "fur", smooth = shell.normals !== undefined;
  return {
    name, attributes, size: Math.max(...high.map((h, c) => (h - low[c]!) / 2)), paint, casts, smooth, key: `${paintKey(paint)}|${casts}|${smooth}`,
    mesh: { ...mesh, uvs, joints: boneIds, weights, ...(coat ? { paints: coat } : {}) },
  };
}

/**
 * `shell` simplified (SIMPLIFY): its triangles, over the vertices they keep. Where simplifying folds the surface onto
 * itself (an edge more than two faces share: a thin lid, a smile's stroke), it halves its tolerance, up to RETRIES
 * times, and past that keeps the shell whole, so the shell stays closed.
 */
function simplified({ name, mesh, attributes, size }: SkinnedShell): SkinnedMeshData {
  const { surface, share, normal, paint } = SIMPLIFY;
  // Vertices standing at one point (welded as assertClosed welds, to 0.1 mm: a crease's two sides, split where the
  // normals do in toMesh) stay put, and so do their neighbours: the simplifier folds a crease's sides into each other
  // otherwise.
  const count = mesh.positions.length / 3, seam = new Uint8Array(count), first = new Map<string, number>();
  for (let v = 0; v < count; v++) {
    const key = [0, 1, 2].map(c => Math.round(mesh.positions[v * 3 + c]! * 1e4)).join(",");
    const at = first.get(key);
    if (at === undefined) first.set(key, v);
    else seam[v] = seam[at] = 1;
  }
  const lock = seam.slice();
  for (let t = 0; t < mesh.indices.length; t += 3)
    if (seam[mesh.indices[t]!] || seam[mesh.indices[t + 1]!] || seam[mesh.indices[t + 2]!]) for (let k = 0; k < 3; k++) lock[mesh.indices[t + k]!] = 1;
  let kept = mesh.indices;
  for (let k = 0, tolerance = Math.min(surface, share * size); k <= RETRIES; k++, tolerance /= 2) {
    const indices = new Uint32Array(MeshoptSimplifier.simplifyWithAttributes(mesh.indices, mesh.positions, 3, attributes, ATTRIBUTES,
      [normal, normal, normal, paint, paint, paint, paint], lock, 0, tolerance, ["ErrorAbsolute"])[0]);
    try {
      assertClosed({ ...mesh, indices }, name);
    } catch {
      continue;
    }
    kept = indices;
    break;
  }
  const remap = new Int32Array(mesh.positions.length / 3).fill(-1), source: number[] = [];
  const indices = Uint32Array.from(kept, v => (remap[v]! < 0 ? (remap[v] = source.push(v) - 1) : remap[v]!));
  const take = <T extends Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>>(from: T, width: number, out: T): T => {
    source.forEach((v, i) => out.set(from.subarray(v * width, v * width + width), i * width));
    return out;
  };
  const n3 = source.length * 3, n4 = source.length * 4;
  return {
    positions: take(mesh.positions, 3, new Float32Array(n3)), normals: take(mesh.normals, 3, new Float32Array(n3)),
    uvs: take(mesh.uvs!, 2, new Float32Array(source.length * 2)), indices,
    joints: take(mesh.joints, 4, new Uint16Array(n4)), weights: take(mesh.weights, 4, new Float32Array(n4)),
    ...(mesh.paints ? { paints: take(mesh.paints, 1, new Uint32Array(source.length)) } : {}),
  };
}

/**
 * The pet `root` of the `pets` pack on `skeleton` (its rig's rest rotations all the identity, each bone's span running
 * from its joint to its tip): its shells skinned and simplified, as one skinned part per paint and casting.
 */
export function petDocument(root: string, shells: readonly PetShell[], { rig, tips }: { rig: RigDefinition; tips: Readonly<Record<string, readonly number[]>> }): AssetDocument {
  const joints = new Map<string, Vec3>();
  for (const bone of rig.bones) {
    const from = bone.parent ? joints.get(bone.parent)! : [0, 0, 0];
    joints.set(bone.name, [from[0]! + bone.position[0], from[1]! + bone.position[1], from[2]! + bone.position[2]]);
  }
  const byPaint = new Map<string, { paint: Paint; casts: boolean; smooth: boolean; meshes: SkinnedMeshData[] }>();
  for (const shell of shells.map(shell => skinnedShell(root, shell, rig, joints, tips))) {
    const group = byPaint.get(shell.key) ?? { paint: shell.paint, casts: shell.casts, smooth: shell.smooth, meshes: [] };
    group.meshes.push(simplified(shell));
    byPaint.set(shell.key, group);
  }
  const parts: Part[] = [...byPaint.values()].map(({ paint, casts, smooth, meshes }, i) => ({
    name: `${root}/${i}`, paint, occludes: casts, mesh: concat(meshes, root), ...(smooth ? { smooth } : {}),
  }));
  return { id: "pets", root, parts, anchors: [], skeleton: rig };
}
