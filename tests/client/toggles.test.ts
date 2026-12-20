import { expect, test } from "bun:test";
import { toggleNext } from "../../src/client/input/toggles";

test("walking toggles on initial presses and remains latched across repeat, release and idle", () => {
  let walking = toggleNext(false, true, false);
  expect(walking).toBe(true);
  walking = toggleNext(walking, true, true);
  walking = toggleNext(walking, false, false);
  expect(walking).toBe(true);
  expect(toggleNext(walking, true, false)).toBe(false);
});
