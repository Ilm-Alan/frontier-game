import { expect, test } from "bun:test";
import { loadManifest } from "../../src/engine/assets";
import { mat4 } from "../../src/engine/math";
import type { Pack } from "../../src/engine/pack";
import type { Instance, InstanceOptions, MeshHandle } from "../../src/engine/world";
import { createActors } from "../../src/client/view/actors";
import type { LoadedPack, ViewContext } from "../../src/client/view/context";
import { createEffects, type Effects } from "../../src/client/view/effects";
import { createPets } from "../../src/client/view/pet";
import { CONTENT } from "../../src/shared/content";
import { starterInterior } from "../../src/shared/interior";
import { weaponRoot } from "../../src/shared/weapon-model";
import { HELD, heldRoot } from "../../src/shared/gear";
import { PERSON_FAR_ROOT, PERSON_ROOT } from "../../src/shared/person";
import { PET_SKELETONS } from "../../src/shared/pet-rig";
import type { Entity } from "../../src/shared/protocol";
import { RIGS, type RigDefinition, type RigKind } from "../../src/shared/rigs";
import { DEFAULT_COLOURS } from "../../src/shared/suit";

// Record the actual joint palettes and placements submitted by actors/pets. Only the GPU and asset payload are absent.
function scene() {
  const instances = new Set<Instance>(), palettes = new Map<number, Float32Array>();
  let joints = 0, serial = 0;
  const world = {
    occluders: new Set(),
    allocateJoints(count: number) { const at = joints; joints += count; return at; },
    releaseJoints(first: number) { palettes.delete(first); },
    setJoints(first: number, pose: Float32Array) { palettes.set(first, pose.slice()); },
    touch() {},
    addInstance(mesh: MeshHandle, at: Float32Array, options: InstanceOptions = {}) {
      const instance = { index: serial++, mesh, world: new Float32Array(at), tint: new Float32Array(12).fill(1),
        paint: new Float32Array([1, 1, 1]), glow: new Float32Array(3), visible: true, cover: 1, dynamic: true,
        castsShadow: true, skin: options.joints === undefined ? undefined : { joints: options.joints, posed: null, current: 0 } } as Instance;
      if (options.tint) instance.tint.set(options.tint);
      instances.add(instance);
      return instance;
    },
    removeInstance(instance: Instance) { instances.delete(instance); },
    setVisible(instance: Instance, visible: boolean) { instance.visible = visible; },
    setCover(instance: Instance, cover: number) { instance.cover = cover; },
  };
  function loaded(id: string, definitions: readonly { name: string; rig: RigDefinition }[]): LoadedPack {
    const roots: unknown[] = [], meshes = new Map<string, readonly MeshHandle[]>();
    const binds = new Float32Array(Math.max(...definitions.map(({ rig }) => rig.bones.length)) * 16);
    for (let i = 0; i < binds.length; i += 16) binds.set(mat4.create(), i);
    for (const definition of definitions) {
      const name = definition.name, bone = definition.rig.bones[0]!.name;
      const suit = name === PERSON_ROOT || name === PERSON_FAR_ROOT;
      const mesh = { name: suit ? `body:${name}` : name, vertexCount: 3, paint: { family: "actor" }, boundsMin: [-0.4, 0, -0.4], boundsMax: [0.4, 1.9, 0.4],
        source: { vertexOffset: 0, vertexCount: 1 } } as unknown as MeshHandle;
      meshes.set(name, [mesh]);
      roots.push({ name, extras: {}, skeleton: { inverseBindOffset: 0, bones: definition.rig.bones }, anchors:
        ["head", "muzzle"].map(anchor => ({ extras: { anchor }, bone, local: Array.from(mat4.create()), matrix: Array.from(mat4.create()) })) });
    }
    const pack = { json: { id, roots }, inverseBinds: binds, positions: new Float32Array([0, 1, 0]) } as unknown as Pack;
    return { pack, handle: { pack, roots: meshes, triangleBase: 0 } };
  }
  const person = loaded("person", [{ name: PERSON_ROOT, rig: RIGS.PERSON }, { name: PERSON_FAR_ROOT, rig: RIGS.PERSON },
    ...HELD.map(id => ({ name: heldRoot(id), rig: RIGS.PERSON }))]);
  const machines = loaded("machines", Object.values(CONTENT.enemies).map(enemy => ({
    name: `machine:${enemy.model ?? enemy.id}`, rig: RIGS[enemy.rig as RigKind],
  })));
  const weapons = loaded("weapons", [...new Set(Object.values(CONTENT.weaponTypes).map(type => weaponRoot(type.id)))]
    .map(name => ({ name, rig: RIGS.PERSON })));
  const pets = loaded("pets", Object.entries(PET_SKELETONS).map(([name, skeleton]) => ({ name, rig: skeleton.rig })));
  const ctx = { renderer: { world, forward: { add() {} } }, audio: { footstep() {}, cue() {}, hold() {}, stop() {} },
    camera: () => ({ eye: [0, 0, 0], target: [0, 0, -1], viewProj: mat4.perspective(mat4.create(), Math.PI / 3, 16 / 9, 0.1) }),
    pack: async (id: string) => id === "person" ? person : id === "machines" ? machines : id === "pets" ? pets : weapons,
  } as unknown as ViewContext;
  function snapshot(name: string) {
    const instance = [...instances].find(instance => instance.mesh.name === name && instance.visible);
    expect(instance).toBeDefined();
    const palette = palettes.get(instance!.skin!.joints);
    expect(palette?.length).toBeGreaterThan(0);
    return { world: Array.from(instance!.world), joints: Array.from(palette!) };
  }
  return { ctx, snapshot };
}

