// Equipment changes stats, not the captain's chosen suit colours.
import { CONTENT, type GearStat, type ModStat } from "../../shared/content";
import { MOD_SOCKETS, MOD_STATS, PART_SOCKETS, RATING_EFFECT, type EquipmentSlot, type PartSocket } from "../../shared/gear";
import { wearLevel } from "../../shared/loadout";
import type { CharacterView, Stack } from "../../shared/protocol";
import { LEVEL_ONE_SHIELDS, powerAt } from "../../shared/power";
import { bestPointsAtLevel, CHARACTER, characterStats, itemStats, type CharacterStats, type ItemStats } from "../../shared/rules";
import { persistenceCap } from "../../shared/consumables";
import { registerWords } from "../../shared/copy";
import { count, percent } from "../../shared/format";
import { fillSlot } from "./bags";
import { carryTarget, onCarry, type Carried } from "./carry";
import { h, setData, setHidden, setStyle, setText } from "./dom";
import { windowFrame, type WindowFrame } from "./window-frame";
import { artVersion, showpieceArtHtml } from "./art";
import { markElement, type MarkName } from "./marks";
import { equipmentComparison, fitsGearSlot, inspectable, SLOT_NAMES, STAT_NAMES, type Tip } from "./tooltip";

type GearSlot = EquipmentSlot | "WEAPON";
/** The silhouette an empty socket shows of what belongs in it (marks.ts `slot*`). */
const PART_MARKS: Readonly<Record<PartSocket, MarkName>> = {
  REACTOR: "slotReactor", MATRIX: "slotMatrix", CAPACITOR: "slotCapacitor", CONDUIT: "slotConduit", PLATING: "slotPlating",
  DAMPENER: "slotDampener", COOLANT: "slotCoolant", RELAY: "slotRelay", SERVOS: "slotServos", OPTICS: "slotOptics",
  GYRO: "slotGyro", STABILISER: "slotStabiliser",
};
const SLOT_MARKS = (id: GearSlot): MarkName => id === "WEAPON" ? "slotWeapon" : id.startsWith("MOD_") ? "slotMod" : PART_MARKS[id as PartSocket];

/** Where a stat's value comes from, in the order its track is filled. Hues are the `--source-*` tokens in hud.css. */
export const SOURCE_GROUPS = ["level", "weapon", "mod", "gear"] as const;
export type SourceGroup = typeof SOURCE_GROUPS[number];
const SOURCE_COLOURS: Readonly<Record<SourceGroup, string>> = {
  level: "var(--source-level)", weapon: "var(--source-weapon)", mod: "var(--source-mod)", gear: "var(--source-gear)",
};
/**
 * The plates in reading order. `points` stats read whole and their level share is "Level"; the rest read as
 * percentages over a fixed "Baseline". `cap` is the hard cap the value stops at.
 */
const DEFINITIONS: readonly { label: string; key: GearStat; about: string; points?: true; cap?: number }[] = registerWords("stat definitions", "tooltip", [
  { label: "Power", key: "power", about: "Increases damage done.", points: true },
  { label: "Shields", key: "shields", about: "Increases how much damage you can take.", points: true },
  { label: "Armour", key: "armor", about: "Reduces damage taken." },
  { label: "Haste", key: "haste", about: "Increases how fast you use abilities.", cap: CHARACTER.caps.haste },
  { label: "Critical", key: "crit", about: "Increases the chance for a critical hit." },
  { label: "Impact", key: "impact", about: "Increases the damage of a critical hit." },
] as const, rows => rows.map(({ about }) => about));
/**
 * What the level supplies, in each stat's points: base Shields, base damage, Critical's 10% and Impact's +50%. The
 * level's Power rounds to whole points, as items' are, so the sheet never shows a tenth; combat keeps the exact base.
 */
const levelPoints = (level: number): Record<GearStat, number> => {
  const scale = powerAt(level);
  return { power: Math.round(scale / RATING_EFFECT.power), shields: LEVEL_ONE_SHIELDS * scale, armor: 0, haste: 0,
    crit: CHARACTER.critChance / RATING_EFFECT.crit * scale, impact: (CHARACTER.critMultiplier - 1) / RATING_EFFECT.impact * scale };
};
/**
 * The window shows the build, so food never counts. Power shows in points, each a tenth of a level 1 captain's base
 * damage, the level's share growing with it: Power is linear, so its points are its effect and match items' ratings.
 * Impact is what a critical hit deals beyond a normal one.
 */
