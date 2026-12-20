import { unlinkSync } from "node:fs";
import { mkdir, open, readFile, stat, unlink } from "node:fs/promises";
import { getPriority, setPriority, tmpdir } from "node:os";
import { join } from "node:path";

const HELD = new Set<string>();
let releasesOnExit = false;
function releaseOnExit(): void {
  if (releasesOnExit) return;
  releasesOnExit = true;
  process.on("exit", () => {
    for (const file of HELD) try { unlinkSync(file); } catch { /* Already reclaimed. */ }
  });
}
/** How long a slot file may stay empty: its creator writes its PID straight after creating it, so an older empty file
 * belongs to a process that died in between (and an empty file reads as PID 0, which always answers signal 0). */
const UNWRITTEN_MS = 10_000;

/** Whether `pid` is a running process. A killed process whose parent hasn't reaped it yet (a zombie) still answers
 * signal 0, so it counts as dead too: otherwise its slot is held until the parent exits. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
  const state = Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)]).stdout.toString().trim();
  return state !== "" && !state.startsWith("Z");
}

/** A cap read from an environment variable: a whole number of at least 1, else `fallback`. */
export function slotCap(variable: string, fallback: number): number {
  return Math.max(1, Math.floor(Number(process.env[variable])) || fallback);
}

/** Takes one fixed concurrency slot. Memory pressure is advisory, never a second admission queue. */
export async function acquireSlot(kind: string, cap: number, capVariable: string, what?: string): Promise<string> {
  releaseOnExit();
  const dir = join(tmpdir(), `frontier-${kind}-slots`);
  await mkdir(dir, { recursive: true });
  for (let waited = false; ; await Bun.sleep(1000)) {
    const owners: number[] = [];
    for (let index = 0; index < cap; index++) {
      const slot = join(dir, `slot-${index}`);
      try {
        const handle = await open(slot, "wx");
        await handle.writeFile(String(process.pid));
        await handle.close();
        HELD.add(slot);
        return slot;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;

        const owner = Number(await readFile(slot, "utf8").catch(() => ""));
        const dead = owner ? !alive(owner) : Date.now() - (await stat(slot).then(({ mtimeMs }) => mtimeMs, () => Date.now())) > UNWRITTEN_MS;
        if (dead && (await unlink(slot).then(() => true, () => false))) index--;
        else owners.push(owner);
      }
    }
    if (!waited) console.error(`[slots] waiting for a ${kind}${what ? ` (${what})` : ""} slot: all ${cap} held (pids ${owners.join(", ")}); ${capVariable} raises the cap`);
    waited = true;
  }
}

export async function releaseSlot(slot: string): Promise<void> {
  if (!HELD.delete(slot)) return;
  await unlink(slot).catch(() => undefined);
}

export function lowerPriority(): void {
  if (getPriority() < 10) setPriority(10);
}
