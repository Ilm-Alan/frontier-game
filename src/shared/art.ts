import type { ShipUpgrade } from "./content";

export const PAINTED_KINDS = ["portrait", "thing", "ability", "item", "upgrade", "icon", "banner", "showcase", "screen", "decal"] as const;
export type PaintedKind = (typeof PAINTED_KINDS)[number];

/** The ids with a painting, per kind: `/assets/art.json` in the build. */
export type PaintedManifest = Record<PaintedKind, readonly string[]>;
export const PAINTED_MANIFEST = "art.json";

/** A record with an entry for every painted kind. */
export function perKind<T>(make: (kind: PaintedKind) => T): Record<PaintedKind, T> {
  const record = {} as Record<PaintedKind, T>;
  for (const kind of PAINTED_KINDS) record[kind] = make(kind);
  return record;
}

/** The `icon` id shared by a painted ship's certificate, customization card and quest reward tile. */
export const hullIcon = (shipId: string) => `HULL_${shipId}`;

/** The `banner` id of a hull model (a ship destination's banner shows its model); separate from the square ship icons. */
export const hullBanner = (modelId: string) => `HULL_${modelId}`;

/** The `banner` id of an onboard room in the room picker. */
export const roomBanner = (design: string) => `ROOM_${design}`;

/** The `banner` id of a transporter pad's place, in the transporter and station window. */
export const padBanner = (padId: string) => `PAD_${padId}`;

/** The build's one naming rule for UI art: `<kind>-<id lowercased, "_" → "-">`, as `.png` in assets and `.webp` built. */
export const artName = (kind: PaintedKind | "swatch", id: string) => `${kind}-${id.toLowerCase().replaceAll("_", "-")}`;
/** A painted weapon's wide cut of its item painting, for the character sheet's weapon showpiece; built for every painted weapon. */
export const showpieceName = (itemId: string) => `${artName("item", itemId)}-wide`;

export const weaponPainting = (item: { id: string; art?: string }): string => item.art ?? item.id;

/** Every room blueprint's one painting (the item painting of `item-blueprint-room`). */
export const ROOM_BLUEPRINT_PAINTING = "BLUEPRINT_ROOM";

// Every tier of a ladder shows its kind's own hardware painting (`upgrade-<kind>`), and every tier's blueprint that
// hardware drawn on a blueprint sheet (`item-blueprint-<kind>`): a painting depicts the kind, never a tier. The three
// Modules ladders share one module painting (`upgrade-modules`), being one hardware on three slots.
const paintedKind = (kind: ShipUpgrade["kind"]): string => kind.startsWith("MODULE_") ? "MODULES" : kind;
/** The `upgrade` painting id of a ship upgrade: its kind. */
export const upgradePainting = (upgrade: Pick<ShipUpgrade, "kind">): string => paintedKind(upgrade.kind);
/** The `item` painting id of a ship upgrade's blueprint. */
export const blueprintPainting = (upgrade: Pick<ShipUpgrade, "kind">): string => `BLUEPRINT_${paintedKind(upgrade.kind)}`;
