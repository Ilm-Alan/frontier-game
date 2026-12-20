import { afterEach, beforeEach, expect, test } from "bun:test";
import { createLoadingProgress } from "../../src/client/ui/loading";

/** An animation the orbit started on one part: its keyframes, played linearly from `at`. */
interface Played { frames: Record<string, string | number>[]; at: number; duration: number; cancelled: boolean }

let clock = 0;
/** Timers and frame callbacks on the test's clock, run as `frames` passes their time. */
let timers: { at: number; run: () => void; id: number }[] = [];
let callbacks: { run: () => void; id: number }[] = [];
/** What each part does at the next frame's commit: until then the compositor goes on drawing what it had. */
let commits: (() => void)[] = [];
const saved = {
  now: performance.now,
  window: Reflect.get(globalThis, "window"), document: Reflect.get(globalThis, "document"),
};
beforeEach(() => {
  clock = 0;
  timers = [];
  callbacks = [];
  commits = [];
  let ids = 0;
  Object.assign(globalThis, {
    document: { hidden: false },
    window: {
      setTimeout: (run: () => void, delay: number) => { const id = ++ids; timers.push({ at: clock + delay, run, id }); return id; },
      clearTimeout: (id: number) => { timers = timers.filter(timer => timer.id !== id); },
      requestAnimationFrame: (run: () => void) => { const id = ++ids; callbacks.push({ run, id }); return id; },
      cancelAnimationFrame: (id: number) => { callbacks = callbacks.filter(callback => callback.id !== id); },
    },
  });
  performance.now = () => clock;
});
afterEach(() => {
  Object.assign(globalThis, { window: saved.window, document: saved.document });
  performance.now = saved.now;
});

/**
 * One moving part: its resting style and what it plays, read as the compositor would draw it at the test's clock. An
 * animation started or cancelled reaches the compositor only at the next frame's commit.
 */
function part() {
  const style: Record<string, string | number> = {};
  let shown: Played | null = null;
  const number = (value: string | number | undefined) => Number.parseFloat(String(value));
  /** `property` on screen now: the committed animation's, else the resting value. */
  const now = (property: string) => {
    const run = shown;
    if (run && clock < run.at + run.duration) {
      const at = Math.max(0, (clock - run.at) / run.duration * (run.frames.length - 1)), i = Math.floor(at);
      const from = number(run.frames[i]![property]), to = number(run.frames[i + 1]![property]);
      return from + (to - from) * (at - i);
    }
    return number(style[property]);
  };
  return {
    style,
    animate(frames: Record<string, string | number>[], options: { duration: number }) {
      const run: Played = { frames, at: clock, duration: options.duration, cancelled: false };
      commits.push(() => { if (!run.cancelled) shown = run; });
      return {
        set startTime(_: number) {},
        cancel: () => { run.cancelled = true; commits.push(() => { if (shown === run) shown = null; }); },
      };
    },
    /** Its turn in degrees on screen now. */
    get turn() { return now("rotate"); },
  };
}

/**
 * The few parts of an orbit element the indicator writes; `drawn` is the share of the work the Moon's arm shows, and
 * `laid` the degrees of orbit its two trail halves' sweeps uncover.
 */
function element() {
  const attributes = new Map<string, string>();
  const arm = part(), rightSweep = part(), rightTail = part(), leftSweep = part(), leftTail = part();
  return {
    hidden: true,
    arm, rightSweep, rightTail, leftSweep, leftTail,
    querySelector: (selector: string) => selector === ".orbit-arm" ? arm : null,
    querySelectorAll: (selector: string) =>
      selector === ".orbit-trail > span" ? [rightSweep, leftSweep] : selector === ".orbit-trail > span > span" ? [rightTail, leftTail] : [],
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    removeAttribute: (name: string) => void attributes.delete(name),
    get shown() { return attributes.get("data-progress") ?? null; },
    get drawn() { return arm.turn / 360; },
    get laid() { return rightSweep.turn + leftSweep.turn; },
  };
}

/**
 * Advances `ms` in 60 Hz frames: each runs the timers due, then the frame's callbacks, then commits what they changed,
 * and returns the share drawn at each frame.
 */
function frames(ms: number, el: { readonly drawn: number }) {
  const drawn: number[] = [];
  for (const until = clock + ms; clock < until;) {
    clock += 1000 / 60;
    for (const timer of timers.filter(timer => timer.at <= clock)) {
      timers = timers.filter(other => other !== timer);
      timer.run();
    }
    const due = callbacks;
    callbacks = [];
    for (const callback of due) callback.run();
    for (const commit of commits.splice(0)) commit();
    drawn.push(el.drawn);
  }
  return drawn;
}

