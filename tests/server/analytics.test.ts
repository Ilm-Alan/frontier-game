import { afterEach, expect, test } from "bun:test";
import { AnalyticsStore } from "../../src/server/analytics/store";
import { LINGER_MS } from "../../src/shared/protocol/entities";
import { levelThreshold } from "../../src/shared/rules";
import { startGame } from "../harness/game";
import { shardOf, standAt } from "../harness/zone";
import type { Harness } from "../harness";

let h: Harness | undefined;
let analytics: AnalyticsStore | undefined;
afterEach(async () => {
  await h?.stop();
  analytics?.close();
  h = analytics = undefined;
});

test("play is recorded in its session: progression, a kill timed from its tap, and no sandbox XP", async () => {
  analytics = new AnalyticsStore(":memory:", { build: "test", tuning: "tuned", version: null, dev: true }, () => h!.wallNow());
  h = await startGame({ analytics });
  const ada = await h.newPlayer("Ada");
  const zone = shardOf(h), c = zone.players.get(ada.id)!.c;
  const bot = [...zone.encounters.bots.values()].find(b => b.entity.kind === "ENEMY" && !b.spawn.once)!;
  const [x, y, z] = bot.entity.motion.position;
  standAt(h, ada, [x, y, z + 1.5], Math.PI);
  bot.entity.shields!.max = bot.entity.shields!.value = 100_000;
  expect(ada.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  const tappedAt = h.wallNow();
  h.advance(2000);
  bot.entity.shields!.value = 1;
  expect(ada.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  expect(bot.entity.defeated).toBe(true);
  const killedAt = h.wallNow();
  // A level from play, then sandbox XP: the first is recorded, the second never.
  zone.characters.awardXp(c, levelThreshold(2) - c.xp, "QUEST", "PAPERWORK");
  ada.dev("zone.xp", {});
  ada.close();
  h.advance(LINGER_MS + 1000);
  analytics.flush();

  const [session, ...others] = analytics.allSessions();
  expect(others).toEqual([]);
  expect(session).toMatchObject({ character: ada.id, arrival: "NEW", test: false, build: "test", tuning: "tuned" });
  expect(session!.endedAt).toBeGreaterThan(killedAt);
  const events = analytics.allEvents();
  expect(events.every(e => e.character === ada.id && e.session === session!.id)).toBe(true);
  const kill = events.find(e => e.kind === "kill")!;
  expect(kill).toMatchObject({ level: 1, place: "ZONE:FARADAY_STATION", data: { enemy: bot.enemy.id, party: 1, fighters: 1, weapon: null } });
  expect(kill.at).toBe(killedAt);
  expect(kill.kind === "kill" && kill.data.ms).toBe(killedAt - tappedAt);
  const xp = events.filter(e => e.kind === "xp").map(e => e.kind === "xp" && e.data.source);
  expect(xp).toEqual(["KILL", "QUEST"]);
  expect(events.filter(e => e.kind === "level").map(e => e.level)).toEqual([2]);
  // The teleport only moved her: only the op that changed play marks her.
  expect(events.filter(e => e.kind === "dev").map(e => e.kind === "dev" && e.data.op)).toEqual(["zone.xp"]);
});

test("dev-login captains are test sessions; going away and back is recorded with how long they were already quiet", async () => {
  analytics = new AnalyticsStore(":memory:", { build: "test", tuning: "tuned", version: null, dev: true }, () => h!.wallNow());
  h = await startGame({ analytics });
  const ada = await h.newPlayer("Ada");
  const { secret } = await h.accounts.devLogin("Scripted");
  const scripted = h.connect(h.accounts.authenticate(secret)!);
  h.advance(3000);
  expect(ada.command("afk", {}).status).toBe("APPLIED");
  h.advance(1000);
  expect(ada.command("afk", {}).status).toBe("APPLIED");
  analytics.flush();

  expect(analytics.allSessions().map(s => [s.character, s.test])).toEqual([[ada.id, false], [scripted.id, true]]);
  expect(analytics.allEvents().filter(e => e.kind === "afk").map(e => [e.character, e.data]))
    .toEqual([[ada.id, { on: true, quietMs: 3000 }], [ada.id, { on: false, quietMs: 0 }]]);
});
