import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { generateMachine } from "../../build/machines/kit/generate";
import { isModelFile, modelFile, modelId } from "../../build/machines/kit/files";
import type { MachineModel } from "../../build/machines/kit/model";
import { machineSets, setClips, MODEL_SETS } from "../../src/client/anim";
import { Animator } from "../../src/client/anim/animator";
import { CONTENT, CONTENT_FILES, type Enemy } from "../../src/shared/content";
import { loadContent } from "../../src/shared/content/validate";
import { ENEMY_VERBS } from "../../src/shared/enemy-verbs";
import { MACHINE_BUILDS_MODULE, MACHINE_CLIPS_MODULE, MACHINE_SHAPES_MODULE } from "../../tools/lib/discovered";
import { CONTENT_DEPENDENCIES as live, SPACE_REFERENCES, validateContentIntegration } from "../../tools/lib/content-integration";
import * as fixture from "./fixture-machines/test-crawler";

const ROOT = join(import.meta.dir, "../..");
/** An enemy of an existing shape (the Maintenance Drone's), with only the record's own fields changed. */
const crawler: Enemy = {
  ...CONTENT.enemies.MAINTENANCE_DRONE!, id: "TEST_CRAWLER", name: "Test Crawler",
  sounds: { idleRate: 1, defeat: "welder_defeat", auto: "auto_swing" },
};

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(join(directory, entry.name)) : entry.name.endsWith(".ts") ? [join(directory, entry.name)] : []);
}

describe("an enemy is its record and one model file", () => {
  test("a fixture enemy of a record and a model file passes validation, integration, geometry and the animator", () => {
    const content = loadContent({ ...CONTENT_FILES, "enemies.ts": [...Object.values(CONTENT.enemies), crawler] }, SPACE_REFERENCES);
    const models = { ...live.models, TEST_CRAWLER: fixture };
    const animations = { ...live.animations, ...machineSets({ TEST_CRAWLER: fixture }, { TEST_CRAWLER: fixture.clips }) };
    const clips = new Map(live.clips);
    for (const clip of setClips(animations.TEST_CRAWLER!)) clips.set(clip.id, clip);
    expect(() => validateContentIntegration(content, { ...live, models, animations, clips })).not.toThrow();
    // Without its model file the same record stops at boot, naming the file to write.
    expect(() => validateContentIntegration(content, { ...live, animations })).toThrow("content enemy TEST_CRAWLER: missing machine model build/machines/test-crawler.ts");
    // A used verb with no clip stops it, naming the clip to author.
    const bare = animations.TEST_CRAWLER!;
    expect(() => validateContentIntegration(content, { ...live, models, clips,
      animations: { ...animations, TEST_CRAWLER: { ...bare, actions: Object.fromEntries(Object.entries(bare.actions).filter(([name]) => name !== "LUNGE:release")) } } }))
      .toThrow("content enemy TEST_CRAWLER: missing animation release clip for LUNGE (releases.LUNGE in build/machines/test-crawler.ts)");

    const doc = generateMachine(crawler, fixture satisfies MachineModel);
    expect(doc.root).toBe("machine:TEST_CRAWLER");
    expect(doc.parts.length).toBeGreaterThan(3);
    new Animator(animations.TEST_CRAWLER!).update(1 / 60, {
      velocity: [0, 3], turn: 0, grounded: true, rise: 0, stance: "none", ready: true, charge: null, aim: null, brace: 1, at: [0, 0, 0], heading: 0,
    });
  });

  test("a model file is found by its name: the enemy id lower case with dashes, in the top level of build/machines/", () => {
    expect(modelFile("OLD_HOIST")).toBe("build/machines/old-hoist.ts");
    expect(modelId("old-hoist.ts")).toBe("OLD_HOIST");
    expect(isModelFile("old-hoist.ts") && !isModelFile("kit/files.ts") && !isModelFile("index.generated.ts")).toBe(true);
    // A tree with a model file more: the generated registry lists it with no edit to any list.
    const temp = mkdtempSync(join(tmpdir(), "machine-models-"));
    try {
      mkdirSync(join(temp, "build/machines/kit"), { recursive: true });
      for (const name of ["maintenance-drone.ts", "test-crawler.ts", "kit/pack.ts"]) writeFileSync(join(temp, "build/machines", name), "export const rig = 'CART';\n");
      const shapes = MACHINE_SHAPES_MODULE.render(temp), clips = MACHINE_CLIPS_MODULE.render(temp), builds = MACHINE_BUILDS_MODULE.render(temp);
      expect(shapes).toContain("TEST_CRAWLER: { rig: rig1, scale: scale1 },");
      expect(shapes).toContain("MAINTENANCE_DRONE: { rig: rig0, scale: scale0 },");
      expect(clips).toContain("TEST_CRAWLER: clips1,");
      expect(builds).toContain("MAINTENANCE_DRONE: { geometry: geometry0, contacts: contacts0 },");
      // Each module imports only what its readers use, so the client bundle shakes out the geometry.
      expect(shapes).not.toMatch(/geometry\d|clips\d/);
      expect(clips).not.toMatch(/geometry\d|rig\d/);
      expect(builds).not.toMatch(/clips\d|rig\d/);
      for (const text of [shapes, clips, builds]) expect(text).not.toContain("/pack\"");
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  test("a model file holds no runtime import but a sibling model and the dimensions, so every process can load it", () => {
    const transpiler = new Bun.Transpiler({ loader: "ts" });
    const models = [...files(join(ROOT, "build/machines")).filter(path => isModelFile(relative(join(ROOT, "build/machines"), path))),
      join(import.meta.dir, "fixture-machines/test-crawler.ts")];
    expect(models.length).toBeGreaterThan(8);
    for (const path of models)
      for (const { path: specifier } of transpiler.scanImports(readFileSync(path, "utf8")))
        expect(/^\.\/[a-z][a-z0-9-]*$/.test(specifier) || specifier.endsWith("/src/shared/machine-dimensions"), `${relative(ROOT, path)} imports ${specifier}`).toBe(true);
  });

  test("a variant plays its base's clips it does not replace", () => {
    expect(MODEL_SETS.MAGPIE!.actions.hit).not.toBe(MODEL_SETS.MAINTENANCE_DRONE!.actions.hit);
    expect(MODEL_SETS.MAGPIE!.actions.death!.clip).toBe(MODEL_SETS.MAINTENANCE_DRONE!.actions.death!.clip);
    expect(MODEL_SETS.MAGPIE!.actions.BURST).toBeDefined();
    expect(MODEL_SETS.MAINTENANCE_DRONE!.actions.BURST).toBeUndefined();
  });

  test("an auto verb's swing outlasts its strike, and it has a shot look exactly when its shot flies", () => {
    for (const [verb, entry] of Object.entries(ENEMY_VERBS)) {
      if (entry.kind !== "AUTO") continue;
      expect(entry.beat.seconds, verb).toBeGreaterThan(entry.beat.strike);
      expect(entry.shotSpeed > 0, verb).toBe("look" in entry);
    }
  });
});
