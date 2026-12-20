// Pay Dirt at its cabinet (shared/paydirt.ts is the game, hud/paydirt-screen.ts its picture): played fullscreen on the
// cabinet's own screen, a canvas scaled by a whole number so every pixel stays square, behind glass with a tube's
// scanlines and glow (paydirt.css). Everything the cabinet says is lettered on that screen, as a 1982 board's was. With
// no run on it plays its attract mode: its title, how to play, the diggers and a demo dig, round and round, the day's
// tries along the bottom row. A run ends on its score and prize. Nothing of the cabin arcade's (the title over it, the
// crimson deck, the Start key) stands round it. The arrows or WASD dig, Space works the cable and starts a run; by touch
// a stick and a button stand over the screen's corners. Esc or the cabinet's own exit key leaves, and chat stays,
// lettered in the cabinet's font: on the screen's bottom rows, or on a panel beside it where the window is wide.
//
// The shard begins every run (server/system/arcade.ts): a prize run while a try is left, which it spends, else a run
// for the score alone. It plays the run's keys back for the score as it ends, so the cabinet sends its keys and never
// its score. Leaving in the middle of a run ends it there.
import { copyTable, say, template, type Said } from "../../shared/copy";
import { CONTENT } from "../../shared/content";
import { arcadeGame, arcadeTier, type ArcadeOutcome, type ArcadeView } from "../../shared/arcade";
import { digSeed, KEY, newPayDirt, PD, recordKeys, stepPayDirt, type PayDirt } from "../../shared/paydirt";
import type { CommandResult, ServerEvents } from "../../shared/protocol";
import { arcadeRefusal } from "../../shared/refusals";
import type { ArcadeHost } from "./arcade";
import { resetText } from "./arcade";
import { cssZoom, h, screenRect, setHidden } from "./dom";
import { onTouchMode, touchMode } from "../input/touch-mode";
import { GLYPH } from "../../shared/paydirt-art";
import { CHAT_FOOT, createPayDirtScreen, SCREEN, type PayDirtCaption, type PayDirtFoot } from "../../shared/paydirt-screen";
import { createPayDirtSound, type ChipOut } from "./paydirt-sound";
import "./paydirt.css";

const TEXT = copyTable("pay dirt window", "control", {
  SCORE: "Score", BEST: "Best", DIG: "Dig", AIR: "Air", READY: "Ready!", HOME: "Pay Dirt!",
  HOW: "How to play",
  KEYS: "Arrow keys dig and Space fires the cable",
  TOUCH_KEYS: "Stick digs and the button fires the cable",
  GOAL: "Carry the strongbox up to the lander",
  AIR_OUT: "Get home before your air runs out",
  DIGGERS: "The diggers",
  CABLE: "Fire the cable at a digger till it bursts",
  CUTTER: "Cutters shoot flame along a tunnel",
  ROCK: "Dig under a rock to drop it on them",
  PRESS: "Press Space",
  PRESS_TOUCH: "Press the button",
  NO_PRIZE: "Free play - no prize",
  TRIES: template((tries: number) => `Tries left ${tries}`, [2], [0]),
  OVER: "Game over",
  RESULT: template((score: number) => `Score ${score}`, [12340], [0]),
  NEW_BEST: "A new best!",
  CREDITS: template((credits: number) => `${credits} credits`, [24]),
  EXIT: "Exit",
});

/** The cabinet's keys, by `KeyboardEvent.code`: fixed, as a cabinet's stick and button are. */
const KEYS: Readonly<Record<string, number>> = {
  ArrowUp: KEY.up, KeyW: KEY.up, ArrowDown: KEY.down, KeyS: KEY.down, ArrowLeft: KEY.left, KeyA: KEY.left,
  ArrowRight: KEY.right, KeyD: KEY.right, Space: KEY.fire, KeyX: KEY.fire, KeyJ: KEY.fire,
};
/** The most ticks one frame steps: a tab left and come back to picks the run up where it was, never fast-forwards it. */
const CATCH_UP = 4;
/** Seconds the last picture of a run holds before its prize is named. */
const REVEAL = 1.2;

