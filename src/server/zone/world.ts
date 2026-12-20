import type { Zone } from "../../shared/content";
import { createNavigation, groundWalksOf, type Navigation } from "../../shared/navigation";
import { zoneGeometry } from "../../shared/world";
import type { GroundWorld } from "../../shared/ground";
import { createSight, type ZoneSpace } from "./sight";
import type { Sight } from "../shard/interest";

export interface ZoneWorld {
  ground: GroundWorld;
  navigation: Navigation;
  spaces: readonly ZoneSpace[];
  /** Each space's area (the one whose `rooms` hold its layout); none for explicit geometry. */
  areaOfSpace: readonly (string | null)[];
  sight: Sight;
}

/** Each built zone's navigation, shared by its shards and tools in one process: what one learns of its walks, all use. */
const navigations = new WeakMap<GroundWorld, Navigation>();

/**
 * A zone's world: its built geometry (shared/world.ts zoneGeometry) unless explicit `{ ground, spaces }` are given (spaces
 * then carry no place links). Built open ground's walks are read as the build found them (navigation.ts `groundWalksOf`).
 */
export function worldFor(zone: Zone, geometry?: { ground: GroundWorld; spaces: readonly ZoneSpace[] }): ZoneWorld {
  const built = geometry ? undefined : zoneGeometry(zone.id);
  const ground = geometry?.ground ?? built!.world, spaces = geometry?.spaces ?? built!.layouts;
  const areaOfSpace = built ? built.layouts.map(layout => zone.areas.find(({ rooms }) => rooms?.includes(layout.id))?.id ?? null) : spaces.map(() => null);
  return {
    ground, spaces,
    navigation: geometry ? createNavigation(() => ground.index, ground.terrain)
      : navigations.get(ground) ?? navigations.set(ground, createNavigation(() => ground.index, ground.terrain, groundWalksOf(zone.id))).get(ground)!,
    sight: createSight(spaces, ground.index).sight,
    areaOfSpace,
  };
}
