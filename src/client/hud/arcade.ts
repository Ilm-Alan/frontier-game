// The cabin arcade's game (shared/arcade.ts), played fullscreen at a cabinet in reach (Hud.openArcade): its wheel is
// drawn in 3D by the space scene (space/arcade-stage.ts) from the show this plays, and this lays the cabinet's words
// over it: the game's name, the day's tries and when they come back, the lever and the prize.
// A spin is the server's roll, never the client's: the press pulls the lever and starts the ring turning at once, and
// the shard's answer names the prize, so the ring slows onto one of that prize's rocks (arcadeLanding) and never a
// neighbour's. The shard pays at once, so its chat receipt for the prize waits here until the rock bursts open (or the
// game is left first). While a game is open every other HUD surface but chat stands hidden (arcade.css).
import { copyTable, say, template, type Said } from "../../shared/copy";
import { CONTENT } from "../../shared/content";
import { ARCADE, arcadeGame, arcadeLanding, arcadeWheel, type ArcadeOutcome, type ArcadeView, type ArcadeWedge } from "../../shared/arcade";
import type { CommandResult, ServerEvents } from "../../shared/protocol";
import { arcadeRefusal } from "../../shared/refusals";
import { random } from "../../shared/random";
import type { CueId } from "../../../build/audio/recipes";
import type { ArcadeShow } from "../space/arcade-stage";
import { h, setData, setHidden, setText } from "./dom";
import { value } from "./value";
import "./arcade.css";

const ARCADE_TEXT = copyTable("arcade window", "control", {
  RESET: template((left: string) => `New tries in ${left}`, ["5h 12m"], ["40m"], ["30s"]),
  SPIN: "Spin",
  EXIT: "Exit",
});

/**
 * The spin's pace, seconds and turns: the attract ring drifts at `idle` turns a second; the lever goes down over `pull`
 * and springs back over `release`, the ring speeding up to `top` over `spinUp` from the lever's bottom; once both the
 * spin-up and the shard's answer are in, it slows onto the prize over at least `minTurns` more, easing out (each turn's
 * last stretch the slowest, the pegs ticking ever slower). Stopped, the drill waits `settle`, reaches the rock over
 * `bite` and comes home over `home`; the prize sounds `chime` after the burst and its name shows at `caption`. A lever
 * pulled while a prize is still named hides the name after `leave`, by when arcade.css has faded it out.
 */
const SPIN = {
  idle: 0.012, pull: 0.18, release: 0.45, top: 1.4, spinUp: 0.55, minTurns: 2.2,
  settle: 0.35, bite: 0.9, home: 0.8, chime: 0.55, caption: 1.0, leave: 0.2,
} as const;

export interface ArcadeHost {
  send(op: string, d: unknown): number;
  /** The server clock (ms), which the view's reset time is on. */
  now(): number;
  warn(text: Said<"feedback">): void;
  cue(name: CueId): void;
  /** Whether the bags hold a free slot: a try is refused without one (Arcade.play). */
  bagsFree(): boolean;
  /** The tooltip for a revealed item (null hides it). */
  hover(element: HTMLElement | null, itemId: string | null): void;
  /**
   * The game `game` opened, or none (null): the HUD hides or brings back its other surfaces, chat takes that game's own
   * look (`data-arcade` names the game), and a close gives the keyboard back.
   */
  shown(game: string | null): void;
  /** A receipt the game held back (`holds`), said now that its prize is shown. */
  receipt(op: string, d: unknown): void;
}

/**
 * Where a spin is: the lever pulled, the ring turning (its slowing planned once the answer is in), the drill at the rock,
 * the prize shown. A spin begun while a prize was shown keeps that reveal (`after`: when its rock opened, and which
 * rock), which the stage plays back out as the ring starts.
 */
