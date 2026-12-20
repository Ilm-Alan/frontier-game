import { expect, test } from "bun:test";
import { nearestCabinTarget } from "../../src/client/cabin-target";
import { starterInterior, type ShipInterior } from "../../src/shared/interior";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import { INTERIOR_FLOOR } from "../../src/shared/room-kit";
import { cabinOf } from "../../src/shared/space";

/** The starter cabin with its arcade cabinet carried to deck point (x, z). */
function cabinetAt(x: number, z: number): ShipInterior {
  const interior = starterInterior();
  return { ...interior, placements: interior.placements.map(p => p.id === "arcade" ? { ...p, at: [x, z] as [number, number] } : p) };
}
const deck = (x: number, z: number): Vec3 => [x, INTERIOR_FLOOR, z];

test("a cabinet set within the pad's reach answers the key to a captain standing at it", () => {
  const interior = cabinetAt(-0.4, 5.05), pad = cabinOf(interior).pad;
  expect(Math.hypot(0.4 - pad[0], 5.05 - pad[2])).toBeLessThan(3);
  expect(nearestCabinTarget(interior, deck(0.4, 5.05), false, [])).toEqual({ kind: "ARCADE", game: "ROCK_CRACKER" });
  expect(nearestCabinTarget(interior, deck(pad[0], pad[2]), false, [])).toEqual({ kind: "PAD" });
  // A derelict's pad never beams, so the cabinet is all there is.
  expect(nearestCabinTarget(interior, deck(pad[0] - 0.6, pad[2]), true, [])).toEqual({ kind: "ARCADE", game: "ROCK_CRACKER" });
});

test("a pet beside the console never takes the key from the helm", () => {
  const interior = starterInterior(), helm = cabinOf(interior).helm, at = deck(helm[0], helm[2] - 1);
  const pet = { kind: "PET" as const, pet: { name: "Mara" } as never, motion: { position: at } as never };
  expect(nearestCabinTarget(interior, at, false, [pet])).toEqual({ kind: "HELM" });
  expect(nearestCabinTarget(interior, deck(-1, 7), false, [{ ...pet, motion: { position: deck(-1, 7.3) } as never }])).toEqual({ kind: "PET", name: "Mara" });
});
