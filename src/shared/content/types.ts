// The shapes of everything under content/: typed modules of plain data, so the compiler checks what is authored. The
// loader (validate.ts) also checks every file at load: every number in range, every reference resolved (content/systems/
// is Space's: space.ts and its siblings load it). Content holds what a designer authors, in seconds and metres; formulas
// stay in rules.ts and its siblings.
import type { BodyKind, StationModel } from "../space";
import type { WaypointSource } from "../waypoint";
import type { FieldKind } from "../fields";
import type { Loadout, PartSocket } from "../gear";
import type { RoomLayout } from "../world";
import type { FixtureKind, LightBand } from "../fixtures";
import type { Acoustic, MusicArea } from "../audio-content";
import type { EnemyAutoVerb, EnemyVerb } from "../enemy-verbs";
import type { CueId } from "../../../build/audio/recipes";
import type { DepotModel } from "../depot-shape";
import type { TrafficLaneSource, TrafficVehicle } from "../traffic";
import type { PaletteKey } from "../../../content/palette";
import type { LandmarkId } from "../landmarks";
import type { RoomDesign, ScreenRole } from "../room-kit";

export type Vec3 = readonly [number, number, number];

/** Authored levels and captain progression share this cap; gear cannot outlevel the captain's ceiling. */
export const LEVEL_MAX = 20;
/** The loose style families hulls, room designs and decor belong to: a hint for matching and sorting, never a restriction. */
export const FAMILIES = ["FLEET", "FRONTIER"] as const;
export type Family = (typeof FAMILIES)[number];
export const FAMILY_NAMES: Readonly<Record<Family, string>> = { FLEET: "Fleet", FRONTIER: "Frontier" };

/** Permanent painted ships, upgrades, furnishings, room designs (helm designs included) and lighting moods. */
export const UNLOCK_KINDS = ["HULL", "UPGRADE", "DECOR", "ROOM", "MOOD"] as const;
export type UnlockKind = (typeof UNLOCK_KINDS)[number];
/** The cabin's lighting moods (src/shared/interior.ts sets each on the fittings): one choice for the whole ship. */
export const MOODS = ["WARM", "COOL", "DIM", "VIVID"] as const;
export type InteriorMood = (typeof MOODS)[number];
/** The mood every captain has; the others are learned for good from a MOOD item, bought or found. */
export const FREE_MOOD: InteriorMood = "WARM";

// Abilities (abilities.ts).
/** The built-in weapon definition; empty hands never need an inventory item or a geometry (their stance is build/weapons/fists.ts). */
export const UNARMED_WEAPON = {
  id: "FISTS", baselines: ["PUNCH"], abilities: ["PUNCH"], cycle: 1.5, range: 2, fire: "auto_jab", shot: { trail: null, scale: 1, muzzle: 0 },
} as const satisfies Pick<WeaponType, "id" | "baselines" | "cycle" | "range" | "shot"> & { abilities: readonly string[]; fire: string };
/**
 * The ground ability bar: BAR_SLOTS slots, each a binding `ability1`–`ability20` (client/input/bindings.ts), the first
 * BAR_ROW bound to keys 1–9, 0 by default. The client stands them in rows of five (hud/bar-slot.ts BAR_COLUMNS).
 * A kit fills the bar in order by default, so a longer kit would put abilities where no slot holds them.
 */
export const BAR_ROW = 10;
export const BAR_SLOTS = 2 * BAR_ROW;
/** The most abilities a weapon kit may hold: the bar always keeps room for a Jolt and a Tonic. */
export const KIT_MAX = BAR_SLOTS - 2;
/** An Instant resolves at once, a Charged at the end of its charge, an Auto pulses on its independent interval. */
export type AbilityKind = "INSTANT" | "CHARGED" | "AUTO";
/**
 * Who an ability is aimed at. Directed needs the target in the caster's frontal 180°; Self has no target (with an `area` it
 * reaches the enemies in a shape from the caster); Ground is placed on the ground within range (combat/area.ts); Friendly
 * names any captain (yourself, your party, another captain: range and sight, no facing) and is the caster when no friendly
 * is targeted. `hostile`: aimed at one enemy; `placed`: the press names a point on the ground; `friendly`: aimed at a captain.
 * A new kind is one more entry here.
 */
export const ABILITY_TARGETS = {
  DIRECTED: { hostile: true, placed: false, friendly: false, either: false },
  SELF: { hostile: false, placed: false, friendly: false, either: false },
  GROUND: { hostile: false, placed: true, friendly: false, either: false },
  FRIENDLY: { hostile: false, placed: false, friendly: true, either: false },
  /** A captain or an enemy, whichever is targeted (the caster with none): a friend is judged as Friendly, an enemy as Directed. */
  EITHER: { hostile: false, placed: false, friendly: false, either: true },
} as const satisfies Readonly<Record<string, { hostile: boolean; placed: boolean; friendly: boolean; either: boolean }>>;
export type AbilityTarget = keyof typeof ABILITY_TARGETS;
/** A resource id (resources.ts): what an ability spends, restores or grants. */
export type Resource = string;
/**
 * A resource a character carries, as data: Focus, Energy and Surge are three entries, and a new resource (Heat: gained by
 * firing, decaying out of combat) is one more entry plus abilities that GAIN or spend it.
 */
export interface ResourceDef {
  id: string;
  name: string;
  /** Most held at level 1. */
  max: number;
  /** Grows the most held by this much each level past the first, without end. */
  perLevel?: number;
  /** Units a second, by the combat state; negative decays toward zero. */
  regen: { inCombat: number; outOfCombat: number };
  /** The value it begins at, and returns to on a refill. */
  start: "FULL" | "EMPTY";
  /** CHARACTER: kept across weapon swaps and held while defeated. KIT: back to its start when a kit is equipped and on defeat. */
  scope: "CHARACTER" | "KIT";
  /** When the HUD shows it and gains count: ANY ability of the kit costs, restores or grants it; COST only when some ability costs it (a spender). */
  shownBy: "ANY" | "COST";
  /** A meter bar, or pips for a small stack. Pips are whole: no regen, and only whole gains, costs and drains. */
  display: "BAR" | "PIPS";
  /** The least a whole-spend ability needs (default 1). */
  minimumSpend?: number;
  /** Pips only: out of combat one whole pip is lost every this many seconds, the first that long after combat ends. */
  drainSeconds?: number;
}
/** What using an ability takes: `amount` of a resource, or (omitted) every unit held, at least the resource's minimum spend. */
export interface AbilityCost { resource: Resource; amount?: number }
/** What an ability leaves behind: a status on its caster (Overclock, Redline) or on its target (Disoriented). */
export type AbilityStatus =
  | { id: "OVERCLOCK"; autoHaste: number; surgeSeconds: readonly number[] }
  | { id: "REDLINE"; speedBonus: number; seconds: number }
  | { id: "DISORIENTED"; seconds: number }
  | { id: "SLOWED"; seconds: number; speedReduction: number }
  | { id: "ROOTED"; seconds: number }
  | { id: "STASIS"; seconds: number; restoreFraction: number }
  | { id: "ISOLATION_FIELD"; seconds: number }
  /** Cannot move or act for `seconds`; damage does not end it. */
  | { id: "STUNNED"; seconds: number }
  /** Cannot use abilities (autos fire on) for `seconds`; setting it ends the target's cast. */
  | { id: "SILENCED"; seconds: number }
  /** Thrown `distance` metres directly away from its source at once, then held `seconds` while it flies. */
  | { id: "KNOCKED_BACK"; seconds: number; distance: number }
  /** Dragged up to `distance` metres toward its source at once, then held `seconds` while it flies. */
  | { id: "PULLED"; seconds: number; distance: number }
  /** `affects`: the ability tag whose charged attacks it speeds. */
  | { id: "HOT_LAUNCH"; seconds: number; affects: string }
  /** `affects`: the ability tag whose attacks it empowers. */
  | { id: "OVERDRIVE"; seconds: number; damageBonus: number; costBonus: number; costResource: Resource; affects: string }
  /** A debuff on a captain: `stat` is lowered by `amount` as a Tonic raises it (power, crit and impact subtract; armor adds to the damage taken). Not Haste, which has no floor. */
  | { id: "WEAKENED"; seconds: number; stat: Exclude<Rating, "haste">; amount: number }
  /** A stat buff on a captain or an enemy: `stat` is raised by `amount` as a Tonic raises it (power, haste, crit, impact add; armor cuts damage taken). */
  | { id: "BOLSTERED"; seconds: number; stat: Rating; amount: number }
  /** What an Absorb leaves (an ABSORB effect lays it; its points are recorded on the status): damage is soaked first. */
  | { id: "BARRIER"; seconds: number }
  /** An aura its bearer carries: every party member (every ally enemy, on an enemy) within `radius` is Bolstered in `stat` by `amount` while in range. */
  | { id: "RADIANCE"; seconds: number; radius: number; stat: Rating; amount: number }
  /** Forces an enemy to attack the taunter while it lasts, and sets the taunter's threat to the top and a margin. */
  | { id: "TAUNTED"; seconds: number }
  /** A marked enemy: hits on it from the captain who marked it restore `share` of what they dealt as Shields to that captain and their party within `radius`. */
  | { id: "CONDUCTIVE"; seconds: number; share: number; radius: number }
  /** What an Absorb with a lockout leaves (its ABSORB effect lays it): the same ability's Barrier is refused while it lasts. */
  | { id: "SPENT"; seconds: number };
export type AbilityStatusId = AbilityStatus["id"];
/**
 * Hard-control categories: statuses of one category share boss immunities across every attacker, and (`diminishes`)
 * diminishing returns between captains. An enemy's control on a captain never diminishes whatever the category.
 */
export const CONTROL_CATEGORIES = {
  INCAPACITATE: { diminishes: true },
  ROOT: { diminishes: true },
  SILENCE: { diminishes: true },
  DISPLACE: { diminishes: true },
} as const satisfies Readonly<Record<string, { diminishes: boolean }>>;
export type StatusControl = keyof typeof CONTROL_CATEGORIES;
/**
 * What a status does, as the flags every consumer reads: movement, action gating, crowd control, damage breaks, the
 * Stasis hold and the chips' harm tint. It is the `rule` of the status's registry entry (combat/statuses.ts).
 */
