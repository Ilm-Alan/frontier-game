import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { Server } from "bun";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { certificateNames, ensureLanCertificate } from "../../src/server/gateway/lan-tls";
import { Client, type Connection } from "../../src/server/gateway/gateway";
import { startSocketFanout, type FanoutCallbacks, type SocketFanout } from "../../src/server/gateway/fanout/pool";
import { PublicPortClaim } from "../../src/server/gateway/fanout/ownership";
import {
  FANOUT_LIMITS, FanoutChannel, PROXY_PEER_HEADER, PROXY_TOKEN_HEADER, PROXY_URL_HEADER,
  fanoutItemBytes, type Batch, type ToRoot, type ToWorker,
} from "../../src/server/gateway/fanout/wire";
import { decodeServerFrame, encodePayload, frameOp, type OutboundFrame } from "../../src/shared/protocol/envelope";

const pools: SocketFanout[] = [];
const upstreams: Server<undefined>[] = [];
const probes: SocketProbe[] = [];
const directories: string[] = [];
afterEach(async () => {
  for (const probe of probes.splice(0)) probe.socket.close();
  await Promise.all(pools.splice(0).map(pool => pool.stop()));
  await Promise.all(upstreams.splice(0).map(server => server.stop(true)));
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  mock.restore();
});

/** The worker failure a test provokes is reported on the console. */
const quiet = () => spyOn(console, "error").mockImplementation(() => {});
class SocketProbe {
  readonly socket: WebSocket;
  readonly opened = Promise.withResolvers<void>();
  readonly closed = Promise.withResolvers<CloseEvent>();
  private readonly received: string[] = [];
  private readonly waiting: { resolve(text: string): void; reject(error: Error): void }[] = [];
  constructor(origin: string, headers: Record<string, string> = {}, ca?: string) {
    this.socket = new WebSocket(`${origin.replace(/^http/, "ws")}/ws`, {
      headers: { Cookie: "session=valid", Origin: origin, ...headers },
      ...(ca ? { tls: { ca } } : {}),
    } as never);
    this.socket.onopen = () => this.opened.resolve();
    this.socket.onerror = () => this.opened.reject(new Error("Fanout websocket failed"));
    this.socket.onmessage = event => {
      const text = typeof event.data === "string" ? event.data : String(event.data);
      const waiter = this.waiting.shift();
      if (waiter) waiter.resolve(text); else this.received.push(text);
    };
    this.socket.onclose = event => {
      this.closed.resolve(event);
      for (const waiter of this.waiting.splice(0)) waiter.reject(new Error("Socket closed before expected message"));
    };
    probes.push(this);
  }
  next(): Promise<string> {
    const text = this.received.shift();
    if (text !== undefined) return Promise.resolve(text);
    const pending = Promise.withResolvers<string>();
    this.waiting.push(pending);
    return pending.promise;
  }
}
function callbacks(overrides: Partial<FanoutCallbacks> = {}): FanoutCallbacks {
  return {
    authorize(req, address) {
      if (req.headers.get("origin") !== new URL(req.url).origin) return { status: 403, error: "INVALID_ORIGIN" };
      if (req.headers.get("cookie") !== "session=valid") return { status: 401, error: "INVALID_CREDENTIALS" };
      return { identity: { accountId: "A", characterId: "C", name: "Captain", digest: "D", expiresAt: Date.now() + 60_000 },
        loopback: address === "127.0.0.1" || address === "::ffff:127.0.0.1" };
    },
    open(conn, identity, loopback) {
      const client = new Client(conn, identity, loopback);
      conn.send({ sseq: 1, t: 42, epoch: "fanout", ops: [frameOp("ready", JSON.stringify({ name: identity.name, loopback }))] });
      return client;
    },
    message(client, text) {
      client.conn.send({ sseq: ++client.sseq + 1, t: 43, epoch: null, ops: [frameOp("echo", JSON.stringify(text))] });
    },
    close() {},
    ...overrides,
  };
}
async function fixture(rootCallbacks = callbacks(),
  fetcher: (request: Request) => Response | Promise<Response> = () => new Response("upstream"),
  tls?: { key: string; cert: string }) {
  const upstream = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: fetcher });
  upstreams.push(upstream);
  const pool = await startSocketFanout({ hostname: "127.0.0.1", port: 0, upstream: `http://127.0.0.1:${upstream.port}`,
    token: "private-root-token", callbacks: rootCallbacks, workers: 2, tls });
  pools.push(pool);
  return { pool, origin: `${tls ? "https" : "http"}://127.0.0.1:${pool.port}` };
}
test("another root cannot join an existing worker group, and shutdown releases its claim", async () => {
  const { pool, origin } = await fixture();
  const options = { hostname: "127.0.0.1", port: pool.port, upstream: "http://127.0.0.1:1",
    token: "competing-root", callbacks: callbacks(), workers: 2 };
  await expect(startSocketFanout(options)).rejects.toThrow("Cannot own public port");
  expect(await (await fetch(origin)).text()).toBe("upstream");
  await pool.stop();
  const replacement = await startSocketFanout(options);
  pools.push(replacement);
  expect(replacement.port).toBe(pool.port);
});

