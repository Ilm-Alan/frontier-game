// `space-motion`: every station's and landmark's moving parts (shared/station-motion.ts), each its own root built in
// its structure's axes where it rests, so flight can turn and shift it on the server clock. Their builders live with
// the structures they belong to.
import type { AssetDocument, Part } from "../core/mesh";
import { withManifoldScope } from "../core/manifold";
import { MOTION_PACK, MOVING_PARTS, motionRoot } from "../../src/shared/station-motion";
import { Assembly, PAINT } from "./faraday-kit";
import { faradayMovers } from "./faraday-spine";
import { changingWindowPane, changingWindows } from "./faraday-wheel";
import { worksMovers } from "./depot-works";
import { yardMovers } from "./depot-yard";
import { landmarkMovers } from "./landmarks";

function wheelWindows(): { id: string; parts: Part[] }[] {
  return changingWindows().map((w, n) => {
    const a = new Assembly();
    a.add(`changing-window-${n}`, changingWindowPane(w), PAINT.window);
    return { id: `faraday:window-${n}`, parts: a.parts };
  });
}

export function generateMotion(): AssetDocument[] {
  const movers = withManifoldScope(() => [...faradayMovers(), ...wheelWindows(), ...worksMovers(), ...yardMovers(), ...landmarkMovers()]);
  const built = new Set(movers.map(mover => mover.id));
  const missing = MOVING_PARTS.filter(part => !built.has(part.id)).map(part => part.id);
  if (missing.length) throw new Error(`space-motion: no geometry for ${missing.join(", ")}`);
  // A `lit` mover keeps its emitters' light (a flood carried on a trolley, a welder's arc): it moves and dims with its part.
  return movers.map(({ id, parts, lit }: { id: string; parts: Part[]; lit?: true }) =>
    ({ id: MOTION_PACK, root: motionRoot(id), anchors: [], ...(lit ? {} : { dark: true as const }), rays: false, parts }));
}