export interface StatusRule {
  /** SELF: a buff its caster carries, gone with the weapon. HOSTILE: a control laid on an enemy. */
  side: "SELF" | "HOSTILE" | "FRIENDLY";
  /** The crowd-control category its diminishing returns and immunities share. */
  control?: StatusControl;
  /** No running. */
  immobilizes?: true;
  /** No casting, firing or other actions. */
  incapacitates?: true;
  /** No abilities (its auto fires on); a cast under way ends as it is laid. */
  silences?: true;
  /** Thrown away from, or dragged toward, its source as it lands (the status's `distance`). */
  displaces?: "AWAY" | "TOWARD";
  /** Any damage that reaches the holder's Shields ends it. */
  breaksOnDamage?: true;
  /** Blocks damage and new harmful effects. */
  immunity?: true;
  /** One target per source at a time; the held target recovers `restoreFraction` of its Shields each second. */
  holds?: true;
  /** Casting its ability again while it lasts cancels it. */
  toggle?: true;
  /** A harmful chip. */
  harmful?: true;
  /** A stat buff: its bearer's `stat` is raised by its `amount` (the live status's own) while it lasts. */
  rated?: true;
  /** Soaks damage before Shields, `amount` points of it, then ends. */
  absorbs?: true;
  /** Every captain's hit that lands on the bearer gives that captain its `amount` share of the damage back as Shields. */
  conducts?: true;
  /** The ability that laid it may not lay its Barrier on the bearer again while it lasts. */
  spent?: true;
  /** A carrier of an aura: while it lasts, every ally within its `radius` carries its stat buff, refreshed as they stay in range. */
  aura?: true;
  /** The stat buff an aura lends its allies, and an enemy's support lays (a captain's own is authored as any status). */
  lends?: true;
  /** Forces an enemy to attack its source for as long as it lasts, and sets the source's threat to the top and a margin. */
  taunts?: true;
}
/** A burn that scales with the units of a resource an ability spends whole. */
export interface AbilityDotTiers {
  /** Total burn coefficient by units spent: index 0 is one unit; paired with `ticks`. */
  totals: readonly number[];
  /** Tick count by units spent: index 0 is one unit; paired with `totals`. */
  ticks: readonly number[];
}
/**
 * What an ability does, resolved in list order by the server (Combat.apply). A DAMAGE, INTERRUPT or DOT strikes the
 * target (once per resolution); a SPLASH or CHAIN rides the DAMAGE before it; a GAIN rides an attack, granted as it fires.
 */
export type AbilityEffect =
  /** `coefficient` per point of power (`tiers`: by units of the spent resource instead); `rear` from the target's rear 180°. */
  | { kind: "DAMAGE"; coefficient?: number; rear?: number; tiers?: readonly number[]; if?: "INTERRUPTED" }
  /** Breaks an interruptible enemy windup. On an enemy's attack it ends a captain's charge or channel and locks that ability for `lockoutSeconds`. */
  | { kind: "INTERRUPT"; lockoutSeconds?: number }
  /** Every other living enemy within `radius` metres of the target takes `share` of the hit. */
  | { kind: "SPLASH"; radius: number; share: number }
  /** After the target it jumps to the nearest other living enemy in sight within `range` metres of the one just struck, up to `jumps` times and never to one already struck, each jump dealing `share` of the hit before it. */
  | { kind: "CHAIN"; jumps: number; range: number; share: number }
  /** Damage over time at a nominal 3-second interval; refresh replaces the burn and keeps its next tick's phase. */
  | { kind: "DOT"; ticks: number; interval: number; coefficient: number; tiers?: AbilityDotTiers }
  /** `radius`: the status lands on every enemy within it of the caster, not on the target. */
  | { kind: "STATUS"; status: AbilityStatus; radius?: number }
  /** Moves the caster up to `distance` metres. */
  | { kind: "TELEPORT"; distance: number }
  /** Restores `share` of the resource's most held over `seconds` while the caster stands still. */
  | { kind: "RESTORE"; resource: Resource; share: number; seconds: number }
  /** Firing the attack grants `amount` of a resource (while the kit has something to spend it on). */
  | { kind: "GAIN"; resource: Resource; amount: number }
  /** Restores a captain's Shields by `coefficient` of a hit (a hit of coefficient 1: the level's damage with Power). Never past the most; threat is the healer's (half a point per point healed, split among the enemies fighting the healed captain). `radius`: every party member within it of the caster instead, the caster too. */
  | { kind: "HEAL_OTHER"; coefficient: number; radius?: number }
  /** Lays a Barrier on its target that soaks `coefficient` of a hit in damage before Shields take any, for `seconds`. `lockoutSeconds`: the target can't take this ability's Barrier again for that long. */
  | { kind: "ABSORB"; coefficient: number; seconds: number; lockoutSeconds?: number }
  /** Healing over time at a nominal 3-second interval: `coefficient` of a hit each tick, `ticks` times; refresh replaces it and keeps its next tick's phase. */
  | { kind: "HOT"; ticks: number; interval: number; coefficient: number }
  /** A channel held on the target: `coefficient` of a hit each second for `seconds` while the caster stands still. */
  | { kind: "BEAM"; coefficient: number; seconds: number }
  /** Fills a captain's Shields to their most. */
  | { kind: "REFILL" }
  /** Raises a fallen captain where they lie, with `share` of their Shields, before they respawn; they keep the salvage still on their body. */
  | { kind: "RAISE"; share: number }
  /** On a captain: ends one harmful effect (the newest). On an enemy: ends one effect that helps it (the newest). */
  | { kind: "CLEANSE" }
  /** A long buff on a captain, kept as food is: `shields` (a share) more of their most Shields for `minutes` of play, ending at defeat. */
  | { kind: "BOON"; shields: number; minutes: number };
export type AbilityEffectKind = AbilityEffect["kind"];
/** A burst of visible rounds: how many, and the seconds between them (the fire clip and the trail keep one cadence). */
export interface ShotBurst { count: number; gap: number }
/**
 * How a shot looks and sounds (client/presentation.ts). A weapon type declares its default (`WeaponType.shot`) and an ability
 * overrides what differs (`Ability.presentation.shot`). `trail` and `strike` are effect ids (client/view/effect-ids.ts),
 * `palette` an effects colour family (view/effects.ts), `travel` a cue id. How fast it flies is gameplay (`shotSpeed`).
 */
export interface ShotLook {
  trail: string | null; scale: number; muzzle: number; lands?: true; strike?: string; burns?: number; palette?: string; burst?: ShotBurst;
  /** The cue that carries the round from the muzzle to where it lands: a slow or visible round. */
  travel?: string;
  /** Its report is the round arriving: it plays where it lands, and the muzzle gives the plain `fire` under it. */
  landing?: true;
}
/** A camera kick on a landed hit: `metres` back along the view for `ms`, times the Surge spent when `perSurge`; `local`: only the captain's own hit. */
export interface HitKick { metres: number; ms: number; perSurge?: true; local?: true }
/** What a self cast or a charged release shows: an effect at the caster's `anchor` (or, `to` the target, from it), at the start of the cast or as it lets go. */
export interface AbilityRelease { effect: string; on: "START" | "END"; anchor: "feet" | "muzzle"; to?: "TARGET"; palette?: string }
/**
 * An ability's presentation as data. Its shot is its weapon type's `shot` under `shot`; its fire and charge clips are its
 * weapon type's model file's (build/weapons/<type>.ts), found by the ability's id, else the stance's default.
 */
export interface AbilityPresentation {
  shot?: Partial<ShotLook>;
  /** Seconds from the shot's message to its first round leaving the muzzle (a raked burst swings out first, a punch lands late). */
  firstRound?: number;
  /** A camera kick on each landed hit. */
  kick?: HitKick;
  /** An effect that flares where a hit lands on its target's rear arc. */
  rear?: string;
  /** The shot's trail takes the Surge it spent as its power. */
  power?: "SURGE";
  /** The person action the caster plays (a name of the person's set `actions`); omitted, a directed ability plays its fire clip. */
  gesture?: string;
  release?: AbilityRelease;
}
export interface Ability {
  id: string;
  name: string;
  /** The HUD's glyph id. */
  icon: string;
  kind: AbilityKind;
  target: AbilityTarget;
  /** Starts (and waits for) the weapon type's Cycle. Off-Cycle abilities neither start nor wait for one. */
  onCycle: boolean;
  /** Seconds (CHARGED only). */
  charge: number;
  /** Seconds. */
  cooldown: number;
  /** An auto's unhasted seconds from one pulse to the next. */
  interval?: number;
  /** A multiple of the carrying weapon's range; omitted, it has the weapon's own. */
  range?: number;
  /** Spent on use. */
  costs: readonly AbilityCost[];
  /** Data hooks that statuses name, such as the rockets Hot Launch and Overdrive act on. */
  tags?: readonly string[];
  effects: readonly AbilityEffect[];
  /**
   * The shape its effects reach: every enemy inside takes them, however many (combat/area.ts). A Self ability's is a cone,
   * line or point-blank circle from its caster; a Ground ability's (always required, a circle or a line) is laid where the
   * press placed it. Omitted on a Directed ability, whose effects reach its one target.
   */
  area?: TelegraphShape;
  /** The share of the threat its hits, burns and controls add on an enemy, 1 by default (a tank's, above 1; a hot hand's, below). */
  threat?: number;
  /** Metres a second its shot crosses at, landing its hit when it arrives (shared/shots.ts); 0 lands at once. Omitted: its weapon type's. */
  shotSpeed?: number;
  /** The sound cue it resolves with (build/audio); omitted, the carrying weapon type's fire cue. */
  sound?: string;
  /** How it looks, moves and shows itself beyond its weapon type's defaults (client/presentation.ts); omitted, it takes them. */
  presentation?: AbilityPresentation;
}

/** Omitted mechanics have no effect; Cycle and targeting remain explicitly authored. */
export const ABILITY_DEFAULTS = { charge: 0, cooldown: 0, costs: [] } as const;
export type AuthoredAbility = Omit<Ability, keyof typeof ABILITY_DEFAULTS> &
  Partial<Pick<Ability, keyof typeof ABILITY_DEFAULTS>>;

/** The abilities one weapon type's kits may carry (ability-pools.ts); an ability sits in one pool. FISTS names unarmed combat. */
export interface AbilityPool {
  id: string;
  weaponType: string;
  abilities: readonly string[];
}

/** The weapon type whose kits may carry an ability: its pool's. */
export function abilityCarrier(pools: Iterable<AbilityPool>, abilityId: string): string | undefined {
  for (const pool of pools) if (pool.abilities.includes(abilityId)) return pool.weaponType;
  return undefined;
}

// Weapon types (weapon-types.ts).
export interface WeaponType {
  id: string;
  name: string;
  /** A weapon's kit must carry at least one of these baseline attacks. */
  baselines: readonly string[];
  /** The global cooldown, seconds. */
  cycle: number;
  /** Metres. */
  range: number;
  /** The shot its damaging abilities have unless their own `presentation.shot` differs. */
  shot: ShotLook;
  /** Metres a second its abilities' shots cross at, unless an ability has its own (shared/shots.ts). */
  shotSpeed: number;
  /**
   * Sound cue ids: drawing and holstering it, the report its abilities fire with unless they have their own, its auto's
   * hits, and the loops under its charges and channels (the shared charge and recharge hum without them).
   */
  sounds: { draw: string; holster: string; fire: string; autoHit?: string; charge?: string; channel?: string };
  /** Its shots glow (plasma-lit muzzle and bolts). */
  plasma: boolean;
  /** A healer's weapon: healing parity with its damage. A heal on any other type is an off role, balanced to half (DESIGN). */
  healer?: true;
}

/** Shading belongs to geometry; a colour channel may be shared by several material families. */
export const PERSON_MATERIAL_FAMILIES = ["cloth", "enamel", "metal", "leather", "rubber", "glass", "glow"] as const;
export type PersonMaterialFamily = (typeof PERSON_MATERIAL_FAMILIES)[number];
export interface ModelChannel { colour: PaletteKey }

