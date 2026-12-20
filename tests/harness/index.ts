// The test harness: the gateway and shards in this process on a controllable clock, with
// scripted clients that speak the real protocol. A gameplay test runs in milliseconds:
//
// const h = await startHarness({ modules: { ZONE: zone } });
// const ada = await h.newPlayer("Ada"); // registered, connected, session_ready received
// ada.command("chat_send", { channel: "LOCAL", message: "hi" }); // → CommandResult
// h.advance(500); // five 10 Hz shard ticks
// ada.take("chat_broadcast"); // the next unconsumed event of that op (throws if none)
// ada.sees("Bo") // a replicated entity in Ada's view
// await h.stop;
//
// `startGame()` (game.ts) does the same with the real zone and system shards.
import type { Database } from "bun:sqlite";
import { DEFAULT_COLOURS } from "../../src/shared/suit";
import type { ShardAddress } from "../../src/shared/protocol/entities";
import { shardKey, TICK_MS } from "../../src/shared/protocol/entities";
import { Accounts, type SessionIdentity } from "../../src/server/gateway/accounts";
import { Gateway } from "../../src/server/gateway/gateway";
import type { Shard, ShardModule } from "../../src/server/shard/api";
import { InProcessHost } from "../../src/server/shard/host";
import { openStore } from "../../src/server/save/native";
import { shardsFor } from "../../src/server/shard/addresses";
import type { AnalyticsStore } from "../../src/server/analytics/store";
import { ScriptedClient } from "./client";

export { ScriptedClient };
export interface HarnessOptions {
  /** The module for each shard kind in `shards`. */
  modules: Partial<Record<ShardAddress["kind"], ShardModule>>;
  /** The shards to run, the first being where new characters start (default FARADAY_STATION and every Sol region). */
  shards?: readonly ShardAddress[];
  /** `--dev` powers: the `dev` op (default true). */
  dev?: boolean;
  /** A database file (default in memory). */
  database?: string;
  /** Initial uptime and epoch milliseconds; independent clocks allow deterministic full-server restarts. */
  uptimeMs?: number;
  wallTimeMs?: number;
  /** Where the gateway records play (none by default). */
  analytics?: AnalyticsStore;
}
interface NewPlayer {
  username?: string;
  password?: string;
  /** The suit colours sent at creation (DEFAULT_COLOURS unless given; anything, to test refusals). */
  colours?: unknown;
}
/** argon2id at its cheapest: registering in a test takes milliseconds. */
const TEST_HASH = { memoryCost: 64, timeCost: 1 };
/** Faraday's stub zone and Earth's region: most space tests never leave Earth, and every other region ticks for nothing. */
const DEFAULT_SHARDS: readonly ShardAddress[] = [{ kind: "ZONE", id: "FARADAY_STATION" }, ...shardsFor().filter(address => address.kind === "SYSTEM" && address.region === "EARTH")];
/** Faraday's stub zone and every region, for tests that Warp, tow or hand off between regions. */
export const ALL_REGIONS: readonly ShardAddress[] = [{ kind: "ZONE", id: "FARADAY_STATION" }, ...shardsFor().filter(address => address.kind === "SYSTEM")];

