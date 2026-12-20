// A zone instance's treasure chests: shared world finds. Each stands at one of its authored
// spots with its loot rolled once for that spawn; every player opens it with their own channel and then takes what they
// want from the one shared pile in the loot window. Emptied, it stands REMAINS.emptiedMs with nothing to open, then is
// gone for its `respawn` seconds, then stands at a spot chosen at random, never the one it last stood at when it has
// another. Spawn state lives with the zone instance, never in a character's save.
import type { ZoneChest } from "../../shared/content";
import { rollLoot } from "../../shared/loot";
import { REMAINS } from "../../shared/remains";
import { motionAt, yawQuat, type Entity, type EntityLeaveReason } from "../../shared/protocol/entities";
import type { Stack } from "../../shared/protocol/zone";

/** Loot anyone may take from: a fallen captain's body, a treasure chest's spawn. `viewers`: whoever has its loot window open. */
export interface Pile { entity: Entity; items: (Stack | null)[]; viewers: Set<string> }
/**
 * A treasure chest standing at one of its spots: its pile, who has opened this spawn (each sees it open), and once
 * emptied, when it goes.
 */
export interface Treasure extends Pile { chest: ZoneChest; spot: number; opened: Set<string>; goneAt: number | null }

interface TreasureHost {
  spawn(entity: Entity): void;
  despawn(id: string, reason: EntityLeaveReason): void;
  random(): number;
}

/** The spot a chest of `spots` stands at next, never `last` again when it has another. */
export function nextSpot(spots: number, last: number | null, random: () => number): number {
  if (spots < 2 || last === null) return Math.floor(random() * spots);
  const pick = Math.floor(random() * (spots - 1));
  return pick >= last ? pick + 1 : pick;
}

export class Treasures {
  /** Standing spawns by entity id. */
  readonly standing = new Map<string, Treasure>();
  /** Emptied chests by chest id: when each stands again, and the spot it last stood at. */
  private readonly due = new Map<string, { at: number; last: number }>();
  private serial = 0;

  constructor(private readonly chests: readonly ZoneChest[], private readonly host: TreasureHost, now: number) {
    for (const chest of chests) this.stand(chest, nextSpot(chest.spots.length, null, host.random), now);
  }
  /** The standing spawn of chest `chestId`, if it stands. */
  of(chestId: string): Treasure | undefined {
    for (const treasure of this.standing.values()) if (treasure.chest.id === chestId) return treasure;
    return undefined;
  }
  /** Emptied spawns whose minute is up go; chests whose respawn is due stand again. */
  tick(now: number) {
    for (const treasure of [...this.standing.values()]) {
      if (treasure.goneAt === null || treasure.goneAt > now) continue;
      this.standing.delete(treasure.entity.id);
      this.host.despawn(treasure.entity.id, "EXPIRED");
      this.due.set(treasure.chest.id, { at: now + treasure.chest.respawn * 1000, last: treasure.spot });
    }
    for (const [chestId, { at, last }] of this.due) {
      if (at > now) continue;
      this.due.delete(chestId);
      const chest = this.chests.find(({ id }) => id === chestId)!;
      this.stand(chest, nextSpot(chest.spots.length, last, this.host.random), now);
    }
  }
  /** An emptied spawn stands a while with nothing in it, then goes; its chest stands again after its respawn. */
  emptied(treasure: Treasure, now: number) {
    treasure.goneAt ??= now + REMAINS.emptiedMs;
  }
  /**
 * Staging (dev `zone.chest`): chest `chestId` stands at once at `spot`, its loot rolled afresh and opened by nobody; a
 * spawn standing elsewhere goes (its windows close as it leaves their view).
 */
  restand(chestId: string, spot: number, now: number) {
    const chest = this.chests.find(({ id }) => id === chestId);
    if (!chest || !chest.spots[spot]) throw new Error(`no treasure chest ${chestId} with spot ${spot}`);
    const standing = this.of(chestId);
    if (standing) {
      this.standing.delete(standing.entity.id);
      this.host.despawn(standing.entity.id, "EXPIRED");
    }
    this.due.delete(chestId);
    this.stand(chest, spot, now);
  }
  private stand(chest: ZoneChest, spot: number, now: number) {
    const { position, yaw } = chest.spots[spot]!;
    const items = rollLoot(chest.loot, chest.level, this.host.random).map(({ item, quantity }) => ({ instanceId: crypto.randomUUID(), itemId: item, count: quantity }));
    const entity: Entity = { id: `chest-${chest.id}-${++this.serial}`, kind: "CHEST", chestId: chest.id, name: chest.name,
      motion: motionAt([...position], yawQuat(yaw)), asOf: now };
    this.standing.set(entity.id, { entity, items, viewers: new Set(), chest, spot, opened: new Set(), goneAt: null });
    this.host.spawn(entity);
  }
}
