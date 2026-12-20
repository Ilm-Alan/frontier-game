// The ability library at runtime: a weapon item's kit in milliseconds, the character's resources, and the pure clocks
// client and server share. Content validation enforces weapon compatibility and baseline attacks.
import { abilityCarrier, ABILITY_TARGETS, CONTENT, type ResourceDef, type StatusRule, UNARMED_WEAPON, type Ability, type AbilityCost, type AbilityDotTiers, type AbilityEffect, type AbilityKind,
  type AbilityStatus, type AbilityStatusId, type AbilityTarget, type ModStat, type Rating, type Resource, type TelegraphShape, type WeaponItem, type WeaponType } from "./content";
import { channelOf, EFFECTS, grantsResource } from "./combat/effects";
import { statusEntry, STATUSES, type StatusEntry } from "./combat/statuses";
import { ttkTargetSeconds } from "./power";
import { RUN_SPEED } from "./ground";

/** A regenerating resource as synced: its value at `asOf`, regenerating to `max` (decaying to zero when `regenPerSecond` is negative). */
export interface Meter { value: number; max: number; regenPerSecond: number; asOf: number }
/** The definition of a resource, from the content registry. */
export function resourceDef(id: Resource): ResourceDef {
  const def = CONTENT.resources[id];
  if (!def) throw new RangeError(`unknown resource ${id}`);
  return def;
}
/** Every resource, in registry order (the HUD's). */
export function resourceDefs(): ResourceDef[] {
  return Object.values(CONTENT.resources);
}
/**
 * Units a second a resource regenerates (negative: it decays) in or out of combat at `level`, following its `resourcePace`;
 * none while its holder is defeated.
 */
export function regenRate(def: ResourceDef, inCombat: boolean, defeated: boolean, level: number): number {
  return defeated ? 0 : (inCombat ? def.regen.inCombat : def.regen.outOfCombat) * resourcePace(def, level);
}
/** The most a resource holds at `level`, before Composure and Capacity: its level-1 most plus its growth each level since. */
export function resourceMax(def: ResourceDef, level: number): number {
  return def.max + (def.perLevel ?? 0) * (level - 1);
}

export function resourcePace(def: ResourceDef, level: number): number {
  if (!def.perLevel || level <= 1) return 1;
  return resourceMax(def, level) / ttkTargetSeconds(level) / (def.max / ttkTargetSeconds(1));
}
/** Composure, Clarity, Capacity and Current: the factors on Focus's and Energy's maximum and regeneration. */
export function resourceScale(id: Resource, mod: Readonly<Partial<Record<ModStat, number>>>): { max: number; regen: number } {
  if (id === "FOCUS") return { max: 1 + (mod.maxFocus ?? 0), regen: 1 + (mod.focusRegen ?? 0) };
  if (id === "ENERGY") return { max: 1 + (mod.maxEnergy ?? 0), regen: 1 + (mod.energyRegen ?? 0) };
  return { max: 1, regen: 1 };
}
/** The value a resource begins at, and returns to on a refill: full at `max` (Composure and Capacity included), or empty. */
export function startValue(def: ResourceDef, max = def.max): number {
  return def.start === "FULL" ? max : 0;
}
/** The least a whole-spend ability needs of `resource`. */
export function minimumSpend(resource: Resource): number {
  return resourceDef(resource).minimumSpend ?? 1;
}

/** The rule of a status id; undefined for the others (a burn, a Tonic, a Food). */
export function statusRule(id: string): StatusRule | undefined {
  return statusEntry(id)?.rule;
}
/** The id of the status whose rule has `flag` (the one a rule's effect lays: an Absorb's Barrier, the buff an aura lends its allies, an Absorb's lockout). */
export function statusIdWith(flag: "absorbs" | "lends" | "spent"): AbilityStatusId {
  return Object.entries(STATUSES).find(([, { rule }]) => rule[flag])![0] as AbilityStatusId;
}
/** The live status whose rule has `flag` on a combatant at `now`, if any. */
export function statusWith(state: { statuses?: readonly { id: string; endsAt: number }[] } | undefined,
  flag: "immobilizes" | "incapacitates" | "silences" | "breaksOnDamage" | "immunity" | "harmful" | "toggle" | "conducts", now: number) {
  return state?.statuses?.find(({ id, endsAt }) => endsAt > now && statusRule(id)?.[flag]);
}

