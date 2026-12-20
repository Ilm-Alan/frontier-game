import { afterEach, expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { Characters } from "../../src/server/character";
import type { ZoneShard } from "../../src/server/zone/shard";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";

let h: Harness;
afterEach(() => h?.stop());

test("a new captain knows Ellis Yard's rooms and the yard and Faraday from space; accepting work charts nothing", async () => {
  h = await startGame({ start: "ELLIS_YARD" });
  const client = await h.newPlayer("Ada");
  expect([...client.all("session_ready").at(-1)!.zone!.character.discoveries].sort()).toEqual(["YARD_BERTH", "YARD_WORKSHOP"]);
  const space = new Characters({ db: h.db, scope: "SYSTEM:SOL", now: () => h.now(), wallNow: () => h.wallNow(), send() {} });
  expect([...space.load(client.id).discoveries].sort()).toEqual(["ELLIS_YARD", "FARADAY"]);
  client.dev("dev.goto", { address: { kind: "ZONE", id: "FARADAY_STATION" }, arrival: { kind: "LOGIN" } });
  const c = h.shard<ZoneShard>("ZONE:FARADAY_STATION").players.get(client.id)!.c;
  for (const id of CONTENT.quests.STRAYS!.prerequisites) c.completed.add(id);
  const rosa = CONTENT.zones.FARADAY_STATION!.npcs.find(placement => placement.npc === "ROSA_ELLIS")!;
  client.dev("zone.teleport", { position: rosa.position });
  const known = new Set(c.discoveries);
  expect(known.has("RECOVERY_DECK") || known.has("CARGO_SPINE")).toBe(false);
  expect(client.command("quest_accept", { questId: "STRAYS" }).status).toBe("APPLIED");
  expect([...c.discoveries]).toEqual([...known]);
});
