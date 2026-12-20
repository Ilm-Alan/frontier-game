import { expect, test } from "bun:test";
import { writePack } from "../../build/core/pack";
import { generatePerson } from "../../build/person/person";
import { Model, Rig } from "../../src/engine/model";
import { readPack } from "../../src/engine/pack";
import { CAPACITY, GpuWorld, isDrawn } from "../../src/engine/world";
import { PERSON_ROOT } from "../../src/shared/person";

// The person on the engine's skinning: one skinned
// mesh per paint, posed vertices only while shown.

const documents = generatePerson();
const bytes = writePack(documents).bytes;
const pack = readPack(bytes.buffer, "person");

/** A world on a stand-in device. */
function stage() {
  Object.assign(globalThis, { GPUBufferUsage: { STORAGE: 0x80, COPY_DST: 0x8 } });
  const device = {
    createBuffer: (descriptor: { label: string }) => ({ label: descriptor.label, destroy() {} }),
    queue: { writeBuffer() {}, onSubmittedWorkDone: () => Promise.resolve() },
    limits: { maxStorageBufferBindingSize: 1 << 30, maxBufferSize: 1 << 30 },
  } as unknown as GPUDevice;
  const world = new GpuWorld(device, () => 0);
  const handle = world.addPack(pack);
  return { world, rig: new Rig(pack, PERSON_ROOT), meshes: (root: string) => handle.roots.get(root)! };
}

test("every root winds one way: across each edge its faces meet, so none shows its back for its front", () => {
  // Back faces are culled: a triangle turned inside out is a hole (a sunk cap, a band's inner wall turned out). Welded
  // by position, a consistently wound surface runs each edge as often one way as the other; an open rim once.
  for (const document of documents) {
    const runs = new Map<string, number>();
    for (const { mesh: { positions, indices } } of document.parts) {
      const at = (v: number) => `${Math.round(positions[v * 3]! * 1e5)},${Math.round(positions[v * 3 + 1]! * 1e5)},${Math.round(positions[v * 3 + 2]! * 1e5)}`;
      for (let t = 0; t < indices.length; t += 3) for (let k = 0; k < 3; k++) {
        const a = at(indices[t + k]!), b = at(indices[t + (k + 1) % 3]!), edge = a < b ? `${a}|${b}` : `${b}|${a}`;
        runs.set(edge, (runs.get(edge) ?? 0) + (a < b ? 1 : -1));
      }
    }
    const crossed = [...runs].filter(([, run]) => Math.abs(run) > 1).map(([edge]) => edge);
    expect(crossed.slice(0, 5), `${document.root}: ${crossed.length} edges run the same way twice`).toEqual([]);
  }
});

test("every skinned vertex's weight bytes sum to 255, so a posed point keeps its scale", () => {
  for (let record = 1; record < pack.skin.length; record += 2) {
    const w = pack.skin[record]!;
    expect((w & 255) + ((w >>> 8) & 255) + ((w >>> 16) & 255) + (w >>> 24), `skin record ${(record - 1) / 2}`).toBe(255);
  }
});

test("a person holds posed vertices while shown and none while hidden, and a hundred fit the world", () => {
  const { world, rig, meshes } = stage();
  // A player in the suit: the person root's meshes on its skeleton.
  const set = meshes(PERSON_ROOT);
  const vertices = set.reduce((sum, mesh) => sum + mesh.vertexCount, 0);
  const people = Array.from({ length: 100 }, () => ({ model: new Model(world, rig, set), shown: true }));
  const show = (person: (typeof people)[number], shown: boolean) => {
    person.shown = shown;
    for (const mesh of set) person.model.show(mesh, shown);
  };
  let seed = 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let round = 0; round < 60; round++) {
    for (const person of people) if (round === 0 || random() < 0.3) show(person, random() < 0.5);
    world.flush();
    expect(world.stats().posedVertices).toBe(people.filter(person => person.shown).length * 2 * vertices);
  }
  for (const person of people) show(person, false);
  world.flush();
  expect(world.stats().posedVertices).toBe(0);
  expect(2 * vertices * 100).toBeLessThan(CAPACITY.dynamicVertices);
});

test("a crowd past the posed reserve thins from its far edge, whole figures at a time, and fills back as the eye moves", () => {
  const { world, rig, meshes } = stage();
  const set = meshes(PERSON_ROOT);
  const each = 2 * set.reduce((sum, mesh) => sum + mesh.vertexCount, 0), seats = Math.floor(CAPACITY.dynamicVertices / each);
  // Twice as many figures as the reserve seats, a metre apart down a line from the eye.
  const people = Array.from({ length: 2 * seats }, (_, k) => {
    const model = new Model(world, rig, set);
    model.transform[12] = k;
    model.updateRoot();
    return model;
  });
  const drawn = (model: Model) => [...model.instances.values()].map(isDrawn);
  world.flush();
  expect(world.stats().posedVertices).toBe(seats * each);
  for (const [k, model] of people.entries()) expect(drawn(model), `figure ${k} m away`).toEqual(set.map(() => k < seats));
  // From the line's far end, its far half is the near one.
  world.focus[0] = 2 * seats;
  world.flush();
  expect(world.stats().posedVertices).toBe(seats * each);
  for (const [k, model] of people.entries()) expect(drawn(model).every(Boolean), `figure ${k} m along`).toBe(k >= seats);
  // Half of them hidden, the rest all fit again.
  for (const model of people.slice(seats)) for (const mesh of set) model.show(mesh, false);
  world.flush();
  for (const model of people.slice(0, seats)) expect(drawn(model).every(Boolean)).toBe(true);
});
