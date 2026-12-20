// What frames, prompts or targets show never moves another surface, checked by perturbing one thing at a time. The gate
// sweeps every gallery fixture on the ground, aboard and at other sizes; this sweeps the helm's full layout, which it does not.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { launchFit, type Fit } from "./fit";
import { pageTimeouts } from "../harness/dom";
import { describeViolation, installProbe, QUICK, sweep } from "./stability";

pageTimeouts();
let fit: Fit, page: Page;
beforeAll(async () => {
  fit = await launchFit();
  page = fit.page;
  await installProbe(page);
});
afterAll(async () => {
  await page?.close();
  fit?.server.stop(true);
});

for (const [variant, fixtures] of QUICK) {
  test(`${variant.name}: ${fixtures.join(", ")} keep every other region where it stands while one thing changes`, async () => {
    const found = await sweep(page, variant, fixtures);
    // A violation the HUD has today is listed in ALLOWED with its reason; any other is a region that moved, appeared or vanished.
    expect(found.filter(violation => violation.allowed < 0).map(describeViolation)).toEqual([]);
  });
}
