import { expect, spyOn, test } from "bun:test";
import { createActors } from "../../src/client/view/actors";
import type { LoadedPack, ViewContext } from "../../src/client/view/context";
import { Animator } from "../../src/client/anim/animator";
import { mat4, type Vec3 } from "../../src/engine/math";
import type { Pack } from "../../src/engine/pack";
import type { Instance, InstanceOptions, MeshHandle } from "../../src/engine/world";
import { CONTENT } from "../../src/shared/content";
import { weaponRoot } from "../../src/shared/weapon-model";
import { HELD, heldRoot } from "../../src/shared/gear";
import { PERSON_FAR_ROOT, PERSON_ROOT } from "../../src/shared/person";
import type { ActionId, Entity } from "../../src/shared/protocol";
import { RIGS, type RigKind } from "../../src/shared/rigs";
import { DEFAULT_COLOURS, SUIT_CHANNELS } from "../../src/shared/suit";
import { createWorld, initialMotion, RUN_SPEED, type Box } from "../../src/shared/ground";
import type { Terrain } from "../../src/shared/terrain";

test("angled wall slides keep airborne knees on the committed jump course", async () => {
  const floor: Box = { id: "floor", kind: "FLOOR", center: [0, -0.1, 0], size: [40, 0.2, 40] };
  const wall: Box = { id: "wall", kind: "WALL", center: [0, 2, 0.1], size: [40, 4, 0.2] };
  const knees = ["Shin.L", "Shin.R"].map(name => RIGS.PERSON.bones.findIndex(bone => bone.name === name));
  for (const heading of [-Math.PI / 4, Math.PI / 4]) for (const start of [-2, -0.36]) {
    const courses = await Promise.all([true, false].map(async blocked => {
      const stage = scene(), actors = await createActors(stage.ctx), entity = player(0);
      entity.motion = initialMotion([0, 0, start]);
      const world = createWorld(blocked ? [floor, wall] : [floor]);
      actors.create(entity, true);
      return { stage, actors, entity, world };
    }));
    let slid = false;
    try {
      for (let frame = 0; frame < 48; frame++) {
        const t = frame / 60;
        for (const course of courses) {
          const moving = t >= 0.2;
          course.entity.motion = course.world.stepMovement(course.entity.motion, {
            x: moving ? Math.sin(heading) * RUN_SPEED : 0,
            z: moving ? Math.cos(heading) * RUN_SPEED : 0,
            jump: frame === 12, yaw: heading + (t > 0.6 ? 0.6 : 0),
          }, 1 / 60);
          course.actors.update(course.entity.id, course.entity.motion, 1 / 60);
          course.actors.frame(1 / 60);
        }
        const blocked = courses[0]!, free = courses[1]!, motion = blocked.entity.motion;
        if (motion.locomotion !== "AIRBORNE" || Math.abs(motion.velocity[2]) > 0.001 || t < 0.5) continue;
        slid = Math.abs(motion.velocity[0]) > 1;
        for (const knee of knees) {
          const a = blocked.stage.lastPose, b = free.stage.lastPose, offset = knee * 16 + 12;
          const gap = Math.hypot(a[offset]! - b[offset]!, a[offset + 1]! - b[offset + 1]!, a[offset + 2]! - b[offset + 2]!);
          expect(gap, `heading ${heading}, start ${start}, knee ${knee}, ${t}s`).toBeLessThan(0.025);
        }
      }
      expect(slid, "exercised a sideways wall slide during flight").toBe(true);
    } finally { for (const course of courses) course.actors.clear(); }
  }
});

