import { CONTENT, DECOR_CATEGORIES, type DecorCategory, type DecorItem } from "../../shared/content";
import { MOOD_NAMES, MOODS, roomName, type InteriorMood, type ShipInterior } from "../../shared/interior";
import { unlockSource } from "../../shared/completion";
import { roomBanner } from "../../shared/art";
import { itemOfUnlock } from "../../shared/unlocks";
import { copyTable, registerWords, type Said } from "../../shared/copy";
import { readCharacterUi, writeCharacterUi } from "../character-ui-memory";
import { artVersion, bannerArtHtml, itemArtHtml } from "./art";
import { createBarSlot } from "./bar-slot";
import { ABILITY_ACTIONS, keyHint, onBindingsChange, UNBOUND } from "../input/bindings";
import { h, setAttr, setData, setHidden, setText } from "./dom";
import { inspectable, unlockTip, type Tip } from "./tooltip";
import type { StyleChoice } from "./decorate";
import "./build-catalog.css";

/** The categories' names, one word each, in DECOR_CATEGORIES order (the lamps' is Lamps: Lighting is the moods' tab). */
const CATEGORY_NAMES: Readonly<Record<DecorCategory, string>> = registerWords("build catalog categories", "control", {
  FURNITURE: "Furniture", LIGHTING: "Lamps", WALL: "Wall", PLANTS: "Plants", RUGS: "Rugs", PROPS: "Props", PETS: "Pets",
  FIXTURES: "Fixtures", ARCADE: "Fun",
}, names => Object.values(names));
/** The tabs that are no category: every piece, and what the cabin itself is. */
const TAB_NAMES = registerWords("build catalog tabs", "control", { ALL: "All", ROOMS: "Rooms", STYLES: "Styles", MOODS: "Lighting" }, names => Object.values(names));
/** The cabin's own tabs, after the pieces': its rooms, the styles they stand in and its lighting moods. */
const CABIN_TABS = ["ROOMS", "STYLES", "MOODS"] as const;
/** A tab of the catalog: All, a category of pieces, or one of the cabin's own. */
export type CatalogTab = "ALL" | DecorCategory | (typeof CABIN_TABS)[number];
export const TABS: readonly CatalogTab[] = ["ALL", ...DECOR_CATEGORIES, ...CABIN_TABS];
const isTab = (value: unknown): value is CatalogTab => TABS.includes(value as CatalogTab);
const isCategory = (tab: CatalogTab): tab is DecorCategory => (DECOR_CATEGORIES as readonly string[]).includes(tab);

/** The subcategories' names. */
const SUB_NAMES = registerWords("build catalog subcategories", "control", {
  ALL: "All", SEATING: "Seating", TABLES: "Tables", BEDS: "Beds", STORAGE: "Storage", CONSOLES: "Consoles", FEATURES: "Features",
  TABLE_LAMPS: "Table", FLOOR_LAMPS: "Floor", HANGING: "Hanging", WALL_LIGHTS: "Wall",
  ART: "Art", SHELVES: "Shelves", BOARDS: "Boards", PENNANTS: "Pennants",
  FLOOR: "Floor", TABLETOP: "Tabletop", CLIMBING: "Climbing",
  RUGS: "Rugs", BOXES: "Boxes", TEXTILES: "Textiles",
  PETS: "Pets", PET_BEDS: "Beds", HELMS: "Helms", PADS: "Pads", CABINETS: "Cabinets", MUSIC: "Music",
} as const, names => Object.values(names));
export type CatalogSub = Exclude<keyof typeof SUB_NAMES, "ALL">;

const CATALOG_TEXT = copyTable("build catalog", "control", {
  SEARCH: "Search",
  OWNED: "Owned",
  EVERYTHING: "All",
  TURN: "Turn room",
  REMOVE: "Remove room",
  /** Styles with the captain standing in no room (on a threshold). */
  NO_ROOM: "Stand in a room",
});
const CATALOG_TIP = copyTable("build catalog tips", "tooltip", {
  /** Over a greyed style: the pieces it asks for that the captain doesn't own, one a line under it. */
  MISSING: "Missing pieces",
  /** Over a room standing in the cabin. */
  IN_CABIN: "In your cabin",
  /** Over the Rooms tab's count of rooms placed against the cabin's capacity. */
  CAPACITY: "Rooms in the cabin",
});

/** The Rooms tab's count: the rooms standing in the cabin, the helm's counted as the rules count it, against its capacity. */
export function cabinCount(interior: Pick<ShipInterior, "rooms">, capacity: number): { placed: number; capacity: number; full: boolean } {
  const placed = interior.rooms.filter(room => room.placement).length;
  return { placed, capacity, full: placed >= capacity };
}

