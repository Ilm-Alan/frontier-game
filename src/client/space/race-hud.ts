// Helm race telemetry and course briefings. The briefing card stands at the top of the right rail while a beacon is in
// reach (hud/layout.ts): information only, no action and no close; Interact's prompt starts and leaves races.
import type { RaceMedal } from "../../shared/protocol";
import type { Race } from "../../shared/race";
import { markSvg } from "../hud/marks";
import { symbolFor } from "../hud/symbols";
import { value } from "../hud/value";
import { setHidden, setText } from "../hud/dom";
import { windowFrame } from "../hud/window-frame";
import { raceClock } from "../../shared/format";
import { copyTable } from "../../shared/copy";
import { medalName } from "./race";
import "./race.css";

const RACE_CARD = copyTable("race card", "control", {
  PERSONAL_BEST: "Personal best", FINISH: "Finish",
  /** An unset clock in a best time's shape. */
  EMPTY_CLOCK: "-:--.---",
});

interface RaceHudFrame {
  /** The run's clock, under the heading tape; `armed` until the first physical start-ring crossing. */
  run: { clock: string; armed: boolean } | null;
}
interface RaceHud {
  update(frame: RaceHudFrame): void;
  /** Gate `gate` crossed: its split against the best (null: no best to beat) and the clock there. */
  flash(gate: string, clock: string, split: { text: string; tone: "AHEAD" | "BEHIND" | "LEVEL" } | null): void;
  /** Shows a course briefing (null hides it). The card has no close of its own: its owner opens it in a beacon's reach and closes it out of reach. */
  browse(race: Race | null, best?: number | null): void;
  readonly browseOpen: boolean;
  show(on: boolean): void;
  dispose(): void;
}

/** How long a gate's split stays up, ms. */
const SPLIT_MS = 2200;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: HTMLElement, text?: string) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  parent?.append(node);
  return node;
};
/** A medal's mark (hud/marks.ts), or the empty disc where one would hang. */
export function medalPip(parent: HTMLElement, medal: RaceMedal | null) {
  const pip = el("span", "rc-medal", parent);
  pip.dataset.medal = medal ?? "NONE";
  pip.innerHTML = markSvg(symbolFor("race", medal ?? "NONE").mark);
  return pip;
}

export function createRaceHud(layer: HTMLElement): RaceHud {
  const root = el("div", "space-hud space-race", layer);
  root.hidden = true;

  // The running clock stands where a gate's split flashes (hud/layout.css), and gives that place to the flash while it shows.
  const panel = el("div", "rc-run", root);
  const runClock = el("div", "rc-run-clock", panel);

  const flashNode = el("div", "rc-flash", root);
  const flashGate = el("div", "rc-flash-gate", flashNode);
  const flashSplit = el("div", "rc-flash-split", flashNode);
  let flashTimer = 0;

  // Dressed as a window (title strip, panel material) but not one: it shares no place and has no close.
  const card = windowFrame({ name: "rc-card", title: "", place: "own", headClass: "rc-card-header", headingClass: "rc-card-title" });
  const cardNode = card.root;
  root.append(cardNode);
  const openCard = (title: string) => {
    clearTimeout(flashTimer);
    flashNode.classList.remove("shown");
    delete panel.dataset.flash;
    cardNode.hidden = false;
    cardNode.querySelectorAll(":scope > .hud-panel-body").forEach(node => node.remove());
    card.setTitle(title);
    const body = el("div", "hud-panel-body rc-card-body", cardNode);
    body.dataset.scroll = "";
    return body;
  };
  /** Credits in the ladder's credit column, XP in its XP column. */
  const currencyReward = (parent: HTMLElement, amount: number, unit: "CREDITS" | "XP", gain = false) => {
    const slot = el("div", `rc-card-reward ${unit === "CREDITS" ? "rc-credits" : "rc-xp"}`, parent);
    el("span", "rc-reward-label", slot).append(value(amount, unit, gain ? { state: "gain" } : {}));
    return slot;
  };

  return {
    update(frame) {
      setHidden(panel, !frame.run);
      if (frame.run) {
        setText(runClock, frame.run.clock);
        runClock.classList.toggle("armed", frame.run.armed);
      }
    },
    flash(gate, clock, split) {
      flashGate.textContent = `${gate}  ${clock}`;
      flashSplit.textContent = split?.text ?? "";
      flashNode.dataset.tone = split?.tone ?? "NONE";
      flashNode.classList.remove("shown");
      void flashNode.offsetWidth;
      flashNode.classList.add("shown");
      panel.dataset.flash = "";
      clearTimeout(flashTimer);
      flashTimer = window.setTimeout(() => {
        flashNode.classList.remove("shown");
        delete panel.dataset.flash;
      }, SPLIT_MS);
    },
    browse(race, best = null) {
      if (!race) {
        cardNode.hidden = true;
        return;
      }
      const body = openCard(race.name);
      // One grid for every row (subgrid), so the best time, the finish pay and each medal's bonus share columns.
      const ladder = el("div", "rc-targets", body);
      const record = el("div", "rc-row rc-personal-best", ladder);
      el("span", "rc-label", record, RACE_CARD.PERSONAL_BEST);
      el("strong", "rc-best-time", record, best === null ? RACE_CARD.EMPTY_CLOCK : raceClock(best, 3));
      const payout = el("div", "rc-row rc-finish", ladder);
      el("span", "rc-label", payout, RACE_CARD.FINISH);
      currencyReward(payout, race.credits, "CREDITS");
      currencyReward(payout, race.xp, "XP");
      for (const medal of ["GOLD", "SILVER", "BRONZE"] as const) {
        const target = el("div", "rc-row rc-target rc-well", ladder);
        target.dataset.medal = medal;
        const milestoneEarned = best !== null && best <= race.medals[medal.toLowerCase() as keyof Race["medals"]] * 1000;
        target.dataset.earned = String(milestoneEarned);
        medalPip(target, medal);
        el("span", "rc-target-name", target, medalName(medal));
        const check = el("span", "rc-target-check", target);
        if (milestoneEarned) check.innerHTML = markSvg("check");
        el("strong", "rc-target-time", target, raceClock(race.medals[medal.toLowerCase() as keyof Race["medals"]] * 1000));
        const bonus = race.bonuses[medal.toLowerCase() as keyof Race["bonuses"]];
        currencyReward(target, bonus.credits, "CREDITS", true);
        currencyReward(target, bonus.xp, "XP", true);
      }
    },
    get browseOpen() {
      return !cardNode.hidden;
    },
    show(on) {
      setHidden(root, !on);
    },
    dispose() {
      clearTimeout(flashTimer);
      root.remove();
    },
  };
}
