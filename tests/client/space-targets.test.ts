import { describe, expect, test } from "bun:test";
import type { Entity } from "../../src/shared/protocol";
import type { Vec3 } from "../../src/shared/flight";
import { targetOrder } from "../../src/client/space/targets";

/** A space enemy at `position`, fighting `engaged` (null: none). */
const enemy = (id: string, position: Vec3, engaged: string | null = null) =>
  ({ id, kind: "SPACE_ENEMY", name: id, motion: { position, orientation: [0, 0, 0, 1], velocity: [0, 0, 0] }, asOf: 0, spaceEnemy: { enemyId: "PIRATE_CUTTER", engaged } }) as unknown as Entity;
const at = (e: Entity) => [...e.motion.position] as Vec3;
const VIEW: Vec3 = [0, 0, 1];

describe("helm targeting", () => {
  test("Tab cycles marked enemies and whole rocks: ahead first, then enemies fighting you, then the most centred, then the nearest", () => {
    const entities = [
      enemy("behind", [0, 0, -300], "ship1"),
      enemy("wide", [400, 0, 400]),
      enemy("centred", [0, 0, 900]),
      enemy("fighting", [300, 0, 300], "ship1"),
      // Replicated but outside marker proximity: Tab never reaches it, however close it is.
      enemy("unmarked", [0, 0, 50]),
      { ...enemy("loot", [0, 0, 100]), kind: "SALVAGE", spaceEnemy: undefined, salvage: { itemId: "FUSE_CLIP", seam: false } } as Entity,
    ];
    // A rock is weighed as an enemy not fighting you: one nearer the centre comes before a wider enemy.
    const rocks = [{ id: "rock-near-centre", position: [50, 0, 600] as Vec3 }, { id: "rock-unmarked", position: [0, 0, 80] as Vec3 }];
    const order = targetOrder(entities, rocks, at, [0, 0, 0], VIEW, "ship1",
      new Set(["behind", "wide", "centred", "fighting", "loot", "rock-near-centre"]));
    expect(order.map(e => e.id)).toEqual(["fighting", "centred", "rock-near-centre", "wide", "behind"]);
  });
});
