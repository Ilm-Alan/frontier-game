import { dlopen, FFIType } from "bun:ffi";
import { closeSync, ftruncateSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, unlinkSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** One per machine, beside the shared Chrome install, so every checkout and copy of the tree queues together. */
const DIR = join(homedir(), ".cache/frontier/gpu");
const QUEUE = join(DIR, "queue");
/** Processes drawing at once, machine-wide. */
const SLOTS = Math.max(1, Math.floor(Number(process.env.FRONTIER_GPU_SLOTS ?? 1)) || 1);
const POLL_MS = 200;
/** A waiter refreshes its ticket every poll; one this stale belongs to a process that died or stopped polling. */
const TICKET_STALE_MS = 15_000;
const SAY_EVERY_MS = 30_000;
/** Past this a turn is not queueing but a holder that is stuck: the wait fails, naming it. */
const MAX_WAIT_MS = 30 * 60_000;

const LOCK_EX = 2, LOCK_NB = 4, LOCK_UN = 8;
let flockFn: ((fd: number, operation: number) => number) | undefined;
function flock(fd: number, operation: number): boolean {
  flockFn ??= dlopen(process.platform === "darwin" ? "/usr/lib/libSystem.B.dylib" : "libc.so.6", {
    flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  }).symbols.flock as (fd: number, operation: number) => number;
  return flockFn(fd, operation) === 0;
}

interface Holder { pid: number; what: string; since: number }
interface Held { fd: number; count: number; drained: Promise<void>; drain: () => void }

/** This process's turn: one lock however many of its pages draw under it. */
let held: Held | null = null;
let acquiring: Promise<void> | null = null;
/** Callers in this process waiting on `acquiring`: with none left it gives up its place. */
let wanted = 0;
const tickets = new Set<string>();
/** Tells apart this process's tickets taken in the same millisecond (the pid tells processes apart). */
let ticketCount = 0;
let cleanup = false;

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

/** The queue's live tickets, oldest first; dead and stale ones are removed. */
function liveTickets(): string[] {
  let names: string[];
  try { names = readdirSync(QUEUE); } catch { return []; }
  const now = Date.now();
  return names.sort().filter(name => {
    const pid = Number(name.split("-")[1]);
    const path = join(QUEUE, name);
    let fresh = false;
    try { fresh = now - statSync(path).mtimeMs < TICKET_STALE_MS; } catch { return false; }
    if (pid === process.pid ? tickets.has(path) : fresh && alive(pid)) return true;
    if (pid !== process.pid) try { unlinkSync(path); } catch { /* another waiter removed it */ }
    return false;
  });
}

function holders(): Holder[] {
  const found: Holder[] = [];
  for (let slot = 0; slot < SLOTS; slot++) {
    try {
      const holder = JSON.parse(readFileSync(join(DIR, `slot-${slot}.lock`), "utf8")) as Holder;
      if (alive(holder.pid)) found.push(holder);
    } catch { /* free, or never taken */ }
  }
  return found;
}

function describeHolders(): string {
  const now = Date.now();
  const list = holders().map(holder => `pid ${holder.pid} for ${Math.round((now - holder.since) / 1000)} s (${holder.what})`);
  return list.length ? `held by ${list.join("; ")}` : "its holder is finishing";
}

function label(what: string): string {
  const command = process.argv.slice(1).join(" ").replace(/\s+/g, " ").slice(0, 160);
  return what ? `${command}: ${what}` : command;
}

function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  signal.throwIfAborted();
  const { promise: settled, resolve, reject } = Promise.withResolvers<T>();
  const aborted = () => reject(signal.reason);
  signal.addEventListener("abort", aborted, { once: true });
  promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted));
  return settled;
}

