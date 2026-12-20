// Faraday's authored orbital solids and window lights, independent of the ground-only window pack.
// The orbital station is built in three parts: the wheel (faraday-wheel.ts), the docking deck (faraday-dock.ts), and
// the hub and spine with the station's work on it (faraday-spine.ts), from the shared kit (faraday-kit.ts).
import type { AssetDocument, Part } from "../core/mesh";
import { withManifoldScope } from "../core/manifold";
import { Assembly } from "./faraday-kit";
import { buildDock } from "./faraday-dock";
import { buildSpine } from "./faraday-spine";
import { buildWheel } from "./faraday-wheel";

/** The authored orbital hull and glazing share the exterior safety gate. */
export function generateExterior(): AssetDocument[] {
  const exterior = new Assembly(), glazing = new Assembly();
  withManifoldScope(() => buildWheel(exterior, glazing));
  withManifoldScope(() => buildDock(exterior, glazing));
  withManifoldScope(() => buildSpine(exterior, glazing));
  const orbitalSolids = new Assembly();
  orbitalSolids.bodies.push(...exterior.bodies, ...glazing.bodies);
  orbitalSolids.check();
  const document = (root: string, parts: Part[]): AssetDocument => ({ id: "station-exterior", root, anchors: [], dark: true, rays: false, parts });
  return [document("station-exterior", exterior.parts), document("station-glazing", glazing.parts)];
}
