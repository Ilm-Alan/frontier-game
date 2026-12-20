import type { SqlDatabase } from "../persistence/types";
import { captainNameKey } from "../../shared/captain-name";
import type { Friend, FriendRequest, FriendsState, ServerEvents } from "../../shared/protocol/entities";
import { FRIENDS_CAP } from "../../shared/protocol/entities";
import { friendOf } from "../shard/store";
import { levelAt } from "../../shared/rules";

interface FriendIO {
  online(id: string): boolean;
  status(id: string): Pick<Friend, "online" | "shard" | "afk">;
  send<K extends keyof ServerEvents>(id: string, op: K, d: ServerEvents[K]): void;
  /** Server clock, ms. */
  now(): number;
}
interface Pending { fromId: string; toId: string; expiresAt: number }
const REQUEST_MS = 60_000;

/**
 * Only accepted, reciprocal friendships authorize presence and ship access, and only those are stored. A request is
 * a transient offer held in memory like a party invitation: it names its sender to the target, never location, and
 * lapses after a minute.
 */
export class Friends {
  private readonly pending = new Map<string, Pending>();
  constructor(private readonly db: SqlDatabase, private readonly io: FriendIO) {}

  list(id: string): Friend[] {
    return this.db.query<{ id: string; name: string; xp: number }, [string]>(
      `SELECT c.id, c.name, c.xp FROM friends f JOIN characters c ON c.id = f.friend_id
       JOIN friends reciprocal ON reciprocal.character_id = f.friend_id AND reciprocal.friend_id = f.character_id
       WHERE f.character_id = ? ORDER BY c.name_key`).all(id).map(row =>
        ({ id: row.id, name: row.name, level: levelAt(row.xp), ...this.io.status(row.id) }));
  }
  state(id: string): FriendsState {
    return { friends: this.list(id), incoming: this.incoming(id) };
  }
  private incoming(id: string): FriendRequest[] {
    const now = this.io.now(), name = this.db.query<{ name: string }, [string]>("SELECT name FROM characters WHERE id = ?");
    return [...this.pending.values()].filter(request => request.toId === id && request.expiresAt > now)
      .map(request => ({ id: request.fromId, name: name.get(request.fromId)!.name, expiresAt: request.expiresAt }));
  }
  private live(from: string, to: string): Pending | undefined {
    const request = this.pending.get(`${from}>${to}`);
    return request && request.expiresAt > this.io.now() ? request : undefined;
  }
  private count(id: string): number {
    return this.db.query<{ n: number }, [string]>(`SELECT COUNT(*) AS n FROM friends f
      JOIN friends reciprocal ON reciprocal.character_id = f.friend_id AND reciprocal.friend_id = f.character_id
      WHERE f.character_id = ?`).get(id)!.n;
  }
  /** Makes the two captains friends, once neither list is full. */
  private befriend(a: string, b: string) {
    this.db.transaction(() => {
      if (this.count(a) >= FRIENDS_CAP || this.count(b) >= FRIENDS_CAP) throw new Error("FRIENDS_FULL");
      const add = this.db.query("INSERT OR IGNORE INTO friends (character_id, friend_id) VALUES (?, ?)");
      add.run(a, b); add.run(b, a);
    })();
    this.pending.delete(`${a}>${b}`);
    this.pending.delete(`${b}>${a}`);
  }
  sync(id: string) {
    if (this.io.online(id)) this.io.send(id, "friends_sync", this.state(id));
  }
  presence(id: string) {
    for (const row of this.db.query<{ character_id: string }, [string]>(`SELECT f.character_id FROM friends f
      JOIN friends reciprocal ON reciprocal.character_id = f.friend_id AND reciprocal.friend_id = f.character_id
      WHERE f.friend_id = ?`).all(id)) this.sync(row.character_id);
  }
  /** Drops the requests that went unanswered: their targets' cards go. */
  tick(now: number) {
    for (const [key, request] of this.pending)
      if (request.expiresAt <= now) {
        this.pending.delete(key);
        this.sync(request.toId);
      }
  }
  /** Asks the captain `name` to be friends; if they have already asked this captain, they become friends at once. */
  request(id: string, name: string) {
    const target = this.db.query<{ id: string }, [string]>("SELECT id FROM characters WHERE name_key = ?").get(captainNameKey(name))?.id;
    if (!target) throw new Error("NO_SUCH_CAPTAIN");
    if (target === id) throw new Error("FRIEND_SELF");
    if (friendOf(this.db, id, target)) throw new Error("ALREADY_FRIENDS");
    if (this.live(id, target)) throw new Error("FRIEND_ALREADY_REQUESTED");
    if (this.count(id) >= FRIENDS_CAP) throw new Error("FRIENDS_FULL");
    if (this.live(target, id)) {
      this.befriend(id, target);
      this.sync(id); this.sync(target);
      return;
    }
    this.pending.set(`${id}>${target}`, { fromId: id, toId: target, expiresAt: this.io.now() + REQUEST_MS });
    this.sync(target);
  }
  respond(id: string, from: string, accept: boolean) {
    if (!this.live(from, id)) throw new Error("INVALID_TARGET");
    if (accept) this.befriend(id, from);
    else this.pending.delete(`${from}>${id}`);
    this.sync(id);
    if (accept) this.sync(from);
  }
  remove(id: string, target: string) {
    this.db.transaction(() => {
      this.db.query("DELETE FROM friends WHERE (character_id = ? AND friend_id = ?) OR (character_id = ? AND friend_id = ?)").run(id, target, target, id);
    })();
    this.sync(id); this.sync(target);
  }
}
