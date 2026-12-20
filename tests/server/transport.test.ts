// Tier 2: the real HTTP server and WebSocket transport, with shards in-process and in child processes.
import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_COLOURS } from "../../src/shared/suit";
import { startServer, type RunningServer } from "../../src/server/gateway/http";
import { InProcessHost } from "../../src/server/shard/host";
import { ProcessHost } from "../../src/server/shard/process-host";
import { ScriptedClient } from "../harness/client";
import { shard as plain } from "../harness/plain-shard";

const SOURCE = { module: plain, path: new URL("../harness/plain-shard.ts", import.meta.url).pathname };
const SHARDS = [{ kind: "ZONE", id: "FARADAY_STATION" }, { kind: "SYSTEM", id: "SOL", region: "EARTH" }] as const;
let app: RunningServer | null = null;
let database = "";
afterEach(async () => {
  await app?.stop();
  app = null;
  for (const suffix of ["", "-wal", "-shm"]) rmSync(database + suffix, { force: true });
});

async function start(hosts: "process" | "inproc", limits: { playerLimit?: number; closesAt?: number } = {}) {
  database = join(tmpdir(), `frontier-transport-${hosts}-${process.pid}.sqlite`);
  app = await startServer({
    ...limits,
    port: 0, database, dev: true, shards: SHARDS, sources: { ZONE: SOURCE, SYSTEM: SOURCE }, hosts,
    hashCost: { memoryCost: 64, timeCost: 1 },
  });
  return app;
}
/** POSTs JSON as the client page would; returns the response and its session cookie. */
async function post(path: string, body: unknown, cookie = "") {
  const response = await fetch(`${app!.origin}${path}`, {
    method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", Origin: app!.origin, ...(cookie ? { Cookie: cookie } : {}) },
  });
  return { response, cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "" };
}
async function socket(name: string, cookie: string): Promise<ScriptedClient> {
  const client = new ScriptedClient(name, () => performance.now());
  const ws = new WebSocket(`${app!.origin.replace("http", "ws")}/ws`, { headers: { Cookie: cookie, Origin: app!.origin } } as never);
  ws.onmessage = (event) => client.receive(String(event.data));
  ws.onclose = () => (client.closed ??= { reason: "CLOSED" });
  const opened = Promise.withResolvers<void>();
  ws.onopen = () => opened.resolve();
  ws.onerror = () => opened.reject(new Error("socket error"));
  await opened.promise;
  client.transport = { send: (text) => ws.send(text), close: () => ws.close() };
  return client;
}
async function register(name: string) {
  const { response, cookie } = await post("/api/register", {
    username: `user_${name.toLowerCase()}`, password: "password", name, colours: DEFAULT_COLOURS,
  });
  expect(response.status).toBe(201);
  return cookie;
}

describe.each(["inproc", "process"] as const)("over a real socket, shards %s", (hosts) => {
  test("register, meet, transfer and come back, reconnect", async () => {
    await start(hosts);
    expect(app!.gateway.hosts.get("SYSTEM:SOL:EARTH")).toBeInstanceOf(hosts === "process" ? ProcessHost : InProcessHost);
    const ada = await socket("Ada", await register("Ada"));
    expect((await ada.next("session_ready")).shard.kind).toBe("ZONE");
    const boCookie = await register("Bo");
    const bo = await socket("Bo", boCookie);
    await bo.next("session_ready");
    await bo.next("entity_enter", (e) => e.entity.name === "Ada");
    await ada.next("entity_enter", (e) => e.entity.name === "Bo");

    ada.send("travel", { to: { kind: "SYSTEM", id: "SOL", region: "EARTH" } });
    expect((await ada.next("session_ready")).shard).toEqual({ kind: "SYSTEM", id: "SOL", region: "EARTH" });
    expect((await bo.next("entity_leave")).reason).toBe("TRANSFERRED");
    bo.send("travel", { to: { kind: "SYSTEM", id: "SOL", region: "EARTH" } });
    await bo.next("session_ready", (s) => s.shard.kind === "SYSTEM");
    await bo.next("entity_enter", (e) => e.entity.name === "Ada");
    ada.send("travel", { to: { kind: "ZONE", id: "FARADAY_STATION" } });
    const back = await ada.next("session_ready", (s) => s.shard.kind === "ZONE");
    expect(back.player.motion.position).toEqual([5, 0, 5]);

    // Reconnect: the same cookie on a new socket replaces the old one and resumes where Bo was.
    const again = await socket("Bo again", boCookie);
    expect((await bo.next("disconnect")).reason).toBe("REPLACED");
    expect((await again.next("session_ready")).shard.kind).toBe("SYSTEM");
    again.send("chat_send", { channel: "GLOBAL", message: "hello" });
    expect((await ada.next("chat_broadcast")).fromName).toBe("Bo");
    ada.close();
    again.close();
  });
});

