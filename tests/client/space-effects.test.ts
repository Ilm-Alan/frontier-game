import { describe, expect, test } from "bun:test";
import type { Sprite } from "../../src/engine/forward";
import { add, axisAngle, cross, dot, length, scale, sub, type Vec3 } from "../../src/shared/flight";
import { SpaceFrame } from "../../src/engine/space";
import type { GpuWorld } from "../../src/engine/world";
import type { SceneContext } from "../../src/client/scenes/context";
import { createFlightEffects, flightShake } from "../../src/client/space/effects";
import { createFightFx, type BodyShape } from "../../src/client/space/fight-fx";
import { createMiningFx, type DrawnFragment, type MiningFx, type MiningView } from "../../src/client/space/mining-fx";
import { CONTENT } from "../../src/shared/content";
import { createRaceFx } from "../../src/client/space/race-fx";
import { Renderer } from "../../src/engine/renderer";
import { Forward } from "../../src/engine/forward";
import { GLINT } from "../../src/client/space/glints";

/** Record the actual sprite parameters without loading packs or creating a GPU renderer. */
function renderer(space: Pick<SpaceFrame, "local"> = { local: (point: readonly number[]) => [...point] as Vec3 }) {
  const sprites: Sprite[] = [];
  const ctx = {
    renderer: {
      space,
      world: {},
      fx: { upload: () => 0, ready: async () => {} },
      forward: { add: (sprite: Sprite) => sprites.push(structuredClone(sprite)) },
    },
    pack: async () => ({ pack: { json: { roots: [] } }, handle: { roots: new Map() } }),
    size: () => ({ width: 1280, height: 720, scale: 1 }),
  } as unknown as SceneContext;
  return { ctx, sprites };
}
const VIEW: MiningView = { eye: [0, 0, -40], rotation: [0, 0, 0, 1], fovY: Math.PI / 3, seconds: 0.04 };
const POINT: Vec3 = [2, 1, 3], HUE: Vec3 = [1.2, 0.6, 0.25];
/** A body at the origin with a 6 m round shield. */
const SHIELDED: BodyShape = { position: [0, 0, 0], orientation: [0, 0, 0, 1], bound: 6, reach: () => 6, support: () => 6, rayHit: () => null };

/** Only the sheet's canvas boundary is replaced; pickup lifetime and submitted artwork stay real. */
function withPickupCanvas(draw: () => void) {
  const document = globalThis.document;
  Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => ({
    createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
    putImageData() {},
  }) }) } });
  try { draw(); } finally { Object.assign(globalThis, { document }); }
}

/** Seconds each fragment's glint is up, and the longest it went dark, over `seconds` of frames `step` apart. */
function watchGlints(fx: MiningFx, sprites: Sprite[], fragments: DrawnFragment[], seconds: number, step = 0.05) {
  const lit = new Map(fragments.map(f => [f.id, 0])), dark = new Map(fragments.map(f => [f.id, 0])), longest = new Map(fragments.map(f => [f.id, 0]));
  const rays: Sprite[] = [];
  for (let t = 0; t < seconds; t += step) {
    sprites.length = 0;
    fx.draw({ ...VIEW, seconds: step }, [], fragments);
    const glints = sprites.filter(sprite => sprite.texture === GLINT.sheet && sprite.color[0] + sprite.color[1] + sprite.color[2] > 0.3);
    rays.push(...glints);
    for (const f of fragments) {
      if (glints.some(sprite => length(sub(sprite.center, f.position)) < 2)) { lit.set(f.id, lit.get(f.id)! + step); dark.set(f.id, 0); }
      else { dark.set(f.id, dark.get(f.id)! + step); longest.set(f.id, Math.max(longest.get(f.id)!, dark.get(f.id)!)); }
    }
  }
  return { lit, longest, rays };
}