// Items (items/*.ts). One id space across every file.
export type Rarity = "COMMON" | "UNCOMMON" | "RARE" | "EPIC" | "LEGENDARY";
export type Rating = "power" | "armor" | "haste" | "crit" | "impact";
/** A part's stats: a rating or flat Shields points added to max Shields. */
export type GearStat = "shields" | Rating;
/**
 * The situational stats mods carry (gear.ts `MOD_STATS`): sustain, defence, the two resources, damage over time,
 * consumables and travel. A weapon carries Power and the ones it can use (gear.ts `weaponModStats`).
 */
export type ModStat = "siphon" | "recharge" | "feedback" | "tenacity" | "erosion" | "maxFocus" | "focusRegen" | "maxEnergy"
  | "energyRegen" | "strength" | "endurance" | "stride";
/** What a weapon's stat lines may hold: Power and the mod stats a weapon carries at all. */
export type WeaponStat = "power" | Exclude<ModStat, "strength" | "endurance" | "stride">;
/** Every stat an item line can hold. */
export type ItemStat = GearStat | ModStat;
/** Salvage by what it is: scrap, ore, a curio (the rare random find) or a trophy (a Prime's own, every kill, where it has one). */
export type SalvageCategory = "SCRAP" | "CURIO" | "TROPHY" | "ORE";
export type ItemKind = "WEAPON" | "PART" | "MOD" | "SALVAGE" | "CONSUMABLE" | "BAG" | "HULL" | "BLUEPRINT" | "ROOM_BLUEPRINT" | "QUEST" | "DECOR" | "MOOD";
interface ItemBase {
  id: string;
  name: string;
  icon: string;
  /** Optional story lore; omit generic descriptions, mechanics and incidental anecdotes. */
  flavor?: string;
}
/**
 * A gear maker (makers.ts): the stats it habitually spends an item's budget on, most favoured first,
 * so players learn what its name promises.
 */
export interface Maker {
  id: string;
  name: string;
  lean: readonly GearStat[];
  /** Why it leans so, in a line. */
  note: string;
}
export interface WeaponItem extends ItemBase {
  kind: "WEAPON";
  type: string;
  /** Authored item level: the same on every copy, independent of the wielder or drop source. */
  level: number;
  /** Power rating its kit's kill time sets, never normalized at runtime; its `stats` may add more. */
  kitPower: number;
  /** A weapon of its type whose painting this one shows, so a kit needs no art of its own. */
  art?: string;
  rarity: Rarity;
  /** In bar order. Kit size is a design choice: at most KIT_MAX. */
  abilities: readonly string[];
  /**
   * Literal points of Power and the mod stats its kit can use, worth `GEAR_BUDGET.weapon` items at its budget level;
   * unaffected by rarity at runtime; none or up to `STAT_LINES_MAX.WEAPON` for its rarity.
   */
  stats: Readonly<Partial<Record<WeaponStat, number>>>;
  /**
   * Credits a shop sells one for, the same everywhere; required on a shelf, absent when never sold (its sale value is
   * then a share of its budget level's shelf price: shared/vendors.ts shelfPrice).
   */
  price?: number;
  /**
   * The model's three paints (build/weapons: its body, shroud and trim; sRGB hex), when it is not the house's chalk,
   * terracotta and ochre: a weapon's authored palette (client view/actors.ts).
   */
  colours?: readonly [string, string, string];
  /** Its maker (makers.ts), when it has one; one-offs follow their flavour. */
  maker?: string;
}
/** Parts carry stats (ratings and flat Shields), never appearance. */
export interface PartItem extends ItemBase {
  kind: "PART";
  socket: PartSocket;
  level: number;
  rarity: Rarity;
  /** At least one gear stat, at most `STAT_LINES_MAX.PART` for its rarity (two for Common/Uncommon, three for Rare and above). */
  stats: Readonly<Partial<Record<GearStat, number>>>;
  price?: number;
  /** Its maker (makers.ts), when it has one; one-offs follow their flavour. */
  maker?: string;
}
export interface ModItem extends ItemBase {
  kind: "MOD";
  level: number;
  rarity: Rarity;
  /** At least one mod stat, at most `STAT_LINES_MAX.MOD` for its rarity. */
  stats: Readonly<Partial<Record<ModStat, number>>>;
  price?: number;
  /** Its maker (makers.ts), when it has one; one-offs follow their flavour. */
  maker?: string;
}
export interface SalvageItem extends ItemBase {
  kind: "SALVAGE";
  category: SalvageCategory;
  /** Credits a vendor pays for one. */
  value: number;
}
/** The three kinds of food and drink: one of each may be active at once. */
export const FOOD_KINDS = ["TEA", "BAKE", "PRESERVE"] as const;
export type FoodKind = (typeof FOOD_KINDS)[number];
/**
 * A consumable's type and what it does: a Jolt restores Shields or Focus at once; a Tonic adds
 * a flat timed bonus on top of the rating curves (haste and critical chance as fractions, armour as damage reduction,
 * impact on the critical multiplier); food and drink add rating points that go through the curves, or flat Shields.
 */
export type ConsumableEffect =
  | { kind: "JOLT"; restores: "SHIELDS" | Resource; amount: number }
  | { kind: "TONIC"; stat: "haste" | "crit" | "armor" | "impact"; amount: number; seconds: number }
  | { kind: "FOOD"; food: FoodKind; stats: StatBlock; minutes: number };
/** Every Jolt shares one cooldown, every Tonic another; food and drink have none. */
export type CooldownGroup = "JOLT" | "TONIC";
export interface ConsumableItem extends ItemBase {
  kind: "CONSUMABLE";
  /** Budget level: it is priced as worth `CONSUMABLE_BUDGET` of on-level items at this level (gear.ts); tiers may skip levels. */
  level: number;
  effect: ConsumableEffect;
  price?: number;
}
/**
 * `price` on the goods below: their shelf price, the same at every shop, which a find no shelf sells carries too (what
 * it would cost there, and so what it sells back for a share of); absent on what no captain ever carries as an item.
 * `priceLevel`: the captain level its price is pitched at in hours of income, never a requirement.
 */
export interface BagItem extends ItemBase { kind: "BAG"; slots: number; price?: number; priceLevel?: number }
/** A painted ship's certificate: using it permanently unlocks that ship (a hull model in its own paint) without switching ships. */
export interface HullItem extends ItemBase { kind: "HULL"; hull: string; price?: number; priceLevel?: number }
/** A tradeable ship find: using it permanently unlocks its upgrade. */
export interface BlueprintItem extends ItemBase { kind: "BLUEPRINT"; upgrade: string; price?: number; priceLevel?: number }
/** A reusable room design, permanently learned by using its tradeable blueprint. */
export interface RoomBlueprintItem extends ItemBase { kind: "ROOM_BLUEPRINT"; room: string; price?: number }
/** A cabin lighting mood (never the free one), permanently learned by using its tradeable item. */
export interface MoodItem extends ItemBase { kind: "MOOD"; mood: InteriorMood; price?: number }
/**
 * A thing a quest asks for, carried only for it and handed over at turn-in; never sold back. `price`: what the one shelf a
 * quest sends the captain to asks for it (a VENDOR source).
 */
export interface QuestItem extends ItemBase { kind: "QUEST"; price?: number }
/** How a placeable stands in a room: on the deck, on a wall, on another piece's top, or hung from the ceiling. */
export const DECOR_MOUNTS = ["FLOOR", "WALL", "SURFACE", "CEILING"] as const;
export type DecorMount = (typeof DECOR_MOUNTS)[number];
/** The decor bar's tabs, one per item. */
export const DECOR_CATEGORIES = ["FURNITURE", "LIGHTING", "WALL", "PLANTS", "RUGS", "PROPS", "PETS", "FIXTURES", "ARCADE"] as const;
export type DecorCategory = (typeof DECOR_CATEGORIES)[number];
/**
 * What a placeable does beyond standing there: the ship's helm and transporter (one each, never removed, only moved), an
 * arcade cabinet (its `game`), a pet (its `pet`), a pet's bed (its `sleepHeight`) and a jukebox (the cabin's music).
 */
export const DECOR_ROLES = ["HELM", "TRANSPORTER", "ARCADE", "PET", "PET_BED", "JUKEBOX"] as const;
export type DecorRole = (typeof DECOR_ROLES)[number];
/** The finish an item is drawn in: a kit's (a FRONTIER helm's deck finish is FRONTIER_HELM) or an authored home set's. */
export const DECOR_LOOKS = ["FLEET", "FRONTIER", "FRONTIER_HELM", "VOYAGER", "PIONEER", "PATHFINDER"] as const;
export type DecorLook = (typeof DECOR_LOOKS)[number];
/**
 * How the build draws an item that was a room's furniture or dressing: PIECE a room piece (kind a FurnitureKind), DRESS a
 * kit room's dressing (kind a DressKind), HOME an authored home's dressing, FIXTURE the helm or transporter.
 */
export interface DecorRecipe {
  source: "PIECE" | "DRESS" | "HOME" | "FIXTURE";
  kind: string;
  look: DecorLook;
  /** PIECE: [width across its front, depth]; DRESS: its authored size. */
  size?: readonly [number, number];
  /** PIECE: its height. */
  height?: number;
  /** PIECE: its screens' roles. */
  shows?: readonly ScreenRole[];
  /** HOME: the painting scene, prop, preset model, braid or pennant style. */
  variant?: string;
  /** HOME: a preset's scale, a painting's mat. */
  scale?: number;
}
/**
 * The helm a HELM item carries, item-local (front +z, origin the footprint centre): its console and seats (collision and
 * the seated pilot), the point a captain takes the helm from and how far from it they may.
 */
export interface DecorHelm { console: DeckRect; seats: readonly DeckRect[]; stand: readonly [x: number, z: number]; reach: number }
/** The animals a PET preset can be: each its own model and behaviour (client view/pet.ts, server system/pet.ts). */
export const PET_SPECIES = ["DOG", "CAT"] as const;
export type PetSpecies = (typeof PET_SPECIES)[number];
/**
 * A placeable: furniture, dressing, a fixture, a pet. Using the tradeable item permanently unlocks it; an unlocked item
 * may be placed any number of times, within the caps (a pet once). Placed by its owner on a grid (shared/interior.ts).
 */
