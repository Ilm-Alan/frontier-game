import { expect, test } from "bun:test";
import { starterInterior, withOp, type ShipInterior } from "../../src/shared/interior";
import { serveHud } from "./fit";
import { PAGE_WAIT_MS, pageTimeouts, takeDom } from "../harness/dom";

pageTimeouts();

/** The starter cabin with a jukebox where the cabinet stood, playing `music`. */
function cabin(music: string): ShipInterior {
  const starter = starterInterior(), cabinet = starter.placements.find(p => p.id === "arcade")!;
  const placed = withOp(withOp(starter, { kind: "REMOVE", id: "arcade" }) as ShipInterior,
    { kind: "PLACE", placement: { ...cabinet, id: "jukebox", item: "DECOR_JUKEBOX", at: [cabinet.at[0] + 0.25, cabinet.at[1]] } }) as ShipInterior;
  return { ...placed, music } as ShipInterior;
}

test("the jukebox window: the owner picks from Area music and their tracks, the playing one marked; a guest only sees what plays", async () => {
  const server = await serveHud("src/client/hud/index.ts", "jukeboxHud");
  const page = await takeDom();
  try {
    await page.setViewport({ width: 1280, height: 900, dpr: 1 });
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.waitFor("!!window.jukeboxHud", PAGE_WAIT_MS);
    const result = await page.evaluate<{
      tracks: string[]; pressed: string[]; sent: unknown[]; marked: string[]; guestChoices: number; guestShows: string;
    }>(`(() => {
      const sent = [];
      const self = { id: 'captain', name: 'Captain', kind: 'PLAYER', motion: { position: [0, 0, 0] }, asOf: 1000 };
      const character = {
        id: self.id, name: 'Captain', level: 6, xp: 0, xpToNext: 100, credits: 0,
        bags: [null, null, null, null], slots: Array.from({ length: 16 }, () => null),
        equipment: { MATRIX: null, PLATING: null, DAMPENER: null, CONDUIT: null, STABILISER: null, RELAY: null, OPTICS: null,
          COOLANT: null, CAPACITOR: null, REACTOR: null, SERVOS: null, GYRO: null, MOD_1: null, MOD_2: null, MOD_3: null, MOD_4: null },
        weapon: null, quests: [], completedQuestIds: [], buyback: [], discoveries: [], padIds: [], cooldowns: {}, buffs: [], shipId: 'ship-1',
        unlocks: { HULL: [], ROOM: [], UPGRADE: [], DECOR: [], MOOD: [] }, music: { unlocked: ['music_station_piano', 'music_helm_drift'] },
      };
      const hud = window.jukeboxHud.mountHud(document.querySelector('#hud'), {
        send: (op, d) => { sent.push([op, d]); return sent.length; }, offline: () => false, now: () => 1000, selfId: () => self.id,
        entity: id => id === self.id ? self : undefined, entities: () => [self],
        position: () => [0, 0, 0], heading: () => 0, cameraYaw: () => 0, floatAnchor: () => false,
        notice() {}, feedback() {}, cue() {}, focus() {}, targetChanged() {}, panelShown() {},
        unitMenu() {}, travel() { return 0; }, prepareTravel() {}, prefetchDecor() {},
        logoutRunning() {}, logoutReady() {}, decorate() {}, ray: () => null,
      }, { interactOnTarget: false, autoLoot: false, centredFrames: false });
      const aboard = (ownerId, interior) => hud.message('session_ready', {
        build: 'test', serverTime: 1000, shard: { kind: 'SYSTEM', id: 'SOL', region: 'EARTH' }, scene: 'INTERIOR', frameId: 'cabin:ship-1',
        player: self, movement: { contextId: 'c', entityId: self.id, frameId: 'cabin:ship-1', motion: { position: [0, 0, 0] }, asOf: 1000 }, dev: false,
        space: { systemId: 'SOL', ship: { id: 'ship-1', name: 'Wayfarer', hull: 'KINGFISHER', ownerId, ownerName: 'Ada', cargo: null }, interior,
          state: { shipId: 'ship-1', state: { position: [0, 0, 0], velocity: [0, 0, 0], throttle: 0 }, flightPath: null, derelict: null, inCombat: false } },
      });
      const choices = () => [...document.querySelectorAll('.jukebox-panel:not([hidden]) .jukebox-choice')];
      const pressedNow = () => choices().filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.track);
      aboard(self.id, ${JSON.stringify(cabin("music_helm_drift"))});
      hud.message('character', character);
      hud.show('INTERIOR');
      hud.openJukebox();
      const tracks = choices().map(b => b.dataset.track), pressed = pressedNow();
      // Choosing another asks the server; the one playing does nothing.
      choices().find(b => b.dataset.track === 'music_helm_drift').click();
      choices().find(b => b.dataset.track === 'area').click();
      const asked = sent.filter(([op]) => op === 'interior_music');
      // The server's refit is what changes the mark.
      hud.message('ship_refit', { shipId: 'ship-1', hull: 'KINGFISHER', interior: ${JSON.stringify(cabin("music_station_piano"))} });
      const marked = pressedNow();
      // A guest at a host's jukebox: what plays, no choice.
      aboard('captain-bo', ${JSON.stringify(cabin("music_helm_drift"))});
      hud.openJukebox();
      const guestChoices = choices().length;
      const guestShows = document.querySelector('.jukebox-panel:not([hidden]) .jukebox-track')?.textContent ?? '';
      return { tracks, pressed, sent: asked, marked, guestChoices, guestShows };
    })()`);
    expect(result.tracks).toEqual(["area", "music_station_piano", "music_helm_drift"]);
    expect(result.pressed).toEqual(["music_helm_drift"]);
    expect(result.sent).toEqual([["interior_music", { trackId: null }]]);
    expect(result.marked).toEqual(["music_station_piano"]);
    expect(result.guestChoices).toBe(0);
    expect(result.guestShows.length).toBeGreaterThan(0);
    expect(page.problems).toEqual([]);
  } finally {
    await page.close();
    server.stop(true);
  }
});
