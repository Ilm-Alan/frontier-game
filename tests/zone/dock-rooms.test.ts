import { afterEach, beforeAll, expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { ASPECTS, ROOM_SIZES } from "../../src/shared/room-sizes";
import { sweptCamera } from "../../src/shared/boom-eye";
import { restingBoom } from "../../src/shared/camera";
import { CAMERA } from "../../src/shared/rules";
import { zoneGeometry } from "../../src/shared/world";
import { HEIGHT, RADIUS } from "../../src/shared/ground";
import { createNavigation } from "../../src/shared/navigation";
import { SOL, fromLocal } from "../../src/shared/space";
import { distance } from "../../src/shared/flight";
import { REACH } from "../../src/shared/reach";
import { regionOf } from "../../src/shared/deep-space";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import type { SystemShard } from "../../src/server/system/shard";
import { provideGrounds } from "../harness/ground";
import { runRoute } from "../harness/walk-route";

let harness: Harness | undefined;
afterEach(() => harness?.stop());
// Open ground's posts stand on its terrain.
beforeAll(provideGrounds);

/** Standing places within talk reach of `post`: rings round it, every 15°, from a body's width out to just inside the reach. */
function talkSpots(post: readonly [number, number, number]): [number, number, number][] {
  const spots: [number, number, number][] = [];
  for (let r = 2 * RADIUS; r < REACH.talk.metres; r += 0.25)
    for (let a = 0; a < 360; a += 15) spots.push([post[0] + r * Math.sin(a * Math.PI / 180), post[1], post[2] + r * Math.cos(a * Math.PI / 180)]);
  return spots;
}

/** Cells a walk through a station's rooms may open, its contacts up stairs and across decks from the pad. */
const ACROSS_A_ZONE = 4_000_000;
/**
 * Contacts a captain reaches where no path is planned: Osamu sits on Sundown's raised piano dais (talkable from the
 * floor right in front of it).
 */
const ROUTES: Readonly<Record<string, readonly (readonly [number, number])[]>> = {
  SUNDOWN_PIANIST: [[14.5, 0], [1.2, 0], [1.2, -4.6]],
};

for (const npc of Object.values(CONTENT.npcs)) {
  // Talking needs range only, never facing: a contact at work may face its bench, so any reachable place in talk reach will do.
  test(`${npc.id}: contact post stands where it can be walked to and talked to from the main pad`, () => {
    const npcId = npc.id, zone = CONTENT.zones[npc.zone]!;
    const post = zone.npcs.find(placement => placement.npc === npcId)!;
    const pad = zone.pads.find(pad => pad.main)!;
    const geometry = zoneGeometry(zone.id), nav = createNavigation(() => geometry.world.index, geometry.world.terrain);
    // A seated contact sits on furniture nobody walks through: only someone standing needs clear floor under them.
    if (!post.seat) expect(nav.walkable([...post.position], RADIUS, HEIGHT), "contact post").toBe(true);
    const route = ROUTES[npcId];
    if (route) {
      const stands = runRoute(zone.id, pad.position, route).position;
      expect(geometry.world.collides(stands), "the route ends on clear floor").toBe(false);
      expect(distance(stands, post.position), "the route ends in talk reach").toBeLessThan(REACH.talk.metres);
    } else if (geometry.world.terrain) {
      // On open ground the floor is the terrain itself, so a clear spot in talk reach is a reachable one: a path searched
      // across the whole zone took tens of seconds a contact.
      expect(talkSpots(post.position).some(at => nav.walkable(at, RADIUS, HEIGHT)), "a clear place in talk reach").toBe(true);
    } else {
      const spot = talkSpots(post.position).find(at => nav.walkable(at, RADIUS, HEIGHT) && nav.findPath([...pad.position], at, 0, ACROSS_A_ZONE).arrives);
      expect(spot, "a place in talk reach reached from the main pad").toBeDefined();
    }
    for (const other of zone.npcs) if (other.npc !== npcId)
      expect(distance(post.position, other.position), `clear of ${other.npc}`).toBeGreaterThanOrEqual(2);
  });
}

for (const zoneId of ["GANTRY_WORKS", "LUNAR_HIGHPORT"]) {
  const DOCK_PAD = [...CONTENT.zones[zoneId]!.pads.find(pad => pad.main)!.position] as [number, number, number];
  test(`${zoneId}: dock office clears the body, camera and walk to its contacts`, () => {
    const geometry = zoneGeometry(zoneId), layout = geometry.layouts[0]!;
    const nav = createNavigation(() => geometry.world.index);
    expect(Math.min(layout.floor.maxX - layout.floor.minX, layout.floor.maxZ - layout.floor.minZ)).toBeGreaterThanOrEqual(ROOM_SIZES.target.width);
    expect(Math.max(layout.floor.maxX - layout.floor.minX, layout.floor.maxZ - layout.floor.minZ)).toBeGreaterThanOrEqual(ROOM_SIZES.target.length);
    expect(layout.ceiling).toBeGreaterThanOrEqual(ROOM_SIZES.minimum.ceiling);
    expect(nav.walkable(DOCK_PAD, RADIUS, HEIGHT)).toBe(true);
    for (const spot of CONTENT.zones[zoneId]!.npcs) {
      // A contact facing a wall or window (Hester at Highport's window, Leon at the receiver rack) is approached from
      // the room side toward the pad, not through the wall in front of their face.
      const facing: [number, number, number] = [
        spot.position[0] + 2 * Math.sin(spot.yaw), spot.position[1], spot.position[2] + 2 * Math.cos(spot.yaw),
      ];
      const dx = DOCK_PAD[0] - spot.position[0], dz = DOCK_PAD[2] - spot.position[2], d = Math.hypot(dx, dz) || 1;
      const towardPad: [number, number, number] = [spot.position[0] + 2 * (dx / d), spot.position[1], spot.position[2] + 2 * (dz / d)];
      const approach = nav.walkable(facing, RADIUS, HEIGHT) ? facing : towardPad;
      expect(nav.walkable([...spot.position], RADIUS, HEIGHT)).toBe(true);
      expect(nav.findPath(DOCK_PAD, approach, 0, ACROSS_A_ZONE).arrives).toBe(true);
      for (const aspect of Object.values(ASPECTS)) {
        const boom = restingBoom(CAMERA.pitchDegrees, CAMERA.boom, aspect);
        const look = Math.atan2(spot.position[0] - approach[0], spot.position[2] - approach[2]);
        expect(sweptCamera(approach, look, CAMERA.pitchDegrees, CAMERA.boom, aspect, geometry.camera).reach).toBeCloseTo(boom.reach, 4);
        expect(sweptCamera(DOCK_PAD, 0, CAMERA.pitchDegrees, CAMERA.boom, aspect, geometry.camera).reach).toBeCloseTo(boom.reach, 4);
        expect(sweptCamera(DOCK_PAD, Math.PI, CAMERA.pitchDegrees, CAMERA.boom, aspect, geometry.camera).reach).toBeCloseTo(boom.reach, 4);
      }
    }
  });

  test(`${zoneId}: dock, beam down to the office, then beam back to the same station`, async () => {
    harness = await startGame();
    const client = await harness.newPlayer("DockVisitor");
    const { shipId } = client.dev("zone.ship") as { shipId: string };
    client.dev("dev.goto", { address: { kind: "SYSTEM", id: "SOL", region: "EARTH" }, arrival: { kind: "RECALL", shipId, zoneId: "FARADAY_STATION" } });
    harness.advance(100);
    const station = SOL.stations.find(station => station.zone === zoneId)!;
    client.dev("system.teleport", { position: fromLocal(station, [0, station.dock / 2, 0]), speed: 0 });
    harness.advance(1000);
    expect(client.command("beam_down", { padId: CONTENT.zones[zoneId]!.pads.find(pad => pad.main)!.id }).status).toBe("APPLIED");
    harness.advance(100);
    expect(client.session!.shard).toEqual({ kind: "ZONE", id: zoneId });
    expect(client.session!.player.motion.position).toEqual(DOCK_PAD);
    expect(client.command("beam_up", { shipId: null }).status).toBe("APPLIED");
    harness.advance(100);
    expect(client.session!.scene).toBe("HELM");
    const ship = harness.shard<SystemShard>({ kind: "SYSTEM", id: "SOL", region: regionOf(SOL, station.position).id }).ships.get(shipId)!;
    expect(distance(ship.state.position, station.position)).toBeLessThan(station.dock);
  });
}
