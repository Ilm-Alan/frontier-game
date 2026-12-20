// Public runtime: use WebGPU wherever it initializes; load WebGL2 only after WebGPU initialization fails.
import { start } from "./start";

void start(async canvas => {
  const { GlRenderer } = await import("../engine-gl/renderer");
  return GlRenderer.create(canvas);
});
