// What one shard numbers for its clients to match against each other within a session: a cast and its end, a shot and
// its landing, a hit, an enemy's life (`enemy-12`). One count for all of them, so no two share a number while the
// shard runs; a client forgets them with its session, and the next shard counts afresh (shared/protocol/ids.ts).
import type { ActionId, EventId } from "../../shared/protocol/ids";

export class Serial {
  private last = 0;
  action(): ActionId {
    return ++this.last as ActionId;
  }
  event(): EventId {
    return ++this.last as EventId;
  }
  /** A fresh number for an entity or spawn id this shard makes. */
  next(): number {
    return ++this.last;
  }
}
