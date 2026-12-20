import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPersistenceOwner, type PersistenceOwner } from "../../src/server/persistence/owner";
import { connectPersistence } from "../../src/server/persistence/replica";
import type { PersistenceReplica } from "../../src/server/persistence/types";
import { ProcessHost } from "../../src/server/shard/process-host";
import { openStore } from "../../src/server/save/native";
import type { FromShard } from "../../src/server/shard/api";
import { SHARD_CLOCK_SAMPLES } from "../../src/server/shard/clock";

let directory = "", host: ProcessHost | undefined, targetHost: ProcessHost | undefined;
let owner: PersistenceOwner | undefined, gatewayStore: PersistenceReplica | undefined;
afterEach(async () => {
  await host?.stop(); host = undefined;
  await targetHost?.stop(); targetHost = undefined;
  gatewayStore?.close(); gatewayStore = undefined;
  await owner?.stop(); owner = undefined;
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = "";
});

async function startPersistence(schemas: readonly string[] = []) {
  const database = join(directory, "game.sqlite");
  const db = openStore(database, schemas); db.close();
  owner = await startPersistenceOwner(database);
  gatewayStore = await connectPersistence(owner.socketPath, "gateway");
  return { persistencePath: owner.socketPath };
}

test("delayed and replacement authorities join the injected gateway clock before constructing deadlines", async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-process-clock-"));
  const persistence = await startPersistence();
  const modulePath = join(directory, "fixture.ts");
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  // The module's import holds this request open until the test answers it.
  const gate = Bun.serve({ port: 0, async fetch() { entered.resolve(); await release.promise; return new Response(); } });
  writeFileSync(modulePath, `
    await fetch(${JSON.stringify(gate.url.href)});
    export const shard = { schema: [], create(env) {
      const createdAt = env.now();
      return { join(id) { env.send(id, "clock", { createdAt }); }, leave() {}, command() {}, tick() {}, feed() {}, shutdown() {} };
    } };
  `);
  // Neither wall time nor a child's process-relative performance origin can reconstruct this clock. It moves only
  // in steps far longer than the test runs, so a reading names the step its authority synchronized in.
  const STEP = 1_000_000;
  let gatewayNow = 9_000_000_000, samples = 0;
  const now = () => { samples++; return gatewayNow; };
  const creations: number[] = [], readySamples: number[] = [];
  let delivered = Promise.withResolvers<void>();
  const receive = (_host: unknown, messages: FromShard[]) => {
    for (const message of messages) {
      if (message.t === "ready") readySamples.push(samples);
      if (message.t === "send" && message.op === "clock") { creations.push(JSON.parse(message.d).createdAt); delivered.resolve(); }
    }
  };
  const config = { ...persistence, modulePath, dev: false };
  try {
    host = new ProcessHost({ kind: "ZONE", id: "CLOCK" }, config, receive,
      () => delivered.reject(new Error("Clock authority exited")), { gatewayStore: gatewayStore!, now });
    await entered.promise;
    expect(samples).toBe(0);
    expect(readySamples).toEqual([]);
    // The gateway's time moves on while the import is held: the authority must join it where it is now.
    gatewayNow += STEP;
    release.resolve();
    for (let generation = 0; generation < 2; generation++) {
      const active = generation ? targetHost! : host;
      await active.ready;
      expect(samples).toBe((generation + 1) * SHARD_CLOCK_SAMPLES);
      delivered = Promise.withResolvers<void>();
      active.post({ t: "join", id: "captain", arrival: { kind: "LOGIN" } });
      await delivered.promise;
      expect(creations[generation]).toBeGreaterThanOrEqual(gatewayNow);
      expect(creations[generation]).toBeLessThan(gatewayNow + STEP);
      if (!generation) {
        await host.stop();
        gatewayNow += STEP;
        targetHost = new ProcessHost({ kind: "ZONE", id: "CLOCK" }, config, receive,
          () => delivered.reject(new Error("Replacement clock authority exited")), { gatewayStore: gatewayStore!, now });
      }
    }
    expect(readySamples).toEqual([SHARD_CLOCK_SAMPLES, SHARD_CLOCK_SAMPLES * 2]);
    expect(samples).toBe(SHARD_CLOCK_SAMPLES * 2);
  } finally { await gate.stop(true); }
});

