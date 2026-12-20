import { joltMeterName } from "./consumables";
import { CONTENT } from "./content";
import { copyTable, say, template, type Said } from "./copy";
import type { FireBlock } from "./gunnery";
import { COMMAND_REASONS, ZONE_REFUSALS } from "./protocol";

/** What the player was doing when refused: some reasons read differently by act. `REFIT` is a change to the captain's ship. */
export type RefusedAct = "CAST" | "EQUIP" | "REFIT" | "LOOT" | "VENDOR" | "QUEST" | "USE" | "LOGOUT" | "OTHER";

export const REFUSALS = copyTable("refusals", "feedback", {
  // The zone's reasons (protocol/zone.ts ZONE_REFUSALS).
  INVALID: "You can't do that right now",
  IN_COMBAT: "You are in combat",
  BUSY: "Another action is in progress",
  ON_CYCLE: "Not ready yet",
  ON_COOLDOWN: "Not ready yet",
  NO_TARGET: "You have no target",
  INVALID_TARGET: "Invalid target",
  OUT_OF_RANGE: "Out of range",
  TOO_FAR: "Out of range",
  NO_LINE_OF_SIGHT: "Target is not in line of sight",
  NOT_FACING: "You are facing the wrong way",
  INCAPACITATED: "You can't act while incapacitated",
  SILENCED: "You can't use abilities while silenced",
  IMMUNE: "That target is immune",
  ROOTED: "You can't move while rooted",
  MOVING: "You can't cast while moving",
  DEFEATED: "Your Shields are down",
  NOT_DEFEATED: "You have not been defeated",
  BAGS_FULL: "Inventory is full",
  NOT_ENOUGH_CREDITS: "Not enough credits",
  LEVEL_TOO_LOW: "Your level is too low",
  WRONG_SLOT: "That item doesn't go in that slot",
  MOD_ALREADY_EQUIPPED: "That mod is already equipped",
  NOT_IN_KIT: "Your weapon lacks that ability",
  NOT_OWNED: "You don't have that item",
  NOT_EMPTY: "That bag is not empty",
  NO_LOOT: "There is no loot",
  QUEST_UNAVAILABLE: "Quest unavailable",
  QUEST_LOG_FULL: "You have too many active quests",
  OBJECTIVE_INCOMPLETE: "Quest objectives are incomplete",
  CHOICE_REQUIRED: "You must choose a reward",
  NO_SHIP: "No ship available",
  NO_EFFECT: "That item has no effect",
  CHEST_EMPTY: "There is no loot for you",
  NOT_SOLD_HERE: "That item is not traded here",
  CARRY_LIMIT: "You can't carry any more of those",
  STALE_INPUT: "That action is no longer valid",
  NOT_UNLOCKED: "You haven't unlocked that",
  TIER_LOCKED: "Requires another upgrade first",
  BLOCKED: "Can't apply that layout",
  ALREADY_UNLOCKED: "Already unlocked",
  STALE_ACTION: "That action is no longer active",
  ALREADY_FLYING: "You are already using that hull",
  NOT_ON_PAD: "Stand on a transporter pad",
  NOT_DOCKED: "Your ship isn't docked",
  NOT_STILL: "Stand still to do that",
  NO_GROUND: "Choose a spot on the ground",
  SPENT: "They can't take that again yet",
  // The envelope's shared reasons (protocol/envelope.ts COMMAND_REASONS).
  INVALID_INPUT: "You can't do that right now",
  WRONG_SCENE: "You can't do that here",
  NOT_ALLOWED: "You can't do that here",
  TRANSFERRING: "In transit",
  NOT_IN_PARTY: "You are not in a party",
  PARTY_UNAVAILABLE: "That party is no longer available",
  ALREADY_INVITED: "An invitation is already pending",
  INVITATION_EXPIRED: "That invitation has expired",
  LEADER_ONLY: "Only the party leader can do that",
  RATE_LIMITED: "You are doing that too quickly",
  NO_SUCH_CAPTAIN: "No captain by that name",
  FRIENDS_FULL: "Your friend list is full",
  FRIEND_SELF: "You can't add yourself",
  ALREADY_FRIENDS: "Already on your friend list",
  FRIEND_ALREADY_REQUESTED: "Friend request already sent",
  SHARD_UNAVAILABLE: "That area is temporarily unavailable",
  // Ship customization and the helm (space/*).
  NOT_YOUR_SHIP: "This is not your ship",
  NOT_ABOARD: "You are not aboard your ship",
  DESTROYED: "Your ship is destroyed",
  NO_ABILITY: "No ability in that slot",
  COOLDOWN: "Not ready yet",
  IN_FLIGHT_PATH: "In transit",
  NOT_AT_HELM: "You're not at the helm",
  HELM_TAKEN: "Someone else is flying this ship",
  SEAT_TAKEN: "Someone is sitting there",
  ALREADY_RACING: "Already racing this course",
  NO_RACE: "Race unavailable",
  WARP_TOO_SLOW: "Reach full speed to warp",
  WARP_NOT_ALIGNED: "Face a planet or moon to warp",
  WARP_UNAVAILABLE: "Destination unavailable",
  WARP_NEAR_ARRIVAL: "Too close to warp anchor",
} as const satisfies Record<(typeof ZONE_REFUSALS)[number] | (typeof COMMAND_REASONS)[number], string> & Record<string, string>);
export type RefusalKey = keyof typeof REFUSALS;

