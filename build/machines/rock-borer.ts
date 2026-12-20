// Rock Borer: Brightline's dig machine, turned with the rest and still boring at the terraces in the Dark. It moves
// and fights on the Shears' clips, the cutter's with a lunge, its bit turning where their saw does.
//
// The brief. Brightline bought the same tracked workshop body the farm did and built a face drill on it: the boom
// carries a gearbox across to the machine's centre line and a rock bit turns on it, point forward, a steel cone with
// three painted flutes so a miner can see from the cab that it is turning. A dozer blade across the nose pushes
// spoil off the bench in place of the bumper, and the funnel on its back takes the cuttings. It works in the
// crater wall's shadow, so the cab carries two dig lamps on a bar over the eye and the company painted all of it
// yellow, to be found in the dark. Its bright trim has gone to bare iron under the dust.
//
// Everything added keeps where the saw's parts kept: the gearbox and the bit ride the boom ahead of the fenders, in
// the saw's own sweep, and the blade hangs below it on the hull. The lamps ride the cab inside the boom's planes.
import type { MachineClips } from "../../src/client/anim/machines/common";
import type { Vec3 } from "../core/types";
import { CAB, CUTTER_CONTACTS, heavyParts, SAW_PIVOT, WRIST } from "./industrial-cutter";
import type { MachinePart } from "./kit/geometry";
import type { ClipKit, GeometryKit, MachineClipsOf, MachineGeometryOf } from "./kit/model";
import { clips as shearsClips } from "./shears";

const RIG = "HEAVY";
/** The bit: a cone from its collar's face to its point along +z, on the Saw bone's pivot. */
const BIT = { from: SAW_PIVOT[2] + 0.17, length: 0.42, radius: 0.17 } as const;
/** The bit's point (before scale): where its lunge comes from. */
export const BIT_POINT: Vec3 = [0, SAW_PIVOT[1], BIT.from + BIT.length];

/**
 * A borer's parts. `old`: the shipyard's own, a generation before Brightline's (the old mine's machines), in the
 * yard's chalk with its lamps dead.
 */
