// The unit frames: the player's (name, level, shields, resources, buffs; or compact vitals), the target's (name, level,
// shields, its cast, its statuses), the player's own cast bar, and the low-shields screen feel. `levelTone` and
// `statusName` are pure.
import { copyTable, say, template } from "../../shared/copy";
import { CONTENT } from "../../shared/content";
import { enemyAttack } from "../../shared/rules";
import type { CombatView, Entity, Status } from "../../shared/protocol";
import { resourceAt, resourceDefs, statusRule } from "../../shared/abilities";
import { statusHint } from "../../shared/combat/describe";
import { statusEntry } from "../../shared/combat/statuses";
import { consumable, consumableEffectText, consumableType } from "../../shared/consumables";
import { abilityArtHtml, artVersion, itemArtHtml } from "./art";
import { count, countdown, percent as percentText } from "../../shared/format";
import { h, setData, setFraction, setHidden, setText } from "./dom";
import { markElement, markSvg, rankMark, type MarkName, type RankStar } from "./marks";
import { getTooltip, type Tip } from "./tooltip";

const UNIT_TEXT = copyTable("unit frame text", "control", {
  LEVEL: "Level",
  MORE: template((count: number) => `${count} more`, [3]),
});

export type LevelTone = "trivial" | "easy" | "even" | "hard" | "deadly";
const TRIVIAL_LEVEL_GAP = 6;

export function levelTone(player: number, target: number): LevelTone {
  const gap = target - player;
  if (gap >= 5) return "deadly";
  if (gap >= 3) return "hard";
  if (gap >= -2) return "even";
  return player - target >= TRIVIAL_LEVEL_GAP ? "trivial" : "easy";
}

/**
 * A unit frame's level, at the end of its name row on the name's baseline as a panel title's level: a muted label, then
 * the number, in its difficulty tone when it has one. Level 0 (none known) hides it.
 */
export function levelTag() {
  const value = h("strong");
  const root = h("span.level", { hidden: true }, h("span.level-label", null, UNIT_TEXT.LEVEL), value);
  return {
    root,
    update(level: number, tone: LevelTone | null) {
      setHidden(root, !level);
      setText(value, level ? String(level) : "");
      setData(root, "tone", tone);
    },
  };
}

/**
 * An enemy's rank star (marks.ts `rankMark`) before its name, as its nameplate wears it, in a target frame or a helm
 * plate: `show` draws an elite's or a boss's, and null hides it.
 */
export interface RankMarkElement { root: HTMLElement; show(star: RankStar | null): void }
export function rankMarkElement(): RankMarkElement {
  const root = h("span.plate-rank", { hidden: true });
  let drawn: RankStar | null = null;
  return {
    root,
    show(star: RankStar | null) {
      setHidden(root, !star);
      if (!star || star === drawn) return;
      drawn = star;
      root.replaceChildren(markElement(star));
    },
  };
}

const titleCase = (id: string) => id.toLowerCase().split("_").map((word) => word[0]!.toUpperCase() + word.slice(1)).join(" ");
/** A status as the player reads it: the ability that put it there, else its kind. */
function statusName(status: Pick<Status, "id" | "abilityId">): string {
  // A burn is named by what lit it: an ability, or an enemy's attack verb.
  if (status.id === "DOT" && status.abilityId) return castName(status.abilityId);
  if (statusRule(status.id)?.side === "HOSTILE") return titleCase(status.id);
  const ability = status.abilityId ? CONTENT.abilities[status.abilityId] : undefined;
  return ability?.name ?? titleCase(status.id);
}
/** A status hint keeps its name, type and effect on separate lines. */
export function statusText(status: Pick<Status, "id" | "abilityId" | "amount"> & Partial<Pick<Status, "startAt" | "endsAt" | "ticks">>): string {
  const item = consumable(status.abilityId);
  if (item) return `${item.name}\n${consumableType(item.effect)}\n${consumableEffectText(item.effect)}`;
  const effect = statusHint(status);
  return effect ? `${statusName(status)}\n${effect}` : statusName(status);
}
/** An enemy windup's or a player's cast's name: an ability's, or the attack verb's. */
export function castName(abilityId: string): string {
  return CONTENT.abilities[abilityId]?.name ?? titleCase(abilityId);
}
const abilityIdByName: Record<string, string> = {};
for (const ability of Object.values(CONTENT.abilities)) abilityIdByName[ability.name] = ability.id;

