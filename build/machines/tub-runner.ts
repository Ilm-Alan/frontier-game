// Tub Runner: the old mine's cart drone, still running ore down the gallery to a hall nobody empties. The Maintenance
// Drone's body on the CART rig at 1.3×, in the yard's faded cyan. It moves and fights on the drone's clips.
//
// The brief. The yard's service drone again, fitted for the mine: where a station's drone carries its glowing cell on
// its back, this one carries a tub, a steel pan heaped with regolith and strapped into the cell's cradle, and its
// light went up onto its head instead, a miner's lamp on the crown of its bubble, so in the gallery's dark a captain
// sees the lamp first. Sixty years under the floor took the chrome: every band, ear and hubcap is bare iron, and its
// pincer is hazard yellow, the one thing on it repainted.
//
// The tub rides the torso where the cell rode and the lamp the head above its bubble, where no other link passes.
import { CLAMP_MOUTH } from "../../src/shared/machine-dimensions";
import { DRONE_CONTACTS, droneClips, droneParts, HEAD_ANCHOR } from "./maintenance-drone";
import type { MachinePart } from "./kit/geometry";
import type { GeometryKit, MachineGeometryOf } from "./kit/model";

function parts(kit: GeometryKit): MachinePart[] {
  const { cylinder, roundedBox, sphere } = kit;
  const out: MachinePart[] = droneParts(kit, "plain").filter(part => !/^cell(-clamp-\d)?$/.test(part.name)).map(part =>
    part.paint === "chrome" ? { ...part, paint: "iron" } : part.paint === "chalk" ? { ...part, paint: { swatch: "cyan", value: [0.2, 0.58] } } : part.paint === "ochre" ? { ...part, paint: "hazard" } : part);
  const add = (part: MachinePart) => out.push(part);
  // ---- the tub (BotTorso): a steel pan in the cell's cradle, heaped, a strap over it ----
  add({ name: "tub", bone: "BotTorso", paint: "iron", on: "cell-cradle", solid: roundedBox([0.3, 0.17, 0.19], 0.03, [0, 0.77, -0.375]) });
  add({ name: "tub-load", bone: "BotTorso", paint: { swatch: "chalk", value: [0.3, 0.55] }, on: "tub", solid: sphere(0.1, [0, 0, 0], 10).scale([1.25, 0.55, 0.8]).translate([0, 0.865, -0.375]) });
  // ---- the miner's lamp (BotHead): a stub on the bubble's crown and its lit lens ----
  add({ name: "lamp-stub", bone: "BotHead", paint: "iron", on: "bubble", solid: cylinder(0.035, 0.05, 0.008, [0, 1.385, 0], "y", 8) });
  add({ name: "miner-lamp", bone: "BotHead", paint: { glow: "cell" }, on: "lamp-stub", solid: sphere(0.05, [0, 1.44, 0], 10) });
  return out;
}

export const rig = "CART";
export const scale = 1.3;
export const contacts = DRONE_CONTACTS;
export const clips = droneClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => parts(kit),
  anchors: {
    muzzle: { bone: "ToolFore.R", at: CLAMP_MOUTH },
    head: { bone: "BotHead", at: HEAD_ANCHOR },
  },
});
