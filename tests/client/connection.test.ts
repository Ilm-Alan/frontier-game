import { afterEach, describe, expect, test, vi } from "bun:test";
import { Connection, type ConnectionStatus, type ServerEvent } from "../../src/client/net/connection";

const TEST_BUILD = "connection-test-build";

/** A socket the test drives: frames in, the close the server makes. */
class FakeSocket {
  static OPEN = 1;
  static made: FakeSocket[] = [];
  static onMade: () => void = () => {};
  readyState = 1;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    FakeSocket.made.push(this);
    FakeSocket.onMade();
  }
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = 3; }
  receive(m: [string, unknown][], sseq = 1) {
    this.onmessage?.({ data: JSON.stringify({ sseq, t: 0, epoch: "a", m }) });
  }
  /** The server's last words, then its close. */
  disconnect(reason: string) {
    this.receive([["disconnect", { reason }]]);
    this.readyState = 3;
    this.onclose?.();
  }
}

const saved = { WebSocket: globalThis.WebSocket, location: globalThis.location, fetch: globalThis.fetch, reportError: globalThis.reportError };
afterEach(() => {
  vi.useRealTimers();
  Object.assign(globalThis, saved);
});

function connected(options: { build: string; message?: (event: ServerEvent) => void } = { build: TEST_BUILD }) {
  vi.useFakeTimers();
  FakeSocket.made = [];
  FakeSocket.onMade = () => {};
  Object.assign(globalThis, {
    WebSocket: FakeSocket,
    location: { protocol: "http:", host: "localhost" },
    fetch: async () => Response.json({ name: "Ada" }),
  });
  const lost: boolean[] = [];
  const ended: { message: string; reloadRequired: boolean }[] = [], events: ServerEvent[] = [], statuses: ConnectionStatus[] = [];
  const rtts: (number | null)[] = [];
  const connection = new Connection({
    message: event => { events.push(event); options.message?.(event); }, status: (status, rtt) => { statuses.push(status); rtts.push(rtt); },
    lost: retrying => lost.push(retrying), ended: (message, reloadRequired) => ended.push({ message, reloadRequired }),
  }, options.build);
  connection.open();
  return { connection, lost, ended, events, statuses, rtts };
}

function deliver(socket: FakeSocket, sseq: number, t: number, m: [string, unknown][], epoch = "a") {
  socket.onmessage?.({ data: JSON.stringify({ sseq, t, epoch, m }) });
}

