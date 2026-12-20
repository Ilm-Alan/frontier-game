// Client/server pairing identifies code, not an asset-only publication or a manually maintained wire revision.
import { join, resolve } from "node:path";
import { MEASURED_FILES } from "./asset-file";

const ROOT = resolve(import.meta.dir, "../..");

async function hashFiles(root: string, files: string[], globs: string[], seed: string): Promise<string> {
  for (const glob of globs) for await (const file of new Bun.Glob(glob).scan({ cwd: root, onlyFiles: true }))
    if (!MEASURED_FILES.includes(file)) files.push(file);
  const hash = new Bun.CryptoHasher("sha256").update(seed);
  for (const file of files.sort()) {
    const bytes = await Bun.file(join(root, file)).bytes();
    hash.update(`${file}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  return hash.digest("hex");
}

/** Paths and bytes include dirty/untracked runtime code; generated assets, tests, docs and git state do not. */
export function buildIdentity(root = ROOT): Promise<string> {
  return hashFiles(root, ["package.json", "bun.lock", "tsconfig.json", "tsconfig.webgl2.json",
    "build/client/main.ts", "build/core/identity.ts", "build/core/asset-file.ts", "tools/lib/bundle.ts"], ["{src,content}/**/*"], `bun ${Bun.version}\0`);
}

/**
 * What play is balanced by: authored content and the shared rules (src/shared), not the server, client or tools that
 * run them. Analytics group by it, so a change that cannot move the numbers does not split the data.
 */
export function tuningIdentity(root = ROOT): Promise<string> {
  return hashFiles(root, [], ["src/shared/**/*", "content/**/*"], "");
}
