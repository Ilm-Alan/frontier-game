// The machines pack: one document per enemy that is built on a model of its own (not an `Enemy.model` reuse, nor a
// person who fights, who wears the suit), in the order of content/enemies.ts, rooted at `machine:<ENEMY_ID>` and
// generated against its record and its model file, its hollows traced (build/bake/hollow.ts).
import { CONTENT } from "../../../src/shared/content";
import { MACHINE_MODELS } from "./models";
import { modelFile } from "./files";
import type { AssetDocument } from "../../core/mesh";
import { withHollows } from "../../bake/hollow";
import { generateMachine } from "./generate";

export function generateMachines(): AssetDocument[] {
  for (const id of Object.keys(MACHINE_MODELS))
    if (!CONTENT.enemies[id]) throw new Error(`${modelFile(id)} has no enemy ${id} in content/enemies.ts`);
  return Object.values(CONTENT.enemies).filter(enemy => !enemy.model && enemy.rig !== "PERSON").map(enemy => {
    const model = MACHINE_MODELS[enemy.id];
    if (!model) throw new Error(`enemy ${enemy.id}: missing machine model ${modelFile(enemy.id)}`);
    const doc = generateMachine(enemy, model);
    return { ...doc, parts: withHollows(doc.parts) };
  });
}
