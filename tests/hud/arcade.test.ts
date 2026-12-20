import { describe, expect, test } from "bun:test";
import { resetText, spinPlan } from "../../src/client/hud/arcade";
import { ARCADE, arcadeLanding, arcadeWedgeAt, arcadeWheel } from "../../src/shared/arcade";
import { ARCADE_GAMES } from "../../content/arcade";
import { random } from "../../src/shared/random";

describe("arcade countdown", () => {
  const hour = 3_600_000;
  test("says nothing while every try of the day is still in hand", () => {
    expect(resetText(ARCADE.triesPerDay, hour)).toBe("");
  });
  test("counts down to the new tries once one is spent, and when all are", () => {
    expect(resetText(ARCADE.triesPerDay - 1, hour)).toBe("New tries in 1h 0m");
    expect(resetText(0, 40 * 60_000)).toBe("New tries in 40m");
  });
});

describe("the arcade wheel", () => {
  // A game of chance is a wheel; a game of skill has none.
  for (const game of Object.values(ARCADE_GAMES).filter(game => !game.skill)) {
    const wheel = arcadeWheel(game), total = game.prizes.reduce((sum, prize) => sum + prize.weight, 0);
    test(`${game.name}: every prize's wedges span exactly its chance, round the whole wheel`, () => {
      game.prizes.forEach((prize, index) => {
        const span = wheel.filter(wedge => wedge.prize === index).reduce((sum, wedge) => sum + wedge.span, 0);
        expect(span).toBeCloseTo(prize.weight / total, 9);
      });
      let at = 0;
      for (const wedge of wheel) {
        expect(wedge.start).toBeCloseTo(at, 9);
        at += wedge.span;
      }
      expect(at).toBeCloseTo(1, 9);
    });
    test(`${game.name}: a spin lands on a rock of the prize the server rolled, well inside it, from wherever the wheel stands`, () => {
      const r = random("arcade-wheel-test");
      for (let prize = 0; prize < game.prizes.length; prize++) for (let i = 0; i < 40; i++) {
        const landing = arcadeLanding(wheel, prize, r), from = r() * 7;
        const { turns, seconds } = spinPlan(from, 1.4, landing, 2.2);
        const stop = from + turns, wedge = arcadeWedgeAt(wheel, stop);
        expect(wedge.prize).toBe(prize);
        // Never on a neighbour's edge: a quarter of the rock's width clear of either side.
        const inside = ((stop - wedge.start) % 1 + 1) % 1;
        expect(inside).toBeGreaterThanOrEqual(wedge.span * 0.25 - 1e-9);
        expect(inside).toBeLessThanOrEqual(wedge.span * 0.75 + 1e-9);
        expect(turns).toBeGreaterThanOrEqual(2.2);
        expect(turns).toBeLessThan(3.2);
        // The slowing starts at the spin's own speed (ease-out cubic: slope 3 over its length).
        expect(3 * turns / seconds).toBeCloseTo(1.4, 9);
      }
    });
  }
});
