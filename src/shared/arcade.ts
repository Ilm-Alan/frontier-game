// The cabin arcade's rules, shared by the shard (which owns every try and its roll) and the game window (tries left,
// the reset countdown). A captain has a few tries at each game every UTC day, at any cabinet: their own ship's or a
// host's while aboard as a guest. A game pays at its own level, whatever the captain's (content/arcade.ts); the day's
// tries bound what it gives: an opportunistic bonus, never a livelihood.
import { ARCADE_GAMES, type ArcadeGame } from "../../content/arcade";
import { CONTENT } from "./content";
import { placementsWithRole, placementWorld, type ShipInterior } from "./interior";
import type { Vec3 } from "./protocol/envelope";
import { REACH } from "./reach";
import { incomePerHour } from "./rules";

export const ARCADE = {
  /** Tries per captain per game per UTC day. */
  triesPerDay: 3,
  /** A game's average day pays this many times its play length (ArcadeGame.minutes) in income at its level, keepsakes at resale counted. */
  bonus: 4,
  dayMs: 86_400_000,
} as const;

/** The UTC day `wallMs` falls in, as whole days since the epoch. */
export const arcadeDay = (wallMs: number): number => Math.floor(wallMs / ARCADE.dayMs);
/** When the day of `wallMs` ends and every captain's tries come back (epoch ms). */
export const arcadeResetAt = (wallMs: number): number => (arcadeDay(wallMs) + 1) * ARCADE.dayMs;
/** Credits a credits prize of `minutes` pays at a game of `level`, at least one. */
export const arcadeCredits = (minutes: number, level: number): number => Math.max(1, Math.round(incomePerHour(level) * minutes / 60));

export const arcadeGame = (id: string): ArcadeGame | undefined => Object.hasOwn(ARCADE_GAMES, id) ? ARCADE_GAMES[id] : undefined;

/**
 * The nearest cabinet in reach of `position` (cabin frame) in `interior` (only cabinets playing `game`, when given): its
 * game and how far it stands, or null. The client (its prompt and its press) judges its own position strictly, `slack`
 * inside the reach the shard allows, because the position the shard holds trails the one the captain stood at.
 */
export function nearestCabinet(interior: ShipInterior, position: Readonly<Vec3>, side: "CLIENT" | "SERVER", game?: string): { game: string; distance: number } | null {
  let best: { game: string; distance: number } | null = null, nearest = REACH.arcade.metres - (side === "CLIENT" ? REACH.arcade.slack : 0);
  for (const placement of placementsWithRole(interior, "ARCADE")) {
    const item = CONTENT.items[placement.item], at = placementWorld(interior, placement);
    if (item?.kind !== "DECOR" || !item.game || (game !== undefined && item.game !== game) || !at) continue;
    const d = Math.hypot(position[0] - at.position[0], position[1] - at.position[1], position[2] - at.position[2]);
    if (d <= nearest) [best, nearest] = [{ game: item.game, distance: d }, d];
  }
  return best;
}

/** The game of the nearest cabinet in reach (nearestCabinet), or null. */
export function cabinetInReach(interior: ShipInterior, position: Readonly<Vec3>, side: "CLIENT" | "SERVER", game?: string): string | null {
  return nearestCabinet(interior, position, side, game)?.game ?? null;
}

/**
 * The game of the nearest cabinet a ground zone stands on its own floor (content `Zone.cabinets`) in reach of `position`
 * (only those playing `game`, when given), or null: judged as a cabin's is, the client `slack` inside the shard.
 */
export function zoneCabinetInReach(zoneId: string | null, position: Readonly<Vec3>, side: "CLIENT" | "SERVER", game?: string): string | null {
  let best: string | null = null, nearest = REACH.arcade.metres - (side === "CLIENT" ? REACH.arcade.slack : 0);
  for (const cabinet of CONTENT.zones[zoneId ?? ""]?.cabinets ?? []) {
    if (game !== undefined && cabinet.game !== game) continue;
    const d = Math.hypot(position[0] - cabinet.position[0], position[1] - cabinet.position[1], position[2] - cabinet.position[2]);
    if (d <= nearest) [best, nearest] = [cabinet.game, d];
  }
  return best;
}

