import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { PAGE_WAIT_MS, pageTimeouts, takeDom } from "../harness/dom";
import { serveHud } from "./fit";

pageTimeouts();

let page: Page, port: number, stop: (() => void) | undefined;
beforeAll(async () => {
  const server = await serveHud("tests/hud/auto-attack.fixture.ts");
  port = server.port!;
  stop = () => server.stop(true);
  page = await takeDom();
  await page.setViewport({ width: 1280, height: 900, dpr: 1 });
});
afterAll(async () => {
  await page?.close();
  stop?.();
});

/** A freshly loaded document: the HUD installs window listeners and module state that outlive its root. */
async function loadHud() {
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitFor("!!window.groundAutoFixture", PAGE_WAIT_MS);
  await page.evaluate("localStorage.clear()");
  page.problems.length = 0;
}
async function withHud(run: (page: Page) => Promise<void>) {
  await loadHud();
  await run(page);
  expect(page.problems).toEqual([]);
}

type Intent = { op: string; d: { on: boolean; targetId: string | null } };
const autoIntent = (on: boolean, targetId: string | null): Intent => ({ op: "auto", d: { on, targetId } });

test("launcher presses honor Energy, channel cancellation, isolation cancellation and directional root escape", () => withHud(async page => {
  const result = await page.evaluate<{
    commands: { op: string; d: unknown }[]; channel: string | null;
  }>(`(() => {
    const f = window.groundLauncherFixture();
    f.hud.select('enemy-a');
    const status = id => ({ id, abilityId: id, sourceId: 'captain', startAt: 1000, endsAt: 7000 });
    f.update({ meters: { ENERGY: { value: 60, max: 1000, regenPerSecond: 0, asOf: 1000 } }, statuses: [status('OVERDRIVE')] });
    f.press('EXPLOSIVE_ROCKET');
    f.update({ statuses: [], cast: { actionId: 'r', abilityId: 'UPKEEP', channel: true, startAt: 1000, endAt: 6000, mobile: false } });
    const channel = [...document.querySelectorAll('.cast-bar')].find(bar => !bar.closest('.logout-countdown')).dataset.kind;
    f.press('EXPLOSIVE_ROCKET');
    f.ack(f.commands.length);
    f.update({ cast: null, statuses: [status('ISOLATION_FIELD')], cooldowns: { ISOLATION_FIELD: { startAt: 1000, endsAt: 121000 } } });
    f.press('CRYO_BURST');
    f.press('ISOLATION_FIELD');
    f.update({ statuses: [status('ROOTED')] });
    f.press('PHASE_SHIFT');
    f.update({ statuses: [status('STASIS')] });
    f.press('PHASE_SHIFT');
    return { commands: f.commands.map(({ op, d }) => ({ op, d })), channel };
  })()`);
  expect(result.channel).toBe("channel");
  expect(result.commands).toEqual([
    { op: "cast", d: { abilityId: "EXPLOSIVE_ROCKET", targetId: "enemy-a" } },
    { op: "cast", d: { abilityId: "ISOLATION_FIELD", targetId: null } },
    { op: "cast", d: { abilityId: "PHASE_SHIFT", targetId: null, direction: [-1, 0, 0] } },
  ]);
}), 30_000);

test("moving refuses charges before sending, but permits instant abilities, live Hot Launch and a press the server holds", () => withHud(async page => {
  const result = await page.evaluate<{ moving: string[]; stopped: string[]; expiredHotLaunch: string[] }>(`(() => {
    const f = window.groundLauncherFixture();
    f.hud.select('enemy-a');
    f.move(true);
    // Each accepted press is answered before the next, as the server's own cooldown and Cycle would let it.
    const press = id => { const sent = f.commands.length; f.press(id); if (f.commands.length > sent) f.ack(f.commands.length); };
    press('EXPLOSIVE_ROCKET');
    f.hud.click('enemy-a', 'INTERACT', false);
    f.ack(f.commands.length);
    press('STASIS');
    press('CRYO_BURST');
    press('UPKEEP');
    f.update({ statuses: [{ id: 'HOT_LAUNCH', sourceId: 'captain', startAt: 0, endsAt: 1100 }] });
    press('EXPLOSIVE_ROCKET');
    press('STASIS');
    const casts = () => f.commands.filter(c => c.op === 'cast').map(c => c.d.abilityId);
    const moving = casts();
    f.commands.length = 0;
    // Held a moment for the Cycle, the press is the server's to judge when it begins (Hot Launch ends first), not refused here.
    f.update({ cycle: { startAt: 1000, endsAt: 1200 } });
    press('EXPLOSIVE_ROCKET');
    const expiredHotLaunch = casts();
    f.commands.length = 0;
    f.move(false);
    f.update({ statuses: [], cycle: { startAt: 0, endsAt: 0 } });
    press('EXPLOSIVE_ROCKET');
    press('STASIS');
    return { moving, stopped: casts(), expiredHotLaunch };
  })()`);
  expect(result).toEqual({
    moving: ["CRYO_BURST", "UPKEEP", "EXPLOSIVE_ROCKET"],
    stopped: ["EXPLOSIVE_ROCKET", "STASIS"],
    expiredHotLaunch: ["EXPLOSIVE_ROCKET"],
  });
}), 30_000);

