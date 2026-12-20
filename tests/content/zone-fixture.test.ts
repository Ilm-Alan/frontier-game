import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTENT, CONTENT_FILES, type Zone } from "../../src/shared/content";
import { loadContent } from "../../src/shared/content/validate";
import { FIXTURE, fixtureReceivingSource, fixtureRoomSource, fixtureZoneSource } from "./fixture-zone";
import { windowDressingOf } from "../../src/shared/window-dressing";
import { roomAssets } from "../../build/registry";
import type { Station } from "../../src/shared/space";
import { CONTENT_DEPENDENCIES as live, SPACE_REFERENCES, validateContentIntegration, type ContentDependencies } from "../../tools/lib/content-integration";
import { ZONE_LAYOUTS, zoneOfLayout } from "../../src/shared/world";

// A new zone is its content file plus one generator file per room: nothing else names it. The fixture is Gantry Works'
// office and receiving floor under new ids: its zone file is written where a content file's relative imports reach
// src/, and its room files stand in a temporary directory where build/station/rooms/ would.
const root = join(import.meta.dir, "../..");
const staged = join(root, ".generated/zone-fixture");
mkdirSync(staged, { recursive: true });
const read = (file: string) => readFileSync(join(root, file), "utf8");
writeFileSync(join(staged, "fixture-zone.ts"), fixtureZoneSource(read("content/zones/gantry-works.ts")));
const rooms = mkdtempSync(join(tmpdir(), "zone-fixture-"));
afterAll(() => rmSync(rooms, { recursive: true, force: true }));
writeFileSync(join(rooms, `${FIXTURE.roomFile}.ts`), fixtureRoomSource(read("build/station/rooms/gantry-dock.ts")));
writeFileSync(join(rooms, `${FIXTURE.receivingFile}.ts`), fixtureReceivingSource(read("build/station/rooms/gantry-receiving.ts")));

// The zone file is written by this test, so only a runtime import can load it.
const fixture = (await import(join(staged, "fixture-zone.ts"))).default as Zone;

/**
 * The consumer registries as they stand with `zone` added: what content derives from a zone, by its ids, and the orbital
 * station that carries it (Gantry Works' under a new id).
 */
function withZone(zone: Zone, dir: string, structure: Partial<Station> = {}): ContentDependencies {
  const gantry = live.stations.find(each => each.zone === "GANTRY_WORKS")!, waypoint = live.waypoints.get(gantry.id)!;
  const station = { ...gantry, id: FIXTURE.station, name: "Fixture Station", zone: zone.id, model: zone.windows!.exterior.model, ...structure };
  const stationWaypoint = { ...waypoint, id: station.id, name: station.name,
    activities: waypoint.activities.map(activity => ({ ...activity, id: `TRANSPORTER:${station.id}`, name: station.name, markerId: station.id, stationId: station.id })) };
  return {
    ...live,
    stations: [...live.stations, station], orbitalStructures: [...live.orbitalStructures, station],
    waypoints: new Map([...live.waypoints, [station.id, stationWaypoint]]), musicStations: { ...live.musicStations, [station.id]: zone.presentation.music },
    layouts: { ...live.layouts, [zone.id]: zone.layout }, rooms: { ...live.rooms, [zone.id]: zone.presentation.rooms },
    bakes: { ...live.bakes, [zone.id]: zone.presentation.bake! }, looks: { ...live.looks, ...zone.presentation.looks },
    acoustics: { ...live.acoustics, ...zone.presentation.acoustics }, dressing: { ...live.dressing, [zone.id]: windowDressingOf({ id: zone.id, windows: zone.windows! }) },
    musicZones: { ...live.musicZones, [zone.id]: zone.presentation.music },
    shards: [...live.shards, { kind: "ZONE", id: zone.id }], zoneBakes: [...live.zoneBakes, { zone: zone.id, id: zone.presentation.bake! }],
    assets: [...live.assets, ...roomAssets([zone], dir)],
  };
}