const values = (s: CharacterStats, level: number) => {
  const value: Record<GearStat, number> = { power: levelPoints(level).power + s.powerRating, shields: s.maxShields,
    armor: s.armorReduction, haste: s.haste, crit: s.critChance, impact: s.critMultiplier - 1 };
  return DEFINITIONS.map(({ key }) => value[key]);
};
/** Each stat in points, the level's share included: what the bars fill by, so a point fills as much at any value. */
const points = (s: CharacterStats, level: number) => {
  const base = levelPoints(level);
  const point: Record<GearStat, number> = { power: base.power + s.powerRating, shields: s.maxShields, armor: s.armorRating,
    haste: s.hasteRating, crit: base.crit + s.critRating, impact: base.impact + s.impactRating };
  return DEFINITIONS.map(({ key }) => point[key]);
};
/** A full bar: the level's share and the most points real items at the level reach, each stat on its own. */
const ceilingsAt = (level: number) => {
  const best = bestPointsAtLevel(level), base = levelPoints(level);
  return DEFINITIONS.map(({ key }) => base[key] + best[key]);
};
/** Shields and Power print whole, the rest as percentages; by plate index. */
export const formatStat = (index: number, n: number) => DEFINITIONS[index]!.points ? count(n) : percent(n, "fixed");
const MOD_STAT_ABOUT: Readonly<Record<ModStat, string>> = registerWords("mod stat descriptions", "tooltip", {
  siphon: "Restores shields from damage done.",
  recharge: "Amount of shields restored per minute.",
  feedback: "Reflects auto attack damage taken.",
  tenacity: "Reduces crowd control duration.",
  erosion: "Increases damage over time.",
  maxFocus: "Increases maximum focus.",
  focusRegen: "Increases focus regeneration.",
  maxEnergy: "Increases maximum energy.",
  energyRegen: "Increases energy regeneration.",
  strength: "Increases consumable effects.",
  endurance: "Increases tonic duration.",
  stride: "Increases run speed out of combat.",
}, about => Object.values(about));
/** Mod stats print as percentages to a tenth; Recharge's is a share of Shields a minute, since a second's rounds to nothing. */
export const formatModStat = (stat: ModStat, n: number) => percent(n * (stat === "recharge" ? 60 : 1), "fixed");
/** Whether a mod stat sits at its hard cap: only Persistence has one, where every Tonic lasts as long as it may. */
const modStatCapped = (stat: ModStat, value: number) => stat === "endurance" && value >= persistenceCap() - 0.000001;
/** Each socket carrying a mod stat, with its share of the total (mod stats are linear, so shares add). */
function modStatSources(stat: ModStat, character: Pick<CharacterView, "weapon" | "equipment">, stats: CharacterStats) {
  return (["WEAPON", ...MOD_SOCKETS] as const).flatMap(slot => {
    const stack = slot === "WEAPON" ? character.weapon : character.equipment[slot];
    const item = stack ? CONTENT.items[stack.itemId] : undefined, rating = item ? itemStats(item.id)[stat] ?? 0 : 0;
    return item && rating ? [{ slot, name: item.name, value: stats.mod[stat] * rating / stats.modRatings[stat] }] : [];
  });
}
/** A mod stat's tip: its total, what it does, and a swatched row per item carrying it. */
export function modStatTip(stat: ModStat, character: Pick<CharacterView, "weapon" | "equipment">, stats: CharacterStats): Tip {
  const rows = modStatSources(stat, character, stats).map(({ slot, name, value }) => ({
    text: name, colour: SOURCE_COLOURS[slot === "WEAPON" ? "weapon" : "mod"], right: formatModStat(stat, value) }));
  const capped = modStatCapped(stat, stats.mod[stat]) ? [{ text: "Capped.", tone: "capped" as const }] : [];
  return { art: null, title: STAT_NAMES[stat], tone: "common", total: formatModStat(stat, stats.mod[stat]),
    lines: [{ text: MOD_STAT_ABOUT[stat], tone: "muted" }, ...capped, ...rows] };
}

