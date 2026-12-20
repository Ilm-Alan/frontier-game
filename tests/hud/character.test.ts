import { afterAll, beforeAll, expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { EQUIPMENT_SLOTS, MOD_SOCKETS, RATING_EFFECT } from "../../src/shared/gear";
import type { CharacterView, Stack } from "../../src/shared/protocol";
import { characterStats, itemStats, type CharacterStats } from "../../src/shared/rules";
import { powerAt } from "../../src/shared/power";
import { characterStatSources, formatStat, statSegments } from "../../src/client/hud/character";
import type { Page } from "../../tools/lib/cdp";
import { pageTimeouts, takeDom } from "../harness/dom";

pageTimeouts();

let page: Page;
beforeAll(async () => {
  const built = await Bun.build({ entrypoints: ["tests/hud/carry.fixture.ts"], target: "browser", format: "esm" });
  if (!built.success) throw new Error(built.logs.join("\n"));
  const script = await built.outputs.find(output => output.kind === "entry-point")!.text();
  page = await takeDom();
  await page.goto("data:text/html,<body></body>");
  // The runtime-built blob must load in Chrome's DOM realm, not via a static import in Bun.
  await page.evaluate(`(async () => {
    const url = URL.createObjectURL(new Blob([${JSON.stringify(script)}], { type: 'text/javascript' }));
    try { window.characterFixture = await import(url); }
    finally { URL.revokeObjectURL(url); }
  })()`);
});
afterAll(async () => { await page?.close(); });

const stack = (itemId: string): Stack => ({ instanceId: itemId, itemId, count: 1 });
const emptyEquipment = () => Object.fromEntries(EQUIPMENT_SLOTS.map(slot => [slot, null])) as CharacterView["equipment"];
/** The window's numbers in plate order: Power in points, the level's share (a tenth of level 1's base damage a point, whole) included; Impact beyond a normal hit. */
const shown = (s: CharacterStats, level: number) =>
  [Math.round(powerAt(level) / RATING_EFFECT.power) + s.powerRating, s.maxShields, s.armorReduction, s.haste, s.critChance, s.critMultiplier - 1];
/** A level 6 build exercising every source group: a weapon, mods and parts. */
const BUILD = (() => {
  const equipment = { ...emptyEquipment(), REACTOR: stack("YARDSTRIPE_REACTOR"), PLATING: stack("YARDSTRIPE_PLATING"), OPTICS: stack("SURVEYOR_OPTICS"),
    MOD_1: stack("QUICKSTART_SOLENOID"), MOD_2: stack("PULSE_RECTIFIER"), MOD_3: stack("COPPER_SHUNT") };
  const owner = { name: "Ada", level: 6, weapon: stack("WARDEN_SIDEARM"), equipment };
  const stats = characterStats(6, { item: "WARDEN_SIDEARM" }, Object.values(equipment).flatMap(s => s ? [s.itemId] : []));
  return { owner, stats };
})();

test("sources reconcile every displayed stat", () => {
  const equipment = emptyEquipment();
  for (const item of Object.values(CONTENT.items)) {
    if (item.kind === "PART" && !equipment[item.socket]) equipment[item.socket] = { instanceId: item.id, itemId: item.id, count: 1 };
  }
  const weapon = Object.values(CONTENT.items).find(item => item.kind === "WEAPON")!;
  const owner = { level: 4, weapon: { instanceId: weapon.id, itemId: weapon.id, count: 1 } as Stack, equipment };
  const stats = characterStats(owner.level, { item: weapon.id }, Object.values(equipment).flatMap(stack => stack ? [stack.itemId] : []));
  characterStatSources(owner, stats).forEach((sources, i) => expect(sources.reduce((n, source) => n + source.value, 0)).toBeCloseTo(shown(stats, owner.level)[i]!, 10));
});

test("Power is the level's whole points and each source's rating, shown and filled alike", () => {
  const { owner, stats } = BUILD;
  const power = characterStatSources(owner, stats)[0]!, base = Math.round(powerAt(6) / RATING_EFFECT.power);
  expect(power[0]).toEqual({ name: "Level", group: "level", value: base, points: base });
  expect(formatStat(0, base + stats.powerRating)).toBe(String(base + stats.powerRating));
  const weapon = power.find(source => source.slot === "WEAPON")!;
  expect([weapon.value, weapon.points]).toEqual([itemStats("WARDEN_SIDEARM").power!, itemStats("WARDEN_SIDEARM").power!]);
  expect(power.reduce((n, source) => n + source.value, 0)).toBeCloseTo(base + stats.powerRating, 9);
  expect(statSegments(power).reduce((n, points) => n + points, 0)).toBeCloseTo(base + stats.powerRating, 9);
  // Unarmed Power is the level's points alone.
  const fists = characterStatSources({ level: 6, weapon: null, equipment: emptyEquipment() }, characterStats(6, null, []))[0]!;
  expect(fists).toEqual([{ name: "Level", group: "level", value: base, points: base }]);
});

test("mod sockets reject duplicate hover and drops but allow replacement and distinct mods", async () => {
  const mods = Object.values(CONTENT.items).filter(item => item.kind === "MOD");
  expect(mods.length).toBeGreaterThan(1);
  const result = await page.evaluate<string[]>(`(() => {
    const failures = [], commands = [];
    const panel = new characterFixture.CharacterPanel({
      hover() {}, detail() {}, equip(index, slot) { commands.push(slot); }, unequip() {}, close() {}
    });
    document.body.replaceChildren(panel.root);
    const mods = ${JSON.stringify(mods)}, sockets = ${JSON.stringify(MOD_SOCKETS)};
    const equipment = Object.fromEntries(${JSON.stringify(EQUIPMENT_SLOTS)}.map(slot => [slot, null]));
    const stack = item => ({ instanceId: item.id, itemId: item.id, count: 1 });
    const owner = { name: "Ada", level: 20, weapon: null, equipment };
    for (const mod of mods) {
      owner.equipment = { ...equipment, MOD_2: stack(mod) };
      panel.update(owner);
      for (const socket of sockets) {
        panel.compare(stack(mod), true);
        const button = panel.root.querySelector('[data-slot="' + socket + '"]');
        const allowed = socket === 'MOD_2';
        if (button.hasAttribute('data-compare') !== allowed) failures.push(mod.id + ':' + socket + ':highlight');
        commands.length = 0;
        const taken = characterFixture.carryTo(button, 0, stack(mod));
        if (taken !== allowed) failures.push(mod.id + ':' + socket + ':taken');
        if (commands.length !== Number(allowed)) failures.push(mod.id + ':' + socket + ':drop');
      }
      for (const distinct of mods.filter(candidate => candidate.id !== mod.id)) {
        panel.compare(stack(distinct));
        if (panel.root.querySelectorAll('[data-compare]').length !== sockets.length)
          failures.push(mod.id + ':' + distinct.id + ':distinct');
      }
      panel.compare(stack(mod), true);
      owner.equipment = { ...equipment, MOD_3: stack(mod) };
      panel.update(owner);
      const eligible = [...panel.root.querySelectorAll('[data-compare]')].map(button => button.dataset.slot);
      if (eligible.join() !== 'MOD_3') failures.push(mod.id + ':refresh');
      panel.endDrag();
    }
    return failures;
  })()`);
  expect(result).toEqual([]);
});