test("process stream activates before a chunked snapshot and drains all of it in order", async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-process-stream-"));
  const modulePath = join(directory, "fixture.ts");
  const persistence = await startPersistence();
  writeFileSync(modulePath, `
    export const shard = { schema: [], create(env) {
      return { join(id) {
        const payload = "x".repeat(65536);
        for (let index = 0; index < 64; index++) env.send(id, "bulk", { index, payload });
      }, leave() {}, command() {}, tick() {}, feed() {}, shutdown() {} };
    } };
  `);
  const received: FromShard[] = [];
  const complete = Promise.withResolvers<void>();
  host = new ProcessHost({ kind: "ZONE", id: "STREAM" }, { ...persistence, modulePath, dev: false }, (_host, messages) => {
    received.push(...messages);
    if (messages.some(message => message.t === "send" && message.op === "bulk" && JSON.parse(message.d).index === 63)) complete.resolve();
  }, () => {}, { gatewayStore: gatewayStore!, now: () => performance.now() });
  await host.ready;
  host.post({ t: "join", id: "captain", arrival: { kind: "LOGIN" } });
  await complete.promise;
  const deliveries = received.filter(message => message.t === "send");
  expect(deliveries).toHaveLength(64);
  expect(received.findIndex(message => message.t === "joined")).toBeLessThan(received.findIndex(message => message.t === "send"));
  for (let index = 0; index < deliveries.length; index++) {
    const value = JSON.parse(deliveries[index]!.d) as { index: number; payload: string };
    expect(value.index).toBe(index);
    expect(value.payload.length).toBe(65536);
  }
});

test("concurrent peers keep their first commands across a pending durable write and ordered joins", async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-process-admission-"));
  const persistence = await startPersistence(["CREATE TABLE IF NOT EXISTS driver_state (id TEXT PRIMARY KEY, value INTEGER NOT NULL)"]);
  const modulePath = join(directory, "fixture.ts");
  writeFileSync(modulePath, `
    export const shard = { schema: [], create(env) {
      const values = new Map();
      return {
        join(id) { values.set(id, env.db.query("SELECT value FROM driver_state WHERE id = ?").get(id).value); },
        command(id, op, d, seq) { env.send(id, "command_result", { ack: seq, status: "APPLIED", value: values.get(id) }); },
        leave() {}, tick() {}, feed() {}, shutdown() {}
      };
    } };
  `);
  const results = new Map<string, { ack: number; status: string; value?: number }>();
  const complete = Promise.withResolvers<void>();
  host = new ProcessHost({ kind: "ZONE", id: "ADMISSION" }, { ...persistence, modulePath, dev: false },
    (_host, messages) => {
      for (const message of messages) if (message.t === "send" && message.op === "command_result")
        results.set(message.id, JSON.parse(message.d));
      if (results.size === 3) complete.resolve();
    }, () => complete.reject(new Error("Authority exited before admitted commands drained")), { gatewayStore: gatewayStore!, now: () => performance.now() });
  await host.ready;
  gatewayStore!.db.transaction(() => {
    for (let i = 0; i < 3; i++)
      gatewayStore!.db.query("INSERT INTO driver_state VALUES (?, ?)").run(`captain-${i}`, 41);
  })();
  for (let i = 0; i < 3; i++) {
    const id = `captain-${i}`;
    host.post({ t: "join", id, arrival: { kind: "LOGIN" } });
    host.post({ t: "command", id, op: "read", d: {}, seq: 1, meta: { sentAt: 0, latency: 0 } });
  }
  await complete.promise;
  expect(results).toEqual(new Map(Array.from({ length: 3 }, (_, i) =>
    [`captain-${i}`, { ack: 1, status: "APPLIED", value: 41 }])));
});

