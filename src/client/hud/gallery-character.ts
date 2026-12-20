// Gallery-only authored examples exercise equipment presentation without adding live loot: a rare Warden's Sidearm,
// two mods and two parts at level 3.
import { CONTENT, type Item } from "../../shared/content";
import type { CharacterView, CombatView, Stack } from "../../shared/protocol";
import { characterStats } from "../../shared/rules";
import { resolveKit } from "../../shared/abilities";

const items = CONTENT.items as Record<string, Item>;
let installed = false;

export function characterEquipmentFixture(character: CharacterView): CharacterView {
  if (!installed) {
    const weapon = items.WARDEN_SIDEARM!;
    if (weapon.kind !== "WEAPON") throw new Error("Gallery requires the Warden Sidearm");
    // Keep real painted ids: these overrides exist only in this gallery bundle, never server content.
    items.WARDEN_SIDEARM = { ...weapon, level: 3, rarity: "RARE", stats: { siphon: 12, feedback: 8 } };
    for (const id of ["SHIELDED_REACTOR", "SURVEYOR_MATRIX"]) {
      const part = items[id]!;
      if (part.kind !== "PART") throw new Error(`Gallery requires the ${id} part`);
      items[id] = { ...part, level: 3, stats: part.socket === "REACTOR" ? { impact: 3 } : { armor: 3 } };
    }
    installed = true;
  }
  const stack = (id: string): Stack => ({ itemId: id, instanceId: `fixture:${id}`, count: 1 });
  character.weapon = stack("WARDEN_SIDEARM");
  character.equipment.MOD_1 = stack("QUICKSTART_SOLENOID");
  character.equipment.MOD_3 = stack("PULSE_RECTIFIER");
  character.equipment.REACTOR = stack("SHIELDED_REACTOR");
  character.equipment.MATRIX = stack("SURVEYOR_MATRIX");
  return character;
}

/** Keep the authoritative-style combat meter and equipment window on the same shared stat calculation. */
export function characterEquipmentCombat(character: CharacterView, combat: CombatView): CombatView {
  const stats = characterStats(character.level, character.weapon ? { item: character.weapon.itemId } : null,
    Object.values(character.equipment).flatMap(stack => stack ? [stack.itemId] : []));
  return { ...combat, haste: stats.haste, bar: resolveKit(character.weapon?.itemId ?? null).abilities.map(ability => ability.id),
    shields: { ...combat.shields, max: stats.maxShields, value: Math.round(combat.shields.value / combat.shields.max * stats.maxShields) } };
}
