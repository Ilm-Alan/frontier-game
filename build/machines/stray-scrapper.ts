// The Stray Scrappers of Tycho: trench drones gone feral, and the body their ringleader Rattlecan
// (build/machines/rattlecan.ts) is made over from. Two kinds walk the crater: the Cable Scrapper up in the cable
// trenches round the Landing (build/machines/cable-scrapper.ts), rust red with its reel on its back, and the Stray
// Scrapper on the floor below, a scavenger in its station white bleached by the sun, a sack of stripped fittings where
// its reel was. They move and fight on the drone's clips.
//
// The brief. It was a maintenance drone of Faraday's make, shipped to Tycho to walk the cable trenches: the same barrel
// on four tyres, one eye, a pincer and a gripper. Out here its glass bubble was never fitted; a riveted iron cap closes
// its head and carries a surveyor's scope on a stub post. It lays and lifts cable, so a reel rides its back where a
// station drone carries its cell. Then it went feral and has lived outdoors for months: its enamel is rust red under
// the dust, its bright bands have gone to bare iron, a front mudguard is torn off at its stay leaving a shard behind
// the wheel, one antenna is snapped to a stub, two of its three chest lamps are dead, a plate off an ochre crate is
// bolted over a hole in its barrel, and the reel's cable has been chewed to a frayed tail.
//
// What a mechanic undoes shows: lug nuts on the hubs, rivets round both bands and the cap, a bolted hatch with a pull
// behind the left shoulder, a nut on each elbow pin, a hose from forearm to palm, a tow hook under the bumper and the
// maker's plate on the apron. Everything added rides its own bone where no other link passes: the head's parts above
// the drum, the barrel's on its left quarters (its arms roll outward there, never in) and its back, the hubs' on the
// wheels they turn with.
import { CART_WHEEL as WHEEL, CLAMP_MOUTH } from "../../src/shared/machine-dimensions";
import type { Vec3 } from "../core/types";
import type { MachinePart } from "./kit/geometry";
import { DRONE_CONTACTS, droneClips, droneParts, HEAD_ANCHOR } from "./maintenance-drone";
import type { GeometryKit, MachineClipsOf, MachineGeometryOf } from "./kit/model";

/** The drone's head drum and barrel as its parts place them (build/machines/maintenance-drone.ts). */
export const HEAD = { y: 1.1, top: 1.23, radius: 0.23 } as const, BARREL = { y: 0.73, z: -0.02, radius: 0.27 } as const;
/** A point on the barrel's skin `turn` degrees round from its front toward its right (negative: its left), at height `y`, `proud` off it. */
const onBarrel = (turn: number, y: number, proud = 0): Vec3 => {
  const a = turn * Math.PI / 180;
  return [Math.sin(a) * (BARREL.radius + proud), y, BARREL.z + Math.cos(a) * (BARREL.radius + proud)];
};

/**
 * A stray's parts: the drone's, less what it lost outdoors, iron for its chrome bands, with what Tycho fitted and what
 * months outdoors did. The cable drone is rust red and keeps its reel; the scavenger keeps its station white and
 * carries its sack; both keep their barrel's bands, riveted. The ringleader's barrel and back are its own
 * (build/machines/rattlecan.ts).
 */
