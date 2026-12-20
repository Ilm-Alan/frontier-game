import { expect, test } from "bun:test";
import type { Sprite } from "../../src/engine/forward";
import { Animator, type AnimatorInput } from "../../src/client/anim/animator";
import { MODEL_SETS } from "../../src/client/anim";
import type { Entity, EventId } from "../../src/shared/protocol";
import { effectsBrowser, loadedEffects } from "../harness/effects";

for (const dt of [1 / 60, 0.1]) test(`burst rounds finish their flight after the target disappears (${dt}s frames)`, async () => {
  const restore = await effectsBrowser();
  try {
    let targetPresent = true;
    const sprites: Sprite[] = [];
    const fx = await loadedEffects({
      add: sprite => sprites.push(sprite),
      target: [5, 1, 0],
      actors: {
        anchor(id, _name, out) {
          if (id === "enemy" && !targetPresent) return false;
          out[0] = 10; out[1] = 1; out[2] = 0;
          return true;
        },
        yaw: () => 0, size: () => false, entity: () => undefined, form() {},
      },
    });
    fx.play("rakingSpray", [0, 1, 0], {
      to: { actorId: "enemy", anchor: "chest" }, family: "plasma", flight: 0.137,
      burst: { count: 8, gap: 0.075 }, seed: "kill",
    });
    const positions: number[] = [];
    for (let age = dt; age < 1.5; age += dt) {
      if (age > 0.15) targetPresent = false;
      sprites.length = 0;
      fx.update(dt);
      if (age > 0.15 && age < 0.3) positions.push(...sprites.map(sprite => sprite.center[0]));
    }
    // Shots keep crossing the room after losing their target, then leave no suspended rounds behind.
    expect(positions.some(x => x > 0 && x < 10)).toBe(true);
    expect(sprites).toEqual([]);
  } finally {
    restore();
  }
});

test("small hits and damage ticks do not flinch or freeze a machine, but a significant direct hit does", async () => {
  const restore = await effectsBrowser();
  try {
    const input: AnimatorInput = {
      velocity: [0, 0], turn: 0, grounded: true, rise: 0, stance: "none", ready: false, charge: null,
      aim: null, brace: 1, at: [0, 0, 0], heading: 0,
    };
    const enemy = {
      id: "enemy", kind: "ENEMY", enemyId: "MAINTENANCE_DRONE",
      shields: { value: 100, max: 100 }, motion: { position: [0, 0, 0], orientation: [0, 0, 0, 1] },
    } as Entity;
    for (const [amount, periodic, crit, reacts] of [
      [0, false, false, false], [4, false, true, false], [5, false, false, true], [50, true, true, false],
    ] as const) {
      const animator = new Animator(MODEL_SETS.MAINTENANCE_DRONE!), idle = new Animator(MODEL_SETS.MAINTENANCE_DRONE!);
      const fx = await loadedEffects({
        actors: {
          anchor(_id, _name, out) { out[0] = 0; out[1] = 1; out[2] = 0; return true; },
          yaw: () => 0, size: () => false, entity: id => id === "enemy" ? enemy : undefined, form() {},
        },
        feel: { hit: () => animator.hit() },
      });
      fx.impact({ eventId: 1 as EventId, sourceId: "player", targetId: "enemy", abilityId: "FIRE",
        amount, periodic, crit, shields: { value: 100 - amount, max: 100, regenPerSecond: 0, asOf: 0 }, defeated: false, interrupted: false });
      fx.update(0.025);
      animator.update(0.025, input); idle.update(0.025, input);
      expect(animator.pose.rot.some((value, i) => Math.abs(value - idle.pose.rot[i]!) > 1e-5)).toBe(reacts);
      expect(fx.hitStopped("enemy")).toBe(false);
      fx.clear();
    }
  } finally {
    restore();
  }
});
