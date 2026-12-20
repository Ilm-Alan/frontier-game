// One text-free loading indicator for boot, travel and graphics recovery: the Moon makes one orbit of Earth, from
// twelve o'clock round to it again, and lays a line over the way it has come, a falling star's tail: the work done. A rotation
// only ever goes forward, so the indicator never seems to run backwards. Known work counts actual completed tasks,
// weighted by how much each holds, never elapsed time. A run fills from where the orbit stands, so a handed-over
// indicator (boot into the first entry) continues rather than restarting. A new run invalidates the previous run's
// completions. A delayed orbit counts work while hidden but appears at twelve o'clock: from then the work left fills
// the whole turn.
// The Moon never jumps or lurches: it glides after the counted work and, while a task is under way, creeps toward
// halfway between the counted work and the run's end, so work counted steadily keeps it moving rather than parked at
// the end of a share it reached early. Its speed eases up and down rather than switching. Finishing closes the orbit
// before the cover lifts. The motion plays as `rotate` animations, which the compositor keeps running while loading
// holds the main thread.
import { setCover } from "../visibility";
/**
 * Shows or lifts the loading cover (`#loading`), with the `loadingCover` cover beside it (visibility.ts): the projected overlays hide
 * under the cover by that attribute, since a `:has()` on the cover's `hidden` restyles the whole page whenever any
 * element anywhere is shown or hidden.
 */
export function showLoadingCover(loading: HTMLElement, shown: boolean): void {
  loading.hidden = !shown;
  setCover("loadingCover", shown);
}
export interface LoadingProgress {
  /** A fresh orbit, the Moon at its start and creeping off it; shown after `delay` ms, starting its turn there. */
  start(delay?: number): void;
  /**
   * Counts `total` units of work filling the orbit from where it stands up to `until` (1: full). The returned completion
   * marks one finished task of `weight` units (1 by default); completions past the total change nothing.
   */
  tasks(total: number, until?: number): (weight?: number) => void;
  /**
   * Counts all the work done and closes the orbit: resolves once the Moon is back at twelve o'clock, at once when the
   * orbit is not on screen or motion is reduced.
   */
  finish(): Promise<void>;
  stop(): void;
}

/**
 * The drawn progress's motion, in orbits per second. It closes on the counted work over about `chaseS`, between
 * `minRate` (the last stretch arrives rather than easing forever) and `maxRate` (a big completion glides), braking to
 * arrive rather than overrun it; meanwhile it creeps `creepRate` a second of the way to halfway between the counted
 * work and the run's end, and before any work is counted it creeps into `startShare`. Its speed changes by at most
 * `accel` orbits per second each second. The path is planned in `stepS` keyframes up to `horizonS` ahead and replanned
 * from where the orbit stands, at the speed it moves, at each completion. Closing takes `closeS`, shorter when the Moon
 * is nearly there; if no frame comes within `frameWaitMs` to start it (the tab went into the background), the orbit
 * closes at once so the cover can lift.
 */
const MOTION = {
  chaseS: 0.3, minRate: 0.4, maxRate: 0.8, creepRate: 0.25, accel: 1.6, startShare: 0.04, stepS: 0.025, horizonS: 15,
  closeS: { min: 0.15, max: 0.45 }, frameWaitMs: 1000,
} as const;

/**
 * The fastest the orbit may move with `distance` left and still come to rest within it, slowing by `accel` each
 * `stepS` keyframe: solves v²/2a + v·dt/2 = distance, the keyframes' own stopping distance.
 */
function stoppable(distance: number) {
  const dt = MOTION.stepS, a = MOTION.accel;
  return a * (Math.sqrt(dt * dt / 4 + 2 * Math.max(0, distance) / a) - dt / 2);
}

/** The planned positions, one per `MOTION.stepS`, from `from` moving at `speed`, after `goal` (the counted work) within `end`. */
function plan(from: number, speed: number, goal: number, end: number): number[] {
  const path = [from], dt = MOTION.stepS;
  for (let value = from, t = 0; value < end && t < MOTION.horizonS; t += dt) {
    const gap = goal - value, left = end - value, ahead = (goal + end) / 2 - value;
    // The chase brakes to arrive at the counted work; nothing outruns what it can stop within by the run's end.
    const chase = gap > 0 ? Math.min(MOTION.maxRate, Math.max(MOTION.minRate, gap / MOTION.chaseS), stoppable(gap)) : 0;
    const want = Math.min(Math.max(chase, ahead * MOTION.creepRate), stoppable(left));
    speed = Math.max(0, speed + Math.max(-MOTION.accel * dt, Math.min(MOTION.accel * dt, want - speed)));
    value = Math.min(end, value + speed * dt);
    path.push(value);
  }
  return path;
}

