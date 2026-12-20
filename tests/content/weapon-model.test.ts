import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { withManifoldScope } from "../../build/core/manifold";
import * as geometryKit from "../../build/weapons/kit/geometry";
import { isModelFile, modelFile, modelId } from "../../build/weapons/kit/files";
import { Animator } from "../../src/client/anim/animator";
import { personSet, weaponClips, weaponPeople } from "../../src/client/anim/person";
import { AIR_ACTIONS } from "../../src/client/anim/person/air";
import { PERSON_ACTIONS } from "../../src/client/anim/person/actions";
import { EMOTE_ACTIONS } from "../../src/client/anim/person/emotes";
import { WEAPON_PEOPLE } from "../../src/client/anim/person/weapon-people";
import { shotOf } from "../../src/client/presentation";
import { CONTENT, CONTENT_FILES, UNARMED_WEAPON, type Ability, type AbilityPool, type WeaponItem, type WeaponType } from "../../src/shared/content";
import { loadContent } from "../../src/shared/content/validate";
import { STATUSES } from "../../src/shared/combat/statuses";
import { WEAPON_GEOMETRIES_MODULE, WEAPON_MODELS_MODULE, WEAPON_PEOPLE_MODULE } from "../../tools/lib/discovered";
import { CONTENT_DEPENDENCIES as live, SPACE_REFERENCES, validateContentIntegration } from "../../tools/lib/content-integration";
import type { PaintedKind } from "../../src/shared/art";
import * as fixture from "./fixture-weapons/test-blaster";

const ROOT = join(import.meta.dir, "../..");

/** A weapon type of a new shape (its own shot, hold and clips), an ability of its own, and one weapon item of it: content only. */
const blaster: WeaponType = {
  id: "TEST_BLASTER", name: "Test Blaster", baselines: ["TEST_BOLT"], cycle: 1, range: 20, shotSpeed: 50, plasma: true,
  shot: { trail: "plasmaBolt", scale: 1, muzzle: 1, palette: "plasma" },
  sounds: { draw: "smg_draw", holster: "weapon_holster", fire: "pulse_rounds" },
};
const bolt: Ability = {
  id: "TEST_BOLT", name: "Test Bolt", icon: "ability.fire", kind: "INSTANT", target: "DIRECTED", onCycle: true, charge: 0, cooldown: 0, costs: [],
  effects: [{ kind: "DAMAGE", coefficient: 1.2 }],
  presentation: { shot: { trail: "plasmaBolt", muzzle: 1.4, palette: "arc" }, firstRound: 0.05, kick: { metres: 0.05, ms: 100 }, rear: "rearSpark" },
};
const pool: AbilityPool = { id: "TEST_BLASTER_SIGNATURE", weaponType: "TEST_BLASTER", abilities: ["TEST_BOLT"] };
const item: WeaponItem = {
  ...Object.values(CONTENT.items).find((entry): entry is WeaponItem => entry.kind === "WEAPON" && entry.type === "SMG")!,
  id: "TEST_BLASTER_MARK_1", name: "Test Blaster Mark 1", type: "TEST_BLASTER", abilities: ["TEST_BOLT"],
  stats: { recharge: 2 },
};
const content = () => loadContent({
  ...CONTENT_FILES,
  "weapon-types.ts": [...Object.values(CONTENT.weaponTypes), blaster],
  "abilities.ts": [...Object.values(CONTENT.abilities).filter(entry => !entry.id.startsWith("DEV_")), bolt],
  "ability-pools.ts": [...Object.values(CONTENT.abilityPools).filter(entry => !entry.id.startsWith("DEV_")), pool],
  "items/weapons.ts": [...(CONTENT_FILES["items/weapons.ts"] as readonly WeaponItem[]), item],
}, SPACE_REFERENCES);

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(join(directory, entry.name)) : entry.name.endsWith(".ts") ? [join(directory, entry.name)] : []);
}