/** A captain's standing at one game today, as the window shows it. */
export interface ArcadeView {
  game: string;
  triesLeft: number;
  /** When the tries come back, on the server clock (HudHost.now). */
  resetsAt: number;
  /** A game of skill: today's seed, which every captain plays, the captain's own turn of its dice (paydirt.ts `digSalt`) and their best score ever. */
  skill?: { seed: number; salt: number; best: number };
}

/**
 * What one try won: credits or an item (learned, or into the bags); `prize` is the entry of the table the shard rolled
 * from (its wedge on a wheel, ArcadeWedge.prize), and `tier` which of a skill game's tables that was.
 */
export type ArcadeOutcome = ({ kind: "CREDITS"; credits: number } | { kind: "ITEM"; itemId: string }) & { prize: number; tier?: number };

/** The tier of a skill game a `score` reaches: the highest whose score it meets. */
export function arcadeTier(game: ArcadeGame, score: number): number {
  const tiers = game.skill?.tiers ?? [];
  let reached = 0;
  tiers.forEach((tier, index) => { if (score >= tier.score) reached = index; });
  return reached;
}

/** One rock on a game's wheel: the prize table entry it holds and its wedge, from `start` over `span` (turns, 0–1). */
export interface ArcadeWedge { prize: number; start: number; span: number }

/** The largest share of the wheel one rock takes: a common prize is split over several rocks of about this size. */
const WEDGE_MAX = 0.15;

/**
 * `game`'s wheel: every prize's wedges together span exactly its chance (weight over the table's total), so the wheel
 * shows the true odds. A common prize is split into equal rocks of at most WEDGE_MAX; credits rocks take turns by tier
 * round the wheel with an item rock between each, so the keepsakes and the Jackpot stand spread among the credits.
 */
export function arcadeWheel(game: ArcadeGame): ArcadeWedge[] {
  const total = game.prizes.reduce((sum, prize) => sum + prize.weight, 0);
  const pieces = game.prizes.map((prize, index) => {
    const share = prize.weight / total, count = Math.max(1, Math.ceil(share / WEDGE_MAX - 1e-9));
    return { prize: index, credits: prize.kind === "CREDITS", span: share / count, left: count };
  });
  const round = (list: typeof pieces) => {
    const out: { prize: number; span: number }[] = [];
    while (list.some(piece => piece.left > 0)) for (const piece of list) if (piece.left > 0) {
      piece.left--;
      out.push({ prize: piece.prize, span: piece.span });
    }
    return out;
  };
  const big = round(pieces.filter(piece => piece.credits)), small = round(pieces.filter(piece => !piece.credits));
  const order: { prize: number; span: number }[] = [];
  for (let i = 0; i < Math.max(big.length, small.length); i++) order.push(...[big[i], small[i]].filter(piece => piece !== undefined));
  let start = 0;
  return order.map(({ prize, span }) => {
    const wedge = { prize, start, span };
    start += span;
    return wedge;
  });
}

/**
 * Where the wheel stops for `prize` (turns, 0–1, the wheel's point under the drill): one of that prize's rocks, picked by
 * `r`, at a spot within its middle so the stop reads plainly as that rock, never a tease on a neighbour's edge.
 */
export function arcadeLanding(wheel: readonly ArcadeWedge[], prize: number, r: () => number): number {
  const rocks = wheel.filter(wedge => wedge.prize === prize);
  const rock = rocks[Math.min(rocks.length - 1, Math.floor(r() * rocks.length))]!;
  return rock.start + rock.span * (0.25 + 0.5 * r());
}

/** The wedge of `wheel` under turn `at` (0–1). */
export function arcadeWedgeAt(wheel: readonly ArcadeWedge[], at: number): ArcadeWedge {
  const turn = ((at % 1) + 1) % 1;
  return wheel.find(wedge => turn >= wedge.start && turn < wedge.start + wedge.span) ?? wheel.at(-1)!;
}
