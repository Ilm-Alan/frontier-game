import { createWorld, type GroundWorld } from "../../src/shared/ground";
import type { ZoneSpace } from "../../src/server/zone/sight";

/** A flat 240 m floor split into two spaces, with a wall, a crate and a box: geometry for AI unit tests, passed to `worldFor(zone, flatGeometry())`. */
export function flatGeometry(): { ground: GroundWorld; spaces: readonly ZoneSpace[] } {
  return {
    ground: createWorld([
      { id: "test-floor", kind: "FLOOR", center: [0, -0.25, 0], size: [240, 0.5, 240] },
      { id: "test-wall", kind: "WALL", center: [16, 2, 0], size: [2, 4, 8] },
      { id: "test-crate", kind: "FIXTURE", center: [5, 0.5, 12], size: [2, 1, 2] },
      { id: "test-box", kind: "WALL", center: [-20, 2, 10], size: [4, 4, 4] },
    ]),
    spaces: [
      { floor: { minX: -120, maxX: 0, minZ: -120, maxZ: 120, y: 0 } },
      { floor: { minX: 0, maxX: 120, minZ: -120, maxZ: 120, y: 0 } },
    ],
  };
}
