import type { LedgerStat } from "../engine/frame";

export const CPU_PHASES = ["networkSimulation", "animationScene", "recordSubmit", "hud"] as const;
export type CpuPhase = typeof CPU_PHASES[number];
export interface CpuLedger {
  frames: number;
  busy: LedgerStat;
  wall: LedgerStat;
  longFrames: number;
  phases: Record<CpuPhase, LedgerStat>;
}

function stat(values: readonly number[]): LedgerStat {
  if (!values.length) return { mean: 0, p50: 0, p90: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  return { mean: values.reduce((a, b) => a + b, 0) / values.length,
    p50: sorted[Math.ceil(sorted.length * 0.5) - 1]!, p90: sorted[Math.ceil(sorted.length * 0.9) - 1]! };
}

/** Dormant in play: no clocks or samples until the ledger explicitly starts a capture. */
class CpuTimer {
  private active = false;
  private phase: CpuPhase | null = null;
  private stamp = 0;
  private previous: number | null = null;
  private inFrame = false;
  private readonly sums = { networkSimulation: 0, animationScene: 0, recordSubmit: 0, hud: 0 };
  private readonly samples: Record<CpuPhase, number[]> = { networkSimulation: [], animationScene: [], recordSubmit: [], hud: [] };
  private readonly walls: number[] = [];
  private readonly busy: number[] = [];

  constructor(private readonly clock: () => number = () => performance.now()) {}

  start(): void {
    this.active = true;
    this.phase = null;
    this.previous = null;
    this.inFrame = false;
    this.walls.length = this.busy.length = 0;
    for (const phase of CPU_PHASES) { this.samples[phase].length = 0; this.sums[phase] = 0; }
  }

  stop(): void { this.active = false; this.phase = null; }

  /** Accrues the outgoing phase; null pauses between browser tasks. Returns the previous phase for restoration. */
  set(phase: CpuPhase | null): CpuPhase | null {
    if (!this.active) return null;
    const time = this.clock(), old = this.phase;
    if (old) this.sums[old] += time - this.stamp;
    this.phase = phase;
    this.stamp = time;
    return old;
  }

  begin(): void {
    if (!this.active) return;
    this.set("networkSimulation");
    // Commit only complete start-to-start intervals, including socket tasks between them.
    if (this.previous !== null) {
      this.walls.push(this.stamp - this.previous);
      let total = 0;
      for (const phase of CPU_PHASES) {
        this.samples[phase].push(this.sums[phase]);
        total += this.sums[phase];
      }
      this.busy.push(total);
    }
    for (const phase of CPU_PHASES) this.sums[phase] = 0;
    this.previous = this.stamp;
    this.inFrame = true;
  }

  end(): void {
    if (!this.active || !this.inFrame) return;
    this.set(null);
    this.inFrame = false;
  }

  ledger(): CpuLedger {
    return { frames: this.busy.length, busy: stat(this.busy), wall: stat(this.walls),
      longFrames: this.walls.filter(ms => ms > 33.3).length,
      phases: Object.fromEntries(CPU_PHASES.map(phase => [phase, stat(this.samples[phase])])) as CpuLedger["phases"] };
  }
}

export const cpuTimer = new CpuTimer();
declare global { interface Window { frontierCpu?: CpuTimer } }
