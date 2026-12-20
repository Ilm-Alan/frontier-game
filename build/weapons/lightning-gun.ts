// The `weapon:LIGHTNING_GUN` model: a golden-age arc gun, a working machine rather than a soldier's rifle. Enamel follows the
// equipped item's palette; chrome, brass and rubber stay fixed. The emissive parts are electric blue (Effects' arc family),
// apart from the SMG's plasma cyan: the coil's core glowing between its windings and the arc that jumps the spark gap at
// the muzzle.
//
// Authored in the person's hand-socket frame (src/shared/person.ts): the barrel along +z, the top +y, the pistol grip at
// the origin (`anchor:grip`) where the right fist's socket sits, so the client mounts it on Socket.Hand.R with no further
// turn. The front grip is built where the person's left fist closes on it (anim/person/holds.ts PERSON_HOLD `support`,
// along that fist's grip axis), with `anchor:support` there. It reads by outline at 7 m as a short receiver under a
// capacitor can, a long brass coil of separate windings and a forked muzzle of two ceramic insulators with horned
// electrodes: a lightning rod's fork, not the SMG's ribbed drum or the launcher's fat tube.
import type { Manifold } from "manifold-3d";
import type { Vec3 } from "../core/types";
import type { AssetDocument, MeshData } from "../core/mesh";
import type { ShipPaint } from "../ship/parts";
import type { GeometryKit, PersonKit, WeaponPerson } from "./kit/model";
import type { Stance } from "../../src/client/anim/animator";
import type { Frame } from "../../src/client/anim/clip";
import type { Hold } from "../../src/client/anim/person/holds";

export const root = "weapon:LIGHTNING_GUN";
/** The bore's height over the grip, and where the arc strikes between the electrodes. */
const BORE_Y = 0.085;
const GAP = { x: 0.058, z: 0.4, horn: 0.018, tip: 0.54 } as const;
/** Where its bore ends: the geometry's `anchor:muzzle`, just past the spark gap. */
export const muzzle: Readonly<Vec3> = [0, BORE_Y, GAP.tip + 0.01];