export interface StatSource {
  name: string;
  group: SourceGroup;
  /** The socket that feeds the stat; absent for the level's own share. */
  slot?: GearSlot;
  /** In the stat's displayed units; the sources of one stat add up to its value. */
  value: number;
  /** In the stat's points; the sources of one stat add up to its points. */
  points: number;
}
/**
 * Distributes curved stat bonuses proportionally by rating, independent of socket order. Level supplies base Shields,
 * base damage (Power's 100%) and base Critical and Impact; the weapon, mods and parts their ratings.
 * Food is not part of the build.
 */
export function characterStatSources(character: Pick<CharacterView, "level" | "weapon" | "equipment">, stats: CharacterStats): StatSource[][] {
  const baseline = values(characterStats(character.level, null, []), character.level);
  const total = values(stats, character.level), base = levelPoints(character.level);
  const sources: { name: string; group: SourceGroup; slot?: GearSlot; stats: ItemStats }[] = [];
  for (const slot of ["WEAPON", ...PART_SOCKETS, ...MOD_SOCKETS] as const) {
    const stack = slot === "WEAPON" ? character.weapon : character.equipment[slot];
    const item = stack ? CONTENT.items[stack.itemId] : null;
    if (!item) continue;
    sources.push({ name: item.name, group: slot === "WEAPON" ? "weapon" : item.kind === "MOD" ? "mod" : "gear", slot, stats: itemStats(item.id) });
  }
  return DEFINITIONS.map(({ key, points }, index): StatSource[] => {
    const sum = sources.reduce((n, source) => n + (source.stats[key] ?? 0), 0);
    const result: StatSource[] = baseline[index]! > 0
      ? [{ name: points ? "Level" : "Baseline", group: "level", value: baseline[index]!, points: base[key] }] : [];
    for (const source of sources) {
      const rating = source.stats[key] ?? 0;
      if (rating && sum) result.push({ name: source.name, group: source.group, ...source.slot ? { slot: source.slot } : {},
        value: (total[index]! - baseline[index]!) * rating / sum, points: rating });
    }
    return result;
  });
}
/** A stat's points split by group, in the order its track is filled: Level, Weapon, Mods, Gear. */
export function statSegments(sources: readonly StatSource[]): number[] {
  const totals = [0, 0, 0, 0];
  for (const source of sources) totals[SOURCE_GROUPS.indexOf(source.group)]! += source.points;
  return totals;
}

/** Title with the total, one description, and a swatched row per source (the swatch is the legend); every row adds. */
export function statTip(index: number, sources: readonly StatSource[], total: number): Tip {
  const rows = sources.map(source => ({
    text: source.name, colour: SOURCE_COLOURS[source.group], right: formatStat(index, source.value),
  }));
  return { art: null, title: DEFINITIONS[index]!.label, tone: "common", total: formatStat(index, total),
    lines: [{ text: DEFINITIONS[index]!.about, tone: "muted" }, ...rows] };
}

interface Plate {
  root: HTMLElement;
  value: HTMLElement;
  delta: HTMLElement;
  cap: HTMLElement;
  segments: HTMLElement[];
  ghost: HTMLElement;
}
/** A mod stat's row: name, value and its change under a preview. Every mod stat always shows, zero or not. */
interface ModRow { root: HTMLElement; value: HTMLElement; delta: HTMLElement }
interface CharacterHandlers {
  /** A socket's tip for `stack`; with `over`, `stack` is carried over that socket and compares with what it holds. */
  hover(element: HTMLElement | null, stack: Stack | null, over?: GearSlot): void;
  detail(element: HTMLElement | null, tip: Tip | null): void;
  equip(fromIndex: number, slot: string): void;
  unequip(slot: GearSlot): void;
  close(): void;
}
export class CharacterPanel {
  readonly frame: WindowFrame;
  readonly root: HTMLElement;
  private readonly name = h("h2");
  private readonly level = h("strong");
  private readonly slots = new Map<GearSlot, HTMLButtonElement>();
  /** Per socket: the stat contribution printed on it while a stat is hovered. */
  private readonly links = new Map<GearSlot, HTMLElement>();
  private readonly plates: Plate[] = [];
  private readonly modRows = new Map<ModStat, ModRow>();
  private readonly partsGrid = h("section.character-parts");
  private readonly ghost = h("span.ghost-art");
  private ghostItem = "";
  private shown = "";
  private character: CharacterView | null = null;
  private current: number[] = [];
  private points: number[] = [];
  private ceilings: number[] = [];
  private ceilingLevel = 0;
  private sources: StatSource[][] = [];
  private segments: number[][] = [];
  /** The hovered stat whose sockets are lit: a plate's index or a mod stat. */
  private lit: number | ModStat | null = null;
  private currentStats: CharacterStats | null = null;
  private preview: Stack | null = null;
  private dragging = false;
  /** The socket the carried stack is held over, when it fits there: the preview is of that swap. */
  private over: GearSlot | null = null;

