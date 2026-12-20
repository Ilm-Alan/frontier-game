// Port Housekeeper: one of the old shipyard's housekeeping machines, still sweeping the ghost town's quarters sixty
// years after the last berth was let. The Maintenance Drone's body on the CART rig at 1.25×, in the yard's faded
// cyan with a chalk claw. It moves and fights on the drone's clips.
//
// The brief. The yard built the same little service robot the stations still run and painted its own cyan. Sixty years
// shut in took the chrome: every ear, band and hubcap is bare iron. What marks a housekeeper is its broom, a wide
// push broom across its nose that it has worn down to the block on the old streets. In play a captain sees a small
// cyan machine working along a row of dead cans, and then it turns.
//
// The broom rides the chassis under the bumper, ahead of the front tyres and below the claws' swing.
import { CLAMP_MOUTH } from "../../src/shared/machine-dimensions";
import { DRONE_CONTACTS, droneClips, droneParts, HEAD_ANCHOR } from "./maintenance-drone";
import type { MachinePart } from "./kit/geometry";
import type { GeometryKit, MachineGeometryOf } from "./kit/model";

function parts(kit: GeometryKit): MachinePart[] {
  const { box, rod } = kit;
  const out: MachinePart[] = droneParts(kit, "plain").map(part =>
    part.paint === "chrome" ? { ...part, paint: "iron" } : part.paint === "chalk" ? { ...part, paint: { swatch: "cyan", value: [0.2, 0.58] } } : part.paint === "ochre" ? { ...part, paint: "chalk" } : part);
  const add = (part: MachinePart) => out.push(part);
  // ---- the push broom (Chassis): two stays down from the bumper, the block across, its bristles worn short ----
  for (const [side, dx] of [["L", -1], ["R", 1]] as const)
    add({ name: `broom-stay.${side}`, bone: "Chassis", paint: "iron", on: "bumper", solid: rod([dx * 0.16, 0.3, 0.4], [dx * 0.2, 0.17, 0.52], 0.018, 6) });
  add({ name: "broom-block", bone: "Chassis", paint: "graphite", on: "broom-stay.L", solid: box([0.66, 0.06, 0.08], 0.015, [0, 0.16, 0.53]) });
  add({ name: "broom-bristles", bone: "Chassis", paint: "ochre", on: "broom-block", solid: box([0.62, 0.07, 0.06], 0.01, [0, 0.105, 0.535]) });
  return out;
}

export const rig = "CART";
export const scale = 1.25;
export const contacts = DRONE_CONTACTS;
export const clips = droneClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => parts(kit),
  anchors: {
    muzzle: { bone: "ToolFore.R", at: CLAMP_MOUTH },
    head: { bone: "BotHead", at: HEAD_ANCHOR },
  },
});
