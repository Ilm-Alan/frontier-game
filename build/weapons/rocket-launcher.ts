import type { Manifold } from "manifold-3d";
import type { Vec3 } from "../core/types";
import type { AssetDocument, MeshData } from "../core/mesh";
import type { ShipPaint } from "../ship/parts";
import type { GeometryKit, PersonKit, WeaponPerson } from "./kit/model";
import type { Stance } from "../../src/client/anim/animator";
import type { Clip, Frame } from "../../src/client/anim/clip";
import type { Hold } from "../../src/client/anim/person/holds";

export const root = "weapon:ROCKET_LAUNCHER";
/** Where its bore ends: the geometry's `anchor:muzzle`. */
export const muzzle: Readonly<Vec3> = [0, 0.14, 0.65];

export function geometry(kit: GeometryKit): AssetDocument {
  const { PERSON_HOLD, assertClosed, band, box, drum, fromEuler, glow, lathe, painted, ring, rotate, rounded, shipPaint, toMesh } = kit;
  // Hand-socket frame: +z fires, +y is up. The grips retain the shared two-hand sockets.
  const SUPPORT: Vec3 = [...PERSON_HOLD.support];
  const AXIS = rotate(fromEuler(PERSON_HOLD.supportTurn), [0, -1, 0]);
  const along = (s: number): Vec3 => [SUPPORT[0] + AXIS[0] * s, SUPPORT[1] + AXIS[1] * s, SUPPORT[2] + AXIS[2] * s];
  const BORE = 0.14;
  const MUZZLE = 0.64;
  const SPAN = [-0.125, 0.3] as const;
  const PRIMARY: ShipPaint = { tint: "primary", value: [0.35, 1] };
  const SECONDARY: ShipPaint = { tint: "secondary", value: [0.3, 1] };
  const ACCENT: ShipPaint = { tint: "accent", value: [0.35, 1] };
  const CHROME: ShipPaint = { swatch: "chrome" };
  const RUBBER: ShipPaint = { swatch: "rubber" };
  const at = (z: number): Vec3 => [0, BORE, z];

  function closed(solid: Manifold, name: string): MeshData {
    if (solid.status() !== "NoError") throw new Error(`${name}: not a closed manifold`);
    const mesh = toMesh(solid);
    assertClosed(mesh, name);
    return mesh;
  }

  const solids: [Manifold, ShipPaint][] = [
    // An enamel pressure jacket with a shouldered breech and a tapered launch end.
    // The profile returns along the bore: no front disc masquerading as an opening.
    [lathe([
      [0.081, -0.2], [0.103, -0.2], [0.116, -0.187], [0.116, 0.18],
      [0.111, 0.195], [0.101, 0.39], [0.101, 0.49], [0.113, 0.545],
      [0.113, 0.59], [0.081, 0.59],
    ], at(0), "z", 40), PRIMARY],
    // A deep, dark liner sits behind the machined muzzle crown. The crown's bevel
    // exposes its thickness, with the liner ending 4 cm behind the muzzle face.
    [ring(0.075, 0.085, 0.77, 0.002, at(0.215), "z", 40), { tint: "secondary", value: [0.16, 0.45] }],
    [ring(0.077, 0.125, 0.065, 0.006, at(MUZZLE - 0.0325), "z", 40), CHROME],
    [drum(0.084, 0.026, 0.004, at(-0.181), "z", 32), RUBBER],
    [drum(0.108, 0.052, 0.009, at(-0.224), "z", 40), SECONDARY],
    [ring(0.101, 0.12, 0.028, 0.004, at(-0.19), "z", 40), CHROME],
    [band(0.116, 0.012, at(0.155), "z", 40), ACCENT],
    [ring(0.097, 0.109, 0.038, 0.003, at(0.425), "z", 40), ACCENT],
    // A broad chamfered receiver carries the jacket and both grips. Raised cheek
    // castings wrap its shoulders, rather than thin rods pretending to be fins.
    [box([0.13, 0.072, 0.49], 0.012, [0, 0.047, 0.095]), SECONDARY],
    ...[-1, 1].flatMap(side => [
      [box([0.04, 0.108, 0.32], 0.012, [side * 0.115, 0.108, -0.005]), SECONDARY],
      // A shallow rebate and a smaller enamel insert leave a visible metal lip.
      [box([0.012, 0.066, 0.232], 0.004, [side * 0.132, 0.11, -0.018])
        .subtract(box([0.012, 0.054, 0.216], 0.002, [side * 0.138, 0.11, -0.018])), CHROME],
      [box([0.009, 0.052, 0.214], 0.003, [side * 0.1315, 0.11, -0.018]), PRIMARY],
    ] as [Manifold, ShipPaint][]),
    // The pistol grip has broad rubber faces and a fitted metal heel. Its neck
    // sinks into the receiver; the grip's centreline passes through the fist.
    [box([0.055, 0.15, 0.065], 0.009, [0, -0.035, -0.017], [18, 0, 0]), RUBBER],
    [box([0.06, 0.025, 0.07], 0.005, [0, -0.102, -0.039], [18, 0, 0]), CHROME],
    // A wide saddle joins the front grip to the receiver without changing the
    // support hand's authored axis. The rubber overlaps the saddle's neck.
    [box([0.073, 0.035, 0.09], 0.007, [0, 0.023, SUPPORT[2]]), ACCENT],
    [rounded([[0, 0.025, SUPPORT[2] - 0.018], [0, 0.025, SUPPORT[2] + 0.018], along(-0.04)], 0.019, 16), CHROME],
    [rounded([along(-0.04), along(0.065)], 0.024, 16), RUBBER],
    // A low optical sight on a solid dorsal shoe, with its lens recessed inside
    // a real bezel. It stays below y=.30 and cannot float above the jacket.
    [box([0.048, 0.037, 0.18], 0.006, [0, 0.252, -0.035]), SECONDARY],
    [drum(0.02, 0.15, 0.004, [0, 0.279, -0.025], "z", 32), PRIMARY],
    [ring(0.014, 0.02, 0.024, 0.002, [0, 0.279, 0.052], "z", 32), CHROME],
  ];
  return {
    id: "weapons", root,
    parts: [
      ...solids.map(([solid, paint], i) => {
        const name = `rocket-launcher.${i}`;
        const mesh = closed(solid, name);
        return { name, mesh: painted(mesh, paint, SPAN), paint: shipPaint(paint, false, "actor"), occludes: true, uvs: "value" as const };
      }),
      { name: "rocket-launcher.sight", mesh: closed(drum(0.0145, 0.004, 0.001, [0, 0.279, 0.052], "z", 32), "rocket-launcher.sight"), paint: glow("plasma"), occludes: false },
    ],
    anchors: [
      { name: "anchor:grip", position: [0, 0, 0], extras: { anchor: "grip" } },
      { name: "anchor:support", position: SUPPORT, extras: { anchor: "support" } },
      { name: "anchor:muzzle", position: [...muzzle], extras: { anchor: "muzzle" } },
    ],
  };
}

