import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { launchFit } from "./fit";
import { PAGE_WAIT_MS, pageTimeouts } from "../harness/dom";
import { CONTENT } from "../../src/shared/content";
import { buildCompletionSummary } from "../../src/shared/completion";
import { SOL_RACES } from "../../src/shared/race";

pageTimeouts();

let page: Page, stop: () => void;
beforeAll(async () => {
  const launched = await launchFit();
  page = launched.page;
  stop = () => launched.server.stop(true);
});
afterAll(async () => { await page?.close(); stop?.(); });

const prepare = async (fixture = "fit-character", scene = "ZONE") => {
  await page.setViewport({ width: 1920, height: 1080, dpr: 1 });
  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render(${JSON.stringify(fixture)}, ${JSON.stringify(scene)}); window.frontierGallery.settle();`);
};
const visible = () => page.evaluate<string[]>(`[...document.querySelectorAll('.panel[data-hud-region], #settings-panel, #feedback-panel, #map-panel, .space-map')].filter(el => el.checkVisibility({ checkVisibilityCSS: true })).map(el => el.id || (el.classList.contains('rc-card') ? 'rc-card' : [...el.classList].find(name => name.endsWith('-panel')))).sort()`);

test("a third shared window closes the oldest, while inventory stays independent", async () => {
  await prepare();
  expect(await visible()).toEqual(["bags-panel", "character-panel"]);
  await page.evaluate(`window.frontierGallery.action('questLog'); window.frontierGallery.settle();`);
  expect(await visible()).toEqual(["bags-panel", "character-panel", "questlog-panel"]);
  await page.evaluate(`document.querySelector('.character-panel').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); window.frontierGallery.action('progress'); window.frontierGallery.settle();`);
  expect(await visible()).toEqual(["bags-panel", "completion-panel", "questlog-panel"]);
  await page.evaluate(`document.querySelector('.bags-panel .close').click(); window.frontierGallery.settle();`);
  expect(await visible()).toEqual(["completion-panel", "questlog-panel"]);
  await page.evaluate(`window.frontierGallery.action('bag'); window.frontierGallery.settle();`);
  expect(await visible()).toEqual(["bags-panel", "completion-panel", "questlog-panel"]);
});

test("the centre holds one window, the row is left alone, and Add friend closes nothing", async () => {
  await prepare();
  // A click, then the rule (it answers each window opening by itself) and the layout.
  const press = async (selector: string) => {
    await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await page.evaluate(`window.frontierGallery.settle()`);
    return visible();
  };
  const row = ["bags-panel", "character-panel"];
  expect(await press('[data-button="menu"]')).toEqual([...row, "menu-panel"]);
  // Settings and Feedback take the System window's place; System takes it back.
  expect(await press(".menu-settings")).toEqual([...row, "settings-panel"]);
  expect(await press('[data-button="menu"]')).toEqual([...row, "menu-panel"]);
  expect(await press(".menu-feedback")).toEqual([...row, "feedback-panel"]);
  expect(await press('[data-button="map"]')).toEqual([...row, "map-panel"]);
  // Friends is a window of the row; its Add friend popup stands over it and shuts nothing.
  expect(await press('[data-button="social"]')).toEqual([...row, "map-panel", "social-panel"]);
  expect(await press(".social-add")).toEqual([...row, "map-panel", "social-panel"]);
  expect(await page.evaluate<boolean>(`document.querySelector('#friend-add-panel').open`)).toBe(true);
});

test("Esc backs out of every window wherever it was built, and leaves Feedback to its own buttons", async () => {
  await prepare();
  await page.evaluate(`for (const close of document.querySelectorAll('.bags-panel .close, .character-panel .close')) close.click(); window.frontierGallery.settle();`);
  expect(await visible()).toEqual([]);
  const open = async (selector: string) => {
    await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await page.evaluate(`window.frontierGallery.settle()`);
    return visible();
  };
  const esc = async () => {
    await page.evaluate(`window.frontierGallery.back(); window.frontierGallery.settle();`);
    return visible();
  };
  // The System window, Settings and the map are built outside the HUD; Friends and its popup in the shell.
  expect(await open('[data-button="menu"]')).toEqual(["menu-panel"]);
  expect(await open(".menu-settings")).toEqual(["settings-panel"]);
  expect(await esc()).toEqual([]);
  expect(await open('[data-button="map"]')).toEqual(["map-panel"]);
  expect(await esc()).toEqual([]);
  expect(await open('[data-button="menu"]')).toEqual(["menu-panel"]);
  expect(await esc()).toEqual([]);
  expect(await open('[data-button="social"]')).toEqual(["social-panel"]);
  await open(".social-add");
  const popup = () => page.evaluate<boolean>(`document.querySelector('#friend-add-panel').open`);
  expect(await popup()).toBe(true);
  // Friends stood first, so the first open layer is Friends; its closing takes the popup with it.
  expect(await esc()).toEqual([]);
  expect(await popup()).toBe(false);
  await open('[data-button="menu"]');
  expect(await open(".menu-feedback")).toEqual(["feedback-panel"]);
  expect(await esc()).toEqual(["feedback-panel"]);
  expect(await open(".feedback-cancel")).toEqual([]);
});

test("evicting dialogue ends its conversation and ignores a late panel from that conversation", async () => {
  await prepare("fit-dialog-log");
  const result = await page.evaluate(`(() => {
    const gallery = frontierGallery, talk = gallery.talk;
    gallery.commands.length = 0;
    gallery.action('character');
    const ended = gallery.commands.filter(command => command.op === 'talk_end').length;
    gallery.message('dialog_open', { talk, npcId: 'ADAM_SOL', quests: [] });
    gallery.settle();
    return { ended, dialogueClosed: document.querySelector('.dialog-panel').hidden,
      character: !document.querySelector('.character-panel').hidden, quests: !document.querySelector('.questlog-panel').hidden };
  })()`);
  expect(result).toEqual({ ended: 1, dialogueClosed: true, character: true, quests: true });
});

test("evicting Trade cancels it once and releases its window slot", async () => {
  await prepare("fit-trade");
  const result = await page.evaluate(`(() => {
    const gallery = frontierGallery;
    gallery.commands.length = 0;
    gallery.action('character'); gallery.action('questLog'); gallery.settle();
    return { cancelled: gallery.commands.filter(command => command.op === 'trade_cancel').length,
      tradeClosed: document.querySelector('.trade-panel').hidden,
      character: !document.querySelector('.character-panel').hidden, quests: !document.querySelector('.questlog-panel').hidden };
  })()`);
  expect(result).toEqual({ cancelled: 1, tradeClosed: true, character: true, quests: true });
});

test("Progress fills at the press from the character held and stays busy until the server's summary", async () => {
  await prepare("fit-character");
  const result = await page.evaluate<Record<string, boolean>>(`(() => {
    const gallery = frontierGallery, panel = document.querySelector('.completion-panel'), checks = {};
    const count = () => panel.querySelector('.completion-category[data-category="summary"] .completion-nav-count').textContent;
    gallery.commands.length = 0;
    gallery.action('progress');
    checks.opensAtThePress = !panel.hidden && gallery.commands.some(command => command.op === 'completion_open');
    checks.filledAtThePress = panel.querySelector('.completion-body').children.length > 0 && /^\\d+ \\/ \\d+$/.test(count());
    checks.busyUntilTheAnswer = panel.getAttribute('aria-busy') === 'true';
    gallery.action('progress');
    gallery.action('progress');
    checks.reopenedFilled = panel.querySelector('.completion-body').children.length > 0 && panel.getAttribute('aria-busy') === 'true';
    return checks;
  })()`);
  for (const [behavior, passed] of Object.entries(result)) expect(passed, behavior).toBe(true);
});

test("Progress is asked for at entry, so it opens on the server's book rather than filling in after", async () => {
  await prepare("fit-character");
  // What only the server knows: a race record (the character held carries none).
  const race = [...SOL_RACES.values()][0]!;
  const book = buildCompletionSummary({ level: 1, completedQuests: new Set(), activeQuests: new Set(), discoveries: new Set(), music: new Set(), earnedAt: new Map(),
    records: new Map([[race.id, 41_200]]), unlocks: { HULL: new Set(), ROOM: new Set(), UPGRADE: new Set(), DECOR: new Set(), MOOD: new Set() } });
  const result = await page.evaluate<{ askedAtEntry: boolean; races: string }>(`(() => {
    const gallery = frontierGallery, panel = document.querySelector('.completion-panel');
    const askedAtEntry = gallery.commands.some(command => command.op === 'completion_open');
    gallery.message('completion', ${JSON.stringify(book)});
    gallery.action('progress');
    return { askedAtEntry, races: panel.querySelector('.completion-category[data-category="races"] .completion-nav-count').textContent };
  })()`);
  expect(result).toEqual({ askedAtEntry: true, races: `1 / ${SOL_RACES.size}` });
});

test("closed inventory reopens with the latest slots, packs and readouts", async () => {
  await prepare();
  const state = await page.evaluate<{
    closed: boolean; opened: boolean; count: string; emptyPack: boolean; credits: string; risk: string;
    commands: { op: string; d: Record<string, unknown> }[];
  }>(`(() => {
    const gallery = window.frontierGallery, bags = document.querySelector('.bags-panel');
    bags.querySelector('.close').click();
    gallery.message('character_update', { credits: 31,
      slots: [{ instanceId: 'intermediate', itemId: 'SHIELD_JOLT', count: 7 }],
      bags: [null, null, null, null] });
    gallery.message('character_update', { credits: 42,
      slots: [{ instanceId: 'latest', itemId: 'ENERGY_JOLT', count: 9 }] });
    const closed = !bags.checkVisibility();
    gallery.action('bag');
    gallery.settle();
    const slot = bags.querySelector('.bag-grid [data-index="0"]');
    gallery.commands.length = 0;
    slot.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    return { closed, opened: bags.checkVisibility(),
      count: slot.querySelector('.count').textContent, emptyPack: bags.querySelector('.socket').hasAttribute('data-empty'),
      credits: bags.querySelector('.purse .value-figure').textContent,
      risk: bags.querySelector('.bag-value').textContent, commands: [...gallery.commands] };
  })()`);
  expect(state).toEqual({ closed: true, opened: true, count: "9",
    emptyPack: true, credits: "42", risk: "0",
    commands: [{ op: "item_use", d: { instanceId: "latest" } }] });
});

for (const via of ["key", "prompt"] as const) {
  test(`talking through the ${via} replaces a different target with the prompted NPC`, async () => {
    await prepare("target-mara");
    const contact = await page.evaluate<string>(`document.querySelector('.interact-prompt > span:last-child').textContent.replace(/^Talk to /, '')`);
    expect(await page.evaluate<string>(`document.querySelector('.target-frame:not(.space-target-frame) .name').textContent`)).not.toBe(contact);
    const before = await page.evaluate<number>(`window.frontierGallery.commands.filter(command => command.op === 'interact').length`);
    await page.evaluate(via === "key"
      ? `window.frontierGallery.action('interact'); window.frontierGallery.settle();`
      : `document.querySelector('.interact-prompt').click(); window.frontierGallery.settle();`);
    expect(await page.evaluate<number>(`window.frontierGallery.commands.filter(command => command.op === 'interact').length`)).toBe(before + 1);
    expect(await page.evaluate<string>(`document.querySelector('.target-frame:not(.space-target-frame) .name').textContent`)).toBe(contact);
  });
}

test("the race briefing stands in the right rail and never closes a window", async () => {
  await prepare("helm-race-briefing", "HELM");
  const before = await visible();
  expect(before).toContain("rc-card");
  expect(await page.evaluate<boolean>(`!!document.querySelector('[data-hud-slot="right-body"] .rc-card')`)).toBe(true);
  await page.evaluate(`window.frontierGallery.action('character'); window.frontierGallery.action('progress'); window.frontierGallery.settle();`);
  expect(await visible()).toEqual([...before, "character-panel", "completion-panel"].sort());
});

test("an open transporter closes when its only ship departs, saying there is nowhere to go, despite different server and browser clocks", async () => {
  const original = await page.evaluate<string>("location.href");
  try {
    await page.goto(new URL("/?panel=fit-transporter&live", original).href);
    await page.waitFor("window.frontierReady === true", PAGE_WAIT_MS);
    const initiallyShown = await page.evaluate<boolean>(`(() => {
      const gallery = window.frontierGallery, commands = gallery.commands, push = commands.push;
      gallery.message('navigation', { blocked: null, destinations: [
        { kind: 'SHIP', id: 'departing-ship', name: "Bo's Ship", hull: 'KINGFISHER' },
      ] });
      commands.push = function (...sent) {
        const length = push.apply(this, sent);
        if (sent.some(command => command.op === 'navigation'))
          queueMicrotask(() => gallery.message('navigation', { blocked: 'NOT_DOCKED', destinations: [] }));
        return length;
      };
      return document.querySelector('.transporter-panel .destination-tile').checkVisibility();
    })()`);
    expect(initiallyShown).toBe(true);
    await page.waitFor("document.querySelector('.transporter-panel .destination-tile') === null || !document.querySelector('.transporter-panel').checkVisibility()", PAGE_WAIT_MS);
    expect(await page.evaluate<{ open: boolean; said: boolean }>(`({
      open: document.querySelector('.transporter-panel').checkVisibility(),
      said: document.querySelector('#notice').textContent.includes('No transporter destination nearby'),
    })`)).toEqual({ open: false, said: true });
  } finally {
    await page.goto(original);
    await page.waitFor("window.frontierReady === true", PAGE_WAIT_MS);
  }
});

test("carrying a consumable keeps the window row as it was, with every one of the bar's drop targets over it", async () => {

  await page.setViewport({ width: 1728, height: 1117, dpr: 1 });
  // The windows' 120 ms opening scale is finished, so each measurement sees them at rest.
  await page.evaluate(`window.frontierGallery.configure(false, false, false, 0); window.frontierGallery.render("fit-character", "ZONE"); window.frontierGallery.settle();
    for (const panel of document.querySelectorAll('.panel')) for (const animation of panel.getAnimations()) animation.finish();`);
  type Seen = { panel: number[]; barTop: number; carrying: boolean; targets: number; reachable: number };
  const seen = `(() => {
    const box = document.querySelector('.character-panel').getBoundingClientRect();
    const tiles = [...document.querySelectorAll('.hud-bar .tiles > *')].filter(tile => tile.checkVisibility());
    const reachable = tiles.filter(tile => { const b = tile.getBoundingClientRect(); return tile.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); });
    return { panel: [box.left, box.top, box.width, box.height].map(Math.round), barTop: Math.round(document.querySelector('.hud-bar').getBoundingClientRect().top),
      carrying: document.body.hasAttribute('data-carrying'), targets: tiles.length, reachable: reachable.length };
  })()`;
  const rest = await page.evaluate<Seen>(seen);
  const carried = await page.evaluate<Seen>(`(() => {
    const slot = document.querySelector('.bags-panel .bag-grid .slot[data-name^="Second Wind"]'), box = slot.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    slot.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, clientX: x, clientY: y, button: 0, buttons: 1, isPrimary: true }));
    try { window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, clientX: x - 60, clientY: y - 60, buttons: 1 })); } catch {}
    window.frontierGallery.settle();
    return ${seen};
  })()`);
  await page.evaluate(`window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 7 })); window.frontierGallery.settle();`);
  expect({ carrying: carried.carrying, grew: carried.barTop < rest.barTop, targets: carried.targets, reachable: carried.reachable, panel: carried.panel })
    .toEqual({ carrying: true, grew: true, targets: 20, reachable: 20, panel: rest.panel });
  expect(await page.evaluate<Seen>(seen)).toEqual(rest);
});

const meter = (value: number, max: number) => ({ value, max, regenPerSecond: 0, asOf: 1_000_000 });

test("the window row stands clear of the frames' bars and over their buff row", async () => {
  await page.setViewport({ width: 1728, height: 1117, dpr: 1 });
  // Whether any window covers a frame's name, shields, first two resources or the target's cast (and, over the bar with
  // the centred unit frames, the first buff row), and whether the self frame's first buff is drawn under a window.
  const seen = (centred: boolean) => page.evaluate<{ clear: boolean; buffsBehind: boolean }>(`(() => {
    const gallery = window.frontierGallery;
    gallery.configure(false, ${centred}, false);
    gallery.render("fit-character", "ZONE");
    gallery.message("combat", ${JSON.stringify({ statuses: Array.from({ length: 3 }, (_, index) => ({ id: "TONIC", abilityId: "QUICKWIRE_TONIC", sourceId: "player-1", startAt: 999_000 + index, endsAt: 1_060_000 })), meters: { FOCUS: meter(50, 100), SURGE: meter(2, 5) } })});
    gallery.settle();
    for (const animation of document.getAnimations()) animation.finish();
    const box = element => element.getBoundingClientRect(), shown = element => element.checkVisibility({ checkVisibilityCSS: true });
    const windows = [...document.querySelectorAll('[data-hud-slot="windows"] .panel')].filter(shown).map(box);
    const rows = [...document.querySelectorAll('.unit-frame > :is(.unit-head, .meter, .target-cast), .self-shields, .player-resources > :nth-child(-n+2)${centred ? ", .statuses > :nth-child(-n+5)" : ""}')].filter(shown).map(box);
    const clear = rows.every(row => windows.every(window => row.bottom <= window.top || row.top >= window.bottom || row.right <= window.left || row.left >= window.right));
    const buff = [...document.querySelectorAll('.player-frame > .statuses > *')].find(shown);
    const centre = buff && box(buff);
    const buffsBehind = !!centre && !!document.elementFromPoint(centre.left + centre.width / 2, centre.top + centre.height / 2)?.closest('[data-hud-slot="windows"] .panel');
    return { clear, buffsBehind };
  })()`);
  expect(await seen(false)).toEqual({ clear: true, buffsBehind: true });
  expect((await seen(true)).clear).toBe(true);
});

test("your buffs keep one row: crowded chips shrink, then the longest-lasting buffs fold into +N before any debuff", async () => {
  await page.setViewport({ width: 1728, height: 1117, dpr: 1 });
  // [status, the ability or item behind it, seconds left].
  const debuffs = [["SLOWED", "CRYO_ROCKET", 4], ["ROOTED", "CRYO_BURST", 3], ["DISORIENTED", "BLINDING_BURST", 2], ["STASIS", "STASIS", 6]] as const;
  const ownBuffs = [["TONIC", "QUICKWIRE_TONIC", 16], ["FOOD", "FARADAY_BREAKFAST", 1200], ["FOOD", "TYCHO_PLUM", 1500], ["OVERCLOCK", "OVERCLOCK", 5],
    ["REDLINE", "REDLINE", 8], ["HOT_LAUNCH", "HOT_LAUNCH", 9], ["OVERDRIVE", "OVERDRIVE", 7], ["ISOLATION_FIELD", "ISOLATION_FIELD", 4.5]] as const;
  const status = ([id, abilityId, seconds]: readonly [string, string, number]) =>
    ({ id, abilityId, sourceId: "player-1", startAt: 999_000, endsAt: 1_000_000 + seconds * 1000 });
  /** Seconds left by the name a chip's hint gives its buff. */
  const buffSeconds = new Map<string, number>(ownBuffs.map(([, abilityId, seconds]) => [CONTENT.items[abilityId]?.name ?? CONTENT.abilities[abilityId]!.name, seconds]));
  type Row = { rows: number; inside: boolean; chips: { name: string; harmful: boolean; width: number }[]; folded: string[]; tip: { time: string; tone: string }[] };
  const row = (statuses: unknown[]) => page.evaluate<Row>(`(() => {
    const gallery = window.frontierGallery;
    gallery.message("combat", ${JSON.stringify({ statuses, meters: { FOCUS: meter(50, 100) } })});
    gallery.settle();
    const row = document.querySelector('.top-left .statuses'), box = row.getBoundingClientRect(), zoom = box.width / row.offsetWidth;
    const chips = [...row.children].map(chip => chip.getBoundingClientRect());
    // The "+N" chip's hover: each folded status's name, the time it had left and its tone.
    const more = row.querySelector('.status-more');
    more?.dispatchEvent(new PointerEvent('pointerenter'));
    const lines = more ? [...document.querySelectorAll('#shared-tooltip .tip-line')] : [];
    more?.dispatchEvent(new PointerEvent('pointerleave'));
    return { rows: new Set(chips.map(chip => Math.round(chip.top))).size, inside: chips.every(chip => chip.right <= box.right + 0.5),
      chips: [...row.querySelectorAll('.status:not(.status-more)')].map(chip => ({ name: chip.dataset.hint.split('\\n')[0], harmful: chip.hasAttribute('data-harmful'), width: Math.round(chip.getBoundingClientRect().width / zoom) })),
      folded: lines.map(line => line.firstChild.textContent),
      tip: lines.map(line => ({ time: line.querySelector('.right')?.textContent ?? '', tone: [...line.classList].find(name => name.startsWith('tone-')) ?? '' })) };
  })()`);
  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("full-party", "ZONE"); window.frontierGallery.settle();`);
  const few = await row(ownBuffs.slice(0, 3).map(status));
  expect({ rows: few.rows, widths: few.chips.map(chip => chip.width), folded: few.folded }).toEqual({ rows: 1, widths: [30, 30, 30], folded: [] });
  // The row learns how many chips it holds as the browser draws it (units.ts StatusRow), a frame after it first shows.
  await page.frames();
  const crowded = await row([...ownBuffs, ...debuffs].map(status));
  const shown = crowded.chips.filter(chip => !chip.harmful).map(chip => buffSeconds.get(chip.name)!);
  const folded = crowded.folded.map(name => buffSeconds.get(name));
  expect({ rows: crowded.rows, inside: crowded.inside, harmful: crowded.chips.map(chip => chip.harmful),
    shrunk: crowded.chips.every(chip => chip.width >= 22 && chip.width < 30), every: crowded.chips.length + crowded.folded.length })
    .toEqual({ rows: 1, inside: true, harmful: [...debuffs.map(() => true), ...shown.map(() => false)],
      shrunk: true, every: ownBuffs.length + debuffs.length });
  // Only buffs fold, and only those lasting at least as long as every buff still shown, each with its time left, food in ochre.
  expect({ folds: folded.length > 0, buffsOnly: folded.every(seconds => seconds !== undefined),
    longest: Math.min(...folded.map(seconds => seconds ?? 0)) >= Math.max(...shown) }).toEqual({ folds: true, buffsOnly: true, longest: true });
  expect(crowded.tip.slice(0, 3)).toEqual([{ time: "25m", tone: "tone-food" }, { time: "20m", tone: "tone-food" }, { time: "16s", tone: "" }]);
});

