// Tunnel Borer: the shipyard's own borer, a generation before Brightline's, still cutting in the old mine's stopes.
// A Rock Borer's body and clips in the yard's chalk, its dig lamps dead and its flutes worn to bare iron
// (build/machines/rock-borer.ts `borerParts`, `old`).
import { CAB } from "./industrial-cutter";
import type { MachineGeometryOf } from "./kit/model";
import { BIT_POINT, BORER_CONTACTS, borerClips, borerParts } from "./rock-borer";

export const rig = "HEAVY";
export const scale = 1.25;
export const contacts = BORER_CONTACTS;
export const clips = borerClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => borerParts(kit, true),
  anchors: {
    muzzle: { bone: "ToolHead", at: BIT_POINT },
    head: { bone: "Turret", at: CAB },
  },
});
