// A machine's shot in the air when the machine goes: its hit still lands on the captain, naming the shooter, though the
// shooter is no longer in the shard to be named by.
import { afterEach, expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { ENEMY_VERBS } from "../../src/shared/enemy-verbs";
import type { Harness } from "../harness";
import { startGame } from "../harness/game";
import { shardOf, standAt } from "../harness/zone";

let h: Harness | undefined;
afterEach(() => { h?.stop(); h = undefined; });

test("a shot that lands after its shooter has gone still names the shooter on the captain's screen", async () => {
  // The slowest-landing shooter there is: the longest flight across most of its reach.
  const [enemyId, range, flight] = Object.entries(CONTENT.enemies)
    .map(([id, e]) => {
      const range = "reach" in e.auto ? e.auto.reach * 0.8 : 0, speed = ENEMY_VERBS[e.auto.verb].shotSpeed;
      return [id, range, speed > 0 ? range / speed : 0] as const;
    })
    .sort((a, b) => b[2] - a[2])[0]!;
  // Out of its flight the shot needs at least a tick, or it would land with its launch.
  expect(flight).toBeGreaterThan(0.2);
  h = await startGame();
  const ada = await h.newPlayer("Ada"), shard = shardOf(h);
  ada.dev("zone.god", { on: true });
  standAt(h, ada, [0, 0, 0], 0);
  const level = CONTENT.enemies[enemyId]!.levels[0];
  const { ids: [id] } = ada.dev("zone.spawn", { enemyId, level, position: [0, 0, range] }) as { ids: string[] };
  shard.encounters.engage(shard.encounters.bots.get(id!)!, ada.id, h.now());
  ada.drain();
  for (let i = 0; i < 100 && !ada.has("combat_launch", launch => launch.sourceId === id); i++) h.advance(100);
  const launch = ada.take("combat_launch", shot => shot.sourceId === id);
  expect(ada.has("combat_hit", hit => hit.actionId === launch.actionId)).toBe(false);
  ada.dev("zone.clear");
  expect(ada.has("entity_leave", leave => leave.id === id)).toBe(true);
  for (let i = 0; i < 20 && !ada.has("combat_hit", hit => hit.actionId === launch.actionId); i++) h.advance(100);
  expect(ada.take("combat_hit", hit => hit.actionId === launch.actionId)).toMatchObject({ sourceId: id, targetId: ada.id });
});
