import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTENT, CONTENT_FILES, type Item, type Quest, type WeaponItem } from "../../src/shared/content";
import { loadContent, validateContent } from "../../src/shared/content/validate";
import { CONTENT_LAYOUT } from "../../src/shared/content/layout";
import { available } from "../../src/shared/quests";
import { CONTENT_FILES_MODULE, discover, syncDiscovered } from "../../tools/lib/discovered";
import { CONTENT_DEPENDENCIES as live, SPACE_REFERENCES, validateContentIntegration } from "../../tools/lib/content-integration";
import type { PaintedKind } from "../../src/shared/art";
import type { Showpiece } from "../../build/client/paintings";
import { failures as economyFailures, warnings as economyWarnings, ledger, overLevel } from "../../tools/sim/economy";
import { failures as progressionFailures } from "../../tools/sim/progression";
import { walkRoute } from "../../tools/sim/route";
import { rateWarnings, survivalRows } from "../../tools/sim/value";

const ROOT = join(import.meta.dir, "../..");
const mainRoute = () => CONTENT.questList.filter(({ optional }) => !optional);

/** A quest of an existing shape (a kill objective like a real quest's, given and handed in by the same contact) and a quest item and weapon of existing kinds, none of which the game authors. */
function fixtures() {
  const shape = mainRoute().find(({ giver, turnIn, objectives }) => giver === turnIn && objectives.length === 1 && objectives[0]!.kind === "DEFEAT" && objectives[0]!.place.kind === "GROUND")!;
  const last = mainRoute().at(-1)!;
  const quest: Quest = { id: "FIXTURE_ROUTE_QUEST", name: "Fixture route quest", level: last.level, giver: last.turnIn, turnIn: last.turnIn,
    prerequisites: [last.id], objectives: [{ ...shape.objectives[0]!, id: "FIXTURE_DEFEAT" }],
    rewards: { xp: 10, credits: 10 }, text: { offer: "A fixture offer.", complete: "A fixture turn-in." } };
  const questItem = { ...Object.values(CONTENT.items).find(item => item.kind === "QUEST")!, id: "FIXTURE_QUEST_ITEM", name: "Fixture quest item" };
  const weapon: WeaponItem = { ...Object.values(CONTENT.items).find((item): item is WeaponItem => item.kind === "WEAPON")!, id: "FIXTURE_WEAPON", name: "Fixture weapon" };
  return { quest, questItem, weapon };
}

