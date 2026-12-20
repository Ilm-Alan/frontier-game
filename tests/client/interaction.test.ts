import { expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { PAGE_WAIT_MS, pageTimeouts, takeDom } from "../harness/dom";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { decorItem, placementWorld, placementsWithRole, starterInterior, STARTER_ARCADE } from "../../src/shared/interior";
import { objectAt } from "../harness/zone";
import { mainPad } from "../../src/shared/pads";

pageTimeouts();

let bundle: Promise<string> | undefined;
/** Runs `run` on a page with the interaction fixture loaded; the page must end with no problem logged. */
async function withFixture(run: (page: Page) => Promise<void>) {
  const js = await (bundle ??= Bun.build({ entrypoints: ["tests/client/interaction.fixture.ts"], target: "browser" }).then(built => {
    if (!built.success) throw new AggregateError(built.logs, "Interaction fixture did not bundle");
    return built.outputs[0]!.text();
  }));
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/favicon.ico") return new Response(null, { status: 204 });
    if (path === "/fixture.js") return new Response(js, { headers: { "Content-Type": "text/javascript" } });
    if (path === "/assets/manifest.json") return Response.json({ build: "interaction-test", identity: true });
    if (path === "/assets/art.json") return Response.json({});
    if (path === "/") return new Response('<!doctype html><body><script type="module" src="/fixture.js"></script>', { headers: { "Content-Type": "text/html" } });
    return new Response(null, { status: 404 });
  } });
  const page = await takeDom();
  try {
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.waitFor("!!window.interactionFixture", PAGE_WAIT_MS);
    await run(page);
    expect(page.problems).toEqual([]);
  } finally {
    await page.close();
    server.stop(true);
  }
}