test("process fences make source saves visible before gateway assignment and target reads", async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-process-fences-"));
  const persistence = await startPersistence(["CREATE TABLE IF NOT EXISTS driver_state (id TEXT PRIMARY KEY, value INTEGER NOT NULL, holder TEXT NOT NULL)"]);
  const modulePath = join(directory, "fixture.ts");
  writeFileSync(modulePath, `
    export const shard = { schema: [], create(env) {
      const read = id => env.db.query("SELECT value, holder FROM driver_state WHERE id = ?").get(id);
      return {
        join(id) { env.send(id, "observed", read(id)); },
        leave(id) { env.db.query("UPDATE driver_state SET value = value + 100 WHERE id = ?").run(id); },
        command(id, op, d, seq) {
          env.db.query("UPDATE driver_state SET value = value + 10 WHERE id = ? AND holder = ?").run(id, env.address.id);
          env.send(id, "command_result", { ack: seq, status: "APPLIED" });
          env.transfer(id, { kind: "ZONE", id: "TARGET" }, { kind: "LOGIN" });
        },
        tick() {}, feed() {}, shutdown() {}
      };
    } };
  `);
  const joined = Promise.withResolvers<void>(), arrived = Promise.withResolvers<{ value: number; holder: string }>();
  const sourceReads: unknown[] = [], sourceSaves: unknown[] = [];
  const read = () => gatewayStore!.db.query<{ value: number; holder: string }, [string]>(
    "SELECT value, holder FROM driver_state WHERE id = ?").get("captain");
  const receive = (from: { address: { id: string } }, messages: FromShard[]) => {
    for (const message of messages) {
      if (from.address.id === "SOURCE") {
        if (message.t === "joined") joined.resolve();
        else if (message.t === "send" && message.op === "observed") sourceReads.push(JSON.parse(message.d));
        else if (message.t === "send" && message.op === "command_result") sourceSaves.push(read());
        else if (message.t === "transfer") host!.post({ t: "leave", id: message.id, reason: "TRANSFER" });
        else if (message.t === "left") {
          sourceSaves.push(read());
          gatewayStore!.db.query("UPDATE driver_state SET holder = 'TARGET' WHERE id = ?").run(message.id);
          targetHost!.post({ t: "join", id: message.id, arrival: { kind: "LOGIN" } });
        }
      } else if (message.t === "send" && message.op === "observed") arrived.resolve(JSON.parse(message.d));
    }
  };
  const config = { ...persistence, modulePath, dev: false };
  const unexpectedExit = () => {
    const error = new Error("Authority exited during handoff");
    joined.reject(error); arrived.reject(error);
  };
  host = new ProcessHost({ kind: "ZONE", id: "SOURCE" }, config, receive, unexpectedExit, { gatewayStore: gatewayStore!, now: () => performance.now() });
  targetHost = new ProcessHost({ kind: "ZONE", id: "TARGET" }, config, receive, unexpectedExit, { gatewayStore: gatewayStore!, now: () => performance.now() });
  await Promise.all([host.ready, targetHost.ready]);
  gatewayStore!.db.query("INSERT INTO driver_state VALUES (?, ?, ?)").run("captain", 1, "SOURCE");
  host.post({ t: "join", id: "captain", arrival: { kind: "LOGIN" } });
  await joined.promise;
  host.post({ t: "command", id: "captain", op: "handoff", d: {}, seq: 1, meta: { sentAt: 0, latency: 0 } });
  expect(await arrived.promise).toEqual({ value: 111, holder: "TARGET" });
  expect(sourceReads).toEqual([{ value: 1, holder: "SOURCE" }]);
  expect(sourceSaves).toEqual([{ value: 11, holder: "SOURCE" }, { value: 111, holder: "SOURCE" }]);
  expect(read()).toEqual({ value: 111, holder: "TARGET" });
  const observer = await connectPersistence(owner!.socketPath, `observer:${crypto.randomUUID()}`);
  try {
    expect(observer.db.query("SELECT value, holder FROM driver_state WHERE id = 'captain'").get())
      .toEqual({ value: 111, holder: "TARGET" });
  } finally { observer.close(); }
});

