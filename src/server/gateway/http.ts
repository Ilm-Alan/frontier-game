// The gateway's HTTP side: the client build (hashed names served immutable, zstd or gzip, ETag, CSP), the auth API,
// feedback reports (feedback.ts) and the WebSocket endpoint. Starts the store, the analytics store (analytics/store.ts,
// flushed each second), the gateway and its shard hosts.
import type { Server, ServerWebSocket } from "bun";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { normalizeAssetBase, parseAssetManifest } from "../../engine/assets";
import { FEEDBACK_BODY_MAX } from "../../shared/feedback";
import { isRecord, serverFrame } from "../../shared/protocol/envelope";
import type { ShardAddress } from "../../shared/protocol/entities";
import { InProcessHost } from "../shard/host";
import { ProcessHost } from "../shard/process-host";
import type { ShardSource } from "../shard/registry";
import { openStore } from "../save/native";
import { exportCaptain } from "../save/portable";
import { DurableDelivery } from "../persistence/delivery";
import { acquireDatabaseOwnership } from "../persistence/ownership";
import { startPersistenceOwner, type PersistenceOwner } from "../persistence/owner";
import { connectPersistence } from "../persistence/replica";
import type { PersistenceReplica } from "../persistence/types";
import { Accounts, AuthError, sessionDigest, type HashCost, type SessionIdentity } from "./accounts";
import { FeedbackError, FeedbackStore, feedbackDatabase, readSubmission, serverVersion } from "./feedback";
import { AnalyticsStore, analyticsDatabase } from "../analytics/store";
import { Gateway, type Client, type Connection, type HostFactory } from "./gateway";
import type { LanCertificate } from "./lan-tls";
import { startSocketFanout, type SocketFanout } from "./fanout/pool";
import { PROXY_PEER_HEADER, PROXY_TOKEN_HEADER, PROXY_URL_HEADER, SOCKET_LIMITS } from "./fanout/wire";
import { claimPublicPorts, type PublicPorts } from "./fanout/ownership";

interface ServerOptions {
  port?: number;
  hostname?: string;
  /** The public origin (FRONTIER_ORIGIN); defaults to http://localhost:<port>. */
  origin?: string;
  database: string;
  staticDir?: string;
  /**
   * Derive same-origin checks from the private Host under a trusted-network opt-in. `--lan` also supplies TLS.
   * Without TLS, the explicit FRONTIER_PRIVATE_NETWORK opt-in still permits HTTP bearer cookies on a closed LAN.
   */
  privateNetwork?: boolean;
  /** `--lan`: HTTPS for other devices on every interface at `lanPort` (its local authority, certificate and names). */
  lanTls?: LanCertificate;
  lanPort?: number;
  /**
   * The header a reverse proxy on this machine sets to the client's address (FRONTIER_CLIENT_IP_HEADER, e.g.
   * `cf-connecting-ip` for a Cloudflare Tunnel). Read only from a loopback peer: rate limits then key on each player
   * instead of the proxy, and a forwarded request never counts as this machine.
   */
  clientAddressHeader?: string;
  /** Dev and sandbox powers, the `dev` op, and `/api/dev/login`. */
  dev?: boolean;
  shards: readonly ShardAddress[];
  sources: Readonly<Record<ShardAddress["kind"], ShardSource>>;
  /** `process`: one child process per shard (the default); `inproc`: every shard in this process. */
  hosts: "process" | "inproc";
  hashCost?: HashCost;
  playerLimit?: number;
  closesAt?: number;
  /**
   * The source and content identity, and the tuning (content and shared rules) identity (src/server/build.ts), stamped
   * on the analytics run; null outside the server entry.
   */
  build?: string;
  tuning?: string;
  /** Entry points can claim before building; other callers are claimed automatically. */
  publicPorts?: PublicPorts;
}
export interface ServerEndpoint { readonly port: number }
export interface RunningServer {
  /** The plain HTTP server on `hostname` (loopback by default). */
  server: ServerEndpoint;
  /** With `lanTls`, the HTTPS server for other devices. */
  lanServer?: ServerEndpoint;
  gateway: Gateway;
  accounts: Accounts;
  /** The reports file (feedback.ts), beside the database. */
  feedback: FeedbackStore;
  origin: string;
  stop(): Promise<void>;
}
type SocketData = { identity: SessionIdentity; client: Client | null; loopback: boolean };

