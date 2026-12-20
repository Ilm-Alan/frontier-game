// The docking-zone rule the helm and the shard share.
import { describe, expect, test } from "bun:test";
import { add } from "../../src/shared/flight";
import { SOL } from "../../src/shared/space";
import { dockedAt, dockZoneAt } from "../../src/shared/dock";

describe("docking", () => {
  test("the docking zone contains positions within a station's dock radius", () => {
    const station = SOL.stations[0]!;
    const inside = add(station.position, [station.dock * 0.5, 0, 0]);
    expect(dockZoneAt(SOL.stations, inside)?.id).toBe(station.id);
    expect(dockZoneAt(SOL.stations, add(station.position, [station.dock, 0, 0]))?.id).toBe(station.id);
    expect(dockZoneAt(SOL.stations, add(station.position, [station.dock + 1, 0, 0]))).toBeNull();
  });

  test("a ship is docked in the zone only once its speed reads 0", () => {
    const station = SOL.stations[0]!;
    expect(dockedAt(SOL.stations, station.position, 0.499)?.id).toBe(station.id);
    expect(dockedAt(SOL.stations, station.position, 0.5)).toBeNull();
  });
});
