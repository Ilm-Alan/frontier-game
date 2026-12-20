// What this captain's stories have changed in the zone drawn (content Zone `worldChanges`): each its decor model, from
// its own pack, where the content stands it, once this captain's quest shows it (shared/quests.ts `worldChangeShown`).
// Another captain in the same room sees none of it, so it is a look only: the camera passes through it, nothing picks
// it, and it is lit live, never into the room's bake. It casts a shadow from the lamps as a chest does.
import { decorPackId } from "../../engine/assets";
import { mat4 } from "../../engine/math";
import type { Instance, MeshHandle } from "../../engine/world";
import { CONTENT } from "../../shared/content";
import type { CharacterView } from "../../shared/protocol";
import { worldChangeShown } from "../../shared/quests";
import type { ViewContext } from "./context";

export interface WorldChanges {
  /** Draws zone `zoneId`'s world changes (none: null). */
  setZone(zoneId: string | null): void;
  /** This captain's quests, underway and turned in: what they show. */
  setQuests(character: Pick<CharacterView, "quests" | "completedQuestIds">): void;
}

export function createWorldChanges(ctx: ViewContext): WorldChanges {
  const world = ctx.renderer.world;
  let zone: string | null = null, quests: Pick<CharacterView, "quests" | "completedQuestIds"> = { quests: [], completedQuestIds: [] };
  /** Each model's meshes once its pack is in, and the loads asked for. */
  const models = new Map<string, readonly MeshHandle[]>(), loading = new Set<string>();
  /** World changes drawn, by zone and change id. */
  const drawn = new Map<string, Instance[]>();

  function draw() {
    const shown = (CONTENT.zones[zone ?? ""]?.worldChanges ?? []).filter(change => worldChangeShown(change, quests));
    const want = new Set(shown.map(change => `${zone}:${change.id}`));
    for (const [key, instances] of drawn) {
      if (want.has(key)) continue;
      for (const instance of instances) world.removeInstance(instance);
      drawn.delete(key);
    }
    for (const change of shown) {
      const key = `${zone}:${change.id}`, meshes = models.get(change.model);
      if (drawn.has(key)) continue;
      if (!meshes) {
        if (!loading.has(change.model)) {
          loading.add(change.model);
          void ctx.pack(decorPackId(change.model)).then(({ handle }) => {
            models.set(change.model, handle.roots.get(change.model) ?? []);
            draw();
          }, error => console.error(`world change ${change.model} failed to load`, error));
        }
        continue;
      }
      const half = change.yaw / 2, at = mat4.compose(mat4.create(), change.position, [0, Math.sin(half), 0, Math.cos(half)], [1, 1, 1]);
      drawn.set(key, meshes.map(mesh => world.addInstance(mesh, at, { castsShadow: true, cameraCollision: false })));
    }
  }

  return {
    setZone(zoneId) {
      if (zoneId === zone) return;
      zone = zoneId;
      draw();
    },
    setQuests(character) {
      quests = character;
      draw();
    },
  };
}
