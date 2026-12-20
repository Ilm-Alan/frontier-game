import { expect, test } from "bun:test";
import { bundleBrowser } from "../../tools/lib/bundle";
import { PAGE_WAIT_MS, pageTimeouts, takeDom } from "../harness/dom";
import { afterSettled } from "../../src/client/scenes/transition";

pageTimeouts();

// Real browser top-layer promotion and animation completion are the boundary here, not a simulated DOM's z-index.
test("the loading veil covers promoted markers and only slow, current arrivals show task progress", async () => {
  const bundle = await bundleBrowser(process.cwd(), "src/client/scenes/transition.ts");
  const css = await Bun.file("src/client/style.css").text();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    if (new URL(request.url).pathname === "/transition.js") return new Response(bundle.js, { headers: { "Content-Type": "text/javascript" } });
    return new Response(`<!doctype html><style>${css}</style>
      <div class="sh-markers" popover="manual"><span>World marker</span></div>
      <div id="transition" hidden><div class="loading-orbit" hidden><span class="orbit-trail"><span><span></span></span></span><span class="orbit-trail"><span><span></span></span></span><span class="orbit-world"></span><span class="orbit-arm"><i></i></span></div></div>
      <script type="module">import { createTransition } from '/transition.js';
      const timers = new Map(); let clock = 0, nextTimer = 0;
      window.setTimeout = (callback, delay) => { const id = ++nextTimer; timers.set(id, { at: clock + delay, callback }); return id; };
      window.clearTimeout = id => timers.delete(id);
      window.advance = ms => { clock += ms; for (const [id, timer] of timers) if (timer.at <= clock) { timers.delete(id); timer.callback(); } };
      window.veil = createTransition(document.querySelector('#transition'));
      window.bar = document.querySelector('.loading-orbit');
      window.marker = document.querySelector('.sh-markers');
      </script>`, { headers: { "Content-Type": "text/html" } });
  } });
  const page = await takeDom();
  try {
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.waitFor("!!window.veil", PAGE_WAIT_MS);
    expect(await page.evaluate(`(async () => {
      await veil.cover(0);
      marker.showPopover(); // Even a marker promoted after the veil must not leak.
      window.oldCompletion = veil.tasks(2);
      oldCompletion();
      const covered = [document.querySelector('#transition').matches(':popover-open'),
        getComputedStyle(marker.firstElementChild).visibility, bar.hidden, bar.getAttribute('data-progress')];
      await veil.reveal(0);
      return { covered, clear: [bar.hidden, getComputedStyle(marker.firstElementChild).visibility,
        document.body.hasAttribute('data-world-loading')] };
    })()`)).toEqual({ covered: [true, "hidden", true, "33"], clear: [true, "visible", false] });

    expect(await page.evaluate(`(async () => {
      await veil.cover(0);
      window.completed = veil.tasks(2);
      oldCompletion();
      const fresh = bar.getAttribute('data-progress');
      advance(1999);
      const beforeDelay = bar.hidden;
      advance(1);
      completed();
      // The orbit appears in the frame its replan commits with.
      const { promise: frame, resolve: framed } = Promise.withResolvers();
      requestAnimationFrame(framed);
      await frame;
      const slow = [bar.hidden, bar.getAttribute('data-progress'), bar.textContent];
      veil.reset();
      completed();
      await veil.cover(0);
      const unknown = bar.hasAttribute('data-progress');
      veil.reset();
      advance(2000); // A cancelled timer cannot resurrect the bar on the front door.
      return { fresh, beforeDelay, slow, unknown, cancelled: [bar.hidden, veil.covered,
        document.querySelector('#transition').matches(':popover-open'), document.body.hasAttribute('data-world-loading')] };
    })()`)).toEqual({ fresh: "0", beforeDelay: true, slow: [false, "33", ""], unknown: false, cancelled: [true, false, false, false] });

    // Boot hands its bar on: the first cover counts on it with no bar of its own and stays under boot's cover, which
    // carries that bar; the next travel is the veil's again.
    expect(await page.evaluate(`(async () => {
      const calls = [], handed = { start: () => calls.push('start'), tasks: total => { calls.push('tasks ' + total); return () => calls.push('done'); },
        finish: () => { calls.push('finish'); return Promise.resolve(); }, stop: () => calls.push('stop') };
      const veilOpen = () => document.querySelector('#transition').matches(':popover-open');
      veil.handOver(handed);
      await veil.cover(0);
      veil.tasks(1)();
      advance(2000);
      const own = [bar.hidden, veilOpen(), veil.covered];
      await veil.reveal(0);
      const revealed = [veil.covered, veilOpen()];
      await veil.cover(0);
      advance(2000);
      const { promise: frame, resolve: framed } = Promise.withResolvers();
      requestAnimationFrame(framed);
      await frame;
      const next = [calls.length, bar.hidden, veilOpen()];
      veil.reset();
      return { calls: calls.slice(0, 4), own, revealed, next };
    })()`)).toEqual({ calls: ["tasks 2", "done", "finish", "stop"], own: [true, false, true], revealed: [false, false], next: [4, false, true] });
  } finally {
    await page.close();
    server.stop(true);
  }
});

test("arrival readiness waits for rendered settlement, propagates failure, and cancels obsolete work", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
  const frames: FrameRequestCallback[] = [];
  Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: (callback: FrameRequestCallback) => frames.push(callback) });
  const frame = () => { const queued = frames.splice(0); for (const callback of queued) callback(0); };
  try {
    let settling = true, revealed = false;
    const ready = afterSettled({ get settling() { return settling; } }, () => true).then(clear => { revealed = clear; });
    frame();
    frame();
    await Promise.resolve();
    expect(revealed).toBe(false);
    settling = false;
    frame();
    await ready;
    expect(revealed).toBe(true);

    // A background refit can uncover its underlying scene between the first and second ready frames.
    // Its new lighting/upload work must settle too, rather than revealing based on the hidden scene's readiness.
    let promotedSettling = false, promotedReady = false;
    const promoted = afterSettled({ get settling() { return promotedSettling; } }, () => true).then(clear => { promotedReady = clear; });
    frame();
    promotedSettling = true;
    frame();
    await Promise.resolve();
    expect(promotedReady).toBe(false);
    promotedSettling = false;
    frame();
    await promoted;
    expect(promotedReady).toBe(true);

    // Releasing queued refits can start and finish a newer load before the older readiness callback runs.
    // Only the latest placement may reveal, even once neither placement is loading anymore.
    let placement = 1;
    const obsolete = afterSettled({ settling: false }, () => placement === 1);
    frame();
    placement = 2;
    const latest = afterSettled({ settling: false }, () => placement === 2);
    frame();
    frame();
    expect(await obsolete).toBe(false);
    expect(await latest).toBe(true);

    const failure = new Error("initial cabin bake failed");
    const failed = afterSettled({ get settling(): boolean { throw failure; } }, () => true).catch(error => error);
    frame();
    frame();
    expect(await failed).toBe(failure);

    let current = true;
    const cancelled = afterSettled({ get settling(): boolean { throw failure; } }, () => current);
    frame();
    current = false;
    frame();
    expect(await cancelled).toBe(false);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "requestAnimationFrame", descriptor);
    else Reflect.deleteProperty(globalThis, "requestAnimationFrame");
  }
});