test("ground clicks suppress drags, work channels preserve heading, and cabin controls precede petting and answer a click from within their reach", async () => {
  await withFixture(async page => {
    const result = await page.evaluate<{
      channels: { kind: string; heading: number; sent: string[] }[];
      clicks: { swap: boolean; button: number; roles: string[] }[];
    }>(`(async () => {
      const { mountHud, createGroundScene, Replica, CONTENT, motionAt, yawQuat, defaultSettings, mouselook } = window.interactionFixture;
      const root = document.createElement('div'); document.body.append(root);
      const position = [0, 0, 0], heading = Math.PI;
      let seq = 0;
      const sent = [], entities = new Map();
      const self = { id: 'self', name: 'Captain', kind: 'PLAYER', motion: motionAt(position, yawQuat(heading)), asOf: 1000 };
      const hud = mountHud(root, {
        send: (op, d) => { sent.push({ op, d }); return ++seq; }, offline: () => false, now: () => 1000,
        selfId: () => self.id, entity: id => entities.get(id), entities: () => entities.values(),
        position: () => position, heading: () => heading, cameraYaw: () => 0, floatAnchor: () => false,
        moving: () => false,
        notice() {}, cue() {}, focus() {}, face() {}, targetChanged() {}, panelShown() {}, unitMenu() {}, travel() {}, prefetchDecor() {},
      }, { interactOnTarget: false, autoLoot: false, centredFrames: false });
      hud.message('session_ready', { player: self, zone: { zoneId: 'ELLIS_YARD' } });
      const canvas = document.createElement('canvas'); document.body.append(canvas);
      const replica = new Replica();
      canvas.setPointerCapture = () => {};
      const view = { clear() {}, setScene() {}, setCabin() {}, setActor() {}, setGround() {}, working() {}, pick: () => null };
      const settings = defaultSettings();
      const scene = createGroundScene({
        view, hud, replica, settings, mouselook: mouselook(), keys: new Set(), canvas, layer: root, map: {},
        send: (op, d) => { sent.push({ op, d }); return ++seq; }, now: () => 1000, paused: () => false, leaving: () => false, character: () => null,
      }, () => 'ZONE');
      const registry = CONTENT.zones.ELLIS_YARD.interactables.find(object => object.id === 'HULL_REGISTRY');
      const start = motionAt(${JSON.stringify(objectAt("HULL_REGISTRY", "ELLIS_YARD"))}, yawQuat(heading));
      scene.enter({ player: { ...self, motion: start }, movement: { motion: start, contextId: 'context', frameId: 'ELLIS_YARD' }, zone: { zoneId: 'ELLIS_YARD' } });
      scene.message('entity_enter', { ref: 1, entity: { id: 'crate', name: 'Crate', kind: 'CHEST', chestId: 'crate', motion: motionAt(registry.position), asOf: 1000 } });
      const channels = [];
      for (const kind of ['CHEST', 'INTERACT']) {
        sent.length = 0;
        scene.message('entity_update', { id: self.id, channel: { actionId: kind, kind, objectId: kind === 'CHEST' ? 'crate' : registry.id, startAt: 1000, endAt: 3000 } });
        channels.push({ kind, heading: scene.facing, sent: sent.map(command => command.op) });
      }
      const clicks = [], roles = [], originalClick = hud.click;
      hud.click = (...args) => { roles.push(args[1]); originalClick(...args); };
      const pointer = (type, button, x, buttons) => canvas.dispatchEvent(new PointerEvent(type,
        { pointerId: 1, button, buttons, clientX: x, clientY: 40 }));
      for (const swap of [false, true]) for (const button of [0, 2]) {
        settings.swapCameraControls = swap;
        roles.length = 0;
        const buttons = button === 0 ? 1 : 2;
        pointer('pointerdown', button, 40, buttons);
        pointer('pointerup', button, 40, 0);
        pointer('pointerdown', button, 40, buttons);
        pointer('pointermove', button, 60, buttons);
        pointer('pointerup', button, 60, 0);
        clicks.push({ swap, button, roles: [...roles] });
      }
      scene.dispose(); root.remove(); canvas.remove();
      return { channels, clicks };
    })()`);
    for (const channel of result.channels) {
      expect(channel.heading).toBe(Math.PI);
      expect(channel.sent).toEqual([]);
    }
    expect(result.clicks).toEqual([
      { swap: false, button: 0, roles: ["TARGET"] },
      { swap: false, button: 2, roles: ["INTERACT"] },
      { swap: true, button: 0, roles: ["TARGET"] },
      { swap: true, button: 2, roles: ["INTERACT"] },
    ]);
    const interior = starterInterior(), cabinet = interior.placements.find(placement => placement.item === STARTER_ARCADE)!, cabinetAt = placementWorld(interior, cabinet)!;
    const pieces = {
      helm: placementsWithRole(interior, "HELM")[0]!.id, pad: placementsWithRole(interior, "TRANSPORTER")[0]!.id, cabinet: cabinet.id,
      plain: interior.placements.find(placement => !decorItem(placement.item)?.role)!.id,
      front: [cabinetAt.position[0] + Math.sin(cabinetAt.yaw) * 1.1, cabinetAt.position[1], cabinetAt.position[2] + Math.cos(cabinetAt.yaw) * 1.1],
    };
    const cabin = await page.evaluate<{ actions: string[]; claims: boolean[]; prompts: (string | null)[]; clicked: string[] }>(`(() => {
      const { createGroundScene, Replica, cabinOf, motionAt, defaultSettings, mouselook } = window.interactionFixture;
      const root = document.createElement('div'), canvas = document.createElement('canvas');
      document.body.append(root, canvas);
      const replica = new Replica(), sent = [];
      let claim = null, piece = null;
      const quiet = target => new Proxy(target, { get: (object, key) => key in object ? object[key] : () => {} });
      const scene = createGroundScene({
        view: quiet({ pick: () => null, framing: () => ({ aspect: 1, bounds: [] }), render: () => [0, 0, 0],
          ray: () => ({ origin: [0, 0, 0], direction: [0, 0, 1] }), pieceOn: () => piece }),
        hud: quiet({ claimInteract: claimed => { claim = claimed; }, transport: () => sent.push('transporter'),
          openArcade: game => sent.push('arcade ' + game), warn: () => sent.push('refused'), click: () => sent.push('plain click'),
          markers: () => [], immobile: () => false, target: () => null, talkingTo: () => null }),
        replica, settings: defaultSettings(), mouselook: mouselook(), keys: new Set(), canvas, layer: root, map: {},
        send: op => { sent.push(op); return sent.length; }, now: () => 1000, paused: () => false, offline: () => false, leaving: () => false, character: () => null,
      }, () => 'INTERIOR');
      const cabin = cabinOf(${JSON.stringify(starterInterior())}), away = [cabin.pad[0], cabin.pad[1], cabin.pad[2] + 4], actions = [], claims = [], prompts = [];
      const prompt = () => { const node = root.querySelector('.cabin-prompt'); return node.hidden ? null : node.lastChild.textContent; };
      for (const { at, ownerId = 'self', petDistance = 0, derelict = null, disabledLater = false } of [
        { at: cabin.helm }, { at: cabin.pad }, { at: away },
        { at: cabin.pad, ownerId: 'other' }, { at: away, petDistance: 1.61 },
        { at: cabin.pad, derelict: 9_000, petDistance: 1.61 }, { at: cabin.helm, derelict: 9_000, petDistance: 1.61 }, { at: cabin.pad, disabledLater: true, petDistance: 1.61 },
      ]) {
        const motion = motionAt([...at]), player = { id: 'self', kind: 'PLAYER', motion, asOf: 1000 };
        scene.enter({
          player, movement: { motion, contextId: 'cabin', frameId: 'ship' },
          space: { ship: { id: 'ship', hull: ${JSON.stringify(STARTER_HULL)}, ownerId }, interior: ${JSON.stringify(starterInterior())}, decor: {},
            state: { state: { position: [0, 0, 0], velocity: [0, 0, 0] }, derelict } },
        });
        scene.message('entity_enter', { ref: 1, entity: {
          id: 'pet', kind: 'PET', motion: motionAt([at[0] + petDistance, at[1], at[2]]), asOf: 1000,
          pet: { name: 'Marshmallow' },
        } });
        if (disabledLater) scene.message('ship_state', { shipId: 'ship', derelict: 9_000 });
        scene.frame(0.016, 1000, 1000);
        claims.push(claim);
        prompts.push(prompt());
        sent.length = 0;
        scene.action('interact', true, false);
        actions.push(sent[0] ?? 'none');
      }
      // A click on a piece the key works: from within its reach it does what the key would beside it, with either button.
      const pieces = ${JSON.stringify(pieces)}, clicked = [];
      for (const { at, on, button = 0, derelict = null } of [
        { at: cabin.helm, on: pieces.helm }, { at: cabin.pad, on: pieces.helm }, { at: cabin.pad, on: pieces.pad, button: 2 },
        { at: pieces.front, on: pieces.cabinet }, { at: cabin.pad, on: pieces.cabinet }, { at: cabin.pad, on: pieces.plain },
        { at: cabin.pad, on: pieces.pad, derelict: 9_000 },
      ]) {
        const motion = motionAt([...at]), player = { id: 'self', kind: 'PLAYER', motion, asOf: 1000 };
        scene.enter({
          player, movement: { motion, contextId: 'cabin', frameId: 'ship' },
          space: { ship: { id: 'ship', hull: ${JSON.stringify(STARTER_HULL)}, ownerId: 'self' }, interior: ${JSON.stringify(starterInterior())}, decor: {},
            state: { state: { position: [0, 0, 0], velocity: [0, 0, 0] }, derelict } },
        });
        scene.frame(0.016, 1000, 1000);
        sent.length = 0;
        piece = on;
        for (const type of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, button, buttons: type === 'pointerdown' ? (button ? 2 : 1) : 0, clientX: 40, clientY: 40 }));
        clicked.push(sent[0] ?? 'none');
      }
      scene.dispose(); root.remove(); canvas.remove();
      return { actions, claims, prompts, clicked };
    })()`);
    // A derelict's pad cannot beam, so it neither shows its prompt nor claims the key from Tow home; its console still can.
    expect(cabin.actions).toEqual(['helm_take', 'transporter', 'pet_pet', 'transporter', 'none', 'none', 'helm_take', 'none']);
    expect(cabin.claims).toEqual([true, true, true, true, false, false, true, false]);
    expect(cabin.prompts).toEqual(['Fly Your Ship', 'Transporter', 'Pet Marshmallow', 'Transporter', null, null, 'Fly Your Ship', null]);
    // Out of its reach the click is refused, and a derelict's pad or any other piece is no more than the cabin's ordinary click.
    expect(cabin.clicked).toEqual(['helm_take', 'refused', 'transporter', `arcade ${decorItem(STARTER_ARCADE)!.game}`, 'refused', 'plain click', 'plain click']);
    // In build mode the key keeps its meaning: flying or beaming leaves build mode first; a doorway in reach takes it for its menu.
    const building = await page.evaluate<{ sent: string[][]; prompts: (string | null)[] }>(`(() => {
      const { createGroundScene, Replica, cabinOf, motionAt, defaultSettings, mouselook } = window.interactionFixture;
      const root = document.createElement('div'), canvas = document.createElement('canvas');
      document.body.append(root, canvas);
      const replica = new Replica(), sent = [];
      const quiet = target => new Proxy(target, { get: (object, key) => key in object ? object[key] : () => {} });
      const scene = createGroundScene({
        view: quiet({ pick: () => null, framing: () => ({ aspect: 1, bounds: [] }), render: () => [0, 0, 0] }),
        hud: quiet({ transport: () => sent.push('transporter'), building: () => true, endBuilding: () => sent.push('end building'),
          markers: () => [], immobile: () => false, target: () => null, talkingTo: () => null }),
        replica, settings: defaultSettings(), mouselook: mouselook(), keys: new Set(), canvas, layer: root, map: {},
        send: op => { sent.push(op); return sent.length; }, now: () => 1000, paused: () => false, offline: () => false, leaving: () => false, character: () => null,
      }, () => 'INTERIOR');
      const cabin = cabinOf(${JSON.stringify(starterInterior())}), log = [], prompts = [];
      const prompt = () => { const node = root.querySelector('.cabin-prompt'); return node.hidden ? null : node.lastChild.textContent; };
      for (const at of [cabin.helm, cabin.pad]) {
        const motion = motionAt([...at]), player = { id: 'self', kind: 'PLAYER', motion, asOf: 1000 };
        scene.enter({
          player, movement: { motion, contextId: 'cabin', frameId: 'ship' },
          space: { ship: { id: 'ship', hull: ${JSON.stringify(STARTER_HULL)}, ownerId: 'self' }, interior: ${JSON.stringify(starterInterior())}, decor: {},
            state: { state: { position: [0, 0, 0], velocity: [0, 0, 0] }, derelict: null } },
        });
        scene.frame(0.016, 1000, 1000);
        prompts.push(prompt());
        sent.length = 0;
        scene.action('interact', true, false);
        log.push([...sent]);
      }
      scene.dispose(); root.remove(); canvas.remove();
      return { sent: log, prompts };
    })()`);
    // In build mode the helm and the pad work as ever, leaving build mode first; no doorway ever takes the key.
    expect(building.sent).toEqual([["end building", "helm_take"], ["end building", "transporter"]]);
    expect(building.prompts).toEqual(["Fly Your Ship", "Transporter"]);
  });
});

