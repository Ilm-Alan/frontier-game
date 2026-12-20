import { afterEach, beforeEach, expect, mock, spyOn, test, vi } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Accounts } from "../../src/server/gateway/accounts";
import { Gateway, shardRestartDelay } from "../../src/server/gateway/gateway";
import { startPersistenceOwner, type PersistenceOwner } from "../../src/server/persistence/owner";
import { connectPersistence } from "../../src/server/persistence/replica";
import type { PersistenceReplica } from "../../src/server/persistence/types";
import { InProcessHost, type ShardHost } from "../../src/server/shard/host";
import { ProcessHost } from "../../src/server/shard/process-host";
import { openStore } from "../../src/server/save/native";
import { DEFAULT_COLOURS } from "../../src/shared/suit";
import { ScriptedClient } from "../harness/client";
import { shard as plain } from "../harness/plain-shard";

const ZONE = { kind: "ZONE", id: "FARADAY_STATION" } as const, SYSTEM = { kind: "SYSTEM", id: "SOL", region: "EARTH" } as const;
let directory = "";
let processHost: ProcessHost | undefined;
let persistenceOwner: PersistenceOwner | undefined, gatewayStore: PersistenceReplica | undefined;
// The shard failures these tests provoke are reported on the console.
beforeEach(() => { spyOn(console, "error").mockImplementation(() => {}); });
afterEach(async () => {
  await processHost?.stop(); processHost = undefined;
  gatewayStore?.close(); gatewayStore = undefined;
  await persistenceOwner?.stop(); persistenceOwner = undefined;
  vi.useRealTimers();
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = "";
  mock.restore();
});

for (const mode of ["exit", "timeout"] as const) test(`process readiness rejects on startup ${mode}`, async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-shard-ready-"));
  const modulePath = `${directory}/fixture.ts`;
  const database = `${directory}/game.sqlite`;
  const db = openStore(database, []); db.close();
  persistenceOwner = await startPersistenceOwner(database);
  gatewayStore = await connectPersistence(persistenceOwner.socketPath, "gateway");
  writeFileSync(modulePath, mode === "exit" ? "process.exit(23); export const shard = {};" : "await Promise.withResolvers().promise; export const shard = {};");
  const exited = Promise.withResolvers<void>();
  // Process startup must be allowed to race the platform deadline, independently of the test clock.
  processHost = new ProcessHost(ZONE, { modulePath, persistencePath: persistenceOwner.socketPath, dev: false }, () => {}, () => exited.resolve(),
    { gatewayStore, now: () => performance.now(), ...(mode === "timeout" ? { startupTimeoutMs: 200 } : {}) });
  await expect(processHost.ready).rejects.toThrow(mode === "exit" ? "exited before ready" : "startup timed out");
  await exited.promise;
}, 10_000);

for (const mode of ["stop", "error"] as const) test(`process readiness settles on ${mode} during clock synchronization`, async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-shard-clock-stop-"));
  const modulePath = join(directory, "fixture.ts"), database = join(directory, "game.sqlite");
  const db = openStore(database, []); db.close();
  persistenceOwner = await startPersistenceOwner(database);
  gatewayStore = await connectPersistence(persistenceOwner.socketPath, "gateway");
  writeFileSync(modulePath, `
    export const shard = { schema: [], create() {
      throw new Error("Runner must not be constructed before synchronization");
    } };
  `);
  let samples = 0, readied = false, stopped: Promise<void> | undefined;
  processHost = new ProcessHost(ZONE, { modulePath, persistencePath: persistenceOwner.socketPath, dev: false },
    (_host, messages) => { if (messages.some(message => message.t === "ready")) readied = true; }, () => {},
    { gatewayStore, now: () => {
      samples++;
      if (mode === "error") throw new Error("Clock unavailable");
      stopped = processHost!.stop();
      return performance.now();
    } });
  await expect(processHost.ready).rejects.toThrow();
  if (stopped) await stopped;
  else await processHost.stop();
  expect(samples).toBe(1);
  expect(readied).toBe(false);
}, 10_000);

