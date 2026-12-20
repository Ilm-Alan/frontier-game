import { expect, test } from "bun:test";
import type { Sprite } from "../../src/engine/forward";
import type { MeshHandle } from "../../src/engine/world";
import type { SceneContext } from "../../src/client/scenes/context";
import { createFieldView, FIELD_VIEW, type FieldView } from "../../src/client/space/field-view";
import { SHIP_STOCK } from "../../content/ships";
import { FIELD_MODELS, type Field, type Piece } from "../../src/shared/fields";
import { SOL_MINEABLES } from "../../src/shared/mining";
import { SOL } from "../../src/shared/space";
import type { Quat, Vec3 } from "../../src/shared/flight";

interface Drawn {
  instance: { mesh: MeshHandle; paint: Float32Array; glow: Float32Array; visible: boolean };
  position: Vec3; rotation: Quat; castsShadow: boolean; moves: number;
}
const orientation: Quat = [0, 0, 0, 1];
const canonical = { source: {} } as MeshHandle;
const coarse = { source: {} } as MeshHandle;
const mineral = { source: { extras: { mineral: true } } } as unknown as MeshHandle;
const rock = (id: string, z: number, radius = 1): Piece => ({ id, model: "rock-s-0", position: [0, 0, z], radius, rotation: orientation });

function withField(pieces: Piece[], run: (f: {
  view: FieldView; live: Set<Drawn>; placed: Drawn[]; sprites: Sprite[];
  roots: Map<string, readonly MeshHandle[]>;
}) => void) {
  const saved = { document: globalThis.document, fields: SOL.fields, sites: SOL.sites };
  const field: Field = {
    id: "view-test", name: "View test", level: 1, siteId: null, kind: "ROCK", center: [0, 0, 0],
    area: { shape: "BALL", radius: 10000, flatten: 1 }, seed: 1, rocks: pieces, layers: [], bounds: 10000,
    tint: [.8, .7, .6], clump: null, keepOut: [], runs: [], lane: { share: 1, ramp: 0 }, ore: null,
  };
  SOL.fields = [field];
  SOL.sites = [];
  Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => ({
    createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }), putImageData() {},
  }) }) } });
  const live = new Set<Drawn>(), placed: Drawn[] = [], sprites: Sprite[] = [];
  const roots = new Map<string, readonly MeshHandle[]>();
  for (const piece of pieces) if (piece.model !== FIELD_MODELS.dust) {
    roots.set(piece.model, [canonical]);
    roots.set(`${piece.model}:far`, [coarse]);
    const mined = SOL_MINEABLES.get(piece.id), variant = mined?.seam ? ":seam" : mined?.kind === "ROCK" ? ":ore" : null;
    if (variant) {
      roots.set(`${piece.model}${variant}`, [canonical, mineral]);
      roots.set(`${piece.model}:far${variant}`, [coarse, mineral]);
    }
  }
  const ctx = { renderer: {
    fx: { upload() {}, ready: async () => {} }, forward: { add: (sprite: Sprite) => sprites.push(sprite) },
    world: { setVisible(instance: Drawn["instance"], on: boolean) { instance.visible = on; }, touch() {} },
    space: {
      placeCopies(mesh: MeshHandle, at: { position: Vec3; rotation: Quat }, options: { castsShadow: boolean }) {
        const item: Drawn = { instance: { mesh, paint: new Float32Array(3), glow: new Float32Array(3), visible: true },
          position: at.position, rotation: [...at.rotation], castsShadow: options.castsShadow, moves: 0 };
        live.add(item); placed.push(item); return [item];
      },
      remove(item: Drawn) { live.delete(item); },
      move(item: Drawn, at: { position: Vec3; rotation: Quat }) { item.position = at.position; item.rotation = [...at.rotation]; item.moves++; },
      local: (position: Vec3) => position,
    },
  } } as unknown as Pick<SceneContext, "renderer">;
  const view = createFieldView(ctx, () => roots);
  try { run({ view, live, placed, sprites, roots }); }
  finally { view.dispose(); SOL.fields = saved.fields; SOL.sites = saved.sites; Object.assign(globalThis, { document: saved.document }); }
}

test("projected radius selects exclusive representations with hysteresis and near-only pose work", () => {
  withField([rock("distance", 100)], ({ view, live, sprites }) => {
    let clock = 0;
    const frame = (pixels: number) => {
      sprites.length = 0;
      view.update([0, 0, 100 - (500 / pixels + .5)], orientation, Math.PI / 2, 1000, .21, ++clock);
    };
    frame(8);
    const first = [...live][0]!;
    expect(first.instance.mesh).toBe(canonical);
    expect(first.castsShadow).toBe(true);
    frame(5.5);
    expect([...live][0]).toBe(first);
    expect(first.moves).toBe(2);
    frame(5);
    const far = [...live][0]!;
    expect(far.instance.mesh).toBe(coarse);
    expect(far.castsShadow).toBe(false);
    frame(6.5);
    expect([...live][0]).toBe(far);
    expect(far.moves).toBe(0);
    frame(8);
    expect([...live][0]!.instance.mesh).toBe(canonical);
    expect(sprites).toHaveLength(0);
    frame(3);
    expect([...live][0]!.instance.mesh).toBe(coarse);
    frame(2.2);
    expect(live.size).toBe(1);
    frame(2);
    expect(live.size).toBe(0);
    expect(sprites).toHaveLength(1);
    expect(sprites[0]!.shape).toBe("disc");
    frame(2.5);
    expect(live.size).toBe(0);
    frame(2.8);
    expect(live.size).toBe(1);
    expect(sprites).toHaveLength(0);
    frame(.5);
    expect(live.size).toBe(0);
    expect(sprites).toHaveLength(0);
    frame(.75);
    expect(view.enabled().sprites).toBe(0);
    frame(.85);
    expect(sprites).toHaveLength(1);
  });
});

