// The harness runs the server's real shard registry, including every authored zone. New characters
// arrive in `start` (Faraday by default: most tests are about its play); null keeps the server's own start, the
// registry's first. Open ground's grids come from the build's own generator (through its cache), never a built dist/,
// before their shards start: the zone module reads the served build only for a grid not yet provided.
import { SHARD_SOURCES } from "../../src/server/shard/registry";
import { shardsFor } from "../../src/server/shard/addresses";
import { provideGrounds } from "./ground";
import { startHarness, type Harness, type HarnessOptions } from "./index";

export async function startGame(options: Omit<HarnessOptions, "modules" | "shards"> & { start?: string | null } = {}): Promise<Harness> {
  const { start = "FARADAY_STATION", ...rest } = options;
  await provideGrounds();
  const shards = shardsFor();
  const first = start === null ? shards[0] : shards.find(shard => shard.kind === "ZONE" && shard.id === start);
  if (!first) throw new Error(`no zone shard ${start}`);
  return startHarness({ ...rest, shards: [first, ...shards.filter(shard => shard !== first)], modules: { ZONE: SHARD_SOURCES.ZONE.module, SYSTEM: SHARD_SOURCES.SYSTEM.module } });
}

/** A distinct letters-only captain name per `index` (names cannot hold digits), for tests that register many characters on one shared game. */
export function captain(base: string, index: number): string {
  let tag = "";
  for (let rest = index; ; rest = Math.floor(rest / 26) - 1) {
    tag = String.fromCharCode(97 + rest % 26) + tag;
    if (rest < 26) break;
  }
  return `${base}${tag}`;
}
