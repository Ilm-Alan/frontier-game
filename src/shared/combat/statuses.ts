// The status registry: one entry per status id carrying everything the game says or does about it. Its conversion to the
// kit's milliseconds, its rule (what it blocks, whom it lands on, how it ends), the tooltip and chip sentences, the chip's
// art when no ability gives one, its held look and its sound, and any rule that is its own (a haste, a charge it skips, a
// cost it raises). A new status is one entry here plus its member of `AbilityStatus` (content/types.ts) and its authoring
// rules (content/validate-combat.ts); the compiler refuses an entry without the required parts, and the rest of the game
// reads the entry's fields rather than testing a status id (a content file names the statuses its abilities apply, as
// data). Shared and browser-safe: looks and cues are ids the client resolves (and a test checks).
import type { AbilityStatus, AbilityStatusId, Rating, Resource, StatusRule } from "../content/types";
import type { KitEffectOf, KitStatus } from "../abilities";
import { distanceText, percent, seconds } from "../format";
import { copyTable, say, template } from "../copy";
import { surgeRow, type SurgeTable } from "./table";

/** What a status sentence may need that only the content registry knows. */
export interface StatusTextContext {
  resourceName(resource: Resource): string;
  /** Who the sentence is about: "the target", or (an area ability) "each enemy it reaches". */
  subject: string;
}
/** The effect a held status plays on its bearer while it lasts, and where on the body it sits. */
export interface StatusLook {
  effect: string;
  anchor: "muzzle" | "head" | "feet";
  /** What it plays on whoever laid it: their muzzle flashes `color` (scaled) and recoils, and `bearerFlash` lights the bearer's head. */
  caster?: { color: string; scale: number; bearerFlash: string };
}
/** The gold of a daze: Blinding Burst's muzzle and the flash it leaves (client/view/effects.ts reads it for its other dazes too). */
export const DAZE = "#FFE27A";
/** How a status sounds: whether its ability's cue plays as it takes hold, and an optional loop while it lasts. */
export interface StatusSound { heard: boolean; loop?: { cue: string; everyone: boolean } }

type Authored<Id extends AbilityStatusId> = Extract<AbilityStatus, { id: Id }>;
type Def<Id extends AbilityStatusId> = Extract<KitStatus, { id: Id }>;
export interface StatusEntry<Id extends AbilityStatusId> {
  /** The status as a kit carries it: authored seconds in milliseconds. */
  kit(status: Authored<Id>): Def<Id>;
  /** What the status does, as the flags every consumer reads. */
  rule: StatusRule;
  /**
   * A status as the player reads it. `cast` is what its ability's tooltip says it does (with the time it lasts); `chip` is
   * what the status chip says while it is on you. Magnitudes come from the authored definition, so a changed number changes both.
   */
  text: {
    cast(def: Def<Id>, effect: KitEffectOf<"STATUS">, ctx: StatusTextContext): string;
    chip(def: Def<Id>, ctx: StatusTextContext): string;
  };
  /** The chip's emblem (marks.ts) where no ability's art stands for the status. */
  mark?: string;
  /** Null: no held effect. */
  look: StatusLook | null;
  sound: StatusSound;
  /** What its bearer's run speed is multiplied by while it lasts (the live status; `definition` is the authored one). */
  speed?(status: { amount?: number }, definition: () => Def<Id>): number;
  /** The strength recorded on the status as it is laid, where one source's may differ from another's (a slow's share). */
  amount?(def: Def<Id>): number;
  /** What the live status's own strength says of its definition (a slow an enemy laid has its own share), laid over the authored one. */
  live?(status: { amount?: number; stat?: Rating; radius?: number }): Partial<Def<Id>>;
  /** The rest of what is recorded on the status as it is laid (a stat buff's stat, an aura's reach). */
  fields?(def: Def<Id>): { stat?: Rating; radius?: number };
  /** Flat haste it adds to the bearer's auto while it lasts (on top of curved gear haste). */
  haste?(def: Def<Id>): number;
  /** How long (milliseconds) it lasts at `surge` units spent, where the units spent set it. */
  lasts?(def: Def<Id>, surge: number): number;
  /** The charge of the bearer's next charged ability carrying the tag `affects` is skipped, and the status is spent as it fires. `label` is what the tooltip calls it. */
  skipsCharge?: { label: string; affects(def: Def<Id>): string };
  /** The bearer's abilities carrying the tag `affects` deal `damageBonus` more and cost `costBonus` more `costResource` while it lasts. */
  empowers?(def: Def<Id>): { affects: string; damageBonus: number; costResource: Resource; costBonus: number };
  /** A plasma weapon in the bearer's hand runs hot while it lasts. */
  heatsPlasma?: true;
  /** The balance simulator (tools/sim/combat.ts) keeps it up: casts it whenever it is down, once the caster holds `energy` (none: it only values the cast). */
  buff?: { energy?: number };
  /** A table its ability's tooltip adds under the description, where the status's strength grows with the units spent. */
  table?(def: Def<Id>): SurgeTable;
}

