import { expect, test } from "bun:test";
import { namedTarget } from "../../src/client/hud/targeting";

const at = (id: string, name: string, x: number) => ({ id, name, position: [x, 0, 0] as [number, number, number] });
const HERE: [number, number, number] = [0, 0, 0];

test("/target picks the nearest whose name starts with what was typed, whatever its case", () => {
  const field = [at("far", "Feral Harvester", 40), at("near", "Feral Harvester", 12), at("oda", "Oda Pettibone", 3)];
  expect(namedTarget(field, HERE, "feral")).toBe("near");
  expect(namedTarget(field, HERE, "  FER ")).toBe("near");
  expect(namedTarget(field, HERE, "oda p")).toBe("oda");
});

test("a name's start beats a later word's, however far; a later word still finds a name nothing starts with", () => {
  const tube = [at("jack", "Threshing Jack", 5), at("jackal", "Jackal", 60)];
  expect(namedTarget(tube, HERE, "jack")).toBe("jackal");
  expect(namedTarget([tube[0]!], HERE, "jack")).toBe("jack");
});

test("blank text or a name nobody near has picks nobody", () => {
  const field = [at("oda", "Oda Pettibone", 3)];
  expect(namedTarget(field, HERE, "   ")).toBeNull();
  expect(namedTarget(field, HERE, "pim")).toBeNull();
  expect(namedTarget(field, HERE, "ttibone")).toBeNull();
});
