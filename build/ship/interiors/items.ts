// The packs of the placeable items that were a room's furniture and dressing, and of the fixtures (content/items/decor.ts
// `recipe`): each item its own pack (`decorPackId` of its model), drawn by the kit that drew it as part of its room, so a
// room furnished in its default style looks as it did. Item-local, as the client places it (shared/room-kit.ts): front
// +z at turn 0; a FLOOR item's origin its footprint's middle on the deck (a built piece's body against its footprint's
// back edge), a SURFACE item's on the top it stands on, a WALL item's on the wall's face at its vertical middle, a
// CEILING item's on the ceiling. Each piece is lit live in the room it stands in (src/engine/cabin-light.ts).
import type { Manifold } from "manifold-3d";
import { withOcclusion } from "../../bake/occlusion";
import { coplanarOverlaps, type Body } from "../../core/coplanar";
import { manifold, toMesh, withManifoldScope } from "../../core/manifold";
import { transform, type AnchorSpec, type AssetDocument, type MeshData, type Part } from "../../core/mesh";
import { optimize } from "../../core/optimize";
import type { Mat4, Vec3 } from "../../core/types";
import { decorPackId } from "../../../src/engine/assets";
import { CONTENT, type DecorItem, type DecorLook, type FurnitureKind } from "../../../src/shared/content";
import { bodyCentre, WALL_GAP, type DressKind } from "../../../src/shared/room-kit";
import { homeDress, homePiece, type HomeKind } from "../interior";
import { shipPart, type ShipPaint } from "../parts";
import { kitDress, kitHelm, kitPiece, transporterPad, type ItemBuild } from "./build";
import { AUTHORED } from "./designs";
import { glowing, glowPart, type Glow } from "./solids";
import { WALL_DETAIL } from "./structure";
import { finishOf } from "./styles";

/** The items the build draws from a recipe, by their pack root (`decor:<id lowercase>`). */
export const RECIPE_ITEMS: ReadonlyMap<string, DecorItem> = new Map(Object.values(CONTENT.items)
  .flatMap(item => item.kind === "DECOR" && item.recipe ? [[item.model, item] as const] : []));

/** Values over a piece's height and along its keel the ship finishes shade by: a room's (./build.ts), so a piece reads as it did in it. */
const SPAN: readonly [number, number] = [0, 3.9], KEEL: readonly [number, number] = [-3, 3];

/** A kit look's finish: the kits' own, a FRONTIER helm's deck finish. */
const kitFinish = (look: DecorLook) => look === "FRONTIER_HELM" ? finishOf("FRONTIER", true) : look === "FLEET" || look === "FRONTIER" ? finishOf(look, false) : null;

function homeFinish(look: DecorLook) {
  const set = AUTHORED[look];
  if (!set) throw new Error(`decor item: no authored home ${look}`);
  return set.finish;
}

/** What `item`'s recipe draws, item-local but not yet set within its footprint. */
function drawn(item: DecorItem): ItemBuild {
  const recipe = item.recipe!, kit = kitFinish(recipe.look);
  switch (recipe.source) {
    case "PIECE": {
      if (!recipe.size || recipe.height === undefined) throw new Error(`${item.id}: a PIECE recipe needs its size and height`);
      const size: [number, number] = [recipe.size[0], recipe.size[1] - WALL_GAP];
      if (kit) return kitPiece(recipe.kind as FurnitureKind, size, recipe.height, recipe.shows ?? [], kit);
      return { ...homePiece(recipe.kind as FurnitureKind, size, recipe.height, homeFinish(recipe.look)), anchors: [] };
    }
    case "DRESS":
      if (!kit) throw new Error(`${item.id}: a DRESS recipe is a kit room's, not ${recipe.look}'s`);
      return kitDress(recipe.kind as DressKind, recipe.size, recipe.height, kit);
    case "HOME":
      return { ...homeDress(recipe.kind as HomeKind, recipe.variant, recipe.size, recipe.scale, recipe.height, homeFinish(recipe.look)), anchors: [] };
    case "FIXTURE":
      if (recipe.kind === "TRANSPORTER") return transporterPad();
      if (recipe.kind !== "HELM" || !item.helm || !kit) throw new Error(`${item.id}: no fixture ${recipe.kind} in ${recipe.look}`);
      return kitHelm(item.helm.console, item.helm.seats, recipe.look === "FLEET" ? 1.25 : 1.3, item.helm.stand, kit);
  }
}

