import { expect, test } from "bun:test";
import type { EntityRef, EventId } from "../../src/shared/protocol/ids";
import { Landings, SelfShields, type Held } from "../../src/client/landings";
import { Replica } from "../../src/client/net/replica";
import { motionAt, type Entity } from "../../src/shared/protocol/entities";
import type { CombatHit, Meter } from "../../src/shared/protocol/zone";

const full: Meter = { value: 1000, max: 1000, regenPerSecond: 0, asOf: 0 };
const machine: Entity = { id: "machine", name: "Loader", kind: "ENEMY", motion: motionAt([0, 0, 10]), asOf: 0, shields: full };
const other: Entity = { id: "other", name: "Loader", kind: "ENEMY", motion: motionAt([5, 0, 10]), asOf: 0, shields: full };
const shot = (eventId: number, value: number, asOf: number, defeated = false): CombatHit => ({
  eventId: eventId as EventId, sourceId: "ada", targetId: "machine", abilityId: "FIRE", amount: 100, crit: false,
  shields: { ...full, value, asOf }, defeated, interrupted: false,
});

/** The ground scene's path: what applies on arrival, and what lands by `now`. */
function scene() {
  const replica = new Replica(), landings = new Landings();
  for (const [ref, entity] of [machine, other].entries()) replica.apply("entity_enter", { ref: ref as EntityRef, entity });
  return {
    replica,
    arrive(held: Held, now: number, landsIn = 0) {
      if (landings.arrive(held, now, landsIn)) replica.apply(held.op, held.d as never);
    },
    frame(now: number) {
      for (const held of landings.due(now)) replica.apply(held.op, held.d as never);
    },
    shields: (id = "machine") => replica.entities.get(id)?.shields?.value,
  };
}

test("a shot's damage shows on its target as it lands, not as it is fired", () => {
  const s = scene();
  s.arrive({ op: "combat_hit", d: shot(1, 900, 100) }, 0, 300);
  s.frame(299);
  expect(s.shields()).toBe(1000);
  s.frame(300);
  expect(s.shields()).toBe(900);
});

test("a slow shot landing after a later, faster one never puts back Shields the faster one took", () => {
  const s = scene();
  s.arrive({ op: "combat_hit", d: shot(2, 900, 100) }, 0, 450);
  s.arrive({ op: "combat_hit", d: shot(3, 800, 150) }, 50, 100);
  s.frame(150);
  expect(s.shields()).toBe(800);
  s.frame(450);
  expect(s.shields()).toBe(800);
});

test("a killing blow holds the fallen's news until it lands; everyone else's applies at once", () => {
  const s = scene();
  s.arrive({ op: "combat_hit", d: shot(4, 0, 100, true) }, 0, 400);
  s.arrive({ op: "entity_update", d: { id: "machine", defeated: true, inCombat: false } }, 10);
  s.arrive({ op: "entity_update", d: { id: "other", inCombat: true } }, 20);
  s.frame(399);
  expect(s.replica.entities.get("machine")!.defeated).toBeUndefined();
  expect(s.shields()).toBe(1000);
  expect(s.replica.entities.get("other")!.inCombat).toBe(true);
  s.frame(400);
  expect(s.replica.entities.get("machine")).toMatchObject({ defeated: true, inCombat: false, shields: { value: 0 } });
});

test("a captain's body waits for the blow that fells them, and so does what is said of it", () => {
  const replica = new Replica(), landings = new Landings();
  const captain: Entity = { id: "bea", name: "Bea", kind: "PLAYER", motion: motionAt([0, 0, 0]), asOf: 0, shields: full };
  const body: Entity = { id: "body-1", name: "Bea", kind: "CORPSE", bodyOf: "bea", motion: motionAt([0, 0, 0]), asOf: 0, defeated: true };
  replica.apply("entity_enter", { ref: 1 as EntityRef, entity: captain });
  const kill: CombatHit = { ...shot(4, 0, 100, true), sourceId: "machine", targetId: "bea" };
  expect(landings.arrive({ op: "combat_hit", d: kill }, 0, 300)).toBe(false);
  expect(landings.arrive({ op: "entity_enter", d: { ref: 2 as EntityRef, entity: body } }, 10)).toBe(false);
  expect(landings.arrive({ op: "entity_update", d: { id: "body-1", corpseExpiresAt: 9000 } }, 20)).toBe(false);
  for (const held of landings.due(300)) replica.apply(held.op, held.d as never);
  expect(replica.entities.get("bea")!.shields!.value).toBe(0);
  expect(replica.entities.get("body-1")).toMatchObject({ kind: "CORPSE", corpseExpiresAt: 9000 });
});

test("the captain's own frame keeps the Shields blows in the air have not taken, stepping as each lands", () => {
  const frame = new SelfShields(), live = (value: number): Meter => ({ ...full, value, asOf: 200 });
  frame.struck({ amount: 100, shields: live(900) }, 0, 300);
  frame.struck({ amount: 50, shields: live(850) }, 100, 300);
  expect(frame.shown(live(850), 299).value).toBe(1000);
  expect(frame.shown(live(850), 300).value).toBe(900);
  expect(frame.shown(live(850), 400).value).toBe(850);
  expect(frame.shown(live(870), 500).value).toBe(870);
});
