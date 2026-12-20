// The HUD's small pieces: the XP bar, interact prompt, loss panels, log-out countdown and confirm box.
import type { Action } from "../input/bindings";
import { LEVEL_UP } from "../beats";
import { count, CREDITS_WORD, seconds } from "../../shared/format";
import type { ServerEvents } from "../../shared/protocol";
import { copyTable, say, template, type Said } from "../../shared/copy";
import { helmNotice } from "../../shared/refusals";
import { actPicture, showAct, type Act } from "./act";
import { cssZoom, h, setAttr, setData, setFraction, setHidden, setText } from "./dom";
import { salvageDroppedWorth } from "./tooltip";
import { setValue, value } from "./value";

export const CHROME_TEXT = copyTable("hud chrome text", "control", {
  XP_TO_NEXT: template((xp: string, toNext: string, level: number) => `${xp} / ${toNext} XP to Level ${level}`, ["1,200", "3,000", 5]),
  LEVEL: template((level: number) => `Level ${level}`, [5]),
  TOW_HOME: "Tow home", LEAVE_SHIP: "Leave ship",
  LOGGING_OUT_IN: template((time: string) => `Logging out in ${time}`, ["5s"]),
  // The helm's words for a destroyed ship: one wording, so the cover reads as the refusal does.
  SHIP_DISABLED: template(() => helmNotice("DESTROYED"), []),
});

const GAIN_MS = 650, LEVEL_FADE_MS = 1000;
const RESTS_AFTER_MS = 5 * 60_000;

/**
 * The XP bar under the ability bar, a steel-edged box whose fill leads on a diagonal. XP gained flashes where it landed, a gain on a still
 * glowing one widening it; a level reached runs the bar full as the world's light gathers, bursts gold on its peak
 * (LEVEL_UP) and fades to show the new level's start. With no XP for RESTS_AFTER_MS it fades out until pointed at
 * (`data-resting`), the next gain bringing it back.
 */
export class XpBar {
  readonly root: HTMLElement;
  private readonly fill = h("i.fill");
  private readonly gain = h("i.gain");
  private readonly flare = h("i.flare");
  private readonly text = h("span.reading");
  private shown: { level: number; xp: number; fraction: number } | null = null;
  private gainFrom = 0;
  private gainUntil = 0;
  private resting: ReturnType<typeof setTimeout> | undefined;
  constructor() {
    this.root = h("div.xp-bar", null, h("span.frame", null, h("span.track", null, this.fill, this.gain)), h("span.burst", null, this.flare), this.text);
  }
  update(level: number, xp: number, toNext: number | null) {
    const was = this.shown;
    if (was && was.level === level && was.xp === xp) return;
    const fraction = toNext ? Math.min(1, xp / toNext) : 1;
    this.shown = { level, xp, fraction };
    setFraction(this.root, "--fill", fraction);
    setText(this.text, toNext ? say(CHROME_TEXT, "XP_TO_NEXT", count(xp), count(toNext), level + 1) : say(CHROME_TEXT, "LEVEL", level));
    // The first reading is where the captain already stood, not something just earned.
    if (!was) return this.wake();
    if (level > was.level) this.levelled(was.fraction, fraction);
    else if (level === was.level && fraction > was.fraction) this.gained(was.fraction, fraction);
    else return;
    this.wake();
  }
  /** Shows the bar again and starts its time to rest. */
  private wake() {
    setData(this.root, "resting", null);
    clearTimeout(this.resting);
    this.resting = setTimeout(() => setData(this.root, "resting", ""), RESTS_AFTER_MS);
  }
  private gained(from: number, to: number) {
    const now = performance.now();
    if (now >= this.gainUntil) this.gainFrom = from;
    this.gainUntil = now + GAIN_MS;
    setFraction(this.gain, "--from", this.gainFrom);
    setFraction(this.gain, "--to", to);
    for (const glow of this.gain.getAnimations()) glow.cancel();
    this.gain.animate([{ opacity: 1 }, { opacity: 1, offset: 0.15, easing: "ease-out" }, { opacity: 0 }], { duration: GAIN_MS });
  }
  private levelled(from: number, to: number) {
    this.gainUntil = 0;
    for (const glow of this.gain.getAnimations()) glow.cancel();
    const peak = LEVEL_UP.peak * 1000, duration = peak + LEVEL_FADE_MS, at = peak / duration;
    for (const run of [...this.fill.getAnimations(), ...this.flare.getAnimations()]) run.cancel();
    this.fill.animate([
      { clipPath: fillCut(from), easing: "ease-in" },
      { clipPath: fillCut(1), offset: at },
      { clipPath: fillCut(to), offset: at },
      { clipPath: fillCut(to) },
    ], { duration });
    this.flare.animate([{ opacity: 0 }, { opacity: 0, offset: at }, { opacity: 1, offset: at, easing: "ease-in" }, { opacity: 0 }], { duration });
  }
}
/** The XP fill's shape at `fraction`: its leading edge on the diagonal (hud.css `.xp-bar .fill`). */
const fillCut = (fraction: number) =>
  `polygon(0 0, calc(${fraction} * (100% + var(--slant))) 0, calc(${fraction} * (100% + var(--slant)) - var(--slant)) 100%, 0 100%)`;

