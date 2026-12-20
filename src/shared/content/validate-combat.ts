// The combat registries' authoring rules, which only the content gate and the tests load: each effect kind's, status's
// and shape's exact authored schema, and the rules that span the ability, enemy attack or support carrying it. The game
// reads the registries themselves (combat/effects.ts, statuses.ts, areas.ts), never this. A new effect kind, status or
// shape adds its entry here too; the compiler refuses a table without one.
import { arr, int, num, obj, oneOf, union, id as idCheck, type Check } from "./schema";
import { ABILITY_TARGETS, type Ability, type AbilityEffect, type AbilityEffectKind, type AbilityStatus, type AbilityStatusId, type Resource, type TelegraphShape } from "./types";
import { AREAS, type AreaFrom } from "../combat/areas";
import { EFFECTS } from "../combat/effects";
import { STATUSES } from "../combat/statuses";

type Need = (ok: boolean, path: string, message: string) => void;

/** What a status's cross-reference rules may ask of the ability that applies it. */
export interface StatusCheckContext {
  ability: Ability;
  at: string;
  /** Aimed at an enemy. */
  hostile: boolean;
  /** The ability spends a resource whole. */
  spender: boolean;
  known(resource: Resource): boolean;
  need: Need;
}
/** What an effect's cross-reference rules may ask of its ability. */
export interface EffectCheckContext extends StatusCheckContext {
  /** Reaches enemies: aimed at one (a DIRECTED ability), or over an area. */
  hostile: boolean;
  /** Has an area: it reaches every enemy inside, so what rides one target does not belong. */
  area: boolean;
  /** The ability's target is a captain (a FRIENDLY or SELF ability with no area): what heals, absorbs and friendly statuses need. */
  friendly: boolean;
  /** An effect that deals damage came earlier in the list. */
  damaged: boolean;
}
/** What the rules for an effect on an enemy's attack or support may ask of it. */
export interface EnemyEffectCheckContext {
  /** `<enemy id>.attacks[<index>].effects[<index>]`, or the support entry's. */
  at: string;
  need: Need;
}

type AuthoredStatus<Id extends AbilityStatusId> = Extract<AbilityStatus, { id: Id }>;
interface StatusRules<Id extends AbilityStatusId> {
  /** The exact authored shape. */
  schema: Check;
  /** Rules that span the ability applying it. */
  check?(status: AuthoredStatus<Id>, effect: Extract<AbilityEffect, { kind: "STATUS" }>, ctx: StatusCheckContext): void;
}
const duration = (min: number, max: number) => ({ seconds: num(min, max) });