test.each([false, true])("failed worker startup releases only self-owned claims (borrowed: %s)", async borrowed => {
  quiet();
  const claim = await PublicPortClaim.acquire("127.0.0.1", 0);
  const port = claim.port;
  if (!borrowed) await claim.stop();
  try {
    await expect(startSocketFanout({ hostname: "127.0.0.1", port, claim: borrowed ? claim : undefined, upstream: "http://127.0.0.1:1",
      token: "invalid-tls", callbacks: callbacks(), workers: 2, tls: { key: "invalid", cert: "invalid" } })).rejects.toThrow();
    if (borrowed) {
      await expect(PublicPortClaim.acquire("127.0.0.1", port)).rejects.toThrow("Cannot own public port");
      await claim.stop();
    }
    const replacement = await PublicPortClaim.acquire("127.0.0.1", port);
    await replacement.stop();
  } finally { await claim.stop(); }
});

test("two-worker public listener keeps authentication at root, actual peer/protocol, and websocket FIFO", async () => {
  const authorized: { url: string; address: string; cookie: string | null }[] = [];
  const root = callbacks();
  const { origin } = await fixture(callbacks({
    authorize(req, address) {
      authorized.push({ url: req.url, address, cookie: req.headers.get("cookie") });
      return root.authorize(req, address);
    },
  }));
  const denied = await fetch(`${origin}/ws`, { headers: { Origin: origin } });
  expect(denied.status).toBe(401);
  expect(await denied.json()).toEqual({ error: "INVALID_CREDENTIALS" });
  const badOrigin = await fetch(`${origin}/ws`, { headers: { Origin: "https://attacker.invalid", Cookie: "session=valid" } });
  expect(badOrigin.status).toBe(403);
  const noUpgrade = await fetch(`${origin}/ws`, { headers: { Origin: origin, Cookie: "session=valid" } });
  expect(noUpgrade.status).toBe(426);
  const probe = new SocketProbe(origin, { "X-Forwarded-For": "203.0.113.99", [PROXY_PEER_HEADER]: "203.0.113.98" });
  await probe.opened.promise;
  expect(JSON.parse(await probe.next())).toEqual({ sseq: 1, t: 42, epoch: "fanout", m: [["ready", { name: "Captain", loopback: true }]] });
  for (let i = 0; i < 128; i++) probe.socket.send(`command-${i}`);
  for (let i = 0; i < 128; i++) {
    const frame = JSON.parse(await probe.next());
    expect(frame.sseq).toBe(i + 2);
    expect(frame.m).toEqual([["echo", `command-${i}`]]);
  }
  // Native in-process behavior accepts a UTF-8 binary command too; the worker must not invent a new policy.
  probe.socket.send(new TextEncoder().encode("binary-as-utf8"));
  expect(JSON.parse(await probe.next()).m).toEqual([["echo", "binary-as-utf8"]]);
  expect(authorized.length).toBe(4);
  for (const request of authorized) {
    expect(request.url).toBe(`${origin}/ws`);
    expect(["127.0.0.1", "::ffff:127.0.0.1"]).toContain(request.address);
  }
  expect(authorized.at(-1)?.cookie).toBe("session=valid");
});

