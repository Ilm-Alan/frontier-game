// The zone's gameplay ops: combat, loot, inventory, equipment and the weapon, vendors, quests,
// the beam up to your ship. The zone shard answers them; the ground HUD and the zone view consume them.
//
// Public state of zone entities (players, NPCs, enemies, wrecks, interactables) rides on the entity itself and reaches
// every viewer through entity replication; a player's private state reaches only them: `character` (whole on join,
// then `character_update` with any top-level keys replaced) and `combat` (their own combat clock, whole each change).
import type { Said } from "../copy";
import type { AbilityStatusId, UnlockKind } from "../content";
import { statusEntry } from "../combat/statuses";
import { captainName } from "../captain-name";
import { TRADE_STACK_CAP } from "../trade";
import { EQUIPMENT_SLOTS, type EquipmentSlot } from "../gear";
import type { SuitColours } from "../suit";
import type { Commands, Vec3 } from "./envelope";
import { bool, count, finite, id, optional, shape, vector } from "./envelope";
import { serialNumber, type ActionId, type EventId } from "./ids";
import type { Unlocks } from "./ship";
import { COMPLETION_COMMANDS } from "./completion";
import { SHIP_CUSTOMIZATION_COMMANDS } from "./ship";
import { ARCADE_COMMANDS } from "./arcade";
import { MUSIC_TRACKS, type MusicTrack } from "../audio-content";

// ---------------------------------------------------------------------------------------------------- shared shapes

/** A value regenerating from `value` at `asOf` (server ms) at `regenPerSecond`, up to `max`. */
export interface Meter { value: number; max: number; regenPerSecond: number; asOf: number }
/** One item instance: a stack of `count` (gear always 1), with stats from its definition. */
export interface Stack { instanceId: string; itemId: string; count: number }
/** All twelve part sockets and four mod sockets are explicitly nullable. */
export type Equipment = Record<EquipmentSlot, Stack | null>;

/** A face-to-face ground trade, always oriented toward its recipient. */
export interface TradeSide { id: string; name: string; items: Stack[]; credits: number; accepted: boolean }
export interface TradeView { id: string; yours: TradeSide; theirs: TradeSide }
/**
 * A party member's quest offered to this captain until `expiresAt` (server ms): Accept takes it as its giver would
 * give it, cargo included.
 */
export interface QuestShare { shareId: string; questId: string; fromId: string; fromName: string; expiresAt: number }
/**
 * What sharing a quest came to for one party member: offered (SHARING), why they couldn't be offered it, or their
 * answer. Words: the HUD's chat lines.
 */
export type QuestShareResult = "SHARING" | "ON_QUEST" | "DONE" | "INELIGIBLE" | "LOG_FULL" | "BUSY" | "TOO_FAR" | "ACCEPTED" | "DECLINED";

/** An enemy attack's ground, placed at `origin` facing `yaw` (radians about +y, 0 along +z), locked at cast start. */
export type TelegraphShape =
  | { kind: "LINE"; length: number; width: number }
  | { kind: "CONE"; radius: number; arcDegrees: number }
  | { kind: "CIRCLE"; radius: number };
export type Telegraph = TelegraphShape & { origin: Vec3; yaw: number };

/**
 * A cast under way: a player's charged ability, or an enemy's windup (its `abilityId` is the attack's verb). An ability with an
 * area (or an enemy's attack) carries its ground in `shape`, locked where it was cast.
 */
export interface Cast {
  actionId: ActionId;
  abilityId: string;
  targetId?: string;
  startAt: number;
  endAt: number;
  /** An instant (no charge): moving does not cancel it. */
  mobile: boolean;
  /** Sustained recovery, rather than preparation before a hit. */
  channel?: boolean;
  /** Requested horizontal travel for a directional ability, retained while queued. */
  direction?: Vec3;
  /** The ground a ground-targeted press chose, retained while queued: the server brings it within range as it lays the shape. */
  point?: Vec3;
  shape?: Telegraph;
}
/**
 * A timed status on an entity: a self buff (Overclock, Redline, a consumable's), a disorient on an enemy, or a damage
 * over time (`ticks` left). `abilityId` names what put it there; `id` is the status kind.
 */
