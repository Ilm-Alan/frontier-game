// A weapon type's model data (root, muzzle), read from its model file (build/weapons/<type>.ts).
import { modelFile } from "../../build/weapons/kit/files";
import type { WeaponData } from "../../build/weapons/kit/model";
import { WEAPON_MODELS } from "./weapon-models";

export { WEAPON_MODELS, modelFile };

function weaponDataOf(typeId: string, models: Readonly<Record<string, WeaponData>> = WEAPON_MODELS): WeaponData {
  const data = models[typeId];
  if (!data) throw new RangeError(`weapon type ${typeId}: missing weapon model ${modelFile(typeId)}`);
  return data;
}

/** The pack root of a weapon type's model (`weapon:<NAME>`); throws for a type whose model file has none. */
export function weaponRoot(typeId: string, models: Readonly<Record<string, WeaponData>> = WEAPON_MODELS): string {
  const root = weaponDataOf(typeId, models).root;
  if (!root) throw new RangeError(`weapon type ${typeId}: ${modelFile(typeId)} exports no root`);
  return root;
}
