// Where an icon or a portrait comes from: the painting when the build shipped one (`art.json`,
// shared/art.ts: painted ids per kind, files named by `artName`), otherwise the HUD's SVG stand-in on a dark ground of the
// weapon family's colour, in the same frame.
import { assetUrl, fetchAsset, loadManifest } from "../../engine/assets";
import { CONTENT, type Item, type ShipHull, type ShipUpgrade, type UpgradeKind } from "../../shared/content";
import { artName, blueprintPainting, weaponPainting, hullIcon, PAINTED_KINDS, PAINTED_MANIFEST, perKind, ROOM_BLUEPRINT_PAINTING, showpieceName, upgradePainting, type PaintedKind } from "../../shared/art";
import { SHIP_ABILITIES } from "../../shared/ship-abilities";
import { hasGlyph, iconSvg } from "./icons";

let painted: Readonly<Record<PaintedKind, ReadonlySet<string>>> = perKind(() => new Set<string>());
let version = 0;
/** Bumps when the manifest arrives: panels key their drawn state on it, so those drawn before it redraw with paintings. */
export const artVersion = () => version;

let loading: Promise<void> | null = null;
/** Reads the build's manifest of paintings, once (later calls share the first); outside a served build nothing is painted. */
export function loadPaintedArt(): Promise<void> {
  loading ??= (async () => {
    try {
      await loadManifest();
      const manifest: unknown = await (await fetchAsset(PAINTED_MANIFEST)).json();
      if (!manifest || typeof manifest !== "object") return;
      const next = { ...painted };
      for (const kind of PAINTED_KINDS) {
        const ids: unknown = Reflect.get(manifest, kind);
        next[kind] = new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []);
      }
      painted = next;
      version++;
      holdPaintings();
    } catch {
      // Outside a served build (tests, tools) nothing is painted.
    }
  })();
  return loading;
}

/** The kinds the interface draws (a screen's or a decal's painting is a texture in the world). */
const INTERFACE_KINDS = ["portrait", "thing", "ability", "item", "upgrade", "icon", "banner", "showcase"] as const satisfies readonly PaintedKind[];
/** Every interface painting, loaded, decoded and held from the manifest's arrival. */
const held: HTMLImageElement[] = [];
/**
 * Loads every painting the interface can show as soon as the manifest names them, and keeps them: an `<img>` of one
 * is then whole on the frame its window or tile first draws, never filling in after it.
 */
function holdPaintings() {
  if (typeof Image !== "function") return;
  const names = INTERFACE_KINDS.flatMap(kind => [...painted[kind]].map(id => artName(kind, id)));
  for (const id of painted.item) if (CONTENT.items[id]?.kind === "WEAPON") names.push(showpieceName(id));
  for (const name of names) {
    const image = new Image();
    image.src = assetUrl(`${name}.webp`);
    void image.decode().catch(() => undefined);
    held.push(image);
  }
}

const imageHtml = (name: string) =>
  `<img class="painting" src="${assetUrl(`${name}.webp`)}" draggable="false">`;
const paintingHtml = (kind: PaintedKind, id: string) => imageHtml(artName(kind, id));
/** A code-drawn content fallback for tools and tests, outside a served build. */
export const glyphHtml = (icon: string) => `<span class="stand-in">${iconSvg(icon)}</span>`;

export function abilityArtHtml(abilityId: string): string {
  if (painted.ability.has(abilityId)) return paintingHtml("ability", abilityId);
  return glyphHtml(CONTENT.abilities[abilityId]?.icon ?? "ability.fire");
}

/** The code-drawn hardware standing in for a kind's painting outside a served build. */
const UPGRADE_GLYPHS: Readonly<Record<UpgradeKind, string>> = {
  DAMAGE: "launcher", FIRE_RATE: "launcher", RANGE: "launcher", MINING: "launcher", MISSILES: "launcher",
  SHIELDS: "shield_emitter", ARMOR: "shield_emitter",
  SPEED: "engine", WARP: "engine", ACCEL: "thrusters", BRAKES: "thrusters", SCOOP: "hull", CABIN: "hull",
  MODULE_1: "hull", MODULE_2: "hull", MODULE_3: "hull",
};
/** A ship upgrade's hardware: its kind's painting, else that kind's code-drawn stand-in. */
export function upgradeArtHtml(upgrade: Pick<ShipUpgrade, "kind">): string {
  const id = upgradePainting(upgrade);
  return painted.upgrade.has(id) ? paintingHtml("upgrade", id) : glyphHtml(`item.${UPGRADE_GLYPHS[upgrade.kind]}`);
}