export interface Status {
  id: string;
  abilityId?: string;
  sourceId: string;
  startAt: number;
  endsAt: number;
  ticks?: number;
  /** Its strength where the source decides it (a slow's share of run speed); absent: the status's authored one. */
  amount?: number;
  /** A stat buff's rating, and an aura's reach in metres: recorded as it is laid (statuses.ts `fields`). */
  stat?: string;
  radius?: number;
  /** An enemy laid it: its control on a captain never diminishes, so it never counts toward the captain's returns. */
  enemy?: true;
}
/** A stationary channel: working an object, or opening a chest or quest container (`objectId` its content id). */
export interface Channel {
  actionId: ActionId;
  kind: "INTERACT" | "CHEST";
  objectId: string;
  startAt: number;
  endAt: number;
}

/** What a viewer may do with a living enemy, a wreck or a treasure chest: loot it, get its kill XP, get quest credit. Per viewer. */
interface Tag { loot: boolean; xp: boolean; quest: boolean }

// ---------------------------------------------------------------------------------------------------- character

interface ObjectiveProgress { id: string; current: number; required: number }
export interface QuestProgress {
  questId: string;
  objectives: ObjectiveProgress[];
  /** Every objective met: turn it in. */
  ready: boolean;
}
export interface BuybackEntry { entryId: string; itemId: string; count: number; price: number }
/** The character as its owner sees it. `character_update` replaces any subset of these keys. */
export interface CharacterView {
  /** Stable character identity, also the session player's id. */
  id: string;
  name: string;
  level: number;
  /** XP within the level, and what the level needs (null at the cap). */
  xp: number;
  xpToNext: number | null;
  credits: number;
  /** Four equipped pack slots; the sixteen built-in slots need no item. */
  bags: (Stack | null)[];
  /** Every shared grid slot in order, including salvage and quest stacks. */
  slots: (Stack | null)[];
  /** Twelve part sockets and four mod sockets; equipment never changes suit appearance. */
  equipment: Equipment;
  /** The weapon in hand, or null when unequipped. */
  weapon: Stack | null;
  /** Active quests in acceptance order, oldest first, including after reconnecting. */
  quests: QuestProgress[];
  completedQuestIds: string[];
  /** Up to five recoverable non-salvage sales, newest first, available at every merchant. */
  buyback: BuybackEntry[];
  /** Discovery ids local to the current shard's world. */
  discoveries: string[];
  /** The current zone's transporter pads this character holds: its main pad and every one reached. */
  padIds: string[];
  /** Consumable cooldown group → when it ends. */
  cooldowns: Record<string, { startAt: number; endsAt: number }>;
  /** Running Tonics, food and drink, by item, in server ms. */
  buffs: { itemId: string; startAt: number; endsAt: number }[];
  /** The ship every captain owns from creation (a beam up from a transporter pad goes there). */
  shipId: string;
  /** Every ship upgrade this character has unlocked: hulls, upgrades, paint and decor items, usable on every hull they own. */
  unlocks: Unlocks;
  /** Permanently heard world tracks, unlocked authoritatively at their world locations. */
  music: { unlocked: MusicTrack[] };
}

/** The player's own combat clock: whole in `session_ready`, then each `combat` carries only the keys that changed. */
export interface CombatView {
  shields: Meter;
  /** The weapon in hand's resources (Focus, Energy, Surge, ...) by resource id: only those its kit uses. */
  meters: Record<string, Meter>;
  inCombat: boolean;
  defeated: boolean;
  haste: number;
  /** The captain's level: what Energy costs and regenerates for them (abilities.ts `resourcePace`). */
  level?: number;
  /** The global Cycle: abilities on the Cycle wait for `endsAt`. */
  cycle: { startAt: number; endsAt: number };
  /** Ability id → its cooldown; `locked`: an enemy's interruption laid it (the bar shows a lockout, not a recharge). */
  cooldowns: Record<string, { startAt: number; endsAt: number; locked?: true }>;
  cast: Cast | null;
  queued: Cast | null;
  /**
 * The kit's auto attack, running (`targetId`) or not. The countdown is `remaining` unhasted ms at `asOf`; it runs at
 * 1 + haste (+ Overclock) independently of Cycles and charges and holds one ready pulse (abilities.ts `autoReadyAt`).
 */
  auto: { abilityId: string; targetId: string | null; remaining: number; asOf: number } | null;
  statuses: Status[];
  /** The weapon's abilities in authored bar order. */
  bar: string[];
  /** The dev sandbox's run-speed multiplier (`zone.speed`); absent outside dev, so server and prediction both run 1x. */
  devSpeed?: number;
}