export function geometry(kit: GeometryKit): AssetDocument {
  const { PERSON_HOLD, assertClosed, band, box, concat, cylinder, drum, fromEuler, glow, lathe, painted, rod, rotate, rounded, shipPaint, sphere, toMesh } = kit;
  /** The coil's windings along the bore, and its two flanges. */
  const COIL = { first: 0.125, pitch: 0.031, turns: 8, radius: 0.047, wire: 0.007, core: 0.04 } as const;
  const FLANGES = [0.101, 0.368] as const;
  /** Where the left fist closes (anim/person/ik.ts supportHand solves the hold to it): on the front grip under the coil. */
  const SUPPORT: Vec3 = [...PERSON_HOLD.support];
  /** The front grip's axis, downward: the left fist's grip axis on it (the fist's socket −y turned by `supportTurn`). */
  const FRONT_AXIS = rotate(fromEuler(PERSON_HOLD.supportTurn), [0, -1, 0]);
  const along = (s: number): Vec3 => [SUPPORT[0] + FRONT_AXIS[0] * s, SUPPORT[1] + FRONT_AXIS[1] * s, SUPPORT[2] + FRONT_AXIS[2] * s];
  /** Electric blue (Effects' arc family body), lit from within: the catalogue's arc glow. */
  const ARC_PAINT = glow("arc");
  /** The value ramp runs over the weapon's own height. */
  const SPAN = [-0.12, 0.2] as const;
  const CHROME: ShipPaint = { swatch: "chrome" };
  const BRASS: ShipPaint = { swatch: "brass" };
  const RUBBER: ShipPaint = { swatch: "rubber" };
  const PRIMARY: ShipPaint = { tint: "primary", value: [0.35, 1] };
  const SECONDARY: ShipPaint = { tint: "secondary", value: [0.3, 1] };
  const ACCENT: ShipPaint = { tint: "accent", value: [0.3, 1] };
  const at = (z: number): Vec3 => [0, BORE_Y, z];

  function body(): [Manifold, ShipPaint][] {
    // One ceramic insulator: a stack of sheds along +z, its foot sunk in the yoke.
    const insulator = (side: number) => lathe([
      [0, 0], [0.018, 0], [0.018, 0.01], [0.026, 0.012], [0.026, 0.02], [0.018, 0.024], [0.018, 0.034], [0.025, 0.036],
      [0.025, 0.044], [0.017, 0.048], [0.017, 0.06], [0.022, 0.062], [0.022, 0.07], [0.014, 0.075], [0, 0.075],
    ].map(([r, h]) => [r! * 1.25, h! * 1.2] as [number, number]), [side * GAP.x, BORE_Y, GAP.z], "z", 20);
    // The horned electrode rises out of the insulator's cap and leans in toward its twin, ending in a ball.
    const horn = (side: number) => rod([side * GAP.x, BORE_Y, GAP.z + 0.075], [side * GAP.horn, BORE_Y, GAP.tip], 0.0055, 8);
    return [
      // A short chamfered receiver carries everything; its flank panels sit proud of the steel.
      [box([0.076, 0.08, 0.2], 0.012, at(-0.01)), PRIMARY],
      ...[-1, 1].map(side => [box([0.012, 0.044, 0.13], 0.003, [side * 0.037, BORE_Y, -0.015]), ACCENT] as [Manifold, ShipPaint]),
      // The capacitor can lies along the receiver's spine in two chrome clamps, a brass cap at each end and a pair of
      // terminal posts; a brass conduit runs from its nose into the coil's first flange.
      [cylinder(0.032, 0.17, 0.005, [0, 0.15, -0.02], "z", 24), ACCENT],
      ...[-0.105, 0.065].map(z => [cylinder(0.034, 0.012, 0.003, [0, 0.15, z], "z", 24), BRASS] as [Manifold, ShipPaint]),
      ...[-0.06, 0.02].map(z => [band(0.034, 0.006, [0, 0.15, z], "z", 24), CHROME] as [Manifold, ShipPaint]),
      ...[-0.06, 0.03].map(z => [cylinder(0.008, 0.026, 0.002, [0, 0.18, z], "y", 12), CHROME] as [Manifold, ShipPaint]),
      [rod([0, 0.15, 0.05], [0, 0.15, 0.106], 0.008, 10), BRASS],
      // The stub stock follows the receiver's line under a fitted rubber pad.
      [box([0.058, 0.062, 0.1], 0.012, [0, 0.09, -0.155]), ACCENT],
      [box([0.064, 0.07, 0.014], 0.005, [0, 0.09, -0.21]), RUBBER],
      // The rear grip's neck sinks into the receiver; broad rubber faces end in a chrome heel.
      [box([0.056, 0.028, 0.064], 0.006, [0, 0.036, -0.005]), SECONDARY],
      [box([0.048, 0.135, 0.052], 0.007, [0, -0.03, -0.024], [18, 0, 0]), RUBBER],
      [box([0.054, 0.018, 0.06], 0.004, [0, -0.095, -0.045], [18, 0, 0]), CHROME],
      // The coil is a bobbin: a flange at each end and the windings between, brass wire wound proud of the glowing core.
      ...FLANGES.map(z => [drum(0.062, 0.016, 0.004, at(z), "z", 28), PRIMARY] as [Manifold, ShipPaint]),
      ...Array.from({ length: COIL.turns }, (_, i) =>
        [band(COIL.radius, COIL.wire, at(COIL.first + i * COIL.pitch), "z", 24), BRASS] as [Manifold, ShipPaint]),
      // The front grip's saddle clamps under the windings; its grip and heel follow the existing support-hand axis.
      [box([0.04, 0.024, 0.06], 0.005, [0, 0.023, SUPPORT[2]]), SECONDARY],
      [rounded([[0, 0.023, SUPPORT[2] - 0.017], [0, 0.023, SUPPORT[2] + 0.017], along(-0.035)], 0.014, 8), CHROME],
      [rounded([along(-0.04), along(0.058)], 0.021, 10), RUBBER],
      [rounded([along(0.057), along(0.066)], 0.023, 8), CHROME],
      // The spark gap: a yoke across the coil's end and two ceramic insulators with an open gap between them.
      [box([0.17, 0.05, 0.032], 0.006, at(0.388)), SECONDARY],
      ...[-1, 1].map(side => [insulator(side), ACCENT] as [Manifold, ShipPaint]),
      ...[-1, 1].map(side => [horn(side), CHROME] as [Manifold, ShipPaint]),
      ...[-1, 1].map(side => [sphere(0.0085, [side * GAP.horn, BORE_Y, GAP.tip], 10), CHROME] as [Manifold, ShipPaint]),
    ];
  }

  function arc(): Manifold[] {
    const y = BORE_Y, z = GAP.tip, w = GAP.horn;
    // The core burning through the windings, and a jagged arc jumping the gap between the electrode balls.
    const path: Vec3[] = [[-w, y, z], [-w * 0.5, y + 0.016, z], [0, y - 0.016, z], [w * 0.5, y + 0.016, z], [w, y, z]];
    return [
      drum(COIL.core, FLANGES[1] - FLANGES[0] + 0.024, 0.006, at((FLANGES[0] + FLANGES[1]) / 2), "z", 24),
      ...path.slice(1).map((p, i) => rod(path[i]!, p, 0.0055, 8)),
      ...path.slice(1, -1).map(p => sphere(0.0055, p, 8)),
    ];
  }

  function closed(solid: Manifold, label: string): MeshData {
    if (solid.status() !== "NoError") throw new Error(`${label}: not a closed manifold`);
    const mesh = toMesh(solid);
    assertClosed(mesh, label);
    return mesh;
  }

  const bodyMeshes = body().map(([solid, paint], i) => [painted(closed(solid, `${root} body ${i}`), paint, SPAN), paint] as const);
  const arcMeshes = arc().map((solid, i) => closed(solid, `${root} arc ${i}`));
  return {
    id: "weapons", root,
    parts: [
      // Each piece's paint as an actor (it moves between rooms in a hand): scheme enamel, chrome, brass, rubber.
      ...bodyMeshes.map(([mesh, paint], i) => ({ name: `lightning-gun.${i}`, mesh, paint: shipPaint(paint, false, "actor"), occludes: true, uvs: "value" as const })),
      { name: "lightning-gun.arc", mesh: concat(arcMeshes, "lightning-gun.arc"), paint: ARC_PAINT, occludes: false },
    ],
    anchors: [
      { name: "anchor:grip", position: [0, 0, 0], extras: { anchor: "grip" } },
      { name: "anchor:support", position: SUPPORT, extras: { anchor: "support" } },
      { name: "anchor:muzzle", position: [...muzzle], extras: { anchor: "muzzle" } },
    ],
  };
}

