import { expect, test } from "bun:test";
import type { CrossSection, Manifold } from "manifold-3d";
import { manifold, withManifoldScope } from "../../build/core/manifold";

const deleted = (native: Manifold | CrossSection): boolean => Reflect.apply(Reflect.get(native, "isDeleted"), native, []);

test("nested scopes preserve borrowed handles, accept explicit deletes, and clean up ordinary exceptions", () => {
  const { Manifold } = manifold();
  let outer!: Manifold, inner!: Manifold;
  withManifoldScope(() => {
    outer = Manifold.cube();
    expect(() => withManifoldScope(() => {
      inner = outer.translate([2, 0, 0]);
      const explicit = Manifold.sphere(0.1, 8);
      explicit.delete();
      throw new Error("bad authored geometry");
    })).toThrow("bad authored geometry");
    expect(deleted(inner)).toBe(true);
    expect(deleted(outer)).toBe(false);
    expect(outer.status()).toBe("NoError");
  });
  expect(deleted(outer)).toBe(true);
});

