import { describe, expect, test } from "bun:test";
import { arrangeBar, barItem, barLayout, moveEntry, parseBarSlots, placeItem, removeItem, type BarEntry, type BarSlots } from "../../src/client/hud/bar";
import { costOf, resolveKit } from "../../src/shared/abilities";
import { BAR_ROW, BAR_SLOTS, CONTENT } from "../../src/shared/content";
import type { ActionId, CombatView, Entity, Vec3 } from "../../src/shared/protocol";
import { RADIUS } from "../../src/shared/ground";

const NOW = 100_000;
const kitOf = (itemId: string) => {
  const item = CONTENT.items[itemId];
  if (item?.kind !== "WEAPON") throw new Error(`${itemId} is not a weapon`);
  return [...item.abilities];
};
/** The smallest SMG-style kit with an auto, a Focus spender and a Surge spender. */
const smg = Object.values(CONTENT.items).find((item) => item.kind === "WEAPON" && item.abilities.some((id) => CONTENT.abilities[id]?.kind === "AUTO")
  && item.abilities.some((id) => costOf(CONTENT.abilities[id]!, "FOCUS") > 0) && item.abilities.some((id) => costOf(CONTENT.abilities[id]!, "SURGE") > 0))!;
const find = (bar: readonly string[], test: (id: string) => boolean) => bar.findIndex(test);

function combat(bar: string[], overrides: Partial<CombatView> = {}): CombatView {
  return {
    shields: { value: 100, max: 100, regenPerSecond: 0, asOf: NOW }, meters: {},
    inCombat: true, defeated: false, haste: 0, cycle: { startAt: 0, endsAt: 0 }, cooldowns: {}, cast: null, queued: null,
    auto: null, statuses: [], bar, ...overrides,
  };
}

const position: Vec3 = [0, 0, 0];
function rangeTarget(distance: number): Entity {
  return {
    id: "target", kind: "TRAINING", name: "Target", asOf: NOW,
    motion: {
      position: [distance, 0, 0], velocity: [0, 0, 0],
      orientation: [0, 0, 0, 1], acceleration: [0, 0, 0], angularVelocity: [0, 0, 0], locomotion: "GROUNDED",
    },
  };
}

describe("the ability bar from a kit", () => {
  test("the Cycle sweeps every on-Cycle ability, never an Off-Cycle one or the auto", () => {
    const bar = Object.keys(CONTENT.abilities);
    const slots = barLayout(combat(bar, { cycle: { startAt: NOW - 500, endsAt: NOW + 500 } }), NOW);
    for (const slot of slots) {
      const ability = CONTENT.abilities[slot.abilityId]!;
      const waits = ability.onCycle && ability.kind !== "AUTO";
      expect([slot.abilityId, slot.state, slot.sweep]).toEqual([slot.abilityId, waits ? "WAITING" : "READY", waits ? 0.5 : 0]);
      expect(slot.countdown).toBeNull();
    }
  });

  test("a cooldown longer than the Cycle sweeps on its own and counts down; the Cycle doesn't show over it", () => {
    const bar = kitOf("FOUNDRY_HAND_CANNON");
    const cooled = bar.find((id) => CONTENT.abilities[id]!.cooldown > 3)!;
    const slots = barLayout(combat(bar, {
      cycle: { startAt: NOW - 500, endsAt: NOW + 500 },
      cooldowns: { [cooled]: { startAt: NOW - 2000, endsAt: NOW + 6000 } },
    }), NOW);
    const slot = slots.find((s) => s.abilityId === cooled)!;
    expect([slot.state, slot.sweep, slot.countdown]).toEqual(["WAITING", 0.75, "6"]);
  });

  test("a charge longer than the Cycle leaves the Cycle sweep at its own pace, and marks its own slot", () => {
    const bar = kitOf("LONGCOIL_BOLT_PISTOL");
    const charged = bar.find((id) => CONTENT.abilities[id]!.kind === "CHARGED")!;
    const state = combat(bar, {
      cycle: { startAt: NOW - 200, endsAt: NOW + 800 },
      cast: { actionId: 1 as ActionId, abilityId: charged, startAt: NOW - 200, endAt: NOW + 1800, mobile: false },
    });
    const at = (now: number) => {
      const slots = barLayout(state, now);
      return { own: slots.find((s) => s.abilityId === charged)!, other: slots.find((s) => s.abilityId !== charged && CONTENT.abilities[s.abilityId]!.onCycle)! };
    };
    const during = at(NOW), after = at(NOW + 900);
    expect(during.own.state).toBe("CASTING");
    expect([during.other.state, during.other.sweep]).toEqual(["WAITING", 0.8]);
    expect([after.own.state, after.other.state, after.other.sweep]).toEqual(["CASTING", "READY", 0]);
  });

  test("a Focus cost above the Focus it would fire on reads short; Focus regained by then does not", () => {
    const bar = kitOf(smg.id);
    const index = find(bar, (id) => costOf(CONTENT.abilities[id]!, "FOCUS") > 0);
    const cost = costOf(CONTENT.abilities[bar[index]!]!, "FOCUS");
    const focus = (value: number, regenPerSecond = 0) => ({ value, max: 100, regenPerSecond, asOf: NOW - 1000 });
    expect(barLayout(combat(bar, { meters: { FOCUS: focus(cost - 1) } }), NOW)[index]!.short).toBe(true);
    expect(barLayout(combat(bar, { meters: { FOCUS: focus(cost - 1, 5) } }), NOW)[index]!.short).toBe(false);
  });

  test("range warnings use strict start range, ignore self abilities and clear without an attackable target", () => {
    const base = resolveKit("BREAKWATER_ROCKET_LAUNCHER");
    const state = combat(base.abilities.map(({ id }) => id));
    const range = 30, kit = { ...base, range }, target = rangeTarget(range + RADIUS + 0.4);
    const at = (aim: Entity | undefined = target) => barLayout(state, NOW, kit, position, aim);
    expect(at().every(slot => !slot.outOfRange)).toBe(true);
    target.motion.position[0] += 0.01;
    target.motion.velocity[0] = 4;
    expect(at().map(slot => slot.outOfRange)).toEqual([true, true, false]);
    expect(at({ ...target, kind: "NPC" }).every(slot => !slot.outOfRange)).toBe(true);
    expect(at({ ...target, kind: "ENEMY", defeated: true }).every(slot => !slot.outOfRange)).toBe(true);
    expect(barLayout(state, NOW, kit, position).every(slot => !slot.outOfRange)).toBe(true);
    target.motion.position[0] = range - 1;
    expect(at().every(slot => !slot.outOfRange)).toBe(true);
  });
});

