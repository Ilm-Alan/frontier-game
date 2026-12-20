// The Ship window: a collection journal of every hull, in three panels. Down the left, the collection's count over each
// hull model's ships in a list that scrolls in itself, owned bright and the rest greyed, the flown one in gold; on the
// right the selected hull's painting on its stage, Fly in the stage's corner while an owned hull not flown is previewed
// (in place, as the hull swap always is); under it, in a panel of their own, the upgrade ladders as painted icons. An
// icon's badge is the tier learned (the highest is always active, so there is nothing to fit); stock hardware stands
// dimmed and a ladder whose tier 1 learns something stands dark until then, and the tooltip carries the number and the
// next tier's. The Modules ladders wear the shown hull's abilities, slot by slot, and every reading is the shown hull's,
// so the strip says what that hull would fly with. Selecting a row only previews.
// No 3D view: upgrades never change how a ship looks.
import { copyTable, say, template } from "../../shared/copy";
import { CONTENT, HELM_ABILITIES, MISSILE_VOLLEY, MODULE_KINDS, STARTER_HULL, UPGRADE_KINDS, type Guns, type HelmAbility, type ShipDefense, type ShipHull, type ShipUpgrade, type UpgradeKind } from "../../shared/content";
import type { FlightStats } from "../../shared/flight";
import type { ActiveUpgrades, CharacterView, CommandResult } from "../../shared/protocol";
import { count, percent, speedReading } from "../../shared/format";
import { capacityOf, shipAbility, shipStats, shipUtility, upgradesOf } from "../../shared/ship-stats";
import { SHIP_ABILITIES } from "../../shared/ship-abilities";
import { activeUpgrades, upgradeLine } from "../../shared/ship-upgrades";
import { artVersion, iconArtHtml, shipArtHtml, shipShowcaseHtml, upgradeArtHtml } from "./art";
import { keyHint } from "../input/bindings";
import { h, setData, setText } from "./dom";
import { windowFrame, type WindowFrame } from "./window-frame";
import { inspectable, unlockTip, UPGRADE_KIND_NAMES, type Tip } from "./tooltip";

const SHIP_TEXT = copyTable("ship window text", "control", {
  TITLE: "Ship", FLY: "Fly", FLYING: "Flying", STOCK: "Stock", LOCKED: "Locked", DECORATE: "Decorate",
  FOUND: template((found: number, total: number) => `${found} / ${total}`, [3, 14]),
  TIER: template((tier: number, tiers: number) => `Tier ${tier} of ${tiers}`, [3, 6]),
  NEXT: template((value: string) => `Next: ${value}`, ["5 rooms"]),
});

/** A multiplying stat's reading as players read it: its gain over stock as a percent. */
const factor = (n: number) => `+${percent(n - 1)}`;
interface Readings {
  stats: { flight: FlightStats; defense: ShipDefense; guns: Guns }; utility: { scoopReach: number; rockDamage: number }; capacity: number; gain: number;
  level: number; fit: ShipUpgrade[];
}
/** A Modules ladder's reading: its boost to the slot's ability once above tier 1 (the tooltip's title names the ability). */
const moduleBoost = ({ gain }: Readings) => gain > 1 ? factor(gain) : null;
/** The ability `hull` carries on a Modules ladder's slot; undefined for any other ladder or an empty slot. */
function slotAbility(kind: UpgradeKind, hull: ShipHull): HelmAbility | undefined {
  const id = hull.abilities[(MODULE_KINDS as readonly UpgradeKind[]).indexOf(kind)];
  return id ? HELM_ABILITIES[id] : undefined;
}
/**
 * Each kind's number as its tooltip reads it, a unit closed up to its number as the item tooltips write theirs ("50m",
 * "6.6/s") and words after a space; null for Missiles before its tier 1 and a Modules ladder before its tier 2, which
 * have nothing to read.
 */
