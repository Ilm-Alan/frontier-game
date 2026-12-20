import { describe, expect, test } from "bun:test";
import { CONTENT, CONTENT_FILES, KIT_MAX, STARTER_HELM, STARTER_HULL, STARTER_ROOM, type ContentIssue } from "../../src/shared/content";
import { ContentError, loadContent, validateContent } from "../../src/shared/content/validate";
import { SOL_COURSES, SOL_RACES } from "../../src/shared/race";
import { SOL } from "../../src/shared/space";
import { PROGRESSION } from "../../src/shared/rules";

/** Sol's places a space objective may name, as the server knows them. */
const SPACE = {
  waypoints: SOL.waypoints, stations: new Set(SOL.stations.map(({ id }) => id)), races: new Set(SOL_RACES.keys()), courses: SOL_COURSES,
};

type Key = string | number;
/** A patch to one file: set the value at a path (an id step finds the array entry with that id), or delete it. */
type Patch = { path: readonly Key[]; value?: unknown; remove?: true; push?: true };
/** The container at `path` in content data: string steps into arrays find the entry by id. */
function walk(data: unknown, path: readonly Key[]): unknown {
  let at = data;
  for (const key of path) {
    if (Array.isArray(at)) at = typeof key === "number" ? at[key] : at.find((entry) => entry?.id === key);
    else if (at && typeof at === "object") at = Reflect.get(at, key);
    if (at === undefined) throw new Error(`no ${key} in ${path.join(".")}`);
  }
  return at;
}
/** The bundled files with `patches` applied to a deep copy of `file`. */
function edited(file: string, ...patches: Patch[]): Record<string, unknown> {
  const copy = structuredClone(CONTENT_FILES[file]);
  for (const { path, value, remove, push } of patches) {
    const parent = walk(copy, path.slice(0, -1)), key = path.at(-1)!, list = push ? walk(copy, path) : undefined;
    if (typeof parent !== "object" || parent === null) throw new Error(`no container at ${path.join(".")}`);
    if (Array.isArray(list)) list.push(value);
    else if (remove) Reflect.deleteProperty(parent, key);
    else if (Array.isArray(parent) && typeof key === "string") parent[parent.findIndex((entry) => entry?.id === key)] = value;
    else Reflect.set(parent, key, value);
  }
  return { ...CONTENT_FILES, [file]: copy };
}
function expectIssue(issues: ContentIssue[], file: string, message: RegExp, path?: RegExp) {
  expect(issues.some((issue) => issue.file === file && message.test(issue.message) && (!path || path.test(issue.path))),
    `expected a ${file} issue matching ${message}${path ? ` at ${path}` : ""}, got ${JSON.stringify(issues)}`).toBe(true);
}

const CONTAINER_FIXTURE = {
  id: "FIXTURE_QUEST_CONTAINER", name: "Container fixture", area: "OBSERVATION", model: "biscuit-tin",
  position: [-2, 0, -25], yaw: 0, items: [{ item: "ORDER_CHIP", quantity: 1 }],
};
function containerFiles(items: unknown = CONTAINER_FIXTURE.items, count = 1): Record<string, unknown> {
  const files = edited("zones/faraday-station.ts", {
    path: ["containers"], value: { ...CONTAINER_FIXTURE, items }, push: true,
  });
  files["quests.ts"] = edited("quests.ts",
    { path: ["CROSSED_WIRES", "objectives", 0, "source"], value: { kind: "CONTAINER", container: CONTAINER_FIXTURE.id } },
    { path: ["CROSSED_WIRES", "objectives", 0, "count"], value: count },
    { path: ["CROSSED_WIRES", "objectives", 0, "place"],
      value: { kind: "GROUND", zone: "FARADAY_STATION", target: CONTAINER_FIXTURE.id } },
    { path: ["CROSSED_WIRES", "objectives", 0, "label"], value: "Take Order Chips from the crate" },
  )["quests.ts"];
  return files;
}

