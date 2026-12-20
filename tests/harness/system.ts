// Space tests: the real system shards beside the plain stub zone, and captains logged in aboard their own ships.
import type { ShardAddress } from "../../src/shared/protocol/entities";
import { shard as system } from "../../src/server/system";
import { grantShip } from "../../src/server/system/ships";
import { levelThreshold } from "../../src/shared/rules";
import { shard as plain } from "./plain-shard";
import { startHarness, type Harness, type HarnessOptions } from ".";

/** Sol's Earth region, where most space tests fly. */
export const EARTH = { kind: "SYSTEM", id: "SOL", region: "EARTH" } as const;

/** A harness running the real system shards (Earth's region unless `shards` says otherwise) beside the plain stub zone. */
export function startSystem(options: Omit<HarnessOptions, "modules"> = {}): Promise<Harness> {
  return startHarness({ ...options, modules: { ZONE: plain, SYSTEM: system } });
}

interface Boarding {
  /** The captain's level (1). */
  level?: number;
  /** The hull granted (the starter's). */
  hull?: string;
  /** Where the captain logs in (Earth's region). */
  address?: ShardAddress;
}

/** A new captain granted a ship and logged in aboard it, its `shard_changed` taken. */
export async function aboard(h: Harness, name: string, { level = 1, hull, address = EARTH }: Boarding = {}) {
  const client = await h.newPlayer(name);
  if (level > 1) h.db.query("UPDATE characters SET xp = ? WHERE id = ?").run(levelThreshold(level), client.id);
  const shipId = grantShip(h.db, client.id, hull);
  client.dev("dev.goto", { address, arrival: { kind: "LOGIN" } });
  client.take("shard_changed");
  return { client, shipId };
}
