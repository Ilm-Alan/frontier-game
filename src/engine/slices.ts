// A job written as a generator that yields where a slice of it is spent (`more()`), run whole or a slice a frame: how a
// pack streamed in while the game plays is added to a world without any frame paying for all of it.

/** Runs the job to its end at once. */
export function drive<T>(steps: Generator<void, T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/**
 * Runs the job a slice a frame, each slice `budgetMs()` (read afresh: Infinity finishes it in the slice it is in);
 * `report` hears each slice's time. `make` gets the test the job asks between its steps.
 */
export async function driveSliced<T>(make: (more: () => boolean) => Generator<void, T>, budgetMs: () => number, report?: (ms: number) => void): Promise<T> {
  let end = 0;
  const steps = make(() => performance.now() >= end);
  for (;;) {
    const start = performance.now();
    end = start + budgetMs();
    const step = steps.next();
    report?.(performance.now() - start);
    if (step.done) return step.value;
    const { promise, resolve } = Promise.withResolvers<void>();
    if (typeof requestAnimationFrame === "function" && !document.hidden) requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 0);
    await promise;
  }
}