const ability = (id: string): BarEntry => ({ kind: "ABILITY", id });
const item = (id: string): BarEntry => ({ kind: "ITEM", id });
const JOLT = "SHIELD_JOLT", TONIC = "QUICKWIRE_TONIC";

describe("the bar's arrangement", () => {
  test("the kit fills row 1 in order; the player's places win; a swap moves both; another kit's places fall away", () => {
    const kit = kitOf("FOUNDRY_HAND_CANNON");
    const fresh = arrangeBar(kit, null);
    expect(fresh.length).toBe(BAR_SLOTS);
    expect(fresh.slice(0, kit.length)).toEqual(kit.map(ability));
    expect(fresh.slice(kit.length).every(entry => entry === null)).toBe(true);
    const moved = moveEntry(fresh, 0, BAR_ROW + 2);
    expect(moved[BAR_ROW + 2]).toEqual(ability(kit[0]!));
    expect(moved[0]).toBeNull();
    expect(arrangeBar(kit, moved)).toEqual(moved);
    // Unknown ids and malformed entries fall away when read; another kit's abilities when arranged.
    const stranger = Object.keys(CONTENT.abilities).find(id => !kit.includes(id))!;
    const stored = parseBarSlots([ability(stranger), ability("MISSING"), item("FOUNDRY_HAND_CANNON"), "PUNCH", ...Array(BAR_SLOTS - 4).fill(null)]);
    expect(stored?.slice(0, 4)).toEqual([ability(stranger), null, null, null]);
    expect(arrangeBar(kit, stored)).toEqual(fresh);
    // A bar saved with another slot count keeps every place it has; only a stored value that isn't a list is no bar.
    expect(parseBarSlots([null, ability(kit[0]!)])).toEqual([null, ability(kit[0]!), ...Array(BAR_SLOTS - 2).fill(null)]);
    expect(parseBarSlots([...moved, ability(kit[1]!)])).toEqual(moved);
    expect(parseBarSlots({ 0: ability(kit[0]!) })).toBeNull();
  });

  test("a consumable takes one slot; an ability it lands on moves aside; dragged off, a consumable leaves and an ability stays", () => {
    const kit = kitOf("FOUNDRY_HAND_CANNON");
    const fresh = arrangeBar(kit, null), items = (slots: BarSlots) => slots.filter(entry => entry?.kind === "ITEM");
    const jolt = placeItem(fresh, JOLT, kit.length)!;
    expect(jolt[kit.length]).toEqual(item(JOLT));
    expect(arrangeBar(kit, jolt)).toEqual(jolt);
    // The same consumable dropped again moves rather than copies.
    const moved = placeItem(jolt, JOLT, BAR_ROW)!;
    expect([items(moved), moved[BAR_ROW]]).toEqual([[item(JOLT)], item(JOLT)]);
    // Onto an ability: the ability takes the slot the consumable left, else the first free one.
    const swapped = placeItem(moved, JOLT, 0)!;
    expect([swapped[0], swapped[BAR_ROW]]).toEqual([item(JOLT), ability(kit[0]!)]);
    const pushed = placeItem(fresh, TONIC, 0)!;
    expect([pushed[0], pushed[kit.length]]).toEqual([item(TONIC), ability(kit[0]!)]);
    // Onto another consumable: that one leaves the bar.
    expect(items(placeItem(jolt, TONIC, kit.length)!)).toEqual([item(TONIC)]);
    expect(removeItem(jolt, kit.length)).toEqual(fresh);
    expect(removeItem(jolt, 0)).toEqual(jolt);
  });

  test("a consumable on the bar counts every stack of it in the bags and uses the first", () => {
    const stacks = [null, { instanceId: "a", itemId: JOLT, count: 2 }, { instanceId: "b", itemId: TONIC, count: 1 }, { instanceId: "c", itemId: JOLT, count: 3 }];
    expect(barItem(JOLT, stacks)).toEqual({ stack: stacks[1]!, count: 5 });
    expect(barItem("ENERGY_JOLT", stacks)).toEqual({ stack: null, count: 0 });
  });
});
