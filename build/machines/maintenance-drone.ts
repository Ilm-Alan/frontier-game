// The Maintenance Drone: a little wheeled service robot on the CART rig, Robby the Robot's small cousin.
// A chalk enamel barrel on a graphite base with four rubber tyres under round fenders, a drum head under a glass
// bubble with one big lens eye, chrome ears and ball-tipped antennae, a grille mouth on its chest and a glowing power
// cell on its back; as its person tool an oversized ochre pincer claw on a bellows arm, the brightest thing on it, and a
// small graphite gripper on the other. Proportions are pushed (head, claw, wheels) so it reads at 10–20 m. Bones and
// their rest pose are RIGS.CART's; +z is forward.
//
// Nothing clips. Every joint's ball or axle is round about its own RIGS.CART
// pivot: the barrel turns on a graphite ball sunk in the apron, the head on a chrome ball sunk in the barrel's top (the
// head drum round about it and raised clear of the barrel, so it can nod and turn), each arm on a chrome shoulder ball
// held in a pod on the barrel's rim. The elbow turns about x, so its links lie in planes apart along x: the bellows
// hangs clear of the barrel and its bands, the forearm and its tool beyond it, the elbow's axle across both.
import type { Manifold } from "manifold-3d";
import type { Blows, MachineClips } from "../../src/client/anim/machines/common";
import type { Frame } from "../../src/client/anim/clip";
import { CART_WHEEL as WHEEL, CLAMP_MOUTH } from "../../src/shared/machine-dimensions";
import type { Vec3 } from "../core/types";
import type { MachinePart } from "./kit/geometry";
import type { ClipKit, GeometryKit, MachineGeometryOf } from "./kit/model";

const SIDES = [["L", -1], ["R", 1]] as const;
const ENDS = [["Front", 1], ["Rear", -1]] as const;
/** RIGS.CART's waist and neck pivots in model space. */
const PIVOT = { waist: [0, 0.55, 0], neck: [0, 0.929, 0] } satisfies Record<string, Vec3>;
/** The head drum, round about the neck's pivot and raised clear of the barrel: the eye on its front, the bubble on top. */
const HEAD = { y: 1.1, z: 0, radius: 0.23, height: 0.26 } as const;
/**
 * The arms, the right one's (the left mirrors it): RIGS.CART's shoulder and elbow pivots, the plane of the bellows
 * beside the barrel (x = `upper`) and of the forearm and its tool beyond it (x = `fore`).
 */
const ARM = { shoulder: [0.3, 0.96, 0], elbow: [0.4, 0.71, 0.06], upper: 0.335, fore: CLAMP_MOUTH[0] } as const;
/** Where the head anchor rides on the head (before scale). */
export const HEAD_ANCHOR: Vec3 = [0, HEAD.y + 0.06, HEAD.z + 0.01];

/** One jaw of a pincer: a knuckle segment bowing out and a hooked tip back to the mouth, `dy` +1 above it, −1 below. */
function jaw({ rounded }: GeometryKit, x: number, mouthY: number, dy: number, width: number): Manifold {
  const y = (t: number) => mouthY + dy * t;
  const knuckle = rounded([[x - width, y(0.07), 0.5], [x + width, y(0.07), 0.5], [x - width, y(0.15), 0.67], [x + width, y(0.15), 0.67]], 0.036);
  const tip = rounded([[x - width * 0.8, y(0.15), 0.67], [x + width * 0.8, y(0.15), 0.67], [x, y(0.025), 0.83]], 0.032);
  return knuckle.add(tip);
}

/** Which of the family: the plain drone, or the named Magpie (a chrome crest, something shiny in its gripper). */
export type DroneVariant = "plain" | "named";

