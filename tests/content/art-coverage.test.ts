import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { PAINTINGS_DIR } from "../../build/client/paintings";
import { MARK } from "../../build/client/raster";

// Every painting the content shows is the content gate's to require (tools/lib/content-integration.ts); these are the
// paintings no content names.
describe("painted art", () => {
  test("the app mark has its painting and provenance", () => {
    expect([`${PAINTINGS_DIR}/${MARK}.png`, `${PAINTINGS_DIR}/${MARK}.png.json`].filter(file => !existsSync(file))).toEqual([]);
  });
  test("sidecars cite no git-ignored location, and every assets/reference/ file they cite exists", () => {
    const cited: [string, string][] = [];
    const visit = (file: string, value: unknown, key = "") => {
      if (Array.isArray(value)) value.forEach(item => visit(file, item, key));
      else if (value && typeof value === "object") for (const [k, item] of Object.entries(value)) visit(file, item, k);
      else if (typeof value === "string" && (key === "path" || key === "original")) cited.push([file, value]);
    };
    for (const name of readdirSync("assets", { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".json")))
      visit(name, JSON.parse(readFileSync(`assets/${name}`, "utf8")));
    const ignored = /^(?:\/.*\/frontier\/)?(?:\.local|\.generated|state|dist)\//;
    expect(cited.filter(([, path]) => (ignored.test(path) && !path.startsWith("/")) || (path.startsWith("assets/reference/") && !existsSync(path)))
      .map(([file, path]) => `${file}: ${path}`)).toEqual([]);
  });
});