export interface DecorItem extends ItemBase {
  kind: "DECOR";
  /** Its pack root: `decor:<id lowercase>`; a pet's, in the `pets` pack (shared/pet-rig.ts PET_ROOTS). */
  model: string;
  /** Its shelf price (as BagItem's); absent on what no captain carries: a room's furniture, a fixture, a quest's unlock. */
  price?: number;
  /** A sorting and "fits" hint for the decor bar, never a gate. */
  family?: Family;
  category: DecorCategory;
  mount: DecorMount;
  /**
   * [width, depth] metres, front +z at turn 0. FLOOR and CEILING: multiples of 0.5, the grid cells it takes. WALL: width
   * along the wall, depth off it. SURFACE: what it takes of its parent's top.
   */
  footprint: readonly [number, number];
  /**
   * FLOOR: what of it stands in the way, [width, depth] centred on its footprint, where its model spreads past what a
   * walker bumps (a pot under its fronds): walkers and other pieces keep clear of this, and pass the rest. Absent, the
   * whole of it does (room-kit.ts `bodySize`).
   */
  solid?: readonly [number, number];
  /** FLOOR: its body is round, the ellipse within its body's rectangle (a beanbag, a fountain's basin), to walkers and to its neighbours. */
  round?: true;
  /**
   * FLOOR: a built piece carrying shelves or a board over its top that hang on the wall behind it (a bar's back shelves,
   * a workbench's tool wall): it stands only with its back to clear wall (shared/interior.ts NOT_BACKED).
   */
  backed?: true;
  /** Metres: its collision height; a WALL item's vertical span; a CEILING item's drop. */
  height: number;
  /** FLOOR only: walkers can't pass it (rugs, pet beds and pads don't block). */
  blocks: boolean;
  /**
   * A top SURFACE items stand on: a deck piece's `height` over the deck, `size` [width, depth] centred on its body (else
   * its body); a wall shelf's `height` over its placement's centre, `size` running out from its wall.
   */
  top?: { height: number; size?: readonly [number, number] };
  /** WALL only: it hangs at a window (curtains, a sill shelf), its span within one window's, never on blank wall. */
  window?: true;
  role?: DecorRole;
  /** ARCADE: the game it plays. */
  game?: string;
  /** HELM: its console, seats and helm point. */
  helm?: DecorHelm;
  /** PET: the animal and its name. */
  pet?: { species: PetSpecies; name: string };
  /** PET_BED: the cushion surface above its floor (m). */
  sleepHeight?: number;
  /** Converted room furniture and dressing, and the fixtures: how the build draws it. */
  recipe?: DecorRecipe;
}
export type Item = WeaponItem | PartItem | ModItem | SalvageItem | ConsumableItem | BagItem | HullItem | BlueprintItem | RoomBlueprintItem | QuestItem | DecorItem | MoodItem;

/** Ratings and flat Shields: an item's gear stats, or food's. */
export interface StatBlock { shields?: number; power?: number; armor?: number; haste?: number; crit?: number; impact?: number }

// Enemies (enemies.ts).
export type TelegraphShape =
  | { kind: "LINE"; length: number; width: number }
  | { kind: "CONE"; radius: number; arcDegrees: number }
  | { kind: "CIRCLE"; radius: number };
/** Adds an enemy's attack calls: `count` of `enemy`, laid in a ring of `radius` metres round the summoner or the captain it fights. */
export interface EnemySummon {
  enemy: string;
  count: number;
  placement: "AROUND_SELF" | "AROUND_TARGET";
  radius: number;
  /** Seconds they last before they fade; omitted: until their summoner falls or leashes, or they are killed. */
  lifetime?: number;
  /** They give the loot and XP of their kind; omitted: none. */
  rewards?: true;
}
/** A health phase of an enemy: the attacks it uses once at or below `below` of its Shields, and the one cast that opens it. */
export interface EnemyPhase {
  /** The share of its maximum Shields, 0 to 1 exclusive. */
  below: number;
  attacks: readonly EnemyAttack[];
  /** Cast once, as soon as it can, on entering the phase; belongs to no list. */
  transition?: EnemyAttack;
}
/**
 * A telegraphed attack. Its wind-up follows from its shape (`rules.ts` `windupSeconds`) and when one starts from the
 * shared telegraph rhythm.
 */
export interface EnemyAttack {
  verb: EnemyVerb;
  /** Its ground before any dash: what the blow reaches from where it ends up. */
  shape: TelegraphShape;
  /**
   * Metres from the enemy its ground may be laid, on the captain's own ground (a lobbed attack): a CIRCLE centred on the
   * captain, a LINE starting there and running away from the enemy, never farther than this from it. Omitted: the shape
   * is laid on the enemy itself (rules.ts `attackGround`).
   */
  placed?: number;
  /**
   * An interrupt can break its wind-up, and then it is skipped for COMBAT.interruptLockoutMs. Authored on every attack,
   * never assumed: an interruptible attack is the one worth kicking, and its cast bar's blue says so.
   */
  interruptible: boolean;
  /**
   * Metres its body dashes along its ground (ENEMY_SPEED's dash) as the attack's last phase, after the hit lands; its
   * locked ground reaches that much past `shape` (rules.ts `attackGround`).
   */
  dash?: number;
  /**
   * What it does to each captain its ground catches besides its hit: controls, burns and debuffs, laid as a captain's
   * own abilities lay them (combat/effects.ts; only kinds whose entry allows an enemy's). Authored in seconds and metres.
   */
  effects?: readonly AbilityEffect[];
  /** Seconds its cast takes, in place of the wind-up its ground gives it (rules.ts `windupSeconds`): a long cast worth an interruption. */
  castSeconds?: number;
  /**
   * A cast that lays and hits no ground: `shape` still decides when it is cast (a captain within it) but nothing is drawn or
   * struck. What it does is `self` and `summon`, and `effects` land on the captain it is cast at.
   */
  groundless?: true;
  /** What it does to its own body as it completes: a repair, a buff of its own (only effects an enemy may turn on itself). */
  self?: readonly AbilityEffect[];
  /** Adds it calls as it completes. */
  summon?: EnemySummon;
  /** The damage it deals pushes back a captain's charge in progress (rules.ts PUSHBACK), whatever the enemy's own setting. */
  pushback?: true;
}
/** An untelegraphed hit within reach, in sight and in front. */
export type EnemyAuto = {
  verb: EnemyAutoVerb;
  /** A melee swipe: its reach follows its body (rules.ts `autoReach`). */
  kind: "SWIPE";
} | {
  verb: EnemyAutoVerb;
  /** How it reads: a short spray, a bolt from across the room. */
  kind: "SPRAY" | "BOLT";
  /** Clear space between bodies, in positive 5 m increments. */
  reach: number;
};
/** One literal row for every level this enemy can spawn at. */
export interface EnemyStats {
  level: number;
  shields: number;
  xp: number;
  /** What each of its telegraphed attacks hits for, and its auto. */
  damage: { attack: number; auto: number };
}
/**
 * One thing an enemy does for its allies while it fights, every `every` seconds on the allies within `range` metres and in its
 * sight: a HEAL_OTHER (a `coefficient` of its attack's damage), an ABSORB, or a STATUS of a friendly or aura kind. `wounded`
 * (heals and absorbs): only an ally below this share of its Shields is worth it.
 */
export interface EnemySupport {
  effect: AbilityEffect;
  range: number;
  every: number;
  wounded?: number;
}
/**
 * An enemy's rank, ground and space alike, one kind each (owner; shared/ranks.ts RANKS). NORMAL, the many, and PRIME, a
 * camp's one named, tougher enemy; ELITE, a group's fight, and BOSS, the one named elite of its place. A Prime or a Boss
 * is unique where it stands; what is not unique is a Normal or an Elite.
 */
export const ENEMY_RANKS = ["NORMAL", "PRIME", "ELITE", "BOSS"] as const;
export type EnemyRank = (typeof ENEMY_RANKS)[number];

export const ENEMY_FACTIONS = ["STATION", "SCRAPPERS", "MULES", "HARVESTERS", "BRIGHTLINE", "SHIPYARD", "RED_SHADOW"] as const;
export type EnemyFaction = (typeof ENEMY_FACTIONS)[number];

export const SPACE_FACTIONS = ["MACHINES", "RED_SHADOW", "BRIGHTLINE"] as const;
export type SpaceFaction = (typeof SPACE_FACTIONS)[number];
export interface Enemy {
  id: string;
  name: string;
  /**
   * The skeleton it is built on (rigs.ts). A machine's model is `machine:<ID>` in the machines pack; a `PERSON` is the
   * suit every person wears, in `person`'s colours.
   */
  rig: string;
  faction: EnemyFaction;
  /** Reuses another enemy's machine model and animation set. */
  model?: string;
  /**
   * A `PERSON`'s figure: the suit's colours and held tools, the weapon type whose stance and shots it fights with (the
   * unarmed one for bare fists), and for each of its verbs the ability whose gesture it plays (`gestures`): the charge its
   * stance holds through a telegraph's wind-up, and the shot it plays on the strike or as its auto.
   */
  person?: { loadout: Loadout; weapon: string; gestures: Readonly<Record<string, string>> };
  levels: readonly [number, number];
  stats: readonly EnemyStats[];
  rank: EnemyRank;
  /** Hard-control categories this encounter explicitly resists. Primes are not implicitly immune. */
  controlImmunities?: readonly StatusControl[];
  /**
   * Damage it deals (its auto's and its attacks') pushes back the completion of a captain's charge (rules.ts PUSHBACK). Off
   * by default so that live enemies, authored before the rule, behave as they always did; an attack may set it alone.
   */
  pushback?: true;
  /**
   * Health thresholds that swap its attack list, each from the lowest Shields share it is at or below (in descending order);
   * `attacks` names the verbs it uses from then on, in place of the base list. Entered once, and left again only by an evade.
   */
  phases?: readonly EnemyPhase[];
  /**
   * What it does for its allies while it fights (combat/effects.ts; only effects an enemy's support may carry): each entry
   * is laid on an ally enemy within its range every `every` seconds. A heal or absorb goes to the most wounded ally that
   * needs it, a buff or an aura to every ally within range. It never targets itself (an attack's `self` is that).
   */
  support?: readonly EnemySupport[];
  /** HOSTILE attacks on sight, though only outside a peaceful zone unless `aggressive`; NEUTRAL fights back only. */
  disposition: "NEUTRAL" | "HOSTILE";
  /** Initial clear-space notice in metres (default 20); chase and leash scale from it. */
  aggroRange?: number;
  /**
   * A HOSTILE boss that attacks on sight even in a peaceful zone: the one fight a
   * starter zone does not leave to the player to start.
   */
  aggressive?: true;
  /**
   * Its telegraphed attacks, in the order it uses them: each telegraph it takes the next one on from the last whose
   * ground reaches its target, skipping one an interrupt has locked out, and comes round to the first again (rules.ts
   * `nextEnemyAttack`).
   */
  attacks: readonly EnemyAttack[];
  /** Its auto attack, swung in its rests between those. */
  auto: EnemyAuto;
  /** Metres its body reaches ahead of its centre, where farther than COMBAT.enemyRadius. */
  front?: number;
  /** The ordinary enemy whose kill objectives this enemy also counts for. */
  family?: string;
  /**
   * What it sounds like. A machine: the idle hum's pitch (one take, pitched by size), and optionally its own fall and auto
   * cue (else `machine_defeat` and the auto verb's). A person hums nothing, and names its own fall and the cue a hit on
   * its suit is heard as (`impact`, a machine's being `impact_machine`).
   */
  sounds: { idleRate?: number; defeat?: CueId; auto?: CueId; impact?: CueId };
  /** Its loot table (loot.ts). */
  loot: string;
}