test("every fly-through pickup flashes and goes dark between, never for long, crowded loot and victim drops included", () => withPickupCanvas(() => {
  const { ctx, sprites } = renderer(), fx = createMiningFx(ctx);
  const items = Object.values(CONTENT.items);
  const itemIds = [
    "IRON_ORE", "STARGLASS", "SCRAP_PLATE", "BURNT_CAPACITOR", "FUSE_CLIP",
    ...(["UNCOMMON", "RARE"] as const).map(rarity => items.find(item => "rarity" in item && item.rarity === rarity)!.id),
    items.find(item => item.kind === "DECOR")!.id, items.find(item => item.kind === "BLUEPRINT")!.id,
  ];
  const fragments = Array.from({ length: 72 }, (_, i) => ({
    id: `${i % 2 ? "victim-drop" : "salvage"}:${i}`, itemId: itemIds[i % itemIds.length]!,
    position: [i * 10, 0, 100] as Vec3, seam: i === 1,
  }));
  const { lit, longest } = watchGlints(fx, sprites, fragments, 30);
  for (const f of fragments) {
    expect(lit.get(f.id)!).toBeGreaterThan(0);
    expect(lit.get(f.id)!).toBeLessThan(25);
    expect(longest.get(f.id)!).toBeLessThan(5);
  }
  fx.clear();
  sprites.length = 0;
  fx.draw(VIEW, [], []);
  expect(sprites).toEqual([]);
}));

test("a rarer pickup flashes more often, in its rarity's colour", () => withPickupCanvas(() => {
  const { ctx, sprites } = renderer(), fx = createMiningFx(ctx);
  const items = Object.values(CONTENT.items);
  const of = (rarity: string) => items.filter(item => "rarity" in item && item.rarity === rarity).slice(0, 6);
  const tiers = (["COMMON", "UNCOMMON", "RARE"] as const).map((rarity, row) => of(rarity).map((item, i) => ({
    id: `${rarity}:${i}`, itemId: item.id, position: [i * 10, row * 10, 100] as Vec3, seam: false,
  })));
  const { lit, rays } = watchGlints(fx, sprites, tiers.flat(), 60);
  const share = tiers.map(row => row.reduce((sum, f) => sum + lit.get(f.id)!, 0) / row.length);
  expect(share[1]!).toBeGreaterThan(share[0]!);
  expect(share[2]!).toBeGreaterThan(share[1]!);
  const near = (row: number) => rays.filter(sprite => Math.abs(sprite.center[1] - row * 10) < 2);
  for (const sprite of near(0)) expect(sprite.color[0]).toBeGreaterThan(sprite.color[2]); // white-gold
  for (const sprite of near(2)) expect(sprite.color[2]).toBeGreaterThan(sprite.color[0]); // blue
}));

test("a pickup runs every glint in turn as it appears, whatever its rarity, even into a scene already drawing others", () => withPickupCanvas(() => {
  const { ctx, sprites } = renderer(), fx = createMiningFx(ctx);
  const items = Object.values(CONTENT.items);
  const old = [{ id: "old", itemId: "IRON_ORE", position: [0, 20, 100] as Vec3, seam: false }];
  watchGlints(fx, sprites, old, 7);
  const rare = items.find(item => "rarity" in item && item.rarity === "RARE")!.id;
  const drops = Array.from({ length: 12 }, (_, i) => ({ id: `drop:${i}`, itemId: i ? "DRONE_ANTENNA" : rare, position: [i * 10, 0, 100] as Vec3, seam: false }));
  const lit = new Set<string>(), rareCounts: number[] = [];
  for (let t = 0; t < GLINT.life + GLINT.stagger; t += 0.05) {
    sprites.length = 0;
    fx.draw({ ...VIEW, seconds: 0.05 }, [], [...old, ...drops]);
    const glints = sprites.filter(sprite => sprite.texture === GLINT.sheet && sprite.color[0] + sprite.color[1] + sprite.color[2] > 0.3);
    for (const f of drops) if (glints.some(sprite => length(sub(sprite.center, f.position)) < 2)) lit.add(f.id);
    rareCounts.push(glints.filter(sprite => length(sub(sprite.center, drops[0]!.position)) < 2).length);
  }
  expect([...lit].sort()).toEqual(drops.map(f => f.id).sort());
  // The rare's two glints ripple: the first comes up alone, the second joins it before it fades.
  expect(rareCounts.find(count => count > 0)).toBe(1);
  expect(Math.max(...rareCounts)).toBe(GLINT.tiers.RARE.slots);
}));