/** A recording scene: real actor/model/animator code, without a GPU or packed triangle payload. */
function scene() {
  const instances = new Set<Instance>();
  let serial = 0, joints = 0, uploads = 0, vertices = 0;
  let lastPose: Float32Array = new Float32Array(0);
  const allocation = (instance: Instance): number =>
    instance.skin && instance.visible && instance.cover > 0 ? instance.mesh.vertexCount : 0;
  const world = {
    occluders: new Set(), allocateJoints(count: number) { const at = joints; joints += count; return at; }, releaseJoints() {},
    setJoints(_first: number, matrices: Float32Array) { uploads++; lastPose = matrices; }, touch() {},
    addInstance(mesh: MeshHandle, at: Float32Array, options: InstanceOptions = {}) {
      const instance = { index: serial++, mesh, world: new Float32Array(at), tint: new Float32Array(12).fill(1),
        paint: new Float32Array([1, 1, 1]), glow: new Float32Array(3), visible: true, cover: 1, dynamic: true,
        castsShadow: true, skin: options.joints === undefined ? undefined : { joints: options.joints, posed: null, current: 0 } } as Instance;
      if (options.tint) instance.tint.set(options.tint);
      instances.add(instance);
      vertices += allocation(instance);
      return instance;
    },
    removeInstance(instance: Instance) { if (instances.delete(instance)) vertices -= allocation(instance); },
    setVisible(instance: Instance, on: boolean) {
      vertices -= allocation(instance);
      instance.visible = on;
      vertices += allocation(instance);
    },
    setCover(instance: Instance, cover: number) {
      vertices -= allocation(instance);
      instance.cover = cover;
      vertices += allocation(instance);
    },
  };
  const binds = new Float32Array(16 * 128);
  for (let i = 0; i < 128; i++) binds.set(mat4.create(), i * 16);
  function loaded(id: string, definitions: readonly { name: string; rig: RigKind; suit?: boolean; tool?: boolean }[]): LoadedPack {
    const roots: unknown[] = [], meshes = new Map<string, readonly MeshHandle[]>();
    for (const definition of definitions) {
      const name = definition.name, bone = RIGS[definition.rig].bones[0]!.name;
      const count = definition.tool ? 744 : name === PERSON_FAR_ROOT ? 6_000 : 24_000;
      const mesh = { name: definition.suit ? `${Object.keys(SUIT_CHANNELS)[0]}:cloth` : definition.name,
        vertexCount: count, paint: { family: "actor" }, boundsMin: [-0.4, 0, -0.4], boundsMax: [0.4, 1.9, 0.4],
        source: { vertexOffset: 0, vertexCount: 1 } } as unknown as MeshHandle;
      // Several material groups, including more than one light: a held model is not a single body mesh.
      meshes.set(name, id === "weapons"
        ? ["actor", "actor", "actor", "actor", "emissive", "emissive"].map((family, i) =>
          ({ ...mesh, name: `${name}:${i}`, paint: { family } }) as MeshHandle)
        : [mesh]);
      roots.push({ name, extras: {},
        skeleton: { inverseBindOffset: 0, bones: RIGS[definition.rig].bones }, anchors:
        ["head", "muzzle"].map(anchor => ({ extras: { anchor }, bone, local: Array.from(mat4.create()), matrix: Array.from(mat4.create()) })) });
    }
    const pack = { json: { id, roots }, inverseBinds: binds, positions: new Float32Array([0, 1, 0]) } as unknown as Pack;
    return { pack, handle: { pack, roots: meshes, triangleBase: 0 } };
  }
  const person = loaded("person", [{ name: PERSON_ROOT, rig: "PERSON", suit: true }, { name: PERSON_FAR_ROOT, rig: "PERSON", suit: true },
    ...HELD.map(id => ({ name: heldRoot(id), rig: "PERSON" as const, tool: true }))]);
  const machines = loaded("machines", [...Object.values(CONTENT.enemies), ...CONTENT.dev.enemies.map(id => CONTENT.enemies[id]!)].map(enemy => ({ name: `machine:${enemy.model ?? enemy.id}`, rig: enemy.rig as RigKind })));
  const weapons = loaded("weapons", [...new Set(Object.values(CONTENT.weaponTypes).map(type => weaponRoot(type.id)))]
    .map(name => ({ name, rig: "PERSON" as const, tool: true })));
  const camera = { eye: [0, 0, 0], target: [0, 0, -1], fovY: Math.PI / 3,
    viewProj: mat4.perspective(mat4.create(), Math.PI / 3, 16 / 9, 0.1) };
  const ctx = { renderer: { world, forward: { add() {} } }, audio: { footstep() {} }, camera: () => camera,
    pack: async (id: string) => id === "person" ? person : id === "machines" ? machines : weapons } as unknown as ViewContext;
  return { ctx, instances, weaponMeshes: weapons.handle.roots, get lastPose() { return lastPose; }, get uploads() { return uploads; }, get vertices() { return vertices; } };
}