export const STATUS_RULES: { readonly [Id in AbilityStatusId]: StatusRules<Id> } = {
  OVERCLOCK: {
    schema: obj({ id: oneOf("OVERCLOCK"), autoHaste: num(0, 2), surgeSeconds: arr(num(1, 120), 5, 5) }),
    check: (_status, _effect, { spender, at, need }) => need(spender, at, "Overclock's durations are by units spent"),
  },
  REDLINE: { schema: obj({ id: oneOf("REDLINE"), speedBonus: num(0, 2), ...duration(1, 120) }) },
  DISORIENTED: { schema: obj({ id: oneOf("DISORIENTED"), ...duration(0.5, 30) }) },
  SLOWED: { schema: obj({ id: oneOf("SLOWED"), ...duration(0.5, 120), speedReduction: num(0, 1) }) },
  ROOTED: { schema: obj({ id: oneOf("ROOTED"), ...duration(0.5, 30) }) },
  STASIS: { schema: obj({ id: oneOf("STASIS"), ...duration(0.5, 30), restoreFraction: num(0, 1) }) },
  ISOLATION_FIELD: { schema: obj({ id: oneOf("ISOLATION_FIELD"), ...duration(0.5, 30) }) },
  STUNNED: { schema: obj({ id: oneOf("STUNNED"), ...duration(0.5, 30) }) },
  SILENCED: { schema: obj({ id: oneOf("SILENCED"), ...duration(0.5, 30) }) },
  KNOCKED_BACK: { schema: obj({ id: oneOf("KNOCKED_BACK"), ...duration(0.2, 3), distance: num(0.5, 30) }) },
  PULLED: { schema: obj({ id: oneOf("PULLED"), ...duration(0.2, 3), distance: num(0.5, 30) }) },
  HOT_LAUNCH: { schema: obj({ id: oneOf("HOT_LAUNCH"), ...duration(0.5, 120), affects: idCheck }) },
  OVERDRIVE: {
    schema: obj({ id: oneOf("OVERDRIVE"), ...duration(0.5, 120), damageBonus: num(0, 2), costBonus: num(0, 2), costResource: idCheck, affects: idCheck }),
    check: ({ costResource }, _effect, { known, at, need }) => need(known(costResource), at, `unknown resource ${costResource}`),
  },
  // Not Haste: a captain's Haste has a cap but no floor, and a debuff taking it to zero or below would stop their cycle and charges.
  WEAKENED: { schema: obj({ id: oneOf("WEAKENED"), ...duration(0.5, 120), stat: oneOf("power", "armor", "crit", "impact"), amount: num(0.01, 1) }) },
  BOLSTERED: { schema: obj({ id: oneOf("BOLSTERED"), ...duration(0.5, 300), stat: oneOf("power", "armor", "haste", "crit", "impact"), amount: num(0.01, 1) }) },
  BARRIER: {
    schema: obj({ id: oneOf("BARRIER"), ...duration(0.5, 60) }),
    check: (_status, _effect, { at, need }) => need(false, at, "a Barrier is laid by an ABSORB effect, not authored as a status"),
  },
  RADIANCE: { schema: obj({ id: oneOf("RADIANCE"), ...duration(1, 600), radius: num(1, 40), stat: oneOf("power", "armor", "haste", "crit", "impact"), amount: num(0.01, 1) }) },
  TAUNTED: { schema: obj({ id: oneOf("TAUNTED"), ...duration(0.5, 30) }) },
  CONDUCTIVE: { schema: obj({ id: oneOf("CONDUCTIVE"), ...duration(1, 60), share: num(0.01, 1), radius: num(1, 60) }) },
  SPENT: {
    schema: obj({ id: oneOf("SPENT"), ...duration(0.5, 120) }),
    check: (_status, _effect, { at, need }) => need(false, at, "a Spent is laid by an ABSORB's lockout, not authored as a status"),
  },
};

type AuthoredEffect<K extends AbilityEffectKind> = Extract<AbilityEffect, { kind: K }>;
interface EffectRules<K extends AbilityEffectKind> {
  /** The exact authored shape. */
  schema: Check;
  /** The rules that span the ability. */
  check?(effect: AuthoredEffect<K>, ctx: EffectCheckContext): void;
  /** Present: an enemy's attack may carry this effect, on the captains its ground catches; the rules that span the attack. */
  enemy?(effect: AuthoredEffect<K>, ctx: EnemyEffectCheckContext): void;
  /** Present: an enemy's support may carry this effect, on its ally enemies; the rules that span the support entry. */
  support?(effect: AuthoredEffect<K>, ctx: EnemyEffectCheckContext): void;
}
/** The status union's schema: each status's own, picked by its id. */
const statusSchema: Check = union("id", Object.fromEntries(Object.entries(STATUS_RULES).map(([statusId, rules]) => [statusId, rules.schema])));
const ridesDamage = (effect: { kind: AbilityEffectKind }, { at, damaged, need }: EffectCheckContext) =>
  need(damaged, at, `a ${effect.kind.toLowerCase()} rides a DAMAGE effect before it`);
const healsCaptain = (effect: { kind: AbilityEffectKind }, { at, friendly, need }: EffectCheckContext) =>
  need(friendly, at, `a ${effect.kind.toLowerCase()} needs a captain to reach: a FRIENDLY or SELF ability`);