test("a far pickup's glint is smaller on screen than a near one's", () => withPickupCanvas(() => {
  const { ctx, sprites } = renderer(), fx = createMiningFx(ctx);
  const pixel = 2 * Math.tan(VIEW.fovY / 2) / 720;
  const fragments = [{ id: "near", position: [0, 0, 0] as Vec3 }, { id: "far", position: [0, 0, 1200] as Vec3 }]
    .map(f => ({ ...f, itemId: "IRON_ORE", seam: false }));
  const { rays } = watchGlints(fx, sprites, fragments, 30);
  const widest = (f: typeof fragments[number]) => Math.max(...rays.filter(sprite => length(sub(sprite.center, f.position)) < 2)
    .map(sprite => 2 * length(sprite.right) / (length(sub(sprite.center, VIEW.eye)) * pixel)));
  expect(widest(fragments[0]!)).toBeGreaterThan(24);
  expect(widest(fragments[1]!)).toBeLessThan(widest(fragments[0]!) * 0.6);
}));

test("pickup glints follow drift and rebases, and stop on collection or disappearance", () => withPickupCanvas(() => {
  let origin: Vec3 = [320000000, -24000000, 86000000];
  const { ctx, sprites } = renderer({ local: point => sub(point, origin) }), fx = createMiningFx(ctx);
  const fragment = { id: "drifting-ore", itemId: "IRON_ORE", position: add(origin, POINT), seam: false };
  const view = { ...VIEW, eye: add(origin, VIEW.eye), seconds: 0 };
  // Every glint stays within its pickup's reach (under a metre) of where the pickup is drawn now, once one comes up.
  const held = () => {
    for (let i = 0; i < 120 && !sprites.some(sprite => sprite.texture === GLINT.sheet); i++) {
      sprites.length = 0;
      fx.draw({ ...view, seconds: 0.05 }, [], [fragment]);
    }
    const glints = sprites.filter(sprite => sprite.texture === GLINT.sheet);
    expect(glints.length).toBeGreaterThan(0);
    for (const glint of glints) expect(length(sub(glint.center, sub(fragment.position, origin)))).toBeLessThan(1);
  };
  held();
  fragment.position = add(fragment.position, [8, -3, 4]);
  origin = add(origin, [1024, 0, -1024]);
  sprites.length = 0;
  fx.draw(view, [], [fragment]);
  held();
  fx.collect({ fragmentId: fragment.id, itemId: fragment.itemId, count: 1, position: fragment.position });
  sprites.length = 0;
  fx.draw({ ...view, seconds: 0.05 }, [], [fragment]);
  expect(sprites.some(sprite => sprite.texture === GLINT.sheet)).toBe(false);
  expect(sprites.length).toBeGreaterThan(0); // The confirmed collection flourish still runs.
  sprites.length = 0;
  fx.draw({ ...view, seconds: 1 }, [], []);
  expect(sprites).toEqual([]);
  fx.draw(view, [], [{ ...fragment, id: "expired" }]);
  sprites.length = 0;
  fx.draw(view, [], []);
  expect(sprites).toEqual([]);
  fx.draw(view, [], [{ ...fragment, id: "cleared" }]);
  fx.clear();
  sprites.length = 0;
  fx.draw(view, [], []);
  expect(sprites).toEqual([]);
}));

