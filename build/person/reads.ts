// What the person generator reads of content, for the `person` pack's key (build/core/pack-key.ts).
import type { PackReads } from "../core/pack-key";
import { GAME_PALETTE } from "../../content/palette";
import { PERSON_PAINTS } from "../../content/person-paints";

export const personReads = (): PackReads => ({ GAME_PALETTE, PERSON_PAINTS });
