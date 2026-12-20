// Dependency-light daemon client. Runtime-selected producers live behind IPC, so a generator save never restarts the daemon.
import { resolve } from "node:path";
import type { Subprocess } from "bun";
import { filesHash, importGraph } from "./core/cache";

const ROOT = resolve(import.meta.dir, "..");

export interface ArtGenerateRequest { pack: string; root: string | null; outDir: string; quickBake?: boolean }
export interface ArtPackStats { triangles: number; vertices: number; clusters: number; bytes: number }
export interface ArtGenerated {
  id: string;
  root: string;
  entry: string;
  /** Repo-relative inputs to watch alongside entry's import graph. */
  extra: readonly string[];
  hash: string;
  generatedMs: number;
  bakeMs: number;
  fromCache: boolean;
  stats: ArtPackStats;
  file: string;
  bakeFile?: string;
  bundleMs: number;
  cacheMs: number;
  moduleLoadMs: number;
  workerPid?: number;
}
export interface ArtGeneratorOptions {
  /** Native workers retire between requests, never partway through a native operation. */
  maxRssBytes?: number;
  maxRequests?: number;
  idleMs?: number;
}
export interface ArtWork { bundle: string; file: string; kind: "pack" | "bake"; inputFile?: string }
export interface ArtWorkResult { generatedMs: number; bakeMs: number; moduleLoadMs: number; stats?: ArtPackStats; root?: string; rss: number; workerPid: number }
export type ArtReply = { result: ArtWorkResult } | { error: string; trapped: boolean };
type ProducerReply = { result: ArtGenerated } | { error: string };

/** Repeated calls keep native generation warm across saves; close releases both controller and native subprocess. */
export class ArtGenerator {
  private producer?: Subprocess;
  private code = "";
  private pending?: { resolve(result: ArtGenerated): void; reject(error: Error): void };
  private queue: Promise<unknown> = Promise.resolve();
  private idle?: number;
  private closed = false;

  constructor(private readonly options: ArtGeneratorOptions = {}) {}

  generate(request: ArtGenerateRequest): Promise<ArtGenerated> {
    if (this.closed) return Promise.reject(new Error("ArtGenerator is closed"));
    const result = this.queue.then(async () => {
      clearTimeout(this.idle);
      const code = await filesHash(await importGraph("build/art-producer.ts", new Set(), true));
      if (this.producer && code !== this.code) await this.stop();
      if (!this.producer) this.start(code);
      try {
        return await new Promise<ArtGenerated>((resolve, reject) => {
          this.pending = { resolve, reject };
          this.producer!.send({ request, options: this.options });
        });
      } finally {
        const timer = setTimeout(() => { void this.stop(); }, this.options.idleMs ?? 60_000);
        timer.unref();
        this.idle = Number(timer);
      }
    });
    this.queue = result.catch(() => {});
    return result;
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.queue;
    await this.stop();
  }

  private start(code: string): void {
    this.code = code;
    const producer = Bun.spawn([process.execPath, "build/art-producer.ts"], {
      cwd: ROOT, env: process.env, stdout: "ignore", stderr: "inherit",
      ipc: (reply: ProducerReply) => {
        const pending = this.pending;
        this.pending = undefined;
        if (!pending) return;
        if ("error" in reply) pending.reject(new Error(reply.error));
        else pending.resolve(reply.result);
      },
      onExit: (_producer, code, signal, error) => {
        if (this.producer !== producer) return;
        this.producer = undefined;
        this.pending?.reject(new Error(`Art producer exited (${signal ?? code}): ${error?.message ?? "no response"}`));
        this.pending = undefined;
      },
    });
    this.producer = producer;
  }

  private async stop(): Promise<void> {
    clearTimeout(this.idle);
    this.idle = undefined;
    const producer = this.producer;
    this.producer = undefined;
    if (!producer) return;
    // Disconnect gives the controller a chance to close its native child before it exits.
    producer.disconnect();
    await producer.exited;
  }
}
