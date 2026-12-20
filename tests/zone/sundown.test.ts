// Sundown is a pressurized three-room orbital station (content/zones/sundown.ts): the Sun Deck concourse and solar
// observatory, The Long Bar promenade, and The High Room through the arch beside Tiny Bello. These walk it with the
// zone's own step, as a captain does.
import { expect, test } from "bun:test";
import { zoneCabinetInReach } from "../../src/shared/arcade";
import { CONTENT } from "../../src/shared/content";
import { initialMotion } from "../../src/shared/ground";
import { mainPad } from "../../src/shared/pads";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import { REACH } from "../../src/shared/reach";
import { HIGH_ROOM, VIP_LINK } from "../../src/shared/sundown";
import { openGround, zoneGeometry } from "../../src/shared/world";
import { runRoute } from "../harness/walk-route";

const ZONE = CONTENT.zones.SUNDOWN!;
type Motion = ReturnType<typeof initialMotion>;

const run = (from: Vec3, stops: readonly (readonly [number, number])[], seconds = 12, jumps: readonly number[] = []): Motion =>
  runRoute(ZONE.id, from, stops, seconds, jumps);
const near = (motion: Motion, x: number, z: number) => Math.hypot(motion.position[0] - x, motion.position[2] - z);

test("Sundown is a pressurized baked station with three linked rooms, not open ground", () => {
  expect(openGround(ZONE)).toBe(false);
  expect(ZONE.presentation.rooms).toEqual(["SUNDOWN_SUN_DECK", "SUNDOWN_LONG_BAR", "SUNDOWN_HIGH_ROOM"]);
  expect(ZONE.presentation.bake).toBe("sundown-light");
  expect(ZONE.windows?.exterior.model).toBe("SUNDOWN");
});

test("the grand archway leads freely from the Sun Deck pad into The Long Bar", () => {
  const pad = mainPad(ZONE).position;
  const inside = run([pad[0], 0, pad[2]], [[14.5, 0], [0, 0], [-14, -1.5]]);
  expect(near(inside, -14, -1.5)).toBeLessThan(0.5);
  expect(inside.position[1]).toBeCloseTo(0, 3);
});

test("the arch beside Tiny Bello leads from The Long Bar into The High Room, with Walter and Henrietta in reach", () => {
  const pad = mainPad(ZONE).position, x = VIP_LINK.along;
  const highRoom = run([pad[0], 0, pad[2]], [[14.5, 0], [0, 0], [x, -2], [x, -8], [x, -15]], 16);
  expect(highRoom.position[0]).toBeLessThan(HIGH_ROOM.x1);
  expect(highRoom.position[2]).toBeLessThan(HIGH_ROOM.z1);
  for (const [id, stops] of [
    ["SUNDOWN_COMMODORE", [[-10, -15], [-10, -18.35], [-10.5, -18.35]]] as const,
    ["SUNDOWN_CASHIER", [[-19, -14.2], [-21.2, -14.2], [-21.2, -17.0]]] as const,
  ]) {
    const at = ZONE.npcs.find(({ npc }) => npc === id)!.position;
    const beside = run([...highRoom.position] as Vec3, stops, 10);
    expect(Math.hypot(beside.position[0] - at[0], beside.position[1] - at[1], beside.position[2] - at[2]), id).toBeLessThan(REACH.talk.metres);
  }
});

test("every standing contact and pad sits on clear floor", () => {
  const { world } = zoneGeometry(ZONE.id);
  for (const placed of ZONE.npcs) {
    if (placed.seat) continue;
    expect(world.collides([...placed.position]), placed.npc).toBe(false);
    expect(Math.abs(world.groundHeight([...placed.position]) - placed.position[1]), placed.npc).toBeLessThan(0.02);
  }
  for (const pad of ZONE.pads) expect(world.collides([...pad.position]), pad.id).toBe(false);
});

test("Pearl's machine plays from in front of it and nowhere else on the floor", () => {
  const cabinet = ZONE.cabinets![0]!, [x, y, z] = cabinet.position;
  const front: Vec3 = [x + 1.3, y, z];
  expect(zoneGeometry(ZONE.id).world.collides(front)).toBe(false);
  expect(zoneCabinetInReach(ZONE.id, front, "CLIENT")).toBe("PAY_DIRT");
  expect(zoneCabinetInReach(ZONE.id, front, "SERVER", "ROCK_CRACKER")).toBeNull();
  expect(zoneCabinetInReach(ZONE.id, [x + 4, y, z], "SERVER")).toBeNull();
  // Pearl stands clear of it: beside the machine the key plays, and beside Pearl it talks.
  const pearl = ZONE.npcs.find(({ npc }) => npc === "SUNDOWN_ARCADE_KEEPER")!.position;
  expect(Math.hypot(pearl[0] - front[0], pearl[2] - front[2])).toBeGreaterThan(REACH.talk.metres);
  expect(zoneCabinetInReach(ZONE.id, pearl, "SERVER")).toBeNull();
  expect(zoneCabinetInReach("FARADAY_STATION", [0, 0, 0], "SERVER")).toBeNull();
});