/** A shields reading: whole numbers rounded up (any Shields left reads at least 1, and full reads as its max), with thousands separated. */
const shieldsText = (value: number, max: number) => `${count(value, "up")} / ${count(max, "up")}`;

/** The ground's meter: track, reading and percent. Helm frames use it too, so a bar reads alike aboard and afoot. */
export function meterBar(kind: string) {
  const fill = h("i.fill"), text = h("span.reading"), percent = h("span.percent");
  const remaining = kind === "focus" || kind === "energy" ? h("span.remaining") : null;
  if (remaining) text.append(`${titleCase(kind)} `, remaining);
  const root = h(`div.meter.${kind}`, null,
    h("span.track", null, fill), text, percent);
  return { root, fill, text, percent, update(value: number, max: number, label?: string) {
    const share = Math.max(0, Math.min(1, value / Math.max(1, max)));
    setFraction(root, "--fill", share);
    if (remaining) setText(remaining, count(value, "down"));
    else setText(text, label ?? shieldsText(value, max));
    setText(percent, remaining || label ? "" : percentText(share, "up"));
  },
  /** A bar known only as a share of full (a ship the helm sees from afar): `label` over its percentage. */
  updateShare(share: number, label: string) {
    const held = Math.max(0, Math.min(1, share));
    setFraction(root, "--fill", held);
    setText(text, label);
    setText(percent, percentText(held, "up"));
  } };
}

/** A chip a captain may right-click off their own frame: a Tonic, food or drink, or one of their ability buffs. */
const cancellable = (status: Status) => status.id === "TONIC" || status.id === "FOOD" || statusRule(status.id)?.side === "SELF";
/** A debuff: a control or burn laid on its bearer. */
const harmful = (status: Status) => !!statusRule(status.id)?.harmful || status.ticks !== undefined;
/** A one-row status line's chips shrink from 30 px to this, 5 px apart, before any fold into its "+N" chip (hud.css). */
const CHIP_MIN = 22, CHIP_GAP = 5;
/**
 * Buff or debuff chips: an icon with the time it has left, draining. `cancel`: a right-click ends a cancellable chip's
 * buff. `oneRow`: the chips never wrap, debuffs first. As they crowd the row they shrink to CHIP_MIN; past that, the
 * buffs with the longest left fold into a "+N" chip, then, if they must, the debuffs. Its hover lists them with the
 * time each had left as it opened, debuffs red and food ochre as their chips are ringed.
 */
