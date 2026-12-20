import { describe, expect, test } from "bun:test";
import { abilityTip, equipmentComparison, itemTip, tipText, type EquipmentOwner, type Tip, type Wielder } from "../../src/client/hud/tooltip";
import { abilityRange, costAmount, effectOf, resolveKit } from "../../src/shared/abilities";
import { CONTENT, type Item, type PartItem, type ModItem, type SalvageItem, type WeaponItem } from "../../src/shared/content";
import { EQUIPMENT_SLOTS } from "../../src/shared/gear";
import { wearLevel } from "../../src/shared/loadout";
import { characterStats, hitDamage, type CharacterStats } from "../../src/shared/rules";

const items = Object.values(CONTENT.items as Record<string, Item>);
const weapon = items.find((item): item is WeaponItem => item.kind === "WEAPON" && item.abilities.length >= 3)!;
const salvage = items.find((item): item is SalvageItem => item.kind === "SALVAGE")!;

describe("an ability's tooltip", () => {
  const levelFour: Wielder = { level: 4, equipment: [] };
  /** The tip of an ability the weapon carries, which always has one. */
  const carriedTip = (id: string, weaponId: string | null, wielder = levelFour) => abilityTip(id, weaponId, wielder)!;
  /** What `coefficient` hits for: every whole number a hit of it can land as, lowest roll rounded down to highest rounded up. */
  const span = (coefficient: number, stats: CharacterStats) => {
    const low = Math.floor(hitDamage(coefficient, stats, 0, false)), high = Math.ceil(hitDamage(coefficient, stats, 1, false));
    return low === high ? `${low}` : `${low}–${high}`;
  };
  /** The description: the one line without a tone of its own (headers and Surge rows carry one). */
  const descriptions = (tip: Tip) => tip.lines.filter(line => line.tone === undefined).map(line => line.text);

  test("timing, cost, cooldown and range come from the weapon's carried ability", () => {
    for (const item of items) if (item.kind === "WEAPON") {
      const kit = resolveKit(item.id);
      for (const ability of kit.abilities) {
        const text = tipText(carriedTip(ability.id, item.id));
        if (ability.cooldownMs) expect(text, ability.id).toContain(`${ability.cooldownMs / 1000}s`);
        if (ability.kind === "CHARGED") expect(text, ability.id).toContain(`${ability.chargeMs / 1000}s`);
        for (const cost of ability.costs) if (cost.amount) expect(text, ability.id).toContain(`${costAmount(ability, cost.resource, { statuses: [], level: levelFour.level }, 0)}`);
        if (ability.target !== "SELF") expect(text, ability.id).toContain(`${abilityRange(kit, ability)}m`);
      }
    }
    const fists = resolveKit(null), punch = fists.abilities[0]!, stats = characterStats(4, null, []);
    expect(stats.power).toBe(0);
    expect(descriptions(carriedTip(punch.id, null))[0]).toContain(span(effectOf(punch, "DAMAGE")!.coefficient!, stats));
  });
});

describe("salvage and equipment tooltips", () => {
  test("equipment flags unmet equip levels, clearing at the level it can be worn from regardless of rarity", () => {
    const owner = (level: number): EquipmentOwner => ({ level, weapon: null,
      equipment: Object.fromEntries(EQUIPMENT_SLOTS.map(slot => [slot, null])) as EquipmentOwner["equipment"] });
    for (const item of items.filter((item): item is WeaponItem | PartItem | ModItem =>
      item.kind === "WEAPON" || item.kind === "PART" || item.kind === "MOD")) {
      const metadata = (level?: number) => itemTip(item.id, level === undefined ? {} : { owner: owner(level) }).equipment;
      const wear = wearLevel(item)!;
      if (wear > 1) expect(metadata(wear - 1)?.underLevel, item.id).toBe(true);
      expect(metadata(wear)?.underLevel, item.id).toBe(false);
      expect(metadata(wear + 1)?.underLevel, item.id).toBe(false);
      expect(metadata()?.underLevel).toBe(false);
      // One level shows: the one it can be worn from, below its item level for quest gear.
      expect(metadata()?.level).toBe(wear);
    }
    expect(itemTip("CARGO_DUFFEL", { owner: owner(1) }).equipment).toBeUndefined();
  });

  test("equipment previews use the complete post-swap stats without mutating the owner", () => {
    const stack = (itemId: string) => ({ instanceId: itemId, itemId, count: 1 });
    const equipment = Object.fromEntries(EQUIPMENT_SLOTS.map(slot => {
      const item = items.find(item => item.kind === "PART" && item.socket === slot);
      return [slot, item ? stack(item.id) : null];
    })) as EquipmentOwner["equipment"];
    const candidate = items.filter((item): item is PartItem => item.kind === "PART" && item.socket === "REACTOR")[1]!;
    const owner: EquipmentOwner = { level: 4, equipment, weapon: stack(weapon.id) };
    const original = JSON.stringify(owner);
    const comparison = equipmentComparison(owner, candidate.id)!;
    expect(comparison.slot).toBe(candidate.socket);
    expect(comparison.equipped).toEqual(equipment[candidate.socket]);
    const worn = Object.entries(equipment).flatMap(([slot, item]) => slot === candidate.socket ? [candidate.id] : item ? [item.itemId] : []);
    expect(comparison.next).toEqual(characterStats(owner.level, { item: weapon.id }, worn));
    expect(JSON.stringify(owner)).toBe(original);
    expect(equipmentComparison(owner, salvage.id)).toBeNull();
  });
});
