// The `weapon:PLASMA_SMG` model: an atomic-age ray gun. Enamel follows the equipped item's palette;
// chrome and rubber stay fixed. Separate cyan emissive geometry forms the coil, recessed muzzle lens and
// dorsal power cell; Overclock adds its hot glow without replacing the model.
//
// Authored in the person's hand-socket frame (src/shared/person.ts): the barrel along +z,
// the top +y, the pistol grip at the origin (`anchor:grip`) where the right fist's socket sits, so the client mounts it
// on Socket.Hand.R with no further turn. The front grip is built where the person's left fist closes on it
// (anim/person/holds.ts PERSON_HOLD `support`, along that fist's grip axis), with `anchor:support` there; the animator's
// support-hand IK keeps the fist on it. It reads by outline at 7 m as a ribbed drum: a long chamfered receiver, a fat
// barrel drum ringed by seven chrome ribs, a flared emitter, a raked front grip and a stub stock, apart from the
// pistol's three big fins even without the glow.
import type { Manifold } from "manifold-3d";
import type { Vec3 } from "../core/types";
import type { AssetDocument, MeshData } from "../core/mesh";
import type { ShipPaint } from "../ship/parts";
import type { GeometryKit, PersonKit, WeaponPerson } from "./kit/model";
import type { Stance } from "../../src/client/anim/animator";
import type { Frame } from "../../src/client/anim/clip";
import type { Hold } from "../../src/client/anim/person/holds";

export const root = "weapon:PLASMA_SMG";
/** Where its bore ends: the geometry's `anchor:muzzle`. */
export const muzzle: Readonly<Vec3> = [0, 0.085, 0.43];