export function person(kit: PersonKit): WeaponPerson {
  const { TAU, WEIGHTS, STANDING, combatStand, fists, fromEuler, goal, kick, recoil, repeat, shot, sum, trackOf, twoHandHeld } = kit;
  /**
   * Held as the SMG is, both fists on it and the left on the fore-grip, but carried lower and closer: an instrument
   * pointed rather than a gun shouldered. At the ready the coil rides off the right of the helmet, where the camera
   * behind sees its glow past the cheek; carried, the spark gap tips down ahead of the knees.
   */
  const ARC_HOLD = {
    aim: { at: [-0.48, 1.46, 0.3], gun: [0, 0, 0.35], pole: [-1, -0.5, -0.2] } as Hold,
    carry: { at: [-0.33, 1.26, 0.36], gun: [0.3, 0.15, 0.2], pole: [-0.8, -1, -0.2] } as Hold,
  } as const;
  /** Pointed at the ready: the chest bladed to the fore-grip, the head up over the coil rather than down a sight. */
  const ARC_AIM: Frame = {
    Spine: [0.03, -0.12, 0], Chest: [0.08, -0.42, 0], Neck: [0, 0.25, 0], Head: [0.03, 0.25, 0.06],
    "Clavicle.L": [0, -0.22, 0], "Clavicle.R": [0, 0, -0.04],
    ...fists(1.1),
  };
  const arcAim = twoHandHeld("person/arc-aim", () => ARC_AIM, () => goal(ARC_HOLD.aim));
  const arcCarry = twoHandHeld("person/arc-carry", () => ({
    Spine: [0, -0.08, 0], Chest: [0.02, -0.28, 0], Neck: [0, 0.16, 0], Head: [0, 0.16, 0],
    "Clavicle.L": [0, -0.2, 0], "Clavicle.R": [0, 0, 0],
    ...fists(1.1),
  }), () => goal(ARC_HOLD.carry), 1, STANDING);
  /** Gathering a charge: the gun held steady at the target while a fine tremor runs through the arms, the breath held. */
  const arcCharge = twoHandHeld("person/arc-charge", u => ({
    ...ARC_AIM,
    Spine: [0.06, -0.12, 0], Chest: [0.11 + 0.01 * Math.sin(TAU * u), -0.42, 0],
  }), u => {
    const a = ARC_HOLD.aim, shake = (k: number, phase: number) => Math.sin(TAU * (k * u + phase));
    return { at: [a.at[0] + 0.003 * shake(13, 0), a.at[1] + 0.003 * shake(11, 0.3), a.at[2]], q: fromEuler([0.012 * shake(12, 0.6), a.gun[1], a.gun[2]]), pole: [-1, -0.2, -0.2] };
  }, 30);

  /** A bolt let go: a small hard jolt, the muzzle flicking up and settling at once. */
  const zap = shot("person/arc-zap", arcAim, 0.3, recoil({ rise: 0.08, back: 0.006, chest: 0.03, attack: 0.02, settle: 0.08 }));
  const stance: Stance = {
    idle: arcCarry,
    aim: arcAim,
    charge: arcCharge,
    weights: WEIGHTS, track: trackOf(arcAim, arcCharge), stand: combatStand,
    fire: {
      default: zap,
      // The big bolt: the gun bucks up and the shoulders take it.
      THUNDERBOLT: shot("person/arc-thunderbolt", arcAim, 0.6, recoil({ rise: 0.22, back: 0.012, chest: 0.08, rock: 0.025, settle: 0.2, head: 0.5 })),
      // The arc walks on through the crowd: three quick kicks.
      CHAIN_ARC: shot("person/arc-chain", arcAim, 0.55, repeat(recoil({ rise: 0.1, back: 0.008, chest: 0.04, settle: 0.06 }), 3, 0.09, [1, 0.85, 0.7])),
      // The short shock that breaks a windup: a snap of the wrist after the kick.
      SHOCK: shot("person/arc-shock", arcAim, 0.4, t => sum(
        recoil({ rise: 0.12, back: 0.01, chest: 0.05, rock: 0.01 })(t),
        { gun: { roll: 0.22 * kick(t, 0.05, 0.14, 0.02) } })),
    },
  };
  return { stance };
}
