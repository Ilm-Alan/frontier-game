import { expect, test } from "bun:test";
import { runSpeed, speedAfter } from "../../src/shared/abilities";
import { CONTENT_FILES } from "../../src/shared/content";
import { validateContent } from "../../src/shared/content/validate";
import { RUN_SPEED } from "../../src/shared/ground";

test("a slow's strength rides the status; a haste and a slow multiply in registry order", () => {
  const now = 0;
  expect(runSpeed({ statuses: [{ id: "SLOWED", endsAt: 5000, amount: 0.5 }] }, now)).toBeCloseTo(RUN_SPEED * 0.5);
  expect(speedAfter(8, { statuses: [{ id: "SLOWED", endsAt: 5000, amount: 0.25 }] }, now)).toBeCloseTo(6);
  expect(runSpeed({ statuses: [{ id: "STUNNED", endsAt: 5000 }] }, now)).toBe(0);
});

test("an enemy's attack may carry a hostile status and nothing else yet; a captain's status on an enemy attack is refused", () => {
  const files = structuredClone(CONTENT_FILES) as Record<string, unknown[]>;
  const enemies = files["enemies.ts"] as { attacks: { effects?: unknown[] }[] }[];
  enemies[0]!.attacks[0]!.effects = [{ kind: "STATUS", status: { id: "STUNNED", seconds: 2 } }];
  expect(validateContent(files)).toEqual([]);
  enemies[0]!.attacks[0]!.effects = [{ kind: "STATUS", status: { id: "REDLINE", speedBonus: 0.2, seconds: 4 } }];
  expect(validateContent(files).map(issue => issue.message)).toContain("an enemy's status lands on captains: a hostile one");
  enemies[0]!.attacks[0]!.effects = [{ kind: "TELEPORT", distance: 3 }];
  expect(validateContent(files).map(issue => issue.message)).toContain("an enemy's attack cannot carry a TELEPORT effect");
});