describe("seeded space cosmetics", () => {
  for (const kind of ["spark", "burst"] as const) {
    test(`the same mining ${kind} repeats after unrelated events and clearing`, () => {
      const { ctx, sprites } = renderer(), fx = createMiningFx(ctx);
      function draw(seed: string) {
        if (kind === "spark") fx.spark(POINT, HUE, seed);
        else fx.burst(POINT, 4, HUE, seed);
        sprites.length = 0;
        for (const seconds of [0.04, 0.08, 0.13]) fx.draw({ ...VIEW, seconds }, [], []);
        return structuredClone(sprites);
      }
      const first = draw("bolt:ship-1:1200:rock-8");
      expect(first.length).toBeGreaterThan(7);
      fx.clear();
      draw("unrelated:bolt");
      fx.clear();
      expect(draw("bolt:ship-1:1200:rock-8")).toEqual(first);
      fx.clear();
      expect(draw("bolt:ship-1:1300:rock-8")).not.toEqual(first);
    });
  }

  test("the same shield strike repeats its motes", () => {
    const { ctx, sprites } = renderer();
    const fx = createFightFx(ctx, () => SHIELDED);
    function draw(seed: string) {
      fx.struck("enemy-2", POINT, seed);
      sprites.length = 0;
      for (const seconds of [0.04, 0.08, 0.13]) fx.draw({ ...VIEW, seconds });
      return structuredClone(sprites);
    }
    // Both runs see the same camera before the event arrives.
    fx.draw({ ...VIEW, seconds: 0 });
    const first = draw("enemy_hit:enemy-2:1200");
    expect(first.length).toBeGreaterThan(10);
    fx.clear();
    draw("unrelated:shield");
    fx.clear();
    expect(draw("enemy_hit:enemy-2:1200")).toEqual(first);
    fx.clear();
    expect(draw("enemy_hit:enemy-2:1300")).not.toEqual(first);
  });

  test("dust and Warp streak layouts repeat in fresh renderers", () => {
    for (const warping of [false, true]) {
      const first = renderer(), second = renderer();
      const view = { ...VIEW, position: [0, 0, 0] as Vec3, velocity: [20, 0, 500] as Vec3, warping };
      createFlightEffects(first.ctx).draw(view, []);
      createFlightEffects(second.ctx).draw(view, []);
      expect(first.sprites.length).toBeGreaterThan(0);
      expect(second.sprites).toEqual(first.sprites);
    }
  });

  test("dust thickens with speed: cruise is sparse and dim beside a ship far faster", () => {
    const lit = (speed: number) => {
      const { ctx, sprites } = renderer();
      createFlightEffects(ctx).draw({ ...VIEW, position: [0, 0, 0] as Vec3, velocity: [0, 0, speed] as Vec3, warping: false }, []);
      return { count: sprites.length, light: sprites.reduce((sum, sprite) => sum + sprite.color[0]!, 0) };
    };
    const rest = lit(0), cruise = lit(150), fast = lit(5000);
    expect(cruise.count).toBeGreaterThan(rest.count);
    expect(fast.count).toBeGreaterThan(cruise.count * 2);
    expect(fast.light).toBeGreaterThan(cruise.light * 4);
  });

  test("impact shake varies with authoritative tick and time and stays bounded", () => {
    const steps = [0.04, 0.08, 0.13];
    const first: Vec3[] = [], second: Vec3[] = [];
    let seconds = 0;
    for (const dt of steps) { seconds += dt; first.push(flightShake(1200, seconds)); }
    flightShake(9999, 20);
    seconds = 0;
    for (const dt of steps) { seconds += dt; second.push(flightShake(1200, seconds)); }
    expect(second).toEqual(first);
    expect(first[1]).not.toEqual(first[0]);
    expect(flightShake(1300, seconds)).not.toEqual(first[2]);
    for (const value of first.flat()) {
      expect(value).toBeGreaterThanOrEqual(-0.5);
      expect(value).toBeLessThan(0.5);
    }
  });
});

