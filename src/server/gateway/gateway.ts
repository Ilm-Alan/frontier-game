// The gateway: holds every client connection, knows which shard holds each character,
// and relays: client ops to the character's shard, shard messages to sockets, chat, parties and friends' presence
// across shards, and the window feed from a system shard to the zone it looks onto. It runs transfers and enforces
// that a character is held by exactly one shard at a time. Transport-free: http.ts feeds it WebSocket text, the
// harness feeds it directly.
// Writes are held while a shard's delivery of several messages, or a connection's arrival, runs, and each client gets
// what it gave them as one frame. A lone message is written straight through: holding it rarely saves a frame, and at
// 100 players wrapping every acknowledgement and client message measured ~10 ms more gateway CPU a second.
import type { SqlDatabase } from "../persistence/types";
import { captainNameKey } from "../../shared/captain-name";
import type { ServerEvents, ShardAddress, Arrival, DisconnectReason, Chat, ShipVisit } from "../../shared/protocol/entities";
import { cleanChat, GATEWAY_COMMANDS, MAP_PING_COOLDOWN_MS, MAP_PING_DURATION_MS, shardKey } from "../../shared/protocol/entities";
import { commandReason, encodePayload, frameOp, isRecord, validEnvelope } from "../../shared/protocol/envelope";
import type { FrameOp, OutboundFrame, Vec3 } from "../../shared/protocol/envelope";
import type { DevOpInfo, FromShard, LeaveReason, ShipBoardingRequest } from "../shard/api";
import type { AnalyticsStore } from "../analytics/store";
import type { ShardHost } from "../shard/host";
import { assignShard, friendOf } from "../shard/store";
import { AwayTracker } from "./away";
import { devOps, type GatewayDevOp } from "./dev";
import type { SessionIdentity } from "./accounts";
import { Friends } from "./friends";
import { Parties } from "./parties";
import { Visits } from "./visits";
import { levelAt } from "../../shared/rules";

function devAccount(db: SqlDatabase, accountId: string): boolean {
  const row = db.query<{ username_key: string }, [string]>("SELECT username_key FROM accounts WHERE id = ?").get(accountId);
  return !!row && /^dev_[0-9a-f]{16}$/.test(row.username_key);
}

/** A client transport: a WebSocket, or the harness's scripted client. */
export interface Connection {
  send(frame: OutboundFrame): void;
  close(code: number, reason: string): void;
}
export type HostFactory = (address: ShardAddress, receive: (host: ShardHost, messages: FromShard[]) => void,
  onExit: (host: ShardHost) => void) => ShardHost;
interface GatewayOptions {
  db: SqlDatabase;
  dev: boolean;
  /** The server clock (ms). */
  now(): number;
  /** The shards to run; the first is where new characters start. */
  shards: readonly ShardAddress[];
  createHost: HostFactory;
  playerLimit?: number;
  closesAt?: number;
  /** Where play sessions and gameplay events go (analytics/store.ts); none records nothing. */
  analytics?: AnalyticsStore;
}

/**
 * A connection's message allowance: sixty a second, banked up to five seconds' worth. A stalled link or a paused gateway
 * hands over seconds of a client's sends at once, and the client paces its sends, not their arrival. The bank lets that
 * backlog through; a client sending faster than the rate for longer than the bank lasts is dropped.
 */
const MESSAGES_PER_SECOND = 60;
const MESSAGE_BURST = 5 * MESSAGES_PER_SECOND;

/** One connection's state. */
export class Client {
  seq = 0;
  sseq = 0;
  /** Messages it may still send, as of `tokenAt`: the allowance `message` refills and spends. */
  tokens = MESSAGE_BURST;
  tokenAt = 0;
  /** What it has sent since its allowance was last full, for the line a flood's disconnect logs: when that was, how many, each op's count, and the client's own send clock on the first and the latest. */
  drainAt = 0;
  messages = 0;
  readonly drainOps = new Map<string, number>();
  drainSentAt = 0;
  lastSentAt = 0;
  clockOffset: number | null = null;
  latency = 200;
  probeId = "";
  probeAt = 0;
  closed = false;
  readonly muted = new Map<string, string>();
  /** Ops written and not yet sent (`frameOp`s), the last numbered `sseq`. */
  unsent: FrameOp[] = [];
  constructor(readonly conn: Connection, readonly identity: SessionIdentity, readonly loopback: boolean) {}
}
/** One character in the world: the shard holding it and what it is doing there. */
interface Session {
  readonly id: string;
  name: string;
  client: Client | null;
  /** Last incoming whisper, retained across shard transfers for /r. */
  lastWhisperFrom?: string;
  /** Map-ping throttle survives connection replacement and shard transfers. */
  mapPingAt?: number;
  host: ShardHost;
  /** JOINING: join sent, not yet acknowledged. IN: held. LEAVING: leave sent; `next` says what follows. */
  state: "JOINING" | "IN" | "LEAVING";
  next: { kind: "TRANSFER"; to: ShardAddress; arrival: Arrival } | { kind: "END"; reason: LeaveReason } | { kind: "REJOIN" } | null;
  /** The arrival of the latest join, made again if its shard dies before acknowledging it. */
  arrival: Arrival;
  /** The shard a transfer brought it from, to go back to if the new one refuses it. */
  cameFrom: ShardHost | null;
  /** One pad request awaiting the destination ship's live docking check. */
  boarding?: { request: ShipBoardingRequest; host: ShardHost; seq: number };
}
const CHAT_COOLDOWN_MS = 300;
const CHAT_WINDOW_MS = 60_000;
const CHAT_MESSAGES_PER_MINUTE = 60;
const CHAT_TIMEOUT_MS = 60_000;
interface ChatLimit {
  readonly sent: Float64Array;
  count: number;
  next: number;
  nextAt: number;
  blockedUntil: number;
  expiresAt: number;
}
const REVALIDATE_MS = 5000;
/** Repeated shard failures wait longer, without delaying recovery beyond ten seconds. */
export const shardRestartDelay = (failures: number) => Math.min(10_000, 250 * 2 ** Math.min(6, failures - 1));