/** A status an ability leaves, in milliseconds. */
export type KitStatus =
  | { id: "OVERCLOCK"; autoHaste: number; durations: readonly number[] }
  | { id: "REDLINE"; speedBonus: number; duration: number }
  | { id: "DISORIENTED"; duration: number }
  | { id: "SLOWED"; duration: number; speedReduction: number }
  | { id: "ROOTED"; duration: number }
  | { id: "STASIS"; duration: number; restoreFraction: number }
  | { id: "ISOLATION_FIELD"; duration: number }
  | { id: "STUNNED"; duration: number }
  | { id: "SILENCED"; duration: number }
  | { id: "KNOCKED_BACK"; duration: number; distance: number }
  | { id: "PULLED"; duration: number; distance: number }
  | { id: "HOT_LAUNCH"; duration: number; affects: string }
  | { id: "OVERDRIVE"; duration: number; damageBonus: number; costBonus: number; costResource: Resource; affects: string }
  | { id: "WEAKENED"; duration: number; stat: Rating; amount: number }
  | { id: "BOLSTERED"; duration: number; stat: Rating; amount: number }
  | { id: "BARRIER"; duration: number }
  | { id: "RADIANCE"; duration: number; radius: number; stat: Rating; amount: number }
  | { id: "TAUNTED"; duration: number }
  | { id: "CONDUCTIVE"; duration: number; share: number; radius: number }
  | { id: "SPENT"; duration: number };
export interface KitDot { ticks: number; intervalMs: number; coefficient: number; tiers?: AbilityDotTiers }
/** An effect as a kit carries it: times in milliseconds. */
export type KitEffect =
  | Exclude<AbilityEffect, { kind: "DOT" | "HOT" | "STATUS" | "RESTORE" | "ABSORB" | "BEAM" | "BOON" }>
  | { kind: "ABSORB"; coefficient: number; durationMs: number; lockoutMs?: number }
  | ({ kind: "DOT" } & KitDot)
  | { kind: "HOT"; ticks: number; intervalMs: number; coefficient: number }
  | { kind: "STATUS"; status: KitStatus; radius?: number }
  | { kind: "RESTORE"; resource: Resource; share: number; durationMs: number }
  | { kind: "BEAM"; coefficient: number; durationMs: number }
  | { kind: "BOON"; shields: number; durationMs: number };
export type KitEffectOf<K extends KitEffect["kind"]> = Extract<KitEffect, { kind: K }>;
/** One library ability as a kit carries it, times in milliseconds. */
export interface KitAbility {
  id: string;
  name: string;
  icon: string;
  kind: AbilityKind;
  target: AbilityTarget;
  /** Aimed at an enemy: the target kind says so (ABILITY_TARGETS). */
  hostile: boolean;
  /** The press names a point on the ground (the target kind says so). */
  placed: boolean;
  /** The press names a captain (the target kind says so): the one targeted, or the caster when none is. */
  friendly: boolean;
  /** The press names a captain or an enemy (the target kind says so): a friend is reached as a friendly ability does, an enemy as a directed one. */
  either: boolean;
  /** The shape its effects reach, every enemy inside (combat/areas.ts); omitted: its one target. */
  area?: TelegraphShape;
  onCycle: boolean;
  chargeMs: number;
  cooldownMs: number;
  intervalMs?: number;
  costs: readonly AbilityCost[];
  tags: readonly string[];
  effects: readonly KitEffect[];
  /** A multiple of the kit's range (omitted: the kit's own). */
  range?: number;
  /** Metres a second its shot flies as this kit carries it (shared/shots.ts); 0 lands as it is fired. */
  shotSpeed: number;
  /** The share of threat its hits, burns and controls add (1 unless the ability says otherwise). */
  threat: number;
}
/** Every library member carried by a weapon. */
export interface Kit {
  item: WeaponItem | null;
  type: WeaponType | null;
  cycleMs: number;
  range: number;
  /** In authored bar order. */
  abilities: readonly KitAbility[];
  /** Its auto ability, if it has one. */
  auto: KitAbility | null;
  /** The resources its abilities spend, restore or grant, as each resource's `shownBy` counts them: the HUD shows these meters, and a gain lands only in these. */
  uses: readonly Resource[];
}
/** Whether the kit uses `resource`. */
export function kitUses(kit: Pick<Kit, "uses">, resource: Resource): boolean {
  return kit.uses.includes(resource);
}

