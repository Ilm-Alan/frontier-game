// Dev fixtures for the preview loop and the core proofs. `bun build/build.ts --only dev-…` builds them; the shipped
// build never does.
import { manifold, toMesh } from "../core/manifold";
import { compose, type AssetDocument, type Part } from "../core/mesh";
import { arch, chamferedBox, extrude, roundedRect, subtract } from "../core/shapes";
import type { Quat, Vec3 } from "../core/types";
import { FLAT_RANGE } from "../../src/shared/recipes";

/** The test solids: 50 chamfered floor panels, an arch, a wall with a rounded window cut, and its frame. */
export const SOLIDS = {
  panel: { size: [4, 3, 0.5] as Vec3, bevel: 0.2, columns: 10, rows: 5, pitch: [4.1, 3.1] },
  arch: { width: 4, height: 5, thickness: 0.5, depth: 0.6, at: [-10, 0, 11] as Vec3 },
  wall: { width: 12, height: 7, thickness: 0.5, at: [0, 0, 13.5] as Vec3 },
  window: { x: 0, y: 3.5, width: 8, height: 4, radius: 0.5 },
  frame: { out: 0.25, in: 0.12, depth: 0.7 },
};

/** −90° about x: a panel's 0.5 m side stands up, so it lies flat as a floor tile. */
const FLAT: Quat = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];

export function testSolids(): AssetDocument {
  const { Manifold } = manifold();
  const { panel, wall: w, window: win, frame: f } = SOLIDS;
  const instances = [];
  for (let j = 0; j < panel.rows; j++)
    for (let i = 0; i < panel.columns; i++)
      instances.push(compose([-18.45 + panel.pitch[0]! * i, -panel.size[2] / 2, -3 + panel.pitch[1]! * j], FLAT));
  const slab = Manifold.cube([w.width, w.height, w.thickness], true).translate(0, w.height / 2, 0);
  const opening = (grow: number, radius: number, depth: number) =>
    extrude(roundedRect(win.width + 2 * grow, win.height + 2 * grow, radius), depth).translate(win.x, win.y, 0);
  const wall = subtract(slab, opening(0, win.radius, w.thickness + 2));
  const ring = subtract(opening(f.out, win.radius + f.out, f.depth), opening(-f.in, Math.max(0.05, win.radius - f.in), f.depth + 1));
  const parts: Part[] = [
    { name: "panel", mesh: toMesh(chamferedBox(panel.size, panel.bevel)), paint: { family: "trim", recipe: "enamel", tint: "colour", color: "#6b7fa0" }, occludes: true, instances },
    { name: "arch", mesh: toMesh(arch(SOLIDS.arch.width, SOLIDS.arch.height, SOLIDS.arch.thickness, SOLIDS.arch.depth).translate(SOLIDS.arch.at)), paint: { family: "trim", recipe: "enamel", tint: "colour", color: "#d9a877" }, occludes: true },
    { name: "wall", mesh: toMesh(wall.translate(w.at)), paint: { family: "trim", recipe: "matte", tint: "colour", color: "#e6dcc4", range: FLAT_RANGE }, occludes: true },
    { name: "frame", mesh: toMesh(ring.translate(w.at)), paint: { family: "trim", recipe: "enamel", tint: "colour", color: "#2e6b72" }, occludes: true },
  ];
  return { id: "dev-test-solids", parts, anchors: [] };
}

/** A closed 12 × 5 × 12 m room lit only through a south window, with a crate to cast a patch shadow. */
const LIGHT_ROOM = {
  inner: [12, 5, 12] as Vec3,
  wall: 0.5,
  window: { x: 0, y: 2.6, width: 6, height: 2.6, radius: 0.3 },
  crate: { size: 1.4, bevel: 0.06, at: [-2, 0, 3] as Vec3 },
};

export function lightRoom(): AssetDocument {
  const { Manifold } = manifold();
  const { inner: [iw, ih, id], wall: t, window: win, crate } = LIGHT_ROOM;
  const box = (size: Vec3, center: Vec3) => Manifold.cube(size, true).translate(center);
  const southWall = subtract(
    box([iw + 2 * t, ih, t], [0, ih / 2, id / 2 + t / 2]),
    extrude(roundedRect(win.width, win.height, win.radius), t + 2).translate(win.x, win.y, id / 2 + t / 2),
  );
  const walls = Manifold.union([
    southWall,
    box([iw + 2 * t, ih, t], [0, ih / 2, -id / 2 - t / 2]),
    box([t, ih, id], [iw / 2 + t / 2, ih / 2, 0]),
    box([t, ih, id], [-iw / 2 - t / 2, ih / 2, 0]),
  ]);
  const parts: Part[] = [
    { name: "floor", mesh: toMesh(box([iw + 2 * t, t, id + 2 * t], [0, -t / 2, 0])), paint: { family: "tile", recipe: "floor-deck" }, occludes: true },
    { name: "walls", mesh: toMesh(walls), paint: { family: "field", recipe: "wall-field" }, occludes: true },
    { name: "roof", mesh: toMesh(box([iw + 2 * t, t, id + 2 * t], [0, ih + t / 2, 0])), paint: { family: "field", recipe: "wall-field" }, occludes: true },
    {
      name: "crate",
      mesh: toMesh(chamferedBox([crate.size, crate.size, crate.size], crate.bevel).translate(crate.at[0], crate.at[1] + crate.size / 2, crate.at[2])),
      paint: { family: "trim", recipe: "wood", tint: "colour", color: "#b8723f" }, occludes: true,
    },
  ];
  return { id: "dev-light-room", parts, anchors: [] };
}