/** The reasons the ground answers: the zone's, the envelope's and ship customization's. */
const GROUND: ReadonlySet<string> = new Set([...ZONE_REFUSALS, ...COMMAND_REASONS, "NOT_YOUR_SHIP", "NOT_ABOARD", "DESTROYED"]);

const has = (key: string): key is RefusalKey => Object.hasOwn(REFUSALS, key);
type Feedback = Said<"feedback">;
/** The same words as the ground's, for the reasons a surface shares. */
const sharing = <K extends RefusalKey>(...keys: readonly K[]) => Object.fromEntries(keys.map(key => [key, REFUSALS[key]])) as unknown as { [Key in K]: Feedback };

/** Reasons that read better for the act refused. */
const ACT = copyTable("refusals by act", "feedback", {
  EQUIP_IN_COMBAT: "You can't change equipment in combat", EQUIP_LEVEL_TOO_LOW: "Your level is too low to equip that",
  USE_IN_COMBAT: "You can't use that item in combat", USE_ON_COOLDOWN: "Item is not ready yet", USE_WRONG_SCENE: "You can't use that aboard ship",
  LOGOUT_IN_COMBAT: "You can't log out while in combat",
});
const BY_ACT: Partial<Record<RefusedAct, Readonly<Record<string, Feedback>>>> = {
  EQUIP: { IN_COMBAT: ACT.EQUIP_IN_COMBAT, LEVEL_TOO_LOW: ACT.EQUIP_LEVEL_TOO_LOW },
  USE: { IN_COMBAT: ACT.USE_IN_COMBAT, ON_COOLDOWN: ACT.USE_ON_COOLDOWN, WRONG_SCENE: ACT.USE_WRONG_SCENE },
  LOGOUT: { IN_COMBAT: ACT.LOGOUT_IN_COMBAT },
};

/** The ground's resource refusals and the words around a press that could not be sent (nothing reached the server). */
const GROUND_TEXT = copyTable("ground refusals", "feedback", {
  NOT_ENOUGH: template((resource: string) => `Not enough ${resource}`, ...(Object.values(CONTENT.resources).map(({ name }) => [name]) as [[string], ...[string][]])),
  FULL: template((meter: string) => `${meter} already full`, ["Shields"], ...Object.values(CONTENT.resources).map(({ name }) => [name] as [string])),
  RECONNECTING: "Can't do that while reconnecting",
  NOT_SENT: "Can't send that right now",
  MOUSELOOK: "Mouselook not ready yet",
  TARGET_USAGE: "Use /target name",
  NO_SUCH_TARGET: "Nobody by that name nearby",
});
export const CLIENT_REFUSALS = {
  RECONNECTING: GROUND_TEXT.RECONNECTING, NOT_SENT: GROUND_TEXT.NOT_SENT, MOUSELOOK: GROUND_TEXT.MOUSELOOK,
  TARGET_USAGE: GROUND_TEXT.TARGET_USAGE, NO_SUCH_TARGET: GROUND_TEXT.NO_SUCH_TARGET,
} as const;

