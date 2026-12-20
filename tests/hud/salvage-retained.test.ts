import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { pageTimeouts, takeDom } from "../harness/dom";

pageTimeouts();

let page: Page;
beforeAll(async () => {
  const built = await Bun.build({ entrypoints: ["tests/hud/flight.fixture.ts"], target: "browser", format: "esm" });
  if (!built.success) throw new Error(built.logs.join("\n"));
  const script = await built.outputs.find(output => output.kind === "entry-point")!.text();
  const css = (await Promise.all(built.outputs.filter(output => output.path.endsWith(".css")).map(output => output.text()))).join("\n");
  page = await takeDom();
  // The browser loads this runtime-built blob URL in its own realm; a static test-runner import cannot exercise its DOM.
  await page.goto("data:text/html,<div id='flight'></div>");
  await page.evaluate(`(async () => {
    document.documentElement.style.setProperty('--font', 'sans-serif');
    document.head.append(Object.assign(document.createElement('style'), { textContent: ${JSON.stringify(css)} }));
    const url = URL.createObjectURL(new Blob([${JSON.stringify(script)}], { type: "text/javascript" }));
    try { window.flightHudFixture = await import(url); }
    finally { URL.revokeObjectURL(url); }
  })()`);
});
afterAll(async () => { await page?.close(); });

test("Warp owns the interact prompt over transport, stays attemptable while refused, and uses the rebound interact key", async () => {
  const result = await page.evaluate<{
    states: { text: string; unavailable: string; key: string; visible: boolean; enabled: boolean }[];
    attempts: number; hidden: boolean; travellingHidden: boolean;
  }>(`(() => {
    const layer = document.querySelector('#flight');
    const defaults = flightHudFixture.defaultBindings();
    flightHudFixture.setBindings(flightHudFixture.rebind(defaults, 'interact', 0, 'KeyG').bindings);
    let attempts = 0;
    const hud = flightHudFixture.createFlightHud(layer, { interact() { attempts++; } });
    const frame = { speed: 150, topSpeed: 150, throttle: 1, travel: null,
      heading: 90, pitch: 0, referenceUp: [0, 1, 0], markers: [], impact: 0, dock: null };
    const prompt = () => layer.querySelector('.sh-prompts button');
    const dock = stopped => ({ name: 'Faraday Station', stopped, beam: null });
    const states = [];
    try {
      for (const change of [
        { dock: dock(false) },
        { dock: dock(true) },
        { warp: { text: 'Warp to Mars', ready: false } },
        { warp: { text: 'Warp to Mars', ready: true } },
        { warp: { text: 'Warp to Mars', ready: false }, dock: dock(true) },
      ]) {
        hud.update({ ...frame, ...change });
        const button = prompt();
        button.click();
        states.push({ text: button.textContent, unavailable: button.getAttribute('aria-disabled'), key: button.querySelector('kbd').textContent,
          visible: !button.hidden, enabled: !button.disabled });
      }
      hud.update({ ...frame, warp: { text: 'Warp to Mars', ready: true }, travel: 'WARP' });
      const travellingHidden = prompt().hidden;
      hud.update(frame);
      return { states, attempts, hidden: prompt().hidden, travellingHidden };
    } finally { hud.dispose(); flightHudFixture.setBindings(defaults); }
  })()`);
  expect(result.states.map(state => state.unavailable)).toEqual(["true", "false", "true", "false", "true"]);
  expect(result.states.map(state => state.text.slice(1))).toEqual(["Faraday Station Transporter", "Faraday Station Transporter", "Warp to Mars", "Warp to Mars", "Warp to Mars"]);
  expect(result.states.every(state => state.key === "G" && state.visible && state.enabled)).toBe(true);
  expect(result.attempts).toBe(5);
  expect(result.hidden).toBe(true);
  expect(result.travellingHidden).toBe(true);
});

test("a shown helm prompt survives a document-wide key hint refresh", async () => {
  const result = await page.evaluate<{ before: string[]; after: string[] }>(`(() => {
    const hud = flightHudFixture.createFlightHud(document.querySelector('#flight'), { interact() {} });
    try {
      hud.update({ speed: 0, topSpeed: 150, throttle: 0, travel: null, heading: 90, pitch: 0,
        referenceUp: [0, 1, 0], markers: [], impact: 0, dock: { name: 'Faraday', stopped: true, beam: null } });
      const button = document.querySelector('.sh-prompts button');
      const before = [...button.children].map(child => child.tagName + ':' + child.textContent);
      flightHudFixture.refreshKeyHints();
      return { before, after: [...button.children].map(child => child.tagName + ':' + child.textContent) };
    } finally { hud.dispose(); }
  })()`);
  expect(result.before[0]).toBe("KBD:F");
  expect(result.after).toEqual(result.before);
});