/** Contextual interact action, greyed when unavailable (still pressable, to hear why); `data-entity` names the thing it works on. */
export class InteractPrompt {
  readonly root: HTMLButtonElement;
  private readonly label = h("span");
  private readonly picture = actPicture();
  constructor(action: Action, onPress: (event: MouseEvent) => void, keyHint: string) {
    this.root = h("button.interact-prompt", { type: "button", hidden: true, onclick: onPress }, h("kbd", { "data-key": action }, keyHint), this.picture, this.label);
  }
  update(shown: { label: string; act: Act; unavailable: boolean } | null, entityId: string | null = null) {
    setHidden(this.root, !shown);
    if (shown) {
      setText(this.label, shown.label);
      showAct(this.picture, shown.act);
    }
    setAttr(this.root, "aria-disabled", String(shown?.unavailable ?? false));
    setData(this.root, "entity", entityId);
  }
}

/** Lost salvage value, or "Lost salvage" for items with no sale value. Hidden when nothing dropped. */
class DroppedRecap {
  // Use red without a minus sign; the label already indicates a loss.
  private readonly worth = value(0, "CREDITS", { state: "risk" });
  private readonly of = h("span", null, ` ${CREDITS_WORD} of`);
  readonly root = h("p.defeat-recap", { hidden: true }, "Lost ", this.worth, this.of, " salvage");
  show(items: Readonly<Record<string, number>> | null) {
    const worth = items && salvageDroppedWorth(items);
    setHidden(this.root, worth === null);
    if (worth === null) return;
    setHidden(this.worth, worth === 0);
    setHidden(this.of, worth === 0);
    setValue(this.worth, worth, { state: "risk" });
  }
}

/** A recovery button naming the interact key that also presses it (game.ts routes the key to `HudApi.recover`). */
const recoveryButton = (label: string, keyHint: string) =>
  h("button.btn.primary", { type: "button" }, h("kbd", { "data-key": "interact" }, keyHint), label);

/** Respawn action and salvage lost outside instances. */
export class DefeatPanel {
  readonly root: HTMLElement;
  private readonly recap = new DroppedRecap();
  private readonly respawn: HTMLButtonElement;
  constructor(onRespawn: () => void, keyHint: string) {
    this.respawn = recoveryButton("Respawn", keyHint);
    this.respawn.onclick = () => { if (!this.respawn.disabled) onRespawn(); };
    this.root = h("div.defeat", { hidden: true }, h("section.panel.defeat-panel", null,
      h("h2", null, "Defeated"),
      this.respawn,
      this.recap.root));
  }
  setPending(pending: boolean) {
    this.respawn.disabled = pending;
    this.respawn.setAttribute("aria-busy", String(pending));
  }
  update(defeated: boolean, dropped: { items: Readonly<Record<string, number>> } | null) {
    setHidden(this.root, !defeated);
    if (!defeated) return;
    this.recap.show(dropped?.items ?? null);
  }
}

