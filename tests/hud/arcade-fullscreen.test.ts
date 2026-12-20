import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { launchFit } from "./fit";
import { pageTimeouts } from "../harness/dom";
import type { ArcadeShow } from "../../src/client/space/arcade-stage";
import { arcadeWedgeAt, arcadeWheel } from "../../src/shared/arcade";
import { ARCADE_GAMES } from "../../content/arcade";

pageTimeouts();

let page: Page, stop: () => void;
beforeAll(async () => {
  const launched = await launchFit();
  page = launched.page;
  stop = () => launched.server.stop(true);
});
afterAll(async () => { await page?.close(); stop?.(); });

/** The surfaces a game hides (the whole button row, the System button too: Esc leaves the game), and the ones it leaves: chat and the game itself. */
const HIDDEN = [".top-left", ".hud-tracker-rail", ".xp-bar", '#buttons [data-button="menu"]', '#buttons [data-button="bags"]', '#buttons [data-button="character"]', "#world-markers"];
const LEFT = ["#chat-panel"];
const seen = () => page.evaluate<Record<string, boolean>>(`Object.fromEntries(${JSON.stringify([...HIDDEN, ...LEFT, ".arcade-stage", ".arcade-spin"])}
  .map(selector => [selector, !!document.querySelector(selector)?.checkVisibility({ visibilityProperty: true })]))`);

test("a cabinet's game plays fullscreen with only chat over it, and Esc brings every surface back", async () => {
  await page.setViewport({ width: 1920, height: 1080, dpr: 1 });
  await page.evaluate(`window.frontierGallery.configure(false, false, false);
    { const markers = document.createElement('div'); markers.id = 'world-markers'; markers.append(Object.assign(document.createElement('span'), { textContent: 'Adelinde' })); document.body.append(markers); }
    window.frontierGallery.render("arcade", "INTERIOR"); window.frontierGallery.settle();`);
  const playing = await seen();
  for (const selector of HIDDEN) expect([selector, playing[selector]]).toEqual([selector, false]);
  for (const selector of [...LEFT, ".arcade-stage", ".arcade-spin"]) expect([selector, playing[selector]]).toEqual([selector, true]);
  expect(await page.evaluate<boolean>("!!window.frontierGallery.arcade")).toBe(true);

  await page.evaluate("window.frontierGallery.back(); window.frontierGallery.settle();");
  const back = await seen();
  for (const selector of [...HIDDEN, ...LEFT]) expect([selector, back[selector]]).toEqual([selector, true]);
  expect(back[".arcade-stage"]).toBe(false);
  expect(await page.evaluate<boolean>("window.frontierGallery.arcade === null && !document.documentElement.hasAttribute('data-arcade')")).toBe(true);
});

test("a spin stops on the rock of the prize the server's answer names, and that rock is the one opened", async () => {
  await page.evaluate(`window.frontierGallery.render("arcade-prize", "INTERIOR");`);
  const show = await page.evaluate<ArcadeShow>("window.frontierGallery.arcade");
  const wheel = arcadeWheel(ARCADE_GAMES.ROCK_CRACKER!);
  // The gallery's answer names the Geode Lamp, the table's fourth prize.
  expect(arcadeWedgeAt(wheel, show.turn).prize).toBe(3);
  expect(show.opened).not.toBeNull();
  expect(wheel[show.opened!.wedge]).toBe(arcadeWedgeAt(wheel, show.turn));
  expect(await page.evaluate<string>("document.querySelector('.arcade-prize-name').textContent")).toBe("Geode Lamp");
});

test("chat names the prize the shard paid on the press only once its rock bursts, or at once when the game is left mid-spin", async () => {
  // Every Geode Lamp chat has said was received: a repeat within a few seconds adds to its line ("×2").
  const received = () => page.evaluate<number>(`[...document.querySelectorAll("#chat-messages li")]
    .reduce((sum, line) => { const said = line.textContent.match(/Received Geode Lamp(?: ×(\\d+))?\\./); return sum + (said ? Number(said[1] ?? 1) : 0); }, 0)`);
  await page.evaluate(`window.frontierGallery.render("arcade", "INTERIOR"); window.frontierGallery.settle();`);
  const before = await received();
  await page.evaluate(`{
    const gallery = window.frontierGallery;
    document.querySelector(".arcade-spin").click();
    gallery.message("item_received", { itemId: "DECOR_GEODE_LAMP", count: 1, source: "ARCADE" });
    gallery.message("command_result", { ack: gallery.sequence, status: "APPLIED",
      arcade: { game: "ROCK_CRACKER", triesLeft: 1, resetsAt: Date.now() + 3_600_000 },
      outcome: { kind: "ITEM", itemId: "DECOR_GEODE_LAMP", prize: 3 } });
  }`);
  expect(await page.evaluate<string>("window.frontierGallery.arcade.mode")).toBe("SPIN");
  expect(await received()).toBe(before);
  await page.evaluate("window.frontierGallery.back();");
  expect(await received()).toBe(before + 1);

  await page.evaluate(`window.frontierGallery.render("arcade-prize", "INTERIOR");`);
  expect(await page.evaluate<string>("document.querySelector('.arcade-prize-name').textContent")).toBe("Geode Lamp");
  expect(await received()).toBe(before + 2);
});
