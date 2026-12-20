// NTP-style offset selection: the shortest round trip in the recent window wins. Selection changes the target,
// never the running clock; correction changes its rate by at most 10%, so advancing frames cannot stall or rewind.
interface ClockSample { at: number; rtt: number; offset: number }
const CORRECTION_RATE = 0.1;

export class ServerClock {
  private samples: ClockSample[] = [];
  private target = 0;
  private initialized = false;
  private advancedAt = 0;
  /** The current, slewed server ms minus performance.now() ms. */
  offset = 0;
  /** The round trip of the last pong, ms; null before the first. */
  rtt: number | null = null;
  constructor(private readonly windowMs = 30_000) {}

  private aim(offset: number, now: number) {
    if (!this.initialized) {
      this.initialized = true;
      this.advancedAt = now;
      this.offset = offset;
    } else this.now(now);
    this.target = offset;
  }

  /** A coarse first estimate from a message, before any pong. Repeated seeds never move the running clock abruptly. */
  seed(serverTime: number, now: number) {
    if (!this.samples.length) this.aim(serverTime - now, now);
  }

  /** A pong: the client sent at `clientTime`, the server stamped `serverTime`, it arrived at `now` (all ms). */
  sample(clientTime: number, serverTime: number, now: number) {
    const rtt = Math.max(0, now - clientTime);
    this.rtt = rtt;
    this.samples.push({ at: now, rtt, offset: serverTime - (clientTime + now) / 2 });
    this.samples = this.samples.filter((sample) => now - sample.at < this.windowMs);
    this.aim(this.samples.reduce((best, sample) => (sample.rtt < best.rtt ? sample : best)).offset, now);
  }

  /** The continuous server clock. Repeated (or older) client times do not spend correction twice. */
  now(now = performance.now()) {
    if (!this.initialized) return now;
    const elapsed = Math.max(0, now - this.advancedAt), limit = elapsed * CORRECTION_RATE;
    this.offset += Math.max(-limit, Math.min(limit, this.target - this.offset));
    this.advancedAt = Math.max(this.advancedAt, now);
    return this.advancedAt + this.offset;
  }

  /** Preserve presentation time on ordinary reconnects; rebase only after prediction is lost and fresh authority arrives. */
  reset(restarted = false) {
    this.samples.length = 0;
    this.rtt = null;
    if (restarted) {
      this.initialized = false;
      this.target = this.offset = this.advancedAt = 0;
    }
  }
}
