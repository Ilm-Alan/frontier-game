import { expect, test } from "bun:test";
import { writePack } from "../../build/core/pack";
import { generatePerson } from "../../build/person/person";
import { readPack } from "../../src/engine/pack";
import { GpuWorld } from "../../src/engine/world";
import { surfaceHit } from "../../src/client/view/surface-pick";
import { PERSON_ROOT } from "../../src/shared/person";
import { channelSlot, isSuitChannel } from "../../src/shared/suit";

// The creation screen's click-a-part: a CPU raycast against the person's suit picks the mesh under the pointer, and its
// channel names the colour slot to select. No GPU readback.

const pack = readPack(writePack(generatePerson()).bytes.buffer, "person");
Object.assign(globalThis, { GPUBufferUsage: { STORAGE: 0x80, COPY_DST: 0x8 } });
const device = { createBuffer: (d: { label: string }) => ({ label: d.label }), queue: { writeBuffer() {} } } as unknown as GPUDevice;
const meshes = new GpuWorld(device, () => 0).addPack(pack).roots.get(PERSON_ROOT)!;
/** The bind pose: every bone's skinning matrix the identity. */
const joints = new Float32Array(256 * 16);
for (let b = 0; b < 256; b++) joints.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], b * 16);

/** The slot of the part a ray along z from `z` (+: the person's front) meets at (x, y). */
function slotAt(x: number, y: number, z: number) {
  const mesh = surfaceHit(pack, meshes, joints, [x, y, z], [0, 0, -Math.sign(z)]);
  if (!mesh) return null;
  const channel = mesh.name.slice(0, mesh.name.indexOf(":"));
  if (!isSuitChannel(channel)) throw new Error(`${mesh.name}: not a suit channel`);
  return channelSlot(channel);
}

test("a ray picks the nearest part: chest, glove, boot, knee and visor from the front, pack, a cell's vent and lights from behind", () => {
  expect(slotAt(0.1, 1.25, 3)).toBe("body");
  expect(slotAt(0.3, 0.9, 3)).toBe("gloves");
  expect(slotAt(-0.1, 0.1, 3)).toBe("boots");
  expect(slotAt(0.1, 0.5, 3)).toBe("knees");
  expect(slotAt(0, 1.65, 3)).toBe("visor");
  expect(slotAt(0.08, 1.36, -3)).toBe("pack");
  expect(slotAt(0.115, 1.24, -3)).toBe("bodyAccent");
  expect(slotAt(0, 1.25, -3)).toBe("lights");
});
