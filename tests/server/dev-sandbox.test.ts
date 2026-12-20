import { afterEach, expect, test } from "bun:test";
import { EARTH } from "../harness/system";
import type { Harness, ScriptedClient } from "../harness";
import { startGame } from "../harness/game";
import { shardOf } from "../harness/zone";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";

const games: Harness[] = [];
afterEach(async () => { for (const h of games.splice(0)) await h.stop(); });
async function game(dev = true) {
  const h = await startGame({ dev });
  games.push(h);
  return h;
}
function board(h: Harness, client: ScriptedClient) {
  const id = grantShip(h.db, client.id);
  h.gateway.transfer(client.id, EARTH, { kind: "LOGIN" });
  return h.shard<SystemShard>(EARTH).ships.get(id)!;
}

test("disabled development is undiscoverable and rejected by both gateway and real shards", async () => {
  const h = await game(false), client = await h.newPlayer("Ada");
  expect(h.gateway.devOps()).toEqual([]);
  for (const host of h.gateway.hosts.values()) expect(h.shard(host.address).devOps!()).toEqual([]);
  for (const op of ["dev.ops", "dev.goto", "zone.teleport", "zone.god", "system.tuning"])
    expect(client.command("dev", { id: 1, op, args: {} }).reason).toBe("NOT_ALLOWED");

  const zone = shardOf(h), player = zone.players.get(client.id)!, before = structuredClone(player.entity.motion.position);
  zone.command(client.id, "dev", { id: 100, op: "zone.teleport", args: { position: [10, 0, 10] } }, 100, { sentAt: h.now(), latency: 0 });
  expect(client.take("dev_result")).toEqual({ id: 100, ok: false, error: "no dev op zone.teleport in ZONE:FARADAY_STATION" });
  expect(player.entity.motion.position).toEqual(before);

  const ship = board(h, client), stats = { ...ship.stats };
  h.shard(EARTH).command(client.id, "dev", { id: 101, op: "system.tuning", args: { patch: { maxSpeed: 20 } } }, 101, { sentAt: h.now(), latency: 0 });
  expect(client.take("dev_result")).toEqual({ id: 101, ok: false, error: "no dev op system.tuning in SYSTEM:SOL:EARTH" });
  expect(ship.stats).toEqual(stats);
});
