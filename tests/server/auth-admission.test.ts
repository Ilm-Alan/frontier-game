import { afterEach, expect, spyOn, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { Accounts, AuthError } from "../../src/server/gateway/accounts";
import { openStore } from "../../src/server/save/native";
import { DEFAULT_COLOURS } from "../../src/shared/suit";

const TEST_HASH = { memoryCost: 64, timeCost: 1 };
const credentials = { username: "queue_user", password: "password" };
const registration = { ...credentials, name: "Queue", colours: DEFAULT_COLOURS };
const fixtures: { accounts: Accounts; db: Database }[] = [];
const releases: (() => void)[] = [];
const restores: (() => void)[] = [];

afterEach(async () => {
  for (const release of releases.splice(0)) release();
  try {
    for (const { accounts } of fixtures) await accounts.drain();
  } finally {
    for (const { db } of fixtures.splice(0)) db.close();
    for (const restore of restores.splice(0).reverse()) restore();
  }
});

function gate() {
  const pending = Promise.withResolvers<void>();
  releases.push(pending.resolve);
  return pending;
}

function outcome<T extends Promise<unknown>>(pending: T) {
  return Promise.resolve(pending).then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }));
}

function fixture() {
  const db = openStore(":memory:", []);
  let commit: (() => Promise<unknown>) | undefined;
  const accounts = new Accounts(db, TEST_HASH, () => commit?.() ?? Promise.resolve());
  const value = { db, accounts, setCommit: (next: () => Promise<unknown>) => { commit = next; } };
  fixtures.push(value);
  return value;
}

async function seeded() {
  const value = fixture();
  // Finish constructor work before tests that need all four permits available.
  expect(await outcome(value.accounts.login({ username: "not_present", password: "password" })))
    .toEqual({ ok: false, error: new AuthError("INVALID_CREDENTIALS", 401) });
  const created = await value.accounts.register(registration);
  return { ...value, secret: created.secret };
}

function heldCommits(count = 4) {
  const release = gate();
  const entered = Array.from({ length: count }, () => Promise.withResolvers<void>());
  let calls = 0, active = 0, maximum = 0;
  return {
    entered,
    release: release.resolve,
    get calls() { return calls; },
    get maximum() { return maximum; },
    async commit() {
      const index = calls++;
      active++;
      maximum = Math.max(maximum, active);
      entered[index]?.resolve();
      try { await release.promise; }
      finally { active--; }
    },
  };
}

function sessionCount(db: Database): number {
  return db.query<{ n: number }, []>("SELECT count(*) AS n FROM sessions").get()!.n;
}

test("auth jobs enter FIFO across two batches, with four active whole workflows and no capacity 429", async () => {
  const { accounts, setCommit } = await seeded();
  const held = heldCommits();
  setCommit(held.commit);
  const completed: number[] = [];
  const pending = Array.from({ length: 8 }, (_, index) => outcome(accounts.devLogin("Queue").then(value => {
    completed.push(index);
    return value;
  })));
  await Promise.all(held.entered.map(value => value.promise));
  expect(held.calls).toBe(4);
  expect(completed).toEqual([]);
  held.release();
  const results = await Promise.all(pending);
  expect(results.every(value => value.ok)).toBe(true);
  expect(completed).toEqual(Array.from({ length: pending.length }, (_, index) => index));
  expect(held.calls).toBe(pending.length);
  expect(held.maximum).toBe(4);
});

test("4096 waiting jobs fit, overflow is 503, and drain rejects waiters but awaits durable active jobs", async () => {
  const { accounts, db, setCommit } = await seeded();
  const held = heldCommits();
  setCommit(held.commit);
  const active = Array.from({ length: 4 }, () => outcome(accounts.devLogin("Queue")));
  await Promise.all(held.entered.map(value => value.promise));
  const waiting = Array.from({ length: 4096 }, () => outcome(accounts.devLogin("Queue")));
  expect(await outcome(accounts.devLogin("Queue"))).toEqual({ ok: false, error: new AuthError("TRY_LATER", 503) });
  let drained = false;
  const draining = accounts.drain().then(() => { drained = true; });
  const refused = await Promise.all(waiting);
  expect(refused).toEqual(Array.from({ length: 4096 }, () => ({ ok: false, error: new AuthError("TRY_LATER", 503) })));
  expect(drained).toBe(false);
  expect(held.calls).toBe(4);
  expect(sessionCount(db)).toBe(5);
  const closed = await Promise.all([
    outcome(accounts.register(registration)), outcome(accounts.login(credentials)), outcome(accounts.devLogin("Queue")),
  ]);
  expect(closed as unknown[]).toEqual(Array.from({ length: 3 }, () => ({ ok: false, error: new AuthError("TRY_LATER", 503) })));
  held.release();
  expect((await Promise.all(active)).every(value => value.ok)).toBe(true);
  await draining;
  await accounts.drain();
  expect(drained).toBe(true);
  expect(held.calls).toBe(4);
  expect(sessionCount(db)).toBe(5);
});

