// Millstone: Brightline's one great bulldozer, turned with the rest and walking a loop round the mountain.
//
// The brief. The company's heavy tracked body (the borers' and the cutters') at five times a cutter's size and in the
// same yellow, so a captain who has fought a borer knows the family at once and how much more of it there is. Its two
// booms carry one dozer blade between them where the Shears carry saws: a concave steel moldboard wider than the hull,
// a toothed cutting edge under it and a hazard-striped spill guard along its top. Behind the head-cab stand an engine
// hood with two exhaust stacks and a roll frame over the cab, and a three-shank ripper hangs off the tail. Its drums are
// cleated steel, and the crews named it for what they leave of a boulder. In play it reads as a wall of blade coming,
// with the stacks behind it.
//
// The blade is wider than the hull and hangs from booms on the turret, so the turret never turns: the hood, the roll
// frame and the stacks stand on the chassis round a cab that keeps still, and the whole machine turns on its tracks
// (the Chassis bone's yaw). The booms lift the blade and the tool head tilts it. A boom lowered past 0.06 rad brings
// its elbow down onto the deck, so the blade is hung low on the wrists and goes to the ground by the forearm.
import type { Frame } from "../../src/client/anim/clip";
import type { Blows, MachineClips } from "../../src/client/anim/machines/common";
import { HEAVY_DRUM as DRUM, HEAVY_SUPPORT } from "../../src/shared/machine-dimensions";
import type { Vec3 } from "../core/types";
import { CAB, CUTTER_CONTACTS, heavyParts, WRIST } from "./industrial-cutter";
import type { MachinePart } from "./kit/geometry";
import type { ClipKit, GeometryKit, MachineClipsOf, MachineGeometryOf } from "./kit/model";

const RIG = "HEAVY";
const SCALE = 5;
/**
 * The blade (before scale): its width, its lips' heights, the moldboard's radius and plate, and how far ahead of the
 * wrists its back stands at mid height.
 */
const BLADE = { width: 1.9, bottom: 0.12, top: 0.96, radius: 0.62, plate: 0.045, ahead: 0.12 } as const;
const BLADE_MID = (BLADE.top + BLADE.bottom) / 2, BLADE_HALF = (BLADE.top - BLADE.bottom) / 2, BLADE_BACK = WRIST[2] + BLADE.ahead;
/** The moldboard's axis, along x ahead of its face. */
const BLADE_AXIS: Vec3 = [0, BLADE_MID, BLADE_BACK + BLADE.radius];
/** The angle from the axis's level to each lip, and a point on the plate's middle line `along` (m) past a lip on its tangent. */
const LIP = Math.asin(BLADE_HALF / BLADE.radius);
const pastLip = (side: 1 | -1, along: number): Vec3 => {
  const r = BLADE.radius - BLADE.plate / 2;
  return [0, BLADE_AXIS[1] + side * (r * Math.sin(LIP) + along * Math.cos(LIP)), BLADE_AXIS[2] - r * Math.cos(LIP) + along * Math.sin(LIP)];
};
/** Degrees about x that lay a box's z along a lip's tangent. */
const LIP_TURN = 90 - (LIP * 180) / Math.PI;
/** The engine hood behind the cab: its middle and size. */
const HOOD = { at: [0, 0.88, -0.47] as Vec3, size: [0.72, 0.3, 0.26] as Vec3 } as const;
/** The track guards' length along the hull. */
const GUARD = 1.62;
/** The cutter's parts the dozer does without: its antennae, its hopper and its saws. */
const GONE = /^(antenna|antenna-tip|hinge|hopper-sleeve|hopper|hopper-rim|arbor|spindle|saw-hub|saw|guard-stay|guard)(\.|$)/;
/** The cutter's chrome that is bare steel here. */
const STEEL = /^(deck-band|bumper|hubcap|cab-band|cab-skirt|ear|grille-bar-\d|shoulder|knuckle|elbow|fore-band|wrist)(\.|$)/;

