import { expect, test } from "bun:test";
import { REACH } from "../../src/shared/reach";
import { SOL_RACES } from "../../src/shared/race";
import { SOL, SPACE_MODELS } from "../../src/shared/space";
import { createRaceHud } from "../../src/client/space/race-hud";
import { SOL_GATES, SOL_RACE_BEACONS, SOL_RACE_GUIDES } from "../../src/client/space/race";
import { createRaceClient } from "../../src/client/space/race-client";
import type { SceneContext } from "../../src/client/scenes/context";
import type { SpaceSession } from "../../src/shared/protocol";
import { add, scale, type Vec3 } from "../../src/shared/flight";
import type { Sprite } from "../../src/engine/forward";
import { raceClock } from "../../src/shared/format";

// A small DOM writer fixture; layout and sky placement are exercised by gameplay captures.
class Element {
  children: Element[] = [];
  className = "";
  classList = {
    remove: (name: string) => { this.className = this.className.split(" ").filter(value => value !== name).join(" "); },
    add: (name: string) => { this.className += ` ${name}`; },
    toggle: (name: string, on: boolean) => { if (on) this.classList.add(name); else this.classList.remove(name); },
  };
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  attributes: Record<string, string> = {};
  hidden = false;
  innerHTML = "";
  private text = "";
  get textContent() { return this.text; }
  set textContent(text: string) { this.text = text; this.children = []; }
  parent: Element | null = null;
  /** A string child is a text node, as the DOM makes one. */
  append(...nodes: (Element | string)[]) {
    for (const node of nodes) {
      const child = typeof node === "string" ? Object.assign(new Element(), { textContent: node }) : node;
      child.parent = this;
      this.children.push(child);
    }
  }
  /** The first descendant with the class named by a `.class` selector (the only kind the HUD asks of it here). */
  querySelector(selector: string): Element | null { return find(this, selector.slice(1))[0] ?? null; }
  /** The direct children with the class named by a `:scope > .class` selector (the only list the HUD asks for here). */
  querySelectorAll(selector: string): Element[] { const name = selector.split(".")[1]!; return this.children.filter(child => child.className.split(" ").includes(name)); }
  get firstElementChild(): Element | null { return this.children[0] ?? null; }
  setAttribute(name: string, value: string) {
    if (name === "hidden") this.hidden = true;
    else this.attributes[name] = value;
  }
  hasAttribute(name: string) { return name === "hidden" ? this.hidden : name in this.attributes; }
  toggleAttribute(name: string, on: boolean) {
    if (name === "hidden") this.hidden = on;
    else if (on) this.attributes[name] = "";
    else delete this.attributes[name];
    return on;
  }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; }
}
const find = (node: Element, name: string): Element[] => [
  ...(node.className.split(" ").includes(name) ? [node] : []), ...node.children.flatMap(child => find(child, name)),
];
const text = (node: Element): string => [node.textContent, ...node.children.map(text)].join(" ");
const done = { raceId: "FARADAY_LOOP", ms: 39_512, best: 39_512, medal: "GOLD" as const, credits: 100, xp: 50, bonusCredits: 70, bonusXp: 90 };
const race = SOL_RACES.get(done.raceId)!;

