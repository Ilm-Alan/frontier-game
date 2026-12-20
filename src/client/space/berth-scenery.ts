import { BERTH_CARETAKERS, berthCaretakerPose } from "../../../content/outer-transfer";
import type { SpaceInstance } from "../../engine/space";
import type { MeshHandle } from "../../engine/world";
import { add, distance, multiply, rotate, type Quat, type Vec3 } from "../../shared/flight";
import type { SceneContext } from "../scenes/context";

export type BerthScenery = (eye: Vec3 | null, shown: boolean) => void;

/** Quiet, non-entity caretakers: cull the berth before orbit work. */
export function createBerthScenery(
  ctx: SceneContext, berth: { position: Vec3; rotation: Quat }, meshes: readonly MeshHandle[],
  place: (meshes: readonly MeshHandle[], position: Vec3, rotation: Quat) => SpaceInstance[],
): BerthScenery {
  const drones = BERTH_CARETAKERS.map((_, index) => {
    const pose = berthCaretakerPose(index, Date.now() / 1000);
    return place(meshes, add(berth.position, rotate(berth.rotation, pose.position)), multiply(berth.rotation, pose.rotation));
  });
  let visible = true;
  return (eye, shown) => {
    const nextVisible = shown && (!eye || distance(eye, berth.position) < 3000);
    if (nextVisible !== visible) {
      visible = nextVisible;
      for (const items of drones) for (const item of items) ctx.renderer.world.setVisible(item.instance, visible);
    }
    if (!eye || !visible) return;
    const seconds = Date.now() / 1000;
    for (let i = 0; i < drones.length; i++) {
      const pose = berthCaretakerPose(i, seconds);
      const position = add(berth.position, rotate(berth.rotation, pose.position)), rotation = multiply(berth.rotation, pose.rotation);
      for (const item of drones[i]!) ctx.renderer.space.move(item, { position, rotation });
    }
  };
}
