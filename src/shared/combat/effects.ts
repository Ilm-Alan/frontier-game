// The effect registry: one entry per effect kind carrying its conversion to the kit's milliseconds, the server's rule
// (whether it strikes its target, whether it lands as the shot leaves or as it arrives, how it resolves) and the sentence
// its tooltip adds. A new effect kind is one entry here plus its member of `AbilityEffect` (content/types.ts) and its
// authoring rules (content/validate-combat.ts); a status an effect leaves has its own entry (statuses.ts).
import type { AbilityEffect, AbilityEffectKind, Resource } from "../content/types";
import type { KitAbility, KitEffectOf } from "../abilities";
import { copyTable, say, template } from "../copy";
import { countdown, distanceText, percent, seconds } from "../format";
import { STATUSES, type StatusTextContext } from "./statuses";
import { surgeRow, type SurgeTable } from "./table";

/** The sentences an ability's tooltip is built from, effect by effect (a status's own are in statuses.ts). */
const EFFECT_TIPS = copyTable("effect tips", "tooltip", {
  INTERRUPT_DAMAGE: template((span: string) => `Interrupts the target's attack, dealing ${span} damage if it succeeds`, ["40"]),
  INTERRUPT: "Interrupts the target's attack",
  SPLASH: template((span: string, others: string, distance: string) => `Deals ${span} damage to the target and ${others} within ${distance} of it`, ["40", "every other enemy", "5m"], ["40", "50% as much to other enemies", "5m"]),
  SPLASH_SHARE: template((share: string) => `${share} as much to other enemies`, ["50%"]),
  AUTO: template((span: string) => `Fires until stopped, dealing ${span} damage per shot`, ["40"]),
  DEALS: template((span: string) => `Deals ${span} damage`, ["40"]),
  REAR: template((hit: string, span: string) => `${hit}, or ${span} from behind`, ["Deals 40 damage", "60"]),
  DAMAGE_TABLE: "Damage by Surge spent:",
  DAMAGE_ROW: template((span: string) => `${span} damage`, ["40"]),
  BURN_THEN: template((hit: string, span: string, over: string) => `${hit}, then burns for ${span} more over ${over}`, ["Deals 40 damage", "40", "5s"]),
  BURNS: template((who: string, span: string, over: string) => `Burns ${who} for ${span} damage over ${over}`, ["the target", "40", "5s"], ["each enemy it reaches", "40", "5s"]),
  BURN_CHIP: template((every: string, over: string) => `Burns every ${every} for ${over}`, ["3s", "12s"]),
  BURN_TABLE: "Burn damage by Surge spent:",
  BURN_ROW: template((span: string, over: string) => `${span} over ${over}`, ["40", "5s"]),
  CHAIN_ONE: template((range: string, share: string) => `Then arcs to the nearest other enemy within ${range} for ${share} as much damage.`, ["5m", "50%"]),
  CHAIN_MANY: template((jumps: number, range: string, share: string) => `Then arcs through up to ${jumps} more enemies, each within ${range} of the last, for ${share} of the previous hit.`, [2, "5m", "50%"]),
  TELEPORT: template((distance: string) => `Teleports you up to ${distance} the way you are moving, or forward if you stand still, breaking roots. Cannot pass solid barriers.`, ["5m"]),
  RESTORE: template((share: string, resource: string) => `Restores ${share} of your maximum ${resource} on top of normal regeneration. Moving or using another ability ends it.`, ["55%", "Energy"]),
  GAIN: template((amount: number, resource: string) => `Builds ${amount} ${resource}.`, [1, "Surge"]),
  HEAL: template((amount: string, who: string) => `Restores ${amount} Shields to ${who}.`, ["40", "a friendly target"], ["40", "you"], ["40", "your party within 6m of you"]),
  ABSORB: template((who: string, amount: string, time: string) => `Wraps ${who} in a Barrier that soaks ${amount} damage before Shields take any, for up to ${time}.`, ["a friendly target", "40", "8s"], ["you", "40", "8s"]),
  ABSORB_LOCKOUT: template((time: string) => `The same captain can't take this Barrier again for ${time}.`, ["15s"]),
  PARTY_WITHIN: template((distance: string) => `your party within ${distance} of you`, ["6m"]),
  /** Who a friendly ability reaches; with no friend targeted it falls on its caster, which goes without saying. */
  FRIEND: "a friendly target",
  HEAL_OVER: template((amount: string, who: string, over: string) => `Restores ${amount} Shields to ${who} over ${over}.`, ["40", "a friendly target", "15s"]),
  HEAL_CHIP: template((every: string, over: string) => `Restores Shields every ${every} for ${over}.`, ["3s", "15s"]),
  CHAIN_HEAL: template((jumps: number, range: string, share: string) => `Then jumps to up to ${jumps} more of your party, each within ${range} of the last, for ${share} of the heal before.`, [2, "8m", "70%"]),
  BEAM: template((span: string, over: string) => `Deals ${span} damage over ${over} while you stand still`, ["40", "3s"]),
  REFILL: template((who: string) => `Fills ${who}'s Shields.`, ["a friendly target"]),
  RAISE: template((share: string) => `Raises a fallen captain where they lie, with ${share} of their Shields, before they respawn. They keep the salvage still on their body. Only out of combat.`, ["30%"]),
  CLEANSE: "Ends one harmful effect on a captain, or one helpful effect on an enemy.",
  BOON: template((who: string, share: string, time: string) => `Raises ${who}'s maximum Shields by ${share} for ${time} of play. Defeat ends it.`, ["a friendly target", "5%", "30m"]),
});