type Phase =
  | { kind: "IDLE" }
  | { kind: "SPIN"; seq: number; at: number; from: number; outcome: ArcadeOutcome | null; view: ArcadeView | null;
    after: { at: number; wedge: number } | null;
    plan: { at: number; from: number; turns: number; seconds: number; wedge: number } | null }
  | { kind: "DRILL"; at: number; wedge: number; outcome: ArcadeOutcome; view: ArcadeView | null; whirring: boolean }
  | { kind: "OPEN"; at: number; wedge: number; outcome: ArcadeOutcome; chimed: boolean };

/** Ease-out cubic, the ring's slowing: its slope at the start is 3, which matches the spin's speed (`plan`). */
const slowing = (u: number) => 1 - (1 - Math.min(1, u)) ** 3;

/**
 * The ring's slowing from turn `from` at `speed` turns a second onto `landing` (0–1, arcadeLanding): `turns` more
 * (at least `minTurns`) so it stops with `landing` under the drill, over `seconds` that keep its speed at the start.
 */
export function spinPlan(from: number, speed: number, landing: number, minTurns: number): { turns: number; seconds: number } {
  const ahead = ((landing - from) % 1 + 1) % 1;
  const turns = ahead + Math.ceil(minTurns - ahead);
  return { turns, seconds: 3 * turns / speed };
}

export class ArcadePanel {
  readonly root: HTMLElement;
  private readonly title: HTMLElement;
  private readonly spinButton: HTMLButtonElement;
  private readonly prize: HTMLElement;
  private readonly prizeName: HTMLElement;
  private readonly pips: HTMLElement[];
  private readonly reset: HTMLElement;
  /** The last standing the server gave for each game: a game opened again shows it at once while it is still today's. */
  private readonly held = new Map<string, ArcadeView>();
  private game: string | null = null;
  private wheel: ArcadeWedge[] = [];
  private view: ArcadeView | null = null;
  /** The `arcade_open` awaiting the server's standing; 0 when none (a reply acked 0 answers nothing of this game's). */
  private openAsk = 0;
  private phase: Phase = { kind: "IDLE" };
  /** The ring's turn at `turnAt` (performance.now ms), and the show this frame drew. */
  private turn = 0;
  private turnAt = 0;
  private clock = 0;
  private shown: ArcadeShow | null = null;
  private prizeItem: string | null = null;
  /** The tries the pips show: the server's, less a spin pressed and not yet answered. */
  private triesShown = 0;
  /** The shard's receipts for the prize of the spin under way, said once its rock has burst. */
  private receipts: [op: string, d: unknown][] = [];

  constructor(private readonly host: ArcadeHost) {
    this.title = h("h2.arcade-title");
    // The machine's own exit key at the deck's left end, for a mouse and a finger alike (Esc leaves too).
    const exit = h("button.arcade-exit", { type: "button", onclick: () => this.close() }, ARCADE_TEXT.EXIT);
    this.spinButton = h("button.btn.primary.arcade-spin", { type: "button", onclick: () => this.spin() }, ARCADE_TEXT.SPIN);
    this.prizeName = h("span.arcade-prize-name", {
      onpointerenter: () => this.host.hover(this.prizeName, this.prizeItem),
      onpointerleave: () => this.host.hover(null, null),
    });
    this.prize = h("div.arcade-prize", { hidden: true }, this.prizeName);
    this.pips = Array.from({ length: ARCADE.triesPerDay }, () => h("span.arcade-pip"));
    this.reset = h("span.arcade-reset");
    // The exit key and the pips (the day's tries) on the left, the countdown on the right to when they come back.
    const deck = h("div.arcade-deck", null,
      h("div.arcade-stat", null, exit, h("span.arcade-pips", null, ...this.pips)),
      this.spinButton,
      h("div.arcade-stat", null, this.reset));
    this.root = h("div.arcade-stage", { hidden: true }, h("div.arcade-frame", null, this.title, this.prize, deck));
  }

  get open() { return !this.root.hidden; }