export const EFFECT_RULES: { readonly [K in AbilityEffectKind]: EffectRules<K> } = {
  INTERRUPT: {
    schema: obj({ kind: oneOf("INTERRUPT"), "lockoutSeconds?": num(0.5, 30) }),
    check(effect, { at, hostile, need }) {
      need(hostile, at, "an interruption needs a target: a DIRECTED ability");
      need(effect.lockoutSeconds === undefined, at, "a lockout is an enemy's: a captain's interrupt locks by COMBAT.interruptLockoutMs");
    },
    enemy: () => {},
  },
  SPLASH: {
    schema: obj({ kind: oneOf("SPLASH"), radius: num(0.5, 10), share: num(0, 1) }),
    check: ridesDamage,
  },
  DAMAGE: {
    schema: obj({ kind: oneOf("DAMAGE"), "coefficient?": num(0, 20), "rear?": num(0, 20), "tiers?": arr(num(0, 20), 1, 5), "if?": oneOf("INTERRUPTED") }),
    check(effect, { ability, at, hostile, spender, damaged, need }) {
      need(!damaged, at, "an ability's hit deals one DAMAGE; rear and tiers cover its variants");
      need(hostile, at, "damage needs a target: a DIRECTED ability or an area");
      need(effect.coefficient !== undefined || effect.rear !== undefined || effect.tiers !== undefined, at, "damage has a coefficient, a rear coefficient or tiers");
      need(effect.tiers === undefined || spender, at, "damage tiers belong to an ability that spends a resource whole");
      need(effect.if === undefined || ability.effects.some(other => other.kind === "INTERRUPT"), at, "damage that needs an interruption needs an INTERRUPT effect");
    },
  },
  DOT: {
    schema: obj({
      kind: oneOf("DOT"), ticks: int(1, 30), interval: num(3, 3), coefficient: num(0, 10),
      "tiers?": obj({ totals: arr(num(0, 300), 1, 5), ticks: arr(int(1, 30), 1, 5) }),
    }),
    check(effect, { at, hostile, spender, need }) {
      need(hostile, at, "a burn needs a target: a DIRECTED ability or an area");
      need((effect.tiers === undefined) || (effect.tiers.totals.length === effect.tiers.ticks.length && spender), at,
        "a burn's tier totals and ticks are paired, and belong to an ability that spends a resource whole");
    },
    enemy: (effect, { at, need }) => need(effect.tiers === undefined, at, "a burn on a captain has no tiers: they belong to a resource a captain spends"),
  },
  CHAIN: {
    schema: obj({ kind: oneOf("CHAIN"), jumps: int(1, 8), range: num(1, 20), share: num(0.05, 1) }),
    // A chain rides the hit before it, or (on a friendly ability) its heal from captain to captain.
    check: (effect, ctx) => ctx.need(ctx.damaged || (ctx.friendly && ctx.ability.effects.some(other => other.kind === "HEAL_OTHER" && other.radius === undefined)), ctx.at,
      `a ${effect.kind.toLowerCase()} rides a DAMAGE effect before it, or a friendly ability's heal`),
  },
  STATUS: {
    schema: obj({ kind: oneOf("STATUS"), status: statusSchema, "radius?": num(0.5, 30) }),
    check(effect, ctx) {
      const { at, hostile, need } = ctx, side = STATUSES[effect.status.id].rule.side;
      need(effect.radius === undefined || side === "HOSTILE", at, "a radius belongs to a hostile status");
      need(effect.radius === undefined || !ctx.area, at, "an area ability's status reaches its area: no radius");
      need(side !== "HOSTILE" || hostile || effect.radius !== undefined, at, "a hostile status needs a target (a DIRECTED ability, or an area) or a radius");
      need(side !== "FRIENDLY" || ctx.friendly, at, "a friendly status needs a captain to lay it on: a FRIENDLY or SELF ability");
      STATUS_RULES[effect.status.id].check?.(effect.status as never, effect, ctx);
    },
    support(effect, { at, need }) {
      const rule = STATUSES[effect.status.id].rule;
      need(rule.side === "FRIENDLY" || !!rule.aura, at, "an enemy's support lays a friendly status or an aura");
      need(effect.radius === undefined, at, "a support's range is its own: no radius");
    },
    enemy(effect, { at, need }) {
      need(STATUSES[effect.status.id].rule.side === "HOSTILE", at, "an enemy's status lands on captains: a hostile one");
      need(effect.radius === undefined, at, "an enemy's status has no radius: its ground decides who it catches");
    },
  },
  TELEPORT: { schema: obj({ kind: oneOf("TELEPORT"), distance: num(1, 30) }) },
  RESTORE: {
    schema: obj({ kind: oneOf("RESTORE"), resource: idCheck, share: num(0.01, 1), seconds: num(0.5, 30) }),
    check(effect, { ability, at, known, need }) {
      need(known(effect.resource), at, `unknown resource ${effect.resource}`);
      need(ability.kind === "INSTANT", at, "a restoring channel is cast by an INSTANT ability");
    },
  },
  GAIN: {
    schema: obj({ kind: oneOf("GAIN"), resource: idCheck, amount: int(1, 5) }),
    check(effect, { ability, at, known, need }) {
      need(known(effect.resource), at, `unknown resource ${effect.resource}`);
      need(ability.effects.some(other => EFFECTS[other.kind].strikes), at, "a gain rides an attack");
    },
  },
  HEAL_OTHER: {
    schema: obj({ kind: oneOf("HEAL_OTHER"), coefficient: num(0.1, 100), "radius?": num(1, 40) }),
    check: (effect, ctx) => effect.radius === undefined ? healsCaptain(effect, ctx)
      : ctx.need(ctx.ability.target === "SELF", ctx.at, "a heal with a radius reaches the party round its caster: a SELF ability"),
    support: () => {},
  },
  ABSORB: {
    schema: obj({ kind: oneOf("ABSORB"), coefficient: num(0.1, 100), seconds: num(0.5, 60), "lockoutSeconds?": num(1, 120) }),
    check: (_effect, { at, friendly, need }) => need(friendly, at, "an absorb needs a captain to shield: a FRIENDLY or SELF ability"),
    support: () => {},
  },
  HOT: {
    schema: obj({ kind: oneOf("HOT"), ticks: int(1, 30), interval: num(3, 3), coefficient: num(0.1, 20) }),
    check: healsCaptain,
  },
  BEAM: {
    schema: obj({ kind: oneOf("BEAM"), coefficient: num(0.05, 20), seconds: num(1, 10) }),
    check(_effect, { ability, at, need }) {
      need(ability.target === "DIRECTED", at, "a beam is held on one enemy: a DIRECTED ability");
      need(ability.kind === "INSTANT", at, "a beam is a channel, cast by an INSTANT ability");
      need(!ability.effects.some(other => other.kind === "DAMAGE" || other.kind === "DOT" || other.kind === "INTERRUPT"), at, "a beam is the ability's damage: no other strike");
    },
  },
  REFILL: { schema: obj({ kind: oneOf("REFILL") }), check: healsCaptain },
  RAISE: {
    schema: obj({ kind: oneOf("RAISE"), share: num(0.05, 1) }),
    check(_effect, { ability, at, need }) {
      need(ability.target === "FRIENDLY", at, "a raise reaches a fallen captain: a FRIENDLY ability");
      need(ability.effects.length === 1, at, "a raise is its ability's one effect");
    },
  },
  CLEANSE: {
    schema: obj({ kind: oneOf("CLEANSE") }),
    check: (_effect, { ability, at, need }) => need(ability.target === "EITHER" || ability.target === "FRIENDLY", at, "a cleanse reaches a captain or an enemy: an EITHER or FRIENDLY ability"),
  },
  BOON: {
    schema: obj({ kind: oneOf("BOON"), shields: num(0.01, 0.5), minutes: num(1, 120) }),
    check: healsCaptain,
  },
};

