// The creation portrait's lamps: a key and a fill, catalogue lamps (src/shared/fixtures.ts PORTRAIT_KEY, PORTRAIT_FILL) that
// stand round the person in the menu's open space, so the suit is lit by things that exist, white-balanced, rather than by
// a sun or a fill scaled for the picture. Each is a speck of glowing face that carries its kind's light.
import { mat4, type Vec3 } from "../../engine/math";
import type { PackLight } from "../../engine/pack-format";
import type { SceneRenderer } from "../../engine/scene";
import type { Instance } from "../../engine/world";
import { FIXTURES, LAMP_COLORS, LUMEN, type FixtureKind } from "../../shared/fixtures";
import { boxGeometry, codePack } from "./code-mesh";

const LAMPS = ["PORTRAIT_KEY", "PORTRAIT_FILL"] as const satisfies readonly FixtureKind[];
type PortraitLamp = (typeof LAMPS)[number];
/** The lamps' diffusers are about this big (m, radius), so a lamp lights a face softly. */
const DIFFUSER = 0.15;

export interface PortraitLamps {
  /** Shows the lamps, or switches them off. */
  show(on: boolean): void;
  /** Places each lamp (world metres). */
  frame(at: Readonly<Record<PortraitLamp, Readonly<Vec3>>>): void;
}

export function createPortraitLamps(renderer: SceneRenderer): PortraitLamps {
  const world = renderer.world;
  const handle = world.addPack(codePack("portrait-lamps", LAMPS.map(kind => ({
    name: kind,
    meshes: [{
      name: "lamp", paint: { family: "emissive", color: LAMP_COLORS[FIXTURES[kind].color], level: FIXTURES[kind].face },
      geometry: boxGeometry([0.002, 0.002, 0.002]),
      // Every way (a diffuser), its strength the kind's lumens alone.
      lights: [{ position: [0, 0, 0], axis: [0, 0, 0], radius: DIFFUSER, normal: [0, 0, 0], wrap: 1, power: FIXTURES[kind].lumens * LUMEN } satisfies PackLight],
    }],
  }))));
  const placed = new Map<PortraitLamp, { instance: Instance; world: Float32Array }>();
  for (const kind of LAMPS) {
    const matrix = mat4.create();
    placed.set(kind, { instance: world.addInstance(handle.roots.get(kind)![0]!, matrix, { dynamic: true, castsShadow: false }), world: matrix });
  }
  let shown = false;
  const sync = () => { for (const { instance } of placed.values()) world.setVisible(instance, shown); };
  sync();
  return {
    show(on) {
      shown = on;
      sync();
    },
    frame(at) {
      for (const kind of LAMPS) {
        const { instance, world: matrix } = placed.get(kind)!;
        if (matrix[12] === at[kind][0] && matrix[13] === at[kind][1] && matrix[14] === at[kind][2]) continue;
        mat4.compose(matrix, at[kind], [0, 0, 0, 1], [1, 1, 1]);
        instance.world.set(matrix);
        world.touch(instance);
      }
    },
  };
}
