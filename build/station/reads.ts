// What the station generators read of the data modules (src/shared/world.ts, look.ts) and of what is derived from them
// (the station's sun, shared/station-sun.ts), for their packs' keys (build/core/pack-key.ts). A room's pack reads its own
// layouts (the room's and the links that name it), the outline of every layout of its zone that plating wraps round them,
// its own look, its zone's lamp palette and sun, and the builders of the prop kinds it places.
import type { PackReads } from "../core/pack-key";
import { CHEST_MODELS, isPlainFind, PLAIN_FINDS } from "../../src/shared/content/types";
import { CONTENT } from "../../src/shared/content";
import { lookOf, ROOM_LOOKS, ZONE_PALETTES } from "../../src/shared/look";
import type { PropKind } from "../../src/shared/prop-kinds";
import { roomSun, zoneSun } from "../../src/shared/station-sun";
import { consoleDeckTiers, CRATE_PALLET, crateStackCrates, cupolaCorners, roomBoxes, WALL_THICKNESS, ZONE_LAYOUTS, zoneOfLayout, type RoomLayout } from "../../src/shared/world";
import { PROP_FILES } from "./prop-files";

/** The wall, crate and console constants and helpers of the station kit (build/station/{kit,heavy,props,wall-plan}.ts), which most packs reach. */
export const stationKitReads = (): PackReads => ({ WALL_THICKNESS, consoleDeckTiers, crateStackCrates, CRATE_PALLET, cupolaCorners });

/** The module the room generators pick their prop builders from; the key walks the builders of the placed kinds instead (AssetSource.registry). */
export const PROPS_REGISTRY = "build/station/props.ts";

/** The layouts the asset of `room` draws: the room's own, and each link that names it (`RoomLayout.drawnWith`). */
export const drawnLayouts = (zone: string, room: string): RoomLayout[] => (ZONE_LAYOUTS[zone] ?? []).filter(layout => layout.id === room || layout.drawnWith === room);

/** The prop kinds the asset of `room` places, sorted. */
export const placedKinds = (zone: string, room: string): PropKind[] =>
  [...new Set(drawnLayouts(zone, room).flatMap(layout => layout.props.map(slot => slot.kind)))].sort();

/** The files its builders are made in (build/station/prop-files.ts). */
export const roomBuilders = (zone: string, room: string): string[] => [...new Set(placedKinds(zone, room).map(kind => PROP_FILES[kind]))].sort();

/**
 * A room's pack: its drawn layouts whole, and of the zone's every layout only what plating reads, in order (id, floor and
 * ceiling: which room owns each cell of the roof and how tall its walls stand); its own look; its zone's lamp palette,
 * sun and exterior; and the builder file of each prop kind it places.
 */
export function roomReads(zone: string, room: string): PackReads {
  const drawn = drawnLayouts(zone, room);
  // Only a zone seen from its own station's window neighbourhood is plated (plating.ts).
  const plated = CONTENT.zones[zone]?.windows?.exterior.model === "STATION";
  return {
    ...stationKitReads(), ALL_LAYOUTS: drawn,
    ZONE_LAYOUTS: { [zone]: plated ? (ZONE_LAYOUTS[zone] ?? []).map(({ id, floor, ceiling }) => ({ id, floor, ceiling })) : [] },
    ROOM_LOOKS: { [room]: ROOM_LOOKS[room] }, lookOf: String(lookOf), ZONE_PALETTES: { [zone]: ZONE_PALETTES[zone] },
    "CONTENT.zones": { [zone]: CONTENT.zones[zone]?.windows?.exterior.model },
    roomSun: drawn.map(layout => roomSun(layout.id)), roomBoxes: String(roomBoxes), zoneOfLayout: [String(zoneOfLayout), zone],
    PROP_FILES: Object.fromEntries(placedKinds(zone, room).map(kind => [kind, PROP_FILES[kind]])),
  };
}

/** What a pack's key does not cover of a layout it does not draw: the walls, props, routes and skylight (`roomReads` leaves them out). */
const DRAWN_FIELDS = ["walls", "props", "routes", "skylight", "review", "establishing"] as const;
/** What the ground-window dressing leaves out of the layouts it draws windows from (`windowReads`). */
const UNREAD_FIELDS = ["props", "routes", "review", "establishing"] as const;

/** Makes each of `fields` of `layouts` refuse a read, saying `why`; returns what puts them back. */
function fence(layouts: readonly RoomLayout[], fields: readonly string[], why: (layout: RoomLayout, field: string) => string): () => void {
  const fenced: { layout: RoomLayout; field: string; own: PropertyDescriptor | undefined }[] = [];
  for (const layout of layouts) {
    for (const field of fields) {
      fenced.push({ layout, field, own: Object.getOwnPropertyDescriptor(layout, field) });
      Object.defineProperty(layout, field, { configurable: true, enumerable: true, get() { throw new Error(why(layout, field)); } });
    }
  }
  return () => { for (const { layout, field, own } of fenced) { delete (layout as unknown as Record<string, unknown>)[field]; if (own) Object.defineProperty(layout, field, own); } };
}

/**
 * While the asset of `room` generates, makes every layout it does not draw refuse a read of what its key does not
 * cover (`roomReads`): a generator that starts reading a neighbour's props or walls fails the build naming the field,
 * instead of leaving that neighbour out of the room's key. Returns what puts them back.
 */
export function fenceLayouts(zone: string, room: string): () => void {
  const drawn = new Set(drawnLayouts(zone, room));
  return fence(Object.values(ZONE_LAYOUTS).flat().filter(layout => !drawn.has(layout)), DRAWN_FIELDS,
    (layout, field) => `${room}: its pack's key does not cover the ${field} of the ${layout.id} layout; read only its own and its links' layouts (build/station/reads.ts)`);
}

/** The ground-window dressing's pack (build/space/window-view.ts) draws `zone`'s rooms' windows, its sun-tracking parts built square to its sun. */
export const windowReads = (zone: string): PackReads => ({
  ...stationKitReads(), zoneSun: zoneSun(zone),
  ALL_LAYOUTS: (ZONE_LAYOUTS[zone] ?? []).map(({ props, routes, review, establishing, name, place, boxPrefix, drawnWith, ...read }) => read),
});

/** While the ground-window dressing of `zone` generates, no layout's props, routes or review points are readable: its key leaves them out. */
export const fenceWindowLayouts = (zone: string): (() => void) =>
  fence(ZONE_LAYOUTS[zone] ?? [], UNREAD_FIELDS, (layout, field) => `station-windows: its pack's key does not cover the ${field} of the ${layout.id} layout (build/station/reads.ts)`);

export const chestReads = (): PackReads => ({ CHEST_MODELS, PLAIN_FINDS, isPlainFind });
