import { expect, test } from "bun:test";
import { defaultBindings, held, setBindings, touchCode } from "../../src/client/input/bindings";
import { stickWays } from "../../src/client/input/touch";

const ways = (x: number, y: number) => Object.entries(stickWays(x, y)).filter(([, on]) => on).map(([way]) => way).sort();

test("the touch stick rests in its middle and holds eight ways, the diagonals two keys at once", () => {
  // At rest, and a thumb barely off the middle, nothing is held.
  expect(ways(0, 0)).toEqual([]);
  expect(ways(0.2, -0.2)).toEqual([]);
  // The four ways (y grows down the screen).
  expect(ways(0, -1)).toEqual(["up"]);
  expect(ways(0, 1)).toEqual(["down"]);
  expect(ways(-1, 0)).toEqual(["left"]);
  expect(ways(1, 0)).toEqual(["right"]);
  // A diagonal holds both of its neighbours, anywhere in its 45° wedge; just inside a neighbour's wedge, one.
  expect(ways(0.7, -0.7)).toEqual(["right", "up"]);
  expect(ways(-0.5, 0.5)).toEqual(["down", "left"]);
  const at = (degrees: number) => ways(Math.sin(degrees * Math.PI / 180), -Math.cos(degrees * Math.PI / 180));
  expect([at(20), at(25), at(65), at(70)]).toEqual([["up"], ["right", "up"], ["right", "up"], ["right"]]);
  // Never opposite ways together.
  for (let degrees = 0; degrees < 360; degrees += 5) {
    const now = stickWays(Math.sin(degrees * Math.PI / 180), -Math.cos(degrees * Math.PI / 180));
    expect(now.up && now.down || now.left && now.right).toBe(false);
  }
});

test("an action is held by its touch control as by its key, and neither's release lets go of the other's hold", () => {
  setBindings(defaultBindings());
  const keys = new Set<string>();
  expect(held(keys, "moveForward")).toBe(false);
  keys.add(touchCode("moveForward"));
  expect(held(keys, "moveForward")).toBe(true);
  keys.add("KeyW");
  keys.delete(touchCode("moveForward"));
  expect(held(keys, "moveForward")).toBe(true);
  keys.delete("KeyW");
  expect(held(keys, "moveForward")).toBe(false);
  // An unbound action still answers its touch control.
  keys.add(touchCode("ability13"));
  expect(held(keys, "ability13")).toBe(true);
});
