import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { ShardChannel } from "../shard/channel";
import { openDatabase } from "../save/native";
import { executeSql } from "./sql";
import type { SqlTransaction } from "./types";
import { PERSISTENCE_READY, persistenceError, sendTransactions, TransactionReader,
  type FromPersistence, type PersistenceWorkerConfig, type ToPersistence } from "./wire";

const config = JSON.parse(process.argv[2]!) as PersistenceWorkerConfig;
const db = openDatabase(config.database, "FULL");
db.exec(`CREATE TABLE IF NOT EXISTS _frontier_persistence (
  singleton INTEGER PRIMARY KEY CHECK(singleton = 1), revision INTEGER NOT NULL);
  INSERT OR IGNORE INTO _frontier_persistence VALUES (1, 0);`);
let revision = db.query<{ revision: number }, []>("SELECT revision FROM _frontier_persistence WHERE singleton = 1").get()!.revision;
let operations: Promise<void> = Promise.resolve();
let stopping = false, stopScheduled = false, activeRequests = 0;
let shutdownPeer: Peer | undefined, supervisor: Peer | undefined;
const peers = new Set<Peer>(), subscribers = new Set<Peer>();
const authorities = new Map<string, Peer>();

class Peer {
  readonly channel: ShardChannel<ToPersistence, FromPersistence>;
  origin: string | undefined;
  authority: string | undefined;
  initialized = false;
  closed = false;
  rejected = false;
  snapshot: string | undefined;
  reader: TransactionReader | undefined;
  publishing = false;
  sequence = 0;
  revocation = 0;
  constructor(readonly socket: Bun.Socket<unknown>) {
    this.channel = new ShardChannel(socket, messages => receive(this, messages), () => disconnected(this));
    peers.add(this);
  }
}

function removeSnapshot(peer: Peer): void {
  if (!peer.snapshot) return;
  rmSync(peer.snapshot, { force: true });
  peer.snapshot = undefined;
}
function disconnected(peer: Peer): void {
  if (peer.closed) return;
  peer.closed = true;
  peers.delete(peer);
  subscribers.delete(peer);
  if (peer.authority && authorities.get(peer.authority) === peer) authorities.delete(peer.authority);
  removeSnapshot(peer);
  if (peer.reader) { peer.reader = undefined; activeRequests--; }
  peer.channel.close();
  if (peer === supervisor && !stopping) fatal(new Error("Persistence supervisor disconnected"));
  maybeStop();
}
async function rejectPeer(peer: Peer, error: unknown): Promise<void> {
  if (peer.closed || peer.rejected) return;
  peer.rejected = true;
  subscribers.delete(peer);
  if (peer.authority && authorities.get(peer.authority) === peer) authorities.delete(peer.authority);
  removeSnapshot(peer);
  if (peer.reader) { peer.reader = undefined; activeRequests--; }
  try {
    await peer.channel.send([{ t: "error", message: persistenceError(error).message }]);
    await peer.channel.drained();
    // Half-close after the error bytes, rather than terminating and racing their delivery.
    peer.socket.end();
  } catch { disconnected(peer); }
  maybeStop();
}
function schedule(peer: Peer, operation: () => Promise<void>): void {
  const task = operations.then(operation);
  operations = task.catch(error => rejectPeer(peer, error)).catch(error => fatal(error));
}

const persist = db.transaction((transactions: readonly SqlTransaction[], nextRevision: number) => {
  for (const transaction of transactions) {
    for (const statement of transaction) executeSql(db, statement);
  }
  db.run("UPDATE _frontier_persistence SET revision = ? WHERE singleton = 1", [nextRevision]);
});

async function broadcast(origin: string, sequence: number, transactions: readonly SqlTransaction[]): Promise<void> {
  for (const peer of subscribers) {
    if (peer.closed) continue;
    try {
      await peer.channel.send([{ t: "begin", origin, sequence, revision, transactions: transactions.length }]);
      await sendTransactions(peer.channel, transactions);
      await peer.channel.drained();
      if (peer.origin === origin && peer.sequence === sequence) peer.publishing = false;
    } catch { disconnected(peer); }
  }
}

