import { describe, expect, test } from "bun:test";
import { pictureFit, picturePage } from "../../src/client/view/screens";
import { PLACEMENT_CAPS } from "../../src/shared/interior";
import { SCREEN_PAINTINGS, SCREEN_PICTURES, SCREEN_SHEET_LAYERS } from "../../src/shared/screens";

describe("the screens sheet", () => {
  test("the most picture-heavy cabin within the caps fits: a page a picture, whatever shows it", () => {
    // Every piece the ship holds a console of several screens, each showing a picture's panel at a size of its own:
    // between them every picture, every panel and many shapes.
    const pictures = Object.entries(SCREEN_PICTURES), pages = new Set<string>();
    let screen = 0;
    for (let piece = 0; piece < PLACEMENT_CAPS.ship; piece++) {
      for (let k = 0; k < 6; k++, screen++) {
        const [id, picture] = pictures[screen % pictures.length]!, panels = Math.max(1, picture.panels?.length ?? 0);
        const width = 0.2 + (screen % 7) * 0.3, height = 0.15 + (screen % 5) * 0.2, designHeight = Math.round((1024 * height) / width);
        const { window: [u0, v0, u1, v1] } = pictureFit(picture, screen % panels, 1024, designHeight);
        pages.add(picturePage(id));
        if (picture.sweep) pages.add("sweep");
        // Its window lies on the page and keeps the screen's shape (the page is the painting stretched square).
        for (const uv of [u0, v0, u1, v1]) expect(uv).toBeGreaterThanOrEqual(-1e-9), expect(uv).toBeLessThanOrEqual(1 + 1e-9);
        const [pw, ph] = SCREEN_PAINTINGS[picture.painting];
        expect(((u1 - u0) * pw) / ((v1 - v0) * ph)).toBeCloseTo(1024 / designHeight, 3);
      }
    }
    expect(pages.size).toBeLessThanOrEqual(SCREEN_SHEET_LAYERS);
  });
});
