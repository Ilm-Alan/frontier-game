// The HUD stability harness: what frames, prompts or targets show never moves another surface.
//
// Metamorphic: for a gallery fixture, take every HUD region's rectangle, perturb one thing (sixteen buffs, a resource,
// a target's cast, a long name, a window opened or closed, a carried item, a prompt, a toast, a feed line, the tutorial's
// goal line), and assert every region the perturbation is not about stands where it stood. A region that appears or
// vanishes counts as moved. A new gallery fixture, window or region is covered with no new test; a new kind of
// perturbation is one row of `PERTURBATIONS`. Violations that exist today are rows of `ALLOWED`, each with its reason.
// Every test run sweeps `QUICK`; the gate sweeps every gallery fixture.
import type { Page } from "../../tools/lib/cdp";
import { CONTENT } from "../../src/shared/content";
import { buyPrice, vendorStock } from "../../src/shared/vendors";
import { COVERS } from "../../src/client/visibility";

/** What a perturbation changes, and the regions that may change with it (CSS selectors; all others must stand still). */
export interface Perturbation {
  id: string;
  /** Page code run with `g` (`window.frontierGallery`) in scope, after the fixture is drawn and settled. */
  apply: string;
  /** Regions the perturbation is about, or that open, close and stack because of it. Each perturbation owns its own frames: a captain's state never excuses the target's frame, nor the reverse. */
  owners: string;
  /** More owners in the centred unit frames, where the self frame's rows stand in the footer's region. */
  centredOwners?: string;
  /** Page code that puts back what a redraw does not (the gallery's shared entities, an element added to the page). */
  restore?: string;
}

export interface Allowed {
  perturbation: string;
  fixture: string;
  region: string;
  centred?: boolean;
  reason: string;
}

/** The captain's own frame: on foot, aboard in the full UI, and at the helm. */
const SELF = ".top-left, .fh-defense";
/** With centred unit frames the captain's own frame on foot is the compact one over the ability bar. */
const SELF_CENTRED = ".self-bar";
/** The target's frame, on foot and at the helm. */
const TARGET = ".target-frame";
/** The window row. */
const WINDOWS = '[data-hud-slot^="windows"] [data-hud-region]';
/** What stands over the footer in one stack (hud/layout.ts `above-footer`). */
const ABOVE_FOOTER = '[data-hud-slot="above-footer"] [data-hud-region]';
/** A person's or a thing's window replaces the prompt that opened it and opens or closes the bags a shop uses (hud/index.ts). */
const CONVERSATION = `${WINDOWS}, .interact-prompt, .bags-panel`;
/** The middle of the screen holds one window (hud/windows.ts): one opening there closes the one that stood there. */
const CENTRE = '[data-window="centre"]';
const meter = (value: number, max: number) => `{ value: ${value}, max: ${max}, regenPerSecond: 0, asOf: 1000000 }`;
const buffs = (count: number) => `Array.from({ length: ${count} }, (_, index) => ({ id: "TONIC", abilityId: "QUICKWIRE_TONIC", sourceId: "player-1", startAt: 999000 + index, endsAt: 1060000 }))`;
const LONG = "Bartholomeus-Maximilian Featherstonehaugh the Third of Greater Faraday";
const click = (button: string) => `document.querySelector('[data-button="${button}"]').click(); g.settle();`;
const talk = (npcId: string) => `g.message("dialog_open", { talk: "stability-" + performance.now(), npcId: "${npcId}", step: { kind: "CONVERSATION" } });`;
const vendor = (vendorId: string, npcId: string) => `g.message("vendor_open", { talk: "stability-" + performance.now(), vendorId: "${vendorId}", npcId: "${npcId}", stock: ${
  JSON.stringify(vendorStock(vendorId).map(itemId => ({ itemId, price: buyPrice(vendorId, itemId) })))} });`;
