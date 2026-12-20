// Shared steps for zone tests: the real game in-process (startGame), and quick ways to stand somewhere.
import { CONTENT } from "../../src/shared/content";
import { HEIGHT, RADIUS } from "../../src/shared/ground";
import { createNavigation } from "../../src/shared/navigation";
import { interactionDistance, REACH } from "../../src/shared/reach";
import { zoneGeometry } from "../../src/shared/world";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import { FLIGHT } from "../../src/shared/shots";
import { TICK_MS } from "../../src/shared/protocol/entities";
import type { ZoneShard } from "../../src/server/zone/shard";
import type { Bot } from "../../src/server/zone/encounters";
import type { Harness, ScriptedClient } from ".";

const ZONE = { kind: "ZONE", id: "FARADAY_STATION" } as const;
export const zone = CONTENT.zones.FARADAY_STATION!;
export const shardOf = (h: Harness) => h.shard<ZoneShard>(ZONE);

/** Where an NPC stands, an interactable's working spot, an area's anchor. */
export const npcAt = (npc: string): Vec3 => [...zone.npcs.find((n) => n.npc === npc)!.position];
export function objectAt(id: string, zoneId = zone.id): Vec3 {
  const object = CONTENT.zones[zoneId]!.interactables.find(object => object.id === id)!;
  const geometry = zoneGeometry(zoneId), nav = createNavigation(() => geometry.world.index);
  const reach = REACH.work.metres + (object.extraReach ?? 0);
  for (let radius = 0; radius < reach; radius += 0.25) for (let k = 0; k < 32; k++) {
    const angle = k * Math.PI / 16;
    const candidate: Vec3 = [object.position[0] + Math.cos(angle) * radius, object.position[1], object.position[2] + Math.sin(angle) * radius];
    candidate[1] = nav.floorUnder(candidate);
    if (nav.walkable(candidate, RADIUS, HEIGHT) && !geometry.world.collides(candidate)
      && Math.abs(geometry.world.groundHeight(candidate) - candidate[1]) < 0.001
      && interactionDistance(candidate, object) <= REACH.work.metres) return candidate;
  }
  throw new Error(`${zoneId}/${id}: no supported standing point within interaction reach`);
}
export const areaAt = (id: string): Vec3 => [...zone.areas.find((a) => a.id === id)!.anchor];

/** Puts the player at `position` facing `yaw` (the dev teleport), and lets a tick pass. */
export function standAt(h: Harness, client: ScriptedClient, position: Vec3, yaw = 0) {
  client.dev("zone.teleport", { position, yaw });
  h.advance(100);
}
/** Lets every shot fired by now land (shared/shots.ts): its longest flight, and the tick it lands on. */
export function landShots(h: Harness) {
  h.advance(FLIGHT.max * 1000 + TICK_MS);
}
/** Talks to an NPC from where they stand. */
export function talk(h: Harness, client: ScriptedClient, npc: string) {
  standAt(h, client, npcAt(npc));
  return client.command("interact", { entityId: `npc-${npc}` });
}
/**
 * A Heavy Loader spawned 6 m ahead of `client` (zone.spawn), with shields no test runs through. It is an ordinary
 * enemy: hit, it fights back once the shard ticks; tests that only drive combat never see it move.
 */
export function enemyTarget(client: ScriptedClient, shard: ZoneShard): Bot {
  const { ids: [id] } = client.dev("zone.spawn", { enemyId: "HEAVY_LOADER", level: 4 }) as { ids: string[] };
  const bot = shard.encounters.bots.get(id!)!;
  bot.entity.shields!.value = bot.entity.shields!.max = 1_000_000;
  return bot;
}