test("manual preflight and range warnings agree at each weapon's reach plus the body's radius", () => withHud(async page => {
  // The smallest and largest bodies, at different weapons' reaches: the boundary is reach plus the body's radius.
  for (const [weapon, abilityId, label, reach, body, enemyId, radius] of [
    ["BAYWARD_PULSE_GUN", "POWER_BURST", "Power Burst", 20, "TRAINING", undefined, 0.4],
    ["BREAKWATER_ROCKET_LAUNCHER", "EXPLOSIVE_ROCKET", "Explosive Rocket", 40, "ENEMY", "INDUSTRIAL_CUTTER", 1.1],
  ] as const) {
    const name = `${weapon} against ${enemyId ?? body}`;
    await loadHud();
    const result = await page.evaluate<{
      outsideWarning: boolean; boundaryWarning: boolean; commands: { op: string; d: unknown }[];
    }>(`(() => {
      const f = window.groundAutoFixture(5, ${JSON.stringify(weapon)});
      const target = f.entities.get('enemy-a');
      target.kind = ${JSON.stringify(body)};
      target.enemyId = ${JSON.stringify(enemyId) ?? "undefined"};
      const boundary = ${reach + 0.35 + radius};
      target.motion.position = [0, 0, -boundary - 0.001];
      f.hud.select(target.id);
      f.update({});
      const tile = document.querySelector(${JSON.stringify(`.tile[data-name="${label}"]`)});
      const outsideWarning = tile.hasAttribute('data-out-of-range');
      f.press(${JSON.stringify(abilityId)});
      target.motion.position[2] = -boundary;
      f.update({});
      const boundaryWarning = tile.hasAttribute('data-out-of-range');
      f.press(${JSON.stringify(abilityId)});
      return { outsideWarning, boundaryWarning, commands: f.commands.map(({ op, d }) => ({ op, d })) };
    })()`);
    expect(result.outsideWarning, name).toBe(true);
    expect(result.boundaryWarning, name).toBe(false);
    expect(result.commands, name).toEqual([{ op: "cast", d: { abilityId, targetId: "enemy-a" } }]);
  }
}), 60_000);

test("a press at an enemy is judged where the screen drew it, and the command says when", () => withHud(async page => {
  const result = await page.evaluate<{ drawnInRange: { op: string; d: unknown }[]; drawnOutOfRange: { op: string; d: unknown }[] }>(`(() => {
    const boundary = 20 + 0.35 + 0.4;
    const stand = z => ({ position: [0, 0, z], velocity: [0, 0, 0], orientation: [0, 0, 0, 1], acceleration: [0, 0, 0], angularVelocity: [0, 0, 0], locomotion: 'GROUNDED' });
    const press = (newest, drawn) => {
      const f = window.groundAutoFixture(5, 'BAYWARD_PULSE_GUN');
      const target = f.entities.get('enemy-a');
      target.kind = 'TRAINING';
      target.motion = stand(-newest);
      f.drawn.set(target.id, { at: 640, motion: stand(-drawn) });
      f.hud.select(target.id);
      f.update({});
      f.press('POWER_BURST');
      return f.commands.map(({ op, d }) => ({ op, d }));
    };
    // The newest sample is past the reach but the screen drew it inside; and the reverse.
    return { drawnInRange: press(boundary + 3, boundary), drawnOutOfRange: press(boundary - 3, boundary + 0.001) };
  })()`);
  expect(result.drawnInRange).toEqual([{ op: "cast", d: { abilityId: "POWER_BURST", targetId: "enemy-a", seenAt: 640 } }]);
  expect(result.drawnOutOfRange).toEqual([]);
}), 30_000);

