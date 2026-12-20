// One uncached pack, one process: exiting releases every native handle and the WASM heap, even after a trap.
import { ASSETS, DEV_ASSETS } from "./registry";
import { MANIFOLD_FAILURE } from "./core/generation";
import { writePack } from "./core/pack";

if (import.meta.main) {
  const id = process.argv[2];
  try {
    const source = [...ASSETS, ...DEV_ASSETS].find(source => source.id === id);
    if (!source) throw new Error(`Unknown asset ${id}`);
    const output = await source.generate();
    for (const doc of "id" in output ? [output] : output)
      if (doc.id !== source.id) throw new Error(`${source.entry} generated ${doc.id} for ${source.id}`);
    await Bun.write(Bun.stdout, writePack(output).bytes);
  } catch (error) {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exitCode = error instanceof WebAssembly.RuntimeError ? MANIFOLD_FAILURE : 1;
  }
}
