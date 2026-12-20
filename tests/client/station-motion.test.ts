import { expect, test } from "bun:test";
import { createStationMotion } from "../../src/client/space/station-motion";
import { createBerthScenery } from "../../src/client/space/berth-scenery";
import type { SceneContext } from "../../src/client/scenes/context";
import type { SpaceInstance } from "../../src/engine/space";
import type { SceneRenderer } from "../../src/engine/scene";
import type { MeshHandle } from "../../src/engine/world";
import { MOVING_PARTS, motionRoot } from "../../src/shared/station-motion";
import { STANDING_STRUCTURES } from "../../src/shared/standing-structures";
import type { Quat, Vec3 } from "../../src/shared/flight";

function scene() {
  const poses = new Map<string, { position: Vec3; rotation: Quat; scale: number }>();
  const visible = new Map<string, boolean>(), moves = new Map<string, number>();
  const roots = new Map(MOVING_PARTS.map(part => [motionRoot(part.id), [{ name: part.id } as MeshHandle]]));
  const renderer = {
    world: { setVisible(instance: { id: string }, on: boolean) { visible.set(instance.id, on); }, touch() {} }, forward: { add() {} },
    space: {
      placeCopies(mesh: MeshHandle) { return [{ id: mesh.name, instance: { id: mesh.name, paint: new Float32Array(3) } }]; },
      move(item: { id: string }, pose: { position: Vec3; rotation: Quat; scale: number }) {
        poses.set(item.id, pose); moves.set(item.id, (moves.get(item.id) ?? 0) + 1);
      },
      local(at: Vec3) { return at; }, remove() {},
    },
  } as unknown as SceneRenderer;
  return { motion: createStationMotion(renderer, roots), poses, moves, visible };
}

test("every moving part stands on a standing structure", () => {
  const standing = new Set(STANDING_STRUCTURES.map(structure => structure.id));
  expect(MOVING_PARTS.filter(part => !standing.has(part.structure)).map(part => `${part.id} on ${part.structure}`)).toEqual([]);
});

test("station mechanisms hold distant poses and resume at the current server clock on approach", () => {
  const near = scene(), far = scene();
  const structure = STANDING_STRUCTURES.find(s => s.id === MOVING_PARTS[0]!.structure)!;
  const origin = structure.position, part = MOVING_PARTS[0]!.id;
  const distant: Vec3 = [origin[0] + 7001, origin[1], origin[2]];
  try {
    near.motion.update(origin, [0, 0, 0, 1], 0);
    far.motion.update(distant, [0, 0, 0, 1], 0);
    const initial = structuredClone(far.poses.get(part));
    for (const seconds of [0.25, 0.5, 1]) {
      near.motion.update(origin, [0, 0, 0, 1], seconds);
      far.motion.update(distant, [0, 0, 0, 1], seconds);
      expect(far.poses.get(part)).toEqual(initial);
    }
    expect(near.moves.get(part)).toBe(4);
    expect(far.moves.get(part)).toBe(1);
    far.motion.update(origin, [0, 0, 0, 1], 1);
    expect(far.poses.get(part)).toEqual(near.poses.get(part));
    expect(far.moves.get(part)).toBe(2);
  } finally {
    near.motion.dispose();
    far.motion.dispose();
  }
});

test("hidden structures and disabled motion hide their parts and do no pose work", () => {
  const { motion, moves, visible } = scene();
  const part = MOVING_PARTS[0]!, structure = STANDING_STRUCTURES.find(s => s.id === part.structure)!;
  try {
    motion.structure(structure.id, false);
    motion.update(structure.position, [0, 0, 0, 1], 1);
    expect(moves.has(part.id)).toBe(false);
    expect(visible.get(part.id)).toBe(false);
    motion.structure(structure.id, true);
    expect(visible.get(part.id)).toBe(true);
    motion.update(structure.position, [0, 0, 0, 1], 2);
    motion.enabled(false);
    motion.update(structure.position, [0, 0, 0, 1], 3);
    expect(visible.get(part.id)).toBe(false);
  } finally { motion.dispose(); }
});

test("berth caretakers hide beyond their local range", () => {
  const items: { instance: { visible: boolean } }[] = [];
  const ctx = { renderer: {
    world: { setVisible(instance: { visible: boolean }, on: boolean) { instance.visible = on; } },
    space: { move() {} },
  } } as unknown as SceneContext;
  const berth = createBerthScenery(ctx, { position: [0, 0, 0], rotation: [0, 0, 0, 1] }, [], () => {
    const item = { instance: { visible: true } };
    items.push(item);
    return [item as unknown as SpaceInstance];
  });
  expect(items.length).toBeGreaterThan(0);
  berth([0, 0, 3001], true);
  expect(items.every(item => !item.instance.visible)).toBe(true);
  berth([0, 0, 2999], true);
  expect(items.every(item => item.instance.visible)).toBe(true);
  berth(null, false);
  expect(items.every(item => !item.instance.visible)).toBe(true);
  berth(null, true);
  berth([0, 0, 3001], true);
  expect(items.every(item => !item.instance.visible)).toBe(true);
});
