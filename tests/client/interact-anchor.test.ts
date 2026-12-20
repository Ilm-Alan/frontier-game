import { expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { interactableFocus, zoneGeometry, ZONE_LAYOUTS } from "../../src/shared/world";
import { provideGrounds } from "../harness/ground";

/** How far a mark may stand off the nearest prop solid and still read as on it, metres. */
const ON_PROP = 0.1;

test("every interactable in every zone is marked and worked on its prop's surface: never buried, never floating", async () => {
  await provideGrounds();
  for (const zone of Object.values(CONTENT.zones)) {
    if (!ZONE_LAYOUTS[zone.id]) continue;
    const props = zoneGeometry(zone.id).boxes.filter(box => box.kind !== "FLOOR" && box.kind !== "CEILING" && box.kind !== "WALL");
    for (const object of zone.interactables) {
      const focus = interactableFocus(zone.id, object);
      // How far outside each solid the mark stands (negative: inside), its deepest axis deciding.
      const gaps = props.map(box => Math.max(...[0, 1, 2].map(k => Math.abs(focus[k]! - box.center[k]!) - box.size[k]! / 2)));
      expect({ id: object.id, buried: gaps.some(gap => gap < 0) }).toEqual({ id: object.id, buried: false });
      expect(Math.min(...gaps), object.id).toBeLessThanOrEqual(ON_PROP);
    }
  }
});

test("every world change on open ground rests on or in something standing there, never on ground anyone walks", async () => {
  await provideGrounds();
  for (const zone of Object.values(CONTENT.zones)) {
    if (zone.layout.length) continue;
    const solids = zoneGeometry(zone.id).boxes.filter(box => box.kind === "WALL" || box.kind === "FIXTURE");
    for (const change of zone.worldChanges ?? []) {
      const [x, y, z] = change.position;
      const rests = solids.some(({ center, size }) => y >= center[1] - size[1] / 2 - 0.02 && y <= center[1] + size[1] / 2 + 0.02
        && Math.abs(x - center[0]) <= size[0] / 2 && Math.abs(z - center[2]) <= size[2] / 2);
      expect({ id: change.id, rests }).toEqual({ id: change.id, rests: true });
    }
  }
});
