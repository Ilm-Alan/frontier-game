import { describe, expect, test } from "bun:test";
import { createShipModels, partRoots, paintTint, type ShipPose } from "../../src/client/space/ships";
import type { SceneContext } from "../../src/client/scenes/context";
import type { LoadedPack } from "../../src/client/view/context";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { SPACE_MODELS } from "../../src/shared/space";

/** A scene whose `ship` pack holds `roots` (each one paint-marked mesh named for its root), its instances recorded. */
function scene(roots: readonly string[]) {
  const placed = new Map<object, { root: string; tint?: readonly number[] }>();
  const handles = new Map(roots.map(root => [root, [{ root, paint: { tint: "schemePrimary" } }]]));
  const world = {
    addInstance: (mesh: { root: string }, _world: unknown, options: { tint?: readonly number[] }) => {
      const instance = { world: new Float32Array(16) };
      placed.set(instance, { root: mesh.root, tint: options.tint });
      return instance;
    },
    removeInstance: (instance: object) => placed.delete(instance),
    setVisible: () => {},
    touch: () => {},
  };
  const ship = Promise.resolve({ handle: { roots: handles } });
  const ctx = {
    renderer: { world, space: {} },
    // The cargo pack never arrives: ships draw without loads.
    pack: (name: string) => name === "ship" ? ship : Promise.withResolvers().promise,
  } as unknown as SceneContext;
  return { ctx, loaded: ship, placed: () => [...placed.values()] };
}
/** A second paint on the starter's model. */
const NIGHT = Object.values(CONTENT.ships).find(ship => ship.model === CONTENT.ships[STARTER_HULL]!.model && ship.id !== STARTER_HULL)!.id;
const pose = (over: Partial<ShipPose> = {}): ShipPose =>
  ({ id: "ship-1", hull: STARTER_HULL, cargo: null, position: [0, 0, 0], orientation: [0, 0, 0, 1], ...over });

describe("ships as drawn", () => {
  test("a new variant redraws the ship in it at once; a root the pack lacks draws nothing", async () => {
    const roots = partRoots(STARTER_HULL);
    const { ctx, loaded, placed } = scene(roots.slice(1));
    const models = createShipModels(ctx, "WORLD");
    models.set([pose()]);
    await loaded;
    expect(placed().map(p => p.root).sort()).toEqual(roots.slice(1).sort());
    expect(placed().every(p => p.tint!.join() === paintTint(STARTER_HULL).join())).toBe(true);

    models.set([pose({ hull: NIGHT })]);
    expect(placed()).toHaveLength(roots.length - 1);
    expect(placed().every(p => p.tint!.join() === paintTint(NIGHT).join())).toBe(true);
    models.dispose();
    expect(placed()).toEqual([]);
  });
});

test("prepared window ships draw their hull and cargo on the first set, even when cargo arrives last", async () => {
  const roots = partRoots(STARTER_HULL), cargoRoot = SPACE_MODELS.cargo.roots.CRATES;
  const { ctx, loaded, placed } = scene([...roots, cargoRoot]);
  const hull = Promise.withResolvers<LoadedPack>(), cargo = Promise.withResolvers<LoadedPack>();
  ctx.pack = id => id === "ship" ? hull.promise : cargo.promise;
  const models = createShipModels(ctx, "WORLD");
  let ready = false;
  const preparing = models.prepare(true).then(() => { ready = true; });
  hull.resolve(await loaded as unknown as LoadedPack);
  await Promise.resolve();
  expect(ready).toBe(false);
  expect(placed()).toEqual([]);
  cargo.resolve(await loaded as unknown as LoadedPack);
  await preparing;
  models.set([pose({ cargo: "CRATES" })]);
  expect(placed().map(item => item.root).sort()).toEqual([...roots, cargoRoot].sort());
  models.dispose();
});