/** A painting-only icon; an empty result lets the consumer retain its own stand-in while the manifest loads. */
export function iconPaintingHtml(id: string): string {
  return painted.icon.has(id) ? paintingHtml("icon", id) : "";
}

/** The code-drawn stand-ins for the helm abilities' icons until each has its painting: the nearest ground glyph in spirit. */
const ICON_GLYPHS: Readonly<Record<string, string>> = {
  [SHIP_ABILITIES.GUNS.icon]: "ability.ship-guns",
  [SHIP_ABILITIES.VOLLEY.icon]: "ability.ship-volley",
  [SHIP_ABILITIES.TAUNT.icon]: "ability.power-burst",
  [SHIP_ABILITIES.FLARE.icon]: "ability.firefly-burst",
  [SHIP_ABILITIES.BULKHEAD.icon]: "ability.isolation-field",
  [SHIP_ABILITIES.BARRIER.icon]: "ability.ship-shield-pulse",
  [SHIP_ABILITIES.FIELD_REPAIR.icon]: "ability.hot-launch",
  [SHIP_ABILITIES.EMP.icon]: "ability.disruptor-round",
  [SHIP_ABILITIES.ION_SNARE.icon]: "ability.cryo-burst",
  [SHIP_ABILITIES.JAMMER.icon]: "ability.phase-shift",
};
/** One icon identity chooses both its painting and its fallback, regardless of the consumer. */
export function iconArtHtml(id: string): string {
  const painting = iconPaintingHtml(id);
  if (painting) return painting;
  const ship = id.startsWith("HULL_") ? CONTENT.ships[id.slice("HULL_".length)] : undefined;
  return ship ? shipSilhouetteHtml(ship) : glyphHtml(ICON_GLYPHS[id] ?? "item.upgrade");
}

/** A wide destination painting, never the small square icon; the label remains usable outside a served build. */
export function bannerArtHtml(id: string): string {
  return painted.banner.has(id) ? paintingHtml("banner", id) : "";
}

const KIND_GLYPHS: Record<Exclude<Item["kind"], "WEAPON" | "PART" | "SALVAGE">, string> = {
  MOD: "mod", CONSUMABLE: "consumable", BAG: "bag", HULL: "hull", BLUEPRINT: "blueprint", ROOM_BLUEPRINT: "blueprint", QUEST: "quest", DECOR: "cosmetic", MOOD: "mood",
};
/** The stand-in for an item with no painting: its own glyph, else its weapon type, part socket, salvage category or kind. */
function standIn(item: Item): string {
  if (hasGlyph(item.icon)) return item.icon;
  if (item.kind === "WEAPON") return `item.${item.type.toLowerCase()}`;
  if (item.kind === "PART") return `item.${item.socket.toLowerCase()}`;
  if (item.kind === "SALVAGE") return `item.${item.category.toLowerCase()}`;
  return `item.${KIND_GLYPHS[item.kind]}`;
}
type Colours = { primary: string; secondary: string; accent: string };
/** Each hull model's silhouette in profile (32-unit strokes), painted in a ship's three colours; a model with none draws the runabout. */
const SHIP_SHAPES: Readonly<Record<string, (c: Colours) => string>> = {
  VOYAGER: c => `<path d="M2 16l11-4.2h11l6 4.2-6 4.2H13Z" fill="${c.primary}"/><path d="M7 15.4h21v1.2H7Z" fill="${c.secondary}"/>`
    + `<path d="M10 11.8l5-5h3.4l-2.4 5Z M10 20.2l5 5h3.4L16 20.2Z" fill="${c.accent}"/>`,
  PIONEER: c => `<path d="M4 20c0-3.2 2.6-5.4 6.4-5.4h12c3.8 0 6.2 2.2 6.2 5.4v1.2H4Z" fill="${c.primary}"/><path d="M12 14.6a5 5 0 0 1 10 0Z" fill="${c.secondary}"/>`
    + `<path d="M2.4 17.4h2.4v4.4H2.4Z M24 18.2h4v1.6h-4Z" fill="${c.accent}"/>`,
  PATHFINDER: c => `<path d="M2 17c2-3 8-4.6 15-4.6 6 0 11 1.6 13 4.6-2 2.6-7 4-13 4-7 0-13-1.4-15-4Z" fill="${c.primary}"/><path d="M4 16.8h24v1.4H4Z" fill="${c.secondary}"/>`
    + `<path d="M2 17l-.8-4 4.4 2Z M15 12.4l2-3.4h3l-1.4 3.4Z" fill="${c.accent}"/>`,
};
const RUNABOUT = (c: Colours) => `<path d="M4 18.5c0-3.2 3-5.5 7.5-5.5H21l7 3.6v.8L21 21H11.5C7 21 4 20.6 4 18.5Z" fill="${c.primary}"/>`
  + `<path d="M5 18h20.6l-1.9 1.6H6.2Z" fill="${c.secondary}"/><path d="M12 13l3-4h4l-1 4Z M12 21l3 3.4h4l-1-3.4Z" fill="${c.secondary}"/>`
  + `<path d="M21 13.6l5.2 2.6-5.2.4Z M2.6 16.4h2.2v4.2H2.6Z" fill="${c.accent}"/>`;
