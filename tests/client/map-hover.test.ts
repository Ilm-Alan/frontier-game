import { expect, test } from "bun:test";
import { PAGE_WAIT_MS, pageTimeouts, serveFixture, takeDom } from "../harness/dom";

pageTimeouts();

test("ground icon interiors and chart quest badges retain hover and destination selection", async () => {
  const server = await serveFixture("tests/client/map-hover.fixture.ts");
  const page = await takeDom();
  try {
    await page.setViewport({ width: 1024, height: 768, dpr: 1 });
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.waitFor("window.frontierReady", PAGE_WAIT_MS);
    for (const zoom of [1, 2]) {
      if (zoom === 2) await page.evaluate("document.querySelector('.map-zoom-in').click()");
      const hits = await page.evaluate<{ missed: string[]; outside: string[] }>(`(() => {
        const missed = [], outside = [];
        for (const node of document.querySelectorAll('.map-view g[data-tip]')) {
          const b = node.getBoundingClientRect();
          // Sample the center, gaps between beams, and the empty field between a gem and its ring.
          for (const x of [.1, .3, .5, .7, .9]) for (const y of [.1, .3, .5, .7, .9]) {
            const hit = document.elementFromPoint(b.left + b.width * x, b.top + b.height * y);
            if (hit?.closest('[data-tip]') !== node) missed.push(node.dataset.tip + ':' + x + ',' + y);
          }
          for (const x of [b.left - 3, b.right + 3]) {
            if (document.elementFromPoint(x, b.top + b.height / 2)?.closest('[data-tip]') === node) outside.push(node.dataset.tip);
          }
        }
        return { missed, outside };
      })()`);
      expect(hits, `zoom ${zoom}`).toEqual({ missed: [], outside: [] });
    }
    await page.evaluate("window.starMapFixture = window.mountStarMapFixture()");
    for (const id of ["KESTREL_WRECK", "GANTRY_ROCKS"]) for (const known of [false, true]) {
      await page.evaluate(`window.starMapFixture.show(${JSON.stringify(id)}, ${known})`);
      for (const zoomed of [false, true]) {
        const hit = await page.evaluate<{ missed: string[]; x: number; y: number }>(`(() => {
          const badge = document.querySelector('.sm-stop-objective:not(.sm-hidden)');
          const center = () => new DOMPoint(0, 0).matrixTransform(badge.getScreenCTM());
          if (${zoomed}) {
            const p = center();
            document.querySelector('.sm-chart').dispatchEvent(new WheelEvent('wheel',
              { clientX: p.x, clientY: p.y, deltaY: -120, bubbles: true, cancelable: true }));
          }
          const missed = [];
          for (const x of [-5, 0, 5]) for (const y of [-5, 0, 5]) {
            const p = new DOMPoint(x, y).matrixTransform(badge.getScreenCTM());
            if (document.elementFromPoint(p.x, p.y)?.closest('[data-stop]')?.getAttribute('data-stop') !== ${JSON.stringify(id)})
              missed.push(x + ',' + y);
          }
          const p = center();
          return { missed, x: p.x, y: p.y };
        })()`);
        expect(hit.missed, `${id}, known ${known}, wheel zoom ${zoomed}`).toEqual([]);
        await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: hit.x, y: hit.y });
        expect(await page.evaluate<string>("document.querySelector('.sm-stop.lit')?.getAttribute('data-stop')")).toBe(id);
        for (let click = 0; click < 2; click++) {
          await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: hit.x, y: hit.y, button: "left", buttons: 1, clickCount: 1 });
          await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: hit.x, y: hit.y, button: "left", buttons: 0, clickCount: 1 });
        }
        expect(await page.evaluate<unknown[]>("window.starMapFixture.selected.splice(0)")).toEqual([
          { kind: "WAYPOINT", waypointId: id }, null,
        ]);
      }
    }
  } finally {
    await page.close();
    server.stop(true);
  }
});
