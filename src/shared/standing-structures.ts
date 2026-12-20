// One source of truth for fixed space hardware: flight placement and offline sun baking consume the same roots/poses.
import { TRANSFER_ANCHOR, TRANSFER_ICE_OFFSETS, TRANSFER_LANDMARK_ROTATION } from "../../content/outer-transfer";
import { SOL, SPACE_MODELS, fromLocal } from "./space";
import { bakedMovers } from "./station-motion";
import type { Quat, Vec3 } from "./flight";

export interface StandingStructure {
  id: string;
  pack: string;
  roots: readonly string[];
  /** Moving parts (shared/station-motion.ts MOTION_PACK roots) whose rest pose its sun field keeps; flight draws them moving. */
  movers: readonly string[];
  position: Vec3;
  rotation: Quat;
  scale: number;
}
const anchor = SOL.structures.find(station => station.id === TRANSFER_ANCHOR)!;
export const STANDING_STRUCTURES: readonly StandingStructure[] = [
  ...SOL.structures.map(station => ({
    id: `station:${station.id}`, pack: station.model === "STATION" ? SPACE_MODELS.station.pack : SPACE_MODELS.depots.pack,
    roots: station.model === "STATION" ? [SPACE_MODELS.station.root, SPACE_MODELS.station.glazing] : SPACE_MODELS.depots.roots[station.model],
    movers: bakedMovers(`station:${station.id}`), position: station.position, rotation: station.orientation, scale: 1,
  })),
  ...SOL.sites.filter(poi => poi.landmark || poi.model === "WRECK").map(poi => ({
    id: `site:${poi.id}`, pack: poi.landmark ? SPACE_MODELS.landmarks.pack : SPACE_MODELS.wreck.pack,
    roots: [poi.landmark ?? SPACE_MODELS.wreck.root], movers: bakedMovers(`site:${poi.id}`), position: poi.position, rotation: poi.rotation, scale: poi.scale,
  })),
  ...TRANSFER_ICE_OFFSETS.map((offset, index) => ({
    id: `ice:${index}`, pack: SPACE_MODELS.landmarks.pack, roots: ["transfer-ice"], movers: [],
    position: fromLocal(anchor, offset), rotation: TRANSFER_LANDMARK_ROTATION, scale: 1,
  })),
];
