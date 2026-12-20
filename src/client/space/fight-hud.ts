// The ship's self frame shares the captain's top-left slot (or, with centred unit frames, stands left of centre over the
// abilities), at the helm and aboard in the cabin. Enemies wear the shared helm markers' nameplates; only the target has
// corners (target-hud.ts).
import type { DefenseGauge } from "./fight";
import type { SpaceAttack } from "../../shared/protocol/space";
import { setHidden } from "../hud/dom";
import { frameClicks } from "../hud/interaction";
import { levelTag, meterBar, ScreenFeel, TargetCast } from "../hud/units";
import "./fight.css";
import { copyTable } from "../../shared/copy";
import { distanceText } from "../../shared/format";

const FIGHT = copyTable("fight hud", "control", { DEEP_SPACE: "DEEP SPACE" });

/**
 * The way out of the volume the ship is in: the nearest point it must reach, as seen from the ship in the view's
 * frame (`across` to the right, `lift` up, metres; `ahead` the cosine off straight ahead) and `metres` to go.
 */
export interface ExitCue { across: number; lift: number; ahead: number; metres: number }
/** The exit is straight enough ahead (cosine) for its door on the volume's shell to show the way alone. */
const EXIT_AHEAD = 0.94;
interface FightHud {
  identity(name: string, level?: number): void;
  centred(on: boolean): void;
  /** The own ship's gauge and current Deep Space exposure. */
  update(gauge: DefenseGauge | null, deepSpace: boolean): void;
  /** Personal cast cue remains readable even when the caster and its warning volume are off screen. */
  incoming(attack: SpaceAttack | null, name: string, count: number, serverNow: number): void;
  /**
   * The own ship is inside a charging volume, `charge` (0–1) of the way to its discharge, `exit` its nearest way out;
   * null when inside none.
   */
  danger(charge: number | null, exit: ExitCue | null): void;
  /** The ship's Shields took a hit: its gauge flashes. */
  struck(): void;
  /** At the helm the whole HUD shows; aboard, only the ship's frame (no warning or low-Shields feel). */
  show(where: "HELM" | "ABOARD" | null): void;
  dispose(): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent: HTMLElement, text?: string) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
};
/** `selectSelf`: left-clicking the ship's own frame targets the ship, as F1 does. */
export function createFightHud(layer: HTMLElement, selectSelf: () => void): FightHud {
  const root = el("div", "fight-hud", layer);
  const screenFeel = new ScreenFeel();
  root.append(screenFeel.root);
  const panel = el("section", "unit-frame player-frame fh-defense", root);
  frameClicks(panel, (act) => { if (act === "SELECT") selectSelf(); });
  const head = el("div", "unit-head", panel);
  const name = el("strong", "name", head);
  const level = levelTag();
  head.append(level.root);
  const shields = meterBar("shields");
  panel.append(shields.root);
  const deepSpaceStatus = el("div", "fh-deep-space", panel, FIGHT.DEEP_SPACE);
  deepSpaceStatus.hidden = true;
  /** Inside a charging volume the screen's edge burns hostile, brighter as the discharge nears. */
  const danger = el("div", "fh-danger", root);
  danger.hidden = true;
  let shownCharge = -1;
  /** Round the screen's centre, an arrow points the nearest way out of it, with how far that is. */
  const exit = el("div", "fh-exit", root);
  const exitArrow = el("div", "fh-exit-arrow", exit);
  const exitMetres = el("div", "fh-exit-metres", exit);
  exit.hidden = exitArrow.hidden = true;
  let shownTurn = NaN, shownMetres = -1;
  const threat = new TargetCast();
  threat.root.classList.add("fh-cast");
  root.append(threat.root);
  let aboard = false;

  return {
    identity(shipName, shipLevel) {
      name.textContent = shipName;
      level.update(shipLevel ?? 0, null);
    },
    centred(on) { panel.classList.toggle("fh-compact", on); },
    incoming(attack, ability, count, serverNow) {
      // A warning is the enemy's cast at you: it fills until the discharge, and no ship ability interrupts it.
      threat.update(attack ? { label: `${ability || attack.kind}${count > 1 ? ` (+${count - 1})` : ""}`, startAt: attack.startedAt,
        endAt: attack.resolvesAt, channel: false, interruptible: false } : null, serverNow);
    },
    danger(charge, way) {
      const next = charge && charge > 0 ? Math.round(charge * 20) / 20 : -1;
      if (next !== shownCharge) {
        shownCharge = next;
        setHidden(danger, next < 0);
        if (next >= 0) danger.style.setProperty("--charge", String(next));
      }
      // Turned toward the way out as it lies across the screen (straight behind: down, to turn about); straight
      // ahead its door on the shell shows the way, and the arrow gives way to it.
      const metres = way ? Math.ceil(way.metres) : -1;
      const turn = !way || way.ahead > EXIT_AHEAD ? NaN
        : Math.round((Math.abs(way.across) + Math.abs(way.lift) < 1e-3 ? 180 : Math.atan2(way.across, way.lift) * 180 / Math.PI) / 2) * 2;
      setHidden(exit, metres < 0);
      if (metres !== shownMetres) {
        shownMetres = metres;
        if (metres >= 0) exitMetres.textContent = distanceText(metres, "whole");
      }
      if (!Object.is(turn, shownTurn)) {
        shownTurn = turn;
        setHidden(exitArrow, Number.isNaN(turn));
        if (!Number.isNaN(turn)) exitArrow.style.setProperty("--turn", `${turn}deg`);
      }
    },
    update(gauge, deepSpace) {
      panel.hidden = !gauge;
      setHidden(deepSpaceStatus, !gauge || !deepSpace);
      if (gauge?.points) shields.update(gauge.points.value, gauge.points.max);
      else if (gauge) shields.updateShare(gauge.share, "Shields");
      screenFeel.update(aboard ? 0 : gauge?.share ?? 0, aboard ? 0 : 1);
    },
    struck() {
      const node = shields.root;
      node.classList.remove("struck");
      void node.offsetWidth;
      node.classList.add("struck");
    },
    show(where) {
      root.hidden = !where;
      aboard = where === "ABOARD";
      if (where !== "HELM") {
        screenFeel.update(0, 0);
        threat.update(null, 0);
        shownCharge = -1;
        setHidden(danger, true);
        shownMetres = -1;
        shownTurn = NaN;
        setHidden(exit, true);
        setHidden(exitArrow, true);
      }
    },
    dispose() {
      root.remove();
    },
  };
}