/** Which of an ability's effects a firing runs: those on its caster (as a shot leaves), those on its target (as it lands). */
export type EffectPhase = "CASTER" | "TARGET";

/**
 * What an effect may do while the server resolves a firing: the one resolver's verbs. The combat resolver implements them
 * for the firing ability; every verb carries its own guard (a living target, a struck target), so an entry only names
 * what it does.
 */
export interface EffectRun {
  /** The target takes the ability's hit, once however many effects strike. */
  strike(): void;
  /** A burn on the struck target. */
  burn(effect: KitEffectOf<"DOT">): void;
  /** The hit's share to every other enemy near its target. */
  splash(effect: KitEffectOf<"SPLASH">): void;
  /** The hit's share along a chain of enemies. */
  chain(effect: KitEffectOf<"CHAIN">): void;
  /** An attack grants a resource as it fires. */
  gain(effect: KitEffectOf<"GAIN">): void;
  /** The caster moves. */
  teleport(effect: KitEffectOf<"TELEPORT">): void;
  /** A status lands on the caster, the target or every enemy near the caster. */
  status(effect: KitEffectOf<"STATUS">): void;
  /** A captain's Shields restored. */
  heal(effect: KitEffectOf<"HEAL_OTHER">): void;
  /** A Barrier laid on a captain. */
  absorb(effect: KitEffectOf<"ABSORB">): void;
  /** An enemy's interruption ends the captain's charge or channel and locks that ability. */
  interrupt(effect: KitEffectOf<"INTERRUPT">): void;
  /** Healing over time on a captain. */
  hot(effect: KitEffectOf<"HOT">): void;
  /** A captain's Shields filled. */
  refill(effect: KitEffectOf<"REFILL">): void;
  /** A fallen captain raised where they lie. */
  raise(effect: KitEffectOf<"RAISE">): void;
  /** One harmful effect ended on a captain, or one helpful effect on an enemy. */
  cleanse(effect: KitEffectOf<"CLEANSE">): void;
  /** A long buff on a captain, kept as food is. */
  boon(effect: KitEffectOf<"BOON">): void;
}

/** What a tooltip sentence may need beyond the effect: the carrying kit and the content's names. */
export interface EffectTextContext extends StatusTextContext {
  kit: { uses: readonly Resource[] };
}

