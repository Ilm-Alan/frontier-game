// The server: the gateway plus one process per shard (src/server/shard/registry.ts: Ellis Yard, Faraday Station, Sol).
// bun src/server/index.ts [--dev] [--build] [--lan] [--lan-port N] [--port N] [--db PATH] [--static DIR] [--shards=process|inproc]
// --dev enables the dev op and /api/dev/login. --build builds the client while the server boots (not at all when nothing it
// depends on changed since the served build: build/client/stamp.ts) and is ready once both are, serving the last good
// build's packs and bakes (build/client/main.ts `--last-good`); it then rebuilds every asset in the background
// with that client (`--assets`), unless the served ones were already made from these inputs, and swaps the result in when it is done; a tab sees it at its next load.
// A failed build leaves the last good one served. Code changes take effect when the server starts again
// (`bun run server restart`). `bun run server` (tools/server/main.ts) runs it in the background for play.
// Development builds are readable, uncompressed WebGPU; non-dev builds are packaged with automatic WebGL2 fallback.
// A small public host: `bun run build:release`, then `FRONTIER_ORIGIN=https://play.example.com bun src/server/index.ts
// --shards=inproc --port 3000 --static dist --db <a persistent path>` behind an HTTPS reverse proxy with WebSocket upgrades.
// It binds loopback by default; never expose --dev or --lan publicly. Set FRONTIER_CLIENT_IP_HEADER (cf-connecting-ip for a
// Cloudflare Tunnel) so rate limits key on players, only when the proxy always overwrites that header. Keep source maps
// with the release artifacts, never published. A bake-format change publishes client and assets together.
import { X509Certificate } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Subprocess } from "bun";
import type { RunningServer } from "./gateway/http";
import { certificateNames, ensureLanCertificate, lanAddresses, lanLocalName } from "./gateway/lan-tls";
import { GAME_DATABASE, RUN_DIR, TLS_DIR } from "../../build/core/paths";
import { claimPublicPorts } from "./gateway/fanout/ownership";
import { BUILD, TUNING } from "./build";
import { buildInputs, readStamp, type BuildInputs } from "../../build/client/stamp";

