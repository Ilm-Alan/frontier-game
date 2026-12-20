// Authority shard addresses, independent of their implementations so content validation can read them at build time.
import type { ShardAddress } from "./api";
import { SOL } from "../../shared/space";
import { regionOf } from "../../shared/deep-space";
import { CONTENT } from "../../shared/content";

/** Sol's warp regions, one per body: one space shard apiece. */
export const SOL_REGIONS: readonly string[] = SOL.bodies.map(body => body.id);

/** The space shard of Sol's warp region `region`. */
export const regionShard = (region: string): ShardAddress => ({ kind: "SYSTEM", id: SOL.id, region });
/** The space shard that holds what is at `position` in Sol: the one for its warp region. */
export const spaceShard = (position: readonly number[]): ShardAddress => regionShard(regionOf(SOL, position).id);

/** Host authored zones; the zone a brand-new captain starts in (content `start`) remains the startup/fallback destination, dev-only zones stay gated. */
export function shardsFor(): readonly ShardAddress[] {
  const zones = Object.values(CONTENT.zones);
  zones.sort((a, b) => Number(b.start !== undefined) - Number(a.start !== undefined));
  return [
    ...zones.map(zone => ({ kind: "ZONE" as const, id: zone.id })),
    ...SOL_REGIONS.map(region => regionShard(region)),
  ];
}