test("ground work objects keep hover and use without selecting or interrupting auto", () => withHud(async page => {
  const result = await page.evaluate<{ selected: (string | null)[]; hover: string; commands: { op: string; d: unknown }[] }>(`(() => {
    const f = window.groundAutoFixture();
    const selected = [];
    for (const kind of ['OBJECT', 'CHEST', 'PAD']) {
      // The pad stands out of reach: a pad click in reach works it like the interact key, which is not this case.
      f.entities.set(kind, { ...f.entities.get('captain'), id: kind, kind, name: kind,
        objectId: 'registry', chestId: 'chest', tag: { loot: true, quest: false },
        ...(kind === 'PAD' ? { motion: { ...f.entities.get('captain').motion, position: [1000, 0, 0] } } : {}) });
      f.hud.select(kind);
      f.hud.click(kind, 'TARGET', false);
      selected.push(f.hud.target());
    }
    f.hud.eligibleObjectives().push({ id: 'fixture:registry', kind: 'OBJECTIVE', label: 'Ship Registry',
      position: [0, 0, 0], targetIds: ['registry'], tracked: true });
    const hover = f.hud.hover('OBJECT');
    f.hud.select('enemy-a'); f.start(); f.publish('enemy-a'); f.ack(2);
    for (const kind of ['OBJECT', 'CHEST', 'PAD']) {
      f.hud.select(kind);
      f.hud.click(kind, 'INTERACT', false);
      f.hud.click(kind, 'TARGET', false);
      selected.push(f.hud.target());
    }
    return { selected, hover, commands: f.commands.map(({ op, d }) => ({ op, d })) };
  })()`);
  expect(result.selected).toEqual([null, null, null, "enemy-a", "enemy-a", "enemy-a"]);
  expect(result.hover).toBe("use-far");
  expect(result.commands).toEqual([
    { op: "interact", d: { entityId: "CHEST" } },
    autoIntent(true, "enemy-a"),
    { op: "interact", d: { entityId: "OBJECT" } },
    { op: "interact", d: { entityId: "OBJECT" } },
    { op: "interact", d: { entityId: "CHEST" } },
    { op: "interact", d: { entityId: "CHEST" } },
  ]);
}), 30_000);

test("opening a chest shows its progress bar on the press, and a refusal takes it away", () => withHud(async page => {
  const result = await page.evaluate<Record<string, unknown>>(`(() => {
    const f = window.groundAutoFixture();
    f.entities.set('CHEST', { ...f.entities.get('captain'), id: 'CHEST', kind: 'CHEST', name: 'Chest', chestId: 'chest', tag: { loot: true, quest: false } });
    const bar = () => [...document.querySelectorAll('.cast-bar')].find(bar => !bar.closest('.logout-countdown'));
    const shown = () => { f.hud.frame(performance.now()); return { visible: !bar().hidden, label: bar().querySelector('.cast-name')?.textContent }; };
    f.hud.click('CHEST', 'INTERACT', false);
    const pressed = shown();
    f.hud.message('command_result', { ack: f.commands.length, status: 'REJECTED', reason: 'OUT_OF_RANGE' });
    return { pressed, refused: shown() };
  })()`);
  expect(result).toEqual({ pressed: { visible: true, label: "Opening" }, refused: { visible: false, label: "Opening" } });
}), 30_000);

test("NPC clicks select before talking, honor the live target setting, and retain selection after refusal", () => withHud(async page => {
  const result = await page.evaluate<{ setting: boolean; role: string; selected: string | null; commands: { op: string; d: unknown }[] }[]>(`(() => {
    const f = window.groundAutoFixture();
    const npc = { ...f.entities.get('captain'), id: 'npc', kind: 'NPC', npcId: 'MARA', name: 'Mara',
      motion: { ...f.entities.get('captain').motion, position: [1000, 0, 0] } };
    f.entities.set(npc.id, npc);
    const results = [];
    for (const setting of [false, true]) for (const role of ['TARGET', 'INTERACT']) {
      f.settings.interactOnTarget = setting;
      f.hud.select('enemy-a');
      const start = f.commands.length;
      f.hud.click(npc.id, role, false);
      const commands = f.commands.slice(start);
      for (const command of commands)
        f.hud.message('command_result', { ack: command.seq, status: 'REJECTED', reason: 'OUT_OF_RANGE' });
      results.push({ setting, role, selected: f.hud.target(), commands: commands.map(({ op, d }) => ({ op, d })) });
    }
    return results;
  })()`);
  for (const { setting, role, selected, commands } of result) {
    expect(selected).toBe("npc");
    expect(commands).toEqual(setting || role === "INTERACT" ? [{ op: "interact", d: { entityId: "npc" } }] : []);
  }
}), 30_000);

