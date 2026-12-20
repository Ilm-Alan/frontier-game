// The `weapons` pack's `weapon:HAND_CANNON` root, the pistol, as an atomic-age
// ray gun. Its enamel follows the equipped item's palette, with fixed chrome and rubber fittings. Separate emissive
// geometry supplies the atomic-orange muzzle lens and rear power cell; grip and muzzle anchors use the same frame.
//
// Authored in the person's hand-socket frame (src/shared/person.ts): the barrel along +z,
// the top +y, the grip at the origin (`anchor:grip`) where the right fist's socket sits; the client mounts that frame
// on Socket.Hand.R with no further turn (view/actors.ts). It reads by outline at 7 m as a fat finned
// barrel: three big chrome cooling fins on a short barrel ahead of an egg-shaped receiver, a swept dorsal fin, a
// flared emitter bell and the glowing bulb behind the fist.
import type { Manifold } from "manifold-3d";
import type { Vec3 } from "../core/types";
import type { AssetDocument, MeshData } from "../core/mesh";
import type { ShipPaint } from "../ship/parts";
import type { GeometryKit, PersonKit, WeaponPerson } from "./kit/model";
import type { Stance } from "../../src/client/anim/animator";
import type { Frame } from "../../src/client/anim/clip";
import type { Hold } from "../../src/client/anim/person/holds";
import type { Euler } from "../../src/client/anim/quat";

export const root = "weapon:HAND_CANNON";
/** Where its bore ends: the geometry's `anchor:muzzle`. */
export const muzzle: Readonly<Vec3> = [0, 0.08075, 0.288];