function globals(values: Record<string, unknown>) {
  const previous = Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
}

function player(id: string): Entity {
  return { id, kind: "PLAYER", colours: DEFAULT_COLOURS,
    motion: { position: [0, 0, -4], orientation: [0, 0, 0, 1], velocity: [0, 0, 0], locomotion: "GROUNDED" } } as unknown as Entity;
}

test("independent actor scenes draw the same entity's idle after different unrelated histories", async () => {
  async function replay(id: string, history: boolean) {
    const stage = scene(), actors = await createActors(stage.ctx), entity = player(id);
    try {
      if (history) {
        const other = player("unrelated-player");
        actors.create(other, true);
        for (let frame = 0; frame < 37; frame++) actors.update(other.id, other.motion, 1 / 60);
        actors.remove(other.id);
      }
      actors.create(entity, true);
      const frames = [];
      // Actors have an elapsed animation clock, not an absolute-time API: both target lifetimes start here.
      for (let frame = 0; frame < 60; frame++) {
        actors.update(entity.id, entity.motion, 1 / 60, false, false, 10_000 + frame * 1000 / 60);
        frames.push(stage.snapshot(`body:${PERSON_ROOT}`));
      }
      return frames;
    } finally { actors.clear(); }
  }
  const first = await replay("player-1", false);
  expect(await replay("player-1", true)).toEqual(first);
  expect(await replay("player-2", true)).not.toEqual(first);
  expect(first[0]).not.toEqual(first.at(-1));
});

test("failed pet preparation remains unready and propagates the required load error", async () => {
  const restore = globals({ location: { search: "" } });
  const stage = scene(), failure = new Error("pets unavailable");
  stage.ctx.pack = async () => { throw failure; };
  const pets = createPets(stage.ctx, { people: () => [], feet: () => false, bedHeight: () => 0 });
  const item = Object.values(CONTENT.items).find(item => item.kind === "DECOR" && item.model === "pet:CAT")!;
  const bare = starterInterior(), room = bare.rooms.find(entry => entry.placement)!.design;
  const interior = { ...bare, placements: [...bare.placements, { id: "pet", item: item.id, room, at: [0, 0] as const, turn: 0 }] };
  try {
    expect(await pets.prepare(interior).catch(error => error)).toBe(failure);
    expect(pets.ready(interior)).toBe(false);
    expect(pets.ready(bare)).toBe(true);
  } finally { pets.clear(); restore(); }
});

test("independently created effects replay an event key after different effect and pool histories", async () => {
  const image = () => ({ data: new Uint8ClampedArray(512 * 512 * 4) });
  let pending = 0;
  const sheets = Promise.withResolvers<void>();
  const restore = globals({
    document: { createElement: () => ({ getContext: () => ({ createImageData: image, getImageData: image, putImageData() {}, drawImage() {} }) }) },
    fetch: async (url: string) => {
      if (url.includes("manifest")) return new Response(JSON.stringify({ build: "test", identity: true }));
      pending++;
      return new Response(new Uint8Array());
    },
    createImageBitmap: async () => ({ close() {} }),
  });
  const consumers: Effects[] = [];
  try {
    await loadManifest();
    function consumer() {
      const sprites: unknown[] = [], bursts: unknown[] = [];
      const fx = createEffects({
        renderer: {
          fx: { upload(name: string) { if (name.endsWith(":straight") && --pending === 0) sheets.resolve(); }, ready: async () => {} },
          forward: { add: (sprite: unknown) => sprites.push(sprite) },
          particles: { define: () => 0, emit: (burst: unknown) => bursts.push(structuredClone(burst)), advance() {}, clear() {} },
        },
        camera: () => ({ eye: [1004, 3, 7], target: [1000, 1, 0] }),
        audio: { shot() {}, hit() {}, cue() {}, hold() {}, stop() {} },
      } as unknown as ViewContext, {
        anchor: () => false, yaw: () => 0, size: () => false, entity: () => undefined, form() {},
      }, { localId: () => null, surge: () => 0, recoil() {}, hit() {} });
      consumers.push(fx);
      function replay(seed: string) {
        sprites.length = bursts.length = 0;
        fx.play("interruptShatter", [1000, 0, 0], { seed });
        const frames: unknown[] = [];
        for (let frame = 0; frame < 51; frame++) {
          sprites.length = 0;
          fx.update(1 / 60);
          frames.push(...structuredClone(sprites));
        }
        return { sprites: frames, bursts: structuredClone(bursts) };
      }
      return { fx, replay };
    }
    const first = consumer(), second = consumer(), changed = consumer();

    await sheets.promise;
    second.replay("unrelated:13");
    second.fx.clear();
    const expected = first.replay("event:42");
    expect(expected.sprites.length).toBeGreaterThan(0);
    expect(expected.bursts.length).toBeGreaterThan(0);
    expect(second.replay("event:42")).toEqual(expected);
    expect(changed.replay("event:43")).not.toEqual(expected);
  } finally {
    for (const fx of consumers) fx.clear();
    restore();
  }
});