const AT = (x: number, z: number) => `{ position: [${x}, 0, ${z}], velocity: [0, 0, 0], orientation: [0, 0, 0, 1], acceleration: [0, 0, 0], angularVelocity: [0, 0, 0], locomotion: "GROUNDED" }`;
/** The gallery's shared entities as it first made them (gallery.ts), which a redraw does not reset. */
const ENTITIES = `g.message("entity_update", { id: "enemy-1", name: "Industrial Cutter", cast: { actionId: "a1", abilityId: "SWEEP", targetId: "player-1", startAt: 999100, endAt: 1000700, mobile: false } });
  g.message("entity_update", { id: "npc-mara", name: "Mara Ellis", motion: ${AT(-2, -2)} });`;
/** A resource at about half, on its own scale (Surge is five pips). */
const SCALE: Record<string, [number, number]> = { FOCUS: [50, 100], ENERGY: [500, 1000], SURGE: [2, 5] };
const resources = (...ids: string[]) => `g.message("combat", { meters: { ${ids.map(id => `${id}: ${meter(...SCALE[id]!)}`).join(", ")} } });`;
/** A selector no region matches: the perturbation is about no region, so every one must stand still. */
const NONE = ":not(*)";
/** What a carry moves: it lays out every bar slot, and the stack and frames over the bar hang from its top. */
const BAR_CARRY = `.bottom-centre, .space-bar, ${ABOVE_FOOTER}, ${SELF}, ${TARGET}`;
/** A cover up for the sweep and lifted after it (visibility.ts): the loading covers hide only the projected overlays, never the HUD. */
const covered = (kind: "worldLoading" | "loadingCover") => ({ apply: `document.body.toggleAttribute("${COVERS[kind].attribute}", true); g.settle();`, restore: `document.body.toggleAttribute("${COVERS[kind].attribute}", false);` });

