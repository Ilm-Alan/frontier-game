// Pay Dirt's screen: the game (shared/paydirt.ts) drawn into a 320 by 240 picture a pixel at a time, as its board would
// have, with no canvas calls of its own: the cabinet (client/hud/paydirt.ts) puts the finished picture on a canvas scaled
// by a whole number, the cabinet's model shows one on its glass (build/decor/paydirt.ts), and a test can look at the same
// pixels. The ground is kept as one picture that the prospector's drill eats into as he moves, so a tunnel opens under
// him rather than a tile at a time.
//
// Its words stand on a grid of 8-pixel rows, as a 1982 board's character map did: the readout's two rows at the top, the
// tries along the bottom row, and the attract mode's pages on a cleared screen between. A page leaves the rows just
// above the tries clear (`CHAT_FOOT`) for chat, which lies over the screen there (hud/paydirt.ts).
import { HAP, PD, stratum, type Enemy, type PayDirt } from "./paydirt";
import {
  BOULDER, BURST, CUTTER, CUTTER_AIM, EARTH, FLAME, FLAT, GHOST, GLYPH, glyph, INK, LANDER, MOLE, ORE, PROSPECTOR, RUBBLE, SKY, STRATA,
  STRONGBOX, SUIT, TUNNEL, type Sprite,
} from "./paydirt-art";

/** A picture a line of the cabinet's words stands beside: a sprite of the game's own, or the air gauge. */
export type PayDirtIcon = "PROSPECTOR" | "STRONGBOX" | "MOLE" | "CUTTER" | "BOULDER" | "AIR";
/**
 * One line of a page: centred words (`gold` in the title's colour, `dark` keeping its room unlit, the off beat of a
 * flashing Press Space; empty words a gap), words beside their picture, every picture in one column, or a row of the
 * game's own figures walking on the spot.
 */
export type PayDirtLine =
  | { text: string; gold?: boolean; dark?: boolean }
  | { icon: PayDirtIcon; text: string }
  | { cast: readonly PayDirtIcon[] };
/** Words along the bottom row: the tries left at its left, when more come at its right. */
export type PayDirtFoot = readonly [left: string, right: string];
/**
 * What the cabinet shows instead of play: a page on the cleared screen under the readout (its title, three times the
 * letters' size when `big`, else twice; its lines, the first `shown` of them drawn; Press Space on its own row), or a
 * banner, one line laid over the play on a strip of the night.
 */
export type PayDirtCaption =
  | { title: string; big?: boolean; lines: readonly PayDirtLine[]; shown?: number; press?: { text: string; gold?: boolean; dark?: boolean }; foot?: PayDirtFoot }
  | { banner: { text: string; gold?: boolean; dark?: boolean }; foot?: PayDirtFoot };

export const SCREEN = { width: PD.cols * PD.tile, height: PD.rows * PD.tile } as const;
/**
 * The row chat's foot stands on where it lies over the screen, a few rows above the tries' row. Its three lines and
 * entry reach up to row 180, below Press Space, so a page's words never stand under it.
 */
export const CHAT_FOOT = 228;
const GROUND_TOP = (PD.surface + 1) * PD.tile;
/** The rows the readout's labels and numbers, a page's title, its first line, Press Space and the tries stand on. */
const ROW = { label: 1, value: 9, title: 32, bigTitle: 40, lines: 64, bigLines: 80, press: 168, foot: 232 } as const;

/** A cheap fixed scatter: the same speck at the same pixel every time. */
const speck = (x: number, y: number, salt: number) => {
  let h = Math.imul(x * 374761393 + y * 668265263 + salt * 2147483647, 1274126177);
  h ^= h >>> 15;
  return (Math.imul(h, 2246822519) >>> 0) % 1000;
};

/** The readout's own words, which the cabinet's copy holds (hud/paydirt.ts); the screen letters them in capitals. */
export interface PayDirtWords { score: string; best: string; dig: string; air: string; ready: string; home: string }

