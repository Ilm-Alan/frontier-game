// What the weapon generators read of content, for the `weapons` pack's key (build/core/pack-key.ts).
import type { PackReads } from "../../core/pack-key";
import { CONTENT } from "../../../src/shared/content";

/** The weapon type ids, in content order: which models the pack holds (build/weapons/kit/pack.ts). */
export const weaponReads = (): PackReads => ({ "CONTENT.weaponTypes": Object.keys(CONTENT.weaponTypes) });