// Loot (loot.ts).
/** The level pools a pick can draw from (loot-pools.ts): parts and weapons, mods, or consumables. */
export const LOOT_POOLS = ["GEAR", "MOD", "SUPPLY"] as const;
export type LootPool = (typeof LOOT_POOLS)[number];
/** One choice of a roll: an item (`min`–`max` of it, 1 by default), another table, or a find from the roll's level pool. */
export type LootPick = { item: string; weight?: number; min?: number; max?: number } | { table: string; weight?: number } | { pool: LootPool; weight?: number };
/**
 * A loot table: `rolls` on every kill or chest, each a plain percentage chance whose picks are equal choices unless
 * weighted.
 */
export interface LootTable { id: string; rolls: readonly LootRoll[] }
export interface LootRoll { percent: number; picks: readonly LootPick[] }

// NPCs and vendors (npcs.ts, vendors.ts).
/**
 * A person. What they offer follows from the content naming them, in one conversation whose menu lists it (shared/quests.ts
 * `npcTopics`, `conversationPages`): what a captain can say to them, quests they give or take in, and their shop.
 */
export interface Npc {
  id: string;
  name: string;

  job?: string;
  zone: string;
  /** The HUD portrait id. */
  portrait: string;

  greeting: string;
  /** Their suit colours and optional held tools. */
  loadout: Loadout;
  /** The shop they keep. */
  vendor?: string;
}
/** A member of the station's crew (crew.ts): its view/crew-stories.ts member id and how it is drawn. */
export interface CrewMember { id: string; loadout: Loadout }
/** A merchant's sale specialty; resale and buyback remain universal. */
export const VENDOR_ROLES = ["SHIPWRIGHT", "SUPPLIES", "EQUIPMENT"] as const;
export type VendorRole = (typeof VENDOR_ROLES)[number];
export interface Vendor {
  id: string;
  name: string;
  role: VendorRole;
  /** Fixed item ids for sale, in shelf order; independent of character and quest state. */
  stock: readonly string[];
}

// Quests (quests.ts).
/**
 * HIT: a landed hit on a zone training target, each counting once. SCORE: an arcade game's own goal met in a run the
 * shard played back (Pay Dirt: a strongbox brought home), each counting once, at any cabinet that plays `target`; on
 * the ground its place names one such cabinet of the zone, where the mark stands.
 */
export type ObjectiveKind = "GO" | "DEFEAT" | "GET" | "USE" | "TALK" | "HIT" | "SCORE";
/** The place, not the verb, decides which world contains a step. */
export type QuestPlace =
  | { kind: "GROUND"; zone: string; target: string }
  | { kind: "SPACE"; target: string };
/** A named activity can constrain the universal event that completes a step. */
export type QuestActivity = "RACE";
/**
 * Where a quest item comes from for a captain whose open objective still wants it: a defeated enemy's corpse, at
 * `percent` per kill (default 100); the item's unique personal container, available whenever the item is missing; each
 * rock of `ore` broken in the objective's place's field, one item a rock; or the shelf of `vendor`, which sells it only
 * while the objective wants more than the captain carries.
 */
export type GetSource =
  | { kind: "DROP"; enemies: readonly string[]; percent?: number }
  | { kind: "CONTAINER"; container: string }
  | { kind: "ROCK"; ore: string }
  | { kind: "VENDOR"; vendor: string };
export interface Objective {
  id: string;
  /** The universal action and the thing, person, item, enemy or destination it concerns. */
  kind: ObjectiveKind;
  place: QuestPlace;
  activity?: QuestActivity;
  /** Ordered destination ids for a GO through several places. */
  sequence?: readonly string[];
  target: string;
  count: number;
  /** Instructions for the tracker and journal; in an ADVENTURE quest, a note of what the captain has learned. */
  label: string;
  /** ADVENTURE: what the journal keeps of the step once it is met, in the active voice; without it, the label. */
  learned?: string;
  /**
   * ADVENTURE: a discovery the captain may make in any order. Its note stays off the tracker and log until it is met,
   * then the journal keeps its `learned` line; or until every `revealedBy` step is met, when someone has told of it.
   */
  hidden?: true;
  revealedBy?: string | string[];
  /**
   * Compact outcome or counted subject for live feedback, without counts or terminal punctuation. Only where the
   * objective can't derive it (`objectiveTerms` is null): USE, TALK, HIT, a ground GO, a dock and a race.
   */
  feedback?: string;

  source?: GetSource;
  /** Counts only once every named earlier objective is met; an array allows those prerequisites in any order. */
  after?: string | string[];
  /** TALK: what the captain says to the person, chosen in their conversation; saying it counts the step. */
  ask?: string;
  /** TALK: the person's answer. USE: what the captain sees there as the work is done (QuestLook's rule). */
  line?: string;
  /** USE: the channel bar's word while this step is worked, where the thing's own (`verb`) doesn't fit it: "Planting". */
  verb?: string;
}

export interface QuestTopic {
  id: string;
  npc: string;
  ask: string;
  line: string;
  after?: string | string[];
  until?: string | string[];
  done?: true;
  then?: readonly QuestReply[];
}
/**
 * A follow-up in a topic's branch: a line to say, its answer and its own follow-ups, offered once every `after` objective
 * is met and until any `until` objective is, as a topic is; or `step`, a TALK step of the quest to the same person, said
 * with its own ask and line (saying it counts it).
 */
export type QuestReply = { ask: string; line: string; after?: string | string[]; until?: string | string[]; then?: readonly QuestReply[] } | { step: string };

export interface QuestLook {
  id: string;
  target: string;
  before?: true;
  underway?: true;
  after?: string | string[];
  line: string;
}

export const QUEST_TAGS = ["ADVENTURE", "GROUP"] as const;
export type QuestTag = (typeof QUEST_TAGS)[number];
/** A found item that offers this quest when used: it drops for each eligible captain at `percent` per kill (default 100). */
export interface QuestStarter { item: string; enemies: readonly string[]; percent?: number }
export interface Quest {
  id: string;
  name: string;
  /** The planned player level (rules.ts XP plan); not a gate. */
  level: number;
  giver?: string;
  starter?: QuestStarter;
  turnIn: string;
  /** Local side work the story never waits on. The level table counts it (a captain who skips it makes the XP up fighting); the economy plan does not. */
  optional?: boolean;
  tag?: QuestTag;
  prerequisites: readonly string[];
  objectives: readonly Objective[];
  /** Quest items handed over on accepting (cargo the quest carries), taken back at turn-in or on abandoning it. */
  cargo?: readonly { item: string; quantity: number }[];
  /**
   * Given at turn-in: authored XP/credits, fixed inventory items and permanent unlocks, and a choose-one
   * reward (item choices, unlock choices, then `choiceCredits`).
   */
  rewards: {
    xp: number; credits: number;
    items?: readonly { item: string; quantity: number }[];
    unlocks?: readonly { kind: UnlockKind; id: string }[];
    choice?: readonly string[];
    choiceUnlocks?: readonly { kind: UnlockKind; id: string }[];
    choiceCredits?: number;
  };
  text: { offer: string; complete: string };
  topics?: readonly QuestTopic[];
  looks?: readonly QuestLook[];
}

// Ships and ship upgrades (ships.ts, upgrades.ts).
export const FLIGHT_KEYS = [
  "maxSpeed", "accel", "brake", "warpPace", "pitchRate", "yawRate", "rollRate",
  "driftGrip", "radius", "keel",
] as const;
export type FlightKey = (typeof FLIGHT_KEYS)[number];
/** Shared flight numbers; hull geometry remains independent of captain upgrades. */
export const STOCK_FLIGHT_KEYS = ["maxSpeed", "accel", "brake", "warpPace", "pitchRate", "yawRate", "rollRate", "driftGrip"] as const;
export type StockFlightKey = (typeof STOCK_FLIGHT_KEYS)[number];
/** Upgrades scale propulsion and warp pace; turning and collision response always keep their tuned stock values. */
export const UPGRADE_FLIGHT_KEYS = ["maxSpeed", "accel", "brake", "warpPace"] as const;
export type UpgradeFlightKey = (typeof UPGRADE_FLIGHT_KEYS)[number];
/**
 * Stock flight, guns, defence and cabin capacity shared by every hull. Upgrades supply stats and capacity; owner power
 * scales damage, Shields and recovery. Hulls differ only in exterior look and physical dimensions.
 */
export interface ShipStock {
  flight: Readonly<Record<StockFlightKey, number>>;
  guns: Guns;
  defense: Pick<ShipDefense, "shields" | "regen">;
  /** Rooms a cabin holds before any capacity upgrade, the helm counted. */
  capacity: number;
  /** The reference enemy bolt at level 1 (points) that ARMOR's shares are pitched against: about half the stock guns' DPS at a 0.45 s cadence. */
  armorHit: number;
}
/**
 * A hull model's geometry: the silhouette a painted ship is built on and how the shipyard groups them. Authored once
 * (content/ships.ts); every ShipHull carries its model's numbers. `tier` orders the models (1 the Wayfarer).
 */
export interface ShipModel {
  /** The model's id (the build/ship part set), such as WAYFARER. */
  id: string;
  name: string;
  /** Its look in a line or two, as the shipyard shows it. */
  flavor: string;
  tier: number;
  /** An internal style note (a matching hint, never shown to players, never a restriction). */
  family: Family;
  /**
   * Its collision size (m): spheres of `radius` strung along the nose from −keel to +keel (shared/flight.ts keelOffsets),
   * so a long hull's nose and tail meet what they touch.
   */
  radius: number;
  keel: number;
  /** build/ship part variants. */
  parts: { hull: string; cockpit: string; engines: string; wings: string };
  /** Its gun muzzles in the ship's frame (+z the nose), taking turns: where SHIP_STOCK's guns fire from on its model. */
  mounts: readonly Vec3[];
}

export interface ShipHull extends Omit<ShipModel, "id" | "name"> {
  id: string;
  name: string;
  model: string;
  modelName: string;
  primary: string;
  secondary: string;
  accent: string;
  /** Its kit: the helm abilities it carries (content/ships.ts HELM_ABILITIES ids), on the bar after the guns in this order. */
  abilities: readonly string[];
}
/**
 * A hull's cabin: rooms on one deck, in the ship's frame (origin the ship's centre, +z the nose), its own
 * frame inside, so it may be bigger than the hull round it. Guest beam arrivals land on the transporter `pad`
 * facing `padYaw` (radians, 0 toward +z: into the room, so the follow camera has room behind them); owners beam
 * straight to the helm in space. Walking to the `helm` console takes control within `helmReach`. The pad is the way off.
 * Players use the common ground solver over its shell and standable furniture (shared/space.ts cabinWorld);
 * the follow camera queries the drawn cabin's triangles, bounded by the shared room envelopes.
 */
