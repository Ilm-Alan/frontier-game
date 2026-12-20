import { expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { inRoom } from "../../src/shared/cabin-walk";
import { inWorld } from "../../src/shared/boom-eye";
import { defaultStyle, interiorLayout, starterInterior, stylePlacements, type ShipInterior } from "../../src/shared/interior";
import { cabinCameraSpace } from "../../src/shared/space";
import { cabinRoute } from "./cabin-route";

const distanceToBox = (x: number, z: number, box: readonly number[]) =>
  Math.hypot(Math.max(box[0]! - x, 0, x - box[2]!), Math.max(box[1]! - z, 0, z - box[3]!));

const designs = Object.values(CONTENT.rooms);
const helms = designs.filter(design => design.role === "HELM");
/** A helm design alone at the origin, furnished in its default style: its helm, its transporter, its furniture. */
const styled = (design: string): ShipInterior => ({ ...starterInterior(), rooms: [{ design, placement: { position: [0, 0], rotation: 0 } }], placements: stylePlacements(design, defaultStyle(design)) });

for (const helm of helms) {
  test(`${helm.id}: the arrival disk sits in the cabin clear of its furniture, rugs and pieces, off the door lane`, () => {
    const { cabin, placed } = interiorLayout(styled(helm.id)), [x, , z] = cabin.pad;
    const radius = helm.source ? 0.56 : 0.62;
    expect(inRoom(cabin.rooms[0]!, x, z, radius + 0.1)).toBe(true);
    for (const piece of cabin.furniture) expect(distanceToBox(x, z, piece.box)).toBeGreaterThan(radius + 0.1);
    // A full walking lane remains through the aft socket; the disk is beside it, not in its mouth.
    expect(Math.abs(x)).toBeGreaterThan(radius + 0.5);
    for (const each of placed) if (each.item.mount === "FLOOR" && each.item.role !== "TRANSPORTER")
      expect(Math.hypot(x - each.position[0], z - each.position[2]), each.item.id).toBeGreaterThan(radius + 0.2);
  });
}

for (const helm of helms) {
  test(`${helm.id}: the pilot walks from the pad to the helm, the camera's boom whole behind them there, its seats facing fore ahead of the helm point`, () => {
    const { cabin } = interiorLayout(styled(helm.id)), route = cabinRoute(cabin, [...cabin.pad], [...cabin.helm]);
    expect(route.length).toBeGreaterThan(1);
    expect(inWorld(cabinCameraSpace(cabin).bounds, [cabin.helm[0], cabin.floor + 3.2, cabin.helm[2] - 4.5])).toBe(true);
    const seats = cabin.furniture.filter(f => f.kind === "HELM_SEAT");
    expect(seats.length).toBeGreaterThan(0);
    for (const item of seats) {
      expect(item.face).toBe("FORE");
      expect(item.role).toBe("HELM");
      expect(item.box[1]).toBeGreaterThan(cabin.helm[2]);
    }
  });
}