export function droneParts(kit: GeometryKit, variant: DroneVariant): MachinePart[] {
  const { band, bellows, box, dome, drum, eye, lathe, rod, rounded, roundedBox, sphere } = kit;
  const named = variant === "named";
  const out: MachinePart[] = [];
  const add = (part: MachinePart) => out.push(part);

  // ---- base (Chassis, Wheel*): a graphite pod under a chalk apron, rubber tyres with chrome hubcaps under fenders ----
  add({ name: "base", bone: "Chassis", paint: "graphite", solid: roundedBox([0.56, 0.2, 0.74], 0.07, [0, 0.3, 0]) });
  add({ name: "apron", bone: "Chassis", paint: "chalk", on: "base", solid: roundedBox([0.6, 0.12, 0.82], 0.05, [0, 0.42, 0]) });
  add({ name: "bumper", bone: "Chassis", paint: "chrome", on: "base", solid: rounded([[-0.2, 0.3, 0.38], [0.2, 0.3, 0.38]], 0.04) });
  for (const [end, dz] of ENDS)
    add({ name: `axle-${end}`, bone: "Chassis", paint: "graphite", on: "base", solid: drum(0.045, 0.7, 0.012, [0, WHEEL.y, dz * WHEEL.z], "x", 10) });
  for (const [side, dx] of SIDES)
    for (const [end, dz] of ENDS) {
      const bone = `Wheel${end}.${side}`, at: Vec3 = [dx * WHEEL.x, WHEEL.y, dz * WHEEL.z];
      // A round enamel fender hoods each tyre's top, as a 1950s car's.
      add({
        name: `fender-${end}.${side}`, bone: "Chassis", paint: "chalk", on: "apron",
        solid: drum(WHEEL.radius + 0.05, WHEEL.width + 0.05, 0.035, at, "x", 24).intersect(box([0.3, 0.3, 0.6], 0.02, [at[0], at[1] + 0.2, at[2]])),
      });
      add({ name: `tyre-${end}.${side}`, bone, paint: "rubber", on: `axle-${end}`, solid: drum(WHEEL.radius, WHEEL.width, WHEEL.round, at, "x", 12) });
      add({ name: `hubcap-${end}.${side}`, bone, paint: "chrome", on: `tyre-${end}.${side}`, solid: dome(0.1, 0.05, [at[0] + dx * 0.06, at[1], at[2]], dx > 0 ? "x" : "-x", 12) });
    }

  // ---- torso (BotTorso): the enamel barrel on a graphite waist ball, chrome bands, a grille mouth, three lamps and the power cell ----
  add({ name: "waist", bone: "BotTorso", paint: "graphite", on: "apron", solid: sphere(0.125, PIVOT.waist, 12) });
  add({ name: "torso", bone: "BotTorso", paint: "chalk", on: "waist", solid: drum(0.27, 0.4, 0.1, [0, 0.73, -0.02], "y", 12) });
  for (const [name, y, r] of [["band-low", 0.6, 0.27], ["band-high", 0.86, 0.262]] as const)
    add({ name, bone: "BotTorso", paint: "chrome", on: "torso", solid: band(r, 0.018, [0, y, -0.02], "y", 12) });
  add({ name: "grille", bone: "BotTorso", paint: "graphite", on: "torso", solid: roundedBox([0.26, 0.13, 0.08], 0.03, [0, 0.74, 0.22]) });
  for (let i = 0; i < 3; i++)
    add({ name: `grille-bar-${i}`, bone: "BotTorso", paint: "chrome", on: "grille", solid: rod([-0.11, 0.705 + i * 0.035, 0.258], [0.11, 0.705 + i * 0.035, 0.258], 0.009, 8) });
  for (const [i, paint] of (["terracotta", "ochre", "chalk"] as const).entries())
    add({ name: `lamp-${i}`, bone: "BotTorso", paint, on: "torso", solid: sphere(0.026, [(i - 1) * 0.07, 0.63, 0.244], 8) });
  // The power cell: a glowing teardrop held to the back in two chrome clamps.
  add({ name: "cell-cradle", bone: "BotTorso", paint: "graphite", on: "torso", solid: roundedBox([0.16, 0.3, 0.1], 0.03, [0, 0.74, -0.27]) });
  add({ name: "cell", bone: "BotTorso", paint: { glow: "cell" }, on: "cell-cradle", solid: lathe([[0, 0], [0.06, 0.03], [0.085, 0.1], [0.08, 0.17], [0.05, 0.25], [0, 0.29]], [0, 0.6, -0.33], "y", 12) });
  for (const [j, y] of [0.68, 0.8].entries())
    add({ name: `cell-clamp-${j}`, bone: "BotTorso", paint: "chrome", on: "cell-cradle", solid: band(0.088, 0.012, [0, y, -0.33], "y", 12) });

  // ---- head (BotHead): a chrome ball neck, a drum under a glass bubble, the one big eye, chrome ears with ball-tipped antennae ----
  add({ name: "neck", bone: "BotHead", paint: "chrome", on: "torso", solid: sphere(0.09, PIVOT.neck, 12) });
  add({ name: "head", bone: "BotHead", paint: "chalk", on: "neck", solid: drum(HEAD.radius, HEAD.height, 0.06, [0, HEAD.y, HEAD.z], "y", 12) });
  add({ name: "bubble", bone: "BotHead", paint: "visor", on: "head", solid: dome(0.2, 0.18, [0, HEAD.y + HEAD.height / 2 - 0.02, HEAD.z], "y", 12) });
  add({ name: "bubble-rim", bone: "BotHead", paint: "chrome", on: "bubble", solid: band(0.205, 0.018, [0, HEAD.y + HEAD.height / 2 - 0.015, HEAD.z], "y", 12) });
  out.push(...eye("eye", "BotHead", "head", [0, HEAD.y, HEAD.z + HEAD.radius - 0.012], 0.085, "z"));
  for (const [side, dx] of SIDES) {
    add({ name: `ear.${side}`, bone: "BotHead", paint: "chrome", on: "head", solid: drum(0.075, 0.07, 0.02, [dx * HEAD.radius, HEAD.y, HEAD.z], "x", 12) });
    add({ name: `antenna.${side}`, bone: "BotHead", paint: "chrome", on: `ear.${side}`, solid: rod([dx * 0.25, HEAD.y + 0.03, HEAD.z], [dx * 0.3, HEAD.y + 0.36, HEAD.z - 0.04], 0.011, 8) });
    add({ name: `antenna-tip.${side}`, bone: "BotHead", paint: "ochre", on: `antenna.${side}`, solid: sphere(0.032, [dx * 0.3, HEAD.y + 0.37, HEAD.z - 0.04], 12) });
  }
  // The named machine's chrome crest: a swept fin over the bubble, front to back.
  if (named)
    add({
      name: "crest", bone: "BotHead", paint: "chrome", on: "bubble",
      solid: rounded([[0, HEAD.y + 0.22, HEAD.z - 0.15], [0, HEAD.y + 0.37, HEAD.z - 0.03], [0, HEAD.y + 0.35, HEAD.z + 0.08], [0, HEAD.y + 0.22, HEAD.z + 0.15]], 0.028, 12),
    });

  // ---- arms (ToolUpper.*, ToolFore.*): a chrome shoulder ball in a chalk pod on the barrel, a rubber bellows hanging
  // to the elbow's chrome axle, and the chalk forearm out beyond it; the person arm on the right, the utility arm smaller ----
  const PERSON = [0.065, [0.032, 0.05], 0.06, 0.06, [ARM.fore, 0.655, 0.34]] as const;
  const UTILITY = [0.06, [0.028, 0.045], 0.05, 0.05, [ARM.fore, 0.64, 0.25]] as const;
  for (const [side, dx, [ball, [inner, outer], elbow, fore, hand]] of [["R", 1, PERSON], ["L", -1, UTILITY]] as const) {
    const p = ([x, y, z]: readonly [number, number, number]): Vec3 => [dx * x, y, z];
    const [, sy, sz] = ARM.shoulder, [, ey, ez] = ARM.elbow;
    add({ name: `shoulder-pod.${side}`, bone: "BotTorso", paint: "chalk", on: "torso", solid: rounded([p([0.19, 0.88, 0]), p([0.235, 0.915, 0])], 0.045, 12) });
    add({ name: `shoulder.${side}`, bone: `ToolUpper.${side}`, paint: "chrome", on: `shoulder-pod.${side}`, solid: sphere(ball, p(ARM.shoulder), 12) });
    add({ name: `upper-arm.${side}`, bone: `ToolUpper.${side}`, paint: "rubber", on: `shoulder.${side}`, solid: bellows(p([ARM.upper, sy - 0.02, sz]), p([ARM.upper, ey, ez]), inner, outer, 4) });
    add({ name: `elbow.${side}`, bone: `ToolFore.${side}`, paint: "chrome", on: `upper-arm.${side}`, solid: drum(elbow, 0.2, 0.015, p(ARM.elbow), "x", 12) });
    add({ name: `forearm.${side}`, bone: `ToolFore.${side}`, paint: "chalk", on: `elbow.${side}`, solid: rounded([p([ARM.fore, ey, ez]), p(hand)], fore) });
  }
  // The person arm's claw: a chrome wrist, an ochre palm, two hooked jaws on chrome hinge pins, rubber pads where they
  // close.
  for (const [side, dx] of [["R", 1] as const]) {
    const bone = `ToolFore.${side}`, [mx, cy] = CLAMP_MOUTH, cx = dx * mx;
    add({ name: `wrist.${side}`, bone, paint: "chrome", on: `forearm.${side}`, solid: drum(0.088, 0.05, 0.015, [cx, 0.655, 0.37], "z", 12) });
    add({ name: `palm.${side}`, bone, paint: "ochre", on: `wrist.${side}`, solid: drum(0.11, 0.16, 0.05, [cx, 0.63, 0.45], "z", 12) });
    add({ name: `palm-cap.${side}`, bone, paint: "chrome", on: `palm.${side}`, solid: band(0.105, 0.014, [cx, 0.63, 0.49], "z", 12) });
    for (const [name, dy] of [["top", 1], ["bottom", -1]] as const) {
      add({ name: `pin-${name}.${side}`, bone, paint: "chrome", on: `palm.${side}`, solid: drum(0.034, 0.13, 0.01, [cx, cy + dy * 0.07, 0.52], "x", 12) });
      add({ name: `jaw-${name}.${side}`, bone, paint: "ochre", on: `palm.${side}`, solid: jaw(kit, cx, cy, dy, 0.035) });
      add({ name: `pad-${name}.${side}`, bone, paint: "rubber", on: `jaw-${name}.${side}`, solid: rounded([[cx - 0.03, cy + dy * 0.035, 0.8], [cx + 0.03, cy + dy * 0.035, 0.8]], 0.025, 10) });
    }
  }
  // The utility arm's graphite two-finger gripper.
  const gx = -ARM.fore;
  add({ name: "gripper.L", bone: "ToolFore.L", paint: "graphite", on: "forearm.L", solid: roundedBox([0.12, 0.1, 0.08], 0.03, [gx, 0.63, 0.3]) });
  for (const [name, dx] of [["a", -1], ["b", 1]] as const)
    add({ name: `finger-${name}.L`, bone: "ToolFore.L", paint: "chrome", on: "gripper.L", solid: rounded([[gx + dx * 0.035, 0.63, 0.32], [gx + dx * 0.03, 0.6, 0.41]], 0.018, 10) });
  // Magpie's latest find, pinched between the fingers: a brass-bright disc it will not put down.
  if (named)
    add({ name: "trinket", bone: "ToolFore.L", paint: "ochre", on: "finger-a.L", solid: drum(0.065, 0.05, 0.012, [gx, 0.6, 0.44], "x", 16) });
  return out;
}