export function person(kit: PersonKit): WeaponPerson {
  const { ABSORB, ANKLE, RATE, TAU, WEIGHTS, READY, STANDING, bakePerson, combatStand, effectOf, fromEuler, goal, GROUNDED, recoil, shot, smooth, trackOf, twoHandHeld, ability, GESTURE_STAND, MAX_LAG, plus, upperShot, fists, loop } = kit;
  /**
   * The launcher rides outside the right shoulder, canted outward so its thick tube and breech clear the helmet and
   * its trigger hand's cuff. The left shoulder leads to the fore-grip; both elbows stay open beneath the tube.
   * Carry retains that side cradle with the muzzle slightly lowered, never swinging the breech across the chest.
   * Through Upkeep the tube tips up off the shoulder, its muzzle raised to draw the Energy in and its breech low behind
   * the shoulder to vent.
   */
  const LAUNCHER_HOLD = {
    aim: { at: [-0.5, 1.55, 0.23], gun: [0, 0, 0.35], pole: [-1, -0.5, -0.2] } as Hold,
    carry: { at: [-0.5, 1.55, 0.21], gun: [0.08, 0, 0.35], pole: [-1, -0.5, -0.2] } as Hold,
    charge: { at: [-0.5, 1.55, 0.23], gun: [0, 0, 0.35], pole: [-1, -0.5, -0.2] } as Hold,
    upkeep: { at: [-0.47, 1.5, 0.2], gun: [-0.42, 0, 0.27], pole: [-1, -0.6, -0.2] } as Hold,
  } as const;

  // ---- the launcher --------------------------------------------------------------------------------------------------

  /** The left shoulder leads to the fore-grip while the canted tube and breech ride outside the right shoulder. */
  const LAUNCHER_AIM: Frame = {
    Spine: [0.02, -0.12, 0], Chest: [0.04, -0.55, 0], Neck: [0, 0.28, 0], Head: [0.02, 0.22, 0],
    "Clavicle.L": [0, -0.24, 0], "Clavicle.R": [0, 0, 0],
    ...fists(1.15),
  };
  const launcherAim = twoHandHeld("person/launcher-aim", () => LAUNCHER_AIM, () => goal(LAUNCHER_HOLD.aim));
  const launcherCarry = twoHandHeld("person/launcher-carry", () => ({
    Spine: [0, -0.1, 0], Chest: [0.02, -0.4, 0], Neck: [0, 0.2, 0], Head: [0, 0.17, 0],
    "Clavicle.L": [0, -0.2, 0], "Clavicle.R": [0, 0, 0],
    ...fists(1.15),
  }), () => goal(LAUNCHER_HOLD.carry), 1, STANDING);
  /**
   * Seat the load promptly, carry its weight through the middle, then tighten into release readiness. The long
   * warhead has a working hold with two small weight transfers, not one little gesture slowed across 5.5 seconds.
   * Only cast progress samples these non-looping clips; their final containment pose never fires on its own.
   */
  function rocketCharge(id: string, seconds: number, mass: number, cold = false): Clip {
    const brace = (u: number) => smooth(u / 0.16);
    const seat = (u: number) => smooth(u / 0.07) * (1 - smooth((u - 0.1) / 0.14));
    const tension = (u: number) => smooth((u - 0.66) / 0.34);
    const working = (u: number) => smooth((u - 0.2) / 0.12) * (1 - smooth((u - 0.82) / 0.18));
    const transfer = (u: number) => mass > 1 ? Math.sin(TAU * 2 * (u - 0.2)) * working(u) : 0;
    return twoHandHeld(id, u => {
      const b = brace(u), s = seat(u), t = tension(u);
      const breath = Math.sin(TAU * u * (mass > 1 ? 5 : 2)) * working(u);
      return {
        ...LAUNCHER_AIM,
        Spine: [0.02 + 0.025 * mass * b + 0.012 * t, -0.12, 0.014 * transfer(u)],
        Chest: [0.04 + 0.055 * mass * b + 0.028 * s + 0.025 * t + 0.006 * breath, -0.55 - (cold ? 0.025 : 0.012) * b, -0.012 * transfer(u)],
        Neck: [-0.035 * mass * b - 0.015 * t, 0.28, 0],
        Head: [0.02 + 0.015 * b, 0.22, 0],
        "Clavicle.R": [0, -0.025 * b, -0.045 * mass * b - 0.025 * t - 0.025 * transfer(u)],
        "Clavicle.L": [0, -0.24 - 0.025 * b, 0.025 * mass * b + 0.025 * transfer(u)],
      };
    }, u => {
      const a = LAUNCHER_HOLD.aim, s = seat(u), t = tension(u);
      return {
        at: [a.at[0] - 0.008 * mass * brace(u), a.at[1] - 0.028 * s - 0.014 * transfer(u) + 0.012 * t, a.at[2] + 0.012 * brace(u)],
        q: fromEuler([0.025 * s, 0, a.gun[2] + (cold ? 0.025 : 0.012) * s]), pole: a.pole,
      };
    }, Math.ceil(seconds * RATE), READY, seconds, false);
  }
  const explosiveCharge = rocketCharge("person/launcher-explosive-charge", 2.5, 1);
  const cryoCharge = rocketCharge("person/launcher-cryo-charge", 2, 0.8, true);
  const heavyCharge = rocketCharge("person/launcher-heavy-charge", 5.5, 1.6);
  /** Acquire the target, draw the field into containment, then hold the tube steady under a steadily rising load. */
  const stasisCharge = twoHandHeld("person/launcher-stasis-charge", u => {
    const acquire = smooth(u / 0.28), load = smooth((u - 0.18) / 0.38), contain = smooth((u - 0.64) / 0.36);
    return {
      ...LAUNCHER_AIM,
      Spine: [0.02 + 0.045 * load, -0.12 + 0.025 * acquire, 0],
      Chest: [0.04 + 0.035 * acquire + 0.025 * contain, -0.55 + 0.055 * load, 0],
      Neck: [-0.035 * load, 0.28 - 0.025 * load, 0],
      Head: [0.02 - 0.025 * acquire, 0.22 - 0.02 * load, 0],
      "Clavicle.R": [0, -0.04 * load, -0.065 * contain],
      "Clavicle.L": [0, -0.24 + 0.035 * load, 0.045 * contain],
    };
  }, u => {
    const a = LAUNCHER_HOLD.aim, acquire = smooth(u / 0.28), load = smooth((u - 0.18) / 0.38), contain = smooth((u - 0.64) / 0.36);
    return {
      at: [a.at[0] - 0.012 * load, a.at[1] + 0.025 * acquire - 0.012 * contain, a.at[2] + 0.025 * load],
      q: fromEuler([0.035 * (1 - acquire), 0, a.gun[2] - 0.025 * contain]), pole: a.pole,
    };
  }, 90, READY, 1.5, false);

  /** Upkeep's channel (content/abilities.ts UPKEEP), seconds: its charge clip spans it whole, so cast progress samples it. */
  const UPKEEP_SECONDS = effectOf(ability("UPKEEP"), "RESTORE")!.seconds;
  /**
   * One haul of Upkeep's absorb `s` seconds in (beats.ts ABSORB), as shares: the muzzle reaches up to draw the Energy in
   * (`draw`), the tube takes it at the slam and drives back into the shoulder as the breech vents (`take`), and the chest
   * jolts up as it lands (`jolt`). Each is nothing at the haul's ends, so the hauls run on seamlessly.
   */
  function haul(s: number): { draw: number; take: number; jolt: number } {
    const slam = ABSORB.slam;
    s %= ABSORB.seconds;
    return {
      draw: smooth((s - 0.04) / (slam - 0.1)) * (1 - smooth((s - slam + 0.03) / 0.06)),
      take: smooth((s - slam + 0.04) / 0.04) * (1 - smooth((s - slam - 0.06) / 0.45)),
      jolt: smooth((s - slam - 0.06) / 0.08) * (1 - smooth((s - slam - 0.16) / 0.3)),
    };
  }
  /**
   * Upkeep through the launcher, crouched and watching the fight (`upkeepBrace` holds the legs): the tube tipped up off
   * the shoulder, the chest opening as the muzzle reaches to draw, then hunching over the tube as it slams back into the
   * shoulder, the right shoulder driven back with it, the head held level on the fight throughout.
   */
  const upkeepCharge = twoHandHeld("person/launcher-upkeep", u => {
    const { draw: d, take: k, jolt: j } = haul(u * UPKEEP_SECONDS);
    return {
      ...LAUNCHER_AIM,
      Spine: [0.06 + 0.05 * k, -0.12, 0],
      Chest: [0.08 - 0.07 * d + 0.12 * k - 0.06 * j, -0.5, 0],
      Neck: [-0.06 + 0.04 * d - 0.12 * k + 0.04 * j, 0.26, 0],
      Head: [-0.02 - 0.06 * k, 0.2, 0],
      "Clavicle.R": [0, -0.06 * k, -0.03 * d + 0.03 * k],
      "Clavicle.L": [0, -0.24 - 0.03 * d, 0.03 * k],
    };
  }, u => {
    const { draw: d, take: k } = haul(u * UPKEEP_SECONDS), a = LAUNCHER_HOLD.upkeep;
    return {
      at: [a.at[0] + 0.01 * k, a.at[1] + 0.025 * d - 0.03 * k, a.at[2] + 0.03 * d - 0.06 * k],
      q: fromEuler([a.gun[0] - 0.1 * d + 0.14 * k, a.gun[1], a.gun[2]]), pole: a.pole,
    };
  }, Math.ceil(UPKEEP_SECONDS * RATE), READY, UPKEEP_SECONDS, false);
  /**
   * Upkeep's legs (PERSON_ACTIONS `recharge`, looped through the channel over the launcher's `upkeepCharge`): the combat
   * stand's stagger, wider and sunk low, the hips pitched over the knees, dropping further with each haul's slam.
   */
  const upkeepBrace = bakePerson({
    id: "person/upkeep-brace", rig: "PERSON", duration: ABSORB.seconds, loop: true,
    ...loop(30, u => {
      const { take: k, jolt: j } = haul(u * ABSORB.seconds);
      return {
        Hips: [0.16 + 0.08 * k - 0.03 * j, -0.16, 0], Spine: [-0.05 - 0.03 * k, 0.07, 0],
        $root: [-0.01, -0.12 - 0.05 * k + 0.015 * j, -0.03 - 0.015 * k],
      };
    }),
    curves: GROUNDED,
  }, {
    feet: side => side === "L" ? { at: [0.2, ANKLE, 0.15], sole: [0, 0.15, 0] } : { at: [-0.24, ANKLE, -0.24], sole: [0, -0.5, 0] },
    count: 30,
  });
  const launcherCharges = {
    EXPLOSIVE_ROCKET: explosiveCharge, CRYO_ROCKET: cryoCharge, HEAVY_WARHEAD: heavyCharge, STASIS: stasisCharge, UPKEEP: upkeepCharge,
  };

  // A rocket leaves under its own thrust: a measured lift and body response, not the SMG's chatter or a rifle's hard setback.
  const launcherFire = shot("person/launcher-explosive-rocket", launcherAim, 0.55,
    recoil({ rise: 0.065, back: 0.004, lift: 0.008, chest: 0.025, rock: 0.008, attack: 0.055, settle: 0.2 }));
  const launcher: Stance = {
    idle: launcherCarry, aim: launcherAim, charges: launcherCharges,
    weights: WEIGHTS, track: trackOf(launcherAim, explosiveCharge, launcherCharges), stand: combatStand,
    fire: {
      default: launcherFire,
      EXPLOSIVE_ROCKET: launcherFire,
      CRYO_ROCKET: shot("person/launcher-cryo-rocket", launcherAim, 0.5,
        recoil({ rise: 0.05, back: 0.003, lift: 0.006, chest: 0.02, rock: 0.006, attack: 0.05, settle: 0.18 })),
      HEAVY_WARHEAD: shot("person/launcher-heavy-warhead", launcherAim, 0.75,
        recoil({ rise: 0.095, back: 0.006, lift: 0.012, chest: 0.04, rock: 0.012, attack: 0.065, settle: 0.28 })),
      // Open containment with a controlled forward pulse, keep the target through the follow-through, then recover.
      STASIS: shot("person/launcher-stasis-release", launcherAim, 0.8, t => {
        const pulse = smooth(t / 0.075) * (1 - smooth((t - 0.18) / 0.32));
        const follow = smooth(t / 0.12) * (1 - smooth((t - 0.28) / 0.36));
        return {
          gun: { back: -0.025 * pulse, lift: 0.012 * pulse, rise: -0.045 * pulse, roll: -0.06 * follow },
          body: { Chest: [0.045 * follow, 0.025 * follow, 0], Spine: [0.018 * follow, 0, 0], Neck: [-0.05 * follow, -0.025 * follow, 0] },
          root: [0, -0.004 * follow, 0.008 * follow],
        };
      }),
    },
  };
  /** Seconds into each gesture's clip that it tells (the sound and the effect land on it). */
  const MOMENT = { cryoBurst: 0.22, phaseShift: 0.12 } as const;
  /** The cryogenic emitter vents downward as the free palm drives out toward the floor. */
  const cryoBurst = upperShot("person/cryo-burst", 0.7, [
    [0, GESTURE_STAND],
    [0.1, plus(GESTURE_STAND, { Chest: [0.08, 0.1, 0], "UpperArm.L": [-0.45, 0, 0.5], "Forearm.L": [-1.8, 0, 0], ...fists(0.9) })],
    [MOMENT.cryoBurst, plus(GESTURE_STAND, { Spine: [0.07, 0, 0], Chest: [0.1, -0.08, 0], "UpperArm.L": [0.2, 0, 0.55],
      "Forearm.L": [-0.35, 0, 0], "Hand.L": [0, 0, -0.3], ...fists(0.15) })],
    [0.38, plus(GESTURE_STAND, { Chest: [0.05, -0.04, 0], "UpperArm.L": [0.1, 0, 0.4], "Forearm.L": [-0.45, 0, 0], ...fists(0.2) })],
    [0.7 - MAX_LAG, GESTURE_STAND, "hold"],
  ]);

  /** A quick wrist-control tap and compact shoulder tuck through the blink. */
  const phaseShift = upperShot("person/phase-shift", 0.55, [
    [0, GESTURE_STAND],
    [MOMENT.phaseShift, plus(GESTURE_STAND, { Spine: [0.04, -0.1, 0], Chest: [0.12, -0.14, 0], "Clavicle.L": [0, 0.1, 0.12],
      "UpperArm.L": [-0.45, 0, 0.75], "Forearm.L": [-1.9, 0, 0], ...fists(0.7) })],
    [0.27, plus(GESTURE_STAND, { Chest: [0.06, 0.08, 0], "UpperArm.L": [-0.15, 0, 0.35], "Forearm.L": [-0.9, 0, 0], ...fists(0.4) })],
    [0.55 - MAX_LAG, GESTURE_STAND, "hold"],
  ]);
  return { stance: launcher, actions: {
    recharge: { clip: upkeepBrace, layer: "full", fade: 0.2, moment: 0 },
    cryoBurst: { clip: cryoBurst, layer: "upper", fade: 0.1, moment: MOMENT.cryoBurst },
    phaseShift: { clip: phaseShift, layer: "upper", fade: 0.06, moment: MOMENT.phaseShift },
  } };
}