/** Each shape's exact authored schema: an ability's area and an enemy attack's ground are alike. */
export const AREA_SCHEMAS: { readonly [K in TelegraphShape["kind"]]: Check } = {
  LINE: obj({ kind: oneOf("LINE"), length: num(0.5, 40), width: num(0.2, 20) }),
  CONE: obj({ kind: oneOf("CONE"), radius: num(0.5, 40), arcDegrees: num(10, 360) }),
  CIRCLE: obj({ kind: oneOf("CIRCLE"), radius: num(0.5, 40) }),
};

/**
 * The rules an ability's area must keep: a ground-targeted one has an area, a directed one has none, the shape may be
 * carried that way, and nothing that rides one target (a splash, a chain, an interruption) or flies as a shot is there.
 */
export function checkArea(ability: Pick<Ability, "id" | "target" | "area" | "effects" | "shotSpeed">, need: Need) {
  const { id, target, area } = ability, placed = ABILITY_TARGETS[target].placed;
  if (area === undefined) {
    need(!placed, `${id}.area`, "a ground-targeted ability has an area");
    return;
  }
  need(target !== "DIRECTED", `${id}.area`, "a directed ability reaches its one target: no area");
  if (target !== "DIRECTED") need(AREAS[area.kind].from.includes(target as AreaFrom), `${id}.area`,
    `a ${area.kind.toLowerCase()} cannot be ${placed ? "placed on the ground" : "cast from the caster"}`);
  need(ability.shotSpeed === undefined, `${id}.shotSpeed`, "an area lands as it is cast: it fires no shot");
  ability.effects.forEach((effect, index) => need(effect.kind !== "SPLASH" && effect.kind !== "CHAIN" && effect.kind !== "INTERRUPT", `${id}.effects[${index}]`,
    `a ${effect.kind.toLowerCase()} rides one target: an area reaches every enemy inside it`));
}
