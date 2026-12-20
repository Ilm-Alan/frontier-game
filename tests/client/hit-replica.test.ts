import { expect, test } from "bun:test";
import type { EntityRef, EventId } from "../../src/shared/protocol/ids";
import { Replica } from "../../src/client/net/replica";
import { resourceAt } from "../../src/shared/abilities";
import { motionAt, type Entity } from "../../src/shared/protocol/entities";
import type { CombatHit, Meter } from "../../src/shared/protocol/zone";

const full: Meter = { value: 100, max: 100, regenPerSecond: 0, asOf: 1000 };
const hit: CombatHit = { eventId: 1 as EventId, sourceId: "enemy", targetId: "player", abilityId: "SWEEP", amount: 25,
  crit: false, shields: { ...full, value: 75, asOf: 1200 }, defeated: false, interrupted: false };

test.each([true, false])("a hit updates a held meter without placing motion (local=%s), then accepts regen and death state", local => {
  const replica = new Replica();
  const player: Entity = { id: "player", name: "Ada", kind: "PLAYER", motion: motionAt([1, 0, 2]), asOf: 1000,
    shields: full, defeated: false, tag: { loot: false, quest: false, xp: false } };
  if (local) replica.reset(player);
  else replica.apply("entity_enter", { ref: 1 as EntityRef, entity: player });
  expect(replica.apply("combat_hit", hit)).toMatchObject({ kind: "update", placed: false, entity: { shields: hit.shields } });
  const held = replica.entities.get(player.id)!;
  expect(held.shields).toEqual(hit.shields);
  expect(held.motion).toBe(player.motion);
  expect(held.asOf).toBe(player.asOf);
  expect(held.tag).toBe(player.tag);
  const regenerating = { value: 75, max: 120, regenPerSecond: 5, asOf: 1300 };
  replica.apply("entity_update", { id: player.id, shields: regenerating });
  expect(resourceAt(replica.entities.get(player.id)!.shields!, 2300)).toBe(80);

  const lethal = { ...hit, eventId: 2 as EventId, defeated: true, shields: { ...regenerating, value: 0, regenPerSecond: 0, asOf: 2400 } };
  replica.apply("combat_hit", lethal);
  replica.apply("entity_update", { id: player.id, defeated: true, inCombat: false });
  expect(replica.entities.get(player.id)).toMatchObject({ defeated: true, shields: lethal.shields });
  expect(resourceAt(replica.entities.get(player.id)!.shields!, 5000)).toBe(0);
  replica.apply("entity_update", { id: player.id, defeated: false, shields: { ...regenerating, value: 120, asOf: 5000 },
    motion: motionAt([10, 0, 20]), asOf: 5000 });
  expect(replica.entities.get(player.id)).toMatchObject({ defeated: false, shields: { value: 120 }, motion: { position: [10, 0, 20] } });
});
