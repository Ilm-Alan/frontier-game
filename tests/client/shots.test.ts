import { expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { isFired, isTick } from "../../src/client/shots";

test("an auto's pulse is a shot; a damage-over-time tick is not", () => {
  // The server sends both as periodic.
  expect(isTick({ abilityId: "PULSE_ROUNDS", periodic: true })).toBe(false);
  expect(isTick({ abilityId: "INCENDIARY_ROUNDS", periodic: true })).toBe(true);
  expect(isTick({ abilityId: "FIRE" })).toBe(false);
});

test("only an ability's own hit fires its shooter's weapon; a blow a mod deals by itself fires nothing", () => {
  // Feedback's return blow names no ability.
  const directed = Object.values(CONTENT.abilities).find(ability => ability.kind === "INSTANT" && ability.target === "DIRECTED")!;
  expect(isFired({ abilityId: directed.id })).toBe(true);
  expect(isFired({ abilityId: "FEEDBACK" })).toBe(false);
});