const KIND_STATS: Readonly<Record<UpgradeKind, (r: Readings) => string | null>> = {
  DAMAGE: ({ stats }) => `${count(stats.guns.damage)}/hit`,
  FIRE_RATE: ({ stats }) => `${Number((1 / stats.guns.interval).toFixed(1))}/s`,
  SHIELDS: ({ stats }) => count(stats.defense.shields),
  ARMOR: ({ stats }) => `${stats.defense.armor > 0 ? `−${count(stats.defense.armor)}` : "0"}/hit`,
  RANGE: ({ stats }) => `${count(stats.guns.range)}m`,
  SPEED: ({ stats }) => `${count(speedReading(stats.flight.maxSpeed))}m/s`,
  ACCEL: ({ stats }) => `${count(stats.flight.accel)}m/s²`,
  BRAKES: ({ stats }) => `${count(stats.flight.brake)}m/s²`,
  WARP: ({ gain }) => factor(gain),
  MINING: ({ utility }) => factor(utility.rockDamage),
  SCOOP: ({ utility }) => `${count(utility.scoopReach)}m`,
  CABIN: ({ capacity }) => `${count(capacity)} ${capacity === 1 ? "room" : "rooms"}`,
  MISSILES: ({ level, fit }) => {
    if (!fit.some(upgrade => upgrade.kind === "MISSILES")) return null;
    const volley = shipAbility(MISSILE_VOLLEY, level, fit);
    return volley.kind === "VOLLEY" ? `${volley.missiles}×${count(volley.damage)}/volley` : null;
  },
  MODULE_1: moduleBoost, MODULE_2: moduleBoost, MODULE_3: moduleBoost,
};

/** Every hull in journal order, grouped by hull model (by tier), each group by name. */
function hullModels(): ShipHull[][] {
  const models = new Map<string, ShipHull[]>();
  for (const hull of Object.values(CONTENT.ships).sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name)))
    models.set(hull.model, [...models.get(hull.model) ?? [], hull]);
  return [...models.values()];
}

/** The stage's picture of a hull: its showcase painting full-bleed, else its icon framed on the stage's ground. */
function stageArtHtml(hull: ShipHull): string {
  return shipShowcaseHtml(hull) || `<span class="ship-hero-art">${shipArtHtml(hull)}</span>`;
}

/** The strip's order: weapons and defence, flight, utility, then the missiles and the three modules. */
export const STRIP: readonly UpgradeKind[] = ["DAMAGE", "FIRE_RATE", "RANGE", "SHIELDS", "ARMOR", "SPEED", "ACCEL", "BRAKES", "WARP", "MINING", "SCOOP", "CABIN", "MISSILES", ...MODULE_KINDS];
/** Ladders whose tier 1 learns something, so before it they read Locked rather than Stock. */
const LEARNS: ReadonlySet<UpgradeKind> = new Set(["MISSILES", ...MODULE_KINDS]);

interface Slot { root: HTMLElement; art: HTMLElement; badge: HTMLElement }
interface ShipHandlers {
  /** Flies another owned hull; returns the command's sequence, or 0 when nothing was sent. */
  flyHull(hullId: string): number | void;
  hover(element: HTMLElement | null, tip: Tip | null): void;
  close(): void;
  /** Whether the captain stands in their own cabin, where build mode works, and whether it is on. */
  building(): { may: boolean; on: boolean };

  decorate(): void;
}

export class ShipPanel {
  readonly frame: WindowFrame;
  readonly root: HTMLElement;
  private readonly fly = h("button.btn.primary.ship-fly", { type: "button" }, SHIP_TEXT.FLY) as HTMLButtonElement;
  /** Decorate: in the stage's other corner aboard the captain's own ship, wearing build mode's key. */
  private readonly decorate = h("button.btn.ship-decorate", { type: "button", hidden: true },
    h("kbd", { "data-key": "buildMode" }, keyHint("buildMode")), SHIP_TEXT.DECORATE) as HTMLButtonElement;
  private readonly slots = new Map<UpgradeKind, Slot>();
  private readonly hero = h("div.ship-hero");
  private readonly list = h("div.ship-list", { "data-scroll": "" });
  private readonly found = h("span.ship-found");
  private readonly progress = h("div.ship-progress", null, h("span.ship-progress-fill"), this.found);
  private character: CharacterView | null = null;
  private hull: string | null = null;
  /** The hull in the showcase: the flown one until a row is chosen. */
  private selected: string | null = null;
  /** Hulls sent and not yet answered, by command sequence: flown from the press. */
  private readonly guesses = new Map<number, string>();
  private shown = "";
  /** The list owes its centring on the shown hull until it has a height to centre in. */
  private centring = false;

