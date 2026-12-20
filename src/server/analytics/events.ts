import type { UnlockKind } from "../../shared/content";
import type { ServerEvents } from "../../shared/protocol";

type Point = { x: number; y: number; z: number };
export type CreditReason = "QUEST" | "SELL" | "BUY" | "BUYBACK" | "RACE" | "ARCADE" | "DEV";

export interface AnalyticsData {
  /** XP earned (sandbox XP never is), at the level it was earned at. */
  xp: { source: ServerEvents["xp_gain"]["source"]; amount: number; id: string };
  /** A level reached: the event's level. */
  level: Record<string, never>;
  /**
   * An enemy killed, recorded once, for its tapper (sandbox-spawned enemies never are): `ms` from the tap (the first
   * hostile act) to the kill. `party`: the captains who shared its XP; `fighters`: everyone in its fight. `weapon`: the
   * tapper's weapon in hand, or their ship's hull in space; `shields`: their (or their ship's) Shields share left.
   */
  kill: { enemy: string; enemyLevel: number; ms: number; party: number; fighters: number; weapon: string | null; shields: number };
  /** The captain fell (or their ship was destroyed): what was fighting them, and where. */
  defeat: Point & { cause: "ENEMY" | "DEEP_SPACE"; enemies: string[] };
  quest: { quest: string; op: "ACCEPT" | "COMPLETE" | "ABANDON" };
  /** A credit change and the balance after it; `id` the item or race it was for, when there is one. */
  credits: { amount: number; reason: CreditReason; balance: number; id?: string };
  /** Items gained: given (`item_received`'s sources), a quest's reward (QUEST), or scooped in space (MINED from a rock, else SCOOPED loot or salvage). */
  item: { item: string; count: number; source: ServerEvents["item_received"]["source"] | "QUEST" | "MINED" | "SCOOPED" };
  unlock: { kind: UnlockKind; id: string };
  discover: { id: string };
  race: { race: string; ms: number };
  /**
   * A position sample (ANALYTICS.positionMs apart, none while away): the captain's on the ground (`area` their room),
   * their ship's in space (`area` null).
   */
  pos: Point & { area: string | null };
  /**
   * A dev op that can change what is measured (progress, fights, the world), never one that only moves the captain or
   * reads state (`inert`): the character's later events are sandbox-touched.
   */
  dev: { op: string };
  /** Away from the keyboard (`on`) or back. `quietMs`: how long they had already been idle when it began. */
  afk: { on: boolean; quietMs: number };
}
export type AnalyticsKind = keyof AnalyticsData;

/** An event as a recorder gives it. `level`: the character's at the time (null where it is not known: the gateway). */
export type AnalyticsEvent = { [K in AnalyticsKind]: { character: string; level: number | null; kind: K; data: AnalyticsData[K] } }[AnalyticsKind];
/** An event stamped by its shard runner: wall-clock ms and the shard key it happened in. */
export type RecordedEvent = AnalyticsEvent & { at: number; place: string };

export const ANALYTICS = {
  /** How often a position sample is taken of each captain in the world. */
  positionMs: 10_000,
} as const;

/** `value` as a share of `max`, to the hundredth. */
export const fraction = (value: number, max: number) => max > 0 ? Math.round(100 * value / max) / 100 : 0;
