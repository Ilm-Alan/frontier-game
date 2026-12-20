import { expect, test } from "bun:test";
import { zoneGeometry } from "../../src/shared/world";
import { initialMotion } from "../../src/shared/ground";

test("Mara's reading lamp supports a landing without invisible walls above its shade", () => {
  const { world, layouts } = zoneGeometry("ELLIS_YARD");
  const tea = layouts.find(({ id }) => id === "YARD_WORKSHOP")!.props.find(({ id }) => id === "yard-workshop-tea")!;
  // Mara's lamp stands 0.6 m back on her tea table's top.
  const x = tea.at[0], z = tea.at[2] - 0.6;
  // The shade's crown is 1.63 m above the deck. A body just above it must be clear,
  // including its overhanging back edge, not caught by a footprint-height wall.
  expect(world.collides([x, 1.65, z])).toBe(false);
  expect(world.clearSweep([x - 0.4, 1.8, z - 0.25], [x + 0.4, 1.8, z - 0.25])).toBe(true);

  let motion = initialMotion([x, 1.9, z]);
  motion.locomotion = "AIRBORNE";
  for (let frame = 0; frame < 120; frame++)
    motion = world.stepMovement(motion, { x: 0, z: 0, jump: false, yaw: 0 }, 1 / 120);
  expect(motion.locomotion).toBe("GROUNDED");
  expect(motion.position[1]).toBeCloseTo(1.62, 2);
  expect(world.collides(motion.position)).toBe(false);

  // Step off the lamp onto the clear end of its table.
  for (let frame = 0; frame < 180; frame++)
    motion = world.stepMovement(motion, { x: 0, z: frame < 90 ? 1.8 : 0, jump: false, yaw: 0 }, 1 / 120);
  expect(motion.position[2]).toBeGreaterThan(tea.at[2] + 0.6);
  expect(motion.position[1]).toBeCloseTo(0.84, 2);
  expect(world.collides(motion.position)).toBe(false);
});
