import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { shard as plain, PLAIN_SPAWNS, type PlainShard } from "../harness/plain-shard";
import { startHarness, type Harness } from "../harness";
import { LINGER_MS, LOCAL_RANGE, type Motion } from "../../src/shared/protocol/entities";

let h: Harness;
afterEach(() => h?.stop());
const start = () => startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
const walk = (motion: Motion, dx: number): Motion => ({
  ...motion, position: [motion.position[0] + dx, motion.position[1], motion.position[2]], velocity: [0, 0, 0],
});

describe("sessions", () => {
  test("two new players arrive in the start zone and see each other move", async () => {
    h = await start();
    const ada = await h.newPlayer("Ada");
    const bo = await h.newPlayer("Bo");
    expect(ada.session!.shard).toEqual({ kind: "ZONE", id: "FARADAY_STATION" });
    expect(ada.self!.motion.position).toEqual(PLAIN_SPAWNS.NEW);
    expect(h.shard<PlainShard>("ZONE:FARADAY_STATION").arrivals.map((a) => a.kind)).toEqual(["NEW", "NEW"]);
    // Bo arrived after Ada: Bo's snapshot admits Ada; Ada learns of Bo as he arrives.
    expect(bo.sees("Ada")?.id).toBe(ada.id);
    expect(ada.sees("Bo")?.id).toBe(bo.id);
    expect(ada.take("party_sync").partyId).toBeNull();

    h.advance(200);
    ada.sendMotion(walk(ada.self!.motion, 1));
    expect(ada.has("command_result")).toBe(false);
    expect(ada.take("motion_ack").corrected).toBe(false);
    h.advance(100);
    expect(bo.sees("Ada")!.motion.position).toEqual([1, 0, 0]);
  });

  test("movement is validated against the frame's collision and speed", async () => {
    h = await start();
    const ada = await h.newPlayer("Ada");
    h.advance(1000);
    ada.sendMotion(walk(ada.self!.motion, 30));
    expect(ada.take("motion_ack")).toMatchObject({ corrected: true, reason: "SPEED" });
    ada.dev("zone.teleport", { position: [9.5, 0, 0] });
    h.advance(1000);
    ada.sendMotion(walk(ada.self!.motion, 1));
    expect(ada.take("motion_ack")).toMatchObject({ corrected: true, reason: "COLLISION" });
    ada.sendMotion(walk(ada.self!.motion, 0.1), "stale");
    expect(ada.take("motion_ack").reason).toBe("STALE_CONTEXT");
  });

  test("local chat reaches players within the ground's local range in the frame, global everyone", async () => {
    h = await start();
    const ada = await h.newPlayer("Ada");
    const bo = await h.newPlayer("Bo");
    const cy = await h.newPlayer("Cy");
    bo.dev("zone.teleport", { position: [LOCAL_RANGE.ground, 0, 0] });
    cy.dev("zone.teleport", { position: [-LOCAL_RANGE.ground - 1, 0, 0] });
    expect(ada.command("chat_send", { channel: "LOCAL", message: "  hello\u0007 " }).status).toBe("APPLIED");
    expect(bo.take("chat_broadcast")).toEqual({ channel: "LOCAL", message: "hello", fromId: ada.id, fromName: "Ada" });
    expect(cy.has("chat_broadcast")).toBe(false);
    h.advance(1000);
    expect(ada.command("chat_send", { channel: "GLOBAL", message: "all" }).status).toBe("APPLIED");
    expect(cy.take("chat_broadcast").channel).toBe("GLOBAL");
  });

  test("malformed messages are refused before anything acts on them", async () => {
    h = await start();
    const ada = await h.newPlayer("Ada");
    expect(ada.command("chat_send", { channel: "LOCAL", message: "hi", extra: 1 }).reason).toBe("INVALID_INPUT");
    expect(ada.command("travel", { to: { kind: "ZONE", id: "nope!" } }).reason).toBe("INVALID_INPUT");
    expect(ada.command("no_such_op", {}).reason).toBe("INVALID_INPUT");
  });

  test("updates carry what each viewer is shown; motion moves in the pass unless placed", async () => {
    h = await start();
    const ada = await h.newPlayer("Ada");
    const bo = await h.newPlayer("Bo");
    const zone = h.shard<PlainShard>("ZONE:FARADAY_STATION");
    const drone = zone.npc("DRONE", [3, 0, 0], ada.id);
    expect(ada.take("entity_enter", (e) => e.entity.id === "DRONE").entity).toMatchObject({ mine: true });
    expect(bo.take("entity_enter", (e) => e.entity.id === "DRONE").entity).toMatchObject({ mine: false });

    drone.owner = bo.id;
    drone.motion = { ...drone.motion, position: [4, 0, 0] };
    zone.changed(drone);
    // Each sees its own `mine` flip; nobody's copy is snapped by a placement.
    expect(ada.take("entity_update")).toEqual({ id: "DRONE", owner: bo.id, mine: false } as never);
    expect(bo.take("entity_update")).toEqual({ id: "DRONE", owner: bo.id, mine: true } as never);
    h.advance(100);
    expect(ada.take("entity_motion").m.length).toBeGreaterThan(0);
    expect(ada.sees("DRONE")!.motion.position).toEqual([4, 0, 0]);

    drone.motion = { ...drone.motion, position: [6, 0, 0] };
    zone.changed(drone, true);
    expect(bo.take("entity_update").motion!.position).toEqual([6, 0, 0]);
  });

  test("an entity that goes far out of range lingers, moving, then leaves; coming back it enters again", async () => {
    h = await start();
    const ada = await h.newPlayer("Ada");
    const zone = h.shard<PlainShard>("ZONE:FARADAY_STATION");
    const drone = zone.npc("DRONE", [3, 0, 0], ada.id);
    ada.take("entity_enter", (e) => e.entity.id === "DRONE");
    // Far past the frame's 100 m range, many grid cells away: still held through the linger, and still moved.
    drone.motion = { ...drone.motion, position: [500, 0, 0] };
    h.advance(100);
    expect(ada.sees("DRONE")!.motion.position).toEqual([500, 0, 0]);
    h.advance(800);
    expect(ada.has("entity_leave")).toBe(false);
    h.advance(300);
    expect(ada.take("entity_leave")).toEqual({ id: "DRONE", reason: "OUT_OF_RANGE" });
    // Back within range in the neighbouring cell: entered whole where it now is.
    drone.motion = { ...drone.motion, position: [-60, 0, 0] };
    h.advance(100);
    expect(ada.take("entity_enter", (e) => e.entity.id === "DRONE").entity.motion.position).toEqual([-60, 0, 0]);
  });
});

