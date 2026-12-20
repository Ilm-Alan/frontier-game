// Cabins supply geometry to the common ground controller; jump arcs and collision validation match stations.
import { describe, expect, test } from "bun:test";
import { newGuard, validateMove } from "../../src/server/shard/movement";
import { CONTENT, type CabinLayout } from "../../src/shared/content";
import { inRoom } from "../../src/shared/cabin-walk";
import type { Motion, Vec3 } from "../../src/shared/protocol";
import { CABIN_DOOR_HEIGHT } from "../../src/shared/room-kit";
import { cabinCollision, cabinWorld } from "../../src/shared/space";
import { GRAVITY, HEIGHT, JUMP_HEIGHT, JUMP_SPEED, RUN_SPEED } from "../../src/shared/ground";

const still = (x: number, y: number, z: number): Motion => ({
  position: [x, y, z], velocity: [0, 0, 0], orientation: [0, 0, 0, 1], acceleration: [0, 0, 0], angularVelocity: [0, 0, 0], locomotion: "GROUNDED",
});
const idle = { x: 0, z: 0, yaw: 0, jump: false };
const dt = 1 / 60;
const roomCabin = (): CabinLayout => ({
  floor: 0, pad: [0, 0, 0], padYaw: 0, helm: [0, 0, 0], helmReach: 2,
  rooms: [{ id: "ROOM", name: "Room", box: [-8, -8, 8, 8], ceiling: 5 }],
  doors: [], viewports: [], furniture: [],
});
const doorwayCabin = (): CabinLayout => ({
  ...roomCabin(),
  rooms: [
    { id: "AFT", name: "Aft", box: [-4, -5, 4, -0.2], ceiling: 4 },
    { id: "FORE", name: "Fore", box: [-4, 0.2, 4, 5], ceiling: 4 },
  ],
  doors: [{ at: [0, 0], width: 2, normal: "Z" }],
});