test("near pieces use full meshes and current server poses between rankings", () => {
  withField([rock("near", 20)], ({ view, live, placed }) => {
    view.update([0, 0, 0], orientation, Math.PI / 2, 1000, 0, 1);
    const item = [...live][0]!, initial = [...item.rotation];
    view.update([0, 0, 0], orientation, Math.PI / 2, 1000, .01, 2);
    expect(item.instance.mesh).toBe(canonical);
    expect(item.rotation).not.toEqual(initial);
    expect(item.moves).toBe(2);
    expect(placed).toHaveLength(1);
  });
});

test("a piece flown at 2.1 times stock top speed swaps to its full model no later in its approach than at stock", () => {
  // The size on screen (CSS px of radius) at which the full model is first placed, worst over pieces placed across more
  // than the travel between rankings (the rankings keep step with where the gather's grid is crossed).
  const worst = (speed: number) => {
    let most = 0;
    for (let phase = 0; phase < 24; phase++) {
      const at = phase * speed * 0.25 / 24;
      withField([rock("approach", at)], ({ view, live }) => {
        for (let z = -2000, clock = 0; z < at; z += speed / 60) {
          view.update([0, 0, z], orientation, Math.PI / 2, 1000, 1 / 60, ++clock);
          if ([...live].some(item => item.castsShadow)) { most = Math.max(most, 1 / (at - z - 0.5) * 500); break; }
        }
      });
    }
    return most;
  };
  const stock = worst(SHIP_STOCK.flight.maxSpeed);
  expect(stock).toBeLessThan(FIELD_VIEW.near * 2.5);
  expect(worst(SHIP_STOCK.flight.maxSpeed * 2.1)).toBeLessThan(stock * 1.25);
});

test("mineral color and mining light survive detail changes, break and respawn", () => {
  const mineable = [...SOL_MINEABLES.values()].find(m => m.seam)!;
  const piece = { ...mineable.rock, position: [0, 0, 20] as Vec3, radius: 1 };
  withField([piece], ({ view, live }) => {
    view.update([0, 0, 0], orientation, Math.PI / 2, 1000, 0, 1);
    expect([...live].map(item => item.instance.mesh)).toEqual([canonical, mineral]);
    const tint = [...[...live][1]!.instance.paint];
    view.hit(piece.id, mineable.health / 2, mineable.health);
    view.update([0, 0, -80], orientation, Math.PI / 2, 1000, .21, 2);
    expect([...live].map(item => item.instance.mesh)).toEqual([coarse, mineral]);
    expect([...live].every(item => item.instance.glow[0]! > .1)).toBe(true);
    expect([...live][1]!.instance.paint).toEqual(new Float32Array(tint));
    view.setBroken(new Set([piece.id]));
    expect(live.size).toBe(0);
    view.update([0, 0, -80], orientation, Math.PI / 2, 1000, .21, 3);
    expect(live.size).toBe(0);
    view.setBroken(new Set());
    view.update([0, 0, 0], orientation, Math.PI / 2, 1000, .21, 4);
    expect([...live].map(item => item.instance.mesh)).toEqual([canonical, mineral]);
    expect([...live][0]!.instance.glow).toEqual(new Float32Array(3));
    expect([...live][1]!.instance.glow.some(value => value > 0)).toBe(true);
  });
});

test("a mined rock's veins glow steadily in its ore's hue, a seam rock's brighter, and scenery stone not at all", () => {
  const glowOf = (piece: Piece) => {
    let glow: ArrayLike<number> = new Float32Array(3), count = 0;
    withField([{ ...piece, position: [0, 0, 20], radius: 1 }], ({ view, live }) => {
      // Steady: the same light over time, with no bolt landing.
      for (const seconds of [1, 2.5, 7]) {
        view.update([0, 0, 0], orientation, Math.PI / 2, 1000, .21, seconds);
        const items = [...live];
        count = items.length;
        glow = items.find(item => item.instance.mesh === mineral)?.instance.glow ?? new Float32Array(3);
        expect(items[0]!.instance.glow).toEqual(new Float32Array(3));
      }
    });
    return { sum: glow[0]! + glow[1]! + glow[2]!, count };
  };
  const common = [...SOL_MINEABLES.values()].find(m => m.kind === "ROCK" && !m.seam)!;
  const seam = [...SOL_MINEABLES.values()].find(m => m.kind === "ROCK" && m.seam)!;
  const [ore, rich, plain] = [glowOf(common.rock), glowOf(seam.rock), glowOf(rock("scenery", 20))];
  expect(ore.sum).toBeGreaterThan(0);
  expect(rich.sum).toBeGreaterThan(ore.sum);
  expect(plain).toEqual({ sum: 0, count: 1 });
});

test("collidable asymmetric wrecks preserve the physics pose across near and far tiers", () => {
  const piece = { ...rock("wreck", 1000, 30), model: "wreck-aft", rotation: [.2, 0, 0, Math.sqrt(.96)] as Quat };
  withField([piece], ({ view, live }) => {
    for (const [i, eye] of [[0, 0, 950], [0, 0, 0], [0, 0, -3000]].entries()) {
      view.update(eye as Vec3, orientation, Math.PI / 2, 1000, .21, i * 100);
      expect(live.size).toBe(1);
      expect([...live][0]!.rotation).toEqual(piece.rotation);
      expect([...live][0]!.instance.mesh).toBe(i === 2 ? coarse : canonical);
    }
  });
});
