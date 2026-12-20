// generateMachine: rigid parts on rigs.ts bones, written as one `machine:<ENEMY_ID>` root of the
// `machines` pack with one skinned mesh per paint (every vertex weighs 1.0 on its part's bone), one in the glow (the
// eyes' cores and power cells, lit from within), plus the `anchor:muzzle` and `anchor:head` points (AnchorExtras). Every
// painted part paints its swatch's recipe (src/shared/machine-paint.ts): its value UVs run along it in metres and, across,
// give a value that brightens toward the machine's top and its upward faces, so each panel reads painted rather than flat.
// A part must be closed and must sink into the part it is mounted on: a floating fragment fails the build.
import type { Manifold } from "manifold-3d";
import type { Enemy } from "../../../src/shared/content";
import { RIGS } from "../../../src/shared/rigs";
import { toMesh } from "../../core/manifold";
import { assertClosed, compose, invert, multiply, type AnchorSpec, type AssetDocument, type MeshData, type Paint, type Part } from "../../core/mesh";
import { glow } from "../../core/paint";
import { rng } from "../../core/random";
import type { Mat4, Vec3 } from "../../core/types";
import { valueUvs } from "../../core/value";
import { MACHINE_HAZARD, MACHINE_HEIGHT_SHARE, MACHINE_LENS_RIM, MACHINE_LENSES, MACHINE_PAINTS, type MachineLens } from "../../../src/shared/machine-paint";
import * as GEOMETRY_KIT from "./geometry";
import type { MachinePaint, MachinePart } from "./geometry";
import type { MachineModel, MachineRig } from "./model";

/** A mounted part must share at least this volume with its mount (1 cm³). */
const MIN_CONTACT = 1e-6;
/**
 * Normals split only where faces meet sharper than this: a rounded shell tessellated coarsely (ten or twelve steps
 * round) still shades as one smooth enamel form, while a bolt's hexagon and a plate's chamfer keep their edges.
 */
const CREASE_DEGREES = 50;

/**
 * The glows (src/shared/fixtures.ts): an eye's core amber when the machine is neutral, terracotta red when it is
 * hostile, each a step brighter and hotter on a named machine; a power cell warm gold.
 */
const MACHINE_GLOW = {
  eye: { NEUTRAL: { normal: "machineEye", named: "machineEyeNamed" }, HOSTILE: { normal: "hostileEye", named: "hostileEyeNamed" } },
  cell: "machineCell",
} as const;

// ---- generation -------------------------------------------------------------------------------------

/** Rest-pose bone → model matrices for the scaled rig. */
function restPose(rig: MachineRig, scale: number): Map<string, Mat4> {
  const world = new Map<string, Mat4>();
  for (const bone of RIGS[rig].bones) {
    const local = compose(bone.position.map(value => value * scale) as Vec3, bone.rotation);
    world.set(bone.name, bone.parent === null ? local : multiply(world.get(bone.parent)!, local));
  }
  return world;
}

/**
 * A painted part's paint (MACHINE_PAINTS, the hazard hatch, a lens); an `"eye"` lens is resolved to its disposition's
 * kind first (generateMachine).
 */
function paintOf(paint: Exclude<MachinePaint, { glow: unknown }>): Paint {
  if (paint === "hazard") return MACHINE_HAZARD;
  if (typeof paint === "object" && "lens" in paint) {
    if (paint.lens === "eye") throw new Error("paintOf: an eye lens is resolved to its kind first");
    return MACHINE_LENSES[paint.lens];
  }
  return typeof paint === "string" ? MACHINE_PAINTS[paint] : { ...MACHINE_PAINTS[paint.swatch], range: paint.value };
}

/**
 * One part's UVs for its paint, from its rest-pose geometry. A swatch's value UVs (build/core/value.ts; the value range is
 * its paint's) fall off with height over the whole machine (`span`, its lowest and highest points), never per part, so
 * no ramp repeats panel by panel (ART). The hazard hatch runs u metres along x + y + z; a lens takes disc coordinates
 * on the face looking along `facing`. A glow takes no UVs, and an `"eye"` lens is resolved to its kind first.
 */