function player(index: number): Entity {
  return { id: `player-${index}`, kind: "PLAYER", colours: DEFAULT_COLOURS,
    motion: { position: [(index % 50 - 25) / 10, 0, -100], orientation: [0, 0, 0, 1], velocity: [0, 0, 0], locomotion: "GROUNDED" } } as unknown as Entity;
}

test("actor picking covers bounds corners outside rounded caps without extending past the body", async () => {
  const stage = scene(), actors = await createActors(stage.ctx), entity = player(0);
  entity.motion.position = [3, 0, -10];
  const open = { along: () => [] };
  try {
    actors.create(entity, false);
    const transform = stage.instances.values().next().value!.world;
    const ray: Vec3 = [-transform[8]!, -transform[9]!, -transform[10]!];
    const length = Math.hypot(...ray);
    for (let i = 0; i < 3; i++) ray[i] = ray[i]! / length;
    for (const x of [-0.39, 0.39]) {
      for (const y of [0.01, 1.89]) {
        expect(actors.pick(mat4.transformPoint(transform, [x, y, 10]), ray, open)?.id).toBe(entity.id);
      }
    }
    for (const [x, y] of [[-0.41, 0.01], [0.41, 1.89], [0, -0.01], [0, 1.91]] as const) {
      expect(actors.pick(mat4.transformPoint(transform, [x, y, 10]), ray, open)).toBeNull();
    }
    const wall = { along: () => [{ id: "wall", kind: "WALL" as const,
      center: mat4.transformPoint(transform, [0, 1, 5]), size: [2, 3, 0.2] as Vec3 }] };
    const eye = mat4.transformPoint(transform, [0.39, 0.01, 10]);
    expect(actors.pick(eye, ray, wall)).toBeNull();
    expect(actors.pick(eye, [-ray[0], -ray[1], -ray[2]], open)).toBeNull();
  } finally { actors.clear(); }
});

test.each(["hit-stop", "offscreen"] as const)("%s holds joints while roots and attachments move, then resumes posing", async (mode) => {
  let stopped = mode === "hit-stop";
  const stage = scene(), actors = await createActors(stage.ctx, { hitStopped: () => stopped }), entity = player(1);
  if (mode === "offscreen") entity.motion.position[2] = 100;
  entity.motion.velocity[2] = -2;
  try {
    actors.create(entity, false);
    actors.frame(0);
    expect(actors.stats.visiblePlayers).toBe(mode === "offscreen" ? 0 : 1);
    const body = [...stage.instances].find(instance => instance.mesh.vertexCount === 24_000)!;
    const rootX = body.world[12]!, pose = new Float32Array(stage.lastPose), uploads = stage.uploads;
    const before: Vec3 = [0, 0, 0], after: Vec3 = [0, 0, 0];
    expect(actors.anchors.anchor(entity.id, "grip", before)).toBe(true);

    entity.motion.position[0] += 1;
    actors.update(entity.id, entity.motion, 1 / 60);
    expect(actors.anchors.anchor(entity.id, "grip", after)).toBe(true);
    expect(stage.uploads).toBe(uploads);
    expect(stage.lastPose).toEqual(pose);
    expect(body.world[12]! - rootX).toBeCloseTo(1, 5);
    expect(after[0] - before[0]).toBeCloseTo(1, 5);
    expect(after[1]).toBeCloseTo(before[1], 5);
    expect(after[2]).toBeCloseTo(before[2], 5);

    stopped = false;
    if (mode === "offscreen") entity.motion.position[2] = -100;
    actors.update(entity.id, entity.motion, 1 / 60);
    actors.frame(1 / 60);
    expect(actors.stats.visiblePlayers).toBe(1);
    expect(stage.uploads).toBe(uploads + 1);
    expect(stage.lastPose).not.toEqual(pose);
  } finally { actors.clear(); }
});