test("Progress guessed from the character held names no place, quest, race or track the captain hasn't reached", async () => {
  await prepare("fit-character");
  const result = await page.evaluate<{ text: string; held: { done: string[]; active: string[] } }>(`(() => {
    const gallery = frontierGallery, panel = document.querySelector('.completion-panel');
    gallery.action('progress');
    let text = '';
    for (const category of ['quests', 'places', 'races', 'music']) {
      panel.querySelector('.completion-category[data-category="' + category + '"]').click();
      text += [...panel.querySelectorAll('.completion-entry')].map(row => row.textContent + '|' + row.dataset.entry).join('\\n');
    }
    return { text, held: { done: gallery.character.completedQuestIds, active: gallery.character.quests.map(quest => quest.questId) } };
  })()`);
  const named = new Set([...result.held.done, ...result.held.active]);
  for (const quest of CONTENT.questList) if (!named.has(quest.id)) {
    expect(result.text).not.toContain(`|${quest.id}`);
    expect(result.text.split("\n").some(row => row.startsWith(quest.name))).toBe(false);
  }
  for (const race of SOL_RACES.values()) expect(result.text).not.toContain(race.name);
  expect(result.text).toContain("Level");
});

test("Missing only lists what is missing, doable first, and is remembered for the character", async () => {
  await prepare("completion");
  const result = await page.evaluate<{ groups: { locked: boolean; level: number; missing: boolean }[][]; pressed: string; stored: string | null }>(`(() => {
    const panel = document.querySelector('.completion-panel');
    panel.querySelector('.completion-category[data-category="quests"]').click();
    panel.querySelector('.completion-missing').click();
    const groups = [...panel.querySelectorAll('.completion-group')].map(group => [...group.querySelectorAll('.completion-entry')].map(row => ({
      locked: row.hasAttribute('data-locked'), missing: row.hasAttribute('data-missing'), level: Number(/Level (\\d+)/.exec(row.textContent)?.[1]) })));
    const stored = Object.keys(localStorage).filter(key => key.endsWith(':progress-missing')).map(key => localStorage.getItem(key))[0] ?? null;
    return { groups, pressed: panel.querySelector('.completion-missing').getAttribute('aria-pressed'), stored };
  })()`);
  expect(result.pressed).toBe("true");
  expect(result.stored).toBe("1");
  const rows = result.groups.flat();
  expect(rows.length).toBeGreaterThan(1);
  expect(rows.every(row => row.missing && row.level > 0)).toBe(true);
  // Within each zone, what can be taken comes before what can't, each from the lowest level.
  const key = (row: { locked: boolean; level: number }) => Number(row.locked) * 1000 + row.level;
  for (const group of result.groups) expect(group.map(key)).toEqual(group.map(key).sort((a, b) => a - b));
});