export function createPayDirtScreen(said: PayDirtWords) {
  const words = Object.fromEntries(Object.entries(said).map(([key, value]) => [key, value.toUpperCase()])) as unknown as PayDirtWords;
  const { width, height } = SCREEN;
  const frame = new Uint32Array(width * height), ground = new Uint32Array(width * height);
  let laid = -1, laidSeed = 0, shake = 0;
  const floats: { text: string; x: number; y: number; age: number }[] = [];
  let lastWon: PayDirt["won"] = null;

  const put = (target: Uint32Array, x: number, y: number, ink: number) => {
    if (x >= 0 && x < width && y >= 0 && y < height) target[y * width + x] = ink;
  };
  const fill = (target: Uint32Array, x: number, y: number, w: number, h: number, ink: number) => {
    for (let row = Math.max(0, y); row < Math.min(height, y + h); row++) target.fill(ink, row * width + Math.max(0, x), row * width + Math.min(width, x + w));
  };
  /** A sprite at (x, y), mirrored for `flip`, grown about its middle by `grow` sixteenths, every colour `wash` when given. */
  function draw(sprite: Sprite, x: number, y: number, flip = false, grow = 0, wash = 0) {
    const w = sprite.width, h = sprite.height;
    if (!grow) {
      for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
        const ink = sprite.pixels[row * w + (flip ? w - 1 - col : col)]!;
        if (ink) put(frame, x + col, y + row, wash || ink);
      }
      return;
    }
    const bigW = w + ((w * grow) >> 4), bigH = h + ((h * grow) >> 4), left = x - ((bigW - w) >> 1), top = y - ((bigH - h) >> 1);
    for (let row = 0; row < bigH; row++) for (let col = 0; col < bigW; col++) {
      const from = Math.min(w - 1, ((col * w) / bigW) | 0), ink = sprite.pixels[Math.min(h - 1, ((row * h) / bigH) | 0) * w + (flip ? w - 1 - from : from)]!;
      if (ink) put(frame, left + col, top + row, wash || ink);
    }
  }
  /** `words` from (x, y), every pixel of the font `scale` pixels square, with its shadow a step down and right. */
  function text(words: string, x: number, y: number, ink: number, scale = 1) {
    for (let i = 0; i < words.length; i++) {
      const rows = glyph(words[i]!), at = x + i * GLYPH.advance * scale;
      if (!rows) continue;
      for (let row = 0; row < GLYPH.height; row++) for (let col = 0; col < GLYPH.width; col++) if (rows[row]! & (1 << (GLYPH.width - 1 - col))) {
        fill(frame, at + (col + 1) * scale, y + (row + 1) * scale, scale, scale, TUNNEL);
        fill(frame, at + col * scale, y + row * scale, scale, scale, ink);
      }
    }
  }
  const across = (words: string, scale = 1) => words.length * GLYPH.advance * scale - scale;
  const centred = (words: string, y: number, ink: number, scale = 1) => text(words, (width - across(words, scale)) >> 1, y, ink, scale);

  /** A line's picture, in a column 32 wide and 18 high: the game's sprites on `step` of their walk, or the air gauge. */
  function icon(name: PayDirtIcon, x: number, y: number, step: number) {
    if (name === "AIR") {
      fill(frame, x + 7, y + 5, 18, 7, INK.d!);
      fill(frame, x + 8, y + 6, 16, 5, TUNNEL);
      fill(frame, x + 8, y + 6, 10, 5, INK.c!);
      return;
    }
    draw(name === "PROSPECTOR" ? PROSPECTOR.side[step]! : name === "STRONGBOX" ? STRONGBOX : name === "MOLE" ? MOLE[step]! : name === "CUTTER" ? CUTTER[step]! : BOULDER, x + 8, y + 1);
  }

  /** A page on the cleared screen under the readout, its figures on `step` of their walk. */
  function page(caption: Extract<PayDirtCaption, { title: string }>, step: number) {
    fill(frame, 0, 16, width, height - 16, SKY);
    if (caption.big) centred(caption.title.toUpperCase(), ROW.bigTitle, INK.y!, 3);
    else centred(caption.title.toUpperCase(), ROW.title, INK.y!, 2);
    const BESIDE = 38;
    let block = 0;
    for (const line of caption.lines) if ("icon" in line) block = Math.max(block, BESIDE + across(line.text.toUpperCase()));
    const blockLeft = (width - block) >> 1;
    let y: number = caption.big ? ROW.bigLines : ROW.lines;
    caption.lines.forEach((line, i) => {
      if (i < (caption.shown ?? Infinity)) {
        if ("icon" in line) {
          icon(line.icon, blockLeft, y, step);
          text(line.text.toUpperCase(), blockLeft + BESIDE, y + 5, INK.w!);
        } else if ("cast" in line) {
          const left = (width - (line.cast.length * 40 - 24)) >> 1;
          line.cast.forEach((name, k) => icon(name, left + k * 40 - 8, y, (step + k) & 1));
        } else if (line.text && !line.dark) centred(line.text.toUpperCase(), y, line.gold ? INK.y! : INK.w!);
      }
      // Words take two rows, a gap one, words with their picture four, a row of figures three.
      y += "icon" in line ? 32 : "cast" in line ? 24 : line.text ? 16 : 8;
    });
    if (caption.press && !caption.press.dark) centred(caption.press.text.toUpperCase(), ROW.press, caption.press.gold ? INK.y! : INK.w!);
  }

  /** One line over the play, on a strip of the night four pixels wider than its letters and their shadow all round. */
  function banner(line: { text: string; gold?: boolean; dark?: boolean }) {
    if (line.dark) return;
    const words = line.text.toUpperCase(), w = across(words), left = (width - w) >> 1;
    fill(frame, left - 4, 96, w + 9, 16, SKY);
    text(words, left, 100, line.gold ? INK.y! : INK.w!);
  }

  /** The tries along the bottom row, as a board's credits stood, on the night where play shows behind. */
  function footing(foot: PayDirtFoot) {
    fill(frame, 0, ROW.foot - 1, width, height - ROW.foot + 1, SKY);
    text(foot[0].toUpperCase(), 8, ROW.foot, INK.c!);
    text(foot[1].toUpperCase(), width - 8 - across(foot[1].toUpperCase()), ROW.foot, INK.c!);
  }

  /** The ground as a dig begins: the sky and its Earth, the surface, the four bands, and every tunnel already open. */
  function lay(game: PayDirt) {
    laid = game.dig;
    laidSeed = game.seed;
    floats.length = 0;
    ground.fill(SKY);
    for (let y = 0; y < GROUND_TOP; y++) for (let x = 0; x < width; x++) {
      const chance = speck(x, y, 7);
      if (chance < 5) ground[y * width + x] = chance < 2 ? INK.w! : INK.d!;
    }
    for (let y = GROUND_TOP; y < height; y++) for (let x = 0; x < width; x++) {
      // The bands meet along a wandering line, never a ruled one.
      const wander = (speck(x >> 2, 0, game.dig + 3) % 3) - 1, band = STRATA[stratum(Math.min(PD.rows - 1, (y + wander) >> 4))];
      // Flecks two pixels wide and few: one to every pixel read as a detuned television.
      const chance = speck(x >> 1, y, game.dig);
      ground[y * width + x] = chance < 55 ? band[1] : chance > 978 ? band[2] : band[0];
    }
    // The surface: a pale lip of dust, pocked.
    for (let x = 0; x < width; x++) {
      const dip = speck(x >> 3, 1, game.dig) < 180 ? 1 : 0;
      put(ground, x, GROUND_TOP + dip, STRATA[0][2]);
      if (!dip) put(ground, x, GROUND_TOP + 1, STRATA[0][2]);
    }
    // A dug tile is open to its edges, as the drill's whole width clears it, so tunnels side by side are one opening.
    for (let row = PD.surface + 1; row < PD.rows; row++) for (let col = 0; col < PD.cols; col++)
      if (game.dug[row * PD.cols + col]) fill(ground, col * PD.tile, row * PD.tile, PD.tile, PD.tile, TUNNEL);
  }

  return {
    frame,
    /** After every tick: the drill and a falling boulder open the ground where they are, and a win starts its number rising. */
    stepped(game: PayDirt) {
      if (laid !== game.dig || laidSeed !== game.seed) lay(game);
      const p = game.prospector;
      fill(ground, p.x, Math.max(GROUND_TOP, p.y), PD.tile, PD.tile - Math.max(0, GROUND_TOP - p.y), TUNNEL);
      for (const boulder of game.boulders) if (boulder.state === "FALL") fill(ground, boulder.x, boulder.y, PD.tile, PD.tile, TUNNEL);
      if (game.won && game.won !== lastWon) floats.push({ text: String(game.won.points), x: game.won.x, y: game.won.y, age: 0 });
      lastWon = game.won;
      for (const float of floats) float.age++;
      while (floats.length && floats[0]!.age > 50) floats.shift();
      if (game.happened & (HAP.shatter | HAP.crush | HAP.lost)) shake = 10;
      else if (shake > 0) shake--;
    },
    /**
     * Draws `game` as it stands, under its readout; `best` is the best score to show. A `caption` page stands instead of
     * the play, its figures on `step` of their walk; a banner stands over it.
     */
    draw(game: PayDirt, best: number, caption: PayDirtCaption | null, step = 0) {
      if (laid !== game.dig || laidSeed !== game.seed) lay(game);
      const tick = game.tick, beat = (tick >> 3) & 1, onPage = caption !== null && "title" in caption;
      if (onPage) page(caption, step);
      else {
        frame.set(ground);
        draw(EARTH, 286, 17);
        draw(LANDER, (PD.lander + 1) * PD.tile - 4, PD.surface * PD.tile);

        for (let row = PD.surface + 1; row < PD.rows; row++) for (let col = 0; col < PD.cols; col++)
          if (game.ore[row * PD.cols + col]) draw(ORE[(tick + col * 7 + row * 13) % 90 < 8 ? 1 : 0], col * PD.tile, row * PD.tile);
        if (game.box.state !== "CARRIED") draw(STRONGBOX, game.box.x, game.box.y);

        for (const boulder of game.boulders) {
          if (boulder.state === "GONE") continue;
          if (boulder.state === "SHATTER") draw(RUBBLE[boulder.ticks < 10 ? 0 : 1], boulder.x, boulder.y);
          else draw(BOULDER, boulder.x + (boulder.state === "WOBBLE" ? ((boulder.ticks >> 2) & 1 ? 1 : -1) : 0), boulder.y);
        }
        for (const enemy of game.enemies) drawEnemy(enemy, beat);

        const p = game.prospector;
        if (p.cable) {
          // The cable: a gold line that jitters as it carries charge, a clip at its end.
          const along = p.cable.dir === 3 || p.cable.dir === 4, sign = p.cable.dir === 3 || p.cable.dir === 1 ? -1 : 1, live = p.cable.on >= 0;
          for (let i = 6; i <= p.cable.length; i++) {
            const jitter = live ? ((speck(i, tick >> 1, 3) % 3) - 1) : 0, x = p.x + 8 + (along ? sign * i : jitter), y = p.y + 8 + (along ? jitter : sign * i);
            put(frame, x, y, live && (i + tick) % 4 < 2 ? INK.w! : INK.y!);
            put(frame, x + (along ? 0 : 1), y + (along ? 1 : 0), INK.Y!);
          }
          const tipX = p.x + 8 + (along ? sign * p.cable.length : 0), tipY = p.y + 8 + (along ? 0 : sign * p.cable.length);
          fill(frame, tipX - 1, tipY - 1, 3, 3, INK.w!);
        }
        if (game.phase === "DYING") {
          draw(PROSPECTOR.lost[Math.min(2, (game.phaseTicks / 30) | 0)]!, p.x, p.y);
        } else if (game.phase !== "OVER") {
          const walk = p.dir ? (tick >> 3) & 1 : 0, look = p.facing;
          const body = look === 1 ? PROSPECTOR.up[walk]! : look === 2 ? PROSPECTOR.down[walk]! : PROSPECTOR.side[walk]!;
          draw(body, p.x, p.y, look === 3);
          if (p.carrying) draw(STRONGBOX, p.x, p.y - 10);
        }
        for (const float of floats) text(float.text, float.x + 8 - float.text.length * 3, float.y + 2 - (float.age >> 2), float.age < 6 ? INK.w! : INK.y!);
      }

      // The readout, as a board's header: each label in red on the row above its number, the air gauge under AIR, and
      // the spare suits at the right.
      fill(frame, 0, 0, width, 16, SKY);
      text(words.score, 8, ROW.label, INK.r!);
      text(String(game.score).padStart(6, "0"), 8, ROW.value, INK.w!);
      text(words.best, 80, ROW.label, INK.r!);
      text(String(best).padStart(6, "0"), 80, ROW.value, INK.w!);
      text(words.air, 152, ROW.label, INK.r!);
      const air = Math.max(0, Math.ceil(game.air * 72 / PD.air)), low = game.air < PD.air / 5;
      fill(frame, 152, ROW.value, 74, 7, INK.d!);
      fill(frame, 153, ROW.value + 1, 72, 5, TUNNEL);
      if (!low || beat) fill(frame, 153, ROW.value + 1, air, 5, low ? INK.r! : INK.c!);
      text(words.dig, 240, ROW.label, INK.r!);
      text(String(game.dig), 240, ROW.value, INK.w!);
      for (let i = 0; i < game.suits - (game.phase === "OVER" || game.phase === "DYING" ? 0 : 1); i++) draw(SUIT, 300 - i * 9, 8);

      if (caption && "banner" in caption) banner(caption.banner);
      else if (!caption && game.phase === "READY") centred(game.dig > 1 && game.phaseTicks < 60 ? `${words.dig} ${game.dig}` : words.ready, 100, beat ? INK.w! : INK.y!);
      else if (!caption && game.phase === "CLEAR") centred(words.home, 100, beat ? INK.w! : INK.y!);
      if (caption?.foot) footing(caption.foot);

      if (shake > 0 && !onPage) {
        // A boulder landing jolts the whole picture a pixel.
        const by = shake & 2 ? 1 : -1;
        if (by > 0) frame.copyWithin(width, 0, width * (height - 1)); else frame.copyWithin(0, width);
      }
    },
  };

  function drawEnemy(enemy: Enemy, beat: number) {
    const flip = enemy.facing === 4;
    switch (enemy.state) {
      case "GONE": return;
      case "POP": draw(BURST[enemy.ticks < 12 ? 0 : 1], enemy.x, enemy.y); return;
      case "CRUSHED": draw(FLAT, enemy.x, enemy.y); return;
      case "GHOST": draw(GHOST[enemy.kind], enemy.x, enemy.y, flip); return;
      case "FORM": if (enemy.ticks & 2) draw(enemy.kind === "MOLE" ? MOLE[0] : CUTTER[0], enemy.x, enemy.y, flip); return;
    }
    const body = enemy.kind === "MOLE" ? MOLE[enemy.dir ? beat : 0]! : enemy.state === "AIM" || enemy.state === "FLAME" ? CUTTER_AIM : CUTTER[enemy.dir ? beat : 0]!;
    if (enemy.state === "CHARGED") {
      // Charged, it swells a step with each pump, and flickers white as the next one lands.
      draw(body, enemy.x, enemy.y, flip, enemy.charge * 3, enemy.ticks < 4 ? INK.w! : 0);
      return;
    }
    draw(body, enemy.x, enemy.y, flip);
    if (enemy.state === "FLAME") for (let k = 1; k <= enemy.reach; k++)
      draw(FLAME[k === enemy.reach ? 2 : k - 1]!, enemy.x + (flip ? k : -k) * PD.tile, enemy.y + ((enemy.ticks >> 2) & 1), flip);
  }
}
