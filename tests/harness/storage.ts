/** Runs `run` with a fresh in-memory `localStorage` (its values, and every key written in order), restoring the real one after. */
export function withStorage(run: (values: Map<string, string>, writes: string[]) => void) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map<string, string>(), writes: string[] = [];
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); writes.push(key); },
  } });
  try { run(values, writes); }
  finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
}