test("a person draws its far suit past 50 m and its near one back inside 46 m, holding either between", async () => {
  const stage = scene(), actors = await createActors(stage.ctx), entity = player(2);
  const at = (metres: number) => {
    entity.motion.position = [0, 0, -metres];
    actors.update(entity.id, entity.motion, 1 / 60);
    return stage.vertices;
  };
  try {
    actors.create(entity, false);
    expect([at(10), at(48), at(52), at(48), at(44), at(100)]).toEqual([24_000, 24_000, 6_000, 6_000, 24_000, 6_000]);
  } finally { actors.clear(); }
});

test("launcher poses use server cast progress, including late arrival and Haste, rather than time since visibility", async () => {
  const sample = async (progress: number, duration: number) => {
    const stage = scene(), actors = await createActors(stage.ctx), entity = player(0);
    entity.asOf = 10_000;
    entity.weapon = { itemId: "TYCHO_ROCKET_LAUNCHER", typeId: "ROCKET_LAUNCHER" };
    entity.cast = { actionId: 1 as ActionId, abilityId: "STASIS", targetId: "absent-target",
      startAt: 10_000, endAt: 10_000 + duration, mobile: false };
    try {
      actors.create(entity, true);
      for (let frame = 0; frame < 24; frame++)
        actors.update(entity.id, entity.motion, 1 / 60, false, false, entity.asOf, 10_000 + duration * progress);
      return new Float32Array(stage.lastPose);
    } finally { actors.clear(); }
  };
  const early = await sample(0.15, 1500), late = await sample(0.85, 1500);
  expect(late).not.toEqual(early);
  expect(await sample(0.85, 750)).toEqual(late);
  expect(await sample(1.4, 1500)).toEqual(await sample(1, 1500));
});

test("held weapons draw every material group and retire the complete assembly on switching", async () => {
  const stage = scene(), actors = await createActors(stage.ctx), entity = player(0);
  const types = [CONTENT.weaponTypes.ROCKET_LAUNCHER!, CONTENT.weaponTypes.SMG!];
  const meshes = new Set([...stage.weaponMeshes.values()].flat());
  const equipped = () => [...stage.instances].filter(instance => meshes.has(instance.mesh));
  entity.inCombat = true;
  try {
    entity.weapon = { itemId: "fixture-first", typeId: types[0]!.id };
    actors.create(entity, true);
    const original = equipped();
    expect(new Set(original.map(instance => instance.mesh))).toEqual(new Set(stage.weaponMeshes.get(weaponRoot(types[0]!.id))));
    const transforms = original.map(instance => new Float32Array(instance.world));
    entity.motion.position[0] += 1;
    actors.update(entity.id, entity.motion, 0);
    for (const [i, instance] of original.entries()) {
      expect(instance.visible).toBe(true);
      expect(actors.owner(instance)).toBe(entity.id);
      expect(instance.world[12]! - transforms[i]![12]!).toBeCloseTo(1, 5);
      expect(instance.world[13]).toBeCloseTo(transforms[i]![13]!, 5);
      expect(instance.world[14]).toBeCloseTo(transforms[i]![14]!, 5);
    }
    actors.setVisible(false);
    for (const instance of original) expect(instance.visible).toBe(false);
    actors.setVisible(true);
    for (const instance of original) expect(instance.visible).toBe(true);
    entity.weapon = { itemId: "fixture-second", typeId: types[1]!.id };
    actors.update(entity.id, entity.motion, 0);
    for (const instance of original) expect(stage.instances.has(instance)).toBe(false);
    expect(new Set(equipped().map(instance => instance.mesh))).toEqual(new Set(stage.weaponMeshes.get(weaponRoot(types[1]!.id))));
    entity.weapon = null;
    actors.update(entity.id, entity.motion, 0);
    expect(equipped()).toEqual([]);
  } finally { actors.clear(); }
  expect(stage.instances.size).toBe(0);
});

test("selection and conversation preserve full-rate poses without replacing bodies", async () => {
  const stage = scene(), actors = await createActors(stage.ctx), entity = player(1);
  actors.create(entity, false);
  const instances = new Set(stage.instances);
  const updates = spyOn(Animator.prototype, "update");
  try {
    for (const force of [() => actors.select(entity.id), () => { actors.select(null); actors.talk(entity.id); }]) {
      force();
      updates.mockClear();
      for (let frame = 0; frame < 6; frame++) actors.update(entity.id, entity.motion, 1 / 60);
      expect(updates).toHaveBeenCalledTimes(6);
      expect(stage.instances).toEqual(instances);
      expect(stage.vertices).toBe(24_000);
    }
  } finally {
    updates.mockRestore();
    actors.clear();
  }
});

