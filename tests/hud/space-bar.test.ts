import { expect, test } from "bun:test";
import { PAGE_WAIT_MS, pageTimeouts, serveFixture, takeDom } from "../harness/dom";

pageTimeouts();

type Result = {
  tiles: { label: string; key: string; count: string; sweep: string; state: string | null; ring: string; keyColor: string; animated: boolean }[];
  pressed: number[];
  tip: { lines: { text: string }[] } | null;
};

test("ship slots hide empty bindings, follow equipment changes, and retain actions, cooldowns and gun states", async () => {
  const server = await serveFixture("tests/hud/space-bar.fixture.ts");
  const page = await takeDom();
  try {
    await page.setViewport({ width: 1280, height: 900, dpr: 1 });
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.waitFor("window.spaceBarFixture", PAGE_WAIT_MS);
    await page.evaluate("window.stepBar = window.spaceBarFixture()");
    const step = (options: Record<string, unknown> = {}) => page.evaluate<Result>(`window.stepBar(${JSON.stringify(options)})`);
    const labels = (result: Result) => result.tiles.map(tile => [tile.label, tile.key]);
    expect(labels(await step())).toEqual([["Guns", "1"]]);
    const sparse = await step({ bulkhead: true, click: "Bulkhead", hover: "Bulkhead", deny: 3 });
    expect(labels(sparse)).toEqual([["Guns", "1"], ["Bulkhead", "3"]]);
    expect(sparse.pressed).toEqual([3]);
    expect(sparse.tip).not.toBeNull();
    expect(sparse.tiles[1]).toMatchObject({ count: "4", sweep: "0.1333", state: "waiting", animated: true });
    expect(labels(await step({ bulkhead: true, volley: true }))).toEqual([["Guns", "1"], ["Missile Volley", "2"], ["Bulkhead", "3"]]);
    const removed = await step({ bulkhead: true, now: 15_000 });
    expect(labels(removed)).toEqual([["Guns", "1"], ["Bulkhead", "3"]]);
    expect(removed.tiles[1]).toMatchObject({ count: "", sweep: "0.0000", state: null });
    // As on the ground, the last 1.5 s of a cooldown shows only its sweep.
    expect((await step({ bulkhead: true, now: 12_499 })).tiles[1]).toMatchObject({ count: "1.6", state: "waiting" });
    expect((await step({ bulkhead: true, now: 12_500 })).tiles[1]).toMatchObject({ count: "", sweep: "0.0500", state: "waiting" });
    await step({ bulkhead: true, hover: "Bulkhead" });
    const stock = await step({ click: "Guns" });
    expect(labels(stock)).toEqual([["Guns", "1"]]);
    expect(stock.pressed).toEqual([3, 1]);
    expect(stock.tip).toBeNull();
    // The guns tile reads as the ground's auto: the firing ring while on, whatever holds the shot; out of reach adds only the red key.
    const off = (await step({ gap: 0 })).tiles[0]!;
    expect(off.state).toBeNull();
    for (const gap of [0, 5000]) {
      const on = (await step({ gunsOn: true, gap })).tiles[0]!;
      expect(on.state).toBe("firing");
      expect(on.ring).not.toBe(off.ring);
    }
    // A key turns red, as on the ground, once the target is beyond that ability's reach (inclusive); Bulkhead has none.
    const keys = async (gap: number) => (await step({ volley: true, bulkhead: true, gap })).tiles.map(tile => tile.keyColor);
    const [within, beyond] = [await keys(1400), await keys(1401)], [plain, red] = [within[0]!, beyond[0]!];
    expect(new Set(within).size).toBe(1);
    expect(red).not.toBe(plain);
    expect(beyond).toEqual([red, red, plain]);
    expect((await step({ bulkhead: true })).tiles[1]).toMatchObject({ animated: false });
    expect((await step({ bulkhead: true, press: 3 })).tiles[1]).toMatchObject({ animated: true });
    expect(labels(await step({ bulkhead: true }))).toEqual([["Guns", "1"], ["Bulkhead", "3"]]);
    const magnitude = (result: Result) => result.tip!.lines.map(line => line.text).join("\n");
    expect(magnitude(await step({ hover: "Guns", playerLevel: 1 }))).toContain("23");
    expect(magnitude(await step({ hover: "Guns", playerLevel: 20 }))).toContain("23");
    expect(magnitude(await step({ hover: "Guns", damage: 47 }))).toContain("47");
    expect(magnitude(await step({ volley: true, hover: "Missile Volley" }))).toContain("71");
  } finally {
    await page.close();
    server.stop(true);
  }
});