describe("ship-centred flight flow", () => {
  const position: Vec3 = [320000400, -24000000, 86000400];
  const eye = add(position, [0, 10.1, -33.6]);
  const rotation = axisAngle([1, 0, 0], 0.17);
  const base = { ...VIEW, position, eye, rotation, velocity: [0, 0, 300] as Vec3, warping: false };

  for (const warping of [false, true]) {
    const label = warping ? "Warp" : "dust", box = warping ? 600 : 120;
    const velocity: Vec3 = [80, 15, warping ? 12000 : 280];
    test(`${label} volume stays on the ship while the camera orbits`, () => {
      for (const boom of [[0, 10.1, -33.6], [75, 50, 10], [-60, -30, 25]] as Vec3[]) {
        const { ctx, sprites } = renderer();
        createFlightEffects(ctx).draw({ ...base, velocity, warping, eye: add(position, boom) }, []);
        expect(sprites.length).toBeGreaterThan(10);
        for (const sprite of sprites) expect(length(sub(sprite.center, position))).toBeLessThan(box / 2);
      }
    });

    test(`${label} is not rotated or recentered by camera attitude, including stopped dust`, () => {
      for (const speed of warping ? [1] : [0, 0.001, 1]) {
        const { ctx, sprites } = renderer(), effects = createFlightEffects(ctx);
        const view = { ...base, velocity: scale(velocity, speed), warping };
        effects.draw(view, []);
        const first = structuredClone(sprites);
        sprites.length = 0;
        effects.draw({ ...view, rotation: axisAngle([0, 1, 0], 1.3) }, []);
        expect(sprites).toEqual(first);
      }
    });

    test(`${label} streaks follow velocity through rear, diagonal, sideways and front camera orbits`, () => {
      const { ctx, sprites } = renderer(), effects = createFlightEffects(ctx);
      for (const degrees of [0, 30, 45, 60, 90, 135, 180]) {
        const angle = degrees * Math.PI / 180;
        const eye = add(position, [40 * Math.sin(angle), 10, -40 * Math.cos(angle)]);
        for (const speed of warping ? [1] : [0.00001, 1]) {
          sprites.length = 0;
          effects.draw({ ...base, velocity: scale(velocity, speed), warping, eye }, []);
          expect(sprites.length).toBeGreaterThan(10);
          for (const sprite of sprites) {
            expect(length(cross(sprite.up, velocity)) / (length(sprite.up) * length(velocity))).toBeLessThan(1e-12);
            expect(Math.abs(dot(sprite.right, sprite.up))).toBeLessThan(1e-9);
          }
        }
      }
    });

    test(`${label} motes stay world-anchored across lattice cells and a floating-origin rebase`, () => {
      const rebases: Vec3[] = [];
      const space = new SpaceFrame({} as GpuWorld, delta => rebases.push(delta));
      const { ctx, sprites } = renderer(space), effects = createFlightEffects(ctx);
      const view = { ...base, position: [...position] as Vec3, eye: [...eye] as Vec3, velocity, warping };
      space.rebase(sub(view.eye, [2047.9, 0, 0]));
      space.camera(view.eye, rotation, view.fovY, 0.3);
      effects.draw(view, []);
      const origin = space.originAt;
      const first = sprites.map(sprite => add(sprite.center, origin));
      // Begin on a cell boundary, then move across it. Common motes must not follow either the ship or the GPU origin.
      view.position[0] += 0.25; view.eye[0] += 0.25;
      space.camera(view.eye, rotation, view.fovY, 0.3);
      sprites.length = 0;
      effects.draw(view, []);
      const nextOrigin = space.originAt;
      const second = sprites.map(sprite => add(sprite.center, nextOrigin));
      let stationary = 0;
      for (const point of first) if (second.some(other => length(sub(other, point)) < 1e-6)) stationary++;
      expect(stationary).toBeGreaterThan(first.length * 0.9);
      expect(rebases.length).toBe(2);
    });
  }

  test("Warp's hollow follows the ship's velocity axis, never camera forward", () => {
    const { ctx, sprites } = renderer();
    const velocity: Vec3 = [0, 0, 12000], flow = scale(velocity, 1 / length(velocity));
    const effects = createFlightEffects(ctx);
    for (const boom of [[0, 10, -40], [28, 10, -28], [40, 10, 0], [28, 10, 28]] as Vec3[]) {
      sprites.length = 0;
      effects.draw({ ...base, velocity, warping: true, eye: add(position, boom) }, []);
      expect(sprites.length).toBeGreaterThan(10);
      for (const sprite of sprites) {
        const fromShip = sub(sprite.center, position), distance = length(fromShip);
        const off = Math.acos(Math.min(1, Math.abs(dot(fromShip, flow)) / distance));
        expect(off).toBeGreaterThan(0.2);
      }
    }
  });
});

