import { expect, test } from "bun:test";
import { serveHud } from "./fit";
import { PAGE_WAIT_MS, pageTimeouts, takeDom } from "../harness/dom";

pageTimeouts();

test("the log-out countdown follows the server's events, on foot and at the helm, and ends the session when it runs out", async () => {
  const server = await serveHud("src/client/hud/index.ts", "logoutHud");
  const page = await takeDom();
  try {
    await page.setViewport({ width: 1280, height: 900, dpr: 1 });
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.waitFor("!!window.logoutHud", PAGE_WAIT_MS);
    type Shown = { visible: boolean; title: string; fill: number };
    const result = await page.evaluate<{
      refused: string[]; sentFirst: string[]; talk: { before: string | null; after: string | null; ended: number };
      started: Shown; ticked: Shown; escaped: boolean; sentCancels: string[]; cancelled: Shown; menu: boolean[];
      helm: Shown; reset: Shown; resetMenu: boolean[];
      ready: { ends: number; shown: Shown; menu: boolean[] };
      offline: { sent: string[]; ends: number; feedback: string[] };
      windows: { before: boolean[]; after: boolean[] };
    }>(`(async () => {
      let serverNow = 1000;
      const sent = [], feedback = [], menu = [];
      let ends = 0, offline = false;
      const self = { id: 'captain', name: 'Captain', kind: 'PLAYER', motion: { position: [0, 0, 0] }, asOf: 1000 };
      const merchant = { id: 'vendor-npc', name: 'Merchant', kind: 'NPC', npcId: 'MERCHANT', motion: { position: [1, 0, 0] }, asOf: 1000 };
      const character = {
        id: self.id, name: 'Captain', level: 6, xp: 0, xpToNext: 100, credits: 0,
        bags: [null, null, null, null], slots: Array.from({ length: 16 }, () => null),
        equipment: { MATRIX: null, PLATING: null, DAMPENER: null, CONDUIT: null, STABILISER: null, RELAY: null, OPTICS: null,
          COOLANT: null, CAPACITOR: null, REACTOR: null, SERVOS: null, GYRO: null, MOD_1: null, MOD_2: null, MOD_3: null, MOD_4: null },
        weapon: null, quests: [], completedQuestIds: [], buyback: [], discoveries: [], padIds: [], cooldowns: {}, buffs: [], shipId: "ship-fixture",
        unlocks: { HULL: [], ROOM: [], UPGRADE: [], DECOR: [], MOOD: [] }, music: { unlocked: [] },
      };
      const hud = window.logoutHud.mountHud(document.querySelector('#hud'), {
        // The Progress book's own query, asked at entry, is no part of logging out.
        send(op) { if (op !== 'completion_open') sent.push(op); return sent.length; }, offline: () => offline,
        now: () => serverNow, selfId: () => self.id,
        entity: id => [self, merchant].find(entity => entity.id === id), entities: () => [self, merchant],
        position: () => [0, 0, 0], heading: () => 0, cameraYaw: () => 0, floatAnchor: () => false,
        notice() {}, feedback: text => feedback.push(text), cue() {}, focus() {}, targetChanged() {}, panelShown() {}, rowBlocked() {},
        unitMenu() {}, travel() {}, prepareTravel() {}, prefetchDecor() {},
        logoutRunning: running => menu.push(running), logoutReady: () => { ends++; },
      }, { interactOnTarget: false, autoLoot: false, centredFrames: false });
      const enter = scene => {
        hud.message('session_ready', { player: self, zone: { zoneId: 'ELLIS_YARD', character } });
        hud.show(scene);
      };
      const settle = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const shown = async () => {
        hud.frame(performance.now());
        await settle();
        const panel = document.querySelector('.logout-countdown');
        return { visible: panel.checkVisibility({ checkVisibilityCSS: true }), title: panel.querySelector('h2').textContent,
          fill: Number(panel.querySelector('.fill').style.getPropertyValue('--fill')) };
      };
      enter('ZONE');

      // The menu's button asks; a fight refuses it on Feedback.
      hud.logoutToggle();
      const sentFirst = [...sent];
      hud.message('command_result', { ack: 1, status: 'REJECTED', reason: 'IN_COMBAT' });

      // Beginning to leave closes the open conversation's window and tells the server it ended.
      hud.message('vendor_open', { talk: 'talk-1', vendorId: 'VENDOR', npcId: 'MERCHANT', stock: [] });
      const talkingBefore = hud.talkingTo();
      hud.message('logout', { endsAt: 11_000 });
      const talk = { before: talkingBefore, after: hud.talkingTo(), ended: sent.filter(op => op === 'talk_end').length };
      const started = await shown();
      serverNow = 4500;
      const ticked = await shown();

      // While it runs the same button, the panel's Cancel and Esc all ask to cancel, never to start again.
      hud.logoutToggle();
      document.querySelector('.logout-countdown button').click();
      const escaped = hud.stopActivity();
      const sentCancels = sent.filter(op => op === 'logout_cancel');
      hud.message('logout', { endsAt: null });
      const cancelled = await shown();
      const menuAfterCancel = [...menu];

      // At the helm it shows too, and a new snapshot ends it.
      enter('HELM');
      serverNow = 5000;
      hud.message('logout', { endsAt: 10_000 });
      const helm = await shown();
      enter('HELM');
      const reset = await shown();
      const resetMenu = [...menu];

      // Running out ends the session once, and clears the panel.
      hud.message('logout', { endsAt: 8000 });
      serverNow = 8000;
      hud.message('logout_ready', {});
      const final = await shown();

      // The session ends with windows open: logging back in finds none of them.
      enter('ZONE');
      hud.toggle('character');
      hud.toggle('bags');
      const windowsOpen = () => ['.character-panel', '.bags-panel'].map(s => document.querySelector(s).checkVisibility());
      const before = windowsOpen();
      hud.show(null);
      enter('ZONE');
      await settle();
      const windowsAfter = windowsOpen();

      // With the connection lost there is no countdown to ask for: Log out ends the session at once, unsaid.
      offline = true;
      const [sentBefore, endsBefore, feedbackBefore] = [sent.length, ends, feedback.length];
      hud.logoutToggle();
      const offlineLogout = { sent: sent.slice(sentBefore), ends: ends - endsBefore, feedback: feedback.slice(feedbackBefore) };
      return { refused: feedback.slice(0, feedbackBefore), sentFirst, talk, started, ticked, escaped, sentCancels, cancelled, menu: menuAfterCancel,
        helm, reset, resetMenu, ready: { ends: endsBefore, shown: final, menu: [...menu] }, windows: { before, after: windowsAfter }, offline: offlineLogout };
    })()`);
    expect(result.sentFirst).toEqual(["logout_start"]);
    expect(result.refused).toEqual(["You can't log out while in combat"]);
    expect(result.talk).toEqual({ before: "vendor-npc", after: null, ended: 1 });
    expect(result.started).toMatchObject({ visible: true, title: "Logging out in 10s", fill: 1 });
    expect(result.ticked.visible).toBe(true);
    expect(result.ticked.title).toBe("Logging out in 7s");
    expect(result.ticked.fill).toBeCloseTo(0.65, 2);
    expect(result.escaped).toBe(true);
    expect(result.sentCancels).toEqual(["logout_cancel", "logout_cancel", "logout_cancel"]);
    expect(result.cancelled.visible).toBe(false);
    expect(result.menu).toEqual([true, false]);
    expect(result.helm).toMatchObject({ visible: true, title: "Logging out in 5s" });
    expect(result.reset.visible).toBe(false);
    expect(result.resetMenu).toEqual([true, false, true, false]);
    expect(result.ready.ends).toBe(1);
    expect(result.ready.shown.visible).toBe(false);
    expect(result.ready.menu).toEqual([true, false, true, false, true, false]);
    expect(result.windows).toEqual({ before: [true, true], after: [false, false] });
    expect(result.offline).toEqual({ sent: [], ends: 1, feedback: [] });
    expect(page.problems).toEqual([]);
  } finally {
    await page.close();
    server.stop(true);
  }
});
