// How far in the past a client sees what it presses at, and how far back the shard believes it. A screen draws an
// entity a little behind server time (the draw delay) plus the link's measured downlink transit; a press at an enemy
// is judged where its presser's screen showed it, and the command says when that was. The client that draws and the
// shard that rewinds read the same numbers.
import { TICK_MS } from "./protocol/entities";

/** A moving player sends its pose this often (ms). */
export const MOVING_SEND_MS = 100;
/**
 * How far behind server time an entity is drawn, besides the link's transit: `ticked` for what the shard moves each
 * tick (enemies, ships), `relayed` for players, who also wait for their sender and the shard's relay. The relay
 * cadence plus a little frame and jitter headroom.
 */
const RELAY_SLACK_MS = 50;
export const DRAW_DELAY_MS = { ticked: TICK_MS + 20, relayed: TICK_MS + MOVING_SEND_MS + RELAY_SLACK_MS } as const;
/** The most downlink transit a client buffers for (ms): a worse link draws no further back. */
export const MAX_TRANSIT_MS = 250;

/**
 * The furthest back from a press (ms) a press at an enemy or a training target is judged: what its presser's screen
 * can have been showing, the draw delay of a ticked entity plus the most transit buffered.
 */
export const SEEN_LIMIT_MS = DRAW_DELAY_MS.ticked + MAX_TRANSIT_MS;
/** A command pressed longer ago than this (ms, besides its sender's latency) is stale. */
export const INPUT_AGE_MS = 250;
/**
 * The furthest before a command's arrival (ms) a shard rewinds anyone: the oldest press it accepts from a sender on time,
 * then as far back as that press may have seen. Pose history keeps this much, so a laggier press gains no more.
 */
export const MAX_REWIND_MS = INPUT_AGE_MS + SEEN_LIMIT_MS;

/**
 * The server time to judge a press at an enemy or a training target at, pressed at `at`: when the presser's screen
 * drew it (`seenAt`, claimed by the command), held within `SEEN_LIMIT_MS` before the press and never after it.
 * Without a claim, the draw delay before the press.
 */
export function seenAtFor(at: number, seenAt?: number): number {
  if (seenAt === undefined || Number.isNaN(seenAt)) return at - DRAW_DELAY_MS.ticked;
  return Math.max(at - SEEN_LIMIT_MS, Math.min(at, seenAt));
}
