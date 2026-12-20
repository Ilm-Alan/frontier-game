// A captain at the helm is seen seated in the cabin's chair by those aboard, and rises when they leave it.
import { expect, test } from "bun:test";
import { Cabins } from "../../src/server/system/cabins";
import type { Frame, FrameSpec, Player } from "../../src/server/shard/base";
import { starterInterior } from "../../src/shared/interior";
import type { Entity } from "../../src/shared/protocol/entities";
import { motionAt } from "../../src/shared/protocol/entities";
import { cabinFrame, cabinOf } from "../../src/shared/space";

function setup() {
  const ship = { id: "ship-1", interior: starterInterior(), decor: {} };
  const frames = new Map<string, Frame>(), players = new Map<string, Player>(), entities = new Map<string, Entity>();
  const pilot = { id: "ada", entity: { id: "ada", kind: "PLAYER", name: "Ada", level: 3, motion: motionAt([0, 0, 0]), asOf: 0 } as Entity } as unknown as Player;
  players.set(pilot.id, pilot);
  let at: Player | null = null;
  const cabins = new Cabins({
    frames, players, ship: () => ship, pilot: () => at, now: () => 10_000, random: () => 0.5,
    addFrame: (spec: FrameSpec) => { frames.set(spec.id, { id: spec.id, scene: spec.scene, collision: spec.collision, range: 20, sight: undefined, entities: new Map() }); },
    removeFrame: id => { frames.delete(id); },
    spawn: (entity, frameId) => { entities.set(entity.id, entity); frames.get(frameId)!.entities.set(entity.id, entity); },
    despawn: id => { entities.delete(id); for (const frame of frames.values()) frame.entities.delete(id); },
    publish: () => {},
  });
  return { ship, pilot, cabins, entities, frames, sit: (p: Player | null) => { at = p; } };
}

test("a guest entering the cabin finds the captain at the helm seated in the helm seat, and the seat empties when they leave it", () => {
  const { ship, pilot, cabins, entities, frames, sit } = setup();
  const cabin = cabinOf(ship.interior);
  sit(pilot);
  cabins.ensure(ship.id);
  const seated = entities.get("seat-ada")!;
  expect(seated).toMatchObject({ kind: "PLAYER", name: "Ada", level: 3, seatOf: "ada", emote: { kind: "sit" } });
  expect(frames.get(cabinFrame(ship.id))!.entities.has(seated.id)).toBe(true);
  const chair = cabin.furniture.find(piece => piece.kind === "HELM_SEAT")!;
  expect(seated.motion.position[0]).toBeCloseTo((chair.box[0] + chair.box[2]) / 2, 0);
  expect(Math.abs(seated.motion.position[2] - (chair.box[1] + chair.box[3]) / 2)).toBeLessThan(0.4);
  expect(seated.motion.position[1]).toBeGreaterThan(cabin.floor);

  sit(null);
  cabins.seat(ship, null);
  expect(entities.has("seat-ada")).toBe(false);
  cabins.seat(ship, pilot);
  expect(entities.has("seat-ada")).toBe(true);
});

test("no one is seated while no cabin is open to see them", () => {
  const { ship, pilot, cabins, entities } = setup();
  cabins.seat(ship, pilot);
  expect(entities.size).toBe(0);
});
