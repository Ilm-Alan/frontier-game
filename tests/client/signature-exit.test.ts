import { describe, expect, test } from "bun:test";
import { volumesExit } from "../../src/client/space/signature-fx";
import type { Vec3 } from "../../src/shared/flight";
import type { SpaceVolume } from "../../src/shared/protocol/space";
import { spaceAttackContains } from "../../src/shared/space-attacks";

const sphere = (center: Vec3, radius: number): SpaceVolume => ({ shape: "SPHERE", center, radius, resolvesAt: 0 });
const corridor = (from: Vec3, to: Vec3, radius: number): SpaceVolume => ({ shape: "CORRIDOR", from, to, radius, resolvesAt: 0 });
const SHIP = 3;

describe("the way out of warned volumes", () => {
  test("out of one sphere: straight off its centre, to its edge grown by the ship", () => {
    const out: Vec3 = [0, 0, 0];
    expect(volumesExit([sphere([0, 0, 0], 50)], 1, [10, 0, 0], SHIP, out)).toBeCloseTo(43, 2);
    expect(out[0]).toBeCloseTo(53, 2);
  });
  test("out of a corridor: square off its length", () => {
    const out: Vec3 = [0, 0, 0];
    expect(volumesExit([corridor([0, 0, 0], [0, 0, 500], 40)], 1, [0, 5, 200], SHIP, out)).toBeCloseTo(38, 2);
    expect(out[2]).toBeCloseTo(200, 2);
  });
  test("never into a neighbour: the nearest point clear of every volume, judged as the server judges", () => {
    // Inside a blast just short of a second one beside it: its own nearest way out leads into the neighbour.
    const volumes = [sphere([0, 0, 0], 50), sphere([90, 0, 0], 50)];
    const out: Vec3 = [0, 0, 0];
    const metres = volumesExit(volumes, 2, [20, 0, 0], SHIP, out);
    expect(metres).toBeGreaterThan(0);
    for (const volume of volumes) expect(spaceAttackContains(volume, out, SHIP)).toBe(false);
    expect(metres).toBeLessThan(70);
  });
  test("clear of all: nothing to go", () => {
    expect(volumesExit([sphere([0, 0, 0], 50)], 1, [100, 0, 0], SHIP, [0, 0, 0])).toBe(0);
  });
});
