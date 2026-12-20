import { describe, expect, test } from "bun:test";
import { modelRotation } from "../../src/shared/collision-shapes";
import { fieldCells, pieceRotation, pieceScale, pieceSolid, WRECK_BEND, type Piece } from "../../src/shared/fields";
import { add, contact, distance, rotate, scale, type Vec3 } from "../../src/shared/flight";
import { SOL, systemWorld } from "../../src/shared/space";

const world = systemWorld(SOL);
function occupied(point: Vec3, radius = 0.8): boolean {
  let hit = false;
  world.colliders(point, radius, solid => { if (contact(point, radius, solid)) hit = true; });
  return hit;
}
const bowPoint = (point: Vec3) => add(WRECK_BEND.offset,
  rotate(modelRotation(WRECK_BEND.degrees), add(point, [0, 0, WRECK_BEND.pivot])));

describe("deployed wreck collision", () => {
  const freight = SOL.sites.find(site => site.id === "SCATTERED_FREIGHT")!;
  const at = (point: Vec3) => add(freight.position, rotate(freight.rotation, scale(point, freight.scale)));

  test("Scattered Freight's major fins and bent underside stop flight", () => {
    for (const point of [[0, 9, 20.8], [-7.794, -4.5, 20.8], [5.369, -3.1, 19.26]] as Vec3[]) {
      expect(occupied(at(point))).toBe(true);
    }
    expect(occupied(at(bowPoint([0, -4.8, -13])))).toBe(true);
    expect(occupied(at(bowPoint([5.2, 0, -11])))).toBe(true);
  });

  test("the retained hold spine, rear crown and untorn ribs stop flight", () => {
    for (const point of [[0, 4.8, 0], [1.7, 5.1, 7.6], [-5, 0, -3], [2, 4.7, 1]] as Vec3[]) {
      expect(occupied(at(point), 0.1), `retained material at ${point}`).toBe(true);
    }
    expect(occupied(at([-5, 0, -2]), 0.1)).toBe(false);
    expect(occupied(at([2, 5.1, -2]), 0.1)).toBe(false);
  });

  test("the hold, bent break mouth, inter-section gap and fin gaps remain empty", () => {
    for (const point of [[0, 0, 0], [0, 0, -9.4], [7, 3, 20], bowPoint([0, 0, -10.8])] as Vec3[]) {
      expect(occupied(at(point))).toBe(false);
    }
  });

  test("the Breakers' asymmetric bow stays on its world collider across render clocks", () => {
    const field = SOL.fields.find(field => field.id === "THE_BREAKERS")!;
    // A collidable hull with a bent bow in the Breakers' main layer, wherever the field's grid puts it.
    const bows: Piece[] = [];
    fieldCells(field, 0, field.center, field.bounds, pieces => {
      bows.push(...pieces.filter(candidate => (candidate.model === "wreck" || candidate.model === "wreck-bow") && pieceSolid(field, candidate)));
    });
    const piece = bows[0]!;
    const material = bowPoint([0, -4.8, -13]);
    const initial = add(piece.position, rotate(piece.rotation, scale(material, pieceScale(piece))));
    for (const seconds of [0, 37, 120, 480]) {
      const rotation = pieceRotation(piece, pieceSolid(field, piece), [0, 1, 0], 0.06, seconds);
      const visible = add(piece.position, rotate(rotation, scale(material, pieceScale(piece))));
      expect(distance(initial, visible)).toBeLessThan(1e-6);
      expect(occupied(visible)).toBe(true);
    }
    const rock = { ...piece, model: "rock-m-0" };
    const still = rotate(pieceRotation(rock, true, [0, 1, 0], 0.06, 0), [1, 0, 0]);
    const tumbled = rotate(pieceRotation(rock, true, [0, 1, 0], 0.06, 37), [1, 0, 0]);
    expect(distance(still, tumbled)).toBeGreaterThan(0.1);
    const decorative = pieceRotation(piece, false, [0, 1, 0], 0.06, 37);
    expect(distance(rotate(decorative, [1, 0, 0]), rotate(piece.rotation, [1, 0, 0]))).toBeGreaterThan(0.1);
  });
});
