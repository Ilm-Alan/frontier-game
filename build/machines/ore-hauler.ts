// Ore Hauler: Brightline's freight walker, still carrying sacks up the haul trail to the old port and coming back for
// more. The Heavy Loader's body on the WALKER rig at 1.35×, painted the company's yellow with its arms, carriage and
// fork in graphite, a load of tagged sacks on its fork. It moves and fights on the loader's clips, keyed to its own
// scale, and it has the loader's charge as well as its shove and slam.
//
// The brief. The company bought the same heavy-lift walker the stations use and painted it to be seen across the
// floor. What marks a hauler is its load: three ore sacks stacked on the tines against the backrest, each with the
// smelter's yellow tag on its top, lashed down with one strap. In play a captain sees a yellow walker with a pale
// stack held out in front of it, one after another up the trail.
//
// The sacks ride the fork between the forearms and ahead of the carriage, where nothing else comes: the fork only
// turns about its wrist pins, so the stack swings up and away from the body with it.
import type { Vec3 } from "../core/types";
import { FACE, FORK_TIPS, LOADER_CONTACTS, loaderClips, loaderParts } from "./heavy-loader";
import type { MachinePart } from "./kit/geometry";
import type { GeometryKit, MachineClipsOf, MachineGeometryOf } from "./kit/model";

const SCALE = 1.35;
/** The sacks on the fork, the pair on the tines and the one across them: each its middle (before scale). */
const SACKS: readonly Vec3[] = [[0, 0.64, 1.2], [0, 0.62, 1.58], [0, 0.92, 1.38]];

/**
 * A hauler's parts. `lead`: the one at the head of the line (build/machines/leadfoot.ts), the named machines' crest on
 * its dome and the way bell the others follow hung from its shoulder.
 */
export function haulerParts(kit: GeometryKit, lead: boolean): MachinePart[] {
  const { box, cylinder, lathe, rod, rounded, roundedBox } = kit;
  const out: MachinePart[] = loaderParts(kit, "graphite").map(part => part.paint === "chalk" ? { ...part, paint: "ochre" } : part);
  const add = (part: MachinePart) => out.push(part);

  // ---- the load (Tool): three sacks on the tines, their tags, and the strap over them ----
  for (const [k, at] of SACKS.entries()) {
    add({ name: `sack-${k}`, bone: "Tool", paint: { swatch: "chalk", value: [0.5, 0.86] }, on: k < 2 ? "tine.L" : "sack-0", solid: roundedBox(k < 2 ? [0.68, 0.3, 0.38] : [0.6, 0.28, 0.42], 0.1, at) });
    add({ name: `sack-tag-${k}`, bone: "Tool", paint: "ochre", on: `sack-${k}`, solid: box([0.16, 0.012, 0.18], 0.004, [at[0] + 0.12, at[1] + (k < 2 ? 0.15 : 0.14), at[2]]) });
  }
  add({ name: "load-strap", bone: "Tool", paint: "rubber", on: "sack-2",
    solid: box([0.66, 0.02, 0.06], 0.006, [0, 1.065, 1.38]).add(box([0.02, 0.52, 0.05], 0.006, [-0.31, 0.81, 1.38])).add(box([0.02, 0.52, 0.05], 0.006, [0.31, 0.81, 1.38])) });

  if (lead) {
    // The crest along the dome, and the bell on its bracket behind the right shoulder, clear of the arm's swing.
    add({ name: "crest", bone: "Cab", paint: "chrome", on: "head-dome", solid: rounded([[0, 2.44, -0.2], [0, 2.56, 0.0], [0, 2.5, 0.2], [0, 2.4, 0.26]], 0.03, 12) });
    add({ name: "bell-bracket", bone: "Cab", paint: "iron", on: "shoulder.R", solid: rod([-0.54, 1.82, -0.1], [-0.72, 2.13, -0.26], 0.022, 8) });
    add({ name: "bell", bone: "Cab", paint: "brass", on: "bell-bracket", solid: lathe([[0, 0], [0.11, 0], [0.105, 0.03], [0.07, 0.12], [0.045, 0.17], [0, 0.2]], [-0.72, 1.93, -0.26], "y", 14) });
    add({ name: "bell-clapper", bone: "Cab", paint: "iron", on: "bell", solid: cylinder(0.022, 0.07, 0.008, [-0.72, 1.92, -0.26], "y", 8) });
  }
  return out;
}

export const rig = "WALKER";
export const scale = SCALE;
export const contacts = LOADER_CONTACTS;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => haulerParts(kit, false),
  anchors: {
    muzzle: { bone: "Tool", at: FORK_TIPS },
    head: { bone: "Cab", at: FACE },
  },
});
export const clips: MachineClipsOf = kit => loaderClips(kit, "ore-hauler", SCALE);
