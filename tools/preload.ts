// Runs before every `bun run` and `bun test` entry point (bunfig.toml): brings the generated discovery modules up to date,
// and, for a gate run that asks (FRONTIER_CONTENT_READS), notes what of the content the process reads.
import { syncDiscovered } from "./lib/discovered";

syncDiscovered();
const contentReads = process.env.FRONTIER_CONTENT_READS;
// Imported only when asked: a static import would load all content into every tool and test process.
if (contentReads) (await import("./check/content-reads")).recordContentReads(contentReads);
