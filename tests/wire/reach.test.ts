// The prompt a client shows and the range the shard accepts are one number per interactable kind:
// a hair inside and a hair beyond the edge of reach, both agree for every authored NPC and interactable in every zone.
import { afterEach, expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import type { Entity } from "../../src/shared/protocol/entities";
import { inReach, padEntity, worldUse } from "../../src/client/hud/interaction";
import { REACH } from "../../src/shared/reach";
import { SEATS } from "../../src/shared/emotes";
import { WORK_SECONDS } from "../../src/shared/rules";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import type { ZoneShard } from "../../src/server/zone/shard";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { standAt } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

const EDGE = 0.01;
/** `at` moved `metres` along x. */
const along = (at: Readonly<Vec3>, metres: number): Vec3 => [at[0] + metres, at[1], at[2]];
/**
 * `at` moved `metres` toward the middle of the room or link holding it, so a probe beyond reach stands on open floor: a
 * chest on a stack against a wall (the Reactor's east stack) put the +x probe inside the wall.
 */
const inward = (zoneId: string, at: Readonly<Vec3>, metres: number): Vec3 => {
  const room = CONTENT.zones[zoneId]!.layout.find(({ floor }) => at[0] >= floor.minX && at[0] <= floor.maxX && at[2] >= floor.minZ && at[2] <= floor.maxZ);
  if (!room) return along(at, metres);
  const dx = (room.floor.minX + room.floor.maxX) / 2 - at[0], dz = (room.floor.minZ + room.floor.maxZ) / 2 - at[2], d = Math.hypot(dx, dz) || 1;
  return [at[0] + dx / d * metres, at[1], at[2] + dz / d * metres];
};
const motion = (position: Vec3) => ({ position }) as Entity["motion"];

test("for every authored NPC and interactable the client's prompt range equals the shard's accept range", async () => {
  h = await startGame();
  const client = await h.newPlayer("Ada");
  let checked = 0;
  const verdicts = new Set<string>();
  for (const zone of Object.values(CONTENT.zones)) {
    client.dev("dev.goto", { address: { kind: "ZONE", id: zone.id }, arrival: { kind: "NEW" } });
    // Invulnerability is the zone's own: without it, a patrol can down the prober.
    client.dev("zone.god", { on: true });
    const reaches = (entityId: string, entity: Entity, at: Vec3, reach: number, extra = 0) => {
      standAt(h, client, at);
      // The shard may settle the teleport (onto the floor); both sides judge the position it holds.
      const held = [...h.shard<ZoneShard>({ kind: "ZONE", id: zone.id }).players.get(client.id)!.entity.motion.position] as Vec3;
      const server = client.command("interact", { entityId });
      // The table's reach, measured here from the position both sides judged, with no help from the code under test.
      const expected = Math.hypot(held[0] - entity.motion.position[0], held[1] - entity.motion.position[1], held[2] - entity.motion.position[2]) - extra <= reach;
      return { client: inReach(entity, held, zone.id), server: !(server.status === "REJECTED" && server.reason === "TOO_FAR"), expected };
    };
    for (const { npc, position, seat } of zone.npcs) {
      // A seated contact's entity is its seat's cushion, so talk's reach over the floor is shorter by the rise.
      const lift = seat ? SEATS[seat] : 0, flat = Math.sqrt(REACH.talk.metres ** 2 - lift ** 2);
      const entity = { id: `npc-${npc}`, kind: "NPC", npcId: npc, motion: motion([position[0], position[1] + lift, position[2]]) } as Entity;
      for (const [where, metres] of [["inside", flat - EDGE], ["outside", REACH.talk.metres + EDGE]] as const) {
        const verdict = reaches(entity.id, entity, along(position, metres), REACH.talk.metres);
        expect(verdict.client, `${zone.id}/${npc} ${where}`).toBe(verdict.server);
        expect(verdict.client, `${zone.id}/${npc} ${where} by the table`).toBe(verdict.expected);
        verdicts.add(`${where}:${verdict.client}`); checked++;
      }
    }
    for (const object of zone.interactables) {
      const entity = { id: `object-${object.id}`, kind: "OBJECT", objectId: object.id, motion: motion([...object.position]) } as Entity;
      const edge = REACH.work.metres + (object.extraReach ?? 0);
      for (const [where, metres] of [["inside", edge - EDGE], ["outside", edge + EDGE]] as const) {
        const verdict = reaches(entity.id, entity, along(object.position, metres), REACH.work.metres, object.extraReach ?? 0);
        expect(verdict.client, `${zone.id}/${object.id} ${where}`).toBe(verdict.server);
        expect(verdict.client, `${zone.id}/${object.id} ${where} by the table`).toBe(verdict.expected);
        verdicts.add(`${where}:${verdict.client}`); checked++;
      }
    }
  }
  expect(checked).toBeGreaterThan(0);
  expect(verdicts.has("inside:true") && verdicts.has("outside:false")).toBe(true);
});

/** The shard's held position for the client, after the teleport settles it. */
const heldBy = (h: Harness, zoneId: string, id: string) =>
  [...h.shard<ZoneShard>({ kind: "ZONE", id: zoneId }).players.get(id)!.entity.motion.position] as Vec3;

test("a chest or container's prompt range equals the shard's accept range, for every one a player can open", async () => {
  h = await startGame();
  const client = await h.newPlayer("Ada");
  let checked = 0;
  for (const zone of Object.values(CONTENT.zones)) {
    client.dev("dev.goto", { address: { kind: "ZONE", id: zone.id }, arrival: { kind: "NEW" } });
    // Invulnerability is the zone's own: without it, a patrol (Old Hoist round the Reactor) can down the prober.
    client.dev("zone.god", { on: true });
    const shard = h.shard<ZoneShard>({ kind: "ZONE", id: zone.id });
    const holders = shard as unknown as { containers: Map<string, { entity: Entity }>; treasures: { standing: Map<string, { entity: Entity }> } };
    const chests = [...holders.containers.values(), ...holders.treasures.standing.values()].map(({ entity }) => entity);
    for (const chest of chests) {
      const probe = (distance: number) => {
        standAt(h, client, inward(zone.id, chest.motion.position, distance));
        const held = heldBy(h, zone.id, client.id), answer = client.command("interact", { entityId: chest.id });
        h.advance(WORK_SECONDS * 1000 + 500);
        return { held, client: inReach(chest, held, zone.id), reason: answer.status === "REJECTED" ? answer.reason : null };
      };
      // A chest with nothing in it for this player says so before it says how far: only those that answer by range count.
      if (probe(0).reason === "CHEST_EMPTY" || probe(0).reason === "INVALID_TARGET") continue;
      for (const [where, metres] of [["inside", REACH.loot.metres - EDGE], ["outside", REACH.loot.metres + EDGE]] as const) {
        const at = probe(metres);
        expect(at.client, `${zone.id}/${chest.id} ${where} (${at.reason ?? "accepted"})`).toBe(at.reason !== "TOO_FAR");
        expect(at.client, `${zone.id}/${chest.id} ${where} by the table`).toBe(Math.hypot(...at.held.map((v, i) => v - chest.motion.position[i]!) as [number, number, number]) <= REACH.loot.metres);
      }
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(0);
});

test("a transporter pad's prompt (client reach) and the shard's allowance (client reach plus its slack) agree at each edge", async () => {
  h = await startGame();
  const client = await h.newPlayer("Ada");
  client.dev("zone.god", { on: true });
  const zone = CONTENT.zones.FARADAY_STATION!, pad = zone.pads.find(each => each.main)!;
  const entity = padEntity(`pad-${pad.id}`, zone.id)!;
  const probe = (metres: number) => {
    standAt(h, client, along(pad.position, metres));
    const held = heldBy(h, zone.id, client.id);
    client.command("navigation", {});
    const blocked = client.all("navigation").at(-1)!.blocked;
    return { prompt: worldUse(entity, { position: held, zoneId: zone.id, range: 0, markers: [], character: null }).near, onPad: blocked !== "NOT_ON_PAD" };
  };
  expect(probe(0)).toMatchObject({ prompt: true, onPad: true });
  const inside = probe(REACH.pad.metres - EDGE), between = probe(REACH.pad.metres + REACH.pad.slack / 2), beyond = probe(REACH.pad.metres + REACH.pad.slack + EDGE);
  expect(inside).toMatchObject({ prompt: true, onPad: true });
  // Between the two reaches the client holds back its prompt while the shard, leaving the slack for lag, still beams.
  expect(between).toMatchObject({ prompt: false, onPad: true });
  expect(beyond).toMatchObject({ prompt: false, onPad: false });
});
