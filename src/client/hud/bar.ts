// Ability and consumable bar in rows of five with cooldown, resource, range, queue and stack indicators.
import { abilityRange, chargeSkipFor, incapacitated, resourceAt, statusWith, toggledStatus, type Kit } from "../../shared/abilities";
import { affordRefusal } from "../../shared/press";
import { ABILITY_TARGETS, BAR_SLOTS, CONTENT, UNARMED_WEAPON } from "../../shared/content";
import { consumable, cooldownGroup } from "../../shared/consumables";
import { questStartedBy } from "../../shared/quests";
import type { CharacterView, CombatView, Entity, Stack, Vec3 } from "../../shared/protocol";
import { abilityGap, combatRadius, type Floors } from "../../shared/rules";
import { abilityArtHtml, artVersion, itemArtHtml } from "./art";
import { carrySource, carryTarget, onCarry, type Carried } from "./carry";
import { onBindingsChange, UNBOUND } from "../input/bindings";
import { h, setData, setFraction, setHidden, setText } from "./dom";
import { holdInspectable } from "./tooltip";
import { ArcPages, barRows, createBarSlot, outOfReach, rangeState, showBarRows } from "./bar-slot";
import { countdown } from "../../shared/format";
import { showCooldown, SWEEP_ONLY_MS } from "./cooldown";
import { attackable } from "./targeting";

type SlotState = "READY" | "WAITING" | "BLOCKED" | "CASTING" | "QUEUED" | "FIRING";
interface BarSlot {
  abilityId: string;
  /** Zero-based kit index, independent of the player's slot arrangement. */
  index: number;
  state: SlotState;
  /** Remaining cooldown or Cycle fraction (0 ready, 1 just started), used for the sweep. */
  sweep: number;
  /** Cooldown countdown text; null when no number is displayed. */
  countdown: string | null;
  /** Insufficient Focus, Energy or Surge to use the ability. */
  short: boolean;
  /** The selected attackable target is beyond this ability's start range. */
  outOfRange: boolean;
  /** Full Surge or Hot Launch is ready; highlight the tile. */
  full: boolean;
}

/** Computes slot states from the player's combat clock at `now` (server ms); `floors` are what range is measured over (rules.ts `reachedAt`). Pure. */
export function barLayout(combat: CombatView, now: number, kit?: Kit, position?: Vec3, target?: Entity, floors: Floors | null = null): BarSlot[] {
  const held = (resource: string) => combat.meters[resource] ? resourceAt(combat.meters[resource]!, now) : undefined;
  const stopped = incapacitated(combat, now), silenced = !!statusWith(combat, "silences", now);
  const caster = position ? { position } : null;
  const aim = target && attackable(target) ? target : null;
  return combat.bar.map((abilityId, index) => {
    const carried = kit?.abilities.find(({ id }) => id === abilityId);
    const ability = carried ?? CONTENT.abilities[abilityId];
    const auto = ability?.kind === "AUTO";
    const cancelling = !!ability && !!toggledStatus(combat, ability, now);
    const cooldown = auto || cancelling ? undefined : combat.cooldowns[abilityId];
    const cooldownLeft = cooldown ? Math.max(0, cooldown.endsAt - now) : 0;
    // Autos run independently; the Cycle sweep runs at the Cycle's own pace, whatever charge is under way (the cast bar shows that).
    const cycleLeft = !ability?.onCycle || auto || cancelling ? 0 : Math.max(0, combat.cycle.endsAt - now);
    let state: SlotState = "READY", sweep = 0, count: string | null = null;
    if (auto) {
      if (combat.auto?.abilityId === abilityId && combat.auto.targetId) state = "FIRING";
    } else if (combat.cast?.abilityId === abilityId) state = "CASTING";
    else if (combat.queued?.abilityId === abilityId) state = "QUEUED";
    if (cooldown && cooldownLeft > 0 && cooldownLeft >= cycleLeft) {
      if (state === "READY") state = cooldown.locked ? "BLOCKED" : "WAITING";
      sweep = cooldownLeft / Math.max(1, cooldown.endsAt - cooldown.startAt);
      if (cooldownLeft > SWEEP_ONLY_MS) count = countdown(cooldownLeft);
    } else if (cycleLeft > 0) {
      if (state === "READY") state = "WAITING";
      sweep = cycleLeft / Math.max(1, combat.cycle.endsAt - combat.cycle.startAt);
    }
    const full = !!ability?.costs.some(cost => cost.amount === undefined && combat.meters[cost.resource] &&
      combat.meters[cost.resource]!.max > 0 && held(cost.resource)! >= combat.meters[cost.resource]!.max);
    if ((stopped || silenced && !auto) && !cancelling && state === "READY") state = "BLOCKED";
    return {
      abilityId, index, state, sweep: Math.min(1, sweep), countdown: count,
      short: !cancelling && !!ability && affordRefusal(ability, held, combat, now) !== null,
      outOfRange: outOfReach(kit ? carried ? abilityRange(kit, carried) : kit.range : 0,
        ability && ABILITY_TARGETS[ability.target].hostile && caster && aim ? abilityGap(caster, aim.motion, combatRadius(aim), floors) : null),
      full: full || chargeSkipFor(combat, abilityId, now) !== undefined,
    };
  });
}

