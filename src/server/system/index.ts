// The system shard's module: `SYSTEM:<id>` shards run SystemShard.
import { CHARACTER_SCHEMA } from "../character";
import type { ShardModule } from "../shard/api";
import { SystemShard } from "./shard";

export const shard: ShardModule = {
  schema: [...CHARACTER_SCHEMA],
  create: (env) => new SystemShard(env),
};
