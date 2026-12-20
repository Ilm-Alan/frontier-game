import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { shard as plain, type PlainShard } from "../harness/plain-shard";
import { startHarness, type Harness } from "../harness";
import { loadCharacter } from "../../src/server/shard/store";
import { levelThreshold } from "../../src/shared/rules";

let h: Harness;
afterEach(() => h?.stop());
const start = () => startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
const ZONE = { kind: "ZONE", id: "FARADAY_STATION" } as const;
const SOL = { kind: "SYSTEM", id: "SOL", region: "EARTH" } as const;

describe("transfers", () => {
  test("zone → system → zone keeps the character, and the other player sees each leg", async () => {
    h = await start();
    const bo = await h.newPlayer("Bo");
    const ada = await h.newPlayer("Ada");
    const id = ada.id;
    const xp = levelThreshold(4);
    h.db.query("UPDATE characters SET xp = ?, credits = 25 WHERE id = ?").run(xp, id);
    bo.drain();
    ada.drain();

    // Recall-like: off to Sol.
    expect(ada.command("travel", { to: SOL }).status).toBe("APPLIED");
    expect(ada.take("shard_changed")).toEqual({ from: ZONE, to: SOL, arrival: { kind: "RECALL", shipId: "SHIP", zoneId: null } });
    const inSol = ada.take("session_ready");
    expect(inSol.shard).toEqual(SOL);
    expect(inSol.player).toMatchObject({ id, name: "Ada", level: 4 });
    expect(bo.take("entity_leave")).toEqual({ id, reason: "TRANSFERRED" });
    expect(bo.sees("Ada")).toBeUndefined();
    expect(h.shard<PlainShard>(ZONE).players.has(id)).toBe(false);
    expect(h.shard<PlainShard>(SOL).players.has(id)).toBe(true);
    expect(loadCharacter(h.db, id)!.location.shard).toBe("SYSTEM:SOL:EARTH");

    // A second player in Sol sees her there.
    bo.command("travel", { to: SOL });
    expect(bo.take("session_ready").shard).toEqual(SOL);
    expect(bo.sees("Ada")?.id).toBe(id);

    // Beam down again: she lands at the beam point, still herself.
    h.advance(1000);
    ada.command("travel", { to: ZONE });
    const back = ada.take("session_ready");
    expect(back.shard).toEqual(ZONE);
    expect(back.player).toMatchObject({ id, name: "Ada", level: 4 });
    expect(back.player.motion.position).toEqual([5, 0, 5]);
    expect(bo.take("entity_leave", (l) => l.id === id).reason).toBe("TRANSFERRED");
    expect(h.shard<PlainShard>(ZONE).arrivals.at(-1)).toEqual({ kind: "BEAM", padId: "PAD" });
    expect(loadCharacter(h.db, id)).toMatchObject({ level: 4, xp, credits: 25, location: { shard: "ZONE:FARADAY_STATION" } });
  });

  test("a disconnect mid-transfer still lands the character", async () => {
    h = await start();
    const ada = await h.newPlayer("Ada");
    const seq = ada.send("travel", { to: SOL });
    expect(ada.take("command_result", (r) => r.ack === seq).status).toBe("APPLIED");
    ada.close();
    expect(h.shard<PlainShard>(SOL).players.has(ada.id)).toBe(true);
    h.advance(10_000);
    expect(h.gateway.who()).toEqual([]);
    expect(loadCharacter(h.db, ada.id)!.location).toMatchObject({ shard: "SYSTEM:SOL:EARTH", frameId: "MAIN", position: [-5, 0, -5] });
  });

  test("a shard that refuses the arrival sends the character back where it came from, at a respawn", async () => {
    h = await start();
    h.shard<PlainShard>(SOL).refuse = "RECALL";
    const ada = await h.newPlayer("Ada");
    ada.drain();
    // The shard and the gateway each report the refusal; they are this test's expected output, not noise.
    const errors = spyOn(console, "error").mockImplementation(() => {});
    try {
      ada.command("travel", { to: SOL });
    } finally {
      errors.mockRestore();
    }
    expect(ada.take("shard_changed").to).toEqual(SOL);
    expect(ada.take("shard_changed")).toEqual({ from: SOL, to: ZONE, arrival: { kind: "RESPAWN" } });
    const back = ada.take("session_ready");
    expect(back.shard).toEqual(ZONE);
    expect(back.player.motion.position).toEqual([0, 0, 2]);
    expect(ada.closed).toBeNull();
    expect(loadCharacter(h.db, ada.id)!.location.shard).toBe("ZONE:FARADAY_STATION");
    expect(h.shard<PlainShard>(ZONE).players.has(ada.id)).toBe(true);
    expect(h.shard<PlainShard>(SOL).players.has(ada.id)).toBe(false);
  });

  test("a save that throws on leave still lets the character go: she logs straight back in", async () => {
    h = await start();
    const ada = await h.newPlayer("Ada");
    h.db.exec("CREATE TRIGGER fail_save BEFORE UPDATE ON characters BEGIN SELECT RAISE(ABORT, 'disk on fire'); END");
    ada.close();
    h.advance(10_000);
    h.db.exec("DROP TRIGGER fail_save");
    expect(h.shard<PlainShard>(ZONE).players.has(ada.id)).toBe(false);
    const again = h.connect((await h.login("player_ada")).identity);
    expect(again.take("session_ready").shard).toEqual(ZONE);
  });

  test("a shard that dies mid-transfer: the transfer still lands, from either end", async () => {
    h = await start();
    const ada = await h.newPlayer("Ada");
    // It dies holding her leave: the restart finishes it, and she arrives in Sol as recalled.
    h.silence(ZONE);
    h.gateway.transfer(ada.id, SOL, { kind: "RECALL", shipId: "SHIP", zoneId: null });
    await h.gateway.restart("ZONE:FARADAY_STATION");
    expect(ada.take("session_ready").shard).toEqual(SOL);
    expect(h.shard<PlainShard>(SOL).arrivals.at(-1)).toEqual({ kind: "RECALL", shipId: "SHIP", zoneId: null });
    // It dies before acknowledging her arrival: the restart makes the same arrival again.
    h.silence(ZONE);
    h.gateway.transfer(ada.id, ZONE, { kind: "BEAM", padId: "PAD" });
    await h.gateway.restart("ZONE:FARADAY_STATION");
    expect(ada.take("session_ready").shard).toEqual(ZONE);
    expect(h.shard<PlainShard>(ZONE).arrivals).toEqual([{ kind: "BEAM", padId: "PAD" }]);
  });

  test("dev.goto transfers the caller", async () => {
    h = await start();
    const ada = await h.newPlayer("Ada");
    ada.dev("dev.goto", { address: SOL });
    expect(ada.take("session_ready").shard).toEqual(SOL);
    expect(() => ada.dev("zone.where")).toThrow("not in a ZONE shard");
    expect((ada.dev("dev.ops") as { ops: { name: string }[] }).ops.map((o) => o.name))
      .toEqual(expect.arrayContaining(["dev.goto", "zone.teleport", "system.where"]));
  });
});