/** `session_ready.zone`. */
export interface ZoneSession {
  zoneId: string;
  character: CharacterView;
  combat: CombatView;
}

// ---------------------------------------------------------------------------------------------------- events

/** Travels as a row naming its entities by ref, as `CombatHeal` and `CombatLaunch` do (packed.ts, which names every field). */
export interface CombatHit {
  eventId: EventId;
  /** The action or pulse it is from: a launched shot's `CombatLaunch.actionId`. */
  actionId?: ActionId;
  sourceId: string;
  targetId: string;
  abilityId: string;
  /** What reached the target's Shields, overkill included: after its Armour and whatever a Barrier soaked. */
  amount: number;
  /** What a Barrier soaked of the hit before its Shields took any. */
  absorbed?: number;
  crit: boolean;
  /** The target's authoritative public meter after this hit. */
  shields: Meter;
  defeated: boolean;
  /** It broke the target's windup. */
  interrupted: boolean;
  /** A damage-over-time tick or an auto's pulse. */
  periodic?: boolean;
  /** A jump of a chain: the enemy it arced from, and which jump this is (1 is the first). */
  chain?: { from: string; link: number };
}
/** A heal landing: `amount` Shields restored to `targetId` (a captain), its meter after it. */
export interface CombatHeal {
  eventId: EventId;
  sourceId: string;
  targetId: string;
  abilityId: string;
  amount: number;
  shields: Meter;
}
/**
 * A projectile leaving its shooter (shared/shots.ts): its hit (`combat_hit` with the same `actionId`) comes when it
 * lands, `flightMs` later. A blow or an instant ability sends none.
 */
export interface CombatLaunch {
  actionId: ActionId;
  sourceId: string;
  targetId: string;
  abilityId: string;
  /** Milliseconds from now until it lands: the server's tick its hit lands on. */
  flightMs: number;
}
type ActionEndReason = string;
/**
 * A person's conversation: its menu (shared/quests.ts `conversationPages`) follows from the character; a person who
 * offers their shop alone opens `vendor_open` instead.
 */
export type TalkStep = { kind: "CONVERSATION" };
export interface VendorOffer { itemId: string; price: number }

export const ZONE_REFUSALS = [
  "INVALID", "IN_COMBAT", "BUSY", "ON_CYCLE", "ON_COOLDOWN", "NO_TARGET", "INVALID_TARGET", "OUT_OF_RANGE", "TOO_FAR",
  "NO_LINE_OF_SIGHT", "NOT_FACING", "DEFEATED", "NOT_DEFEATED", "BAGS_FULL",
  "INCAPACITATED", "SILENCED", "IMMUNE", "ROOTED", "MOVING",
  "NOT_ENOUGH_CREDITS", "LEVEL_TOO_LOW", "WRONG_SLOT", "MOD_ALREADY_EQUIPPED", "NOT_IN_KIT", "NOT_OWNED", "NOT_EMPTY", "NO_LOOT",
  "QUEST_UNAVAILABLE", "QUEST_LOG_FULL", "OBJECTIVE_INCOMPLETE", "CHOICE_REQUIRED", "NO_SHIP", "NO_EFFECT", "CHEST_EMPTY",
  "NOT_SOLD_HERE", "CARRY_LIMIT", "STALE_INPUT", "STALE_ACTION", "NOT_UNLOCKED", "TIER_LOCKED", "BLOCKED", "ALREADY_UNLOCKED",
  "ALREADY_FLYING", "NOT_ON_PAD", "NOT_DOCKED", "NOT_STILL", "NO_GROUND", "SPENT",
] as const;
/** Why a zone command was refused (`command_result.reason`), and why an action ended early (`action_end.reason`). */
export type ZoneRefusal = (typeof ZONE_REFUSALS)[number];
/** A cast refused for want of a resource (`NOT_ENOUGH_FOCUS`): one per resource in content/resources.ts. */
export const notEnough = (resource: string) => `NOT_ENOUGH_${resource}`;
/** A Jolt refused because the meter it restores is already full (`FULL_SHIELDS`, `FULL_FOCUS`). */
export const alreadyFull = (restores: string) => `FULL_${restores}`;

// ---------------------------------------------------------------------------------------------------- client ops

