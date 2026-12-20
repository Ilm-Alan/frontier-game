import { expect, test } from "bun:test";
import { PAGE_WAIT_MS, pageTimeouts, takeDom } from "../harness/dom";
import { serveHud } from "./fit";

pageTimeouts();

test("the interact key on a pad asks the server once; its list opens the window, a beam or a refusal leaves it shut", async () => {
  const server = await serveHud("src/client/hud/index.ts", "keyHud");
  const page = await takeDom();
  try {
    await page.setViewport({ width: 1280, height: 900, dpr: 1 });
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.waitFor("!!window.keyHud", PAGE_WAIT_MS);
    const result = await page.evaluate<{
      one: boolean; many: boolean; manyTiles: number; refused: boolean; unanswered: (string | null)[]; open: (string | null)[]; explicitPad: boolean; explicitShip: boolean;
    }>(`(() => {
      const travelled = [];
      const self = { id: 'captain', name: 'Captain', kind: 'PLAYER', motion: { position: [0, 0, 0] }, asOf: 1000 };
      const character = {
        id: self.id, name: 'Captain', level: 6, xp: 0, xpToNext: 100, credits: 0,
        bags: [null, null, null, null], slots: Array.from({ length: 16 }, () => null),
        equipment: { MATRIX: null, PLATING: null, DAMPENER: null, CONDUIT: null, STABILISER: null, RELAY: null, OPTICS: null,
          COOLANT: null, CAPACITOR: null, REACTOR: null, SERVOS: null, GYRO: null, MOD_1: null, MOD_2: null, MOD_3: null, MOD_4: null },
        weapon: null, quests: [], completedQuestIds: [], buyback: [], discoveries: [], padIds: [], cooldowns: {}, buffs: [], shipId: 'ship-fixture',
        unlocks: { HULL: [], ROOM: [], UPGRADE: [], DECOR: [], MOOD: [] }, music: { unlocked: [] },
      };
      const hud = window.keyHud.mountHud(document.querySelector('#hud'), {
        send: () => 0, offline: () => false, now: () => 1000, selfId: () => self.id,
        entity: id => id === self.id ? self : undefined, entities: () => [self],
        position: () => [0, 0, 0], heading: () => 0, cameraYaw: () => 0, floatAnchor: () => false,
        notice() {}, feedback() {}, cue() {}, focus() {}, targetChanged() {}, panelShown() {},
        unitMenu() {}, travel(destination) { travelled.push(destination ? destination.id : null); return travelled.length; }, prepareTravel() {}, prefetchDecor() {},
        logoutRunning() {}, logoutReady() {},
      }, { interactOnTarget: false, autoLoot: false, centredFrames: false });
      hud.message('session_ready', { player: self, zone: { zoneId: 'ELLIS_YARD', character } });
      hud.show('ZONE');
      const ship = { kind: 'SHIP', id: 'own-ship', name: 'Your Ship', hull: 'KINGFISHER' };
      const friend = { kind: 'SHIP', id: 'friend-ship', name: "Bo's Ship", hull: 'KINGFISHER' };
      const panel = () => !document.querySelector('.transporter-panel').hidden;
      const answer = (ack, extra = {}) => hud.message('command_result', { ack, status: 'APPLIED', ...extra });

      // One press, one request with no place chosen; a second before the answer asks nothing more.
      hud.transport();
      hud.transport();
      const unanswered = [...travelled];
      // The server beamed (nothing but the result): the window never opens.
      answer(1);
      const one = panel();

      // Several places: the answer carries the list, and the window opens on it.
      hud.transport();
      answer(2, { navigation: { blocked: null, destinations: [ship, friend] } });
      const many = panel(), manyTiles = document.querySelectorAll('.transporter-panel .destination-tile').length;
      // Open, the key goes on to the place used last (the first, here) by name.
      hud.transport();
      const open = [...travelled];
      hud.layers.find(layer => layer.open())?.back();

      // A refusal: the shell says it; the window stays shut.
      hud.transport();
      hud.message('command_result', { ack: 4, status: 'REJECTED', reason: 'IN_COMBAT' });
      const refused = !panel();
      // An answer to some other request opens nothing.
      hud.transport();
      answer(99, { navigation: { blocked: null, destinations: [ship, friend] } });
      const unrelated = panel();
      hud.message('player_placed', {});
      // Aboard, authority supplies even a single destination; the same key explicitly sends it without leaving a window.
      answer(5, { navigation: { blocked: null, destinations: [{ kind: 'PAD', id: 'YARD_BERTH_PAD', zoneId: 'ELLIS_YARD', name: 'The Berth' }] } });
      const explicitPad = travelled.at(-1) === 'YARD_BERTH_PAD' && !panel();
      hud.message('player_placed', {});
      hud.transport();
      answer(7, { navigation: { blocked: null, destinations: [ship] } });
      const explicitShip = travelled.at(-1) === ship.id && !panel();
      return { one: !one, many, manyTiles, refused: refused && !unrelated, unanswered, open, explicitPad, explicitShip };
    })()`);
    expect(result.unanswered).toEqual([null]);
    expect(result.one).toBe(true);
    expect(result.many).toBe(true);
    expect(result.manyTiles).toBe(2);
    expect(result.open).toEqual([null, null, "own-ship"]);
    expect(result.refused).toBe(true);
    expect(result.explicitPad).toBe(true);
    expect(result.explicitShip).toBe(true);
    expect(page.problems).toEqual([]);
  } finally {
    await page.close();
    server.stop(true);
  }
});
