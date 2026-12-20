// Art-only warm subprocess. Shipped packs continue to use build/worker.ts, one fresh process per pack.
import { writeWhole } from "./core/cache";
import type { ArtPackStats, ArtReply, ArtWork } from "./art";

if (import.meta.main) {
  let busy = false;
  process.on("message", async (request: ArtWork) => {
    if (busy) {
      process.send?.({ error: "Art worker received overlapping requests", trapped: false } satisfies ArtReply);
      return;
    }
    busy = true;
    try {
      const loaded = performance.now();
      // The bundle path is runtime-selected and content-addressed; a static import would keep edited code stale.
      const module: { produce(inputFile?: string): Promise<{ bytes: Uint8Array; stats?: ArtPackStats; root?: string }> } = await import(request.bundle);
      const moduleLoadMs = performance.now() - loaded;
      const started = performance.now();
      const output = await module.produce(request.inputFile);
      const elapsed = performance.now() - started;
      await writeWhole(request.file, output.bytes);
      process.send?.({ result: {
        generatedMs: request.kind === "pack" ? elapsed : 0,
        bakeMs: request.kind === "bake" ? elapsed : 0,
        moduleLoadMs, stats: output.stats, root: output.root, rss: process.memoryUsage.rss(), workerPid: process.pid,
      } } satisfies ArtReply);
    } catch (error) {
      const trapped = error instanceof WebAssembly.RuntimeError;
      process.send?.({ error: error instanceof Error ? error.stack ?? error.message : String(error), trapped } satisfies ArtReply);
      // A trapped native allocator must never serve another request.
      if (trapped) process.exitCode = 70;
    } finally {
      busy = false;
    }
  });
  process.on("disconnect", () => process.exit());
}
