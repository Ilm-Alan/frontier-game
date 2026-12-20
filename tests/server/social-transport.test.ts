import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer, type RunningServer } from "../../src/server/gateway/http";
import { DEFAULT_COLOURS } from "../../src/shared/suit";
import { ScriptedClient } from "../harness/client";
import { shard as plain } from "../harness/plain-shard";

let app: RunningServer | undefined;
let directory = "";
const clients: ScriptedClient[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await app?.stop(); app = undefined;
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = "";
});
async function start() {
  directory = mkdtempSync(join(tmpdir(), "frontier-social-transport-"));
  const source = { module: plain, path: new URL("../harness/plain-shard.ts", import.meta.url).pathname };
  app = await startServer({ port: 0, database: `${directory}/game.sqlite`, hosts: "inproc", dev: true,
    shards: [{ kind: "ZONE", id: "FARADAY_STATION" }, { kind: "SYSTEM", id: "SOL", region: "EARTH" }], sources: { ZONE: source, SYSTEM: source }, hashCost: { memoryCost: 64, timeCost: 1 } });
}
async function register(name: string) {
  return fetch(`${app!.origin}/api/register`, { method: "POST", headers: { Origin: app!.origin, "Content-Type": "application/json" },
    body: JSON.stringify({ username: `social_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`, password: "password", name, colours: DEFAULT_COLOURS }) });
}
async function connect(name: string) {
  const registration = await register(name);
  expect(registration.status).toBe(201);
  const cookie = registration.headers.get("set-cookie")!.split(";")[0]!;
  const client = new ScriptedClient(name, () => performance.now());
  const socket = new WebSocket(`${app!.origin.replace("http:", "ws:")}/ws`, { headers: { Origin: app!.origin, Cookie: cookie } } as never);
  socket.onmessage = event => client.receive(String(event.data));
  const opened = Promise.withResolvers<void>();
  socket.onopen = () => opened.resolve();
  socket.onerror = () => opened.reject(new Error("social socket failed"));
  await opened.promise;
  client.transport = { send: text => socket.send(text), close: () => socket.close() };
  clients.push(client);
  await client.next("session_ready");
  return client;
}

test("real HTTP/WebSocket server rejects profane names and masks every player chat channel", async () => {
  await start();
  const refused = await register("Shit");
  expect(refused.status).toBe(400);
  expect(await refused.json()).toEqual({ error: "INVALID_NAME" });
  const bo = await connect("Scunthorpe");
  const channels = ["LOCAL", "PARTY", "GLOBAL", "WHISPER"] as const;
  const names = ["Jesus", "Christ", "Lord", "God"];
  for (const [index, channel] of channels.entries()) {
    const ada = await connect(names[index]!);
    if (channel === "PARTY") {
      ada.send("party_invite", { targetId: bo.id });
      const invitation = await bo.next("party_invite_received");
      bo.send("party_accept", { inviteId: invitation.inviteId });
      await bo.next("party_sync", d => d.members.length === 2);
    }
    ada.send("chat_send", { channel, message: "Jesus Christ: f.u.c.k!", ...(channel === "WHISPER" ? { name: "Scunthorpe" } : {}) });
    expect((await bo.next("chat_broadcast")).message).toBe("Jesus Christ: *******!");
    expect((await ada.next("chat_broadcast")).message).toBe("Jesus Christ: *******!");
  }
});