/** Furniture by what it is (its recipe's kind, else its id's last word). */
const FURNITURE_SUBS: Readonly<Record<string, CatalogSub>> = {
  ARMCHAIR: "SEATING", SOFA: "SEATING", SETTEE: "SEATING", CHAIR: "SEATING", STOOL: "SEATING", BENCH: "SEATING", BEANBAG: "SEATING",
  TABLE: "TABLES", COFFEE_TABLE: "TABLES", SIDE_TABLE: "TABLES", NIGHTSTAND: "TABLES", DESK: "TABLES", COUNTER: "TABLES", BAR: "TABLES", WORKBENCH: "TABLES",
  BED: "BEDS", BUNK: "BEDS",
  SIDEBOARD: "STORAGE", BOOKCASE: "STORAGE", LOCKER: "STORAGE", WARDROBE: "STORAGE", RACK: "STORAGE", TOOL_CHEST: "STORAGE", CRATES: "STORAGE",
  STATION: "CONSOLES", VIEWSCREEN: "CONSOLES", REACTOR: "CONSOLES", HOLO_TABLE: "CONSOLES", CHART_TABLE: "CONSOLES", FABRICATOR: "CONSOLES", HOIST: "CONSOLES",
};
const WALL_SUBS: Readonly<Record<string, CatalogSub>> = { SHELF: "SHELVES", BOARD: "BOARDS", PENNANT: "PENNANTS" };
const PROP_SUBS: Readonly<Record<string, CatalogSub>> = { BOX: "BOXES", CRATES: "BOXES", THROW: "TEXTILES", CUSHION: "TEXTILES", JACKET: "TEXTILES" };

/**
 * Where a piece stands in the catalog: its category (a jukebox is Fun, with the cabinets) and its subcategory, from its
 * role, its recipe's kind and how it mounts. The one mapping; pure.
 */
export function catalogPlace(item: DecorItem): { category: DecorCategory; sub: CatalogSub } {
  if (item.role === "JUKEBOX") return { category: "ARCADE", sub: "MUSIC" };
  // What a piece is: its recipe's kind, else its id's last word.
  const kind = item.recipe?.kind ?? item.id.slice(item.id.lastIndexOf("_") + 1);
  switch (item.category) {
    case "FURNITURE": return { category: item.category, sub: FURNITURE_SUBS[kind] ?? "FEATURES" };
    case "LIGHTING": return { category: item.category, sub: item.mount === "CEILING" ? "HANGING" : item.mount === "WALL" ? "WALL_LIGHTS"
      : item.mount === "SURFACE" || kind === "LAMP" ? "TABLE_LAMPS" : "FLOOR_LAMPS" };
    case "WALL": return { category: item.category, sub: WALL_SUBS[kind] ?? "ART" };
    case "PLANTS": return { category: item.category, sub: item.mount === "SURFACE" ? "TABLETOP" : item.mount === "FLOOR" ? "FLOOR" : "CLIMBING" };
    case "RUGS": return { category: item.category, sub: "RUGS" };
    case "PROPS": return { category: item.category, sub: PROP_SUBS[kind] ?? (item.mount === "SURFACE" ? "TABLETOP" : "FLOOR") };
    case "PETS": return { category: item.category, sub: item.role === "PET_BED" ? "PET_BEDS" : "PETS" };
    case "FIXTURES": return { category: item.category, sub: item.role === "HELM" ? "HELMS" : "PADS" };
    case "ARCADE": return { category: item.category, sub: "CABINETS" };
  }
}

/** What a piece is, so pieces of a kind stand together in their subcategory: a recipe's kind (a home preset's variant). */
function pieceKind(item: DecorItem): string {
  const recipe = item.recipe;
  if (!recipe) return item.id;
  return recipe.source === "HOME" && (recipe.kind === "PRESET" || recipe.kind === "PROP") && recipe.variant ? recipe.variant.replace(/^decor:/, "") : recipe.kind;
}

/** One catalog entry: a piece, whether the captain has it, and how many stand in the cabin. */
export interface CatalogEntry {
  id: string;
  name: string;
  category: DecorCategory;
  sub: CatalogSub;
  owned: boolean;
  placed: number;
}

/**
 * Everything placeable: every DECOR item (owned when unlocked or standing in the cabin), by category in
 * DECOR_CATEGORIES order, by subcategory, what it is and name within one. Pure.
 */
