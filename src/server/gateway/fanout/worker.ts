import type { Server, ServerWebSocket } from "bun";
import { serverFrame } from "../../../shared/protocol/envelope";
import {
  asError, FANOUT_LIMITS, FanoutChannel, PROXY_PEER_HEADER, PROXY_TOKEN_HEADER, PROXY_URL_HEADER, SOCKET_LIMITS,
  type ToRoot, type ToWorker, type WorkerControl, type WorkerInit,
} from "./wire";

// Deliberately no Gateway/content/database runtime imports: this thread only encodes, delivers and proxies.
const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<WorkerInit | { t: "stop" }>) => void) | null;
  postMessage(message: WorkerControl): void;
  close(): void;
};
interface SocketData { id: number; closing: boolean; timer?: Timer }
interface Upgrade {
  resolve(result: Extract<ToWorker, { t: "authorization" }>): void;
  timer: Timer;
  cancel(): void;
  signal: AbortSignal;
}
let server: Server<SocketData> | undefined;
let channel: FanoutChannel<ToWorker, ToRoot> | undefined;
let stopping: Promise<void> | undefined;
let nextId = 0;
const sockets = new Map<number, ServerWebSocket<SocketData>>();
const upgrades = new Map<number, Upgrade>();
const shutdown = new AbortController();