/** Weapon colour family for the tile background, not the glyph. */
export function familyOf(typeId: string): "plasma" | "ballistic" {
  return CONTENT.weaponTypes[typeId]?.plasma ? "plasma" : "ballistic";
}

/** The prefix of every stored bar: one per captain and weapon (`<prefix><captain>.<weapon item id, or the unarmed weapon's id>`). */
export const SAVED_BAR_PREFIX = "frontier.ability-slots.";
const savedBarKey = (characterId: string, weapon: string | null) => `${SAVED_BAR_PREFIX}${characterId}.${weapon ?? UNARMED_WEAPON.id}`;
/** Rejected presses shake the tile (≤150 ms); accepted presses scale it down briefly. */
const SHAKE: Keyframe[] = [{ translate: "0" }, { translate: "-3px" }, { translate: "3px" }, { translate: "0" }];
const DIP: Keyframe[] = [{ scale: "0.94" }, { scale: "1" }];

/** Slot contents: a kit ability, a consumable, or nothing. */
export type BarEntry = { kind: "ABILITY" | "ITEM"; id: string } | null;
/** One entry per bar slot, slot 1 first. */
export type BarSlots = BarEntry[];
const usableItem = (id: string) => !!consumable(id) || !!questStartedBy(id);

function parseEntry(raw: unknown): BarEntry {
  if (!raw || typeof raw !== "object") return null;
  const { kind, id } = raw as { kind?: unknown; id?: unknown };
  if (typeof id !== "string") return null;
  if (kind === "ABILITY") return CONTENT.abilities[id] ? { kind, id } : null;
  return kind === "ITEM" && usableItem(id) ? { kind, id } : null;
}
/** Parses a stored bar slot by slot, whatever its length: an invalid or missing entry is empty. Null for a stored value that isn't a list. */
export function parseBarSlots(raw: unknown): BarSlots | null {
  return Array.isArray(raw) ? Array.from({ length: BAR_SLOTS }, (_, index) => parseEntry(raw[index])) : null;
}
/**
 * Preserves saved ability and consumable positions, then fills free slots with unplaced abilities in kit order.
 * Slots are filled from row 1 onward. If full, the last consumable is replaced to make room for an ability. Pure.
 */
export function arrangeBar(kit: readonly string[], saved: readonly BarEntry[] | null): BarSlots {
  const slots: BarSlots = Array.from({ length: BAR_SLOTS }, () => null);
  saved?.slice(0, BAR_SLOTS).forEach((entry, index) => {
    if (!entry || slots.some(held => held?.kind === entry.kind && held.id === entry.id)) return;
    if (entry.kind === "ABILITY" ? kit.includes(entry.id) : usableItem(entry.id)) slots[index] = entry;
  });
  for (const id of kit) {
    if (slots.some(held => held?.kind === "ABILITY" && held.id === id)) continue;
    let free = slots.indexOf(null);
    for (let index = BAR_SLOTS - 1; free < 0 && index >= 0; index--) if (slots[index]?.kind === "ITEM") free = index;
    if (free < 0) break;
    slots[free] = { kind: "ABILITY", id };
  }
  return slots;
}
/** Moving onto another slot swaps the two. Pure. */
export function moveEntry(slots: readonly BarEntry[], from: number, to: number): BarSlots {
  const next = [...slots];
  [next[from], next[to]] = [next[to] ?? null, next[from] ?? null];
  return next;
}
/**
 * Places a consumable in slot `to`, removing its previous bar entry to prevent duplicates.
 * A displaced ability moves to the consumable's previous slot or the first free slot; returns null if neither exists.
 * A displaced consumable is removed from the bar. Pure.
 */