/** Uses the transport peer, never the request's Host or forwarding headers. Unknown peers fail closed. */
export function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  const ip = address.toLowerCase();
  return ip === "::1" || ip === "0:0:0:0:0:0:0:1" ||
    /^(?:::ffff:)?127(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(ip) &&
    ip.replace(/^::ffff:/, "").split(".").every(part => Number(part) <= 255);
}

// Loopback and the RFC 1918 private ranges: whether an opt-in LAN server may accept the address the player reached.
const PRIVATE_HOST = /^(?:localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/;
const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
// The bundled OFL variable fonts are inlined into the stylesheet as data URLs.
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "font-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
/** The auth API's largest body; only a feedback report is allowed more (FEEDBACK_BODY_MAX). */
const AUTH_BODY_MAX = 8192;

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  if (options.playerLimit !== undefined && (!Number.isSafeInteger(options.playerLimit) || options.playerLimit < 1))
    throw new Error("FRONTIER_PLAYER_LIMIT must be a positive integer");
  if (options.closesAt !== undefined && !Number.isFinite(options.closesAt))
    throw new Error("FRONTIER_CLOSES_AT must be an ISO date");
  const ports = options.publicPorts ?? await claimPublicPorts(options.hostname ?? "127.0.0.1", options.port ?? 3000,
    options.lanTls ? options.lanPort ?? 3443 : undefined);
  const releases: (() => void)[] = [];
  const releaseDatabases = () => { for (const release of releases.splice(0).reverse()) release(); };
  try {
    if (ports.http.hostname !== (options.hostname ?? "127.0.0.1") ||
      (options.port !== 0 && ports.http.port !== (options.port ?? 3000)) ||
      !!ports.https !== !!options.lanTls ||
      (ports.https && (ports.https.hostname !== "0.0.0.0" ||
        (options.lanPort !== 0 && ports.https.port !== (options.lanPort ?? 3443)))))
      throw new Error("Public port claims do not match server options");
    releases.push(acquireDatabaseOwnership(options.database));
    releases.push(acquireDatabaseOwnership(feedbackDatabase(options.database)));
    releases.push(acquireDatabaseOwnership(analyticsDatabase(options.database)));
    const app = await startOwnedServer(options, ports);
    const stop = app.stop;
    app.stop = async () => {
      try { await stop(); }
      finally { try { await ports.stop(); } finally { releaseDatabases(); } }
    };
    return app;
  } catch (error) {
    try { await ports.stop(); } finally { releaseDatabases(); }
    throw error;
  }
}

