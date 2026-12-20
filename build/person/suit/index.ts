// The one person model, the suit: every player, NPC and crew member wears it, each region in the
// look worn in its slot (src/shared/suit.ts). Its cloth (body.ts: the torso and legs as one loft, the arms, the neck),
// what it wears over the cloth (gear.ts) and the helmet with its collar (helmet.ts).
import { metalFacets } from "../paint";
import type { Piece } from "../kit";
import { bodyCloth } from "./body";
import { gear } from "./gear";
import { helmet } from "./helmet";

/** The one person model's pieces. */
export function suitPieces(): Piece[] {
  const pieces = [...bodyCloth(), ...gear(), ...helmet()];
  for (const piece of pieces) metalFacets(piece);
  return pieces;
}