export function millstoneParts(kit: GeometryKit): MachinePart[] {
  const { box, cylinder, ring, rod, rounded, strut } = kit;
  const out: MachinePart[] = heavyParts(kit, { twin: true, crest: false }).filter(part => !GONE.test(part.name)).map((part): MachinePart => {
    // The bumper is a push block the width of the belly.
    if (part.name === "bumper") return { ...part, paint: "iron", solid: box([0.92, 0.2, 0.14], 0.03, [0, 0.42, 0.63]) };
    // Each fender is a track guard the length of the hull, over the drum and an idler ahead of it and behind.
    if (/^fender\./.test(part.name)) return { ...part, paint: "ochre", solid: box([DRUM.width + 0.1, 0.34, GUARD], 0.05, [(part.name.endsWith(".L") ? 1 : -1) * DRUM.x, 0.59, 0]) };
    if (STEEL.test(part.name)) return { ...part, paint: "iron" };
    // Steel drums with bright grousers, not tyres.
    if (/^drum\./.test(part.name)) return { ...part, paint: "graphite" };
    if (/^tread-/.test(part.name)) return { ...part, paint: { swatch: "iron", value: [0.5, 0.9] } };
    return part.paint === "chalk" ? { ...part, paint: "ochre" } : part;
  });
  const add = (part: MachinePart) => out.push(part);
  // The drums' sides (L at +x, as the body names its fenders) and the booms' (L at −x, as it names its wrists).
  const drums = [["L", 1], ["R", -1]] as const, booms = [["L", -1], ["R", 1]] as const;

  // ---- chassis: the push block's face, the track guards' ends and idlers, the engine hood, its stacks, the roll frame, the ripper ----
  add({ name: "push-face", bone: "Chassis", paint: "hazard", on: "bumper", solid: box([0.8, 0.14, 0.03], 0.01, [0, 0.42, 0.705]) });
  for (const [side, dx] of drums) {
    add({ name: `guard-lip.${side}`, bone: "Chassis", paint: "hazard", on: `fender.${side}`, solid: box([DRUM.width + 0.1, 0.1, 0.03], 0.01, [dx * DRUM.x, 0.62, GUARD / 2 + 0.002]) });
    // The idlers ride clear of the ground: the drum between them carries the machine and is the one that turns.
    for (const [end, z] of [["front", 0.57], ["rear", -0.57]] as const) {
      add({ name: `idler-${end}.${side}`, bone: "Chassis", paint: "graphite", on: `fender.${side}`, solid: cylinder(0.2, DRUM.width - 0.03, 0.03, [dx * DRUM.x, 0.25, z], "x", 20) });
      add({ name: `idler-hub-${end}.${side}`, bone: "Chassis", paint: "iron", on: `idler-${end}.${side}`, solid: cylinder(0.07, DRUM.width + 0.02, 0.012, [dx * DRUM.x, 0.25, z], "x", 12) });
    }
  }
  add({ name: "hood", bone: "Chassis", paint: "ochre", on: "deck", solid: box(HOOD.size, 0.04, HOOD.at) });
  const tail = HOOD.at[2] - HOOD.size[2] / 2;
  add({ name: "hood-grille", bone: "Chassis", paint: "graphite", on: "hood", solid: box([0.52, 0.2, 0.04], 0.012, [0, HOOD.at[1], tail - 0.005]) });
  for (let i = 0; i < 4; i++)
    add({ name: `hood-bar-${i}`, bone: "Chassis", paint: "iron", on: "hood-grille", solid: rod([-0.25, HOOD.at[1] - 0.075 + i * 0.05, tail - 0.028], [0.25, HOOD.at[1] - 0.075 + i * 0.05, tail - 0.028], 0.011, 8) });
  const crown = HOOD.at[1] + HOOD.size[1] / 2;
  for (const [side, dx] of drums) {
    const x = dx * 0.22, z = HOOD.at[2];
    add({ name: `stack.${side}`, bone: "Chassis", paint: "iron", on: "hood", solid: cylinder(0.05, 0.68, 0.012, [x, crown + 0.32, z], "y", 14) });
    add({ name: `stack-shield.${side}`, bone: "Chassis", paint: "graphite", on: `stack.${side}`, solid: cylinder(0.068, 0.28, 0.012, [x, crown + 0.2, z], "y", 14) });
    add({ name: `stack-cap.${side}`, bone: "Chassis", paint: "iron", on: `stack.${side}`, solid: box([0.14, 0.022, 0.14], 0.008, [x, crown + 0.675, z - 0.03], [24, 0, 0]) });
    // The roll frame: a post each side of the hood, raked forward to a roof over the cab.
    add({ name: `roll-post.${side}`, bone: "Chassis", paint: "ochre", on: "deck", solid: strut([dx * 0.43, 0.72, -0.3], [dx * 0.41, 1.53, -0.22], [0.07, 0.07], 0.015) });
  }
  add({ name: "roll-roof", bone: "Chassis", paint: "ochre", on: "roll-post.L", solid: box([0.96, 0.05, 0.6], 0.015, [0, 1.545, 0.02]) });
  add({ name: "roll-rail", bone: "Chassis", paint: "hazard", on: "roll-roof", solid: box([0.98, 0.035, 0.05], 0.012, [0, 1.545, 0.315]) });
  add({ name: "ripper-beam", bone: "Chassis", paint: "iron", on: "belly", solid: box([0.86, 0.13, 0.12], 0.025, [0, 0.4, -0.64]) });
  for (const [i, x] of [-0.3, 0, 0.3].entries()) {
    add({ name: `ripper-shank-${i}`, bone: "Chassis", paint: "iron", on: "ripper-beam", solid: rounded([[x, 0.42, -0.66], [x, 0.24, -0.76], [x, 0.11, -0.71]], 0.04, 8) });
    add({ name: `ripper-tip-${i}`, bone: "Chassis", paint: "chrome", on: `ripper-shank-${i}`, solid: rounded([[x, 0.11, -0.71], [x, 0.05, -0.655]], 0.03, 8) });
  }

  // ---- cab (Turret): a steel brow over the eye ----
  add({ name: "brow", bone: "Turret", paint: "iron", on: "cab-dome", solid: box([0.36, 0.04, 0.16], 0.012, [0, 1.19, 0.33]) });

  // ---- the blade (ToolHead): lugs on the wrists, ribs and a beam behind the moldboard, its edge, teeth, guard and end bits ----
  const [, wy, wz] = WRIST;
  for (const [side, dx] of booms)
    add({ name: `blade-lug.${side}`, bone: "ToolHead", paint: "iron", on: `wrist.${side}`, solid: box([0.13, 0.22, 0.13], 0.02, [dx * 0.37, wy, wz + 0.065]) });
  add({ name: "blade-rib.L", bone: "ToolHead", paint: "ochre", on: "blade-lug.L", solid: box([0.1, 0.72, 0.09], 0.02, [-0.37, BLADE_MID, BLADE_BACK - 0.01]) });
  add({
    // The moldboard is scoured pale and dull: the light end of the matte ramp. As bare metal it mirrored the Moon's
    // black sky and went black in shade.
    name: "blade", bone: "ToolHead", paint: { swatch: "graphite", value: [0.7, 1] }, on: "blade-rib.L",
    solid: ring(BLADE.radius - BLADE.plate, BLADE.radius, BLADE.width, 0.012, BLADE_AXIS, "x", 44)
      .intersect(box([BLADE.width + 0.1, 2 * BLADE_HALF, 0.4], 0.01, [0, BLADE_MID, BLADE_BACK + 0.18])),
  });
  add({ name: "blade-rib.R", bone: "ToolHead", paint: "ochre", on: "blade", solid: box([0.1, 0.72, 0.09], 0.02, [0.37, BLADE_MID, BLADE_BACK - 0.01]) });
  add({ name: "blade-beam", bone: "ToolHead", paint: "ochre", on: "blade", solid: box([1.72, 0.14, 0.1], 0.02, [0, BLADE_MID + 0.04, BLADE_BACK - 0.02]) });
  add({ name: "blade-edge", bone: "ToolHead", paint: "chrome", on: "blade", solid: box([BLADE.width + 0.04, 0.05, 0.12], 0.012, pastLip(-1, 0.03), [LIP_TURN, 0, 0]) });
  // Nine teeth, the middle ones a little longer on a curve: a straight row would set a wreck down balanced on its edge.
  for (let i = 0; i < 9; i++) {
    const [, y, z] = pastLip(-1, 0.075 + 0.014 * (1 - ((i - 4) / 4) ** 2));
    add({ name: `blade-tooth-${i}`, bone: "ToolHead", paint: "iron", on: "blade-edge", solid: box([0.085, 0.045, 0.11], 0.012, [(i - 4) * 0.215, y, z], [LIP_TURN, 0, 0]) });
  }
  add({ name: "blade-guard", bone: "ToolHead", paint: "hazard", on: "blade", solid: box([BLADE.width, 0.05, 0.12], 0.012, pastLip(1, 0.03), [-LIP_TURN, 0, 0]) });
  for (const [side, dx] of booms)
    add({ name: `blade-end.${side}`, bone: "ToolHead", paint: "ochre", on: "blade", solid: box([0.045, 2 * BLADE_HALF + 0.06, 0.3], 0.012, [dx * BLADE.width / 2, BLADE_MID, BLADE_BACK + 0.13]) });
  return out;
}