  constructor(private readonly handlers: CharacterHandlers) {
    const slot = (id: GearSlot) => {
      const label = id === "WEAPON" ? "Weapon" : SLOT_NAMES[id];
      const button = h("button.slot.gear-slot", { type: "button", "data-slot": id, "data-slot-name": label });
      button.addEventListener("contextmenu", event => {
        event.preventDefault();
        if (this.stackIn(id)) { handlers.unequip(id); handlers.hover(null, null); }
      });
      const show = () => handlers.hover(button, this.stackIn(id));
      const hide = () => handlers.hover(null, null);
      inspectable(button, show, hide);
      button.addEventListener("click", show);
      // A carried stack equips into a socket it fits; the server refuses one above the captain's level.
      carryTarget(button, {
        takes: carried => carried.kind === "SLOT" && this.fits(id, carried.stack),
        take: carried => { if (carried.kind === "SLOT") handlers.equip(carried.index, id); },
        over: carried => this.hold(id, button, carried),
      });
      this.slots.set(id, button);
      this.links.set(id, h("b.link-badge"));
      return button;
    };
    const plate = ({ label }: typeof DEFINITIONS[number], index: number): Plate => {
      const delta = h("span.plate-delta", { hidden: true });
      const segments = SOURCE_GROUPS.map(group => h("i.plate-segment", { "data-group": group }));
      const ghost = h("i.plate-ghost", { hidden: true });
      const value = h("span.plate-value");
      const cap = h("span.plate-cap", { hidden: true }, "Capped");
      const root = h("div.character-plate", { "data-stat": DEFINITIONS[index]!.key },
        h("span.plate-name", null, label, delta), h("span.plate-reading", null, value, cap),
        h("span.plate-track", null, ...segments, ghost));
      const show = () => { this.light(index); this.showTip(index, root); };
      for (const event of ["mouseenter", "click"]) root.addEventListener(event, show);
      root.addEventListener("mouseleave", () => { this.unlight(); handlers.detail(null, null); });
      return { root, value, delta, cap, segments, ghost };
    };
    this.plates.push(...DEFINITIONS.map(plate));
    for (const stat of MOD_STATS) {
      const value = h("span.mod-stat-value"), delta = h("span.plate-delta", { hidden: true });
      const root = h("div.mod-stat", { "data-stat": stat }, h("span.mod-stat-name", null, STAT_NAMES[stat]), delta, value);
      const show = () => {
        if (!this.character || !this.currentStats) return;
        this.light(stat);
        handlers.detail(root, modStatTip(stat, this.character, this.currentStats));
      };
      for (const event of ["mouseenter", "click"]) root.addEventListener(event, show);
      root.addEventListener("mouseleave", () => { this.unlight(); handlers.detail(null, null); });
      this.modRows.set(stat, { root, value, delta });
    }
    this.partsGrid.append(...PART_SOCKETS.map(slot));
    this.frame = windowFrame({
      name: "character-panel", title: "Character", place: "row", dock: "large", close: () => handlers.close(),
      head: [h("div.titles", null, this.name, h("span.character-level", null, h("span.character-level-label", null, "Level"), " ", this.level))],
      body: [
      h("div.character-board", null,
        h("div.character-gear", null,
          h("section.character-weapon", null, slot("WEAPON"),
            h("div.character-modules", null, ...MOD_SOCKETS.map(slot))),
          this.partsGrid),
        h("div.character-plates", null, ...this.plates.map(({ root }) => root),
          h("section.character-mod-stats", null,
            h("div.mod-stats-grid", null, ...[...this.modRows.values()].map(({ root }) => root)))))],
    });
    this.root = this.frame.root;
    // A carried stack previews against the build until it is let go, wherever the pointer goes.
    onCarry(carried => carried?.kind === "SLOT" ? this.compare(carried.stack, true) : this.endDrag());
  }
  private stackIn(id: GearSlot): Stack | null { return this.character ? id === "WEAPON" ? this.character.weapon : this.character.equipment[id] : null; }
  /** Whether `stack` goes in socket `id`: its kind fits, and a mod is not one already in another mod socket. */
  private fits(id: GearSlot, stack: Stack | null): boolean {
    const item = stack ? CONTENT.items[stack.itemId] : undefined;
    return fitsGearSlot(item, id) && !(item?.kind === "MOD"
      && MOD_SOCKETS.some(socket => socket !== id && this.stackIn(socket)?.itemId === item.id));
  }
  get open() { return !this.root.hidden; }
  setOpen(open: boolean) { setHidden(this.root, !open); if (!open) this.endDrag(); }