  /** What the stage draws this frame: null while no game is open. */
  show(): ArcadeShow | null {
    return this.open ? this.shown : null;
  }

  /** Opens `game`: at once on the standing last held for it today, else on the server's answer. */
  openGame(game: string) {
    const def = arcadeGame(game);
    if (!def || this.game === game) return;
    this.close();
    this.game = game;
    this.wheel = arcadeWheel(def);
    setText(this.title, def.name);
    const held = this.held.get(game);
    this.openAsk = this.host.send("arcade_open", { game });
    if (!this.openAsk) { this.game = null; return; }
    if (held && held.resetsAt > this.host.now()) this.showGame(held);
  }

  /** Leaves the game, or forgets one still waiting on the server; `quiet` when the session ends, as every window then closes unheard. */
  close(quiet = false) {
    const open = this.open;
    this.game = null;
    this.view = null;
    this.openAsk = 0;
    this.phase = { kind: "IDLE" };
    this.shown = null;
    this.release();
    if (!open) return;
    setHidden(this.root, true);
    this.hidePrize();
    this.host.hover(null, null);
    if (!quiet) this.host.cue("ui_close");
    this.host.shown(null);
  }

  /** The cabinet in reach now (the cabin's word): walking away from the one playing closes its game. */
  reach(game: string | null) {
    if (this.game !== null && game !== this.game) this.close();
  }

  /**
   * Whether the game holds server message `op` back from chat: the receipt for the prize of a spin under way (the item
   * into the bags, or the option learned at once when it was not yet known), which the shard paid on the press, is said
   * when the rock bursts (`reveal`) or the game is left first, never while it spins.
   */
  holds(op: string, d: unknown): boolean {
    if (op !== "unlock_earned" && (op !== "item_received" || (d as ServerEvents["item_received"]).source !== "ARCADE")) return false;
    if (this.phase.kind === "IDLE" || (this.phase.kind === "OPEN" && !this.prize.hidden)) return false;
    this.receipts.push([op, d]);
    return true;
  }

  private release() {
    const held = this.receipts;
    this.receipts = [];
    for (const [op, d] of held) this.host.receipt(op, d);
  }

  /** Takes the prize's name away at once: the game left or opened, or the fade a new spin gave it done. */
  private hidePrize() {
    setHidden(this.prize, true);
    setData(this.prize, "leaving", null);
  }

  commandResult(result: CommandResult) {
    if (this.openAsk !== 0 && result.ack === this.openAsk) {
      this.openAsk = 0;
      if (result.status === "REJECTED") {
        this.host.warn(arcadeRefusal(result.reason));
        this.close();
      } else this.showGame(result.arcade as ArcadeView);
      return;
    }
    const phase = this.phase;
    if (phase.kind !== "SPIN" || result.ack !== phase.seq) return;
    if (result.status === "REJECTED") {
      this.host.warn(arcadeRefusal(result.reason));
      this.turn = this.turnNow(this.clock);
      this.turnAt = this.clock;
      this.phase = { kind: "IDLE" };
      this.hidePrize();
      if (this.view) this.standing(this.view);
      return;
    }
    phase.outcome = result.outcome as ArcadeOutcome;
    phase.view = result.arcade as ArcadeView;
  }

  /** Per animation frame (performance.now ms): the spin plays on, the ring ticks past the drill and the reset counts down. */
  tick(now: number) {
    if (!this.open || !this.game) return;
    const last = this.turnNow(this.clock || now);
    this.clock = now;
    this.advance(now);
    const turn = this.turnNow(now);
    // A peg passes the drill: one tick each, however fast the ring turns.
    if (this.phase.kind === "SPIN" && turn > last) {
      for (const wedge of this.wheel) if (Math.floor(turn - wedge.start) > Math.floor(last - wedge.start)) { this.host.cue("arcade_tick"); break; }
    }
    this.shown = this.showAt(now, turn);
    if (this.view) setText(this.reset, resetText(this.triesShown, this.view.resetsAt - this.host.now()));
  }

