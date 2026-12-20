// Which shards the server runs, and each kind's module: imported here for in-process hosts, by path for child processes.
import { shard as system } from "../system/index.ts";
import { shard as zone } from "../zone/index.ts";
import type { ShardAddress, ShardModule } from "./api";

/** A shard kind's module, and the file a child process loads it from. */
export interface ShardSource { module: ShardModule; path: string }
export const SHARD_SOURCES: Readonly<Record<ShardAddress["kind"], ShardSource>> = {
  ZONE: { module: zone, path: new URL("../zone/index.ts", import.meta.url).pathname },
  SYSTEM: { module: system, path: new URL("../system/index.ts", import.meta.url).pathname },
};