async function startOwnedServer(options: ServerOptions, ports: PublicPorts): Promise<RunningServer> {
  const privateNetwork = options.privateNetwork ?? false;
  const hostname = options.hostname ?? "127.0.0.1";
  const lanScheme = options.lanTls ? "https" : "http";

  const derivedLanOrigin = privateNetwork && (hostname === "0.0.0.0" || PRIVATE_HOST.test(hostname));
  if (hostname !== "127.0.0.1" && !privateNetwork && !options.origin?.startsWith("https://"))
    throw new Error("A non-loopback server requires FRONTIER_ORIGIN with HTTPS, or --lan for a trusted LAN.");
  if (options.origin && !options.origin.startsWith("https://") && !privateNetwork && !/^http:\/\/localhost:\d+$/.test(options.origin))
    throw new Error("Use HTTPS, or http://localhost:PORT for local development; --lan supplies HTTPS on a trusted LAN.");
  if (privateNetwork && !options.origin && !derivedLanOrigin)
    throw new Error("--lan needs FRONTIER_ORIGIN, or a private bind address so the origin can be derived per request.");

  const bootstrap = openStore(options.database, [...new Set(options.shards.flatMap((a) => options.sources[a.kind].module.schema))]);
  let persistence: PersistenceOwner | undefined;
  let replica: PersistenceReplica | undefined;
  if (options.hosts !== "inproc") {
    bootstrap.close();
    try {
      persistence = await startPersistenceOwner(options.database);
      replica = await connectPersistence(persistence.socketPath, "gateway");
    } catch (error) {
      await persistence?.stop();
      throw error;
    }
  }
  const db = replica?.db ?? bootstrap;
  let accounts: Accounts;
  try { accounts = new Accounts(db, options.hashCost, replica ? () => replica!.flush() : undefined); }
  catch (error) { await closeStore(); throw error; }
  async function closeStore() {
    try { await replica?.flush(); }
    finally {
      try { if (replica) replica.close(); else db.close(); }
      finally { await persistence?.stop(); }
    }
  }
  const version = serverVersion(resolve(import.meta.dir, "../../.."));
  let feedback: FeedbackStore;
  try { feedback = new FeedbackStore(feedbackDatabase(options.database), Date.now, version); }
  catch (error) {
    try { await accounts.drain(); } finally { await closeStore(); }
    throw error;
  }
  let analytics: AnalyticsStore;
  try {
    analytics = new AnalyticsStore(analyticsDatabase(options.database),
      { build: options.build ?? null, tuning: options.tuning ?? null, version, dev: !!options.dev });
  } catch (error) {
    feedback.close();
    try { await accounts.drain(); } finally { await closeStore(); }
    throw error;
  }
  // The server clock is monotonic; child processes measure their own offset against it at startup.
  const startedAt = performance.now();
  const now = () => performance.now() - startedAt;
  const createHost: HostFactory = (address, receive, onExit) => options.hosts === "inproc"
    ? new InProcessHost(address, options.sources[address.kind].module, { db, dev: !!options.dev, now, autoTick: true }, receive)
    : new ProcessHost(address, { modulePath: options.sources[address.kind].path, persistencePath: persistence!.socketPath, dev: !!options.dev },
      receive, (host) => onExit(host), { gatewayStore: replica!, now });
  let gateway!: Gateway;
  try {
    gateway = new Gateway({ db, dev: !!options.dev, now, shards: options.shards, createHost, analytics,
      playerLimit: options.playerLimit, closesAt: options.closesAt });
    await gateway.ready();
  } catch (error) {
    try { await gateway?.stop(); await accounts.drain(); }
    finally { try { await closeStore(); } finally { feedback.close(); analytics.close(); } }
    throw error;
  }
  const housekeeping = setInterval(() => {
    gateway.tick(now(), () => accounts.takeRevoked());
    accounts.sweep();
    if (replica?.hasPending) void replica.flush().catch(error => console.error("Gateway persistence failed:", error));
    analytics.flush();
  }, 1000);

  let origin = options.origin ?? "";
  const allowedOrigins = new Set<string>(origin ? [origin] : []);
  // An explicit origin always matches. Under the LAN opt-in the browser's Origin is also accepted when it equals the
  // private address this request reached: the browser sets Origin, so another site cannot forge it.
  const originAllowed = (req: Request) => {
    const header = req.headers.get("origin");
    if (!header) return false;
    if (allowedOrigins.has(header)) return true;
    if (!privateNetwork) return false;
    const host = req.headers.get("host");
    const name = host?.replace(/:\d+$/, "").replace(/^\[(.*)\]$/, "$1");
    return !!host && !!name && (options.lanTls ? options.lanTls.names.includes(name) : PRIVATE_HOST.test(name)) &&
      header === `${lanScheme}://${host}`;
  };

  const insecure = (req: Request) => !req.url.startsWith("https:") &&
    ((/^http:\/\/localhost:\d+$/.test(origin) && hostname === "127.0.0.1") || (privateNetwork && !origin.startsWith("https://")));
  const cookieName = (req: Request) => insecure(req) ? "frontier_local_session" : "__Host-frontier_session";
  const cookieSecret = (req: Request) => req.headers.get("cookie")?.split(";").map((s) => s.trim())
    .find((s) => s.startsWith(cookieName(req) + "="))?.slice(cookieName(req).length + 1);
  const cookie = (req: Request, secret: string, expires = false) =>
    `${cookieName(req)}=${secret}; Path=/; HttpOnly; ${insecure(req) ? "" : "Secure; "}SameSite=Strict; Max-Age=${expires ? 0 : 2592000}`;
  const threaded = options.hosts !== "inproc", proxyToken = randomUUID();
  const fronts: SocketFanout[] = [];
  let nativeServer: Server<SocketData> | undefined, nativeLanServer: Server<SocketData> | undefined;
  let server!: ServerEndpoint, lanServer: ServerEndpoint | undefined;
  let stopping: Promise<void> | undefined;
  const clientHeader = options.clientAddressHeader?.toLowerCase();
  /**
   * Who sent `req` over the transport `peer`: the player's address, and whether it is this machine. A request a local
   * proxy forwarded (it carries `clientHeader`) is the address the proxy names, and never this machine.
   */
  const sender = (req: Request, peer: string) => {
    const forwarded = clientHeader && isLoopback(peer) ? req.headers.get(clientHeader)?.trim() : undefined;
    return forwarded ? { address: forwarded, local: false } : { address: peer, local: isLoopback(peer) };
  };

  const closed = () => options.closesAt !== undefined && Date.now() >= options.closesAt;
  const full = (id: string) => !closed() && !gateway.admits(id);
  const authorizeSocket = (req: Request, peer: string) => {
    if (!originAllowed(req)) return { status: 403 as const, error: "INVALID_ORIGIN" };
    if (closed()) return { status: 503 as const, error: "CLOSED" };
    const identity = accounts.authenticate(cookieSecret(req));
    if (identity && full(identity.characterId)) return { status: 503 as const, error: "FULL" };
    return identity ? { identity, loopback: sender(req, peer).local } : { status: 401 as const, error: "INVALID_CREDENTIALS" };
  };
  const durableConnection = (connection: Connection): Connection => {
    if (!replica) return connection;
    const delivery = new DurableDelivery(replica, frame => connection.send(frame), error => {
      console.error("Durable gateway output failed:", error);
      connection.close(1011, "PERSISTENCE_FAILED");
    });
    return {
      send: frame => delivery.send(frame),
      close: (code, reason) => delivery.close(() => connection.close(code, reason)),
    };
  };
  async function stop() {
    return stopping ??= (async () => {
      clearInterval(housekeeping);
      try { await gateway.stop(); }
      finally {
        const closed = await Promise.allSettled([
          ...fronts.map(front => front.stop()), nativeServer?.stop(true), nativeLanServer?.stop(true),
        ]);
        try { await accounts.drain(); }
        finally { try { await closeStore(); } finally { feedback.close(); analytics.close(); } }
        for (const result of closed) if (result.status === "rejected") throw result.reason;
      }
    })();
  }
  /** One listener; the HTTP one and the LAN's HTTPS one answer alike. */
  const serve = (port: number, at: string, tls?: { key: string; cert: string }) => Bun.serve<SocketData>({
    port,
    hostname: at,
    ...(tls ? { tls } : {}),
    // The largest body is a feedback report; `api` holds auth routes to AUTH_BODY_MAX.
    maxRequestBodySize: FEEDBACK_BODY_MAX,
    async fetch(req, server) {
      let address = server.requestIP(req)?.address ?? "";
      if (threaded) {
        if (req.headers.get(PROXY_TOKEN_HEADER) !== proxyToken) return json({ error: "INVALID_PROXY" }, 403);
        const original = req.headers.get(PROXY_URL_HEADER), peer = req.headers.get(PROXY_PEER_HEADER);
        if (!original || !peer) return json({ error: "INVALID_PROXY" }, 403);
        let publicUrl: URL;
        try { publicUrl = new URL(original); } catch { return json({ error: "INVALID_PROXY" }, 403); }
        const upstream = new URL(req.url);
        if (!["http:", "https:"].includes(publicUrl.protocol) || publicUrl.username || publicUrl.password ||
          publicUrl.pathname !== upstream.pathname || publicUrl.search !== upstream.search)
          return json({ error: "INVALID_PROXY" }, 403);
        const headers = new Headers(req.headers);
        headers.delete(PROXY_TOKEN_HEADER); headers.delete(PROXY_URL_HEADER); headers.delete(PROXY_PEER_HEADER);
        headers.set("host", publicUrl.host);
        req = new Request(publicUrl, { method: req.method, headers, signal: req.signal,
          ...(req.method === "GET" || req.method === "HEAD" ? {} : { body: req.body }) });
        address = peer;
      }
      const url = new URL(req.url);
      if (url.pathname === "/api/health") return json({ ok: true, shards: [...gateway.hosts.keys()] });
      if (options.lanTls && url.pathname === "/frontier-ca.crt" && (req.method === "GET" || req.method === "HEAD"))
        return new Response(req.method === "HEAD" ? null : options.lanTls.caCertificate, { headers: {
          "Content-Type": "application/x-x509-ca-cert",
          "Content-Disposition": 'attachment; filename="frontier-ca.crt"',
          "Cache-Control": "no-store",
        } });
      if (url.pathname === "/api/play") {
        const fullForVisitor = full("") && full(accounts.authenticate(cookieSecret(req))?.characterId ?? "");
        return json({ online: !closed(), closesAt: options.closesAt, full: fullForVisitor });
      }
      if (closed() && (url.pathname === "/ws" || url.pathname.startsWith("/api/"))) return json({ error: "CLOSED" }, 503);
      if (url.pathname === "/ws") {
        const authorized = authorizeSocket(req, address);
        if ("error" in authorized) return json({ error: authorized.error }, authorized.status);
        if (!threaded && server.upgrade(req, { data: { ...authorized, client: null } })) return;
        return json({ error: "UPGRADE_REQUIRED" }, 426);
      }
      if (url.pathname === "/api/session" && req.method === "GET") {
        // An anonymous probe is an answer, not an error. The account username identifies restoration; the
        // character's saved shard (null before its first arrival) tells the client what to prefetch.
        const identity = accounts.authenticate(cookieSecret(req));
        if (identity && full(identity.characterId)) return json({ error: "FULL" }, 503);
        const saved = identity ? db.query<{ username: string; shard: string | null }, [string]>(
          "SELECT a.username_key AS username, c.shard FROM accounts a JOIN characters c ON c.account_id = a.id WHERE c.id = ?",
        ).get(identity.characterId) : null;
        return json({ accountId: identity?.accountId ?? null, name: identity?.name ?? null, username: saved?.username ?? null, shard: saved?.shard ?? null });
      }
      if (url.pathname.startsWith("/api/")) return api(req, url, sender(req, address));
      if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
      return staticFile(req, url, options.staticDir ?? "dist");
    },
    websocket: {
      ...SOCKET_LIMITS,
      open(ws: ServerWebSocket<SocketData>) {
        const terminate = (code: number, reason: string) => {
          ws.close(code, reason);
          // Bound the closing handshake: a replaced or expired peer must not keep a live connection.
          setTimeout(() => ws.terminate(), 100).unref();
        };
        ws.data.client = gateway.open(durableConnection({
          send: frame => { ws.send(serverFrame(frame.sseq, frame.t, frame.epoch, frame.ops), true); },
          close: terminate,
        }), ws.data.identity, ws.data.loopback);
      },
      message(ws, data) {
        if (ws.data.client) gateway.message(ws.data.client, typeof data === "string" ? data : data.toString());
      },
      close(ws) {
        if (ws.data.client) gateway.close(ws.data.client);
      },
    },
  });
  try {
    if (threaded) {
      nativeServer = serve(0, "127.0.0.1");
      const callbacks = {
        authorize: authorizeSocket,
        open: (connection: Connection, identity: SessionIdentity, loopback: boolean) => gateway.open(durableConnection(connection), identity, loopback),
        message: (client: Client, text: string) => gateway.message(client, text),
        close: (client: Client) => gateway.close(client),
      };
      const upstream = `http://127.0.0.1:${nativeServer.port}`;
      const front = await startSocketFanout({ hostname, port: ports.http.port, claim: ports.http, upstream, token: proxyToken, callbacks });
      fronts.push(front); server = front;
      if (options.lanTls) {
        const lan = await startSocketFanout({ hostname: "0.0.0.0", port: ports.https!.port, claim: ports.https, upstream, token: proxyToken,
          tls: { key: options.lanTls.key, cert: options.lanTls.cert }, callbacks });
        fronts.push(lan); lanServer = lan;
      }
    } else {
      await ports.http.activate(hostname, ports.http.port);
      nativeServer = serve(ports.http.port, hostname);
      server = { port: nativeServer.port! };
      if (options.lanTls) {
        await ports.https!.activate("0.0.0.0", ports.https!.port);
        nativeLanServer = serve(ports.https!.port, "0.0.0.0", { key: options.lanTls.key, cert: options.lanTls.cert });
        lanServer = { port: nativeLanServer.port! };
      }
    }
    origin ||= `http://localhost:${server.port}`;
    allowedOrigins.add(origin);
    if (hostname === "127.0.0.1" && origin === `http://localhost:${server.port}`) allowedOrigins.add(`http://127.0.0.1:${server.port}`);
  } catch (error) { await stop(); throw error; }

  async function api(req: Request, url: URL, from: { address: string; local: boolean }): Promise<Response> {
    if (req.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);
    if (!originAllowed(req)) return json({ error: "INVALID_ORIGIN" }, 403);
    const replaced = cookieSecret(req);
    if (url.pathname === "/api/export") {
      const identity = accounts.authenticate(replaced);
      if (!identity) return json({ error: "INVALID_CREDENTIALS" }, 401);
      return json(exportCaptain(db, identity.characterId));
    }
    if (url.pathname === "/api/logout") {
      if (replaced) {
        accounts.revoke(replaced);
        await replica?.flush();
        gateway.expire(sessionDigest(replaced));
      }
      return new Response(null, { status: 204, headers: { "Set-Cookie": cookie(req, "", true) } });
    }
    const route = url.pathname === "/api/register" ? "register" : url.pathname === "/api/login" ? "login"
      : url.pathname === "/api/username-availability" ? "username" : url.pathname === "/api/dev/login" && options.dev && from.local ? "dev"
      : url.pathname === "/api/feedback" ? "feedback" : null;
    if (!route) return json({ error: "NOT_FOUND" }, 404);
    if (route === "feedback") return report(req, replaced);
    if (route === "register" && full("")) return json({ error: "TRY_LATER" }, 503);
    if (Number(req.headers.get("content-length") ?? 0) > AUTH_BODY_MAX) return json({ error: "TOO_LARGE" }, 413);
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      body = null;
    }
    const keys = [`ip:${from.address}`];
    if (isRecord(body) && typeof body.username === "string") keys.push(`user:${body.username.toLowerCase().slice(0, 32)}`);
    try {
      accounts.checkRate(keys);
      if (route === "username") return json({ available: accounts.usernameAvailable(isRecord(body) ? body.username : null) });
      const outcome = route === "register" ? { secret: (await accounts.register(body, replaced, req.signal)).secret, status: 201, created: true }
        : route === "login" ? { secret: await accounts.login(body, replaced, req.signal), status: 200, created: false }
        : { ...(await accounts.devLogin(isRecord(body) ? body.name : null, replaced, req.signal)), status: 200 };
      // The browser's previous session is over: its sockets go with it.
      if (replaced) gateway.expire(sessionDigest(replaced));
      const { accountId } = accounts.authenticate(outcome.secret)!;
      return json({ ok: true, accountId, ...(route === "dev" ? { created: outcome.created } : {}) }, outcome.status,
        { "Set-Cookie": cookie(req, outcome.secret) });
    } catch (error) {
      if (req.signal.aborted) return json({ error: "REQUEST_CANCELLED" }, 499);
      if (!(error instanceof AuthError)) {
        console.error("Authentication failed:", error);
        return json({ error: "SERVER_ERROR" }, 500);
      }
      if (error.status < 500 && error.status !== 429) accounts.recordFailure(keys);
      return json({ error: error.code }, error.status, error.status === 429 ? { "Retry-After": "60" } : error.status === 503 ? { "Retry-After": "1" } : {});
    }
  }

  /** `POST /api/feedback` (feedback.ts): a signed-in player's report, stored as theirs. 201 `{ ok, id }`. */
  async function report(req: Request, secret: string | undefined): Promise<Response> {
    const identity = accounts.authenticate(secret);
    if (!identity) return json({ error: "INVALID_CREDENTIALS" }, 401);
    try {
      const id = feedback.submit(identity, await readSubmission(req));
      return json({ ok: true, id }, 201);
    } catch (error) {
      if (!(error instanceof FeedbackError)) {
        console.error("Feedback failed:", error);
        return json({ error: "SERVER_ERROR" }, 500);
      }
      return json({ error: error.code }, error.status, error.retryAfterS ? { "Retry-After": String(error.retryAfterS) } : {});
    }
  }

  return {
    server, lanServer, gateway, accounts, feedback, origin, stop,
  };
}