describe("adding content edits no list", () => {
  test("a quest listed before its prerequisite and new items load with no other edit, in prerequisite order", () => {
    const { quest, questItem, weapon } = fixtures();
    const files = { ...CONTENT_FILES, "quests.ts": [quest, ...CONTENT_FILES["quests.ts"] as readonly Quest[]],
      "items/quest.ts": [...CONTENT_FILES["items/quest.ts"] as readonly Item[], questItem],
      "items/weapons.ts": [...CONTENT_FILES["items/weapons.ts"] as readonly Item[], weapon] };
    expect(validateContent(files)).toEqual([]);
    const loaded = loadContent(files);
    const order = loaded.questList.map(({ id }) => id);
    expect(order.indexOf(quest.id)).toBe(order.indexOf(quest.prerequisites[0]!) + 1);
    expect(order.filter(id => id !== quest.id)).toEqual(CONTENT.questList.map(({ id }) => id));
    expect(Object.keys(loaded.items)).toEqual(expect.arrayContaining([questItem.id, weapon.id]));
  });

  test("a new weapon item of an existing type passes integration with content and art changes only: its painting, and in its record its extent", () => {
    const { weapon } = fixtures();
    const loaded = loadContent({ ...CONTENT_FILES, "items/weapons.ts": [...CONTENT_FILES["items/weapons.ts"] as readonly Item[], weapon] }, SPACE_REFERENCES);
    // Not painted yet: refused until its painting lands.
    expect(() => validateContentIntegration(loaded))
      .toThrow(`content item ${weapon.id}: missing painting assets/paintings/item-fixture-weapon.png with its request record assets/paintings/item-fixture-weapon.png.json`);
    // Painted, its record must say where the weapon stands in the painting; no model file, extent or code is edited.
    const painted = (showpiece: Showpiece | undefined) => ({ ...live, paintings: {
      painted: (kind: PaintedKind, id: string) => id === weapon.id || live.paintings.painted(kind, id), showpiece: (id: string) => id === weapon.id ? showpiece : live.paintings.showpiece(id) } });
    expect(() => validateContentIntegration(loaded, painted(undefined)))
      .toThrow(`content item ${weapon.id}: missing showpiece extent ("showpiece": { "extent": [top, bottom] } in assets/paintings/item-fixture-weapon.png.json)`);
    expect(() => validateContentIntegration(loaded, painted({ extent: [90, 900] }))).not.toThrow();
  });

  test("a prerequisite cycle, an unknown prerequisite and one handed in at another place are refused; the main route cannot lean on an optional quest", () => {
    const quests = CONTENT.questList;
    const edit = (id: string, change: Partial<Quest>) => validateContent({ ...CONTENT_FILES,
      "quests.ts": quests.map(quest => quest.id === id ? { ...quest, ...change } : quest) });
    const first = mainRoute()[0]!, lastMain = mainRoute().at(-1)!, optional = quests.find(quest => quest.optional)!;
    // The quest the last one's chain begins with: the main route is several chains, a hub's quests asking nothing first.
    let root = lastMain;
    while (root.prerequisites.length) root = CONTENT.quests[root.prerequisites[0]!]!;
    expect(root.id).not.toBe(lastMain.id);
    expect(edit(root.id, { prerequisites: [lastMain.id] }).map(({ message }) => message)).toContain("prerequisites form a cycle, or lead into one");
    expect(edit(first.id, { prerequisites: ["NO_SUCH_QUEST"] }).map(({ message }) => message)).toContain("unknown prerequisite NO_SUCH_QUEST");
    expect(edit(lastMain.id, { prerequisites: [...lastMain.prerequisites, optional.id] }).map(({ message }) => message))
      .toContain(`the main route cannot depend on the optional quest ${optional.id}`);
    // A followup comes from where its prerequisites were handed in: one handed in on another world is no followup.
    const elsewhere = mainRoute().find(({ turnIn }) => CONTENT.npcs[turnIn]!.zone !== CONTENT.npcs[lastMain.giver!]!.zone)!;
    expect(edit(lastMain.id, { prerequisites: [...lastMain.prerequisites, elsewhere.id] }).map(({ message }) => message))
      .toContain(`${elsewhere.id} is handed in to ${elsewhere.turnIn}, who stands in another place than this quest's giver ${lastMain.giver}`);
  });

  test("every content file under content/ is listed in the generated module, and a stale one is rewritten", () => {
    const found = discover(ROOT, "content", path => CONTENT_LAYOUT.some(({ match }) => match.test(path)));
    expect(Object.keys(CONTENT_FILES).sort()).toEqual(found);
    expect(syncDiscovered(ROOT)).toEqual([]);
    // A copy of the tree's content layout with one file more: the generator lists it, no list edited.
    const temp = mkdtempSync(join(tmpdir(), "content-files-"));
    try {
      mkdirSync(join(temp, "content/items"), { recursive: true });
      mkdirSync(join(temp, "src/shared/content"), { recursive: true });
      for (const path of found) {
        mkdirSync(join(temp, "content", path, ".."), { recursive: true });
        writeFileSync(join(temp, "content", path), "export default [];\n");
      }
      writeFileSync(join(temp, "content/items/tier-2.ts"), "export default [];\n");
      writeFileSync(join(temp, "content/palette.ts"), "export const NOT_CONTENT = 1;\n");
      expect(syncDiscovered(temp, [CONTENT_FILES_MODULE])).toEqual(["src/shared/content/files.ts"]);
      const text = readFileSync(join(temp, "src/shared/content/files.ts"), "utf8");
      expect(text).toContain('"items/tier-2.ts": f');
      expect(text).not.toContain("palette");
      expect(syncDiscovered(temp, [CONTENT_FILES_MODULE])).toEqual([]);
      // A file in a content folder that no pattern names is refused, not skipped.
      writeFileSync(join(temp, "content/items/Odd_Name.ts"), "export default [];\n");
      expect(() => syncDiscovered(temp, [CONTENT_FILES_MODULE])).toThrow("content/items/Odd_Name.ts");
    } finally { rmSync(temp, { recursive: true, force: true }); }
  });

  test("the simulations take a new quest and items with no edit: the story route walks it and no report throws", () => {
    const { quest, questItem, weapon } = fixtures();
    const items = CONTENT.items as Record<string, Item>, quests = CONTENT.quests as Record<string, Quest>, list = CONTENT.questList as Quest[];
    const before = walkRoute({ optional: false }).steps.length;
    items[questItem.id] = questItem;
    items[weapon.id] = weapon;
    quests[quest.id] = quest;
    list.push(quest);
    try {
      const walked = walkRoute({ optional: false }).steps.map(step => step.quest);
      expect(walked).toHaveLength(before + 1);
      // After its prerequisite, wherever the nearest-next walk takes it: a breadcrumb no quest needs (Sima's to Tycho)
      // may come later still.
      expect(walked.indexOf(quest.id)).toBeGreaterThan(walked.indexOf(quest.prerequisites[0]!));
      expect(available(quest.id, new Set(quest.prerequisites), new Set())).toBe(true);
      expect(progressionFailures()).toEqual([]);
      expect(economyFailures()).toEqual([]);
      expect(economyWarnings()).toBeInstanceOf(Array);
      expect(ledger().length).toBeGreaterThan(0);
      expect(overLevel().length).toBeGreaterThan(0);
      expect(rateWarnings()).toBeInstanceOf(Array);
      expect(survivalRows().length).toBeGreaterThan(0);
    } finally {
      delete items[questItem.id]; delete items[weapon.id]; delete quests[quest.id]; list.splice(list.indexOf(quest), 1);
    }
  });
});
