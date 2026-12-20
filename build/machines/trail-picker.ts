// Trail Picker: one of the old shipyard's yard cranes, walked off its berth with the rest and hunting along the haul
// trail, where it hooks sacks off the haulers as they pass. The Old Hoist's body on the CRANE rig at 1.05×, in the
// yard's faded cyan where the Heart's crane is chalk and ochre. It moves and fights on the hoist's clips, keyed to its
// own scale: the thrown hook and the sweep, never the quake.
//
// The brief. The yard painted its cranes cyan and its boom chalk so a pilot saw the jib against the dock. Sixty years
// shut in a dead port took the chrome: every band, ear and joint is bare iron now, and the beacon is out. It has no
// crest; it is one of many. What it has picked rides with it: two haulers' sacks lashed on top of its counterweight,
// the smelter's yellow tags still on them. In play a captain sees a tall cyan crane walking alone beside the trail,
// its hook swinging empty and a pale load on its back.
//
// The sacks ride the cab on the counterweight, behind the gantry and above the legs, where the boom and the hook
// never come: hung in the hook they struck the knees whenever the cab slewed with the hook down.
import { FACE, HOIST_CONTACTS, hoistClips, hoistParts, HOOK } from "./old-hoist";
import type { MachinePart } from "./kit/geometry";
import type { GeometryKit, MachineClipsOf, MachineGeometryOf } from "./kit/model";

const SCALE = 1.05;

/**
 * A picker's parts. `named`: the one the crews call Longarm (build/machines/longarm.ts), which kept its crest, bare
 * iron now, and whose beacon still burns.
 */
export function pickerParts(kit: GeometryKit, named: boolean): MachinePart[] {
  const { box, dome, roundedBox } = kit;
  // What a named machine carries and a yard crane never had, and the beacon's dome, which is out.
  const GONE: Readonly<Record<string, true>> = named ? { beacon: true } : { crest: true, beacon: true };
  // The yard's cyan low on its ramp: at the ramp's bright end a machine sixty years unpainted read as new enamel.
  const out: MachinePart[] = hoistParts(kit).filter(part => !GONE[part.name]).map(part =>
    part.paint === "chrome" ? { ...part, paint: "iron" } : part.paint === "chalk" ? { ...part, paint: { swatch: "cyan", value: [0.2, 0.58] } } : part.paint === "ochre" ? { ...part, paint: "chalk" } : part);
  const add = (part: MachinePart) => out.push(part);
  // The beacon on the base the hoist's stood on: dark glass on a yard crane, lit on the named one.
  add({ name: "beacon", bone: "Cab", paint: named ? { glow: "cell" } : "visor", on: "beacon-base", solid: dome(0.075, 0.1, [0.24, 2.11, -0.06], "y", 12) });
  // ---- its pickings (Cab): two sacks lashed on top of the counterweight, their tags up ----
  for (const [k, [x, turn]] of ([[-0.26, -8], [0.27, 12]] as const).entries()) {
    add({ name: `sack-${k}`, bone: "Cab", paint: { swatch: "chalk", value: [0.5, 0.86] }, on: "counterweight", solid: roundedBox([0.5, 0.3, 0.4], 0.1, [0, 0, 0]).rotate([0, turn, 0]).translate([x, 1.99, -0.74]) });
    add({ name: `sack-tag-${k}`, bone: "Cab", paint: "ochre", on: `sack-${k}`, solid: box([0.16, 0.012, 0.18], 0.004, [x + 0.06, 2.143, -0.74]) });
  }
  add({ name: "lashing", bone: "Cab", paint: "rubber", on: "sack-0", solid: box([1.08, 0.016, 0.05], 0.005, [0, 2.146, -0.84]) });
  return out;
}

export const rig = "CRANE";
export const scale = SCALE;
export const contacts = HOIST_CONTACTS;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => pickerParts(kit, false),
  anchors: {
    muzzle: { bone: "Tool", at: HOOK },
    head: { bone: "Cab", at: FACE },
  },
});
export const clips: MachineClipsOf = kit => hoistClips(kit, "trail-picker", SCALE, 1.2);
