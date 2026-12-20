import { afterEach, expect, test } from "bun:test";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { standAt } from "../harness/zone";
import type { ZoneShard } from "../../src/server/zone/shard";
import { EMOTES, EMOTE_KINDS } from "../../src/shared/emotes";
import { LOCAL_RANGE } from "../../src/shared/protocol/entities";

let h: Harness;
afterEach(() => h?.stop());
const address = { kind: "ZONE", id: "FARADAY_STATION" } as const;

async function company() {
  h = await startGame();
  const rook = await h.newPlayer("Rook"), mara = await h.newPlayer("Mara"), far = await h.newPlayer("Far");
  standAt(h, rook, [0, 0, -53]);
  standAt(h, mara, [1, 0, -53]);
  standAt(h, far, [0, 0, -53 - LOCAL_RANGE.ground - 5]);
  return { rook, mara, far, zone: h.shard<ZoneShard>(address) };
}

test("every emote replicates to nearby captains, with local third-person lines and rate limiting", async () => {
  const { rook, mara, far } = await company();
  for (const kind of EMOTE_KINDS) {
    h.advance(800);
    expect(rook.command("emote", { kind, targetId: null }).status).toBe("APPLIED");
    expect(mara.view.get(rook.id)?.emote).toMatchObject({ kind, startAt: h.now() });
    expect(mara.all("chat_broadcast").at(-1)).toMatchObject({ channel: "LOCAL", emote: true, message: `Rook ${EMOTES[kind].alone}` });
    expect(rook.command("emote", { kind: "wave", targetId: null })).toMatchObject({ status: "REJECTED", reason: "RATE_LIMITED" });
  }
  // Far stands beyond the ground's local range: they receive no lines at all.
  expect(far.all("chat_broadcast")).toHaveLength(0);
  h.advance(800);
  rook.command("emote", { kind: "wave", targetId: mara.id });
  expect(mara.all("chat_broadcast").at(-1)?.message).toBe("Rook waves at Mara.");
  h.advance(800);
  // Aiming has no reach of its own: those in range read the aimed line; the target out of range simply never hears it.
  rook.command("emote", { kind: "wave", targetId: far.id });
  expect(mara.all("chat_broadcast").at(-1)?.message).toBe("Rook waves at Far.");
  expect(far.all("chat_broadcast")).toHaveLength(0);
});

test("dance loops and sit holds through idle, then motion and acting cancel for everyone", async () => {
  const { rook, mara, zone } = await company();
  const p = zone.players.get(rook.id)!;
  rook.command("emote", { kind: "dance", targetId: null });
  h.advance(5000);
  expect(mara.view.get(rook.id)?.emote?.kind).toBe("dance");
  rook.sendMotion(p.entity.motion);
  expect(p.entity.emote?.kind).toBe("dance");
  h.advance(100);
  rook.sendMotion({ ...p.entity.motion, position: [0.1, 0, -53], velocity: [1, 0, 0] });
  expect(rook.take("motion_ack").corrected).toBe(false);
  expect(mara.view.get(rook.id)?.emote).toBeNull();
  standAt(h, rook, [0, 0, -53]);
  rook.command("emote", { kind: "sit", targetId: null });
  h.advance(5000);
  expect(mara.view.get(rook.id)?.emote?.kind).toBe("sit");
  rook.command("auto", { on: false, targetId: null });
  expect(mara.view.get(rook.id)?.emote).toBeNull();
  h.advance(800);
  rook.command("emote", { kind: "wave", targetId: null });
  h.advance(3000);
  expect(mara.view.get(rook.id)?.emote).toBeNull();
});

test("a newly started fight cancels an emote and refuses another", async () => {
  const { rook, mara, zone } = await company();
  rook.dev("zone.god", { on: true });
  rook.command("emote", { kind: "dance", targetId: null });
  const bot = zone.encounters.spawnDev("scenario", "WELDING_DRONE", 3, [0, 0, -47], 0, h.now());
  zone.encounters.claim(bot, rook.id, h.now(), 1);
  h.advance(100);
  expect(mara.view.get(rook.id)?.emote).toBeNull();
  expect(rook.command("emote", { kind: "wave", targetId: null })).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
});

