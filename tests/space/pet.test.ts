import { describe, expect, test } from "bun:test";
import { Pet, PET, type Walker } from "../../src/server/system/pet";
import { CONTENT, type CabinLayout, type DecorItem } from "../../src/shared/content";
import { PET_ROOTS, type PetRoot } from "../../src/shared/pet-rig";
import type { PetState } from "../../src/shared/protocol/space";
import { random } from "../../src/shared/random";
import { cabinWalkable, inRoom } from "../../src/shared/cabin-walk";
import { cabinOf, cabinRoamPoints } from "../../src/shared/space";
import { roomedInterior } from "../harness/roomed-interior";

/** The starter ship with its Lounge attached (ships start helm-only), and the Lounge's aisle between the pit and the sideboard where these pets live. */
const CABIN = cabinOf(roomedInterior());
const AISLE = -1.45;

const preset = (id: string) => CONTENT.items[id] as DecorItem;
const HOME: [number, number, number] = [AISLE, CABIN.floor, -2.6];
const TICK = 100;
/** A pet of `itemId` at home with a test-owned deterministic rhythm. */
const pet = (itemId: string, seed: number) => new Pet("pet-test", preset(itemId), HOME, 0, 0, random(seed), CABIN);
/** Ticks `pet` from `from` ms for `ms` among `walkers`, returning every state it was in, in order, and the time it reached each. */
function run(p: Pet, from: number, ms: number, walkers: readonly Walker[]): { state: PetState; at: number }[] {
  const states = [{ state: p.state, at: from }];
  for (let now = from + TICK; now <= from + ms; now += TICK) {
    p.tick(now, TICK / 1000, walkers, [p]);
    if (p.state !== states.at(-1)!.state) states.push({ state: p.state, at: now });
  }
  return states;
}
const SEEDS = Array.from({ length: 40 }, (_, i) => i * 7919 + 13);

describe("the pets' states by species", () => {
  test("every PET preset is a pets root of its own species", () => {
    const pets = Object.values(CONTENT.items).filter((item): item is DecorItem => item.kind === "DECOR" && item.role === "PET");
    for (const item of pets) expect(PET_ROOTS[item.model as PetRoot]).toBe(item.pet!.species);
  });

  test("the dogs come to whoever boards, every time", () => {
    for (const itemId of ["DECOR_BISCUIT", "DECOR_WAFFLES", "DECOR_MARSHMALLOW"])
      for (const seed of SEEDS) {
        const p = pet(itemId, seed);
        run(p, 0, 300, [{ id: "ada", position: [AISLE, CABIN.floor, 0.2] }]);
        expect(p.state).toBe("COME");
      }
  });

  test("left alone across the lounge's pit from its bed, the dog finds its way round to the bed and sleeps there", () => {
    const ada: Walker = { id: "ada", position: [...CABIN.helm] };
    for (const seed of SEEDS) {
      const p = pet("DECOR_BISCUIT", seed);
      // The pit's fore side: the straight line home crosses the pit.
      p.force("IDLE", 0, ada, [0.9, CABIN.floor, 1.6]);
      expect(run(p, 0, 90_000, []).some(({ state }) => state === "SLEEP")).toBe(true);
      expect(Math.hypot(p.entity.motion.position[0] - HOME[0], p.entity.motion.position[2] - HOME[2])).toBeLessThan(0.1);
    }
  });
});

describe("how pets move and keep company", () => {
  const heading = (p: Pet) => 2 * Math.atan2(p.entity.motion.orientation[1], p.entity.motion.orientation[3]);
  const speedOf = (p: Pet) => Math.hypot(p.entity.motion.velocity[0], p.entity.motion.velocity[2]);

  test("they move as bodies do: turning at a pace, speeding up gradually, on clear deck, never stalled mid-walk", () => {
    const points = cabinRoamPoints(CABIN);
    for (const itemId of ["DECOR_BISCUIT", "DECOR_MARSHMALLOW", "DECOR_MOCHI"])
      for (const seed of SEEDS.slice(0, 5)) {
        const p = pet(itemId, seed), t = p.temperament, dt = TICK / 1000;
        let yaw = heading(p), speed = 0, stalled = 0;
        for (let now = TICK; now < 300_000; now += TICK) {
          // Someone calling on the pet from somewhere else in the cabin every twenty seconds: it crosses the doorway to them.
          const [x, z] = points[(Math.floor(now / 20_000) * 37) % points.length]!;
          p.tick(now, dt, [{ id: "ada", position: [x, CABIN.floor, z] }], [p]);
          const m = p.entity.motion;
          expect(cabinWalkable(CABIN, m.position[0], m.position[2], 0.05)).toBe(true);
          // It only ever stands still in a room, never in a doorway.
          if (speedOf(p) === 0 && p.state !== "PETTED") expect(CABIN.rooms.some(room => inRoom(room, m.position[0], m.position[2], 0.05))).toBe(true);
          const turned = Math.abs(Math.atan2(Math.sin(heading(p) - yaw), Math.cos(heading(p) - yaw)));
          expect(turned).toBeLessThanOrEqual(t.turn * dt * 1.01 + 1e-6);
          expect(speedOf(p) - speed).toBeLessThanOrEqual(t.accel * dt * 1.01 + 1e-6);
          yaw = heading(p);
          speed = speedOf(p);
          stalled = (p.state === "WANDER" || p.state === "COME") && speed < 0.02 ? stalled + dt : 0;
          expect(stalled).toBeLessThan(2.5);
        }
      }
  });
});