/** An ability's effects of one kind, in order (as authored or as a kit carries them). */
export function effectsOf<E extends { kind: string }, K extends E["kind"]>(ability: { effects: readonly E[] }, kind: K): Extract<E, { kind: K }>[] {
  return ability.effects.filter((effect): effect is Extract<E, { kind: K }> => effect.kind === kind);
}
/** An ability's first effect of one kind. */
export function effectOf<E extends { kind: string }, K extends E["kind"]>(ability: { effects: readonly E[] }, kind: K): Extract<E, { kind: K }> | undefined {
  return ability.effects.find((effect): effect is Extract<E, { kind: K }> => effect.kind === kind);
}
/** Whether an ability, as authored or as a kit carries it, has an effect of this kind. */
export function hasEffect(ability: { effects: readonly { kind: string }[] }, kind: AbilityEffect["kind"]): boolean {
  return ability.effects.some((effect) => effect.kind === kind);
}
/** Whether an ability raises a fallen captain (Jump-Start): it reaches only the fallen, and only out of combat. */
export function raises(ability: { effects: readonly { kind: string }[] }): boolean {
  return hasEffect(ability, "RAISE" as AbilityEffect["kind"]);
}
/** Whether `ability`'s Barrier is refused on a captain carrying these statuses at `now`: it has a lockout, and its Spent is on them. */
export function spentFor(ability: Pick<KitAbility, "id" | "effects">, statuses: readonly { id: string; abilityId?: string; endsAt: number }[] | undefined, now: number): boolean {
  return effectOf(ability, "ABSORB")?.lockoutMs !== undefined &&
    !!statuses?.some(({ id, abilityId, endsAt }) => endsAt > now && abilityId === ability.id && statusRule(id)?.spent);
}
/** The status an ability applies, if it applies one. */
export function statusOf(ability: Pick<KitAbility, "effects">): KitStatus | undefined {
  return effectOf(ability, "STATUS")?.status;
}
/** What `ability` spends of `resource`: its amount, 0 when it spends none, and the full hold (omitted amount) as Infinity. */
export function costOf(ability: Pick<KitAbility, "costs">, resource: Resource): number {
  const cost = ability.costs.find((entry) => entry.resource === resource);
  return cost ? cost.amount ?? Infinity : 0;
}
/** Whether the ability spends all it holds of a resource (a finisher). */
export function spendsAll(ability: Pick<KitAbility, "costs">, resource: Resource): boolean {
  return ability.costs.some((cost) => cost.resource === resource && cost.amount === undefined);
}
/** Whether the ability strikes its target: it deals damage, burns or interrupts. */
export function strikes(ability: { effects: readonly { kind: AbilityEffect["kind"] }[] }): boolean {
  return ability.effects.some((effect) => EFFECTS[effect.kind].strikes);
}
/** The base coefficient a hit of this ability deals at `spent` units of its spent resource (tiers), front-on. */
export function damageCoefficient(effect: KitEffectOf<"DAMAGE">, spent: number): number {
  return effect.tiers ? effect.tiers[Math.min(spent, effect.tiers.length) - 1]! : effect.coefficient ?? 0;
}

/** Metres an ability reaches when `kit` carries it: the kit's range times the ability's own multiple. */
export function abilityRange(kit: Pick<Kit, "range">, ability: Pick<KitAbility, "range">): number {
  return kit.range * (ability.range ?? 1);
}
/** The weapon type an ability's inherited presentation comes from: the one whose pool lists it (the dev pools too). */
export function presentationType(abilityId: string): string {
  return abilityCarrier([...Object.values(CONTENT.abilityPools), ...CONTENT.dev.abilityPools], abilityId) ?? "";
}
/** The sound cue an ability resolves with: its own, else the fire cue of the weapon type carrying it. */
export function abilitySound(abilityId: string): string | undefined {
  const own = CONTENT.abilities[abilityId]?.sound;
  if (own !== undefined) return own;
  const type = presentationType(abilityId);
  return type === UNARMED_WEAPON.id ? UNARMED_WEAPON.fire : CONTENT.weaponTypes[type]?.sounds.fire;
}

