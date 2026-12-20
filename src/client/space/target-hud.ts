// Helm targets share the ground frame grammar, to the right of self. The target's ring marks it in the world; outside
// the guns' arc the turn cue's chevron sits off the nose the way to turn, further out the more turn is left.
// Bottom-centre tiles fire the guns or ship abilities, each its painting, its tooltip naming it, its key red while the
// target is beyond its reach.
import type { AbilitySlotView } from "../../shared/protocol";
import { SHIP_ABILITIES } from "../../shared/ship-abilities";
import { countdown } from "../../shared/format";
import { SWEEP_ONLY_MS } from "../hud/cooldown";
import { ArcPages, barRows, createBarSlot, outOfReach, rangeState, showBarRows } from "../hud/bar-slot";
import { artVersion, iconArtHtml } from "../hud/art";
import { h, setData, setFraction, setHidden, setStyle, setText } from "../hud/dom";
import { holdInspectable, shipAbilityTip, type Tip } from "../hud/tooltip";
import { levelTag, levelTone, meterBar, rankMarkElement } from "../hud/units";
import type { RankStar } from "../hud/marks";
import { FLIGHT_ABILITY_ACTIONS, keyHint } from "../input/bindings";
import { copyTable, say, template } from "../../shared/copy";

const TARGET_HUD = copyTable("target hud", "control", {
  EMPTY: template((slot: number) => `Empty ship ability ${slot}`, [1]),
});

/** One bar on the target frame: Shields or a rock's health; `share` 0–1. */
export interface TargetBar { label: string; share: number; kind: "shields" | "health" }
/** The selected target as the frame shows it. */
export interface TargetView {
  name: string;
  level?: number;
  /** An elite or boss enemy's star before its name, as its plate wears it. */
  star: RankStar | null;
  disposition: "hostile" | "neutral" | "player" | "self";
  /** Tapped by a pilot outside your party: greyed; you can still help, its salvage isn't yours. */
  tapped: boolean;
  bars: readonly TargetBar[];
  /** Metres from the ship to its edge when the bar's abilities can take it (an enemy or a rock), else null. */
  gap: number | null;
  /** Projected target bounds (CSS px, half-size), null when it is behind the camera. */
  bounds: { x: number; y: number; size: number } | null;
  /**
   * Outside the guns' arc: where the nose points (CSS px, unclamped, so off screen when the view looks away), the way it
   * turns to the target on screen (radians, 0 to the right, clockwise) and the share of the turn left past the arc's
   * edge (0–1); null inside it.
   */
  turn: { x: number; y: number; angle: number; share: number } | null;
}
interface TargetHudHandlers {
  ability(slot: number): void;
  /** The pointer is over `element` with `tip`, or left it (null). */
  hover(element: HTMLElement | null, tip: Tip | null): void;
  /** Open the selected other pilot's menu at a viewport point. */
  menu?(point: { x: number; y: number }): void;
}
interface TargetHud {
  /** The target (null: none), the bar's abilities and the guns' state, at server ms `now`. */
  update(target: TargetView | null, abilities: readonly AbilitySlotView[], gunsOn: boolean, now: number, playerLevel: number): void;
  /** A refused action: the corresponding tile shakes once. */
  deny(slot: number): void;
  /** The tile was pressed: it dips at once, whatever the server later says. */
  pressed(slot: number): void;
  show(on: boolean): void;
  dispose(): void;
}

interface Tile { root: HTMLButtonElement; count: HTMLElement; slot: number; ability: AbilitySlotView | undefined }
/** The turn cue's chevron: its distance off the nose (CSS px) at the arc's edge and dead astern, and its glide (s). */
const TURN_CUE = { near: 20, far: 110, glide: 0.12 };