export function catalogEntries(owns: ReadonlySet<string>, interior: Pick<ShipInterior, "placements">): CatalogEntry[] {
  const placed = new Map<string, number>();
  for (const placement of interior.placements) placed.set(placement.item, (placed.get(placement.item) ?? 0) + 1);
  const entries: CatalogEntry[] = [], kinds = new Map<CatalogEntry, string>();
  for (const item of Object.values(CONTENT.items)) {
    if (item.kind !== "DECOR") continue;
    const count = placed.get(item.id) ?? 0, entry: CatalogEntry = { id: item.id, name: item.pet?.name ?? item.name, ...catalogPlace(item), owned: owns.has(item.id) || count > 0, placed: count };
    entries.push(entry);
    kinds.set(entry, pieceKind(item));
  }
  const subOrder = Object.keys(SUB_NAMES);
  return entries.sort((a, b) => DECOR_CATEGORIES.indexOf(a.category) - DECOR_CATEGORIES.indexOf(b.category)
    || subOrder.indexOf(a.sub) - subOrder.indexOf(b.sub) || (kinds.get(a) ?? "").localeCompare(kinds.get(b) ?? "") || a.name.localeCompare(b.name));
}

/** What a catalog view shows: a tab and its subcategory, or a search across every category; owned only, or all. */
export interface CatalogView { tab: CatalogTab; sub: CatalogSub | "ALL"; search: string; everything: boolean }
/** The pieces a view shows, in catalog order: All every one, a category its own, a cabin tab none. Pure. */
export function catalogShown(entries: readonly CatalogEntry[], view: CatalogView): CatalogEntry[] {
  const search = view.search.trim().toLowerCase(), tab = view.tab;
  return entries.filter(entry => (view.everything || entry.owned) && (search
    ? entry.name.toLowerCase().includes(search) || CATEGORY_NAMES[entry.category].toLowerCase().includes(search) || SUB_NAMES[entry.sub].toLowerCase().includes(search)
    : tab === "ALL" || entry.category === tab && (view.sub === "ALL" || entry.sub === view.sub)));
}

/** A room as the catalog shows it: the captain's (`owned`), standing in the cabin or kept in the library. */
export interface CatalogRoom {
  design: string;
  owned: boolean;
  placed: boolean;
  /** A library room: why it can't be picked now, as what to do (null: it can). */
  refusal: Said<"feedback"> | null;
  /** A room in the cabin: why it can't turn, or be taken out (null: it can; both null for the helm's room). */
  turn: Said<"feedback"> | null;
  remove: Said<"feedback"> | null;
}

/** The recently used row's length: the action bar's keys 1–0. */
const RECENT_SLOTS = 10;
/** The grid's columns (the CSS draws them, the rows it needs are counted here). */
const CATALOG_COLUMNS = 8;
const recentKey = (characterId: string) => `frontier.buildRecent.${characterId}`;
/** Each mood's swatch: the colour its overheads cast. */
const MOOD_SWATCHES: Readonly<Record<InteriorMood, string>> = {
  WARM: "linear-gradient(#ffd9a0, #e8a052)", COOL: "linear-gradient(#e4f1ff, #8fb6dc)",
  DIM: "linear-gradient(#a66a2c, #4a3018)", VIVID: "linear-gradient(90deg, #39d4c4, #f0b43c, #e0508c)",
};

interface CatalogHandlers {
  /** An owned piece pressed: taken onto the pointer, or (already held) put down. */
  pick(itemId: string): void;
  /** A library room pressed: joined to the cabin at once (a helm room swapped in), or said why not. */
  pickRoom(design: string): void;
  /** A library room's tile pointed at (null: none): shown in the cabin where a press would join it. */
  previewRoom(design: string | null): void;
  turnRoom(design: string): void;
  removeRoom(design: string): void;
  /** A style pressed for the room the captain stands in: furnished in it, or (greyed, lacking pieces) what it lacks said in chat. */
  furnish(room: string, style: string): void;
  mood(mood: InteriorMood): void;
  /** A press on the catalog's own ground, off every tile, tab and button: what is held is put away there. */
  putAway(): void;
  hover(element: HTMLElement | null, tip: Tip | null): void;
  /** Whose recently used row and remembered tab these are. */
  self(): string | null;
}

/** What the catalog shows of the captain and the cabin. */
export interface CatalogState {
  owns: ReadonlySet<string>;
  interior: Pick<ShipInterior, "placements" | "rooms">;
  /** The rooms the cabin holds, the helm counted (its Cabin upgrade, else the stock). */
  capacity: number;
  /** The piece on the pointer. */
  held: string | null;
  /** Every room, the captain's first; with All the rest too. */
  rooms: readonly CatalogRoom[];
  /** The room the captain stands in, its styles and the one it stands in now. */
  styles: { room: string | null; choices: readonly StyleChoice[]; current: string | null };
  /** The cabin's mood and the moods the captain has learned. */
  moods: { current: InteriorMood; owned: ReadonlySet<string> };
}