describe("common ground movement aboard", () => {
  for (const design of Object.values(CONTENT.rooms)) {
    const cabin = design.cabin;
    for (const room of cabin.rooms) {
      test(`${design.id} ${room.id}: the common jump hits the real ceiling and validates`, () => {
        const world = cabinWorld(cabin), collision = cabinCollision(() => cabin);
        const [x0, z0, x1, z1] = room.box;
        let start: Vec3 | undefined;
        for (let x = x0 + 0.5; !start && x < x1 - 0.5; x += 0.25)
          for (let z = z0 + 0.5; !start && z < z1 - 0.5; z += 0.25) {
            const at: Vec3 = [x, cabin.floor, z];
            if (!world.stuck(at) && Math.abs(world.ceilingHeight(at) - cabin.floor - room.ceiling) < 1e-6) start = at;
          }
        expect(start).toBeDefined();
        let motion = still(...start!), top = cabin.floor;
        const guard = newGuard(0);
        for (let frame = 0; frame < 90; frame++) {
          const path: Vec3[] = [];
          const next = world.stepMovement(motion, { ...idle, jump: frame === 0 }, dt, path);
          expect(validateMove(collision, motion, next, guard, (frame + 1) * dt * 1000, path, RUN_SPEED)).toBeUndefined();
          if (frame === 0) expect(next.velocity[1]).toBeCloseTo(JUMP_SPEED - GRAVITY * dt, 6);
          motion = next;
          top = Math.max(top, motion.position[1]);
        }
        expect(top - cabin.floor).toBeCloseTo(Math.min(JUMP_HEIGHT, room.ceiling - HEIGHT), 2);
        expect(top - cabin.floor + HEIGHT).toBeLessThanOrEqual(room.ceiling + 1e-6);
        expect(motion.locomotion).toBe("GROUNDED");
      });
    }
  }

  test("a jump clears furniture after side contact and lands on its top", () => {
    const cabin = roomCabin();
    cabin.furniture = [{ kind: "TABLE", box: [0, -2, 6, 2], height: 1 }];
    const world = cabinWorld(cabin), guard = newGuard(0), collision = cabinCollision(() => cabin);
    let motion = still(-0.5, 0, 0), blocked = false, landed = false;
    for (let frame = 0; frame < 90; frame++) {
      const path: Vec3[] = [];
      const next = world.stepMovement(motion, { ...idle, x: frame === 0 ? RUN_SPEED : 0, jump: frame === 0 }, dt, path);
      expect(validateMove(collision, motion, next, guard, (frame + 1) * dt * 1000, path, RUN_SPEED)).toBeUndefined();
      motion = next;
      blocked ||= motion.locomotion === "AIRBORNE" && motion.velocity[0] === 0;
      expect(world.collides(motion.position)).toBe(false);
      if (motion.locomotion === "GROUNDED" && motion.position[1] === 1) landed = true;
    }
    expect(blocked).toBe(true);
    expect(landed).toBe(true);
    expect(motion.position[1]).toBe(1);
    expect(world.groundHeight(motion.position)).toBe(1);
    expect(world.stuck(motion.position)).toBe(false);
  });

  test("door thresholds connect separated decks but their lintels block airborne heads", () => {
    const world = cabinWorld(doorwayCabin());
    expect(world.groundHeight([0, 0, 0])).toBe(0);
    expect(world.clearSweep([0, 0, -2], [0, 0, 2])).toBe(true);
    expect(world.clearSweep([0, 1.2, -2], [0, 1.2, 2])).toBe(false);
    let walking = still(0, 0, -2), jumping = still(0, 0, -2);
    for (let frame = 0; frame < 24; frame++) {
      walking = world.stepMovement(walking, { ...idle, z: RUN_SPEED }, dt);
      jumping = world.stepMovement(jumping, { ...idle, z: RUN_SPEED, jump: frame === 0 }, dt);
    }
    expect(walking.position[2]).toBeGreaterThan(0.5);
    expect(walking.locomotion).toBe("GROUNDED");
    expect(jumping.position[2]).toBeLessThan(0);
    expect(world.collides(jumping.position)).toBe(false);
  });

  test("jumping under a lintel starts normally, records the head impact and lands", () => {
    const cabin = doorwayCabin(), world = cabinWorld(cabin), collision = cabinCollision(() => cabin), guard = newGuard(0);
    let motion = still(0, 0, 0), top = 0, recordedBump = false;
    for (let frame = 0; frame < 90; frame++) {
      const path: Vec3[] = [];
      const next = world.stepMovement(motion, { ...idle, jump: frame === 0 }, dt, path);
      expect(validateMove(collision, motion, next, guard, (frame + 1) * dt * 1000, path, RUN_SPEED)).toBeUndefined();
      if (frame === 0) expect(next.locomotion).toBe("AIRBORNE");
      recordedBump ||= path.some(p => Math.abs(p[1] + HEIGHT - CABIN_DOOR_HEIGHT) < 1e-5);
      motion = next;
      top = Math.max(top, motion.position[1], ...path.map(p => p[1]));
    }
    expect(top + HEIGHT).toBeCloseTo(CABIN_DOOR_HEIGHT, 6);
    expect(recordedBump).toBe(true);
    expect(motion.locomotion).toBe("GROUNDED");
  });

  test("cached worlds and the live server adapter follow layout changes", () => {
    let cabin = roomCabin();
    const world = cabinWorld(cabin), collision = cabinCollision(() => cabin);
    expect(cabinWorld(cabin)).toBe(world);
    expect(collision.groundHeight([0, 0, 0])).toBe(0);
    cabin = { ...roomCabin(), floor: 3 };
    expect(cabinWorld(cabin)).not.toBe(world);
    expect(collision.groundHeight([0, 3, 0])).toBe(3);
    expect(collision.stuck([0, 0, 0])).toBe(true);
  });

  test("chamfers and rounded bows are physical hull boundaries, including for recovery", () => {
    for (const shape of [{ chamfer: 2 }, { bowRadius: 2 }]) {
      const cabin = roomCabin();
      const room = { id: "SHAPED", name: "Shaped", box: [-4, -4, 4, 4] as const, ceiling: 4, ...shape };
      cabin.rooms = [room];
      const world = cabinWorld(cabin);
      expect(world.collides([-3.9, 0, 3.9])).toBe(true);
      expect(world.clearSweep([0, 0, 0], [-3.9, 0, 3.9])).toBe(false);
      const recovered = world.freeSpot([-3.9, 0, 3.9])!;
      expect(recovered).not.toBeNull();
      expect(inRoom(room, recovered[0], recovered[2], 0.35)).toBe(true);
      expect(world.stuck(recovered)).toBe(false);
      if ("bowRadius" in shape) {
        for (const angle of [0.2, Math.PI / 4, 1.3]) {
          expect(world.collides([-2 - Math.cos(angle) * 1.55, 0, 2 + Math.sin(angle) * 1.55])).toBe(false);
          expect(world.collides([-2 - Math.cos(angle) * 1.9, 0, 2 + Math.sin(angle) * 1.9])).toBe(true);
        }
        expect(world.collides([-3.5, 0, -3.5])).toBe(false);
      }
    }
  });
});
