// What the machine generators read of content, for the `machines` pack's key (build/core/pack-key.ts).
import type { PackReads } from "../../core/pack-key";
import { CONTENT } from "../../../src/shared/content";

/** Each enemy's disposition and rank (what paints a machine's eyes: kit/generate.ts) and `model` (a reuse of another's model has no machine of its own: kit/pack.ts). */
export const machineReads = (): PackReads => ({
  "CONTENT.enemies": Object.fromEntries(Object.entries(CONTENT.enemies).map(([id, { disposition, rank, model }]) => [id, { disposition, rank, model }])),
});
