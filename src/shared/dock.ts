// Docking: a ship is in a station's docking zone anywhere inside its boundary; it is docked there once it has stopped,
// its speed reading 0. The system shard decides it; the helm and the ground scene answer a press by the same rule.
import type { Station } from "./space";
import { withinBoundary } from "./space-boundary";
import { speedReading } from "./format";

/** A ship going `speed` m/s has stopped: the helm's speed readout shows 0. */
export const shipStopped = (speed: number) => speedReading(speed) === 0;

/** The station whose docking zone a ship at `position` is in, moving or not. */
export function dockZoneAt(stations: readonly Station[], position: readonly number[]): Station | null {
  return stations.find(s => withinBoundary(position, s.position, s.dock, 0)) ?? null;
}

/** The station a ship at `position` going `speed` m/s is docked at: in its docking zone and stopped. */
export function dockedAt(stations: readonly Station[], position: readonly number[], speed: number): Station | null {
  return shipStopped(speed) ? dockZoneAt(stations, position) : null;
}