test("a strike holds the captain's guard up 3 s out of a fight, looking at whom it struck, and opening a conversation lowers it at once", async () => {
  const stage = scene(), actors = await createActors(stage.ctx), captain = player(0), mara = player(1);
  actors.create(captain, true);
  actors.create(mara, false);
  const updates = spyOn(Animator.prototype, "update");
  const input = () => updates.mock.calls.at(-1)![1], ready = () => input().ready;
  const step = (seconds: number) => { for (let i = 0; i < Math.round(seconds * 60); i++) actors.update(captain.id, captain.motion, 1 / 60); };
  try {
    // Mara stands square to the captain's side: the strike turns toward her, not ahead.
    actors.recoil(captain.id, mara.id, "PUNCH");
    step(2.9);
    expect(ready()).toBe(true);
    expect(Math.abs(input().aim!.yaw)).toBeCloseTo(Math.PI / 2, 2);
    step(0.2);
    expect(ready()).toBe(false);
    expect(input().aim).toBeNull();
    actors.recoil(captain.id, mara.id, "PUNCH");
    step(1);
    actors.talk(mara.id);
    step(1 / 60);
    expect(ready()).toBe(false);
    // Talking on, a fresh strike still raises it: only opening the conversation lowers it.
    actors.recoil(captain.id, mara.id, "PUNCH");
    actors.talk(mara.id);
    step(1 / 60);
    expect(ready()).toBe(true);
  } finally {
    updates.mockRestore();
    actors.clear();
  }
});

test("out of a fight, a self-cast and Upkeep's channel put the launcher in hand at the ready, guarded 3 s after", async () => {
  const stage = scene(), actors = await createActors(stage.ctx), captain = player(0);
  captain.weapon = { itemId: "LONG_WATCH_ROCKET_LAUNCHER", typeId: "ROCKET_LAUNCHER" };
  captain.asOf = 10_000;
  actors.create(captain, true);
  const updates = spyOn(Animator.prototype, "update");
  const input = () => updates.mock.calls.at(-1)![1];
  let now = 10_000;
  const step = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) actors.update(captain.id, captain.motion, 1 / 60, false, false, captain.asOf, now += 1000 / 60);
  };
  try {
    step(0.5);
    expect(input()).toMatchObject({ ready: false, stance: "none" });
    actors.selfCast(captain.id, "PHASE_SHIFT");
    step(1 / 60);
    expect(input()).toMatchObject({ ready: true, stance: "ROCKET_LAUNCHER" });
    step(3.1);
    expect(input()).toMatchObject({ ready: false });
    captain.cast = { actionId: 2 as ActionId, abilityId: "UPKEEP", startAt: now, endAt: now + 4000, mobile: false, channel: true };
    step(2);
    expect(input()).toMatchObject({ ready: true, stance: "ROCKET_LAUNCHER", charge: { abilityId: "UPKEEP", progress: expect.closeTo(0.5, 1) } });
    captain.cast = null;
    step(2.9);
    expect(input()).toMatchObject({ ready: true, stance: "ROCKET_LAUNCHER", charge: null });
    step(0.2);
    expect(input()).toMatchObject({ ready: false });
  } finally {
    updates.mockRestore();
    actors.clear();
  }
});