test("transporter remembers selection, blocks unavailable beams and clears stale destinations on close", async () => {
  const result = await page.evaluate<{
    sent: string[]; pendingSent: number; blocked: string | null; stale: boolean; closed: boolean;
  }>(`(() => {
    const sent = [];
    let pendingSent = 0;
    const panel = new flightHudFixture.TransporterPanel(destination => sent.push(destination.id), () => panel.setOpen(false), () => {}, () => 'parity-captain');
    document.body.append(panel.root);
    const ship = { kind: 'SHIP', id: 'parity-ship', name: 'Your Ship', hull: 'KINGFISHER' };
    const pads = [
      { kind: 'PAD', id: 'parity-pad-first', zoneId: 'parity-zone', name: 'Arrivals' },
      { kind: 'PAD', id: 'parity-pad-last', zoneId: 'parity-zone', name: 'Workshop' },
    ];
    try {
      for (const destinations of [[ship], pads]) {
        panel.setOpen(true);
        panel.update({ destinations, blocked: null });
        if (destinations.length === 1) panel.tiles.beam(() => {});
        else {
          panel.root.querySelectorAll('.destination-tile')[1].click();
          panel.message('command_result', { ack: sent.length, status: 'APPLIED' });
          panel.tiles.beam(() => {});
          pendingSent = sent.length;
          panel.message('player_placed', {});
          panel.tiles.beam(() => {});
        }
        panel.message('player_placed', {});
      }
      panel.update({ destinations: pads, blocked: 'NOT_DOCKED' });
      const blocked = panel.root.querySelector('.destination-tile').getAttribute('aria-disabled');
      panel.root.querySelector('.destination-tile').click();
      panel.tiles.beam(() => {});
      const close = panel.root.querySelector('button.close');
      close.click();
      const closed = !panel.open;
      panel.update({ destinations: pads, blocked: null });
      panel.setOpen(true);
      const stale = panel.tiles.preferred !== null || !!panel.root.querySelector('.destination-tile');
      return { sent, pendingSent, blocked, stale, closed };
    } finally { panel.root.remove(); }
  })()`);
  expect(result.sent).toEqual(["parity-ship", "parity-pad-last", "parity-pad-last"]);
  expect(result.pendingSent).toBe(2);
  expect(result.blocked).toBe("true");
  expect(result.stale).toBe(false);
  expect(result.closed).toBe(true);
});

test.each(["WAYPOINT", "HOSTILE"] as const)("%s eligible offscreen glyphs retain natural overlap at their bearing", async kind => {
  const result = await page.evaluate<{ count: number; coincident: boolean; captions: number; truthful: boolean; visible: boolean; objectiveCaption: boolean; panelInvariant: boolean }>(`(() => {
    const layer = document.querySelector('#flight');
    const hud = flightHudFixture.createFlightHud(layer, { interact() {} });
    const aim = { x: innerWidth * 2, y: innerHeight / 2 };
    const marker = { name: 'Nearby contact', kind: ${JSON.stringify(kind)}, distance: 1500,
      x: innerWidth - 44, y: innerHeight / 2, onScreen: false, angle: Math.PI / 2,
      edgeAim: aim, angleFromCentre: 1, known: true };
    const frame = { speed: 0, topSpeed: 150, throttle: 0, travel: null,
      heading: 90, pitch: 0, referenceUp: [0, 1, 0], impact: 0, dock: null,
      markers: Array.from({ length: 24 }, (_, i) => ({ ...marker, id: 'edge-' + i, name: i === 0 ? 'Tracked objective' : marker.name, destination: i === 0 })) };
    const panel = document.createElement('div');
    panel.setAttribute('data-hud-region', '');
    panel.style.cssText = 'position:fixed;inset:0;z-index:3;background:black';
    try {
      hud.update(frame);
      const arrows = [...document.querySelectorAll('.sh-marker.edge')];
      const boxes = arrows.map(node => node.querySelector('.sh-marker-glyph').getBoundingClientRect());
      document.body.append(panel);
      hud.update(frame);
      const panelInvariant = arrows.every((node, i) => {
        const box = node.querySelector('.sh-marker-glyph').getBoundingClientRect();
        return !node.hidden && box.x === boxes[i].x && box.y === boxes[i].y;
      });
      return { count: arrows.length, panelInvariant,
        coincident: boxes.slice(1).every(box => box.x === boxes[1].x && box.y === boxes[1].y),
        captions: arrows.filter(node => !node.querySelector('.sh-marker-name').hidden && !node.querySelector('.sh-marker-distance').hidden).length,
        visible: boxes.every(b => b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight),
        truthful: arrows.every((node, i) => {
          const box = boxes[i], x = box.left + box.width / 2, y = box.top + box.height / 2;
          return Math.abs(parseFloat(node.style.getPropertyValue('--angle')) - Math.atan2(aim.x - x, y - aim.y)) < .00001;
        }),
        objectiveCaption: arrows.some(node => { const name = node.querySelector('.sh-marker-name'); return name.textContent === 'Tracked objective' && !name.hidden; }) };
    } finally { panel.remove(); hud.dispose(); }
  })()`);
  expect(result).toEqual({ count: 24, coincident: true, captions: 24,
    truthful: true, visible: true, objectiveCaption: true, panelInvariant: true });
});