/** A library ability carried by this item, in authored seconds; a RangeError when it is not carried. */
export function abilityFor(weaponItemId: string, abilityId: string): Ability {
  const base = CONTENT.abilities[abilityId], item = weapon(weaponItemId);
  if (!base || !item.abilities.includes(abilityId)) throw new RangeError(`${weaponItemId} does not carry ${abilityId}`);
  return base;
}
function weapon(id: string): WeaponItem {
  const found = CONTENT.items[id];
  if (found?.kind !== "WEAPON") throw new RangeError(`${id} is not a weapon item`);
  return found;
}

function kitStatus(status: AbilityStatus): KitStatus {
  return STATUSES[status.id].kit(status as never);
}
function kitEffect(effect: AbilityEffect): KitEffect {
  return EFFECTS[effect.kind].kit(effect as never);
}
/** An ability as a kit of weapon type `type` (none: Fists) carries it: authored seconds in milliseconds. */
export function toKit(ability: Ability, type: WeaponType | null = null): KitAbility {
  return {
    id: ability.id, name: ability.name, icon: ability.icon,
    kind: ability.kind, target: ability.target, hostile: ABILITY_TARGETS[ability.target].hostile, placed: ABILITY_TARGETS[ability.target].placed,
    friendly: ABILITY_TARGETS[ability.target].friendly, either: ABILITY_TARGETS[ability.target].either,
    onCycle: ability.onCycle,
    chargeMs: ability.charge * 1000, cooldownMs: ability.cooldown * 1000,
    ...(ability.interval !== undefined ? { intervalMs: ability.interval * 1000 } : {}),
    ...(ability.range !== undefined ? { range: ability.range } : {}),
    ...(ability.area !== undefined ? { area: ability.area } : {}),
    costs: ability.costs, tags: ability.tags ?? [], effects: ability.effects.map(kitEffect),
    shotSpeed: ability.shotSpeed ?? type?.shotSpeed ?? 0,
    threat: ability.threat ?? 1,
  };
}

const kits = new Map<string, Kit>();
type WeaponKit = Kit & { item: WeaponItem; type: WeaponType };
let fists: Kit | undefined;
/** The resources `abilities` use: every resource some ability costs, or (for `shownBy: "ANY"`) restores or grants. */
function usedResources(abilities: readonly KitAbility[]): Resource[] {
  return resourceDefs().filter(({ id, shownBy }) => abilities.some(({ costs, effects }) =>
    costs.some((cost) => cost.resource === id && (cost.amount === undefined || cost.amount > 0)) ||
    shownBy === "ANY" && grantsResource({ effects }, id))).map(({ id }) => id);
}
function kitOf(item: WeaponItem | null, type: WeaponType | null, cycleMs: number, range: number, abilities: readonly KitAbility[]): Kit {
  return { item, type, cycleMs, range, abilities, auto: abilities.find(({ kind }) => kind === "AUTO") ?? null, uses: usedResources(abilities) };
}
/** Unarmed combat is a real kit, not a hidden weapon item: it carries no Power, so it deals the level's base damage alone. */
function fistsKit(): Kit {
  if (fists) return fists;
  return fists = kitOf(null, null, UNARMED_WEAPON.cycle * 1000, UNARMED_WEAPON.range,
    UNARMED_WEAPON.abilities.map(id => toKit(CONTENT.abilities[id]!)));
}
/** The kit a weapon item puts on the bar. Cached: content never changes at runtime. */
export function resolveKit(weaponItemId: string): WeaponKit;
export function resolveKit(weaponItemId: string | null): Kit;
export function resolveKit(weaponItemId: string | null): Kit {
  if (weaponItemId === null) return fistsKit();
  let kit = kits.get(weaponItemId);
  if (kit) return kit;
  const item = weapon(weaponItemId), type = CONTENT.weaponTypes[item.type]!;
  kit = kitOf(item, type, type.cycle * 1000, type.range, item.abilities.map((id) => toKit(abilityFor(weaponItemId, id), type)));
  kits.set(weaponItemId, kit);
  return kit;
}