test("a contact's head follows the captain who comes near in front of it, and lets go of one too far, beside or behind it", async () => {
  const stage = scene(), actors = await createActors(stage.ctx), captain = player(0);
  // Facing +z, toward the camera, where the captain walks up.
  const contact = { id: "npc-contact", kind: "NPC", npcId: Object.keys(CONTENT.npcs)[0]!, name: "Contact",
    motion: { position: [0, 0, -100], orientation: [0, 0, 0, 1], velocity: [0, 0, 0], locomotion: "GROUNDED" } } as unknown as Entity;
  actors.create(captain, true);
  actors.create(contact, false);
  const updates = spyOn(Animator.prototype, "update");
  const lookAt = (at: Vec3) => {
    captain.motion.position = at;
    actors.update(captain.id, captain.motion, 1 / 60);
    actors.update(contact.id, contact.motion, 1 / 60);
    return updates.mock.calls.at(-1)![1];
  };
  try {
    const near = lookAt([1, 0, -97]);
    expect(near.headOnly).toBe(true);
    expect(near.aim!.yaw).toBeCloseTo(Math.atan2(1, 3), 1);
    for (const at of [[0, 0, -90], [3, 0, -100.5], [0, 0, -103]] as Vec3[]) expect(lookAt(at).aim, `${at}`).toBeNull();
  } finally {
    updates.mockRestore();
    actors.clear();
  }
});

test("every dev sandbox enemy draws: the registry holds them out of its enumeration, but they wear live models", async () => {
  const stage = scene(), actors = await createActors(stage.ctx);
  try {
    for (const id of CONTENT.dev.enemies) {
      const enemy: Entity = { id: `enemy-${id}`, kind: "ENEMY", enemyId: id, name: id, level: 1,
        motion: { position: [0, 0, -10], orientation: [0, 0, 0, 1], velocity: [0, 0, 0], locomotion: "GROUNDED" } } as unknown as Entity;
      expect(() => actors.create(enemy, false)).not.toThrow();
    }
  } finally { actors.clear(); }
});

test("on open ground a machine stands square on the slope, a captain leans part of the way, and both stand upright on a deck", async () => {
  // Ground rising 0.4 m a metre to the east (about 22°), and a flat field: the chest's sideways shift between them is the lean.
  const field = (rise: number): Terrain => ({ x0: -20, z0: -20, cell: 2.5, width: 17, depth: 17,
    heights: Float32Array.from({ length: 17 * 17 }, (_, i) => rise * (-20 + (i % 17) * 2.5)) });
  const deck: Box = { id: "deck", kind: "FLOOR", center: [0, 0.4, 0], size: [6, 0.2, 6] };
  const scrapper = (): Entity => ({ id: "enemy-scrapper", kind: "ENEMY", enemyId: "STRAY_SCRAPPER", name: "Stray Scrapper", level: 1,
    motion: { position: [0, 0, 0], orientation: [0, 0, 0, 1], velocity: [0, 0, 0], locomotion: "GROUNDED" } } as unknown as Entity);
  const captain = (): Entity => { const entity = player(0); entity.motion.position = [0, 0, 0]; return entity; };
  async function chestShift(make: () => Entity, rise: number, boxes: Box[] = []): Promise<number> {
    const stage = scene(), actors = await createActors(stage.ctx), entity = make(), chest: Vec3 = [0, 0, 0];
    if (boxes.length) entity.motion.position = [0, 0.5, 0];
    actors.setGround(createWorld(boxes, { terrain: field(rise) }));
    try {
      actors.create(entity, false);
      for (let frame = 0; frame < 30; frame++) actors.update(entity.id, entity.motion, 1 / 60);
      actors.anchors.anchor(entity.id, "chest", chest);
      return chest[0];
    } finally { actors.clear(); }
  }
  // The harness's box is 1.9 m tall: its middle stands 0.95 m up the body, along the lean.
  const up = -0.4 / Math.hypot(0.4, 1), share = 0.35, lean = Math.hypot(up * share, 1 - share + share / Math.hypot(0.4, 1));
  const machine = await chestShift(scrapper, 0.4) - await chestShift(scrapper, 0);
  expect(machine).toBeCloseTo(0.95 * up, 2);
  const person = await chestShift(captain, 0.4) - await chestShift(captain, 0);
  expect(person).toBeCloseTo(0.95 * up * share / lean, 2);
  expect(person).toBeLessThan(0);
  expect(person).toBeGreaterThan(machine);
  expect(await chestShift(scrapper, 0.4, [deck]) - await chestShift(scrapper, 0, [deck])).toBeCloseTo(0, 3);
  expect(await chestShift(captain, 0.4, [deck]) - await chestShift(captain, 0, [deck])).toBeCloseTo(0, 3);
});