test("right-click presses the first non-auto ability and preserves normal resource and cooldown validation", () => withHud(async page => {
  const result = await page.evaluate<{ selected: string | null; commands: { op: string; d: unknown }[] }>(`(() => {
    const f = window.groundAutoFixture(5, 'BREAKWATER_ROCKET_LAUNCHER');
    f.hud.click('enemy-a', 'TARGET', false);
    f.hud.click('enemy-a', 'INTERACT', false);
    f.update({ cooldowns: { EXPLOSIVE_ROCKET: { startAt: 1000, endsAt: 10000 } } });
    f.hud.click('enemy-b', 'INTERACT', false);
    f.update({ cooldowns: {}, meters: { ENERGY: { value: 0, max: 1000, regenPerSecond: 0, asOf: 1000 } } });
    f.hud.click('enemy-c', 'INTERACT', false);
    return { selected: f.hud.target(), commands: f.commands.map(({ op, d }) => ({ op, d })) };
  })()`);
  expect(result.selected).toBe("enemy-c");
  expect(result.commands).toEqual([{ op: "cast", d: { abilityId: "EXPLOSIVE_ROCKET", targetId: "enemy-a" } }]);
}), 30_000);

test("right-click auto presses start at the new target: selecting it stops the running auto first, repeating on the same target does not", () => withHud(async page => {
  const result = await page.evaluate<Intent[]>(`(() => {
    const f = window.groundAutoFixture();
    f.hud.click('enemy-a', 'INTERACT', false);
    f.hud.click('enemy-a', 'INTERACT', false);
    f.hud.click('enemy-b', 'INTERACT', false);
    return f.commands.map(({ op, d }) => ({ op, d }));
  })()`);
  expect(result).toEqual([autoIntent(true, "enemy-a"), autoIntent(true, "enemy-a"), autoIntent(false, null), autoIntent(true, "enemy-b")]);
}), 30_000);

test("right-click follows the visible reordered first slot rather than the kit's auto", () => withHud(async page => {
  const result = await page.evaluate<{ op: string; d: unknown }[]>(`(() => {
    const f = window.groundAutoFixture(5, 'BAYWARD_PULSE_GUN', 'POWER_BURST');
    f.hud.click('enemy-a', 'INTERACT', false);
    f.ack(1);
    f.start();
    return f.commands.map(({ op, d }) => ({ op, d }));
  })()`);
  expect(result).toEqual([
    { op: "cast", d: { abilityId: "POWER_BURST", targetId: "enemy-a" } },
    { op: "cast", d: { abilityId: "POWER_BURST", targetId: "enemy-a" } },
  ]);
}), 30_000);

test("a press shows its cast and a refusal takes it back", () => withHud(async page => {
  const result = await page.evaluate<Record<string, unknown>>(`(() => {
    const f = window.groundLauncherFixture();
    const bar = () => ![...document.querySelectorAll('.cast-bar')].find(bar => !bar.closest('.logout-countdown')).hidden;
    const tile = () => !!document.querySelector('.tile[data-state="casting"]');
    f.hud.select('enemy-a');
    f.press('EXPLOSIVE_ROCKET');
    f.hud.frame(performance.now());
    const casting = { bar: bar(), tile: tile() };
    f.hud.message('command_result', { ack: f.commands.length, status: 'REJECTED', reason: 'OUT_OF_RANGE' });
    f.hud.frame(performance.now());
    return { casting, refused: { bar: bar(), tile: tile() } };
  })()`);
  expect(result).toEqual({ casting: { bar: true, tile: true }, refused: { bar: false, tile: false } });
}), 30_000);