export interface CabinLayout {
  floor: number;
  pad: Vec3;
  padYaw: number;
  helm: Vec3;
  helmReach: number;
  rooms: readonly CabinRoom[];
  doors: readonly CabinDoor[];
  viewports: readonly CabinViewport[];
  furniture: readonly CabinFurniture[];
}
/** A rectangle on a cabin's deck: min x, min z, max x, max z, in the ship's frame. */
export type DeckRect = readonly [minX: number, minZ: number, maxX: number, maxZ: number];
/** Which way a wall, a window or a seat faces, in the ship's frame. */
export const FACINGS = ["FORE", "AFT", "PORT", "STARBOARD"] as const;
export type Facing = (typeof FACINGS)[number];
/**
 * A room: its walls round `box`, `ceiling` metres over the deck; an octagon when `chamfer` (m along each wall) cuts its
 * corners, its fore end a rounded bow when `bowRadius`; under glass (a dome or a canopy over it) when `glass`.
 */
export interface CabinRoom { id: string; name: string; box: DeckRect; ceiling: number; chamfer?: number; bowRadius?: number; glass?: boolean }
/** A doorway `width` wide, centred at (x, z), through the wall between two rooms whose normal runs along `normal`; an arch has no door. */
export interface CabinDoor { at: readonly [x: number, z: number]; width: number; normal: "X" | "Z"; arch?: boolean }
/**
 * A window in the wall on `side` (that wall at `at`: x for PORT and STARBOARD, z for FORE and AFT), from `from` to `to`
 * along it, `sill` to `head` metres over the deck; a porthole when `round` (from–to its diameter).
 */
export interface CabinViewport { side: Facing; at: number; from: number; to: number; sill: number; head: number; round?: boolean }
export const FURNITURE_KINDS = [
  "BED", "NIGHTSTAND", "PARTITION", "WARDROBE", "LOCKER", "SOFA", "ARMCHAIR", "CHAIR", "STOOL", "BENCH", "WINDOW_SEAT", "COFFEE_TABLE",
  "SIDE_TABLE", "TABLE", "DESK", "COUNTER", "BAR", "SIDEBOARD", "SHELF", "BOOKCASE", "TROPHY_WALL", "FLOOR_LAMP", "PLANTER", "FOUNTAIN",
  "HELM_SEAT", "CONSOLE",
  // The slot interiors' (shared/interior.ts; build/ship/interiors builds them).
  "HELM", "STATION", "CHART_TABLE", "WORKBENCH", "TOOL_CHEST", "RACK", "FABRICATOR", "CRATES", "PIT", "HOIST",
  // The Fleet rooms' and the helms' (build/ship/interiors/build.ts): a curved settee, stacked bunks, a reactor core, a holo table, a wall viewscreen.
  "SETTEE", "BUNK", "REACTOR", "HOLO_TABLE", "VIEWSCREEN",
  // A placed decor item that is no room piece (a potted plant, a lamp, an arcade cabinet): its box blocks as any piece's.
  "PROP",
] as const;
export type FurnitureKind = (typeof FURNITURE_KINDS)[number];
/**
 * A piece of furniture: its footprint `box` (turned `yaw` degrees about its middle), `height` metres tall, and
 * the way it faces: a seat's sitter, a bed's foot, a desk's or counter's user, a cupboard's doors. A placed item's carries
 * its placement id and its item's role.
 */
export interface CabinFurniture { kind: FurnitureKind; box: DeckRect; height: number; face?: Facing; yaw?: number; placement?: string; role?: DecorRole }
/** Guns: a ship's (SHIP_STOCK, fired from its hull's mounts) or an enemy's. */
export interface Guns {
  /** Damage a bolt deals. */
  damage: number;
  /** Seconds between bolts (the mounts take turns). */
  interval: number;
  /** Bolt speed (m/s, on top of the ship's own velocity: how long a hit takes to land) and reach (m). */
  speed: number;
  range: number;
}

export const UPGRADE_KINDS = ["DAMAGE", "FIRE_RATE", "SHIELDS", "ARMOR", "RANGE", "SPEED", "ACCEL", "BRAKES", "WARP", "MINING", "SCOOP", "CABIN", "MISSILES", "MODULE_1", "MODULE_2", "MODULE_3"] as const;
export type UpgradeKind = (typeof UPGRADE_KINDS)[number];
/** The flight numbers each flight kind multiplies by its gain. */
export const UPGRADE_FLIGHT: Readonly<Partial<Record<UpgradeKind, readonly UpgradeFlightKey[]>>> = {
  SPEED: ["maxSpeed"], ACCEL: ["accel"], BRAKES: ["brake"], WARP: ["warpPace"],
};

export const FLAT_UPGRADE_KINDS = ["RANGE", "SPEED", "ACCEL", "BRAKES", "SCOOP"] as const satisfies readonly UpgradeKind[];
export const isFlatKind = (kind: UpgradeKind): kind is (typeof FLAT_UPGRADE_KINDS)[number] => (FLAT_UPGRADE_KINDS as readonly UpgradeKind[]).includes(kind);
/** Total ship action slots, including the basic gun attack. */
export const SHIP_ABILITY_SLOTS = 8;

export const MODULE_KINDS = ["MODULE_1", "MODULE_2", "MODULE_3"] as const satisfies readonly UpgradeKind[];

export const HULL_ABILITY_SLOTS = MODULE_KINDS.length;

export type ShipAbility =
  | { kind: "GUNS"; name: string; cooldown: number }
  | { kind: "VOLLEY"; name: string; cooldown: number; damage: number; missiles: number; range: number; speed: number }
  | { kind: "TAUNT"; name: string; cooldown: number; range: number; seconds: number; lead: number }
  | { kind: "FLARE"; name: string; cooldown: number; kept: number }
  | { kind: "BULKHEAD"; name: string; cooldown: number; kept: number; seconds: number }
  | { kind: "BARRIER"; name: string; cooldown: number; range: number; absorb: number; seconds: number }
  | { kind: "FIELD_REPAIR"; name: string; cooldown: number; range: number; restore: number }
  | { kind: "EMP"; name: string; cooldown: number; range: number; lockout: number }
  | { kind: "ION_SNARE"; name: string; cooldown: number; range: number; kept: number; seconds: number }
  | { kind: "JAMMER"; name: string; cooldown: number; range: number; seconds: number };
/** A helm ability: anything on the bar but the guns. */
export type HelmAbility = Exclude<ShipAbility, { kind: "GUNS" }>;
/**
 * A ship upgrade: one tier of its kind's ladder, the captain's once learned (after the tier below), active on whichever
 * hull they fly while it is their highest of the kind. It never changes how a ship looks.
 */
export interface ShipUpgrade {
  id: string;
  name: string;
  kind: UpgradeKind;
  /** Its place on the ladder, from 1. */
  tier: number;
  /**
   * The kinds that multiply a stat (damage, fire rate, Shields, warp pace, rock damage, missiles, modules): the
   * multiplier on its stock stat or effect (a higher tier gains more; 1 on a tier 1 that unlocks an ability).
   */
  gain?: number;

  amount?: number;

  armor?: number;
  /** CABIN only: the rooms a cabin holds at this tier, the helm counted. */
  capacity?: number;
  /** Optional behavior/flavor; numerical effects are derived for presentation. */
  text?: string;
}
/** A ship's defence: its single Shields maximum, and what it gets back out of combat (never in combat). */
export interface ShipDefense {
  shields: number;
  /** Shields per second back once out of combat. */
  regen: number;

  armor: number;
}
/** A space enemy (space-enemies.ts, the Fight): pirates and drones, fought with the same guns as rocks. */
export interface SpaceEnemy {
  id: string;
  name: string;
  /** Authored reward source level; every place it patrols has a level within FIGHT.levelFit of it (the content check holds it). */
  level: number;
  rank: EnemyRank;
  /** HOSTILE acquires nearby flown ships; NEUTRAL retaliates only, regardless of location. */
  disposition: "NEUTRAL" | "HOSTILE";
  faction: SpaceFaction;
  /** Its notice in metres of a captain of its level (default ENEMY_AGGRO.space), moved by the level gap; its leash scales from it. */
  aggroRange?: number;
  /** Its root in the `space-enemies` pack (build/space/enemies.ts). */
  model: string;
  /** Its hull (shared/enemy-hull.ts): the ellipsoid of its model's half extents right, up and along the nose (m). */
  hull: readonly [number, number, number];
  /** Top speed (m/s) and turn rate (rad/s): it flies on its nose like a ship (velocity follows the nose; shared/flight.ts), turning no faster than this. */
  speed: number;
  turn: number;
  /** Its guns: fired at its target within GUNNERY.cone, in range and in sight (the same rule as a ship's). */
  guns: Guns;
  /** Its Shields maximum: never restored in combat, mended to whole on its flight home after a fight. */
  defense: { shields: number };
  /**
   * Attack passes: it closes on its target firing and overshoots at `keepAt` metres (the nearest it presses; authored at a
   * stock ship's top speed, scaled by its own), flies on past it, comes about and closes again (server/system/enemies.ts `run`, OVERSHOOT).
   */
  keepAt: number;
  /** Its specials, one list used in order: each cast takes the next its Shields allow (shared/space-attacks.ts). */
  signatures: readonly SpaceSignature[];
  /** What its kill leaves floating where it exploded (loot.ts). */
  loot: string;
  /** Fixed kill award and independent blueprint chance. */
  xp: number;
  blueprintChance: number;
}

export interface SpaceSignature {
  kind: "LANCE" | "BLAST" | "PULSE" | "BARRAGE" | "SWEEP";
  name: string;
  damage: number;
  radius: number;
  range: number;
  windup: number;
  count?: number;
  stagger?: number;
  below?: number;
  interruptible?: boolean;
}

// Zones.
/** A place's or world's level band: `[low, high]`, equal when a single level. */
export type LevelRange = readonly [number, number];
/** Authored place or world level: one integer, or a `[low, high]` range. */
export type LevelSpan = number | LevelRange;