class StatusRow {
  readonly root: HTMLElement;
  private shown = "";
  private chips: { root: HTMLElement; time: HTMLElement; status: Status }[] = [];
  /** How many chips the one-row line holds at CHIP_MIN; Infinity until it has been measured. */
  private capacity = Infinity;
  /** What the "+N" chip holds, and the server time of the latest update. */
  private folded: Status[] = [];
  private now = 0;
  constructor(cancel?: (status: Status) => void, oneRow = false) {
    this.root = h("div.statuses", { "data-one-row": oneRow ? "" : null });
    if (oneRow) new ResizeObserver(([entry]) => {
      const width = entry!.contentRect.width;
      this.capacity = width > 0 ? Math.max(1, Math.floor((width + CHIP_GAP) / (CHIP_MIN + CHIP_GAP))) : Infinity;
    }).observe(this.root);
    if (!cancel) return;
    const chipAt = (target: EventTarget | null) => this.chips.find(chip => chip.root.contains(target as Node) && cancellable(chip.status));
    // The frame's own right-click (its menu) never hears a press that lands on a cancellable chip.
    this.root.addEventListener("pointerdown", event => { if (event.button === 2 && chipAt(event.target)) event.stopPropagation(); });
    this.root.addEventListener("contextmenu", event => {
      const chip = chipAt(event.target);
      if (!chip) return;
      event.preventDefault();
      event.stopPropagation();
      cancel(chip.status);
    });
  }
  update(statuses: readonly Status[], now: number) {
    let live = statuses.filter((status) => status.endsAt > now);
    // An aura's bearer is among the allies it lends its buff to: the chip of the aura says it, so the buff it lends back to its own bearer is not a second one.
    live = live.filter(status => !statusRule(status.id)?.lends
      || !live.some(other => statusRule(other.id)?.aura && other.abilityId === status.abilityId && other.sourceId === status.sourceId));
    const oneRow = this.root.hasAttribute("data-one-row");
    const key = `${artVersion()}|${this.capacity}|${live.map((status) => `${status.id}:${status.abilityId}:${status.startAt}:${status.endsAt}`).join("|")}`;
    if (key !== this.shown) {
      this.shown = key;
      let folded: Status[] = [];
      if (oneRow) {
        live = [...live.filter(harmful), ...live.filter(status => !harmful(status))];
        if (live.length > this.capacity) {
          // The "+N" chip takes one place; buffs fold before debuffs, the longest left first.
          const byFold = [...live].sort((a, b) => Number(harmful(a)) - Number(harmful(b)) || b.endsAt - a.endsAt);
          folded = byFold.slice(0, live.length - (this.capacity - 1));
          live = live.filter(status => !folded.includes(status));
        }
      }
      this.chips = live.map((status) => {
        const art = h("span.art"), item = consumable(status.abilityId);
        art.innerHTML = item ? itemArtHtml(item)
          : status.abilityId && CONTENT.abilities[status.abilityId] ? abilityArtHtml(status.abilityId)
          : markSvg((statusEntry(status.id)?.mark ?? (status.ticks !== undefined ? "burn" : "unknown")) as MarkName);
        const time = h("span.time");
        const root = h("div.status", { "data-hint": statusText(status) }, art, h("span.drain"), time);
        if (harmful(status)) root.dataset.harmful = "";
        if (status.id === "FOOD") root.dataset.food = "";
        return { root, time, status };
      });
      this.folded = folded;
      const more = folded.length ? [h("div.status.status-more", {
        onpointerenter: (event: PointerEvent) => getTooltip().show(event.currentTarget as HTMLElement, this.foldedTip()),
        onpointerleave: (event: PointerEvent) => getTooltip().hide(event.currentTarget as HTMLElement) },
        h("span.art", null, `+${folded.length}`))] : [];
      this.root.style.setProperty("--chips", String(this.chips.length + more.length));
      this.root.replaceChildren(...this.chips.map((chip) => chip.root), ...more);
    }
    this.now = now;
    for (const { root, time, status } of this.chips) {
      const left = status.endsAt - now;
      setText(time, countdown(left));
      setFraction(root, "--left", left / Math.max(1, status.endsAt - status.startAt));
      setData(root, "ending", left < 3000 ? "" : null);
    }
  }
  /** The folded statuses, each with its time left in the tip's words: "25m", "16s", "2.0s" (the chips keep the bare count). */
  private foldedTip(): Tip {
    return { art: null, title: say(UNIT_TEXT, "MORE", this.folded.length), tone: "common", lines: this.folded.map(status => {
      return { text: statusText(status).split("\n")[0]!, right: countdown(status.endsAt - this.now, "tip"),
        tone: harmful(status) ? "hostile" : status.id === "FOOD" ? "food" : undefined };
    }) };
  }
}