/** What the words an effect adds to its ability's hit may need: the ability, its wielder's numbers and the content's names. */
export interface HitContext {
  ability: KitAbility;
  /** Who the hit is about: "the target", or (an area ability) "each enemy it reaches". */
  subject: string;
  /** The ability's own DAMAGE effect, if it has one. */
  damage: KitEffectOf<"DAMAGE"> | undefined;
  /** Its coefficient with the wielder's Overdrive laid on (0 with no damage). */
  coefficient: number;
  /** What `coefficient` deals in one hit (or `times` of them) for the wielder, lowest roll to highest, as the hit numbers round it. */
  span(coefficient: number, times?: number): string;
  /** Burns as the wielder lays them: Erosion makes them stronger (1 + the wielder's). */
  eroded: number;
  /** A burn as laid at `surge` units spent. */
  burnAt(effect: KitEffectOf<"DOT">, surge: number): { ticks: number; intervalMs: number; coefficient: number };
  /** What `coefficient` heals or soaks for the wielder, as the numbers round it (no roll, no crit). */
  heal(coefficient: number): string;
}
/**
 * The words an effect adds to its ability's hit sentence, which the description builds in the registry's order: the first
 * `lead` to answer is the hit, each `rider` then reshapes it, `tables` lay under the description and `after` sentences
 * follow the hit. Absent: it says nothing of the hit.
 */
export interface HitWords<K extends AbilityEffectKind> {
  lead?(effect: KitEffectOf<K>, ctx: HitContext): string | undefined;
  rider?(effect: KitEffectOf<K>, ctx: HitContext, lead: string | undefined): string | undefined;
  tables?(effect: KitEffectOf<K>, ctx: HitContext): SurgeTable[];
  after?(effect: KitEffectOf<K>, ctx: HitContext): string[];
}
/** Where an effect shows on its caster: as the cast takes hold, as a held status, or as a channel loops. */
export type EffectShows = "CAST" | "STATUS" | "CHANNEL";
/** How an effect's ability sounds: as a blow (the impact heard where it lands) or as the status it leaves (heard as it is applied). */
export type EffectHeard = "BLOW" | "STATUS";

type Authored<K extends AbilityEffectKind> = Extract<AbilityEffect, { kind: K }>;
export interface EffectEntry<K extends AbilityEffectKind> {
  /** The effect as a kit carries it: authored seconds in milliseconds. */
  kit(effect: Authored<K>): KitEffectOf<K>;
  /** It hits the target: the ability's damage, a burn or an interruption. A shot that carries one flies (shared/shots.ts). */
  strikes: boolean;
  /** Whether it lands on the caster as the shot leaves or on the target as it arrives. */
  lands(effect: KitEffectOf<K>): EffectPhase;
  /** How the server resolves it. */
  resolve(run: EffectRun, effect: KitEffectOf<K>): void;
  /** The sentence it adds to the ability's description; its hit has its own (describe.ts). */
  sentence?(effect: KitEffectOf<K>, ctx: EffectTextContext): string | undefined;
  /** The words it adds to the ability's hit (describe.ts). */
  hit?: HitWords<K>;
  /** What the status it leaves on its target says on its chip, from that status's own times (a burn's `ticks` across `startAt` to `endsAt`). */
  chip?(status: { startAt?: number; endsAt?: number; ticks?: number }): string | undefined;
  /** Where it shows on its caster; absent: it shows nothing of its own (a hit). A self-cast ability with one needs a gesture. */
  shows?(effect: KitEffectOf<K>): EffectShows;
  /** A resource it grants (a channel restores it, a hit gains it): the resource bar shows it. */
  grants?(effect: KitEffectOf<K>): Resource;
  /** It deals the ability's own damage, which the other striking effects ride. */
  deals?: true;
  /** It moves its caster along the way they head: the press carries that direction. */
  moves?: true;
  /** How its ability sounds. */
  heard?: EffectHeard;
  /** A channel the caster holds: how long (milliseconds), and what share of a resource's most it restores over that time, if any (a beam restores nothing). */
  channel?(effect: KitEffectOf<K>): { ms: number; resource?: Resource; share?: number };
}