/**
 * The demo dig on the cabinet's own ground (the one its model shows on its glass, build/decor/paydirt.ts), never the
 * day's: down the lander's shaft, west to a mole's pocket and the cable on it till it bursts, down again and east under a
 * boulder, which drops, and on until a mole catches him. Each step a key held for so many ticks.
 */
const DEMO_SEED = digSeed("PAY_DIRT", 20_000);
const DEMO_KEYS = ([
  [PD.ready + 2, 0], [48, KEY.down], [125, KEY.left], [2, 0], [33, KEY.fire],
  [6, 0], [6, KEY.fire], [6, 0], [6, KEY.fire], [6, 0], [6, KEY.fire], [6, 0], [6, KEY.fire], [10, 0],
  [48, KEY.down], [150, KEY.right], [30, KEY.fire], [248, 0],
] as const).flatMap(([ticks, held]) => Array<number>(ticks).fill(held));
/**
 * The attract mode's round, in seconds from its start: the title page, how to play, the diggers, then the demo dig as
 * long as its keys and a second's hold on its end. A page's lines come on one at a time, `line` seconds apart.
 */
const ATTRACT = { howTo: 7, diggers: 15, demo: 23, line: 0.6 } as const;
const ROUND = ATTRACT.demo + DEMO_KEYS.length / PD.hz + 1;
/** Screen px between the cabinet's frame and what stands beside it: the exit key, and chat's panel. */
const GAP = 12;

export interface PayDirtHost extends ArcadeHost {
  /** The game's effects bus, for the cabinet's own chip (null before the player's first press unlocks sound). */
  chip(): ChipOut | null;
}

type Phase =
  /** No run on: the attract mode, its round begun at `from` (ms; null until its first frame). */
  | { kind: "ATTRACT"; from: number | null }
  /** `arcade_start` asked: the run begins on its answer. */
  | { kind: "STARTING"; seq: number }
  | { kind: "RUN"; prize: boolean }
  /** The run ended and its keys are with the shard: `at` is when it ended, `answer` what came back. */
  | { kind: "OVER"; prize: boolean; seq: number; at: number; score: number; best: number; answer: { score: number; outcome: ArcadeOutcome | null } | null; shown: boolean };

export class PayDirtPanel {
  readonly root: HTMLElement;
  private readonly cabinet: HTMLElement;
  private readonly glass: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  /** The tube's glow: the same picture again, blurred and laid over it (paydirt.css). */
  private readonly bloom: HTMLCanvasElement;
  private readonly exit: HTMLElement;
  private readonly screen = createPayDirtScreen({ score: TEXT.SCORE, best: TEXT.BEST, dig: TEXT.DIG, air: TEXT.AIR, ready: TEXT.READY, home: TEXT.HOME });
  private readonly sound: ReturnType<typeof createPayDirtSound>;
  /** The canvases' own picture and its pixels, made at the first draw. */
  private image: { data: ImageData; pixels: Uint32Array; to: CanvasRenderingContext2D; glow: CanvasRenderingContext2D } | null = null;
  private readonly held = new Map<string, ArcadeView>();
  private game: string | null = null;
  private view: ArcadeView | null = null;
  private openAsk = 0;
  private phase: Phase = { kind: "ATTRACT", from: null };
  /** The run on the screen, the day's ground untouched until one starts. */
  private run: PayDirt | null = null;
  /** The attract mode's demo dig, and how many of its keys it has played. */
  private demo: { game: PayDirt; ticks: number } | null = null;
  private keys = recordKeys();
  private down = 0;
  private clock = 0;
  private owed = 0;
  private receipts: [op: string, d: unknown][] = [];