test("an auto start shows firing on the frame, and a refusal takes it back", () => withHud(async page => {
  const result = await page.evaluate<Record<string, string | undefined>>(`(() => {
    const f = window.groundAutoFixture();
    f.hud.select('enemy-a');
    f.start();
    f.hud.frame(performance.now());
    const firing = f.button().dataset.state;
    f.hud.message('command_result', { ack: f.commands.length, status: 'REJECTED', reason: 'NO_TARGET' });
    f.hud.frame(performance.now());
    return { firing, refused: f.button().dataset.state };
  })()`);
  expect(result).toEqual({ firing: "firing", refused: "ready" });
}), 30_000);

/** What a right click on `enemy-b`, and the first ability's key with that enemy aimed at (selected, for an ability that takes one), each leave: the commands sent and the target. */
const aimed = (first: string | null, running: boolean, how: "click" | "key") => `(() => {
  const f = ${first === "ISOLATION_FIELD" ? "window.groundLauncherFixture('ISOLATION_FIELD')" : first ? `window.groundAutoFixture(5, 'BAYWARD_PULSE_GUN', '${first}')` : "window.groundAutoFixture()"};
  ${running ? "f.hud.select('enemy-a'); f.hud.action('ability1', true); f.publish('enemy-a'); f.ack(1);" : ""}
  ${how === "click" ? "f.hud.click('enemy-b', 'INTERACT', false);" : `${first === "ISOLATION_FIELD" ? "" : "f.hud.select('enemy-b');"} f.hud.action('ability1', true);`}
  return { target: f.hud.target(), commands: f.commands.map(({ op, d }) => ({ op, d })) };
})()`;

for (const [first, running] of [[null, true], ["POWER_BURST", false], ["ISOLATION_FIELD", false]] as const) {
  test(`right-click on an enemy is the first ability's key aimed at it (${first ?? "the auto"}, auto ${running ? "running at another" : "off"}): same commands, same target`, () => withHud(async page => {
    const clicked = await page.evaluate<{ target: string | null; commands: unknown[] }>(aimed(first, running, "click"));
    await loadHud();
    const keyed = await page.evaluate<{ target: string | null; commands: unknown[] }>(aimed(first, running, "key"));
    expect(clicked).toEqual(keyed);
    expect(clicked.commands.length).toBeGreaterThan(0);
    // A self ability never takes the enemy for a target, as the key never does.
    if (first === "ISOLATION_FIELD") expect(clicked.target).toBeNull();
    else expect(clicked.target).toBe("enemy-b");
  }), 30_000);
}

for (const select of ["click", "tab"] as const) {
  test(`ground selecting another target (${select}) stops a running auto; right-click then starts it there`, () => withHud(async page => {
    const result = await page.evaluate<{ selected: string | null; commands: Intent[] }>(`(() => {
      const f = window.groundAutoFixture();
      f.hud.select('enemy-a');
      f.start();
      f.publish('enemy-a'); f.ack(1);
      ${select === "click" ? "f.hud.click('enemy-b', 'TARGET', false);" : "f.hud.action('targetNext', true);"}
      f.publish(null); f.ack(2);
      f.hud.click(f.hud.target(), 'INTERACT', false);
      return { selected: f.hud.target(), commands: f.commands.map(({ op, d }) => ({ op, d })) };
    })()`);
    expect(result.selected).not.toBe("enemy-a");
    expect(result.commands).toEqual([autoIntent(true, "enemy-a"), autoIntent(false, null), autoIntent(true, result.selected)]);
  }), 30_000);
}

test("ground selecting a target with no auto running sends nothing; right-click starts it", () => withHud(async page => {
  const result = await page.evaluate<{ quiet: Intent[]; started: Intent[] }>(`(() => {
    const f = window.groundAutoFixture();
    f.hud.click('enemy-a', 'TARGET', false);
    f.hud.click('enemy-b', 'TARGET', false);
    const quiet = f.commands.map(({ op, d }) => ({ op, d }));
    f.hud.click('enemy-b', 'INTERACT', false);
    return { quiet, started: f.commands.map(({ op, d }) => ({ op, d })) };
  })()`);
  expect(result.quiet).toEqual([]);
  expect(result.started).toEqual([autoIntent(true, "enemy-b")]);
}), 30_000);