/** A time shortened by effective haste (curved gear plus flat timed buffs), with no Cycle floor. */
export function hastedMs(ms: number, haste: number): number {
  return ms / (1 + haste);
}
/** A hit that needs an interruption deals its damage only when it actually breaks an interruptible windup. */
export function interruptHitCoefficient(coefficient: number, needsInterrupt: boolean, interrupted: boolean): number {
  return needsInterrupt && !interrupted ? 0 : coefficient;
}
/** A spender's total burn is divided over its tier's ticks; ordinary burns keep their authored values. */
export function dotForSurge(dot: KitDot, spent: number): { ticks: number; intervalMs: number; coefficient: number } {
  if (!dot.tiers) return dot;
  const tier = Math.max(1, Math.min(dot.tiers.totals.length, spent)) - 1;
  const ticks = dot.tiers.ticks[tier]!;
  return { ticks, intervalMs: dot.intervalMs, coefficient: dot.tiers.totals[tier]! / ticks };
}
/** A refresh keeps its already scheduled tick; only a new burn starts a fresh interval. */
export function refreshedDotNextAt(previousNextAt: number | undefined, now: number, intervalMs: number): number {
  return previousNextAt ?? now + intervalMs;
}
/** A resource's value at `now`: regenerated up to its most, or decayed down to zero. */
export function resourceAt(resource: Meter, now: number): number {
  return Math.max(0, Math.min(resource.max, resource.value + Math.max(0, now - resource.asOf) / 1000 * resource.regenPerSecond));
}

/** What the clocks below read of a combatant (protocol/zone.ts CombatView satisfies it). */
interface CombatClock {
  statuses: readonly { id: string; endsAt: number; amount?: number }[];
  auto: { remaining: number; asOf: number } | null;
  haste: number;
  /** The captain's level, which paces what Energy costs and regenerates (`resourcePace`); absent: level 1. */
  level?: number;
}
/** The live status `id` on a combatant at `now`, if any. */
export function activeStatus(state: Pick<CombatClock, "statuses"> | undefined, id: AbilityStatusId, now: number) {
  return state?.statuses.find((entry) => entry.id === id && entry.endsAt > now);
}
/** Whether a combatant can neither act nor be acted through: held, blinded or isolated. */
export function incapacitated(state: Pick<CombatClock, "statuses"> | undefined, now: number): boolean {
  return !!statusWith(state, "incapacitates", now);
}
/** The definition of a status from the library ability that applies it; undefined for one no library ability applies (only an enemy lays it). */
export function libraryStatus<Id extends AbilityStatusId>(id: Id): Extract<KitStatus, { id: Id }> | undefined {
  for (const ability of Object.values(CONTENT.abilities)) for (const effect of ability.effects)
    if (effect.kind === "STATUS" && effect.status.id === id) return kitStatus(effect.status) as Extract<KitStatus, { id: Id }>;
  return undefined;
}
/** The definition of a status, from the library ability that applies it. */
export function statusDefinition<Id extends AbilityStatusId>(id: Id): Extract<KitStatus, { id: Id }> {
  const found = libraryStatus(id);
  if (!found) throw new RangeError(`no ability applies ${id}`);
  return found;
}