function emit(item: ToRoot): boolean {
  if (stopping) return false;
  if (channel?.send(item)) return true;
  fail(new Error("Socket worker output capacity exceeded"));
  return false;
}
function closeSocket(ws: ServerWebSocket<SocketData>, code: number, reason: string): void {
  if (ws.data.closing) return;
  ws.data.closing = true;
  // Schedule first: native close can synchronously deliver the close callback.
  ws.data.timer = setTimeout(() => { ws.data.timer = undefined; ws.terminate(); }, FANOUT_LIMITS.closeMs);
  ws.data.timer.unref();
  try { ws.close(code, reason); }
  catch { ws.terminate(); }
}
function cancelUpgrade(id: number): void {
  const upgrade = upgrades.get(id);
  if (!upgrade) return;
  upgrades.delete(id);
  clearTimeout(upgrade.timer);
  upgrade.signal.removeEventListener("abort", upgrade.cancel);
  upgrade.resolve({ t: "authorization", id, status: 503, error: "TRY_LATER" });
  emit({ t: "cancel", id });
}
function receive(items: ToWorker[]): void {
  for (const item of items) {
    if (stopping) return;
    switch (item.t) {
      case "authorization": {
        const upgrade = upgrades.get(item.id);
        if (!upgrade) break; // A cancelled Request may already have returned while its reply was in flight.
        upgrades.delete(item.id);
        clearTimeout(upgrade.timer);
        upgrade.signal.removeEventListener("abort", upgrade.cancel);
        upgrade.resolve(item);
        break;
      }
      case "frame": {
        const ws = sockets.get(item.id);
        if (!ws || ws.data.closing) break;
        try {
          const wire = serverFrame(item.frame.sseq, item.frame.t, item.frame.epoch, item.frame.ops);
          const sent = ws.send(wire, true);
          // Bun's -1 means accepted into its send queue, not a dropped frame.
          if (ws.getBufferedAmount() > SOCKET_LIMITS.backpressureLimit) closeSocket(ws, 1013, "BACKPRESSURE");
          else if (sent === 0) closeSocket(ws, 1011, "DELIVERY_FAILED");
        } catch { closeSocket(ws, 1011, "DELIVERY_FAILED"); }
        break;
      }
      case "close": {
        const ws = sockets.get(item.id);
        if (ws) closeSocket(ws, item.code, item.reason);
        break;
      }
    }
  }
}
async function stop(): Promise<void> {
  if (stopping) return stopping;
  // Install before cancelling requests/closing sockets, whose callbacks can synchronously re-enter.
  const done = Promise.withResolvers<void>();
  stopping = done.promise;
  shutdown.abort();
  for (const id of upgrades.keys()) cancelUpgrade(id);
  for (const ws of sockets.values()) closeSocket(ws, 1001, "SERVER_STOPPING");
  const force = setTimeout(() => {
    for (const ws of sockets.values()) ws.terminate();
    void server?.stop(true);
  }, FANOUT_LIMITS.closeMs);
  try { await server?.stop(); }
  finally {
    clearTimeout(force);
    for (const ws of sockets.values()) {
      clearTimeout(ws.data.timer);
      ws.terminate();
    }
    sockets.clear();
    channel?.close();
    scope.postMessage({ t: "stopped" });
    done.resolve();
    scope.close();
  }
}
function fail(error: Error): void {
  if (stopping) return;
  scope.postMessage({ t: "fatal", error: error.message });
  void stop();
}
function start(options: WorkerInit): void {
  channel = new FanoutChannel(options.portChannel, receive, fail);
  server = Bun.serve<SocketData>({
    hostname: options.hostname,
    port: options.port,
    reusePort: true,
    ...(options.tls ? { tls: options.tls } : {}),
    async fetch(req, native) {
      if (stopping) return Response.json({ error: "TRY_LATER" }, { status: 503 });
      const url = new URL(req.url);
      const address = native.requestIP(req)?.address ?? "";
      if (url.pathname === "/ws") {
        if (upgrades.size >= FANOUT_LIMITS.pendingUpgrades) return Response.json({ error: "TRY_LATER" }, { status: 503 });
        if (req.signal.aborted) return new Response(null, { status: 503 });
        const id = ++nextId;
        const reply = Promise.withResolvers<Extract<ToWorker, { t: "authorization" }>>();
        const cancel = () => cancelUpgrade(id);
        const timer = setTimeout(cancel, FANOUT_LIMITS.upgradeMs);
        upgrades.set(id, { resolve: reply.resolve, timer, cancel, signal: req.signal });
        req.signal.addEventListener("abort", cancel, { once: true });
        if (!emit({ t: "authorize", id, url: req.url, method: req.method, headers: [...req.headers], address })) cancelUpgrade(id);
        const authorization = await reply.promise;
        if (authorization.status !== 200) return Response.json({ error: authorization.error }, { status: authorization.status });
        if (stopping || req.signal.aborted) {
          emit({ t: "cancel", id });
          return new Response(null, { status: 503 });
        }
        try {
          if (native.upgrade(req, { data: { id, closing: false } })) return;
        } catch (error) {
          emit({ t: "cancel", id });
          throw error;
        }
        emit({ t: "cancel", id });
        return Response.json({ error: "UPGRADE_REQUIRED" }, { status: 426 });
      }
      const headers = new Headers(req.headers);
      headers.set(PROXY_TOKEN_HEADER, options.token);
      headers.set(PROXY_URL_HEADER, req.url);
      headers.set(PROXY_PEER_HEADER, address);
      const target = new URL(options.upstream);
      target.pathname = url.pathname;
      target.search = url.search;
      try {
        const response = await fetch(target, {
          method: req.method,
          headers,
          body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
          signal: AbortSignal.any([req.signal, shutdown.signal]),
          decompress: false,
          redirect: "manual",
        });
        return response;
      } catch (error) {
        if (!req.signal.aborted && !shutdown.signal.aborted) console.error("Socket worker upstream failed:", asError(error));
        return Response.json({ error: "UPSTREAM_UNAVAILABLE" }, { status: 502 });
      }
    },
    websocket: {
      ...SOCKET_LIMITS,
      open(ws) {
        sockets.set(ws.data.id, ws);
        if (stopping) closeSocket(ws, 1001, "SERVER_STOPPING");
        else emit({ t: "open", id: ws.data.id });
      },
      message(ws, data) {
        if (ws.data.closing || stopping) return;
        emit({ t: "message", id: ws.data.id, text: typeof data === "string" ? data : data.toString() });
      },
      close(ws) {
        if (ws.data.timer) { clearTimeout(ws.data.timer); ws.data.timer = undefined; }
        sockets.delete(ws.data.id);
        emit({ t: "close", id: ws.data.id });
      },
    },
  });
  scope.postMessage({ t: "ready", port: server.port! });
}
scope.onmessage = event => {
  if (event.data.t === "stop") { void stop(); return; }
  if (server || stopping) { fail(new Error("Socket worker initialized twice")); return; }
  try { start(event.data); }
  catch (error) { fail(asError(error)); }
};
