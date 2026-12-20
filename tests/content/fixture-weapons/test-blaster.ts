// A fixture weapon model: what a new weapon type adds beside its content record (content/weapon-types.ts), a small two-handed
// blaster with one shot of its own. It lives in tests, not build/weapons/, so the game never discovers it.
import type { Vec3 } from "../../../build/core/types";
import type { PersonKit, WeaponGeometry, WeaponPerson } from "../../../build/weapons/kit/model";

export const root = "weapon:TEST_BLASTER";
export const muzzle: Readonly<Vec3> = [0, 0.06, 0.4];

export const geometry: WeaponGeometry = kit => {
  const { assertClosed, box, drum, painted, shipPaint, toMesh } = kit;
  const closed = (solid: Parameters<typeof toMesh>[0], label: string) => {
    const mesh = toMesh(solid);
    assertClosed(mesh, label);
    return mesh;
  };
  const SPAN = [-0.1, 0.12] as const, PRIMARY = { tint: "primary", value: [0.35, 1] } as const, CHROME = { swatch: "chrome" } as const;
  const solids = [
    [box([0.05, 0.1, 0.2], 0.01, [0, 0.03, 0.05]), PRIMARY],
    [drum(0.025, 0.3, 0.008, [0, 0.06, 0.25], "z", 12), CHROME],
  ] as const;
  return {
    id: "weapons", root,
    parts: solids.map(([solid, paint], i) => ({ name: `test-blaster.${i}`, mesh: painted(closed(solid, `test-blaster ${i}`), paint, SPAN),
      paint: shipPaint(paint, false, "actor"), occludes: true, uvs: "value" as const })),
    anchors: [
      { name: "anchor:grip", position: [0, 0, 0] as Vec3, extras: { anchor: "grip" } },
      { name: "anchor:muzzle", position: [...muzzle] as Vec3, extras: { anchor: "muzzle" } },
    ],
  };
};

export function person(kit: PersonKit): WeaponPerson {
  const { WEIGHTS, STANDING, combatStand, fists, goal, recoil, shot, trackOf, twoHandHeld } = kit;
  const hold = (at: Vec3) => goal({ at, gun: [0, 0, 0.35], pole: [-1, -0.5, -0.2] });
  const body = () => ({ ...fists(1.15) });
  const aim = twoHandHeld("person/test-blaster-aim", body, () => hold([-0.5, 1.5, 0.27]));
  const carry = twoHandHeld("person/test-blaster-carry", body, () => hold([-0.35, 1.3, 0.36]), 1, STANDING);
  const charge = twoHandHeld("person/test-blaster-charge", body, () => hold([-0.5, 1.5, 0.27]));
  const fire = shot("person/test-blaster-fire", aim, 0.3, recoil({ rise: 0.1, back: 0.01, chest: 0.03 }));
  const bolt = shot("person/test-blaster-bolt", aim, 0.4, recoil({ rise: 0.2, back: 0.02, chest: 0.05 }));
  return { stance: { idle: carry, aim, charge, weights: WEIGHTS, track: trackOf(aim, charge), stand: combatStand, fire: { default: fire, TEST_BOLT: bolt } } };
}