for (const clear of ["click", "escape"] as const) {
  test(`ground ${clear} stops a running auto`, () => withHud(async page => {
    const result = await page.evaluate<{ selected: string | null; commands: Intent[] }>(`(() => {
      const f = window.groundAutoFixture();
      f.hud.select('enemy-a');
      f.start();
      f.publish('enemy-a'); f.ack(1);
      ${clear === "click" ? "f.hud.click(null, 'TARGET', false);" : "f.hud.stopActivity();"}
      return { selected: f.hud.target(), commands: f.commands.map(({ op, d }) => ({ op, d })) };
    })()`);
    expect(result.selected).toBeNull();
    expect(result.commands).toEqual([autoIntent(true, "enemy-a"), autoIntent(false, null)]);
  }), 30_000);

  test(`ground ${clear} before the start acknowledgement still cancels and stays off`, () => withHud(async page => {
    const result = await page.evaluate<{ selected: string | null; commands: Intent[] }>(`(() => {
      const f = window.groundAutoFixture();
      f.hud.select('enemy-a'); f.start();
      ${clear === "click" ? "f.hud.click(null, 'TARGET', false);" : "f.hud.stopActivity();"}
      // The old start reaches the client while its cancellation is still in flight.
      f.publish('enemy-a'); f.ack(1);
      f.hud.select('enemy-b');
      f.publish(null); f.ack(2);
      f.hud.select('enemy-c');
      return { selected: f.hud.target(), commands: f.commands.map(({ op, d }) => ({ op, d })) };
    })()`);
    expect(result.selected).toBe("enemy-c");
    expect(result.commands).toEqual([autoIntent(true, "enemy-a"), autoIntent(false, null)]);
  }), 30_000);
}

test("ground a killed target is let go, lying defeated or a wreck; a living one is kept", () => withHud(async page => {
  const result = await page.evaluate<(string | null)[]>(`(() => {
    const f = window.groundAutoFixture();
    const held = [];
    const kill = (id, change) => { f.entities.set(id, { ...f.entities.get(id), ...change }); f.hud.frame(performance.now()); held.push(f.hud.target()); };
    f.hud.select('enemy-a'); kill('enemy-a', { defeated: true });
    f.hud.select('enemy-b'); kill('enemy-b', { kind: 'CORPSE' });
    f.hud.select('enemy-c'); kill('enemy-c', {});
    return held;
  })()`);
  expect(result).toEqual([null, null, "enemy-c"]);
}), 30_000);

test("ground selecting another target before the start acknowledgement stops it, and later selections stay quiet", () => withHud(async page => {
  const result = await page.evaluate<{ selected: string | null; commands: Intent[] }>(`(() => {
    const f = window.groundAutoFixture();
    f.hud.select('enemy-a'); f.start();
    f.hud.click('enemy-b', 'TARGET', false);
    f.publish('enemy-a'); f.ack(1);
    f.hud.select('enemy-c');
    return { selected: f.hud.target(), commands: f.commands.map(({ op, d }) => ({ op, d })) };
  })()`);
  expect(result.selected).toBe("enemy-c");
  expect(result.commands).toEqual([autoIntent(true, "enemy-a"), autoIntent(false, null)]);
}), 30_000);

test("ground auto button is start-only at 1000 metres", () => withHud(async page => {
  const result = await page.evaluate<{ buttonVisible: boolean; beforeAck: Intent[]; afterAck: Intent[] }>(`(async () => {
    const f = window.groundAutoFixture(1000);
    f.hud.select('enemy-a');
    const mounted = Promise.withResolvers();
    requestAnimationFrame(() => requestAnimationFrame(mounted.resolve));
    await mounted.promise;
    const button = f.button();
    const buttonVisible = button.checkVisibility();
    button.click(); button.click();
    const beforeAck = f.commands.map(({ op, d }) => ({ op, d }));
    f.publish('enemy-a'); f.ack(f.commands.at(-1).seq);
    // Both the tile and the bound key express start, never toggle-off.
    button.click(); f.start();
    return { buttonVisible, beforeAck, afterAck: f.commands.map(({ op, d }) => ({ op, d })) };
  })()`);
  expect(result.buttonVisible).toBe(true);
  expect(result.beforeAck).toEqual([autoIntent(true, "enemy-a"), autoIntent(true, "enemy-a")]);
  expect(result.afterAck).toEqual([
    autoIntent(true, "enemy-a"), autoIntent(true, "enemy-a"), autoIntent(true, "enemy-a"), autoIntent(true, "enemy-a"),
  ]);
}), 30_000);