const target = (): EffectPhase => "TARGET";
const identity = <E extends AbilityEffect>(effect: E) => effect as unknown as KitEffectOf<E["kind"]>;

/** The order is the order a hit sentence is built in: what leads it (an interruption, a splash, a plain hit) first, then what reshapes it. */
export const EFFECTS: { readonly [K in AbilityEffectKind]: EffectEntry<K> } = {
  INTERRUPT: {
    kit: identity, strikes: true, lands: target,
    resolve(run, effect) {
      run.strike();
      run.interrupt(effect);
    },
    hit: {
      lead: (_effect, { coefficient, damage, span }) => damage?.tiers ? undefined
        : coefficient ? say(EFFECT_TIPS, "INTERRUPT_DAMAGE", span(coefficient)) : EFFECT_TIPS.INTERRUPT,
    },
  },
  SPLASH: {
    kit: identity, strikes: false, lands: target,
    resolve: (run, effect) => run.splash(effect),
    hit: {
      lead: (effect, { coefficient, damage, span }) => damage?.tiers ? undefined
        : say(EFFECT_TIPS, "SPLASH", span(coefficient), effect.share === 1 ? "every other enemy" : say(EFFECT_TIPS, "SPLASH_SHARE", percent(effect.share, "tenths")), distanceText(effect.radius)),
    },
  },
  DAMAGE: {
    kit: identity, strikes: true, lands: target, heard: "BLOW", deals: true,
    resolve: run => run.strike(),
    hit: {
      lead: (_effect, { ability, coefficient, damage, span }) => damage?.tiers || !coefficient ? undefined
        : ability.kind === "AUTO" ? say(EFFECT_TIPS, "AUTO", span(coefficient)) : say(EFFECT_TIPS, "DEALS", span(coefficient)),
      rider: (effect, { span }, lead) => lead && effect.rear !== undefined ? say(EFFECT_TIPS, "REAR", lead, span(effect.rear)) : lead,
      tables: (effect, { span }) => effect.tiers
        ? [{ caption: EFFECT_TIPS.DAMAGE_TABLE, rows: effect.tiers.map((tier, index) => surgeRow(index, say(EFFECT_TIPS, "DAMAGE_ROW", span(tier)))) }] : [],
    },
  },
  DOT: {
    kit: ({ interval, kind, ...rest }) => ({ kind, ...rest, intervalMs: interval * 1000 }),
    strikes: true, lands: target,
    resolve(run, effect) {
      run.strike();
      run.burn(effect);
    },
    chip: ({ startAt, endsAt, ticks }) => ticks && startAt !== undefined && endsAt !== undefined ? say(EFFECT_TIPS, "BURN_CHIP", seconds((endsAt - startAt) / ticks / 1000), seconds((endsAt - startAt) / 1000)) : undefined,
    hit: {
      rider(effect, { subject, span, eroded }, lead) {
        if (effect.tiers) return lead;
        const burn = span(effect.coefficient * eroded, effect.ticks), over = seconds(effect.ticks * effect.intervalMs / 1000);
        return lead ? say(EFFECT_TIPS, "BURN_THEN", lead, burn, over) : say(EFFECT_TIPS, "BURNS", subject, burn, over);
      },
      tables: (effect, { span, eroded, burnAt }) => effect.tiers
        ? [{ caption: EFFECT_TIPS.BURN_TABLE, rows: effect.tiers.totals.map((total, index) => {
          const dot = burnAt(effect, index + 1);
          return surgeRow(index, say(EFFECT_TIPS, "BURN_ROW", span(total * eroded), seconds(dot.ticks * dot.intervalMs / 1000)));
        }) }] : [],
    },
  },
  STATUS: {
    kit: effect => ({ kind: "STATUS", status: STATUSES[effect.status.id].kit(effect.status as never), ...(effect.radius !== undefined ? { radius: effect.radius } : {}) }),
    strikes: false, heard: "STATUS",
    shows: ({ radius }) => radius !== undefined ? "CAST" : "STATUS",
    lands: ({ status, radius }) => radius !== undefined || STATUSES[status.id].rule.side === "SELF" ? "CASTER" : "TARGET",
    resolve: (run, effect) => run.status(effect),
    sentence: (effect, ctx) => STATUSES[effect.status.id].text.cast(effect.status as never, effect, ctx),
  },
  TELEPORT: {
    kit: identity, strikes: false, lands: () => "CASTER", shows: () => "CAST", moves: true,
    resolve: (run, effect) => run.teleport(effect),
    sentence: effect => say(EFFECT_TIPS, "TELEPORT", distanceText(effect.distance)),
  },
  RESTORE: {
    kit: effect => ({ kind: "RESTORE", resource: effect.resource, share: effect.share, durationMs: effect.seconds * 1000 }),
    strikes: false, lands: () => "CASTER", shows: () => "CHANNEL",
    grants: ({ resource }) => resource,
    channel: ({ resource, share, durationMs }) => ({ resource, share, ms: durationMs }),
    // The channel is the cast's own (abilityStart): nothing more to resolve.
    resolve: () => {},
    sentence: (effect, { resourceName }) => say(EFFECT_TIPS, "RESTORE", percent(effect.share), resourceName(effect.resource)),
  },
  GAIN: {
    kit: identity, strikes: false, lands: () => "CASTER", grants: ({ resource }) => resource,
    resolve: (run, effect) => run.gain(effect),
    sentence: (effect, { kit, resourceName }) => kit.uses.includes(effect.resource) ? say(EFFECT_TIPS, "GAIN", effect.amount, resourceName(effect.resource)) : undefined,
  },
  HEAL_OTHER: {
    kit: identity, strikes: false, lands: ({ radius }) => radius !== undefined ? "CASTER" : "TARGET", shows: () => "CAST", heard: "STATUS",
    resolve: (run, effect) => run.heal(effect),
    hit: { after: (effect, { ability, heal }) => [say(EFFECT_TIPS, "HEAL", heal(effect.coefficient),
      effect.radius !== undefined ? say(EFFECT_TIPS, "PARTY_WITHIN", distanceText(effect.radius)) : ability.target === "FRIENDLY" ? EFFECT_TIPS.FRIEND : "you")] },
  },
  CHAIN: {
    kit: identity, strikes: false, lands: target,
    resolve: (run, effect) => run.chain(effect),
    hit: {
      after: ({ jumps, range, share }, { ability }) => [ability.friendly ? say(EFFECT_TIPS, "CHAIN_HEAL", jumps, distanceText(range), percent(share, "tenths"))
        : jumps === 1 ? say(EFFECT_TIPS, "CHAIN_ONE", distanceText(range), percent(share, "tenths"))
          : say(EFFECT_TIPS, "CHAIN_MANY", jumps, distanceText(range), percent(share, "tenths"))],
    },
  },
  ABSORB: {
    kit: effect => ({ kind: "ABSORB", coefficient: effect.coefficient, durationMs: effect.seconds * 1000, ...(effect.lockoutSeconds !== undefined ? { lockoutMs: effect.lockoutSeconds * 1000 } : {}) }),
    strikes: false, lands: target, shows: () => "STATUS", heard: "STATUS",
    resolve: (run, effect) => run.absorb(effect),
    hit: { after: (effect, { ability, heal }) => [say(EFFECT_TIPS, "ABSORB", ability.target === "FRIENDLY" ? EFFECT_TIPS.FRIEND : "you", heal(effect.coefficient), seconds(effect.durationMs / 1000)),
      ...(effect.lockoutMs !== undefined ? [say(EFFECT_TIPS, "ABSORB_LOCKOUT", seconds(effect.lockoutMs / 1000))] : [])] },
  },
  HOT: {
    kit: ({ interval, kind, ...rest }) => ({ kind, ...rest, intervalMs: interval * 1000 }),
    strikes: false, lands: target, shows: () => "CAST", heard: "STATUS",
    resolve: (run, effect) => run.hot(effect),
    chip: ({ startAt, endsAt, ticks }) => ticks && startAt !== undefined && endsAt !== undefined ? say(EFFECT_TIPS, "HEAL_CHIP", seconds((endsAt - startAt) / ticks / 1000), seconds((endsAt - startAt) / 1000)) : undefined,
    hit: { after: (effect, { ability, heal }) => [say(EFFECT_TIPS, "HEAL_OVER", heal(effect.coefficient * effect.ticks),
      ability.target === "FRIENDLY" ? EFFECT_TIPS.FRIEND : "you", seconds(effect.ticks * effect.intervalMs / 1000))] },
  },
  BEAM: {
    kit: effect => ({ kind: "BEAM", coefficient: effect.coefficient, durationMs: effect.seconds * 1000 }),
    strikes: false, lands: target, shows: () => "CHANNEL", heard: "BLOW",
    channel: ({ durationMs }) => ({ ms: durationMs }),
    // The channel is the cast's own: its ticks land while it is held (Combat.tick).
    resolve: () => {},
    hit: { lead: (effect, { span }) => say(EFFECT_TIPS, "BEAM", span(effect.coefficient, effect.durationMs / 1000), seconds(effect.durationMs / 1000)) },
  },
  REFILL: {
    kit: identity, strikes: false, lands: target, shows: () => "CAST", heard: "STATUS",
    resolve: (run, effect) => run.refill(effect),
    sentence: () => say(EFFECT_TIPS, "REFILL", EFFECT_TIPS.FRIEND),
  },
  RAISE: {
    kit: identity, strikes: false, lands: target, shows: () => "CAST", heard: "STATUS",
    resolve: (run, effect) => run.raise(effect),
    sentence: effect => say(EFFECT_TIPS, "RAISE", percent(effect.share, "tenths")),
  },
  CLEANSE: {
    kit: identity, strikes: false, lands: target, shows: () => "CAST", heard: "STATUS",
    resolve: (run, effect) => run.cleanse(effect),
    sentence: () => EFFECT_TIPS.CLEANSE,
  },
  BOON: {
    kit: effect => ({ kind: "BOON", shields: effect.shields, durationMs: effect.minutes * 60_000 }),
    strikes: false, lands: target, shows: () => "CAST", heard: "STATUS",
    resolve: (run, effect) => run.boon(effect),
    sentence: effect => say(EFFECT_TIPS, "BOON", EFFECT_TIPS.FRIEND, percent(effect.shields, "tenths"), countdown(effect.durationMs, "tip")),
  },
};

