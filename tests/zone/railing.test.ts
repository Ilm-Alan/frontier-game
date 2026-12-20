import { expect, test } from "bun:test";
import { createNavigation } from "../../src/shared/navigation";
import { lineOfSight } from "../../src/shared/rules";
import { createWorld, initialMotion } from "../../src/shared/ground";

test("visual railings allow shots and stop walking; a player jumps onto one and over it", () => {
  const world = createWorld([
    { id: "rail-deck", center: [200, 16.75, 200], size: [12, 0.5, 12], kind: "FLOOR" },
    { id: "rail", center: [200, 17.55, 200], size: [10, 1.1, 0.2], kind: "RAILING" },
  ]);
  const { collides, groundHeight, stepMovement, index: collisionIndex } = world;
  const { walkable } = createNavigation(() => world.index);
  expect(lineOfSight([200, 17.8, 198], [200, 17.8, 202], collisionIndex)).toBe(true);
  expect(walkable([200, 17, 200])).toBe(false);
  expect(collides([200, 17.8, 200])).toBe(true);
  expect(collides([200, 18.1, 200])).toBe(false);
  expect(groundHeight([200, 19, 200])).toBe(18.1);
  for (const jump of [false, true]) {
    let motion = initialMotion([200, 17, 198]);
    for (let frame = 0; frame < 120; frame++) {
      motion = stepMovement(motion, { x: 0, z: 7.5, yaw: 0, jump: jump && frame === 0 }, 1 / 120);
      expect(collides(motion.position)).toBe(false);
    }
    if (jump) expect(motion.position[2]).toBeGreaterThan(200.4);
    else expect(motion.position[2]).toBeLessThan(199.6);
    expect(motion.position[1]).toBeCloseTo(17);
  }
});