  constructor(private readonly host: PayDirtHost) {
    this.sound = createPayDirtSound(() => host.chip());
    // The cabinet's own exit key, on desktop and by touch alike (Esc leaves too).
    this.exit = h("button.paydirt-exit", { type: "button", onclick: () => this.close() }, TEXT.EXIT);
    this.canvas = h("canvas.paydirt-screen", { width: SCREEN.width, height: SCREEN.height });
    this.bloom = h("canvas.paydirt-bloom", { width: SCREEN.width, height: SCREEN.height });
    this.glass = h("div.paydirt-glass", null, this.canvas, this.bloom);
    this.cabinet = h("div.paydirt-cabinet", null, this.glass);
    // The cabinet's stick and button for a hand on the glass (shown by touch alone: paydirt.css).
    const pad = (bit: number, name: string) => {
      const hold = (down: boolean) => (event: Event) => { event.preventDefault(); this.press(bit, down, false); };
      return h(`button.paydirt-key.paydirt-key-${name}`, {
        type: "button", onpointerdown: hold(true), onpointerup: hold(false), onpointercancel: hold(false), onpointerleave: hold(false),
        oncontextmenu: (event: Event) => event.preventDefault(),
      });
    };
    this.root = h("div.arcade-stage.paydirt-stage", { hidden: true },
      this.cabinet,
      this.exit,
      h("div.paydirt-pad", null,
        h("div.paydirt-stick", null, pad(KEY.up, "up"), pad(KEY.left, "left"), pad(KEY.right, "right"), pad(KEY.down, "down")),
        pad(KEY.fire, "fire")));
    window.addEventListener("keydown", event => this.key(event, true), true);
    window.addEventListener("keyup", event => this.key(event, false), true);
    window.addEventListener("blur", () => { this.down = 0; });
    window.addEventListener("resize", () => this.fit());
    // Played by touch, the pad stands over the glass's corners, and chat is placed round it.
    onTouchMode(() => this.fit());
  }

  get open() { return !this.root.hidden; }

  /** Opens `game`: at once on the standing last held for it today, else on the server's answer. */
  openGame(game: string) {
    const def = arcadeGame(game);
    if (!def?.skill || this.game === game) return;
    this.close();
    this.game = game;
    this.openAsk = this.host.send("arcade_open", { game });
    if (!this.openAsk) { this.game = null; return; }
    const held = this.held.get(game);
    if (held && held.resetsAt > this.host.now()) this.showGame(held);
  }

  /**
   * Leaves the game. A run in its middle ends where it stands and goes to the shard for its score, so a prize run left
   * early still pays what it had earned. `quiet` when the session ends, as every window then closes unheard.
   */
  close(quiet = false) {
    const open = this.open;
    if (this.phase.kind === "RUN" && this.game && this.run && !quiet) this.host.send("arcade_finish", { game: this.game, seed: this.run.seed, keys: this.keys.keys() });
    this.game = null;
    this.view = null;
    this.openAsk = 0;
    this.phase = { kind: "ATTRACT", from: null };
    this.demo = null;
    this.run = null;
    this.down = 0;
    this.release();
    if (!open) return;
    setHidden(this.root, true);
    const doc = document.documentElement;
    for (const property of ["--paydirt-pixel", "--paydirt-scan", "--paydirt-chat-left", "--paydirt-chat-bottom", "--paydirt-chat-width"]) doc.style.removeProperty(property);
    delete doc.dataset.paydirtChat;
    if (!quiet) this.host.cue("ui_close");
    this.host.shown(null);
  }

  /** The cabinet in reach now (the cabin's word): walking away from the one playing closes its game. */
  reach(game: string | null) {
    if (this.game !== null && game !== this.game) this.close();
  }

  /** Whether the game holds server message `op` back from chat: a prize run's receipt, said when the prize is named. */
  holds(op: string, d: unknown): boolean {
    if (op !== "unlock_earned" && (op !== "item_received" || (d as ServerEvents["item_received"]).source !== "ARCADE")) return false;
    if (this.phase.kind !== "OVER" || this.phase.shown) return false;
    this.receipts.push([op, d]);
    return true;
  }

