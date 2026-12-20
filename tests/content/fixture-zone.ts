// The one fixture zone: Gantry Works' dock office and receiving floor under new ids, as the files a real new zone is. A
// test that adds it writes these into a tree: the zone file content/zones/fixture-zone.ts, the room files
// build/station/rooms/fixture-dock.ts and fixture-receiving.ts, and the station it stands on in content/systems/sol.ts.
// Nothing else names it.

export const FIXTURE = { zone: "FIXTURE_ZONE", room: "FIXTURE_DOCK", roomFile: "fixture-dock", receiving: "FIXTURE_RECEIVING", receivingFile: "fixture-receiving", bake: "fixture-light", station: "FIXTURE_ZONE", model: "FREEPORT" } as const;

/**
 * The zone file: `gantry-works.ts` renamed, without its NPCs, loaders and console (an NPC, a spawn and an interactable are of one zone). Its windows look out on the Freeport's
 * model, which no zone stands in (a model is cut along one zone's rooms, so a zone on a model another zone has is refused).
 */
export const fixtureZoneSource = (gantry: string): string => gantry
  .replaceAll("GANTRY_DOCK", FIXTURE.room).replaceAll("gantry-dock", FIXTURE.roomFile)
  .replaceAll("GANTRY_RECEIVING", FIXTURE.receiving).replaceAll("gantry-receiving", FIXTURE.receivingFile)
  .replaceAll("gantry-light", FIXTURE.bake).replaceAll("GANTRY_WORKS", FIXTURE.zone)
  .replace(`model: "WORKS", at: [-4, 30, 1], yaw: 0, movers: "station:${FIXTURE.zone}"`, `model: "${FIXTURE.model}", at: [-4, 30, 1], yaw: 0`)
  .replace(/npcs: \[[\s\S]*?\],\n  spawns: \[[\s\S]*?\n  \],\n  interactables: \[[\s\S]*?\n  \],\n  chests/, "npcs: [],\n  spawns: [],\n  interactables: [],\n  chests");

/** The room files: Gantry's dock office's and receiving floor's generators, drawing the fixture's rooms by their ids. */
export const fixtureRoomSource = (gantryDock: string): string => gantryDock
  .replaceAll("GANTRY_DOCK", FIXTURE.room).replaceAll("gantry-dock", FIXTURE.roomFile).replaceAll("GANTRY_RECEIVING", FIXTURE.receiving);
export const fixtureReceivingSource = (gantryReceiving: string): string => gantryReceiving
  .replaceAll("GANTRY_RECEIVING", FIXTURE.receiving).replaceAll("gantry-receiving", FIXTURE.receivingFile).replaceAll("GANTRY_DOCK", FIXTURE.room);

/** `sol.ts` with Gantry Works' station and transporter waypoint repeated under the fixture's id, as a Freeport-model station: a zone stands on a station in Sol. */
export function fixtureSolSource(sol: string): string {
  const station = /    \{\n      id: "GANTRY_WORKS",[\s\S]*?\n    \},\n/.exec(sol)?.[0];
  const stop = '    { id: "GANTRY_WORKS", activities: [{ kind: "TRANSPORTER", stationId: "GANTRY_WORKS" }] },\n';
  if (!station || !sol.includes(stop)) throw new Error("fixture zone: content/systems/sol.ts no longer lists Gantry Works as the fixture expects");
  return sol.replace(station, `${station}${station.replaceAll("GANTRY_WORKS", FIXTURE.station).replace('model: "WORKS"', `model: "${FIXTURE.model}"`)}`).replace(stop, `${stop}${stop.replaceAll("GANTRY_WORKS", FIXTURE.station)}`);
}
