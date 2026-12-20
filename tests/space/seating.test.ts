// Sitting on a cabin's placed seats: where a piece's cushions are, what the interact key offers, and the shard's own
// judgement of a sit (reach, one sitter to a cushion, a guest too, standing when the seat is carried off).
import { afterEach, expect, test } from "bun:test";
import { aboard, EARTH, startSystem } from "../harness/system";
import type { Harness, ScriptedClient } from "../harness";
import { beamAboard } from "../harness/boarding";
import type { SystemShard } from "../../src/server/system/shard";
import { nearestCabinTarget } from "../../src/client/cabin-target";
import { cabinWalkable } from "../../src/shared/cabin-walk";
import { placementWorld, snapPlacement, starterInterior, type ShipInterior } from "../../src/shared/interior";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import { REACH } from "../../src/shared/reach";
import { seatInReach, seatKey, seatOfKey, seatSpots, type SeatSpot } from "../../src/shared/seating";
import { cabinOf } from "../../src/shared/space";

let h: Harness;
afterEach(() => h?.stop());

/** The starter cabin's one placed room, and clear deck in it for a sofa turned any way. */
const ROOM = "BRIDGE", AT = [-1.5, 7] as const;
/** `interior` with `item` set down there as piece `id`. */
function furnished(interior: ShipInterior, id: string, item: string, turn = 0): ShipInterior {
  return { ...interior, placements: [...interior.placements, snapPlacement(interior, { id, item, room: ROOM, at: AT, turn })] };
}
const spotsOf = (interior: ShipInterior, id: string) => seatSpots(interior, interior.placements.find(p => p.id === id)!);

test("a seat has the builder's cushions, on the piece, a sitter facing the way it faces", () => {
  for (const turn of [0, 90, 180, 270] as const) {
    const interior = furnished(starterInterior(), "p-sofa", "DECOR_SOFA_PATHFINDER", turn);
    const stands = placementWorld(interior, interior.placements.at(-1)!)!, spots = spotsOf(interior, "p-sofa");
    expect(spots).toHaveLength(3);
    for (const spot of spots) {
      // In the sofa's own frame: across its width between the arms, forward of its middle, on its cushion's top.
      const dx = spot.at[0] - stands.position[0], dz = spot.at[2] - stands.position[2], c = Math.cos(stands.yaw), s = Math.sin(stands.yaw);
      const across = c * dx - s * dz, forward = s * dx + c * dz;
      expect(Math.abs(across)).toBeLessThan(2.5 / 2 - 0.17);
      expect(forward).toBeCloseTo(0.11, 9);
      expect(spot.at[1] - stands.position[1]).toBeCloseTo(0.43, 9);
      expect(spot.yaw).toBe(stands.yaw);
      expect(seatOfKey(interior, seatKey(spot))).toEqual(spot);
    }
    // No two sitters share a cushion's width.
    expect(Math.hypot(spots[0]!.at[0] - spots[1]!.at[0], spots[0]!.at[2] - spots[1]!.at[2])).toBeGreaterThan(0.6);
  }
  const stool = furnished(starterInterior(), "p-stool", "DECOR_STOOL_VOYAGER");
  expect(spotsOf(stool, "p-stool")).toMatchObject([{ on: "STOOL", cushion: 0 }]);
  expect(spotsOf(stool, "p-stool")[0]!.at[1] - cabinOf(stool).floor).toBeCloseTo(0.7, 9);
  // A table is no seat, and a cushion no piece has is no seat either.
  expect(starterInterior().placements.flatMap(p => seatSpots(starterInterior(), p))).toEqual([]);
  expect(seatOfKey(stool, "p-stool:1")).toBeNull();
  expect(seatOfKey(stool, "p-stool:")).toBeNull();
});

test("the interact key offers the nearest free cushion in reach, never one sat on", () => {
  const interior = furnished(starterInterior(), "p-sofa", "DECOR_SOFA_PATHFINDER"), [left, middle] = spotsOf(interior, "p-sofa");
  const before = (spot: SeatSpot, metres: number): Vec3 => [spot.at[0] + Math.sin(spot.yaw) * metres, cabinOf(interior).floor, spot.at[2] + Math.cos(spot.yaw) * metres];
  const sitter = (spot: SeatSpot) => ({ kind: "PLAYER" as const, motion: { position: before(spot, 1) } as never, emote: { kind: "sit" as const, startAt: 0, seat: seatKey(spot) } });
  const at = before(left!, 1);
  expect(nearestCabinTarget(interior, at, false, [])).toEqual({ kind: "SEAT", spot: left! });
  expect(nearestCabinTarget(interior, at, false, [sitter(left!)])).toEqual({ kind: "SEAT", spot: middle! });
  // Already sitting, a captain is offered no other cushion.
  expect(nearestCabinTarget(interior, at, false, [sitter(left!)], true)).toBeNull();
  expect(seatInReach(interior, at, new Set(spotsOf(interior, "p-sofa").map(seatKey)))).toBeNull();
  // The prompt's reach is the shard's less its slack.
  expect(seatInReach(interior, before(left!, REACH.seat.metres - REACH.seat.slack - 0.01), new Set(), "p-sofa")).not.toBeNull();
  expect(nearestCabinTarget(interior, before(middle!, REACH.seat.metres), false, [])?.kind).not.toBe("SEAT");
});