export interface ZoneArea {
  id: string; name: string; anchor: Vec3; rooms?: readonly string[]; outline?: readonly (readonly [x: number, z: number])[]; levels?: LevelRange;
}
/** A person in a zone (Zone `npcs`). */
export interface ZoneNpc { npc: string; position: Vec3; yaw: number; seat?: "CHAIR" | "STOOL"; walk?: Patrol }
export interface Zone {
  id: string;
  name: string;
  levels: readonly [number, number];
  /** The share of standard gravity on its ground (DESIGN: a surface may lighten gravity, never make it heavier). Stations omit it. */
  gravity?: number;
  /**
   * Open ground under a world's sky: the body and the ground point (degrees, east longitude) it stands on. Its axes are
   * x east, y up, z south. Its height grid is the built asset `terrain-<kebab id>.bin` (build/terrain/<kebab id>.ts).
   */
  surface?: { body: string; latitude: number; longitude: number };
  /** Peaceful: its enemies never start a fight; they fight back only when acted on. */
  peaceful?: boolean;
  /**
   * A party instance: safe, a captain fallen in it drops no salvage. Every other zone is
   * outdoors, where death leaves the captain's inventory salvage on their body.
   */
  instance?: boolean;
  /** Rooms and other named places: GO destinations, spawn rooms and travel anchors. */
  areas: readonly ZoneArea[];
  /**
   * Its transporter pads: each is where a beam-down lands, where a player beams up from and where a
   * defeated player returns. A pad is unlocked by reaching it; the `main` one is unlocked from the start, and a new
   * character arrives on it unless the zone has a `start`.
   */
  pads: readonly ZonePad[];
  /**
   * Places a defeated player may also be set back on their feet, as a graveyard is: held by nobody and never
   * travelled to, used when one is nearer than every pad they hold. The beam that sets a captain on a pad sets them
   * down here too. For a big zone's places that lie far from its pads.
   */
  returns?: readonly ZoneReturn[];
  /** Where a brand-new character first stands, with no transporter effect, instead of on the main pad. Later arrivals ignore it. */
  start?: { position: Vec3; yaw: number };
  /**
   * The people who stand here, each at `position` on the floor facing `yaw`; one with a `seat` sits on it instead, the
   * seat's middle at `position` and its front toward `yaw` (shared/emotes.ts SEATS: a chair or bench, a bar stool).
   * One with a `walk` walks it out of `position` as an enemy walks its rounds (Patrol), a short round about their
   * work: `position` is its first stop and home. They stop and face a captain who talks to them.
   */
  npcs: readonly ZoneNpc[];
  spawns: readonly ZoneSpawn[];
  /**
   * Things a player works with a channel of WORK_SECONDS, each placed on its `prop` with layout-kit's `onProp`, so it
   * moves with the prop, and answered by the prop's work part (or its own screen) while worked. `position` is the
   * worked point at the prop's deck height, shared by range, guidance and arrival. `height` places its visual work
   * point above that deck; `extraReach` adds metres to `REACH.work`. On open ground there are no props: the thing is
   * part of the ground's own build (`prop` names its root there) and `position` lies in the solid that build gives it.
   */
  interactables: readonly { id: string; name: string; /** The channel bar's word while it works: "Signing". */ verb: string; area: string; prop: string; position: Vec3; height: number; extraReach?: number }[];
  /** Treasure chests: shared finds, each at one of its spots at a time. */
  chests: readonly ZoneChest[];
  /** Personal quest item sources, available by inventory regardless of their opening appearance. */
  containers: readonly ZoneContainer[];
  /**
   * Arcade cabinets standing on the zone's own floor, each playing `game` for anyone beside it, on the captain's own
   * tries as a ship's cabinet does (shared/arcade.ts `zoneCabinetInReach`). The zone's build draws each where it stands.
   */
  cabinets?: readonly { id: string; game: string; area: string; position: Vec3; yaw: number }[];
  /** What captains' stories change here, each seen only by the captain whose story made it (ZoneWorldChange). */
  worldChanges?: readonly ZoneWorldChange[];
  /**
   * The station the game opens on when no zone is named: where the client draws before a snapshot arrives and where
   * the crew's story runs. Exactly one zone.
   */
  hub?: true;
  /**
   * Its rooms and the links between them (a link is a deck and a shell with no identity of its own): walls, doors,
   * windows, props, routes and review cameras. world.ts builds the zone's collision, sight and camera space from it.
   * Open ground (`surface`) may have none.
   */
  layout: readonly RoomLayout[];
  presentation: ZonePresentation;
  /** What its rooms' windows look out on; a zone without rooms has none. */
  windows?: ZoneWindows;
  /** An enemy whose machine model rolls the zone's round as scenery (the client's yard-life): no entity, target or traffic. */
  roamer?: string;
  /** Training targets: struck, never harmed. */
  training?: readonly ZoneTraining[];
}
/**
 * A thing any number of players strike at once with any attack: no Shields, defeat, aggro or reward. Each landed hit
 * counts for its striker alone (a HIT objective). Drawn by the room prop `prop` (world.ts), whose swinging part sways;
 * placed with layout-kit's `struckAs`, its `position` and `yaw` are that prop's.
 */
export interface ZoneTraining { id: string; name: string; area: string; prop: string; position: Vec3; yaw: number }
/**
 * A change a captain's story makes to a zone, drawn for them alone, never for anyone else in the same place: decor
 * model `model` (a `decor:` root in its own pack) at `position`, its front turned `yaw`. It shows once this captain has
 * turned `quest` in, or, with `after`, once they have met those steps of it underway; abandoning the quest takes it
 * back. It is a look only: nothing collides with it or targets, loots or works it, the camera passes through it, and
 * it glows without lighting the room. It rests on or in a wall's sill or a prop, or stands outside the rooms behind
 * glass, never on floor anyone walks (the content check holds it); on open ground it rests on or in what the ground's
 * build stands there (a test holds it).
 */
export interface ZoneWorldChange { id: string; quest: string; after?: string | readonly string[]; model: string; position: Vec3; yaw: number }
export interface ZonePad { id: string; name: string; area: string; position: Vec3; yaw: number; main?: true }
export interface ZoneReturn { id: string; area: string; position: Vec3; yaw: number }
/**
 * The finds a chest is drawn as (build/station/chest.ts builds each, client view/chests.ts opens it): each belongs to its
 * story and its place, a lid on its hinge and, where it has one, a latch; a plain find (PLAIN_FINDS) has neither.
 */
export const CHEST_MODELS = [
  "biscuit-tin", "lunchbox", "seizure-case", "fitter-toolbox", "rod-tin", "tool-roll", "tuck-box", "parts-case", "satchel",
  "seed-box", "medic-kit", "sack", "recovery-locker", "family-locker", "survey-stake",
] as const;
export type ChestModel = (typeof CHEST_MODELS)[number];
/**
 * How high each find stands shut, in metres over its spot: a quest's gem sits at half of it (hud/objectives.ts). The
 * builder's shapes are the truth; a test holds these to them.
 */
export const CHEST_TOPS: Readonly<Record<ChestModel, number>> = {
  "biscuit-tin": 0.14, lunchbox: 0.41, "seizure-case": 0.28, "fitter-toolbox": 0.31, "rod-tin": 0.25, "tool-roll": 0.07, "tuck-box": 0.3,
  "parts-case": 0.1, satchel: 0.29, "seed-box": 0.17, "medic-kit": 0.2, sack: 0.42, "recovery-locker": 1.83, "family-locker": 1.15, "survey-stake": 0.84,
};
/**
 * Finds never opened in place, drawn whole and searched as a body is, and the mesh a worker's beam ends on top of: a
 * stashed sack's canvas, a survey stake's brass head.
 */
export const PLAIN_FINDS = { sack: "sack-canvas", "survey-stake": "survey-stake-head" } as const satisfies Partial<Record<ChestModel, string>>;
export type PlainFind = keyof typeof PLAIN_FINDS;
export const isPlainFind = (model: ChestModel): model is PlainFind => Object.hasOwn(PLAIN_FINDS, model);
/** A spot a treasure chest can stand at: its area, its place on a reachable top and its turn. */
export interface ChestSpot { area: string; position: Vec3; yaw: number }
/**
 * A treasure chest: one shared find, standing at one of its `spots` (2–4) with its `loot` rolled
 * once for that spawn at its `level` (the level pools its finds draw from). Emptied, it is gone for `respawn` seconds,
 * then stands at another of its spots.
 */
export interface ZoneChest { id: string; name: string; model: ChestModel; level: number; loot: string; respawn: number; spots: readonly ChestSpot[] }
/**
 * A permanent personal source of distinct quest items, each owned by this container alone. One with `others` is a find
 * scattered about, standing at `position` and at each of those places too: each place gives a captain one of each item
 * it still owes them and is then empty for them while they carry any, so `quantity` of an item takes that many places.
 */
export interface ZoneContainer {
  id: string; name: string; area: string; position: Vec3; yaw: number; model: ChestModel;
  others?: readonly { position: Vec3; yaw: number }[];
  items: readonly { item: string; quantity: number }[];
}
/** One enemy's slots in one area. */
export interface ZoneSpawn {
  id: string;
  enemy: string;
  area: string;
  points: readonly SpawnPoint[];
}
export interface SpawnPoint {
  id: string;
  position: Vec3;
  /** Where a player stands to pull it, in front of it. */
  approach: Vec3;
  yaw: number;
  /** Within the enemy's level band. */
  level: number;
  /** Its rounds out of a fight; without one it strolls about its spawn point (server zone/patrol.ts `strollRange`). */
  patrol?: Patrol;
}
/**
 * A spawn's rounds out of a fight: from its spawn point it walks to each stop in turn and back to the spawn point,
 * over and over, at the enemy walk (rules.ts `ENEMY_SPEED`), turning on the spot onto each leg before it sets off. At
 * each stop (the spawn point too) it turns to the stop's `yaw` if it has one (the spawn point's own yaw), then rests
 * its `pause` seconds (the patrol's `pause` unless the stop sets one). A stop it would rest no time at is walked
 * through, its corner rounded, so a curve is authored as stops along it; such a stop sets no yaw (the spawn point's
 * is faced only as a life begins or the rounds start again). A stop on the spawn point itself only turns it: a
 * machine at its work. Its leash is still measured from its spawn point, where it walks back after a fight and
 * starts its rounds again.
 */
export interface Patrol {
  pause: number;
  stops: readonly PatrolStop[];
}
export interface PatrolStop {
  position: Vec3;
  yaw?: number;
  pause?: number;
}

// Star systems (systems/*.ts), as authored: space.ts resolveSystem resolves them, fight.ts and race.ts their
// spawns and races, the client's space/chart.ts the star map's chart; content/validate-space.ts checks them. Type
// aliases, not interfaces, so the checks take them as plain records.
type Quat = readonly [number, number, number, number];
/** A place off an earlier body, structure or physical site: `offset` in an orbital hull's axes, else the system's. */
export type SystemAt = { from: string; offset: Vec3 };
export type SystemSource = {
  id: string;
  name: string;
  /** The worlds and, among them, exactly one of kind SUN: the star every place is lit from. */
  bodies: readonly BodySource[];
  /** Exactly one unmarked arrival spread per root region (its id) when Warp is configured. */
  warpAnchors?: readonly { id: string; at: SystemAt; radius: number }[];
  /** Fields that belong to no place (fields): the belt, a spoke's scattered drift. A place's own field is its `field`. */
  fields: readonly FreeFieldSource[];
  /** The clear lanes between hubs, like roads: fields thin to nothing collidable inside them. */
  lanes: readonly LaneSource[];
  structures: readonly OrbitalStructureSource[];
  sites: readonly SiteSource[];
  waypoints: readonly WaypointSource[];
  /** Completion groups for related discoveries. */
  exploration: readonly ExplorationRegionSource[];
  spawns: readonly SpawnSource[];
  races: readonly RaceSource[];
  /** Quest marker courses: ordered GO places, without a clock and never listed as a race. */
  courses: readonly CourseSource[];
};
/** A body: a sphere of `radius` play metres at `position` (its orbital shell orbit.ts ORBITAL_SHELL times that), with its geographic axes. */
export type BodySource = {
  id: string; name: string; kind: BodyKind; level: LevelSpan; position: Vec3; radius: number;
  north: Vec3; prime: Vec3;
};
/**
 * A field (Discovery and content; shared/fields.ts generates it, the same on every client and
 * server). Its area lies about the place it belongs to (a free field's `at`): a `BALL` of `radius` squashed to
 * `flatten` vertically; a `BAND` `length` each way `along`, `width` each way `across` and `thickness` square to both
 * (half extents, unit axes at right angles), densest along its middle; or a `TUBE` of `radius` round the line to `to`.
 * `rocks` are its named rocks, placed once in a `BALL` (`<id>:<index>`: the ones mining, races and caches may name);
 * `strew` its scattered pieces, each layer `density` pieces a cubic kilometre in its densest knots, `minRadius` to
 * `maxRadius` metres, small ones far more common. `kind` picks its models; `tint` (sRGB) its palette over theirs.
 * `clump` breaks it into knots and gaps `size` metres across, `gaps` the share of it left thin. Near a lane its
 * strewn pieces thin to `lane.share` of full at the clear lane's edge, rising to full `lane.ramp` metres beyond it.
 */