export function geometry(kit: GeometryKit): AssetDocument {
  const { PERSON_HOLD, assertClosed, band, box, concat, cylinder, dome, drum, fromEuler, glow, lathe, painted, ring, rotate, rounded, shipPaint, toMesh } = kit;
  /** The bore's height over the grip, the drum's span along it and its ribs, and the muzzle's reach. */
  const BORE_Y = 0.085;
  const MUZZLE_Z = 0.42;
  const DRUM = { from: 0.19, to: 0.36, ribs: 7, outer: 0.066, inner: 0.044 } as const;
  /** Where the left fist closes (anim/person/ik.ts supportHand solves the hold to it): on the front grip under the drum. */
  const SUPPORT: Vec3 = [...PERSON_HOLD.support];
  /** The front grip's axis, downward: the left fist's grip axis on it (the fist's socket −y turned by `supportTurn`). */
  const FRONT_AXIS = rotate(fromEuler(PERSON_HOLD.supportTurn), [0, -1, 0]);
  const along = (s: number): Vec3 => [SUPPORT[0] + FRONT_AXIS[0] * s, SUPPORT[1] + FRONT_AXIS[1] * s, SUPPORT[2] + FRONT_AXIS[2] * s];
  /** Plasma cyan (Effects' SMG family, the icons' plasma cyan), lit from within. */
  const PLASMA_PAINT = glow("plasma");
  /** The value ramp runs over the weapon's own height. */
  const SPAN = [-0.17, 0.21] as const;
  const CHROME: ShipPaint = { swatch: "chrome" };
  const PRIMARY: ShipPaint = { tint: "primary", value: [0.35, 1] };
  const SECONDARY: ShipPaint = { tint: "secondary", value: [0.3, 1] };
  const ACCENT: ShipPaint = { tint: "accent", value: [0.3, 1] };

  const at = (z: number): Vec3 => [0, BORE_Y, z];

  function body(): [Manifold, ShipPaint][] {
    const step = (DRUM.to - DRUM.from) / (DRUM.ribs - 1);
    const receiver = box([0.102, 0.094, 0.31], 0.014, [0, BORE_Y, 0.025])
      .subtract(box([0.018, 0.056, 0.254], 0.004, [-0.052, BORE_Y, 0.024]))
      .subtract(box([0.018, 0.056, 0.254], 0.004, [0.052, BORE_Y, 0.024]));
    return [
      // Broad enamel planes turn into substantial chamfers. The fitted flank housings sit in actual recessed wells,
      // with the receiver's bevelled lip visible around them rather than a stripe laid on the outside.
      [receiver, PRIMARY],
      ...[-1, 1].map(side =>
        [box([0.012, 0.048, 0.24], 0.003, [side * 0.0445, BORE_Y, 0.024]), ACCENT] as [Manifold, ShipPaint]),
      [cylinder(0.057, 0.028, 0.004, at(0.179), "z", 24), SECONDARY],
      // Seven broad, bevelled ribs carry the coil. Deep top and bottom rails overlap every rib and both end sockets,
      // making one cage rather than a stack of unsupported washers; the open flanks keep the plasma readable.
      ...Array.from({ length: DRUM.ribs }, (_, i) =>
        [ring(DRUM.inner, DRUM.outer, 0.015, 0.004, at(DRUM.from + i * step), "z", 24), CHROME] as [Manifold, ShipPaint]),
      [box([0.028, 0.024, 0.214], 0.005, [0, BORE_Y + 0.058, 0.273]), SECONDARY],
      [box([0.028, 0.024, 0.214], 0.005, [0, BORE_Y - 0.058, 0.273]), SECONDARY],
      // The emitter's stepped socket widens into a thick rolled bell. Its dark inner seat frames a recessed cyan lens.
      [lathe([[0.031, 0], [0.053, 0], [0.057, 0.004], [0.057, 0.012], [0.046, 0.019], [0.055, 0.041],
        [0.056, 0.052], [0.052, 0.058], [0.039, 0.058], [0.035, 0.052], [0.032, 0.045], [0.027, 0.01]],
      at(MUZZLE_Z - 0.058), "z", 24), CHROME],
      [ring(0.031, 0.039, 0.01, 0.002, at(MUZZLE_Z - 0.01), "z", 24), { swatch: "rubber" }],
      // A scalloped saddle sinks into the receiver and rises around the cell. Both retaining clips enter its cheeks;
      // the cell's teardrop nose remains exposed rather than becoming a conventional sight or magazine.
      [box([0.058, 0.032, 0.154], 0.006, [0, BORE_Y + 0.049, -0.025])
        .subtract(cylinder(0.028, 0.18, 0.002, [0, BORE_Y + 0.082, -0.025], "z", 18)), SECONDARY],
      ...[-0.07, 0.005].map(z =>
        [band(0.025, 0.006, [0, BORE_Y + 0.082, z], "z", 18), CHROME] as [Manifold, ShipPaint]),
      // The stock follows the receiver's bore line, leaving the trigger arm clear below its fitted rubber pad.
      [box([0.064, 0.06, 0.104], 0.012, [0, 0.09, -0.169]), ACCENT],
      [box([0.07, 0.069, 0.015], 0.005, [0, 0.09, -0.2205]), { swatch: "rubber" }],
      // The rear grip's enamel neck overlaps the receiver and its broad rubber faces terminate in a chrome heel.
      [box([0.056, 0.028, 0.064], 0.006, [0, 0.036, -0.005]), SECONDARY],
      [box([0.048, 0.135, 0.052], 0.007, [0, -0.03, -0.024], [18, 0, 0]), { swatch: "rubber" }],
      [box([0.054, 0.018, 0.06], 0.004, [0, -0.095, -0.045], [18, 0, 0]), CHROME],
      // The front yoke is rooted in the lower cage rail. Its grip and heel follow the existing support-hand axis.
      [box([0.04, 0.024, 0.06], 0.005, [0, 0.023, SUPPORT[2]]), SECONDARY],
      [rounded([[0, 0.023, SUPPORT[2] - 0.017], [0, 0.023, SUPPORT[2] + 0.017], along(-0.035)], 0.014, 8), CHROME],
      [rounded([along(-0.04), along(0.058)], 0.021, 10), { swatch: "rubber" }],
      [rounded([along(0.057), along(0.066)], 0.023, 8), CHROME],
    ];
  }

  function plasma(): Manifold[] {
    return [
      // The coil, glowing between the drum's ribs.
      drum(DRUM.inner + 0.008, DRUM.to - DRUM.from + 0.02, 0.008, at((DRUM.from + DRUM.to) / 2), "z", 24),
      // A shallow lens fills the throat; its crown stays 2 mm behind the lip but remains visible from three-quarter views.
      dome(0.035, 0.008, at(MUZZLE_Z - 0.01), "z", 24),
      // The teardrop power cell lying in its cradle, its point forward.
      lathe([[0, 0], [0.024, 0.02], [0.028, 0.06], [0.02, 0.12], [0.008, 0.15], [0, 0.155]], [0, BORE_Y + 0.082, -0.1], "z", 18),
    ];
  }

  function closed(solid: Manifold, label: string): MeshData {
    if (solid.status() !== "NoError") throw new Error(`${label}: not a closed manifold`);
    const mesh = toMesh(solid);
    assertClosed(mesh, label);
    return mesh;
  }

  const bodyMeshes = body().map(([solid, paint], i) => [painted(closed(solid, `weapon:PLASMA_SMG body ${i}`), paint, SPAN), paint] as const);
  const plasmaMeshes = plasma().map((solid, i) => closed(solid, `weapon:PLASMA_SMG plasma ${i}`));
  return {
    id: "weapons", root,
    parts: [
      // Each piece's paint as an actor (it moves between rooms in a hand): scheme enamel, chrome, rubber.
      ...bodyMeshes.map(([mesh, paint], i) => ({ name: `plasma-smg.${i}`, mesh, paint: shipPaint(paint, false, "actor"), occludes: true, uvs: "value" as const })),
      { name: "plasma-smg.plasma", mesh: concat(plasmaMeshes, "plasma-smg.plasma"), paint: PLASMA_PAINT, occludes: false },
    ],
    anchors: [
      { name: "anchor:grip", position: [0, 0, 0], extras: { anchor: "grip" } },
      { name: "anchor:support", position: SUPPORT, extras: { anchor: "support" } },
      { name: "anchor:muzzle", position: [...muzzle], extras: { anchor: "muzzle" } },
    ],
  };
}