export function placeItem(slots: readonly BarEntry[], itemId: string, to: number): BarSlots | null {
  const next = [...slots], from = next.findIndex(entry => entry?.kind === "ITEM" && entry.id === itemId), displaced = next[to] ?? null;
  if (from >= 0) next[from] = null;
  next[to] = { kind: "ITEM", id: itemId };
  if (displaced?.kind === "ABILITY") {
    const free = from >= 0 ? from : next.indexOf(null);
    if (free < 0) return null;
    next[free] = displaced;
  }
  return next;
}
/** A consumable dragged off the bar leaves its slot; an ability never leaves the bar. Pure. */
export function removeItem(slots: readonly BarEntry[], index: number): BarSlots {
  return slots.map((entry, at) => at === index && entry?.kind === "ITEM" ? null : entry);
}
/** Returns the first usable inventory stack and total item count for a consumable. */
export function barItem(itemId: string, inventory: readonly (Stack | null)[]): { stack: Stack | null; count: number } {
  let stack: Stack | null = null, count = 0;
  for (const held of inventory) if (held?.itemId === itemId && held.count > 0) {
    stack ??= held;
    count += held.count;
  }
  return { stack, count };
}
function loadBarSlots(characterId: string, weapon: string | null): BarSlots | null {
  try {
    const stored = localStorage.getItem(savedBarKey(characterId, weapon));
    if (stored !== null) return parseBarSlots(JSON.parse(stored));
  } catch {
    // Unavailable storage leaves the kit in its default order.
  }
  return null;
}
function storeBarSlots(characterId: string, weapon: string | null, slots: BarSlots) {
  try {
    localStorage.setItem(savedBarKey(characterId, weapon), JSON.stringify(slots));
  } catch {
    // Play still works this session when the browser refuses the write.
  }
}

// ---------------------------------------------------------------------------------------------------- view

interface SlotView {
  root: HTMLButtonElement;
  art: HTMLElement;
  /** A countdown over the art. */
  count: HTMLElement;
  /** A consumable's count in the bags. */
  stack: HTMLElement;
  entry: BarEntry;
  /** The art version and entry the tile was drawn for. */
  drawn: string;
}

interface BarHandlers {
  /** `intended`: the enemy a click was on, which the press aims at as its own acquisition would. */
  press(abilityId: string, intended?: Entity): void;
  useItem(stack: Stack): void;
  hoverAbility(element: HTMLElement | null, abilityId: string | null): void;
  /** Consumable tooltip stack with the total inventory count (0 when none remain). */
  hoverItem(element: HTMLElement | null, stack: Stack | null): void;
}

/** What the bar shows its empty slots for: one of its own tiles, or a usable consumable from the bags. */
const forBar = (carried: Carried | null) => carried?.kind === "TILE" || carried?.kind === "SLOT" && usableItem(carried.stack.itemId);

/**
 * The bottom-centre cluster: BAR_SLOTS slots in rows of BAR_COLUMNS from the bottom up (keys 1–5, then 6–9 and 0, then
 * two rows unbound by default). Only slots holding something are drawn, each row centred; while an ability or a
 * consumable is dragged every slot shows as a drop target. Played by touch it is the arc round the right thumb's corner
 * instead (ArcPages), a dragged tile dropped on another.
 */
