import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { connectPersistence } from "../../src/server/persistence/replica";
import { startPersistenceOwner, type PersistenceOwner } from "../../src/server/persistence/owner";
import type { PersistenceReplica, SqlTransaction } from "../../src/server/persistence/types";
import { sendTransactions, type FromPersistence, type ToPersistence } from "../../src/server/persistence/wire";
import { ShardChannel, SHARD_CHANNEL_MAX_FRAME_BYTES } from "../../src/server/shard/channel";
import { openDatabase } from "../../src/server/save/native";

const directories: string[] = [], owners: PersistenceOwner[] = [], replicas: PersistenceReplica[] = [];
const channels: ShardChannel<FromPersistence, ToPersistence>[] = [];
afterEach(async () => {
  for (const replica of replicas.splice(0)) replica.close();
  for (const channel of channels.splice(0)) channel.close();
  for (const owner of owners.splice(0)) await owner.stop();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function saveFile(): string {
  const directory = mkdtempSync("/tmp/frontier-persistence-test-");
  directories.push(directory);
  const path = join(directory, "save.sqlite"), db = openDatabase(path, "FULL");
  db.exec(`CREATE TABLE held (id TEXT PRIMARY KEY, value INTEGER NOT NULL, doubled INTEGER NOT NULL);
    INSERT INTO held VALUES ('a', 0, 0), ('b', 0, 0), ('c', 0, 0);
    CREATE TABLE captures (id TEXT PRIMARY KEY, integer_value INTEGER, payload BLOB, note TEXT);`);
  db.close(true);
  return path;
}
async function ownerFor(path = saveFile()): Promise<PersistenceOwner> {
  const owner = await startPersistenceOwner(path);
  owners.push(owner);
  return owner;
}
async function mirror(owner: PersistenceOwner, authority = `mirror-${crypto.randomUUID()}`): Promise<PersistenceReplica> {
  const replica = await connectPersistence(owner.socketPath, authority);
  replicas.push(replica);
  return replica;
}
function held(replica: PersistenceReplica, id: string): { value: number; doubled: number } {
  return replica.db.query<{ value: number; doubled: number }, [string]>("SELECT value, doubled FROM held WHERE id = ?").get(id)!;
}
async function rawConnection(owner: PersistenceOwner, receive: (message: FromPersistence) => void, authority = `mirror-${crypto.randomUUID()}`) {
  let channel: ShardChannel<FromPersistence, ToPersistence> | undefined;
  let socket: Bun.Socket<unknown> | undefined;
  const closed = Promise.withResolvers<void>();
  const snapshot = Promise.withResolvers<Extract<FromPersistence, { t: "snapshot" }>>();
  const error = Promise.withResolvers<string>();
  void snapshot.promise.catch(() => {});
  void error.promise.catch(() => {});
  await Bun.connect<unknown>({
    unix: owner.socketPath,
    socket: {
      open: connection => {
        socket = connection;
        channel = new ShardChannel(connection, messages => {
          for (const message of messages) {
            if (message.t === "snapshot") snapshot.resolve(message);
            if (message.t === "error") error.resolve(message.message);
            receive(message);
          }
        }, failure => { snapshot.reject(failure); error.reject(failure); closed.resolve(); });
      },
      data: (_socket, data) => channel!.accept(data),
      drain: () => channel!.drain(),
      close: () => { channel?.disconnect(); closed.resolve(); },
      end: () => { channel?.disconnect(); closed.resolve(); },
      error: () => { channel?.disconnect(); closed.resolve(); },
    },
  });
  if (!channel) throw new Error("Test persistence connection did not open");
  channels.push(channel);
  await channel.send([{ t: "hello", origin: crypto.randomUUID(), authority }]);
  return { channel, snapshot: snapshot.promise, error: error.promise,
    /** Half-closes the stream: the owner closes its own side only once it has let this peer go. */
    released: () => { socket!.shutdown(); return closed.promise; } };
}

// The writer's own crash trace reaches this run's stderr: the owner leaves a worker's last words to the operator.
test("owner startup rejects an exited writer instead of waiting forever for readiness", async () => {
  await expect(startPersistenceOwner(dirname(saveFile()))).rejects.toThrow(/before ready/);
});

test("one real writer persists disjoint held-row transactions from three memory mirrors without BUSY", async () => {
  const owner = await ownerFor(), mirrors = await Promise.all([mirror(owner), mirror(owner), mirror(owner)]);
  for (const replica of mirrors)
    expect(replica.db.query<{ file: string }, []>("PRAGMA database_list").all().every(row => row.file === "")).toBe(true);
  let latest = 0;
  for (const round of [1, 2]) {
    const committed = await Promise.all(mirrors.map(async (replica, index) => {
      const id = ["a", "b", "c"][index]!;
      replica.db.transaction(() => {
        replica.db.query("UPDATE held SET value = ? WHERE id = ?").run(round, id);
        replica.db.query("UPDATE held SET doubled = ? WHERE id = ?").run(round * 2, id);
      }).immediate();
      expect(held(replica, id)).toEqual({ value: round, doubled: round * 2 });
      const publication = replica.flush();
      expect(replica.hasPending).toBe(true);
      const revision = await publication;
      expect(replica.hasPending).toBe(false);
      return revision;
    }));
    latest = Math.max(...committed);
    await Promise.all(mirrors.map(replica => replica.waitFor(latest)));
    for (const replica of mirrors) for (const id of ["a", "b", "c"]) {
      expect(held(replica, id)).toEqual({ value: round, doubled: round * 2 });
    }
  }
  const fresh = await mirror(owner);
  expect(fresh.revision).toBe(latest);
  expect(held(fresh, "c")).toEqual({ value: 2, doubled: 4 });
});

test("flush and revision barriers serialize publications while preserving later synchronous writes", async () => {
  const owner = await ownerFor(), writer = await mirror(owner), observer = await mirror(owner);
  writer.db.run("UPDATE held SET value = 1, doubled = 2 WHERE id = 'a'");
  let applied = false;
  const barrier = observer.waitFor(writer.revision + 1).then(() => { applied = true; });
  const first = writer.flush();
  expect(writer.hasPending).toBe(true);
  expect(applied).toBe(false);
  writer.db.run("UPDATE held SET value = 2, doubled = 4 WHERE id = 'a'");
  const second = writer.flush();
  expect(held(writer, "a")).toEqual({ value: 2, doubled: 4 });
  const firstRevision = await first;
  await barrier;
  const secondRevision = await second;
  expect(secondRevision).toBe(firstRevision + 1);
  await observer.waitFor(secondRevision);
  expect(held(observer, "a")).toEqual({ value: 2, doubled: 4 });
  expect(writer.hasPending).toBe(false);
});

test("writer-order rebase keeps optimistic absolute writes and does not double-apply own increments", async () => {
  const owner = await ownerFor(), first = await mirror(owner), second = await mirror(owner);
  second.db.run("UPDATE held SET value = 20 WHERE id = 'a'");
  first.db.run("UPDATE held SET value = 10 WHERE id = 'a'");
  const foreign = await first.flush();
  await second.waitFor(foreign);
  expect(held(second, "a").value).toBe(20);
  const absolute = await second.flush();
  await first.waitFor(absolute);
  expect(held(first, "a").value).toBe(20);
  second.db.run("UPDATE held SET value = value + 1 WHERE id = 'a'");
  first.db.run("UPDATE held SET value = value + 5 WHERE id = 'a'");
  const incrementForeign = await first.flush();
  await second.waitFor(incrementForeign);
  expect(held(second, "a").value).toBe(26);
  const incrementOwn = await second.flush();
  await first.waitFor(incrementOwn);
  expect(held(second, "a").value).toBe(26);
  expect(held(first, "a").value).toBe(26);
  expect(held(await mirror(owner), "a").value).toBe(26);
});

test("a fresh mirror catches every ordered commit racing its WAL-correct snapshot and restart", async () => {
  const path = saveFile(), owner = await ownerFor(path), writer = await mirror(owner);
  writer.db.run("UPDATE held SET value = 1, doubled = 2 WHERE id = 'a'");
  const before = await writer.flush();
  // Commits remain in the WAL while new peers bootstrap; copying just the main database would lose them.
  const joining = mirror(owner);
  let latest = before;
  for (let value = 2; value <= 30; value++) {
    writer.db.run("UPDATE held SET value = ?, doubled = ? WHERE id = 'a'", [value, value * 2]);
    latest = await writer.flush();
  }
  const fresh = await joining;
  await fresh.waitFor(latest);
  expect(held(fresh, "a")).toEqual({ value: 30, doubled: 60 });
  const socketDirectory = dirname(owner.socketPath);
  await owner.stop();
  expect(existsSync(socketDirectory)).toBe(false);
  const restarted = await ownerFor(path), restored = await mirror(restarted);
  expect(restored.revision).toBe(latest);
  expect(held(restored, "a")).toEqual({ value: 30, doubled: 60 });
  restored.db.run("UPDATE held SET value = value + 1 WHERE id = 'a'");
  expect(await restored.flush()).toBe(latest + 1);
});

test("transactions and single bindings larger than an 8 MiB frame publish and replay atomically", async () => {
  const owner = await ownerFor(), writer = await mirror(owner), observer = await mirror(owner);
  const note = `${"x".repeat(SHARD_CHANNEL_MAX_FRAME_BYTES)}\\\"\n🛰${"λ".repeat(32768)}`;
  writer.db.transaction(() => {
    writer.db.query("INSERT INTO captures (id, integer_value, note) VALUES (?, ?, ?)").run("large", 7, note);
    writer.db.run("UPDATE held SET value = 7, doubled = 14 WHERE id = 'a'");
  })();
  const revision = await writer.flush();
  await observer.waitFor(revision);
  expect(observer.db.query<{ note: string }, []>("SELECT note FROM captures WHERE id = 'large'").get()!.note).toBe(note);
  expect(held(observer, "a")).toEqual({ value: 7, doubled: 14 });
  expect(observer.revision).toBe(revision);
});

test("SQL rejection rolls back the owner's entire publication, reports failure, and removes acknowledged snapshots", async () => {
  const owner = await ownerFor(), observer = await mirror(owner);
  const raw = await rawConnection(owner, () => {}), snapshot = await raw.snapshot;
  expect(existsSync(snapshot.path)).toBe(true);
  const snapshotDb = Database.deserialize(await Bun.file(snapshot.path).bytes());
  expect(snapshotDb.query<{ value: number }, []>("SELECT value FROM held WHERE id = 'a'").get()!.value).toBe(0);
  snapshotDb.close(true);
  await raw.channel.send([{ t: "snapshot-read" }, { t: "begin", sequence: 1, transactions: 1 }]);
  const invalid: SqlTransaction = [
    { sql: "UPDATE held SET value = 77, doubled = 154 WHERE id = 'a'", bindings: [] },
    { sql: "INSERT INTO held VALUES ('a', 99, 198)", bindings: [] },
  ];
  await sendTransactions(raw.channel, [invalid]);
  expect(await raw.error).toMatch(/UNIQUE|PRIMARY KEY|constraint/i);
  expect(existsSync(snapshot.path)).toBe(false);
  expect(observer.revision).toBe(snapshot.revision);
  const fresh = await mirror(owner);
  expect(fresh.revision).toBe(snapshot.revision);
  expect(held(fresh, "a")).toEqual({ value: 0, doubled: 0 });
  fresh.db.run("UPDATE held SET value = 1 WHERE id = 'a'");
  const revision = await fresh.flush();
  await observer.waitFor(revision);
  expect(held(observer, "a").value).toBe(1);
});

test("incomplete streamed transactions remain invisible until their atomic end marker", async () => {
  const owner = await ownerFor(), observer = await mirror(owner);
  const committed = Promise.withResolvers<number>();
  void committed.promise.catch(() => {});
  let revision = 0;
  const raw = await rawConnection(owner, message => {
    if (message.t === "begin") revision = message.revision;
    if (message.t === "end") committed.resolve(revision);
  });
  void raw.error.then(message => committed.reject(new Error(message)), committed.reject);
  await raw.snapshot;
  await raw.channel.send([
    { t: "snapshot-read" }, { t: "begin", sequence: 1, transactions: 1 },
    { t: "entries", transaction: 0, text: JSON.stringify({
      sql: "UPDATE held SET value = 3 WHERE id = 'a'", bindings: [],
    }), end: true },
  ]);
  const during = await mirror(owner);
  expect(held(during, "a")).toEqual({ value: 0, doubled: 0 });
  expect(observer.revision).toBe(0);
  await raw.channel.send([
    { t: "entries", transaction: 0, text: JSON.stringify({
      sql: "UPDATE held SET doubled = 6 WHERE id = 'a'", bindings: [],
    }), end: true },
    { t: "end" },
  ]);
  const complete = await committed.promise;
  await Promise.all([observer.waitFor(complete), during.waitFor(complete)]);
  expect(held(observer, "a")).toEqual({ value: 3, doubled: 6 });
  expect(held(during, "a")).toEqual({ value: 3, doubled: 6 });
});

test("authority hello admits one live actor and releases its identity after disconnect", async () => {
  const owner = await ownerFor(), authority = "shard:admission";
  const first = await rawConnection(owner, () => {}, authority);
  const snapshot = await first.snapshot;
  await expect(connectPersistence(owner.socketPath, authority)).rejects.toThrow(/disconnect|closed/i);
  await expect(connectPersistence(owner.socketPath, "")).rejects.toThrow(/disconnect|closed/i);
  await first.released();
  expect(existsSync(snapshot.path)).toBe(false);
  const replacement = await mirror(owner, authority);
  replacement.db.run("UPDATE held SET value = 4 WHERE id = 'a'");
  expect(await replacement.flush()).toBe(1);
  expect(held(await mirror(owner), "a").value).toBe(4);
});

test("only gateway may revoke authority, including when a raw peer bypasses the replica API", async () => {
  const owner = await ownerFor(), writer = await mirror(owner);
  await expect(writer.revokeAuthority("shard:other")).rejects.toThrow(/gateway/i);
  writer.db.run("UPDATE held SET value = 2 WHERE id = 'a'");
  expect(await writer.flush()).toBe(1);
  const raw = await rawConnection(owner, () => {});
  await raw.snapshot;
  await raw.channel.send([{ t: "revoke-authority", authority: "shard:other", request: 1 }]);
  await expect(raw.error).rejects.toThrow(/disconnect|closed/i);
  expect(held(await mirror(owner), "a").value).toBe(2);
});

test("gateway revocation flushes its staged writes, applies the fence, and rejects the revoked writer", async () => {
  const owner = await ownerFor(), gateway = await mirror(owner, "gateway"), authority = "shard:handoff";
  const old = await mirror(owner, authority);
  old.db.run("UPDATE held SET value = 5, doubled = 10 WHERE id = 'a'");
  expect(await old.flush()).toBe(1);
  const cached = old.db.query("UPDATE held SET value = 99 WHERE id = 'a'");
  gateway.db.run("UPDATE held SET value = 7, doubled = 14 WHERE id = 'b'");
  const fenced = await gateway.revokeAuthority(authority);
  expect(fenced).toBe(2);
  expect(gateway.revision).toBe(fenced);
  expect(gateway.hasPending).toBe(false);
  expect(held(gateway, "a")).toEqual({ value: 5, doubled: 10 });
  await expect(old.waitFor(fenced + 1)).rejects.toThrow(/disconnect|closed/i);
  await expect(old.flush()).rejects.toThrow(/disconnect|closed/i);
  expect(() => cached.run()).toThrow();
  const replacement = await mirror(owner, authority);
  expect(replacement.revision).toBe(fenced);
  expect(held(replacement, "b")).toEqual({ value: 7, doubled: 14 });
  replacement.db.run("UPDATE held SET value = 8, doubled = 16 WHERE id = 'a'");
  await gateway.waitFor(await replacement.flush());
  expect(held(gateway, "a")).toEqual({ value: 8, doubled: 16 });
  expect(await gateway.revokeAuthority("shard:already-absent")).toBe(gateway.revision);
});

test("foreign replay conflicts fail closed instead of reporting successful optimistic writes", async () => {
  const owner = await ownerFor(), first = await mirror(owner), conflicting = await mirror(owner);
  first.db.run("INSERT INTO captures (id, note) VALUES ('same-key', 'durable')");
  conflicting.db.run("INSERT INTO captures (id, note) VALUES ('same-key', 'optimistic')");
  const cached = conflicting.db.query("UPDATE held SET value = 9 WHERE id = 'b'");
  const fenced = conflicting.waitFor(1);
  void fenced.catch(() => {});
  await first.flush();
  await expect(fenced).rejects.toThrow(/UNIQUE|PRIMARY KEY|constraint/i);
  expect(conflicting.hasPending).toBe(true);
  await expect(conflicting.flush()).rejects.toThrow(/UNIQUE|PRIMARY KEY|constraint/i);
  expect(() => cached.run()).toThrow();
  const fresh = await mirror(owner);
  expect(fresh.db.query<{ note: string }, []>("SELECT note FROM captures WHERE id = 'same-key'").get()!.note).toBe("durable");
});
