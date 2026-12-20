import { expect, test } from "bun:test";
import { autorunNext } from "../../src/client/input/autorun";

test("cancellation wins over toggling and never resumes when the block clears", () => {
  for (const toggle of [false, true]) {
    const stopped = autorunNext(true, toggle, true);
    expect(stopped).toBe(false);
    expect(autorunNext(stopped, false, false)).toBe(false);
    expect(autorunNext(stopped, true, false)).toBe(true);
  }
});