  /**
   * Hover and drag share a preview; dragging preserves it after leaving the source tile. Every socket the item fits is
   * outlined; while it is dragged those sockets also light as drop targets (`data-drop`), the rest stay dark.
   * Compatible sockets are red if the item exceeds the captain's level; the server rejects equipping it.
   * The socket the item would take shows it ghosted, and each stat plate its change.
   */
  compare(stack: Stack | null, dragging = false) {
    if (this.dragging && !dragging) return;
    this.dragging = dragging && !!stack;
    this.preview = stack;
    const item = stack ? CONTENT.items[stack.itemId] : undefined;
    const refused = !!item && !!this.character && (wearLevel(item) ?? 0) > this.character.level;
    for (const [id, button] of this.slots) {
      const fits = this.fits(id, this.preview);
      setData(button, "compare", fits ? refused ? "refused" : "" : null);
      setData(button, "drop", fits && this.dragging ? "" : null);
    }
    this.paint();
  }
  endDrag() { this.dragging = false; this.compare(null); }
  /**
   * What is carried came over socket `id`, or left it (null). A stack that fits there shows its tip with the socket's
   * item beside it, and the plates and the ghost preview that swap; anything else shows the socket's own tip, as
   * pointing at it with nothing carried does.
   */
  private hold(id: GearSlot, button: HTMLElement, carried: Carried | null) {
    const stack = carried?.kind === "SLOT" && this.fits(id, carried.stack) ? carried.stack : null;
    this.over = stack ? id : null;
    if (!carried) this.handlers.hover(null, null);
    else if (stack) this.handlers.hover(button, stack, id);
    else this.handlers.hover(button, this.stackIn(id));
    this.paint();
  }

  /** Plates and the ghost: the build's tracks, and the previewed item's change over them. */
  private paint() {
    const character = this.character;
    if (!character || !this.currentStats) return;
    const comparison = this.preview ? equipmentComparison(character, this.preview.itemId, this.over && this.over !== "WEAPON" ? this.over : undefined) : null;
    const after = comparison ? values(comparison.next, character.level) : null, afterPoints = comparison ? points(comparison.next, character.level) : null;
    const gaining = comparison ? comparison.slot === "WEAPON" ? "weapon" : comparison.slot.startsWith("MOD_") ? "mod" : "gear" : "gear";
    this.plates.forEach((plate, index) => {
      const now = this.current[index]!, next = after ? after[index]! : now, delta = next - now;
      const held = this.points[index]!, previewed = afterPoints ? afterPoints[index]! : held;
      // The track is the level's full bar wide, stretched while a preview reaches past it.
      const width = Math.max(this.ceilings[index]!, held, previewed);
      const share = (from: number, to: number) => width > 0 ? `${(Math.max(0, to - from) / width * 100).toFixed(2)}%` : "0%";
      const changed = Math.abs(delta) > 0.000001;
      setText(plate.value, formatStat(index, next));
      setText(plate.delta, changed ? `${delta > 0 ? "+" : "−"}${formatStat(index, Math.abs(delta))}` : "");
      setHidden(plate.delta, !changed);
      setData(plate.delta, "direction", delta > 0 ? "up" : "down");
      let start = 0;
      this.segments[index]!.forEach((amount, group) => {
        setStyle(plate.segments[group]!, "width", share(start, start + amount));
        start += amount;
      });
      setHidden(plate.ghost, !changed);
      if (changed) {
        setData(plate.ghost, "direction", delta > 0 ? "up" : "down");
        setData(plate.ghost, "group", delta > 0 ? gaining : null);
        setStyle(plate.ghost, "left", share(0, Math.min(held, previewed)));
        setStyle(plate.ghost, "width", share(Math.min(held, previewed), Math.max(held, previewed)));
      }
      const cap = DEFINITIONS[index]!.cap, capped = cap !== undefined && next >= cap - 0.000001;
      setHidden(plate.cap, !capped);
      setData(plate.root, "capped", capped ? "" : null);
    });
    for (const [stat, row] of this.modRows) {
      const now = this.currentStats.mod[stat], next = comparison ? comparison.next.mod[stat] : now, delta = next - now;
      const changed = Math.abs(delta) > 0.000001;
      setText(row.value, formatModStat(stat, next));
      setText(row.delta, changed ? `${delta > 0 ? "+" : "−"}${formatModStat(stat, Math.abs(delta))}` : "");
      setHidden(row.delta, !changed);
      setData(row.delta, "direction", delta > 0 ? "up" : "down");
      setData(row.root, "capped", modStatCapped(stat, next) ? "" : null);
    }
    const item = this.preview && comparison ? CONTENT.items[this.preview.itemId] : undefined;
    const target = item ? this.slots.get(comparison!.slot) : undefined;
    for (const button of this.slots.values()) setData(button, "ghost", button === target ? "" : null);
    if (target && item) {
      if (this.ghostItem !== item.id) { this.ghost.innerHTML = showpieceArtHtml(item); this.ghostItem = item.id; }
      if (this.ghost.parentElement !== target) target.append(this.ghost);
    } else this.ghost.remove();
  }

