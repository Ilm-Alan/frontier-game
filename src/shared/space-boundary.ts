// Space ranges are measured from the ship's reference point to an explicit target boundary.
// Radius zero is a point anchor (beacons, pickups and social ship proximity); positive radii are authored volumes.
// Collision hulls and place extents are different targets: callers use the radius owned by the relevant target.
export interface SpaceBoundary { position: readonly number[]; radius: number }

/** Nonnegative metres to a boundary when its centre distance is already available. */
export const boundaryGap = (centreDistance: number, radius: number): number => Math.max(0, centreDistance - radius);

/** Nonnegative metres to the near boundary, zero anywhere inside it. No temporary vectors. */
export function boundaryDistance(point: readonly number[], centre: readonly number[], radius: number): number {
  return boundaryGap(Math.hypot(point[0]! - centre[0]!, point[1]! - centre[1]!, point[2]! - centre[2]!), radius);
}

/** Inclusive reach from a point to a target boundary. Radius and reach are nonnegative world metres. */
export function withinBoundary(point: readonly number[], centre: readonly number[], radius: number, reach: number): boolean {
  const x = point[0]! - centre[0]!, y = point[1]! - centre[1]!, z = point[2]! - centre[2]!;
  const limit = radius + reach;
  return x * x + y * y + z * z <= limit * limit;
}

/** Inclusive swept reach to a target boundary, including stationary visits and tangent crossings. */
export function crossesBoundary(from: readonly number[], to: readonly number[], centre: readonly number[], radius: number, reach: number): boolean {
  const dx = to[0]! - from[0]!, dy = to[1]! - from[1]!, dz = to[2]! - from[2]!;
  const px = centre[0]! - from[0]!, py = centre[1]! - from[1]!, pz = centre[2]! - from[2]!;
  const lengthSquared = dx * dx + dy * dy + dz * dz;
  const t = lengthSquared > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / lengthSquared)) : 0;
  const x = px - dx * t, y = py - dy * t, z = pz - dz * t;
  const limit = radius + reach;
  return x * x + y * y + z * z <= limit * limit;
}