describe("reconnects and duplicate logins", () => {
  test("a reconnect resumes the saved position", async () => {
    h = await start();
    const { identity } = await h.register("Ada");
    let ada = h.connect(identity);
    ada.take("session_ready");
    h.advance(200);
    ada.sendMotion(walk(ada.self!.motion, 1.5));
    ada.close();
    expect(h.gateway.who().filter(c => c.online)).toEqual([]);
    h.advance(LINGER_MS);
    expect(h.gateway.who()).toEqual([]);
    ada = h.connect(identity);
    const session = ada.take("session_ready");
    expect(session.player.motion.position).toEqual([1.5, 0, 0]);
    expect(h.shard<PlainShard>("ZONE:FARADAY_STATION").arrivals.map((a) => a.kind)).toEqual(["NEW", "LOGIN"]);
  });

  test("a second login replaces the first connection; the character stays put and is never doubled", async () => {
    h = await start();
    const bo = await h.newPlayer("Bo", { username: "bobo" });
    const first = await h.newPlayer("Ada", { username: "ada1" });
    first.dev("zone.teleport", { position: [3, 0, 3] });
    const { identity } = await h.login("ada1");
    const second = h.connect(identity);
    expect(first.closed?.reason).toBe("REPLACED");
    const session = second.take("session_ready");
    expect(session.player.id).toBe(first.id);
    expect(session.player.motion.position).toEqual([3, 0, 3]);
    expect(second.take("party_sync").members).toEqual([]);
    // No leave and no second join: Bo keeps seeing one Ada, and the shard holds one.
    expect(bo.has("entity_leave")).toBe(false);
    expect(h.shard<PlainShard>("ZONE:FARADAY_STATION").players.size).toBe(2);
    expect(h.gateway.who().filter((c) => c.name === "Ada")).toHaveLength(1);
    // The replaced connection is dead: what it sends is ignored.
    first.send("chat_send", { channel: "LOCAL", message: "ghost" });
    expect(bo.has("chat_broadcast")).toBe(false);
  });

  test("logging out elsewhere, or the session running out, closes the connection within the sweep; a revocation rolled back closes nothing", async () => {
    h = await start();
    const ada = await h.register("Ada");
    const bo = await h.register("Bo");
    h.db.query("UPDATE sessions SET expires_at = ? WHERE secret_hash = ?").run(Date.now() + 60_000, bo.identity.digest);
    const adaClient = h.connect(ada.identity);
    const boClient = h.connect(h.accounts.authenticate(bo.secret)!);
    const cyLogin = await h.register("Cy");
    const cy = h.connect(cyLogin.identity);
    h.advance(100);
    // Between sweeps: revoked without the gateway being told, and expired by the clock alone.
    h.accounts.revoke(ada.secret);
    expect(() => h.db.transaction(() => {
      h.accounts.revoke(cyLogin.secret);
      throw new Error("rolled back");
    })()).toThrow("rolled back");
    setSystemTime(Date.now() + 120_000);
    try {
      h.advance(4900);
      expect(adaClient.closed).toBeNull();
      h.advance(100);
    } finally {
      setSystemTime();
    }
    expect(adaClient.closed?.reason).toBe("SESSION_EXPIRED");
    expect(boClient.closed?.reason).toBe("SESSION_EXPIRED");
    expect(cy.closed).toBeNull();
    expect(h.gateway.who().filter(c => c.online).map((c) => c.name)).toEqual(["Cy"]);
  });
});
