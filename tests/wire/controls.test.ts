// An enemy's attack carrying effects, through the real shard to a connected client: the status arrives marked as an enemy's,
// its chip reads right, and a displacement arrives as a CONTROL phase shift (never the Phase Shift ability's teleport).
import { afterEach, expect, test } from "bun:test";
import { statusText } from "../../src/client/hud/units";
import type { Status } from "../../src/shared/protocol/zone";
import { captain, startGame } from "../harness/game";
import type { Harness } from "../harness";
import { shardOf, standAt } from "../harness/zone";

let h: Harness | undefined;
afterEach(() => { h?.stop(); h = undefined; });

test("an enemy's knockback reaches the captain as a status marked enemy, a readable chip and a CONTROL displacement", async () => {
  h = await startGame();
  const ada = await h.newPlayer(captain("Ada", 40)), shard = shardOf(h);
  standAt(h, ada, [0, 0, 0], 0);
  const { ids: [id] } = ada.dev("zone.spawn", { enemyId: "DEV_HOIST_TESTER", level: 1, position: [0, 0, 3] }) as { ids: string[] };
  const bot = shard.encounters.bots.get(id!)!;
  h.advance(300);
  // Only its quake is open to it, and due now.
  bot.locked = { MAGNETIC_HOOK: Infinity, HOOK: Infinity };
  bot.nextHit = 0;
  ada.drain();
  const before = shard.players.get(ada.id)!.entity.motion.position;
  for (let i = 0; i < 80 && !ada.has("phase_shift", d => d.reason === "CONTROL"); i++) h.advance(100);
  const shifted = ada.take("phase_shift", d => d.reason === "CONTROL");
  expect(shifted.sourceId).toBe(ada.id);
  expect(ada.has("phase_shift", d => d.reason === "TELEPORT")).toBe(false);
  const statuses = ada.all("combat").flatMap(update => update.statuses ?? []);
  const knocked = statuses.find((status: Status) => status.id === "KNOCKED_BACK")!;
  expect(knocked).toMatchObject({ sourceId: bot.entity.id, enemy: true, abilityId: "QUAKE", amount: 6 });
  expect(statusText(knocked)).toStartWith("Knocked Back\n");
  // Thrown directly away from the enemy that threw it, as far as the floor allows.
  const after = shard.players.get(ada.id)!.entity.motion.position;
  expect(after[2]).toBeLessThan(before[2] - 0.5);
});
