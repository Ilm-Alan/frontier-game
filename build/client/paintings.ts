// The image tool's paintings, which ones the content shows, and what their request records (`.png.json` sidecars) say of
// how a painting is used. Imports no image library: the content integration gate reads it at server boot.
import { existsSync, readFileSync } from "node:fs";
import { artName, blueprintPainting, weaponPainting, hullBanner, hullIcon, padBanner, roomBanner, ROOM_BLUEPRINT_PAINTING, upgradePainting, type PaintedKind } from "../../src/shared/art";
import { SHIP_MODELS, type Content } from "../../src/shared/content";
import { SCREEN_PICTURES } from "../../src/shared/screens";
import { DECAL_PAINTINGS } from "../../src/shared/decals";
import { SHIP_ABILITIES } from "../../src/shared/ship-abilities";
import { SOL, zoneReached } from "../../src/shared/space";
import { FINISHES } from "../ship/interiors/styles";

/** The image tool's paintings, each `<artName>.png` beside its `.png.json` request record. */
export const PAINTINGS_DIR = "assets/paintings";

/**
 * Where a weapon stands in its item painting, for the character sheet's showpiece (raster.ts `convertShowpiece`). It is art
 * data, written in the painting's own record: a new weapon item of an existing type is its content and its painting and
 * touches no code, and a new painting of an item is a new measurement.
 */
export interface Showpiece {
  /**
   * The weapon's height in its 1024² painting: top and bottom in source px (fin, sight or nose to grip, magazine or muzzle
   * foot). The showpiece centres the weapon on it. Measured by eye on a gridded sheet.
   */
  extent: readonly [number, number];
  /** The painting is a scene to its edges: a blurred ground beside it shows, so its band is only ever cut. */
  scene?: true;
}

/** A painting's source file, and the request record beside it. */
export const paintingFile = (kind: Parameters<typeof artName>[0], id: string, dir = PAINTINGS_DIR): string => `${dir}/${artName(kind, id)}.png`;
export const recordFile = (kind: Parameters<typeof artName>[0], id: string, dir = PAINTINGS_DIR): string => `${paintingFile(kind, id, dir)}.json`;

export function paintingIds(content: Content): Readonly<Record<PaintedKind, readonly string[]>> {
  return {
    portrait: Object.keys(content.npcs),
    // Every thing that shows the captain what they see there: a quest's look, or its USE step's line (shard `finishWork`).
    thing: [...new Set(Object.values(content.quests).flatMap(quest => [...(quest.looks ?? []).map(look => look.target),
      ...quest.objectives.filter(objective => objective.kind === "USE" && objective.line).map(objective => objective.target)]))],
    ability: Object.keys(content.abilities),
    // Plans share existing hull or module-family paintings rather than duplicating art for numerical tiers; every decor
    // piece has its own. A painted ship's icon is its own (the `icon` kind, one per ship), so a certificate has no item painting.
    item: [...new Set(Object.values(content.items).filter(item => item.kind !== "HULL")
      .map(item => item.kind === "BLUEPRINT" ? blueprintPainting(content.upgrades[item.upgrade]!)
        : item.kind === "ROOM_BLUEPRINT" ? ROOM_BLUEPRINT_PAINTING : item.kind === "WEAPON" ? weaponPainting(item) : item.id))],
    upgrade: [...new Set(Object.values(content.upgrades).map(upgradePainting))],
    // Square ship icons (one per painted ship) serve certificates, customization and quest rewards, never destination banners.
    icon: [...Object.values(SHIP_ABILITIES).map(ability => ability.icon), ...Object.keys(content.ships).map(hullIcon)],
    banner: [...SHIP_MODELS.map(model => hullBanner(model.id)), ...Object.values(content.rooms).map(design => roomBanner(design.id)),
      ...Object.values(content.zones).filter(zone => zoneReached(SOL, zone.id)).flatMap(zone => zone.pads.map(pad => padBanner(pad.id)))],
    showcase: Object.keys(content.ships).map(hullIcon),

    screen: [...new Set(Object.values(FINISHES).flatMap(finish => Object.values(finish.pictures)).map(picture => SCREEN_PICTURES[picture]!.painting))],
    decal: Object.keys(DECAL_PAINTINGS),
  };
}

/** Whether a painting and its request record are both in `dir`. */
export const painted = (kind: PaintedKind, id: string, dir = PAINTINGS_DIR): boolean =>
  existsSync(paintingFile(kind, id, dir)) && existsSync(recordFile(kind, id, dir));

/**
 * The showpiece an item's request record holds (`"showpiece": { "extent": [top, bottom], "scene"?: true }`); none when it
 * holds none. A record that holds one but not as `Showpiece` throws, naming the file.
 */
export function showpieceOf(id: string, dir = PAINTINGS_DIR): Showpiece | undefined {
  const file = recordFile("item", id, dir);
  if (!existsSync(file)) return undefined;
  const record: unknown = JSON.parse(readFileSync(file, "utf8"));
  const value = record && typeof record === "object" && "showpiece" in record ? record.showpiece : undefined;
  if (value === undefined) return undefined;
  const extent = value && typeof value === "object" && "extent" in value ? value.extent : undefined;
  const scene = value && typeof value === "object" && "scene" in value ? value.scene : undefined;
  if (!Array.isArray(extent) || extent.length !== 2 || !extent.every(edge => Number.isFinite(edge)) || !(extent[0] >= 0 && extent[0] < extent[1]))
    throw new RangeError(`${file}: showpiece.extent must be [top, bottom] source px, top above bottom`);
  if (scene !== undefined && scene !== true) throw new RangeError(`${file}: showpiece.scene must be true or absent`);
  return { extent: [extent[0], extent[1]], ...(scene ? { scene } : {}) };
}
