import { encodeMessage } from "../../shared/protocol/envelope";
import type { Entity, EntityLeaveReason } from "../../shared/protocol/entities";
import type { EntityRef } from "../../shared/protocol/ids";
import type { DockedShip, ExteriorEvent } from "../../shared/protocol/space";
import { SOL_TRAFFIC, TRAFFIC, trafficInterest } from "../../shared/traffic";
import { MINE, SOL_MINEABLES } from "../../shared/mining";
import { cabinFrame, SPACE_FRAME, type StarSystem, type Station } from "../../shared/space";
import { regionOf } from "../../shared/deep-space";
import { withinBoundary } from "../../shared/space-boundary";
import type { Frame, Player } from "../shard/base";
import type { ShardEnv } from "../shard/api";
import { Interest, View, type Viewer } from "../shard/interest";
import type { Mining } from "./mining";
import type { ShipRecord } from "./ships";

/**
 * How far a ship is told of the ships, enemies and salvage around it (m): a little past the farthest anything at the
 * helm reads one from (a rock picked at 5 km, a fight seen at 4). Farther off, a hull is under a few pixels.
 */
export const SPACE_RANGE = 6_000;
const FEED_MS = 250;
const WINDOW_REPEAT_MS = 30_000;
const SHIP_LINGER_MS = 5 * 60_000;
type ExteriorPlayer = Pick<Player, "id" | "entity" | "frame"> & { readonly shipId: string | null };
type ExteriorShip = Readonly<Pick<ShipRecord, "id" | "ownerId" | "ownerName" | "hull" | "state">> & { readonly entity: Entity };
interface ExteriorHost {
  readonly system: StarSystem;
  readonly region: string;
  readonly players: ReadonlyMap<string, ExteriorPlayer>;
  readonly ships: ReadonlyMap<string, ExteriorShip>;
  readonly frames: ReadonlyMap<string, Frame>;
  readonly mining: Pick<Mining, "rock" | "damaged">;
  now(): number;
  send: ShardEnv["send"];
  feed: ShardEnv["publish"];
  dockOf(shipId: string): Station | null;
  seenBy(entity: Entity, viewerId: string): Entity;
  sees(entity: Entity, viewerId: string): boolean;
  /** The shard's ref for an entity (shard/base.ts `ref`). */
  ref(id: string): EntityRef;
  publish(entity: Entity, placed: boolean): void;
  despawn(id: string, reason: EntityLeaveReason): void;
}
interface Observer {
  exterior: Viewer | null;
  traffic: string[];
  rockHealth: Map<string, number>;
}
interface WindowFeed { key: string; docked: DockedShip[] }

/** Public space replication owns its baselines, independent of cabin occupant interest and ship authority. */
export class Exterior {
  readonly lingeringShips = new Map<string, { entity: Entity; until: number }>();
  private readonly observers = new Map<string, Observer>();
  private readonly interest: Interest;
  private readonly windows = new Map<string, WindowFeed>();
  private moved = true;
  private nextFeedAt = 0;
  private nextTrafficAt = 0;
  private nextWindowRepeatAt = 0;

  constructor(private readonly host: ExteriorHost) {
    this.interest = new Interest({
      viewers: () => this.viewers(),
      send: (viewer, op, d) => {
        if (op === "entity_enter" || op === "entity_update" || op === "entity_motion" || op === "entity_leave")
          host.send(viewer.entity.id, "exterior", { op, d } as ExteriorEvent);
      },
      seenBy: (entity, viewerId) => host.seenBy(entity, viewerId),
      sees: (entity, viewerId) =>
        (entity.kind === "SHIP" || entity.kind === "SPACE_ENEMY" || entity.kind === "SALVAGE") &&
        regionOf(host.system, entity.motion.position).id === host.region && host.sees(entity, viewerId),
      ref: id => host.ref(id),
    });
  }

  private observer(id: string): Observer {
    let observer = this.observers.get(id);
    if (!observer) {
      observer = { exterior: null, traffic: [], rockHealth: new Map() };
      this.observers.set(id, observer);
    }
    return observer;
  }

  /** A snapshot/placement starts new independent baselines, without retaining the old viewer. */
  reset(id: string) {
    const observer = this.observers.get(id);
    if (!observer) return;
    observer.exterior = null;
    observer.rockHealth.clear();
  }

  leave(id: string) { this.observers.delete(id); }

  session(player: ExteriorPlayer) {
    const observer = this.observer(player.id), ship = player.shipId && this.host.ships.get(player.shipId);
    observer.rockHealth.clear();
    observer.traffic = ship ? trafficInterest(SOL_TRAFFIC, ship.state.position, this.host.now()) : [];
    return { epochMs: TRAFFIC.epochMs, vehicles: observer.traffic };
  }

  knows(playerId: string, entityId: string): boolean {
    return this.observers.get(playerId)?.exterior?.view.known.has(entityId) ?? false;
  }

  /** Cabin observers use ship motion, but retain the character's own privacy rights. */
  sync(player: ExteriorPlayer) {
    const ship = player.shipId && this.host.ships.get(player.shipId), observer = this.observer(player.id);
    if (!ship || player.frame.scene !== "INTERIOR" || player.frame.id !== cabinFrame(ship.id)) {
      observer.exterior = null;
      return;
    }
    if (observer.exterior) return;
    const viewer: Viewer = { entity: { ...ship.entity, id: player.id }, frame: this.host.frames.get(SPACE_FRAME)!, view: new View() };
    observer.exterior = viewer;
    this.interest.reset(viewer);
    this.interest.admit(viewer, this.host.now());
  }