export class AbilityBar {
  readonly root: HTMLElement;
  private readonly rows: HTMLElement[];
  private readonly views: SlotView[];
  private readonly pages = new ArcPages(() => this.drawRows());
  private characterId: string | null = null;
  private weapon: string | null = null;
  private slots: BarSlots = Array.from({ length: BAR_SLOTS }, () => null);
  private inventory: readonly (Stack | null)[] = [];
  private cooldowns: CharacterView["cooldowns"] = {};
  /** Show empty slots as drop targets: something the bar takes is carried. */
  private dragging = false;

  constructor(private readonly handlers: BarHandlers, private readonly keyHint: (action: string) => string) {
    this.views = Array.from({ length: BAR_SLOTS }, (_, index) => this.slotView(index));
    this.rows = barRows(this.views.map(view => view.root));
    this.root = h("div.hud-bar", null, h("div.bar-row", null, ...[...this.rows].reverse()), this.pages.button);
    onCarry(carried => {
      if (carried) this.unhover();
      if (forBar(carried) === this.dragging) return;
      this.dragging = forBar(carried);
      this.drawRows();
    });
    this.drawKeys();
    onBindingsChange(() => this.drawKeys());
    this.drawRows();
  }

  /** Displays slot key bindings; hides unbound keys (row 2 by default). */
  private drawKeys() {
    this.views.forEach((view, index) => {
      const key = view.root.querySelector("kbd")!, hint = this.keyHint(`ability${index + 1}`);
      setText(key, hint === UNBOUND ? "" : hint);
      setHidden(key, hint === UNBOUND);
    });
  }

  private slotView(index: number): SlotView {
    const stack = h("span.stack");
    const view: SlotView = { root: null!, art: null!, count: null!, stack, entry: null, drawn: "" };
    const tile = createBarSlot({
      onclick: () => this.pressSlot(index),
      onmouseenter: () => this.hover(view),
      onmouseleave: () => this.unhover(),
    }, stack);
    Object.assign(view, tile);
    holdInspectable(view.root, () => this.hover(view), () => this.unhover());
    carrySource(view.root, {
      lift: () => view.entry ? { kind: "TILE", index, entry: view.entry } : null,
      // A consumable let go off the bar leaves it; an ability stays where it was.
      away: carried => { if (carried.kind === "TILE" && carried.entry.kind === "ITEM") this.place(removeItem(this.slots, carried.index)); },
    });
    carryTarget(view.root, {
      takes: forBar,
      take: carried => {
        if (carried.kind === "TILE") { if (carried.index !== index) this.place(moveEntry(this.slots, carried.index, index)); }
        else if (carried.kind === "SLOT") {
          const next = placeItem(this.slots, carried.stack.itemId, index);
          if (next) this.place(next);
        }
      },
    });
    return view;
  }

  private hover(view: SlotView) {
    const entry = view.entry;
    if (entry?.kind === "ABILITY") this.handlers.hoverAbility(view.root, entry.id);
    else if (entry?.kind === "ITEM") {
      const { stack, count } = barItem(entry.id, this.inventory);
      this.handlers.hoverItem(view.root, stack ? { ...stack, count } : { instanceId: "", itemId: entry.id, count: 0 });
    }
  }
  private unhover() {
    this.handlers.hoverAbility(null, null);
    this.handlers.hoverItem(null, null);
  }

  /**
   * Loads the captain's saved arrangement for `weapon` (item id, or null for fists), or defaults to kit order.
   * Ability and consumable positions are saved independently for each weapon.
   */
  setKit(characterId: string | null, weapon: string | null, kit: readonly string[], family: string) {
    setData(this.root, "family", family);
    this.characterId = characterId;
    this.weapon = weapon;
    this.slots = arrangeBar(kit, characterId ? loadBarSlots(characterId, weapon) : null);
    this.drawSlots();
  }
  /** Sets inventory stacks and consumable cooldowns. */
  setInventory(inventory: readonly (Stack | null)[], cooldowns: CharacterView["cooldowns"]) {
    this.inventory = inventory;
    this.cooldowns = cooldowns;
    this.drawItems();
  }

