import { expect, test } from "bun:test";
import { FAINT_CELLS, FAINT_STARS, readFaintStars } from "../../src/shared/sky-data";

test("a faint catalogue whose counts and stars disagree is refused", () => {
  const header = 16 + Math.ceil(FAINT_CELLS / 4) * 4;
  const bytes = new ArrayBuffer(header + 8);
  new Uint32Array(bytes, 0, 2).set([2, FAINT_STARS.cells]);
  new Uint8Array(bytes, 16, 1)[0] = 1;
  expect(() => readFaintStars(bytes)).toThrow("do not fill");
});