/** The player-facing words on the ground for `reason`, refined by what the player was doing. */
export function refusalText(reason: string, act: RefusedAct = "OTHER"): Feedback {
  const specific = BY_ACT[act]?.[reason];
  if (specific) return specific;
  if ((ZONE_REFUSALS as readonly string[]).includes(reason)) return REFUSALS[reason as RefusalKey];
  const resource = CONTENT.resources[reason.replace(/^NOT_ENOUGH_/, "")];
  if (resource && reason.startsWith("NOT_ENOUGH_")) return say(GROUND_TEXT, "NOT_ENOUGH", resource.name);
  const full = /^FULL_(.+)$/.exec(reason)?.[1];
  if (full && (full === "SHIELDS" || CONTENT.resources[full])) return say(GROUND_TEXT, "FULL", joltMeterName(full));
  if (GROUND.has(reason) && has(reason)) return REFUSALS[reason];
  return REFUSALS.INVALID;
}

/** Refusals that are part of play rather than mistakes: shown on the bar, not in the error line. */
export const QUIET_REASONS: Readonly<Record<string, true>> = { ON_CYCLE: true, STALE_INPUT: true, STALE_ACTION: true };

// ------------------------------------------------------------------------------------------------ other surfaces
// Each surface lists the reasons it answers and its words for them. Entries written out in full are where the surface
// reads a reason differently from the ground; `sharing` entries repeat the ground's words.

/** A refused `space_auto` or `space_ability` at the helm, as the notice says it. Differs from the ground: a destroyed ship, and Deep Space. */
const HELM = copyTable("helm refusals", "feedback", { ...sharing("NO_TARGET", "INVALID_TARGET", "IMMUNE", "OUT_OF_RANGE", "NO_LINE_OF_SIGHT", "NO_ABILITY", "COOLDOWN", "IN_FLIGHT_PATH", "NOT_AT_HELM"),
  DESTROYED: "Ship disabled", DEEP_SPACE: "Nothing restores Shields in Deep Space", FALLBACK: "Can't do that now" });
export const helmNotice = (reason: string | undefined): Feedback =>
  reason !== undefined && reason !== "FALLBACK" && Object.hasOwn(HELM, reason) ? HELM[reason as keyof typeof HELM] : HELM.FALLBACK;
/** What a press at the helm says when the client itself finds nothing to act on. */
export const HELM_PRESS = copyTable("helm press refusals", "feedback", {
  NOTHING_TO_TARGET: "Nothing to target nearby", SHIP_MOVING: "Can't use while moving",
});

/** The hover tip's line for why a target cannot be fired on from the helm. Differs from the ground's NOT_FACING and NO_LINE_OF_SIGHT. */
const HELM_TIP = copyTable("helm tip refusals", "tooltip", { OFF_CONE: "Not facing target", NO_LINE_OF_SIGHT: "Line of sight blocked" });
const HELM_BLOCK: Readonly<Record<FireBlock, string>> = { OUT_OF_RANGE: REFUSALS.OUT_OF_RANGE, OFF_CONE: HELM_TIP.OFF_CONE, NO_LINE_OF_SIGHT: HELM_TIP.NO_LINE_OF_SIGHT };
export const helmBlockText = (block: FireBlock): string => HELM_BLOCK[block];

/** Why the shard refuses to hand over or take back the helm. Differs from the ground: out of range and the helm. */
const SEAT = copyTable("helm seat refusals", "feedback", { HELM_TAKEN: REFUSALS.HELM_TAKEN, OUT_OF_RANGE: "You are too far from the helm", NOT_AT_HELM: "You are not at the helm" });
/** The words for a refused helm swap, else the ground's. */
export const seatRefusal = (reason: string): Feedback => Object.hasOwn(SEAT, reason) ? SEAT[reason as keyof typeof SEAT] : refusalText(reason);

/** A race beacon's refusals. Differs from the ground: combat and another captain's ship. */
const RACE = copyTable("race refusals", "feedback", { ...sharing("NOT_AT_HELM", "IN_FLIGHT_PATH", "ALREADY_RACING", "NO_RACE", "OUT_OF_RANGE"),
  DESTROYED: HELM.DESTROYED, NOT_YOUR_SHIP: "Not your ship", IN_COMBAT: "In combat",
  FALLBACK: template((action: "start" | "leave") => `Can't ${action} the race`, ["start"], ["leave"]) });
export const raceRefusal = (reason: string | undefined, action: "start" | "leave"): Feedback =>
  reason !== undefined && reason !== "FALLBACK" && Object.hasOwn(RACE, reason) ? RACE[reason as Exclude<keyof typeof RACE, "FALLBACK">] as Feedback : say(RACE, "FALLBACK", action);

