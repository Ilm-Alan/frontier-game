// A status an enemy laid reads as itself on the captain's frame: its own name and (a slow) its own strength rather than
// the library ability's.
import { expect, test } from "bun:test";
import { statusText } from "../../src/client/hud/units";

test("an enemy's slow chip reads its own strength, not Cryo's", () => {
  expect(statusText({ id: "SLOWED", abilityId: "SPRAY", amount: 0.6 })).toBe("Slowed\nMovement slowed by 60%.");
  expect(statusText({ id: "SLOWED", abilityId: "CRYO_ROCKET" })).toBe("Slowed\nMovement slowed by 30%.");
});

test("an enemy's burn is named by its attack and says how it burns", () => {
  expect(statusText({ id: "DOT", abilityId: "FLOOD", startAt: 0, endsAt: 12_000, ticks: 4 })).toBe("Flood\nBurns every 3s for 12s");
  expect(statusText({ id: "DOT", abilityId: "INCENDIARY_ROUNDS", startAt: 0, endsAt: 9000, ticks: 3 })).toBe("Incendiary Rounds\nBurns every 3s for 9s");
});
