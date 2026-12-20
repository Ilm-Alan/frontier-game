// At most 256 local-shadow pages plus the camera, bake and sun passes on the requested device limits.
const MAX_PASSES = 512;
const RING = 3;

export interface PassTiming { readonly name: string; readonly ms: number }
/**
 * A timed frame: its span on the GPU (ms), whether setup/static-light work ran, and which readback it is.
 */
export interface TimedFrame { spanMs: number; settle: boolean; serial: number }

/** Milliseconds over the ledger's frames: the mean, the median and the 90th percentile. */
export interface LedgerStat { mean: number; p50: number; p90: number }
/**
 * What play cost over the kept frames: each frame's span on the GPU, and per pass its time (0 on a frame it didn't run)
 * with the share of frames it ran on. Passes by mean, largest first.
 */
export interface Ledger {
  frames: number;
  span: LedgerStat;
  passes: { name: string; ran: number; ms: LedgerStat }[];
}

function ledgerStat(values: number[]): LedgerStat {
  if (!values.length) return { mean: 0, p50: 0, p90: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  return {
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    p50: sorted[Math.ceil(0.5 * sorted.length) - 1]!,
    p90: sorted[Math.ceil(0.9 * sorted.length) - 1]!,
  };
}

export class FrameTimer {
  private readonly querySet: GPUQuerySet;
  private readonly resolve: GPUBuffer;
  private readonly passWrites: GPURenderPassTimestampWrites[];
  private readonly readbacks: {
    buffer: GPUBuffer; names: string[]; timed: (((ms: number) => void) | undefined)[]; settle: boolean; busy: boolean;
    capture: number; completion?: Promise<void>;
  }[];
  private slot = 0;
  /** The last frame whose timings were read back, per pass in order. */
  latest: readonly PassTiming[] = [];
  /**
 * That frame's span on the GPU, first pass's start to last pass's end, ms (what it cost with the overlaps counted
 * once), and whether it was a settle frame.
 */
  latestFrame: TimedFrame = { spanMs: 0, settle: false, serial: 0 };
  private capture = 0;
  private recording = false;
  /** Only frames submitted during an explicit ledger capture, oldest first. */
  private readonly kept: { spanMs: number; passes: readonly PassTiming[] }[] = [];

  /** The kept frames' costs (`Ledger`). */
  ledger(): Ledger {
    const names: string[] = [];
    const perFrame = this.kept.map(frame => {
      const sums: Record<string, number> = {};
      for (const { name, ms } of frame.passes) {
        if (!(name in sums)) { sums[name] = 0; if (!names.includes(name)) names.push(name); }
        sums[name]! += ms;
      }
      return sums;
    });
    const passes = names.map(name => ({
      name,
      ran: perFrame.filter(sums => name in sums).length / perFrame.length,
      ms: ledgerStat(perFrame.map(sums => sums[name] ?? 0)),
    })).sort((a, b) => b.ms.mean - a.ms.mean);
    return {
      frames: this.kept.length,
      span: ledgerStat(this.kept.map(frame => frame.spanMs)),
      passes,
    };
  }

  /** Starts a fresh capture; outstanding readbacks from an earlier interval cannot enter it. */
  startLedger(): void { this.capture++; this.recording = true; this.kept.length = 0; }

  /** Stops submitting samples and drains this capture's pending GPU readbacks before reading the ledger. */
  async stopLedger(): Promise<void> {
    this.recording = false;
    await Promise.all(this.readbacks.filter(target => target.capture === this.capture).map(target => target.completion));
  }

  constructor(device: GPUDevice) {
    this.querySet = device.createQuerySet({ type: "timestamp", count: MAX_PASSES * 2 });
    this.resolve = device.createBuffer({ size: MAX_PASSES * 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    this.passWrites = Array.from({ length: MAX_PASSES }, (_, index) =>
      ({ querySet: this.querySet, beginningOfPassWriteIndex: index * 2, endOfPassWriteIndex: index * 2 + 1 }));
    this.readbacks = Array.from({ length: RING }, () => ({
      buffer: device.createBuffer({ size: MAX_PASSES * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
      names: [], timed: [], settle: false, busy: false, capture: 0,
    }));
  }

  /** Timestamp writes for pass `index` of this frame, or undefined past the query budget. */
  writes(index: number): GPURenderPassTimestampWrites | undefined {
    return this.passWrites[index];
  }

  /**
 * Resolves this frame's queries into a free readback buffer; skipped when every buffer is still mapping. `timed[i]`,
 * where set, is told pass i's milliseconds once they are read back.
 */
  finish(encoder: GPUCommandEncoder, names: string[], timed: (((ms: number) => void) | undefined)[], settle: boolean): (() => void) | undefined {
    const target = this.readbacks[this.slot]!;
    if (target.busy || names.length === 0) return undefined;
    const count = Math.min(names.length, MAX_PASSES) * 2;
    encoder.resolveQuerySet(this.querySet, 0, count, this.resolve, 0);
    encoder.copyBufferToBuffer(this.resolve, 0, target.buffer, 0, count * 8);
    for (let i = 0; i < count / 2; i++) { target.names[i] = names[i]!; target.timed[i] = timed[i]; }
    target.names.length = target.timed.length = count / 2;
    target.settle = settle;
    target.capture = this.recording ? this.capture : 0;
    target.busy = true;
    this.slot = (this.slot + 1) % RING;
    return () => {
      target.completion = target.buffer.mapAsync(GPUMapMode.READ, 0, count * 8).then(() => {
        const stamps = new BigUint64Array(target.buffer.getMappedRange(0, count * 8));
        this.latest = target.names.map((name, i) => {
          const begin = stamps[i * 2]!, end = stamps[i * 2 + 1]!;
          const previous = i ? stamps[i * 2 - 1]! : begin;
          const from = previous > begin && end > previous ? previous : begin;
          return { name, ms: Number(end - from) / 1e6 };
        });
        let first = stamps[0]!, last = stamps[1]!;
        for (let i = 0; i < count; i += 2) {
          if (stamps[i]! < first) first = stamps[i]!;
          if (stamps[i + 1]! > last) last = stamps[i + 1]!;
        }
        this.latestFrame = { spanMs: Number(last - first) / 1e6, settle: target.settle, serial: this.latestFrame.serial + 1 };
        if (target.capture > 0 && target.capture === this.capture)
          this.kept.push({ spanMs: this.latestFrame.spanMs, passes: this.latest });
        target.buffer.unmap();
        target.busy = false;
        this.latest.forEach(({ ms }, i) => target.timed[i]?.(ms));
      }, () => { target.busy = false; });
    };
  }
}

export interface Frame {
  readonly encoder: GPUCommandEncoder;
  render(name: string, descriptor: GPURenderPassDescriptor, body: (pass: GPURenderPassEncoder) => void): void;
  /** `timed`: told the pass's GPU milliseconds a few frames later, unless the frame goes untimed (no free readback, no timer). */
  compute(name: string, body: (pass: GPUComputePassEncoder) => void, timed?: (ms: number) => void): void;
}

/** Records one frame at a time; submitted command buffers and timer readbacks keep their own lifetimes. */
export class FrameRecorder implements Frame {
  private current!: GPUCommandEncoder;
  private timer: FrameTimer | undefined;
  private readonly names: string[] = [];
  private readonly timed: (((ms: number) => void) | undefined)[] = [];
  private passCount = 0;
  private readonly encoderDescriptor: GPUCommandEncoderDescriptor = { label: "frame" };
  private readonly renderDescriptor: GPURenderPassDescriptor = { colorAttachments: [] };
  private readonly computeDescriptor: GPUComputePassDescriptor = {};
  private readonly submitted: GPUCommandBuffer[] = [];

  constructor(private readonly device: GPUDevice) {}

  get encoder(): GPUCommandEncoder { return this.current; }

  render(name: string, descriptor: GPURenderPassDescriptor, body: (pass: GPURenderPassEncoder) => void): void {
    const retained = this.renderDescriptor;
    retained.label = name;
    retained.colorAttachments = descriptor.colorAttachments;
    retained.depthStencilAttachment = descriptor.depthStencilAttachment;
    retained.occlusionQuerySet = descriptor.occlusionQuerySet;
    retained.maxDrawCount = descriptor.maxDrawCount;
    retained.timestampWrites = this.timer?.writes(this.passCount);
    const pass = this.current.beginRenderPass(retained);
    this.timed[this.passCount] = undefined;
    this.names[this.passCount++] = name;
    body(pass);
    pass.end();
  }

  compute(name: string, body: (pass: GPUComputePassEncoder) => void, told?: (ms: number) => void): void {
    const descriptor = this.computeDescriptor;
    descriptor.label = name;
    descriptor.timestampWrites = this.timer?.writes(this.passCount);
    const pass = this.current.beginComputePass(descriptor);
    this.timed[this.passCount] = told;
    this.names[this.passCount++] = name;
    body(pass);
    pass.end();
  }

  /** `build` returns true for setup/static-light work, carried with the timer's frame. */
  record(timer: FrameTimer | undefined, build: (frame: Frame) => boolean | void): void {
    this.timer = timer;
    this.passCount = 0;
    const encoder = this.current = this.device.createCommandEncoder(this.encoderDescriptor);
    const settle = build(this) === true;
    this.names.length = this.timed.length = this.passCount;
    const read = timer?.finish(encoder, this.names, this.timed, settle);
    this.submitted[0] = encoder.finish();
    this.device.queue.submit(this.submitted);
    read?.();
  }
}
