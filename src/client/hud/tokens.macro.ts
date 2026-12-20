// Bundle-time macro: the custom properties of hud.css's top-level `:root` block, inlined into the client as a plain object.
import { readFileSync } from "node:fs";

export function hudTokens(): Record<string, string> {
  const css = readFileSync(new URL("./hud.css", import.meta.url), "utf8");
  const block = /^:root\s*\{([\s\S]*?)^\}/m.exec(css)?.[1] ?? "";
  return Object.fromEntries([...block.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map(m => [m[1]!, m[2]!.trim()]));
}