describe("pets keep their own room", () => {
  const PACK = ["DECOR_BISCUIT", "DECOR_WAFFLES", "DECOR_MARSHMALLOW", "DECOR_MOCHI", "DECOR_MEATLOAF"];
  /**
   * Ticks `pack` together as a cabin does for `ms`, `walkers(now)` aboard, checking no two pets ever come within their
   * room and each still moves as a body does (no jitter: turning at its pace, speeding up gradually); the metres each walked.
   */
  function together(pack: readonly Pet[], ms: number, walkers: (now: number) => readonly Walker[]): number[] {
    const walked = pack.map(() => 0), dt = TICK / 1000;
    for (let now = TICK; now <= ms; now += TICK) {
      const aboard = walkers(now);
      pack.forEach((p, i) => {
        const before = p.entity.motion, t = p.temperament;
        p.tick(now, dt, aboard, pack);
        const after = p.entity.motion;
        walked[i]! += Math.hypot(after.position[0] - before.position[0], after.position[2] - before.position[2]);
        const turned = 2 * Math.atan2(after.orientation[1], after.orientation[3]) - 2 * Math.atan2(before.orientation[1], before.orientation[3]);
        expect(Math.abs(Math.atan2(Math.sin(turned), Math.cos(turned)))).toBeLessThanOrEqual(t.turn * dt * 1.01 + 1e-6);
        expect(Math.hypot(after.velocity[0], after.velocity[2]) - Math.hypot(before.velocity[0], before.velocity[2])).toBeLessThanOrEqual(t.accel * dt * 1.01 + 1e-6);
      });
      for (let i = 0; i < pack.length; i++) for (let j = i + 1; j < pack.length; j++) {
        const a = pack[i]!.entity.motion.position, b = pack[j]!.entity.motion.position;
        expect(Math.hypot(a[0] - b[0], a[2] - b[2])).toBeGreaterThanOrEqual(PET.room - 1e-6);
      }
    }
    return walked;
  }

  test("five pets about the lounge with their captain coming and going never overlap, and still roam, come and rest apart", () => {
    const points = cabinRoamPoints(CABIN).filter(([x, z]) => inRoom(CABIN.rooms.find(room => room.id === "LOUNGE")!, x, z, 0));
    for (const seed of SEEDS.slice(0, 4)) {
      const next = random(seed), homes = [-3.6, -2.6, -1.6, -0.6, 0.4].map(z => [AISLE, CABIN.floor, z] as [number, number, number]);
      const pack = PACK.map((itemId, i) => new Pet(`pet-${i}`, preset(itemId), homes[i]!, 0, 0, next, CABIN));
      // The captain boards, then every half minute walks somewhere else in the lounge (or off the ship a while).
      const walked = together(pack, 600_000, now => {
        const leg = Math.floor(now / 30_000);
        if (leg % 4 === 3) return [];
        const [x, z] = points[(leg * 37 + seed) % points.length]!;
        return [{ id: "ada", position: [x, CABIN.floor, z] }];
      });
      for (const metres of walked) expect(metres).toBeGreaterThan(5);
    }
  });

  test("called together, they sit round the captain, each in its own place (one that cannot get in, at the edge of the others)", () => {
    const ada: Walker = { id: "ada", position: [-1.2, CABIN.floor, -1.4] };
    for (const seed of SEEDS.slice(0, 8)) {
      const next = random(seed);
      // Lined up along the lounge's aft wall, all five called at once (the cats too).
      const pack = PACK.map((itemId, i) => new Pet(`pet-${i}`, preset(itemId), [-2.8 + 0.7 * i, CABIN.floor, -3.9], 0, 0, next, CABIN));
      for (const p of pack) p.force("COME", 0, ada);
      together(pack, 6_000, () => [ada]);
      for (const p of pack) {
        expect(p.state).toBe("SIT");
        expect(Math.hypot(p.entity.motion.position[0] - ada.position[0], p.entity.motion.position[2] - ada.position[2])).toBeLessThan(1.5);
      }
    }
  });

  test("two pets crossing a narrow doorway from either side take turns and both get through", () => {
    // Two small rooms with a doorway too narrow for two to pass.
    const cabin: CabinLayout = {
      floor: 0, pad: [0, 0, -1], padYaw: 0, helm: [0, 0, 1], helmReach: 1, viewports: [], furniture: [],
      rooms: [{ id: "A", name: "A", box: [-1.5, -2.5, 1.5, 0], ceiling: 2.5 }, { id: "B", name: "B", box: [-1.5, 0, 1.5, 2.5], ceiling: 2.5 }],
      doors: [{ at: [0, 0], width: 0.9, normal: "Z" }],
    };
    for (const seed of SEEDS.slice(0, 8)) {
      const next = random(seed), ada: Walker = { id: "ada", position: [0.6, 0, 2] }, bo: Walker = { id: "bo", position: [-0.6, 0, -2] };
      const dog = new Pet("pet-dog", preset("DECOR_BISCUIT"), [0, 0, -1.5], 0, 0, next, cabin);
      const cat = new Pet("pet-cat", preset("DECOR_MOCHI"), [0, 0, 1.5], Math.PI, 0, next, cabin);
      dog.force("COME", 0, ada);
      cat.force("COME", 0, bo);
      together([dog, cat], 6_000, () => [ada, bo]);
      expect(dog.state).toBe("SIT");
      expect(dog.entity.motion.position[2]).toBeGreaterThan(0.5);
      expect(cat.entity.motion.position[2]).toBeLessThan(-0.5);
    }
  });
});