// ---- clips -------------------------------------------------------------------------------------------------------------
// In a fight it waits with its claws up, breathing on its springs; its JAB auto either chops the bright claw down from over
// the shoulder or thrusts it straight out, the torso winding up against the blow and turning into it. It lunges in on its
// right arm (LUNGE), flinches away from the side a blow lands on, and dies by sagging over its axle with a slight list. Its
// joints clear each other only so far (the parts above): the head turns freely and nods a little but barely rolls (its ears
// hang over the shoulder balls), so a flinch rolls the torso instead; and the claws hang over the front fenders, so when
// the torso slumps the limp arms hang plumb from their shoulders rather than drop them onto the wheels.
const RIG = "CART";
const P = "maintenance-drone";
const REST: Frame = {
  Chassis: [0, 0, 0], BotTorso: [0, 0, 0], BotHead: [0, 0, 0],
  "ToolUpper.L": [-0.18, 0, -0.07], "ToolFore.L": [-0.19, 0, 0], "ToolUpper.R": [-0.12, 0, 0.04], "ToolFore.R": [-0.12, 0, 0],
  $root: [0, 0, 0],
};
/** The drone's resting frame; Magpie's burst winds up from it too. */
export const DRONE_REST: Frame = REST;
/** The head's look round: right, a hold, left, a hold, home. */
const LOOK = [[0, 0], [0.12, 0], [0.2, -0.17], [0.4, -0.15], [0.5, 0.02], [0.58, 0.17], [0.78, 0.15], [0.9, 0], [1, 0]] as const;

