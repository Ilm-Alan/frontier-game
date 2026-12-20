// Claim Guard: Brightline's watch drone, posted along the old claim line in the Dark and turned with the rest. On the
// HOVER rig. It moves on the welder's clips and fights with its own: an arc thrown from its lamp at range, and a lash
// of current straight down a line.
//
// The brief. A company buys a guard to be seen. Brightline hung a searchlight under a lantern: an upright enamel can
// between two side rotors, a miner's yellow hard hat for a cap, a hazard band round its waist and a dark visor with
// one eye. The lamp is the biggest thing on it, a flared reflector on a hinge under the chin, lit day and night since
// there is no day where it works, and the arc it throws leaves from the lamp's rim. A battery box rides its back on
// brass terminals. Its two arms are prods, rubber grips and brass tips, for moving a trespasser on. In the Dark a
// captain sees the lamp first, a long way off, and the yellow hat under it when it turns.
//
// The lamp hangs where the welder's torch hangs and is no thicker than the torch behind its flare, so it lifts and
// dips clear of the can; the prods swing on the welder's hip balls, outboard of the flare. The can is narrower than
// the welder's ball, which leaves the rotors room at its sides on the rig's own fan axes.
import type { Frame } from "../../src/client/anim/clip";
import type { MachineClips } from "../../src/client/anim/machines/common";
import type { Vec3 } from "../core/types";
import type { MachinePart } from "./kit/geometry";
import type { ClipKit, GeometryKit, MachineClipsOf, MachineGeometryOf } from "./kit/model";
import { CHARGED, HINGE, HIP, RELEASED, REST, welderClips } from "./welding-drone";

const RIG = "HOVER";
const SIDES = [["L", 1], ["R", -1]] as const;
/** Rotor centres on RIGS.HOVER's Fan axes, level with the can's waist. */
const FAN = { x: 0.38, y: 0.8, outer: 0.165, inner: 0.125, depth: 0.08 } as const;
/** The can: its foot, its radius through the waist and its shoulder's height. */
const CAN = { foot: 0.58, radius: 0.19, shoulder: 0.9 } as const;
const LAMP_Y = HINGE[1];
/** The lamp's rim, where its arcs leave, and its face (before scale): a variant's anchors. */
export const MUZZLE: Vec3 = [0, LAMP_Y, 0.53];
export const FACE: Vec3 = [0, 0.85, 0.19];