/** A tile as drawn: the element kept from draw to draw, its parts, the entry it picks and the painting it shows. */
interface CatalogTile { root: HTMLElement; art: HTMLElement; kbd: HTMLElement; stack: HTMLElement; entry: CatalogEntry; painted: string }
/** A room's tile as drawn, kept from draw to draw likewise. */
interface RoomTile { root: HTMLElement; art: HTMLElement; room: CatalogRoom; painted: string }

/**
 * `parent`'s children made `nodes`, in order, touching only those out of place: an element that stays is never taken
 * out and put back, which would end a press on it without a click.
 */
function arrange(parent: HTMLElement, nodes: readonly HTMLElement[]) {
  const keep = new Set(nodes);
  for (const child of [...parent.children]) if (!keep.has(child as HTMLElement)) child.remove();
  nodes.forEach((node, index) => { if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] ?? null); });
}

/** A room's painting: its banner, else its blueprint's. */
function roomArt(design: string): string {
  const blueprint = itemOfUnlock("ROOM", design);
  return bannerArtHtml(roomBanner(design)) || (blueprint ? itemArtHtml(blueprint) : "");
}

export class BuildCatalog {
  readonly root = h("div.hud-bar.build-catalog", { hidden: true });
  /** The one row of tabs: All, the categories, Rooms, Styles, Lighting, then search. */
  private readonly tabRow = h("div.catalog-tabs", { role: "tablist" });
  private readonly subs = h("div.catalog-subs", { role: "tablist" });
  /** The head row's words for a tab with no subcategories: its name, or the room it acts on and what may be done to it. */
  private readonly title = h("div.catalog-title");
  /** Rooms: the rooms placed against the cabin's capacity, beside the tab's name. */
  private readonly count = h("span.catalog-count");
  private readonly search = h("input.catalog-search", { type: "search", "aria-label": CATALOG_TEXT.SEARCH, spellcheck: false });
  /** The search box, in the subcategories' place while searching. */
  private readonly finder = h("label.catalog-find", { hidden: true }, this.search);
  private readonly findTab = h("button.catalog-tab.catalog-find-tab", {
    type: "button", role: "tab", "data-catalog-find": "", "aria-label": CATALOG_TEXT.SEARCH, onclick: () => this.openSearch(),
  });
  private readonly owned = h("button.catalog-switch", { type: "button", "data-catalog-switch": "OWNED", onclick: () => this.setEverything(false) }, CATALOG_TEXT.OWNED);
  private readonly all = h("button.catalog-switch", { type: "button", "data-catalog-switch": "ALL", onclick: () => this.setEverything(true) }, CATALOG_TEXT.EVERYTHING);
  private readonly switches = h("div.catalog-switches", null, this.owned, this.all);
  private readonly grid = h("div.catalog-grid", { role: "tabpanel", "data-scroll": "" });
  private readonly recentRow = h("div.catalog-recent");
  private view: CatalogView = { tab: "ALL", sub: "ALL", search: "", everything: false };
  private entries: CatalogEntry[] = [];
  private state: CatalogState | null = null;
  /** The recently used row: the pieces last picked, newest first. */
  private recent: string[] = [];
  /** Whose recently used row is loaded. */
  private owner: string | null = null;
  /** A room in the cabin chosen in Rooms, to turn or take out. */
  private chosenRoom: string | null = null;
  /** The tabs and tiles drawn, by what they stand for, kept from draw to draw (`tile`). */
  private readonly tabs = new Map<CatalogTab, HTMLElement>();
  private readonly subTabs = new Map<CatalogSub | "ALL", HTMLElement>();
  private readonly tiles = new Map<string, CatalogTile>();
  private readonly roomTiles = new Map<string, RoomTile>();
  private drawn = "";
  /** Searching across every category: the search tab chosen, the box open. */
  private searching = false;