/**
 * Your own frame: top left, your name, level, shields, resources, the in-combat mark and buffs; or, with Settings ›
 * Interface › Centred unit frames, `compact` left of the screen's centre over the ability bar, beside your target's
 * (layout.css): shields with a small percent, thin resources and your statuses outward of it; no name or level. The
 * resource group moves between frames, so only one set exists and only the shown frame is drawn. Aboard, only the
 * buffs remain (`aboard`).
 */
export class PlayerFrame {
  readonly root: HTMLElement;
  readonly compact: HTMLElement;
  private readonly name = h("strong.name");
  private readonly level = levelTag();
  private readonly shields = meterBar("shields");
  /** One display per resource in content/resources.ts, in its order: a meter bar, or pips for a small stack. */
  private readonly displays = resourceDefs().map(def => {
    const name = def.id.toLowerCase();
    if (def.display === "BAR") { const bar = meterBar(name); return { def, root: bar.root, bar, pips: null, shown: "" }; }
    const pips = h("span.pips");
    const root = h(`div.${name}`, { hidden: true }, pips);
    return { def, root, bar: null, pips, shown: "" };
  });
  private readonly resources = h("div.player-resources", null, ...this.displays.map(({ root }) => root));
  private readonly statuses: StatusRow;
  private readonly compactShields = meterBar("shields");
  private readonly compactStatuses: StatusRow;

  /** `cancel`: a buff chip right-clicked off. */
  constructor(cancel: (status: Status) => void) {
    this.statuses = new StatusRow(cancel, true);
    this.compactStatuses = new StatusRow(cancel, true);
    this.root = h("section.unit-frame.player-frame", null,
      h("div.unit-head", null, this.name, this.level.root),
      this.shields.root,
      this.resources,
      this.statuses.root,
    );
    this.compact = h("section.self-bar", { hidden: true },
      this.compactStatuses.root,
      h("div.self-shields", null, this.compactShields.root),
    );
  }
  /** `centred`: the compact frame shows, not the full one. */
  update(name: string, level: number, combat: CombatView, now: number, centred: boolean) {
    setHidden(this.root, centred);
    setHidden(this.compact, !centred);
    setData(this.root, "aboard", null);
    const shields = resourceAt(combat.shields, now), max = combat.shields.max;
    const defeated = combat.defeated ? "" : null, statuses = combat.statuses;
    const resourceFrame = centred ? this.compact : this.root;
    if (this.resources.parentElement !== resourceFrame) {
      if (centred) this.compact.append(this.resources);
      else this.root.insertBefore(this.resources, this.statuses.root);
    }
    let any = false;
    for (const display of this.displays) {
      const meter = combat.meters[display.def.id];
      setHidden(display.root, !meter);
      if (meter) any = true;
      if (display.bar) {
        if (meter) display.bar.update(resourceAt(meter, now), meter.max);
        continue;
      }
      const value = meter ? resourceAt(meter, now) : 0, max = meter ? meter.max : 0, shown = `${value}/${max}`;
      if (shown === display.shown) continue;
      display.shown = shown;
      const pips = display.pips!;
      if (pips.childElementCount !== max) pips.replaceChildren(...Array.from({ length: max }, () => h("i.pip")));
      for (let index = 0; index < pips.children.length; index++) pips.children[index]!.toggleAttribute("data-lit", index < value);
      setData(display.root, "full", max > 0 && value >= max ? "" : null);
    }
    setHidden(this.resources, !any);
    if (centred) {
      this.compactShields.update(shields, max);
      setData(this.compact, "defeated", defeated);
      this.compactStatuses.update(statuses, now);
      return;
    }
    setText(this.name, name);
    this.level.update(level, null);
    this.shields.update(shields, max);
    setData(this.root, "defeated", defeated);
    this.statuses.update(statuses, now);
  }
  /**
   * Aboard, no fight runs for the captain: the ship's frame stands in for this one, which keeps only `statuses`, the
   * captain's running Tonics and food. With centred unit frames none show aboard.
   */
  aboard(statuses: readonly Status[], now: number, centred: boolean) {
    setHidden(this.root, centred);
    setHidden(this.compact, true);
    setData(this.root, "aboard", "");
    this.statuses.update(statuses, now);
  }
}

