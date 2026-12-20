// What the space generators read of content and the shared data, for their packs' keys (build/core/pack-key.ts).
import type { PackReads } from "../core/pack-key";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { ENEMY_HULLS } from "../../content/space-enemies";
import { TRANSFER_ICE_SLIVERS } from "../../content/outer-transfer";
import { SOL, stationOfZone } from "../../src/shared/space";
import { exteriorPlacement } from "../../src/shared/window-dressing";
import { WALL_THICKNESS, ZONE_LAYOUTS } from "../../src/shared/world";
import { CUT_ZONES } from "./cut-zones";

/** The starter ship's livery (build/space/depot-yard.ts `hullInWork`). */
const yardReads = (): PackReads => ({
  "CONTENT.ships": (({ primary, secondary, accent }) => ({ primary, secondary, accent }))(CONTENT.ships[STARTER_HULL]!), STARTER_HULL,
});
export const motionReads = (): PackReads => ({ ...yardReads(), WALL_THICKNESS, TRANSFER_ICE_SLIVERS });

/** The depots, cut along the rooms of each CUT_ZONES zone and placed by its window dressing. */
export const depotReads = (): PackReads => ({
  ...yardReads(), WALL_THICKNESS, "CONTENT.zones": CUT_ZONES,
  SOL: CUT_ZONES.map(zone => stationOfZone(SOL, zone)?.model), stationOfZone: String(stationOfZone),
  exteriorPlacement: CUT_ZONES.map(zone => exteriorPlacement(zone)), ZONE_LAYOUTS: CUT_ZONES.map(zone => ZONE_LAYOUTS[zone]),
});
export const enemyReads = (): PackReads => ({ ENEMY_HULLS });
export const landmarkReads = (): PackReads => ({ TRANSFER_ICE_SLIVERS });