  constructor(private readonly handlers: CatalogHandlers) {
    for (const tab of TABS) {
      const name = isCategory(tab) ? CATEGORY_NAMES[tab] : TAB_NAMES[tab];
      const button = h("button.catalog-tab", {
        type: "button", role: "tab", "data-catalog-tab": tab, "aria-label": name, onclick: () => this.choose(tab),
      });
      inspectable(button, () => this.handlers.hover(button, { art: null, title: name, tone: "common", lines: [] }), () => this.handlers.hover(null, null));
      this.tabs.set(tab, button);
      this.tabRow.append(button);
    }
    this.tabRow.append(this.findTab);
    inspectable(this.count, () => this.handlers.hover(this.count, { art: null, title: CATALOG_TIP.CAPACITY, tone: "common", lines: [] }),
      () => this.handlers.hover(null, null));
    const top = h("div.catalog-top", null, this.tabRow);
    const head = h("div.catalog-head", null, this.subs, this.finder, this.title, this.switches);
    this.root.append(top, head, this.grid, this.recentRow);
    this.search.addEventListener("input", () => { this.searching = true; this.view = { ...this.view, search: this.search.value }; this.draw(); this.grid.scrollTop = 0; });
    inspectable(this.findTab, () => this.handlers.hover(this.findTab, { art: null, title: CATALOG_TEXT.SEARCH, tone: "common", lines: [] }), () => this.handlers.hover(null, null));
    // The row's keys follow Settings › Keybinds; a key unbound leaves its slot unmarked.
    onBindingsChange(() => { this.drawn = ""; this.draw(); });
    // Esc leaves the box (the game's keys come back); build mode's own Esc is the next one.
    this.search.addEventListener("keydown", event => { if (event.key === "Escape") { event.stopPropagation(); this.search.blur(); } });
    this.root.addEventListener("click", event => { if (event.target instanceof Element && !event.target.closest("button, input, label, .tile")) this.handlers.putAway(); });
  }

  /** Shown in build mode only; each opening on the tab this captain used last (All the first time). */
  show(on: boolean) {
    if (this.root.hidden === !on) return;
    this.root.hidden = !on;
    if (!on) { this.handlers.hover(null, null); this.search.blur(); this.chosenRoom = null; return; }
    const tab = readCharacterUi(this.handlers.self(), "build-tab", isTab, "ALL");
    if (tab !== this.view.tab) this.view = { ...this.view, tab, sub: "ALL" };
    this.draw();
  }

  /** The tab open (search aside), for the tutorial and tests. */
  get tab(): CatalogTab { return this.view.tab; }

  /** The owned pieces in view and in the recently used row: their models are fetched before any is picked. */
  get openItems(): string[] {
    const shown = catalogShown(this.entries, this.view).filter(entry => entry.owned);
    return [...new Set([...this.recentIds(), ...shown.map(entry => entry.id)])];
  }

  /** The action bar's key for slot `index` (0–9): the recently used row's piece there picked, as a click on it. */
  pickSlot(index: number) {
    const id = this.recentIds()[index];
    if (id) this.pickPiece(id);
  }

  /** What the captain owns and the cabin holds; a piece newly taken up (a placed one clicked) brings its category forward. */
  update(state: CatalogState) {
    const taken = state.held && state.held !== this.state?.held;
    this.state = state;
    this.entries = catalogEntries(state.owns, state.interior);
    this.loadOwner();
    if (taken && !this.view.search && this.view.tab !== "ALL") {
      const entry = this.entries.find(each => each.id === state.held);
      if (entry && (entry.category !== this.view.tab || (this.view.sub !== "ALL" && this.view.sub !== entry.sub)))
        this.view = { ...this.view, tab: entry.category, sub: "ALL" };
    }
    if (this.chosenRoom && !state.rooms.some(room => room.design === this.chosenRoom && room.placed)) this.chosenRoom = null;
    this.draw();
  }

