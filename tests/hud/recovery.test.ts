// The defeat screens' own key: the interact binding presses Respawn on foot and Tow home aboard a disabled ship (the
// same request the button sends), and the button names whichever key it is bound to. Coming back, by either, clears the target.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { PAGE_WAIT_MS, pageTimeouts, takeDom } from "../harness/dom";
import { serveHud } from "./fit";

pageTimeouts();

let page: Page, port: number, stop: (() => void) | undefined;
beforeAll(async () => {
  const server = await serveHud("tests/hud/recovery.fixture.ts");
  port = server.port!;
  stop = () => server.stop(true);
  page = await takeDom();
  await page.setViewport({ width: 1280, height: 900, dpr: 1 });
});
afterAll(async () => {
  await page?.close();
  stop?.();
});

async function load() {
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitFor("!!window.groundAutoFixture && !!window.rebindInteract", PAGE_WAIT_MS);
  await page.evaluate("localStorage.clear()");
  page.problems.length = 0;
}

interface Button { visible: boolean; key: string | null; disabled: boolean }

test("on foot, the interact key presses Respawn only while defeated, once, and the button shows the key", async () => {
  await load();
  const result = await page.evaluate<{ alive: boolean; sentAlive: string[]; button: Button; pressed: boolean; sent: string[]; targeted: string | null; respawned: string | null }>(`(async () => {
    const f = window.groundAutoFixture();
    const settle = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const button = () => {
      const element = document.querySelector('.defeat-panel button');
      return { visible: element.checkVisibility({ checkVisibilityCSS: true }), key: element.querySelector('kbd')?.textContent ?? null, disabled: element.disabled };
    };
    f.hud.select('enemy-a');
    const targeted = f.hud.target();
    const alive = f.hud.recover();
    const sentAlive = f.commands.map(({ op }) => op);
    f.update({ defeated: true });
    await settle();
    const shown = button();
    const pressed = f.hud.recover();
    f.hud.recover();
    const sent = f.commands.map(({ op }) => op);
    f.hud.message('player_placed', { scene: 'ZONE', frameId: 'ELLIS_YARD', entity: f.entities.get('captain'), movement: {}, reason: 'RESPAWN' });
    return { alive, sentAlive, button: shown, pressed, sent, targeted, respawned: f.hud.target() };
  })()`);
  expect(result.alive).toBe(false);
  expect(result.sentAlive).toEqual([]);
  expect(result.button).toEqual({ visible: true, key: "F", disabled: false });
  expect(result.pressed).toBe(true);
  expect(result.sent).toEqual(["respawn"]);
  expect(result.targeted).toBe("enemy-a");
  expect(result.respawned).toBeNull();
  expect(page.problems).toEqual([]);
});

for (const scene of ["HELM", "INTERIOR"] as const) {
  test(`aboard a disabled ship (${scene}), the interact key tows it home, once, and the button shows the key`, async () => {
    await load();
    const result = await page.evaluate<{ before: boolean; button: Button; pressed: boolean; sent: string[]; targeted: string | null; afterRepair: boolean; towed: string | null }>(`(async () => {
      const f = window.groundAutoFixture();
      const settle = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      f.hud.show('${scene}');
      f.hud.message('ship_state', { derelict: null });
      f.hud.frame(performance.now());
      const before = f.hud.recover();
      f.hud.message('ship_state', { derelict: performance.now() + 300000 });
      f.hud.frame(performance.now());
      await settle();
      const element = document.querySelector('.ship-loss-panel button');
      const button = { visible: element.checkVisibility({ checkVisibilityCSS: true }), key: element.querySelector('kbd')?.textContent ?? null, disabled: element.disabled };
      f.hud.select('enemy-a');
      const targeted = f.hud.target();
      const pressed = f.hud.recover();
      f.hud.recover();
      const sent = f.commands.map(({ op }) => op);
      f.hud.message('ship_state', { derelict: null });
      return { before, button, pressed, sent, targeted, afterRepair: f.hud.recover(), towed: f.hud.target() };
    })()`);
    expect(result.before).toBe(false);
    expect(result.button).toEqual({ visible: true, key: "F", disabled: false });
    expect(result.pressed).toBe(true);
    expect(result.sent).toEqual(["space_respawn"]);
    expect(result.afterRepair).toBe(false);
    expect(result.targeted).toBe("enemy-a");
    expect(result.towed).toBeNull();
    expect(page.problems).toEqual([]);
  });
}

test("a guest aboard a disabled ship is offered Leave ship, not Tow home, and the interact key leaves", async () => {
  await load();
  const result = await page.evaluate<{ label: string; key: string | null; pressed: boolean; sent: { op: string; d: unknown }[] }>(`(async () => {
    const f = window.groundAutoFixture();
    const settle = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    f.hud.message('session_ready', { player: { id: 'captain', name: 'Captain', kind: 'PLAYER' },
      space: { ship: { id: 'ship', ownerId: 'someone-else' }, state: { derelict: performance.now() + 300000 }, interior: { rooms: [] }, decor: {} } });
    f.hud.show('INTERIOR');
    f.hud.frame(performance.now());
    await settle();
    const element = document.querySelector('.ship-loss-panel button');
    const label = element.textContent, key = element.querySelector('kbd').textContent;
    const pressed = f.hud.recover();
    f.hud.recover();
    return { label, key, pressed, sent: f.commands.map(({ op, d }) => ({ op, d })) };
  })()`);
  expect(result.label).toBe("FLeave ship");
  expect(result.key).toBe("F");
  expect(result.pressed).toBe(true);
  expect(result.sent).toEqual([{ op: "ship_leave", d: {} }]);
  expect(page.problems).toEqual([]);
});