/** Warp's and Quick Warp's refusals, from the helm. Differs from the ground: combat. */
const WARP = copyTable("warp refusals", "feedback", { ...sharing("IN_FLIGHT_PATH", "NOT_AT_HELM", "WARP_TOO_SLOW", "WARP_NOT_ALIGNED", "WARP_UNAVAILABLE", "WARP_NEAR_ARRIVAL"),
  DESTROYED: HELM.DESTROYED, IN_COMBAT: "In combat", FALLBACK: "Warp unavailable" });
export const warpRefusal = (reason: string): Feedback => reason !== "FALLBACK" && Object.hasOwn(WARP, reason) ? WARP[reason as keyof typeof WARP] : WARP.FALLBACK;

/** Why a beam is refused: the transporter's own words. Differs from the ground: docked, combat, aboard and a disabled ship. */
export const TRAVEL_TEXT = copyTable("transporter refusals", "feedback", {
  ...sharing("NOT_ON_PAD", "OUT_OF_RANGE", "NO_SHIP", "IN_FLIGHT_PATH", "NOT_ALLOWED"),
  NOT_DOCKED: "No transporter destination nearby",
  IN_COMBAT: "You can't beam while in combat",
  PAD_LOCKED: "Pad not discovered yet",
  NOT_ABOARD: "Board your ship first",
  DESTROYED: "You can't beam from a disabled ship",
  FALLBACK: "Can't use the transporter right now",
});
export const travelRefusal = (reason: string | undefined): Feedback =>
  reason !== undefined && reason !== "FALLBACK" && Object.hasOwn(TRAVEL_TEXT, reason) ? TRAVEL_TEXT[reason as keyof typeof TRAVEL_TEXT]
    : reason === "BUSY" ? REFUSALS.BUSY : TRAVEL_TEXT.FALLBACK;

/** A cabinet's refusals. Differs from the ground: a disabled ship. */
const ARCADE_TEXT = copyTable("arcade refusals", "feedback", {
  ...sharing("OUT_OF_RANGE", "BAGS_FULL"),
  NO_TRIES: "No tries left today",
  DESTROYED: HELM.DESTROYED,
  FALLBACK: "Can't play right now",
});
export const arcadeRefusal = (reason: string | undefined): Feedback =>
  reason !== undefined && reason !== "FALLBACK" && Object.hasOwn(ARCADE_TEXT, reason) ? ARCADE_TEXT[reason as keyof typeof ARCADE_TEXT] : ARCADE_TEXT.FALLBACK;

/**
 * Trade (server/character/trade.ts): what the other captain or the trade's state says; these words ride `trade_state.reason`.
 * Keyed by the reason where the ground has one; the rest are the trade's own events. Differs from the ground: defeated, busy and combat.
 */
export const TRADE = copyTable("trade refusals", "feedback", {
  ...sharing("NOT_ENOUGH_CREDITS"),
  DEFEATED: "Defeated", IN_COMBAT: "In combat", BUSY: "Busy",
  ALREADY_TRADING: "You're already trading",
  CAPTAIN_TRADING: "That captain is already trading",
  CANCELLED: "Trade cancelled",
  CAPTAIN_LEFT: "Trade cancelled: a captain left",
  CAPTAIN_LOGGING_OUT: "Trade cancelled: a captain is logging out",
  PLAYER_DEFEATED: "Trade cancelled: player defeated",
  CREDITS_UNAVAILABLE: "Trade cancelled: not enough credits",
  ITEM_UNAVAILABLE: "Trade cancelled: item missing",
  STACK_CHANGED: "Trade cancelled: offered stack changed",
  INVENTORY_FULL: "Trade cancelled: an inventory is full",
  FAILED: "Trade failed: nothing exchanged",
  CAPTAIN_UNAVAILABLE: "Captain unavailable",
  SELF: "You can't trade with yourself",
  INVITATION_EXPIRED: "Trade invitation expired",
  INVITATION_DECLINED: "Trade invitation declined",
  INVITATION_UNAVAILABLE: "Trade invitation unavailable",
  NONE_OPEN: "No trade open",
  ACTION_UNAVAILABLE: "Trade action unavailable",
  ITEM_NOT_TRADEABLE: "Item not tradeable",
  ITEM_MISSING: "Item no longer in your inventory",
  OFFER_INVALID: "Invalid trade offer",
  CREDITS_INVALID: "Invalid credit amount",
  WRONG_PLACE: "Not in the same location",
  NEEDS_CABIN: "Trading requires a ship's cabin",
  // What the trade window says on its own: an item it will not take.
  NOT_IN_BAGS: "Only inventory items can be traded",
  CANT_TRADE_ITEM: "That item can't be traded",
  STACK_CAP: template((cap: number) => `You can offer ${cap} stacks`, [6]),
});