export function geometry(kit: GeometryKit): AssetDocument {
  const { assertClosed, concat, dome, glow: glowPaint, lathe, painted, ring, rounded, shipPaint, toMesh } = kit;
  /** Final hand-socket metres; geometry and anchors need no per-piece scaling. */
  const BORE: Vec3 = [0, 0.08075, 0];
  /** The pistol's atomic orange (Effects' PISTOL family), lit from within. */
  const GLOW_PAINT = glowPaint("cannonGlow");
  /** The value ramp runs over the weapon's own height, never the ship's. */
  const SPAN = [-0.152, 0.19] as const;
  const CHROME: ShipPaint = { swatch: "chrome" };

  const at = (z: number): Vec3 => [BORE[0], BORE[1], z];

  function body(): [Manifold, ShipPaint][] {
    return [
      // The egg-shaped pressure shell ends in a stepped shoulder, not a barrel intersecting a sphere.
      [lathe([
        [0, -0.09], [0.028, -0.09], [0.036, -0.082], [0.046, -0.072],
        [0.06, -0.048], [0.066, -0.024], [0.068, -0.016], [0.068, 0.018],
        [0.064, 0.034], [0.057, 0.048], [0.057, 0.058], [0.048, 0.066],
        [0.044, 0.078], [0, 0.078],
      ], at(0), "z", 28), { tint: "primary", value: [0.35, 1] }],
      [ring(0.064, 0.071, 0.012, 0.0015, at(-0.003), "z", 28), { tint: "accent", value: [0.3, 1] }],
      // A recessed collar seats the barrel into the shell; its shoulders support the cooling hubs.
      [ring(0.035, 0.048, 0.018, 0.003, at(0.075), "z", 24), CHROME],
      [lathe([
        [0, 0.068], [0.036, 0.068], [0.039, 0.074], [0.039, 0.21],
        [0.036, 0.216], [0.036, 0.237], [0, 0.237],
      ], at(0), "z", 24), { tint: "secondary", value: [0.3, 1] }],
      // Three dished enamel webs grow from substantial hubs. Narrow chamfered rims expose the metal.
      ...[0.109, 0.15, 0.192].flatMap((z, i) => {
        const radius = 0.08 - i * 0.008;
        return [
          [lathe([
            [0, -0.012], [0.042, -0.012], [0.048, -0.007],
            [radius - 0.008, -0.0045], [radius, -0.002], [radius, 0.002],
            [radius - 0.008, 0.0045], [0.048, 0.007], [0.042, 0.012], [0, 0.012],
          ], at(z), "z", 28), { tint: "accent", value: [0.3, 1] }],
          [ring(radius - 0.004, radius + 0.002, 0.006, 0.001, at(z), "z", 28), CHROME],
        ] as [Manifold, ShipPaint][];
      }),
      // A rolled mouth and a tapered inner throat recess the lens behind the emitter's front edge.
      [lathe([
        [0, 0.222], [0.034, 0.222], [0.039, 0.229], [0.041, 0.237],
        [0.056, 0.265], [0.059, 0.274], [0.055, 0.28], [0.045, 0.28],
        [0.041, 0.273], [0.036, 0.254], [0.03, 0.247], [0, 0.247],
      ], at(0), "z", 28), CHROME],
      // The swept crest has a broad saddle sunk into the shell and a thinner, solid trailing tip.
      [rounded([
        [-0.012, 0.132, -0.058], [0.012, 0.132, -0.058],
        [-0.012, 0.133, 0.045], [0.012, 0.133, 0.045],
        [-0.004, 0.214, -0.083], [0.004, 0.214, -0.083],
        [-0.006, 0.167, -0.059], [0.006, 0.167, -0.059],
      ], 0.004, 8), { tint: "accent", value: [0.3, 1] }],
      // The bulb's neck disappears inside a metal socket and its dark insulating seat.
      [ring(0.021, 0.038, 0.024, 0.003, at(-0.086), "z", 24), CHROME],
      [ring(0.02, 0.029, 0.008, 0.0015, at(-0.098), "z", 24), { swatch: "rubber" }],
      // A tapered grip chassis meets the receiver above the fist and continues to the fitted heel.
      [rounded([
        [-0.021, 0.034, -0.031], [0.021, 0.034, -0.031],
        [-0.021, 0.028, 0.014], [0.021, 0.028, 0.014],
        [-0.019, -0.116, -0.065], [0.019, -0.116, -0.065],
        [-0.019, -0.116, -0.028], [0.019, -0.116, -0.028],
      ], 0.006, 8), { tint: "secondary", value: [0.3, 1] }],
      ...[-1, 1].map(side => [
        rounded([
          [side * 0.025, 0.017, -0.027], [side * 0.025, 0.014, 0.009],
          [side * 0.022, -0.108, -0.06], [side * 0.022, -0.108, -0.031],
        ], 0.004, 8), { swatch: "rubber" },
      ] as [Manifold, ShipPaint]),
      [rounded([
        [-0.019, -0.116, -0.064], [0.019, -0.116, -0.064],
        [-0.019, -0.116, -0.027], [0.019, -0.116, -0.027],
        [-0.017, -0.132, -0.065], [0.017, -0.132, -0.065],
        [-0.017, -0.132, -0.033], [0.017, -0.132, -0.033],
      ], 0.005, 8), CHROME],
      // One pierced surround joins the grip and receiver; the open centre is real geometry.
      [rounded([
        [-0.007, 0.023, 0.007], [0.007, 0.023, 0.007],
        [-0.007, 0.023, 0.064], [0.007, 0.023, 0.064],
        [-0.007, -0.039, 0.049], [0.007, -0.039, 0.049],
        [-0.007, -0.039, 0.002], [0.007, -0.039, 0.002],
      ], 0.005, 8).subtract(rounded([
        [-0.025, 0.009, 0.017], [0.025, 0.009, 0.017],
        [-0.025, 0.009, 0.051], [0.025, 0.009, 0.051],
        [-0.025, -0.026, 0.042], [0.025, -0.026, 0.042],
        [-0.025, -0.026, 0.014], [0.025, -0.026, 0.014],
      ], 0.004, 8)), CHROME],
      [rounded([
        [-0.004, 0.021, 0.028], [0.004, 0.021, 0.028],
        [-0.004, -0.012, 0.024], [0.004, -0.012, 0.024],
        [-0.004, -0.018, 0.031], [0.004, -0.018, 0.031],
      ], 0.003, 8), { tint: "accent", value: [0.3, 1] }],
    ];
  }

  function glow(): Manifold[] {
    return [
      dome(0.04, 0.013, at(0.263), "z", 24),
      // The teardrop remains broad behind the receiver; its narrow neck fits the recessed socket.
      lathe([
        [0, -0.154], [0.019, -0.148], [0.028, -0.138], [0.032, -0.123],
        [0.029, -0.108], [0.021, -0.096], [0.019, -0.083], [0, -0.081],
      ], at(0), "z", 24),
    ];
  }

  function closed(solid: Manifold, label: string): MeshData {
    if (solid.status() !== "NoError") throw new Error(`${label}: not a closed manifold`);
    const mesh = toMesh(solid);
    assertClosed(mesh, label);
    return mesh;
  }

  const bodyMeshes = body().map(([solid, paint], i) => [painted(closed(solid, `weapon:HAND_CANNON body ${i}`), paint, SPAN), paint] as const);
  const glowMeshes = glow().map((solid, i) => closed(solid, `weapon:HAND_CANNON glow ${i}`));
  return {
    id: "weapons", root,
    parts: [
      // Each piece's paint as an actor (it moves between rooms in a hand): scheme enamel, chrome, rubber.
      ...bodyMeshes.map(([mesh, paint], i) => ({ name: `hand-cannon.${i}`, mesh, paint: shipPaint(paint, false, "actor"), occludes: true, uvs: "value" as const })),
      { name: "hand-cannon.glow", mesh: concat(glowMeshes, "hand-cannon.glow"), paint: GLOW_PAINT, occludes: false },
    ],
    anchors: [
      { name: "anchor:grip", position: [0, 0, 0], extras: { anchor: "grip" } },
      { name: "anchor:muzzle", position: [...muzzle], extras: { anchor: "muzzle" } },
    ],
  };
}