test("an orbit handed from boot into the first entry runs on to full without restarting or going back", () => {
  const el = element(), orbit = createLoadingProgress(el as unknown as HTMLElement);
  orbit.start();
  const boot = orbit.tasks(5, 0.4), seen: (string | null)[] = [];
  for (let i = 0; i < 5; i++) { boot(); seen.push(el.shown); }
  expect(seen).toEqual(["8", "16", "24", "32", "40"]);
  // The entry's tasks fill the rest from where the orbit stands; boot's stale completions no longer move it.
  const entry = orbit.tasks(3);
  expect(el.shown).toBe("40");
  boot();
  expect(el.shown).toBe("40");
  entry(); entry();
  expect(el.shown).toBe("80");
  entry(); entry();
  expect(el.shown).toBe("100");
  // A fresh start is empty again: travel's own orbit never inherits a finished load.
  orbit.start();
  expect(el.shown).toBeNull();
  orbit.tasks(2)();
  expect(el.shown).toBe("50");
});

test("a fresh orbit starts at twelve o'clock and creeps off it before any work is counted", () => {
  const el = element(), orbit = createLoadingProgress(el as unknown as HTMLElement);
  orbit.start();
  expect(el.arm.turn).toBe(0);
  const drawn = frames(3000, el);
  // Moving, forward, but nowhere near a share of real work.
  expect(drawn.at(-1)).toBeGreaterThan(0);
  expect(drawn.at(-1)).toBeLessThan(0.05);
});

test("the tail lies over just the way the Moon has come, its head at the Moon, and closes the loop", async () => {
  const el = element(), orbit = createLoadingProgress(el as unknown as HTMLElement);
  orbit.start();
  expect(el.laid).toBe(0);
  const done = orbit.tasks(4);
  const check = () => {
    expect(el.laid).toBeCloseTo(el.arm.turn, 6);
    expect(el.rightSweep.turn + el.rightTail.turn).toBeCloseTo(el.arm.turn, 6);
    expect(el.leftSweep.turn + el.leftTail.turn).toBeCloseTo(el.arm.turn, 6);
  };
  done();
  frames(1500, el);
  // Short of halfway: only the right half's sweep has turned.
  expect(el.arm.turn).toBeGreaterThanOrEqual(90);
  expect(el.arm.turn).toBeLessThan(180);
  expect(el.leftSweep.turn).toBe(0);
  check();
  done(2);
  frames(2000, el);
  expect(el.arm.turn).toBeGreaterThan(180);
  check();
  let closed = false;
  void orbit.finish().then(() => { closed = true; });
  for (let frame = 0; frame < 60 && !closed; frame++) { frames(1000 / 60, el); await Promise.resolve(); }
  expect(closed).toBe(true);
  expect(el.laid).toBe(360);
});

test("weighted tasks move the orbit by their share of the work, and nothing passes full", () => {
  const el = element(), orbit = createLoadingProgress(el as unknown as HTMLElement);
  orbit.start();
  // Startup's shape: four near-instant files, then the renderer, which is most of the wait.
  const done = orbit.tasks(16, 0.2);
  for (let i = 0; i < 4; i++) done();
  expect(el.shown).toBe("5");
  done(12);
  expect(el.shown).toBe("20");
  const world = orbit.tasks(10);
  world(4);
  expect(el.shown).toBe("52");
  // The reveal's "everything left" lands exactly on full; later completions change nothing.
  world(Infinity);
  expect(el.shown).toBe("100");
  world();
  expect(el.shown).toBe("100");
});

test("the Moon never jumps, lurches or goes back: it eases through completions and creeps through a long task", () => {
  const el = element(), orbit = createLoadingProgress(el as unknown as HTMLElement);
  orbit.start();
  const boot = orbit.tasks(1, 0.2);
  boot();
  const drawn = [0, ...frames(1500, el)];
  expect(drawn.at(-1)).toBeCloseTo(0.2, 3);
  // The world's load: one quick pack, then a long one holding most of the work, then a big completion.
  const world = orbit.tasks(10);
  world(1);
  drawn.push(...frames(1500, el));
  const beforeBig = drawn.at(-1)!;
  // A second and a half on one task: the Moon kept moving into the remaining share, never reaching full.
  expect(beforeBig).toBeGreaterThan(0.3);
  expect(beforeBig).toBeLessThan(1);
  world(8);
  drawn.push(...frames(2000, el));
  const steps = drawn.slice(1).map((value, i) => value - drawn[i]!);
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(-1e-9);
  // At most the fastest glide's share of a 60 Hz frame.
  expect(Math.max(...steps)).toBeLessThanOrEqual(0.8 / 60 + 1e-9);
  // Its speed changes gradually, completions included: no frame's step differs from the last by more than a small
  // fraction of a full-speed step (a switch from creep to glide would be most of one).
  const changes = steps.slice(1).map((step, i) => Math.abs(step - steps[i]!));
  expect(Math.max(...changes)).toBeLessThan(0.8 / 60 * 0.15);
});

