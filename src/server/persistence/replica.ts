import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { ShardChannel } from "../shard/channel";
import { createSqlJournal } from "./sql";
import type { PersistenceReplica, SqlDatabase, SqlJournal, SqlTransaction } from "./types";
import { persistenceError, sendTransactions, TransactionReader, type FromPersistence, type ToPersistence } from "./wire";

type CommitBegin = Extract<FromPersistence, { t: "begin" }>;
interface RevisionWaiter { revision: number; resolve(): void; reject(error: Error): void }
interface Revocation { resolve(revision: number): void; reject(error: Error): void }
interface Publication {
  sequence: number;
  transactions: readonly SqlTransaction[];
  promise: Promise<number>;
  resolve(revision: number): void;
  reject(error: Error): void;
}

class Replica implements PersistenceReplica {
  readonly origin = randomUUID();
  readonly ready = Promise.withResolvers<void>();
  readonly channel: ShardChannel<FromPersistence, ToPersistence>;
  private native: Database | undefined;
  private journal: SqlJournal | undefined;
  private failure: Error | undefined;
  private staged: SqlTransaction[] = [];
  private publication: Publication | undefined;
  private incoming: { begin: CommitBegin; reader: TransactionReader } | undefined;
  private sequence = 0;
  private revocation = 0;
  private currentRevision = 0;
  private readonly waiters = new Set<RevisionWaiter>();
  private readonly revocations = new Map<number, Revocation>();

  constructor(socket: Bun.Socket<unknown>, private readonly authority: string) {
    void this.ready.promise.catch(() => {});
    this.channel = new ShardChannel(socket, messages => this.receive(messages), error => this.fail(error));
    void this.channel.send([{ t: "hello", origin: this.origin, authority }]).catch(error => this.fail(persistenceError(error)));
  }
  get db(): SqlDatabase {
    if (this.failure) throw this.failure;
    if (!this.journal) throw new Error("Persistence replica is not ready");
    return this.journal.db;
  }
  get revision(): number { return this.currentRevision; }
  // Failed replicas must not take the gateway's synchronous delivery fast path around flush rejection.
  get hasPending(): boolean { return this.failure !== undefined || this.staged.length > 0 || this.publication !== undefined; }