test("worker encodes mixed replication ops into a real binary WebSocket frame with immutable metadata", async () => {
  const motion = { at: 1200.5, m: [1, 3, -23, 1000, 0, 42] };
  const { origin } = await fixture(callbacks({
    open(conn, identity, loopback) {
      conn.send({ sseq: 31, t: 1201.25, epoch: "replication-epoch", ops: [
        frameOp("before", "true"), frameOp("entity_motion", encodePayload("entity_motion", motion)), frameOp("after", '{"ok":1}'),
      ] });
      return new Client(conn, identity, loopback);
    },
  }));
  const probe = new SocketProbe(origin);
  probe.socket.binaryType = "arraybuffer";
  const message = Promise.withResolvers<ArrayBuffer>();
  probe.socket.addEventListener("message", event => {
    if (event.data instanceof ArrayBuffer) message.resolve(event.data);
    else message.reject(new Error("Mixed replication was not delivered as a binary native frame"));
  }, { once: true });
  await probe.opened.promise;
  expect(decodeServerFrame(await message.promise)).toEqual({
    sseq: 31, t: 1201.25, epoch: "replication-epoch", m: [["before", true], ["entity_motion", motion], ["after", { ok: 1 }]],
  });
});

test("a queued large frame is delivered intact and does not close a healthy socket", async () => {
  let connection: Connection | undefined;
  const normal = callbacks();
  const { origin } = await fixture(callbacks({
    open(conn, identity, loopback) {
      connection = conn;
      return normal.open(conn, identity, loopback);
    },
  }));
  const probe = new SocketProbe(origin);
  await probe.opened.promise;
  await probe.next();
  const payload = "queued-frame-".repeat(60_000);
  connection!.send({ sseq: 2, t: 44, epoch: null, ops: [frameOp("large", JSON.stringify(payload))] });
  expect(JSON.parse(await probe.next()).m).toEqual([["large", payload]]);
  probe.socket.send("still-connected");
  expect(JSON.parse(await probe.next()).m).toEqual([["echo", "still-connected"]]);
});

test("TLS is on the real public workers and root authorization/proxying retain the HTTPS origin", async () => {
  const directory = mkdtempSync(join(tmpdir(), "frontier-socket-fanout-tls-"));
  directories.push(directory);
  const tls = ensureLanCertificate(certificateNames(["192.168.1.20"], "fanout.local"), directory);
  const authorizations: string[] = [];
  const normal = callbacks();
  const { origin } = await fixture(callbacks({
    authorize(req, address) { authorizations.push(req.url); return normal.authorize(req, address); },
  }), req => new Response(req.headers.get(PROXY_URL_HEADER), { headers: { "Set-Cookie": "__Host-session=valid; Path=/; Secure; HttpOnly" } }), tls);
  const response = await fetch(`${origin}/secure?cookie=1`, { tls: { ca: tls.caCertificate },
    headers: { [PROXY_URL_HEADER]: "http://spoof.invalid/" } });
  expect(await response.text()).toBe(`${origin}/secure?cookie=1`);
  expect(response.headers.get("set-cookie")).toContain("; Secure;");
  const denied = await fetch(`${origin}/ws`, { tls: { ca: tls.caCertificate },
    headers: { Cookie: "session=valid", Origin: origin.replace("https:", "http:") } });
  expect(denied.status).toBe(403);
  const probe = new SocketProbe(origin, {}, tls.caCertificate);
  await probe.opened.promise;
  expect(JSON.parse(await probe.next()).m[0][0]).toBe("ready");
  expect(authorizations).toEqual([`${origin}/ws`, `${origin}/ws`]);
});

