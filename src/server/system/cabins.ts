import type { CabinLayout } from "../../shared/content";
import { yawQuat, type Entity } from "../../shared/protocol/entities";
import { seatedId } from "../../shared/protocol/space";
import { HELM_SEAT_CUSHION, yawOf } from "../../shared/room-kit";
import { interiorLayout } from "../../shared/interior";
import { cabinCollision, cabinFrame, cabinOf } from "../../shared/space";
import type { Frame, FrameSpec, Player } from "../shard/base";
import { Pet, type Walker } from "./pet";
import type { ShipRecord } from "./ships";

type CabinShip = Readonly<Pick<ShipRecord, "id" | "interior">>;
interface CabinHost {
  readonly frames: ReadonlyMap<string, Frame>;
  readonly players: ReadonlyMap<string, Player>;
  ship(id: string): CabinShip | null;
  /** The captain at the ship's helm, if any. */
  pilot(shipId: string): Player | null;
  now(): number;
  random(): number;
  addFrame(spec: FrameSpec): void;
  removeFrame(id: string): void;
  spawn(entity: Entity, frameId: string): void;
  despawn(id: string): void;
  publish(entity: Entity): void;
}

/** What a stand-in shows of its captain: their name, level, away state and suit; whether any of it changed. */
function mirrorLook(seat: Entity, captain: Entity): boolean {
  const changed = seat.name !== captain.name || seat.level !== captain.level || seat.afk !== captain.afk || seat.colours !== captain.colours;
  seat.name = captain.name;
  seat.level = captain.level;
  seat.afk = captain.afk;
  seat.colours = captain.colours;
  return changed;
}

/** Cabin frames, their pets and their scratch crowd live and retire together. */
export class Cabins {
  readonly pets = new Map<string, Pet[]>();
  /** The captain at the helm drawn seated in the cabin's chair, by cabin frame id: a stand-in entity, as the captain's own is flying in space. */
  private readonly seats = new Map<string, Entity>();
  private readonly occupied = new Set<string>();
  private readonly walkers: Walker[] = [];
  private readonly walkerPool: Walker[] = [];

  constructor(private readonly host: CabinHost) {}

  ensure(shipId: string): string {
    const id = cabinFrame(shipId);
    if (!this.host.frames.has(id)) {
      this.host.addFrame({ id, scene: "INTERIOR", collision: cabinCollision(() => {
        const ship = this.host.ship(shipId)!;
        return cabinOf(ship.interior);
      }), range: 20 });
      this.occupied.add(id);
      const ship = this.host.ship(shipId);
      if (ship) {
        this.refit(ship);
        this.seat(ship, this.host.pilot(shipId));
      }
    }
    return id;
  }

  /**
   * Draws `pilot`, the captain at the ship's helm, sitting in its helm seat for whoever is in the cabin (none: the seat
   * is empty). Their own entity is in space; this is a PLAYER-kind stand-in (`seatOf` names them) that exists only
   * while the cabin does.
   */
  seat(ship: CabinShip, pilot: Player | null): void {
    const frameId = cabinFrame(ship.id), held = this.seats.get(frameId);
    const cabin = cabinOf(ship.interior);
    let chair: CabinLayout["furniture"][number] | undefined, nearest = Infinity;
    for (const piece of cabin.furniture) {
      if (piece.kind !== "HELM_SEAT" || piece.role !== "HELM") continue;
      const d = Math.hypot((piece.box[0] + piece.box[2]) / 2 - cabin.helm[0], (piece.box[1] + piece.box[3]) / 2 - cabin.helm[2]);
      if (d < nearest) { chair = piece; nearest = d; }
    }
    if (!pilot || !chair || !this.host.frames.has(frameId)) {
      if (held) {
        this.host.despawn(held.id);
        this.seats.delete(frameId);
      }
      return;
    }
    const now = this.host.now(), yaw = yawOf(chair.face ?? "FORE");
    const entity: Entity = held ?? {
      id: seatedId(pilot.id), kind: "PLAYER", name: pilot.entity.name, asOf: now, seatOf: pilot.id,
      motion: {
        position: [(chair.box[0] + chair.box[2]) / 2, cabin.floor + HELM_SEAT_CUSHION, (chair.box[1] + chair.box[3]) / 2],
        velocity: [0, 0, 0], orientation: yawQuat(yaw), acceleration: [0, 0, 0], angularVelocity: [0, 0, 0], locomotion: "GROUNDED",
      },
      emote: { kind: "sit", startAt: now, on: "SEAT" },
    };
    if (held && held.seatOf !== pilot.id) {
      this.host.despawn(held.id);
      this.seats.delete(frameId);
      this.seat(ship, pilot);
      return;
    }
    if (held) return;
    mirrorLook(entity, pilot.entity);
    this.seats.set(frameId, entity);
    this.host.spawn(entity, frameId);
  }

