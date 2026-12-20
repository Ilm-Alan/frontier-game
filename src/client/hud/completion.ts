import type { CharacterView, CompletionCount, CompletionEntry, CompletionGroup, CompletionList, CompletionSummary } from "../../shared/protocol";
import { buildCompletionSummary } from "../../shared/completion";
import { itemOfUnlock } from "../../shared/unlocks";
import { copyTable, registerWords, say, template } from "../../shared/copy";
import { CONTENT, UNLOCK_KINDS } from "../../shared/content";
import { seconds } from "../../shared/format";
import { SOL } from "../../shared/space";
import { itemArtHtml, shipArtHtml, upgradeArtHtml } from "./art";
import { h, setHidden, setText } from "./dom";
import { windowFrame, type WindowFrame } from "./window-frame";
import { markElement, type MarkName } from "./marks";
import { getTooltip, inspectable, UPGRADE_KIND_NAMES } from "./tooltip";
import { readCharacterUi, writeCharacterUi } from "../character-ui-memory";

const CATEGORIES = registerWords("progress categories", "control", [["ships", "Ships", "ship"], ["interiors", "Interiors", "interiors"], ["pets", "Pets", "pets"], ["upgrades", "Upgrades", "menu"], ["races", "Races", "race"], ["quests", "Quests", "log"], ["places", "Exploration", "map"], ["music", "Music", "beacon"]] as const, rows => rows.map(row => row[1]));
const COMPLETION_TEXT = copyTable("progress book text", "control", {
  RECENT: "Recently earned", COLLECTION: "Your collection", NOTHING_EARNED: "Nothing earned yet",
  MISSING_ONLY: "Missing only",
  SHOWN: template((count: number) => `${count} shown`, [3]),
  LEVEL: template((level: number) => `Level ${level}`, [4]),
  TIER: template((kind: string, tier: number) => `${kind}, Tier ${tier}`, ["Hull", 2]),
  BEST: template((place: string, time: string) => `${place}, best ${time}`, ["Sol System", "41.2s"]),
});
type Category = (typeof CATEGORIES)[number][0];
type Page = Category | "summary";
const categoryName = (category: Category) => CATEGORIES.find(([id]) => id === category)![1];
const categoryMark = (category: Category): MarkName => CATEGORIES.find(([id]) => id === category)![2];
const countText = (count: CompletionCount) => `${count.done} / ${count.total}`;

/**
 * The book as far as the character the client holds can tell: its level, quests, unlocks and music are all of them, its
 * discoveries those of the scope it stands in. What it cannot know (other scopes' discoveries, race records, dates) is
 * kept from the last summary the server sent, if there was one: only its earned rows, so a hidden row stays hidden. The
 * server's summary replaces it.
 */
function guessCompletion(character: CharacterView, scope: string, previous: CompletionSummary | undefined): CompletionSummary {
  const discoveries = new Set<string>(), records = new Map<string, number>(), earnedAt = new Map<string, number | null>();
  if (previous) {
    for (const place of previous.places.groups) for (const entry of place.entries) if (entry.earned) discoveries.add(entry.id);
    for (const race of previous.races.entries) if (race.earned) records.set(race.id, race.bestMs!);
    for (const { category, entry } of previous.recent) earnedAt.set(`${category}:${entry.id}`, entry.earnedAt);
  }
  for (const id of character.discoveries) discoveries.add(`${scope}:${id}`);
  return buildCompletionSummary({
    level: character.level, completedQuests: new Set(character.completedQuestIds),
    activeQuests: new Set(character.quests.map(quest => quest.questId)), discoveries, records, earnedAt, music: new Set(character.music.unlocked),
    unlocks: Object.fromEntries(UNLOCK_KINDS.map(kind => [kind, new Set(character.unlocks[kind])])) as Record<(typeof UNLOCK_KINDS)[number], Set<string>>,
  });
}

/** A checklist of every goal: earned rows ticked, missing ones greyed with where they come from, as the server words them. */
export class CompletionPanel {
  readonly frame: WindowFrame;
  readonly root: HTMLElement;
  private readonly tabs = h("nav.completion-sidebar", { "data-scroll": "" });
  private readonly body = h("div.completion-body", { "data-scroll": "" });
  private readonly heading = h("h3.completion-heading");
  private readonly missingToggle = h("button.btn.completion-missing", { type: "button", "aria-pressed": "false",
    onclick: () => this.setMissingOnly(!this.missingOnly) }, COMPLETION_TEXT.MISSING_ONLY) as HTMLButtonElement;
  private missingOnly = false;
  private readonly buttons = new Map<Page, HTMLButtonElement>();
  private readonly counts = new Map<Page, HTMLElement>();
  private readonly scrolls = new Map<Page, number>();
  private summary: CompletionSummary | null = null;
  /** The last summary the server sent for each character this session, shown at the press while a fresh one is asked for. */
  private readonly known = new Map<string, CompletionSummary>();
  private page: Page = "summary";
  private characterId: string | null = null;