/** What fraction of its Shields a held target recovers each second (0 for a status that holds nothing). */
export function restoreFractionOf(id: AbilityStatusId): number {
  const definition = statusDefinition(id);
  return "restoreFraction" in definition ? definition.restoreFraction : 0;
}
/** Whether the library ability carries the tag a status names (a charge-skipping or empowering status acts on tagged abilities). */
function tagged(abilityId: string, tag: string): boolean {
  return !!CONTENT.abilities[abilityId]?.tags?.includes(tag);
}
const entries = () => Object.entries(STATUSES) as [AbilityStatusId, StatusEntry<AbilityStatusId>][];
/** The name of the live status that lets this charged ability fire instantly now (its tag is the one the status names), or undefined. */
export function chargeSkipFor(state: Pick<CombatClock, "statuses"> | undefined, abilityId: string, now: number): string | undefined {
  if (CONTENT.abilities[abilityId]?.kind !== "CHARGED") return undefined;
  for (const [id, { skipsCharge }] of entries())
    if (skipsCharge && activeStatus(state, id, now) && tagged(abilityId, skipsCharge.affects(statusDefinition(id) as never))) return skipsCharge.label;
  return undefined;
}
/** The statuses a firing leaves on its bearer once a charge is skipped: those that skip a charge are spent. */
export function afterChargeSkipped<S extends { id: string }>(statuses: readonly S[]): S[] {
  return statuses.filter(({ id }) => !statusEntry(id)?.skipsCharge);
}
/** What the live status that empowers this ability adds (its tagged attacks deal more and cost more), or undefined. */
export function empowerFor(state: Pick<CombatClock, "statuses"> | undefined, abilityId: string, now: number):
  { damageBonus: number; costResource: Resource; costBonus: number } | undefined {
  for (const [id, { empowers }] of entries()) {
    if (!empowers || !activeStatus(state, id, now)) continue;
    const effect = empowers(statusDefinition(id) as never);
    if (tagged(abilityId, effect.affects)) return effect;
  }
  return undefined;
}
/** What an ability costs of `resource`, evaluated at launch: at the combatant's level, including any active Overdrive that raises that resource's cost. */
export function costAmount(ability: Pick<KitAbility, "id" | "costs">, resource: Resource, state: Pick<CombatClock, "statuses" | "level"> | undefined, now: number): number {
  const authored = costOf(ability, resource), def = CONTENT.resources[resource], level = state?.level ?? 1;
  const base = authored && Number.isFinite(authored) && def && level > 1 ? Math.max(1, Math.round(authored * resourcePace(def, level))) : authored;
  const empowered = empowerFor(state, ability.id, now);
  return base * (empowered && empowered.costResource === resource ? 1 + empowered.costBonus : 1);
}
/** What the units of `resource` held are after `ability` pays `cost` at `now`: a whole spend takes everything. */
export function afterCost(ability: Pick<KitAbility, "id" | "costs">, cost: AbilityCost, held: number,
  state: Pick<CombatClock, "statuses" | "level"> | undefined, now: number): number {
  return cost.amount === undefined ? 0 : Math.max(0, held - costAmount(ability, cost.resource, state, now));
}
/** What a press reads of the presser's clocks (protocol/zone.ts CombatView satisfies it). */
export interface PressClock extends Pick<CombatClock, "statuses" | "haste" | "level"> {
  cycle: { endsAt: number };
  cooldowns: Readonly<Record<string, { endsAt: number } | undefined>>;
  cast: { endAt: number; channel?: boolean } | null;
}
/**
 * When a press of `ability` can begin: its own cooldown, and for an on-Cycle ability the Cycle too, each waiting out any
 * charge under way (a channel never holds a press: pressing ends it). `ready` at or before now: it begins at once.
 */
export function pressReady(clock: Pick<PressClock, "cycle" | "cooldowns" | "cast">, ability: Pick<KitAbility, "id" | "onCycle">):
  { cooldownEnds: number; cycleEnds: number; ready: number } {
  const cooldownEnds = clock.cooldowns[ability.id]?.endsAt ?? 0;
  const castEnd = clock.cast && !clock.cast.channel ? clock.cast.endAt : 0;
  const cycleEnds = ability.onCycle ? Math.max(clock.cycle.endsAt, castEnd) : castEnd;
  return { cooldownEnds, cycleEnds, ready: Math.max(cooldownEnds, cycleEnds) };
}
/**
 * What beginning `ability` at `startAt` sets going: its charge (zero where a status skips it) or channel and the cast's end, the
 * Cycle it starts, and whether the cooldown and costs land as it begins (an instant or a channel) rather than when a
 * charge completes.
 */
export function abilityStart(cycleMs: number, ability: KitAbility, clock: Pick<PressClock, "statuses" | "haste">, startAt: number):
  { skipped: boolean; charge: number; channelMs: number | null; endAt: number; cycleEndsAt: number | null; resolves: boolean } {
  const skipped = chargeSkipFor(clock, ability.id, startAt) !== undefined;
  const charge = skipped ? 0 : hastedMs(ability.chargeMs, clock.haste);
  const channelMs = channelOf(ability)?.ms ?? null;
  return { skipped, charge, channelMs, endAt: startAt + (channelMs ?? charge),
    cycleEndsAt: ability.onCycle ? startAt + hastedMs(cycleMs, clock.haste) : null, resolves: channelMs !== null || !charge };
}
/**
 * The first resource the holder cannot pay `ability`'s cost of: `have` reads what they hold (undefined: they hold none, so
 * it is not checked), `epsilon` forgives float dust. A whole spend needs the resource's minimum.
 */
