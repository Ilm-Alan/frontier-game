import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer, type RunningServer } from "../../src/server/gateway/http";
import { sessionDigest } from "../../src/server/gateway/accounts";
import { DEFAULT_COLOURS } from "../../src/shared/suit";
import { shard as plain } from "../harness/plain-shard";

let app: RunningServer | undefined, observer: Database | undefined, directory = "";
afterEach(async () => {
  try { await app?.stop(); }
  finally {
    observer?.close(true);
    if (directory) rmSync(directory, { recursive: true, force: true });
    app = undefined;
    observer = undefined;
    directory = "";
  }
});

function cookie(response: Response): string {
  return response.headers.get("set-cookie")!.split(";")[0]!;
}
function savedSession(value: string): boolean {
  const digest = sessionDigest(value.slice(value.indexOf("=") + 1));
  return !!observer!.query("SELECT 1 FROM sessions WHERE secret_hash = ?").get(digest);
}

test("process HTTP auth only returns cookies and revocation after the sole writer commits them", async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-http-persistence-"));
  const database = join(directory, "game.sqlite");
  const source = { module: plain, path: new URL("../harness/plain-shard.ts", import.meta.url).pathname };
  app = await startServer({ port: 0, database, hosts: "process", shards: [{ kind: "ZONE", id: "FARADAY_STATION" }],
    sources: { ZONE: source, SYSTEM: source }, hashCost: { memoryCost: 64, timeCost: 1 } });
  observer = new Database(database, { readonly: true });
  const post = (path: string, body: unknown, previous = "") => fetch(`${app!.origin}${path}`, {
    method: "POST", headers: { Origin: app!.origin, "Content-Type": "application/json", Cookie: previous },
    body: JSON.stringify(body),
  });
  const credentials = { username: "durable_user", password: "password" };
  const registered = await post("/api/register", { ...credentials, name: "Durable", colours: DEFAULT_COLOURS });
  expect(registered.status).toBe(201);
  const { accountId } = await registered.json() as { accountId: string };
  const first = cookie(registered);
  expect(savedSession(first)).toBe(true);
  expect(observer.query<{ count: number }, []>("SELECT count(*) AS count FROM accounts").get()!.count).toBe(1);
  const login = await post("/api/login", credentials, first);
  expect(login.status).toBe(200);
  expect(await login.json()).toEqual({ ok: true, accountId });
  const second = cookie(login);
  expect(second).not.toBe(first);
  expect(savedSession(first)).toBe(false);
  expect(savedSession(second)).toBe(true);
  const session = await fetch(`${app.origin}/api/session`, { headers: { Cookie: second } });
  expect(await session.json()).toEqual({ accountId, name: "Durable", username: "durable_user", shard: null });
  const logout = await post("/api/logout", {}, second);
  expect(logout.status).toBe(204);
  expect(savedSession(second)).toBe(false);
  expect(observer.query<{ count: number }, []>("SELECT count(*) AS count FROM sessions").get()!.count).toBe(0);
  const signedOut = await fetch(`${app.origin}/api/session`, { headers: { Cookie: second } });
  expect(await signedOut.json()).toEqual({ accountId: null, name: null, username: null, shard: null });
});

test("username availability is case-insensitive and read-only; registration still rejects a later collision", async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-username-availability-"));
  const database = join(directory, "game.sqlite");
  const source = { module: plain, path: new URL("../harness/plain-shard.ts", import.meta.url).pathname };
  app = await startServer({ port: 0, database, hosts: "inproc",
    shards: [{ kind: "ZONE", id: "FARADAY_STATION" }], sources: { ZONE: source, SYSTEM: source },
    hashCost: { memoryCost: 64, timeCost: 1 } });
  observer = new Database(database, { readonly: true });
  const post = (path: string, body: unknown) => fetch(`${app!.origin}${path}`, {
    method: "POST", headers: { Origin: app!.origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const available = await post("/api/username-availability", { username: "early_user" });
  expect(await available.json()).toEqual({ available: true });
  expect(available.headers.get("set-cookie")).toBeNull();
  expect(observer.query<{ n: number }, []>("SELECT count(*) AS n FROM accounts").get()!.n).toBe(0);
  const registration = { username: "early_user", password: "password", name: "Early", colours: DEFAULT_COLOURS };
  expect((await post("/api/register", registration)).status).toBe(201);
  const taken = await post("/api/username-availability", { username: "EARLY_USER" });
  expect(await taken.json()).toEqual({ available: false });
  expect(taken.headers.get("set-cookie")).toBeNull();
  const collision = await post("/api/register", { ...registration, username: "EARLY_USER", name: "Later" });
  expect(collision.status).toBe(409);
  expect(await collision.json()).toEqual({ error: "USERNAME_UNAVAILABLE" });
  expect(observer.query<{ n: number }, []>("SELECT count(*) AS n FROM accounts").get()!.n).toBe(1);
  expect(observer.query<{ n: number }, []>("SELECT count(*) AS n FROM sessions").get()!.n).toBe(1);
});