/** Codings the build precompresses (build/client/assets.ts), in the server's order of preference, with their suffixes. */
const CODINGS = [["zstd", ".zst"], ["gzip", ".gz"]] as const;
/** A content-hashed file (build/client/assets.ts): its bytes never change under its name. */
const HASHED = /\.([0-9a-f]{8})\.[a-z0-9]+$/;
/** Strong ETags of the unhashed files (index.html, the manifest), by path, size and mtime. */
const contentTags = new Map<string, { key: string; tag: string }>();

/** The codings `accept-encoding` allows (any with q > 0). */
function acceptedCodings(header: string | null): Set<string> {
  const accepted = new Set<string>();
  for (const entry of header?.split(",") ?? []) {
    const [coding, ...parameters] = entry.split(";");
    const quality = parameters.find((parameter) => /^\s*q\s*=/i.test(parameter));
    const match = quality ? /^\s*q\s*=\s*(0(?:\.\d+)?|1(?:\.0+)?)\s*$/i.exec(quality) : null;
    if (!quality || (match !== null && Number(match[1]) > 0)) accepted.add(coding!.trim().toLowerCase());
  }
  return accepted;
}

/**
 * The client build: index, bundle, styles, packs, bakes, KTX2, WebP, Opus, the sky's star catalogue (.bin) and
 * manifests. Hashed names are immutable for a year; index.html and the manifest revalidate (`no-cache`) on a strong ETag.
 */