  private *viewers(): IterableIterator<Viewer> {
    for (const player of this.host.players.values()) {
      const viewer = this.observers.get(player.id)?.exterior, ship = player.shipId && this.host.ships.get(player.shipId);
      if (!viewer || !ship) continue;
      viewer.entity.motion = ship.entity.motion;
      viewer.entity.asOf = ship.entity.asOf;
      viewer.entity.inCombat = ship.entity.inCombat;
      viewer.entity.defense = ship.entity.defense;
      yield viewer;
    }
  }

  publish(entity: Entity, frame: Frame, placed: boolean) {
    if (frame.id === SPACE_FRAME) this.interest.publish(entity, frame, this.host.now(), placed);
  }

  remove(id: string, reason: EntityLeaveReason) { this.interest.remove(id, reason); }
  changed() { this.moved = true; }

  linger(entity: Entity) {
    const now = this.host.now();
    entity.lingering = true;
    entity.asOf = now;
    entity.motion = { ...entity.motion, velocity: [0, 0, 0], acceleration: [0, 0, 0], angularVelocity: [0, 0, 0] };
    this.lingeringShips.set(entity.id, { entity, until: now + SHIP_LINGER_MS });
    this.host.publish(entity, true);
  }

  expire(now: number) {
    for (const [id, ship] of this.lingeringShips) {
      if (now < ship.until) continue;
      this.lingeringShips.delete(id);
      this.host.despawn(id, "EXPIRED");
    }
  }

  showRockHealth(id: string, health: number, max: number) {
    const rock = SOL_MINEABLES.get(id)!;
    for (const viewer of this.host.players.values()) {
      const ship = viewer.shipId && this.host.ships.get(viewer.shipId);
      if (!ship || !withinBoundary(ship.state.position, rock.rock.position, 0, MINE.picked)) continue;
      this.host.send(viewer.id, "rock_hit", { id, health, max });
      const known = this.observer(viewer.id).rockHealth;
      if (health > 0 && health < max) known.set(id, health);
      else known.delete(id);
    }
  }

  /** Existing damage accompanies late arrivals and re-entry, including cabin observers. */
  private syncRockHealth(viewer: ExteriorPlayer) {
    const ship = viewer.shipId && this.host.ships.get(viewer.shipId), known = this.observer(viewer.id).rockHealth;
    if (!ship) { known.clear(); return; }
    const damaged = this.host.mining.damaged();
    for (const id of known.keys()) {
      const rock = this.host.mining.rock(id);
      if (!rock || !withinBoundary(ship.state.position, rock.rock.position, 0, MINE.picked)) known.delete(id);
      else if (!damaged.has(id)) {
        this.host.send(viewer.id, "rock_hit", { id, health: rock.health, max: rock.health });
        known.delete(id);
      }
    }
    for (const [id, health] of damaged) {
      if (known.get(id) === health) continue;
      const rock = this.host.mining.rock(id)!;
      if (!withinBoundary(ship.state.position, rock.rock.position, 0, MINE.picked)) continue;
      this.host.send(viewer.id, "rock_hit", { id, health, max: rock.health });
      known.set(id, health);
    }
  }

  feedWindows(now: number) {
    if (now < this.nextFeedAt) return;
    this.nextFeedAt = now + FEED_MS;
    const moved = this.moved, repeat = now >= this.nextWindowRepeatAt;
    this.moved = false;
    if (repeat) this.nextWindowRepeatAt = now + WINDOW_REPEAT_MS;
    for (const station of this.host.system.stations) {
      if (regionOf(this.host.system, station.position).id !== this.host.region) continue;
      let feed = this.windows.get(station.id), due = repeat;
      if (moved) {
        const docked: DockedShip[] = [];
        for (const ship of this.host.ships.values())
          if (this.host.dockOf(ship.id) === station) docked.push({ shipId: ship.id, ownerId: ship.ownerId, ownerName: ship.ownerName, hull: ship.hull });
        const key = encodeMessage(docked);
        if (key !== feed?.key) {
          feed = { key, docked };
          this.windows.set(station.id, feed);
          due = true;
        }
      }
      if (due && feed) this.host.feed("window", { zoneId: station.zone, docked: feed.docked });
    }
  }

  refreshTraffic(now: number) {
    if (now < this.nextTrafficAt) return;
    this.nextTrafficAt = now + TRAFFIC.refreshMs;
    for (const player of this.host.players.values()) {
      const ship = player.shipId && this.host.ships.get(player.shipId), observer = this.observer(player.id);
      const vehicles = ship ? trafficInterest(SOL_TRAFFIC, ship.state.position, now, observer.traffic) : [];
      if (vehicles.length === observer.traffic.length && vehicles.every((id, i) => id === observer.traffic[i])) continue;
      observer.traffic = vehicles;
      this.host.send(player.id, "traffic_schedule", { epochMs: TRAFFIC.epochMs, vehicles });
    }
  }

  pass(now: number) {
    for (const player of this.host.players.values()) this.sync(player);
    for (const player of this.host.players.values()) this.syncRockHealth(player);
    this.interest.pass(now);
  }

  dispose() {
    this.observers.clear();
    this.windows.clear();
    for (const id of this.lingeringShips.keys()) this.host.despawn(id, "DISCONNECTED");
    this.lingeringShips.clear();
  }
}
