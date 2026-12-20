// What the registries say in words: an ability's hit (damage, burn, chain) for its wielder, the sentence each of its other
// effects adds, the tables its statuses add and a status chip's effect sentence. The tooltip (client/hud/ability-text.ts)
// lays these out. The words are the entries' own (effects.ts `hit` and `sentence`, statuses.ts `text`); the only kinds named
// here are the accessors' (`effectOf(ability, "DAMAGE")` finds the ability's hit to hand the words its numbers).
import { dotForSurge, effectOf, effectsOf, libraryStatus, resourceDef, type Kit, type KitAbility, type KitEffect } from "../abilities";
import { copyTable, say, template } from "../copy";
import { hitNumber } from "../format";
import { healAmount, hitDamage, landedHit, type CharacterStats } from "../rules";
import { areaWords } from "./areas";
import type { AbilityEffectKind } from "../content/types";
import { EFFECTS, type EffectEntry, type EffectTextContext, type HitContext } from "./effects";
import { statusEntry } from "./statuses";
import type { SurgeTable } from "./table";

const AREA_TIPS = copyTable("area tips", "tooltip", {
  REACHES: template((area: string) => `Reaches ${area}.`, ["every enemy within 5m of you"]),
});

const resourceName = (resource: string) => resourceDef(resource).name;
/** Who an ability's effects are about: its one target, or (an area) each enemy it reaches. */
const subjectOf = (ability?: Pick<KitAbility, "area">) => ability?.area ? "each enemy it reaches" : "the target";
const textContext = (kit: Pick<Kit, "uses">, ability?: Pick<KitAbility, "area">): EffectTextContext => ({ resourceName, kit, subject: subjectOf(ability) });

/** The sentence an effect adds to an ability's description, if it has one (its hit has its own: `hitText`). */
export function effectSentence(effect: KitEffect, kit: Pick<Kit, "uses">, ability?: Pick<KitAbility, "area">): string | undefined {
  return (EFFECTS[effect.kind].sentence as ((effect: KitEffect, ctx: EffectTextContext) => string | undefined) | undefined)?.(effect, textContext(kit, ability));
}
/** What an ability's area reaches, from where, as its tooltip says it ("Reaches every enemy within 5m of you."); undefined with none. */
export function areaSentence(ability: Pick<KitAbility, "area" | "target">): string | undefined {
  return ability.area ? say(AREA_TIPS, "REACHES", areaWords(ability.area, ability.target === "GROUND" ? "GROUND" : "SELF")) : undefined;
}
/**
 * A status chip's effect sentence, from the definition its library ability applies (if one does) with the live status's own
 * strength laid over it (a slow an enemy laid); undefined for a status with no entry.
 */
export function statusHint(status: { id: string; amount?: number; stat?: string; radius?: number; startAt?: number; endsAt?: number; ticks?: number }): string | undefined {
  // A burn or a heal over time is not an authored status but what a DOT or HOT effect leaves: its own entry says it.
  if (status.id === "DOT") return EFFECTS.DOT.chip?.(status);
  if (status.id === "HOT") return EFFECTS.HOT.chip?.(status);
  const entry = statusEntry(status.id);
  if (!entry) return undefined;
  const definition = { ...(libraryStatus(status.id as never) as object | undefined), ...(entry.live as ((status: object) => object) | undefined)?.(status) };
  return (entry.text.chip as (def: unknown, ctx: EffectTextContext) => string)(definition, textContext({ uses: [] }));
}
/** The tables an ability's statuses add under its description (a status whose strength grows with the spend). */
export function statusTables(ability: Pick<KitAbility, "effects">): SurgeTable[] {
  return effectsOf(ability, "STATUS").flatMap(({ status }) => {
    const table = (statusEntry(status.id)?.table as ((def: unknown) => SurgeTable) | undefined)?.(status);
    return table ? [table] : [];
  });
}

/** What `coefficient` deals in one hit for `stats`, from its lowest roll rounded down to its highest rounded up, as hits land whole; `times` hits of it. */
function damageSpan(coefficient: number, stats: CharacterStats, times = 1): string {
  const low = times * landedHit(hitDamage(coefficient, stats, 0, false), 0);
  const high = times * Math.max(1, Math.ceil(hitDamage(coefficient, stats, 1, false) - 1e-9));
  return low === high ? String(low) : `${low}–${high}`;
}
/**
 * What an ability's hits deal, for its wielder: one sentence for the description (its hit, any rear bonus and burn),
 * then any chain, and a table where damage or burn grows with Surge spent. The words are the effects' own (effects.ts `hit`).
 */
export function hitText(ability: KitAbility, stats: CharacterStats, overdrive: number): { sentences: string[]; tables: SurgeTable[] } {
  const damage = effectOf(ability, "DAMAGE");
  const ctx: HitContext = {
    ability, damage, subject: subjectOf(ability), coefficient: (damage?.coefficient ?? 0) * overdrive, eroded: 1 + stats.mod.erosion,
    span: (coefficient, times) => damageSpan(coefficient, stats, times), burnAt: dotForSurge, heal: coefficient => hitNumber(healAmount(coefficient, stats)),
  };
  const words = Object.entries(EFFECTS).flatMap(([kind, entry]) => {
    const hit = (entry as unknown as EffectEntry<AbilityEffectKind>).hit;
    return hit ? ability.effects.filter(effect => effect.kind === kind).map(effect => ({ effect: effect as never, hit })) : [];
  });
  let lead: string | undefined;
  for (const { effect, hit } of words) lead ??= hit.lead?.(effect, ctx);
  for (const { effect, hit } of words) if (hit.rider) lead = hit.rider(effect, ctx, lead);
  const tables = words.flatMap(({ effect, hit }) => hit.tables?.(effect, ctx) ?? []);
  const sentences = [...(lead ? [`${lead}.`] : []), ...words.flatMap(({ effect, hit }) => hit.after?.(effect, ctx) ?? [])];
  return { sentences, tables };
}