test("aborting a public streaming HTTP request cancels its private upstream request", async () => {
  const aborted = Promise.withResolvers<void>();
  const { origin } = await fixture(callbacks(), req => {
    req.signal.addEventListener("abort", () => aborted.resolve(), { once: true });
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode("stream-start")); },
    }));
  });
  const controller = new AbortController();
  const response = await fetch(`${origin}/stream`, { signal: controller.signal });
  const reader = response.body!.getReader();
  expect((await reader.read()).done).toBe(false);
  controller.abort();
  await aborted.promise;
  await reader.cancel().catch(() => {});
});

test("HTTP proxies compressed bytes and streaming bodies without buffering, redirecting, or trusting public proxy headers", async () => {
  const compressed = Bun.gzipSync(crypto.getRandomValues(new Uint8Array(65536)));
  const half = Math.floor(compressed.length / 2);
  const releaseResponse = Promise.withResolvers<void>();
  const uploadStarted = Promise.withResolvers<void>();
  const releaseUpload = Promise.withResolvers<void>();
  const seen: { url: string | null; peer: string | null; token: string | null; method: string }[] = [];
  const { origin } = await fixture(callbacks(), async req => {
    seen.push({ url: req.headers.get(PROXY_URL_HEADER), peer: req.headers.get(PROXY_PEER_HEADER), token: req.headers.get(PROXY_TOKEN_HEADER), method: req.method });
    if (new URL(req.url).pathname === "/compressed") {
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(compressed.slice(0, half));
          void releaseResponse.promise.then(() => { controller.enqueue(compressed.slice(half)); controller.close(); });
        },
      }), { status: 206, headers: new Headers([
        ["Content-Encoding", "gzip"], ["Content-Type", "application/octet-stream"], ["Content-Length", String(compressed.length)],
        ["Set-Cookie", "one=1; HttpOnly"], ["Set-Cookie", "two=2; Secure"], ["ETag", '"compressed"'],
      ]) });
    }
    if (new URL(req.url).pathname === "/upload") {
      const reader = req.body!.getReader();
      const chunks: Uint8Array[] = [];
      const first = await reader.read();
      if (first.value) chunks.push(first.value);
      uploadStarted.resolve();
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        chunks.push(chunk.value);
      }
      return new Response(Buffer.concat(chunks), { status: 201 });
    }
    return new Response(null, { status: 307, headers: { Location: "/must-not-follow", "Set-Cookie": "redirect=kept" } });
  });
  try {
    const response = await fetch(`${origin}/compressed?asset=1`, { decompress: false, headers: {
      [PROXY_TOKEN_HEADER]: "attacker-token", [PROXY_URL_HEADER]: "https://attacker.invalid", [PROXY_PEER_HEADER]: "203.0.113.1",
    } });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-encoding")).toBe("gzip");
    expect(response.headers.get("etag")).toBe('"compressed"');
    expect(response.headers.getSetCookie()).toEqual(["one=1; HttpOnly", "two=2; Secure"]);
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(first.value!.length).toBeGreaterThan(0); // Producer is still held, so a buffering proxy cannot reach this assertion.
    const chunks = [first.value!];
    releaseResponse.resolve();
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      chunks.push(next.value);
    }
    expect(Buffer.concat(chunks)).toEqual(Buffer.from(compressed));
    const upload = fetch(`${origin}/upload?report=1`, { method: "POST", body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("first\u0000"));
        void releaseUpload.promise.then(() => { controller.enqueue(new Uint8Array([0, 255, 1, 2])); controller.close(); });
      },
    }) });
    await uploadStarted.promise; // Root sees bytes before the request producer finishes.
    releaseUpload.resolve();
    const uploaded = await upload;
    expect(uploaded.status).toBe(201);
    expect(new Uint8Array(await uploaded.arrayBuffer())).toEqual(new Uint8Array([102, 105, 114, 115, 116, 0, 0, 255, 1, 2]));
    const redirect = await fetch(`${origin}/redirect`, { redirect: "manual" });
    expect(redirect.status).toBe(307);
    expect(redirect.headers.get("location")).toBe("/must-not-follow");
    expect(redirect.headers.getSetCookie()).toEqual(["redirect=kept"]);
    expect(seen.map(item => item.url)).toEqual([`${origin}/compressed?asset=1`, `${origin}/upload?report=1`, `${origin}/redirect`]);
    for (const request of seen) {
      expect(request.token).toBe("private-root-token");
      expect(["127.0.0.1", "::ffff:127.0.0.1"]).toContain(request.peer ?? "");
    }
    expect(seen.map(item => item.method)).toEqual(["GET", "POST", "GET"]);
  } finally { releaseResponse.resolve(); releaseUpload.resolve(); }
});