  constructor(private readonly handlers: ShipHandlers) {
    const strip = h("div.ship-strip", null, ...STRIP.map(kind => {
      const art = h("span.ship-slot-art"), badge = h("span.ship-slot-tier");
      const root = h("div.ship-slot", { tabindex: "0", "data-kind": kind }, art, badge);
      inspectable(root, () => handlers.hover(root, this.slotTip(kind)), () => handlers.hover(null, null));
      this.slots.set(kind, { root, art, badge });
      return root;
    }));
    this.fly.addEventListener("click", () => this.flySelected());
    this.decorate.addEventListener("click", () => { handlers.decorate(); this.showDecorate(); });
    this.frame = windowFrame({
      name: "ship-panel", title: SHIP_TEXT.TITLE, place: "row", dock: "large", close: () => handlers.close(),
      head: [h("div.titles", null, h("h2", null, SHIP_TEXT.TITLE))],
      body: [h("div.ship-journal", null, h("section.ship-collection", null, this.progress, this.list),
        h("div.ship-side", null, h("section.ship-showcase", null, this.hero, this.decorate, this.fly), h("section.ship-upgrades", null, strip)))],
    });
    this.root = this.frame.root;
    // A list hidden loses its scroll: shown again, it centres anew.
    new ResizeObserver(() => {
      if (!this.list.clientHeight) this.centring = true;
      else if (this.centring) this.centreSelected();
    }).observe(this.list);
  }

  get open() { return !this.root.hidden; }
  /** Opening shows the flown hull again, its row scrolled into view at the next draw. */
  setOpen(open: boolean) {
    if (open && this.root.hidden) {
      this.selected = null;
      this.shown = "";
    }
    this.root.hidden = !open;
    if (open) this.centreAfterLayout();
    this.showDecorate();
  }
  /** Decorate shows only where build mode works, pressed while it is on. */
  showDecorate() {
    const { may, on } = this.handlers.building();
    this.decorate.hidden = !may;
    this.decorate.setAttribute("aria-pressed", String(on));
  }
  /** Centres now and again next frame: the layout may move a window just opened into its slot, which drops its scroll. */
  private centreAfterLayout() {
    this.centreSelected();
    requestAnimationFrame(() => this.centreSelected());
  }
  /** Scrolls the list to stand the shown hull's row in its middle, once the list is laid out (a window placed after its draw). */
  private centreSelected() {
    const row = this.list.querySelector<HTMLElement>("[data-selected]");
    this.centring = !row || !this.list.clientHeight;
    if (!this.centring) this.list.scrollTop = row!.offsetTop - (this.list.clientHeight - row!.offsetHeight) / 2;
  }
  resetSession() {
    this.guesses.clear();
    this.hull = null;
    this.selected = null;
    this.character = null;
    this.shown = "";
  }
  commandResult(result: CommandResult) {
    if (!this.guesses.delete(result.ack)) return;
    this.redraw();
  }

  /** The captain and the hull they fly (null until a view of the ship has arrived). */
  update(character: CharacterView, hull: string | null) {
    this.character = character;
    this.hull = hull;
    this.redraw();
  }

  private get active(): ActiveUpgrades {
    return this.character ? activeUpgrades(new Set(this.character.unlocks.UPGRADE)) : {};
  }
  /** The hull flown: the last hull sent and not yet answered, else the ship's own. */
  private get flown(): string | null { return [...this.guesses.values()].at(-1) ?? this.hull; }
  /** The hull in the showcase: the one picked, else the one flown. */
  private get shownHull(): ShipHull { return CONTENT.ships[this.selected ?? this.flown ?? STARTER_HULL] ?? CONTENT.ships[STARTER_HULL]!; }

  /** Every kind's reading with `upgrades` (the active ones unless given), at the captain's level on the shown hull. */
  private readings(upgrades: ActiveUpgrades = this.active): Record<UpgradeKind, string | null> | null {
    const character = this.character;
    if (!character) return null;
    const r: Readings = { stats: shipStats({ hull: this.shownHull.id, upgrades, level: character.level }), utility: shipUtility(upgrades),
      capacity: capacityOf(upgrades), gain: 1, level: character.level, fit: upgradesOf(upgrades) };
    return Object.fromEntries(UPGRADE_KINDS.map(kind =>
      [kind, KIND_STATS[kind]({ ...r, gain: CONTENT.upgrades[upgrades[kind] ?? ""]?.gain ?? 1 })])) as Record<UpgradeKind, string | null>;
  }

