import { DECAL_ONTO, type PackDecal } from "../../src/engine/pack-format";
import { transform, type AssetDocument, type Part } from "../core/mesh";
import type { Mat4, Vec3 } from "../core/types";
import { withOcclusion } from "../bake/occlusion";
import { rng } from "../core/random";
import { shipParts, type HullDesign } from "./parts";

/**
 * Heat wear (cause: heat) at each nozzle: the exhaust tempers the chrome lip and soots what is not metal round it. A
 * disc HEAT.reach × the bell's radius across, centred on the lip, reaching HEAT.depth fore and aft along the axis, its
 * edge fading just outside the rim so the rim takes it whole. At 0.8 every lip ran solid purple; at this amount it
 * tempers from straw to blue, as a working nozzle does.
 */
const HEAT = { reach: 1.2, depth: 0.6, feather: 0.2, amount: 0.4 } as const;
function nozzleHeat(anchors: readonly { position: Vec3; radius: number }[], socket: Mat4 | null): PackDecal[] {
  const m = socket ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const axis = (k: number): Vec3 => {
    const [x, y, z] = [m[k * 4]!, m[k * 4 + 1]!, m[k * 4 + 2]!], l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  };
  const scale = Math.hypot(m[0]!, m[1]!, m[2]!);
  return anchors.map(({ position: [x, y, z], radius }) => {
    const r = radius * scale * HEAT.reach;
    return {
      center: [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!],
      u: axis(0), v: axis(1), half: [r, r, HEAT.depth * scale], onto: DECAL_ONTO.object, feather: radius * scale * HEAT.feather,
      mark: { kind: "wear", cause: "heat", shape: { kind: "circle", radius: r }, amount: HEAT.amount },
    };
  });
}

/** AO traces the hull as it flies, but a selected root does not bake every alternate module's AO. */
export function shipModules(design: HullDesign, selectedRoot?: string): AssetDocument[] {
  const parts = shipParts(design), hull = parts.find(part => part.slot === "hull")!;
  if (selectedRoot && !parts.some(spec => `ship-part:${spec.slot}:${spec.variant}` === selectedRoot)) throw new Error(`No ship root ${selectedRoot}`);
  const needed = selectedRoot ? parts.filter(spec => `ship-part:${spec.slot}:${spec.variant}` === selectedRoot || spec.variant === design.variants[spec.slot as keyof HullDesign["variants"]]) : parts;
  const built = needed.map(spec => {
    const socket = spec.slot === "hull" ? null : hull.sockets[spec.slot];
    if (spec.slot !== "hull" && !socket) throw new Error(`generateShips: ${design.id}'s hull has no ${spec.slot} socket`);
    const root = `ship-part:${spec.slot}:${spec.variant}`;
    const made = spec.build(rng(`ship:${root}`));
    const placed: Part[] = socket ? made.map(part => ({ ...part, mesh: transform(part.mesh, socket) })) : made;
    return { spec, socket, root, placed };
  });
  const flying = built.filter(({ spec }) => spec.variant === design.variants[spec.slot as keyof HullDesign["variants"]]);
  return built.filter(({ root }) => !selectedRoot || root === selectedRoot).map(({ spec, socket, root, placed }): AssetDocument => {
    const around = flying.filter(other => other.spec.slot !== spec.slot).flatMap(other => other.placed);
    const decals = nozzleHeat(spec.anchors ?? [], socket ?? null);
    return {
      id: "ship", root, rays: false,
      parts: withOcclusion(placed, [...around, ...placed]),
      anchors: (spec.anchors ?? []).map(({ position: [x, y, z], index, radius }) => ({
        name: `${spec.slot}-${index}`, extras: { anchor: "engine" as const, index, radius: radius * (socket ? Math.hypot(socket[0]!, socket[1]!, socket[2]!) : 1) },
        position: socket
          ? [socket[0] * x + socket[4] * y + socket[8] * z + socket[12], socket[1] * x + socket[5] * y + socket[9] * z + socket[13], socket[2] * x + socket[6] * y + socket[10] * z + socket[14]]
          : [x, y, z],
      })),
      ...(decals.length ? { decals } : {}),
    };
  });
}

/** Accepts one owning design, so importing this API never pulls unrelated hulls or their homes into the graph. */
export function generateShipRoot(design: HullDesign, root: string): AssetDocument {
  const documents = shipModules(design, root);
  if (documents.length !== 1) throw new Error(`No ship root ${root}`);
  return documents[0]!;
}
