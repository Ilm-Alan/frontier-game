// A cold pack owns one process and its native WASM heap. No handles (including library-internal temporaries) survive it.
import { AsyncLocalStorage } from "node:async_hooks";
import { join } from "node:path";
import { acquireSlot, releaseSlot, slotCap } from "./slots";
import type { AssetId } from "./types";

export const MANIFOLD_FAILURE = 70;
const ROOT = join(import.meta.dir, "../..");
const SLOT_ENV = "FRONTIER_GENERATOR_SLOT";
const generatorLease = new AsyncLocalStorage<boolean>();

/** Descendants reuse their root's lease; independent roots acquire separate fixed concurrency slots. */
export async function withGeneratorSlot<T>(work: () => Promise<T>, what?: string): Promise<T> {
  if (process.env[SLOT_ENV] || generatorLease.getStore()) return work();
  const slot = await acquireSlot("generator", slotCap("FRONTIER_GENERATOR_SLOTS", 2), "FRONTIER_GENERATOR_SLOTS", what);
  try {
    return await generatorLease.run(true, work);
  } finally {
    await releaseSlot(slot);
  }
}

/**
 * A full bake (every core for minutes, gigabytes of memory) holds one of `FRONTIER_BAKE_SLOTS` (default 1) machine-wide
 * slots: two at once finish no sooner than in turn and hold both memory peaks, and three swapped the machine to a halt.
 */
export async function withBakeSlot<T>(work: () => Promise<T>): Promise<T> {
  const slot = await acquireSlot("bake", slotCap("FRONTIER_BAKE_SLOTS", 1), "FRONTIER_BAKE_SLOTS");
  try {
    return await work();
  } finally {
    await releaseSlot(slot);
  }
}

/** Only a native trap is transient. Ordinary input/generator errors fail on the first attempt. */
export async function retryManifold<T>(id: string, attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt();
  } catch (error) {
    if (!(error instanceof WebAssembly.RuntimeError)) throw error;
    console.error(`${id}: manifold RuntimeError; retrying once in a fresh process. First failure:\n${error.message}`);
    try {
      return await attempt();
    } catch (retryError) {
      throw new AggregateError([error, retryError], `${id}: generation failed after a fresh manifold retry. First failure:\n${error.message}\nRetry failure:\n${retryError instanceof Error ? retryError.stack ?? retryError.message : String(retryError)}`);
    }
  }
}

/** Uncached pack bytes, used by both full builds and the daemon's single-pack builds. */
export async function generatePack(id: AssetId): Promise<Uint8Array<ArrayBuffer>> {
  return withGeneratorSlot(() => retryManifold(id, async () => {
    const child = Bun.spawn([process.execPath, "build/worker.ts", id], {
      cwd: ROOT, env: { ...process.env, [SLOT_ENV]: "1" }, stdout: "pipe", stderr: "pipe",
    });
    const [bytes, error, code] = await Promise.all([
      new Response(child.stdout).arrayBuffer(), new Response(child.stderr).text(), child.exited,
    ]);
    if (code === MANIFOLD_FAILURE) throw new WebAssembly.RuntimeError(error.trim());
    if (code !== 0) throw new Error(`${id}: generator process failed (${child.signalCode ?? code}):\n${error.trim()}`);
    if (error) console.error(error.trimEnd());
    return new Uint8Array(bytes);
  }), id);
}

/** Child build/worker environments inherit the generator lease, never the WASM instance. */
export function generatorEnvironment(): NodeJS.ProcessEnv {
  return { ...process.env, [SLOT_ENV]: "1" };
}
