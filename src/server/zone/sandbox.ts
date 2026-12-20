import { CONTENT, type Ability } from "../../shared/content";
import { toKit, type Kit } from "../../shared/abilities";
import type { ZonePlayer } from "./shard";

/** Authored (seconds) ability numbers the sandbox patches, by dotted path into the ability: `cooldown`, `effects.0.coefficient`, `effects.1.status.seconds`. */
export type AbilityPatch = Record<string, number>;

/** Development-only state, scoped to one zone and each resident player's lifetime. */
export class ZoneSandbox {
  readonly overrides = new Map<string, AbilityPatch>();
  private readonly invulnerable = new WeakSet<ZonePlayer>();

  isInvulnerable(player: ZonePlayer): boolean {
    return this.invulnerable.has(player);
  }

  setInvulnerable(player: ZonePlayer, on: boolean) {
    if (on) this.invulnerable.add(player);
    else this.invulnerable.delete(player);
  }

  patch(abilityId: string, patch: AbilityPatch | null) {
    if (patch === null) this.overrides.delete(abilityId);
    else {
      const merged = { ...this.overrides.get(abilityId), ...patch };
      patchAbility(CONTENT.abilities[abilityId]!, merged);
      this.overrides.set(abilityId, merged);
    }
  }

  applyKit(kit: Kit): Kit {
    if (!this.overrides.size) return kit;
    const abilities = kit.abilities.map((ability) => {
      const patch = this.overrides.get(ability.id);
      return patch ? toKit(patchAbility(CONTENT.abilities[ability.id]!, patch), kit.type) : ability;
    });
    return { ...kit, abilities, auto: abilities.find(({ kind }) => kind === "AUTO") ?? null };
  }
}

/** A copy of the authored ability with each numeric field at a dotted path replaced: the same effect model the library reads. */
function patchAbility(ability: Ability, patch: AbilityPatch): Ability {
  const out = structuredClone(ability) as unknown as Record<string, unknown>;
  for (const [path, value] of Object.entries(patch)) {
    const keys = path.split("."), last = keys.pop()!;
    let node: unknown = out;
    for (const key of keys) node = node && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined;
    if (!node || typeof node !== "object" || typeof (node as Record<string, unknown>)[last] !== "number") throw new Error(`unknown ability field ${path}`);
    (node as Record<string, number>)[last] = value;
  }
  return out as unknown as Ability;
}
