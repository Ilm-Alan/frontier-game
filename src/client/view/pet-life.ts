// What makes a pet's pose feel alive rather than played (motion), shared by the dogs' animator
// (pet-clips.ts) and the cat's (pet-cat.ts): springs, so postures ease in and settle with a little bounce and ears and
// tails lag what moves them and follow through; the breath, deeper asleep with a sigh now and then; blinks; the held
// head tilt; and the moments an idle pet fills its time with. Times are seconds, angles radians.

/** Springs step in substeps no longer than this, so a long frame stays stable. */
const SUBSTEP = 1 / 120;

/** A damped spring chasing a target: its natural frequency (Hz) and damping ratio (1 settles without overshoot). */
export class Spring {
  v = 0;
  constructor(public hz: number, public damping: number, public x = 0) {}

  /** Steps it `dt` toward `target`, pushed by `force` (per second squared); returns where it is. */
  step(target: number, dt: number, force = 0): number {
    const w = 2 * Math.PI * this.hz;
    for (let left = dt; left > 1e-9; left -= SUBSTEP) {
      const h = Math.min(left, SUBSTEP);
      this.v += (w * w * (target - this.x) - 2 * this.damping * w * this.v + force) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

/** How a posture is reached: its springs' frequency (Hz) and damping (under 1 overshoots into a settling bounce). */
export interface Pace { hz: number; damping: number }

/**
 * Postures blended by weight, each weight a spring to 1 (the wanted posture) or 0, all at the wanted posture's pace: they
 * always sum to 1, a change eases in and out, and an underdamped pace overshoots, so a sit lands and settles.
 */
export class Postures<P extends string> {
  readonly weight: Record<P, Spring>;

  constructor(readonly names: readonly P[], start: P) {
    this.weight = Object.fromEntries(names.map(name => [name, new Spring(1, 1, name === start ? 1 : 0)])) as Record<P, Spring>;
  }

  step(want: P, pace: Pace, dt: number) {
    for (const name of this.names) {
      const spring = this.weight[name];
      spring.hz = pace.hz;
      spring.damping = pace.damping;
      spring.step(name === want ? 1 : 0, dt);
    }
  }

  /** Whether `name` takes any part in the pose now. */
  shows(name: P): boolean {
    return Math.abs(this.weight[name].x) > 1e-4 || Math.abs(this.weight[name].v) > 1e-3;
  }

  /** How far `name` overshoots its full weight (a landing's dip past the pose), 0 when it does not. */
  over(name: P): number {
    return Math.max(0, this.weight[name].x - 1);
  }

  /** Writes the weighted sum of the postures' poses into `pose`. */
  blend(pose: Float32Array, poses: Readonly<Record<P, Float32Array>>) {
    pose.fill(0);
    for (const name of this.names) {
      if (!this.shows(name)) continue;
      const w = this.weight[name].x, from = poses[name];
      for (let k = 0; k < pose.length; k++) pose[k]! += from[k]! * w;
    }
  }
}

/** 0 → 1 → 0 over `length` s from `start`: rising over `rise` s, falling over the last `fall` s, smooth. */
export function envelope(s: number, start: number, length: number, rise: number, fall: number): number {
  const u = Math.max(0, Math.min(1, (s - start) / rise, (start + length - s) / fall));
  return u * u * (3 - 2 * u);
}

/** A blink: shut fast, a beat closed, open a little slower (seconds). */
const BLINK = { close: 0.06, hold: 0.05, open: 0.12, twice: 0.18, again: 0.26 } as const;

/** Blinks every `least` to `least + more` s, now and then twice in a row; `shut` says how far closed (0 … 1). */
export class Blinks {
  private at: number;
  constructor(private readonly least: number, private readonly more: number, private readonly random: () => number, first = least) {
    this.at = first;
  }

  shut(t: number): number {
    const length = BLINK.close + BLINK.hold + BLINK.open;
    if (t > this.at + length) this.at = this.random() < BLINK.twice ? this.at + BLINK.again : t + this.least + this.random() * this.more;
    const u = t - this.at;
    if (u < 0) return 0;
    if (u < BLINK.close) return u / BLINK.close;
    if (u < BLINK.close + BLINK.hold) return 1;
    return Math.max(0, 1 - (u - BLINK.close - BLINK.hold) / BLINK.open);
  }
}

/**
 * The breath: a cycle at `awake` Hz, slower asleep (`asleep`); asleep, a sigh every `sighEvery` s or so (a deep breath in,
 * a long one out, the head settling after it).
 */
export class Breath {
  private phase = 0;
  private sighAt: number;
  constructor(private readonly rate: { awake: number; asleep: number }, private readonly random: () => number, private readonly sighEvery = 20) {
    this.sighAt = sighEvery;
  }

  /** Where the breath is (0 out … 1 in) and how far into a sigh (0 … 1 … 0) it is, `sleep` (0 … 1) asleep. */
  update(t: number, dt: number, sleep: number): { wave: number; sigh: number } {
    this.phase = (this.phase + dt * (this.rate.awake + (this.rate.asleep - this.rate.awake) * sleep)) % 1;
    if (sleep < 0.5) this.sighAt = Math.max(this.sighAt, t + 4);
    else if (t > this.sighAt + SIGH.in + SIGH.out) this.sighAt = t + this.sighEvery * (0.75 + 0.5 * this.random());
    const u = t - this.sighAt;
    const sigh = u < 0 ? 0 : u < SIGH.in ? Math.sin((u / SIGH.in) * Math.PI / 2) : Math.max(0, 1 - (u - SIGH.in) / SIGH.out);
    return { wave: 0.5 - 0.5 * Math.cos(2 * Math.PI * this.phase), sigh: sigh * sleep };
  }
}
const SIGH = { in: 1.3, out: 2.2 } as const;

/**
 * The held head tilt: cued (someone arrives, sits it down, stops near), it tips its head to one side in about a quarter
 * second with a little overshoot, holds it 0.8–1.6 s, then tips it back or over to the other side; watching someone, it
 * may tilt again now and then.
 */
export class Tilt {
  private readonly roll = new Spring(2.2, 0.5);
  private side = 0;
  private until = 0;
  private rested = 0;
  constructor(private readonly random: () => number) {}

  /** The head's roll now (+ its right ear down), for a tilt of `amount`. */
  update(t: number, dt: number, cue: boolean, watching: boolean, amount: number): number {
    if (this.side === 0) {
      if (cue || (watching && t > this.rested && this.random() < dt * 0.35)) {
        this.side = this.random() < 0.5 ? 1 : -1;
        this.until = t + 0.8 + this.random() * 0.8;
      }
    } else if (t > this.until || !watching && !cue) {
      if (watching && this.random() < 0.4) {
        this.side = -this.side;
        this.until = t + 0.8 + this.random() * 0.8;
      } else {
        this.side = 0;
        this.rested = t + 1.5 + this.random() * 2.5;
      }
    }
    return this.roll.step(this.side * amount, dt);
  }
}

/**
 * The moments an idle pet fills its time with (a yawn, a stretch, a scratch …): while it may (awake, still, idling or
 * sitting), one every `least` to `least + more` s, each its own length; `now` is the one under way and how far in.
 */
export class Moments<K extends string> {
  private current: { kind: K; at: number; length: number } | null = null;
  private nextAt: number;
  constructor(private readonly lengths: Readonly<Record<K, number>>, private readonly least: number, private readonly more: number, private readonly random: () => number) {
    this.nextAt = least;
  }

  /** Starts `kind` now (a stretch on waking), unless one is under way. */
  begin(t: number, kind: K) {
    if (!this.current) this.current = { kind, at: t, length: this.lengths[kind] };
  }

  /** The moment under way and seconds into it, else null; a new one starts from `pick` when it is time and it `may`. */
  now(t: number, may: boolean, pick: () => K): { kind: K; s: number; length: number } | null {
    if (this.current && (t > this.current.at + this.current.length || !may)) {
      this.current = null;
      this.nextAt = t + this.least + this.random() * this.more;
    }
    if (!this.current && may && t > this.nextAt) {
      const kind = pick();
      this.current = { kind, at: t, length: this.lengths[kind] };
    }
    if (!may) this.nextAt = Math.max(this.nextAt, t + this.least * 0.5);
    return this.current && { kind: this.current.kind, s: t - this.current.at, length: this.current.length };
  }
}

/** How a soft part swings: its spring's frequency (Hz) and damping, and how hard what it hangs from shakes it. */
export interface SwingStyle { hz: number; damping: number; gain: number }

/**
 * A soft part's lag and follow-through (an ear, a tail): an offset from where the pose puts it, a spring pushed by how
 * the part it hangs from accelerates (angular, rad/s², and up and down, m/s²), so it swings behind a turn or a bob and
 * settles after.
 */
export class Swing {
  private readonly spring: Spring;
  private last = { angle: NaN, height: NaN, rate: 0, climb: 0, turning: 0, rising: 0 };
  constructor(private readonly style: SwingStyle) {
    this.spring = new Spring(style.hz, style.damping);
  }

  /**
 * Its offset (rad) after `dt`, the part it hangs from turned to `angle` (rad, in the swing's plane) and standing at
 * `height` (m); `upward` is how a rise swings it (+1 up, −1 down, 0 not at all).
 */
  update(dt: number, angle: number, height: number, upward: number): number {
    const last = this.last;
    if (dt <= 0) return this.spring.x;
    if (!Number.isNaN(last.angle)) {
      const rate = (angle - last.angle) / dt, climb = (height - last.height) / dt;
      // Its accelerations, smoothed over a couple of frames so one frame's jitter does not kick it.
      const ease = Math.min(1, dt * 30);
      last.turning += (Math.max(-80, Math.min(80, (rate - last.rate) / dt)) - last.turning) * ease;
      last.rising += (Math.max(-40, Math.min(40, (climb - last.climb) / dt)) - last.rising) * ease;
      last.rate = rate;
      last.climb = climb;
    }
    last.angle = angle;
    last.height = height;
    return this.spring.step(0, Math.min(dt, 0.1), -this.style.gain * (last.turning + upward * last.rising * 6));
  }
}
