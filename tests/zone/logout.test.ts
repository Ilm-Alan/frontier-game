import { afterEach, expect, test } from "bun:test";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { shardOf, standAt } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

async function outside() {
  h = await startGame();
  const zone = shardOf(h);
  const ada = await h.newPlayer("Ada");
  standAt(h, ada, [0, 0, 0]);
  ada.dev("zone.god", { on: true });
  return { ada, zone, p: zone.players.get(ada.id)! };
}

test("logout counts ten seconds, remains idempotent through idle heartbeats, and only then permits leaving", async () => {
  const { ada, zone, p } = await outside();
  const at = h.now();
  expect(ada.command("logout_start", {}).status).toBe("APPLIED");
  expect(ada.take("logout")).toEqual({ endsAt: at + 10_000 });
  h.jump(4000);
  ada.sendMotion(p.entity.motion);
  expect(ada.command("logout_start", {}).status).toBe("APPLIED");
  expect(ada.all("logout")).toHaveLength(1);
  h.jump(5900);
  expect(ada.all("logout_ready")).toHaveLength(0);
  h.advance(100);
  expect(ada.all("logout_ready")).toHaveLength(1);
  ada.close();
  expect(zone.players.has(ada.id)).toBe(false);
});

test("cancel, acting, movement and a newly started fight interrupt the countdown", async () => {
  const { ada, zone, p } = await outside();
  ada.command("logout_start", {});
  ada.command("logout_cancel", {});
  expect(p.logout).toBeNull();
  ada.command("logout_start", {});
  ada.command("auto", { on: false, targetId: null });
  expect(p.logout).toBeNull();
  ada.command("logout_start", {});
  standAt(h, ada, [0.1, 0, 0]);
  ada.sendMotion({ ...p.entity.motion, velocity: [1, 0, 0] });
  expect(p.logout).toBeNull();
  ada.command("logout_start", {});
  const bot = zone.encounters.spawnDev("scenario", "WELDING_DRONE", 3, [0, 0, 6], 0, h.now());
  zone.encounters.claim(bot, ada.id, h.now(), 1);
  h.advance(100);
  expect(p.logout).toBeNull();
  expect(ada.command("logout_start", {})).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
  h.jump(10_000);
  expect(ada.all("logout_ready")).toHaveLength(0);
});

test("an out-of-combat disconnect stays ten seconds and reconnects to the same captain in place", async () => {
  const { ada, zone, p } = await outside();
  const at: [number, number, number] = [...p.entity.motion.position];
  ada.close();
  h.jump(9900);
  expect(zone.players.get(ada.id)).toBe(p);
  const back = h.connect((await h.login("player_ada")).identity);
  expect(zone.players.get(ada.id)).toBe(p);
  expect(back.take("session_ready").player.motion.position).toEqual(at);
  h.advance(100);
  expect(zone.players.get(ada.id)).toBe(p);
  back.close();
  h.jump(10_000);
  expect(zone.players.has(ada.id)).toBe(false);
});

test("combat disconnect stays targetable until combat ends, or sixty seconds, without starting new actions", async () => {
  const { ada, zone, p } = await outside();
  const bot = zone.encounters.spawnDev("scenario", "WELDING_DRONE", 3, [0, 0, 6], 0, h.now());
  zone.encounters.claim(bot, ada.id, h.now(), 1);
  ada.close();
  h.jump(10_000);
  expect(zone.players.get(ada.id)).toBe(p);
  expect(bot.threat.has(ada.id)).toBe(true);
  zone.encounters.forget(ada.id);
  h.advance(100);
  expect(zone.players.has(ada.id)).toBe(false);

  const back = h.connect((await h.login("player_ada")).identity);
  back.take("session_ready");
  back.dev("zone.god", { on: true });
  const second = zone.encounters.spawnDev("scenario", "WELDING_DRONE", 3, [0, 0, 6], 0, h.now());
  zone.encounters.claim(second, ada.id, h.now(), 1);
  back.close();
  h.jump(59_900);
  expect(zone.players.has(ada.id)).toBe(true);
  h.advance(100);
  expect(zone.players.has(ada.id)).toBe(false);
  expect(second.threat.has(ada.id)).toBe(false);
});