test("intentional stop during an unexpected-exit fence suppresses fallback and restart", async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-shard-stop-fence-"));
  const modulePath = join(directory, "fixture.ts"), database = join(directory, "game.sqlite");
  const db = openStore(database, []); db.close();
  persistenceOwner = await startPersistenceOwner(database);
  gatewayStore = await connectPersistence(persistenceOwner.socketPath, "gateway");
  writeFileSync(modulePath, `
    export const shard = { schema: [], create() {
      return { join() {}, leave() {}, command() { process.exit(23); }, tick() {}, feed() {}, shutdown() {} };
    } };
  `);
  const fenceStarted = Promise.withResolvers<string>(), releaseFence = Promise.withResolvers<void>();
  const fallback = Promise.withResolvers<void>();
  const revoke = gatewayStore.revokeAuthority.bind(gatewayStore);
  let pendingFence: Promise<number> | undefined, fallbacks = 0;
  const fence = spyOn(gatewayStore, "revokeAuthority").mockImplementation(authority => {
    pendingFence = releaseFence.promise.then(() => revoke(authority));
    fenceStarted.resolve(authority);
    return pendingFence;
  });
  try {
    processHost = new ProcessHost(ZONE, { modulePath, persistencePath: persistenceOwner.socketPath, dev: false },
      () => {}, () => { fallbacks++; fallback.resolve(); }, { gatewayStore, now: () => performance.now() });
    await processHost.ready;
    processHost.post({ t: "command", id: "captain", op: "crash", d: {}, seq: 1, meta: { sentAt: 0, latency: 0 } });
    expect(await Promise.race([
      fenceStarted.promise,
      fallback.promise.then(() => { throw new Error("Fallback ran before revocation"); }),
    ])).toBe("ZONE:FARADAY_STATION");
    expect(fallbacks).toBe(0);
    await processHost.stop();
    releaseFence.resolve();
    await pendingFence;
    expect(fallbacks).toBe(0);
  } finally {
    releaseFence.resolve();
    await pendingFence?.catch(() => {});
    fence.mockRestore();
  }
}, 10_000);

test("restart failures back off to a cap and unavailable shards refuse transfers or return players to safety", async () => {
  expect([1, 2, 3, 6, 7, 100].map(shardRestartDelay)).toEqual([250, 500, 1000, 8000, 10000, 10000]);
  const db = openStore(":memory:", []), accounts = new Accounts(db, { memoryCost: 64, timeCost: 1 });
  const exits = new Map<ShardHost, (host: ShardHost) => void>();
  let fail = false, attempts = 0;
  let attempted = Promise.withResolvers<void>();
  const gateway = new Gateway({ db, dev: true, now: () => performance.now(), shards: [ZONE, SYSTEM],
    createHost: (address, receive, onExit) => {
      if (address.kind === "SYSTEM") { attempts++; attempted.resolve(); if (fail) throw new Error("START_FAILED"); }
      const host = new InProcessHost(address, plain, { db, dev: true, now: () => performance.now(), autoTick: false }, receive);
      exits.set(host, onExit);
      return host;
    } });
  try {
    await gateway.ready();
    const { secret } = await accounts.register({ username: "restart_ada", password: "password", name: "Ada", colours: DEFAULT_COLOURS });
    const identity = accounts.authenticate(secret)!;
    const client = new ScriptedClient("Ada", () => performance.now());
    const connection = gateway.open({ send: frame => client.receiveFrame(frame), close: () => {} }, identity, true);
    client.transport = { send: text => gateway.message(connection, text), close: () => gateway.close(connection) };
    client.take("session_ready");
    client.command("travel", { to: SYSTEM });
    client.take("session_ready");
    const dead = gateway.hosts.get("SYSTEM:SOL:EARTH")!;
    vi.useFakeTimers();
    await dead.stop(); fail = true;
    exits.get(dead)!(dead);
    expect(client.take("session_ready").shard).toEqual(ZONE);
    expect(() => gateway.transfer(identity.characterId, SYSTEM, { kind: "LOGIN" })).toThrow("SHARD_UNAVAILABLE");
    expect(attempts).toBe(1);
    attempted = Promise.withResolvers<void>();
    vi.advanceTimersByTime(249);
    expect(attempts).toBe(1);
    vi.advanceTimersByTime(1);
    await attempted.promise;
    expect(attempts).toBe(2);
    attempted = Promise.withResolvers<void>();
    vi.advanceTimersByTime(499);
    expect(attempts).toBe(2);
    vi.advanceTimersByTime(1);
    await attempted.promise;
    expect(attempts).toBe(3);
    fail = false;
    await gateway.restart("SYSTEM:SOL:EARTH");
    expect(client.command("travel", { to: SYSTEM }).status).toBe("APPLIED");
    expect(client.take("session_ready").shard).toEqual(SYSTEM);
    const start = gateway.hosts.get("ZONE:FARADAY_STATION")!;
    await start.stop(); exits.get(start)!(start);
    const system = gateway.hosts.get("SYSTEM:SOL:EARTH")!;
    await system.stop(); exits.get(system)!(system);
    expect(client.take("disconnect").reason).toBe("SHARD_UNAVAILABLE");
  } finally { await gateway.stop(); vi.useRealTimers(); await accounts.drain(); db.close(); }
});