  private showTip(index: number, plate: HTMLElement) {
    if (!this.character) return;
    this.handlers.detail(plate, statTip(index, this.sources[index]!, this.current[index]!));
  }
  /** A hovered stat rings the sockets that feed it and prints each one's share on it; the rest stay as they are. */
  private light(stat: number | ModStat) {
    this.lit = stat;
    const shares = new Map<GearSlot, string>(typeof stat === "number"
      ? (this.sources[stat] ?? []).flatMap(source => source.slot ? [[source.slot, formatStat(stat, source.value)] as const] : [])
      : this.character && this.currentStats
        ? modStatSources(stat, this.character, this.currentStats).map(source => [source.slot, formatModStat(stat, source.value)] as const) : []);
    for (const [id, button] of this.slots) {
      const share = shares.get(id);
      setData(button, "link", share ? "" : null);
      setText(this.links.get(id)!, share ? `+${share}` : "");
    }
  }
  private unlight() {
    this.lit = null;
    for (const [id, button] of this.slots) {
      setData(button, "link", null);
      setText(this.links.get(id)!, "");
    }
  }

  update(character: CharacterView) {
    const previous = this.character;
    this.character = character;
    const key = JSON.stringify([artVersion(), character.name, character.level, character.equipment, character.weapon]);
    if (key === this.shown) return;
    this.shown = key;
    setText(this.name, character.name);
    setText(this.level, String(character.level));
    const stats = characterStats(character.level, character.weapon ? { item: character.weapon.itemId } : null,
      Object.values(character.equipment).flatMap(s => s ? [s.itemId] : []));
    for (const [id, button] of this.slots) {
      const stack = this.stackIn(id), item = stack ? CONTENT.items[stack.itemId] : undefined;
      fillSlot(button, stack);
      if (id === "WEAPON" && item) button.innerHTML = showpieceArtHtml(item);
      button.querySelector(".count")?.remove();
      if (!item) button.append(markElement(SLOT_MARKS(id), "empty-mark"));
      if (item && (item.kind === "PART" || item.kind === "MOD" || item.kind === "WEAPON")) {
        button.append(h("span.gear-level", null, String(wearLevel(item))));
      }
      button.append(this.links.get(id)!);
      const old = previous ? id === "WEAPON" ? previous.weapon : previous.equipment[id] : null;
      if (previous && stack && stack.instanceId !== old?.instanceId && this.open) {
        setData(button, "seated", "");
        setTimeout(() => setData(button, "seated", null), 280);
      }
    }
    this.currentStats = stats;
    this.current = values(stats, character.level);
    this.points = points(stats, character.level);
    if (this.ceilingLevel !== character.level) { this.ceilingLevel = character.level; this.ceilings = ceilingsAt(character.level); }
    this.sources = characterStatSources(character, stats);
    this.segments = this.sources.map(statSegments);
    this.compare(this.preview, this.dragging);
    if (this.lit !== null) this.light(this.lit);
  }
}
