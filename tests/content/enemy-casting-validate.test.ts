// What content may say about an enemy's casts, summons and phases: each rule refuses the authoring it exists to stop.
import { expect, test } from "bun:test";
import { CONTENT_FILES } from "../../src/shared/content";
import { validateContent } from "../../src/shared/content/validate";

type Attack = Record<string, unknown>;
type EnemyFile = { id: string; attacks: Attack[]; phases?: { below: number; attacks: Attack[]; transition?: Attack }[] };

/** The content files with `change` applied to a copy of the dev enemy `id`; what validation says of them. */
function issuesWith(id: string, change: (enemy: EnemyFile) => void) {
  const files = structuredClone(CONTENT_FILES) as Record<string, unknown[]>;
  change((files["dev/enemies.ts"] as EnemyFile[]).find(enemy => enemy.id === id)!);
  return validateContent(files).map(issue => issue.message);
}

test("a groundless cast does something and lays no ground", () => {
  expect(issuesWith("DEV_ENRAGER_TESTER", enemy => { delete enemy.attacks[0]!.self; }))
    .toContain("a groundless cast does something: it carries self, summon or effects");
  expect(issuesWith("DEV_ENRAGER_TESTER", enemy => { enemy.attacks[0]!.dash = 3; }))
    .toContain("a groundless cast lays no ground: it neither dashes nor is placed");
});

test("an enemy turns on itself only what its support may carry", () => {
  expect(issuesWith("DEV_ENRAGER_TESTER", enemy => { enemy.attacks[0]!.self = [{ kind: "DAMAGE", coefficient: 1 }]; }))
    .toContain("an enemy cannot turn a DAMAGE effect on itself: only what its support may carry");
  expect(issuesWith("DEV_ENRAGER_TESTER", enemy => { enemy.attacks[0]!.self = [{ kind: "STATUS", status: { id: "STUNNED", seconds: 2 } }]; }).join("\n"))
    .toContain("an enemy's support lays a friendly status or an aura");
});

test("a summon names a known enemy that does not summon in turn", () => {
  expect(issuesWith("DEV_SUMMONER_TESTER", enemy => { (enemy.attacks[0]!.summon as Attack).enemy = "NO_SUCH_ENEMY"; }))
    .toContain("summons unknown enemy NO_SUCH_ENEMY");
  expect(issuesWith("DEV_SUMMONER_TESTER", enemy => { (enemy.attacks[0]!.summon as Attack).enemy = "DEV_SUMMONER_TESTER"; }))
    .toContain("an add does not summon in turn");
});

test("an enemy's lockout is its own: a captain's interrupt takes the lockout the rules give it", () => {
  const files = structuredClone(CONTENT_FILES) as Record<string, unknown[]>;
  const ability = (files["abilities.ts"] as { id: string; effects: Attack[] }[]).find(entry => entry.effects.some(effect => effect.kind === "INTERRUPT"))!;
  ability.effects.find(effect => effect.kind === "INTERRUPT")!.lockoutSeconds = 4;
  expect(validateContent(files).map(issue => issue.message)).toContain("a lockout is an enemy's: a captain's interrupt locks by COMBAT.interruptLockoutMs");
});

test("phases fall from a higher threshold to a lower one, and a verb in two lists is one attack", () => {
  expect(issuesWith("DEV_PHASED_BOSS", enemy => { enemy.phases![1]!.below = 0.8; }))
    .toContain("phases run from a higher threshold to a lower one");
  expect(issuesWith("DEV_PHASED_BOSS", enemy => { (enemy.phases![1]!.attacks[0]!.shape as Attack).radius = 9; }).join("\n"))
    .toContain("QUAKE is one attack: a verb in two lists has one definition");
});

test("a weakening never takes Haste, which has no floor", () => {
  const weaken = (stat: string) => issuesWith("DEV_CASTER_TESTER", enemy => {
    const effect = (enemy.attacks[0]!.effects as Attack[]).find(entry => (entry.status as Attack | undefined)?.id === "WEAKENED")!;
    (effect.status as Attack).stat = stat;
  });
  expect(weaken("power")).toEqual([]);
  expect(weaken("haste").length).toBeGreaterThan(0);
});