type Carrying = { effects: readonly { kind: AbilityEffectKind }[] };
const entryOf = (effect: { kind: AbilityEffectKind }) => EFFECTS[effect.kind] as unknown as EffectEntry<AbilityEffectKind>;
/** The channel an ability holds its caster in, if it has one: how long, and what share of a resource it restores (a beam restores nothing). */
export function channelOf(ability: Carrying): { ms: number; resource?: Resource; share?: number } | undefined {
  for (const effect of ability.effects) {
    const channel = entryOf(effect).channel?.(effect as never);
    if (channel) return channel;
  }
  return undefined;
}
/** Where an ability's effects show on its caster (each effect that shows at all). */
export function showsOf(ability: Carrying): EffectShows[] {
  return ability.effects.flatMap(effect => entryOf(effect).shows?.(effect as never) ?? []);
}
/** How an ability sounds: whether it carries a blow, and whether it leaves a status. */
export function heardAs(ability: Carrying): { blow: boolean; status: boolean } {
  const heard = ability.effects.map(effect => entryOf(effect).heard);
  return { blow: heard.includes("BLOW"), status: heard.includes("STATUS") };
}
/** Whether an ability moves its caster the way they head. */
export function movesCaster(ability: Carrying): boolean {
  return ability.effects.some(effect => entryOf(effect).moves);
}
/** Whether an ability grants `resource` (a channel restores it, a hit gains it). */
export function grantsResource(ability: Carrying & { effects: readonly object[] }, resource: Resource): boolean {
  return ability.effects.some(effect => entryOf(effect as { kind: AbilityEffectKind }).grants?.(effect as never) === resource);
}