/** The box round what an item draws. */
function boundsOf({ pieces, parts }: ItemBuild): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const [solid] of pieces) {
    const box = solid.boundingBox();
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, box.min[k]!); max[k] = Math.max(max[k]!, box.max[k]!); }
  }
  for (const { mesh: { positions } } of parts) for (let i = 0; i < positions.length; i += 3)
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, positions[i + k]!); max[k] = Math.max(max[k]!, positions[i + k]!); }
  return { min, max };
}

/** `item`'s pack document: its drawing set in its footprint, each finish's solids one mesh, each glow a part. */
export function itemDocument(item: DecorItem): AssetDocument {
  return withManifoldScope(() => {
    const { Manifold } = manifold(), build = drawn(item);
    // A built piece's body stands against its footprint's back, drawn WALL_GAP in from it; a wall piece hangs from its
    // middle, its back clear of the walls' detail.
    const [, back] = bodyCentre(item, [0, 0], 0), { min, max } = boundsOf(build), wall = item.mount === "WALL";
    const dy = wall ? -(min[1] + max[1]) / 2 : 0, dz = wall ? Math.max(0, WALL_DETAIL - min[2]) : back + (item.recipe!.source === "PIECE" ? WALL_GAP / 2 : 0);
    const by: Vec3 = [0, dy, dz], at: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, dy, dz, 1];
    const bodies: Body[] = [], meshed = (name: string, solid: Manifold): MeshData => {
      const mesh = toMesh(solid.translate(by));
      bodies.push({ name, mesh, closed: true });
      return mesh;
    };
    const finishes = new Map<string, [ShipPaint, Manifold[]]>(), glows = new Map<Glow, MeshData[]>();
    for (const [solid, paint] of build.pieces) {
      if (glowing(paint)) { glows.set(paint, [...(glows.get(paint) ?? []), meshed(paint.name, solid)]); continue; }
      const key = JSON.stringify(paint), finish = finishes.get(key);
      if (finish) finish[1].push(solid); else finishes.set(key, [paint, [solid]]);
    }
    const meshes = [...finishes].map(([key, [paint, solids]]): [MeshData, ShipPaint] => [meshed(key, Manifold.union(solids)), paint]);
    const decor = build.parts.map(part => ({ ...part, mesh: transform(part.mesh, at) }));
    // Only the item's own solids are checked against each other: a decor preset's parts are layered as its own pack draws them.
    const fights = coplanarOverlaps(bodies);
    if (fights.length) throw new Error(`${item.id} has faces in one plane (z-fighting):\n${fights.map(({ a, b, area }) => `  ${a} | ${b}: ${(area * 1e4).toFixed(1)} cm²`).join("\n")}`);
    const parts: Part[] = [
      ...(meshes.length ? shipPart("decor-piece", meshes, SPAN, KEEL) : []),
      ...[...glows].map(([glow, emitters]) => glowPart(glow, emitters)),
      ...decor,
    ];
    const anchors: AnchorSpec[] = build.anchors.map(anchor => ({ ...anchor, position: [anchor.position[0], anchor.position[1] + dy, anchor.position[2] + dz] }));
    // Its own baked occlusion: a cabin lights it live (src/engine/cabin-light.ts), its crevices darkened by it.
    const optimized = optimize(parts);
    return { id: decorPackId(item.model), root: item.model, parts: withOcclusion(optimized, optimized), anchors };
  });
}

/** The pack of the recipe item at `root`, as the build ships it. */
export function generateDecorItem(root: string): AssetDocument[] {
  const item = RECIPE_ITEMS.get(root);
  if (!item) throw new Error(`No decor item draws ${root}`);
  return [itemDocument(item)];
}
