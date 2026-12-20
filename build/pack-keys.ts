// `bun build/pack-keys.ts`: every pack's key, or the data its generator reads that its `reads` does not name. Apart from
// build/core/pack-key.ts so a generator keyed with it (build/textures/bodies.ts) does not reach the registry.
import { ASSETS, DEV_ASSETS } from "./registry";
import { keyOfInputs, packInputs, type ReadsMemo } from "./core/pack-key";

const memo: ReadsMemo = new Map();
let failed = 0;
for (const source of [...ASSETS, ...DEV_ASSETS]) {
  try {
    console.log(`${source.id} ${keyOfInputs(await packInputs(source, memo)).slice(0, 12)}`);
  } catch (error) {
    failed++;
    console.error(error instanceof Error ? error.message : String(error));
  }
}
process.exit(failed ? 1 : 0);