export class Gateway {
  readonly epoch = crypto.randomUUID();
  readonly hosts = new Map<string, ShardHost>();
  private readonly sessions = new Map<string, Session>();
  private readonly clients = new Set<Client>();
  /** Character-scoped so closing or replacing a socket cannot bypass chat limits. */
  private readonly chatLimits = new Map<string, ChatLimit>();
  private readonly shardDevOps = new Map<string, DevOpInfo[]>();
  private readonly devTable: Readonly<Record<string, GatewayDevOp>> | undefined;
  readonly parties: Parties;
  readonly away: AwayTracker;
  readonly friends: Friends;
  readonly visits: Visits;
  /** Each signed-in captain's quests underway, as their shard last published them (`party_quests`): the party frame's counts. */
  private readonly partyQuests = new Map<string, string[]>();
  private nextRevalidateAt = 0;
  private nextBoardingId = 0;
  private stopping = false;
  private readonly unavailable = new Set<string>();
  private readonly restartFailures = new Map<string, number>();
  private readonly readyAt = new Map<string, number>();
  private readonly restartTimers = new Map<string, Timer>();
  private localChat: { encoded: string; fromId: string } | null = null;
  /** Batches running: while any is, writes wait in their client's `unsent`. */
  private depth = 0;
  /** Clients written to in the running batch. */
  private readonly held = new Set<Client>();

  constructor(private readonly options: GatewayOptions) {
    this.devTable = options.dev ? devOps() : undefined;
    this.away = new AwayTracker({
      changed: (id, away) => {
        const session = this.sessions.get(id);
        if (!session) return;
        this.options.analytics?.recordAt(session.host.key, { character: id, level: null, kind: "afk", data: { on: !!away, quietMs: away?.quietMs ?? 0 } });
        session.host.post({ t: "feed", topic: "afk", d: { id, afk: !!away } });
        if (session.client) this.send(session.client, "afk_state", { afk: !!away, message: away?.message ?? "" });
        this.presence(id);
      },
      idleLogout: (id) => this.command(id, "logout_start"),
      cancelLogout: (id) => this.command(id, "logout_cancel"),
    });
    const status = (id: string) => {
      const session = this.sessions.get(id);
      return { online: !!session?.client, shard: session?.client ? session.host.address : null, ...(session?.client && this.away.isAway(id) ? { afk: true as const } : {}) };
    };
    this.parties = new Parties({
      online: (id) => !!this.sessions.get(id)?.client,
      member: (id) => {
        const row = options.db.query<{ name: string; xp: number }, [string]>("SELECT name, xp FROM characters WHERE id = ?").get(id);
        const presence = status(id);
        return { id, name: row?.name ?? "?", level: levelAt(row?.xp ?? 0), ...presence,
          quests: presence.online ? this.partyQuests.get(id) ?? [] : [] };
      },
      send: (id, op, d) => {
        const client = this.sessions.get(id)?.client;
        if (client) this.write(client, op, encodePayload(op, d));
      },
      changed: (ids) => {
        for (const id of ids) {
          const session = this.sessions.get(id);
          if (session) session.host.post({ t: "party", id, members: [...this.parties.members(id)] });
        }
        this.visits.tick();
      },
    });
    this.visits = new Visits({
      members: (id) => this.parties.members(id),
      friendOf: (ownerId, id) => friendOf(options.db, ownerId, id),
      owns: (id, shipId) => !!options.db.query<{ id: string }, [string, string]>(
        "SELECT id FROM ships WHERE owner_id = ? AND id = ?").get(id, shipId),
      changed: (id, state) => {
        for (const host of this.hosts.values()) host.post({ t: "feed", topic: "ship_visits", d: { id, ...state } });
      },
    });
    this.friends = new Friends(options.db, {
      online: (id) => !!this.sessions.get(id)?.client,
      status,
      send: (id, op, d) => {
        const client = this.sessions.get(id)?.client;
        if (client) this.write(client, op, encodePayload(op, d));
      },
      now: () => options.now(),
    });
    for (const address of options.shards) this.startHost(address);
  }
  get dev() {
    return this.options.dev;
  }
  /** Resolves when every shard is running. */
  async ready() {
    await Promise.all([...this.hosts.values()].map((host) => host.ready));
  }
  /** Every dev op: the gateway's and each running shard's. */
  devOps(): DevOpInfo[] {
    if (!this.devTable) return [];
    return [
      ...Object.entries(this.devTable).map(([name, op]) => ({ name: `dev.${name}`, args: op.args, inert: !!op.inert })),
      ...[...this.hosts.keys()].flatMap((key) => this.shardDevOps.get(key) ?? []),
    ];
  }
  /** Reconnecting replaces a session without taking another place. */
  admits(id: string): boolean {
    return (this.options.closesAt === undefined || Date.now() < this.options.closesAt) &&
      (this.options.playerLimit === undefined || this.sessions.has(id) || this.sessions.size < this.options.playerLimit);
  }

  /** Online characters and where they are. */
  who() {
    return [...this.sessions.values()].map((s) => ({ id: s.id, name: s.name, shard: s.host.key, state: s.state, online: !!s.client }));
  }

  // ------------------------------------------------------------------------------------------------ connections