function receive(peer: Peer, messages: ToPersistence[]): void {
  for (const message of messages) {
    if (peer.closed || peer.rejected) return;
    switch (message.t) {
      case "supervise":
        if (stopping || supervisor || peer.origin || message.token !== config.token) {
          throw new Error("Unauthorized persistence supervisor");
        }
        supervisor = peer;
        void peer.channel.send([{ t: "supervised" }]).catch(() => disconnected(peer));
        break;
      case "hello":
        if (stopping || peer === supervisor || peer.origin || typeof message.origin !== "string" || !message.origin.length
          || typeof message.authority !== "string" || !message.authority.length) {
          throw new Error("Unexpected persistence hello");
        }
        if (authorities.has(message.authority)) throw new Error("Persistence authority is already connected");
        peer.origin = message.origin;
        peer.authority = message.authority;
        authorities.set(message.authority, peer);
        schedule(peer, async () => {
          if (peer.closed) return;
          peer.snapshot = join(config.directory, `snapshot-${randomUUID()}.sqlite`);
          // VACUUM INTO reads the live WAL view and produces a self-contained database, never a stale main-file copy.
          db.run("VACUUM INTO ?", [peer.snapshot]);
          // Registration and snapshot revision selection share the commit queue. Every later commit is sent behind it.
          subscribers.add(peer);
          await peer.channel.send([{ t: "snapshot", path: peer.snapshot, revision }]);
          peer.initialized = true;
        });
        break;
      case "snapshot-read":
        if (!peer.initialized || !peer.snapshot) throw new Error("Unexpected persistence snapshot acknowledgement");
        removeSnapshot(peer);
        break;
      case "revoke-authority": {
        if (stopping || !peer.initialized || peer.authority !== "gateway") throw new Error("Unauthorized persistence revocation");
        if (typeof message.authority !== "string" || !message.authority.length || message.authority === peer.authority
          || !Number.isSafeInteger(message.request) || message.request !== peer.revocation + 1) {
          throw new Error("Invalid persistence revocation");
        }
        peer.revocation = message.request;
        const previous = authorities.get(message.authority), request = message.request;
        // Closing cannot wait on the commit queue: its current broadcast may be blocked on this very peer.
        // Completed publications are already queued; disconnect only drops its incomplete reader and later input.
        if (previous) disconnected(previous);
        schedule(peer, async () => {
          if (peer.closed || peer.rejected) return;
          // Every accepted publication ahead of this barrier has committed and finished its broadcast.
          await peer.channel.send([{ t: "authority-revoked", request, revision }]);
          await peer.channel.drained();
        });
        break;
      }
      case "begin":
        if (stopping || !peer.initialized || peer.reader || peer.publishing || message.sequence !== peer.sequence + 1) {
          throw new Error("Unexpected persistence transaction begin");
        }
        peer.reader = new TransactionReader(message.transactions);
        activeRequests++;
        break;
      case "entries":
        if (!peer.reader) throw new Error("Persistence entries without begin");
        peer.reader.accept(message);
        break;
      case "end": {
        if (!peer.reader || !peer.origin) throw new Error("Persistence end without begin");
        const transactions = peer.reader.finish(), origin = peer.origin, sequence = ++peer.sequence;
        peer.reader = undefined;
        peer.publishing = true;
        activeRequests--;
        schedule(peer, async () => {
          const nextRevision = revision + 1;
          // SQL errors roll back the entire staged publication, including its revision. No success is broadcast.
          persist.immediate(transactions, nextRevision);
          revision = nextRevision;
          await broadcast(origin, sequence, transactions);
        });
        maybeStop();
        break;
      }
      case "shutdown":
        if (message.token !== config.token || peer !== supervisor || stopping) throw new Error("Unauthorized persistence shutdown");
        stopping = true;
        shutdownPeer = peer;
        listener.stop(false);
        maybeStop();
        break;
    }
  }
}

function maybeStop(): void {
  if (!stopping || stopScheduled || activeRequests) return;
  stopScheduled = true;
  void operations.then(async () => {
    // All complete requests have committed and their ordered broadcasts have drained before the file is closed.
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close(true);
    if (shutdownPeer && !shutdownPeer.closed) {
      await shutdownPeer.channel.send([{ t: "stopped" }]);
      await shutdownPeer.channel.drained();
      shutdownPeer.socket.end();
    }
    for (const peer of peers) disconnected(peer);
    listener.stop(true);
    rmSync(config.directory, { recursive: true, force: true });
    process.exit(0);
  }).catch(fatal);
}
function fatal(error: unknown): never {
  stopping = true;
  console.error("Persistence owner:", error);
  for (const peer of peers) { try { disconnected(peer); } catch {} }
  try { db.close(true); } catch {}
  try { listener.stop(true); } catch {}
  rmSync(config.directory, { recursive: true, force: true });
  process.exit(1);
}

const sockets = new WeakMap<Bun.Socket<unknown>, Peer>();
const listener = Bun.listen<unknown>({
  unix: config.socketPath,
  socket: {
    open: socket => { sockets.set(socket, new Peer(socket)); },
    data: (socket, data) => sockets.get(socket)!.channel.accept(data),
    drain: socket => sockets.get(socket)!.channel.drain(),
    close: socket => { const peer = sockets.get(socket); if (peer) disconnected(peer); },
    end: socket => { const peer = sockets.get(socket); if (peer) disconnected(peer); },
    error: socket => { const peer = sockets.get(socket); if (peer) disconnected(peer); },
  },
});
// Only the supervisor initiates ordered shutdown, after shard/gateway flushes. Its socket detects parent death.
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => {});
process.stdout.write(`${PERSISTENCE_READY}\n`);