export function lacking(ability: Pick<KitAbility, "id" | "costs">, have: (resource: Resource) => number | undefined,
  state: Pick<CombatClock, "statuses" | "level"> | undefined, now: number, epsilon = 0): Resource | undefined {
  for (const cost of ability.costs) {
    const held = have(cost.resource);
    if (held === undefined) continue;
    const need = cost.amount === undefined ? minimumSpend(cost.resource) : costAmount(ability, cost.resource, state, now);
    if (held + epsilon < need) return cost.resource;
  }
  return undefined;
}
/** The status pressing `ability` cancels instead of casting: a toggled buff (Isolation Field) that is up on the presser. */
export function toggledStatus(state: Pick<CombatClock, "statuses"> | undefined, ability: { effects: readonly (KitEffect | AbilityEffect)[] }, now: number): AbilityStatusId | undefined {
  const id = effectOf(ability, "STATUS")?.status.id;
  return id && statusRule(id)?.toggle && activeStatus(state, id, now) ? id : undefined;
}
/** The statuses that change run speed, in the registry's order (a slow, a haste): the order a product of them is taken in. */
const SPEED_STATUSES = Object.entries(STATUSES).filter(([, entry]) => entry.speed) as [AbilityStatusId, StatusEntry<AbilityStatusId>][];
/**
 * `base` metres a second after every live status's speed factor, in the registry's order (a slow, a haste): the
 * order the product is taken in, so a captain's speed is the same number whichever status landed first.
 */
export function speedAfter(base: number, state: { statuses?: CombatClock["statuses"] } | undefined, now: number): number {
  let speed = base;
  for (const [statusId, entry] of SPEED_STATUSES) {
    const live = state?.statuses?.find(status => status.id === statusId && status.endsAt > now);
    if (live) speed *= (entry.speed as (status: typeof live, definition: () => unknown) => number)(live, () => statusDefinition(statusId));
  }
  return speed;
}
/**
 * Metres a second after movement control and temporary speed effects, and `stride` (the captain's Momentum, given only
 * out of combat) on top. Facing remains independent.
 */
export function runSpeed(state: Pick<CombatClock, "statuses"> | undefined, now: number, stride = 0): number {
  if (statusWith(state, "immobilizes", now)) return 0;
  return speedAfter(RUN_SPEED * (1 + stride), state, now);
}
/**
 * An auto countdown (`remaining` unhasted milliseconds at `from`), running at
 * 1 + `haste`, or 1 + `haste` + `bonus` until `bonusUntil`. Returns when it reaches zero (`from` when already there).
 */
export function countdownEnd(remaining: number, from: number, haste: number,
  bonus: number, bonusUntil: number): number {
  if (remaining <= 0) return from;
  let t = from, left = remaining;
  if (t < bonusUntil) {
    const rate = 1 + haste + bonus, span = (bonusUntil - t) * rate;
    if (left <= span) return t + left / rate;
    left -= span;
    t = bonusUntil;
  }
  return t + left / (1 + haste);
}
/** What remains at `to` of the countdown `countdownEnd` describes (zero once it has ended). */
export function countdownLeft(remaining: number, from: number, to: number, haste: number,
  bonus: number, bonusUntil: number): number {
  let t = from, left = remaining;
  const fastEnd = Math.min(to, bonusUntil);
  if (t < fastEnd) {
    left -= (fastEnd - t) * (1 + haste + bonus);
    t = fastEnd;
  }
  if (t < to) left -= (to - t) * (1 + haste);
  return Math.max(0, left);
}
/** A status like Overclock adds flat auto haste on top of curved gear haste; it does not pass through the rating curve. */
export function autoBonus(state: Pick<CombatClock, "statuses">): { bonus: number; until: number } {
  for (const [id, { haste }] of entries()) {
    const live = haste && state.statuses.find(status => status.id === id);
    if (live) return { bonus: haste(statusDefinition(id) as never), until: live.endsAt };
  }
  return { bonus: 0, until: 0 };
}
/**
 * When the auto's countdown reaches zero, from the state as synced: the client's pulse clock. A running auto fires
 * then if its target is still in front, in sight and in range; each pulse that lands starts the next interval.
 */
export function autoReadyAt(state: CombatClock): number | null {
  const auto = state.auto;
  if (!auto) return null;
  const { bonus, until } = autoBonus(state);
  return countdownEnd(auto.remaining, auto.asOf, state.haste, bonus, until);
}