  /** A connection authenticated as `identity` opened: it takes over its character, wherever that is. */
  open(conn: Connection, identity: SessionIdentity, loopback = false): Client {
    return this.batch(() => this.attach(conn, identity, loopback));
  }
  private attach(conn: Connection, identity: SessionIdentity, loopback: boolean): Client {
    const client = new Client(conn, identity, loopback);
    for (const row of this.options.db.query<{ id: string; name: string }, [string]>(
      "SELECT c.id, c.name FROM account_mutes m JOIN characters c ON c.id = m.muted_id WHERE m.account_id = ? ORDER BY c.name_key").all(identity.accountId))
      client.muted.set(row.id, row.name);
    this.clients.add(client);
    const id = identity.characterId;
    // More upgrades can finish between authorization and attachment, including on separate socket workers.
    if (!this.admits(id)) {
      this.disconnect(client, "SHARD_UNAVAILABLE");
      return client;
    }
    const session = this.sessions.get(id);
    if (session) {
      if (this.unavailable.has(session.host.key)) {
        this.disconnect(client, "SHARD_UNAVAILABLE");
        return client;
      }
      // The same character from somewhere else: the newer connection wins; the character stays where it is.
      // Detached first, so the old connection's close does not take the character out of the world.
      const replaced = session.client;
      session.client = client;
      if (replaced) this.disconnect(replaced, "REPLACED");
      if (session.state === "IN") {
        this.write(client, "shard_changed", encodePayload("shard_changed", { from: null, to: session.host.address, arrival: { kind: "LOGIN" } }));
        session.host.post({ t: "command", id, op: "state_request", d: {}, seq: 0, meta: { sentAt: this.options.now(), latency: 0 } });
      } else if (session.state === "LEAVING" && session.next?.kind === "END") session.next = { kind: "REJOIN" };
      this.away.wake(id, this.options.now());
      this.presence(id);
      return client;
    }
    const row = this.options.db.query<{ shard: string | null; frame: string | null; name: string }, [string]>(
      "SELECT shard, frame, name FROM characters WHERE id = ?").get(id);
    const saved = row?.shard && !this.unavailable.has(row.shard) ? this.hosts.get(row.shard) : undefined;
    const host = saved ?? this.hosts.get(shardKey(this.options.shards[0]!));
    if (!host || this.unavailable.has(host.key)) {
      this.disconnect(client, "SHARD_UNAVAILABLE");
      return client;
    }
    // Never placed anywhere: a brand-new character at the start zone's arrivals.
    const arrival: Arrival = !row?.shard && !row?.frame ? { kind: "NEW" } : { kind: "LOGIN" };
    if (row?.shard && !saved) assignShard(this.options.db, id, host.key);
    const created: Session = { id, name: row?.name ?? identity.name, client, host, state: "JOINING", next: null, cameFrom: null, arrival };
    this.away.join(id, this.options.now());
    this.sessions.set(id, created);
    this.options.analytics?.begin(identity.accountId, id, arrival.kind, devAccount(this.options.db, identity.accountId));
    this.online([id], true);
    this.join(created, null, arrival);
    this.presence(id);
    return client;
  }
  /** A text frame from a client. */
  message(client: Client, text: string) {
    const session = this.sessions.get(client.identity.characterId);
    if (client.closed || session?.client !== client) return;
    const now = this.options.now();
    client.tokens = Math.min(MESSAGE_BURST, client.tokens + Math.max(0, now - client.tokenAt) * MESSAGES_PER_SECOND / 1000);
    client.tokenAt = now;
    if (client.tokens === MESSAGE_BURST) {
      client.drainAt = now;
      client.messages = 0;
      client.drainOps.clear();
    }
    client.messages++;
    if (client.tokens < 1) return this.disconnect(client, "PROTOCOL_ERROR", "RATE_LIMIT");
    client.tokens--;
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      return this.disconnect(client, "PROTOCOL_ERROR", "PARSE");
    }
    if (!validEnvelope(message)) return this.disconnect(client, "PROTOCOL_ERROR", "ENVELOPE");
    const { op, seq, t, d } = message;
    client.drainOps.set(op, (client.drainOps.get(op) ?? 0) + 1);
    if (client.messages === 1) client.drainSentAt = t;
    client.lastSentAt = t;
    if (seq <= client.seq) return this.reject(client, seq, "INVALID_INPUT");
    client.seq = seq;
    this.away.activity(session.id, op, d, now);
    const gatewayOp = GATEWAY_COMMANDS[op];
    if (gatewayOp && !(op === "chat_send" && d.channel === "LOCAL")) {
      if (!gatewayOp(d)) return this.reject(client, seq, "INVALID_INPUT");
      try {
        this.gatewayCommand(client, session, op, d, seq, t, now);
      } catch (error) {
        this.reject(client, seq, commandReason(error));
      }
      return;
    }
    if (op === "chat_send") {
      if (!gatewayOp!(d)) return this.reject(client, seq, "INVALID_INPUT");
      const reason = this.chatRefusal(session.id, now);
      if (reason) return this.reject(client, seq, reason);
      this.recordChat(session.id, now);
    }
    // Everything else is the shard's; mid-transfer it is dropped.
    if (session.state !== "IN") return;
    session.host.post({
      t: "command", id: session.id, op, d, seq,
      meta: { sentAt: client.clockOffset === null ? now : t + client.clockOffset, latency: Math.min(250, client.latency + 50) },
    });
  }
  private chatRefusal(id: string, now: number): "RATE_LIMITED" | "CHAT_TIMEOUT" | null {
    const limit = this.chatLimits.get(id);
    if (!limit) return null;
    if (now < limit.blockedUntil) return "CHAT_TIMEOUT";
    if (now < limit.nextAt) return "RATE_LIMITED";
    if (limit.count === CHAT_MESSAGES_PER_MINUTE && now - limit.sent[limit.next]! < CHAT_WINDOW_MS) {
      limit.blockedUntil = now + CHAT_TIMEOUT_MS;
      limit.expiresAt = limit.blockedUntil;
      return "CHAT_TIMEOUT";
    }
    return null;
  }
  private recordChat(id: string, now: number) {
    let limit = this.chatLimits.get(id);
    if (!limit) {
      limit = { sent: new Float64Array(CHAT_MESSAGES_PER_MINUTE), count: 0, next: 0, nextAt: 0, blockedUntil: 0, expiresAt: 0 };
      this.chatLimits.set(id, limit);
    }
    limit.sent[limit.next] = now;
    limit.next = (limit.next + 1) % CHAT_MESSAGES_PER_MINUTE;
    limit.count = Math.min(CHAT_MESSAGES_PER_MINUTE, limit.count + 1);
    limit.nextAt = now + CHAT_COOLDOWN_MS;
    limit.expiresAt = now + CHAT_WINDOW_MS;
  }
  /** The connection closed (either side). */
  close(client: Client) {
    client.closed = true;
    client.unsent.length = 0;
    this.clients.delete(client);
    const session = this.sessions.get(client.identity.characterId);
    if (session?.client !== client) return;
    session.client = null;
    if (session.state === "IN") session.host.post({ t: "feed", topic: "connection_lost", d: { id: session.id } });
    else if (session.next?.kind === "REJOIN") session.next = { kind: "END", reason: "DISCONNECT" };
    this.presence(session.id);
  }
  /** Closes every connection on a session digest (logout, a replaced cookie). */
  expire(digest: string) {
    for (const client of [...this.clients]) if (client.identity.digest === digest) this.disconnect(client, "SESSION_EXPIRED");
  }
  /** Gateway housekeeping: party invitations and friend requests; every 5 s, closes sockets whose session expired or was revoked since. */
  tick(now: number, revoked: () => ReadonlySet<string>) {
    this.parties.tick(now);
    this.friends.tick(now);
    this.visits.tick();
    this.away.tick(now);
    if (this.options.closesAt !== undefined && Date.now() >= this.options.closesAt) {
      for (const client of [...this.clients]) this.disconnect(client, "SESSION_EXPIRED");
    }
    if (now >= this.nextRevalidateAt) {
      this.nextRevalidateAt = now + REVALIDATE_MS;
      const gone = revoked(), wall = Date.now();
      for (const [id, limit] of this.chatLimits) if (now >= limit.expiresAt) this.chatLimits.delete(id);
      for (const client of [...this.clients])
        if (client.identity.expiresAt <= wall || gone.has(client.identity.digest)) this.disconnect(client, "SESSION_EXPIRED");
    }
  }
  /** Moves a character to another shard (a shard's `transfer`, or `dev.goto`). */
  transfer(characterId: string, to: ShardAddress, arrival: Arrival) {
    const session = this.sessions.get(characterId);
    if (!session || session.state !== "IN") throw new Error("TRANSFERRING");
    if (!this.hosts.has(shardKey(to)) || this.unavailable.has(shardKey(to))) throw new Error("SHARD_UNAVAILABLE");
    this.leave(session, { kind: "TRANSFER", to, arrival });
  }
  /**
   * Restarts a shard (dev, on server code change; or after it died). Its messages stop counting at once: a leave it was
   * running ends as though it had answered (a transfer goes on, a logout ends), an arrival is made again, and everyone
   * it held rejoins where they were saved.
   */
  async restart(key: string) {
    const old = this.hosts.get(key);
    if (!old) return;
    clearTimeout(this.restartTimers.get(key));
    this.restartTimers.delete(key);
    this.unavailable.add(key);
    this.hosts.delete(key);
    this.cancelBoardings(old);
    await old.stop();
    if (this.stopping) return;
    let host: ShardHost;
    try { host = this.startHost(old.address); }
    catch (error) {
      this.hosts.set(key, old);
      this.failedHost(old);
      throw error;
    }
    await host.ready;
    for (const session of this.sessions.values()) {
      if (session.host !== old) continue;
      session.host = host;
      if (session.state === "LEAVING") this.left(host, session.id);
      else this.join(session, old.address, session.state === "JOINING" ? session.arrival : { kind: "LOGIN" });
    }
  }
  /** Disconnects everyone (SHUTDOWN) and stops every shard, each persisting what it holds. */
  async stop() {
    this.stopping = true;
    for (const timer of this.restartTimers.values()) clearTimeout(timer);
    this.restartTimers.clear();
    for (const client of [...this.clients]) this.disconnect(client, "SHUTDOWN");
    await Promise.all([...this.hosts.values()].map((host) => host.stop()));
    this.hosts.clear();
  }

  // ------------------------------------------------------------------------------------------------ shards

  private startHost(address: ShardAddress): ShardHost {
    const host = this.options.createHost(address, (from, messages) => this.receive(from, messages), died => this.failedHost(died));
    this.hosts.set(host.key, host);
    // Who is in the world, before anyone joins it: a restarted system shard brings back their ships.
    void host.ready.then((ops) => {
      if (this.hosts.get(host.key) !== host || this.stopping) return;
      this.unavailable.delete(host.key);
      this.readyAt.set(host.key, this.options.now());
      this.shardDevOps.set(host.key, ops);
      if (this.hosts.get(host.key) === host && this.sessions.size) host.post({ t: "feed", topic: "online", d: { ids: [...this.sessions.keys()], online: true } });
    }, () => this.failedHost(host));
    return host;
  }
  /** A failed/replaced destination cannot leave a pad request pending forever. */
  private cancelBoardings(host: ShardHost) {
    for (const session of this.sessions.values()) {
      const pending = session.boarding;
      if (pending?.host !== host) continue;
      session.boarding = undefined;
      if (session.client) this.reject(session.client, pending.seq, "SHARD_UNAVAILABLE");
    }
  }
  private failedHost(host: ShardHost) {
    if (this.stopping || this.hosts.get(host.key) !== host || this.restartTimers.has(host.key)) return;
    this.unavailable.add(host.key);
    this.cancelBoardings(host);
    this.shardDevOps.delete(host.key);
    const stable = this.options.now() - (this.readyAt.get(host.key) ?? this.options.now()) >= 30_000;
    const failures = stable ? 1 : (this.restartFailures.get(host.key) ?? 0) + 1;
    this.restartFailures.set(host.key, failures);
    const delay = shardRestartDelay(failures);
    console.error(`Shard ${host.key} unavailable; restarting in ${delay}ms.`);
    this.restartTimers.set(host.key, setTimeout(() => {
      this.restartTimers.delete(host.key);
      void this.restart(host.key).catch(() => {});
    }, delay));
    for (const session of [...this.sessions.values()]) if (session.host.key === host.key) {
      if (session.state !== "LEAVING") session.state = "JOINING";
      this.left(session.host, session.id);
    }
  }
  private join(session: Session, from: ShardAddress | null, arrival: Arrival) {
    session.boarding = undefined;
    session.state = "JOINING";
    session.arrival = arrival;
    if (session.client)
      this.write(session.client, "shard_changed", encodePayload("shard_changed", { from, to: session.host.address, arrival }));
    if (this.parties.inParty(session.id))
      session.host.post({ t: "party", id: session.id, members: [...this.parties.members(session.id)] });
    session.host.post({ t: "feed", topic: "afk", d: { id: session.id, afk: this.away.isAway(session.id) } });
    session.host.post({ t: "feed", topic: "ship_visits", d: { id: session.id, ...this.visits.consent(session.id) } });
    session.host.post({ t: "join", id: session.id, arrival });
  }
  private leave(session: Session, next: NonNullable<Session["next"]>) {
    session.boarding = undefined;
    session.state = "LEAVING";
    session.next = next;
    session.host.post({ t: "leave", id: session.id, reason: next.kind === "TRANSFER" ? "TRANSFER" : next.kind === "END" ? next.reason : "DISCONNECT" });
  }
  /** One delivery from a shard: each client gets what it gave them as one frame. */
  private receive(host: ShardHost, messages: FromShard[]) {
    if (messages.length === 1) return this.relay(host, messages[0]!);
    this.batch(() => {
      for (const message of messages) this.relay(host, message);
    });
  }
  private relay(host: ShardHost, message: FromShard) {
    if (this.hosts.get(host.key) !== host) return;
    switch (message.t) {
      case "send": {
        const session = this.sessions.get(message.id);
        if (!session || session.host !== host || session.state === "LEAVING" || !session.client) return;
        if (message.op === "chat_broadcast" && session.client.muted.size) {
          if (this.localChat?.encoded !== message.d) this.localChat = { encoded: message.d, fromId: (JSON.parse(message.d) as Chat).fromId };
          if (session.client.muted.has(this.localChat.fromId)) return;
        }
        this.write(session.client, message.op, message.d);
        // Party state and the friends list are the gateway's: they follow every snapshot.
        if (message.op === "session_ready") {
          this.write(session.client, "party_sync", encodePayload("party_sync", this.parties.state(session.id, this.options.now())));
          this.write(session.client, "friends_sync", encodePayload("friends_sync", this.friends.state(session.id)));
          this.syncMutes(session.client);
        }
        return;
      }
      case "joined": {
        const session = this.sessions.get(message.id);
        if (!session || session.host !== host || session.state !== "JOINING") return;
        session.state = "IN";
        // A connection lost while arriving still leaves its character present for the usual stay.
        if (!session.client) session.host.post({ t: "feed", topic: "connection_lost", d: { id: session.id } });
        else this.presence(session.id);
        return;
      }
      case "left": return this.left(host, message.id);
      case "transfer": {
        const session = this.sessions.get(message.id);
        if (session?.host === host && session.state === "IN") {
          if (this.hosts.has(shardKey(message.to)) && !this.unavailable.has(shardKey(message.to)))
            this.leave(session, { kind: "TRANSFER", to: message.to, arrival: message.arrival });
          else if (session.client) this.reject(session.client, session.client.seq, "SHARD_UNAVAILABLE");
        }
        return;
      }
      case "publish": return this.publish(host, message.topic, message.d);
      case "analytics": return this.options.analytics?.record(message.events);
      case "ready": case "stopped": return;
    }
  }
  private left(host: ShardHost, id: string): void {
    const session = this.sessions.get(id);
    if (!session || session.host !== host) return;
    const next = session.next, failedJoin = session.state === "JOINING";
    session.next = null;
    if (next?.kind === "TRANSFER") {
      const to = this.hosts.get(shardKey(next.to));
      if (!to || this.unavailable.has(to.key)) {
        if (!this.unavailable.has(host.key)) {
          session.cameFrom = null;
          this.join(session, null, { kind: "LOGIN" });
          return;
        }
        session.state = "JOINING";
        return this.left(host, id);
      }
      assignShard(this.options.db, id, to.key);
      session.host = to;
      session.cameFrom = host;
      this.join(session, host.address, next.arrival);
      this.presence(id);
      return;
    }
    if (next?.kind === "REJOIN" && session.client) return this.join(session, null, { kind: "LOGIN" });
    // The shard could not take the character (a recall with no ship): back where it came from, or else to the start
    // zone, at a respawn point. Each fallback is tried once.
    const fallback = !failedJoin ? undefined : session.cameFrom && session.cameFrom !== host ? session.cameFrom
      : this.hosts.get(shardKey(this.options.shards[0]!));
    if (failedJoin && session.client && fallback && fallback !== host && !this.unavailable.has(fallback.key) && this.hosts.get(fallback.key) === fallback) {
      console.error(`${host.key} refused ${session.name}; sending them to ${fallback.key}.`);
      assignShard(this.options.db, id, fallback.key);
      session.host = fallback;
      session.cameFrom = null;
      this.join(session, host.address, { kind: "RESPAWN" });
      this.presence(id);
      return;
    }
    // Logged out, disconnected, or nowhere could take it.
    this.away.leave(id);
    this.sessions.delete(id);
    this.partyQuests.delete(id);
    this.options.analytics?.end(id);
    this.online([id], false);
    if (session.client) this.disconnect(session.client, this.unavailable.has(host.key) ? "SHARD_UNAVAILABLE" : "SHUTDOWN");
    this.presence(id);
  }
  /** The character came, went, or changed shard: their party and everyone listing them as a friend see it. */
  private presence(id: string) {
    this.parties.presence(id, this.options.now());
    this.friends.presence(id);
    this.visits.tick();
  }
  /** Tells every shard these characters came into the world or left it (a session held, wherever it is): only their ships are out in space. */
  private online(ids: string[], online: boolean) {
    for (const host of this.hosts.values()) host.post({ t: "feed", topic: "online", d: { ids, online } });
  }
  private publish(from: ShardHost, topic: string, d: unknown) {
    if (topic === "connection_departed") {
      if (!d || typeof d !== "object" || !("id" in d) || typeof d.id !== "string") return;
      const session = this.sessions.get(d.id);
      if (session?.host === from && session.state === "IN" && !session.client) this.left(from, session.id);
      return;
    }
    if (topic === "ship_board") {
      const { id, ownerId, shipId, seq } = d as { id: string; ownerId: string; shipId: string; seq: number };
      const session = this.sessions.get(id), owner = this.sessions.get(ownerId);
      if (session?.host !== from || session.state !== "IN" || from.address.kind !== "ZONE" || !session.client) return;
      if (session.boarding) return this.reject(session.client, seq, "BUSY");
      if (!owner || owner.state !== "IN" || owner.host.address.kind !== "SYSTEM" || this.unavailable.has(owner.host.key))
        return this.reject(session.client, seq, "NO_SHIP");
      const request = { id, ownerId, shipId, zoneId: from.address.id, requestId: ++this.nextBoardingId };
      session.boarding = { request, host: owner.host, seq };
      owner.host.post({ t: "feed", topic: "ship_board_check", d: request });
      return;
    }
    if (topic === "ship_board_checked") {
      const { id, requestId, reason } = d as { id: string; requestId: number; reason: string | null };
      const session = this.sessions.get(id), pending = session?.boarding;
      if (!session || !pending || pending.host !== from || pending.request.requestId !== requestId) return;
      session.boarding = undefined;
      if (session.state !== "IN" || !session.client) return;
      if (reason) return this.reject(session.client, pending.seq, reason);
      const { ownerId, shipId } = pending.request, owner = this.sessions.get(ownerId);
      if (owner?.host !== from || owner.state !== "IN" || this.unavailable.has(from.key))
        return this.reject(session.client, pending.seq, "NO_SHIP");
      try {
        this.visits.board(id, ownerId, shipId);
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "NOT_ALLOWED") throw error;
        return this.reject(session.client, pending.seq, "NOT_ALLOWED");
      }
      this.result(session.client, pending.seq);
      this.leave(session, { kind: "TRANSFER", to: from.address, arrival: { kind: "RECALL", shipId, zoneId: null } });
      return;
    }
    if (topic === "ship_visit_board" || topic === "ship_visit_end") {
      const { id, ownerId, shipId } = d as { id: string; ownerId?: string; shipId?: string };
      const session = this.sessions.get(id);
      if (session?.host !== from || session.state !== "IN") return;
      if (topic === "ship_visit_end") return void this.visits.end(id);
      // A ship is out only while its captain is aboard, so their shard is the one holding it; with them elsewhere there is no ship to board.
      const aboard = this.sessions.get(ownerId!)?.host;
      if (aboard?.address.kind !== "SYSTEM" || this.unavailable.has(aboard.key)) return;
      let visit: ShipVisit;
      try {
        visit = this.visits.board(id, ownerId!, shipId!);
      } catch (error) {
        // Consent can be revoked while a shard process is handling the request: they stay where they are.
        if (!(error instanceof Error) || error.message !== "NOT_ALLOWED") throw error;
        return;
      }
      // Aboard only once consent holds; the consent feed reaches the system shard before its join.
      this.leave(session, { kind: "TRANSFER", to: aboard.address, arrival: { kind: "RECALL", shipId: visit.shipId, zoneId: null } });
      return;
    }
    if (topic === "window") {
      if (isRecord(d) && typeof d.zoneId === "string") this.hosts.get(`ZONE:${d.zoneId}`)?.post({ t: "feed", topic, d });
      return;
    }
    if (topic === "party_quests") {
      const { id, quests } = d as { id: string; quests: string[] };
      if (this.sessions.get(id)?.host !== from) return;
      const before = this.partyQuests.get(id);
      this.partyQuests.set(id, quests);
      const changed = before?.length !== quests.length || quests.some(quest => !before?.includes(quest));
      if (changed && this.parties.inParty(id)) this.parties.sync(this.parties.members(id), this.options.now());
      return;
    }
    if (topic === "party_vitals" || topic === "party_loot") {
      const id = (d as ServerEvents["party_vitals" | "party_loot"]).id;
      const encoded = encodePayload(topic, d);
      for (const member of this.parties.members(id)) {
        const client = this.sessions.get(member)?.client;
        if (member !== id && client) this.write(client, topic, encoded);
      }
      return;
    }
    for (const host of this.hosts.values()) if (host !== from) host.post({ t: "feed", topic, d });
  }

  // ------------------------------------------------------------------------------------------------ gateway ops

  private gatewayCommand(client: Client, session: Session, op: string, d: Record<string, unknown>, seq: number, t: number, now: number) {
    switch (op) {
      case "ping":
        client.probeId = crypto.randomUUID();
        client.probeAt = now;
        return this.send(client, "pong", { clientTime: d.clientTime as number, serverTime: now, probeId: client.probeId });
      case "clock_ack": {
        const queuedMs = d.queuedMs as number;
        if (!client.probeId || d.probeId !== client.probeId || queuedMs > now - client.probeAt)
          return this.reject(client, seq, "INVALID_INPUT");
        // The envelope records receipt of the pong, not delivery of its queued reply.
        const receivedAt = now - queuedMs;
        client.latency = Math.min(200, Math.max(0, (receivedAt - client.probeAt) / 2));
        client.clockOffset = (client.probeAt + receivedAt) / 2 - t;
        client.probeId = "";
        return;
      }
      case "map_ping": {
        if (session.state !== "IN") throw new Error("TRANSFERRING");
        if (session.host.address.kind !== "ZONE" || session.host.address.id !== d.zoneId) throw new Error("WRONG_SCENE");
        // Any finite, protocol-bounded point in the sender's zone: the maps ping their background as well as floors.
        const position = d.position as Vec3;
        if (now < (session.mapPingAt ?? 0)) throw new Error("RATE_LIMITED");
        session.mapPingAt = now + MAP_PING_COOLDOWN_MS;
        const ping: ServerEvents["map_ping"] = {
          id: crypto.randomUUID(), fromId: session.id, fromName: session.name, zoneId: session.host.address.id,
          position, durationMs: MAP_PING_DURATION_MS, expiresAt: now + MAP_PING_DURATION_MS,
        };
        const encoded = encodePayload("map_ping", ping);
        this.result(client, seq);
        for (const id of this.parties.members(session.id)) {
          const peer = this.sessions.get(id);
          if (peer?.client && peer.state === "IN" && peer.host === session.host) this.write(peer.client, "map_ping", encoded);
        }
        return;
      }
      // Chat limits count admitted messages, not invalid targets or missing parties.
      case "chat_send": {
        const reason = this.chatRefusal(session.id, now);
        if (reason) return this.reject(client, seq, reason);
        if (d.channel === "PARTY" && !this.parties.inParty(session.id)) return this.reject(client, seq, "NOT_IN_PARTY");
        if (d.channel === "WHISPER") {
          const target = typeof d.name === "string"
            ? this.options.db.query<{ id: string }, [string]>("SELECT id FROM characters WHERE name_key = ?").get(captainNameKey(d.name))?.id
            : session.lastWhisperFrom;
          const recipient = target ? this.sessions.get(target) : undefined;
          if (!recipient?.client || recipient.client.closed) return this.reject(client, seq, "INVALID_TARGET");
          this.recordChat(session.id, now);
          if (!recipient.client.muted.has(session.id)) recipient.lastWhisperFrom = session.id;
          this.result(client, seq);
          const chat: Chat = {
            channel: "WHISPER", message: cleanChat(d.message as string), fromId: session.id, fromName: session.name,
            toId: recipient.id, toName: recipient.name,
          };
          const encoded = encodePayload("chat_broadcast", chat);
          this.write(client, "chat_broadcast", encoded);
          if (recipient.client !== client && !recipient.client.muted.has(session.id)) {
            this.write(recipient.client, "chat_broadcast", encoded);
            // An away captain answers once per sender and time away; the sender's /r then answers back.
            const reply = this.away.whispered(recipient.id, session.id);
            if (reply && !client.muted.has(recipient.id)) {
              session.lastWhisperFrom = recipient.id;
              this.write(client, "chat_broadcast", encodePayload("chat_broadcast", {
                channel: "WHISPER", message: reply, fromId: recipient.id, fromName: recipient.name, toId: session.id, toName: session.name,
              }));
            }
          }
          return;
        }
        this.recordChat(session.id, now);
        this.result(client, seq);
        const chat: Chat = { channel: d.channel as "PARTY" | "GLOBAL", message: cleanChat(d.message as string), fromId: session.id, fromName: session.name };
        const encoded = encodePayload("chat_broadcast", chat);
        const to = chat.channel === "PARTY"
          ? this.parties.members(session.id).map((id) => this.sessions.get(id)?.client).filter((c) => !!c)
          : [...this.sessions.values()].map((s) => s.client).filter((c) => !!c);
        for (const peer of to) if (!peer.muted.has(session.id)) this.write(peer, "chat_broadcast", encoded);
        return;
      }
      case "ship_send_home":
        if (session.state !== "IN") throw new Error("TRANSFERRING");
        this.visits.sendHome(session.id, d.targetId as string);
        return this.result(client, seq);
      case "party_invite": {
        const target = typeof d.targetId === "string" ? d.targetId
          : this.options.db.query<{ id: string }, [string]>("SELECT id FROM characters WHERE name_key = ?").get(captainNameKey(d.name as string))?.id;
        if (!target) throw new Error(typeof d.targetId === "string" ? "INVALID_TARGET" : "NO_SUCH_CAPTAIN");
        this.parties.invite(session.id, target, session.name, now);
        return this.result(client, seq);
      }
      case "party_accept":
        this.parties.accept(session.id, d.inviteId as string, now);
        return this.result(client, seq);
      case "party_decline":
        this.parties.decline(session.id, d.inviteId as string, session.name, now);
        return this.result(client, seq);
      case "party_promote":
        this.parties.promote(session.id, d.targetId as string, now);
        return this.result(client, seq);
      case "party_leave": case "party_kick": case "party_disband":
        this.parties.remove(session.id, op, typeof d.targetId === "string" ? d.targetId : null, now);
        return this.result(client, seq);
      case "friend_request":
        this.friends.request(session.id, d.name as string);
        return this.result(client, seq);
      case "friend_accept": case "friend_decline":
        this.friends.respond(session.id, d.targetId as string, op === "friend_accept");
        return this.result(client, seq);
      case "friend_remove":
        this.friends.remove(session.id, d.targetId as string);
        return this.result(client, seq);
      case "mute_add": case "mute_remove": {
        const target = typeof d.name === "string"
          ? this.options.db.query<{ id: string; name: string }, [string]>("SELECT id, name FROM characters WHERE name_key = ?").get(captainNameKey(d.name))
          : this.options.db.query<{ id: string; name: string }, [string]>("SELECT id, name FROM characters WHERE id = ?").get(d.targetId as string);
        if (!target) throw new Error(typeof d.name === "string" ? "NO_SUCH_CAPTAIN" : "INVALID_TARGET");
        if (target.id === session.id) throw new Error("INVALID_TARGET");
        if (op === "mute_add") this.options.db.query("INSERT OR IGNORE INTO account_mutes (account_id, muted_id) VALUES (?, ?)").run(client.identity.accountId, target.id);
        else this.options.db.query("DELETE FROM account_mutes WHERE account_id = ? AND muted_id = ?").run(client.identity.accountId, target.id);
        for (const peer of this.clients) if (peer.identity.accountId === client.identity.accountId) {
          if (op === "mute_add") peer.muted.set(target.id, target.name);
          else peer.muted.delete(target.id);
          this.syncMutes(peer);
        }
        return this.result(client, seq);
      }
      case "afk":
        this.away.toggle(session.id, cleanChat(typeof d.message === "string" ? d.message : ""), now);
        return this.result(client, seq);
      case "present":
        return this.result(client, seq);
      case "dev": return this.devCommand(client, session, d as { id: number; op: string; args: Record<string, unknown> }, seq);
    }
  }
  /** A command the gateway gives a character's shard for them, as from their own client (sequence 0: no answer is awaited). */
  private command(id: string, op: "logout_start" | "logout_cancel") {
    const session = this.sessions.get(id);
    if (session?.state === "IN") session.host.post({ t: "command", id, op, d: {}, seq: 0, meta: { sentAt: this.options.now(), latency: 0 } });
  }
  private syncMutes(client: Client) {
    this.send(client, "mutes_sync", { muted: [...client.muted].map(([id, name]) => ({ id, name })) });
  }
  private devCommand(client: Client, session: Session, d: { id: number; op: string; args: Record<string, unknown> }, seq: number) {
    if (!this.options.dev || !client.loopback) return this.reject(client, seq, "NOT_ALLOWED");
    const [prefix, name] = d.op.split(/\.(.*)/s) as [string, string];
    // Ops that only move the captain or read state leave what analytics measure untouched.
    if (this.devOps().some(op => op.name === d.op && !op.inert))
      this.options.analytics?.recordAt(session.host.key, { character: session.id, level: null, kind: "dev", data: { op: d.op } });
    if (prefix === "dev") {
      const op = this.devTable?.[name];
      if (!op) return this.send(client, "dev_result", { id: d.id, ok: false, error: `no dev op ${d.op}` });
      const answer = (result: unknown) => !client.closed && this.send(client, "dev_result", { id: d.id, ok: true, result: result ?? null });
      const refuse = (error: unknown) => !client.closed &&
        this.send(client, "dev_result", { id: d.id, ok: false, error: error instanceof Error ? error.message : String(error) });
      try {
        const result = op.run(this, session.id, d.args);
        if (result instanceof Promise) void result.then(answer, refuse);
        else answer(result);
      } catch (error) {
        refuse(error);
      }
      return;
    }
    const kind = prefix === "zone" ? "ZONE" : "SYSTEM";
    if (session.state !== "IN" || session.host.address.kind !== kind)
      return this.send(client, "dev_result", { id: d.id, ok: false, error: `not in a ${kind} shard (in ${session.host.key})` });
    // A shard changes only its own captains live, and would be overwritten if it saved one held by another shard.
    if (name === "unlocks.all" && typeof d.args.captain === "string") {
      const key = captainNameKey(d.args.captain), held = [...this.sessions.values()].find(s => captainNameKey(s.name) === key);
      if (held && held.host !== session.host)
        return this.send(client, "dev_result", { id: d.id, ok: false, error: `${held.name} is in ${held.host.key}: run it from that shard` });
    }
    session.host.post({ t: "command", id: session.id, op: "dev", d, seq, meta: { sentAt: this.options.now(), latency: 0 } });
  }

  // ------------------------------------------------------------------------------------------------ writing

  private send<K extends keyof ServerEvents>(client: Client, op: K, d: ServerEvents[K]) {
    this.write(client, op, encodePayload(op, d));
  }
  private write(client: Client, op: string, encoded: string) {
    if (client.closed) return;
    client.sseq++;
    client.unsent.push(frameOp(op, encoded));
    if (this.depth === 0) this.flush(client);
    else this.held.add(client);
  }
  /** Sends what `client` was written since its last frame as one frame; a connection's first carries the epoch. */
  private flush(client: Client) {
    const ops = client.unsent;
    if (!ops.length) return;
    const first = client.sseq - ops.length + 1;
    client.unsent = [];
    client.conn.send({ sseq: first, t: this.options.now(), epoch: first === 1 ? this.epoch : null, ops });
  }
  /** Runs `body` holding writes, then sends each client written to its frame. */
  private batch<T>(body: () => T): T {
    this.depth++;
    try {
      return body();
    } finally {
      if (--this.depth === 0) {
        const held = [...this.held];
        this.held.clear();
        for (const client of held) this.flush(client);
      }
    }
  }
  private result(client: Client, seq: number) {
    this.send(client, "command_result", { ack: seq, status: "APPLIED" });
  }
  private reject(client: Client, seq: number, reason: string) {
    this.send(client, "command_result", { ack: seq, status: "REJECTED", reason });
  }
  private disconnect(client: Client, reason: DisconnectReason, detail?: ServerEvents["disconnect"]["detail"]) {
    if (client.closed) return;
    if (reason === "PROTOCOL_ERROR") {
      // A flood's line says what was counted since the allowance was last full, and how long the client took to send it
      // against how long the gateway took to handle it: sent over far longer than handled, a stall outlasted the
      // allowance and the client did not flood. The message that tripped the limit is counted but never read, so the
      // ops are one short of `messages`.
      const flood = detail !== "RATE_LIMIT" ? "" : ` handledMs=${Math.round(this.options.now() - client.drainAt)}`
        + ` sentMs=${Math.round(client.lastSentAt - client.drainSentAt)}`
        + ` ops=${[...client.drainOps].sort((a, b) => b[1] - a[1]).map(([op, count]) => `${op}:${count}`).join(",")}`;
      console.warn(`PROTOCOL_ERROR character=${client.identity.characterId} reason=${detail ?? "ENVELOPE"} messages=${client.messages}${flood}`);
    }
    this.send(client, "disconnect", { reason, ...(detail ? { detail } : {}) });
    this.flush(client);
    client.conn.close(1000, reason);
    this.close(client);
  }
}