test("effects constructed in the cabin submit to each active native exterior queue, then return to the local queue", () => withPickupCanvas(() => {
  const local: Sprite[] = [], exterior: Sprite[] = [];
  const native = Object.assign(Object.create(Renderer.prototype), {
    inFlight: 0, finish: { aa: "taa" }, enabled: {}, frameForward: Object.assign(Object.create(Forward.prototype), { queued: exterior }), targets: {},
  });
  const stage = Object.assign(Object.create(Renderer.prototype), {
    exterior: native, inFlight: 0, frameForward: Object.assign(Object.create(Forward.prototype), { queued: local }), finish: { aa: "taa" }, enabled: {},
    resolved: { frames: 0 }, space: { instances: new Set(), local: (point: Vec3) => [...point] as Vec3 },
    world: { renderLayer() {} },
    fx: renderer().ctx.renderer.fx, gpu: { memory: { bytes: 0 } }, quality: { shadowDetail: "HIGH" },
  }) as Renderer;
  const ctx = { ...renderer().ctx, renderer: stage };
  const mining = createMiningFx(ctx);
  const fight = createFightFx(ctx, () => SHIELDED);
  const race = createRaceFx(ctx);
  const gate = { position: [0, 0, 100] as Vec3, normal: [0, 0, 1] as Vec3, radius: 20 };
  mining.spark(POINT, HUE, "native-mining");
  fight.struck("target", POINT, "native-shield");
  const loot = { id: "window-loot", itemId: "IRON_ORE", position: POINT, seam: false };
  // Bring the loot's glint up on the stage's own queue; the frames below hold the clock there.
  for (let i = 0; i < 120 && !local.some(sprite => sprite.texture === GLINT.sheet); i++) mining.draw({ ...VIEW, seconds: 0.05 }, [], [loot]);
  local.length = 0;
  const draw = () => {
    let before = exterior.length + local.length;
    mining.draw({ ...VIEW, seconds: 0 }, [{ position: POINT, velocity: [0, 0, 100], travelled: 20, kind: "OWN" }], [loot]);
    expect(exterior.length + local.length).toBeGreaterThan(before);
    before = exterior.length + local.length;
    fight.draw({ ...VIEW, seconds: 0 });
    expect(exterior.length + local.length).toBeGreaterThan(before);
    before = exterior.length + local.length;
    race.beacons(VIEW, [gate]);
    race.draw(VIEW, [gate], [{ strength: 1, ahead: 0, role: "START" }]);
    expect(exterior.length + local.length).toBeGreaterThan(before);
  };
  // Both cabin-window and open-helm submission choose the native queue; construction must not retain the local one.
  for (const window of [{ eye: POINT, target: [0, 0, 1] as Vec3, fovY: 1, near: 0.05 }, null]) {
    stage.renderExterior(draw, window);
    expect(local).toHaveLength(0);
    expect(exterior.some(sprite => sprite.texture === GLINT.sheet && sprite.color[0] > 0)).toBe(true);
    const submitted = exterior.length;
    draw();
    expect(exterior).toHaveLength(submitted);
    expect(local.length).toBeGreaterThan(0);
    local.length = 0;
    exterior.length = 0;
  }
}));