/** A refusal of a request sent to a named captain, in words that name them. Differs from the ground: the name. */
export const PARTY = copyTable("party refusals", "feedback", {
  NO_SUCH_CAPTAIN: template((name: string) => `No captain named ${name}`, ["Ember"]),
  ALREADY_FRIENDS: template((name: string) => `${name} is already your friend`, ["Ember"]),
  FRIEND_ALREADY_REQUESTED: template((name: string) => `You've already asked ${name}`, ["Ember"]),
});

/** The words a surface gives that differ from the ground's for the same reason: `[surface, reason, words, ground's words]`. */
export const SURFACE_DIFFERENCES: readonly (readonly [surface: string, reason: string, words: string, ground: string])[] = [
  ["helm", "DESTROYED", HELM.DESTROYED, REFUSALS.DESTROYED],
  ["helm", "INVALID", HELM.FALLBACK, REFUSALS.INVALID],
  ["helm tip", "NOT_FACING", HELM_TIP.OFF_CONE, REFUSALS.NOT_FACING],
  ["helm tip", "NO_LINE_OF_SIGHT", HELM_TIP.NO_LINE_OF_SIGHT, REFUSALS.NO_LINE_OF_SIGHT],
  ["helm seat", "OUT_OF_RANGE", SEAT.OUT_OF_RANGE, REFUSALS.OUT_OF_RANGE],
  ["helm seat", "NOT_AT_HELM", SEAT.NOT_AT_HELM, REFUSALS.NOT_AT_HELM],
  ["warp", "DESTROYED", WARP.DESTROYED, REFUSALS.DESTROYED],
  ["warp", "IN_COMBAT", WARP.IN_COMBAT, REFUSALS.IN_COMBAT],
  ["warp", "INVALID", WARP.FALLBACK, REFUSALS.INVALID],
  ["race", "DESTROYED", RACE.DESTROYED, REFUSALS.DESTROYED],
  ["race", "NOT_YOUR_SHIP", RACE.NOT_YOUR_SHIP, REFUSALS.NOT_YOUR_SHIP],
  ["race", "IN_COMBAT", RACE.IN_COMBAT, REFUSALS.IN_COMBAT],
  ["race (start)", "INVALID", say(RACE, "FALLBACK", "start"), REFUSALS.INVALID],
  ["race (leave)", "INVALID", say(RACE, "FALLBACK", "leave"), REFUSALS.INVALID],
  ["travel", "NOT_DOCKED", TRAVEL_TEXT.NOT_DOCKED, REFUSALS.NOT_DOCKED],
  ["travel", "IN_COMBAT", TRAVEL_TEXT.IN_COMBAT, REFUSALS.IN_COMBAT],
  ["travel", "NOT_ABOARD", TRAVEL_TEXT.NOT_ABOARD, REFUSALS.NOT_ABOARD],
  ["travel", "DESTROYED", TRAVEL_TEXT.DESTROYED, REFUSALS.DESTROYED],
  ["travel", "INVALID", TRAVEL_TEXT.FALLBACK, REFUSALS.INVALID],
  ["arcade", "DESTROYED", ARCADE_TEXT.DESTROYED, REFUSALS.DESTROYED],
  ["arcade", "INVALID", ARCADE_TEXT.FALLBACK, REFUSALS.INVALID],
  ["trade", "DEFEATED", TRADE.DEFEATED, REFUSALS.DEFEATED],
  ["trade", "IN_COMBAT", TRADE.IN_COMBAT, REFUSALS.IN_COMBAT],
  ["trade", "BUSY", TRADE.BUSY, REFUSALS.BUSY],
  ["trade", "INVITATION_EXPIRED", TRADE.INVITATION_EXPIRED, REFUSALS.INVITATION_EXPIRED],
  ["party", "NO_SUCH_CAPTAIN", say(PARTY, "NO_SUCH_CAPTAIN", "Ember"), REFUSALS.NO_SUCH_CAPTAIN],
  ["party", "ALREADY_FRIENDS", say(PARTY, "ALREADY_FRIENDS", "Ember"), REFUSALS.ALREADY_FRIENDS],
  ["party", "FRIEND_ALREADY_REQUESTED", say(PARTY, "FRIEND_ALREADY_REQUESTED", "Ember"), REFUSALS.FRIEND_ALREADY_REQUESTED],
];