async function staticFile(req: Request, url: URL, root: string): Promise<Response> {
  const asset = /^\/assets\/(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9_.-]*\.(?:pack|bake|charts|ktx2|bin|webp|png|opus|json|js|wasm)$/.test(url.pathname) &&
    !url.pathname.includes("..");
  const filename = asset ? url.pathname.slice(1) : url.pathname === "/" ? "index.html"
    : url.pathname === "/offline.js" ? "offline.js"
    : /^\/main(?:\.[0-9a-f]{8})?\.(?:js|css)$/.test(url.pathname) ? url.pathname.slice(1) : null;
  // A miss is never cached: a CDN keeping one would serve a hashed name's 404 after its file is published.
  const missing = { "Cache-Control": "no-store" };
  if (!filename) return new Response("Not found", { status: 404, headers: missing });
  const file = Bun.file(`${root}/${filename}`);
  if (!(await file.exists())) return new Response(asset ? "Not found" : "Run bun run build first.", { status: asset ? 404 : 503, headers: missing });
  const accepted = acceptedCodings(req.headers.get("accept-encoding"));
  let body = file, coding: string | null = null;
  if (/\.(?:html|js|css|pack|bake|charts|ktx2|bin|json)$/.test(filename))
    for (const [name, suffix] of CODINGS) {
      const candidate = Bun.file(`${root}/${filename}${suffix}`);
      if (accepted.has(name) && await candidate.exists()) {
        body = candidate;
        coding = name;
        break;
      }
    }
  const hashed = HASHED.exec(filename)?.[1];
  let tag = hashed;
  if (!tag) {
    const key = `${body.size}-${body.lastModified}`, known = contentTags.get(body.name!);
    tag = known?.key === key ? known.tag : new Bun.CryptoHasher("sha256").update(await body.arrayBuffer()).digest("hex").slice(0, 16);
    contentTags.set(body.name!, { key, tag });
  }
  const etag = `"${tag}${coding ? `-${coding}` : ""}"`;
  const notModified = req.headers.get("if-none-match")?.split(",").some((candidate) => {
    const t = candidate.trim();
    return t === "*" || t === etag;
  }) ?? false;
  let policy = CSP;
  if (filename === "index.html") {
    const manifestFile = Bun.file(`${root}/assets/manifest.json`);
    if (await manifestFile.exists()) {
      try {
        const value: unknown = await manifestFile.json();
        const manifest = parseAssetManifest(value);
        if (!manifest.identity && manifest.assetBase) {
          const origin = new URL(normalizeAssetBase(manifest.assetBase)).origin;
          policy = CSP.replace("img-src 'self'", `img-src 'self' ${origin}`)
            .replace("connect-src 'self'", `connect-src 'self' ${origin}`) + `; media-src 'self' ${origin}`;
        }
      } catch (error) {
        console.error("Asset manifest failed:", error);
        return new Response("Invalid asset manifest", { status: 500, headers: { "Cache-Control": "no-store" } });
      }
    }
  }
  return new Response(notModified || req.method === "HEAD" ? null : body, {
    status: notModified ? 304 : 200,
    headers: {
      ETag: etag,
      "Content-Type": /\.(?:pack|bake|bin)$/.test(filename) ? "application/octet-stream" : filename.endsWith(".ktx2") ? "image/ktx2" : file.type,
      ...(!notModified ? { "Content-Length": String(body.size) } : {}),
      ...(coding ? { "Content-Encoding": coding } : {}),
      Vary: "Accept-Encoding",
      "Cache-Control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": policy,
    },
  });
}

