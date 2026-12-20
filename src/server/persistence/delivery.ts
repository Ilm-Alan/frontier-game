import { outboundFrameBytes, type OutboundFrame } from "../../shared/protocol/envelope";
import type { PersistenceReplica } from "./types";

const MAX_PENDING_BYTES = 1024 * 1024;

/** Idle sockets stay synchronous; optimistic authority output waits for its durable write barrier. */
export class DurableDelivery {
  private tail: Promise<void> | null = null;
  private bytes = 0;
  private ended = false;
  private failed = false;

  constructor(private readonly store: Pick<PersistenceReplica, "hasPending" | "flush">, private readonly write: (frame: OutboundFrame) => void,
    private readonly failure: (error: unknown) => void) {}

  send(frame: OutboundFrame): void {
    if (this.ended || this.failed) return;
    if (!this.tail && !this.store.hasPending) { this.write(frame); return; }
    const bytes = outboundFrameBytes(frame);
    if (this.bytes + bytes > MAX_PENDING_BYTES) {
      this.fail(new Error("Durable socket output exceeded its bounded queue"));
      return;
    }
    this.bytes += bytes;
    let committed: Promise<number>;
    try { committed = this.store.flush(); }
    catch (error) { this.bytes -= bytes; this.fail(error); return; }
    // Install the rejection handler immediately, even while an earlier frame is still waiting.
    const barrier = committed.then(() => null, error => ({ error }));
    const previous = this.tail ?? Promise.resolve();
    const pending = previous.then(async () => {
      try {
        const rejected = await barrier;
        if (rejected) this.fail(rejected.error);
        else if (!this.failed) this.write(frame);
      } catch (error) { this.fail(error); }
      finally { this.bytes -= bytes; }
    });
    this.tail = pending;
    void pending.then(() => { if (this.tail === pending) this.tail = null; });
  }

  close(close: () => void): void {
    if (this.ended) return;
    this.ended = true;
    if (this.tail) void this.tail.then(close);
    else close();
  }

  private fail(error: unknown): void {
    if (this.failed) return;
    this.failed = true;
    this.failure(error);
  }
}