/** Queues for a slot and locks it; gives up its place once no caller in this process still wants it. */
async function takeSlot(what: string, say: (line: string) => void): Promise<void> {
  mkdirSync(QUEUE, { recursive: true });
  const since = Date.now();
  // A ticket sorts after every ticket already queued, whatever the clock says: one taken in the same millisecond as a
  // waiter's would otherwise sort by pid, and a process letting the turn go round could queue ahead of whom it yields to.
  const place = Math.max(since, Number(liveTickets().at(-1)?.split("-")[0] ?? 0) + 1);
  const name = `${String(place).padStart(15, "0")}-${process.pid}-${String(++ticketCount).padStart(6, "0")}`;
  const ticket = join(QUEUE, name);
  tickets.add(ticket);
  if (!cleanup) {
    cleanup = true;
    process.on("exit", () => { for (const path of tickets) try { unlinkSync(path); } catch { /* gone */ } });
  }
  writeFileSync(ticket, "");
  let said = 0;
  try {
    for (;;) {
      if (wanted === 0) return;
      try { utimesSync(ticket, new Date(), new Date()); }
      catch { writeFileSync(ticket, ""); } // pruned while this process stalled: back in its place
      const queue = liveTickets();
      const ahead = queue.indexOf(name);
      if (ahead >= 0 && ahead < SLOTS) {
        for (let slot = 0; slot < SLOTS; slot++) {
          const fd = openSync(join(DIR, `slot-${slot}.lock`), "a+");
          if (!flock(fd, LOCK_EX | LOCK_NB)) { closeSync(fd); continue; }
          ftruncateSync(fd, 0);
          writeSync(fd, JSON.stringify({ pid: process.pid, what: label(what), since: Date.now() } satisfies Holder), 0);
          const { promise: drained, resolve: drain } = Promise.withResolvers<void>();
          held = { fd, count: 0, drained, drain };
          if (said) say(`[gpu] took the machine's GPU turn after ${Math.round((Date.now() - since) / 1000)} s`);
          return;
        }
      }
      const waited = Date.now() - since;
      if (waited > MAX_WAIT_MS)
        throw new Error(`The machine's GPU turn stayed taken for ${MAX_WAIT_MS / 60_000} min: ${describeHolders()}. That process is stuck or never closes its pages; end it, then try again.`);
      if (Date.now() - said >= SAY_EVERY_MS) {
        say(`[gpu] waiting ${Math.round(waited / 1000)} s for the machine's GPU turn (${SLOTS} at once): ${describeHolders()}; ${Math.max(0, ahead)} waiting ahead`);
        said = Date.now();
      }
      await Bun.sleep(POLL_MS);
    }
  } finally {
    tickets.delete(ticket);
    try { unlinkSync(ticket); } catch { /* gone */ }
  }
}

function releaseSlot(): void {
  if (!held) return;
  const { fd, drain } = held;
  held = null;
  try { ftruncateSync(fd, 0); } catch { /* the lock goes with the descriptor regardless */ }
  flock(fd, LOCK_UN);
  closeSync(fd);
  drain();
}

export async function acquireGpu(what = "", { signal, say = line => console.error(line), yieldToWaiters = false }: {
  signal?: AbortSignal; say?: (line: string) => void; yieldToWaiters?: boolean;
} = {}): Promise<() => void> {
  let queued = false;
  for (;;) {
    signal?.throwIfAborted();
    // Another process waits: let the turn go round before starting more work under it.
    const yielding = !queued && held !== null && yieldToWaiters && liveTickets().some(name => Number(name.split("-")[1]) !== process.pid);
    if (held && !yielding) {
      const turn = held;
      turn.count++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--turn.count === 0 && held === turn) releaseSlot();
      };
    }
    if (held) { await abortable(held.drained, signal); continue; }
    wanted++;
    try {
      await abortable(acquiring ??= takeSlot(what, say).finally(() => {
        acquiring = null;
        // Every caller that wanted it left while it was being taken: give it back rather than hold it unused.
        setTimeout(() => { if (held?.count === 0) releaseSlot(); }, 0);
      }), signal);
      queued = true;
    } finally { wanted--; }
  }
}
