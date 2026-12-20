// Shift Boss: the machine that runs the old mine, in the hall at the gallery's far end where the tubs were loaded. A
// Tunnel Borer's body and clips at half again its size, with what marks it as the one in charge: the named machines'
// crest along its cab, and the shift lamp on a post behind it, the only light on any of the yard's borers still lit.
//
// The crest and the lamp ride the cab's dome behind the lamp bar, above everything the boom sweeps.
import { CAB } from "./industrial-cutter";
import type { MachinePart } from "./kit/geometry";
import type { GeometryKit, MachineGeometryOf } from "./kit/model";
import { BIT_POINT, BORER_CONTACTS, borerClips, borerParts } from "./rock-borer";

function parts(kit: GeometryKit): MachinePart[] {
  const { rod, rounded, sphere } = kit;
  const out: MachinePart[] = borerParts(kit, true);
  out.push({ name: "crest", bone: "Turret", paint: "iron", on: "cab-dome", solid: rounded([[0, 1.36, -0.22], [0, 1.47, 0], [0, 1.4, 0.2], [0, 1.3, 0.24]], 0.03, 12) });
  out.push({ name: "shift-post", bone: "Turret", paint: "iron", on: "cab-dome", solid: rod([0.14, 1.18, -0.14], [0.14, 1.56, -0.14], 0.016, 6) });
  out.push({ name: "shift-lamp", bone: "Turret", paint: { glow: "cell" }, on: "shift-post", solid: sphere(0.055, [0.14, 1.6, -0.14], 10) });
  return out;
}

export const rig = "HEAVY";
export const scale = 1.85;
export const contacts = BORER_CONTACTS;
export const clips = borerClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => parts(kit),
  anchors: {
    muzzle: { bone: "ToolHead", at: BIT_POINT },
    head: { bone: "Turret", at: CAB },
  },
});
