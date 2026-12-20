// Who a person turns to face: a contact faces a player only
// while that player talks to it, and eases back to its own facing once the conversation closes; a player walking past
// turns nobody.
import { expect, test } from "bun:test";
import { contactFacing } from "../../src/client/view/actors";

const STEP = 1 / 60;
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

test("talking to a contact turns it to face the player at its turning pace, and it eases back once the talk ends", () => {
  const placement = 0, toward = 2.5, rate = 3;
  let facing = placement, previous = facing;
  for (let i = 0; i < 60; i++) {
    facing = contactFacing(facing, placement, toward, STEP);
    // A steady shuffle round, never a snap.
    expect(Math.abs(wrap(facing - previous))).toBeLessThanOrEqual(rate * STEP + 1e-9);
    previous = facing;
  }
  expect(Math.abs(wrap(facing - toward))).toBeLessThan(1e-9);
  // The conversation closes: back to its own facing, as gently.
  for (let i = 0; i < 60; i++) {
    facing = contactFacing(facing, placement, null, STEP);
    expect(Math.abs(wrap(facing - previous))).toBeLessThanOrEqual(rate * STEP + 1e-9);
    previous = facing;
  }
  expect(Math.abs(wrap(facing - placement))).toBeLessThan(1e-9);
});

test("a contact turns the short way round to face a player behind it", () => {
  const facing = contactFacing(3, 3, -3, STEP);
  expect(facing).toBeGreaterThan(3);
});