// ---- clips -------------------------------------------------------------------------------------------------------------
// A dozer's. At rest it carries the blade a little off the ground and idles with an engine's shudder. At the ready the
// blade is raised and breathing. Its SHOVE auto either raises the blade and drops it, or lurches in behind it. Its
// SLAM swings the whole hull through a pivot turn with the blade low, its CHARGE rears back, drops the blade and rides
// in nose down, and its QUAKE lifts the blade high and brings it down into the ground. A blow rocks the hull on its
// tracks and jolts the blade up. Dying, it lists a little and lets the blade down.
const REST: Frame = { Chassis: [0, 0, 0], Turret: [0, 0, 0], ArmUpper: [0, 0, 0], ArmFore: [0, 0, 0], ToolHead: [0, 0, 0], Hopper: [0, 0, 0], $root: [0, 0, 0] };

const built = new WeakMap<ClipKit, MachineClips>();
export const clips: MachineClipsOf = kit => {
  let made = built.get(kit);
  if (!made) built.set(kit, made = author(kit));
  return made;
};
function author(k: ClipKit): MachineClips {
  const { dash, defineClip, deaths, ease, ENEMY_SPEED, flinches, kick, loop, plus, ready, release, response, spin, stagger, swing, TAU, windup } = k;
  const P = "millstone";

  const idle = defineClip({ id: `${P}/idle`, rig: RIG, duration: 4, loop: true, ...loop(48, u =>
    plus(REST, { Chassis: [Math.sin(TAU * u * 11) * 0.003, 0, Math.sin(TAU * u * 7 + 1) * 0.003], ToolHead: [Math.sin(TAU * u * 2) * 0.01, 0, 0] })) });
  /** Driving at `speed`: the hull riding its drums, a jolt every `stride` metres, pitched `lean` into it. */
  const drive = (name: string, speed: number, stride: number, lean: number) => defineClip({
    id: `${P}/${name}`, rig: RIG, duration: stride / speed, loop: true, speed,
    ...loop(12, u => plus(REST, { Chassis: [lean, 0, 0], $root: [0, Math.abs(Math.sin(TAU * u)) * 0.006, 0] })) });
  const gaits = [drive("walk", ENEMY_SPEED.walk, 2.7, 0), drive("run", ENEMY_SPEED.run, 5.6, 0.02), drive("dash", ENEMY_SPEED.dash, 9, 0.04)];

  /** The slam: the hull wound 34° round on its tracks with the blade low, then swung through the other way. */
  const SLAM_WIND: Frame = { $root: [0, 0, -0.04], Chassis: [-0.02, -0.6, 0], ArmUpper: [-0.06, 0, 0], ToolHead: [0.06, 0, 0] };
  const SLAM: Frame = { $root: [0, 0, 0.05], Chassis: [0.03, 0.6, 0.02], ArmFore: [0.12, 0, 0], ToolHead: [-0.14, 0, 0] };
  /** The charge: reared back with the blade up, then the blade dropped to the ground and the nose down behind it. */
  const CHARGE_WIND: Frame = { $root: [0, 0, -0.12], Chassis: [-0.06, 0, 0], ArmUpper: [-0.25, 0, 0], ToolHead: [0.22, 0, 0] };
  const CHARGE: Frame = { $root: [0, 0, 0.2], Chassis: [0.06, 0, 0], ArmFore: [0.2, 0, 0], ToolHead: [-0.22, 0, 0] };
  /** The quake: the blade lifted as high as the booms carry it, then brought down into the ground. */
  const QUAKE_WIND: Frame = { $root: [0, 0, -0.05], Chassis: [-0.07, 0, 0], ArmUpper: [-0.5, 0, 0], ArmFore: [-0.15, 0, 0], ToolHead: [0.5, 0, 0] };
  const QUAKE: Frame = { $root: [0, 0, 0.06], Chassis: [0.08, 0, 0], ArmFore: [0.24, 0, 0], ToolHead: [-0.26, 0, 0] };
  /** The charge's dash: the drums bite and the hull settles onto the blade, which chatters over the ground. */
  const chargeDash = dash(`${P}/charge-dash`, RIG, REST, CHARGE, u => {
    const lurch = Math.sin(Math.PI * u) * (1 - u), settle = ease(u), chatter = Math.sin(8 * Math.PI * u) * (1 - 0.6 * u);
    return { Chassis: [-0.05 * lurch + 0.02 * settle + 0.012 * chatter, 0, 0.012 * chatter], ToolHead: [0.04 * chatter, 0, 0] };
  });
  // The blade rocks on its pins after each strike.
  const settle = (u: number): Frame => ({ ToolHead: [-response(u) * Math.sin(u * Math.PI) * 0.06, 0, 0] });

  /** A shove raises the blade and drops it on the target, the nose following it down. */
  const shoveDrop = swing(`${P}/shove-drop`, RIG, "SHOVE", "ToolHead", {
    cock: { $root: [0, 0, -0.05], Chassis: [-0.05, 0, 0], ArmUpper: [-0.3, 0, 0], ToolHead: [0.25, 0, 0] },
    contact: { $root: [0, 0, 0.07], Chassis: [0.06, 0, 0], ArmUpper: [0.2, 0, 0], ToolHead: [-0.2, 0, 0] },
    through: { $root: [0, 0, 0.16], Chassis: [0.08, 0, 0], ArmUpper: [0.22, 0, 0], ArmFore: [0.12, 0, 0], ToolHead: [-0.32, 0, 0] },
  });
  /** Or the hull backs off a step and lurches in behind the blade, which scoops up through the target. */
  const shoveIn = swing(`${P}/shove-in`, RIG, "SHOVE", "ToolHead", {
    cock: { $root: [0, 0, -0.09], Chassis: [0.05, 0, 0], ArmUpper: [0.1, 0, 0], ToolHead: [-0.1, 0, 0] },
    contact: { $root: [0, 0, 0.12], Chassis: [-0.05, 0, 0], ArmUpper: [0.16, 0, 0], ToolHead: [-0.3, 0, 0] },
    through: { $root: [0, 0, 0.3], Chassis: [-0.07, 0, 0], ArmUpper: [0.05, 0, 0], ToolHead: [-0.38, 0, 0] },
  });
  /** A blow from ahead rocks it back with the blade jolted up; one from behind shoves it on; one on its left rolls it away. */
  const BLOWS: Blows = {
    front: { $root: [0, 0, -0.08], Chassis: [-0.08, 0, 0], ArmUpper: [-0.08, 0, 0], ToolHead: [0.12, 0, 0] },
    back: { $root: [0, 0, 0.08], Chassis: [0.07, 0, 0], ArmUpper: [-0.04, 0, 0], ToolHead: [-0.1, 0, 0] },
    left: { $root: [-0.07, 0, 0], Chassis: [0, 0, 0.12], ArmUpper: [-0.06, 0, 0], ToolHead: [0.06, 0, 0] },
  };
  // The drums roll true: a turn every circumference.
  const tracks = spin(`${P}/tracks`, RIG, { "Track.L": [1, 0, 0], "Track.R": [-1, 0, 0] }, 1, TAU * HEAVY_SUPPORT.radius * SCALE);

  return {
    idle, forward: gaits,
    ready: ready(`${P}/ready`, RIG, 2.2, { ArmUpper: [-0.16, 0, 0], ArmFore: [-0.04, 0, 0], ToolHead: [0.2, 0, 0], Hopper: [0, 0, 0] }, { ArmUpper: [-0.025, 0, 0], ToolHead: [0.03, 0, 0] }),
    windups: { SLAM: windup(`${P}/slam`, RIG, REST, SLAM_WIND, SLAM), CHARGE: windup(`${P}/charge`, RIG, REST, CHARGE_WIND, CHARGE), QUAKE: windup(`${P}/quake`, RIG, REST, QUAKE_WIND, QUAKE) },
    dashes: { CHARGE: chargeDash },
    releases: { SLAM: release(`${P}/slam-release`, RIG, REST, SLAM, settle), CHARGE: release(`${P}/charge-release`, RIG, REST, CHARGE, settle), QUAKE: release(`${P}/quake-release`, RIG, REST, QUAKE, settle) },
    swings: { SHOVE: [shoveDrop, shoveIn] },
    stagger: stagger(`${P}/stagger`, RIG, { Chassis: [0.03, 0, 0.05], ArmUpper: [-0.08, 0, 0] }),
    hits: flinches(P, RIG, BLOWS),
    recoil: kick(`${P}/recoil`, RIG, 1 / 6, { Chassis: [-0.04, 0, 0], ToolHead: [-0.1, 0, 0] }),
    death: deaths(P, RIG, REST, {
      blow: { ArmUpper: [-0.05, 0, 0] },
      // The hull lists and the blade comes down to the floor with it.
      slump: { root: [0.02, 0, -0.06], ArmFore: [0.08, 0, 0], ToolHead: [-0.08, 0, 0] },
      impact: { ArmUpper: [-0.02, 0, 0] },
    }),
    spins: [{ clip: tracks, per: "metre" }],
  };
}

/** Part pairs that touch by design: the cutter's that the dozer keeps, and the blade's lugs on the forearms' ends. */
export const contacts: readonly (readonly [string, string])[] = [
  ...CUTTER_CONTACTS.filter(([a]) => !/^(hopper-sleeve|arbor|saw-hub|saw)(\.|$)/.test(a)),
  ["blade-lug.*", "fore.*"],
];

export const rig = RIG;
export const scale = SCALE;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => millstoneParts(kit),
  anchors: {
    muzzle: { bone: "ToolHead", at: [0, BLADE_MID, BLADE_BACK + 0.2] },
    head: { bone: "Turret", at: CAB },
  },
});