export class ShipLossPanel {
  readonly root: HTMLElement;
  private readonly recap = new DroppedRecap();
  private readonly tow: HTMLButtonElement;
  private readonly key: HTMLElement;
  private readonly label: Text;
  constructor(onAct: () => void, keyHint: string) {
    this.tow = recoveryButton(CHROME_TEXT.TOW_HOME, keyHint);
    this.key = this.tow.querySelector("kbd")!;
    this.label = this.tow.lastChild as Text;
    this.tow.onclick = () => { if (!this.tow.disabled) onAct(); };
    this.root = h("div.ship-loss", { hidden: true }, h("section.panel.ship-loss-panel", null,
      h("h2", null, say(CHROME_TEXT, "SHIP_DISABLED")),
      this.tow,
      this.recap.root));
  }
  setPending(pending: boolean) {
    this.tow.disabled = pending;
    this.tow.setAttribute("aria-busy", String(pending));
  }
  show(event: ServerEvents["ship_destroyed"]) {
    this.recap.show(event.items);
  }

  update(until: number | null, action: Said<"control">, keyed: boolean) {
    setHidden(this.root, until === null);
    if (this.label.data !== action) this.label.data = action;
    setHidden(this.key, !keyed);
  }
}

/** The log-out countdown (`logout`): the seconds left, a bar draining over them, and the way to call it off. */
export class LogoutCountdown {
  readonly root: HTMLElement;
  private readonly title = h("h2");
  private readonly fill = h("i.fill");
  private readonly bar = h("div.cast-bar", null, h("span.track", null, this.fill));
  constructor(onCancel: () => void) {
    this.bar.dataset.kind = "channel";
    this.root = h("div.logout-countdown", { hidden: true }, h("section.panel.logout-panel", null,
      this.title,
      h("button.btn.primary", { type: "button", onclick: onCancel }, "Cancel"),
      this.bar));
  }
  /** `ends`: the countdown's end and its whole length, in server milliseconds; null when none runs. */
  update(ends: { endsAt: number; span: number } | null, now: number) {
    const left = ends ? ends.endsAt - now : 0;
    setHidden(this.root, left <= 0);
    if (!ends || left <= 0) return;
    setText(this.title, say(CHROME_TEXT, "LOGGING_OUT_IN", seconds(left / 1000, "up")));
    setFraction(this.fill, "--fill", left / ends.span);
  }
}

/**
 * A confirmation: the thing about to be acted on (an item's picture, then its name in its own tone, an item's rarity or a
 * quest's ochre) and what else follows, the names in `detail.marks` in their tones; the act button says the act.
 */
export interface ConfirmQuestion {
  subject: { icon: HTMLElement | null; text: string; tone: string };
  detail?: { text: string; marks: readonly { text: string; tone: string }[] };
}

/** `text` with each of `marks`, in the order they appear, as a name in its tone. */
function marked({ text, marks }: NonNullable<ConfirmQuestion["detail"]>): (string | HTMLElement)[] {
  const parts: (string | HTMLElement)[] = [];
  let at = 0;
  for (const mark of marks) {
    const found = text.indexOf(mark.text, at);
    parts.push(text.slice(at, found), h("span.name", { "data-tone": mark.tone }, mark.text));
    at = found + mark.text.length;
  }
  parts.push(text.slice(at));
  return parts;
}

/** Screen-centred confirmation card without a backdrop, keeping the game visible. */
export class Confirm {
  readonly root = h("div.panel.confirm", { hidden: true });
  ask({ subject, detail }: ConfirmQuestion, confirmLabel: string, yes: () => void) {
    const accept = h("button.pill.danger", { type: "button", onclick: () => { this.close(); yes(); } }, confirmLabel);
    this.root.replaceChildren(
      ...subject.icon ? [subject.icon] : [],
      h("p.name.confirm-subject", { "data-tone": subject.tone }, subject.text),
      ...detail ? [h("p.confirm-detail", null, ...marked(detail))] : [],
      h("div.confirm-buttons", null, h("button.pill", { type: "button", onclick: () => this.close() }, "Cancel"), accept));
    this.root.hidden = false;
    this.place();
  }
  get open() {
    return !this.root.hidden;
  }
  /** Re-centre each frame while open to account for viewport and interface-scale changes. */
  update() {
    if (this.open) this.place();
  }
  close() {
    this.root.hidden = true;
  }
  /** Position in interface-scaled pixels. */
  private place() {
    const zoom = cssZoom(this.root), width = this.root.offsetWidth, height = this.root.offsetHeight;
    this.root.style.left = `${Math.round((innerWidth / zoom - width) / 2)}px`;
    this.root.style.top = `${Math.round((innerHeight / zoom - height) / 2)}px`;
  }
}