  private release() {
    const held = this.receipts;
    this.receipts = [];
    for (const [op, d] of held) this.host.receipt(op, d);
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
    if (phase.kind === "STARTING" && result.ack === phase.seq) {
      if (result.status === "REJECTED") {
        this.host.warn(arcadeRefusal(result.reason));
        this.phase = { kind: "ATTRACT", from: null };
      } else {
        this.standing(result.arcade as ArcadeView);
        this.begin(result.prize as boolean);
      }
    } else if (phase.kind === "OVER" && result.ack === phase.seq) {
      // A refused recording pays nothing: the run is shown with the score the cabinet counted.
      if (result.status === "REJECTED") phase.answer = { score: phase.score, outcome: null };
      else {
        phase.answer = { score: result.score as number, outcome: result.outcome as ArcadeOutcome | null };
        this.standing(result.arcade as ArcadeView);
      }
    }
  }

  /** Per animation frame (performance.now ms): the run steps on at sixty ticks a second, and the screen is drawn. */
  tick(now: number) {
    if (!this.open || !this.game || !this.view) return;
    const elapsed = Math.min(100, now - (this.clock || now));
    this.clock = now;
    const run = this.run;
    if (run && this.phase.kind === "RUN") {
      this.owed = Math.min(CATCH_UP, this.owed + elapsed * 60 / 1000);
      while (this.owed >= 1 && run.phase !== "OVER") {
        this.owed--;
        stepPayDirt(run, this.keys.tick(this.down));
        this.screen.stepped(run);
        this.sound.stepped(run);
      }
      if (run.phase === "OVER") this.finish(now);
    }
    const phase = this.phase;
    if (phase.kind === "OVER" && !phase.shown && phase.answer && now >= phase.at + REVEAL * 1000) this.reveal(phase);
    this.draw(now);
    // Midnight passed with the cabinet open: the new day's standing and ground are asked for.
    if (this.view.resetsAt <= this.host.now() && !this.openAsk && this.phase.kind !== "RUN" && this.phase.kind !== "STARTING")
      this.openAsk = this.host.send("arcade_open", { game: this.game });
  }