describe("parties across shards", () => {
  test("invite by name, party chat and the party list follow members between shards", async () => {
    h = await start();
    const ada = await h.newPlayer("Ada");
    const bo = await h.newPlayer("Bo");
    ada.command("travel", { to: SOL });
    expect(ada.command("party_invite", { name: "bo" }).status).toBe("APPLIED");
    const invite = bo.take("party_invite_received");
    expect(invite.fromName).toBe("Ada");
    expect(bo.command("party_accept", { inviteId: invite.inviteId }).status).toBe("APPLIED");
    const party = ada.all("party_sync").at(-1)!;
    expect(party.leaderId).toBe(ada.id);
    expect(party.members.map((m) => [m.name, m.shard?.kind])).toEqual([["Ada", "SYSTEM"], ["Bo", "ZONE"]]);
    // Each shard knows its member's party.
    expect(h.shard<PlainShard>(ZONE).env.party(bo.id)).toEqual([ada.id, bo.id]);
    expect(h.shard<PlainShard>(SOL).env.party(ada.id)).toEqual([ada.id, bo.id]);

    h.advance(1000);
    bo.command("chat_send", { channel: "PARTY", message: "on my way" });
    expect(ada.take("chat_broadcast")).toMatchObject({ channel: "PARTY", fromName: "Bo" });
    bo.command("travel", { to: SOL });
    expect(ada.all("party_sync").at(-1)!.members.find((m) => m.name === "Bo")!.shard).toEqual(SOL);
    expect(h.shard<PlainShard>(SOL).env.party(bo.id)).toEqual([ada.id, bo.id]);

    expect(bo.command("party_leave", {}).status).toBe("APPLIED");
    expect(ada.all("party_sync").at(-1)!.partyId).toBeNull();
    expect(h.shard<PlainShard>(SOL).env.party(ada.id)).toEqual([ada.id]);
    h.advance(1000);
    expect(ada.command("chat_send", { channel: "PARTY", message: "anyone?" }).reason).toBe("NOT_IN_PARTY");
  });

  test("decline, promote, kick, five at most, and the party survives each member beaming up and down", async () => {
    h = await start();
    const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo"), cy = await h.newPlayer("Cy");
    const di = await h.newPlayer("Di"), ed = await h.newPlayer("Ed"), fa = await h.newPlayer("Fa");
    const join = (who: typeof bo) => who.command("party_accept", { inviteId: who.take("party_invite_received").inviteId });
    // Declined: the invitation goes and Ada hears so.
    ada.command("party_invite", { name: "Bo" });
    expect(bo.command("party_decline", { inviteId: bo.take("party_invite_received").inviteId }).status).toBe("APPLIED");
    expect(ada.take("party_declined")).toEqual({ name: "Bo" });
    expect(bo.all("party_sync").at(-1)!.invitations).toEqual([]);
    for (const who of [bo, cy, di, ed]) {
      expect(ada.command("party_invite", { targetId: who.id }).status).toBe("APPLIED");
      expect(join(who).status).toBe("APPLIED");
    }
    expect(ada.all("party_sync").at(-1)!.members).toHaveLength(5);
    expect(ada.command("party_invite", { targetId: fa.id }).reason).toBe("PARTY_UNAVAILABLE");
    // Only the leader leads; promoted, Bo does.
    expect(cy.command("party_promote", { targetId: bo.id }).reason).toBe("LEADER_ONLY");
    expect(ada.command("party_promote", { targetId: bo.id }).status).toBe("APPLIED");
    expect(cy.all("party_sync").at(-1)!.leaderId).toBe(bo.id);
    expect(ada.command("party_kick", { targetId: ed.id }).reason).toBe("LEADER_ONLY");
    expect(bo.command("party_kick", { targetId: ed.id }).status).toBe("APPLIED");
    expect(ed.all("party_sync").at(-1)!.partyId).toBeNull();
    // Up to Sol and back down, each in turn: the party holds, and each shard knows it.
    const party = [bo.id, ada.id, cy.id, di.id];
    for (const who of [ada, cy]) {
      who.command("travel", { to: SOL });
      expect(who.take("session_ready").shard).toEqual(SOL);
      expect(h.shard<PlainShard>(SOL).env.party(who.id)).toEqual(party);
      h.advance(1000);
      who.command("travel", { to: ZONE });
      expect(who.take("session_ready").shard).toEqual(ZONE);
      expect(h.shard<PlainShard>(ZONE).env.party(who.id)).toEqual(party);
      expect(who.all("party_sync").at(-1)!.members.map(({ id }) => id)).toEqual(party);
    }
  });
});