function fixture(run: (layer: Element) => void) {
  const saved = Object.fromEntries(["document", "window"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.assign(globalThis, {
    document: { createElement: () => new Element(), createElementNS: () => new Element() },
    window: { setTimeout: () => 0 },
  });
  try { run(new Element()); }
  finally {
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}
/**
 * The renderer's space and world as the race's rings use them, with the beacon pack's ring root: each ring a record of
 * where it stands and whether it shows. The pack answers at once (a thenable), so a ring is placed on the first frame.
 */
function ringWorld() {
  type Item = { instance: { visible: boolean; cover: number; glow: Float32Array; paint: Float32Array }; at: { position: Vec3 } };
  const items: Item[] = [];
  const loaded = { handle: { roots: new Map([[SPACE_MODELS.beacon.ring, [{ source: {} }]]]) } };
  return {
    renderer: {
      space: {
        local: (at: Vec3) => at,
        placeCopies(_mesh: unknown, at: Item["at"]) {
          const item: Item = { instance: { visible: true, cover: 1, glow: new Float32Array(3), paint: new Float32Array([1, 1, 1]) }, at };
          items.push(item);
          return [item];
        },
        move(item: Item, at: Item["at"]) { item.at = at; },
        remove() {},
      },
      world: {
        setVisible(instance: Item["instance"], on: boolean) { instance.visible = on; },
        setCover(instance: Item["instance"], cover: number) { instance.cover = cover; },
        touch() {},
      },
    },
    pack: () => ({ then: (use: (pack: typeof loaded) => void) => use(loaded) }),
    /** The centres of the rings showing. */
    shown: () => items.filter(item => item.instance.visible && item.instance.cover > 0).map(item => item.at.position),
  };
}

test("earned milestone checks follow inclusive personal-best thresholds, including lower medals", () => fixture(layer => {
  const hud = createRaceHud(layer as unknown as HTMLElement);
  for (const [best, earned] of [
    [null, []],
    [race.medals.bronze * 1000 + 1, []],
    [race.medals.bronze * 1000, ["BRONZE"]],
    [race.medals.silver * 1000 + 1, ["BRONZE"]],
    [race.medals.silver * 1000, ["SILVER", "BRONZE"]],
    [race.medals.gold * 1000 + 1, ["SILVER", "BRONZE"]],
    [race.medals.gold * 1000, ["GOLD", "SILVER", "BRONZE"]],
    [null, []],
  ] as const) {
    hud.browse(race, best);
    const targets = find(layer, "rc-target");
    expect(targets.filter(target => target.dataset.earned === "true").map(target => target.dataset.medal)).toEqual([...earned]);
    expect(targets.filter(target => find(target, "rc-target-check")[0]!.innerHTML !== "").map(target => target.dataset.medal)).toEqual([...earned]);
    expect(find(layer, "hud-panel-body")).toHaveLength(1);
    expect(find(layer, "rc-best-time")[0]!.textContent).toBe(best === null ? "-:--.---" : raceClock(best, 3));
  }
  hud.dispose();
}));

test("arming waits for a physical start crossing and finishing reports in chat without owning input", () => fixture(layer => {
  const cues: string[] = [], messages: string[] = [], rings = ringWorld();
  const ctx = {
    layer,
    renderer: { ...rings.renderer, forward: { add() {} } }, pack: rings.pack,
    size: () => ({ width: 1200, height: 800 }),
    now: () => 1200, audio: { cue(name: string) { cues.push(name); } }, send: () => 1,
    system(text: string) { messages.push(text); }, warn() {},
  } as unknown as SceneContext;
  const client = createRaceClient(ctx);
  client.enter({ bests: { [race.id]: 41_000 }, race: null } as unknown as SpaceSession);
  client.show(true);
  const gates = SOL_GATES.get(race.id)!, gate = gates[0]!;
  const discovered = new Set([SOL_RACE_GUIDES.get(race.id)!.beacon.waypointId!]);
  const frame = (offset: number, now: number, origin = gate) => {
    const ship = add(origin.position, scale(origin.normal, offset));
    client.frame({ ship, now, flying: true, hudShown: true, questRings: [], discovered,
      view: { eye: ship, rotation: [0, 0, 0, 1], fovY: 1, seconds: 0.016 } });
  };
  frame(-10, 0);
  client.message("race_armed", { raceId: race.id, gate: 0, startedAt: null, best: 41_000 });
  frame(10, 100);
  expect(rings.shown()).not.toContainEqual(gates[3]!.position);
  expect(cues).not.toContain("race_start");
  frame(10, 200);
  expect(rings.shown()).not.toContainEqual(gates[3]!.position);
  frame(-10, 1200);
  // Crossing the start moves the drawn window on: the third gate after it comes into view.
  expect(rings.shown()).toContainEqual(gates[3]!.position);
  expect(find(layer, "rc-run-clock")[0]!.textContent).toBe("0:00.50");
  expect(cues.filter(cue => cue === "race_start")).toHaveLength(1);
  client.message("race_done", { ...done, byName: null });
  expect(messages).toHaveLength(1);
  expect(messages[0]).toContain(race.name);
  expect(messages[0]).toContain("0:39.512");
  expect(messages[0]).toContain("Gold");
  expect(cues.filter(cue => cue === "race_finish")).toHaveLength(1);
  expect(client.racing).toBe(false);
  expect(client.action("interact")).toBe(false);
  expect(client.interacting).toBe(false);
  expect(find(layer, "rc-card")[0]!.hidden).toBe(true);
  frame(0, 1300, SOL_RACE_BEACONS.get(race.id)!);
  expect(find(layer, "rc-card")[0]!.hidden).toBe(false);
  expect(find(layer, "rc-best-time")[0]!.textContent).toBe("0:39.512");
  client.message("race_armed", { raceId: race.id, gate: 0, startedAt: null, best: done.best });
  client.message("race_done", { ...done, byName: "Bo" });
  expect(messages).toHaveLength(2);
  expect(messages[1]).toContain("Bo");
  expect(messages[1]).toContain(race.name);
  expect(messages[1]).toContain("0:39.51");
  expect(messages[1]).toContain("Gold");
  expect(client.racing).toBe(true);
  expect(cues.filter(cue => cue === "race_finish")).toHaveLength(2);
  const ended = new Set<string>();
  for (const reason of ["LEFT", "INTERACTION", "FLIGHT_PATH", "TIMEOUT", "DESTROYED"]) {
    client.message("race_armed", { raceId: race.id, gate: 0, startedAt: null, best: done.best });
    const count = messages.length;
    client.message("race_ended", { raceId: race.id, reason });
    // Ending it yourself needs no word; every other end says why, each differently.
    expect(messages).toHaveLength(reason === "INTERACTION" ? count : count + 1);
    if (reason !== "INTERACTION") ended.add(messages[count]!);
    expect(client.racing).toBe(false);
  }
  expect(ended.size).toBe(4);
  expect(cues.filter(cue => cue === "ui_close")).toHaveLength(5);
  client.show(false);
}));

test("a beacon's card is open exactly while in reach, and Interact there starts its race or leaves it", () => fixture(layer => {
  const commands: { op: string; d: unknown }[] = [], rings = ringWorld();
  const lamps: Vec3[] = [];
  const ctx = {
    layer,
    renderer: { ...rings.renderer, forward: { add(sprite: Sprite) {
      if (sprite.shape === "disc") lamps.push([...sprite.center] as Vec3);
    } } },
    pack: rings.pack,
    size: () => ({ width: 1200, height: 800 }),
    now: () => 2000, audio: { cue() {} },
    send(op: string, d: unknown) { commands.push({ op, d }); return commands.length; },
    system() {}, warn() {},
  } as unknown as SceneContext;
  const client = createRaceClient(ctx);
  client.enter({ bests: { [race.id]: 44_100 }, race: null } as unknown as SpaceSession);
  client.show(true);
  const gate = SOL_GATES.get(race.id)![0]!;
  const activation = SOL_RACE_BEACONS.get(race.id)!;
  const owner = [...SOL.waypoints.values()].find(waypoint => waypoint.activities.some(activity => activity.kind === "RACE" && activity.raceId === race.id))!;
  const activity = owner.activities.find(activity => activity.kind === "RACE" && activity.raceId === race.id)!;
  const discovered = new Set<string>(["GANTRY_ROCKS"]);
  const card = () => find(layer, "rc-card")[0]!;
  const sent = (op: string) => commands.filter(command => command.op === op);
  const frame = (ship: Vec3, now = 0, flying = true) => client.frame({
    ship, now, flying, hudShown: true, questRings: [], discovered,
    view: { eye: ship, rotation: [0, 0, 0, 1], fovY: 1, seconds: 0.016 },
  });
  const edge: Vec3 = [activation.position[0] + REACH.race.metres, activation.position[1], activation.position[2]];
  const past: Vec3 = [activation.position[0] + REACH.race.metres + 0.01, activation.position[1], activation.position[2]];
  frame(activation.position);
  expect(client.prompt).toBeNull();
  expect(client.interacting).toBe(false);
  expect(client.action("interact")).toBe(false);
  expect(card().hidden).toBe(true);
  expect(text(layer)).not.toContain(race.name);
  expect(commands).toEqual([]);
  discovered.add(owner.id);
  // The timed start is outside activation reach; discovering the course does not turn it into a beacon.
  frame(gate.position);
  expect(client.action("interact")).toBe(false);
  expect(card().hidden).toBe(true);
  // In reach the card and the Start prompt stand together; the card has no close of its own.
  frame(edge);
  expect(card().hidden).toBe(false);
  expect(find(card(), "close")).toEqual([]);
  expect(find(layer, "rc-best-time")[0]!.textContent).toBe("0:44.100");
  expect(client.prompt?.text).toBe(`Start ${race.name}`);
  frame(past);
  expect(card().hidden).toBe(true);
  expect(client.prompt).toBeNull();
  expect(client.action("interact")).toBe(false);
  frame(activation.position);
  expect(card().hidden).toBe(false);
  expect(lamps).toContainEqual(activity.position);
  // Flying through the start without Interact begins nothing.
  frame(add(activation.position, scale(activation.normal, -10)));
  frame(add(activation.position, scale(activation.normal, 10)), 100);
  expect(commands).toEqual([]);
  expect(client.racing).toBe(false);
  expect(rings.shown()).toEqual([]);
  // One Interact starts; repeats wait on the answer.
  expect(client.action("interact")).toBe(true);
  expect(client.action("interact")).toBe(true);
  expect(sent("race_begin")).toEqual([{ op: "race_begin", d: { raceId: race.id } }]);
  expect(client.prompt).toBeNull();
  client.message("command_result", { ack: commands.length, status: "REJECTED", reason: "IN_COMBAT" });
  client.action("interact");
  expect(sent("race_begin")).toHaveLength(2);
  // Started, the card stays open in reach, and Interact there leaves the race.
  client.message("race_armed", { raceId: race.id, gate: 0, startedAt: null, best: 44_100 });
  frame(activation.position, 400);
  expect(client.racing).toBe(true);
  expect(card().hidden).toBe(false);
  expect(client.prompt?.text).toBe("Leave race");
  expect(client.action("interact")).toBe(true);
  expect(client.action("interact")).toBe(true);
  expect(sent("race_leave")).toEqual([{ op: "race_leave", d: {} }]);
  expect(client.prompt).toBeNull();
  client.message("command_result", { ack: commands.length, status: "REJECTED", reason: "INVALID" });
  expect(client.racing).toBe(true);
  lamps.length = 0;
  frame(activation.position, 500, false);
  expect(lamps).toContainEqual(activity.position);
  for (const k of [0, 1, 2]) expect(rings.shown()).toContainEqual(SOL_GATES.get(race.id)![k]!.position);
  expect(rings.shown()).not.toContainEqual(SOL_GATES.get(race.id)![3]!.position);
  // Out on the course Interact is not the race's: no prompt, no leave.
  client.message("race_armed", { raceId: race.id, gate: 1, startedAt: 1000, best: 44_100 });
  client.message("race_gate", { raceId: race.id, index: 0, at: null, split: null });
  frame(gate.position, 3000);
  expect(find(layer, "rc-run-clock")[0]!.textContent).toBe("0:02.00");
  expect(card().hidden).toBe(true);
  expect(client.prompt).toBeNull();
  expect(client.interacting).toBe(false);
  expect(client.action("interact")).toBe(false);
  expect(sent("race_leave")).toHaveLength(1);
  // Another course's beacon offers its own start.
  const other = [...SOL_RACES.values()].find(other => other.id !== race.id)!;
  discovered.add(SOL_RACE_GUIDES.get(other.id)!.beacon.waypointId!);
  frame(SOL_RACE_BEACONS.get(other.id)!.position, 3100);
  expect(card().hidden).toBe(false);
  expect(text(card())).toContain(other.name);
  expect(client.prompt?.text).toBe(`Start ${other.name}`);
  expect(client.action("interact")).toBe(true);
  expect(sent("race_begin").at(-1)).toEqual({ op: "race_begin", d: { raceId: other.id } });
  client.message("command_result", { ack: commands.length, status: "REJECTED", reason: "IN_COMBAT" });
  // Back at its own beacon the race can be left; ended, the card offers Start again.
  frame(activation.position, 3200);
  expect(client.action("interact")).toBe(true);
  expect(sent("race_leave")).toHaveLength(2);
  client.message("race_ended", { raceId: race.id, reason: "INTERACTION" });
  client.message("command_result", { ack: commands.length, status: "APPLIED" });
  frame(activation.position, 3300);
  expect(client.racing).toBe(false);
  client.show(false);
  expect(card().hidden).toBe(true);
}));
