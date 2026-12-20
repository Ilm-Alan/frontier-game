import { expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { ASSETS } from "../../build/registry";
import { buildRoom, type RoomRecipe } from "../../build/station/room";
import { PROPS } from "../../build/station/props";
import { PROP_FILES } from "../../build/station/prop-files";
import { drawnLayouts, fenceLayouts, fenceWindowLayouts, placedKinds } from "../../build/station/reads";
import { PROP_KINDS } from "../../src/shared/prop-kinds";
import { ALL_LAYOUTS } from "../../src/shared/world";

const ROOT = resolve(import.meta.dir, "../..");
const FARADAY = "FARADAY_STATION";
const layout = (id: string) => ALL_LAYOUTS.find(candidate => candidate.id === id)!;

test("a room's pack draws its own layout and the links that name it", () => {
  expect(drawnLayouts(FARADAY, "TRANSFER_PASSAGE").map(each => each.id)).toEqual(["TRANSFER_PASSAGE", "transfer-berth"]);
  expect(drawnLayouts(FARADAY, "OBSERVATION").map(each => each.id), "a link a door opens onto is not drawn with the room").toEqual(["OBSERVATION"]);
  expect(placedKinds(FARADAY, "TRANSFER_PASSAGE"), "the link's props count").toEqual(["bench", "planter", "rail", "tree"]);
});

test("an asset that draws a link its layouts do not give it, or leaves one out, fails", () => {
  expect(() => buildRoom([{ layout: "TRANSFER_PASSAGE" } as RoomRecipe])).toThrow("transfer-berth");
  expect(() => buildRoom([{ layout: "TRANSFER_PASSAGE" }, { layout: "arrival-court" }] as RoomRecipe[])).toThrow("arrival-court");
});

test("while a room generates, the other layouts' props, walls and routes are unreadable, and its own are not", () => {
  const unfence = fenceLayouts(FARADAY, "TRANSFER_PASSAGE");
  try {
    expect(() => layout("ARRIVALS").props).toThrow("does not cover the props of the ARRIVALS layout");
    expect(() => layout("OBSERVATION").walls).toThrow("OBSERVATION");
    // What plating reads of every layout stays readable, and the room's own layouts whole.
    expect(layout("ARRIVALS").ceiling).toBeGreaterThan(0);
    expect(layout("ARRIVALS").floor.maxX).toBeGreaterThan(layout("ARRIVALS").floor.minX);
    expect(layout("transfer-berth").props.length).toBeGreaterThan(0);
    expect(layout("TRANSFER_PASSAGE").walls.north).toBeDefined();
  } finally { unfence(); }
  expect(layout("ARRIVALS").props.length).toBeGreaterThan(0);
  expect(Object.keys(layout("ARRIVALS"))).toContain("props");
});

test("while the ground-window dressing generates, no layout's props or routes are readable, and its walls and windows are", () => {
  const unfence = fenceWindowLayouts(FARADAY);
  try {
    expect(() => layout("ARRIVALS").props).toThrow("station-windows");
    expect(() => layout("OBSERVATION").routes).toThrow("OBSERVATION");
    expect(layout("OBSERVATION").walls.north.windows).toBeDefined();
  } finally { unfence(); }
  expect(layout("ARRIVALS").props.length).toBeGreaterThan(0);
});

test("two rooms generate in one process, each under its own fence, and a fence leaves nothing behind", async () => {
  for (const id of ["room-transfer-passage", "room-arrivals"]) {
    const source = ASSETS.find(asset => (asset.id as string) === id)!;
    const output = await source.generate();
    expect(String(("id" in output ? output : output[0]!).id)).toBe(id);
  }
  expect(layout("ARRIVALS").props.length).toBeGreaterThan(0);
});

test("each kind's builder is made in the file the registry's table names", async () => {
  for (const kind of PROP_KINDS) {
    const module = await import(join(ROOT, PROP_FILES[kind])) as Record<string, unknown>;
    expect(Object.values(module), kind).toContain(PROPS[kind]);
  }
});