export function createTargetHud(layer: HTMLElement, handlers: TargetHudHandlers): TargetHud {
  // Frames join the HUD grid; world cues keep viewport coordinates above ordinary windows.
  const host = h("div.ground-hud.space-target");
  host.dataset.shown = "";
  layer.append(host);

  const name = h("strong.name"), level = levelTag(), star = rankMarkElement();
  const bars = h("div.space-target-bars");
  const frame = h("section.unit-frame.target-frame.space-target-frame", { hidden: true },
    h("div.unit-head", null, star.root, name, level.root), bars);
  const brackets = h("div.space-target-brackets", { hidden: true });
  brackets.innerHTML = `<svg viewBox="-1 -1 2 2"><path d="M-.65-1H-1V-.65M.65-1H1V-.65M1 .65V1H.65M-.65 1H-1V.65"/></svg>`;
  const cue = h("div.space-arc-cue", { hidden: true });
  const rowsHost = h("div.bar-row");
  let rows: HTMLElement[] = [];
  // Played by touch, an arc round the right thumb's corner, a page at a time (ArcPages).
  let shownSlots: readonly (AbilitySlotView | undefined)[] = [];
  const pages = new ArcPages(drawTiles);
  const bar = h("div.hud-bar.space-bar", null, rowsHost, pages.button);
  const world = h("div.sh-markers.space-target-world", null, brackets, cue);
  document.body.append(world);
  host.append(frame, bar);

  let meters: ReturnType<typeof meterBar>[] = [];
  let shownBars = "", shownTiles = "";
  let views: Tile[] = [];
  let disposition: TargetView["disposition"] | null = null;
  /** The chevron as drawn (radians, share of turn left) and when (s, page clock); -1 while hidden, so it appears in place. */
  let cueAngle = 0, cueShare = 0, cueAt = -1;
  frame.addEventListener("contextmenu", event => {
    event.preventDefault();
    if (disposition === "player") handlers.menu?.({ x: event.clientX, y: event.clientY });
  });

  function tile(slot: number, label: string, key: string, press: () => void, ability?: AbilitySlotView): Tile {
    const kind = ability?.kind;
    const { root, art, count, key: hint } = createBarSlot({ "data-name": label, disabled: !kind, onclick: press });
    const view: Tile = { root, count, slot, ability };
    root.classList.add("space-tile");
    setText(hint, key);
    art.innerHTML = kind ? iconArtHtml(SHIP_ABILITIES[kind].icon) : "";
    // A finger's press is the tile's press: its tip is the finger's hold (hud/tooltip.ts), the pointer's a rest over it.
    const show = () => { if (view.ability) handlers.hover(root, shipAbilityTip(view.ability)); };
    const hide = () => handlers.hover(null, null);
    root.addEventListener("pointerenter", event => { if (event.pointerType !== "touch") show(); });
    root.addEventListener("pointerleave", event => { if (event.pointerType !== "touch") hide(); });
    holdInspectable(root, show, hide);
    return view;
  }
  function drawTiles() {
    showBarRows(rows, shownSlots, false, pages.show(views.map(view => view.root), shownSlots));
  }
  /** Tiles are rebuilt for what they show (the slot's ability, kind and name, the keys, the art), never for numbers alone. */
  function buildTiles(abilities: readonly AbilitySlotView[]) {
    const key = `${artVersion()}|${FLIGHT_ABILITY_ACTIONS.map(keyHint).join(",")}|${abilities.map(a => `${a.slot}:${a.abilityId}:${a.kind}:${a.name}`).join(",")}`;
    if (key === shownTiles) return;
    shownTiles = key;
    if (views.length) handlers.hover(null, null);
    shownSlots = FLIGHT_ABILITY_ACTIONS.map((_, index) => abilities.find(a => a.slot === index + 1));
    views = FLIGHT_ABILITY_ACTIONS.map((action, index) => {
      const slot = index + 1, ability = shownSlots[index];
      return tile(slot, ability?.name ?? say(TARGET_HUD, "EMPTY", slot), keyHint(action),
        () => handlers.ability(slot), ability);
    });
    rows = barRows(views.map(v => v.root));
    rowsHost.replaceChildren(...[...rows].reverse());
    drawTiles();
  }

  return {
    update(target, abilities, gunsOn, now, playerLevel) {
      buildTiles(abilities);
      for (const view of views) {
        const a = view.ability = abilities.find(s => s.slot === view.slot);
        // Only a hostile ability's reach is the target's gap; a friendly one lands on yourself without a friend in reach.
        rangeState(view.root, a?.target === "HOSTILE" && outOfReach(a.range ?? 0, target?.gap ?? null));
        if (a?.kind === "GUNS") {
          // As the ground's auto: the cyan ring while it runs at a target, the key red past its reach.
          setData(view.root, "state", gunsOn ? "firing" : null);
          continue;
        }
        const left = a ? a.readyAt - now : 0;
        setFraction(view.root, "--sweep", a && left > 0 ? left / Math.max(1, a.cooldownMs) : 0);
        setText(view.count, a && left > SWEEP_ONLY_MS ? countdown(left) : "");
        setData(view.root, "state", a && left > 0 ? "waiting" : null);
      }

      disposition = target?.disposition ?? null;
      setHidden(frame, !target);
      setHidden(brackets, !target?.bounds);
      setHidden(cue, !target?.turn);
      if (!target?.turn) cueAt = -1;
      if (!target) return;
      setData(frame, "disposition", target.disposition);
      setData(frame, "tapped", target.tapped ? "" : null);
      setData(brackets, "tapped", target.tapped ? "" : null);
      setData(cue, "tapped", target.tapped ? "" : null);
      setText(name, target.name);
      star.show(target.star);
      level.update(target.level ?? 0, target.disposition === "hostile" || target.disposition === "neutral"
        ? levelTone(playerLevel, target.level ?? 0) : null);
      const kinds = target.bars.map(b => `${b.kind}:${b.label}`).join("|");
      if (kinds !== shownBars) {
        shownBars = kinds;
        meters = target.bars.map(b => meterBar(b.kind));
        bars.replaceChildren(...meters.map(m => m.root));
      }
      target.bars.forEach((b, i) => meters[i]!.updateShare(b.share, b.label[0]! + b.label.slice(1).toLowerCase()));
      if (target.bounds) {
        setStyle(brackets, "transform", `translate(${target.bounds.x}px, ${target.bounds.y}px)`);
        setStyle(brackets, "--size", `${target.bounds.size}px`);
        setData(brackets, "disposition", target.disposition);
      }
      if (target.turn) {
        // The chevron glides to its way and reach rather than snapping as the target swings past; it appears in place.
        const t = performance.now() / 1000, k = cueAt < 0 ? 1 : 1 - Math.exp(-(t - cueAt) / TURN_CUE.glide);
        cueAngle += Math.atan2(Math.sin(target.turn.angle - cueAngle), Math.cos(target.turn.angle - cueAngle)) * k;
        cueShare += (target.turn.share - cueShare) * k;
        cueAt = t;
        const reach = TURN_CUE.near + (TURN_CUE.far - TURN_CUE.near) * cueShare;
        setStyle(cue, "transform", `translate(${target.turn.x}px, ${target.turn.y}px) rotate(${cueAngle}rad) translateX(${reach}px)`);
        setData(cue, "disposition", target.disposition);
      }
    },
    deny(slot) {
      views.find(v => v.slot === slot)?.root.animate([{ translate: "0" }, { translate: "-3px" }, { translate: "3px" }, { translate: "0" }], { duration: 140 });
    },
    pressed(slot) {
      views.find(v => v.slot === slot)?.root.animate([{ scale: "0.94" }, { scale: "1" }], { duration: 120, easing: "ease-out" });
    },
    show(on) {
      setData(host, "shown", on ? "" : null);
      setHidden(world, !on);
    },
    dispose() {
      world.remove();
      host.remove();
    },
  };
}
