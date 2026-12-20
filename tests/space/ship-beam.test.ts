import { afterEach, describe, expect, test } from "bun:test";
import { aboard, EARTH, startSystem } from "../harness/system";
import { fightShip } from "../harness/combat";
import { beamAboard } from "../harness/boarding";
import { type Harness, type ScriptedClient } from "../harness";
import type { SystemShard } from "../../src/server/system/shard";
import { LOCAL_RANGE } from "../../src/shared/protocol/entities";
import { add, type Vec3 } from "../../src/shared/flight";
import { SOL, stationById } from "../../src/shared/space";

const OUT = add(stationById(SOL, "FARADAY")!.position, [0, 3000, 0]);
let h: Harness;
afterEach(() => h?.stop());
const shard = () => h.shard<SystemShard>(EARTH);

function party(leader: ScriptedClient, ...members: ScriptedClient[]) {
  for (const member of members) {
    expect(leader.command("party_invite", { targetId: member.id }).status).toBe("APPLIED");
    expect(member.command("party_accept", { inviteId: member.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  }
}
function befriend(a: ScriptedClient, b: ScriptedClient) {
  for (const [from, to] of [[a, b], [b, a]] as const) h.db.query("INSERT INTO friends (character_id, friend_id) VALUES (?, ?)").run(from.id, to.id);
}
/** Flies `client`'s ship out into open space at `position`, stopped. */
function flyTo(client: ScriptedClient, position: Vec3) {
  client.dev("system.helm");
  client.dev("system.teleport", { position, speed: 0 });
}

describe("beaming between ships", () => {
  test("an owner's transporter lists only the friends' and party members' ships within local range", async () => {
    h = await startSystem();
    const ada = await aboard(h, "Ada"), bo = await aboard(h, "Bo"), cy = await aboard(h, "Cy"), dee = await aboard(h, "Dee"), eve = await aboard(h, "Eve");
    party(ada.client, bo.client);
    befriend(ada.client, cy.client);
    befriend(ada.client, eve.client);
    flyTo(ada.client, OUT);
    flyTo(bo.client, add(OUT, [LOCAL_RANGE.space, 0, 0]));
    flyTo(cy.client, add(OUT, [0, -500, 0]));
    flyTo(dee.client, add(OUT, [100, 0, 0]));
    flyTo(eve.client, add(OUT, [-LOCAL_RANGE.space - 1, 0, 0]));

    const listed = ada.client.command("transport", {});
    expect(listed).toMatchObject({ status: "APPLIED", navigation: { blocked: null } });
    const { destinations } = listed.navigation as { destinations: { kind: string; id: string; name: string }[] };
    expect(destinations.map(destination => destination.id).sort()).toEqual([bo.shipId, cy.shipId].sort());
    expect(destinations.find(destination => destination.id === bo.shipId)).toMatchObject({ kind: "SHIP", name: "Bo's Ship" });
    // Nothing in range for a captain alone out there, with no pad below.
    expect(eve.client.command("transport", {})).toMatchObject({ status: "APPLIED", navigation: { blocked: "NOT_DOCKED", destinations: [] } });
  });

  test("a beam puts the owner aboard as a visitor and sends their guests home", async () => {
    h = await startSystem();
    const ada = await aboard(h, "Ada"), bo = await aboard(h, "Bo"), cy = await aboard(h, "Cy");
    party(ada.client, bo.client, cy.client);
    expect(beamAboard(h, cy.client, ada.client).status).toBe("APPLIED");
    h.advance(100);
    expect(cy.client.session!.frameId).toBe(`cabin:${ada.shipId}`);

    expect(ada.client.command("beam_ship", { shipId: bo.shipId }).status).toBe("APPLIED");
    h.advance(100);
    expect(ada.client.session!.frameId).toBe(`cabin:${bo.shipId}`);
    expect(h.gateway.visits.consent(ada.client.id).visit).toEqual({ ownerId: bo.client.id, shipId: bo.shipId });
    expect([...shard().ships.get(bo.shipId)!.crew].map(player => player.id)).toContain(ada.client.id);
    expect(shard().ships.has(ada.shipId)).toBe(false);
    // The guest is home aboard their own ship, no longer a visitor.
    expect(cy.client.session!.space!.ship.id).toBe(cy.shipId);
    expect(shard().ships.has(cy.shipId)).toBe(true);
    expect(h.gateway.visits.consent(cy.client.id).visit).toBeNull();
  });

  test("a beam is refused from a stranger's ship, out of range, in a fight, from a guest's cabin and to a missing ship", async () => {
    h = await startSystem();
    const ada = await aboard(h, "Ada"), bo = await aboard(h, "Bo"), cy = await aboard(h, "Cy"), dee = await aboard(h, "Dee");
    party(ada.client, bo.client);
    befriend(ada.client, cy.client);
    expect(ada.client.command("beam_ship", { shipId: dee.shipId })).toMatchObject({ status: "REJECTED", reason: "NOT_ALLOWED" });
    expect(ada.client.command("beam_ship", { shipId: "NO_SUCH_SHIP" })).toMatchObject({ status: "REJECTED", reason: "NO_SHIP" });
    expect(ada.client.command("beam_ship", { shipId: ada.shipId })).toMatchObject({ status: "REJECTED", reason: "NO_SHIP" });

    flyTo(ada.client, OUT);
    flyTo(cy.client, add(OUT, [LOCAL_RANGE.space + 1, 0, 0]));
    expect(ada.client.command("beam_ship", { shipId: cy.shipId })).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
    cy.client.dev("system.teleport", { position: add(OUT, [LOCAL_RANGE.space, 0, 0]), speed: 0 });
    flyTo(bo.client, add(OUT, [0, 200, 0]));
    fightShip(shard(), shard().ships.get(ada.shipId)!);
    expect(ada.client.command("beam_ship", { shipId: bo.shipId })).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
    expect(ada.client.command("transport", {})).toMatchObject({ navigation: { blocked: "IN_COMBAT" } });
    expect(ada.client.session!.space!.ship.id).toBe(ada.shipId);
    expect(shard().ships.has(ada.shipId)).toBe(true);
    shard().enemies.forget(ada.shipId);

    // A guest beams only home, never on to a third ship.
    expect(ada.client.command("beam_ship", { shipId: cy.shipId }).status).toBe("APPLIED");
    h.advance(100);
    expect(ada.client.command("beam_ship", { shipId: bo.shipId })).toMatchObject({ status: "REJECTED", reason: "NOT_ABOARD" });
  });

  test("Beam to Ship from the helm leaves the helm, beams aboard and sends guests home", async () => {
    h = await startSystem();
    const ada = await aboard(h, "Ada"), bo = await aboard(h, "Bo"), cy = await aboard(h, "Cy");
    party(ada.client, bo.client, cy.client);
    expect(beamAboard(h, cy.client, ada.client).status).toBe("APPLIED");
    h.advance(100);
    flyTo(ada.client, OUT);
    flyTo(bo.client, add(OUT, [0, 0, 900]));
    const ship = shard().ships.get(ada.shipId)!;
    expect(ship.pilotId).toBe(ada.client.id);

    expect(ada.client.command("beam_ship", { shipId: bo.shipId }).status).toBe("APPLIED");
    h.advance(100);
    expect(ada.client.session!.scene).toBe("INTERIOR");
    expect(ada.client.session!.frameId).toBe(`cabin:${bo.shipId}`);
    expect(shard().ships.has(ada.shipId)).toBe(false);
    expect(ship.pilotId).toBeNull();
    expect(cy.client.session!.space!.ship.id).toBe(cy.shipId);
  });
});