/** A guard's parts. `mast`: the relay mast's own sentry (build/machines/mast-sentry.ts), in the old yard's chalk and cyan, its hat a plain cap. */
export function guardParts(kit: GeometryKit, mast: boolean): MachinePart[] {
  const { band, box, cylinder, dome, drum, eye, lathe, ring, rod, rounded, roundedBox, sphere } = kit;
  const out: MachinePart[] = [];
  const add = (part: MachinePart) => out.push(part);
  const hat = mast ? "cyan" : "ochre";

  // ---- the can (Body): enamel between a graphite foot and the hat, a hazard band at the waist, the battery box on its back ----
  add({ name: "can", bone: "Body", paint: "chalk", solid: lathe([[0, 0], [0.11, 0], [0.17, 0.05], [CAN.radius, 0.13], [CAN.radius, CAN.shoulder - CAN.foot], [0.16, 0.38], [0, 0.4]], [0, CAN.foot, 0], "y", 16) });
  add({ name: "foot", bone: "Body", paint: "graphite", on: "can", solid: dome(0.13, 0.05, [0, CAN.foot + 0.012, 0], "-y", 12) });
  add({ name: "waist", bone: "Body", paint: mast ? "graphite" : "hazard", on: "can", solid: ring(CAN.radius - 0.012, CAN.radius + 0.012, 0.06, 0.008, [0, 0.745, 0], "y", 16) });
  add({ name: "hat", bone: "Body", paint: hat, on: "can", solid: dome(CAN.radius + 0.015, 0.15, [0, CAN.shoulder - 0.01, 0], "y", 16, 5) });
  add({ name: "hat-brim", bone: "Body", paint: hat, on: "hat", solid: lathe([[0, 0], [CAN.radius + 0.06, 0], [CAN.radius + 0.065, 0.012], [CAN.radius, 0.03], [0, 0.03]], [0, CAN.shoulder - 0.02, 0], "y", 16) });
  add({ name: "hat-rib", bone: "Body", paint: hat, on: "hat", solid: rounded([[0, CAN.shoulder + 0.02, -0.19], [0, CAN.shoulder + 0.145, -0.06], [0, CAN.shoulder + 0.145, 0.06], [0, CAN.shoulder + 0.02, 0.19]], 0.022, 10) });
  add({ name: "battery", bone: "Body", paint: "graphite", on: "can", solid: roundedBox([0.22, 0.2, 0.1], 0.025, [0, 0.76, -0.215]) });
  for (const [side, dx] of SIDES)
    add({ name: `terminal.${side}`, bone: "Body", paint: "brass", on: "battery", solid: cylinder(0.022, 0.05, 0.006, [dx * 0.06, 0.875, -0.225], "y", 8) });
  add({ name: "antenna", bone: "Body", paint: "iron", on: "hat", solid: rod([-0.07, CAN.shoulder + 0.1, -0.1], [-0.1, CAN.shoulder + 0.42, -0.17], 0.009, 8) });
  add({ name: "antenna-tip", bone: "Body", paint: "terracotta", on: "antenna", solid: sphere(0.026, [-0.1, CAN.shoulder + 0.43, -0.17], 12) });

  // ---- rotors (Body pylons and ducts, Fan hubs and blades): one each side at the waist ----
  for (const [side, dx] of SIDES) {
    add({ name: `pylon.${side}`, bone: "Body", paint: "graphite", on: "can", solid: box([0.09, 0.05, 0.11], 0.014, [dx * (CAN.radius + 0.025), FAN.y, 0]) });
    add({ name: `duct.${side}`, bone: "Body", paint: hat, on: `pylon.${side}`, solid: ring(FAN.inner, FAN.outer, FAN.depth, 0.015, [dx * FAN.x, FAN.y, 0], "y", 14) });
    add({ name: `lip.${side}`, bone: "Body", paint: "iron", on: `duct.${side}`, solid: band(FAN.outer - 0.005, 0.013, [dx * FAN.x, FAN.y + FAN.depth / 2, 0], "y", 14) });
    add({ name: `spar.${side}`, bone: "Body", paint: "graphite", on: `duct.${side}`, solid: box([2 * FAN.outer - 0.02, 0.025, 0.035], 0.01, [dx * FAN.x, FAN.y - 0.02, 0]) });
    add({ name: `hub.${side}`, bone: `Fan.${side}`, paint: "iron", on: `spar.${side}`, solid: dome(0.036, 0.04, [dx * FAN.x, FAN.y - 0.015, 0], "y", 12) });
    add({ name: `blades.${side}`, bone: `Fan.${side}`, paint: "graphite", on: `hub.${side}`,
      solid: box([2 * FAN.inner - 0.03, 0.014, 0.045], 0.006, [dx * FAN.x, FAN.y + 0.005, 0], [0, 45, 0])
        .add(box([2 * FAN.inner - 0.03, 0.014, 0.045], 0.006, [dx * FAN.x, FAN.y + 0.005, 0], [0, -45, 0])) });
  }

  // ---- the face (Body): a dark visor wrapped on the can under the hat's brim, the one eye in it ----
  add({ name: "mask", bone: "Body", paint: "visor", on: "can",
    solid: cylinder(CAN.radius + 0.014, 0.13, 0.01, [0, FACE[1], 0], "y", 32).intersect(roundedBox([0.3, 0.2, 0.3], 0.04, [0, FACE[1], 0.17])) });
  out.push(...eye("eye", "Body", "mask", [FACE[0], FACE[1], FACE[2] + 0.002], 0.055, "z"));

  // ---- prods (Arm.L, Arm.R): each on a hip ball in the can's foot, a rubber grip and a brass tip ----
  for (const [side, dx] of SIDES) {
    add({ name: `hip.${side}`, bone: `Arm.${side}`, paint: "iron", on: "can", solid: sphere(0.034, [dx * HIP.x, HIP.y, HIP.z], 16) });
    add({ name: `prod.${side}`, bone: `Arm.${side}`, paint: "rubber", on: `hip.${side}`, solid: rod([dx * 0.14, 0.615, 0.115], [dx * 0.2, 0.52, 0.21], 0.02, 10) });
    add({ name: `prod-tip.${side}`, bone: `Arm.${side}`, paint: "brass", on: `prod.${side}`, solid: rounded([[dx * 0.2, 0.52, 0.21], [dx * 0.225, 0.48, 0.25]], 0.014, 8) });
  }

  // ---- the lamp (Tool): a chin bracket on the can, the hinge drum, a narrow neck and the flared reflector, its lens lit ----
  add({ name: "chin", bone: "Body", paint: "graphite", on: "can", solid: roundedBox([0.11, 0.07, 0.1], 0.02, [0, LAMP_Y + 0.01, 0.155]) });
  add({ name: "lamp-mount", bone: "Tool", paint: "graphite", on: "chin", solid: drum(0.055, 0.13, 0.02, HINGE, "x") });
  add({ name: "lamp", bone: "Tool", paint: hat, on: "lamp-mount", solid: lathe([[0, 0], [0.048, 0], [0.052, 0.08], [0.115, 0.17], [0.125, 0.25], [0, 0.25]], [0, LAMP_Y, 0.27], "z", 16) });
  add({ name: "lamp-bezel", bone: "Tool", paint: "iron", on: "lamp", solid: band(0.12, 0.014, [0, LAMP_Y, 0.515], "z", 16) });
  add({ name: "lens", bone: "Tool", paint: { glow: "cell" }, on: "lamp", solid: dome(0.108, 0.03, [0, LAMP_Y, 0.512], "z", 16) });
  return out;
}

