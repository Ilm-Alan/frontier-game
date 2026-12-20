import { afterEach, expect, test } from "bun:test";
import type { Harness, ScriptedClient } from "../harness";
import { startGame } from "../harness/game";
import { RUN_SPEED } from "../../src/shared/ground";
import { zoneGeometry } from "../../src/shared/world";

const games: Harness[] = [];
afterEach(async () => { for (const h of games.splice(0)) await h.stop(); });

/** Stands on open ground by the farm, then runs east for a second at `pace` times run speed, reporting each 100 ms as the client does. */
function run(h: Harness, ada: ScriptedClient, pace: number) {
  const { world } = zoneGeometry("TYCHO");
  const start: [number, number, number] = [380, 0, 230];
  start[1] = world.groundHeight(start);
  ada.dev("zone.teleport", { position: start, yaw: Math.PI / 2 });
  h.advance(200);
  const from = ada.movement!.motion;
  let motion = from, corrected = false;
  for (let sample = 0; sample < 10; sample++) {
    for (let frame = 0; frame < 6; frame++) motion = world.stepMovement(motion, { x: RUN_SPEED * pace, z: 0, jump: false, yaw: Math.PI / 2 }, 1 / 60);
    h.advance(100);
    ada.sendMotion(motion);
    const ack = ada.take("motion_ack");
    if (ack.corrected) { corrected = true; motion = ack.motion!; }
  }
  return { corrected, metres: Math.hypot(motion.position[0] - from.position[0], motion.position[2] - from.position[2]) };
}

test("zone.speed lets a captain run 5x as far in the same time, and only in dev", async () => {
  const h = await startGame({ dev: true, start: "TYCHO" });
  games.push(h);
  const ada = await h.newPlayer("Ada");
  const plain = run(h, ada, 1);
  expect(plain.corrected).toBe(false);
  expect(plain.metres).toBeGreaterThan(RUN_SPEED * 0.8);
  expect(run(h, ada, 5).corrected).toBe(true);
  expect(ada.dev("zone.speed", { multiplier: 5 })).toEqual({ speed: 5 });
  expect(ada.take("combat", d => d.devSpeed === 5).devSpeed).toBe(5);
  const fast = run(h, ada, 5);
  expect(fast.corrected).toBe(false);
  expect(fast.metres / plain.metres).toBeCloseTo(5, 0);
  expect(() => ada.dev("zone.speed", { multiplier: 50 })).toThrow("multiplier");

  const off = await startGame({ dev: false, start: "TYCHO" });
  games.push(off);
  const bo = await off.newPlayer("Bo");
  expect(bo.command("dev", { id: 1, op: "zone.speed", args: { multiplier: 5 } }).reason).toBe("NOT_ALLOWED");
});