/** An equip target: `WEAPON`, an equipment socket id, or one of `BAG_1`…`BAG_4`. */
type EquipSlot = string;
const slotId = (value: unknown) => value === "WEAPON" || (EQUIPMENT_SLOTS as readonly unknown[]).includes(value) ||
  (typeof value === "string" && /^BAG_[1-4]$/.test(value));
const index = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value < 512;
const target = (value: unknown) => value === null || id(value);

/**
 * The character's own panels (bags, character, quest log), answered alike in a zone and in space: the system shard
 * takes them too (SPACE_COMMANDS), so the panels work at the helm and aboard.
 */
export const CHARACTER_COMMANDS: Commands = {
  ...COMPLETION_COMMANDS,
  music_heard: (d) => shape(d, ["trackId"]) && typeof d.trackId === "string" && Object.hasOwn(MUSIC_TRACKS, d.trackId),
  equip: (d) => shape(d, ["instanceId"], ["slot"]) && id(d.instanceId) && optional(d, "slot", slotId),
  // A pack dragged out of its socket names the bag slot it was dropped on.
  unequip: (d) => shape(d, ["slot"], ["to"]) && slotId(d.slot) &&
    (d.to === undefined || (/^BAG_/.test(d.slot as string) && index(d.to))),
  item_move: (d) => shape(d, ["from", "to"]) && index(d.from) && index(d.to),
  item_use: (d) => shape(d, ["instanceId"]) && id(d.instanceId),
  item_destroy: (d) => shape(d, ["instanceId"]) && id(d.instanceId),
  buff_cancel: (d) => (shape(d, ["itemId"]) && id(d.itemId)) ||
    (shape(d, ["status"]) && typeof d.status === "string" && statusEntry(d.status)?.rule.side === "SELF"),
  quest_abandon: (d) => shape(d, ["questId"]) && id(d.questId),
  quest_accept: (d) => shape(d, ["questId"]) && id(d.questId),
  quest_share: (d) => shape(d, ["questId"]) && id(d.questId),
  quest_share_accept: (d) => shape(d, ["shareId"]) && id(d.shareId),
  quest_share_decline: (d) => shape(d, ["shareId"]) && id(d.shareId),
  trade_invite: (d) => (shape(d, ["targetId"]) && id(d.targetId)) ||
    (shape(d, ["name"]) && captainName(d.name) !== null),
  trade_join: (d) => shape(d, ["inviteId"]) && id(d.inviteId),
  trade_decline: (d) => shape(d, ["inviteId"]) && id(d.inviteId),
  trade_offer: (d) => shape(d, ["items", "credits"]) && Array.isArray(d.items) && d.items.length <= TRADE_STACK_CAP &&
    d.items.every(id) && new Set(d.items).size === d.items.length &&
    typeof d.credits === "number" && Number.isSafeInteger(d.credits) && d.credits >= 0,
  trade_accept: (d) => shape(d, []),
  trade_cancel: (d) => shape(d, []),
};

export const ZONE_COMMANDS: Commands = {
  ...CHARACTER_COMMANDS,
  ...SHIP_CUSTOMIZATION_COMMANDS,
  // A zone's own cabinets (content `Zone.cabinets`) play as a ship's do.
  ...ARCADE_COMMANDS,
  cast: (d) => shape(d, ["abilityId", "targetId"], ["direction", "point", "seenAt"]) && id(d.abilityId) && target(d.targetId) &&
    optional(d, "direction", value => vector(value, 3) && value[1] === 0 && Math.hypot(value[0]!, value[2]!) <= 1.01) &&
    optional(d, "point", value => vector(value, 3)) &&
    optional(d, "seenAt", finite),
  auto: (d) => shape(d, ["on", "targetId"]) && bool(d.on) && target(d.targetId),
  cancel: (d) => shape(d, [], ["actionId"]) && optional(d, "actionId", serialNumber),
  interact: (d) => shape(d, ["entityId"], ["takeAll"]) && id(d.entityId) && optional(d, "takeAll", bool),
  loot_take: (d) => shape(d, ["sourceId"], ["index"]) && id(d.sourceId) && optional(d, "index", index),
  vendor_buy: (d) => shape(d, ["vendorId", "itemId", "count"]) && id(d.vendorId) && id(d.itemId) && count(d.count, 200),
  vendor_sell: (d) => shape(d, ["vendorId", "instanceId"]) && id(d.vendorId) && id(d.instanceId),
  vendor_buyback: (d) => shape(d, ["vendorId", "entryId"]) && id(d.vendorId) && id(d.entryId),
  quest_complete: (d) => shape(d, ["questId", "choice"]) && id(d.questId) && (d.choice === null || index(d.choice)),
  quest_talk: (d) => shape(d, ["questId", "objectiveId"]) && id(d.questId) && id(d.objectiveId),
  talk_shop: (d) => shape(d, []),
  /** Back from the shop to the person's menu, in the same conversation. */
  talk_menu: (d) => shape(d, []),
  talk_end: (d) => shape(d, []),
  respawn: (d) => shape(d, []),
  navigation: (d) => shape(d, []),
  transport: (d) => shape(d, []),
  beam_up: (d) => shape(d, ["shipId"]) && (d.shipId === null || id(d.shipId)),
};