  private showGame(view: ArcadeView) {
    const opening = !this.open;
    this.standing(view);
    if (!opening) return;
    this.turnAt = this.clock;
    this.hidePrize();
    setHidden(this.root, false);
    this.host.cue("ui_open");
    this.host.shown(view.game);
  }

  /** The tries as `view` has them; spent, the lever stands disabled. */
  private standing(view: ArcadeView, triesLeft = view.triesLeft) {
    this.view = view;
    this.held.set(view.game, view);
    this.triesShown = triesLeft;
    this.pips.forEach((pip, index) => setData(pip, "spent", index >= triesLeft ? "" : null));
    this.syncSpin();
  }

  private syncSpin() {
    const busy = this.phase.kind === "SPIN" || this.phase.kind === "DRILL";
    this.spinButton.disabled = busy || this.triesShown <= 0;
    setData(this.root, "spent", this.triesShown > 0 ? null : "");
    setData(this.root, "busy", busy ? "" : null);
  }

  /** The lever pulled: refused on the press where the server would refuse it, else the ring starts at once and the shard rolls. */
  private spin() {
    const view = this.view, game = this.game;
    if (!view || !game || this.phase.kind === "SPIN" || this.phase.kind === "DRILL") return;
    if (view.triesLeft <= 0) return this.host.warn(arcadeRefusal("NO_TRIES"));
    if (!this.host.bagsFree()) return this.host.warn(arcadeRefusal("BAGS_FULL"));
    const seq = this.host.send("arcade_play", { game });
    if (!seq) return;
    this.host.cue("arcade_lever");
    this.release();
    const from = this.turnNow(this.clock), last = this.phase;
    const after = last.kind === "OPEN" ? { at: last.at, wedge: last.wedge } : null;
    this.phase = { kind: "SPIN", seq, at: this.clock, from, after, outcome: null, view: null, plan: null };
    this.standing(view, view.triesLeft - 1);
    this.host.hover(null, null);
    setData(this.prize, "leaving", this.prize.hidden ? null : "");
  }

  /** Moves the spin on: plans the slowing once the ring is up to speed and the answer is in, drills the stopped rock, opens it. */
  private advance(now: number) {
    const phase = this.phase;
    if (phase.kind === "SPIN") {
      if (!this.prize.hidden && now >= phase.at + SPIN.leave * 1000) this.hidePrize();
      const upAt = phase.at + (SPIN.pull + SPIN.spinUp) * 1000;
      if (!phase.plan && phase.outcome && now >= upAt) {
        const from = this.turnNow(upAt), landing = arcadeLanding(this.wheel, phase.outcome.prize, random(`arcade:${phase.seq}`));
        const { turns, seconds } = spinPlan(from, SPIN.top, landing, SPIN.minTurns);
        phase.plan = { at: upAt, from, turns, seconds, wedge: this.wheel.findIndex(wedge => landing >= wedge.start && landing < wedge.start + wedge.span) };
      }
      const plan = phase.plan;
      if (plan && now >= plan.at + plan.seconds * 1000) {
        this.turn = plan.from + plan.turns;
        this.turnAt = now;
        this.phase = { kind: "DRILL", at: now, wedge: plan.wedge, outcome: phase.outcome!, view: phase.view, whirring: false };
      }
    } else if (phase.kind === "DRILL") {
      const t = (now - phase.at) / 1000;
      if (t >= SPIN.settle && !phase.whirring) {
        phase.whirring = true;
        this.host.cue("arcade_drill");
      }
      if (t >= SPIN.settle + SPIN.bite) {
        this.phase = { kind: "OPEN", at: now, wedge: phase.wedge, outcome: phase.outcome, chimed: false };
        this.host.cue("rock_break");
        // The shard's standing is taken once the rock has burst.
        if (phase.view) this.standing(phase.view);
        else this.syncSpin();
      }
    } else if (phase.kind === "OPEN") {
      const age = (now - phase.at) / 1000;
      if (!phase.chimed && age >= SPIN.chime) {
        phase.chimed = true;
        const outcome = phase.outcome, item = outcome.kind === "ITEM" ? CONTENT.items[outcome.itemId] : undefined;
        if (item?.kind === "HULL") this.host.cue("arcade_jackpot");
        else if (item) this.host.cue("hold_sold");
        else if (outcome.kind === "CREDITS") this.host.cue("vendor_coin");
      }
      if (age >= SPIN.caption && this.prize.hidden) this.reveal(phase.outcome);
    }
  }