test.each(["RESOURCE", "HOSTILE"] as const)("%s on screen wears a nameplate over its top that selection never moves, a speck its symbol, and offscreen its bearing", async kind => {
  const result = await page.evaluate<{ clear: boolean; plate: boolean; ranged: boolean; held: boolean; speck: boolean; edge: boolean;
    targetSpeck: boolean; edgePlate: boolean; fighting: boolean }>(`(() => {
    const hud = flightHudFixture.createFlightHud(document.querySelector('#flight'), { interact() {} });
    const marker = { id: 'target', name: 'Target', kind: '${kind}', distance: 100,
      x: 400, y: 300, onScreen: true, angle: 0, angleFromCentre: 0, known: true,
      selected: false, questRelevant: true, extent: 40, vital: { kind: '${kind === "RESOURCE" ? "health" : "shields"}', share: .6 } };
    const frame = { speed: 0, topSpeed: 150, throttle: 0, travel: null,
      heading: 90, pitch: 0, referenceUp: [0, 1, 0], markers: [marker], impact: 0, dock: null };
    try {
      hud.update(frame);
      const node = document.querySelector('.sh-marker'), glyph = node.querySelector('.sh-marker-glyph');
      const badge = node.querySelector('.sh-marker-quest'), title = node.querySelector('.sh-marker-name');
      const distance = node.querySelector('.sh-marker-distance'), bar = node.querySelector('.sh-marker-vital');
      const stack = node.querySelector('.sh-marker-plate');
      // Nothing on the body: no symbol, and a click there finds no marker.
      const clear = !glyph.checkVisibility() && hud.pickMarker(marker.x, marker.y) === null;
      // Its name and bar stack above its frame (1.25 × its half-size), the quest badge beside the name.
      const top = marker.y - marker.extent * 1.25, plateBottom = stack.getBoundingClientRect().bottom;
      const box = title.getBoundingClientRect();
      const plate = [badge, title, bar].every(part => part.checkVisibility() && part.getBoundingClientRect().bottom <= top) && plateBottom <= top
        && box.bottom < bar.getBoundingClientRect().top && parseFloat(bar.style.getPropertyValue('--fill')) === 0.6
        && hud.pickMarker(box.left + box.width / 2, box.top + box.height / 2)?.id === marker.id;
      // Its distance only where range matters: an enemy's or a ship's always, a rock's once targeted.
      const idle = distance.checkVisibility();
      // Selected, it grows about its foot: the plate's bottom stays put while its name rises.
      hud.update({ ...frame, markers: [{ ...marker, selected: true, targeted: true }] });
      const ranged = idle === ('${kind}' !== 'RESOURCE') && distance.checkVisibility();
      const held = Math.abs(stack.getBoundingClientRect().bottom - plateBottom) < .5 && title.getBoundingClientRect().top < box.top;
      hud.update({ ...frame, markers: [{ ...marker, extent: 2 }] });
      const speck = glyph.checkVisibility() && hud.pickMarker(marker.x, marker.y)?.id === marker.id;
      // The target's corners mark a speck; its symbol would only crowd them.
      hud.update({ ...frame, markers: [{ ...marker, extent: 2, selected: true, targeted: true }] });
      const targetSpeck = !glyph.checkVisibility();
      hud.update({ ...frame, markers: [{ ...marker, onScreen: false, extent: undefined }] });
      const kindMark = node.querySelector('.sh-kind-mark'), pointer = node.querySelector('.emblem-pointer');
      const edge = glyph.checkVisibility() && kindMark.checkVisibility() && pointer.checkVisibility() && badge.checkVisibility();
      // The target off the left edge keeps its plate, inward of one corner pointing out; no symbol, no arrowhead.
      const off = { ...marker, onScreen: false, extent: undefined, selected: true, targeted: true, angle: -Math.PI / 2, edgeAim: { x: -4000, y: 300 } };
      hud.update({ ...frame, markers: [off] });
      const corner = node.querySelector('.sh-edge-corner').getBoundingClientRect();
      const edgePlate = !kindMark.checkVisibility() && !pointer.checkVisibility() && corner.width > 0
        && [title, bar, distance].every(part => part.checkVisibility() && part.getBoundingClientRect().left > corner.right);
      // An enemy fighting you, off the screen: its arrow in its stance and its name and distance, no symbol.
      hud.update({ ...frame, markers: [{ ...marker, onScreen: false, extent: undefined, fighting: true }] });
      const fighting = '${kind}' !== 'HOSTILE' || !kindMark.checkVisibility() && pointer.checkVisibility() && title.checkVisibility() && distance.checkVisibility();
      return { clear, plate, ranged, held, speck, edge, targetSpeck, edgePlate, fighting };
    } finally { hud.dispose(); }
  })()`);
  expect(result).toEqual({ clear: true, plate: true, ranged: true, held: true, speck: true, edge: true, targetSpeck: true, edgePlate: true, fighting: true });
});
