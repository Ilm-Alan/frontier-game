// How near a player or ship must be to work something, by interactable kind. The prompt a client shows and the range
// the shard accepts both read this table, so they cannot drift apart. Metres. Content files read it (a cabin's helm), so it
// imports nothing that loads content.
import type { Vec3 } from "./protocol";
import { LOCAL_RANGE } from "./protocol/entities";

/**
 * Where a reach is measured from, stated once:
 * - CENTRE: from the thing's authored position.
 * - SURFACE: from its centre less the object's authored `extraReach` (machinery's physical size).
 * - FLOOR: across the floor plane, within a metre of its height.
 * - HULL: beyond the structure's hull radius.
 * - EXTENT: beyond the place's authored extent (its radius).
 */
export type ReachMetric = "CENTRE" | "SURFACE" | "FLOOR" | "HULL" | "EXTENT";

export const REACH = {
  /** Talking to someone on foot. */
  talk: { metres: 3, metric: "CENTRE" },
  /** Trading with another player on foot. */
  trade: { metres: 3, metric: "CENTRE" },
  /** Looting a wreck, body or chest. */
  loot: { metres: 3, metric: "CENTRE" },
  /** Working an object or container; the object's `extraReach` is added. */
  work: { metres: 3, metric: "SURFACE" },
  /** A transporter pad. The shard allows `slack` over the client: the position it holds trails the one the player stood at when they pressed. */
  pad: { metres: 3, metric: "FLOOR", slack: 0.5 },
  /** A station's transporter approach: this far beyond the hull radius. */
  station: { metres: 200, metric: "HULL" },
  /**
   * A cabin's helm console, where a cabin authors no `helmReach` of its own: the shard allows the whole reach, the client (its
   * prompt and its press) that less `slack`, because the position the shard holds trails the one the captain stood at.
   */
  helm: { metres: 2, metric: "CENTRE", slack: 0.4 },
  /** Patting a cabin's pet, across the floor. */
  pet: { metres: 1.6, metric: "FLOOR" },
  /**
   * Playing a cabin's arcade cabinet, from the cabinet's placed position: the shard allows the whole reach, the client
   * (its prompt and its press) that less `slack`, as at the helm.
   */
  arcade: { metres: 2, metric: "CENTRE", slack: 0.4 },
  /** Working a cabin's jukebox, from its placed position, as at a cabinet. */
  jukebox: { metres: 2, metric: "CENTRE", slack: 0.4 },
  /** Sitting on a cabin's placed seat, across the deck from the cushion sat on, as at a cabinet. */
  seat: { metres: 2, metric: "FLOOR", slack: 0.4 },
  /** A ship whose swept path passes within this of an entitled fragment collects it, if its hold has room. */
  scoop: { metres: 50, metric: "CENTRE" },
  /** Centre-to-centre metres for one player's ship to another's: marker entry, beaming between ships and local chat at the helm. */
  ship: { metres: LOCAL_RANGE.space, metric: "CENTRE" },
  /** Inspecting and beginning a race, from its start beacon. */
  race: { metres: 100, metric: "CENTRE" },
  /** Place-marker entry and authoritative discovery, one shared boundary beyond the place's authored extent. */
  place: { metres: 1500, metric: "EXTENT" },
} as const satisfies Record<string, { metres: number; metric: ReachMetric; slack?: number }>;

export type ReachKind = keyof typeof REACH;

/** How far a pad answers, by who asks: the client judges its own predicted position strictly, the shard leaves slack for lag. */
export const PAD_REACH = { CLIENT: REACH.pad.metres, SERVER: REACH.pad.metres + REACH.pad.slack } as const;

/** A station's transporter approach radius. */
export const stationDock = (hullRadius: number): number => hullRadius + REACH.station.metres;

/** Centre distance at deck height, reduced by the object's optional addition to the standard interaction reach (SURFACE). */
export function interactionDistance(position: Readonly<Vec3>, object: { position: Readonly<Vec3>; extraReach?: number }): number {
  return Math.max(0, Math.hypot(position[0] - object.position[0], position[1] - object.position[1], position[2] - object.position[2]) - (object.extraReach ?? 0));
}