/** A painted ship's stand-in when no painting exists for it: its model's silhouette in the ship's own three colours. */
function shipSilhouetteHtml(ship: ShipHull): string {
  return `<span class="stand-in livery"><svg viewBox="0 0 32 32">${(SHIP_SHAPES[ship.model] ?? RUNABOUT)(ship)}</svg></span>`;
}
/** The one art for a painted ship (HULL item, Ship window paint, completion entry, tooltip, reward, vendor row): its painted icon, else the tinted silhouette. */
export function shipArtHtml(ship: ShipHull): string {
  return iconArtHtml(hullIcon(ship.id));
}
/** A painted ship large in the Ship window's showcase, painted from its model; empty while it has none (the consumer keeps its own stage). */
export function shipShowcaseHtml(ship: ShipHull): string {
  return painted.showcase.has(hullIcon(ship.id)) ? paintingHtml("showcase", hullIcon(ship.id)) : "";
}
export function itemArtHtml(item: Item): string {
  if (item.kind === "HULL") return iconArtHtml(hullIcon(item.hull));
  const id = item.kind === "BLUEPRINT" ? blueprintPainting(CONTENT.upgrades[item.upgrade]!)
    : item.kind === "ROOM_BLUEPRINT" ? ROOM_BLUEPRINT_PAINTING : item.kind === "WEAPON" ? weaponPainting(item) : item.id;
  if (painted.item.has(id)) return paintingHtml("item", id);
  return glyphHtml(standIn(item));
}
/** The character sheet's weapon showpiece: a painted weapon's wide cut, never its small icon stretched; else the item's art. */
export function showpieceArtHtml(item: Item): string {
  return item.kind === "WEAPON" && painted.item.has(weaponPainting(item)) ? imageHtml(showpieceName(weaponPainting(item))) : itemArtHtml(item);
}

/** An NPC's portrait, painted or a monogram on the panel ground. */
export function portraitHtml(npcId: string): string {
  if (painted.portrait.has(npcId)) return paintingHtml("portrait", npcId);
  const name = CONTENT.npcs[npcId]?.name ?? "";
  const initials = name.split(/\s+/).filter(Boolean).map((word) => word[0]!.toUpperCase()).slice(0, 2).join("");
  return `<span class="monogram">${initials}</span>`;
}

/** A thing a captain looks over, painted; empty outside a served build (the content gate ships none without one). */
export function thingArtHtml(objectId: string): string {
  return painted.thing.has(objectId) ? paintingHtml("thing", objectId) : "";
}