test("an engine that measures zoom the old way (Safari 18: no currentCSSZoom, client rects divided by zoom) lays the footer and the window row out where Chromium does", async () => {
  await prepare();
  await page.setViewport({ width: 1512, height: 860, dpr: 2 });
  const places = await page.evaluate<Record<"standard" | "old", { scale: number; footer: number; windows: number }>>(`(() => {
    const gallery = window.frontierGallery, real = Element.prototype.getBoundingClientRect;
    const api = Object.getOwnPropertyDescriptor(Element.prototype, 'currentCSSZoom');
    const zoomOf = element => { let zoom = 1; for (let at = element; at; at = at.parentElement) zoom *= parseFloat(getComputedStyle(at).zoom) || 1; return zoom; };
    const places = () => {
      gallery.settle();
      const footer = real.call(document.querySelector('[data-hud-slot="centre-bottom"]')), windows = real.call(document.querySelector('.character-panel'));
      return { scale: zoomOf(document.querySelector('.hud-layout')), footer: footer.left + footer.width / 2 - innerWidth / 2, windows: windows.top };
    };
    const standard = places();
    delete Element.prototype.currentCSSZoom;
    Element.prototype.getBoundingClientRect = function () { const rect = real.call(this), zoom = zoomOf(this); return new DOMRect(rect.x / zoom, rect.y / zoom, rect.width / zoom, rect.height / zoom); };
    try { return { standard, old: places() }; }
    finally {
      Element.prototype.getBoundingClientRect = real;
      Object.defineProperty(Element.prototype, 'currentCSSZoom', api);
      gallery.settle();
    }
  })()`);
  // The interface is scaled here, so the two ways of measuring really differ.
  expect(places.standard.scale).not.toBe(1);
  expect(Math.abs(places.standard.footer)).toBeLessThan(1);
  expect(Math.abs(places.old.footer - places.standard.footer)).toBeLessThan(1);
  expect(Math.abs(places.old.windows - places.standard.windows)).toBeLessThan(1);
});
