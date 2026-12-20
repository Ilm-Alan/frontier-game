import { appendFileSync } from "node:fs";
import { CONTENT } from "../../src/shared/content";

/** A registry's entries are looked up by id; anything else (a list, the dev tables) counts as read whole. */
const keyed = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export function recordContentReads(file: string) {
  // Each read is written the first time it happens: a test runner's exit is not a moment to count on.
  const seen = new Set<string>();
  const note = (read: string) => {
    if (seen.has(read)) return;
    seen.add(read);
    appendFileSync(file, `${read}\n`);
  };
  const content = CONTENT as unknown as Record<string, unknown>;
  for (const name of Object.keys(content)) {
    const registry = content[name];
    if (!keyed(registry) || name === "dev") {
      // Read whole on first touch: the getter notes it, then hands back the table itself.
      Object.defineProperty(content, name, { get: () => (note(`${name}.*`), registry), enumerable: true, configurable: true });
      continue;
    }
    content[name] = new Proxy(registry, {
      get(target, key, receiver) {
        if (typeof key === "string") note(`${name}.${key}`);
        return Reflect.get(target, key, receiver);
      },
      has(target, key) {
        if (typeof key === "string") note(`${name}.${key}`);
        return Reflect.has(target, key);
      },
      getOwnPropertyDescriptor(target, key) {
        if (typeof key === "string") note(`${name}.${key}`);
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
      ownKeys(target) {
        note(`${name}.*`);
        return Reflect.ownKeys(target);
      },
    });
  }
}

/** One content read (`registry.id`, or `registry.*` for all of it) as the values it names hold now. */
export function readValue(read: string): unknown {
  const at = read.indexOf("."), name = read.slice(0, at), key = read.slice(at + 1);
  const registry = (CONTENT as unknown as Record<string, unknown>)[name];
  if (key === "*" || !keyed(registry)) return registry;
  return registry[key];
}

/** sha256 over what `reads` name in the content as it stands: functions by their source. */
export function readsHash(reads: readonly string[]): string {
  const hasher = new Bun.CryptoHasher("sha256");
  for (const read of [...reads].sort()) {
    hasher.update(`${read}\0`);
    hasher.update(JSON.stringify(readValue(read), (_key, value) => typeof value === "function" ? String(value) : value) ?? "undefined");
    hasher.update("\0");
  }
  return hasher.digest("hex");
}
