// The zone shard module: its tables (the character's and its own) and the shard itself.
import type { ShardModule } from "../shard/api";
import { CHARACTER_SCHEMA } from "../character";
import { provideZoneGround } from "../assets";
import { ZONE_SCHEMA } from "./persist";
import { ZoneShard } from "./shard";

export { ZoneShard };
export const shard: ShardModule = {
  schema: [...CHARACTER_SCHEMA, ...ZONE_SCHEMA],
  // Open ground's grid comes from the served build before the shard asks its zone's geometry.
  create: (env) => {
    if (env.address.kind === "ZONE") provideZoneGround(env.address.id);
    return new ZoneShard(env);
  },
};