/**
 * The closing path, one position per `MOTION.stepS`: from `from` at `speed` round to the orbit's end, slowing to rest
 * there. A cubic whose starting slope is held within three times the distance never overshoots, so it never comes back.
 */
function close(from: number, speed: number): number[] {
  const gap = 1 - from;
  if (gap <= 0) return [1];
  const wanted = Math.min(MOTION.closeS.max, Math.max(MOTION.closeS.min, 1.5 * gap / Math.max(speed, MOTION.minRate)));
  const steps = Math.max(1, Math.round(wanted / MOTION.stepS)), duration = steps * MOTION.stepS;
  const slope = Math.min(speed * duration, 3 * gap), path = [from];
  for (let i = 1; i <= steps; i++) {
    const s = i / steps;
    path.push(Math.min(1, from + slope * (s * s * s - 2 * s * s + s) + gap * (3 * s * s - 2 * s * s * s)));
  }
  return path;
}

/** A moving part of the orbit: the Moon's arm, and each trail half's sweep and the tail it carries. */
type Part = "arm" | "rightSweep" | "rightTail" | "leftSweep" | "leftTail";

/**
 * Each moving part's turn for `value` of the work done. The Moon rides an arm turned `value` of a full turn. The trail
 * is drawn in two halves, each clipped to its own half of the circle. In each, a sweep clipped to the opposite half
 * turns into view, the right half's over the first half of the work and the left's over the second. The tail inside
 * the sweep turns on with the Moon, so its bright head stays at the Moon while the sweep uncovers the way it has come.
 */
function parts(value: number): Record<Part, string> {
  const turn = 360 * value, right = Math.min(turn, 180), left = Math.max(0, turn - 180);
  return { arm: `${turn}deg`, rightSweep: `${right}deg`, rightTail: `${turn - right}deg`, leftSweep: `${left}deg`, leftTail: `${turn - left}deg` };
}