describe("the connection", () => {
  test("a thousand queued actions preserve sequence, payload and action times below sixty messages in any second", () => {
    let now = 0;
    const time = vi.spyOn(performance, "now").mockImplementation(() => now);
    const { connection } = connected();
    const socket = FakeSocket.made[0]!, delivered: { at: number; seq: number; t: number; d: { index: number } }[] = [];
    const send = vi.spyOn(socket, "send").mockImplementation(data => {
      delivered.push({ at: now, ...JSON.parse(data) });
    });
    try {
      for (let index = 0; index < 1000; index++) {
        const d = { index };
        expect(connection.send("action", d)).toBe(index + 1);
        d.index = -1;
      }
      expect(delivered).toHaveLength(4);
      // The server keeps talking, as a live one does: a socket that hears nothing for seconds is taken as dead.
      for (now = 1; now <= 25_000; now++) {
        if (now % 1000 === 0) deliver(socket, now / 1000, 0, []);
        vi.advanceTimersByTime(1);
      }
      expect(delivered).toHaveLength(1000);
      for (const [index, message] of delivered.entries()) {
        expect(message.seq).toBe(index + 1);
        expect(message.d.index).toBe(index);
        expect(message.t).toBe(0);
        expect(delivered.filter(other => other.at >= message.at && other.at < message.at + 1000).length).toBeLessThanOrEqual(44);
      }
    } finally { connection.close(); send.mockRestore(); time.mockRestore(); }
  });

  test("a paused timer cannot flush a catch-up burst and closing never replays old-session commands", () => {
    let now = 0;
    const time = vi.spyOn(performance, "now").mockImplementation(() => now);
    const { connection } = connected();
    const socket = FakeSocket.made[0]!;
    try {
      for (let i = 0; i < 100; i++) connection.send("action", {});
      now = 10_000;
      vi.advanceTimersByTime(25);
      expect(socket.sent).toHaveLength(8);
      connection.close();
      connection.open();
      vi.advanceTimersByTime(1000);
      expect(FakeSocket.made[1]!.sent).toHaveLength(0);
    } finally { connection.close(); time.mockRestore(); }
  });

  test.each(["{", '{"sseq":2,"t":0,"m":[["notice",{}],null]}'])(
    "invalid frames terminate the connection before any operation is delivered: %s", input => {
      const { connection, events, ended, lost, statuses } = connected();
      try {
        const socket = FakeSocket.made[0]!;
        socket.onopen?.();
        socket.receive([["session_ready", { build: TEST_BUILD }]]);
        events.length = 0;
        socket.onmessage?.({ data: input });
        expect(socket.readyState).toBe(3);
        expect(events).toEqual([]);
        expect(ended.map(event => event.reloadRequired)).toEqual([false]);
        expect(statuses.at(-1)).toBe("DISCONNECTED");
        socket.receive([["command_result", { ack: 1, status: "APPLIED" }]], 3);
        vi.advanceTimersByTime(60_000);
        expect(events).toEqual([]);
        expect(lost).toEqual([]);
        expect(FakeSocket.made).toHaveLength(1);
      } finally {
        connection.close();
      }
    },
  );

  test("a combat row reaches the game naming the entities its refs were told as, until a placement; a ref never told ends the session", () => {
    const { connection, events, ended } = connected();
    try {
      const socket = FakeSocket.made[0]!;
      socket.onopen?.();
      socket.receive([["session_ready", { build: TEST_BUILD }]]);
      events.length = 0;
      socket.receive([["entity_ref", { ref: 4, id: "enemy-9" }], ["entity_ref", { ref: 5, id: "ada" }], ["combat_launch", [7, 5, 4, "FIRE", 120]]], 2);
      expect(events.map(({ op, d }) => ({ op, d }))).toEqual([
        { op: "combat_launch", d: { actionId: 7, sourceId: "ada", targetId: "enemy-9", abilityId: "FIRE", flightMs: 120 } },
      ]);
      socket.receive([["player_placed", {}], ["combat_launch", [8, 5, 4, "FIRE", 120]]], 5);
      expect(events.map(({ op }) => op)).toEqual(["combat_launch", "player_placed"]);
      expect(socket.readyState).toBe(3);
      expect(ended.map(event => event.reloadRequired)).toEqual([false]);
    } finally {
      connection.close();
    }
  });

  test("pong correction and a reopened socket preserve presentation time without retiming delivered authority", () => {
    const { connection, events } = connected();
    let clientNow = 0;
    const time = vi.spyOn(performance, "now").mockImplementation(() => clientNow);
    try {
      const socket = FakeSocket.made[0]!;
      socket.onopen?.();
      clientNow = 80;
      deliver(socket, 1, 1110, [["session_ready", { build: TEST_BUILD }],
        ["pong", { clientTime: 0, serverTime: 1070 }]]);
      clientNow = 2010;
      connection.send("state_request", {});
      clientNow = 2040;
      const before = connection.clock.now();
      clientNow = 2050;
      deliver(socket, 3, 3030, [["pong", { clientTime: 2010, serverTime: 3030 }],
        ["entity_motion", { at: 3000, m: [] }]]);
      expect(connection.clock.now() - before).toBe(10);
      expect(events.at(-1)).toEqual({ op: "entity_motion", t: 3030, d: { at: 3000, m: [] } });
      const repeated = connection.clock.now();
      expect(connection.clock.now()).toBe(repeated);
      clientNow = 2060;
      expect(connection.clock.now()).toBeGreaterThan(repeated);
      const reconnect = connection.clock.now();
      connection.close();
      connection.open();
      deliver(FakeSocket.made[1]!, 1, 3010, [["session_ready", { build: TEST_BUILD }]]);
      expect(connection.clock.now()).toBe(reconnect);
      expect(events.at(-1)?.t).toBe(3010);
      clientNow = 2070;
      expect(connection.clock.now() - reconnect).toBeGreaterThan(8);
    } finally {
      connection.close();
      time.mockRestore();
    }
  });

  test.each([100, 7_200_000])("a restarted gateway rebases time to %i before delivering its session", serverTime => {
    const { connection, events } = connected();
    let clientNow = 1000;
    const time = vi.spyOn(performance, "now").mockImplementation(() => clientNow);
    try {
      deliver(FakeSocket.made[0]!, 1, 3_600_000, [["session_ready", { build: TEST_BUILD }],
        ["pong", { clientTime: 980, serverTime: 3_600_000 }]], "old");
      connection.close();
      clientNow = 2000;
      connection.open();
      deliver(FakeSocket.made[1]!, 1, serverTime, [["session_ready", { build: TEST_BUILD }],
        ["entity_update", { id: "player", channel: {
          actionId: "work", kind: "INTERACT", objectId: "HULL_REGISTRY", startAt: serverTime, endAt: serverTime + 3000,
        } }]], "new");
      expect(connection.clock.now()).toBe(serverTime);
      const update = events.at(-1)!;
      if (update.op !== "entity_update") throw new Error("Missing interaction update");
      expect(update.d.channel!.endAt - connection.clock.now()).toBe(3000);
      clientNow += 1000;
      expect(update.d.channel!.endAt - connection.clock.now()).toBe(2000);
      expect(connection.clock.rtt).toBeNull();
    } finally {
      connection.close();
      time.mockRestore();
    }
  });

  test.each([500, 10_000_000])("a fresh low-RTT discrepancy to %i loses prediction before rebasing a fresh same-epoch session", async serverTime => {
    const { connection, events, lost } = connected();
    let clientNow = 1000.123456;
    const time = vi.spyOn(performance, "now").mockImplementation(() => clientNow);
    try {
      const old = FakeSocket.made[0]!;
      deliver(old, 1, 100_000, [["session_ready", { build: TEST_BUILD }]]);
      // The existing wake snapshot request sends a timing probe immediately, not after the five-second interval.
      connection.send("state_request", {});
      const probeTime = JSON.parse(old.sent[0]!).d.clientTime;
      clientNow = 1020;
      const before = connection.clock.now();
      deliver(old, 2, serverTime, [["pong", { clientTime: probeTime, serverTime }],
        ["character_update", { credits: 99 }]]);
      expect(lost).toEqual([true]);
      expect(old.readyState).toBe(3);
      expect(connection.clock.now()).toBe(before);
      expect(events.map(event => event.op)).toEqual(["session_ready"]);
      const again = new Promise<void>(resolve => { FakeSocket.onMade = resolve; });
      vi.advanceTimersByTime(500);
      await again;
      const fresh = FakeSocket.made[1]!;
      clientNow = 1520;
      fresh.onopen?.();
      // Neither old-socket authority nor a new socket's pre-snapshot pong can retime old prediction.
      deliver(old, 4, -1_000_000, [["pong", { clientTime: 1520, serverTime: -1_000_000 }]]);
      deliver(fresh, 1, serverTime + 500, [["pong", { clientTime: 1520, serverTime: serverTime + 500 }]]);
      expect(connection.clock.now()).toBe(before + 500);
      const snapshotTime = serverTime + 510;
      deliver(fresh, 2, snapshotTime, [["session_ready", { build: TEST_BUILD }],
        ["entity_update", { id: "player", channel: {
          actionId: "work", kind: "INTERACT", objectId: "HULL_REGISTRY",
          startAt: snapshotTime, endAt: snapshotTime + 3000,
        } }]]);
      expect(connection.clock.now()).toBe(snapshotTime);
      const update = events.at(-1)!;
      if (update.op !== "entity_update") throw new Error("Missing fresh deadline");
      expect(update.d.channel!.endAt - connection.clock.now()).toBe(3000);
      clientNow = 2520;
      expect(update.d.channel!.endAt - connection.clock.now()).toBe(2000);
      connection.send("state_request", {});
      clientNow = 2540;
      deliver(old, 5, -1_000_000, [["pong", { clientTime: 2520, serverTime: -1_000_000 }],
        ["session_ready", { build: TEST_BUILD }]]);
      expect(connection.clock.now()).toBe(snapshotTime + 1020);
      deliver(fresh, 4, snapshotTime + 1010, [["pong", { clientTime: 2520, serverTime: snapshotTime + 1010 }]]);
      expect(lost).toEqual([true]);
      expect(FakeSocket.made).toHaveLength(2);
      expect(connection.clock.now()).toBe(snapshotTime + 1020);
    } finally {
      connection.close();
      time.mockRestore();
    }
  });

  test.each(["REPLACED", "SESSION_EXPIRED", "SHARD_UNAVAILABLE", "PROTOCOL_ERROR"])(
    "a new-epoch %s before ready ends immediately without adopting its clock", reason => {
      const { connection, lost, ended, events } = connected();
      const time = vi.spyOn(performance, "now").mockReturnValue(1000);
      try {
        deliver(FakeSocket.made[0]!, 1, 100_000, [["session_ready", { build: TEST_BUILD }]], "old");
        connection.close();
        connection.open();
        const refused = FakeSocket.made[1]!;
        deliver(refused, 1, 100, [["disconnect", { reason }],
          ["session_ready", { build: TEST_BUILD }]], "new");
        refused.onclose?.();
        vi.advanceTimersByTime(20_000);
        expect(ended).toHaveLength(1);
        expect(lost).toEqual([]);
        expect(events.map(event => event.op)).toEqual(["session_ready"]);
        expect(FakeSocket.made).toHaveLength(2);
        expect(connection.clock.now()).toBe(100_000);
        connection.open();
        deliver(FakeSocket.made[2]!, 1, 200, [["session_ready", { build: TEST_BUILD }]], "new");
        expect(connection.clock.now()).toBe(200);
      } finally {
        connection.close();
        time.mockRestore();
      }
    },
  );

  test("a new-epoch shutdown before ready retries and retains the pending epoch rebase", async () => {
    const { connection, lost, events } = connected();
    const time = vi.spyOn(performance, "now").mockReturnValue(1000);
    try {
      deliver(FakeSocket.made[0]!, 1, 100_000, [["session_ready", { build: TEST_BUILD }]], "old");
      connection.close();
      connection.open();
      const socket = FakeSocket.made[1]!;
      deliver(socket, 1, 100, [["disconnect", { reason: "SHUTDOWN" }]], "new");
      expect(events.at(-1)?.op).toBe("disconnect");
      socket.onclose?.();
      expect(lost).toEqual([true]);
      const again = new Promise<void>(resolve => { FakeSocket.onMade = resolve; });
      vi.advanceTimersByTime(500);
      await again;
      deliver(FakeSocket.made[2]!, 1, 200, [["session_ready", { build: TEST_BUILD }]], "new");
      expect(connection.clock.now()).toBe(200);
    } finally {
      connection.close();
      time.mockRestore();
    }
  });

  test("a socket that hears nothing for four seconds after its ping is dropped and replaced; one read after a stall is not", async () => {
    let now = 0;
    const time = vi.spyOn(performance, "now").mockImplementation(() => now);
    const { connection, lost } = connected();
    const step = (ms: number) => { for (let i = 0; i < ms; i++) { now++; vi.advanceTimersByTime(1); } };
    try {
      const socket = FakeSocket.made[0]!;
      socket.onopen?.();
      // The opening ping goes out, then the page stalls ten seconds behind a long frame; the answer queued behind the
      // stall is read on the next turn, after the first check.
      now += 10_000;
      vi.advanceTimersByTime(500);
      deliver(socket, 1, 0, []);
      step(2000);
      expect(lost).toEqual([]);
      // Then the network goes quiet: the next ping is never answered. The usual reconnection follows on its backoff.
      const again = new Promise<void>(resolve => { FakeSocket.onMade = resolve; });
      step(4600);
      expect(lost).toEqual([true]);
      expect(socket.readyState).toBe(3);
      step(1000);
      await again;
      expect(FakeSocket.made).toHaveLength(2);
    } finally {
      connection.close();
      time.mockRestore();
    }
  });

  test("closing entry drops late socket frames and an expired session probe", async () => {
    const { connection, lost, ended, events } = connected();
    const pending = Promise.withResolvers<Response>();
    const read = Promise.withResolvers<void>();
    Object.assign(globalThis, { fetch: () => pending.promise });
    const socket = FakeSocket.made[0]!;
    socket.disconnect("SHUTDOWN");
    vi.advanceTimersByTime(600);
    connection.close();
    socket.receive([["session_ready", { build: TEST_BUILD }]]);
    pending.resolve({
      ok: true,
      async json() { read.resolve(); return { name: null }; },
    } as Response);
    await read.promise;
    await Promise.resolve();
    expect(lost).toEqual([true]);
    expect(ended).toEqual([]);
    expect(events.map(event => event.op)).toEqual(["disconnect"]);
    expect(FakeSocket.made).toHaveLength(1);
  });

  test.each([null, "OldAccount"])("a late probe for %s cannot end or reconnect a newer login", async name => {
    const { connection, lost, events } = connected();
    const pending = Promise.withResolvers<Response>();
    const read = Promise.withResolvers<void>();
    Object.assign(globalThis, { fetch: () => pending.promise });
    FakeSocket.made[0]!.disconnect("SHUTDOWN");
    vi.advanceTimersByTime(600);
    connection.close();
    connection.open();
    const current = FakeSocket.made[1]!;
    pending.resolve({
      ok: true,
      async json() { read.resolve(); return { name }; },
    } as Response);
    await read.promise;
    await Promise.resolve();
    current.receive([["session_ready", { build: TEST_BUILD }]]);
    expect(lost).toEqual([true]);
    expect(FakeSocket.made).toHaveLength(2);
    expect(events.at(-1)?.op).toBe("session_ready");
    expect(current.readyState).toBe(1);
    connection.close();
  });

  test.each(["REPLACED", "SESSION_EXPIRED", "SHARD_UNAVAILABLE", "PROTOCOL_ERROR"])(
    "%s ends the session immediately, without retrying or dispatching later state", reason => {
      const { connection, lost, ended, events, statuses } = connected();
      const socket = FakeSocket.made[0]!;
      socket.receive([["disconnect", { reason }], ["character_update", { credits: 99 }]]);
      socket.onclose?.();
      vi.advanceTimersByTime(20_000);
      expect(ended.map(end => end.reloadRequired)).toEqual([false]);
      expect(events).toEqual([]);
      expect(lost).toEqual([]);
      expect(statuses.at(-1)).toBe("DISCONNECTED");
      expect(socket.readyState).toBe(3);
      expect(connection.send("state_request", {})).toBe(0);
      expect(FakeSocket.made).toHaveLength(1);
      connection.close();
    },
  );

  test.each([
    { expected: TEST_BUILD, build: "different-build" },
    { expected: TEST_BUILD, build: "" },
    { expected: TEST_BUILD, build: undefined },
    { expected: "", build: "" },
  ])(
    "build $build with expected $expected cannot apply state before or after its snapshot, and never retries", ({ expected, build }) => {
      const { connection, lost, ended, events, statuses } = connected({ build: expected });
      const socket = FakeSocket.made[0]!;
      socket.receive([
        ["shard_changed", { from: null, to: { kind: "ZONE", id: "ELLIS_YARD" }, arrival: { kind: "LOGIN" } }],
        ["character_update", { credits: 98 }],
        ["session_ready", { build }],
        ["character_update", { credits: 99 }],
      ]);
      socket.receive([["session_ready", { build: TEST_BUILD }], ["character_update", { credits: 100 }]], 5);
      socket.onclose?.();
      vi.advanceTimersByTime(20_000);
      expect(ended.map(end => end.reloadRequired)).toEqual([true]);
      expect(events).toEqual([]);
      expect(statuses).toEqual(["CONNECTING", "DISCONNECTED"]);
      expect(lost).toEqual([]);
      expect(socket.readyState).toBe(3);
      expect(connection.send("state_request", {})).toBe(0);
      expect(FakeSocket.made).toHaveLength(1);
      connection.close();
    },
  );

  test("a matching snapshot releases the held arrival before delivering state, and the link reads connected only with its round trip", () => {
    const { connection, ended, events, statuses, rtts } = connected();
    const socket = FakeSocket.made[0]!;
    const arrival = { from: null, to: { kind: "ZONE", id: "ELLIS_YARD" }, arrival: { kind: "LOGIN" } } as const;
    socket.receive([["shard_changed", arrival]]);
    expect(events).toEqual([]);
    socket.receive([
      ["session_ready", { build: TEST_BUILD }],
      ["character_update", { credits: 99 }],
    ], 2);
    expect(ended).toEqual([]);
    expect(events.map(event => event.op)).toEqual(["shard_changed", "session_ready", "character_update"]);
    expect(events[0]!.d).toEqual(arrival);
    // The snapshot measures the round trip at once instead of waiting for the next scheduled ping.
    expect(statuses).toEqual(["CONNECTING"]);
    const ping = JSON.parse(socket.sent.at(-1)!);
    expect(ping.op).toBe("ping");
    socket.receive([["pong", { clientTime: ping.d.clientTime, serverTime: 0 }]], 4);
    expect(statuses).toEqual(["CONNECTING", "CONNECTED"]);
    expect(rtts.at(-1)).toBeNumber();
    connection.close();
  });

  test("a handler that throws on one message is reported, and the rest of its frame still arrives", () => {
    const reports: unknown[] = [];
    Object.assign(globalThis, { reportError: (error: unknown) => reports.push(error) });
    const { connection, events } = connected({ build: TEST_BUILD, message: event => {
      if (event.op === "action_end") throw new Error("drawing the cast's end failed");
    } });
    // A cast's end and the wreck's update come in one frame: the wreck must not be lost with the end.
    FakeSocket.made[0]!.receive([
      ["session_ready", { build: TEST_BUILD }],
      ["action_end", { sourceId: "machine", actionId: "a-1", outcome: "COMPLETE" }],
      ["entity_update", { id: "machine", kind: "CORPSE", defeated: true }],
    ]);
    expect(events.map(event => event.op)).toEqual(["session_ready", "action_end", "entity_update"]);
    expect(reports).toHaveLength(1);
    expect((reports[0] as Error).message).toBe("drawing the cast's end failed");
    connection.close();
  });
});
