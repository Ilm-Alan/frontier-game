import { expect, test } from "bun:test";
import { mat4 } from "../../src/engine/math";
import { GpuWorld, type MeshHandle } from "../../src/engine/world";

function stage() {
  Object.assign(globalThis, { GPUBufferUsage: { STORAGE: 0x80, COPY_DST: 8, UNIFORM: 0x40 } });
  const device = { createBuffer: () => ({}), queue: { writeBuffer() {} } } as unknown as GPUDevice;
  const world = new GpuWorld(device, () => 0);
  const mesh = {
    name: "projector", material: 0, paint: { family: "trim", recipe: "matte", ramp: "chalk" }, clusterOffset: 0, clusterCount: 0,
    triangleCount: 12, vertexOffset: 0, vertexCount: 0, boundsMin: [-1, -2, -3], boundsMax: [3, 2, 1], source: {},
  } as unknown as MeshHandle;
  return { world, mesh };
}

test("floating-origin rebases shift the mover sphere and removal releases its entry", () => {
  const { world, mesh } = stage();
  const transform = mat4.create();
  transform[0] = 2; transform[5] = 3; transform[10] = 4;
  transform[12] = 1_500_000; transform[13] = -40; transform[14] = 8000;
  const instance = world.addInstance(mesh, transform, { dynamic: true });
  world.flush();
  const before = [...world.movers.get(instance)!];
  const delta: [number, number, number] = [1_499_900, -32, 7900];
  for (let k = 0; k < 3; k++) instance.world[12 + k] = instance.world[12 + k]! - delta[k]!;
  world.shiftPrevious(instance, delta);
  world.flush();
  expect(world.movers.get(instance)).toEqual([before[0]! - delta[0], before[1]! - delta[1], before[2]! - delta[2], before[3]!]);
  world.removeInstance(instance); world.flush();
  expect(world.movers.has(instance)).toBe(false);
  const replacement = world.addInstance(mesh, mat4.create(), { dynamic: true });
  world.flush();
  expect(world.movers.has(instance)).toBe(false);
  expect(world.movers.get(replacement)).toEqual([1, 0, -1, Math.hypot(4, 4, 4) / 2]);
});

test("a static caster shown, hidden, uncovered or removed redraws the static shadows; a dynamic one never does", () => {
  // A cabin loaded under a transition's cover drew the sun's static map without its walls, and showing it kept that
  // map: on a character's first boarding the sun shone through the hull (the cabin bright, the player's shadow on the
  // back wall), on later ones it came in only at the windows.
  const { world, mesh } = stage();
  const wall = world.addInstance(mesh, mat4.create());
  const mover = world.addInstance(mesh, mat4.create(), { dynamic: true });
  let version = world.staticVersion;
  const redraws = (change: () => void) => {
    change();
    const moved = world.staticVersion !== version;
    version = world.staticVersion;
    return moved;
  };
  expect(redraws(() => world.setVisible(wall, false))).toBe(true);
  expect(redraws(() => world.setCover(wall, 0))).toBe(false);
  expect(redraws(() => world.setVisible(wall, true))).toBe(false);
  expect(redraws(() => world.setCover(wall, 0.5))).toBe(true);
  expect(redraws(() => world.setCover(wall, 1))).toBe(false);
  expect(redraws(() => world.setVisible(wall, true))).toBe(false);
  for (const change of [() => world.setVisible(mover, false), () => world.setVisible(mover, true), () => world.setCover(mover, 0), () => world.removeInstance(mover)])
    expect(redraws(change)).toBe(false);
  expect(redraws(() => world.removeInstance(wall))).toBe(true);
  expect(redraws(() => world.removeInstance(wall))).toBe(false);
});

