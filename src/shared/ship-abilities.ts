import type { Guns, ShipAbility } from "./content/types";
import type { ShipAbilityTarget } from "./protocol/space";

/** Presentation and targeting policy are explicit for every implemented ability kind. */
export const SHIP_ABILITIES = {
  GUNS: { icon: "SHIP_GUNS", target: "HOSTILE" },
  VOLLEY: { icon: "SHIP_VOLLEY", target: "HOSTILE" },
  TAUNT: { icon: "SHIP_TAUNT", target: "HOSTILE" },
  FLARE: { icon: "SHIP_FLARE", target: "SELF" },
  BULKHEAD: { icon: "SHIP_BULKHEAD", target: "SELF" },
  BARRIER: { icon: "SHIP_BARRIER", target: "FRIENDLY" },
  FIELD_REPAIR: { icon: "SHIP_FIELD_REPAIR", target: "FRIENDLY" },
  EMP: { icon: "SHIP_EMP", target: "HOSTILE" },
  ION_SNARE: { icon: "SHIP_ION_SNARE", target: "HOSTILE" },
  JAMMER: { icon: "SHIP_JAMMER", target: "HOSTILE" },
} as const satisfies Record<ShipAbility["kind"], { icon: string; target: ShipAbilityTarget }>;

/** Hostile abilities that act on an enemy alone, never a rock: every hostile one but the guns and the volley. */
export const enemyOnly = (kind: ShipAbility["kind"]) => SHIP_ABILITIES[kind].target === "HOSTILE" && kind !== "GUNS" && kind !== "VOLLEY";

export const BASIC_GUNS: Extract<ShipAbility, { kind: "GUNS" }> = { kind: "GUNS", name: "Guns", cooldown: 0 };

/** An ability's reach (m) on a ship whose guns are `guns`, resolved (ship-stats.ts shipAbility); 0 for one on the ship itself. */
export function shipAbilityRange(ability: ShipAbility, guns: Pick<Guns, "range">): number {
  if (ability.kind === "GUNS") return guns.range;
  return "range" in ability ? ability.range : 0;
}

/** How long (ms) an ability stays cooling after it is used. */
export const shipAbilityCooldownMs = (ability: ShipAbility): number => ability.cooldown * 1000;