test("capacity failure never throws into Connection.send and a second real worker continues serving the same port", async () => {
  quiet();
  const opened: Connection[] = [];
  const closed: Client[] = [];
  const normal = callbacks();
  const { origin, pool } = await fixture(callbacks({
    open(conn, identity, loopback) { opened.push(conn); return normal.open(conn, identity, loopback); },
    close(client) { closed.push(client); },
  }));
  const first = new SocketProbe(origin);
  await first.opened.promise;
  await first.next();
  const oversized: OutboundFrame = { sseq: 2, t: 0, epoch: null, ops: ["x".repeat(FANOUT_LIMITS.itemBytes)] };
  expect(() => opened[0]!.send(oversized)).not.toThrow();
  await first.closed.promise;
  expect(closed.length).toBe(1);
  // The first worker's listener was terminated, not restarted. A new WS and HTTP request require worker two.
  const second = new SocketProbe(origin);
  await second.opened.promise;
  expect(JSON.parse(await second.next()).m[0][0]).toBe("ready");
  expect(await (await fetch(`${origin}/still-alive`, { keepalive: false })).text()).toBe("upstream");
  expect(() => opened[1]!.send(oversized)).not.toThrow();
  await second.closed.promise;
  expect(closed.length).toBe(2);
  await pool.stop();
  const rebound = Bun.serve({ hostname: "127.0.0.1", port: pool.port, fetch: () => new Response("rebound") });
  try { expect(await (await fetch(`${origin}/rebound`)).text()).toBe("rebound"); }
  finally { await rebound.stop(true); }
});

test("native close ordering, root callback errors and idempotent stop release every Client once", async () => {
  quiet();
  const connections: Connection[] = [];
  const closed = new Set<Client>();
  let duplicateClose = false;
  const normal = callbacks();
  const { origin, pool } = await fixture(callbacks({
    open(conn, identity, loopback) { connections.push(conn); return normal.open(conn, identity, loopback); },
    message(_client, text) { if (text === "fail-root") throw new Error("root command failed"); },
    close(client) { if (closed.has(client)) duplicateClose = true; closed.add(client); },
  }));
  const ordered = new SocketProbe(origin);
  await ordered.opened.promise;
  await ordered.next();
  connections[0]!.send({ sseq: 2, t: 0, epoch: null, ops: [frameOp("last", "true")] });
  connections[0]!.close(4001, "ORDERED_END");
  expect(JSON.parse(await ordered.next()).m).toEqual([["last", true]]);
  expect((await ordered.closed.promise).code).toBe(4001);
  const failed = new SocketProbe(origin);
  await failed.opened.promise;
  await failed.next();
  failed.socket.send("fail-root");
  await failed.closed.promise;
  const survivor = new SocketProbe(origin);
  await survivor.opened.promise;
  await survivor.next();
  await Promise.all([pool.stop(), pool.stop()]);
  await survivor.closed.promise;
  expect(closed.size).toBe(3);
  expect(duplicateClose).toBe(false);
});

