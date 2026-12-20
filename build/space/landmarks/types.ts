import type { Part } from "../../core/mesh";
import type { LandmarkKit } from "./kit";

/** Asset-only construction. Runtime structure and collision live in shared/landmarks. */
export interface LandmarkDefinition {
  generate(kit: LandmarkKit): Part[];
  /** Its moving parts (shared/station-motion.ts), each built where it rests in the landmark's own axes and left out of `generate`. */
  movers?(kit: LandmarkKit): { id: string; parts: Part[] }[];
}
