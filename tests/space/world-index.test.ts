import { expect, test } from "bun:test";
import { fieldCells, GRAVEL, pieceColliders, ROCK_SOLID } from "../../src/shared/fields";
import { colliderBound, distance, type Collider } from "../../src/shared/flight";
import { random } from "../../src/shared/random";
import { SOL, systemWorld } from "../../src/shared/space";

/** Every collider a query may meet, found the long way: every object asked, every named rock asked, nothing skipped. */
function everything(center: readonly number[], reach: number, broken: ReadonlySet<string>): Collider[] {
  const out: Collider[] = [];
  for (const body of SOL.bodies)
    if (distance(center, body.position) - body.orbitalShell < reach) out.push({ kind: "SPHERE", center: body.position, radius: body.orbitalShell, response: "SLIDE" });
  for (const structure of SOL.structures)
    if (distance(center, structure.position) - structure.radius < reach)
      for (const c of structure.colliders) if (distance(center, c.center) - colliderBound(c) < reach) out.push(c);
  for (const poi of SOL.sites) {
    if (distance(center, poi.position) - poi.fieldRadius > reach) continue;
    for (const c of poi.colliders) if (c.kind !== "SPHERE" || distance(center, c.center) - c.radius < reach) out.push(c);
    const cache = poi.cache?.rock;
    if (cache && distance(center, cache.position) - cache.radius * ROCK_SOLID < reach && !broken.has(cache.id))
      out.push({ kind: "SPHERE", center: cache.position, radius: cache.radius * ROCK_SOLID });
  }
  for (const field of SOL.fields) {
    if (field.kind === "DUST" || distance(center, field.center) - reach > field.bounds) continue;
    for (const rock of field.rocks)
      if (rock.radius >= GRAVEL && distance(center, rock.position) - rock.radius < reach && !broken.has(rock.id)) pieceColliders(rock, c => out.push(c));
    for (const [i, layer] of field.layers.entries()) {
      if (layer.maxRadius < GRAVEL) continue;
      fieldCells(field, i, center, reach, pieces => {
        for (const piece of pieces) if (piece.radius >= GRAVEL && distance(center, piece.position) - piece.radius < reach) pieceColliders(piece, c => out.push(c));
      });
    }
  }
  return out;
}

test("the flight world meets exactly the colliders a query reaches, in order, wherever the query stands", () => {
  const next = random(2025);
  const around = [
    ...SOL.bodies.map(b => ({ at: b.position, spread: b.orbitalShell * 1.5 + 100 })),
    ...SOL.structures.map(s => ({ at: s.position, spread: s.radius * 1.5 })),
    ...SOL.sites.map(s => ({ at: s.position, spread: s.fieldRadius * 1.5 + 50 })),
    ...SOL.fields.map(f => ({ at: f.center, spread: f.bounds * 1.1 })),
  ];
  const named = SOL.fields.flatMap(f => f.rocks.map(r => r.id));
  const broken = new Set<string>();
  const world = systemWorld(SOL, broken);
  let met = 0;
  for (let n = 0; n < 1500; n++) {
    if (n % 100 === 0) { broken.clear(); for (let k = 0; k < 40; k++) broken.add(named[Math.floor(next() * named.length)]!); }
    const place = around[Math.floor(next() * around.length)]!;
    const center = place.at.map(v => v + (next() * 2 - 1) * place.spread);
    const reach = [3, 20, 60, 128, 400, 1500][Math.floor(next() * 6)]! * (0.5 + next());
    const seen: Collider[] = [];
    world.colliders(center as [number, number, number], reach, c => seen.push(c));
    const expected = everything(center, reach, broken);
    met += expected.length;
    expect(JSON.stringify(seen), `query ${n}`).toBe(JSON.stringify(expected));
  }
  expect(met).toBeGreaterThan(0);
});