  /** The ring's turn at `now`: drifting while idle, speeding up then slowing through a spin, still once stopped. */
  private turnNow(now: number): number {
    const phase = this.phase;
    if (phase.kind !== "SPIN") return phase.kind === "IDLE" ? this.turn + SPIN.idle * Math.max(0, now - this.turnAt) / 1000 : this.turn;
    if (phase.plan && now >= phase.plan.at) return phase.plan.from + phase.plan.turns * slowing((now - phase.plan.at) / 1000 / phase.plan.seconds);
    const t = Math.max(0, (now - phase.at) / 1000 - SPIN.pull);
    const up = Math.min(t, SPIN.spinUp);
    return phase.from + SPIN.top * (up * up / (2 * SPIN.spinUp) + Math.max(0, t - SPIN.spinUp));
  }

  private showAt(now: number, turn: number): ArcadeShow {
    const phase = this.phase, game = this.game!;
    const since = phase.kind === "IDLE" ? Infinity : (now - phase.at) / 1000;
    const lever = phase.kind !== "SPIN" ? 0 : since < SPIN.pull ? since / SPIN.pull : Math.max(0, 1 - (since - SPIN.pull) / SPIN.release);
    // The drill comes home from an opened rock, through a new spin begun before it is back.
    const after = phase.kind === "SPIN" ? phase.after : null;
    const open = phase.kind === "OPEN" ? since : after ? (now - after.at) / 1000 : null;
    let drill = 0, whirl = 0;
    if (phase.kind === "DRILL") {
      const t = Math.max(0, since - SPIN.settle);
      drill = Math.min(1, t / SPIN.bite) ** 2;
      whirl = Math.min(1, t / 0.3);
    } else if (open !== null) {
      drill = Math.max(0, 1 - open / SPIN.home);
      whirl = drill;
    }
    return {
      game, mode: phase.kind, turn, lever, drill, whirl,
      opened: phase.kind === "OPEN" ? { wedge: phase.wedge, age: since } : null,
      returning: after ? { wedge: after.wedge, age: open!, since } : null,
    };
  }

  /** What the rock held, named under the prize at centre stage: the item or the credits won. */
  private reveal(outcome: ArcadeOutcome) {
    const item = outcome.kind === "ITEM" ? CONTENT.items[outcome.itemId] : undefined;
    this.prizeItem = item?.id ?? null;
    setData(this.prize, "kind", item?.kind === "HULL" ? "jackpot" : outcome.kind.toLowerCase());
    if (outcome.kind === "CREDITS") this.prizeName.replaceChildren(value(outcome.credits, "CREDITS"));
    else setText(this.prizeName, item?.name ?? "");
    setHidden(this.prize, false);
    this.release();
  }
}

/** The countdown to the next tries, once one is spent: with every try still in hand nothing is coming back. */
export function resetText(triesLeft: number, ms: number): string {
  return triesLeft < ARCADE.triesPerDay ? say(ARCADE_TEXT, "RESET", resetLeft(ms)) : "";
}

/** "5h 12m", "40m", "30s": the time to the next tries, as clocks in the HUD write it. */
function resetLeft(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000)), hours = Math.floor(s / 3600), minutes = Math.floor(s % 3600 / 60);
  return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m` : `${s}s`;
}
