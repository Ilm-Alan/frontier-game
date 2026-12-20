// What a zone's room layouts are written with (content/zones/*): walls, doors, props and review points, and the
// dimensions several rooms share. A leaf of the shared layer (types only from world.ts), so zone content can use it
// while world.ts loads that content.
import type { Vec3 } from "./protocol";
import type { PropKind } from "./prop-kinds";
import type { Opening, PropSlot, ReviewPoint, RoomLayout, WallSpec, WindowSpan } from "./world";

export const wall = (openings: Opening[] = [], windows: WindowSpan[] = []): WallSpec => ({ kind: "solid", openings, windows });
export const shared = (openings: Opening[] = [], windows: WindowSpan[] = []): WallSpec => ({ kind: "shared", openings, windows });
export const prop = (id: string, kind: PropKind, at: Vec3, footprint: Vec3, yaw = 0): PropSlot =>
  ({ id, kind, at, yaw, footprint, collides: true });
/** A prop nobody walks into: hung overhead, or flush with the floor. */
export const clear = (id: string, kind: PropKind, at: Vec3, footprint: Vec3, yaw = 0): PropSlot =>
  ({ id, kind, at, yaw, footprint, collides: false });
/**
 * Prop `id` of `layout`, which a zone's interactable or training target is placed by. A missing prop places it at the
 * origin rather than being dereferenced, so the content check, not a TypeError, names the zone and the prop.
 */
const slotOf = (layout: readonly RoomLayout[], id: string): Pick<PropSlot, "at" | "yaw"> =>
  layout.flatMap(room => room.props).find(candidate => candidate.id === id) ?? { at: [0, 0, 0], yaw: 0 };
/**
 * Where an interactable stands, worked on prop `id` of `layout`: `local` is the worked point in the prop's own frame
 * (x across, y up from its base, z out of its front), returned as the interactable's deck `position` and mark `height`,
 * with the `prop` whose work part answers it. The prop is the one place it is authored, so moving or turning the prop
 * carries the interactable with it.
 */
export const onProp = (layout: readonly RoomLayout[], id: string, [x, y, z]: Vec3): { prop: string; position: Vec3; height: number } => {
  const slot = slotOf(layout, id);
  const c = Math.cos(slot.yaw), s = Math.sin(slot.yaw), mm = (v: number) => Math.round(v * 1000) / 1000;
  return { prop: id, position: [mm(slot.at[0] + c * x + s * z), slot.at[1], mm(slot.at[2] - s * x + c * z)], height: y };
};
/** A training target drawn by prop `id` of `layout`: it stands at the prop's base and faces as the prop does, so it moves with it. */
export const struckAs = (layout: readonly RoomLayout[], id: string): { prop: string; position: Vec3; yaw: number } => {
  const slot = slotOf(layout, id);
  return { prop: id, position: [...slot.at], yaw: slot.yaw };
};
/** A review point at `at`, heading toward `target`. */
export const aim = (at: Vec3, target: Vec3): ReviewPoint => ({ at, yaw: Math.atan2(target[0] - at[0], target[2] - at[2]) });
export const NORTH = Math.PI, EAST = Math.PI / 2, SOUTH = 0, WEST = -Math.PI / 2;
/** Transporter disc radius, shared by its drawn footprint and pointer picking, metres. */
export const PAD_RADIUS = 1;
export const respawnPad = (id: string, at: Vec3) => clear(id, "respawnPad", at, [PAD_RADIUS * 2, 0.015, PAD_RADIUS * 2]);
/**
 * Doors are 4 m wide (D.1) and 5.8 m high, and links and the Passage 6 m high (D.1: 4.5 and 5): at 10° down the boom's
 * eye rides at 2.6 m by default and 4.3 m zoomed all the way out to 15 m (camera.ts), so every space the camera passes
 * through clears it and the view never ends under a low roof.
 */
export const DOOR_HEIGHT = 5.8, LINK_CEILING = 6;
export const door = (along: number, to: Opening["to"], width = 4, height = DOOR_HEIGHT): Opening => ({ along, width, height, to });

/**
 * The Heavy Lift Bay's catwalk: a grated deck `width` wide along the long walls, its top `top` above the floor, and a
 * stub along the north wall from each run to the Reactor door, the doorways left open (a deck across one would stop the
 * camera's boom as it follows a player through). A crate stack beside each long run is the way up: the stack's row,
 * its crown, then the deck, each a jump. Its steel hangs `hangs` below the deck's underside: stringers, joists and the
 * knee braces back to the wall, whose feet reach 1.62 m down (build/station/heavy.ts), still over a player's head.
 */
export const CATWALK = { top: 4.2, thickness: 0.2, width: 2.2, hangs: 1.62 } as const;
export const RAIL_HEIGHT = 1.1;
/** The catwalk runs along one wall: its footprint's −z side against the wall (yaw turns it), and its inner edge rail. */
export const catwalk = (id: string, x: number, z: number, length: number, yaw: number): PropSlot =>
  prop(id, "catwalk", [x, CATWALK.top - CATWALK.thickness, z], [length, CATWALK.thickness, CATWALK.width], yaw);
/** A guard rail along a catwalk's edge, standing on its deck, from `from` to `to` (x on a north/south run, z on a west/east one). */
export const deckRail = (id: string, across: number, from: number, to: number, alongZ: boolean): PropSlot =>
  prop(id, "handrail", alongZ ? [across, CATWALK.top, (from + to) / 2] : [(from + to) / 2, CATWALK.top, across],
    [Math.abs(to - from), RAIL_HEIGHT, 0.1], alongZ ? EAST : SOUTH);
