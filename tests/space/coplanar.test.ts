// The z-fighting check the homes, the station's rooms and its exterior are generated under: one plane drawn twice where
// it can be seen fails; faces touching back to back, patches hidden by a solid in front of them or where the caller
// says no eye reaches, and real offsets pass.
import { expect, test } from "bun:test";
import { coplanarOverlaps, type Body } from "../../build/core/coplanar";
import { manifold, toMesh, withManifoldScope } from "../../build/core/manifold";
import { Rig, warningPlate } from "../../build/station/rigging";
import { Kit, rigInto } from "../../build/space/depot-kit";
import { Assembly } from "../../build/space/faraday-kit";

const cube = (name: string, min: [number, number, number], max: [number, number, number]): Body => {
  const { Manifold } = manifold();
  return { name, mesh: toMesh(Manifold.cube([max[0] - min[0], max[1] - min[1], max[2] - min[2]]).translate(min)), closed: true };
};
const pairs = (bodies: Body[]) => coplanarOverlaps(bodies).map(({ a, b }) => [a, b]);

test("a door's frame lining the wall's reveal fights it; the wall cut back under the frame does not", () => {
  // The wall ends in its reveal at x 1, the doorway beyond; the frame's jamb, 3 cm proud each side, lines the reveal.
  const jamb = cube("jamb", [0.9, 0.5, -0.03], [1, 1.5, 0.13]);
  expect(pairs([cube("wall", [0, 0, 0], [1, 2, 0.1]), jamb])).toEqual([["wall", "jamb"]]);
  expect(pairs([cube("wall", [0, 0, 0], [0.92, 2, 0.1]), jamb])).toEqual([]);
});

test("trim set proud of a wall, or touching it back to back, does not fight", () => {
  const wall = cube("wall", [0, 0, 0], [1, 1, 0.1]);
  expect(pairs([wall, cube("moulding", [0.2, 0.2, 0.1], [0.4, 0.4, 0.105])])).toEqual([]);
  expect(pairs([wall, cube("panel", [1, 0, 0], [1.1, 1, 0.1])])).toEqual([]);
});

test("feet sharing the deck's plane are hidden by the deck; in the open they fight", () => {
  const leg = cube("leg", [0.1, 0, 0.1], [0.2, 0.5, 0.2]), plinth = cube("plinth", [0, 0, 0], [0.3, 0.1, 0.3]);
  expect(pairs([cube("deck", [-1, -0.1, -1], [2, 0, 1]), leg, plinth])).toEqual([]);
  expect(pairs([leg, plinth])).toEqual([["leg", "plinth"]]);
});

test("a patch the caller says no eye reaches (backs turned into a wall) does not fight; out from the wall it does", () => {
  // A bracket through a plate, both their backs on the wall's face at x 0; the wall fills x < 0.
  const intoWall = (p: readonly number[], n: readonly number[]) => p[0]! < 0 && n[0]! < -0.7;
  const mounted = (x: number) => [cube("plate", [x, 0, 0], [x + 0.05, 1, 1]), cube("bracket", [x, 0.4, 0.4], [x + 0.2, 0.6, 0.6])];
  expect(coplanarOverlaps(mounted(0), { hidden: intoWall })).toEqual([]);
  expect(coplanarOverlaps(mounted(1), { hidden: intoWall }).map(({ a, b }) => [a, b])).toEqual([["plate", "bracket"]]);
});

test.each([1, -1])("rotated warning plates seat their fasteners without exposed coplanar faces (%i)", sign => {
  withManifoldScope(() => {
    const angle = Math.PI * 0.27;
    const rig = new Rig(), kit = new Kit(), assembly = new Assembly();
    warningPlate(rig, [35, 69, -6], [sign * Math.cos(angle), 0, -sign * Math.sin(angle)], 0.6);
    rigInto(kit, rig);
    kit.flush(assembly, "warning");
    expect(coplanarOverlaps(assembly.bodies)).toEqual([]);
  });
});