test("queued registration, login and dev login abort without hashing, SQL or a durable hook", async () => {
  const { accounts, db, setCommit } = await seeded();
  const held = heldCommits();
  setCommit(held.commit);
  const active = Array.from({ length: 4 }, () => outcome(accounts.devLogin("Queue")));
  await Promise.all(held.entered.map(value => value.promise));
  const controllers = Array.from({ length: 3 }, () => new AbortController());
  const reasons = controllers.map((_, index) => new DOMException(`Cancelled ${index}`, "AbortError"));
  const next = { ...registration, username: "cancelled_user", name: "Cancelled" };
  const hash = spyOn(Bun.password, "hash");
  const verify = spyOn(Bun.password, "verify");
  restores.push(() => hash.mockRestore(), () => verify.mockRestore());
  const queued = [
    outcome(accounts.register(next, undefined, controllers[0]!.signal)),
    outcome(accounts.login(credentials, undefined, controllers[1]!.signal)),
    outcome(accounts.devLogin("Cancelled", undefined, controllers[2]!.signal)),
  ];
  controllers.forEach((controller, index) => controller.abort(reasons[index]));
  expect(await Promise.all(queued)).toEqual(reasons.map(error => ({ ok: false, error })));
  expect(hash).not.toHaveBeenCalled();
  expect(verify).not.toHaveBeenCalled();
  expect(held.calls).toBe(4);
  expect(db.query("SELECT count(*) AS n FROM accounts").get()).toEqual({ n: 1 });
  expect(sessionCount(db)).toBe(5);
  held.release();
  expect((await Promise.all(active)).every(value => value.ok)).toBe(true);
  expect((await accounts.register(next)).characterId).toBeString();
});

for (const method of ["register", "login", "devLogin"] as const) {
  test(`${method} rejects an already-aborted request before admission or SQL`, async () => {
    const { accounts, db, setCommit } = await seeded();
    const controller = new AbortController();
    const reason = new DOMException("Cancelled", "AbortError");
    controller.abort(reason);
    let commits = 0;
    setCommit(async () => { commits++; });
    const pending = method === "register" ? accounts.register(registration, undefined, controller.signal)
      : method === "login" ? accounts.login(credentials, undefined, controller.signal)
        : accounts.devLogin("Queue", undefined, controller.signal);
    expect(await outcome(pending)).toEqual({ ok: false, error: reason });
    expect(commits).toBe(0);
    expect(sessionCount(db)).toBe(1);
  });
}

for (const method of ["register", "login"] as const) {
  test(`aborting active ${method} holds its permit until argon finishes and does not run later SQL`, async () => {
    const { accounts, db, setCommit } = await seeded();
    const held = heldCommits();
    setCommit(held.commit);
    const active = Array.from({ length: 3 }, () => outcome(accounts.devLogin("Queue")));
    await Promise.all(held.entered.slice(0, 3).map(value => value.promise));
    const entered = gate(), finish = gate();
    const pause = async <T>(work: Promise<T>): Promise<T> => {
      const value = await work;
      entered.resolve();
      await finish.promise;
      return value;
    };
    const originalHash = Bun.password.hash.bind(Bun.password);
    const originalVerify = Bun.password.verify.bind(Bun.password);
    const hashing = method === "register"
      ? spyOn(Bun.password, "hash").mockImplementation((...args) => pause(originalHash(...args)))
      : spyOn(Bun.password, "verify").mockImplementation((...args) => pause(originalVerify(...args)));
    restores.push(() => hashing.mockRestore());
    const controller = new AbortController();
    const reason = new DOMException("Cancelled during argon", "AbortError");
    let settled = false;
    const cancelled = outcome(method === "register"
      ? accounts.register({ ...registration, username: "active_cancel", name: "Aborted" }, undefined, controller.signal)
      : accounts.login(credentials, undefined, controller.signal)).then(value => { settled = true; return value; });
    await entered.promise;
    controller.abort(reason);
    const next = outcome(accounts.devLogin("Queue"));
    expect(settled).toBe(false);
    expect(held.calls).toBe(3);
    expect(sessionCount(db)).toBe(4);
    finish.resolve();
    expect(await cancelled).toEqual({ ok: false, error: reason });
    await held.entered[3]!.promise;
    expect(held.calls).toBe(4);
    expect(db.query("SELECT count(*) AS n FROM accounts").get()).toEqual({ n: 1 });
    expect(sessionCount(db)).toBe(5);
    held.release();
    expect((await Promise.all([...active, next])).every(value => value.ok)).toBe(true);
  });
}