export function createLoadingProgress(element: HTMLElement): LoadingProgress {
  const [rightSweep, leftSweep] = element.querySelectorAll<HTMLElement>(".orbit-trail > span");
  const [rightTail, leftTail] = element.querySelectorAll<HTMLElement>(".orbit-trail > span > span");
  const elements: Record<Part, HTMLElement> = {
    arm: element.querySelector<HTMLElement>(".orbit-arm")!, rightSweep: rightSweep!, rightTail: rightTail!, leftSweep: leftSweep!, leftTail: leftTail!,
  };
  let generation = 0;
  let timer: number | undefined;
  /** The counted work, and where this run ends. */
  let fraction = 0, end = 0;
  /** The work counted when a delayed orbit appeared: drawn as twelve o'clock, the rest spread over the whole turn. */
  let base = 0, revealing = false;
  /** Where the drawn turn stands for `value` of the work. */
  function turned(value: number) {
    return base < 1 ? Math.max(0, (value - base) / (1 - base)) : 1;
  }
  /** The motion playing: its planned path and when it began; with none, the orbit stands at `drawn`. */
  let path: number[] = [0], began = 0, animations: Animation[] = [];
  /** The orbit closing (`finish`): resolved when the Moon is home, or when the orbit stops first. */
  let closing: { promise: Promise<void>; resolve(): void; timer: number | undefined } | null = null;
  /** The next frame's replan, when one is waiting. */
  let pending = 0;
  /** Where on its path the orbit stands now, as a keyframe index and the share of the way to the next. */
  function at() {
    const position = (performance.now() - began) / 1000 / MOTION.stepS, i = Math.floor(position);
    return { i, s: position - i };
  }
  /** Where the orbit stands now on its path; it never goes back within a run. */
  function drawn() {
    const { i, s } = at();
    if (i >= path.length - 1) return path.at(-1)!;
    return path[i]! + (path[i + 1]! - path[i]!) * s;
  }
  /** How fast the orbit moves now, in orbits per second. */
  function speed() {
    const { i } = at();
    if (i < 0 || i >= path.length - 1) return 0;
    return (path[i + 1]! - path[i]!) / MOTION.stepS;
  }
  /** Each part at rest at `value`. */
  function rest(value: number) {
    const shown = parts(turned(value));
    for (const part of Object.keys(elements) as Part[]) elements[part].style.rotate = shown[part];
  }
  /** Plays `next` from now, keyframe by keyframe; returns how long it takes, ms. */
  function play(next: number[]) {
    for (const animation of animations) animation.cancel();
    animations = [];
    path = next;
    began = performance.now();
    // The parts rest at the path's last position once the motion ends.
    rest(path.at(-1)!);
    if (path.length < 2) return 0;
    const duration = (path.length - 1) * MOTION.stepS * 1000, frames = path.map(value => parts(turned(value)));
    for (const part of Object.keys(elements) as Part[]) {
      const animation = elements[part].animate(frames.map(frame => ({ rotate: frame[part] })), { duration, easing: "linear", fill: "backwards" });
      // Started now on the clock `drawn` reads, not at the next frame (which a busy main thread delays): the screen and
      // the next replan agree on where the orbit stands. Until the timeline reaches it, it holds the first keyframe.
      animation.startTime = began;
      animations.push(animation);
    }
    return duration;
  }
  /**
   * Plans the motion afresh from where the orbit stands, at the speed it moves, on the next frame. A replan made at once,
   * in a task that goes on holding the main thread (a completion is usually followed by more loading), would reach the
   * compositor only when that task ends, while the old path ran on there: the Moon would jump to wherever the new path
   * had got to by then. Made in the frame's callback, it is committed with that frame, from where the old path stands.
   */
  function retargetSoon() {
    if (!pending) pending = window.requestAnimationFrame(() => { pending = 0; retarget(); });
  }
  /** Plans the motion afresh from where the orbit stands now. */
  function retarget() {
    const from = drawn();
    // Appearing in the frame its replan commits with, so it shows from twelve o'clock and never the old turn.
    if (revealing) {
      revealing = false;
      base = from;
      element.hidden = false;
    }
    if (!closing) {
      play(plan(from, speed(), fraction, end));
      return;
    }
    clearTimeout(closing.timer);
    closing.timer = window.setTimeout(settle, play(close(from, speed())));
  }
  function settle() {
    if (!closing) return;
    clearTimeout(closing.timer);
    closing.resolve();
    closing = null;
  }
  function stop() {
    generation++;
    clearTimeout(timer);
    timer = undefined;
    window.cancelAnimationFrame(pending);
    pending = 0;
    revealing = false;
    for (const animation of animations) animation.cancel();
    animations = [];
    path = [drawn()];
    began = performance.now();
    element.hidden = true;
    settle();
  }
  return {
    start(delay = 0) {
      stop();
      fraction = base = 0;
      end = MOTION.startShare;
      path = [0];
      element.removeAttribute("data-progress");
      rest(0);
      if (delay) timer = window.setTimeout(() => { timer = undefined; revealing = true; retargetSoon(); }, delay);
      else element.hidden = false;
      retargetSoon();
    },
    tasks(total, until = 1) {
      const current = ++generation, from = fraction;
      let completed = 0;
      end = until;
      element.setAttribute("data-progress", String(Math.round(from * 100)));
      retargetSoon();
      return (weight = 1) => {
        if (current !== generation || completed >= total) return;
        completed = Math.min(total, completed + weight);
        fraction = from + (until - from) * completed / total;
        element.setAttribute("data-progress", String(Math.round(fraction * 100)));
        retargetSoon();
      };
    },
    finish() {
      if (closing) return closing.promise;
      generation++;
      fraction = end = 1;
      element.setAttribute("data-progress", "100");
      // Nothing to watch: the orbit or the page is not on screen.
      if (element.hidden || document.hidden) {
        window.cancelAnimationFrame(pending);
        pending = 0;
        play([1]);
        return Promise.resolve();
      }
      const { promise, resolve } = Promise.withResolvers<void>();
      closing = { promise, resolve, timer: undefined };
      // The close starts on the next frame; with none coming, it is done without one.
      closing.timer = window.setTimeout(() => {
        window.cancelAnimationFrame(pending);
        pending = 0;
        play([1]);
        settle();
      }, MOTION.frameWaitMs);
      retargetSoon();
      return promise;
    },
    stop,
  };
}
