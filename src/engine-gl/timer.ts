import type { Ledger, LedgerStat } from "../engine/frame";

function ledgerStat(values: number[]): LedgerStat {
  if (!values.length) return { mean: 0, p50: 0, p90: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  return {
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    p50: sorted[Math.ceil(0.5 * sorted.length) - 1]!,
    p90: sorted[Math.ceil(0.9 * sorted.length) - 1]!,
  };
}

/** How long (ms) the live time's smoothing takes to forget a frame's share to 1/e. */
const LIVE_SMOOTHING_MS = 500;

export class GlFrameTimer {
  private recording = false;
  private since: number | null = null;
  private readonly kept: number[] = [];
  private scratch: WebGLFramebuffer | null = null;
  private readonly pixel = new Uint8Array(4);
  private liveOn = false;
  /** The live frames' smoothed time (ms) and when the last one ended; null before the first. */
  private smoothed: number | null = null;
  private smoothedAt = 0;

  constructor(private readonly gl: WebGL2RenderingContext) {}

  /** Fence every frame for `liveMs`, independent of the ledger (engine scene.ts SceneRenderer.frameTiming). */
  get live(): boolean { return this.liveOn; }
  set live(on: boolean) {
    this.liveOn = on;
    if (!on) this.smoothed = null;
  }

  /** The recent frames' GPU time (ms), smoothed over about LIVE_SMOOTHING_MS, while live; else null. */
  liveMs(): number | null { return this.liveOn ? this.smoothed : null; }

  /** Starts a fresh capture. */
  startLedger(): void { this.recording = true; this.kept.length = 0; }

  /** Stops timing; every kept frame is already complete. */
  async stopLedger(): Promise<void> { this.recording = false; }

  /** The kept frames' costs: the frame alone, no passes. */
  ledger(): Ledger {
    return { frames: this.kept.length, span: ledgerStat(this.kept), passes: [] };
  }

  /** Opens a frame (a no-op unless recording or live). */
  begin(): void {
    if (this.recording || this.liveOn) this.since = this.fence();
  }

  /** Closes the frame and keeps its time. */
  end(): void {
    if (this.since === null) return;
    const now = this.fence(), ms = now - this.since;
    this.since = null;
    if (this.recording) this.kept.push(ms);
    if (this.liveOn) {
      const share = this.smoothed === null ? 1 : 1 - Math.exp(-(now - this.smoothedAt) / LIVE_SMOOTHING_MS);
      this.smoothed = this.smoothed === null ? ms : this.smoothed + (ms - this.smoothed) * share;
      this.smoothedAt = now;
    }
  }

  /** Waits for everything submitted so far to run on the GPU; the time it returns. The caller's bindings are kept. */
  private fence(): number {
    const gl = this.gl;
    if (!this.scratch) {
      const texture = gl.createTexture();
      const bound = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1);
      gl.bindTexture(gl.TEXTURE_2D, bound);
      this.scratch = gl.createFramebuffer();
      const framebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.scratch);
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
    }
    const draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const scissor = gl.isEnabled(gl.SCISSOR_TEST), mask = gl.getParameter(gl.COLOR_WRITEMASK) as boolean[];
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scratch);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pixel);
    const now = performance.now();
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    if (scissor) gl.enable(gl.SCISSOR_TEST);
    gl.colorMask(mask[0]!, mask[1]!, mask[2]!, mask[3]!);
    return now;
  }
}