export const PERTURBATIONS: readonly Perturbation[] = [
  { id: "buffs-16", owners: SELF, centredOwners: SELF_CENTRED, apply: `g.message("combat", { statuses: ${buffs(16)} });` },
  // Aboard, the ship's frame carries the captain's own buffs (a food, a tonic) on the character's record.
  { id: "buffs-captain", owners: SELF, centredOwners: SELF_CENTRED, apply: `g.message("character_update", { buffs: ${JSON.stringify(["QUICKWIRE_TONIC", "FARADAY_BREAKFAST", "TYCHO_PLUM"].map(itemId => ({ itemId, startAt: 999_000, endsAt: 1_060_000 })))} });` },
  { id: "resources-3", owners: SELF, centredOwners: SELF_CENTRED, apply: resources("FOCUS", "ENERGY", "SURGE") },
  { id: "resources-1", owners: SELF, centredOwners: SELF_CENTRED, apply: resources("FOCUS") },
  { id: "resources-0", owners: SELF, centredOwners: SELF_CENTRED, apply: resources() },
  { id: "deep-space", owners: SELF, centredOwners: SELF_CENTRED, apply: `for (const line of document.querySelectorAll(".fh-deep-space")) line.hidden = false;` },
  { id: "target-cast", owners: TARGET, restore: ENTITIES,
    apply: `g.select("enemy-1"); g.message("entity_update", { id: "enemy-1", cast: { actionId: "stability", abilityId: "SWEEP", targetId: "player-1", startAt: 999100, endAt: 1000700, mobile: false } });` },
  { id: "target-lost", owners: TARGET, apply: `g.message("entity_leave", { id: "enemy-1" });` },
  // The helm's target frame has its own source (gallery-helm.ts), so the ground's two rows never touch it: hide it, or show it.
  { id: "helm-target", owners: ".space-target-frame",
    apply: `for (const frame of document.querySelectorAll(".space-target-frame")) frame.hidden = !frame.hidden;` },
  // Names stand in the frames and in the windows that show them (the character window's title).
  { id: "long-names", owners: `${SELF}, ${TARGET}, ${WINDOWS}`, centredOwners: SELF_CENTRED, restore: ENTITIES,
    apply: `g.message("character_update", { name: "${LONG}" }); g.message("entity_update", { id: "enemy-1", name: "${LONG}" }); g.select("enemy-1");` },
  // A third shared window closes the oldest; a conversation closed so ends, and its prompt returns.
  { id: "window-character", owners: CONVERSATION, apply: click("character") },
  // Closing the bags drops a stack lifted from them (bags.ts), so the bar a carry laid out goes back to its rows.
  { id: "window-bags", owners: ".bags-panel",
    apply: `{ const carried = document.querySelector(".bags-panel [data-lifted]"); ${click("bags")} return carried ? ${JSON.stringify(BAR_CARRY)} : ""; }` },
  { id: "window-quests", owners: CONVERSATION, apply: click("log") },
  { id: "window-progress", owners: CONVERSATION, apply: click("progress") },
  { id: "window-friends", owners: CONVERSATION, apply: click("social") },
  { id: "window-menu", owners: `${CONVERSATION}, ${CENTRE}`, apply: click("menu") },
  { id: "window-map", owners: CENTRE, apply: click("map") },
  { id: "window-dialog", owners: CONVERSATION, apply: talk("ADAM_SOL") },
  { id: "window-vendor", owners: CONVERSATION, apply: vendor("QUARTERMASTER", "FARADAY_STORES_KEEPER") },
  { id: "window-loot", owners: CONVERSATION,
    apply: `g.message("loot_window", { sourceId: "wreck-1", name: "Maintenance Drone", items: [{ instanceId: "a", itemId: "SHIELD_JOLT", count: 2 }, null, { instanceId: "b", itemId: "FUSE_CLIP", count: 5 }] });` },
  // Whatever window stands in the row is closed, by its own close button (the toggles above close the ones a fixture opened).
  { id: "window-close", owners: CONVERSATION,
    apply: `[...document.querySelectorAll('[data-hud-slot^="windows"] [data-hud-region]  .close')].find(button => button.checkVisibility())?.click(); g.settle();` },
  // A carry lays out every bar slot, so the bar grows; the stack over it and the centred frames standing over it hang from its top.
  { id: "bar-carry", owners: BAR_CARRY, centredOwners: SELF_CENTRED,
    apply: `{ const tile = [...document.querySelectorAll('.hud-bar .tiles .tile')].find(tile => tile.checkVisibility()); if (tile) { const box = tile.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
      tile.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, clientX: x, clientY: y, button: 0, buttons: 1, isPrimary: true }));
      try { window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, clientX: x - 60, clientY: y - 60, buttons: 1 })); } catch {} g.settle(); } }`,
    restore: `window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 7 }));` },
  // The name also stands in the target frame, when that person is the target (the apply answers with that frame then).
  { id: "prompt", owners: ".interact-prompt, .sh-prompts", restore: ENTITIES,
    apply: `g.message("entity_update", { id: "npc-mara", name: "${LONG}", motion: ${AT(0, -1.2)} }); g.settle();
      return [...document.querySelectorAll(".target-frame")].some(frame => frame.checkVisibility() && frame.textContent.includes("${LONG}")) ? "${TARGET}" : "";` },
  // Lockout's hand-in as the server announces it, read from the quest: a reward is written once, in content.
  { id: "toast", owners: "#notice", apply: (({ xp, credits, items = [] }) =>
    `g.message("quest_completed", ${JSON.stringify({ questId: "LOCKOUT", unlocks: [], items: items.map(({ item, quantity }) => ({ itemId: item, count: quantity })), credits, xp })});`)(CONTENT.quests.LOCKOUT!.rewards) },
  { id: "cast-bar", owners: ".cast-bar", apply: `g.message("combat", { cast: { actionId: "own", abilityId: "POWER_BURST", targetId: "enemy-1", startAt: 999200, endAt: 1001200, mobile: false } });` },
  { id: "loot-feed", owners: "#notice, #chat-panel",
    apply: `for (const [itemId, count] of [["CLOCKWORK_MUSIC_BOX", 1], ["CUTTER_CONTACTS", 22], ["SHIELD_JOLT", 3], ["FUSE_CLIP", 5]]) g.message("item_received", { itemId, count, source: "LOOT" }); g.message("credits_received", { amount: 120 });` },
  { id: "cover-world-loading", owners: NONE, ...covered("worldLoading") },
  { id: "cover-loading", owners: NONE, ...covered("loadingCover") },
  // The tutorial's goal line as tutorial/index.ts builds it (keys, then words), without the tutorial.
  { id: "tutorial-goal", owners: ".tutorial-goal", restore: `document.querySelector(".tutorial-goal[data-stability]")?.remove();`,
    apply: `{ const goal = document.createElement("div"); goal.className = "tutorial-goal"; goal.dataset.stability = "";
      goal.innerHTML = '<span class="caps"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span><span data-hug-lines>Walk to the quartermaster, then talk to them about the delivery</span>'; document.body.append(goal); g.settle(); }` },
];