for (const method of ["register", "login", "dev-create", "dev-existing"] as const) {
  test(`${method} returns only after its one durable commit and drain waits for that commit`, async () => {
    const { accounts, setCommit, secret: previous } = await seeded();
    const held = heldCommits(1);
    setCommit(held.commit);
    let settled = false;
    const pending = outcome(method === "register"
      ? accounts.register({ ...registration, username: "durable_new", name: "Durable" }, previous)
      : method === "login" ? accounts.login(credentials, previous)
        : accounts.devLogin(method === "dev-create" ? "DevNew" : "Queue", previous))
      .then(value => { settled = true; return value; });
    await held.entered[0]!.promise;
    expect(settled).toBe(false);
    expect(held.calls).toBe(1);
    let drained = false;
    const draining = accounts.drain().then(() => { drained = true; });
    await Promise.resolve();
    expect(drained).toBe(false);
    held.release();
    const result = await pending;
    expect(result.ok).toBe(true);
    if (!result.ok) throw result.error;
    const secret = typeof result.value === "string" ? result.value : result.value.secret;
    expect(accounts.authenticate(secret)).not.toBeNull();
    expect(accounts.authenticate(previous)).toBeNull();
    expect(held.calls).toBe(1);
    await draining;
    expect(drained).toBe(true);
  });
}

test("the constructor dummy hash consumes the first permit without deadlocking unknown-account logins", async () => {
  const entered = gate(), finish = gate();
  const original = Bun.password.hash.bind(Bun.password);
  let calls = 0;
  const hash = spyOn(Bun.password, "hash").mockImplementation(async (...args) => {
    if (calls++ === 0) {
      entered.resolve();
      await finish.promise;
    }
    return original(...args);
  });
  restores.push(() => hash.mockRestore());
  const { accounts } = fixture();
  const unknown = Array.from({ length: 3 }, () => outcome(accounts.login({ username: "unknown", password: "password" })));
  const registered = outcome(accounts.register(registration));
  await entered.promise;
  await Promise.resolve();
  // Dummy + three logins waiting on it occupy all four permits, so registration has not hashed.
  expect(calls).toBe(1);
  finish.resolve();
  expect(await Promise.all(unknown)).toEqual(Array.from({ length: 3 }, () => ({
    ok: false, error: new AuthError("INVALID_CREDENTIALS", 401),
  })));
  expect((await registered).ok).toBe(true);
  expect(calls).toBe(2);
});

test("four new dev logins share admission with their registration rather than acquiring nested permits", async () => {
  const { accounts } = await seeded();
  const results = await Promise.all(["Alpha", "Bravo", "Charlie", "Delta"].map(name => accounts.devLogin(name)));
  expect(results.map(value => value.created)).toEqual([true, true, true, true]);
});

test("a failed durable commit releases its permit and preserves the original error", async () => {
  const { accounts, setCommit } = await seeded();
  const failure = new Error("commit failed");
  let calls = 0;
  setCommit(async () => { if (++calls === 1) throw failure; });
  const results = await Promise.all(Array.from({ length: 8 }, () => outcome(accounts.devLogin("Queue"))));
  expect(results[0]).toEqual({ ok: false, error: failure });
  expect(results.slice(1).every(value => value.ok)).toBe(true);
  expect(calls).toBe(8);
});
