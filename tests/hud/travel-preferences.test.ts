import { expect, test } from "bun:test";
import { bundleBrowser } from "../../tools/lib/bundle";
import { PAGE_WAIT_MS, pageTimeouts, takeDom } from "../harness/dom";

pageTimeouts();

test("transporter history and quest watch reload by stable character id, not names or browser-global defaults", async () => {
  const travel = await bundleBrowser(process.cwd(), "src/client/hud/transporter.ts");
  const watch = await bundleBrowser(process.cwd(), "src/client/hud/quest-watch.ts");
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/travel.js" || path === "/watch.js") return new Response(path === "/travel.js" ? travel.js : watch.js, { headers: { "Content-Type": "text/javascript" } });
    if (path === "/favicon.ico") return new Response(null, { status: 204 });
    if (path === "/") return new Response(`<!doctype html><script type="module">
      import * as travel from '/travel.js'; import * as watch from '/watch.js';
      window.preferences = { ...travel, ...watch };
    </script>`, { headers: { "Content-Type": "text/html" } });
    return new Response(null, { status: 404 });
  } });
  const page = await takeDom();
  const url = `http://127.0.0.1:${server.port}/`;
  try {
    await page.goto(url);
    await page.waitFor("!!window.preferences", PAGE_WAIT_MS);
    const initial = await page.evaluate<{ isolated: boolean; scoped: boolean; renamed: boolean; unavailable: boolean; retained: boolean }>(`(() => {
      const p = window.preferences;
      const first = { kind: 'PAD', zoneId: 'zone-a', id: 'main', name: 'Main' };
      const chosen = { kind: 'PAD', zoneId: 'zone-a', id: 'shared-id', name: 'Workshop' };
      const otherZone = { ...chosen, zoneId: 'zone-b' };
      localStorage.setItem('frontier.beamed', JSON.stringify(['shared-id']));
      localStorage.setItem('frontier.quest-watch.ada', JSON.stringify(['work']));
      p.rememberDestination('captain-a', chosen);
      p.setQuestWatched('captain-a', 'work', false);
      const captain = { id: 'captain-a', name: 'Ada', quests: [{ questId: 'work' }] };
      captain.name = 'Renamed';
      const renamed = p.watchedQuests(captain).length === 0;
      const isolated = p.preferredDestination('captain-a', [first, chosen]) === chosen
        && p.preferredDestination('captain-b', [first, chosen]) === first
        && p.isQuestWatched('captain-b', 'work');
      const scoped = p.preferredDestination('captain-a', [first, otherZone]) === first;
      // The old per-zone default outlives the capped recent list; a guest's own ship remains its fallback.
      for (let i = 0; i < 25; i++) p.rememberDestination('captain-a', { kind: 'SHIP', id: 'ship-' + i });
      const own = { kind: 'SHIP', id: 'own', name: 'Your Ship', hull: 'KINGFISHER' };
      const retained = p.preferredDestination('captain-a', [first, chosen]) === chosen
        && p.preferredDestination('captain-a', [own, first, chosen]) === own;
      localStorage.setItem('frontier.beamed.malformed', '{');
      localStorage.setItem('frontier.quest-watch.malformed', '{}');
      const malformed = p.preferredDestination('malformed', [first, chosen]) === first && p.isQuestWatched('malformed', 'work');
      const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
      Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('storage denied'); } });
      let unavailable;
      try {
        p.rememberDestination('storage-denied', chosen);
        p.setQuestWatched('storage-denied', 'work', false);
        unavailable = malformed && p.preferredDestination('storage-denied', [first, chosen]) === chosen
          && !p.isQuestWatched('storage-denied', 'work');
      } finally { Object.defineProperty(window, 'localStorage', descriptor); }
      return { isolated, scoped, renamed, unavailable, retained };
    })()`);
    expect(initial).toEqual({ isolated: true, scoped: true, renamed: true, unavailable: true, retained: true });

    // A real page reload discards both module caches while retaining this origin's localStorage.
    await page.goto(url);
    await page.waitFor("!!window.preferences", PAGE_WAIT_MS);
    const reloaded = await page.evaluate<{ selected: string; watched: boolean; otherSelected: string; otherWatched: boolean }>(`(() => {
      const p = window.preferences;
      const destinations = [
        { kind: 'PAD', zoneId: 'zone-a', id: 'main', name: 'Main' },
        { kind: 'PAD', zoneId: 'zone-a', id: 'shared-id', name: 'Workshop' },
      ];
      return { selected: p.preferredDestination('captain-a', destinations).id, watched: p.isQuestWatched('captain-a', 'work'),
        otherSelected: p.preferredDestination('captain-b', destinations).id, otherWatched: p.isQuestWatched('captain-b', 'work') };
    })()`);
    expect(reloaded).toEqual({ selected: "shared-id", watched: false, otherSelected: "main", otherWatched: true });
    expect(page.problems).toEqual([]);
  } finally {
    await page.close();
    server.stop(true);
  }
});