/** The disposition a target frame wears: hostile, neutral, friendly (NPCs), or another player. */
function dispositionOf(entity: Entity): "hostile" | "neutral" | "friendly" | "player" | "wreck" {
  if (entity.kind === "PLAYER") return "player";
  if (entity.kind === "CORPSE") return "wreck";
  if (entity.kind === "NPC" || entity.kind === "OBJECT" || entity.kind === "CHEST") return "friendly";
  // A training target stands to be struck, as a neutral enemy does.
  return entity.hostile ? "hostile" : "neutral";
}

/** What a cast bar shows: its label, the ability whose painting fills the art slot (none: no slot), its span and colour. */
interface CastView { label: string; abilityId?: string; startAt: number; endAt: number; channel: boolean; interruptible: boolean | null }

/**
 * An enemy's cast, drawn the same on the ground target frame and the helm's incoming warning: art slot, track,
 * label and time. It fills in the interrupt colour when its move can be broken, neutral when it cannot, and is
 * uncoloured by either when unknown (hud.css).
 */
export class TargetCast {
  readonly root = h("div.target-cast", { hidden: true });
  private readonly name = h("span.cast-name");
  private readonly time = h("span.cast-time");
  private readonly fill = h("i.fill");
  private readonly art = h("span.cast-art");
  private artKey = "";
  constructor() {
    this.root.append(this.art, h("span.track", null, this.fill), h("div.cast-head", null, this.name, this.time));
  }
  /** `cast` at server ms `now`; null, or one already over, hides the bar. */
  update(cast: CastView | null, now: number) {
    const live = !!cast && cast.endAt > now;
    setHidden(this.root, !live);
    if (!live) return;
    const painted = !!cast.abilityId && !!CONTENT.abilities[cast.abilityId];
    const artKey = `${painted ? cast.abilityId : ""}:${artVersion()}`;
    if (artKey !== this.artKey) {
      this.artKey = artKey;
      this.art.innerHTML = painted ? abilityArtHtml(cast.abilityId!) : "";
    }
    setHidden(this.art, !painted);
    setText(this.name, cast.label);
    setText(this.time, countdown(cast.endAt - now));
    const progress = (now - cast.startAt) / Math.max(1, cast.endAt - cast.startAt);
    setFraction(this.fill, "--fill", cast.channel ? 1 - progress : progress);
    setData(this.root, "kind", cast.channel ? "channel" : "cast");
    setData(this.root, "interruptible", cast.interruptible === null ? null : cast.interruptible ? "yes" : "no");
  }
}

export class TargetFrame {
  readonly root: HTMLElement;
  private readonly name = h("strong.name");
  private readonly level = levelTag();
  private readonly rank = rankMarkElement();
  private readonly shields = meterBar("shields");
  private readonly cast = new TargetCast();
  private readonly statuses = new StatusRow();