/** What hangs in the stack over the footer. */
const STACK = ".interact-prompt, .defeat, .ship-loss, .tutorial-goal, .cabin-prompt, .build-keys";

export const ALLOWED: readonly Allowed[] = [
  { perturbation: "cast-bar", fixture: ".*", region: STACK,
    reason: "The cast bar stands nearest the footer in the stack that hangs up from it, so a cast starting or ending moves the prompt, recap or goal line over it by the bar's row (41 px). A prompt should never move another surface; holding the bar's row empty is a visible change." },
  { perturbation: "tutorial-goal", fixture: ".*", region: ".defeat, .ship-loss",
    reason: "The goal line takes the row over the prompt's, held open while no prompt shows, so it and a prompt never move each other; a recap standing over it rises by the goal's row when it appears and comes back down when it ends." },
];

/** The probe: runs one fixture through every perturbation inside the page, so a sweep costs one round trip per fixture. */
const PROBE = `(() => {
  const g = window.frontierGallery;
  const REGIONS = '[data-hud-region], #map-panel, .space-map, #settings-panel, #feedback-panel';
  const shown = el => el.checkVisibility({ checkVisibilityCSS: true });
  const label = el => el.id ? '#' + el.id : [...el.classList].slice(0, 2).map(name => '.' + name).join('') || el.tagName.toLowerCase();
  const settle = () => { g.settle(); for (const animation of document.getAnimations()) animation.finish(); g.settle(); };
  const snap = () => {
    const out = [], seen = new Map();
    for (const el of document.querySelectorAll(REGIONS)) if (shown(el)) {
      const r = el.getBoundingClientRect(), name = label(el), n = seen.get(name) ?? 0;
      seen.set(name, n + 1);
      out.push({ el, key: name + '#' + n, box: [r.left, r.top, r.right, r.bottom] });
    }
    return out;
  };
  const same = (a, b) => a.every((value, index) => Math.abs(value - b[index]) <= 0.5);
  const delta = (a, b) => b.map((value, index) => Math.round((value - a[index]) * 10) / 10).join(',');
  /** What differs between two snapshots (regions that moved, vanished or appeared), as [element, kind]; "by" names the identity: the element or its key. */
  const differences = (a, b, by) => {
    const out = [];
    for (const left of a) { const right = b.find(entry => entry[by] === left[by]); if (!right) out.push([left.el, 'vanished']); else if (!same(left.box, right.box)) out.push([left.el, 'moved ' + delta(left.box, right.box)]); }
    for (const right of b) if (!a.some(entry => entry[by] === right[by])) out.push([right.el, 'appeared']);
    return out;
  };
  window.__stability = {
    run(fixture, scene, centred, perturbations, allowed) {
      const found = [];
      const draw = () => { g.configure(false, centred, false); g.render(fixture, scene); settle(); return snap(); };
      let base = draw();
      if (!base.length) return found;
      for (const { id, apply, owners, centredOwners, restore } of perturbations) {
        let after, mine = owners + (centred && centredOwners ? ', ' + centredOwners : '');
        try { const more = new Function('g', apply)(g); if (typeof more === 'string' && more) mine += ', ' + more; settle(); after = snap(); }
        catch (error) { found.push({ perturbation: id, region: 'error', kind: String(error && error.message || error), allowed: -1 }); }
        if (restore) new Function('g', restore)(g);
        if (after) for (const [el, kind] of differences(base, after, 'el')) {
          if (el.matches(mine)) continue;
          const index = allowed.findIndex(entry => new RegExp('^(' + entry.perturbation + ')$').test(id) && new RegExp('^(' + entry.fixture + ')$').test(fixture)
            && (entry.centred === undefined || entry.centred === centred) && el.matches(entry.region));
          found.push({ perturbation: id, region: label(el), kind, allowed: index });
        }
        const again = draw();
        // A fixture that is not the same when drawn again would blame the next perturbation for it.
        for (const [el, kind] of differences(base, again, 'key')) found.push({ perturbation: id, region: label(el), kind: 'after redraw ' + kind, allowed: -1 });
        base = again;
      }
      return found;
    },
  };
})()`;

