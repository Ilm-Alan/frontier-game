// Flight-view picking and descriptions: one object drives identification and its contextual cursor.
import { CONTENT } from "../../shared/content";
import type { FireBlock } from "../../shared/gunnery";
import { copyTable, say, template } from "../../shared/copy";
import { helmBlockText } from "../../shared/refusals";

const INTERACTION_TIP = copyTable("space interaction tip", "tooltip", {
  LEVEL: template((level: number) => `Level ${level}`, [3]),
});
import type { Vec3 } from "../../shared/flight";
import { type Mineable } from "../../shared/mining";
import type { Entity } from "../../shared/protocol";
import { bodyHit } from "../../shared/space";
import { itemTip, type EquipmentOwner, type Tip } from "../hud/tooltip";
import { rankWord } from "../hud/marks";
import type { GameCursor } from "../ui/cursors";
import type { BodyShape } from "./fight-fx";

export interface SpaceObject {
  id: string;
  kind: "ENEMY" | "SHIP" | "DERELICT" | "LOOT" | "MINEABLE";
  name: string;
  position: Vec3;
  /** The sphere round it: what picks and ranges a body without a shape. */
  radius: number;
  /** An enemy's or ship's shape this frame: picking meets it where it is drawn. */
  shape?: BodyShape;
  level?: number;
  entity?: Entity;
  mineable?: Mineable;
}

/**
 * Nearest visible surface (a body's shape, else its sphere), with a small pointer tolerance for tiny objects. Enemies and
 * ships are pickable only while `marked` (in marker proximity): a far speck is scenery, not something to select.
 */
export function pickSpaceObject(objects: Iterable<SpaceObject>, eye: Vec3, direction: Vec3, pixelScale: number, marked: ReadonlySet<string>): SpaceObject | null {
  let best: SpaceObject | null = null, nearest = Infinity;
  const bound = { position: eye, radius: 0 };
  for (const object of objects) {
    if (object.entity?.lingering || (object.kind === "ENEMY" || object.kind === "SHIP") && !marked.has(object.id)) continue;
    const dx = object.position[0] - eye[0], dy = object.position[1] - eye[1], dz = object.position[2] - eye[2];
    const along = dx * direction[0] + dy * direction[1] + dz * direction[2];
    const tolerance = Math.max(0, along) * pixelScale;
    let hit: number | null;
    if (object.shape) hit = object.shape.rayHit(eye, direction, tolerance);
    else {
      bound.position = object.position;
      bound.radius = Math.max(object.radius, tolerance);
      hit = bodyHit(bound, eye, direction);
    }
    if (hit !== null && hit < nearest) { best = object; nearest = hit; }
  }
  return best;
}

interface SpaceUseContext {
  distance: number;
  /** The flown ship's scoop reach (metres): where loot is in reach. */
  scoopReach: number;
  block: FireBlock | null;
  tapped: boolean;
  owner?: EquipmentOwner;
}
export function spaceInteraction(object: SpaceObject, context: SpaceUseContext): { cursor: GameCursor; tip: Tip } {
  const { entity } = object;
  let cursor: GameCursor = "default";
  let tip: Tip = { art: null, title: object.name,
    tone: object.kind === "ENEMY" || object.kind === "MINEABLE" ? context.tapped ? "muted" : object.kind === "ENEMY" && entity?.hostile ? "hostile" : "neutral" : object.kind === "DERELICT" ? "muted" : "common", lines: [] };
  if (object.kind === "LOOT" && entity?.salvage) {
    tip = itemTip(entity.salvage.itemId, { owner: context.owner });
    tip.art = null;
    cursor = context.distance <= context.scoopReach ? "loot" : "loot-far";
  } else {
    if (object.level !== undefined)
      tip.lines.push({ text: say(INTERACTION_TIP, "LEVEL", object.level), right: rankWord(entity?.rank), tone: "muted" });
    if (object.kind === "ENEMY" || object.kind === "MINEABLE") {
      cursor = context.block ? "attack-far" : "attack";
      // A rock's name is its ore; a cache names only itself, so its line says what it holds.
      if (object.mineable?.kind === "CACHE") {
        const find = CONTENT.items[object.mineable.ore];
        tip.lines.push({ text: find?.name ?? object.mineable.ore, tone: "salvage" });
      }
      if (context.block) tip.lines.push({ text: helmBlockText(context.block), tone: "bad" });
    } else if (object.kind === "DERELICT") {
      tip.lines.push({ text: "Derelict", tone: "muted" });
    }
  }
  return { cursor, tip };
}
