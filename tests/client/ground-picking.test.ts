import { expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { motionAt, type Entity, type Vec3 } from "../../src/shared/protocol";
import { bodyCapsule, bodySeen, capsuleHit, pickWork, workFocus } from "../../src/client/view/picking";
import { BoxIndex } from "../../src/shared/collision";
import { zoneGeometry } from "../../src/shared/world";
import { PAD_RADIUS } from "../../src/shared/layout-kit";

const unit = (from: Readonly<Vec3>, to: Readonly<Vec3>): Vec3 => {
  const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]], n = Math.hypot(...d);
  return [d[0] / n, d[1] / n, d[2] / n];
};
const nowhere = () => false;

test("work picking covers the Hull Registry prop corner, not empty space, and respects occlusion", () => {
  const zone = CONTENT.zones.ELLIS_YARD!;
  const object = zone.interactables.find(({ id }) => id === "HULL_REGISTRY")!;
  const entity: Entity = { id: "object-HULL_REGISTRY", kind: "OBJECT", objectId: object.id, name: object.name, motion: motionAt([...object.position]), asOf: 0 };
  const box = zoneGeometry(zone.id).boxes.find(box => box.kind !== "FLOOR" && box.kind !== "CEILING"
    && object.position.every((value, k) => Math.abs(value + (k === 1 ? object.height : 0) - box.center[k]!) <= box.size[k]! / 2))!;
  const eye: Vec3 = [box.center[0], box.center[1], box.center[2] + 5];
  const corner: Vec3 = [box.center[0] + box.size[0] * 0.49, box.center[1] + box.size[1] * 0.49, box.center[2] + box.size[2] / 2];
  const ray = unit(eye, corner), open = new BoxIndex([]);
  expect(pickWork([entity], zone, eye, ray, open, 0, 0, nowhere)?.id).toBe(entity.id);
  const outside: Vec3 = [box.center[0] + box.size[0] / 2 + 0.01, corner[1], corner[2]];
  expect(pickWork([entity], zone, eye, unit(eye, outside), open, 0, 0, nowhere)).toBeNull();
  const wall = new BoxIndex([{ id: "wall", kind: "WALL", center: [(eye[0] + corner[0]) / 2, (eye[1] + corner[1]) / 2, (eye[2] + corner[2]) / 2], size: [6, 6, 0.2] }]);
  expect(pickWork([entity], zone, eye, ray, wall, 0, 0, nowhere)).toBeNull();
  expect(pickWork([entity], undefined, eye, ray, open, 0, 0, nowhere)).toBeNull();
});

test("every interactable, treasure chest and quest container of every zone can be found under the pointer", () => {
  const focus: Vec3 = [0, 0, 0];
  for (const zone of Object.values(CONTENT.zones)) {
    for (const object of zone.interactables)
      expect(workFocus({ id: object.id, kind: "OBJECT", objectId: object.id, name: object.name, motion: motionAt([...object.position]), asOf: 0 }, zone, focus)).toBe(true);
    for (const { id, name, position } of [...zone.chests.flatMap(chest => chest.spots.map(spot => ({ ...spot, id: chest.id, name: chest.name }))),
      ...zone.containers.flatMap(container => [container, ...container.others ?? []].map(place => ({ ...place, id: container.id, name: container.name })))])
      expect(workFocus({ id, kind: "CHEST", chestId: id, name, motion: motionAt([...position]), asOf: 0 }, zone, focus)).toBe(true);
  }
});