const ROOT = join(import.meta.dir, "../..");
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
/** `--name value` or `--name=value`. */
function option(name: string): string | undefined {
  const inline = args.find((arg) => arg.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
}
const dev = flag("dev"), lan = flag("lan");
const hostOption = option("shards") ?? "process";
if (hostOption !== "process" && hostOption !== "inproc") throw new Error("--shards=process or --shards=inproc");
const hosts: "process" | "inproc" = hostOption;
// The served build's directory: the gateway serves it and the shards' processes read their assets from it (server/assets.ts).
const staticOption = option("static");
if (staticOption) process.env.FRONTIER_STATIC_DIR = staticOption;
const port = Number(option("port") ?? process.env.PORT ?? 3000);
const hostname = process.env.FRONTIER_HOST ?? "127.0.0.1";
const requestedLanPort = Number(option("lan-port") ?? 3443);
// This precedes --build and opening the save: a second checkout must do neither.
const publicPorts = await claimPublicPorts(hostname, port, lan ? requestedLanPort : undefined);

let app: RunningServer | undefined;
/**
 * The client build running (build/client/main.ts), in a process group of its own, at lowered priority while it generates:
 * a rebake goes on behind shots and measurements, the server keeps its own priority, and stopping the server stops the
 * build with its generators.
 */
let building: Subprocess | null = null;
let stopping = false;
/** Ends the client build or asset rebuild running, with its generators. */
function stopBuild() {
  if (building?.exitCode === null) {
    try { process.kill(-building.pid, "SIGTERM"); } catch { building.kill(); }
  }
}
async function shutdown() {
  stopping = true;
  stopBuild();
  try { await app?.stop(); }
  finally { await publicPorts.stop(); }
  process.exit(0);
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void shutdown());

/** The published build's id, from the served manifest. */
function servedBuild(): string | undefined {
  try {
    const manifest: unknown = JSON.parse(readFileSync(join(ROOT, "dist/assets/manifest.json"), "utf8"));
    return typeof manifest === "object" && manifest !== null && "build" in manifest && typeof manifest.build === "string" ? manifest.build : undefined;
  } catch { return undefined; }
}

/** The client build under way: the inputs it compared (null when they could not be read) and its end. */
interface ClientBuild { inputs: BuildInputs | null; done: Promise<void> }

/**
 * Serves `dist/` as built from this code, making the client again only for what changed since the served build
 * (build/client/stamp.ts). Resolves once the build is under way, or found unnecessary. It never rejects: a failed build
 * leaves the last good one served.
 */
async function startClientBuild(): Promise<ClientBuild> {
  try {
    const started = performance.now();
    const inputs = await buildInputs(BUILD), served = readStamp(join(ROOT, "dist"));
    if (stopping) return { inputs, done: Promise.resolve() };
    if (served?.identity === inputs.identity && served.assets === inputs.assets) {
      console.log("Client unchanged since the served build: not rebuilt.");
      return { inputs, done: Promise.resolve() };
    }
    const child = building = Bun.spawn([process.execPath, "build/client/main.ts", "--last-good", "--profile", dev ? "development" : "release", "--inputs", JSON.stringify(inputs)], { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"], detached: true });
    const done = child.exited.then(code => {
      if (code === 0) console.log(`Client built in ${((performance.now() - started) / 1000).toFixed(1)} s.`);
      // How it ended tells a build's own error (an exit code, its message above) from a kill (a stop, the OS under memory pressure).
      else console.error(`Client build failed (${child.signalCode ? `killed by ${child.signalCode}` : `exit ${code}`} after ${((performance.now() - started) / 1000).toFixed(1)} s); serving the last good build.`);
    });
    return { inputs, done };
  } catch (error) {
    console.error(`Client build failed: ${error instanceof Error ? error.message : String(error)}; serving the last good build.`);
    return { inputs: null, done: Promise.resolve() };
  }
}

async function launch() {

  const client = flag("build") ? await startClientBuild() : undefined;
  const [{ startServer }, { SHARD_SOURCES }, { shardsFor }, { SHARD_ASSETS }] = await Promise.all([
    import("./gateway/http"), import("./shard/registry"), import("./shard/addresses"), import("./assets"),
  ]);
  // The zone shards read open ground's grids from the served build as they start, and keep them. A shard that
  // started on the last build's grid would walk ground the browsers no longer have, so with such a zone the shards
  // wait for this build (build/client/main.ts `--last-good`) to finish.
  if (client && SHARD_ASSETS.length) await client.done;

  // `--lan` adds HTTPS for other devices on every interface at --lan-port (3443), with a certificate for every current
  // private address and the Bonjour name; this machine keeps plain http://localhost.
  const addresses = lan ? lanAddresses() : [];
  const address = addresses[0];
  const lanTls = lan ? ensureLanCertificate(certificateNames(addresses, lanLocalName()), TLS_DIR) : undefined;

  app = await startServer({
    port,
    hostname,
    publicPorts,
    origin: process.env.FRONTIER_ORIGIN,
    database: option("db") ?? process.env.FRONTIER_DB ?? GAME_DATABASE,
    staticDir: option("static") ?? process.env.FRONTIER_STATIC_DIR,
    privateNetwork: lan || process.env.FRONTIER_PRIVATE_NETWORK === "1",
    lanTls,
    lanPort: requestedLanPort,
    clientAddressHeader: process.env.FRONTIER_CLIENT_IP_HEADER,
    playerLimit: process.env.FRONTIER_PLAYER_LIMIT ? Number(process.env.FRONTIER_PLAYER_LIMIT) : undefined,
    closesAt: process.env.FRONTIER_CLOSES_AT ? Date.parse(process.env.FRONTIER_CLOSES_AT) : undefined,
    dev,
    shards: shardsFor(),
    sources: SHARD_SOURCES,
    hosts,
    build: BUILD,
    tuning: TUNING,
  });
  await client?.done;
  // Stopped while the client built: it is shutting down, not ready.
  if (stopping) return;

  const lanPort = app.lanServer?.port;
  const banner = lan && address
    ? `Frontier\n  this machine    ${app.origin}\n  on your network https://${address}:${lanPort}\n  Bonjour         https://${lanTls!.names.find(name => name.endsWith(".local"))}:${lanPort}\n  CA, trust once per device (docs/TOOLS.md): https://${address}:${lanPort}/frontier-ca.crt SHA-256 ${new X509Certificate(lanTls!.caCertificate).fingerprint256}`
    : `Frontier ${app.origin} (${[...app.gateway.hosts.keys()].join(", ")}; shards ${hosts})`;
  console.log(banner);
  console.log(`FRONTIER_READY ${app.origin}`);

  if (client) rebuildAssets(client.inputs);
}
try { await launch(); }
catch (error) {
  stopBuild();
  try { await app?.stop(); }
  finally { await publicPorts.stop(); }
  throw error;
}

/**
 * What the background rebuild is doing, for `bun run server status` (tools/server/main.ts), in .generated/run/assets-<port>.json:
 * `stale`, each asset it found changed (build/build.ts prints `<id>: stale, rebuilding`); `step`, its last log line.
 */
export interface AssetRebuild {
  phase: "rebuilding" | "current" | "failed";
  started: string;
  finished?: string;
  stale: string[];
  step: string;
  /** The build swapped in (build/client/assets.ts), once current. */
  build?: string;
  /** Current without a rebuild: the served build's packs and bakes were already made from these inputs. */
  unchanged?: boolean;
}

/**
 * Rebuilds every asset with the client just served (build/client/main.ts `--assets`), its output forwarded to this log;
 * not at all when a rebuild already made every one from these inputs (build/client/stamp.ts).
 */
function rebuildAssets(inputs: BuildInputs | null) {
  const file = join(RUN_DIR, `assets-${port}.json`);
  mkdirSync(RUN_DIR, { recursive: true });
  const state: AssetRebuild = { phase: "rebuilding", started: new Date().toISOString(), stale: [], step: "" };
  let written = 0;
  const save = (now = false) => {
    if (!now && Date.now() - written < 1000) return;
    written = Date.now();
    writeFileSync(file, JSON.stringify(state, null, 2));
  };
  const served = readStamp(join(ROOT, "dist"));
  if (inputs && served?.complete && served.assets === inputs.assets) {
    Object.assign(state, { phase: "current", finished: state.started, unchanged: true, build: servedBuild() });
    save(true);
    console.log("Assets current: every pack and bake was made from these inputs.");
    return;
  }
  save(true);
  const child = Bun.spawn([process.execPath, "build/client/main.ts", "--assets", "--profile", dev ? "development" : "release", ...(inputs ? ["--inputs", JSON.stringify(inputs)] : [])], { cwd: ROOT, stdin: "ignore", stdout: "pipe", stderr: "pipe", detached: true });
  building = child;
  const follow = async (stream: ReadableStream<Uint8Array>, out: NodeJS.WriteStream) => {
    const decoder = new TextDecoder();
    let pending = "";
    for await (const chunk of stream) {
      out.write(chunk);
      const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
      pending = lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        state.step = line.length > 200 ? `${line.slice(0, 200)}…` : line;
        state.build = /^Built .*: build ([0-9a-f]+)\.$/.exec(line)?.[1] ?? state.build;
        const stale = /^(\S+): stale, rebuilding$/.exec(line)?.[1];
        if (stale && !state.stale.includes(stale)) state.stale.push(stale);
        save(stale !== undefined);
      }
    }
  };
  void Promise.all([follow(child.stdout, process.stdout), follow(child.stderr, process.stderr), child.exited]).then(([, , code]) => {
    if (stopping) return;
    const minutes = ((Date.now() - Date.parse(state.started)) / 60_000).toFixed(1);
    state.finished = new Date().toISOString();
    if (code === 0) {
      state.phase = "current";
      console.log(`Assets rebuilt in ${minutes} min: ${state.stale.length ? `swapped in ${state.stale.join(", ")}` : "nothing was stale"}.`);
    } else {
      state.phase = "failed";
      console.error(`Asset rebuild failed (${child.signalCode ? `killed by ${child.signalCode}` : `exit ${code}`}) after ${minutes} min; serving the last good build.`);
    }
    save(true);
  });
}
