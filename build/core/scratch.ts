import { lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SCRATCH_DIR } from "./paths";

/** How long a scratch entry may go untouched before the tools remove it. */
export const SCRATCH_DAYS = 7;

/** Whether anything in `path` (itself, or beneath it, symlinks not followed) was modified after `cutoff`. */
function touchedSince(path: string, cutoff: number): boolean {
  const stat = lstatSync(path);
  if (stat.mtimeMs > cutoff) return true;
  if (!stat.isDirectory()) return false;
  return readdirSync(path).some(name => touchedSince(join(path, name), cutoff));
}

/**
 * Removes every direct child of `root` (the scratch folder) untouched for `SCRATCH_DAYS`: a task folder lives while
 * anything in it is newer. Dotfiles are skipped, symlinks are removed as links and never followed, and nothing outside
 * `root` is read or deleted. Cheap: a folder with a recent file stops its walk at that file. Returns the names removed.
 */
export function pruneScratch(root = SCRATCH_DIR, now = Date.now()): string[] {
  let names: string[];
  try { names = readdirSync(root); } catch { return []; }
  const cutoff = now - SCRATCH_DAYS * 86_400_000, removed: string[] = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const path = join(root, name);
    try {
      if (touchedSince(path, cutoff)) continue;
      rmSync(path, { recursive: true, force: true });
      removed.push(name);
    } catch { /* another tool is using or already removed it */ }
  }
  return removed;
}
