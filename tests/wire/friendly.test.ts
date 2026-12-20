// Friendly targeting over the connection: a heal pressed at another captain crosses the real encoder and decoder with the link's
// latency, lands on that captain on a shard tick, and the healed captain's client receives the heal and the new Shields.
import { afterEach, expect, test } from "bun:test";
import { resourceAt } from "../../src/shared/abilities";
import { captain, startGame } from "../harness/game";
import type { Harness } from "../harness";
import { shardOf, standAt } from "../harness/zone";
import { Wire } from "./rig";

let h: Harness | undefined;
afterEach(() => { h?.stop(); h = undefined; });

test("a heal pressed at a party member over a delayed link lands on them and is told to them", async () => {
  h = await startGame();
  const ada = await h.newPlayer(captain("Ada", 0)), bo = await h.newPlayer(captain("Bo", 1)), shard = shardOf(h);
  const wire = new Wire(h, ada, { up: 40, down: 40 });
  wire.direct(() => {
    ada.dev("zone.equip", { itemId: "DEV_SUPPORT_PISTOL" });
    standAt(h!, ada, [0, 0, 0], 0);
    standAt(h!, bo, [0, 0, -5], 0);
  });
  wire.runTo(h.clock + 200);
  const meter = shard.players.get(bo.id)!.combat.shields;
  meter.value = 1;
  meter.asOf = h.clock;
  meter.regenPerSecond = 0;
  ada.send("cast", { abilityId: "DEV_MEND", targetId: bo.id });
  expect(resourceAt(meter, h.clock)).toBe(1);
  wire.runTo(h.clock + 400);
  expect(resourceAt(meter, h.clock)).toBeGreaterThan(1);
  expect(bo.take("combat_heal")).toMatchObject({ sourceId: ada.id, targetId: bo.id, abilityId: "DEV_MEND" });
});