export function strayParts(kit: GeometryKit, kind: "cable" | "scavenger" | "ringleader"): MachinePart[] {
  const { box, cylinder, drum, hose, ringSites, rod, rounded, sphere, studs } = kit;
  // What months outdoors did to each of the drone's parts: lost, or its bright finish gone to iron or dead.
  const FATE: Readonly<Record<string, "lost" | "iron" | "graphite">> = {
    bubble: "lost", "bubble-rim": "lost", "antenna.L": "lost", "antenna-tip.L": "lost", "fender-Front.L": "lost", cell: "lost", "cell-clamp-0": "lost", "cell-clamp-1": "lost",
    "band-low": "iron", "band-high": "iron", bumper: "iron", "hubcap-Front.L": "iron", "hubcap-Front.R": "iron", "hubcap-Rear.L": "iron", "hubcap-Rear.R": "iron",
    "lamp-0": "graphite", "lamp-2": "graphite",
  };
  const enamel = kind === "scavenger" ? "chalk" : "terracotta";
  const out: MachinePart[] = droneParts(kit, "plain").filter(part => FATE[part.name] !== "lost").map(part => {
    const fate = FATE[part.name];
    return fate === "iron" || fate === "graphite" ? { ...part, paint: fate } : part.paint === "chalk" ? { ...part, paint: enamel } : part;
  });
  const add = (part: MachinePart) => out.push(part);

  // ---- head: the iron cap in the bubble's place, the scope on its post, a brow over the eye, the snapped antenna's stub ----
  add({ name: "cap", bone: "BotHead", paint: "iron", on: "head", solid: cylinder(0.21, 0.05, 0.012, [0, HEAD.top + 0.005, 0], "y", 16) });
  add({ name: "cap-rivets", bone: "BotHead", paint: "iron", on: "cap", solid: studs(ringSites(0.17, 8, [0, HEAD.top + 0.03, 0], "y", 1, 0.3), 0.035, 0.012, "rivet") });
  add({ name: "scope-post", bone: "BotHead", paint: "iron", on: "cap", solid: rod([0, HEAD.top, -0.05], [0, HEAD.top + 0.15, -0.05], 0.022, 8) });
  add({ name: "scope", bone: "BotHead", paint: "brass", on: "scope-post", solid: cylinder(0.04, 0.17, 0.008, [0, HEAD.top + 0.17, -0.03], "z", 10) });
  add({ name: "scope-hood", bone: "BotHead", paint: "iron", on: "scope", solid: cylinder(0.052, 0.05, 0.008, [0, HEAD.top + 0.17, 0.05], "z", 10) });
  add({ name: "brow", bone: "BotHead", paint: "iron", on: "head", solid: box([0.26, 0.03, 0.12], 0.008, [0, HEAD.y + 0.115, HEAD.radius + 0.02], [14, 0, 0]) });
  add({ name: "antenna-stub.L", bone: "BotHead", paint: "chrome", on: "ear.L", solid: rod([-0.25, HEAD.y + 0.03, 0], [-0.265, HEAD.y + 0.12, -0.012], 0.011, 8) });

  // ---- barrel: rivets round both iron bands, the crate plate bolted over a hole, the hatch behind the left shoulder ----
  if (kind !== "ringleader")
    for (const [name, y, r] of [["band-low", 0.6, 0.27], ["band-high", 0.86, 0.262]] as const)
      add({ name: `${name}-rivets`, bone: "BotTorso", paint: "iron", on: name, solid: studs(ringSites(r + 0.004, 12, [0, y, BARREL.z], "y", "out", 0.26), 0.03, 0.016, "rivet") });
  add({ name: "patch", bone: "BotTorso", paint: "ochre", on: "torso", solid: box([0.15, 0.13, 0.026], 0.006, onBarrel(-38, 0.75, -0.002), [0, -38, 0]) });
  add({ name: "patch-bolts", bone: "BotTorso", paint: "iron", on: "patch", solid: studs([[-0.055, 0.045], [0.055, 0.045], [-0.055, -0.045], [0.055, -0.045]].map(([u, v]) => {
    const [x, y, z] = onBarrel(-38, 0.75 + v!, 0.011), c = Math.cos(-38 * Math.PI / 180), s = Math.sin(-38 * Math.PI / 180);
    return { at: [x + u! * c, y, z - u! * s] as Vec3, normal: [s, 0, c] as Vec3 };
  }), 0.024, 0.008) });
  add({ name: "hatch", bone: "BotTorso", paint: "iron", on: "torso", solid: box([0.14, 0.18, 0.024], 0.006, onBarrel(-140, 0.76, -0.002), [0, -140, 0]) });
  add({ name: "hatch-pull", bone: "BotTorso", paint: "brass", on: "hatch", solid: rounded([onBarrel(-140, 0.72, 0.014), onBarrel(-140, 0.8, 0.014)], 0.012, 8) });

  // ---- back: the cable reel on the cell's cradle, its cable chewed to a tail ----
  if (kind === "cable") {
    const at: Vec3 = [0, 0.75, -0.365];
    add({ name: "reel-cable", bone: "BotTorso", paint: "rubber", on: "cell-cradle", solid: drum(0.085, 0.19, 0.02, at, "x", 14) });
    add({ name: "reel-flanges", bone: "BotTorso", paint: "iron", on: "reel-cable", solid: kit.manifold().Manifold.union([-0.1, 0.1].map(x => cylinder(0.115, 0.022, 0.006, [x, at[1], at[2]], "x", 14))) });
    add({ name: "reel-pin", bone: "BotTorso", paint: "brass", on: "reel-flanges", solid: cylinder(0.03, 0.26, 0.008, at, "x", 8) });
    add({ name: "reel-tail", bone: "BotTorso", paint: "rubber", on: "reel-cable", solid: hose([[0.03, at[1] - 0.07, at[2] - 0.04], [0.045, at[1] - 0.12, at[2] - 0.075], [0.03, at[1] - 0.15, at[2] - 0.06]], 0.012, 6) });
  }

  if (kind === "scavenger") {
    const at: Vec3 = [0, 0.8, -0.38];
    add({ name: "sack", bone: "BotTorso", paint: "ochre", on: "cell-cradle", solid: kit.manifold().Manifold.sphere(1, 14).scale([0.17, 0.15, 0.13]).translate(at) });
    add({ name: "sack-lashing", bone: "BotTorso", paint: "rubber", on: "sack", solid: kit.manifold().Manifold.union([-0.07, 0.07].map(x => cylinder(0.142, 0.03, 0.01, [x, at[1], at[2]], "x", 12))) });
    add({ name: "sack-wheel", bone: "BotTorso", paint: "crimson", on: "sack", solid: kit.manifold().Manifold.union([cylinder(0.075, 0.022, 0.006, [0.06, at[1] + 0.16, at[2] - 0.02], "z", 12),
      cylinder(0.018, 0.06, 0.004, [0.06, at[1] + 0.16, at[2] - 0.02], "z", 8)]) });
    add({ name: "sack-pipe", bone: "BotTorso", paint: "brass", on: "sack", solid: rod([-0.07, at[1] + 0.05, at[2]], [-0.12, at[1] + 0.25, at[2] - 0.05], 0.022, 8) });
  }

  // ---- chassis: the torn mudguard's shard and its bare stay, the tow hook, the maker's plate ----
  const torn: Vec3 = [-WHEEL.x, WHEEL.y, WHEEL.z];
  add({
    name: "fender-shard.L", bone: "Chassis", paint: enamel, on: "apron",
    solid: drum(WHEEL.radius + 0.05, WHEEL.width + 0.05, 0.035, torn, "x", 24).intersect(box([0.3, 0.3, 0.2], 0.02, [torn[0], torn[1] + 0.2, torn[2] - 0.2])),
  });
  add({ name: "fender-stay.L", bone: "Chassis", paint: "iron", on: "apron", solid: rod([-0.29, 0.43, WHEEL.z + 0.02], [-0.45, 0.445, WHEEL.z + 0.05], 0.012, 6) });
  add({ name: "tow-hook", bone: "Chassis", paint: "iron", on: "bumper", solid: rounded([[0, 0.3, 0.4], [0, 0.25, 0.44], [0, 0.27, 0.47]], 0.016, 8) });
  add({ name: "makers-plate", bone: "Chassis", paint: "brass", on: "apron", solid: box([0.14, 0.05, 0.014], 0.004, [0.14, 0.42, 0.412]) });

  // ---- what turns and what is undone: lug nuts on every hub, a nut on each elbow pin, the pincer's hose ----
  for (const [side, dx] of [["L", -1], ["R", 1]] as const) {
    for (const [end, dz] of [["Front", 1], ["Rear", -1]] as const)
      // Close round the hub's crown, outside the mudguard's width: they turn under it and never into it.
      add({
        name: `lugs-${end}.${side}`, bone: `Wheel${end}.${side}`, paint: "brass", on: `hubcap-${end}.${side}`,
        solid: studs(ringSites(0.035, 5, [dx * (WHEEL.x + 0.1145), WHEEL.y, dz * WHEEL.z], "x", dx > 0 ? 1 : -1), 0.024, 0.014),
      });
    add({ name: `elbow-nut.${side}`, bone: `ToolFore.${side}`, paint: "brass", on: `elbow.${side}`, solid: studs([{ at: [dx * 0.502, 0.71, 0.06], normal: [dx, 0, 0] }], 0.05, 0.016) });
  }
  add({ name: "pincer-hose", bone: "ToolFore.R", paint: "rubber", on: "forearm.R", solid: hose([[0.5, 0.7, 0.13], [0.535, 0.715, 0.26], [0.53, 0.68, 0.39]], 0.012, 6) });
  add({ name: "pincer-hose-end", bone: "ToolFore.R", paint: "brass", on: "palm.R", solid: sphere(0.02, [0.53, 0.675, 0.4], 8) });
  return out;
}

export const rig = "CART";
export const scale = 1.1;
export const contacts = DRONE_CONTACTS;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => strayParts(kit, "scavenger"),
  anchors: {
    muzzle: { bone: "ToolFore.R", at: CLAMP_MOUTH },
    head: { bone: "BotHead", at: HEAD_ANCHOR },
  },
});
export const clips: MachineClipsOf = kit => droneClips(kit);
