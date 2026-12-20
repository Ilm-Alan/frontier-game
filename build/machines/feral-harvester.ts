// Feral Harvester: the farm's reaper gone wild in the rows on Tycho's east floor. It moves and fights on the cutter's
// clips.
//
// The brief. The co-op bought workshop cutters second-hand and made farm machines of them: the same tracked body with
// its turret cab, the saw on its boom set to reap a row, the funnel on its back catching what it cuts. Farm work added
// a tractor's upright exhaust stack with a rain flap beside the cab, two row lamps on a bar over the eye, a hoop guard
// to keep stalks off the lens, and an unloading spout out of the hopper. It was painted the co-op's green. Three months
// feral, its bright trim has gone to bare iron and its hopper rides heaped with chaff it never unloads.
//
// Everything added rides the turret or the hopper, where the boom never comes: the boom works in planes on the
// machine's left, so the stack stands on the cab's right; the lamps and the guard keep inside the boom's planes; the
// spout swings with the hopper behind. Nothing is added to the deck, which the saw passes over as the turret slews.
import { HEAVY_DRUM as DRUM } from "../../src/shared/machine-dimensions";
import type { MachinePart } from "./kit/geometry";
import { CAB, CUTTER_CONTACTS, cutterClips, heavyParts, SAW_MOUTH } from "./industrial-cutter";
import type { GeometryKit, MachineGeometryOf } from "./kit/model";

/**
 * A harvester's parts. `shearer`: the farm's shearing machine (build/machines/threshing-jack.ts), a saw on each side
 * and the named machines' crest; its second boom works where the stack and the spout would stand, so it has neither.
 */
export function harvesterParts(kit: GeometryKit, shearer: boolean): MachinePart[] {
  const { band, box, cylinder, dome, manifold, ring, ringSites, rod, rounded, studs } = kit;
  // What three months outdoors did to the cutter's bright trim.
  const IRON: Readonly<Record<string, true>> = { "deck-band": true, bumper: true, "cab-band": true, "cab-skirt": true, "hubcap.L": true, "hubcap.R": true, "hopper-rim": true };
  const out: MachinePart[] = heavyParts(kit, { twin: shearer, crest: shearer }).map(part =>
    IRON[part.name] ? { ...part, paint: "iron" } : part.paint === "chalk" ? { ...part, paint: "sage" } : part);
  const add = (part: MachinePart) => out.push(part);

  // ---- the stack: out of the cab's right side, up past the dome, a heat shield round it and a rain flap on top ----
  if (!shearer) {
    add({ name: "stack-elbow", bone: "Turret", paint: "iron", on: "cab", solid: rounded([[0.2, 1.02, -0.2], [0.4, 1.07, -0.2]], 0.045, 10) });
    add({ name: "stack", bone: "Turret", paint: "iron", on: "stack-elbow", solid: cylinder(0.04, 0.74, 0.008, [0.4, 1.42, -0.2], "y", 10) });
    add({ name: "stack-shield", bone: "Turret", paint: "graphite", on: "stack", solid: ring(0.036, 0.062, 0.32, 0.006, [0.4, 1.36, -0.2], "y", 10) });
    add({ name: "stack-flap", bone: "Turret", paint: "brass", on: "stack", solid: box([0.11, 0.014, 0.11], 0.004, [0.415, 1.795, -0.2], [0, 0, 22]) });
  }

  // ---- the row lamps on their bar over the eye, and the hoop that keeps stalks off the lens ----
  add({ name: "lamp-bar", bone: "Turret", paint: "iron", on: "cab-dome", solid: rod([-0.2, 1.325, 0.2], [0.2, 1.325, 0.2], 0.018, 8) });
  for (const [side, dx] of [["L", 1], ["R", -1]] as const) {
    add({ name: `row-lamp.${side}`, bone: "Turret", paint: "brass", on: "lamp-bar", solid: cylinder(0.055, 0.08, 0.012, [dx * 0.14, 1.35, 0.225], "z", 10) });
    add({ name: `row-lens.${side}`, bone: "Turret", paint: { glow: "cell" }, on: `row-lamp.${side}`, solid: dome(0.045, 0.02, [dx * 0.14, 1.35, 0.262], "z", 10) });
  }
  add({
    name: "eye-guard", bone: "Turret", paint: "iron", on: "cab",
    solid: manifold().Manifold.union([band(0.155, 0.012, [0, CAB[1] + 0.02, 0.425], "z", 16),
      ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([sx, sy]) => rod([sx! * 0.11, CAB[1] + 0.02 + sy! * 0.11, 0.425], [sx! * 0.13, CAB[1] + 0.02 + sy! * 0.13, 0.3], 0.011, 6))]),
  });

  // ---- the hopper: heaped with chaff (the shearer's with wool), its unloading spout out over the right rear ----
  add({ name: "chaff", bone: "Hopper", paint: shearer ? "chalk" : "ochre", on: "hopper", solid: dome(0.18, shearer ? 0.16 : 0.09, [0, 1.085, -0.57], "y", 10, 2) });
  if (!shearer) {
    add({ name: "spout", bone: "Hopper", paint: "iron", on: "hopper", solid: rod([0.13, 1.02, -0.68], [0.34, 1.28, -0.93], 0.04, 10) });
    add({ name: "spout-lip", bone: "Hopper", paint: "brass", on: "spout", solid: ring(0.03, 0.052, 0.04, 0.008, [0.34, 1.28, -0.93], "y", 10) });
  }

  // ---- lug nuts on both hubs, outside the mudguards' width ----
  for (const [side, dx] of [["L", 1], ["R", -1]] as const)
    add({
      name: `lugs.${side}`, bone: `Track.${side}`, paint: "brass", on: `hubcap.${side}`,
      solid: studs(ringSites(0.06, 6, [dx * (DRUM.x + DRUM.width / 2 + 0.062), DRUM.y, 0], "x", dx > 0 ? 1 : -1), 0.034, 0.016),
    });
  return out;
}

export const rig = "HEAVY";
export const scale = 1.25;
export const contacts = CUTTER_CONTACTS;
export const clips = cutterClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => harvesterParts(kit, false),
  anchors: {
    muzzle: { bone: "ToolHead", at: SAW_MOUTH },
    head: { bone: "Turret", at: CAB },
  },
});