export function paintUvs(mesh: MeshData, paint: MachinePaint, span: readonly [number, number]): Float32Array<ArrayBuffer> {
  if (typeof paint === "object" && ("glow" in paint || ("lens" in paint && paint.lens === "eye"))) throw new Error(`paintUvs: ${JSON.stringify(paint)} is not a painted swatch or lens`);
  const { positions } = mesh, count = positions.length / 3, uvs = new Float32Array(count * 2);
  if (paint === "hazard") {
    for (let v = 0; v < count; v++) uvs[v * 2] = positions[v * 3]! + positions[v * 3 + 1]! + positions[v * 3 + 2]!;
    return uvs;
  }
  if (typeof paint === "object" && "lens" in paint) {
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < count; v++)
      for (let c = 0; c < 3; c++) {
        min[c] = Math.min(min[c]!, positions[v * 3 + c]!);
        max[c] = Math.max(max[c]!, positions[v * 3 + c]!);
      }
    // Right and up in the lens face, as seen looking back along `facing`.
    const axes: Record<typeof paint.facing, readonly [right: 0 | 1 | 2, sign: number, up: 0 | 1 | 2]> =
      { z: [0, 1, 1], "-z": [0, -1, 1], x: [2, -1, 1], "-x": [2, 1, 1], y: [0, 1, 2], "-y": [0, -1, 2] };
    const [right, sign, up] = axes[paint.facing];
    const centre = [0, 1, 2].map(c => (min[c]! + max[c]!) / 2);
    const scale = MACHINE_LENS_RIM / (Math.max(max[right] - min[right], max[up] - min[up]) / 2);
    for (let v = 0; v < count; v++) {
      uvs[v * 2] = sign * (positions[v * 3 + right]! - centre[right]!) * scale;
      uvs[v * 2 + 1] = (positions[v * 3 + up]! - centre[up]!) * scale;
    }
    return uvs;
  }
  return valueUvs(mesh, span, MACHINE_HEIGHT_SHARE);
}

/**
 * One machine as one document of the `machines` asset, rooted at `machine:<ENEMY_ID>`. Throws on a part that is not
 * a closed manifold, a part that does not overlap the part it is mounted on, and an unknown bone or mount.
 */
export function generateMachine(enemy: Pick<Enemy, "id" | "disposition" | "rank">, model: MachineModel): AssetDocument {
  const label = `machine:${enemy.id}`;
  const spec = model.geometry(GEOMETRY_KIT), rig = RIGS[model.rig], scale = model.scale;
  const bones = new Set(rig.bones.map(bone => bone.name));
  const { disposition, rank } = enemy;
  const eyeLens: MachineLens = disposition === "HOSTILE" ? "terracotta" : "ochre";
  const eyeGlow = MACHINE_GLOW.eye[disposition === "HOSTILE" ? "HOSTILE" : "NEUTRAL"][rank === "PRIME" ? "named" : "normal"];
  const declared = spec.parts(rng(`machines:${label}`));
  const solids = new Map<string, Manifold>();
  const meshes: { part: MachinePart; mesh: MeshData }[] = [];
  let low = Infinity, high = -Infinity;
  declared.forEach((part, i) => {
    const name = `${label}/${part.name}`;
    if (solids.has(part.name)) throw new Error(`${name}: two parts share the name`);
    if (!bones.has(part.bone)) throw new Error(`${name}: ${model.rig} has no bone ${part.bone}`);
    const status = part.solid.status();
    if (status !== "NoError") throw new Error(`${name}: not a closed manifold (${status})`);
    if (i === 0 ? part.on !== undefined : part.on === undefined) throw new Error(`${name}: every part but the first is mounted on another`);
    if (part.on !== undefined) {
      const mount = solids.get(part.on);
      if (!mount) throw new Error(`${name}: mounted on ${part.on}, which is not an earlier part`);
      const contact = part.solid.intersect(mount).volume();
      if (!(contact >= MIN_CONTACT)) throw new Error(`${name}: detached from ${part.on} (${(contact * 1e6).toFixed(2)} cm³ in common)`);
    }
    solids.set(part.name, part.solid);
    const mesh = toMesh(part.solid.scale(scale), CREASE_DEGREES);
    assertClosed(mesh, name);
    for (let v = 1; v < mesh.positions.length; v += 3) {
      low = Math.min(low, mesh.positions[v]!);
      high = Math.max(high, mesh.positions[v]!);
    }
    meshes.push({ part, mesh });
  });
  const parts: Part[] = meshes.map(({ part, mesh }) => {
    const { paint } = part;
    if (typeof paint === "object" && "glow" in paint)
      return { name: part.name, bone: part.bone, paint: glow(paint.glow === "eye" ? eyeGlow : MACHINE_GLOW.cell), occludes: false, mesh };
    const painted = typeof paint === "object" && "lens" in paint && paint.lens === "eye" ? { lens: eyeLens, facing: paint.facing } : paint;
    const swatch = typeof painted === "string" ? painted !== "hazard" : "swatch" in painted;
    return {
      name: part.name, bone: part.bone, paint: paintOf(painted), occludes: true,
      mesh: { ...mesh, uvs: paintUvs(mesh, painted, [low, high]) }, ...(swatch ? { uvs: "value" as const } : {}),
    };
  });

  const rest = restPose(model.rig, scale);
  const anchors: AnchorSpec[] = (["muzzle", "head"] as const).map(kind => {
    const { bone, at } = spec.anchors[kind];
    const world = rest.get(bone);
    if (!world) throw new Error(`${label}: anchor ${kind} on unknown bone ${bone}`);
    const local = multiply(invert(world), compose(at.map(value => value * scale) as Vec3));
    return { name: `anchor:${kind}`, bone, position: [local[12], local[13], local[14]], extras: { anchor: kind } };
  });
  const skeleton = {
    bones: rig.bones.map(bone => ({ ...bone, position: bone.position.map(value => value * scale) as Vec3 })),
  };
  return { id: "machines", root: label, parts, anchors, skeleton };
}
