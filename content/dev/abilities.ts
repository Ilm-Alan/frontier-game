import type { AuthoredAbility } from "../../src/shared/content/types";

// Dev abilities: the combat vocabulary's examples, carried by DEV_CONTROL_PISTOL (items.ts) and reachable only from the dev
// combat sandbox (types.ts DevContent). Controls on a target first, then each area shape. Sounds are borrowed from the
// live library; none of them has art of its own beyond the icon it borrows.
export const DEV_ABILITIES: readonly AuthoredAbility[] = [
  // Controls on the enemy aimed at.
  { id: "DEV_SLOW_SHOT", name: "Slow Shot", icon: "ability.cryo-rocket", kind: "INSTANT", target: "DIRECTED", onCycle: false, cooldown: 2, range: 0.5,
    effects: [{ kind: "STATUS", status: { id: "SLOWED", seconds: 6, speedReduction: 0.6 } }], sound: "cryo_rocket" },
  { id: "DEV_ROOT_SHOT", name: "Root Shot", icon: "ability.cryo-burst", kind: "INSTANT", target: "DIRECTED", onCycle: false, cooldown: 2, range: 0.5,
    effects: [{ kind: "STATUS", status: { id: "ROOTED", seconds: 5 } }], sound: "cryo_burst" },
  { id: "DEV_STUN_SHOT", name: "Stun Shot", icon: "ability.stasis", kind: "INSTANT", target: "DIRECTED", onCycle: false, cooldown: 2, range: 0.5,
    effects: [{ kind: "STATUS", status: { id: "STUNNED", seconds: 3 } }], sound: "stasis" },
  { id: "DEV_SILENCE_SHOT", name: "Silence Shot", icon: "ability.disruptor-round", kind: "INSTANT", target: "DIRECTED", onCycle: false, cooldown: 2, range: 0.5,
    effects: [{ kind: "STATUS", status: { id: "SILENCED", seconds: 5 } }], sound: "disruptor" },
  { id: "DEV_KNOCKBACK_SHOT", name: "Knockback Shot", icon: "ability.heavy-warhead", kind: "INSTANT", target: "DIRECTED", onCycle: false, cooldown: 2, range: 0.5,
    effects: [{ kind: "STATUS", status: { id: "KNOCKED_BACK", seconds: 0.6, distance: 6 } }], sound: "heavy_warhead" },
  { id: "DEV_PULL_SHOT", name: "Pull Shot", icon: "ability.blinding-burst", kind: "INSTANT", target: "DIRECTED", onCycle: false, cooldown: 2, range: 0.5,
    effects: [{ kind: "STATUS", status: { id: "PULLED", seconds: 0.6, distance: 12 } }], sound: "blinding_burst" },
  // Area shapes: every enemy inside takes the effects. A point-blank circle round the caster, a cone, and a line from the caster.
  { id: "DEV_NOVA", name: "Nova", icon: "ability.discharge", kind: "INSTANT", target: "SELF", onCycle: false, cooldown: 3,
    area: { kind: "CIRCLE", radius: 5 },
    effects: [{ kind: "DAMAGE", coefficient: 0.8 }, { kind: "STATUS", status: { id: "KNOCKED_BACK", seconds: 0.5, distance: 4 } }], sound: "discharge" },
  { id: "DEV_CONE_BLAST", name: "Cone Blast", icon: "ability.raking-fire", kind: "INSTANT", target: "SELF", onCycle: false, cooldown: 3,
    area: { kind: "CONE", radius: 8, arcDegrees: 90 },
    effects: [{ kind: "DAMAGE", coefficient: 1.2 }, { kind: "STATUS", status: { id: "STUNNED", seconds: 1.5 } }], sound: "raking_fire" },
  { id: "DEV_BEAM", name: "Beam", icon: "ability.power-burst", kind: "INSTANT", target: "SELF", onCycle: false, cooldown: 3,
    area: { kind: "LINE", length: 14, width: 2.4 },
    effects: [{ kind: "DAMAGE", coefficient: 1 }, { kind: "STATUS", status: { id: "SLOWED", seconds: 4, speedReduction: 0.5 } }], sound: "power_burst" },
  // Ground-targeted: placed with the pointer within range, a circle centred there and a line running on from it.
  { id: "DEV_ARTILLERY", name: "Artillery", icon: "ability.explosive-shot", kind: "CHARGED", target: "GROUND", onCycle: false, charge: 1.5, cooldown: 5, range: 0.7,
    area: { kind: "CIRCLE", radius: 4 },
    effects: [{ kind: "DAMAGE", coefficient: 2 }, { kind: "STATUS", status: { id: "KNOCKED_BACK", seconds: 0.5, distance: 5 } }, { kind: "STATUS", status: { id: "ROOTED", seconds: 3 } }], sound: "explosive" },
  { id: "DEV_GROUND_LINE", name: "Ground Line", icon: "ability.firefly-burst", kind: "INSTANT", target: "GROUND", onCycle: false, cooldown: 3, range: 0.7,
    area: { kind: "LINE", length: 12, width: 2 },
    effects: [{ kind: "DAMAGE", coefficient: 1.5 }, { kind: "STATUS", status: { id: "PULLED", seconds: 0.6, distance: 8 } }], sound: "power_burst" },
  // Friendly: a captain targeted (a party member or another captain), or the caster when none is. Heal, absorb, a stat buff on one
  // captain, an aura on the caster's party within a radius, a taunt, and attacks with a threat multiplier.
  { id: "DEV_MEND", name: "Mend", icon: "ability.upkeep", kind: "INSTANT", target: "FRIENDLY", onCycle: false, cooldown: 2, range: 0.8,
    effects: [{ kind: "HEAL_OTHER", coefficient: 8 }], sound: "recharge", presentation: { gesture: "use" } },
  { id: "DEV_BARRIER", name: "Barrier", icon: "ability.isolation-field", kind: "INSTANT", target: "FRIENDLY", onCycle: false, cooldown: 6, range: 0.8,
    effects: [{ kind: "ABSORB", coefficient: 10, seconds: 8 }], sound: "isolation_field", presentation: { gesture: "use" } },
  { id: "DEV_RALLY", name: "Rally", icon: "ability.overdrive", kind: "INSTANT", target: "FRIENDLY", onCycle: false, cooldown: 4, range: 0.8,
    effects: [{ kind: "STATUS", status: { id: "BOLSTERED", seconds: 20, stat: "power", amount: 0.25 } }], sound: "overdrive", presentation: { gesture: "use" } },
  { id: "DEV_AEGIS", name: "Aegis", icon: "ability.overclock", kind: "INSTANT", target: "SELF", onCycle: false, cooldown: 10,
    effects: [{ kind: "STATUS", status: { id: "RADIANCE", seconds: 60, radius: 10, stat: "armor", amount: 0.3 } }], sound: "overclock_up", presentation: { gesture: "overclock" } },
  { id: "DEV_TAUNT", name: "Taunt", icon: "ability.disruptor-round", kind: "INSTANT", target: "DIRECTED", onCycle: false, cooldown: 5, range: 0.7,
    effects: [{ kind: "STATUS", status: { id: "TAUNTED", seconds: 6 } }], sound: "disruptor" },
  { id: "DEV_HEAVY_SHOT", name: "Heavy Shot", icon: "ability.heavy-warhead", kind: "INSTANT", target: "DIRECTED", onCycle: false, cooldown: 2, range: 0.7, threat: 3,
    effects: [{ kind: "DAMAGE", coefficient: 1 }], sound: "heavy_warhead" },
  { id: "DEV_QUIET_SHOT", name: "Quiet Shot", icon: "ability.fire", kind: "INSTANT", target: "DIRECTED", onCycle: false, cooldown: 2, range: 0.7, threat: 0.25,
    effects: [{ kind: "DAMAGE", coefficient: 1 }], sound: "power_burst" },
  // For the enemy-casting examples: an interrupt that breaks an enemy's cast, a charge and a channel an enemy's interruption or pushback may meet.
  { id: "DEV_INTERRUPT_SHOT", name: "Interrupt Shot", icon: "ability.disruptor-round", kind: "INSTANT", target: "DIRECTED", onCycle: false, cooldown: 1, range: 0.5,
    effects: [{ kind: "INTERRUPT" }], shotSpeed: 0, sound: "disruptor" },
  { id: "DEV_CHARGED_SHOT", name: "Charged Shot", icon: "ability.explosive-shot", kind: "CHARGED", target: "DIRECTED", onCycle: false, charge: 2.5, cooldown: 2, range: 0.7,
    effects: [{ kind: "DAMAGE", coefficient: 1 }], sound: "explosive" },
  { id: "DEV_CHANNEL", name: "Channel", icon: "ability.upkeep", kind: "INSTANT", target: "SELF", onCycle: true, cooldown: 2,
    effects: [{ kind: "RESTORE", resource: "ENERGY", share: 0.55, seconds: 4 }], sound: "recharge", presentation: { gesture: "recharge" } },
];

export default DEV_ABILITIES;