test("ground and cabin Mouselook: the mouse steers as a held steering drag does, A and D strafe, and drags and clicks do nothing", async () => {
  await withFixture(async page => {
    const result = await page.evaluate<Record<"zone" | "cabin", { off: { turned: number; strafe: boolean }; on: { turned: number; strafe: boolean; clicks: number; strafeAfterOff: boolean }; suspended: { turned: number; strafe: boolean } }>>(`(() => {
      const { createGroundScene, Replica, motionAt, yawQuat, defaultSettings, mouselook, cabinOf } = window.interactionFixture;
      const run = (locked, inCabin, suspended = false) => {
        const root = document.createElement('div'), canvas = document.createElement('canvas');
        document.body.append(root, canvas);
        canvas.setPointerCapture = () => {};
        const keys = new Set(), look = mouselook(locked), clicks = [];
        if (suspended) look.suspend(true);
        const quiet = target => new Proxy(target, { get: (object, key) => key in object ? object[key] : () => {} });
        const scene = createGroundScene({
          view: quiet({ pick: () => 'enemy', framing: () => ({ aspect: 1, bounds: [] }), render: () => [0, 0, 0] }),
          hud: quiet({ click: (...args) => clicks.push(args), immobile: () => false, target: () => null, talkingTo: () => null, markers: () => [] }),
          replica: new Replica(), settings: defaultSettings(), mouselook: look, keys, canvas, layer: root, map: quiet({}),
          send: () => 1, now: () => 1000, paused: () => false, offline: () => false, leaving: () => false, character: () => null,
        }, () => inCabin ? 'INTERIOR' : 'ZONE');
        const cabin = cabinOf(${JSON.stringify(starterInterior())});
        const start = motionAt(inCabin ? [...cabin.pad] : [0, 0, 0], yawQuat(Math.PI)), player = { id: 'self', kind: 'PLAYER', motion: start, asOf: 1000 };
        if (inCabin) scene.enter({ player, movement: { motion: start, contextId: 'cabin', frameId: 'ship' },
          space: { ship: { id: 'ship', hull: ${JSON.stringify(STARTER_HULL)}, ownerId: 'self' }, interior: ${JSON.stringify(starterInterior())}, decor: {}, state: { state: { position: [0, 0, 0], velocity: [0, 0, 0] }, derelict: null } } });
        else scene.enter({ player, movement: { motion: start, contextId: 'context', frameId: 'ELLIS_YARD' }, zone: { zoneId: 'ELLIS_YARD' } });
        for (let i = 0; i < 5; i++) scene.frame(0.016, 1000 + i * 16, 1000);
        const facing = scene.facing;
        look.moved(60, 0, 1);
        keys.add('KeyA');
        scene.frame(0.016, 1100, 1000);
        const direction = scene.movementDirection();
        const strafe = !!direction && Math.abs(direction[0] * Math.sin(scene.facing) + direction[2] * Math.cos(scene.facing)) < 0.01;
        const pointer = (type, button, x) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, button, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: 40 }));
        pointer('pointerdown', 0, 40); pointer('pointermove', 0, 90); pointer('pointerup', 0, 90);
        // The key is still held when the player turns Mouselook off: it is a turn key again at once.
        let strafeAfterOff = strafe;
        if (locked && !suspended) { look.drop(); scene.frame(0.016, 1200, 1000); strafeAfterOff = !!scene.movementDirection(); }
        scene.dispose(); root.remove(); canvas.remove();
        return { turned: Math.abs(scene.facing - facing), strafe, clicks: clicks.length, strafeAfterOff };
      };
      return { zone: { off: run(false, false), on: run(true, false), suspended: run(true, false, true) }, cabin: { off: run(false, true), on: run(true, true), suspended: run(true, true, true) } };
    })()`);
    // Off, the mouse does nothing and A turns: no strafe. On, the same movement turns the character with the camera, and A strafes.
    for (const place of ["zone", "cabin"] as const) {
      expect(result[place].off.turned).toBeLessThan(0.01);
      expect(result[place].off.strafe).toBe(false);
      expect(result[place].on.turned).toBeGreaterThan(0.2);
      expect(result[place].on.strafe).toBe(true);
      expect(result[place].on.clicks).toBe(0);
      expect(result[place].on.strafeAfterOff).toBe(false);
      // Suspended by a window the mouse does nothing, and the turn keys still strafe.
      expect(result[place].suspended.turned).toBeLessThan(0.01);
      expect(result[place].suspended.strafe).toBe(true);
    }
  });
});

