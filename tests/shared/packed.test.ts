import { expect, test } from "bun:test";
import { decodeServerFrame, encodeMessage, encodePayload, frameOp, serverFrame } from "../../src/shared/protocol/envelope";
import type { Entity } from "../../src/shared/protocol/entities";
import type { ActionId, EntityRef, EventId } from "../../src/shared/protocol/ids";
import { packRow, Rows } from "../../src/shared/protocol/packed";
import type { CombatHeal, CombatHit, CombatLaunch } from "../../src/shared/protocol/zone";

/** The shard's refs for this test's entities. */
const REFS: Record<string, EntityRef> = { ada: 1 as EntityRef, bo: 2 as EntityRef, "enemy-1": 3 as EntityRef, "enemy-2": 4 as EntityRef };
const ref = (id: string) => REFS[id]!;
/** Ops through the real frame as the shard sends them (rows packed with its refs), read in order as a client reads them. */
function through(rows: Rows, ...ops: [string, unknown][]): unknown[] {
  const frame = decodeServerFrame(serverFrame(1, 0, null,
    ops.map(([op, d]) => frameOp(op, encodePayload(op, op.startsWith("combat_") ? packRow(op, d, ref) : d)))));
  return frame.m.map(([op, d]) => rows.read(op, d));
}
const named = (id: string): [string, unknown] => ["entity_ref", { ref: ref(id), id }];
const shields = { value: 41, max: 80, regenPerSecond: 2.5, asOf: 1496.77 };

test("a packed combat event reaches its reader as the event the shard sent, with and without its optional fields", () => {
  const rows = new Rows();
  through(rows, named("ada"), named("bo"), named("enemy-1"), named("enemy-2"));
  const plain: CombatHit = { eventId: 7 as EventId, sourceId: "ada", targetId: "enemy-2", abilityId: "PUNCH", amount: 4, crit: false, shields, defeated: false, interrupted: false };
  const full: CombatHit = { ...plain, actionId: 6 as ActionId, absorbed: 1.5, crit: true, defeated: true, interrupted: true, periodic: true, chain: { from: "enemy-1", link: 2 } };
  // A late optional field alone leaves the earlier ones absent, not null.
  const chained: CombatHit = { ...plain, chain: { from: "enemy-1", link: 1 } };
  for (const hit of [plain, full, chained]) expect(through(rows, ["combat_hit", hit])[0]).toStrictEqual(hit);
  const launch: CombatLaunch = { actionId: 6 as ActionId, sourceId: "ada", targetId: "enemy-2", abilityId: "FIRE", flightMs: 133 };
  expect(through(rows, ["combat_launch", launch])[0]).toStrictEqual(launch);
  const heal: CombatHeal = { eventId: 8 as EventId, sourceId: "ada", targetId: "bo", abilityId: "DEV_MEND", amount: 39, shields };
  expect(through(rows, ["combat_heal", heal])[0]).toStrictEqual(heal);
  // A row naming a captain by ref is far smaller than the object naming them by their UUID; other events go as themselves.
  const captain = crypto.randomUUID(), row = packRow("combat_hit", { ...plain, sourceId: captain }, () => 1 as EntityRef);
  expect(encodeMessage(row).length).toBeLessThan(JSON.stringify({ ...plain, sourceId: captain }).length / 3);
  const end = { sourceId: "ada", actionId: 6 as ActionId, outcome: "COMPLETE" };
  expect(through(rows, ["action_end", end])[0]).toEqual(end);
});

test("a row names whatever entered or was named before it, until a snapshot or placement, and a ref never told breaks the stream", () => {
  const rows = new Rows();
  const hit: CombatHit = { eventId: 9 as EventId, sourceId: "ada", targetId: "enemy-1", abilityId: "PUNCH", amount: 4, crit: false, shields, defeated: false, interrupted: false };
  const enemy = { id: "enemy-1", kind: "ENEMY", name: "Drone", motion: { position: [0, 0, 0] }, asOf: 0 } as unknown as Entity;
  expect(through(rows, ["entity_enter", { ref: ref("enemy-1"), entity: enemy }], named("ada"), ["combat_hit", hit]).at(-1)).toStrictEqual(hit);
  through(rows, ["player_placed", {}]);
  expect(() => through(rows, ["combat_hit", hit])).toThrow(TypeError);
});
