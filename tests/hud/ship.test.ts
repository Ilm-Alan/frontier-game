import { afterAll, beforeAll, expect, test } from "bun:test";
import { launchFit, type Fit } from "./fit";
import { pageTimeouts } from "../harness/dom";

pageTimeouts();

let fit: Fit;
beforeAll(async () => { fit = await launchFit(); });
afterAll(async () => { await fit?.page.close(); fit?.server.stop(true); });

test("the Ship window lists every hull by model, owned bright and the rest greyed, previews a row in its showcase, flies it at Fly, and strips the ladders with their tiers", async () => {
  await fit.page.setViewport({ width: 1920, height: 1080, dpr: 1 });
  await fit.reload();
  const result = await fit.page.evaluate<Record<string, unknown>>(`(() => {
    const gallery = window.frontierGallery, checks = {};
    gallery.render('ship', 'ZONE'); gallery.settle();
    const panel = document.querySelector('.ship-panel'), slot = kind => panel.querySelector('.ship-slot[data-kind="' + kind + '"]');
    const row = id => panel.querySelector('.ship-row[data-hull="' + id + '"]');
    const tip = kind => {
      slot(kind).dispatchEvent(new MouseEvent('mouseenter')); gallery.settle();
      const text = [document.querySelector('#shared-tooltip:not([hidden])')?.textContent ?? ''];
      slot(kind).dispatchEvent(new MouseEvent('mouseleave'));
      return text;
    };
    checks.kinds = [...panel.querySelectorAll('.ship-slot')].map(el => el.dataset.kind).sort();
    checks.tiers = Object.fromEntries(checks.kinds.map(kind => [kind, slot(kind).dataset.tier + ':' + slot(kind).querySelector('.ship-slot-tier').textContent]));
    checks.stock = [...panel.querySelectorAll('.ship-slot[data-stock]')].map(el => el.dataset.kind).sort();
    checks.locked = [...panel.querySelectorAll('.ship-slot[data-locked]')].map(el => el.dataset.kind).sort();
    checks.speedTip = tip('SPEED');
    checks.cabinTip = tip('CABIN');
    checks.scoopTip = tip('SCOOP');
    const modules = () => ['MODULE_1', 'MODULE_2', 'MODULE_3'].map(kind => tip(kind)[0]);
    checks.flownModules = modules();
    checks.groups = [...panel.querySelectorAll('.ship-model-group')].map(g => g.querySelector('.ship-model-name').textContent + ':' + g.querySelectorAll('.ship-row').length);
    checks.owned = [...panel.querySelectorAll('.ship-row[data-owned]')].length;
    checks.rows = panel.querySelectorAll('.ship-row').length;
    checks.found = panel.querySelector('.ship-found').textContent;
    checks.greyed = getComputedStyle(row('JACKPOT').querySelector('.painting, .stand-in')).filter.includes('grayscale');
    checks.flagged = [...panel.querySelectorAll('.ship-row[data-flying]')].map(el => el.dataset.hull);
    const shown = () => panel.querySelector('.ship-hero').dataset.hull, fly = panel.querySelector('.ship-fly');
    checks.start = shown() + '|' + fly.hidden;
    checks.unclipped = [...panel.querySelectorAll('.ship-row-name')].every(el => el.scrollWidth <= el.clientWidth && getComputedStyle(el).textOverflow !== 'ellipsis');
    const showcase = panel.querySelector('.ship-showcase').getBoundingClientRect(), upgrades = panel.querySelector('.ship-upgrades').getBoundingClientRect();
    checks.panels = upgrades.top >= showcase.bottom + 4 && !panel.querySelector('.ship-showcase .ship-slot');
    const journal = panel.querySelector('.ship-journal').getBoundingClientRect(), frame = panel.getBoundingClientRect();
    checks.evenEdges = Math.abs((journal.left - frame.left) - (frame.right - journal.right)) < 1;
    const height = panel.getBoundingClientRect().height;
    gallery.commands.length = 0;
    row('JACKPOT').click(); gallery.settle();
    checks.previewModules = modules();
    checks.unownedPreview = shown() + '|' + fly.hidden;
    row('BRASS_TIDE_VOYAGER').click(); gallery.settle();
    checks.preview = shown() + '|' + fly.hidden;
    const f = fly.getBoundingClientRect(), stage = panel.querySelector('.ship-showcase').getBoundingClientRect();
    checks.flyOver = f.right <= stage.right && f.bottom <= stage.bottom && f.left > stage.left + stage.width / 2 && f.top > stage.top + stage.height / 2;
    checks.previewSent = gallery.commands.length;
    checks.stillFlown = panel.querySelector('.ship-row[data-flying]').dataset.hull;
    panel.querySelector('.ship-fly').click(); gallery.settle();
    checks.hullSent = JSON.stringify(gallery.commands);
    checks.flying = panel.querySelector('.ship-row[data-flying]').dataset.hull;
    checks.flownShown = shown() + '|' + fly.hidden;
    checks.sameSize = panel.getBoundingClientRect().height === height;
    return checks;
  })()`);
  expect(result).toMatchObject({
    stock: ["ARMOR", "MINING", "RANGE"], locked: ["MISSILES", "MODULE_1", "MODULE_2", "MODULE_3"],
    kinds: ["ACCEL", "ARMOR", "BRAKES", "CABIN", "DAMAGE", "FIRE_RATE", "MINING", "MISSILES", "MODULE_1", "MODULE_2", "MODULE_3", "RANGE", "SCOOP", "SHIELDS", "SPEED", "WARP"],
    tiers: { DAMAGE: "2:2", FIRE_RATE: "1:1", SHIELDS: "1:1", ARMOR: "0:", RANGE: "0:", SPEED: "3:3", ACCEL: "2:2", BRAKES: "1:1",
      WARP: "1:1", MINING: "0:", SCOOP: "2:2", CABIN: "1:1", MISSILES: "0:", MODULE_1: "0:", MODULE_2: "0:", MODULE_3: "0:" },
    groups: ["Wayfarer:6", "Voyager:3", "Pioneer:3", "Pathfinder:3"],
    owned: 8, rows: 15, found: "8 / 15", greyed: true,
    flagged: ["ORCHARD_PIONEER"], start: "ORCHARD_PIONEER|true", unclipped: true, panels: true, evenEdges: true,
    unownedPreview: "JACKPOT|true",
    preview: "BRASS_TIDE_VOYAGER|false", flyOver: true, previewSent: 0, stillFlown: "ORCHARD_PIONEER",
    hullSent: JSON.stringify([{ op: "exterior_apply", d: { hullId: "BRASS_TIDE_VOYAGER" } }]),
    flying: "BRASS_TIDE_VOYAGER", flownShown: "BRASS_TIDE_VOYAGER|true",
    sameSize: true,
  });
  const tips = result as { speedTip: string[]; cabinTip: string[]; scoopTip: string[] };
  expect(tips.speedTip.join(" | ")).toContain("Tier 3 of 6");
  expect(tips.speedTip.join(" | ")).toContain("Next: 225m/s");
  expect(tips.cabinTip.join(" | ")).toContain("Next: 5 rooms");
  // At the top of its ladder: its tier says so, with no next.
  expect(tips.scoopTip.join(" | ")).toMatch(/Tier (\d+) of \1/);
  expect(tips.scoopTip.join(" | ")).not.toContain("Next");
  // The module slots are named for the shown hull's abilities, slot by slot, and follow a previewed hull.
  const { flownModules, previewModules } = result as { flownModules: string[]; previewModules: string[] };
  expect(flownModules).toEqual([expect.stringMatching(/^Field Repair/), expect.stringMatching(/^Open Hail/), expect.stringMatching(/^Bulkhead/)]);
  expect(previewModules).toEqual([expect.stringMatching(/^Electronics Jammer/), expect.stringMatching(/^Field Repair/), expect.stringMatching(/^Ion Snare/)]);
});

test("the Ship and character windows stand the same size in build mode as out of it: the catalog right of the band takes none of their row", async () => {
  await fit.page.setViewport({ width: 1512, height: 862, dpr: 1 });
  await fit.reload();
  const sizes = await fit.page.evaluate<Record<string, string[]>>(`(() => {
    const gallery = window.frontierGallery, sizes = {};
    for (const fixture of ['fit-inventory', 'fit-decor']) {
      gallery.render(fixture, 'INTERIOR'); gallery.settle();
      sizes[fixture] = ['ship', 'character'].map(id => {
        const panel = document.querySelector('.' + id + '-panel');
        if (panel.hidden) document.querySelector('[data-button="' + id + '"]').click();
        gallery.settle();
        const box = panel.getBoundingClientRect();
        document.querySelector('[data-button="' + id + '"]').click(); gallery.settle();
        return Math.round(box.width) + 'x' + Math.round(box.height);
      });
    }
    sizes.building = [String(!document.querySelector('.build-catalog').hidden)];
    return sizes;
  })()`);
  expect(sizes.building).toEqual(["true"]);
  expect(sizes["fit-decor"]).toEqual(sizes["fit-inventory"]!);
});