/** Stands `client` on clear deck within the prompt's reach of `spot`, in front of it. */
function standBy(client: ScriptedClient, interior: ShipInterior, spot: SeatSpot) {
  const cabin = cabinOf(interior);
  for (let metres = 0.6; metres < REACH.seat.metres - REACH.seat.slack; metres += 0.1) {
    const x = spot.at[0] + Math.sin(spot.yaw) * metres, z = spot.at[2] + Math.cos(spot.yaw) * metres;
    if (cabinWalkable(cabin, x, z)) return client.dev("system.stand", { at: [x, z], yaw: 0 });
  }
  throw new Error("no clear deck before the seat");
}

test("a captain sits on a cushion in reach, a guest on the next, and both stand when the seat is carried off", async () => {
  h = await startSystem();
  const ada = await aboard(h, "Ada"), bo = await aboard(h, "Bo"), shard = h.shard<SystemShard>(EARTH), ship = shard.ships.get(ada.shipId)!;
  ada.client.dev("system.unlocks.all", {});
  const sofa = snapPlacement(ship.interior, { id: "p-sofa", item: "DECOR_SOFA_PATHFINDER", room: ROOM, at: AT, turn: 0 });
  expect(ada.client.command("interior_place", { placement: sofa })).toMatchObject({ status: "APPLIED" });
  for (const [from, to] of [[ada, bo], [bo, ada]] as const) h.db.query("INSERT INTO friends (character_id, friend_id) VALUES (?, ?)").run(from.client.id, to.client.id);
  expect(beamAboard(h, bo.client, ada.client).status).toBe("APPLIED");
  h.advance(1000);
  const [left, middle] = seatSpots(ship.interior, sofa), sit = (client: ScriptedClient, spot: SeatSpot) => client.command("emote", { kind: "sit", targetId: null, seat: seatKey(spot) });
  const emoteOf = (client: ScriptedClient) => shard.players.get(client.id)!.entity.emote;

  // Out of reach, and a seat that is not there, are refused in the shared words' reasons.
  ada.client.dev("system.stand", { at: [cabinOf(ship.interior).pad[0], cabinOf(ship.interior).pad[2]], yaw: 0 });
  const far = shard.players.get(ada.client.id)!.entity.motion.position;
  if (Math.hypot(far[0] - left!.at[0], far[2] - left!.at[2]) > REACH.seat.metres) expect(sit(ada.client, left!)).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
  h.advance(1000);
  expect(ada.client.command("emote", { kind: "sit", targetId: null, seat: "p-sofa:9" })).toMatchObject({ status: "REJECTED", reason: "INVALID_TARGET" });
  expect(ada.client.command("emote", { kind: "wave", targetId: null, seat: "p-sofa:0" }).status).toBe("REJECTED");

  standBy(ada.client, ship.interior, left!);
  h.advance(1000);
  expect(sit(ada.client, left!).status).toBe("APPLIED");
  // She stays where she stood for the shard; her emote carries the cushion she is drawn on.
  expect(emoteOf(ada.client)).toEqual({ kind: "sit", startAt: h.now(), on: "CHAIR", at: left!.at, yaw: left!.yaw, seat: seatKey(left!) });
  expect(bo.client.view.get(ada.client.id)?.emote).toMatchObject({ kind: "sit", on: "CHAIR", seat: seatKey(left!), yaw: left!.yaw });

  standBy(bo.client, ship.interior, left!);
  h.advance(1000);
  expect(sit(bo.client, left!)).toMatchObject({ status: "REJECTED", reason: "SEAT_TAKEN" });
  h.advance(1000);
  expect(sit(bo.client, middle!).status).toBe("APPLIED");
  expect(emoteOf(bo.client)?.seat).toBe(seatKey(middle!));

  // The sofa put away from under them: neither is left sitting on air.
  expect(ada.client.command("interior_remove", { id: sofa.id })).toMatchObject({ status: "APPLIED" });
  expect(emoteOf(ada.client) ?? null).toBeNull();
  expect(emoteOf(bo.client) ?? null).toBeNull();
});
