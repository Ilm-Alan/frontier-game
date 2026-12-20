import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { isLoopback, startServer, type RunningServer } from "../../src/server/gateway/http";
import { DEFAULT_COLOURS } from "../../src/shared/suit";
import { ScriptedClient } from "../harness/client";
import { shard as plain } from "../harness/plain-shard";

let app: RunningServer | undefined;
let directory = "";
afterEach(async () => {
  await app?.stop();
  app = undefined;
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = "";
});

test("only transport loopback addresses grant development access", () => {
  for (const address of ["127.0.0.1", "127.42.0.2", "::1", "::ffff:127.0.0.1", "0:0:0:0:0:0:0:1"]) expect(isLoopback(address)).toBe(true);
  for (const address of [undefined, "", "local", "localhost", "10.0.0.2", "192.168.1.2", "::ffff:192.168.1.2", "127.0.0.999", "127.0.0.1.evil"]) expect(isLoopback(address)).toBe(false);
});

test.each(["inproc", "process"] as const)("LAN requests cannot dev-login or run dev ops through %s hosts", async hosts => {
  const address = Object.values(networkInterfaces()).flat().find(entry => entry && entry.family === "IPv4" && !entry.internal)?.address;
  if (!address) throw new Error("This transport regression requires a non-loopback IPv4 interface");
  directory = mkdtempSync(join(tmpdir(), "frontier-dev-loopback-"));
  const source = { module: plain, path: new URL("../harness/plain-shard.ts", import.meta.url).pathname };
  app = await startServer({ port: 0, hostname: "0.0.0.0", privateNetwork: true, database: `${directory}/game.sqlite`, dev: true,
    shards: [{ kind: "ZONE", id: "FARADAY_STATION" }], sources: { ZONE: source, SYSTEM: source }, hosts, hashCost: { memoryCost: 64, timeCost: 1 } });
  const remote = `http://${address}:${app.server.port}`, local = `http://127.0.0.1:${app.server.port}`;
  const post = (origin: string, path: string, body: unknown) => fetch(`${origin}${path}`, { method: "POST", body: JSON.stringify(body),
    headers: { Origin: origin, "Content-Type": "application/json", "X-Forwarded-For": "127.0.0.1", "X-Real-IP": "::1",
      "x-frontier-proxy-peer": "127.0.0.1", "x-frontier-proxy-token": "forged" } });
  const created = await post(local, "/api/dev/login", { name: "LocalCaptain" });
  expect(created.status).toBe(200);
  const hidden = await post(remote, "/api/dev/login", { name: "LocalCaptain" });
  expect(hidden.status).toBe(404);
  expect(await hidden.json()).toEqual({ error: "NOT_FOUND" });
  const registered = await post(remote, "/api/register", { username: "lan_captain", password: "password", name: "LanCaptain", colours: DEFAULT_COLOURS });
  expect(registered.status).toBe(201);
  const login = await post(remote, "/api/login", { username: "lan_captain", password: "password" });
  expect(login.status).toBe(200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const client = new ScriptedClient("LAN", () => performance.now());
  const ws = new WebSocket(`${remote.replace("http:", "ws:")}/ws`, { headers: { Origin: remote, Cookie: cookie, "X-Forwarded-For": "127.0.0.1" } } as never);
  ws.binaryType = "arraybuffer";
  ws.onmessage = event => client.receive(event.data);
  const opened = Promise.withResolvers<void>();
  ws.onopen = () => opened.resolve();
  ws.onerror = () => opened.reject(new Error("LAN socket failed"));
  try {
    await opened.promise;
    client.transport = { send: text => ws.send(text), close: () => ws.close() };
    await client.next("session_ready");
    for (const op of ["dev.ops", "dev.goto", "zone.teleport", "zone.give", "system.give"]) {
      client.send("dev", { id: 1, op, args: {} });
      expect((await client.next("command_result")).reason).toBe("NOT_ALLOWED");
    }
  } finally { ws.close(); }
});
