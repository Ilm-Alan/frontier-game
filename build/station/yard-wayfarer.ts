// The hull in work in Ellis Yard's hoop: the flying Wayfarer's canonical source modules and hull sockets.
import { compose, multiply, transform, type Part } from "../core/mesh";
import type { Mat4, Vec3 } from "../core/types";
import { rng } from "../core/random";
import { WAYFARER } from "../ship/hulls/wayfarer";
import { shipParts } from "../ship/parts";
import { yawQuat } from "../core/primitives";
import { flat } from "../core/paint";

/** Each of Wayfarer's selected source modules' parts, placed by `at` through her hull's sockets, as her flying hull builds. */
function wayfarerParts(at: Mat4): Part[] {
  const modules = shipParts(WAYFARER), hull = modules.find(module => module.slot === "hull")!, selected = WAYFARER.variants;
  return modules.filter(module => selected[module.slot as keyof typeof selected] === module.variant).flatMap(module => {
    const socket = module.slot === "hull" ? at : multiply(at, hull.sockets[module.slot]!);
    return module.build(rng(`ship:ship-part:${module.slot}:${module.variant}`)).map(part => ({ ...part, name: `${module.slot}-${part.name}`, mesh: transform(part.mesh, socket) }));
  });
}

/**
 * The hull in work in Ellis Yard's hoop (shared/depot-shape.ts YARD_HULL), nose east: the same Wayfarer, her scheme's
 * tints painted in as plain colours (the exterior pack carries no scheme), her engines cold.
 */
export function hoopWayfarer(origin: Vec3, scheme: readonly [string, string, string]): Part[] {
  const colour = { schemePrimary: scheme[0], schemeSecondary: scheme[1], schemeAccent: scheme[2] } as Record<string, string>;
  return wayfarerParts(compose(origin, yawQuat(Math.PI / 2))).map(part => {
    const name = `hoop-wayfarer-${part.name}`;
    // A cold bell's throat is sooted metal, not a dimmed glow, and casts nothing.
    if (part.name.endsWith("-exhaust")) { const { light: _, ...cold } = part; return { ...cold, name, paint: flat("slate", 0.1), occludes: true }; }
    const tint = part.paint.tint && colour[part.paint.tint];
    const paint = tint ? { ...part.paint, tint: "colour" as const, color: tint } : part.paint;
    return { ...part, name, paint, occludes: paint.family !== "emissive" };
  });
}