declare module "./entities" {
  interface Entity {
    /** Zone: NPC and enemy content ids; an OBJECT's interactable id; a CHEST's treasure chest or quest container id; a TRAINING target's id. */
    npcId?: string;
    enemyId?: string;
    objectId?: string;
    chestId?: string;
    trainingId?: string;
    /**
 * Enemies and wrecks, per viewer: hostile toward this viewer (it would attack them on sight, or is fighting them or
 * their party; server Encounters.hostile), else neutral. Their nameplate and target frame are coloured by it.
 */
    hostile?: boolean;
    /** Players (always): the weapon in hand (item and weapon type), null while unarmed. */
    weapon?: { itemId: string; typeId: string } | null;
    /** Players (always): the suit's colours, chosen at creation; armour is never replicated as appearance. */
    colours?: SuitColours;
    shields?: Meter;
    inCombat?: boolean;
    defeated?: boolean;
    cast?: Cast | null;
    /**
     * Enemies: the dash ending a landed move (`abilityId` its verb), from `startAt` until `endAt` at the latest (a wall,
     * the leash or a control ends it sooner, when it clears).
     */
    dash?: { abilityId: string; startAt: number; endAt: number } | null;
    statuses?: Status[];
    channel?: Channel | null;
    /** Enemies: idle, fighting, or walking home after a fight (untargetable). */
    state?: "IDLE" | "ACTIVE" | "EVADING";
    /** Enemies and wrecks: someone owns this life (per-viewer rights come in `tag`). */
    tapped?: boolean;
    /**
     * Wrecks and bodies: when the remains go (server ms); a fallen player's own entity carries their body's, the moment
     * they are made to respawn.
     */
    corpseExpiresAt?: number;
    /** A captain's body (a CORPSE): the player it was, whose suit it wears. */
    bodyOf?: string;
    /** Enemies, wrecks, bodies and treasure chests: this viewer's own rights on it (each viewer is sent its own). */
    tag?: Tag;
    /** Treasure chests and quest containers, per viewer: opened by them (a treasure chest, this spawn). */
    opened?: boolean;
  }
  interface SessionExtensions { zone?: ZoneSession }
  interface ServerEvents {
    trade_invite: { invitation: PartyInvitation | null };
    /** `reason` is a refusal or cancellation for Feedback; `completedWith` names the other captain of a finished trade. */
    trade_state: { trade: TradeView | null; reason?: Said<"feedback"> | undefined; completedWith?: string };
    /** A party member's quest offered to this captain; null when that offer is gone (answered, lapsed, or they left). */
    quest_shared: { share: QuestShare | null };
    /** To the sharer: what sharing `questId` came to for party member `name`, or their answer. */
    quest_share_result: { name: string; questId: string; result: QuestShareResult };
    character: CharacterView;
    character_update: Partial<CharacterView>;
    combat: Partial<CombatView>;
    combat_hit: CombatHit;
    combat_heal: CombatHeal;
    combat_launch: CombatLaunch;
    action_start: { sourceId: string; action: Cast };
    action_end: { sourceId: string; actionId: ActionId; outcome: "COMPLETE" | "CANCELLED"; reason?: ActionEndReason };
    /** A player used a consumable (to nearby players): the item says its gesture (suit press or flask sip) and its flare. */
    item_used: { sourceId: string; itemId: string };
    /**
 * KILL: a ground or space kill (`sourceId` the enemy's content id); PICKUP: a mined fragment scooped, each carrying its
 * rock's award (they burst as one running total); WORK: a race finished (shared/work.ts).
 */
    xp_gain: { amount: number; source: "KILL" | "QUEST" | "WORK" | "PICKUP"; sourceId: string };
    /** A captain reached `level`: to them, and on the ground to every player near, who see its light round them. */
    level_up: { sourceId: string; level: number };
    item_received: { itemId: string; count: number; source: "LOOT" | "VENDOR" | "TRADE" | "ARCADE" | "DEV" };
    /** Credits a trade paid you (a quest's come in `quest_completed`, a race's in `race_done`; sales report as `sold`). */
    credits_received: { amount: number };
    /** Items sold to a ground vendor: one stack, or every salvage stack cashed in at once. */
    sold: { items: { itemId: string; count: number }[]; credits: number };
    /** `refused`: why a take left what it did in this window (BAGS_FULL: the bags held no more of it). */
    loot_window: { sourceId: string; name: string; items: (Stack | null)[]; refused?: string };
    loot_closed: { sourceId: string };
    /** Open or refresh conversation `talk`; its ID rejects late messages after the player closes it. */
    dialog_open: { talk: string; npcId: string; step: TalkStep };
    /** What the captain sees at interactable `objectId` as their work there ends: quest `questId`'s look or USE step `id`. */
    look: { objectId: string; questId: string; id: string };
    /** A merchant's commerce window. */
    vendor_open: { talk: string; vendorId: string; npcId: string; stock: VendorOffer[] };
    /** A quest turned in, with all it gave: options newly learned, items, credits, XP paid (capped at the level cap), and any stocked upgrades refunded. */
    quest_completed: { questId: string; unlocks: { kind: UnlockKind; id: string }[]; items: { itemId: string; count: number }[]; credits: number; xp: number; refunded?: { kind: UnlockKind; id: string; credits: number }[] };
    /** To a fallen captain: their inventory's salvage, left on their body where they fell. */
    salvage_dropped: { items: Record<string, number> };
  }
  interface ClientCommands {
    music_heard: { trackId: MusicTrack };
    trade_invite: { targetId: string } | { name: string };
    trade_join: { inviteId: string };
    trade_decline: { inviteId: string };
    trade_offer: { items: string[]; credits: number };
    trade_accept: Record<string, never>;
    trade_cancel: Record<string, never>;
    cast: { abilityId: string; targetId: string | null; direction?: Vec3; point?: Vec3; seenAt?: number };
    auto: { on: boolean; targetId: string | null };
    cancel: { actionId?: ActionId };
    equip: { instanceId: string; slot?: EquipSlot };
    unequip: { slot: EquipmentSlot | "WEAPON" | "BAG_1" | "BAG_2" | "BAG_3" | "BAG_4"; to?: number };
    item_move: { from: number; to: number };
    item_use: { instanceId: string };
    item_destroy: { instanceId: string };
    /** Right-clicked off: the running Tonic, food or drink of `itemId`, or the captain's own ability buff `status`. */
    buff_cancel: { itemId: string } | { status: AbilityStatusId };
    /** `takeAll`: a loot source opens and gives all it holds in this one command; what could not be taken stays open. */
    interact: { entityId: string; takeAll?: boolean };
    loot_take: { sourceId: string; index?: number };
    vendor_buy: { vendorId: string; itemId: string; count: number };
    vendor_sell: { vendorId: string; instanceId: string };
    vendor_buyback: { vendorId: string; entryId: string };
    quest_accept: { questId: string };
    quest_complete: { questId: string; choice: number | null };
    /** Says a quest's TALK step to the person the conversation is with: it counts once. */
    quest_talk: { questId: string; objectiveId: string };
    /** The conversation's shop page: the person's shop opens in its place. */
    talk_shop: Record<string, never>;
    talk_menu: Record<string, never>;
    /** The player closed the conversation: it goes no further. */
    talk_end: Record<string, never>;
    quest_abandon: { questId: string };
    /** Offers the quest to every party member in presence range (shared/quests.ts `shareRefusal` judges each). */
    quest_share: { questId: string };
    quest_share_accept: { shareId: string };
    quest_share_decline: { shareId: string };
    respawn: Record<string, never>;
    /** The navigation panel's list (`navigation` back). */
    navigation: Record<string, never>;
    /**
     * The interact key on a pad: beams to the only place offered (aboard your own ship), else the answer carries the
     * navigation list to show, and a refusal is the usual one.
     */
    transport: Record<string, never>;
    /** From a pad: aboard your own ship (null), or a group member's or friend's docked at this zone. */
    beam_up: { shipId: string | null };
  }
}
