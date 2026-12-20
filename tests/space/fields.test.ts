import { describe, expect, test } from "bun:test";
import { fieldCell, fieldCells, GRAVEL, pieceSolid, resolveField, type Field, type FieldArea, type Piece } from "../../src/shared/fields";
import { cross, distance, normalize, type Collider, type Vec3 } from "../../src/shared/flight";

function fixture(id: string, area: FieldArea): Field {
  return {
    id, name: id, level: 1, siteId: null, kind: "ROCK", center: [0, 0, 0], area, seed: 1234,
    rocks: [], layers: [{ cell: 1, density: 128, minRadius: .01, maxRadius: .02 }], bounds: 5,
    tint: [1, 1, 1], clump: null, keepOut: [], runs: [], lane: { share: 1, ramp: 0 }, ore: null,
  };
}

const flat: FieldArea = { shape: "BALL", radius: 1.9, flatten: .4 };

describe("fields", () => {
  test.each(["SPHERE", "BOX", "ELLIPSOID"] as const)("named rocks keep clear of %s hull material without losing distant rocks", kind => {
    const source = {
      kind: "ROCK" as const, area: { shape: "BALL" as const, radius: 100, flatten: 1 }, seed: 1234,
      rocks: { count: 20, minRadius: 1, maxRadius: 1 },
    };
    const context = { hull: [] as Collider[], lanes: [], keepOut: [], at: (): Vec3 => [0, 0, 0] };
    const candidates = resolveField("hull-clearance", "Hull clearance", 1, null, [0, 0, 0], source, context).rocks;
    const blocked = candidates[0]!;
    const clear = candidates.find(rock => distance(rock.position, blocked.position) > 20)!;
    context.hull = [kind === "SPHERE"
      ? { kind, center: blocked.position, radius: 2 }
      : { kind, center: blocked.position, half: [2, 2, 2], orientation: [0, 0, 0, 1] }];
    const rocks = resolveField("hull-clearance", "Hull clearance", 1, null, [0, 0, 0], source, context).rocks;
    expect(rocks.some(rock => rock.id === blocked.id)).toBe(false);
    expect(rocks.find(rock => rock.id === clear.id)).toEqual(clear);
  });

  test("gravel never collides, larger pieces collide except in dust fields", () => {
    const field = fixture("classification", flat);
    const piece: Piece = { id: "piece", model: "rock-s-0", position: [0, 0, 0], rotation: [0, 0, 0, 1], radius: GRAVEL };
    for (const kind of ["ROCK", "ICE", "DEBRIS", "CARGO"] as const) {
      expect(pieceSolid({ ...field, kind }, { ...piece, radius: GRAVEL - .01 })).toBe(false);
      expect(pieceSolid({ ...field, kind }, piece)).toBe(true);
    }
    expect(pieceSolid({ ...field, kind: "DUST" }, { ...piece, radius: 20 })).toBe(false);
  });

  test("an occupied cell is deterministic even when generated under a fresh cache key", () => {
    const first = fieldCell(fixture("determinism-a", flat), 0, 0, 0, 0);
    const second = fieldCell(fixture("determinism-b", flat), 0, 0, 0, 0);
    expect(first.length).toBeGreaterThan(0);
    const withoutIds = (pieces: readonly Piece[]) => pieces.map(({ id, ...piece }) => piece);
    expect(withoutIds(second)).toEqual(withoutIds(first));
  });

  const along = normalize([1, 1, 0]), across: Vec3 = [0, 0, 1];
  const boundaries: { name: string; area: FieldArea; cell: Vec3; query: Vec3 }[] = [
    // These cells straddle the shape's axis-aligned bounds; the observer need not be inside the shape.
    { name: "flattened ball", area: flat, cell: [0, 0, 0], query: [.5, .9, .5] },
    { name: "negative flattened ball", area: flat, cell: [0, -1, 0], query: [.5, -.9, .5] },
    { name: "rotated band", area: { shape: "BAND", along, across, up: cross(along, across), length: 1.7, width: .8, thickness: .8 },
      cell: [1, 0, 0], query: [1.9, .5, .5] },
    { name: "tube end", area: { shape: "TUBE", to: [2, -1, 1], radius: .8 }, cell: [2, -1, 0], query: [3.01, -.5, .5] },
  ];
  test.each(boundaries)("bounded queries retain the occupied $name boundary cell", ({ name, area, cell, query }) => {
    const field = fixture(`boundary-${name}`, area);
    // Generate only the deliberately chosen cell, independently of the bounded query. Its complete contents
    // must be returned: fieldCells visits whole cubes, not just pieces whose centres are near the observer.
    const expected = fieldCell(field, 0, ...cell).map(piece => piece.id).sort();
    expect(expected.length).toBeGreaterThan(0);
    const actual: string[] = [];
    fieldCells(field, 0, query, 0, pieces => { for (const piece of pieces) actual.push(piece.id); });
    expect(actual.sort()).toEqual(expected);
  });

  test.each(["DEBRIS", "CARGO"] as const)("%s queries retain hardware beyond the sampled-radius cell envelope", kind => {
    const field = fixture(`true-size-${kind}`, { shape: "BALL", radius: 8, flatten: 1 });
    field.kind = kind; field.bounds = 32;
    field.layers = [{ cell: 4, density: .125, minRadius: 2, maxRadius: 2 }];
    let checked = 0;
    for (let i = -2; i < 2; i++) for (let j = -2; j < 2; j++) for (let k = -2; k < 2; k++) {
      const pieces = fieldCell(field, 0, i, j, k), hardware = pieces.find(piece => piece.radius > 2);
      if (!hardware) continue;
      // Beyond the sampled radius from this cube, but within the hardware's actual bound.
      const query: Vec3 = [(i + 1) * 4 + (2 + hardware.radius) / 2, (j + .5) * 4, (k + .5) * 4];
      const actual = new Set<string>();
      fieldCells(field, 0, query, 0, cell => { for (const piece of cell) actual.add(piece.id); });
      expect(actual.has(hardware.id)).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });
});