  flush(): Promise<number> {
    if (this.failure) return Promise.reject(this.failure);
    if (this.publication) {
      // There is at most one encoded publication. Later synchronous writes remain unencoded until it is durable.
      return this.staged.length ? this.publication.promise.then(() => this.flush()) : this.publication.promise;
    }
    if (!this.staged.length) return Promise.resolve(this.currentRevision);
    const transactions = this.staged;
    this.staged = [];
    const sequence = ++this.sequence;
    const confirmation = Promise.withResolvers<number>();
    void confirmation.promise.catch(() => {});
    const publication: Publication = {
      sequence, transactions, resolve: confirmation.resolve, reject: confirmation.reject,
      promise: this.publish(sequence, transactions, confirmation.promise).then(revision => {
        if (this.publication === publication) this.publication = undefined;
        return revision;
      }, error => {
        this.fail(persistenceError(error));
        throw this.failure;
      }),
    };
    this.publication = publication;
    void publication.promise.catch(() => {});
    return publication.promise;
  }
  waitFor(revision: number): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    if (!Number.isSafeInteger(revision) || revision < 0) return Promise.reject(new Error("Invalid persistence revision"));
    if (revision <= this.currentRevision) return Promise.resolve();
    const waiter = Promise.withResolvers<void>();
    this.waiters.add({ revision, resolve: waiter.resolve, reject: waiter.reject });
    return waiter.promise;
  }
  async revokeAuthority(authority: string): Promise<number> {
    if (this.authority !== "gateway") throw new Error("Only gateway may revoke persistence authority");
    if (!authority.length || authority === this.authority) throw new Error("Invalid persistence revocation authority");
    await this.flush();
    if (this.failure) throw this.failure;
    const request = ++this.revocation, response = Promise.withResolvers<number>();
    void response.promise.catch(() => {});
    this.revocations.set(request, response);
    try {
      await this.channel.send([{ t: "revoke-authority", authority, request }]);
      const revision = await response.promise;
      await this.waitFor(revision);
      return revision;
    } finally {
      this.revocations.delete(request);
    }
  }
  close(): void { this.fail(new Error("Persistence replica closed")); }

  fail(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    this.ready.reject(error);
    this.publication?.reject(error);
    this.publication = undefined;
    for (const waiter of this.waiters) waiter.reject(error);
    this.waiters.clear();
    for (const revocation of this.revocations.values()) revocation.reject(error);
    this.revocations.clear();
    this.staged = [];
    this.incoming = undefined;
    this.channel.close();
    // Finalizing native statements also makes previously cached business statements fail closed.
    this.native?.close(true);
    this.native = undefined;
    this.journal = undefined;
  }

  private async publish(sequence: number, transactions: readonly SqlTransaction[], confirmation: Promise<number>): Promise<number> {
    await this.channel.send([{ t: "begin", sequence, transactions: transactions.length }]);
    await sendTransactions(this.channel, transactions);
    await this.channel.drained();
    return confirmation;
  }
  private async receive(messages: FromPersistence[]): Promise<void> {
    for (const message of messages) {
      if (this.failure) throw this.failure;
      switch (message.t) {
        case "snapshot": {
          if (this.journal || this.incoming || !Number.isSafeInteger(message.revision) || message.revision < 0) {
            throw new Error("Unexpected persistence snapshot");
          }
          const bytes = await Bun.file(message.path).bytes();
          if (this.failure) throw this.failure;
          this.native = Database.deserialize(bytes);
          this.native.exec("PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF; PRAGMA foreign_keys = ON;");
          this.journal = createSqlJournal(this.native, transaction => {
            if (this.failure) throw this.failure;
            this.staged.push(transaction);
          });
          this.currentRevision = message.revision;
          await this.channel.send([{ t: "snapshot-read" }]);
          this.ready.resolve();
          break;
        }
        case "begin":
          if (!this.journal || this.incoming || message.revision !== this.currentRevision + 1) {
            throw new Error("Persistence commit revision gap");
          }
          if (message.origin === this.origin && message.sequence !== this.publication?.sequence) {
            throw new Error("Unexpected persistence confirmation");
          }
          this.incoming = { begin: message, reader: new TransactionReader(message.transactions) };
          break;
        case "entries":
          if (!this.incoming) throw new Error("Persistence entries without begin");
          this.incoming.reader.accept(message);
          break;
        case "end": {
          const commit = this.incoming;
          if (!commit) throw new Error("Persistence end without begin");
          const own = commit.begin.origin === this.origin;
          const unacknowledged = own ? [] : this.publication?.transactions ?? [];
          const pending = unacknowledged.length ? [...unacknowledged, ...this.staged] : this.staged;
          // Rebuild in writer order, then restore optimistic read-your-writes. An own increment must not apply twice.
          this.journal!.rebase(commit.reader.finish(), pending);
          if (own) this.publication!.transactions = [];
          // Neither a durable origin confirmation nor a foreign revision is visible before complete application.
          this.currentRevision = commit.begin.revision;
          this.incoming = undefined;
          if (commit.begin.origin === this.origin) this.publication!.resolve(this.currentRevision);
          for (const waiter of this.waiters) {
            if (waiter.revision <= this.currentRevision) { this.waiters.delete(waiter); waiter.resolve(); }
          }
          break;
        }
        case "authority-revoked": {
          const response = this.revocations.get(message.request);
          if (!response || this.incoming || !Number.isSafeInteger(message.revision) || message.revision < 0) {
            throw new Error("Unexpected persistence revocation response");
          }
          this.revocations.delete(message.request);
          response.resolve(message.revision);
          break;
        }
        case "error": throw new Error(`Persistence owner: ${message.message}`);
        case "stopped": throw new Error("Persistence owner stopped");
        case "supervised": throw new Error("Unexpected persistence supervisor response");
      }
    }
  }
}

/** The file path is never opened here: a private WAL-correct snapshot becomes a synchronous in-memory authority. */
export async function connectPersistence(socketPath: string, authority: string): Promise<PersistenceReplica> {
  let replica: Replica | undefined;
  await Bun.connect<unknown>({
    unix: socketPath,
    socket: {
      open: socket => { replica = new Replica(socket, authority); },
      data: (_socket, data) => replica!.channel.accept(data),
      drain: () => replica!.channel.drain(),
      close: () => replica?.channel.disconnect(),
      end: () => replica?.channel.disconnect(),
      error: (_socket, error) => replica?.fail(error),
    },
  });
  if (!replica) throw new Error("Persistence connection did not open");
  await replica.ready.promise;
  return replica;
}