export function person(kit: PersonKit): WeaponPerson {
  const { TAU, WEIGHTS, STANDING, burstOf, combatStand, fists, fromEuler, goal, kick, recoil, repeat, shot, sum, trackOf, twoHandHeld, rake } = kit;
  /**
   * The SMG, both fists on it, the left on the fore-grip at PERSON_HOLD `support` (the SMG's generator builds it there).
   * At the ready it is shouldered off the right of the helmet, the right elbow out, where the camera behind sees the
   * glowing drum past the helmet's cheek; carried, it lowers ahead of the torso rather than swinging across the legs.
   */
  const SMG_HOLD = {
    aim: { at: [-0.5, 1.5, 0.27], gun: [0, 0, 0.35], pole: [-1, -0.5, -0.2] } as Hold,
    carry: { at: [-0.35, 1.3, 0.36], gun: [0.25, 0.15, 0.2], pole: [-0.8, -1, -0.2] } as Hold,
  } as const;

  // ---- the SMG -------------------------------------------------------------------------------------------------------

  /**
   * Shouldered at the ready: the chest bladed so the left shoulder comes forward to the fore-grip and pitched into the
   * aim (the helmet over the balls of the feet), the right collarbone lifted under the raised elbow, the head turned back
   * to the front and down onto the sights, cheek to the stock.
   */
  const SMG_AIM: Frame = {
    Spine: [0.04, -0.12, 0], Chest: [0.1, -0.45, 0], Neck: [0.02, 0.27, 0], Head: [0.07, 0.27, 0.1],
    "Clavicle.L": [0, -0.24, 0], "Clavicle.R": [0, 0, -0.06],
    ...fists(1.15),
  };
  const smgAim = twoHandHeld("person/smg-aim", () => SMG_AIM, () => goal(SMG_HOLD.aim));
  /** Carried ahead of the body with the muzzle lowered; the fore-grip stays clear of the striding thighs. */
  const smgCarry = twoHandHeld("person/smg-carry", () => ({
    Spine: [0, -0.08, 0], Chest: [0.02, -0.3, 0], Neck: [0, 0.17, 0], Head: [0, 0.17, 0],
    "Clavicle.L": [0, -0.2, 0], "Clavicle.R": [0, 0, 0],
    ...fists(1.15),
  }), () => goal(SMG_HOLD.carry), 1, STANDING);
  /** Braced through a charge: hunched over the shouldered gun, the right elbow cranked higher, the breath swelling, a tremor in the arms. */
  const smgCharge = twoHandHeld("person/smg-charge", u => ({
    ...SMG_AIM,
    Spine: [0.08, -0.12, 0], Chest: [0.15 + 0.012 * Math.sin(TAU * u), -0.45, 0], Neck: [-0.03, 0.27, 0], Head: [0.09, 0.27, 0.12],
    "Clavicle.R": [0, 0, -0.1], "Clavicle.L": [0, -0.2, 0.03],
  }), u => {
    const a = SMG_HOLD.aim, shake = (k: number, phase: number) => Math.sin(TAU * (k * u + phase));
    return { at: [a.at[0] + 0.002 * shake(10, 0), a.at[1] + 0.002 * shake(9, 0.3), a.at[2]], q: fromEuler([0.01 * shake(11, 0.6), a.gun[1], a.gun[2]]), pole: [-1, -0.15, -0.2] };
  }, 30);

  const raking = burstOf("RAKING_FIRE"), firefly = burstOf("FIREFLY_BURST");
  const smgPulse = shot("person/smg-pulse", smgAim, 0.2, recoil({ rise: 0.07, back: 0.006, chest: 0.035, attack: 0.025, settle: 0.07 }));
  const twoHand: Stance = {
    idle: smgCarry,
    aim: smgAim,
    charge: smgCharge,
    // The stride's lean and twist show through the spine and the head; the arms are the gun's.
    weights: WEIGHTS, track: trackOf(smgAim, smgCharge), stand: combatStand,
    fire: {
      default: smgPulse,
      PULSE_ROUNDS: smgPulse,
      // Three hard bolts, the body rocking back a little further with each.
      POWER_BURST: shot("person/smg-power-burst", smgAim, 0.6, repeat(recoil({ rise: 0.15, back: 0.012, chest: 0.08, rock: 0.015, settle: 0.1 }), 3, 0.11, [1, 1.1, 1.25])),
      // The Surge let go at once: the whole body takes it, the gun thrown up, the chest knocked back, the hips rocked.
      DISCHARGE: shot("person/smg-discharge", smgAim, 0.8,
        recoil({ rise: 0.32, back: 0.012, lift: 0.016, chest: 0.09, rock: 0.04, attack: 0.04, settle: 0.28, head: 0.7 })),
      RAKING_FIRE: shot("person/smg-raking-fire", smgAim, 0.75, rake(raking.first, 0.3, raking.count, raking.gap, { rise: 0.06, back: 0.005, chest: 0.03, settle: 0.05 })),
      // The flash is thrown high, at the target's eyes.
      BLINDING_BURST: shot("person/smg-blinding-burst", smgAim, 0.6, t => sum(
        recoil({ rise: 0.12, back: 0.01, chest: 0.065, rock: 0.012 })(t),
        { gun: { rise: 0.25 * kick(t, 0.08, 0.22), lift: 0.05 * kick(t, 0.08, 0.22) } })),
      // The Firefly's burst: four quick bolts walked in a short arc across the target.
      FIREFLY_BURST: shot("person/smg-firefly-burst", smgAim, 0.55, rake(firefly.first, 0.12, firefly.count, firefly.gap, { rise: 0.09, back: 0.008, chest: 0.045, settle: 0.06 })),
      // The disruptor round spins out: a kick with the wrist turning after it.
      DISRUPTOR_ROUND: shot("person/smg-disruptor", smgAim, 0.45, t => sum(
        recoil({ rise: 0.14, back: 0.01, chest: 0.075, rock: 0.012 })(t),
        { gun: { roll: 0.25 * kick(t, 0.06, 0.16, 0.02) } })),
    },
  };
  return { stance: twoHand };
}