const inSeconds = (status: { seconds: number }) => status.seconds * 1000;

/** What each status says, in its tooltip (`cast`: what its ability does, with the time it lasts) and on its chip while it is on you. */
const STATUS_TIPS = copyTable("status tips", "tooltip", {
  OVERCLOCK_CAST: template((rate: string) => `Increases Pulse Rounds' fire rate by ${rate}.`, ["20%"]),
  OVERCLOCK_CHIP: template((rate: string) => `Pulse Rounds fire ${rate} faster.`, ["20%"]),
  OVERCLOCK_TABLE: "Duration by Surge spent:",
  HOT_LAUNCH_LABEL: "Hot Launch",
  REDLINE_CAST: template((bonus: string, time: string) => `Increases your run speed by ${bonus} for ${time}.`, ["20%", "5s"]),
  REDLINE_CHIP: template((bonus: string) => `Run ${bonus} faster.`, ["20%"]),
  DISORIENTED_CAST: template((who: string, time: string) => `Blinds ${who} for up to ${time}. Damage breaks it.`, ["the target", "5s"], ["each enemy it reaches", "5s"]),
  DISORIENTED_CHIP: "Cannot move or act. Damage breaks it.",
  SLOWED_CAST: template((who: string, share: string, time: string) => `Slows ${who} by ${share} for ${time}.`, ["the target", "30%", "5s"], ["each enemy it reaches", "30%", "5s"]),
  SLOWED_CHIP: template((share: string) => `Movement slowed by ${share}.`, ["30%"]),
  ROOTED_CAST: template((who: string, time: string) => `Freezes ${who} in place for up to ${time}. Damage breaks it.`, ["the target", "5s"], ["nearby enemies", "5s"]),
  ROOTED_CHIP: "Cannot move. You can face and attack. Damage breaks the root.",
  STASIS_CAST: template((who: string, time: string, share: string) => `Holds ${who} for up to ${time} while it recovers ${share} of its Shields each second. Damage breaks it, and holding another target releases the first.`, ["the target", "5s", "5%"]),
  STASIS_CHIP: "Cannot move or act. Damage breaks Stasis.",
  ISOLATION_FIELD_CAST: template((time: string) => `Grants immunity to damage and new harmful effects for up to ${time}, but you cannot move or use abilities. Existing effects remain. Ends early if activated again.`, ["5s"]),
  ISOLATION_FIELD_CHIP: "Immune to damage and new harmful effects. Cannot move or act. Activate again to cancel.",
  STUNNED_CAST: template((who: string, time: string) => `Stuns ${who} for ${time}. Damage does not break it.`, ["the target", "5s"]),
  STUNNED_CHIP: "Cannot move or act.",
  SILENCED_CAST: template((who: string, time: string) => `Silences ${who} for ${time}, ending any cast under way that can be interrupted. Abilities are refused while it lasts; auto attacks carry on.`, ["the target", "5s"]),
  SILENCED_CHIP: "Cannot use abilities. Auto attacks carry on.",
  KNOCKED_BACK_CAST: template((who: string, distance: string) => `Throws ${who} ${distance} directly away from you.`, ["the target", "5m"]),
  KNOCKED_BACK_CHIP: "Thrown back. Cannot move until it lands.",
  PULLED_CAST: template((who: string, distance: string) => `Drags ${who} up to ${distance} toward you.`, ["the target", "5m"]),
  PULLED_CHIP: "Dragged in. Cannot move until it lands.",
  HOT_LAUNCH_CAST: template((time: string) => `Skips the charge of your next charged rocket within ${time}. Its Energy cost is unchanged.`, ["5s"]),
  HOT_LAUNCH_CHIP: "Your next damaging rocket fires instantly at its normal Energy cost.",
  OVERDRIVE_CAST: template((damage: string, resource: string, cost: string, time: string) => `Increases rocket damage by ${damage} and rocket ${resource} cost by ${cost} for ${time}.`, ["20%", "Energy", "30%", "5s"]),
  OVERDRIVE_CHIP: template((damage: string, cost: string, resource: string) => `Damaging rockets deal ${damage} more damage and cost ${cost} more ${resource}.`, ["20%", "30%", "Energy"]),
  WEAKENED_CAST: template((who: string, stat: string, amount: string, time: string) => `Lowers ${who}'s ${stat} by ${amount} for ${time}.`, ["the target", "Power", "15%", "20s"]),
  WEAKENED_CHIP: template((stat: string, amount: string) => `${stat} lowered by ${amount}.`, ["Power", "15%"]),
  BOLSTERED_CAST: template((who: string, stat: string, amount: string, time: string) => `Raises ${who}'s ${stat} by ${amount} for ${time}.`, ["the target", "Power", "15%", "20s"]),
  BOLSTERED_CHIP: template((stat: string, amount: string) => `${stat} raised by ${amount}.`, ["Power", "15%"]),
  BARRIER_CAST: "A Barrier soaks damage before Shields take any.",
  BARRIER_CHIP: "A Barrier soaks the damage you take before your Shields do.",
  RADIANCE_CAST: template((stat: string, amount: string, radius: string, time: string) => `Raises the ${stat} of your party within ${radius} by ${amount} for ${time}. Refreshed while they stay in range.`, ["Power", "15%", "10m", "30s"]),
  RADIANCE_CHIP: template((stat: string, amount: string, radius: string) => `Your party within ${radius} gains ${amount} ${stat}.`, ["Power", "15%", "10m"]),
  TAUNTED_CAST: template((who: string, time: string) => `Forces ${who} to attack you for ${time}, and raises your threat on it above everyone's.`, ["the target", "5s"]),
  TAUNTED_CHIP: "Forced to attack the taunter.",
  CONDUCTIVE_CAST: template((who: string, share: string, radius: string, time: string) => `Marks ${who} for ${time}. Your hits on it restore ${share} of their damage as Shields to you and your party within ${radius}.`, ["the target", "15%", "30m", "15s"]),
  CONDUCTIVE_CHIP: template((share: string) => `Hits from the captain who marked it restore ${share} of their damage as Shields to their party.`, ["15%"]),
  SPENT_CAST: "The same captain can't take this Barrier again until it fades.",
  SPENT_CHIP: "You can't take this Barrier again yet.",
});
/** The names of the ratings a stat buff raises, as the tooltips say them. */
const STAT_NAMES = { power: "Power", armor: "Armour", haste: "Haste", crit: "Critical", impact: "Impact" } as const satisfies Record<Rating, string>;
export const STATUSES: { readonly [Id in AbilityStatusId]: StatusEntry<Id> } = {
  OVERCLOCK: {
    kit: s => ({ id: s.id, autoHaste: s.autoHaste, durations: s.surgeSeconds.map(each => each * 1000) }),
    rule: { side: "SELF" },
    text: {
      cast: ({ autoHaste }) => say(STATUS_TIPS, "OVERCLOCK_CAST", percent(autoHaste, "tenths")),
      chip: ({ autoHaste }) => say(STATUS_TIPS, "OVERCLOCK_CHIP", percent(autoHaste)),
    },
    look: { effect: "overclock", anchor: "muzzle" },
    haste: ({ autoHaste }) => autoHaste,
    lasts: ({ durations }, surge) => durations[surge - 1] ?? 0,
    heatsPlasma: true,
    buff: {},
    sound: { heard: true, loop: { cue: "overclock_loop", everyone: false } },
    table: ({ durations }) => ({ caption: STATUS_TIPS.OVERCLOCK_TABLE, rows: durations.map((each, index) => surgeRow(index, seconds(each / 1000))) }),
  },
  REDLINE: {
    kit: s => ({ id: s.id, speedBonus: s.speedBonus, duration: inSeconds(s) }),
    rule: { side: "SELF" },
    text: {
      cast: ({ speedBonus, duration }) => say(STATUS_TIPS, "REDLINE_CAST", percent(speedBonus, "tenths"), seconds(duration / 1000)),
      chip: ({ speedBonus }) => say(STATUS_TIPS, "REDLINE_CHIP", percent(speedBonus)),
    },
    look: { effect: "redline", anchor: "feet" },
    sound: { heard: true },
    speed: (_status, definition) => 1 + definition().speedBonus,
  },
  DISORIENTED: {
    kit: s => ({ id: s.id, duration: inSeconds(s) }),
    rule: { side: "HOSTILE", control: "INCAPACITATE", immobilizes: true, incapacitates: true, breaksOnDamage: true, harmful: true },
    text: {
      cast: ({ duration }, _effect, { subject }) => say(STATUS_TIPS, "DISORIENTED_CAST", subject, seconds(duration / 1000)),
      chip: () => STATUS_TIPS.DISORIENTED_CHIP,
    },
    look: { effect: "disoriented", anchor: "head", caster: { color: DAZE, scale: 1.6, bearerFlash: "blindingFlash" } },
    sound: { heard: true, loop: { cue: "disoriented_loop", everyone: true } },
  },
  SLOWED: {
    kit: s => ({ id: s.id, duration: inSeconds(s), speedReduction: s.speedReduction }),
    rule: { side: "HOSTILE", harmful: true },
    text: {
      cast: ({ speedReduction, duration }, _effect, { subject }) => say(STATUS_TIPS, "SLOWED_CAST", subject, percent(speedReduction, "tenths"), seconds(duration / 1000)),
      chip: ({ speedReduction }) => say(STATUS_TIPS, "SLOWED_CHIP", percent(speedReduction)),
    },
    look: { effect: "cryoSlow", anchor: "feet" },
    sound: { heard: false },
    speed: (status, definition) => 1 - (status.amount ?? definition().speedReduction),
    amount: ({ speedReduction }) => speedReduction,
    live: ({ amount }) => amount === undefined ? {} : { speedReduction: amount },
  },
  ROOTED: {
    kit: s => ({ id: s.id, duration: inSeconds(s) }),
    rule: { side: "HOSTILE", control: "ROOT", immobilizes: true, breaksOnDamage: true, harmful: true },
    text: {
      cast: ({ duration }, { radius }, { subject }) => say(STATUS_TIPS, "ROOTED_CAST", radius === undefined ? subject : "nearby enemies", seconds(duration / 1000)),
      chip: () => STATUS_TIPS.ROOTED_CHIP,
    },
    look: { effect: "cryoRoot", anchor: "feet" },
    sound: { heard: false },
  },
  STASIS: {
    kit: s => ({ id: s.id, duration: inSeconds(s), restoreFraction: s.restoreFraction }),
    rule: { side: "HOSTILE", control: "INCAPACITATE", immobilizes: true, incapacitates: true, breaksOnDamage: true, holds: true, harmful: true },
    text: {
      cast: ({ duration, restoreFraction }, _effect, { subject }) => say(STATUS_TIPS, "STASIS_CAST", subject, seconds(duration / 1000), percent(restoreFraction, "tenths")),
      chip: () => STATUS_TIPS.STASIS_CHIP,
    },
    look: { effect: "stasis", anchor: "feet" },
    sound: { heard: true },
  },
  ISOLATION_FIELD: {
    kit: s => ({ id: s.id, duration: inSeconds(s) }),
    rule: { side: "SELF", immobilizes: true, incapacitates: true, immunity: true, toggle: true },
    text: {
      cast: ({ duration }) => say(STATUS_TIPS, "ISOLATION_FIELD_CAST", seconds(duration / 1000)),
      chip: () => STATUS_TIPS.ISOLATION_FIELD_CHIP,
    },
    look: { effect: "isolation", anchor: "feet" },
    sound: { heard: true },
  },
  STUNNED: {
    kit: s => ({ id: s.id, duration: inSeconds(s) }),
    rule: { side: "HOSTILE", control: "INCAPACITATE", immobilizes: true, incapacitates: true, harmful: true },
    text: {
      cast: ({ duration }, _effect, { subject }) => say(STATUS_TIPS, "STUNNED_CAST", subject, seconds(duration / 1000)),
      chip: () => STATUS_TIPS.STUNNED_CHIP,
    },
    mark: "stun",
    look: { effect: "disoriented", anchor: "head" },
    sound: { heard: true },
  },
  SILENCED: {
    kit: s => ({ id: s.id, duration: inSeconds(s) }),
    rule: { side: "HOSTILE", control: "SILENCE", silences: true, harmful: true },
    text: {
      cast: ({ duration }, _effect, { subject }) => say(STATUS_TIPS, "SILENCED_CAST", subject, seconds(duration / 1000)),
      chip: () => STATUS_TIPS.SILENCED_CHIP,
    },
    mark: "silence",
    look: { effect: "silenced", anchor: "head" },
    sound: { heard: true },
  },
  KNOCKED_BACK: {
    kit: s => ({ id: s.id, duration: inSeconds(s), distance: s.distance }),
    rule: { side: "HOSTILE", control: "DISPLACE", immobilizes: true, displaces: "AWAY", harmful: true },
    text: {
      cast: ({ distance }, _effect, { subject }) => say(STATUS_TIPS, "KNOCKED_BACK_CAST", subject, distanceText(distance)),
      chip: () => STATUS_TIPS.KNOCKED_BACK_CHIP,
    },
    mark: "knockback",
    look: { effect: "knockedBack", anchor: "feet" },
    sound: { heard: true },
    amount: ({ distance }) => distance,
  },
  PULLED: {
    kit: s => ({ id: s.id, duration: inSeconds(s), distance: s.distance }),
    rule: { side: "HOSTILE", control: "DISPLACE", immobilizes: true, displaces: "TOWARD", harmful: true },
    text: {
      cast: ({ distance }, _effect, { subject }) => say(STATUS_TIPS, "PULLED_CAST", subject, distanceText(distance)),
      chip: () => STATUS_TIPS.PULLED_CHIP,
    },
    mark: "pull",
    look: { effect: "pulled", anchor: "feet" },
    sound: { heard: true },
    amount: ({ distance }) => distance,
  },
  HOT_LAUNCH: {
    kit: s => ({ id: s.id, duration: inSeconds(s), affects: s.affects }),
    rule: { side: "SELF" },
    text: {
      cast: ({ duration }) => say(STATUS_TIPS, "HOT_LAUNCH_CAST", seconds(duration / 1000)),
      chip: () => STATUS_TIPS.HOT_LAUNCH_CHIP,
    },
    look: { effect: "hotLaunch", anchor: "muzzle" },
    skipsCharge: { label: STATUS_TIPS.HOT_LAUNCH_LABEL, affects: ({ affects }) => affects },
    buff: { energy: 120 },
    sound: { heard: true },
  },
  OVERDRIVE: {
    kit: s => ({ id: s.id, duration: inSeconds(s), damageBonus: s.damageBonus, costBonus: s.costBonus, costResource: s.costResource, affects: s.affects }),
    rule: { side: "SELF" },
    text: {
      cast: ({ damageBonus, costBonus, costResource, duration }, _effect, { resourceName }) => say(STATUS_TIPS, "OVERDRIVE_CAST", percent(damageBonus, "tenths"), resourceName(costResource), percent(costBonus, "tenths"), seconds(duration / 1000)),
      chip: ({ damageBonus, costBonus, costResource }, { resourceName }) => say(STATUS_TIPS, "OVERDRIVE_CHIP", percent(damageBonus), percent(costBonus), resourceName(costResource)),
    },
    look: { effect: "overdrive", anchor: "muzzle" },
    empowers: ({ affects, damageBonus, costResource, costBonus }) => ({ affects, damageBonus, costResource, costBonus }),
    buff: { energy: 225 },
    sound: { heard: true },
  },
  WEAKENED: {
    kit: s => ({ id: s.id, duration: inSeconds(s), stat: s.stat, amount: s.amount }),
    rule: { side: "HOSTILE", harmful: true, rated: true },
    text: {
      cast: ({ stat, amount, duration }, _effect, { subject }) => say(STATUS_TIPS, "WEAKENED_CAST", subject, STAT_NAMES[stat], percent(amount, "tenths"), seconds(duration / 1000)),
      chip: ({ stat, amount }) => say(STATUS_TIPS, "WEAKENED_CHIP", STAT_NAMES[stat], percent(amount)),
    },
    mark: "weakened",
    look: null,
    sound: { heard: false },
    // The live status carries what it takes away, negative, as a stat buff carries what it gives (rated statuses add `amount` to `stat`).
    amount: ({ amount }) => -amount,
    fields: ({ stat }) => ({ stat }),
    live: ({ amount, stat }) => ({ ...(amount !== undefined ? { amount: -amount } : {}), ...(stat !== undefined ? { stat } : {}) }),
  },
  BOLSTERED: {
    kit: s => ({ id: s.id, duration: inSeconds(s), stat: s.stat, amount: s.amount }),
    rule: { side: "FRIENDLY", rated: true, lends: true },
    text: {
      cast: ({ stat, amount, duration }, _effect, { subject }) => say(STATUS_TIPS, "BOLSTERED_CAST", subject, STAT_NAMES[stat], percent(amount, "tenths"), seconds(duration / 1000)),
      chip: ({ stat, amount }) => say(STATUS_TIPS, "BOLSTERED_CHIP", STAT_NAMES[stat], percent(amount)),
    },
    mark: "enraged",
    look: { effect: "redline", anchor: "feet" },
    sound: { heard: true },
    amount: ({ amount }) => amount,
    fields: ({ stat }) => ({ stat }),
    live: ({ amount, stat }) => ({ ...(amount !== undefined ? { amount } : {}), ...(stat !== undefined ? { stat } : {}) }),
  },
  BARRIER: {
    kit: s => ({ id: s.id, duration: inSeconds(s) }),
    rule: { side: "FRIENDLY", absorbs: true },
    text: { cast: () => STATUS_TIPS.BARRIER_CAST, chip: () => STATUS_TIPS.BARRIER_CHIP },
    mark: "barrier",
    look: { effect: "isolation", anchor: "feet" },
    sound: { heard: true },
  },
  RADIANCE: {
    kit: s => ({ id: s.id, duration: inSeconds(s), radius: s.radius, stat: s.stat, amount: s.amount }),
    rule: { side: "SELF", aura: true },
    text: {
      cast: ({ stat, amount, radius, duration }) => say(STATUS_TIPS, "RADIANCE_CAST", STAT_NAMES[stat], percent(amount, "tenths"), distanceText(radius), seconds(duration / 1000)),
      chip: ({ stat, amount, radius }) => say(STATUS_TIPS, "RADIANCE_CHIP", STAT_NAMES[stat], percent(amount), distanceText(radius)),
    },
    mark: "enraged",
    look: null,
    sound: { heard: true },
    amount: ({ amount }) => amount,
    fields: ({ stat, radius }) => ({ stat, radius }),
    live: ({ amount, stat, radius }) => ({ ...(amount !== undefined ? { amount } : {}), ...(stat !== undefined ? { stat } : {}), ...(radius !== undefined ? { radius } : {}) }),
  },
  TAUNTED: {
    kit: s => ({ id: s.id, duration: inSeconds(s) }),
    rule: { side: "HOSTILE", taunts: true, harmful: true },
    text: {
      cast: ({ duration }, _effect, { subject }) => say(STATUS_TIPS, "TAUNTED_CAST", subject, seconds(duration / 1000)),
      chip: () => STATUS_TIPS.TAUNTED_CHIP,
    },
    look: null,
    sound: { heard: true },
  },
  CONDUCTIVE: {
    kit: s => ({ id: s.id, duration: inSeconds(s), share: s.share, radius: s.radius }),
    rule: { side: "HOSTILE", harmful: true, conducts: true },
    text: {
      cast: ({ share, radius, duration }, _effect, { subject }) => say(STATUS_TIPS, "CONDUCTIVE_CAST", subject, percent(share, "tenths"), distanceText(radius), seconds(duration / 1000)),
      chip: ({ share }) => say(STATUS_TIPS, "CONDUCTIVE_CHIP", percent(share)),
    },
    mark: "weakened",
    look: null,
    sound: { heard: true },
    amount: ({ share }) => share,
    fields: ({ radius }) => ({ radius }),
    live: ({ amount }) => amount === undefined ? {} : { share: amount },
  },
  SPENT: {
    kit: s => ({ id: s.id, duration: inSeconds(s) }),
    rule: { side: "FRIENDLY", spent: true },
    text: { cast: () => STATUS_TIPS.SPENT_CAST, chip: () => STATUS_TIPS.SPENT_CHIP },
    mark: "barrier",
    look: null,
    sound: { heard: false },
  },
};

/** The status of this id, or undefined for one that has no entry (a burn, a Tonic, a Food). */
export function statusEntry(statusId: string): StatusEntry<AbilityStatusId> | undefined {
  return Object.hasOwn(STATUSES, statusId) ? STATUSES[statusId as AbilityStatusId] as StatusEntry<AbilityStatusId> : undefined;
}
