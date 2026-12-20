// What a room design's default style stands where, room-local, as its shell reads it: the shell is built bare (its
// furniture and dressing are items, each its own pack), but its walls are built round the default furnishing, so the
// ribs, panels and rails stop behind its tall pieces and wall pieces as they did when those were part of the room, and a
// helm's coffer hangs over its default helm.
import { CONTENT, type DeckRect } from "../../../src/shared/content";
import { alongX, bodyBoxes, OPPOSITE, planeOf, turnedRect, turnPoint, type RoomSource, type Side } from "../../../src/shared/room-kit";

/** A FLOOR piece of the default style: its body's box, height and kind. */
export interface DefaultBody { kind: string; box: DeckRect; height: number }
/** A WALL piece of the default style: its wall, its span along it, its height span over the deck, and its depth off it. */
export interface DefaultHanging { item: string; side: Side; along: readonly [number, number]; y: readonly [number, number]; depth: number }
/** What the shell is built round: the default style's standing bodies, its wall pieces and its helm's stand point. */
export interface DefaultFurnishing { bodies: DefaultBody[]; hangings: DefaultHanging[]; helm: readonly [number, number] | null }

/** The design's default style's standing bodies, wall pieces and helm point. */
export function defaultFurnishing(design: Pick<RoomSource, "id" | "styles">): DefaultFurnishing {
  const out: DefaultFurnishing = { bodies: [], hangings: [], helm: null };
  for (const placement of design.styles[0]?.placements ?? []) {
    const item = CONTENT.items[placement.item];
    if (item?.kind !== "DECOR") throw new Error(`${design.id}'s default style places ${placement.item}, no decor item`);
    // The shell is built round all a piece covers: a plant's fronds, not only the pot walkers bump.
    if (item.mount === "FLOOR") out.bodies.push(...bodyBoxes(item, placement.at, placement.turn)
      .map(body => item.solid ? { ...body, box: turnedRect(placement.at, item.footprint, placement.turn) } : body));
    if (item.mount === "WALL" && placement.wall && placement.y !== undefined) {
      const u = alongX(placement.wall) ? placement.at[0] : placement.at[1], [w, depth] = item.footprint;
      out.hangings.push({ item: item.id, side: placement.wall, along: [u - w / 2, u + w / 2], y: [placement.y - item.height / 2, placement.y + item.height / 2], depth });
    }
    if (item.helm) {
      const [sx, sz] = turnPoint(item.helm.stand, placement.turn);
      out.helm = [placement.at[0] + sx, placement.at[1] + sz];
    }
  }
  return out;
}

/** Whether a body's back stands against `side`'s wall of the room `box`. */
export function backedOn({ box: [a, b, c, d] }: DefaultBody, room: Pick<RoomSource, "box">, side: Side): boolean {
  const edge = side === "PORT" ? c : side === "STARBOARD" ? a : side === "FORE" ? d : b;
  return Math.abs(edge - planeOf(room, side)) < 0.05;
}

/** A body tall enough (or worked at a wall: a bar, a bench, a station) that the walls' trim stops behind it. */
export const tallBody = ({ kind, height }: DefaultBody): boolean => height > 1.2 || kind === "BAR" || kind === "WORKBENCH" || kind === "STATION";

/** The authored kit's historical wall labels name port and starboard oppositely (build/ship/interior.ts Facing). */
export const authoredSide = (side: Side): Side => side === "PORT" || side === "STARBOARD" ? OPPOSITE[side] : side;
