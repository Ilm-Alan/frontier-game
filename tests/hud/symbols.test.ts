// One concept-to-symbol table. The surfaces' real output is compared: the chart's `chartSymbol` and the helm's
// `spaceMarkers`. Place artwork is read for the colours it paints, so a place can never wear the quest's gold or the hostile's red.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { markBody, MARK_NAMES } from "../../src/client/hud/marks";
import { placeMark, SYMBOLS, symbolFor } from "../../src/client/hud/symbols";
import { SOL_CHART } from "../../src/client/space/chart";
import { spaceMarkers } from "../../src/client/space/markers";
import { chartSymbol } from "../../src/client/space/starmap";
import { Replica } from "../../src/client/net/replica";
import type { Quat } from "../../src/shared/flight";
import { SOL } from "../../src/shared/space";
import { SOL_TRAFFIC } from "../../src/shared/traffic";

const places = [...SOL.waypoints.keys()];
const frameAt = (ship: readonly number[], discovered: Set<string>): Parameters<typeof spaceMarkers>[0] => ({
  ship: [...ship] as never, hull: null, eye: [...ship] as never, rotation: [0, 0, 0, 1] as Quat, course: null, target: null,
  quests: [], discovered, visible: new Set(), rockPlates: { at: -Infinity, rocks: new Map() }, broken: new Set(), rockHealth: new Map(), ships: [],
  replica: new Replica(), now: 0, ownShip: null, inParty: () => false, playerLevel: 1, markerAt: () => ({ x: 400, y: 300, onScreen: true, angle: 0 }),
});

describe("the chart and the helm draw each place with the same mark and colour role", () => {
  test("for every place with both a chart stop and a helm marker", () => {
    let compared = 0;
    for (const id of places) {
      const stop = SOL_CHART.stops.get(id);
      if (!stop) continue;
      const place = SOL.waypoints.get(id)!;
      const helm = spaceMarkers(frameAt(place.position, new Set([id]))).find(marker => marker.id === id);
      if (!helm?.icon) continue;
      expect({ mark: helm.icon, role: helm.role }, id).toEqual(chartSymbol(stop));
      compared++;
    }
    expect(compared).toBeGreaterThan(5);
  });
  test("an undiscovered place is the unknown symbol on the helm, and a race is its own on the chart", () => {
    const unknown = symbolFor("place", "UNKNOWN");
    const hidden = places.flatMap(id => spaceMarkers(frameAt(SOL.waypoints.get(id)!.position, new Set())).filter(marker => marker.id === id && !marker.known));
    expect(hidden.length).toBeGreaterThan(0);
    for (const marker of hidden) expect({ mark: marker.icon, role: marker.role }, marker.id).toEqual(unknown);
    for (const stop of SOL_CHART.stops.values()) if (stop.race) expect(chartSymbol(stop)).toEqual({ mark: "race", role: "activity" });
  });
});

describe("the table", () => {
  test("every place has artwork: waypoints, chart stops and traffic lane ends", () => {
    const named = [...places, ...[...SOL_CHART.stops.values()].filter(stop => !stop.race).map(stop => stop.id),
      ...[...SOL_TRAFFIC.lanes.values()].flatMap(lane => lane.ends ?? [])];
    for (const id of named) expect(MARK_NAMES, id).toContain(placeMark(id));
  });
  test("place artwork paints no gold, ochre, quest or hostile colour, and takes no tint from its surface (chalk and steel)", () => {
    const forbidden = /--mark-(?:gold|ochre|xp|body)|--(?:ochre|quest|gold|hostile|red|danger|tone)\b/;
    for (const id of places) {
      const mark = symbolFor("place", id).mark;
      expect(markBody(mark).match(forbidden)?.[0] ?? null, `${id} (${mark})`).toBeNull();
    }
  });
  test("each role's marks paint what the role says: ochre only for the quest and the course, a surface's tint only for tinted roles", () => {
    const ochre = new Set(["quest", "course", "medal"]), tinted = new Set(["quest", "dim", "object", "unknown", "course", "ping", "activity", "warp", "medal", "self"]);
    for (const [concept, states] of Object.entries(SYMBOLS)) for (const [state, symbol] of Object.entries(states)) {
      const body = markBody(symbol.mark);
      if (/--mark-ochre/.test(body)) expect(ochre.has(symbol.role), `${concept}.${state} paints ochre as ${symbol.role}`).toBe(true);
      if (/--mark-body|--tone/.test(body)) expect(tinted.has(symbol.role), `${concept}.${state} is tinted as ${symbol.role}`).toBe(true);
    }
  });
  test("an activity is its own symbol, never a place's illustration, and a race beacon is the race's", () => {
    const placeMarks = new Set(places.map(id => symbolFor("place", id).mark));
    for (const [state, symbol] of Object.entries(SYMBOLS.activity)) expect(placeMarks.has(symbol.mark), state).toBe(false);
    expect(symbolFor("activity", "RACE")).toEqual(symbolFor("race", "START"));
  });
});

/**
 * Colour per role per surface, read from the stylesheets: the token each surface's rule gives its mark, followed to its colour.
 * The roles are stamped on every mark (`data-role`), so a surface whose rule drifts from its role fails here.
 */
describe("each surface's CSS paints a role in the same colour", () => {
  const css = (file: string) => readFileSync(`src/client/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const hud = css("hud/hud.css");
  const token = (name: string): string => {
    const value = hud.match(new RegExp(`^\\s*${name}:\\s*([^;]+);`, "m"))?.[1]?.trim();
    if (!value) throw new Error(`${name} is not defined in hud.css`);
    const alias = value.match(/^var\((--[\w-]+)\)$/);
    return alias ? token(alias[1]!) : value;
  };
  /** The colour a rule gives `property` (e.g. --mark-body), for the rule whose selector list contains `selector`. */
  const painted = (file: string, selector: string, property = "--mark-body"): string => {
    for (const rule of css(file).matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!rule[1]!.split(/,(?![^(]*\))/).some(each => each.trim() === selector)) continue;
      const value = rule[2]!.match(new RegExp(`${property}:\\s*var\\((--[\\w-]+)\\)`))?.[1];
      if (value) return token(value);
    }
    throw new Error(`${file}: no rule for ${selector} sets ${property}`);
  };
  test("quest: the chart, the helm, the ground map and the world all paint the quest's colour", () => {
    const quest = token("--quest");
    expect(painted("space/space.css", ".sm-quest")).toBe(quest);
    expect(painted("space/space.css", ".sm-stop-objective")).toBe(quest);
    expect(painted("space/space.css", ".sh-marker-quest")).toBe(quest);
    expect(painted("style.css", ".map-marker-ready[data-work]")).toBe(quest);
    expect(painted("style.css", ".world-marker-contact.ready[data-work]")).toBe(quest);
    expect(painted("style.css", ".world-marker[data-work=\"QUEST\"]", "--work-color")).toBe(quest);
  });
  test("object and place: a physical thing and a chart stop are the same grey", () => {
    expect(painted("space/space.css", ".sm-stop")).toBe(token("--muted"));
    expect(painted("space/space.css", ".sh-marker:is([data-kind=\"HOSTILE\"], [data-kind=\"SHIP\"], [data-kind=\"RESOURCE\"])")).toBe(token("--muted"));
  });
});