test("pads pick their disc rim, reject just outside and parallel rays, and rank visible hits", () => {
  const zone = CONTENT.zones.ELLIS_YARD!, pad = zone.pads[0]!, open = new BoxIndex([]);
  const eye: Vec3 = [pad.position[0], pad.position[1] + 3, pad.position[2] + 5];
  const rim: Vec3 = [pad.position[0] + PAD_RADIUS * 0.99, pad.position[1], pad.position[2]];
  const ray = unit(eye, rim);
  const found = pickWork([], zone, eye, ray, open, 0, 0, nowhere);
  expect(found?.id).toBe(`pad-${pad.id}`);
  expect(found!.distance).toBeCloseTo(Math.hypot(rim[0] - eye[0], rim[1] - eye[1], rim[2] - eye[2]));
  expect(pickWork([], zone, eye, unit(eye, [pad.position[0] + PAD_RADIUS + 0.01, pad.position[1], pad.position[2]]), open, 0, 0, nowhere)).toBeNull();
  expect(pickWork([], zone, eye, [0, 0, -1], open, 0, 0, nowhere)).toBeNull();
  expect(pickWork([], zone, eye, [0, 1, 0], open, 0, 0, nowhere)).toBeNull();
  const wall = new BoxIndex([{ id: "wall", kind: "WALL", center: [pad.position[0], pad.position[1] + 1.5, pad.position[2] + 2.5], size: [6, 4, 0.2] }]);
  expect(pickWork([], zone, eye, ray, wall, 0, 0, nowhere)).toBeNull();
  const chest: Entity = { id: "chest", kind: "CHEST", name: "Chest", motion: motionAt([...pad.position]), asOf: 0 };
  expect(pickWork([chest], zone, eye, ray, open, 0, 0, nowhere, () => 2)?.id).toBe(chest.id);
  expect(pickWork([chest], zone, eye, ray, open, 0, 0, nowhere, () => 20)?.id).toBe(`pad-${pad.id}`);
});

test("body picking stays within its width, crown and feet for tall and wide bodies", () => {
  const axis: Vec3 = [0, 0, 0];
  for (const [width, height] of [[0.6, 1.8], [3.3, 1.5]] as const) {
    const base: Vec3 = [3, 2, -4], body = bodyCapsule(base, width, height);
    const hit = (x: number, y: number) => capsuleHit([base[0] + x, base[1] + y, base[2] + 20], [0, 0, -1], body, axis);
    expect(hit(0, height - 0.001)).toBeCloseTo(20);
    expect(hit(0, height + 0.001)).toBeNull();
    expect(hit(0, 0.001)).toBeCloseTo(20);
    expect(hit(0, -0.001)).toBeNull();
    for (const side of [-1, 1]) {
      expect(hit(side * (width / 2 - 0.001), height / 2)).toBeCloseTo(20);
      expect(hit(side * (width / 2 + 0.001), height / 2)).toBeNull();
    }
    // Rounded corners, rather than a box around the whole body.
    expect(hit(width / 2 - 0.001, height - 0.001)).toBeNull();
    const eye: Vec3 = [base[0], base[1] + height / 2, base[2] + 20];
    expect(capsuleHit(eye, [0, 0, 1], body, axis)).toBeNull();
    // A sloping ray still reports world-space distance, including for compressed caps.
    const above: Vec3 = [base[0], base[1] + height / 2 + 10, base[2] + 20];
    expect(capsuleHit(above, unit(above, [base[0], base[1] + height / 2, base[2]]), body, axis)).toBeCloseTo(Math.hypot(10, 20));
    expect(axis[0]).toBe(base[0]);
    expect(axis[1]).toBeCloseTo(base[1] + height / 2);
    expect(axis[2]).toBe(base[2]);
  }
});

test("a body shows past a wall while its chest, an edge of it, its crown or its knees does", () => {
  const base: Vec3 = [3, 0, -4], body = bodyCapsule(base, 0.72, 1.86), eye: Vec3 = [3, 1.6, 2];
  const behind = (center: Vec3, size: Vec3) => bodySeen(eye, body, new BoxIndex([{ id: "wall", kind: "WALL", center, size }]));
  expect(bodySeen(eye, body, new BoxIndex([]))).toBe(true);
  expect(behind([3, 2, -1], [6, 6, 0.2])).toBe(false);
  // A pillar's edge that leaves only an arm's width of the body: the axis and the point over the head are covered.
  expect(behind([3 + 2.85, 2, -1], [6, 6, 0.2])).toBe(true);
  expect(behind([3 - 2.85, 2, -1], [6, 6, 0.2])).toBe(true);
  expect(behind([3 + 2.75, 2, -1], [6, 6, 0.2])).toBe(false);
  // A counter to the neck leaves the crown; a shutter down to the shins leaves the knees.
  expect(behind([3, 0.8, -3], [6, 1.6, 0.2])).toBe(true);
  expect(behind([3, 3.6, -3.9], [6, 6, 0.2])).toBe(true);
});