export function person(kit: PersonKit): WeaponPerson {
  const { ARM_R, ARMS, TAU, WEIGHTS, STANDING, add, bakePerson, burstOf, combatStand, fists, frameOf, fromEuler, goal, grip, kick, multiply, recoil, repeat, rotate, settle, shot, sum, trackOf, rake, loop } = kit;
  /**
   * The pistol in the right fist. Carried low ahead of the hip, clear of the swinging thigh; at the ready the arm
   * comes up from the leading shoulder, the gun level by the helmet's right cheek; braced through a charge in both fists,
   * the left cupped under the right (`cup`), the gun drawn in a little and the elbows out.
   */
  const PISTOL_HOLD = {
    aim: { at: [-0.13, 1.5, 0.56], gun: [0, 0, 0], pole: [-0.7, -1, 0] } as Hold,
    carry: { at: [-0.35, 1.15, 0.36], gun: [0.35, 0, 0.1], pole: [-1, -1, -0.1] } as Hold,
    charge: { at: [-0.12, 1.47, 0.46], gun: [0.03, 0, 0], pole: [-0.9, -1, 0] } as Hold,
    /** In the charge the left fist cups the right from below: its socket in the gun's frame, its turn off the gun's axes. */
    cup: { at: [0.035, -0.07, -0.01] as Readonly<Vec3>, turn: [0.5, 0, 1.2] as Euler, pole: [1, -0.6, 0] as Readonly<Vec3> },
  } as const;

  // ---- the pistol ----------------------------------------------------------------------------------------------------

  /**
   * At the ready: the chest bladed so the right shoulder leads, pitched into the aim (the helmet over the balls of the
   * feet), the head turned back to the front and tipped to the gun; the right arm up straight from it with the gun level
   * under the eye line. The left arm is left to the stride.
   */
  const PISTOL_AIM: Frame = {
    Spine: [0.04, 0.12, 0], Chest: [0.08, 0.24, 0], Neck: [0.02, -0.17, 0], Head: [0.02, -0.19, 0.05],
    "Clavicle.R": [0, 0.12, 0], "Clavicle.L": [0, 0, 0],
    "Fingers.R": [0, 0, 1.25], "Thumb.R": [0.7, 0, 0.45],
  };
  const pistolAim = bakePerson({ id: "person/pistol-aim", rig: "PERSON", duration: 1, loop: true, ...loop(1, () => PISTOL_AIM) }, {
    arms: pose => { settle(pose); grip(pose, "R", goal(PISTOL_HOLD.aim), 1); }, armBones: ARM_R, count: 1,
  });
  /** Low ready ahead of the hip: the bent arm keeps the muzzle clear of the thigh through lowering and running. */
  const pistolCarry = bakePerson({
    id: "person/pistol-carry", rig: "PERSON", duration: 1, loop: true,
    ...loop(1, () => ({
      Spine: [0, 0.04, 0], Chest: [0.02, 0.1, 0], Neck: [0, -0.07, 0], Head: [0, -0.07, 0],
      "Fingers.R": [0, 0, 1.25], "Thumb.R": [0.7, 0, 0.45],
    })),
  }, {
    arms: pose => { settle(pose, STANDING); grip(pose, "R", goal(PISTOL_HOLD.carry), 1); }, armBones: ARM_R, count: 1,
  });
  /** Braced through a charge: both fists on the gun, the left cupped under the right, the chest over them, a tremor building. */
  const pistolCharge = bakePerson({
    id: "person/pistol-charge", rig: "PERSON", duration: 1, loop: true,
    ...loop(30, u => {
      const breath = Math.sin(TAU * u);
      return {
        Spine: [0.05, 0.05, 0], Chest: [0.1 + 0.012 * breath, 0.1, 0], Neck: [0, -0.07, 0], Head: [0.05, -0.08, 0.03],
        "Clavicle.R": [0, 0.08, 0], "Clavicle.L": [0, -0.12, 0],
        ...fists(1.25),
      };
    }),
  }, {
    arms: (pose, u) => {
      settle(pose);
      const c = PISTOL_HOLD.charge, shake = (k: number, phase: number) => Math.sin(TAU * (k * u + phase));
      const at: Vec3 = [c.at[0] + 0.0025 * shake(9, 0), c.at[1] + 0.003 * shake(11, 0.25), c.at[2] + 0.002 * shake(10, 0.5)];
      grip(pose, "R", { at, q: fromEuler([c.gun[0] + 0.012 * shake(11, 0.1), c.gun[1] + 0.008 * shake(9, 0.4), c.gun[2]]), pole: c.pole }, 1);
      const gun = frameOf(pose, "Socket.Hand.R"), cup = PISTOL_HOLD.cup, chest = frameOf(pose, "Chest");
      grip(pose, "L", { at: add(gun.t, rotate(gun.q, cup.at)), q: multiply(gun.q, fromEuler(cup.turn)), pole: rotate(chest.q, cup.pole) }, 1);
    },
    armBones: ARMS, count: 30,
  });

  const raking = burstOf("RAKING_FIRE");
  const pistolFire = shot("person/pistol-fire", pistolAim, 0.4, recoil({ rise: 0.42, back: 0.045, lift: 0.012, chest: 0.075, rock: 0.015 }));
  const oneHand: Stance = {
    idle: pistolCarry,
    aim: pistolAim,
    charge: pistolCharge,
    weights: WEIGHTS, track: trackOf(pistolAim, pistolCharge), stand: combatStand,
    fire: {
      default: pistolFire,
      FIRE: pistolFire,
      // The charge let go at once: the gun thrown high, the chest knocked back, the hips rocked off the heels.
      CHARGED_SHOT: shot("person/pistol-charged-shot", pistolAim, 0.75,
        recoil({ rise: 0.62, back: 0.08, lift: 0.04, chest: 0.16, rock: 0.05, attack: 0.04, settle: 0.26, head: 0.7 })),
      // The disruptor round spins out of the barrel: the kick with the wrist corkscrewing after it.
      DISRUPTOR_ROUND: shot("person/pistol-disruptor", pistolAim, 0.5, t => sum(
        recoil({ rise: 0.3, back: 0.035, chest: 0.07, rock: 0.015 })(t),
        { gun: { roll: 0.45 * kick(t, 0.06, 0.18, 0.02) } })),
      // The shell is lobbed: the gun thrown up high and brought down slowly.
      EXPLOSIVE_SHOT: shot("person/pistol-explosive", pistolAim, 0.8,
        recoil({ rise: 0.75, back: 0.05, lift: 0.07, chest: 0.12, rock: 0.035, attack: 0.05, settle: 0.32 })),
      // Incendiary rounds go out as a double tap.
      INCENDIARY_ROUNDS: shot("person/pistol-incendiary", pistolAim, 0.5, repeat(recoil({ rise: 0.26, back: 0.03, chest: 0.05, rock: 0.01, settle: 0.1 }), 2, 0.13, [1, 0.85])),
      // The auto-pistol's stream: a light, quick kick per round.
      PULSE_ROUNDS: shot("person/pistol-pulse", pistolAim, 0.22, recoil({ rise: 0.13, back: 0.015, chest: 0.025, attack: 0.025, settle: 0.07 })),
      // Raking fire walks the stream across the target from left to right, the chest turning through it.
      RAKING_FIRE: shot("person/pistol-raking-fire", pistolAim, 0.75, rake(raking.first, 0.32, raking.count, raking.gap, { rise: 0.12, back: 0.012, chest: 0.025, settle: 0.05 })),
      // The flash is thrown high, at the target's eyes.
      BLINDING_BURST: shot("person/pistol-blinding-burst", pistolAim, 0.6, t => sum(
        recoil({ rise: 0.2, back: 0.02, chest: 0.05, rock: 0.012 })(t),
        { gun: { rise: 0.28 * kick(t, 0.08, 0.22), lift: 0.06 * kick(t, 0.08, 0.22) } })),
    },
  };
  return { stance: oneHand };
}
