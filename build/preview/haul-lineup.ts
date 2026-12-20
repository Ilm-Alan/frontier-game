import { compose, multiply, transform, type AssetDocument, type Part } from "../core/mesh";
import type { Mat4, Quat, Vec3 } from "../core/types";
import { CONTENT } from "../../src/shared/content";
import { generateShips } from "../ship/ship";
import { generateCargo } from "../space/cargo";

/** `parts` moved by `m`, renamed under `prefix` so copies never share an element id. */
function placed(parts: readonly Part[], m: Mat4, prefix: string): Part[] {
  return parts.map(part => ({
    ...part, name: `${prefix}:${part.name}`,
    ...(part.instances ? { instances: part.instances.map(instance => multiply(m, instance)) } : { mesh: transform(part.mesh, m) }),
  }));
}

/** The lowest point of the hull's keel amidships (|x| < 1 m, |z| < 2 m): where a load's top centre hangs. */
function keelDepth(hull: readonly Part[]): number {
  let lowest = Infinity;
  for (const { mesh } of hull)
    for (let v = 0; v < mesh.positions.length; v += 3)
      if (Math.abs(mesh.positions[v]!) < 1 && Math.abs(mesh.positions[v + 2]!) < 2) lowest = Math.min(lowest, mesh.positions[v + 1]!);
  return lowest;
}

export function haulLineup(): AssetDocument[] {
  // The starter ship as the client draws it: its part roots (content/ships.ts WAYFARER `parts`).
  const roots = new Set(Object.entries(CONTENT.ships.WAYFARER!.parts).map(([slot, variant]) => `ship-part:${slot}:${variant}`));
  const modules = generateShips().filter(doc => doc.root !== undefined && roots.has(doc.root));
  const ship = modules.flatMap(doc => doc.parts);
  const keel = keelDepth(modules.find(doc => doc.root?.startsWith("ship-part:hull:"))!.parts);
  const loads = generateCargo();
  const cargo = loads.flatMap((load, i) => {
    const x = (i - 1) * 16;
    return [...placed(ship, compose([x, 0, 0]), `ship-${i}`), ...placed(load.parts, compose([x, keel, 0] as Vec3), `load-${i}`)];
  });
  const over: Quat = [0, 0, 1, 0];
  const under = loads.flatMap((load, i) => placed(load.parts, compose([(i - 1) * 4, 1.2, 0], over), `load-${i}`));
  return [
    { id: "dev-haul-lineup", root: "cargo", anchors: [], dark: true, parts: cargo },
    { id: "dev-haul-lineup", root: "cargo-belly", anchors: [], dark: true, parts: placed(cargo, compose([0, 0, 0], over), "belly") },
    { id: "dev-haul-lineup", root: "cargo-under", anchors: [], dark: true, parts: under },
  ];
}