test("MessagePort batches bound retained memory, send one unacknowledged batch, and reject oversized items", async () => {
  const ports = new MessageChannel();
  const arrivals: ((data: unknown) => void)[] = [];
  ports.port2.onmessage = event => arrivals.shift()?.(event.data);
  const arrival = () => {
    const next = Promise.withResolvers<unknown>();
    arrivals.push(next.resolve);
    return next.promise;
  };
  const failed = Promise.withResolvers<Error>();
  const sender = new FanoutChannel<ToRoot, ToWorker>(ports.port1, () => {}, failed.resolve);
  const item: ToWorker = { t: "frame", id: 1, frame: { sseq: 1, t: 0, epoch: null, ops: ["x".repeat(24 * 1024)] } };
  const bytes = fanoutItemBytes(item);
  try {
    let accepted = 0;
    while (sender.send(item)) accepted++;
    expect(accepted).toBe(Math.floor(FANOUT_LIMITS.retainedBytes / bytes));
    expect(sender.retainedBytes).toBe(accepted * bytes);
    const first = await arrival() as Batch<ToWorker>;
    expect(first.sequence).toBe(1);
    expect(first.bytes).toBeLessThanOrEqual(FANOUT_LIMITS.batchBytes);
    expect(first.items.length).toBeGreaterThan(1);
    expect(sender.inFlightBatches).toBe(1);
    // The ACK is withheld: a second batch posted without it would arrive ahead of this marker.
    const marker = arrival();
    ports.port1.postMessage("marker");
    expect(await marker).toBe("marker");
    expect(sender.send({ t: "frame", id: 1, frame: { sseq: 1, t: 0, epoch: null, ops: ["x".repeat(FANOUT_LIMITS.itemBytes)] } })).toBe(false);
    expect(sender.retainedBytes).toBe(accepted * bytes);
    const secondPromise = arrival();
    ports.port2.postMessage({ t: "ack", sequence: first.sequence });
    const second = await secondPromise as Batch<ToWorker>;
    expect(second.sequence).toBe(2);
    expect(sender.retainedBytes).toBe(accepted * bytes - first.bytes);
    expect(sender.inFlightBatches).toBe(1);
    ports.port2.postMessage({ t: "ack", sequence: -1 });
    await failed.promise;
    expect(sender.retainedBytes).toBe(0);
  } finally { sender.close(); ports.port2.close(); }
});

test("both MessagePort directions preserve FIFO across acknowledged singleton and target-size batches", async () => {
  const ports = new MessageChannel();
  const rootReceived: number[] = [], workerReceived: number[] = [];
  const rootDone = Promise.withResolvers<void>(), workerDone = Promise.withResolvers<void>();
  const failures: Error[] = [];
  const root = new FanoutChannel<ToRoot, ToWorker>(ports.port1, items => {
    for (const item of items) rootReceived.push(item.id);
    if (rootReceived.length === 256) rootDone.resolve();
  }, error => failures.push(error));
  const worker = new FanoutChannel<ToWorker, ToRoot>(ports.port2, items => {
    for (const item of items) workerReceived.push(item.id);
    if (workerReceived.length === 256) workerDone.resolve();
  }, error => failures.push(error));
  try {
    for (let id = 0; id < 256; id++) {
      expect(root.send({ t: "frame", id, frame: { sseq: id, t: 0, epoch: null, ops: ["x".repeat(id === 0 ? 200_000 : 2048)] } })).toBe(true);
      expect(worker.send({ t: "message", id, text: "command".repeat(256) })).toBe(true);
    }
    await Promise.all([rootDone.promise, workerDone.promise]);
    const expected = Array.from({ length: 256 }, (_, id) => id);
    expect(rootReceived).toEqual(expected);
    expect(workerReceived).toEqual(expected);
    expect(failures).toEqual([]);
  } finally { root.close(); worker.close(); }
});

test("startup listener errors reject and leave the existing owner and its listener intact", async () => {
  const upstream = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("existing-owner") });
  upstreams.push(upstream);
  await expect(startSocketFanout({
    hostname: "127.0.0.1", port: upstream.port!, upstream: `http://127.0.0.1:${upstream.port}`,
    token: "private", callbacks: callbacks(), workers: 2,
  })).rejects.toBeInstanceOf(Error);
  expect(await (await fetch(`http://127.0.0.1:${upstream.port}/`)).text()).toBe("existing-owner");
});
