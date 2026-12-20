import { expect, test } from "bun:test";
import { shouldRepaint } from "../../src/client/view/screen-life";

test("a screen repaints only when it is due, on screen and facing the eye, so an unseen one costs nothing", () => {
  const fresh = 0, now = 1;
  expect(shouldRepaint(now, fresh, { visible: true, facing: true })).toBe(true);
  expect(shouldRepaint(now, fresh, { visible: false, facing: true })).toBe(false);
  expect(shouldRepaint(now, fresh, { visible: true, facing: false })).toBe(false);
  expect(shouldRepaint(now, now, { visible: true, facing: true })).toBe(false);
});
