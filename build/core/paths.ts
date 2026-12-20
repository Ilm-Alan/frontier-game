import { realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

/** This checkout's real path. */
const TREE = realpathSync(resolve(import.meta.dir, "../.."));
export const STATE_DIR = process.env.FRONTIER_STATE_DIR ?? join(TREE, "state");
export const DB_DIR = join(STATE_DIR, "db");
export const BACKUP_DIR = join(STATE_DIR, "backups");
export const TLS_DIR = join(STATE_DIR, "lan-tls");
/** The save the play server and the database tool's examples use; its reports are beside it (src/server/gateway/feedback.ts). */
export const GAME_DATABASE = join(DB_DIR, "frontier.sqlite");
export const GENERATED_DIR = join(TREE, ".generated");
/** Process records, logs, scratch servers' databases and asset-rebuild state of the running tools. */
export const RUN_DIR = join(GENERATED_DIR, "run");
export const SCRATCH_DIR = join(GENERATED_DIR, "scratch");

export const PLAY_TREE = join(GENERATED_DIR, "play");

export const DEPLOY_TREE = join(GENERATED_DIR, "deploy");

export const HEAD_TREES = join(GENERATED_DIR, "head");

export const AUDIO_CANDIDATES = join(GENERATED_DIR, "audio-candidates");

/**
 * Where a tool's `--out` lands: an absolute path as given; a relative one under SCRATCH_DIR, unless it already names
 * scratch from the repository root (`.generated/scratch/x`), which is taken as written rather than nested. Inside the
 * repository only scratch is allowed.
 */
export function outputPath(path: string): string {
  const fromTree = resolve(TREE, path), named = !isAbsolute(path) && !relative(SCRATCH_DIR, fromTree).startsWith("..");
  const resolved = named ? fromTree : resolve(SCRATCH_DIR, path), inside = relative(TREE, resolved), inScratch = relative(SCRATCH_DIR, resolved);
  if (!inside.startsWith("..") && !isAbsolute(inside) && (inScratch.startsWith("..") || isAbsolute(inScratch)))
    throw new Error(`${path}: tool output goes under ${SCRATCH_DIR} or outside the repository, never elsewhere in it`);
  return resolved;
}