  constructor(close: () => void) {
    for (const [id, name, mark] of [["summary", "Summary", "progress"], ...CATEGORIES] as const) {
      const count = h("span.completion-nav-count");
      const button = h("button.btn.completion-category", { type: "button", "data-category": id,
        onclick: () => this.show(id) }, markElement(mark), h("span.completion-label", null, name), count) as HTMLButtonElement;
      this.buttons.set(id, button);
      this.counts.set(id, count);
      this.tabs.append(button);
    }
    this.frame = windowFrame({
      name: "completion-panel", title: "Progress", place: "row", dock: "large", close,
      head: [markElement("progress"), h("h2", null, "Progress")],
      body: [h("div.completion-book", null, this.tabs, h("section.completion-reading", null,
        h("header.completion-page-head", null, this.heading, this.missingToggle), this.body))],
    });
    this.root = this.frame.root;
    this.draw();
  }

  get open() { return !this.root.hidden; }
  setOpen(open: boolean) {
    if (open && !this.open) this.root.setAttribute("aria-busy", "true");
    setHidden(this.root, !open);
  }
  /** The book just opened, its summary asked for: filled now from the character held (and the last summary), busy until the server's arrives. */
  preview(character: CharacterView, scope: string) {
    this.summary = guessCompletion(character, scope, this.characterId === null ? undefined : this.known.get(this.characterId));
    this.draw();
  }
  setCharacter(characterId: string | null) {
    if (characterId === this.characterId) return;
    this.characterId = characterId;
    this.page = readCharacterUi(characterId, "progress-tab", (value): value is Page =>
      value === "summary" || CATEGORIES.some(([id]) => id === value), "summary");
    this.missingOnly = readCharacterUi(characterId, "progress-missing", (value): value is number => value === 0 || value === 1, 0) === 1;
    this.summary = null;
    this.scrolls.clear();
    this.body.scrollTop = 0;
    this.draw(false);
  }
  update(summary: CompletionSummary | null) {
    this.summary = summary;
    if (summary && this.characterId) this.known.set(this.characterId, summary);
    this.root.setAttribute("aria-busy", "false");
    if (!summary) {
      if (!this.characterId) this.page = "summary";
      this.scrolls.clear();
      this.body.scrollTop = 0;
    }
    this.draw();
  }
  private show(page: Page) {
    if (page === this.page) return;
    this.scrolls.set(this.page, this.body.scrollTop);
    this.page = page;
    writeCharacterUi(this.characterId, "progress-tab", page);
    this.draw(false);
    this.body.scrollTop = this.scrolls.get(page) ?? 0;
  }
  private setMissingOnly(missingOnly: boolean) {
    this.missingOnly = missingOnly;
    writeCharacterUi(this.characterId, "progress-missing", missingOnly ? 1 : 0);
    this.scrolls.clear();
    this.draw(false);
    this.body.scrollTop = 0;
  }
  private draw(preserveScroll = true) {
    const scroll = this.body.scrollTop, { page, summary } = this;
    for (const [id, button] of this.buttons) {
      const selected = id === page;
      button.setAttribute("aria-selected", String(selected));
    }
    const total = { done: 0, total: 0 };
    if (summary) for (const [category] of CATEGORIES) {
      total.done += summary[category].done;
      total.total += summary[category].total;
    }
    for (const [id, count] of this.counts) setText(count, summary ? countText(id === "summary" ? total : summary[id]) : "");
    setText(this.heading, page === "summary" ? "Summary" : categoryName(page));
    setHidden(this.missingToggle, page === "summary");
    this.missingToggle.setAttribute("aria-pressed", String(this.missingOnly));
    this.root.dataset.category = page;
    if (!summary) this.body.replaceChildren();
    else if (page === "summary") {
      const recent = summary.recent.filter(({ entry }) => entry.earnedAt !== null);
      const highlights = (recent.length ? recent : CATEGORIES.flatMap(([category]) => {
        const collection = summary[category];
        const entries = "groups" in collection ? collection.groups.flatMap(group => group.entries) : collection.entries;
        return entries.filter(entry => entry.earned).map(entry => ({ category, entry }));
      })).slice(0, 8);
      this.body.replaceChildren(
        h("section.completion-highlights", { "data-recent": String(recent.length > 0) },
          h("header.completion-group-head", null, h("h4", null, recent.length ? COMPLETION_TEXT.RECENT : COMPLETION_TEXT.COLLECTION),
            highlights.length ? h("span.completion-count", null, say(COMPLETION_TEXT, "SHOWN", highlights.length)) : null),
          highlights.length ? h("ul.completion-entries", null, ...highlights.map(({ category, entry }) =>
            accomplishment(category, entry, origin(summary, category, entry), recent.length > 0))) : h("p.empty", null, COMPLETION_TEXT.NOTHING_EARNED)));
    } else {
      const collection = summary[page];
      const sections = ("groups" in collection ? collection.groups : [null]).map(section => {
        const entries = (section ?? collection as CompletionList).entries;
        return { section, entries: this.missingOnly ? missingFirst(entries) : entries };
      }).filter(({ entries }) => entries.length);
      if (this.missingOnly) sections.sort((a, b) => missingOrder(a.entries[0]!, b.entries[0]!));
      this.body.replaceChildren(...sections.map(({ section, entries }) => section ? group(page, section, entries)
        : h("ul.completion-entries", null, ...entries.map(entry => accomplishment(page, entry)))));
    }
    if (preserveScroll) this.body.scrollTop = scroll;
  }
}