test("work counted steadily through a long run keeps the Moon moving instead of parking it at the run's end", () => {
  const el = element(), orbit = createLoadingProgress(el as unknown as HTMLElement);
  orbit.start();
  // A cold startup: its share of the orbit counted a little at a time for most of a minute (one compile in a hundred
  // every half second).
  const done = orbit.tasks(100, 0.5);
  const drawn: number[] = [];
  for (let i = 0; i < 100; i++) {
    done();
    drawn.push(...frames(500, el));
    // Never further ahead of the counted work than halfway to the run's end.
    expect(drawn.at(-1)!).toBeLessThanOrEqual((0.5 * (i + 1) / 100 + 0.5) / 2 + 1e-9);
  }
  // Every five seconds the Moon has visibly moved on, to the last stretch.
  for (let at = 300; at < drawn.length; at += 300) expect(drawn[at]! - drawn[at - 300]!).toBeGreaterThan(0.01);
});

test("a completion followed by a long task reaches the screen without a jump", () => {
  const el = element(), orbit = createLoadingProgress(el as unknown as HTMLElement);
  orbit.start();
  const world = orbit.tasks(10);
  world(1);
  const drawn = frames(800, el);
  // A big completion, then the main thread held for 600 ms (building what was just loaded): no frame runs, while the
  // compositor goes on drawing the path it has.
  world(6);
  for (const until = clock + 600; clock < until;) {
    clock += 1000 / 60;
    drawn.push(el.drawn);
  }
  drawn.push(...frames(1000, el));
  const steps = drawn.slice(1).map((value, i) => value - drawn[i]!);
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(-1e-9);
  // The glide after the completion starts from where the screen shows the Moon when the task ends, so no frame moves
  // it further than the fastest glide does.
  expect(Math.max(...steps)).toBeLessThanOrEqual(0.8 / 60 + 1e-9);
});

test("finishing closes the orbit before it resolves, quickly and without going back", async () => {
  const el = element(), orbit = createLoadingProgress(el as unknown as HTMLElement);
  orbit.start();
  const world = orbit.tasks(10);
  world(6);
  const drawn = frames(600, el);
  expect(drawn.at(-1)).toBeLessThan(0.9);
  let closed = false;
  void orbit.finish().then(() => { closed = true; });
  const closing: number[] = [];
  let frame = 0, closedAt = -1;
  while (frame < 60) {
    closing.push(...frames(1000 / 60, el));
    await Promise.resolve();
    frame++;
    if (closed && closedAt < 0) closedAt = frame;
  }
  expect(closedAt).toBeGreaterThan(0);
  // Home by the time it says so: the close starts on the next frame and takes at most the longest close, plus a frame.
  expect(closedAt).toBeLessThanOrEqual(Math.ceil(0.45 * 60) + 2);
  expect(closing[closedAt - 1]).toBeCloseTo(1, 9);
  const all = [...drawn, ...closing], steps = all.slice(1).map((value, i) => value - all[i]!);
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(-1e-9);
  expect(el.shown).toBe("100");
});

test("finishing an orbit not yet on screen resolves at once", async () => {
  const el = element(), orbit = createLoadingProgress(el as unknown as HTMLElement);
  orbit.start(2000);
  orbit.tasks(4)();
  let closed = false;
  void orbit.finish().then(() => { closed = true; });
  await Promise.resolve();
  expect(closed).toBe(true);
});

test("a delayed orbit appears at twelve o'clock however much work it counted hidden, then fills the turn with the rest", async () => {
  const el = element(), orbit = createLoadingProgress(el as unknown as HTMLElement);
  orbit.start(2000);
  const world = orbit.tasks(10);
  world(6);
  const hidden: number[] = [];
  while (el.hidden) hidden.push(...frames(1000 / 60, el));
  // The hidden orbit ran well round before it appeared.
  expect(hidden.at(-2)).toBeGreaterThan(0.3);
  expect(el.drawn).toBe(0);
  expect(el.laid).toBe(0);
  const shown = frames(300, el);
  world(2);
  shown.push(...frames(600, el));
  let closed = false;
  void orbit.finish().then(() => { closed = true; });
  for (let frame = 0; frame < 60 && !closed; frame++) {
    shown.push(...frames(1000 / 60, el));
    await Promise.resolve();
  }
  expect(closed).toBe(true);
  expect(shown.at(-1)).toBeCloseTo(1, 9);
  const all = [0, ...shown], steps = all.slice(1).map((value, i) => value - all[i]!);
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(-1e-9);
});

test("a close that gets no frame to start on (a background tab) still resolves, so the cover can lift", async () => {
  const el = element(), orbit = createLoadingProgress(el as unknown as HTMLElement);
  orbit.start();
  orbit.tasks(4)();
  frames(200, el);
  let closed = false;
  void orbit.finish().then(() => { closed = true; });
  // Timers run, frames do not.
  for (const until = clock + 1100; clock < until;) {
    clock += 100;
    for (const timer of timers.filter(timer => timer.at <= clock)) {
      timers = timers.filter(other => other !== timer);
      timer.run();
    }
    await Promise.resolve();
  }
  expect(closed).toBe(true);
});