export function borerParts(kit: GeometryKit, old: boolean): MachinePart[] {
  const { band, box, cylinder, dome, drum, lathe, rod, rounded } = kit;
  // The saw and all that carried it, the bumper the blade replaces, and the antennae the lamp bar stands in for.
  const GONE = /^(arbor|spindle|saw-hub|saw|guard-stay|guard|antenna|antenna-tip)\.|^bumper$/;
  const IRON: Readonly<Record<string, true>> = { "deck-band": true, "cab-band": true, "cab-skirt": true, "hubcap.L": true, "hubcap.R": true, "hopper-rim": true, "ear.L": true, "ear.R": true };
  const body = old ? "chalk" : "ochre";
  const out: MachinePart[] = heavyParts(kit, { twin: false, crest: false }).filter(part => !GONE.test(part.name)).map(part =>
    IRON[part.name] ? { ...part, paint: "iron" } : part.name === "hopper" ? { ...part, paint: "graphite" } : part.paint === "chalk" ? { ...part, paint: body } : part);
  const add = (part: MachinePart) => out.push(part);
  const [, ay, az] = SAW_PIVOT;

  // ---- the gearbox: a yoke from the boom's wrist across to the centre line, the drive in its hazard drum ----
  add({ name: "yoke", bone: "ToolHead", paint: "graphite", on: "wrist.L", solid: rounded([WRIST, [-0.1, ay + 0.01, az - 0.03]], 0.055, 12) });
  add({ name: "gearbox", bone: "ToolHead", paint: "hazard", on: "yoke", solid: drum(0.135, 0.2, 0.03, [0, ay, az - 0.02], "z", 14) });
  add({ name: "gearbox-band", bone: "ToolHead", paint: "iron", on: "gearbox", solid: band(0.128, 0.018, [0, ay, az + 0.045], "z", 14) });
  // ---- the bit (Saw): a collar on the gearbox's face, the steel cone, and three flutes wound round it ----
  add({ name: "collar", bone: "Saw", paint: body, on: "gearbox", solid: drum(0.105, 0.12, 0.02, [0, ay, az + 0.125], "z", 12) });
  add({ name: "bit", bone: "Saw", paint: "iron", on: "collar", solid: lathe([[0, 0], [BIT.radius - 0.02, 0], [BIT.radius, 0.04], [0.04, BIT.length - 0.03], [0, BIT.length]], [0, ay, BIT.from], "z", 14) });
  const cone = (h: number) => BIT.radius + (0.04 - BIT.radius) * Math.max(0, h - 0.04) / (BIT.length - 0.07);
  for (let k = 0; k < 3; k++) {
    const flute: Vec3[] = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6, h = 0.03 + t * (BIT.length - 0.08), a = (2 * Math.PI * k) / 3 + t * 2.4, r = cone(h) - 0.004;
      flute.push([Math.cos(a) * r, ay + Math.sin(a) * r, BIT.from + h]);
    }
    add({ name: `flute-${k}`, bone: "Saw", paint: old ? "iron" : "terracotta", on: "bit", solid: kit.manifold().Manifold.union(flute.slice(1).map((point, i) => rounded([flute[i]!, point], 0.02, 6))) });
  }

  // ---- the blade: across the nose on two push arms, its edge an iron strip ----
  for (const [side, dx] of [["L", 1], ["R", -1]] as const)
    add({ name: `push-arm.${side}`, bone: "Chassis", paint: "graphite", on: "belly", solid: rounded([[dx * 0.3, 0.4, 0.52], [dx * 0.3, 0.33, 0.7]], 0.045, 8) });
  add({ name: "blade", bone: "Chassis", paint: body, on: "push-arm.L", solid: box([1.3, 0.3, 0.07], 0.02, [0, 0.31, 0.73], [-10, 0, 0]) });
  add({ name: "blade-edge", bone: "Chassis", paint: "iron", on: "blade", solid: box([1.32, 0.05, 0.05], 0.012, [0, 0.165, 0.765], [-10, 0, 0]) });
  add({ name: "blade-stripe", bone: "Chassis", paint: "hazard", on: "blade", solid: box([1.1, 0.08, 0.02], 0.006, [0, 0.4, 0.752], [-10, 0, 0]) });

  // ---- the dig lamps on their bar over the eye, lit on Brightline's and dead on the yard's ----
  add({ name: "lamp-bar", bone: "Turret", paint: "iron", on: "cab-dome", solid: rod([-0.24, 1.325, 0.2], [0.24, 1.325, 0.2], 0.02, 8) });
  for (const [side, dx] of [["L", 1], ["R", -1]] as const) {
    add({ name: `dig-lamp.${side}`, bone: "Turret", paint: "graphite", on: "lamp-bar", solid: cylinder(0.075, 0.09, 0.014, [dx * 0.16, 1.36, 0.225], "z", 12) });
    add({ name: `dig-lens.${side}`, bone: "Turret", paint: old ? "visor" : { glow: "cell" }, on: `dig-lamp.${side}`, solid: dome(0.062, 0.024, [dx * 0.16, 1.36, 0.266], "z", 12) });
  }
  return out;
}

/** The yoke turns in the wrist at the forearm's end as the saw's arbor did; the bit turns on the gearbox's face, as the saw turned on its spindle. */
export const BORER_CONTACTS: readonly (readonly [string, string])[] = [...CUTTER_CONTACTS, ["yoke", "fore.*"], ["collar", "gearbox"]];

const built = new WeakMap<ClipKit, MachineClips>();
/** A borer's clips, built once: the Shears', with the bit turning about its own length where the saw turned across. */
export const borerClips: MachineClipsOf = kit => {
  let made = built.get(kit);
  if (!made) {
    const shears = shearsClips(kit), tracks = shears.spins![0]!;
    built.set(kit, made = { ...shears, spins: [tracks, { clip: kit.spin("rock-borer/bit", RIG, { Saw: [0, 0, 1] }, kit.TAU / 45), per: "second", curve: "saw" }] });
  }
  return made;
};

export const rig = RIG;
export const scale = 1.25;
export const contacts = BORER_CONTACTS;
export const clips = borerClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => borerParts(kit, false),
  anchors: {
    muzzle: { bone: "ToolHead", at: BIT_POINT },
    head: { bone: "Turret", at: CAB },
  },
});
