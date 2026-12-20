// The person pack: one shared skeleton wearing the one suit, and the held-tool roots. Every person draws the suit,
// each region tinted in the wearer's colours; NPC and crew loadouts never add geometry.
import { PERSON_ROOT } from "../../src/shared/person";
import type { AssetDocument } from "../core/mesh";
import { personDocuments } from "./catalog";

/** Every root of the pack. */
export function generatePerson(): AssetDocument[] {
  return personDocuments();
}

// bun build/person/person.ts: the suit's triangles and vertices per channel:family mesh.
if (import.meta.main) {
  const suit = personDocuments().find(document => document.root === PERSON_ROOT)!;
  let triangles = 0, vertices = 0;
  for (const { name, mesh } of suit.parts) {
    const t = mesh.indices.length / 3, v = mesh.positions.length / 3;
    triangles += t; vertices += v;
    console.log(`${name.padEnd(24)} ${String(t).padStart(6)} triangles ${String(v).padStart(6)} vertices`);
  }
  console.log(`${"total".padEnd(24)} ${String(triangles).padStart(6)} triangles ${String(vertices).padStart(6)} vertices`);
}