test("exited authority fallback fences its committed prefix before assigning characters and restarting", async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-process-exit-fence-"));
  const persistence = await startPersistence(["CREATE TABLE IF NOT EXISTS driver_state (id TEXT PRIMARY KEY, value INTEGER NOT NULL, holder TEXT NOT NULL)"]);
  gatewayStore!.db.query("INSERT INTO driver_state VALUES (?, ?, ?)").run("captain", 1, "SOURCE");
  await gatewayStore!.flush();
  const modulePath = join(directory, "fixture.ts");
  writeFileSync(modulePath, `
    export const shard = { schema: [], create(env) {
      return {
        join(id) { env.send(id, "observed", env.db.query("SELECT value, holder FROM driver_state WHERE id = ?").get(id)); },
        command(id, op, d, seq) {
          if (op === "crash") {
            // This optimistic write never reaches flush; takeover must retain only the durable prefix.
            env.db.query("UPDATE driver_state SET value = 999 WHERE id = ?").run(id);
            process.exit(23);
          }
          env.db.transaction(() => {
            env.db.query("UPDATE driver_state SET value = value + 40 WHERE id = ?").run(id);
            env.db.query("UPDATE driver_state SET value = value + 1 WHERE id = ?").run(id);
          })();
          env.send(id, "command_result", { ack: seq, status: "APPLIED" });
        },
        leave() {}, tick() {}, feed() {}, shutdown() {}
      };
    } };
  `);
  const saved = Promise.withResolvers<void>(), fallback = Promise.withResolvers<void>();
  const fenceStarted = Promise.withResolvers<string>(), releaseFence = Promise.withResolvers<void>();
  const arrived = Promise.withResolvers<{ value: number; holder: string }>();
  const observations: unknown[] = [], successful: number[] = [];
  const revoke = gatewayStore!.revokeAuthority.bind(gatewayStore);
  let pendingFence: Promise<number> | undefined;
  const fence = spyOn(gatewayStore!, "revokeAuthority").mockImplementation(authority => {
    pendingFence = releaseFence.promise.then(() => revoke(authority));
    fenceStarted.resolve(authority);
    return pendingFence;
  });
  const config = { ...persistence, modulePath, dev: false };
  // The crash below is reported as a lost transport.
  const errors = spyOn(console, "error").mockImplementation(() => {});
  void fallback.promise.catch(() => {});
  try {
    host = new ProcessHost({ kind: "ZONE", id: "SOURCE" }, config, (_host, messages) => {
      for (const message of messages) if (message.t === "send" && message.op === "command_result") {
        const result: { ack: number } = JSON.parse(message.d);
        successful.push(result.ack);
        saved.resolve();
      }
    }, () => {
      try {
        observations.push(gatewayStore!.db.query("SELECT value, holder FROM driver_state WHERE id = 'captain'").get());
        gatewayStore!.db.query("UPDATE driver_state SET holder = 'RESTARTED' WHERE id = ?").run("captain");
        fallback.resolve();
      } catch (error) { fallback.reject(error); }
    }, { gatewayStore: gatewayStore!, now: () => performance.now() });
    await host.ready;
    host.post({ t: "command", id: "captain", op: "save", d: {}, seq: 1, meta: { sentAt: 0, latency: 0 } });
    await saved.promise;
    host.post({ t: "command", id: "captain", op: "crash", d: {}, seq: 2, meta: { sentAt: 0, latency: 0 } });
    expect(await Promise.race([
      fenceStarted.promise,
      fallback.promise.then(() => { throw new Error("Fallback ran before revocation"); }),
    ])).toBe("ZONE:SOURCE");
    expect(observations).toEqual([]);
    // Exit has already disabled transport, even while the persistence fence is blocked.
    expect(() => host!.post({ t: "command", id: "captain", op: "save", d: {}, seq: 3, meta: { sentAt: 0, latency: 0 } })).not.toThrow();
    releaseFence.resolve();
    await fallback.promise;
    expect(observations).toEqual([{ value: 42, holder: "SOURCE" }]);
    expect(successful).toEqual([1]);
    targetHost = new ProcessHost({ kind: "ZONE", id: "SOURCE" }, config, (_host, messages) => {
      for (const message of messages) if (message.t === "send" && message.op === "observed") arrived.resolve(JSON.parse(message.d));
    }, () => arrived.reject(new Error("Replacement authority exited")), { gatewayStore: gatewayStore!, now: () => performance.now() });
    await targetHost.ready;
    targetHost.post({ t: "join", id: "captain", arrival: { kind: "LOGIN" } });
    expect(await arrived.promise).toEqual({ value: 42, holder: "RESTARTED" });
    expect(gatewayStore!.db.query("SELECT value, holder FROM driver_state WHERE id = 'captain'").get())
      .toEqual({ value: 42, holder: "RESTARTED" });
  } finally {
    releaseFence.resolve();
    await pendingFence?.catch(() => {});
    fence.mockRestore();
    errors.mockRestore();
  }
});

