import { expect, test } from "bun:test";
import { stationLightField } from "../../src/client/view/light-field";
import { CONTENT } from "../../src/shared/content";
import { AIR_BOXES } from "../../src/engine/light-field";
import { ROOM_AIR } from "../../src/shared/look";
import { ZONE_LAYOUTS } from "../../src/shared/world";

test("a hazy room's air fills that room and no other place", () => {
  for (const zone of Object.values(CONTENT.zones)) {
    const hazy = new Set(Object.keys(zone.presentation.light.air ?? {})), boxes = stationLightField(zone.id).air?.boxes ?? [];
    for (const { id, floor, ceiling } of zone.layout) {
      // The place's middle, at a standing eye's height.
      const middle = [(floor.minX + floor.maxX) / 2, floor.y + Math.min(1.6, ceiling / 2), (floor.minZ + floor.maxZ) / 2];
      const holding = boxes.filter(box => middle.every((v, k) => v > box.min[k]! && v < box.max[k]!));
      expect([zone.id, id, holding.length]).toEqual([zone.id, id, hazy.has(id) ? 1 : 0]);
      if (hazy.has(id)) expect(holding[0]!.density).toBeGreaterThan(0);
    }
  }
});

test("every zone has its light field, with no more hazy rooms than a field holds (view/light-field.ts)", () => {
  for (const zone of Object.values(CONTENT.zones)) {
    expect([zone.id, ZONE_LAYOUTS[zone.id] === zone.layout]).toEqual([zone.id, true]);
    const hazy = zone.layout.filter(({ id }) => ROOM_AIR[id as keyof typeof ROOM_AIR]).length;
    expect([zone.id, hazy <= AIR_BOXES]).toEqual([zone.id, true]);
  }
});