export type FieldSource = {
  kind: FieldKind;
  area:
    | { shape: "BALL"; radius: number; flatten: number }
    | { shape: "BAND"; along: Vec3; across: Vec3; length: number; width: number; thickness: number }
    | { shape: "TUBE"; to: SystemAt; radius: number };
  seed: number;
  rocks?: { count: number; minRadius: number; maxRadius: number; model?: "salvage-plate" | "salvage-capacitor" | "cargo:CRATES" | "cargo:CASES" | "cargo:CANISTERS" };
  strew?: readonly { density: number; minRadius: number; maxRadius: number }[];
  tint?: string;
  clump?: { size: number; gaps: number };
  lane?: { share: number; ramp: number };
  /** What its named rocks break into (shared/mining.ts): its common ore, and the rarer ore of its seam rocks. */
  ore?: { common: string; seam: string; seamShare: number };
};
/** A field of no place: named and levelled itself, its area about `at`. */
export type FreeFieldSource = FieldSource & { id: string; name: string; level: LevelSpan; at: SystemAt };
/** A clear lane from station `from` to station `to` through `via`: nothing collidable within `clear` metres of its line. */
export type LaneSource = { id: string; from: string; to: string; via?: readonly SystemAt[]; clear: number };
/** Station-local solids: optionally chamfered boxes, ellipsoidal tanks, and sampled rings. A box turns `yaw` about +y, then `tilt` about its own +x. */
export type ColliderSource =
  | { kind: "BOX"; name: string; min: Vec3; max: Vec3; bevel?: number }
  | { kind: "BOX"; name: string; center: Vec3; half: Vec3; yaw?: number; tilt?: number; bevel?: number }
  | { kind: "ELLIPSOID"; name: string; center: Vec3; half: Vec3; yaw?: number }
  | { kind: "RING"; name: string; center: Vec3; radius: number; tube: number; segments: number };
/**
 * Where an orbital structure flies: over `body`, `altitude` flight metres above
 * its orbital shell, above the ground point at `latitude`/`longitude` (degrees on the body's north and prime axes, east
 * positive). Its floor faces the body; its rooms' north (−z) points along compass `heading` (degrees east of the body's
 * north). `lean` (degrees) then tips it about its own east axis, its south side toward the body: at 90 it flies on its
 * side with the body standing on its southern horizon. The orientation follows from these and is never authored; its
 * time of day is where that puts it under Sol's one sun.
 */
export type StationOrbit = { body: string; altitude: number; latitude: number; longitude: number; heading: number; lean?: number };
export type OrbitalStructureSource = {
  id: string; name: string; level: LevelSpan; model: StationModel;
  /** Its symbol (a name in client/hud/marks.ts) and its centre in its region's chart overview, null at its geographic anchor. */
  mark: string; chart: readonly [number, number] | null;
  orbit: StationOrbit;
  radius: number;
  /** Required, with a spread, by this place's TRANSPORTER activity; absent for scenery-only structures. */
  zone?: string;
  spread?: { center: Vec3; radius: number; yaw: number; pitch: number };
  colliders: readonly ColliderSource[];
};
export type SiteSource = {
  id: string; name: string; model?: "WRECK" | "BEACON"; level: LevelSpan; at: SystemAt;
  field?: FieldSource; scale?: number; rotation?: Quat;
  /** A fixed breakable payload in the permanent landmark's local socket; no separate discovery. */
  cache?: { offset: Vec3; radius: number; item: string; fragments: number; lamp: Vec3 };
  landmark?: LandmarkId;
};
export type ExplorationRegionSource = {
  id: string; places: readonly string[];
  /** Soft chart shape, deliberately broader than any individual place. */
  at: readonly [number, number]; radius: readonly [number, number];
};
/** `count` members, each patrolling its own territory of the camp; `disposition` overrides its enemy's own. */
export type SpawnSource = { id: string; enemyId: string; at: SystemAt; count: number; disposition?: SpaceEnemy["disposition"] };
/** Practice lap and medals in seconds at stock flight; the loader scales them to the race's level and pays from the income curve. */
export type RaceSource = {
  id: string; name: string; text: string;
  gates: readonly { at: SystemAt; radius: number }[];
  level: number; expectedSeconds: number; xp: number;
  medals: { gold: number; silver: number; bronze: number };
};
export type CourseSource = { id: string; name: string; gates: readonly { at: SystemAt; radius: number }[] };

export interface Content {
  abilities: Readonly<Record<string, Ability>>;
  weaponTypes: Readonly<Record<string, WeaponType>>;
  abilityPools: Readonly<Record<string, AbilityPool>>;
  resources: Readonly<Record<string, ResourceDef>>;
  items: Readonly<Record<string, Item>>;
  makers: Readonly<Record<string, Maker>>;
  enemies: Readonly<Record<string, Enemy>>;
  loot: Readonly<Record<string, LootTable>>;
  npcs: Readonly<Record<string, Npc>>;
  crew: Readonly<Record<string, CrewMember>>;
  vendors: Readonly<Record<string, Vendor>>;
  quests: Readonly<Record<string, Quest>>;
  /** Quests in file order: the authored path. */
  questList: readonly Quest[];
  ships: Readonly<Record<string, ShipHull>>;
  /** Every room design (helm designs included), with its derived doorways and cabin module. */
  rooms: Readonly<Record<string, RoomDesign>>;
  upgrades: Readonly<Record<string, ShipUpgrade>>;
  spaceEnemies: Readonly<Record<string, SpaceEnemy>>;
  zones: Readonly<Record<string, Zone>>;
  /** The dev-only content, listed by id: see `DevContent`. */
  dev: DevContent;
}

export interface DevContent {
  abilities: readonly string[];
  abilityPools: readonly AbilityPool[];
  items: readonly string[];
  enemies: readonly string[];
}

/**
 * What a ground zone's rooms look and sound like, loaded by look.ts and audio-content.ts: every room has a look and an
 * acoustic. What its windows show of the sky is its station's, where it flies (shared/station-sun.ts). A zone without
 * rooms (open ground) names no rooms, looks, acoustics or lamps, and has no bake.
 */
export interface ZonePresentation {
  /** Its rooms' packs in the order they load and their light bakes together; never inferred from `layout` order. */
  rooms: readonly string[];
  /** The logical id of its rooms' baked light, the file `<bake>.bake`; none without rooms. */
  bake?: string;
  music: MusicArea;
  /** The sun's texel size (metres) where its bake needs finer than the default. */
  sunTexel?: number;
  /** Each room's accent (ART: one accent colour per area): trim strips painted `tint: "accent"` take it. Its light is the zone's `light`. */
  looks: Readonly<Record<string, { accent: string }>>;
  /** The zone's colour grade: one for all its rooms, so walking through a door shifts nothing; open ground's too. */
  grade?: Grade;
  /** Open ground's light (a zone with no rooms); a zone of rooms names none, its light being the station's rule. */
  ground?: GroundLight;
  /**
   * Its light: the lamp kinds its rooms may hang (src/shared/fixtures.ts), the bands its rooms
   * and links may be held to and its default; `places` names a room's or link's band other than that (a link otherwise
   * takes the darker of its two ends'); `air` a room's haze (`RoomAir`), none where the room's air is clear.
   */
  light: { palette: readonly FixtureKind[]; bands: readonly LightBand[]; band: LightBand; places?: Readonly<Record<string, LightBand>>; air?: Readonly<Record<string, RoomAir>> };
  acoustics: Readonly<Record<string, Acoustic>>;
}
/**
 * A place's colour grade, over its tone-mapped frame (engine/present.ts `graded`): `contrast` steepens the middle
 * values about middle grey (0: none; black and white stay where they are), `saturation` scales the chroma (1: none),
 * and `shadows` and `highlights` (sRGB; white: none) tint the dark and the light ends apart, each at its own
 * luminance: the split a film print makes, cool in the shade and warm in the light.
 */
export interface Grade { contrast: number; saturation: number; shadows: string; highlights: string }
/**
 * Open ground's light under its world's sun: `key` the sun's strength on its surfaces (a station room's is
 * STATION_SUN_KEY), `skyFill` how much of the sky's light fills its shade, on open space's scale (its 0.15 is
 * Earthshine on a hull in orbit; more lifts the shade toward the lit ground), `bounce` the share of the sun's light
 * its sunlit floor throws back up at what stands on it (a wall turned from the sun is lit by half of it, an underside
 * by all: about the ground's own lightness times the sine of the sun's height) and `exposure` the frame's.
 */
export interface GroundLight { key: number; skyFill: number; bounce: number; exposure: number }
/**
 * A room's air: what its volume scatters. `albedo` is the share of the light present that the
 * air returns, a paint colour (0–1 per channel, never a light); `density` its scattering per metre. The air is lit by the
 * room's own light, never a colour of its own, and may stop at most AIR_MAX_OPACITY of the light across the room's longest
 * floor diagonal (`airOpacity`).
 */
export interface RoomAir { albedo: string; density: number }
/** The most of a view that a room's air may hide over the room's longest floor diagonal. */
export const AIR_MAX_OPACITY = 0.5;
/** The share of the light a path of `length` metres through air of `density` per metre hides: 1 − e^(−density · length). */
export const airOpacity = (density: number, length: number) => 1 - Math.exp(-density * length);

/** A model drawn outside a zone's windows: the station's own window neighbourhood, or a depot (shared/depot-shape.ts). */
export type WindowModel = "STATION" | DepotModel;
/**
 * What stands outside a zone's windows: set dressing in the zone's own coordinates (its rooms' axes, the frame its
 * station's sky is turned into), lit live by the station's sun and casting no shadows.
 */
export interface ZoneWindows {
  /**
   * The exterior model, its origin at `at` turned `yaw` degrees about +y. `movers`: the standing structure
   * (shared/standing-structures.ts id) whose moving parts stand with it, posed on the server clock as the helm sees them.
   */
  exterior: { model: WindowModel; at: Vec3; yaw: number; movers?: string };
  /** In order: the player's own ship takes the first (the hero berth), the ships docked at the station the rest. */
  berths: readonly { at: Vec3; yaw: number }[];
  /** The ships passing the windows, in zone coordinates (a schedule anchored at the zone's origin); null for none. */
  traffic: { lanes: readonly TrafficLaneSource[]; vehicles: readonly TrafficVehicle[] } | null;
}