  private key(event: KeyboardEvent, down: boolean) {
    if (!this.open) return;
    const bit = KEYS[event.code];
    // Chat keeps its keys: a letter typed there never steers the prospector.
    if (bit === undefined || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    event.preventDefault();
    // A key let go is the world's to hear too: one held as the cabinet opened would else stay held behind it.
    if (down) event.stopPropagation();
    this.press(bit, down, event.repeat);
  }

  /** A key of the cabinet (KEY bit) pressed or let go; the cable key starts a run when none is on. */
  private press(bit: number, down: boolean, repeat: boolean) {
    if (down) this.down |= bit; else this.down &= ~bit;
    if (down && !repeat && bit === KEY.fire && this.phase.kind !== "RUN" && this.phase.kind !== "STARTING") this.start();
  }

  private showGame(view: ArcadeView) {
    const opening = !this.open;
    this.standing(view);
    // A standing that comes with the cabinet open and idle (the answer after the held one, or midnight's) shows its own day's ground.
    if (!opening) {
      if (this.phase.kind === "ATTRACT" && this.run?.seed !== view.skill!.seed) this.run = newPayDirt(view.skill!.seed, view.skill!.salt);
      return;
    }
    this.phase = { kind: "ATTRACT", from: null };
    this.run = newPayDirt(view.skill!.seed, view.skill!.salt);
    setHidden(this.root, false);
    // Chat takes the cabinet's lettering once the game is shown (paydirt.css), so its zoom is read for that look.
    this.host.shown(view.game);
    this.fit();
    // The exit key is measured in the cabinet's font, which may still be on its way at the first open.
    void document.fonts.load('10px "Pay Dirt"').then(() => this.fit());
    this.host.cue("ui_open");
  }

  private standing(view: ArcadeView) {
    this.view = view;
    this.held.set(view.game, view);
  }

  /** Space, X, J or the touch fire button with no run on: the shard begins the run, a prize run while a try is left, else one for the score. */
  private start() {
    const view = this.view, game = this.game;
    if (!view || !game || this.phase.kind === "RUN" || this.phase.kind === "STARTING" || (this.phase.kind === "OVER" && !this.phase.shown)) return;
    this.release();
    if (view.triesLeft > 0 && !this.host.bagsFree()) return this.host.warn(arcadeRefusal("BAGS_FULL"));
    const seq = this.host.send("arcade_start", { game });
    if (!seq) return;
    this.phase = { kind: "STARTING", seq };
    // The day's ground stands ready while the shard answers, as the run will begin on it.
    this.run = newPayDirt(view.skill!.seed, view.skill!.salt);
  }

  private begin(prize: boolean) {
    this.run = newPayDirt(this.view!.skill!.seed, this.view!.skill!.salt);
    this.keys = recordKeys();
    this.owed = 0;
    this.phase = { kind: "RUN", prize };
    this.sound.coin();
  }

  private finish(now: number) {
    const run = this.run!, phase = this.phase as Extract<Phase, { kind: "RUN" }>;
    const seq = this.host.send("arcade_finish", { game: this.game!, seed: run.seed, keys: this.keys.keys() });
    this.phase = {
      kind: "OVER", prize: phase.prize, seq, at: now, score: run.score, best: this.view!.skill!.best,
      answer: seq ? null : { score: run.score, outcome: null }, shown: false,
    };
  }

  /** The run's end, named on the screen with the prize a prize run won, to the chip's own fanfare. */
  private reveal(phase: Extract<Phase, { kind: "OVER" }>) {
    phase.shown = true;
    const outcome = phase.answer!.outcome;
    if (outcome) this.sound.prize(outcome.kind === "CREDITS" ? "CREDITS" : CONTENT.items[outcome.itemId]?.kind === "HULL" ? "RARE" : "ITEM");
    this.release();
  }

  private draw(now: number) {
    const view = this.view;
    if (!this.run || !view?.skill) return;
    // The figures on a page walk at the pace they walk in play, a step every eight ticks.
    const { game, caption } = this.picture(now), step = Math.floor(now * PD.hz / 8000) & 1;
    // BEST climbs with the captain's own score as it passes it, never with the demo's.
    this.screen.draw(game, game === this.run ? Math.max(view.skill.best, game.score) : view.skill.best, caption, step);
    if (!this.image) {
      const data = new ImageData(SCREEN.width, SCREEN.height);
      this.image = { data, pixels: new Uint32Array(data.data.buffer), to: this.canvas.getContext("2d")!, glow: this.bloom.getContext("2d")! };
    }
    this.image.pixels.set(this.screen.frame);
    this.image.to.putImageData(this.image.data, 0, 0);
    this.image.glow.drawImage(this.canvas, 0, 0);
  }

  /**
   * What the screen shows at `now` (ms): the attract mode's round with no run on, the run, its end over the last of the
   * play, then how it went on a page of its own. The demo dig is played up to `now` here, so its picture follows the
   * clock as a page's does, however the frames fall.
   */
  private picture(now: number): { game: PayDirt; caption: PayDirtCaption | null } {
    const phase = this.phase, view = this.view!, game = arcadeGame(this.game!)!, touch = touchMode(), run = this.run!;
    // Press Space flashes as an arcade's Press Start does, about twice a second whatever the display's refresh.
    const press = { text: touch ? TEXT.PRESS_TOUCH : TEXT.PRESS, gold: true, dark: Math.floor(now / 530) % 2 === 1 };
    // With no try left the bottom row says Free Play where a board's credits stood.
    const foot: PayDirtFoot = [view.triesLeft > 0 ? say(TEXT, "TRIES", view.triesLeft) : TEXT.NO_PRIZE, resetText(view.triesLeft, view.resetsAt - this.host.now())];
    if (phase.kind === "STARTING" || phase.kind === "RUN") return { game: run, caption: null };
    if (phase.kind === "ATTRACT") {
      phase.from ??= now;
      const at = ((now - phase.from) / 1000) % ROUND;
      if (at < ATTRACT.howTo) return { game: run, caption: {
        title: game.name, big: true, press, foot,
        // The prize table, best first, as a board's score table stood: each tier's name and the score it takes, the
        // dots between them making every row one length.
        lines: [{ cast: ["MOLE", "PROSPECTOR", "STRONGBOX", "CUTTER"] }, { text: "" }, ...game.skill!.tiers.filter(tier => tier.score > 0).reverse().map((tier, i) => ({
          text: `${tier.name} ${".".repeat(Math.max(1, 14 - tier.name.length - String(tier.score).length))} ${tier.score}`, gold: i === 0,
        }))],
      } };
      if (at < ATTRACT.diggers) return { game: run, caption: {
        title: TEXT.HOW, press, foot, shown: Math.floor((at - ATTRACT.howTo) / ATTRACT.line),
        lines: [
          { icon: "PROSPECTOR", text: touch ? TEXT.TOUCH_KEYS : TEXT.KEYS },
          { icon: "STRONGBOX", text: TEXT.GOAL },
          { icon: "AIR", text: TEXT.AIR_OUT },
        ],
      } };
      if (at < ATTRACT.demo) return { game: run, caption: {
        title: TEXT.DIGGERS, press, foot, shown: Math.floor((at - ATTRACT.diggers) / ATTRACT.line),
        lines: [{ icon: "MOLE", text: TEXT.CABLE }, { icon: "CUTTER", text: TEXT.CUTTER }, { icon: "BOULDER", text: TEXT.ROCK }],
      } };
      const ticks = Math.min(DEMO_KEYS.length, Math.floor((at - ATTRACT.demo) * PD.hz));
      if (!this.demo || this.demo.ticks > ticks) this.demo = { game: newPayDirt(DEMO_SEED), ticks: 0 };
      for (const demo = this.demo; demo.ticks < ticks;) {
        stepPayDirt(demo.game, DEMO_KEYS[demo.ticks++]!);
        this.screen.stepped(demo.game);
      }
      return { game: this.demo.game, caption: { banner: press, foot } };
    }
    if (!phase.shown) return { game: run, caption: { banner: { text: TEXT.OVER }, foot } };
    const { score, outcome } = phase.answer!, tier = game.skill!.tiers[arcadeTier(game, score)]!;
    const won: Said<"control"> | string | null = !outcome ? null : outcome.kind === "CREDITS" ? say(TEXT, "CREDITS", outcome.credits) : CONTENT.items[outcome.itemId]?.name ?? null;
    return { game: run, caption: {
      title: TEXT.OVER, press, foot,
      lines: [
        { text: say(TEXT, "RESULT", score) },
        ...(score > phase.best ? [{ text: TEXT.NEW_BEST, gold: true }] : []),
        { text: "" },
        ...(phase.prize ? [{ text: tier.name, gold: true }, ...(won ? [{ text: won }] : [])] : [{ text: TEXT.NO_PRIZE }]),
      ],
    } };
  }

  /**
   * The screen centred and as large as the whole stage holds, with a whole number of the display's own pixels to each
   * of its own: on a display of two pixels to the point that is steps of half a point, and every pixel still square.
   * Its corner stands on a display pixel too, so the scanlines fall true. Where it fills the stage's height its bezel
   * runs off the edges. The stage stands in the HUD's zoom (the interface scale), so the size is worked out on screen
   * and set in the zoomed px it is written in (`--paydirt-pixel`, the screen's pixel, sizes the bezel and the exit key).
   *
   * The exit key stands beside the screen's top left corner, or above that corner where only the window's height leaves
   * room; where neither does, the screen is a step smaller.
   * Chat stands on a panel beside the screen's foot where the room there holds 24 letters at half the screen's pixel;
   * otherwise it lies over the screen's bottom rows (its foot on `CHAT_FOOT`), lettered at the screen's own pixel,
   * between the touch stick and button where they stand over the glass.
   */
  private fit() {
    if (!this.open) return;
    const dense = Math.max(1, Math.round(window.devicePixelRatio || 1)), place = screenRect(this.cabinet), zoom = cssZoom(this.cabinet);
    let units = Math.max(1, Math.floor(Math.min(place.width / SCREEN.width, place.height / SCREEN.height) * dense));
    const most = units / dense;
    this.root.style.setProperty("--paydirt-pixel", `${most / zoom}px`);
    // The exit key is sized in the screen's pixels, so it is measured once and grows with them. It stands beside the
    // screen or above it, never on it: in a window of the screen's own shape the screen steps down until it has room.
    const key = screenRect(this.exit), keyAt = (scale: number) => ({ width: key.width * scale / most, height: key.height * scale / most });
    const roomAt = (scale: number) => ({
      beside: (place.width - SCREEN.width * scale) / 2 - 4 * scale - 2 * GAP >= keyAt(scale).width,
      above: (place.height - SCREEN.height * scale) / 2 - 4 * scale - 2 * GAP >= keyAt(scale).height,
    });
    while (units > 1 && !roomAt(units / dense).beside && !roomAt(units / dense).above) units--;
    const scale = units / dense;
    const snap = (px: number) => Math.round(px * dense) / dense;
    const width = SCREEN.width * scale, height = SCREEN.height * scale, left = snap((place.width - width) / 2), top = snap((place.height - height) / 2);
    Object.assign(this.glass.style, { left: `${left / zoom}px`, top: `${top / zoom}px`, width: `${width / zoom}px`, height: `${height / zoom}px` });
    this.root.style.setProperty("--paydirt-pixel", `${scale / zoom}px`);
    // A scanline's dark third, in whole display pixels.
    const scan = Math.max(1, Math.round(scale * dense * 0.3)) / dense;
    this.root.style.setProperty("--paydirt-scan", `${scan / zoom}px`);
    const bezel = 4 * scale, beside = left - bezel - GAP, room = roomAt(scale), exit = keyAt(scale);
    this.exit.style.left = `${(room.beside ? beside - exit.width : room.above ? left : GAP) / zoom}px`;
    this.exit.style.top = `${(room.beside ? Math.max(GAP, top) : room.above ? top - bezel - GAP - exit.height : GAP) / zoom}px`;

    // The chat panel and the stage may stand in different zooms (layout.ts fits chat to its rail), so each gets its own.
    const panel = document.getElementById("chat-panel"), doc = document.documentElement;
    if (!panel) return;
    const chatZoom = cssZoom(panel), half = Math.max(1, Math.round(scale / 2 * dense)) / dense, floor = window.innerHeight;
    const set = (name: string, px: number) => doc.style.setProperty(name, `${px / chatZoom}px`);
    // By touch the stick stands in that corner, so chat stays on the glass, clear of it.
    if (!touchMode() && beside - GAP >= 24 * GLYPH.advance * half + 2 * GAP) {
      doc.dataset.paydirtChat = "side";
      set("--paydirt-pixel", half);
      set("--paydirt-chat-left", place.left + GAP);
      set("--paydirt-chat-width", beside - GAP);
      set("--paydirt-chat-bottom", Math.max(GAP, floor - (place.top + top + height)));
      return;
    }
    // By touch, a key of the pad reaching up past chat's foot stands beside it, and chat narrows to the room between.
    const foot = place.top + top + CHAT_FOOT * scale;
    let from = place.left + left + 4 * scale, to = place.left + left + width - 4 * scale;
    if (touchMode()) {
      const stick = this.root.querySelector(".paydirt-stick"), fire = this.root.querySelector(".paydirt-key-fire");
      if (stick && screenRect(stick).top < foot) from = Math.max(from, screenRect(stick).right + GAP);
      if (fire && screenRect(fire).top < foot) to = Math.min(to, screenRect(fire).left - GAP);
    }
    doc.dataset.paydirtChat = "glass";
    set("--paydirt-pixel", scale);
    set("--paydirt-scan", scan);
    set("--paydirt-chat-left", from);
    set("--paydirt-chat-width", to - from);
    set("--paydirt-chat-bottom", floor - foot);
  }
}