function origin(summary: CompletionSummary, category: Category, entry: CompletionEntry): string | undefined {
  const collection = summary[category];
  return "groups" in collection ? collection.groups.find(group => group.entries.some(item => item.id === entry.id))?.name : undefined;
}
/** Doable first: the lowest level. */
const missingOrder = (a: CompletionEntry, b: CompletionEntry) => (a.level ?? 0) - (b.level ?? 0);
const missingFirst = (entries: readonly CompletionEntry[]) => entries.filter(entry => !entry.earned).sort(missingOrder);
function group(category: Category, zone: CompletionGroup, entries: readonly CompletionEntry[]) {
  return h("section.completion-group", null,
    h("header.completion-group-head", null, h("h4", null, zone.name), h("span.completion-count", null, countText(zone))),
    h("ul.completion-entries", null, ...entries.map(entry => accomplishment(category, entry, undefined, false, zone.id))));
}
/** When it was earned, as a short day, month and year ("25 Oct 2026") in every locale. */
const EARNED_DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
/** `group`: the heading it stands under, whose name a row never repeats (a ship's model, the room that teaches it). */
function accomplishment(category: Category, entry: CompletionEntry, zone?: string, dated = false, group?: string) {
  // What is not yet known or owned wears the ring: an undiscovered place, a ship you have yet to own.
  const ring = entry.name === null || category === "ships" && !entry.earned;
  const icon = h("span.completion-icon", null, markElement(ring ? "unknown" : categoryMark(category)));
  let detail = zone;
  if (category === "ships") {
    const hull = CONTENT.ships[entry.id];
    if (hull) { if (entry.earned) icon.innerHTML = shipArtHtml(hull); if (!group) detail = hull.modelName; }
  } else if (category === "interiors" || category === "pets") {
    const item = CONTENT.items[entry.id] ?? itemOfUnlock("ROOM", entry.id) ?? itemOfUnlock("MOOD", entry.id);
    if (item) icon.innerHTML = itemArtHtml(item);
    if (item?.kind === "DECOR" && item.pet) detail = item.pet.species === "DOG" ? "Dog" : "Cat";
  } else if (category === "upgrades") {
    const upgrade = CONTENT.upgrades[entry.id];
    if (upgrade) {
      icon.innerHTML = upgradeArtHtml(upgrade);
      detail = say(COMPLETION_TEXT, "TIER", UPGRADE_KIND_NAMES[upgrade.kind], upgrade.tier);
    }
  } else if (category === "races" && entry.earned) {
    detail = entry.bestMs === undefined ? SOL.name : say(COMPLETION_TEXT, "BEST", SOL.name, seconds(entry.bestMs / 1000, "fixed"));
  } else if (category === "music" && entry.earned) {
    icon.innerHTML = itemArtHtml(CONTENT.items.CLOCKWORK_MUSIC_BOX!);
    detail = entry.source;
  }
  // A missing row says where it comes from in a short hint; the rest is its tooltip.
  const title = entry.name ?? entry.source ?? "";
  const levelLine = entry.level === undefined ? undefined : say(COMPLETION_TEXT, "LEVEL", entry.level);
  const line = entry.earned ? detail : entry.name === null || category === "quests" ? levelLine : group?.startsWith("furniture:") ? undefined : entry.source;
  const row = h("li.completion-entry", { "data-entry": entry.id, "data-earned": entry.earned ? "" : null, "data-missing": entry.earned ? null : "" }, icon,
    h("div.completion-entry-copy", null, h("strong", null, title), line ? h("span.completion-detail", null, line) : null,
      dated && entry.earnedAt !== null ? h("time.completion-date", { datetime: new Date(entry.earnedAt).toISOString() }, EARNED_DATE.format(entry.earnedAt)) : null),
    h("span.completion-tick", null, entry.earned ? markElement("check") : null));
  if (!entry.earned) {
    // A pet or a piece of decor has no level of its own: its row's source says where it is, and a level there read as the pet's.
    const levelled = category !== "interiors" && category !== "pets";
    const lines = [entry.name === null ? undefined : detail, entry.name === null || !levelled ? undefined : levelLine]
      .filter((text): text is string => !!text);
    if (lines.length) {
      row.tabIndex = -1;
      inspectable(row, () => getTooltip().show(row, { art: null, title, tone: "common", lines: lines.map(text => ({ text, tone: "muted" as const })) }),
        () => getTooltip().hide(row));
    }
  }
  return row;
}
