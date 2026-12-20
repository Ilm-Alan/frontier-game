import { CONTENT, type DecorItem } from "./content";
import type { Emote, Seat } from "./emotes";
import { placementWorld, type Placement, type ShipInterior } from "./interior";
import type { Vec3 } from "./protocol/envelope";
import { REACH } from "./reach";

/**
 * How each kind of seat is built (build/ship/interior.ts, interiors/build.ts): how far its back and each arm take of
 * it, and the pose sat in. Its cushion's top is the item's own `top` (what stands on it stands there), else `top` here
 * (a chair's pad under its back), else the piece's height (a stool's). A settee's cushions run round a curve and a
 * beanbag has none laid out, so neither is here: a sitter set at their middle would sit beside the one or sink in the other.
 */
const SEATING: Readonly<Record<string, { top?: number; back: number; arm: (width: number) => number; on: Seat }>> = {
  ARMCHAIR: { back: 0.22, arm: width => Math.min(0.17, width * 0.18), on: "CHAIR" },
  SOFA: { back: 0.22, arm: width => Math.min(0.17, width * 0.18), on: "CHAIR" },
  CHAIR: { top: 0.5, back: 0.05, arm: () => 0, on: "CHAIR" },
  BENCH: { back: 0, arm: () => 0, on: "CHAIR" },
  STOOL: { back: 0, arm: () => 0, on: "STOOL" },
};
/** A cushion's width, m: a seat has as many as fit between its arms, one at least (the builder's own count). */
const CUSHION = 0.75;

/** A place to sit: the placed piece, which of its cushions, and how a sitter is drawn there (cabin frame). */
export interface SeatSpot { id: string; cushion: number; on: Seat; at: Vec3; yaw: number }

/** The key a sitter's emote names its cushion by (`Emote.seat`): one sitter to each. */
export const seatKey = (spot: Pick<SeatSpot, "id" | "cushion">): string => `${spot.id}:${spot.cushion}`;

/** The cushions of a placed piece, left to right as its sitter sees them; none for a piece that is no seat. */
export function seatSpots(interior: ShipInterior, placement: Placement): SeatSpot[] {
  const item = CONTENT.items[placement.item], built = item?.kind === "DECOR" ? SEATING[item.recipe?.kind ?? ""] : undefined;
  const stands = built && placementWorld(interior, placement);
  if (!built || !stands) return [];
  const { footprint: [width, depth], height, top } = item as DecorItem;
  const arm = built.arm(width), inner = width - 2 * arm, count = Math.max(1, Math.round(inner / CUSHION));
  const c = Math.cos(stands.yaw), s = Math.sin(stands.yaw), forward = built.back / 2, y = stands.position[1] + (top?.height ?? built.top ?? height);
  return Array.from({ length: count }, (_, cushion) => {
    // In the piece's own frame its front is +z: the cushion's middle, clear of the back.
    const x = -width / 2 + arm + (cushion + 0.5) * inner / count, z = Math.min(forward, depth / 2);
    return { id: placement.id, cushion, on: built.on, yaw: stands.yaw, at: [stands.position[0] + c * x + s * z, y, stands.position[2] - s * x + c * z] as Vec3 };
  });
}

/** The cushion `key` names in `interior` (seatKey), or null. */
export function seatOfKey(interior: ShipInterior, key: string): SeatSpot | null {
  const cut = key.lastIndexOf(":"), placement = interior.placements.find(each => each.id === key.slice(0, cut));
  const spot = placement && seatSpots(interior, placement)[Number(key.slice(cut + 1))];
  return spot && seatKey(spot) === key ? spot : null;
}

/**
 * The nearest free cushion in a captain's reach at `position` (cabin frame), across the deck, or null; `only`: of that
 * placed piece. `taken`: the cushions sat on (seatKey). This is the client's judgement (its prompt, its press), `slack`
 * inside the reach the shard allows, because the position the shard holds trails the one the captain stood at.
 */
export function seatInReach(interior: ShipInterior, position: Readonly<Vec3>, taken: ReadonlySet<string>, only?: string): SeatSpot | null {
  let best: SeatSpot | null = null, nearest = REACH.seat.metres - REACH.seat.slack;
  for (const placement of interior.placements) {
    if (only !== undefined && placement.id !== only) continue;
    for (const spot of seatSpots(interior, placement)) {
      const d = Math.hypot(position[0] - spot.at[0], position[2] - spot.at[2]);
      if (d <= nearest && !taken.has(seatKey(spot))) [best, nearest] = [spot, d];
    }
  }
  return best;
}

/** The sit emote a captain on `spot` runs from `startAt`. */
export const seatedEmote = (spot: SeatSpot, startAt: number): Emote =>
  ({ kind: "sit", startAt, on: spot.on, at: spot.at, yaw: spot.yaw, seat: seatKey(spot) });