describe("a weapon type is its record and one model file", () => {
  test("a fixture weapon type, an ability and an item of content with one model file pass validation, integration, geometry and the animator", () => {
    const loaded = content();
    const people = { ...WEAPON_PEOPLE, TEST_BLASTER: fixture.person };
    const made = weaponPeople(people);
    const clips = new Map(live.clips);
    for (const clip of weaponClips({ TEST_BLASTER: made.TEST_BLASTER! })) clips.set(clip.id, clip);
    const data = { root: fixture.root, muzzle: fixture.muzzle };
    // The ability's and the item's paintings are art changes, the item's record saying where the weapon stands in it.
    const paintings = { painted: (kind: PaintedKind, id: string) => id === bolt.id || id === item.id || live.paintings.painted(kind, id),
      showpiece: (id: string) => id === item.id ? { extent: [90, 900] as const } : live.paintings.showpiece(id) };
    const deps = { ...live, weaponData: { ...live.weaponData, TEST_BLASTER: data }, geometries: { ...live.geometries, TEST_BLASTER: fixture.geometry },
      playerAnimation: personSet(made), clips, paintings };
    expect(() => validateContentIntegration(loaded, deps)).not.toThrow();

    // Each missing piece stops the boot, naming the file or field to write.
    const file = "build/weapons/test-blaster.ts";
    expect(() => validateContentIntegration(loaded, { ...deps, playerAnimation: live.playerAnimation }))
      .toThrow(`content weapon type TEST_BLASTER: missing stance (export function person in ${file})`);
    expect(() => validateContentIntegration(loaded, { ...deps, weaponData: live.weaponData }))
      .toThrow(`content weapon type TEST_BLASTER: missing weapon model ${file}`);
    expect(() => validateContentIntegration(loaded, { ...deps, geometries: live.geometries }))
      .toThrow(`content weapon type TEST_BLASTER: missing geometry (export function geometry in ${file})`);
    const stance = deps.playerAnimation.stances.TEST_BLASTER!;
    expect(() => validateContentIntegration(loaded, { ...deps, playerAnimation: { ...deps.playerAnimation, stances: { ...deps.playerAnimation.stances,
      TEST_BLASTER: { ...stance, fire: { TEST_BOLT: stance.fire!.TEST_BOLT! } } } } })).not.toThrow();
    expect(() => validateContentIntegration(loaded, { ...deps, playerAnimation: { ...deps.playerAnimation, stances: { ...deps.playerAnimation.stances,
      TEST_BLASTER: { ...stance, fire: {} } } } })).toThrow("content ability TEST_BOLT: missing player animation for weapon TEST_BLASTER");
    // An effect or colour family the renderer does not have stops it too.
    const odd = { ...loaded, abilities: { ...loaded.abilities, TEST_BOLT: { ...bolt, presentation: { ...bolt.presentation, rear: "no_such_effect" } } } };
    expect(() => validateContentIntegration(odd, deps)).toThrow("content ability TEST_BOLT: missing effect no_such_effect");

    // Its geometry builds to the model's root with a muzzle.
    const doc = withManifoldScope(() => fixture.geometry(geometryKit));
    expect(doc.root).toBe(fixture.root);
    expect(doc.parts.length).toBeGreaterThan(1);
    expect(doc.anchors.find(anchor => anchor.extras.anchor === "muzzle")!.position).toEqual([...fixture.muzzle]);
    const animator = new Animator(deps.playerAnimation);
    animator.update(1 / 60, { velocity: [0, 0], turn: 0, grounded: true, rise: 0, stance: "TEST_BLASTER", ready: true, charge: null, aim: null, brace: 1, at: [0, 0, 0], heading: 0 });
    animator.fire("TEST_BLASTER", "default");

    // Registered where the game keeps its content, the type's ability is fired by the animator, and its shot is the type's
    // under what the ability changes.
    const types = CONTENT.weaponTypes as Record<string, WeaponType>, abilities = CONTENT.abilities as Record<string, Ability>, pools = CONTENT.abilityPools as Record<string, AbilityPool>;
    types.TEST_BLASTER = blaster; abilities.TEST_BOLT = bolt; pools.TEST_BLASTER_SIGNATURE = pool;
    try {
      expect(() => animator.fire("TEST_BLASTER", "TEST_BOLT")).not.toThrow();
      expect(shotOf("TEST_BOLT")).toEqual({ trail: "plasmaBolt", scale: 1, muzzle: 1.4, palette: "arc" });
    } finally {
      delete types.TEST_BLASTER; delete abilities.TEST_BOLT; delete pools.TEST_BLASTER_SIGNATURE;
    }
  });

  test("no weapon's gesture takes the name of another weapon's gesture or a person, air or emote action, which the set would silently replace", () => {
    const seen = new Set([...Object.keys(PERSON_ACTIONS), ...Object.keys(AIR_ACTIONS), ...Object.keys(EMOTE_ACTIONS)]), clashes: string[] = [];
    for (const [id, { actions }] of Object.entries(weaponPeople(WEAPON_PEOPLE))) for (const name of Object.keys(actions ?? {})) {
      if (seen.has(name)) clashes.push(`weapon type ${id}: gesture ${name}`);
      seen.add(name);
    }
    expect(clashes).toEqual([]);
  });

  test("a shot is the weapon type's under what the ability's presentation changes", () => {
    expect(shotOf("FIRE")).toEqual(CONTENT.weaponTypes.PISTOL!.shot);
    expect(shotOf("DISRUPTOR_ROUND")).toEqual({ ...CONTENT.weaponTypes.PISTOL!.shot, ...CONTENT.abilities.DISRUPTOR_ROUND!.presentation!.shot });
    expect(shotOf("PUNCH")).toEqual(UNARMED_WEAPON.shot);
    // An ability that strikes nothing has no shot.
    expect(shotOf("OVERCLOCK")).toBeNull();
  });

  test("a model file is found by its name: the weapon type id lower case with dashes, in the top level of build/weapons/", () => {
    expect(modelFile("ROCKET_LAUNCHER")).toBe("build/weapons/rocket-launcher.ts");
    expect(modelId("rocket-launcher.ts")).toBe("ROCKET_LAUNCHER");
    expect(isModelFile("rocket-launcher.ts") && !isModelFile("kit/files.ts")).toBe(true);
    // A tree with a model file more: every generated module lists it with no edit to any list, each importing only the names it uses.
    const temp = mkdtempSync(join(tmpdir(), "weapon-models-"));
    try {
      mkdirSync(join(temp, "build/weapons/kit"), { recursive: true });
      writeFileSync(join(temp, "build/weapons/kit/pack.ts"), "export const root = 1;\n");
      writeFileSync(join(temp, "build/weapons/fists.ts"), "export function person() {}\n");
      for (const name of ["pistol.ts", "test-blaster.ts"])
        writeFileSync(join(temp, "build/weapons", name), "export const root = 'weapon:X';\nexport function geometry() {}\nexport function person() {}\n");
      const models = WEAPON_MODELS_MODULE.render(temp), geometries = WEAPON_GEOMETRIES_MODULE.render(temp), people = WEAPON_PEOPLE_MODULE.render(temp);
      expect(models).toContain("TEST_BLASTER:");
      expect(models).not.toContain("geometry");
      expect(geometries).toContain("TEST_BLASTER:");
      expect(geometries).not.toContain("FISTS");
      expect(people).toContain("TEST_BLASTER:");
      expect(people).toContain("FISTS:");
      expect(people).not.toContain("pack");
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  test("a model file holds no runtime import, so the client never carries the geometry toolkit and the build never the person's", () => {
    const transpiler = new Bun.Transpiler({ loader: "ts" });
    const models = [...files(join(ROOT, "build/weapons")).filter(path => isModelFile(relative(join(ROOT, "build/weapons"), path))),
      join(import.meta.dir, "fixture-weapons/test-blaster.ts")];
    expect(models.length).toBeGreaterThan(3);
    for (const path of models) expect(transpiler.scanImports(readFileSync(path, "utf8")).map(({ path }) => path), relative(ROOT, path)).toEqual([]);
  });

  test("no ability or weapon id is named in src/ or build/ but by a weapon model file, the generated module that lists them, or a scene that stages one", () => {
    // The ids a status shares with its ability (OVERCLOCK, HOT_LAUNCH…) are the status registry's and its consumers': exempt as ids, wherever they appear.
    const statusIds = new Set<string>(Object.keys(STATUSES));
    const generated = ["src/shared/weapon-models.ts", "src/client/anim/person/weapon-people.ts", "build/weapons/kit/geometries.ts"];
    const staged = /gallery[^/]*\.ts$|^src\/client\/dev\/|^src\/client\/tutorial\/beats\.ts$/;
    const ids = [...Object.keys(CONTENT.abilities), ...Object.keys(CONTENT.weaponTypes), UNARMED_WEAPON.id,
      ...Object.values(CONTENT.items).filter(entry => entry.kind === "WEAPON").map(entry => entry.id)].filter(id => !statusIds.has(id));
    // Code, not prose: "the SMG's plasma" in a comment is not a table keyed by SMG.
    const uncommented = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
    const found: string[] = [];
    for (const path of [...files(join(ROOT, "src")), ...files(join(ROOT, "build"))]) {
      const name = relative(ROOT, path);
      if (generated.includes(name) || staged.test(name) || /^build\/weapons\/[a-z0-9-]+\.ts$/.test(name) || name.startsWith("src/shared/content/")) continue;
      const text = uncommented(readFileSync(path, "utf8"));
      for (const id of ids) if (new RegExp(`\\b${id}\\b`).test(text)) found.push(`${name} names ${id}`);
    }
    expect(found).toEqual([]);
  });
});
