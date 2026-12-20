// What the interact key works aboard: of the helm, the transporter pad, the arcade cabinets, the jukeboxes and the free
// seats in reach, the nearest; a pet only when none of those is in reach, so one wandering by never takes the key from
// the console. Every piece of the cabin can be moved, so a cabinet set beside the pad must still answer the key when the
// captain stands at it: the pad's wide reach never shadows what stands closer.
import { nearestCabinet } from "../shared/arcade";
import { jukeboxInReach } from "../shared/jukebox";
import type { ShipInterior } from "../shared/interior";
import { padReaches } from "../shared/pads";
import type { Entity } from "../shared/protocol/entities";
import type { Vec3 } from "../shared/protocol/envelope";
import { PAD_REACH } from "../shared/reach";
import { seatInReach, type SeatSpot } from "../shared/seating";
import { cabinOf, helmInReach, petInReach } from "../shared/space";

export type CabinTargetKind = { kind: "HELM" } | { kind: "PAD" } | { kind: "ARCADE"; game: string } | { kind: "JUKEBOX" } | { kind: "PET"; name: string }
  | { kind: "SEAT"; spot: SeatSpot };

const HELM: CabinTargetKind = { kind: "HELM" }, PAD: CabinTargetKind = { kind: "PAD" }, JUKEBOX: CabinTargetKind = { kind: "JUKEBOX" };

/**
 * What the captain at `position` works in `interior`: the nearest of its helm, its pad (never a derelict's, which cannot
 * beam), its cabinets, its jukeboxes and its seats' cushions nobody among `entities` sits on, all in reach; else the
 * first pet among `entities` in reach; null when nothing is. A captain `seated` on a cushion is offered no other.
 */
export function nearestCabinTarget(interior: ShipInterior, position: Readonly<Vec3>, derelict: boolean,
  entities: Iterable<Pick<Entity, "kind" | "pet" | "motion" | "emote">>, seated = false): CabinTargetKind | null {
  const cabin = cabinOf(interior), at = position as Vec3, taken = new Set<string>();
  let pet: CabinTargetKind | null = null;
  for (const entity of entities) {
    if (entity.emote?.seat) taken.add(entity.emote.seat);
    if (!pet && entity.kind === "PET" && entity.pet && petInReach(at, entity.motion.position)) pet = { kind: "PET", name: entity.pet.name };
  }
  let best: CabinTargetKind | null = null, nearest = Infinity;
  if (helmInReach(cabin, at, "CLIENT")) [best, nearest] = [HELM, Math.hypot(at[0] - cabin.helm[0], at[1] - cabin.helm[1], at[2] - cabin.helm[2])];
  const pad = Math.hypot(at[0] - cabin.pad[0], at[2] - cabin.pad[2]);
  if (!derelict && padReaches(cabin.pad, at, PAD_REACH.CLIENT) && pad < nearest) [best, nearest] = [PAD, pad];
  const cabinet = nearestCabinet(interior, at, "CLIENT");
  if (cabinet && cabinet.distance < nearest) [best, nearest] = [{ kind: "ARCADE", game: cabinet.game }, cabinet.distance];
  const jukebox = jukeboxInReach(interior, at, "CLIENT");
  if (jukebox !== null && jukebox < nearest) [best, nearest] = [JUKEBOX, jukebox];
  const spot = seated ? null : seatInReach(interior, at, taken);
  if (spot && Math.hypot(at[0] - spot.at[0], at[2] - spot.at[2]) < nearest) best = { kind: "SEAT", spot };
  return best ?? pet;
}