/**
 * An asset-only origin, including precompressed siblings. Upload the complete dist/assets tree (current AND retired
 * bodies) before switching the first-party page/manifest. A plain object bucket does not negotiate these siblings.
 * `assetBase` is the same root used at publication; `origin` is the one first-party browser origin allowed by CORS.
 */
export function startAssetServer(options: {
  staticDir: string; assetBase: string; origin: string; port?: number; hostname?: string;
}): Server<undefined> {
  const base = new URL(normalizeAssetBase(options.assetBase));
  const originURL = new URL(normalizeAssetBase(options.origin));
  if (originURL.pathname !== "/") throw new Error("Asset CORS origin must not include a path");
  const origin = originURL.origin, prefix = `${base.pathname}assets/`;
  return Bun.serve({
    port: options.port ?? 3001, hostname: options.hostname ?? "127.0.0.1",
    async fetch(req) {
      if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
      const url = new URL(req.url);
      if (!url.pathname.startsWith(prefix) || !HASHED.test(url.pathname))
        return new Response("Not found", { status: 404 });
      url.pathname = `/assets/${url.pathname.slice(prefix.length)}`;
      const response = await staticFile(req, url, options.staticDir);
      response.headers.set("Access-Control-Allow-Origin", origin);
      response.headers.set("Timing-Allow-Origin", origin);
      response.headers.set("Access-Control-Expose-Headers", "Content-Encoding, ETag");
      return response;
    },
  });
}

