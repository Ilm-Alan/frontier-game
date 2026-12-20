import { expect, test } from "bun:test";
import { REACH } from "../../src/shared/reach";
import { pickSpaceObject, spaceInteraction, type SpaceObject } from "../../src/client/space/interaction";
import type { Entity } from "../../src/shared/protocol";
import type { Vec3 } from "../../src/shared/flight";

const origin: Vec3 = [0, 0, 0], forward: Vec3 = [0, 0, 1];
const object = (id: string, position: Vec3, radius = 1): SpaceObject => ({ id, kind: "SHIP", name: id, position, radius });
const marked = (...ids: string[]) => new Set(ids);

test("overlapping objects pick the nearest visible surface, never a body behind the camera", () => {
  const near = object("near", [0, 0, 100], 5), far = object("far", [0, 0, 200], 50), behind = object("behind", [0, 0, -20], 5);
  expect(pickSpaceObject([far, behind, near], origin, forward, 0.01, marked("near", "far", "behind"))).toBe(near);
  expect(pickSpaceObject([behind], origin, forward, 0.01, marked("behind"))).toBeNull();
});

test("enemies and ships are pickable only while marked; rocks, loot and wrecks are not limited by markers", () => {
  // Far enough that the pointer tolerance covers a speck, as a cutter 14 km out did.
  const enemy = { ...object("cutter", [0, 0, 14_000], 8), kind: "ENEMY" as const };
  const ship = object("peer", [0, 0, 9_000], 12);
  const none = marked(), both = marked("cutter", "peer");
  expect(pickSpaceObject([enemy], origin, forward, 0.002, none)).toBeNull();
  expect(pickSpaceObject([ship], origin, forward, 0.002, none)).toBeNull();
  expect(pickSpaceObject([enemy], origin, forward, 0.002, both)).toBe(enemy);
  expect(pickSpaceObject([ship], origin, forward, 0.002, both)).toBe(ship);
  // An unmarked enemy in front never hides a marked one behind it.
  const behind = { ...object("behind", [0, 0, 20_000], 8), kind: "ENEMY" as const };
  expect(pickSpaceObject([enemy, behind], origin, forward, 0.002, marked("behind"))).toBe(behind);
  for (const kind of ["MINEABLE", "LOOT", "DERELICT"] as const)
    expect(pickSpaceObject([{ ...object(kind, [0, 0, 400], 5), kind }], origin, forward, 0.01, none)?.kind).toBe(kind);
});

test("lingering ships stop intercepting picks and become selectable again under the same ID", () => {
  const entity = { id: "peer", kind: "SHIP", lingering: false } as Entity;
  const peer = { ...object(entity.id, [0, 0, 100], 5), entity };
  const behind = object("behind", [0, 0, 200], 5);
  const objects = [peer, behind];
  const both = marked("peer", "behind");
  expect(pickSpaceObject(objects, origin, forward, 0.01, both)).toBe(peer);
  entity.lingering = true;
  expect(pickSpaceObject(objects, origin, forward, 0.01, both)).toBe(behind);
  expect(pickSpaceObject([peer], origin, forward, 0.01, both)).toBeNull();
  entity.lingering = false;
  expect(pickSpaceObject(objects, origin, forward, 0.01, both)).toBe(peer);
});

test("loot cursor changes at the flown ship's collection boundary and attacks reflect readiness", () => {
  const loot = { ...object("drop", [0, 0, 100]), kind: "LOOT" as const,
    entity: { salvage: { itemId: "IRON_ORE", seam: false } } as Entity };
  const context = { distance: REACH.scoop.metres, scoopReach: REACH.scoop.metres, block: null, tapped: false };
  expect(spaceInteraction(loot, context).cursor).toBe("loot");
  expect(spaceInteraction(loot, { ...context, distance: REACH.scoop.metres + 0.01 }).cursor).toBe("loot-far");
  // A learned SCOOP reaches further: the cursor follows that ship's reach, not the stock one.
  expect(spaceInteraction(loot, { ...context, distance: REACH.scoop.metres + 0.01, scoopReach: REACH.scoop.metres * 2 }).cursor).toBe("loot");
  const enemy = { ...object("enemy", [0, 0, 100]), kind: "ENEMY" as const };
  expect(spaceInteraction(enemy, context).cursor).toBe("attack");
  expect(spaceInteraction(enemy, { ...context, block: "NO_LINE_OF_SIGHT" }).cursor).toBe("attack-far");
});

test("neutral enemies remain pickable and attackable as their live viewer stance changes", () => {
  const entity = { id: "enemy", kind: "SPACE_ENEMY", hostile: false } as Entity;
  const enemy = { ...object(entity.id, [0, 0, 100]), kind: "ENEMY" as const, entity };
  const context = { distance: 100, scoopReach: REACH.scoop.metres, block: null, tapped: false };
  for (const hostile of [false, true, false]) {
    entity.hostile = hostile;
    expect(pickSpaceObject([enemy], origin, forward, 0.01, marked("enemy"))).toBe(enemy);
    expect(spaceInteraction(enemy, context)).toMatchObject({ cursor: "attack", tip: { tone: hostile ? "hostile" : "neutral" } });
    expect(spaceInteraction(enemy, { ...context, tapped: true })).toMatchObject({ cursor: "attack", tip: { tone: "muted" } });
  }
});