export interface Variant { name: string; scene: "ZONE" | "INTERIOR" | "HELM"; centred: boolean; width: number; height: number }
export const VARIANTS = {
  ground: { name: "ground", scene: "ZONE", centred: false, width: 1728, height: 1117 },
  centred: { name: "centred", scene: "ZONE", centred: true, width: 1728, height: 1117 },
  aboard: { name: "aboard", scene: "INTERIOR", centred: false, width: 1728, height: 1117 },
  helm: { name: "helm", scene: "HELM", centred: false, width: 1728, height: 1117 },
  helmCentred: { name: "helm centred", scene: "HELM", centred: true, width: 1728, height: 1117 },
  laptop: { name: "laptop", scene: "ZONE", centred: false, width: 1024, height: 576 },
  wide: { name: "wide", scene: "ZONE", centred: false, width: 2560, height: 1440 },
} as const satisfies Record<string, Variant>;

/** The fixtures the fast test draws: the helm's full layout, which the gate's sweep over the gallery's own fixtures never reaches. */
export const QUICK: readonly (readonly [Variant, readonly string[]])[] = [
  [VARIANTS.helm, ["helm-fit", "helm-fit-race"]],
  [VARIANTS.helmCentred, ["helm-fit"]],
];

/** The fixtures the gate draws in every variant besides the ground's (which draws them all). */
export const BROAD = ["overview", "fit-character", "full-party", "fit-bar", "fit-stress", "fit-vendor", "fit-dialog-log", "fit-loot", "fit-race", "fit-defeat", "fit-transporter", "fit-trade"];
export const BROAD_VARIANTS: readonly Variant[] = [VARIANTS.centred, VARIANTS.aboard, VARIANTS.laptop, VARIANTS.wide];

export interface Violation { fixture: string; variant: string; perturbation: string; region: string; kind: string; allowed: number }

export const installProbe = (page: Page) => page.evaluate(PROBE);

/** Every perturbation applied to each fixture in turn, drawn as `variant`; the violations in all of them. */
export async function sweep(page: Page, variant: Variant, fixtures: readonly string[], perturbations: readonly Perturbation[] = PERTURBATIONS): Promise<Violation[]> {
  const out: Violation[] = [];
  await page.setViewport({ width: variant.width, height: variant.height, dpr: 1 });
  for (const fixture of fixtures) {
    const found = await page.evaluate<Omit<Violation, "fixture" | "variant">[]>(
      `window.__stability.run(${JSON.stringify(fixture)}, ${JSON.stringify(variant.scene)}, ${variant.centred}, ${JSON.stringify(perturbations)}, ${JSON.stringify(ALLOWED)})`);
    for (const violation of found) out.push({ fixture, variant: variant.name, ...violation });
  }
  return out;
}

/** One line for a violation: where it happened, what was perturbed, and what moved. */
export const describeViolation = (violation: Violation) =>
  `${violation.fixture} (${violation.variant}) / ${violation.perturbation}: ${violation.region} ${violation.kind}`;
