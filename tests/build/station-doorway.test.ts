import { expect, test } from "bun:test";
import type { MeshData } from "../../build/core/mesh";
import { wallShell } from "../../build/station/kit";
import { planWall } from "../../build/station/wall-plan";
import { BEVEL } from "../../build/station/rooms/common";
import { WALL } from "../../build/station/wall";
import { WORLD_ID, ZONE_LAYOUTS } from "../../src/shared/world";

/** The hub zone's rooms and links. */
const STATION_LAYOUTS = ZONE_LAYOUTS[WORLD_ID]!;

/** Whether a room-facing triangle covers a point on a constant-x jamb. */
function coversJamb(mesh: MeshData, x: number, y: number, z: number, facing: number): boolean {
  const p = mesh.positions, indices = mesh.indices;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3, b = indices[i + 1]! * 3, c = indices[i + 2]! * 3;
    if ([a, b, c].some(v => Math.abs(p[v]! - x) > 1e-5)) continue;
    const by = p[b + 1]! - p[a + 1]!, bz = p[b + 2]! - p[a + 2]!;
    const cy = p[c + 1]! - p[a + 1]!, cz = p[c + 2]! - p[a + 2]!;
    const area = by * cz - bz * cy;
    if (area * facing <= 1e-9) continue;
    const dy = y - p[a + 1]!, dz = z - p[a + 2]!;
    const u = (dy * cz - dz * cy) / area, v = (by * dz - bz * dy) / area;
    if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) return true;
  }
  return false;
}

test("Observation's flush doorway jamb closes the return without covering the passage", () => {
  const layout = STATION_LAYOUTS.find(room => room.id === "OBSERVATION")!;
  const spec = { every: 4.5, pier: WALL.pier, spring: 5.45, base: 2, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL };
  const plan = planWall(layout, "south", spec), mesh = wallShell(plan, spec, layout.ceiling);
  const door = plan.doors[0]!;
  for (const y of [0.1, 2.5, door.height - 0.1]) {
    for (const depth of [0.01, BEVEL / 2, BEVEL - 0.01]) {
      expect(coversJamb(mesh, door.from, y, layout.floor.maxZ + depth, 1)).toBe(true);
      expect(coversJamb(mesh, door.from + 0.1, y, layout.floor.maxZ + depth, 1)).toBe(false);
    }
  }
});