const built = new WeakMap<ClipKit, MachineClips>();
/** The drone's clips, built once: a variant that extends them (build/machines/magpie.ts) plays the very same clips it does not replace. */
export function droneClips(kit: ClipKit): MachineClips {
  let clips = built.get(kit);
  if (!clips) built.set(kit, clips = author(kit));
  return clips;
}
function author(k: ClipKit): MachineClips {
  const { defineClip, deaths, ENEMY_SPEED, flinches, kick, lookAt, loop, plus, ready, release, spin, stagger, swing, TAU, windup } = k;

  /** Nosing about: the torso breathes on its springs, the head looks round, the tools twitch. 14 s. */
  const idle = defineClip({ id: `${P}/idle`, rig: RIG, duration: 14, loop: true, ...loop(28, u => {
    const breath = Math.sin(TAU * u * 3), settle = Math.sin(TAU * u * 2 + 1.4);
    return plus(REST, {
      BotTorso: [breath * 0.008, settle * 0.015, settle * 0.008], BotHead: [settle * 0.035, lookAt(u, LOOK), 0],
      "ToolUpper.L": [settle * 0.018, 0, 0], "ToolFore.L": [settle * 0.035, 0, 0], "ToolFore.R": [breath * 0.016, 0, 0],
    });
  }) });
  /**
   * Driving at `speed`: the chassis pitched `lean` into it and rocking `rock` over its wheels once every `stride` metres,
   * the tools swinging, the head held forward.
   */
  const drive = (name: string, speed: number, stride: number, lean: number, rock: number) =>
    defineClip({ id: `${P}/${name}`, rig: RIG, duration: stride / speed, loop: true, speed, ...loop(12, u => {
      const sway = Math.sin(TAU * u);
      return plus(REST, {
        Chassis: [lean, 0, sway * rock], "ToolUpper.L": [sway * 0.07, 0, 0], "ToolUpper.R": [-sway * 0.07, 0, 0],
        $root: [0, Math.abs(sway) * 0.012, 0],
      });
    }) });
  const gaits = [
    drive("walk", ENEMY_SPEED.walk, 2.7, 0.035, 0.015), drive("run", ENEMY_SPEED.run, 5.6, 0.07, 0.02), drive("dash", ENEMY_SPEED.dash, 9, 0.1, 0.012),
  ];

  /** Its lunge: the chassis crouches and draws back as the right arm cocks high, then drives in, the claw punched out ahead. */
  const WIND: Frame = { $root: [0, -0.08, -0.054], Chassis: [0.08, 0, 0], BotTorso: [-0.1, 0, 0], "ToolUpper.L": [-0.2, 0, 0], "ToolUpper.R": [-0.9, 0, 0], "ToolFore.R": [-0.6, 0, 0] };
  const STRIKE: Frame = { $root: [0, 0, 0.3], Chassis: [-0.06, 0, 0], BotTorso: [0.12, 0, 0], "ToolUpper.R": [-0.65, 0, 0], "ToolFore.R": [0.3, 0, 0] };

  /**
   * A jab chops the bright claw down from high over the shoulder: the drone rocks back on its springs with the torso wound
   * against the blow, then lurches in on its wheels as the torso pitches and turns into it, the claw driven down past the
   * target. The ready holds the claw at chest height (ToolUpper.R −0.32, ToolFore.R −0.37); −x raises an arm forward.
   */
  const JAB_CHOP = swing(`${P}/jab-chop`, RIG, "JAB", "ToolFore.R", {
    cock: { $root: [0, 0, -0.05], Chassis: [0.08, 0, 0], BotTorso: [-0.22, 0.35, 0.05], BotHead: [0.1, -0.05, 0], "ToolUpper.R": [-0.9, 0, 0.2], "ToolFore.R": [-0.65, 0, 0], "ToolUpper.L": [0.15, 0, -0.1], "ToolFore.L": [0.2, 0, 0] },
    contact: { $root: [0, 0, 0.1], Chassis: [-0.08, 0, 0], BotTorso: [0.28, -0.25, 0], BotHead: [-0.08, 0.05, 0], "ToolUpper.R": [-0.4, 0, 0], "ToolFore.R": [0.4, 0, 0], "ToolUpper.L": [-0.1, 0, 0], "ToolFore.L": [-0.1, 0, 0] },
    through: { $root: [0, 0, 0.28], Chassis: [-0.1, 0, 0], BotTorso: [0.32, -0.38, 0.06], BotHead: [-0.02, 0.05, 0], "ToolUpper.R": [0.02, 0, -0.05], "ToolFore.R": [0.42, 0, 0], "ToolUpper.L": [-0.18, 0, -0.05], "ToolFore.L": [-0.12, 0, 0] },
  });
  /**
   * Or it draws the claw back beside the torso, the right shoulder turned away, then lurches in and punches it straight
   * out at the target, the shoulder turned through.
   */
  const JAB_THRUST = swing(`${P}/jab-thrust`, RIG, "JAB", "ToolFore.R", {
    cock: { $root: [0, 0, -0.05], Chassis: [0.06, 0, 0], BotTorso: [-0.15, 0.45, 0], BotHead: [0.05, -0.08, 0], "ToolUpper.R": [0.5, 0, 0.15], "ToolFore.R": [-0.85, 0, 0], "ToolUpper.L": [-0.25, 0, 0], "ToolFore.L": [-0.1, 0, 0] },
    contact: { $root: [0, 0, 0.1], Chassis: [-0.07, 0, 0], BotTorso: [0.15, -0.35, 0], BotHead: [0, 0.05, 0], "ToolUpper.R": [-0.45, 0, -0.05], "ToolFore.R": [0.42, 0, 0], "ToolUpper.L": [0.2, 0, 0], "ToolFore.L": [0.15, 0, 0] },
    through: { $root: [0, 0, 0.3], Chassis: [-0.09, 0, 0], BotTorso: [0.22, -0.5, 0], BotHead: [0.04, 0.05, 0], "ToolUpper.R": [-0.52, 0, -0.08], "ToolFore.R": [0.47, 0, 0], "ToolUpper.L": [0.25, 0, 0], "ToolFore.L": [0.2, 0, 0] },
  });
  /**
   * A blow from ahead knocks it back on its wheels, the torso rocked back and the claws flung up; one from behind shoves
   * it on, the torso pitched forward over the claws; one on its left rolls it away to the right.
   */
  const BLOWS: Blows = {
    front: {
      $root: [0, 0, -0.13], Chassis: [0.12, 0, 0], BotTorso: [-0.3, 0, 0], BotHead: [-0.16, 0, 0],
      "ToolUpper.L": [-0.33, 0, 0], "ToolUpper.R": [-0.33, 0, 0], "ToolFore.L": [-0.26, 0, 0], "ToolFore.R": [-0.26, 0, 0],
    },
    back: {
      $root: [0, 0, 0.1], Chassis: [-0.08, 0, 0], BotTorso: [0.21, 0, 0], BotHead: [0.05, 0, 0],
      "ToolUpper.L": [-0.2, 0, 0], "ToolUpper.R": [-0.2, 0, 0], "ToolFore.L": [-0.16, 0, 0], "ToolFore.R": [-0.16, 0, 0],
    },
    left: { $root: [-0.09, 0, 0], Chassis: [0, 0, 0.2], BotTorso: [0, -0.26, 0.3], BotHead: [0, 0.13, 0.08], "ToolUpper.L": [0, 0, -0.26], "ToolUpper.R": [0, 0, -0.2] },
  };

  return {
    idle,
    forward: gaits,
    // At the ready: both claws up before it, breathing with the torso.
    ready: ready(`${P}/ready`, RIG, 1.2, {
      BotTorso: [0.05, 0, 0], "ToolUpper.R": [-0.32, 0, 0.04], "ToolFore.R": [-0.37, 0, 0], "ToolUpper.L": [-0.28, 0, -0.07], "ToolFore.L": [-0.3, 0, 0],
    }, {
      BotTorso: [0.04, 0, 0], "ToolUpper.R": [-0.08, 0, 0], "ToolFore.R": [-0.1, 0, 0], "ToolUpper.L": [0.05, 0, 0], "ToolFore.L": [0.06, 0, 0],
    }),
    windups: { LUNGE: windup(`${P}/lunge`, RIG, REST, WIND, STRIKE) },
    releases: { LUNGE: release(`${P}/lunge-release`, RIG, REST, STRIKE) },
    swings: { JAB: [JAB_CHOP, JAB_THRUST] },
    stagger: stagger(`${P}/stagger`, RIG, { Chassis: [0, 0, 0.1], BotTorso: [0, 0, 0.08], BotHead: [0.25, 0, 0] }),
    hits: flinches(P, RIG, BLOWS),
    recoil: kick(`${P}/recoil`, RIG, 1 / 6, { "ToolFore.R": [-0.38, 0, 0], BotTorso: [-0.035, 0, 0] }),
    // The barrel folds over its axle with a slight list; the limp tools make one small landing response.
    death: deaths(P, RIG, REST, {
      blow: { BotTorso: [-0.06, 0, 0], BotHead: [-0.04, 0, 0], "ToolUpper.L": [-0.06, 0, 0], "ToolUpper.R": [-0.06, 0, 0] },
      slump: {
        root: [0.08, 0, -0.12],
        BotTorso: [0.28, 0.1, -0.15], BotHead: [0.2, 0, -0.08],
        "ToolUpper.L": [-0.28, 0, 0.15], "ToolUpper.R": [-0.28, 0, 0.15], "ToolFore.L": [0.15, 0, 0], "ToolFore.R": [0.15, 0, 0],
      },
      impact: { BotHead: [-0.04, 0, 0], "ToolUpper.L": [-0.05, 0, 0], "ToolUpper.R": [-0.05, 0, 0] },
    }),
    // The wheels roll a revolution every 1.3 m.
    spins: [{ clip: spin(`${P}/wheels`, RIG, { "WheelFront.L": [1, 0, 0], "WheelRear.L": [1, 0, 0], "WheelFront.R": [1, 0, 0], "WheelRear.R": [1, 0, 0] }, 1, 1.3), per: "metre" }],
    aim: { yaw: { BotHead: 1 }, limits: [1.2, 0] },
  };
}

/** Part pairs that touch by design (`*` any run of characters): joints seated in sockets, wheels under fenders. The clearance gate lets them sink no deeper than at rest. */
export const DRONE_CONTACTS: readonly (readonly [string, string])[] = [
  // The tyres turn on their axles and under their fenders' hoods.
  ["axle-*", "tyre-*"], ["tyre-*", "fender-*"], ["hubcap-*", "fender-*"],
  // The barrel's waist ball seated in the apron; the neck ball in the barrel's top; each shoulder ball in its pod.
  ["waist", "apron"], ["neck", "torso"], ["shoulder.*", "shoulder-pod.*"],
  // Each bellows' foot on the elbow's axle.
  ["upper-arm.*", "elbow.*"],
];

export const rig = RIG;
export const scale = 1.2;
export const contacts = DRONE_CONTACTS;
export const clips = droneClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => droneParts(kit, "plain"),
  anchors: {
    muzzle: { bone: "ToolFore.R", at: CLAMP_MOUTH },
    head: { bone: "BotHead", at: HEAD_ANCHOR },
  },
});