describe("content files", () => {

  test("consumables require fixed authored durations and an explicit food kind", () => {
    const tonic = CONTENT.items.QUICKWIRE_TONIC, plum = CONTENT.items.TYCHO_PLUM;
    if (tonic?.kind !== "CONSUMABLE" || tonic.effect.kind !== "TONIC" || plum?.kind !== "CONSUMABLE" || plum.effect.kind !== "FOOD")
      throw new Error("Quickwire Tonic and Tycho Plum are the authored tonic and food");
    for (const [item, field, fixed] of [["QUICKWIRE_TONIC", "seconds", tonic.effect.seconds], ["TYCHO_PLUM", "minutes", plum.effect.minutes]] as const) {
      for (const value of [fixed - 1, fixed + 1]) {
        const issues = validateContent(edited("items/consumables.ts", { path: [item, "effect", field], value }));
        expect(issues.some(issue => issue.file === "items/consumables.ts" && issue.path.endsWith(`.${field}`))).toBe(true);
      }
    }
    for (const patch of [
      { path: ["TYCHO_PLUM", "effect", "food"], remove: true },
      { path: ["TYCHO_PLUM", "effect", "food"], value: "TONIC" },
    ] satisfies Patch[])
      expect(validateContent(edited("items/consumables.ts", patch)).length).toBeGreaterThan(0);
  });

  test("quest XP and credits are explicit nonnegative whole rewards", () => {
    expect(validateContent(edited("quests.ts", { path: ["YARD_SPARRING", "rewards", "xp"], value: 1234 }))).toEqual([]);
    for (const field of ["xp", "credits"]) {
      for (const value of [-1, Number.NaN, 0.5])
        expectIssue(validateContent(edited("quests.ts", { path: ["YARD_SPARRING", "rewards", field], value })), "quests.ts", /./);
      expectIssue(validateContent(edited("quests.ts", { path: ["YARD_SPARRING", "rewards", field], remove: true })), "quests.ts", /./);
    }
  });

  test("a HIT objective strikes one of its zone's training targets", () => {
    expectIssue(validateContent(edited("quests.ts",
      { path: ["YARD_SPARRING", "objectives", 0, "target"], value: "MAINTENANCE_DRONE" })), "quests.ts", /unknown training target/);
  });

  test("vendor roles are required and restricted to the authored roles", () => {
    expectIssue(validateContent(edited("vendors.ts", { path: ["QUARTERMASTER", "role"], remove: true })), "vendors.ts", /missing/);
    expectIssue(validateContent(edited("vendors.ts", { path: ["QUARTERMASTER", "role"], value: "Supplies" })), "vendors.ts", /expected one of/);
  });

  test("a TALK step is something to say and an answer, to anyone, a shopkeeper included", () => {
    const talk = { id: "OPEN", kind: "TALK", target: "DOT_CALLOWAY", place: { kind: "GROUND", zone: "FARADAY_STATION", target: "DOT_CALLOWAY" },
      count: 1, label: "Ask Dot", feedback: "Dot met", line: "Hello." };
    expectIssue(validateContent(edited("quests.ts", { path: ["SET_ASIDE", "objectives"], value: [talk] })), "quests.ts", /says something \(ask\)/);
    expect(validateContent(edited("quests.ts", { path: ["SET_ASIDE", "objectives"], value: [{ ...talk, ask: "Hello, Dot." }] }))
      .filter(issue => issue.path.startsWith("SET_ASIDE"))).toEqual([]);
  });

  test("role boundaries reject off-specialty stock", () => {
    for (const [vendor, item] of [
      ["QUARTERMASTER", "CIRCUITBREAKER_PISTOL"],
      ["OUTFITTER", "SHIELD_JOLT"],
      ["FARADAY_SHIPWRIGHTS", "BULWARK_REACTOR"],
    ]) {
      expectIssue(validateContent(edited("vendors.ts", { path: [vendor!, "stock"], value: item, push: true })),
        "vendors.ts", /is not stock for/);
    }
  });

  test("the resource registry is data: a new resource validates once abilities use it, and unknown ids are rejected", () => {
    const heat = { id: "HEAT", name: "Heat", max: 100, regen: { inCombat: -5, outOfCombat: -20 }, start: "EMPTY", scope: "CHARACTER", shownBy: "ANY", display: "BAR" };
    const files = edited("resources.ts", { path: [], value: heat, push: true });
    files["abilities.ts"] = edited("abilities.ts",
      { path: ["POWER_BURST", "effects"], value: { kind: "GAIN", resource: "HEAT", amount: 5 }, push: true })["abilities.ts"];
    expect(validateContent(files)).toEqual([]);
    expectIssue(validateContent(edited("abilities.ts",
      { path: ["POWER_BURST", "costs"], value: { resource: "HEAT", amount: 5 }, push: true })), "abilities.ts", /unknown resource/);
  });

  test("pips stay whole: no regen, restore channel or cost bonus moves them by a fraction, and only pips drain by steps", () => {
    expectIssue(validateContent(edited("resources.ts", { path: ["SURGE", "regen", "outOfCombat"], value: -0.5 })), "resources.ts", /pips never regenerate/);
    expectIssue(validateContent(edited("resources.ts", { path: ["ENERGY", "drainSeconds"], value: 2 })), "resources.ts", /only pips drain/);
    expectIssue(validateContent(edited("abilities.ts", { path: ["UPKEEP", "effects", 0, "resource"], value: "SURGE" })), "abilities.ts", /pips are whole/);
    expectIssue(validateContent(edited("abilities.ts", { path: ["OVERDRIVE", "effects", 0, "status", "costResource"], value: "SURGE" })), "abilities.ts", /pips are whole/);
  });

  test("hull merchandise resolves real hulls and has one item per hull; what a captain carries has a shelf price, and only that", () => {
    expectIssue(validateContent(edited("items/hulls.ts", { path: [`HULL_${STARTER_HULL}`, "hull"], value: "PHANTOM" })), "items", /unknown hull PHANTOM/);
    expectIssue(validateContent(edited("items/hulls.ts", { path: [`HULL_${STARTER_HULL}`, "hull"], value: "KINGFISHER" })), "vendors.ts", /exactly one certificate/);
    expectIssue(validateContent(edited("items/arcade-prizes.ts", { path: ["HULL_JACKPOT", "price"], remove: true })), "vendors.ts", /a good a captain can carry has a shelf price/);
    expectIssue(validateContent(edited("items/hulls.ts", { path: [`HULL_${STARTER_HULL}`, "price"], value: 900 })), "vendors.ts", /a priced ship or furnishing has a shop, quest, drop or arcade source/);
  });

  test("a quest asks for its own quest item, and a rock gives it in space", () => {
    const edit = (path: Key[], value: unknown) => validateContent(edited("quests.ts", { path: ["ROCK_HOUNDS", "objectives", ...path], value }));
    expectIssue(edit(["SAMPLES", "target"], "IRON_ORE"), "quests.ts", /IRON_ORE is no quest item/);
    expectIssue(edit(["SAMPLES", "source", "ore"], "IRON_CORE_SAMPLE"), "quests.ts", /is not what rocks yield/);
    expectIssue(edit(["SAMPLES", "place"], { kind: "GROUND", zone: "FARADAY_STATION", target: "FARADAY_SHIPWRIGHT" }), "quests.ts", /rocks give their items in space/);
  });

  test("item levels never exceed the captain progression cap", () => {
    expect(validateContent(edited("items/armor.ts", { path: ["FIELD_REACTOR", "level"], value: PROGRESSION.levelCap }))).toEqual([]);
    expectIssue(validateContent(edited("items/armor.ts", { path: ["FIELD_REACTOR", "level"], value: PROGRESSION.levelCap + 1 })), "items/armor.ts", /outside 1–20/);
  });

  test("every part uses stat-only sockets and carries at least one stat", () => {
    expect(validateContent(edited("items/armor.ts",
      { path: ["FIELD_REACTOR", "stats"], value: { impact: 8 } }))).toEqual([]);
    expectIssue(validateContent(edited("items/armor.ts",
      { path: ["FIELD_REACTOR", "socket"], value: "MOD_1" })), "items/armor.ts", /expected one of/);
    expectIssue(validateContent(edited("items/armor.ts",
      { path: ["FIELD_REACTOR", "stats"], value: {} })), "items", /at least one stat/);
    for (const value of [-1, NaN])
      expectIssue(validateContent(edited("items/armor.ts",
        { path: ["FIELD_REACTOR", "stats"], value: { impact: value } })), "items/armor.ts", /finite|must be|outside/);
  });

  test("a mod carries mod stats, never a part's", () => {
    const mod = { id: "TEST_MOD", name: "Test Mod", icon: "item.field-reactor", flavor: "A test mod.",
      kind: "MOD", level: 1, rarity: "COMMON", stats: { siphon: 6 } };
    const mods = Object.values(CONTENT.items).filter(item => item.kind === "MOD");
    const files = { ...CONTENT_FILES, "items/mods.ts": [...mods, mod] };
    expect(validateContent(files)).toEqual([]);
    expect(validateContent({ ...files, "items/mods.ts": [...mods, { ...mod, stats: { impact: 2 } }] }).length).toBeGreaterThan(0);
  });

  test("what a quest gives is only earned: never shop stock or a drop, save tier-1 stocked ship upgrades", () => {
    expectIssue(validateContent(edited("vendors.ts", { path: ["OUTFITTER", "stock"], value: "BAYWARD_PULSE_GUN", push: true })),
      "vendors.ts", /is a reward of .*never shop stock/);
    for (const item of ["DECOR_MARSHMALLOW", "HULL_POSTMASTER"])
      expectIssue(validateContent(edited("vendors.ts", { path: ["HIGHPORT_SHIPWRIGHTS", "stock"], value: item, push: true })),
        "vendors.ts", new RegExp(`${item} is a reward of .*never shop stock`));
    expectIssue(validateContent(edited("loot.ts", {
      path: ["CURIOS", "rolls", 0, "picks"], value: { item: "DECOR_MARSHMALLOW" }, push: true,
    })), "loot.ts", /DECOR_MARSHMALLOW is a reward of .*never a drop/);
    expectIssue(validateContent(edited("quests.ts", { path: ["KESTREL_SIGNAL", "rewards", "unlocks"], value: [{ kind: "UPGRADE", id: "SEEKER_HEADS" }] })),
      "quests.ts", /only rewards a tier-1 ship upgrade/);
    expectIssue(validateContent(edited("quests.ts", { path: ["KESTREL_SIGNAL", "rewards", "unlocks"], value: [{ kind: "UPGRADE", id: "MODULE_ARRAY" }] })),
      "quests.ts", /must also be stocked by a vendor/);
  });

  test("a shelf never sells what drops", () => {
    expectIssue(validateContent(edited("vendors.ts", {
      path: ["HIGHPORT_SHIPWRIGHTS", "stock"], value: "DECOR_HERB_BOX", push: true,
    })), "vendors.ts", /DECOR_HERB_BOX drops from .*what a shelf sells never drops/);
  });

  test("room rewards name a room design the captain does not start with", () => {
    for (const id of ["MISSING_ROOM", STARTER_ROOM, STARTER_HELM]) {
      const issues = validateContent(edited("quests.ts", { path: ["PAPERWORK", "rewards", "unlocks"], value: [{ kind: "ROOM", id }] }));
      expectIssue(issues, "quests.ts", id === "MISSING_ROOM" ? /unknown ROOM unlock/ : /is already a starting room/);
    }
  });

  test("ordered GO sequences name a quest course, never a race, and have one count per gate", () => {
    const ring = CONTENT.questList.flatMap((quest) => quest.objectives.filter(({ sequence }) => sequence).map((o) => ({ quest, o })))[0]!;
    const at = ["objectives", ring.o.id] as const;
    const race = [...SOL_RACES.keys()][0]!, course = SOL_COURSES.get(ring.o.target)!;
    expectIssue(validateContent(edited("quests.ts",
      { path: [ring.quest.id, ...at, "target"], value: race },
      { path: [ring.quest.id, ...at, "place", "target"], value: race },
      { path: [ring.quest.id, ...at, "sequence"], value: [`${race}:0`, ...ring.o.sequence!.slice(1)] }), SPACE),
      "quests.ts", /unknown sequence destination/);
    expectIssue(validateContent(edited("quests.ts", { path: [ring.quest.id, ...at, "count"], value: course.gates.length + 1 }), SPACE), "quests.ts", /sequence|marker course/);
  });

  test("an unknown key, a missing field and an out-of-range number are each reported at their path", () => {
    const issues = validateContent(edited("abilities.ts",
      { path: ["FIRE", "power"], value: 3 }, { path: ["PULSE_ROUNDS", "icon"], remove: true }, { path: ["CHARGED_SHOT", "cooldown"], value: -1 }));
    const index = (id: string) => Object.keys(CONTENT.abilities).indexOf(id);
    expect(issues).toContainEqual({ file: "abilities.ts", path: `[${index("FIRE")}].power`, message: "unknown key" });
    expect(issues).toContainEqual({ file: "abilities.ts", path: `[${index("PULSE_ROUNDS")}].icon`, message: "missing" });
    expect(issues.some(({ path }) => path === `[${index("CHARGED_SHOT")}].cooldown`)).toBe(true);
  });

  test("a file under content/ that the loader does not know, or a missing one, fails", () => {
    expectIssue(validateContent({ ...CONTENT_FILES, "stray.ts": [] }), "stray.ts", /not a content file/);
    const { ["quests.ts"]: _, ...rest } = CONTENT_FILES;
    expectIssue(validateContent(rest), "quests.ts", /missing file/);
  });

  test("in-development abilities load in a pool without an assigned weapon, and need a pool", () => {
    const ability = { ...CONTENT.abilities.CRYO_ROCKET!, id: "DEVELOPMENT_ROCKET" };
    const files = { ...CONTENT_FILES, "abilities.ts": [...CONTENT_FILES["abilities.ts"] as unknown[], ability] };
    expectIssue(validateContent(files), "abilities.ts", /in no ability pool/, /^DEVELOPMENT_ROCKET$/);
    const pooled = { ...edited("ability-pools.ts", { path: ["LAUNCHER_SIGNATURE", "abilities"], value: ability.id, push: true }), "abilities.ts": files["abilities.ts"] };
    const content = loadContent(pooled);
    expect(content.abilities[ability.id]).toEqual({ ...ability, charge: ability.charge, cooldown: 0, costs: ability.costs });
    expect(Object.values(content.items).some(item => item.kind === "WEAPON" && item.abilities.includes(ability.id))).toBe(false);
  });

  test("weapon kits reject unknown abilities and bar overflow, not counts above item level", () => {
    expectIssue(validateContent(edited("items/weapons.ts", { path: ["BAYWARD_PULSE_GUN", "abilities"], value: "WARP_PUNCH", push: true })),
      "items", /unknown ability WARP_PUNCH/);
    const overLevel = edited("items/weapons.ts", { path: ["BAYWARD_PULSE_GUN", "abilities"], value: ["PULSE_ROUNDS", "POWER_BURST", "BLINDING_BURST"] });
    expect(validateContent(overLevel)).toEqual([]);
    expectIssue(validateContent(edited("items/weapons.ts", {
      path: ["BAYWARD_PULSE_GUN", "abilities"],
      value: Array.from({ length: KIT_MAX + 1 }, () => "PULSE_ROUNDS"),
    })), "items/weapons.ts", new RegExp(`expected 1–${KIT_MAX} entries`));
  });

  test("a pool requires a weapon type and a nonempty ability list that one weapon could carry", () => {
    const file = "ability-pools.ts";
    for (const field of ["weaponType", "abilities"])
      expectIssue(validateContent(edited(file, { path: ["PISTOL_SIGNATURE", field], remove: true })), file, /missing/, new RegExp(`\\.${field}$`));
    const tooMany = Array.from({ length: KIT_MAX + 1 }, (_, i) => `ABILITY_${i}`);
    for (const [field, value] of [["weaponType", ["PISTOL"]], ["abilities", "FIRE"], ["abilities", []], ["abilities", tooMany]] as const)
      expectIssue(validateContent(edited(file, { path: ["PISTOL_SIGNATURE", field], value })), file, /expected/, new RegExp(`\\.${field}$`));
  });

  test("a pool's weapon type and abilities must exist and cannot repeat", () => {
    for (const [field, value, message, path] of [
      ["weaponType", "UNKNOWN_WEAPON", /unknown weapon type UNKNOWN_WEAPON/, /^PISTOL_SIGNATURE\.weaponType$/],
      ["abilities", ["FIRE", "NO_SUCH_ABILITY"], /unknown ability NO_SUCH_ABILITY/, /^PISTOL_SIGNATURE\.abilities\[1\]$/],
      ["abilities", ["FIRE", "FIRE"], /duplicate/, /^PISTOL_SIGNATURE\.abilities$/],
    ] as const)
      expectIssue(validateContent(edited("ability-pools.ts", { path: ["PISTOL_SIGNATURE", field], value })), "ability-pools.ts", message, path);
  });

  test("an ability belongs to one weapon type's pool", () => {
    expectIssue(validateContent(edited("ability-pools.ts", { path: ["SMG_SIGNATURE", "abilities"], value: "REDLINE", push: true })),
      "abilities.ts", /more than one ability pool/, /^REDLINE$/);
  });

  test("item kits reject abilities incompatible with their weapon type even when a baseline is present", () => {
    expectIssue(validateContent(edited("items/weapons.ts", { path: ["FERRYLIGHT_PISTOL", "abilities"], value: ["FIRE", "POWER_BURST"] })),
      "items", /incompatible/, /^FERRYLIGHT_PISTOL\.abilities\[1\]$/);
  });

  test("a kit holds what each of its abilities acts on", () => {
    const kit = (weapon: string, abilities: string[]) => validateContent(edited("items/weapons.ts", { path: [weapon, "abilities"], value: abilities }));
    expectIssue(kit("BAYWARD_PULSE_GUN", ["PULSE_ROUNDS", "DISCHARGE"]), "items", /DISCHARGE spends SURGE/, /^BAYWARD_PULSE_GUN\.abilities\[1\]$/);
    expectIssue(kit("BAYWARD_PULSE_GUN", ["POWER_BURST", "OVERCLOCK"]), "items", /OVERCLOCK speeds an auto attack/, /^BAYWARD_PULSE_GUN\.abilities\[1\]$/);
    expectIssue(kit("BAYWARD_ROCKET_LAUNCHER", ["CRYO_BURST", "HOT_LAUNCH"]), "items", /HOT_LAUNCH acts on ROCKET/, /^BAYWARD_ROCKET_LAUNCHER\.abilities\[1\]$/);
  });

  test("weapon types require at least one baseline", () => {
    const file = "weapon-types.ts", path = ["PISTOL", "baselines"];
    expectIssue(validateContent(edited(file, { path, remove: true })), file, /missing/, /\.baselines$/);
    for (const value of ["FIRE", []])
      expectIssue(validateContent(edited(file, { path, value })), file, /expected/, /\.baselines$/);
  });

  test("every weapon type has a weapon item of its type", () => {
    const file = "weapon-types.ts", spare = { ...CONTENT.weaponTypes.PISTOL!, id: "SPARE_PISTOL" };
    expectIssue(validateContent(edited(file, { path: [], value: spare, push: true })), file, /no weapon item of this type/, /^SPARE_PISTOL$/);
  });

  test("baselines must reference distinct abilities compatible with the weapon type", () => {
    for (const [baselines, message] of [
      [["FIRE", "UNKNOWN_BASELINE"], /unknown.*ability UNKNOWN_BASELINE/],
      [["FIRE", "PULSE_ROUNDS"], /PULSE_ROUNDS.*incompatible/],
      [["FIRE", "FIRE"], /duplicate|twice/],
    ] as const)
      expectIssue(validateContent(edited("weapon-types.ts", { path: ["PISTOL", "baselines"], value: baselines })),
        "weapon-types.ts", message, /^PISTOL\.baselines(?:\[\d+\])?$/);
  });

  test("a compatible damage attack does not replace a weapon type's required baseline", () => {
    const files = {
      ...edited("weapon-types.ts", { path: ["PISTOL", "baselines"], value: ["FIRE"] }),
      "items/weapons.ts": edited("items/weapons.ts",
        { path: ["FERRYLIGHT_PISTOL", "abilities"], value: ["CHARGED_SHOT"] })["items/weapons.ts"],
    };
    expectIssue(validateContent(files), "items", /baseline/, /^FERRYLIGHT_PISTOL\.abilities$/);
  });

  test("the built-in unarmed kit and baseline must reference an existing ability", () => {
    const issues = validateContent(edited("abilities.ts", { path: ["PUNCH", "id"], value: "RENAMED_PUNCH" }));
    expectIssue(issues, "weapon-types.ts", /unknown.*ability PUNCH/, /^FISTS\.baselines\[0\]$/);
    expectIssue(issues, "weapon-types.ts", /unknown ability PUNCH/, /^FISTS\.abilities\[0\]$/);
  });

  test("costs stay within their resource", () => {
    for (const value of [0, 1001, 0.5])
      expect(validateContent(edited("abilities.ts", { path: ["EXPLOSIVE_ROCKET", "costs", 0, "amount"], value })))
        .toContainEqual(expect.objectContaining({ file: "abilities.ts", path: expect.stringMatching(/costs\[0\]\.amount$/) }));
    for (const value of [1, CONTENT.resources.ENERGY!.max])
      expect(validateContent(edited("abilities.ts", { path: ["EXPLOSIVE_ROCKET", "costs", 0, "amount"], value }))).toEqual([]);
    expectIssue(validateContent(edited("abilities.ts", { path: ["POWER_BURST", "costs", 0, "amount"], value: 101 })),
      "abilities.ts", /can never be paid/, /^POWER_BURST\.costs\[0\]$/);
  });

  test("AUTO pulses reject cooldown and costs at their authored fields", () => {
    expect(validateContent(edited("abilities.ts",
      { path: ["PULSE_ROUNDS", "cooldown"], value: 12 },
      { path: ["PULSE_ROUNDS", "costs"], value: [{ resource: "FOCUS", amount: 40 }] }))).toEqual([
      { file: "abilities.ts", path: "PULSE_ROUNDS.cooldown", message: "AUTO pulses use interval, not cooldown; set cooldown to 0" },
      { file: "abilities.ts", path: "PULSE_ROUNDS.costs", message: "AUTO pulses are free; they run on their interval" },
    ]);
    expect(validateContent(edited("abilities.ts", { path: ["PULSE_ROUNDS", "target"], value: "SELF" })))
      .toContainEqual({ file: "abilities.ts", path: "PULSE_ROUNDS.target", message: "AUTO pulses require a DIRECTED target" });
  });

  test("a range is a multiple of the weapon's, and only a damaging ability shares its weapon's report", () => {
    expect(validateContent(edited("abilities.ts", { path: ["FIRE", "range"], value: 1.5 }))).toEqual([]);
    for (const value of [0.05, 3.5])
      expect(validateContent(edited("abilities.ts", { path: ["FIRE", "range"], value }))).not.toEqual([]);
    expect(validateContent(edited("abilities.ts", { path: ["FIRE", "sound"], remove: true }))).toEqual([]);
    expectIssue(validateContent(edited("abilities.ts", { path: ["REDLINE", "sound"], remove: true })),
      "abilities.ts", /sound of its own/, /^REDLINE\.sound$/);
  });

  test("an effect needs something to act on", () => {
    const rules: [string, readonly unknown[], RegExp][] = [
      ["REDLINE", [{ kind: "SPLASH", radius: 2, share: 1 }], /rides a DAMAGE/],
      ["REDLINE", [{ kind: "DAMAGE", coefficient: 1 }], /needs a target/],
      ["REDLINE", [{ kind: "GAIN", resource: "SURGE", amount: 1 }], /rides an attack/],
      ["FIRE", [{ kind: "DOT", ticks: 3, interval: 3, coefficient: 1, tiers: { totals: [1], ticks: [3] } }], /belong to an ability that spends/],
      ["FIRE", [{ kind: "STATUS", status: { id: "REDLINE", speedBonus: 0.2, seconds: 4 }, radius: 4 }], /hostile status/],
      ["REDLINE", [{ kind: "STATUS", status: { id: "ROOTED", seconds: 4 } }], /needs a target/],
      ["FIRE", [{ kind: "RESTORE", resource: "ENERGY", share: 0.1, seconds: 2 }, { kind: "DAMAGE", coefficient: 1, if: "INTERRUPTED" }], /INTERRUPT effect/],
      ["CHARGED_SHOT", [{ kind: "RESTORE", resource: "ENERGY", share: 0.1, seconds: 2 }], /INSTANT/],
      ["FIRE", [{ kind: "DAMAGE", coefficient: 1 }], /one DAMAGE/],
    ];
    for (const [id, effects, message] of rules)
      expectIssue(validateContent(edited("abilities.ts",
        ...effects.map(value => ({ path: [id, "effects"], value, push: true as const })))), "abilities.ts", message);
  });

  test("an NPC's or crew member's loadout colours every slot and holds only known tools", () => {
    expectIssue(validateContent(edited("crew.ts", { path: ["sprinter", "loadout", "colours", "boots"], remove: true })), "crew.ts", /missing/);
    expectIssue(validateContent(edited("npcs.ts", { path: ["MARA_ELLIS", "loadout", "held", 0], value: "SPANNER" })), "npcs.ts", /expected one of/);
  });

  test("loot tables resolve their items and tables, and never nest in a cycle", () => {
    expectIssue(validateContent(edited("loot.ts",
      { path: ["CURIOS", "rolls", 0, "picks"], value: { item: "ORDER_CHIP", weight: 1, min: 1, max: 1 }, push: true })),
    "loot.ts", /unknown or quest item ORDER_CHIP/);
    expectIssue(validateContent(edited("loot.ts",
      { path: ["CURIOS", "rolls", 0, "picks"], value: { table: "MAINTENANCE_DRONE" }, push: true })),
    "loot.ts", /cycle/);
  });

  test("a quest's objective targets and rewards are resolved", () => {
    expectIssue(validateContent(edited("quests.ts", { path: ["SHEARS", "objectives", 0, "target"], value: "MAINTENANCE_DRONES" })),
      "quests.ts", /unknown enemy/);
    expectIssue(validateContent(edited("quests.ts", { path: ["CLEAR_THE_GARDEN_LINES", "rewards", "choice"], value: ["FOUNDRY_HAND_CANNON", "A_WRENCH"] })),
      "quests.ts", /unknown reward item A_WRENCH/);
    expectIssue(validateContent(edited("quests.ts", { path: ["CROSSED_WIRES", "objectives", 0, "target"], value: "MISSING_CHIP" })),
      "quests.ts", /MISSING_CHIP is no quest item/);
  });

  describe("ship customization content", () => {
    test("each kind is a ladder of tiers from 1, each a straight gain over the one below", () => {
      const upgrades = (edit: Parameters<typeof edited>[1]) => validateContent(edited("upgrades.ts", edit));
      expectIssue(upgrades({ path: ["PURSUIT_CORE", "tier"], value: 5 }), "upgrades.ts", /tiers run 1, 2, 3/);
      expectIssue(upgrades({ path: ["HIGH_OUTPUT_ENGINE", "amount"], value: 5 }), "upgrades.ts", /gains more than the one below/);
      expectIssue(upgrades({ path: ["RAPID_BREECH", "gain"], value: 1.05 }), "upgrades.ts", /gains more than the one below/);
      expectIssue(upgrades({ path: ["GRAND_CABIN", "capacity"], value: 5 }), "upgrades.ts", /gains more than the one below/);
      expectIssue(upgrades({ path: ["CABIN_EXTENSION", "capacity"], value: 2 }), "upgrades.ts", /gains more than the one below/);
      expectIssue(upgrades({ path: ["REINFORCED_PLATING", "armor"], value: 0.05 }), "upgrades.ts", /gains more than the one below/);
    });

    test("only CABIN names rooms, only ARMOR a share of a hit, only a flat kind an amount, and every other kind a gain", () => {
      const upgrades = (edit: Parameters<typeof edited>[1]) => validateContent(edited("upgrades.ts", edit));
      expectIssue(upgrades({ path: ["CABIN_WING", "capacity"], remove: true }), "upgrades.ts", /CABIN tier, and only one, names its rooms/);
      expectIssue(upgrades({ path: ["CRUISE_ENGINE", "capacity"], value: 4 }), "upgrades.ts", /CABIN tier, and only one, names its rooms/);
      expectIssue(upgrades({ path: ["CRUISE_ENGINE", "armor"], value: 0.1 }), "upgrades.ts", /ARMOR tier, and only one/);
      expectIssue(upgrades({ path: ["PLATED_HULL", "gain"], value: 1.1 }), "upgrades.ts", /every other tier, and only one, names its gain/);
      expectIssue(upgrades({ path: ["CABIN_EXTENSION", "gain"], value: 1.1 }), "upgrades.ts", /every other tier, and only one, names its gain/);
      expectIssue(upgrades({ path: ["CRUISE_ENGINE", "gain"], value: 1.1 }), "upgrades.ts", /every other tier, and only one, names its gain/);
      expectIssue(upgrades({ path: ["SHIELD_BANK", "amount"], value: 50 }), "upgrades.ts", /flat kind's tier/);
      expectIssue(upgrades({ path: ["LONG_BARRELS", "amount"], remove: true }), "upgrades.ts", /flat kind's tier/);
    });

    test("RANGE stays under the presence range", () => {
      expectIssue(validateContent(edited("upgrades.ts", { path: ["FIRE_CONTROL_SUITE", "amount"], value: 500 })), "upgrades.ts", /under the space presence range/);
    });

    test("a style places known decor under its design's ids, standing only on pieces placed before it", () => {
      expectIssue(validateContent(edited("rooms/frontier.ts", { path: ["LOUNGE", "styles", 0, "placements", 0, "item"], value: "MISSING_ITEM" })), "rooms", /MISSING_ITEM is not a decor item/);
      expectIssue(validateContent(edited("rooms/frontier.ts", { path: ["LOUNGE", "styles", 0, "placements", 1, "id"], value: "lounge-1" })), "rooms", /two placements share an id/);
      expectIssue(validateContent(edited("rooms/frontier.ts", { path: ["LOUNGE", "styles", 0, "placements", 0, "id"], value: "quarters-99" })), "rooms", /start with its design's/);
      expectIssue(validateContent(edited("rooms/frontier.ts", { path: ["LOUNGE", "styles", 0, "placements", 0, "on"], value: "lounge-30" })), "rooms", /stands on a piece placed before it/);
    });

    test("a helm stands only in a helm design, whose default style places the helm and the transporter", () => {
      expectIssue(validateContent(edited("rooms/helms.ts", { path: ["BRIDGE", "styles", 0, "placements", 0, "item"], value: "DECOR_FERN" })), "rooms", /places the helm and the transporter/);
      expectIssue(validateContent(edited("rooms/frontier.ts", { path: ["LOUNGE", "styles", 0, "placements", 0, "item"], value: "DECOR_HELM" })), "rooms", /a helm stands only in a helm design/);
    });

    test("ships of one model share its tier, and no two models share one", () => {
      expectIssue(validateContent(edited("ships.ts", { path: ["NIGHT_RUNNER_WAYFARER", "tier"], value: 2 })), "ships.ts", /tier differs from other WAYFARER ships/);
      const voyagers = ["BRASS_TIDE_VOYAGER", "GLACIER_VOYAGER", "POSTMASTER"].map(id => ({ path: [id, "tier"], value: 1 }));
      expect(validateContent(edited("ships.ts", ...voyagers))).toContainEqual({ file: "ships.ts", path: "ships", message: "two hull models share a tier" });
    });
  });

  test("quest rewards resolve permanent options and reject physical unlock merchandise", () => {
    for (const [kind, id] of [["HULL", "MISSING_HULL"], ["UPGRADE", "MISSING_UPGRADE"], ["DECOR", "HULL_KINGFISHER"]])
      expectIssue(validateContent(edited("quests.ts",
        { path: ["MARSHMALLOW", "rewards", "unlocks"], value: [{ kind, id }] })), "quests.ts", /unknown .* unlock/);
    for (const item of ["HULL_KINGFISHER", "BLUEPRINT_CRUISE_ENGINE", "DECOR_MARSHMALLOW"])
      expectIssue(validateContent(edited("quests.ts",
        { path: ["MARSHMALLOW", "rewards", "unlocks"], remove: true },
        { path: ["MARSHMALLOW", "rewards", "items"], value: [{ item, quantity: 1 }] })), "quests.ts", /permanent unlock directly/);
    expectIssue(validateContent(edited("quests.ts",
      { path: ["KESTREL_SIGNAL", "rewards", "choiceUnlocks"], value: [{ kind: "DECOR", id: "DECOR_BASKET_BED" }, { kind: "DECOR", id: "DECOR_BASKET_BED" }] })),
    "quests.ts", /offers an unlock twice/);
    expectIssue(validateContent(edited("quests.ts",
      { path: ["MARSHMALLOW", "rewards", "unlocks"], push: true, value: { kind: "DECOR", id: "DECOR_MARSHMALLOW" } })),
    "quests.ts", /fixed reward offers an unlock twice/);
    expect(validateContent(edited("quests.ts",
      { path: ["PAPERWORK", "rewards", "items"], value: [{ item: "SHIELD_JOLT", quantity: 1 }] }))).toEqual([]);
    expect(validateContent(edited("quests.ts",
      { path: ["KESTREL_SIGNAL", "rewards", "choiceUnlocks"], value: [{ kind: "DECOR", id: "DECOR_BASKET_BED" }] },
      { path: ["KESTREL_SIGNAL", "rewards", "choice"], value: ["SHIELD_JOLT"] }))).toEqual([]);
  });

  test("a quest-item drop's chance is a whole percent below 100; omitted, it always drops", () => {
    const chance = (value: unknown) => validateContent(edited("quests.ts", { path: ["CROSSED_WIRES", "objectives", 0, "source", "percent"], value }));
    expect(chance(60)).toEqual([]);
    for (const value of [0, 100, 0.8]) expect(chance(value).length).toBeGreaterThan(0);
  });

  test("container quest items resolve their sources", () => {
    const objective = ["CROSSED_WIRES", "objectives", 0] as const;
    const container = (id: string) => edited("quests.ts", { path: [...objective, "source"], value: { kind: "CONTAINER", container: id } });
    expectIssue(validateContent(container("NO_CONTAINER")), "quests.ts", /unknown container NO_CONTAINER/);
    // A treasure chest moves between its spots: it is no quest's source.
    expectIssue(validateContent(container("SPINE_STACK_CACHE")), "quests.ts", /unknown container SPINE_STACK_CACHE/);
    expectIssue(validateContent(edited("quests.ts",
      { path: [...objective, "source"], value: { kind: "CONTAINER", container: "NO_CONTAINER" } },
      { path: [...objective, "kind"], value: "USE" })), "quests.ts", /only GET has a source/);
  });

  test("quest container allocations are positive distinct quest items with sufficient referenced supply", () => {
    const zone = "zones/faraday-station.ts", item = "ORDER_CHIP";
    const at = `containers[${CONTENT.zones.FARADAY_STATION!.containers.length}]`;
    expect(validateContent(containerFiles())).toEqual([]);
    for (const quantity of [0, 0.5])
      expect(validateContent(containerFiles([{ item, quantity }])).some(issue =>
        issue.file === zone && issue.path === `${at}.items[0].quantity`)).toBe(true);
    expect(validateContent(containerFiles([])).some(issue =>
      issue.file === zone && issue.path === `${at}.items`)).toBe(true);
    for (const wrong of ["BALLAST_CELL", "SHIELD_JOLT"]) {
      const issues = validateContent(containerFiles([{ item: wrong, quantity: 1 }]));
      expectIssue(issues, wrong === "BALLAST_CELL" ? "quests.ts" : "zones",
        wrong === "BALLAST_CELL" ? /does not allocate/ : /must be a quest item/);
    }
    expectIssue(validateContent(containerFiles([{ item, quantity: 1 }, { item, quantity: 1 }])), "zones", /allocated twice/);
    expectIssue(validateContent(containerFiles(undefined, 2)), "quests.ts", /supply is less/);
    expect(validateContent(containerFiles([{ item, quantity: 2 }, { item: "BALLAST_CELL", quantity: 3 }]))).toEqual([]);
    expect(validateContent(containerFiles([{ item, quantity: 2 }], 2))).toEqual([]);
  });

  test("a quest item belongs to only one container across every zone", () => {
    for (const [file, zoneId] of [["zones/faraday-station.ts", "FARADAY_STATION"], ["zones/ellis-yard.ts", "ELLIS_YARD"]] as const) {
      const zone = CONTENT.zones[zoneId]!, files = containerFiles();
      files[file] = structuredClone(files[file]);
      (walk(files[file], ["containers"]) as unknown[]).push({
        ...CONTAINER_FIXTURE, id: "DUPLICATE_ITEM_SOURCE", area: zone.areas[0]!.id,
      });
      const issues = validateContent(files);
      expectIssue(issues, "zones", /already allocated by/);
    }
  });

  test("a treasure chest's spots stand in real areas; rare is a spawn's kind, never an enemy's", () => {
    expectIssue(validateContent(edited("zones/faraday-station.ts", { path: ["chests", "SPINE_STACK_CACHE", "spots", 0, "area"], value: "NOWHERE" })),
      "zones", /unknown area NOWHERE/);
    expectIssue(validateContent(edited("zones/faraday-station.ts", { path: ["chests", "SPINE_STACK_CACHE", "spots"], value: [] })),
      "zones/faraday-station.ts", /.+/);
    expectIssue(validateContent(edited("enemies.ts", { path: ["MAINTENANCE_DRONE", "rare"], value: true })), "enemies.ts", /unknown key/);
  });

  test("a chest or kill finds only from a pool that holds something at or below its level", () => {
    // A level past everything a pool holds still finds, from the nearest below.
    const high = validateContent(edited("zones/faraday-station.ts", { path: ["chests", "SPINE_STACK_CACHE", "level"], value: 8 }));
    expect(high.filter(issue => /find at L8/.test(issue.message))).toEqual([]);
    const supplies = (CONTENT_FILES["items/consumables.ts"] as { id: string }[]).map(({ id }) => ({ path: [id, "level"], value: 9 }));
    expectIssue(validateContent(edited("items/consumables.ts", ...supplies)), "zones", /no SUPPLY find at L2/);
  });

  test("GO resolves a ground destination, or a canonical waypoint when the caller knows them", () => {
    const files = edited("quests.ts", { path: ["KESTREL_SIGNAL", "objectives"], push: true, value: {
      id: "NOWHERE", kind: "GO", target: "NOWHERE_AT_ALL", place: { kind: "SPACE", target: "NOWHERE_AT_ALL" }, count: 1, label: "Fly nowhere" } });
    expect(validateContent(files)).toEqual([]);
    expectIssue(validateContent(files, { waypoints: SPACE.waypoints }), "quests.ts", /unknown destination NOWHERE_AT_ALL/);
  });

  test("a planet or moon is never a GO destination: arriving at one counts nothing", () => {
    const files = edited("quests.ts", { path: ["KESTREL_SIGNAL", "objectives"], push: true, value: {
      id: "MOON", kind: "GO", target: "LUNA", place: { kind: "SPACE", target: "LUNA" }, count: 1, label: "Fly to Luna" } });
    expectIssue(validateContent(files, { waypoints: SPACE.waypoints }), "quests.ts", /unknown destination LUNA/);
  });

  test("every NPC is placed exactly once in its zone, and spawns stay in their enemy's band", () => {
    const zone = CONTENT.zones.FARADAY_STATION!;
    const juno = zone.npcs.findIndex(({ npc }) => npc === "JUNO_PARK");
    expectIssue(validateContent(edited("zones/faraday-station.ts", { path: ["npcs", juno, "npc"], value: "MARA_ELLIS" })),
      "npcs.ts", /placed exactly once/);
    expectIssue(validateContent(edited("zones/faraday-station.ts", { path: ["spawns", "MAINTENANCE_DRONE_RECOVERY", "points", 0, "level"], value: 4 })),
      "zones", /outside the enemy's band/);
  });

  test("BED presets require a sleep surface, and other presets cannot carry one", () => {
    const missing = validateContent(edited("items/decor.ts", { path: ["DECOR_BASKET_BED", "sleepHeight"], remove: true }));
    expect(missing).toContainEqual(expect.objectContaining({ file: "items", path: "DECOR_BASKET_BED" }));
    const stray = validateContent(edited("items/decor.ts", { path: ["DECOR_FERN", "sleepHeight"], value: 0.05 }));
    expect(stray).toContainEqual(expect.objectContaining({ file: "items", path: "DECOR_FERN" }));
  });

  test("a pet's model is a root of the pets pack", () => {
    expectIssue(validateContent(edited("items/decor.ts", { path: ["DECOR_BISCUIT", "model"], value: "pet:FOX" })), "items", /pets pack's roots/);
  });

  test("loadContent throws a ContentError listing the issues", () => {
    expect(() => loadContent(edited("enemies.ts", { path: [0, "loot"], value: "NO_TABLE" }))).toThrow(ContentError);
  });
});