test("paused, every mouse look turns the camera and never the character, and a click does nothing", async () => {
  await withFixture(async page => {
    const result = await page.evaluate<Record<"orbit" | "steer" | "mouselook", { yaw: number; facing: number; clicks: number; resumed: number }>>(`(() => {
      const { createGroundScene, Replica, motionAt, yawQuat, defaultSettings, mouselook } = window.interactionFixture;
      const quiet = target => new Proxy(target, { get: (object, key) => key in object ? object[key] : () => {} });
      // Paused by a load or transfer.
      const run = how => {
        const root = document.createElement('div'), canvas = document.createElement('canvas');
        document.body.append(root, canvas);
        canvas.setPointerCapture = () => {};
        const look = mouselook(how === 'mouselook'), clicks = [];
        let paused = false;
        const scene = createGroundScene({
          view: quiet({ pick: () => 'enemy', framing: () => ({ aspect: 1, bounds: [] }), render: () => [0, 0, 0] }),
          hud: quiet({ click: (...args) => clicks.push(args), immobile: () => false, target: () => null, talkingTo: () => null, markers: () => [] }),
          replica: new Replica(), settings: defaultSettings(), mouselook: look, keys: new Set(), canvas, layer: root, map: quiet({}),
          send: () => 1, now: () => 1000, paused: () => paused, offline: () => false, leaving: () => false, character: () => null,
        }, () => 'ZONE');
        const start = motionAt([0, 0, 0], yawQuat(Math.PI)), player = { id: 'self', kind: 'PLAYER', motion: start, asOf: 1000 };
        scene.enter({ player, movement: { motion: start, contextId: 'context', frameId: 'ELLIS_YARD' }, zone: { zoneId: 'ELLIS_YARD' } });
        let t = 1000;
        const frame = () => scene.frame(0.016, t += 16, 1000);
        for (let i = 0; i < 5; i++) frame();
        paused = true;
        const yaw = scene.yaw, facing = scene.facing;
        // The default roles: the left button orbits, the right steers.
        const button = how === 'orbit' ? 0 : 2, buttons = button === 0 ? 1 : 2;
        const pointer = (type, x) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, button, buttons: type === 'pointerup' ? 0 : buttons, clientX: x, clientY: 40 }));
        if (how === 'mouselook') look.moved(60, 0, 1);
        else { pointer('pointerdown', 40); pointer('pointermove', 100); }
        frame();
        const turned = { yaw: Math.abs(scene.yaw - yaw), facing: Math.abs(scene.facing - facing) };
        let resumed = 0;
        // Unpaused with the steering button still held, the character turns to the camera as on a fresh press.
        if (how === 'steer') { paused = false; frame(); resumed = Math.abs(scene.facing - facing); }
        if (how !== 'mouselook') { pointer('pointerup', 100); paused = true; pointer('pointerdown', 100); pointer('pointerup', 100); }
        scene.dispose(); root.remove(); canvas.remove();
        return { ...turned, clicks: clicks.length, resumed };
      };
      return { orbit: run('orbit'), steer: run('steer'), mouselook: run('mouselook') };
    })()`);
    for (const how of ["orbit", "steer", "mouselook"] as const) {
      expect(result[how].yaw).toBeGreaterThan(0.2);
      expect(result[how].facing).toBeLessThan(0.01);
      expect(result[how].clicks).toBe(0);
    }
    expect(result.steer.resumed).toBeGreaterThan(0.2);
  });
});

