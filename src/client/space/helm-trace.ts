// The helm's per-frame trace: the last 10 s of what the flight steering did each frame, kept so a feedback report can
// carry it (src/client/diagnostics.ts). The space scene pushes one sample per helm frame; nothing is pushed off the helm.

/** One frame's record: flat, so it serialises compactly. */
export type HelmTraceSample = Record<string, number | boolean | string | number[]>;

/** Seconds kept, and the fastest frame rate they are sized for. */
export const HELM_TRACE_SECONDS = 10;
export const HELM_TRACE_FPS = 240;
export const HELM_TRACE_CAPACITY = HELM_TRACE_SECONDS * HELM_TRACE_FPS;

/** A ring of the newest `capacity` samples; the slots are allocated once, a push only overwrites one. */
export class HelmTrace {
  private readonly slots: (HelmTraceSample | undefined)[];
  private count = 0;
  constructor(readonly capacity = HELM_TRACE_CAPACITY) {
    this.slots = new Array(capacity);
  }
  push(sample: HelmTraceSample): void {
    this.slots[this.count++ % this.capacity] = sample;
  }
  /** The kept samples, oldest first. */
  recent(): HelmTraceSample[] {
    const n = Math.min(this.count, this.capacity), start = this.count - n;
    const out: HelmTraceSample[] = new Array(n);
    for (let i = 0; i < n; i++) out[i] = this.slots[(start + i) % this.capacity]!;
    return out;
  }
  clear(): void {
    this.slots.fill(undefined);
    this.count = 0;
  }
}

export const helmTrace = new HelmTrace();