  private redraw() {
    const character = this.character;
    if (!character) return;
    const flown = this.flown, shown = this.shownHull;
    const key = JSON.stringify([artVersion(), character.unlocks.UPGRADE, character.unlocks.HULL, flown, shown.id]);
    if (key === this.shown) return;
    const first = !this.shown;
    this.shown = key;
    const owned = new Set(character.unlocks.HULL), active = this.active;
    this.fly.hidden = shown.id === flown || !owned.has(shown.id);
    setData(this.hero, "hull", shown.id);
    this.hero.innerHTML = stageArtHtml(shown);
    setData(this.hero, "unowned", owned.has(shown.id) ? null : "");
    for (const [kind, slot] of this.slots) {
      const line = upgradeLine(kind), upgrade = CONTENT.upgrades[active[kind] ?? ""], tier = upgrade?.tier ?? 0;
      const ability = slotAbility(kind, shown);
      slot.art.innerHTML = ability ? iconArtHtml(SHIP_ABILITIES[ability.kind].icon) : upgradeArtHtml(upgrade ?? line[0]!);
      setData(slot.root, "stock", upgrade || LEARNS.has(kind) ? null : "");
      setData(slot.root, "locked", !upgrade && LEARNS.has(kind) ? "" : null);
      setData(slot.root, "tier", String(tier));
      setData(slot.root, "top", tier === line.length ? "" : null);
      setText(slot.badge, tier ? String(tier) : "");
      slot.root.setAttribute("aria-label", `${ability?.name ?? UPGRADE_KIND_NAMES[kind]}: ${say(SHIP_TEXT, "TIER", tier, line.length)}`);
    }
    const total = Object.keys(CONTENT.ships).length, found = Object.keys(CONTENT.ships).filter(id => owned.has(id)).length;
    setText(this.found, say(SHIP_TEXT, "FOUND", found, total));
    this.progress.style.setProperty("--found", String(found / total));
    const scroll = this.list.scrollTop;
    this.list.replaceChildren(...hullModels().map(hulls => h("section.ship-model-group", { "data-model": hulls[0]!.model },
      h("h3", null, h("span.ship-model-name", null, hulls[0]!.modelName),
        h("span.ship-model-count", null, say(SHIP_TEXT, "FOUND", hulls.filter(hull => owned.has(hull.id)).length, hulls.length))),
      ...hulls.map(hull => this.hullRow(hull, owned.has(hull.id), hull.id === flown, hull.id === shown.id)))));
    // Opened, the list stands the shown hull in view; after, it keeps where the captain scrolled it.
    if (first) this.centreAfterLayout();
    else this.list.scrollTop = scroll;
  }

  private hullRow(hull: ShipHull, owned: boolean, flying: boolean, selected: boolean): HTMLElement {
    const art = h("span.ship-row-art");
    art.innerHTML = shipArtHtml(hull);
    const row = h("button.ship-row", { type: "button", "data-hull": hull.id, ...owned ? { "data-owned": "" } : {},
      ...flying ? { "data-flying": "" } : {}, ...selected ? { "data-selected": "" } : {} },
      art, h("span.ship-row-name", null, hull.name)) as HTMLButtonElement;
    inspectable(row, () => {
      const tip = unlockTip("HULL", hull.id);
      this.handlers.hover(row, flying ? { ...tip, lines: [{ text: SHIP_TEXT.FLYING, tone: "accent" }, ...tip.lines] } : tip);
    }, () => this.handlers.hover(null, null));
    row.addEventListener("click", () => {
      this.selected = hull.id;
      this.redraw();
    });
    row.addEventListener("dblclick", () => this.flySelected());
    return row;
  }

  private flySelected() {
    const id = this.selected ?? this.flown;
    if (!id || id === this.flown || !this.character?.unlocks.HULL.includes(id)) return;
    const seq = this.handlers.flyHull(id);
    if (!seq) return;
    this.guesses.set(seq, id);
    this.handlers.hover(null, null);
    this.redraw();
  }

  /** The kind's number now (none for Missiles not yet learned), the active tier, and its number at the next tier; a
   *  Modules ladder's tip is titled and pictured by the shown hull's ability on its slot. */
  private slotTip(kind: UpgradeKind): Tip | null {
    const readings = this.readings();
    if (!readings) return null;
    const line = upgradeLine(kind), upgrade = CONTENT.upgrades[this.active[kind] ?? ""], tier = upgrade?.tier ?? 0, next = line[tier];
    const now = readings[kind];
    const gain = next && this.readings({ ...this.active, [kind]: next.id })![kind];
    const ability = slotAbility(kind, this.shownHull);
    const art: Tip["art"] = ability ? { kind: "icon", id: SHIP_ABILITIES[ability.kind].icon } : upgrade ? { kind: "upgrade", id: upgrade.id } : null;
    return {
      art, title: ability?.name ?? UPGRADE_KIND_NAMES[kind], tone: "common", ...now ? { total: now } : {},
      lines: [
        { text: upgrade?.name ?? (LEARNS.has(kind) ? SHIP_TEXT.LOCKED : SHIP_TEXT.STOCK), right: say(SHIP_TEXT, "TIER", tier, line.length) },
        ...gain ? [{ text: say(SHIP_TEXT, "NEXT", gain), tone: "good" as const }] : [],
      ],
    };
  }
}