  /** The captain's recently used row. */
  private loadOwner() {
    const owner = this.handlers.self();
    if (owner === this.owner) return;
    this.owner = owner;
    this.recent = [];
    if (!owner) return;
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(recentKey(owner)) ?? "null");
      if (Array.isArray(stored)) this.recent = stored.filter((id): id is string => typeof id === "string").slice(0, RECENT_SLOTS);
    } catch { /* Missing storage starts the row empty. */ }
  }

  private entry(id: string): CatalogEntry | undefined {
    return this.entries.find(entry => entry.id === id);
  }

  /** The row under keys 1–0: the owned pieces picked most recently. */
  private recentIds(): string[] {
    return this.recent.filter(id => this.entry(id)?.owned);
  }

  /**
   * A piece picked: on the pointer. The row holds still under the keys: a piece already in it keeps its slot; another
   * comes in at key 1, the row's last piece out.
   */
  private pickPiece(id: string) {
    this.handlers.pick(id);
    if (!this.entry(id)) return;
    const row = this.recentIds();
    if (!row.includes(id)) row.unshift(id);
    this.recent = row.slice(0, RECENT_SLOTS);
    this.draw();
    const owner = this.handlers.self();
    if (owner) try { localStorage.setItem(recentKey(owner), JSON.stringify(this.recent)); } catch { /* The row still holds it this session. */ }
  }

  /** A tab chosen (its button, or an open doorway clicked in the cabin): open on it, and remembered as the one this captain used last. */
  choose(tab: CatalogTab) {
    writeCharacterUi(this.handlers.self(), "build-tab", tab);
    if (this.view.tab === tab && this.view.sub === "ALL" && !this.searching) return;
    this.searching = false;
    this.search.value = "";
    this.search.blur();
    this.view = { ...this.view, tab, sub: "ALL", search: "" };
    this.draw();
    this.grid.scrollTop = 0;
  }
  /** The search tab: the box in the subcategories' place, typed into at once. */
  private openSearch() {
    this.searching = true;
    this.draw();
    this.search.focus();
  }
  private chooseSub(sub: CatalogSub | "ALL") {
    if (this.view.sub === sub) return;
    this.view = { ...this.view, sub };
    this.draw();
    this.grid.scrollTop = 0;
  }
  private setEverything(everything: boolean) {
    if (this.view.everything === everything) return;
    this.view = { ...this.view, everything };
    this.draw();
  }
  /**
   * A room tile pressed: a library room joined at once (or said why not) and, joined, chosen, so it can be turned or
   * taken out again straight away; one in the cabin chosen to act on (again: let go).
   */
  private pressRoom(room: CatalogRoom) {
    if (!room.owned) return;
    if (room.placed) this.chosenRoom = this.chosenRoom === room.design ? null : room.design;
    else {
      this.handlers.pickRoom(room.design);
      this.chosenRoom = this.state?.rooms.some(each => each.design === room.design && each.placed) ? room.design : null;
    }
    this.draw();
  }

  /** A piece by its name; one not yet owned says where it comes from. */
  private tip(entry: CatalogEntry): Tip {
    const source = entry.owned ? null : unlockSource("DECOR", entry.id);
    return { art: null, title: entry.name, tone: "common", lines: source ? [{ text: source.text, tone: "muted" }] : [] };
  }
  /** A room as its unlock reads, then where it stands, why it can't be picked, or where it comes from. */
  private roomTip(room: CatalogRoom): Tip {
    const tip = unlockTip("ROOM", room.design), source = room.owned ? null : unlockSource("ROOM", room.design);
    const note = room.placed ? CATALOG_TIP.IN_CABIN : room.refusal ?? source?.text;
    return note ? { ...tip, lines: [...tip.lines, { text: note, tone: "muted" }] } : tip;
  }

  /**
   * A piece's tile (`at`: the grid's or the recently used row's): the copies placed. The element is kept from draw to
   * draw and only what changed is written, so a press held while the catalog changes (the cabin or the collection
   * updating) still lands as a click.
   */
  private tile(at: string, entry: CatalogEntry, slot: number | null): HTMLElement {
    let tile = this.tiles.get(at);
    if (!tile) {
      const stack = h("span.stack"), made = createBarSlot({ onclick: () => { if (shown.entry.owned) this.pickPiece(shown.entry.id); } }, stack);
      const shown: CatalogTile = { root: made.root, art: made.art, kbd: made.key, stack, entry, painted: "" };
      inspectable(made.root, () => this.handlers.hover(made.root, this.tip(shown.entry)), () => this.handlers.hover(null, null));
      this.tiles.set(at, tile = shown);
    }
    const { root, art, kbd, stack } = tile, state = this.state;
    tile.entry = entry;
    const held = entry.id === state?.held;
    setData(root, "decor", entry.id);
    setAttr(root, "aria-pressed", String(held));
    setAttr(root, "aria-label", entry.name);
    const hint = slot === null ? UNBOUND : keyHint(ABILITY_ACTIONS[slot]!);
    kbd.hidden = hint === UNBOUND;
    setText(kbd, kbd.hidden ? "" : hint);
    const painted = `${entry.id}:${artVersion()}`;
    if (tile.painted !== painted) {
      art.innerHTML = itemArtHtml(CONTENT.items[entry.id] as DecorItem);
      tile.painted = painted;
    }
    setText(stack, entry.owned && entry.placed ? String(entry.placed) : "");
    setData(root, "held", held ? "" : null);
    setData(root, "unowned", entry.owned ? null : "");
    return root;
  }

  /** A room's tile: wide, its banner and its name; one in the cabin marked, one the rules refuse greyed. */
  private roomTile(room: CatalogRoom): HTMLElement {
    let tile = this.roomTiles.get(room.design);
    if (!tile) {
      const made = createBarSlot({ onclick: () => this.pressRoom(shown.room) }, h("span.catalog-room-name", null, roomName(room.design)));
      const shown: RoomTile = { root: made.root, art: made.art, room, painted: "" };
      made.root.classList.add("catalog-room");
      inspectable(made.root, () => {
        this.handlers.hover(made.root, this.roomTip(shown.room));
        this.handlers.previewRoom(shown.room.owned && !shown.room.placed && !shown.room.refusal ? shown.room.design : null);
      }, () => { this.handlers.hover(null, null); this.handlers.previewRoom(null); });
      this.roomTiles.set(room.design, tile = shown);
    }
    const { root, art } = tile, held = this.chosenRoom === room.design;
    tile.room = room;
    setData(root, "catalogRoom", room.design);
    setAttr(root, "aria-label", roomName(room.design));
    setAttr(root, "aria-pressed", String(held));
    const painted = `${room.design}:${artVersion()}`;
    if (tile.painted !== painted) { art.innerHTML = roomArt(room.design); tile.painted = painted; }
    setData(root, "held", held ? "" : null);
    setData(root, "placed", room.placed ? "" : null);
    setData(root, "unowned", room.owned ? null : "");
    setData(root, "refused", room.refusal ? "" : null);
    return root;
  }

  /** A row of the Styles or Lighting tab: a choice, the current one checked, a refused one greyed with its tooltip. */
  private choice(attributes: Record<string, string>, label: string, checked: boolean, tip: Tip | null, onclick: () => void, swatch?: string): HTMLElement {
    const row = h("button.catalog-choice", { type: "button", role: "menuitemradio", "aria-checked": String(checked), ...attributes, "data-refused": tip ? "" : null, onclick },
      ...swatch ? [h("span.catalog-swatch", { style: `--swatch: ${swatch}` })] : [], h("span.catalog-choice-name", null, label));
    if (tip) inspectable(row, () => this.handlers.hover(row, tip), () => this.handlers.hover(null, null));
    return row;
  }

  /** The head row's actions on the room chosen in Rooms: Turn room and Remove room, one the rules refuse greyed. */
  private roomActions(room: CatalogRoom): HTMLElement[] {
    if (CONTENT.rooms[room.design]?.role === "HELM") return [];
    const action = (attribute: string, label: string, refusal: Said<"feedback"> | null, onclick: () => void) => {
      const button = h("button.catalog-action", { type: "button", [attribute]: room.design, "data-refused": refusal ? "" : null, onclick }, label);
      if (refusal) inspectable(button, () => this.handlers.hover(button, { art: null, title: refusal, tone: "common", lines: [] }), () => this.handlers.hover(null, null));
      return button;
    };
    return [
      action("data-turn-room", CATALOG_TEXT.TURN, room.turn, () => this.handlers.turnRoom(room.design)),
      action("data-remove-room", CATALOG_TEXT.REMOVE, room.remove, () => this.handlers.removeRoom(room.design)),
    ];
  }

  private draw() {
    const state = this.state;
    const key = JSON.stringify([this.entries, this.view, this.searching, state?.held, state?.rooms, state && cabinCount(state.interior, state.capacity), state?.styles, state?.moods.current,
      state && [...state.moods.owned], this.chosenRoom, this.recent, artVersion()]);
    if (key === this.drawn) return;
    this.drawn = key;
    const searching = this.searching, tab = this.view.tab, category = isCategory(tab) ? tab : null;
    for (const [each, button] of this.tabs) setAttr(button, "aria-selected", String(!searching && each === tab));
    setAttr(this.findTab, "aria-selected", String(searching));
    setData(this.root, "tab", searching ? "SEARCH" : tab);
    setData(this.grid, "choices", !searching && (tab === "STYLES" || tab === "MOODS") ? "" : null);
    // The open category's subcategories, as its pieces have them (All first); searching, the box in their place; any
    // other tab names itself, or in Rooms the room chosen with what may be done to it.
    const subs = searching || !category ? [] : [...new Set(this.entries.filter(entry => entry.category === category && (this.view.everything || entry.owned)).map(entry => entry.sub))];
    if (category && !searching && this.view.sub !== "ALL" && !subs.includes(this.view.sub)) this.view = { ...this.view, sub: "ALL" };
    arrange(this.subs, (subs.length > 1 ? ["ALL" as const, ...subs] : []).map(sub => {
      let button = this.subTabs.get(sub);
      if (!button) this.subTabs.set(sub, button = h("button.catalog-sub", { type: "button", role: "tab", "data-catalog-sub": sub, onclick: () => this.chooseSub(sub) }, SUB_NAMES[sub]));
      setAttr(button, "aria-selected", String(sub === this.view.sub));
      return button;
    }));
    setHidden(this.subs, searching || !category);
    this.finder.hidden = !searching;
    const chosen = tab === "ROOMS" ? state?.rooms.find(room => room.design === this.chosenRoom) : undefined;
    const titled = !searching && !category;
    setHidden(this.title, !titled);
    const count = tab === "ROOMS" && state ? cabinCount(state.interior, state.capacity) : null;
    if (count) {
      setText(this.count, `${count.placed} / ${count.capacity}`);
      setData(this.count, "full", count.full ? "" : null);
    }
    if (titled) this.title.replaceChildren(...chosen ? [h("span.catalog-title-name", null, roomName(chosen.design)), ...count ? [this.count] : [], ...this.roomActions(chosen)]
      : [h("span.catalog-title-name", null, tab === "STYLES" ? state?.styles.room ? roomName(state.styles.room) : CATALOG_TEXT.NO_ROOM : TAB_NAMES[tab as keyof typeof TAB_NAMES]), ...count ? [this.count] : []]);
    // The grid is as deep as the fullest category of the collection needs, two rows to three: a small collection, a short
    // panel, yet All's wishlist shows a second row under the first. All shows it in the same rows, scrolled, so the panel
    // never changes height with the switch.
    const counts = new Map<DecorCategory, number>();
    for (const entry of this.entries) if (entry.owned) counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1);
    const most = Math.max(1, ...counts.values());
    this.root.style.setProperty("--cols", String(CATALOG_COLUMNS));
    this.root.style.setProperty("--rows", String(Math.min(3, Math.max(2, Math.ceil(most / CATALOG_COLUMNS)))));
    setAttr(this.owned, "aria-pressed", String(!this.view.everything));
    setAttr(this.all, "aria-pressed", String(this.view.everything));
    this.handlers.hover(null, null);
    arrange(this.grid, searching || !CABIN_TABS.includes(tab as (typeof CABIN_TABS)[number]) ? catalogShown(this.entries, this.view).map(entry => this.tile(`grid:${entry.id}`, entry, null))
      : tab === "ROOMS" ? (state?.rooms ?? []).filter(room => this.view.everything || room.owned).map(room => this.roomTile(room))
      : tab === "STYLES" ? this.styleRows() : this.moodRows());
    // Only what has been picked stands in the recently used row; none yet, its room stays, empty, under the grid.
    arrange(this.recentRow, this.recentIds().map((id, index) => this.tile(`recent:${id}`, this.entry(id)!, index)));
    // The held piece's tile (a placed piece picked up in the cabin, say) is scrolled into the rows in view.
    const held = this.grid.querySelector<HTMLElement>(".tile[data-held]");
    if (held) {
      const top = held.offsetTop, bottom = top + held.offsetHeight, grid = this.grid;
      if (top < grid.scrollTop) grid.scrollTop = top;
      else if (bottom > grid.scrollTop + grid.clientHeight) grid.scrollTop = bottom - grid.clientHeight;
    }
  }

  /**
   * The styles of the room the captain stands in, Default first and Empty last. Owned: those it can be furnished in now
   * (and the one it stands in); All: one lacking pieces too, greyed, its tooltip listing them.
   */
  private styleRows(): HTMLElement[] {
    const styles = this.state?.styles, room = styles?.room;
    if (!styles || !room) return [];
    return styles.choices.filter(style => this.view.everything || !style.lacks.length || style.id === styles.current)
      .map(style => this.choice({ "data-style": style.id }, style.name, style.id === styles.current,
        style.lacks.length ? { art: null, title: CATALOG_TIP.MISSING, tone: "common", lines: style.lacks.map(text => ({ text, tone: "muted" as const })) } : null,
        () => this.handlers.furnish(room, style.id)));
  }
  /**
   * The moods by name, each with its swatch, the cabin's checked. Owned: those learned (and the cabin's own); All: one
   * not learned too, greyed, its tooltip saying where it comes from.
   */
  private moodRows(): HTMLElement[] {
    const moods = this.state?.moods;
    if (!moods) return [];
    return MOODS.filter(mood => this.view.everything || moods.owned.has(mood) || mood === moods.current).map(mood => {
      const source = moods.owned.has(mood) ? null : unlockSource("MOOD", mood);
      const tip: Tip | null = moods.owned.has(mood) ? null : { art: null, title: MOOD_NAMES[mood], tone: "common", lines: source ? [{ text: source.text, tone: "muted" }] : [] };
      return this.choice({ "data-mood": mood }, MOOD_NAMES[mood], mood === moods.current, tip, () => this.handlers.mood(mood), MOOD_SWATCHES[mood]);
    });
  }
}
