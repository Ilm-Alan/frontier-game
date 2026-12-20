// A quest's gem sits on a find by the height the content says it stands (CHEST_TOPS): each is the built shape's own top.
import { expect, test } from "bun:test";
import { generateChest } from "../../build/station/chest";
import { CHEST_TOPS } from "../../src/shared/content";

test("each find's listed top is where its built shape ends, shut", () => {
  const built = Object.fromEntries(generateChest().map(({ root, parts, anchors = [] }) => {
    let top = -Infinity;
    const rise = (positions: ArrayLike<number>, lift: number) => { for (let i = 1; i < positions.length; i += 3) top = Math.max(top, positions[i]! + lift); };
    for (const part of parts) rise(part.mesh.positions, 0);
    // A lid's and a latch's pieces are drawn from their hinge.
    for (const anchor of anchors) for (const piece of anchor.children ?? []) rise(piece.mesh.positions, anchor.position[1]!);
    return [root, Math.round(top * 100) / 100];
  }));
  expect(built).toEqual({ ...CHEST_TOPS });
});