/** Part pairs that touch by design: the lamp's hinge drum seated in its chin bracket and against the can, each prod's hip ball in the can's foot, the fan hubs on their spars. */
export const GUARD_CONTACTS: readonly (readonly [string, string])[] = [
  ["lamp-mount", "chin"], ["lamp-mount", "can"], ["hip.*", "can"], ["hip.*", "foot"], ["hub.*", "spar.*"],
];

// ---- clips: the welder's, with the guard's own two attacks -------------------------------------------------------------
/** The lash: it rears back and up with the lamp lifted and the prods tucked, then drops its nose and throws the arc down the line. */
const LASH_WIND: Frame = { Body: [-0.24, 0, 0], Tool: [-0.34, 0, 0], "Arm.L": [-0.3, 0, 0], "Arm.R": [-0.3, 0, 0], $root: [0, 0.1, -0.08] };
const LASH: Frame = { Body: [0.14, 0, 0], Tool: [0.12, 0, 0], "Arm.L": [0.3, 0, 0], "Arm.R": [0.3, 0, 0], $root: [0, -0.02, 0.1] };

const built = new WeakMap<ClipKit, MachineClips>();
/** A guard's clips, built once: the mast's sentry plays the very same clips. */
export const guardClips: MachineClipsOf = kit => {
  let made = built.get(kit);
  if (!made) built.set(kit, made = author(kit));
  return made;
};
const author: MachineClipsOf = kit => {
  const { release, swing, windup } = kit, welder = welderClips(kit), P = "claim-guard";
  return {
    ...welder,
    windups: { ...welder.windups, LASH: windup(`${P}/lash`, RIG, REST, LASH_WIND, LASH, CHARGED) },
    releases: { ...welder.releases, LASH: release(`${P}/lash-release`, RIG, REST, LASH, () => ({}), RELEASED) },
    swings: {
      ...welder.swings,
      ZAP: [
        // It tips its lamp up as the arc builds and kicks back as it leaves.
        swing(`${P}/zap`, RIG, "ZAP", "Tool", {
          cock: { Body: [-0.12, 0, 0], Tool: [-0.3, 0, 0], "Arm.L": [-0.2, 0, 0], "Arm.R": [-0.2, 0, 0], $root: [0, 0.04, -0.03] },
          contact: { Body: [0.1, 0, 0], Tool: [0.04, 0, 0], "Arm.L": [0.14, 0, 0], "Arm.R": [0.14, 0, 0], $root: [0, 0, 0.04] },
          through: { Body: [-0.08, 0, 0], Tool: [-0.12, 0, 0], "Arm.L": [0.2, 0, 0], "Arm.R": [0.2, 0, 0], $root: [0, 0.02, -0.08] },
        }),
        // Or it banks round and throws it across.
        swing(`${P}/zap-bank`, RIG, "ZAP", "Tool", {
          cock: { Body: [-0.08, -0.4, -0.2], Tool: [-0.2, 0, 0], "Arm.L": [0.2, 0, 0], "Arm.R": [-0.2, 0, 0], $root: [-0.06, 0.04, -0.02] },
          contact: { Body: [0.08, 0.05, 0.08], Tool: [0, 0, 0], $root: [0.01, 0, 0.03] },
          through: { Body: [0.04, 0.3, 0.2], Tool: [-0.1, 0, 0], "Arm.L": [-0.2, 0, 0], "Arm.R": [0.2, 0, 0], $root: [0.08, 0.02, -0.04] },
        }),
      ],
    },
  };
};

export const rig = RIG;
export const scale = 1.3;
export const contacts = GUARD_CONTACTS;
export const clips = guardClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => guardParts(kit, false),
  anchors: {
    muzzle: { bone: "Tool", at: MUZZLE },
    head: { bone: "Body", at: FACE },
  },
});