describe("a zone is content plus one file per room", () => {
  const content = loadContent({ ...CONTENT_FILES, "zones/fixture-zone.ts": fixture }, SPACE_REFERENCES);

  test("with its room file it passes the integration gate", () => {
    expect(roomAssets([fixture], rooms).map(asset => [asset.id, asset.zone])).toEqual([[`room-${FIXTURE.roomFile}`, FIXTURE.zone], [`room-${FIXTURE.receivingFile}`, FIXTURE.zone]]);
    expect(() => validateContentIntegration(content, withZone(fixture, rooms))).not.toThrow();
  });

  test("its window exterior must be the model of the station that carries it", () => {
    const wrong = { ...fixture, windows: { ...fixture.windows!, exterior: { ...fixture.windows!.exterior, model: "ICE" as const } } };
    expect(() => validateContentIntegration(loadContent({ ...CONTENT_FILES, "zones/fixture-zone.ts": wrong }, SPACE_REFERENCES), withZone(wrong, rooms, { model: FIXTURE.model })))
      .toThrow("content zone FIXTURE_ZONE: missing orbital station whose model is its window exterior's ICE");
  });

  test("its station has a symbol and a chart centre, and the gate refuses a station without", () => {
    expect(() => validateContentIntegration(content, withZone(fixture, rooms, { mark: "nonesuch" }))).toThrow("a symbol named nonesuch");
    expect(() => validateContentIntegration(content, withZone(fixture, rooms, { chart: [1200, 40] }))).toThrow("a chart centre inside the overview");
    expect(() => validateContentIntegration(content, withZone(fixture, rooms, { chart: null }))).not.toThrow();
  });

  test("a model another zone's windows look out on is refused, with the reason", () => {
    const shared = { ...fixture, windows: { ...fixture.windows!, exterior: { model: "WORKS" as const, at: fixture.windows!.exterior.at, yaw: 0 } } };
    expect(() => validateContentIntegration(loadContent({ ...CONTENT_FILES, "zones/fixture-zone.ts": shared }, SPACE_REFERENCES), withZone(shared, rooms)))
      .toThrow("its own window exterior model (WORKS is also");
  });

  test("without its room file the gate names the missing pack", () => {
    const empty = mkdtempSync(join(tmpdir(), "zone-fixture-empty-"));
    try {
      expect(() => validateContentIntegration(content, withZone(fixture, empty)))
        .toThrow(`content zone ${FIXTURE.zone}: missing generated asset room-${FIXTURE.roomFile} for zone ${FIXTURE.zone}`);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  test("a room, look or acoustic the layout does not agree with is refused at load", () => {
    const broken = (patch: Partial<Zone>) => () => loadContent({ ...CONTENT_FILES, "zones/fixture-zone.ts": { ...fixture, ...patch } }, SPACE_REFERENCES);
    expect(broken({ presentation: { ...fixture.presentation, rooms: [FIXTURE.room, "OTHER_ROOM"] } })).toThrow(`presentation.rooms must name exactly the rooms ${FIXTURE.room}`);
    expect(broken({ presentation: { ...fixture.presentation, looks: {} } })).toThrow("looks");
    expect(broken({ presentation: { ...fixture.presentation, bake: CONTENT.zones.GANTRY_WORKS!.presentation.bake } })).toThrow("is already GANTRY_WORKS's");
  });

  test("a room or link id another zone has is refused, so the game finds every room's zone by its id alone", () => {
    const taken = CONTENT.zones.GANTRY_WORKS!.layout[0]!.id;
    expect(() => loadContent({ ...CONTENT_FILES, "zones/fixture-zone.ts": { ...fixture, layout: fixture.layout.map((layout, i) => i ? layout : { ...layout, id: taken }) } }, SPACE_REFERENCES))
      .toThrow(`room or link id ${taken} is already GANTRY_WORKS's`);
    for (const [zone, layouts] of Object.entries(ZONE_LAYOUTS)) for (const { id } of layouts) expect(zoneOfLayout(id)).toBe(zone);
  });
});