test("a jump pressed just before landing jumps on touchdown; one pressed earlier in the air is dropped", async () => {
  await withFixture(async page => {
    const result = await page.evaluate<Record<string, { landed: boolean; again: boolean }>>(`(() => {
      const { createGroundScene, Replica, motionAt, yawQuat, defaultSettings, mouselook } = window.interactionFixture;
      // A standing jump at 60 fps, a second press \`early\` seconds before the first lands; whether it lands and goes again.
      const run = early => {
        const root = document.createElement('div'), canvas = document.createElement('canvas');
        document.body.append(root, canvas);
        const quiet = target => new Proxy(target, { get: (object, key) => key in object ? object[key] : () => {} });
        const scene = createGroundScene({
          view: quiet({ pick: () => null, framing: () => ({ aspect: 1, bounds: [] }), render: () => [0, 0, 0] }),
          hud: quiet({ immobile: () => false, target: () => null, talkingTo: () => null, markers: () => [] }),
          replica: new Replica(), settings: defaultSettings(), mouselook: mouselook(), keys: new Set(), canvas, layer: root, map: quiet({}),
          send: () => 1, now: () => 1000, paused: () => false, leaving: () => false, character: () => null,
        }, () => 'ZONE');
        const start = motionAt(${JSON.stringify(mainPad(CONTENT.zones.ELLIS_YARD!).position)}, yawQuat(Math.PI)), player = { id: 'self', kind: 'PLAYER', motion: start, asOf: 1000 };
        scene.enter({ player, movement: { motion: start, contextId: 'context', frameId: 'ELLIS_YARD' }, zone: { zoneId: 'ELLIS_YARD' } });
        const dt = 1 / 60, floor = scene.position[1], air = 2 * 8.5 / 20;
        let frame = 0;
        const step = () => scene.frame(dt, 1000 + frame++ * dt * 1000, 1000);
        step();
        scene.action('jump', true, false); scene.action('jump', false, false);
        for (let i = 0; i < Math.round((air - early) / dt); i++) step();
        scene.action('jump', true, false); scene.action('jump', false, false);
        let landed = false, again = false;
        for (let i = 0; i < 60; i++) {
          step();
          if (Math.abs(scene.position[1] - floor) < 1e-6) landed = true;
          else if (landed) again = true;
        }
        scene.dispose(); root.remove(); canvas.remove();
        return { landed, again };
      };
      return { buffered: run(0.1), early: run(0.3) };
    })()`);
    expect(result.buffered).toEqual({ landed: true, again: true });
    expect(result.early).toEqual({ landed: true, again: false });
  });
});
