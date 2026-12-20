// WebGPU alone, with no fallback: the entry of the tools that must draw with it or fail (the trailer's capture, the
// bundle check). The builds served to a browser start from runtime.ts.
import { start } from "./start";

void start();
