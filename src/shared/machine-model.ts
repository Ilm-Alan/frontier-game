// A machine model's rig and scale, read from its model file (build/machines/<enemy>.ts); a model is found by the enemy it is
// built for, else the enemy whose model it reuses (`Enemy.model`).
import { modelFile } from "../../build/machines/kit/files";
import type { MachineShape } from "../../build/machines/kit/model";
import type { Enemy } from "./content";
import { MACHINE_SHAPES } from "./machine-models";

/** The id of the model that draws `enemy`: its own, or the one it reuses. */
export const modelIdOf = (enemy: Pick<Enemy, "id" | "model">): string => enemy.model ?? enemy.id;

export function machineShapeOf(enemy: Pick<Enemy, "id" | "model">, shapes: Readonly<Record<string, MachineShape>> = MACHINE_SHAPES): MachineShape {
  const id = modelIdOf(enemy), shape = shapes[id];
  if (!shape) throw new RangeError(`enemy ${enemy.id}: missing machine model ${modelFile(id)}`);
  return shape;
}

/** An enemy's model's uniform scale. */
export const machineScale = (enemy: Pick<Enemy, "id" | "model">): number => machineShapeOf(enemy).scale;