test("persistence owner failure stops the authority without successful output or stale fallback", async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-process-persistence-failure-"));
  const persistence = await startPersistence(["CREATE TABLE IF NOT EXISTS driver_state (id TEXT PRIMARY KEY)"]);
  const modulePath = join(directory, "fixture.ts");
  writeFileSync(modulePath, `
    export const shard = { schema: [], create(env) {
      return { join() {}, leave() {}, command(id, op, d, seq) {
        env.db.query("INSERT INTO driver_state VALUES (?)").run(id);
        env.send(id, "command_result", { ack: seq, status: "APPLIED" });
      }, tick() {}, feed() {}, shutdown() {} };
    } };
  `);
  const received: FromShard[] = [], fenceFailed = Promise.withResolvers<unknown>();
  let fallbacks = 0;
  const errors = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    if (args[0] === "ZONE:FAIL_CLOSED persistence fence:") fenceFailed.resolve(args[1]);
  });
  try {
    host = new ProcessHost({ kind: "ZONE", id: "FAIL_CLOSED" }, { ...persistence, modulePath, dev: false },
      (_host, messages) => received.push(...messages), () => { fallbacks++; }, { gatewayStore: gatewayStore!, now: () => performance.now() });
    await host.ready;
    await owner!.stop(); owner = undefined;
    host.post({ t: "command", id: "captain", op: "write", d: {}, seq: 1, meta: { sentAt: 0, latency: 0 } });
    expect(await fenceFailed.promise).toBeInstanceOf(Error);
    expect(fallbacks).toBe(0);
    expect(received.filter(message => message.t === "send" && message.op === "command_result")).toEqual([]);
  } finally { errors.mockRestore(); }
});

test("a simulation that cannot service shutdown is forcibly stopped within its deadline", async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-process-busy-"));
  const modulePath = join(directory, "fixture.ts");
  const persistence = await startPersistence();
  writeFileSync(modulePath, `
    export const shard = { schema: [], create() {
      return { join() {}, leave() {}, command() { for (;;) {} }, tick() {}, feed() {}, shutdown() {} };
    } };
  `);
  let fallbacks = 0;
  host = new ProcessHost({ kind: "ZONE", id: "BUSY" }, { ...persistence, modulePath, dev: false },
    () => {}, () => { fallbacks++; }, { gatewayStore: gatewayStore!, now: () => performance.now(), stopTimeoutMs: 200 });
  await host.ready;
  // The stream is ordered: the command that never returns reaches the simulation ahead of the shutdown request.
  host.post({ t: "command", id: "captain", op: "busy", d: {}, seq: 1, meta: { sentAt: 0, latency: 0 } });
  await host.stop();
  expect(fallbacks).toBe(0);
});