  constructor() {
    this.root = h("section.unit-frame.target-frame", { hidden: true },
      h("div.unit-head", null, this.rank.root, this.name, this.level.root),
      this.shields.root,
      this.statuses.root,
      this.cast.root,
    );
  }
  update(target: Entity | undefined, playerLevel: number, now: number, selfId?: string | null) {
    setHidden(this.root, !target);
    if (!target) return;
    const disposition = dispositionOf(target);
    setData(this.root, "defeated", target.defeated ? "" : null);
    setData(this.root, "disposition", target.id === selfId ? "self" : disposition);
    setText(this.name, target.name);
    this.rank.show(rankMark(target.rank));
    const level = target.level ?? 0;
    this.level.update(level, disposition === "hostile" || disposition === "neutral" ? levelTone(playerLevel, level) : null);
    // Tapped by someone outside your party: greyed, though you can still help.
    setData(this.root, "tapped", target.tapped && !target.tag?.xp && !target.defeated && disposition !== "player" ? "" : null);
    const shields = target.shields, wreck = disposition === "wreck";
    setHidden(this.shields.root, !shields && !wreck);
    if (shields || wreck) {
      // Bodies need not carry shield data; keep their target frame anchored by an empty bar.
      const value = wreck ? 0 : resourceAt(shields!, now);
      this.shields.update(value, shields?.max ?? 0, wreck ? "Defeated" : undefined);
    }
    const cast = target.cast, enemy = target.enemyId !== undefined ? CONTENT.enemies[target.enemyId] : undefined;
    const move = cast && enemy && enemyAttack(enemy, cast.abilityId);
    this.cast.update(cast ? { label: castName(cast.abilityId), abilityId: cast.abilityId, startAt: cast.startAt, endAt: cast.endAt,
      channel: !!cast.channel, interruptible: move ? move.interruptible : null } : null, now);
    this.statuses.update(target.statuses ?? [], now);
  }
}

/** The player's own charge or channel, over the ability bar. */
export class CastBar {
  readonly root: HTMLElement;
  private readonly label = h("span.cast-name");
  private readonly time = h("span.cast-time");
  private readonly fill = h("i.fill");
  private readonly art = h("span.cast-art");
  private artKey = "";
  constructor() {
    this.root = h("div.cast-bar", { hidden: true }, this.art, h("span.track", null, this.fill), h("div.cast-head", null, this.label, this.time));
  }
  /** `action`: what is under way (a charge, opening a chest, working an interactable) and its span; null hides the bar. */
  update(action: { label: string; startAt: number; endAt: number; kind: "CAST" | "CHANNEL" } | null, now: number) {
    const live = !!action && action.endAt > now;
    setHidden(this.root, !live);
    if (!live) return;
    const abilityId = abilityIdByName[action.label];
    const artKey = `${abilityId ?? ""}:${artVersion()}`;
    if (artKey !== this.artKey) {
      this.artKey = artKey;
      this.art.innerHTML = abilityId ? abilityArtHtml(abilityId) : "";
    }
    setHidden(this.art, !abilityId);
    setText(this.label, action.label);
    setText(this.time, countdown(action.endAt - now));
    const progress = (now - action.startAt) / Math.max(1, action.endAt - action.startAt);
    // A channel drains, a charge fills.
    setFraction(this.fill, "--fill", action.kind === "CHANNEL" ? 1 - progress : progress);
    setData(this.root, "kind", action.kind.toLowerCase());
  }
}

/**
 * The screen's edge in a fight: low shields is one of the two loops, on below `low` of max and off
 * again above `clear`; a hit taken flashes the edge faintly, only a big one (`big` of the shields' max or more) or any
 * that leaves the shields low, never every chip.
 */
export const EDGE = { low: 0.3, clear: 0.6, big: 0.1 } as const;
export class ScreenFeel {
  readonly root = h("div.screen-feel");
  private low = false;
  update(shields: number, max: number) {
    if (max <= 0 || shields <= 0) {
      this.low = false;
    } else {
      const share = shields / max;
      if (share < EDGE.low) this.low = true;
      else if (share > EDGE.clear) this.low = false;
    }
    setData(this.root, "low", this.low ? "" : null);
  }
  /**
   * A hit of `amount` taken, leaving `left` of the shields' `max`, landing in `delay` ms: the edge flashes for 150 ms
   * then if it was big or left them low.
   */
  hit(amount: number, left: number, max: number, delay: number) {
    if (amount < EDGE.big * max && left >= EDGE.low * max) return;
    this.root.animate([{ boxShadow: "inset 0 0 0 0 transparent" }, { boxShadow: "inset 0 0 0 2px var(--hostile)" }, { boxShadow: "inset 0 0 0 0 transparent" }],
      { duration: 150, delay, easing: "ease-out" });
  }
}