  /** Activates a zero-based slot from a key press or click (`intended`: the enemy the click was on). */
  pressSlot(index: number, intended?: Entity) {
    const entry = this.slots[index], view = this.views[index];
    if (entry?.kind === "ABILITY") this.handlers.press(entry.id, intended);
    else if (entry?.kind === "ITEM" && view) {
      // The inventory use handler handles scene restrictions and server rejections; empty stacks cannot be used.
      const { stack } = barItem(entry.id, this.inventory);
      if (!stack) return void view.root.animate(SHAKE, { duration: 140 });
      this.handlers.useItem(stack);
      view.root.animate(DIP, { duration: 120, easing: "ease-out" });
    }
  }

  private place(slots: BarSlots) {
    this.slots = slots;
    if (this.characterId) storeBarSlots(this.characterId, this.weapon, slots);
    this.drawSlots();
  }

  private drawSlots() {
    const art = String(artVersion());
    this.views.forEach((view, index) => {
      const entry = this.slots[index] ?? null, drawn = entry ? `${art}|${entry.kind}|${entry.id}` : "";
      if (drawn === view.drawn) return;
      view.drawn = drawn;
      view.entry = entry;
      const ability = entry?.kind === "ABILITY" ? CONTENT.abilities[entry.id] : undefined;
      const item = entry?.kind === "ITEM" ? CONTENT.items[entry.id] : undefined;
      view.art.innerHTML = ability ? abilityArtHtml(entry!.id) : item ? itemArtHtml(item) : "";
      view.root.classList.toggle("ability", entry?.kind === "ABILITY");
      view.root.classList.toggle("item", entry?.kind === "ITEM");
      setData(view.root, "name", ability?.name ?? (item ? item.name : entry?.id ?? null));
      setData(view.root, "empty", entry ? null : "");
      setData(view.root, "offCycle", ability && !ability.onCycle && ability.kind !== "AUTO" ? "" : null);
      setData(view.root, "auto", ability?.kind === "AUTO" ? "" : null);
      for (const key of ["state", "short", "outOfRange", "full", "unavailable"]) setData(view.root, key, null);
      setFraction(view.root, "--sweep", 0);
      setText(view.count, "");
      setText(view.stack, "");
    });
    this.drawItems();
    this.drawRows();
  }

  /** Updates inventory counts; unavailable consumables keep their slots and remain dimmed until restocked. */
  private drawItems() {
    for (const view of this.views) {
      if (view.entry?.kind !== "ITEM") continue;
      const { count } = barItem(view.entry.id, this.inventory);
      setText(view.stack, String(count));
      setData(view.root, "unavailable", count === 0 ? "" : null);
    }
  }

  /** Only filled slots are drawn, and a row only while it holds something; a drag shows every slot. Played by touch, the arc's page. */
  private drawRows() {
    setData(this.root, "dragging", this.dragging ? "" : null);
    showBarRows(this.rows, this.slots, this.dragging, this.pages.show(this.views.map(view => view.root), this.slots));
  }

  update(combat: CombatView, now: number, kit: Kit, position: Vec3, target: Entity | undefined, floors: Floors | null) {
    for (const slot of barLayout(combat, now, kit, position, target, floors)) {
      const view = this.abilityView(slot.abilityId);
      if (!view) continue;
      setData(view.root, "state", slot.state.toLowerCase());
      setData(view.root, "short", slot.short ? "" : null);
      rangeState(view.root, slot.outOfRange);
      setData(view.root, "full", slot.full ? "" : null);
      setFraction(view.root, "--sweep", slot.sweep);
      setText(view.count, slot.countdown ?? "");
    }
    // Consumables use their type's shared cooldown.
    for (const view of this.views) {
      if (view.entry?.kind !== "ITEM") continue;
      const effect = consumable(view.entry.id)?.effect, group = effect ? cooldownGroup(effect) : null;
      showCooldown(view.root, view.count, group ? this.cooldowns[group] : undefined, now);
    }
  }

  /** The tile holding one of the kit's abilities. */
  private abilityView(abilityId: string) {
    return this.views.find(view => view.entry?.kind === "ABILITY" && view.entry.id === abilityId);
  }
  deny(abilityId: string) {
    this.abilityView(abilityId)?.root.animate(SHAKE, { duration: 140 });
  }
  pressed(abilityId: string) {
    this.abilityView(abilityId)?.root.animate(DIP, { duration: 120, easing: "ease-out" });
  }
}
