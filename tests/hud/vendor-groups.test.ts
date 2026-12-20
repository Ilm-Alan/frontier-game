import { expect, test } from "bun:test";
import { vendorGroup } from "../../src/client/hud/vendor";
import { CONTENT } from "../../src/shared/content";

test("every item a vendor stocks is listed under a panel group", () => {
  const unlisted = Object.values(CONTENT.vendors).flatMap(vendor => vendor.stock
    .filter(id => { const item = CONTENT.items[id]; return !item || !vendorGroup(item); })
    .map(id => `${vendor.id}: ${id}`));
  expect(unlisted).toEqual([]);
});