  /**
   * One pet for each pet placed aboard, ranked by placement id, each sleeping on the bed of its rank when there is one,
   * else on its own spot. A pet keeps its pose and activity unless its own placement or its ranked bed changed.
   */
  refit(ship: CabinShip, changed?: ReadonlySet<string>) {
    const frameId = cabinFrame(ship.id), old = new Map((this.pets.get(frameId) ?? []).map(pet => [pet.entity.id, pet]));
    this.pets.delete(frameId);
    const byId = (a: { placement: { id: string } }, b: { placement: { id: string } }) => a.placement.id.localeCompare(b.placement.id);
    const { placed, cabin } = interiorLayout(ship.interior), pets: Pet[] = [];
    const beds = placed.filter(each => each.item.role === "PET_BED").sort(byId);
    const homes = placed.filter(each => each.item.role === "PET").sort(byId)
      .map((home, rank) => ({ home, bed: beds[rank], id: rank === 0 ? `pet-${ship.id}` : `pet-${ship.id}-${home.placement.id}` }));
    const kept = new Set(!changed || !this.host.frames.has(frameId) ? [] : homes
      .filter(({ home, bed, id }) => old.has(id) && !changed.has(home.placement.id) && !(bed && changed.has(bed.placement.id))).map(({ id }) => id));
    for (const [id, pet] of old) if (!kept.has(id)) this.host.despawn(pet.entity.id);
    if (!this.host.frames.has(frameId)) return;
    for (const { home, bed, id } of homes) {
      const stays = kept.has(id) ? old.get(id) : undefined;
      if (stays) {
        pets.push(stays);
        continue;
      }
      const rest = bed ?? home;
      const pet = new Pet(id, home.item, [...rest.position], rest.yaw, this.host.now(), () => this.host.random(), cabin);
      pets.push(pet);
      this.host.spawn(pet.entity, frameId);
    }
    if (pets.length) this.pets.set(frameId, pets);
  }

  nearest(player: Pick<Player, "entity" | "frame">): Pet | null {
    const at = player.entity.motion.position, pets = this.pets.get(player.frame.id);
    let best: Pet | null = null, nearest = Infinity;
    if (!pets) return null;
    for (const pet of pets) {
      const p = pet.entity.motion.position, d = Math.hypot(p[0] - at[0], p[2] - at[2]);
      if (d < nearest) { best = pet; nearest = d; }
    }
    return best;
  }

  /** Failed joins and the last departing occupant release the same lifetime. */
  vacate(frame: Frame) {
    if (!this.occupied.has(frame.id) || this.host.frames.get(frame.id) !== frame) return;
    for (const id of frame.entities.keys()) if (this.host.players.has(id)) return;
    this.host.removeFrame(frame.id);
    this.pets.delete(frame.id);
    this.seats.delete(frame.id);
    this.occupied.delete(frame.id);
  }

  tick(now: number, dt: number) {
    for (const seat of this.seats.values()) {
      const captain = this.host.players.get(seat.seatOf!);
      if (captain && mirrorLook(seat, captain.entity)) this.host.publish(seat);
    }
    for (const [frameId, pets] of this.pets) {
      const frame = this.host.frames.get(frameId);
      if (!frame) continue;
      this.walkers.length = 0;
      for (const id of frame.entities.keys()) {
        const player = this.host.players.get(id);
        if (!player) continue;
        const index = this.walkers.length;
        let walker = this.walkerPool[index];
        if (!walker) this.walkerPool[index] = walker = { id, position: player.entity.motion.position };
        else { walker.id = id; walker.position = player.entity.motion.position; }
        this.walkers.push(walker);
      }
      for (const pet of pets) if (pet.tick(now, dt, this.walkers, pets)) this.host.publish(pet.entity);
    }
  }

  /** Shutdown retires pets; occupied frame storage remains with ShardBase's players until shard release. */
  dispose() {
    for (const pets of this.pets.values()) for (const pet of pets) this.host.despawn(pet.entity.id);
    for (const id of this.occupied) {
      const frame = this.host.frames.get(id);
      if (frame) this.vacate(frame);
    }
    this.occupied.clear();
    this.pets.clear();
    this.walkers.length = this.walkerPool.length = 0;
  }
}