export class Harness {
  /** The server clock (ms): moves only with `advance`. */
  clock: number;
  /** Persistence clock: advances with online simulation time, independently of a new instance's uptime. */
  wallClock: number;
  readonly db: Database;
  readonly accounts: Accounts;
  readonly gateway: Gateway;
  private readonly hosts = new Map<string, InProcessHost>();
  private readonly clients = new Set<ScriptedClient>();
  constructor(options: HarnessOptions) {
    this.clock = options.uptimeMs ?? 1000;
    this.wallClock = options.wallTimeMs ?? 1_700_000_000_000;
    const shards = options.shards ?? DEFAULT_SHARDS;
    const module = (kind: ShardAddress["kind"]) => options.modules[kind] ?? fail(`no module for ${kind} shards`);
    this.db = openStore(options.database ?? ":memory:", [...new Set(shards.flatMap((a) => module(a.kind).schema))]);
    this.accounts = new Accounts(this.db, TEST_HASH);
    const now = () => this.clock;
    this.gateway = new Gateway({
      db: this.db, dev: options.dev ?? true, now, shards, analytics: options.analytics,
      createHost: (address, receive) => {
        const host = new InProcessHost(address, module(address.kind), { db: this.db, dev: options.dev ?? true, now,
          wallNow: () => this.wallNow(), autoTick: false }, receive);
        this.hosts.set(host.key, host);
        return host;
      },
    });
  }
  now() {
    return this.clock;
  }
  wallNow() {
    return this.wallClock;
  }
  /** Moves the clock, ticking every shard each 100 ms and the gateway's housekeeping. */
  advance(ms: number) {
    for (let left = ms; left > 0; left -= TICK_MS) {
      this.clock += Math.min(TICK_MS, left);
      this.wallClock += Math.min(TICK_MS, left);
      for (const host of this.hosts.values()) host.tick();
      this.gateway.tick(this.clock, () => this.accounts.takeRevoked());
    }
  }
  /** Moves the clock `ms` forward in one step, ticking each shard once at the end: for timers that compare absolute times and need no simulated steps between. */
  jump(ms: number) {
    if (ms < TICK_MS) throw new Error(`a jump must cover at least one tick, got ${ms}`);
    this.clock += ms - TICK_MS;
    this.wallClock += ms - TICK_MS;
    this.advance(TICK_MS);
  }
  /** Registers a gearless account and character; returns its session. */
  async register(name: string, options: NewPlayer = {}): Promise<{ secret: string; identity: SessionIdentity }> {
    const { secret } = await this.accounts.register({
      username: options.username ?? `player_${name.toLowerCase()}`, password: options.password ?? "password",
      name, colours: "colours" in options ? options.colours : DEFAULT_COLOURS,
    });
    return { secret, identity: this.accounts.authenticate(secret)! };
  }
  /** Logs in with a username and password; returns the new session. */
  async login(username: string, password = "password") {
    const secret = await this.accounts.login({ username, password });
    return { secret, identity: this.accounts.authenticate(secret)! };
  }
  /** Opens a connection for a session: its snapshot arrives synchronously. */
  connect(identity: SessionIdentity, label = identity.name): ScriptedClient {
    const client = new ScriptedClient(label, () => this.clock);
    let open = true;
    const connection = this.gateway.open({
      send: (frame) => open && client.receiveFrame(frame),
      close: () => {
        open = false;
      },
    }, identity, true);
    client.transport = {
      send: (text) => open && this.gateway.message(connection, text),
      close: () => {
        if (!open) return;
        open = false;
        this.gateway.close(connection);
      },
    };
    this.clients.add(client);
    return client;
  }
  /** Registers and connects a new character; returns its client holding its first `session_ready`. */
  async newPlayer(name: string, options: NewPlayer = {}): Promise<ScriptedClient> {
    const client = this.connect((await this.register(name, options)).identity);
    client.take("session_ready");
    return client;
  }
  /** The shard instance running at `key` (`ZONE:FARADAY_STATION`), to inspect or drive directly. */
  shard<T extends Shard = Shard>(key: string | ShardAddress): T {
    const host = this.hosts.get(typeof key === "string" ? key : shardKey(key));
    return (host?.shard ?? fail(`no shard ${String(key)}`)) as T;
  }
  /** Makes a shard stop answering, as a dead process does, until `gateway.restart` replaces it. */
  silence(key: string | ShardAddress) {
    const host = this.hosts.get(typeof key === "string" ? key : shardKey(key)) ?? fail(`no shard ${String(key)}`);
    host.post = () => {};
  }
  async stop() {
    for (const client of this.clients) client.close();
    await this.gateway.stop();
    this.db.close();
  }
}
export async function startHarness(options: HarnessOptions): Promise<Harness> {
  const harness = new Harness(options);
  await harness.gateway.ready();
  return harness;
}
function fail(message: string): never {
  throw new Error(message);
}
