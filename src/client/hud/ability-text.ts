// The one describer of abilities: every tooltip line comes from the ability's delivery, costs and effect list, and every
// sentence about an effect or a status (cast and chip) lives in its registry entry (shared/combat), so no effect needs
// hand-threading into the tooltip. An ability's description is one paragraph with the ability as its actor ("Deals…",
// "Slows…"), damage always resolved.
import { abilityRange, chargeSkipFor, costAmount, effectsOf, empowerFor, resourceDef, type Kit, type KitAbility } from "../../shared/abilities";
import { channelOf } from "../../shared/combat/effects";
import { areaSentence, effectSentence, hitText, statusTables } from "../../shared/combat/describe";
import type { Resource } from "../../shared/content";
import type { CombatView } from "../../shared/protocol";
import { distanceText, seconds, tenths } from "../../shared/format";
import type { CharacterStats } from "../../shared/rules";
import type { TipLine } from "./tooltip";
import { copyTable, say, template } from "../../shared/copy";

const KIND_NAMES = { INSTANT: "Instant", CHARGED: "Charged", AUTO: "Auto" } as const;
/** The header words an ability tip and a ship ability tip share. */
export const ABILITY_TEXT = copyTable("ability header", "tooltip", {
  ALL: template((resource: string) => `All ${resource}`, ["Focus"]),
  RANGE: template((distance: string) => `${distance} range`, ["40m"]),
  INTERVAL: template((time: string) => `${time} interval`, ["0.25s"]),
  CHANNEL: template((time: string) => `${time} channel`, ["3s"]),
  INSTANT: template((source: string) => `Instant (${source})`, ["Hot Launch"]),
  CHARGE: template((time: string) => `${time} charge`, ["2s"]),
  COOLDOWN: template((time: string) => `${time} cooldown`, ["30s"]),
  RADIUS: template((distance: string) => `${distance} radius`, ["10m"]),
});
const resourceName = (resource: Resource) => resourceDef(resource).name;

/**
 * The header every ability tip opens with, on the ground and in a ship: line one is the costs with the targeting on the right
 * (the targeting alone, left, when it costs nothing); line two is how it is delivered with its cooldown (or interval) on the
 * right. The lines keep their places when an ability has no cost or no cooldown.
 */
export function abilityHeader({ costs, targeting, delivery, recovery }: { costs: readonly string[]; targeting: string; delivery: string; recovery?: string | undefined }): TipLine[] {
  return [
    { text: costs.length ? costs.join(", ") : targeting, right: costs.length ? targeting : undefined, tone: "muted" },
    { text: delivery, right: recovery, tone: "muted" },
  ];
}

export interface AbilityView {
  /** The ability as the carrying kit has it. */
  ability: KitAbility;
  /** The carrying kit, for its range. */
  kit: Kit;
  /** Live combat state for launch-time costs, charge time and damage. */
  state?: Pick<CombatView, "statuses">;
  now: number;
  /** The wielder's stats, for the damage the ability deals. */
  stats: CharacterStats;
}

/** Every line of an ability's tooltip: costs and range, delivery and cooldown, traits, description, Surge tiers. */
export function abilityLines({ ability, kit, state, now, stats }: AbilityView): TipLine[] {
  const instant = chargeSkipFor(state, ability.id, now);
  const charge = instant ? 0 : ability.chargeMs / 1000, cooldownSeconds = ability.cooldownMs / 1000;
  const range = abilityRange(kit, ability);
  const bonus = empowerFor(state, ability.id, now);
  const damage = hitText(ability, stats, bonus ? 1 + bonus.damageBonus : 1), tables = damage.tables;
  tables.push(...statusTables(ability));
  const costs: string[] = [];
  for (const cost of ability.costs) {
    // A resource spent whole is told by its table ("by Surge spent"); only an ability without one names it here.
    if (cost.amount === undefined) { if (!tables.length) costs.push(say(ABILITY_TEXT, "ALL", resourceName(cost.resource))); continue; }
    const amount = costAmount(ability, cost.resource, { statuses: state?.statuses ?? [], level: stats.level }, now);
    if (amount) costs.push(`${tenths(amount)} ${resourceName(cost.resource)}`);
  }
  const targeting = ability.target === "SELF" ? "Self" : say(ABILITY_TEXT, "RANGE", distanceText(range));
  const channel = channelOf(ability);
  const cast = channel ? say(ABILITY_TEXT, "CHANNEL", seconds(channel.ms / 1000))
    : instant ? say(ABILITY_TEXT, "INSTANT", instant)
      : ability.kind === "CHARGED" ? say(ABILITY_TEXT, "CHARGE", seconds(charge)) : KIND_NAMES[ability.kind];
  const cooldown = cooldownSeconds ? say(ABILITY_TEXT, "COOLDOWN", seconds(cooldownSeconds)) : undefined;
  const lines = abilityHeader({ costs, targeting, delivery: cast, recovery: cooldown });
  const traits: string[] = [];
  if (!ability.onCycle && ability.kind !== "AUTO") traits.push("Off-Cycle");
  if (ability.placed) traits.push("Ground-targeted");
  const radius = effectsOf(ability, "STATUS").find(effect => effect.radius !== undefined)?.radius;
  if (radius) traits.push(say(ABILITY_TEXT, "RADIUS", distanceText(radius)));
  if (traits.length) lines.push({ text: traits.join(", "), tone: "muted" });
  // One description: what it deals, what else it does, then the first table's caption; a further table keeps its own.
  const description = [areaSentence(ability), ...damage.sentences, ...ability.effects.map(effect => effectSentence(effect, kit, ability)), tables[0]?.caption]
    .filter(Boolean).join(" ");
  if (description) lines.push({ text: description });
  tables.forEach((table, index) => lines.push(...(index ? [{ text: table.caption, tone: "muted" as const }] : []), ...table.rows));
  return lines;
}
