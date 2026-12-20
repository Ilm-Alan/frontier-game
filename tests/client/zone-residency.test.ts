import { expect, test } from "bun:test";
import { zoneRelease } from "../../src/client/view/zone-residency";

test("the helm and the cabin keep no zone, and the renderer's bake goes with the last one", () => {
  expect(zoneRelease(["FARADAY_STATION", "ELLIS_YARD"], null)).toEqual({ leave: ["FARADAY_STATION", "ELLIS_YARD"], bake: true });
});

test("re-entering the resident zone, or leaving nothing resident, releases nothing", () => {
  expect(zoneRelease(["FARADAY_STATION"], "FARADAY_STATION")).toEqual({ leave: [], bake: false });
  expect(zoneRelease([], "FARADAY_STATION")).toEqual({ leave: [], bake: false });
});

test("a resident zone that is shown keeps the bake it lights again, while a stale neighbour goes", () => {
  expect(zoneRelease(["ELLIS_YARD", "FARADAY_STATION"], "FARADAY_STATION")).toEqual({ leave: ["ELLIS_YARD"], bake: false });
});
