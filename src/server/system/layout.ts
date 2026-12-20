import { createHash } from "node:crypto";
import { SOL, type StarSystem } from "../../shared/space";

/** Positions are reusable only while their authored collision layout is unchanged. */
export function systemLayoutKey(system: StarSystem): string {
  return createHash("sha256").update(JSON.stringify({
    id: system.id,
    bodies: system.bodies.map(body => [body.id, body.position, body.orbitalShell]),
    structures: system.structures.map(structure => [
      structure.id, structure.position, structure.orientation, structure.radius, structure.colliders,
    ]),
    places: system.sites.map(place => [
      place.id, place.position, place.rotation, place.scale, place.fieldRadius, place.cache?.rock ?? null, place.colliders,
    ]),
    // A field's pieces follow from these alone (fields.ts).
    fields: system.fields.map(({ id, kind, center, area, seed, rocks, layers, clump, lane, runs, keepOut }) => [id, kind, center, area, seed, rocks, layers, clump, lane, runs, keepOut]),
  })).digest("hex");
}
export const LAYOUT_KEY = systemLayoutKey(SOL);
