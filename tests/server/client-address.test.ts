import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer, type RunningServer } from "../../src/server/gateway/http";
import { shard as plain } from "../harness/plain-shard";

let app: RunningServer | undefined;
let directory = "";
afterEach(async () => {
  await app?.stop();
  app = undefined;
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = "";
});

// A tunnel (cloudflared) on the server's own machine reaches it from loopback for every player.
test.each(["inproc", "process"] as const)("behind a local proxy each player is limited and none is this machine (%s hosts)", async hosts => {
  directory = mkdtempSync(join(tmpdir(), "frontier-client-address-"));
  const source = { module: plain, path: new URL("../harness/plain-shard.ts", import.meta.url).pathname };
  app = await startServer({ port: 0, database: `${directory}/game.sqlite`, dev: true, clientAddressHeader: "CF-Connecting-IP",
    shards: [{ kind: "ZONE", id: "FARADAY_STATION" }], sources: { ZONE: source, SYSTEM: source }, hosts, hashCost: { memoryCost: 64, timeCost: 1 } });
  const origin = app.origin;
  const post = (path: string, body: unknown, client?: string) => fetch(`${origin}${path}`, { method: "POST", body: JSON.stringify(body),
    headers: { Origin: origin, "Content-Type": "application/json", ...(client ? { "CF-Connecting-IP": client } : {}) } });
  const wrong = (client: string, attempt: number) => post("/api/login", { username: `nobody_${attempt}`, password: "wrong-password" }, client);

  for (let attempt = 0; attempt < 5; attempt++) expect((await wrong("203.0.113.5", attempt)).status).toBe(401);
  expect((await wrong("203.0.113.5", 5)).status).toBe(429);
  // Another player behind the same proxy keeps their own window.
  expect((await wrong("203.0.113.6", 6)).status).toBe(401);

  // A forwarded request is the player's, never this machine's; the machine itself still is.
  expect((await post("/api/dev/login", { name: "Proxied" }, "127.0.0.1")).status).toBe(404);
  expect((await post("/api/dev/login", { name: "Local" })).status).toBe(200);
});