describe("HTTP rules", () => {
  test("a full server allows the same captain back, but not another player", async () => {
    await start("inproc", { playerLimit: 1 });
    const a = await register("Ellen"), b = await register("Roman");
    const first = await socket("Ellen", a);
    await first.next("session_ready");
    expect(await (await fetch(`${app!.origin}/api/play`)).json()).toMatchObject({ full: true });
    expect(await (await fetch(`${app!.origin}/api/play`, { headers: { Cookie: a } })).json()).toMatchObject({ full: false });
    expect((await post("/api/register", {})).response.status).toBe(503);
    expect((await fetch(`${app!.origin}/api/session`, { headers: { Cookie: b } })).status).toBe(503);
    await expect(socket("Roman", b)).rejects.toThrow();
    const next = await socket("Ellen", a);
    expect((await next.next("session_ready")).player.name).toBe("Ellen");
    next.close();
  });
  test("a closed playtest no longer takes registrations or sessions", async () => {
    await start("inproc", { closesAt: Date.now() - 1 });
    expect(await (await fetch(`${app!.origin}/api/play`)).json()).toMatchObject({ online: false });
    expect((await post("/api/register", {})).response.status).toBe(503);
    expect((await fetch(`${app!.origin}/api/session`)).status).toBe(503);
  });
  test("origin, credentials, duplicate names and rate limits", async () => {
    await start("inproc");
    const page = await fetch(`${app!.origin}/api/session`);
    expect(await page.json()).toEqual({ accountId: null, name: null, username: null, shard: null });
    const foreign = await fetch(`${app!.origin}/api/login`, { method: "POST", body: "{}", headers: { Origin: "http://evil.example" } });
    expect(foreign.status).toBe(403);
    const cookie = await register("Ada");
    const session = await fetch(`${app!.origin}/api/session`, { headers: { Cookie: cookie } });
    expect(await session.json()).toEqual({ accountId: expect.any(String), name: "Ada", username: "user_ada", shard: null });
    const taken = await post("/api/register", {
      username: "someone_else", password: "password", name: "ada", colours: DEFAULT_COLOURS,
    });
    expect([taken.response.status, await taken.response.json()]).toEqual([409, { error: "NAME_TAKEN" }]);
    const colours = await post("/api/register", {
      username: "someone_else", password: "password", name: "Cy", colours: "NAVY",
    });
    expect(await colours.response.json()).toEqual({ error: "INVALID_COLOURS" });
    const dev = await post("/api/dev/login", { name: "Tester" });
    expect([dev.response.status, await dev.response.json()]).toEqual([200, { ok: true, accountId: expect.any(String), created: true }]);
    for (let i = 0; i < 3; i++) expect((await post("/api/login", { username: "user_ada", password: "wrong!!" })).response.status).toBe(401);
    expect((await post("/api/login", { username: "user_ada", password: "wrong!!" })).response.status).toBe(429);
  });
});
