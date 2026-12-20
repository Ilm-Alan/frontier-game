// generatePets: the `pets` pack, one skinned root per pet (src/shared/pet-rig.ts PET_ROOTS; content PET presets'
// `model`; skin.ts): Biscuit and Waffles by breed on the dogs' rig (dog.ts), Marshmallow the Bichon on it in her own
// soft volumes (bichon.ts), and the cats, Mochi and Meatloaf, on theirs in their own coats (cat.ts).
import type { AssetDocument } from "../core/mesh";
import { generateBichon } from "./bichon";
import { generateCats, MEATLOAF, MOCHI } from "./cat";
import { BEAGLE, CORGI, generateDog } from "./dog";

export function generatePets(): AssetDocument[] {
  return [generateDog(CORGI), generateDog(BEAGLE), generateBichon(), ...generateCats([MOCHI, MEATLOAF])];
}
