// Emotes: what a captain on foot can do with their body for company (/wave, /dance, /sit…). The server holds the one
// running emote of a captain in their entity (`Entity.emote`) and cancels it when they move, act or fight; everyone
// near draws it from there. A `once` emote plays out and clears itself, a `loop` plays until it is cancelled, a `hold`
// plays its way into a pose and keeps it until it is cancelled.
export const EMOTE_KINDS = ["wave", "dance", "sit", "cheer", "bow", "point", "salute", "laugh"] as const;
export type EmoteKind = (typeof EMOTE_KINDS)[number];
export type EmoteMode = "once" | "loop" | "hold";

interface EmoteDefinition {
  mode: EmoteMode;
  /** The clip's length: a once emote's whole run, a loop's round, a hold's way into its pose. */
  seconds: number;
  /** The third-person line after the captain's name: alone, and at a target (absent: the same line either way). */
  alone: string;
  towards?: (target: string) => string;
}

export const EMOTES: Readonly<Record<EmoteKind, EmoteDefinition>> = {
  wave: { mode: "once", seconds: 2.4, alone: "waves.", towards: target => `waves at ${target}.` },
  dance: { mode: "loop", seconds: 2, alone: "dances.", towards: target => `dances with ${target}.` },
  sit: { mode: "hold", seconds: 1.3, alone: "sits down." },
  cheer: { mode: "once", seconds: 1.9, alone: "cheers.", towards: target => `cheers at ${target}.` },
  bow: { mode: "once", seconds: 2, alone: "bows.", towards: target => `bows before ${target}.` },
  point: { mode: "once", seconds: 1.8, alone: "points.", towards: target => `points at ${target}.` },
  salute: { mode: "once", seconds: 2.1, alone: "salutes.", towards: target => `salutes ${target}.` },
  laugh: { mode: "once", seconds: 2.4, alone: "laughs.", towards: target => `laughs at ${target}.` },
};

/**
 * What a body sits on, and its cushion's top over the floor (m): a ship's helm seat (`SEAT`), a chair at a table (a
 * bench is one too), a bar stool. Whoever sits is placed at the middle of the cushion's top, not on the floor.
 */
export const SEATS = { SEAT: 0.54, CHAIR: 0.47, STOOL: 0.79 } as const;
export type Seat = keyof typeof SEATS;
/** A seated body's hips over the cushion's top (m): the seated poses are built to it, and a sitter's head is a standing one's span over them. */
export const SEATED_HIPS = 0.15;
/**
 * A captain's running emote, as everyone near sees it (`startAt`: server ms; `targetId`: who it is aimed at). A `sit`
 * `on` a seat is drawn sitting on it, the body standing at the middle of its cushion's top, not on the deck: a captain
 * at a helm, or a contact placed in a chair or on a stool (content `Zone.npcs[].seat`). A captain on a cabin's placed
 * seat (shared/seating.ts) stands beside it for the shard and is drawn on its cushion: `at`, the cushion's top middle
 * in the cabin's frame, facing `yaw`, and `seat`, the cushion's key, which no two sitters share.
 */
export interface Emote {
  kind: EmoteKind;
  startAt: number;
  targetId?: string;
  on?: Seat;
  at?: readonly [number, number, number];
  yaw?: number;
  seat?: string;
}
/** The animation an emote plays: its kind's, or the seat's for a sit on one. */
export const emoteAction = (emote: Pick<Emote, "kind" | "on">): string => !emote.on ? emote.kind : emote.on === "SEAT" ? "seated" : `seated-${emote.on.toLowerCase()}`;

export const isEmoteKind = (value: unknown): value is EmoteKind =>
  typeof value === "string" && (EMOTE_KINDS as readonly string[]).includes(value);

/** The line a captain's emote posts to local chat: "Rook waves." or "Rook waves at Mara Ellis.". */
export function emoteLine(name: string, kind: EmoteKind, target: string | null): string {
  const emote = EMOTES[kind];
  return `${name} ${target && emote.towards ? emote.towards(target) : emote.alone}`;
}
