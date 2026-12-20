// The shape of a weapon model file, build/weapons/<weapon type id, lower case, dashes for underscores>.ts: everything a weapon
// type needs beyond its content/weapon-types.ts record. The weapons pack reads `root`, `muzzle` and `geometry`; the person's
// animation set reads `person` (the stance, its fire, charge and release clips, and the gestures it adds). Where an item's
// weapon stands in its painting is that painting's own record (build/client/paintings.ts), not the type's. Bare hands
// (UNARMED_WEAPON) have a model file too, with a `person` and nothing else.
//
// A model file holds no runtime import of either toolkit: each is the argument of the function that needs it. So the client
// bundle never carries the geometry generator (manifold's WASM), the server and every tool load all models just to read
// their roots, and a weapon's geometry, hold and clips live in one file. Ability ids appear in a model file (its `fire` and
// `charges` are keyed by the abilities it plays a clip for); nowhere else in `src/` or `build/` names an ability or a weapon.
import type { Vec3 } from "../../core/types";
import type { AssetDocument } from "../../core/mesh";
import type { Action, Stance } from "../../../src/client/anim/animator";
import type * as GeometryToolkit from "./geometry";
import type * as PersonToolkit from "../../../src/client/anim/person/kit";

export type GeometryKit = typeof GeometryToolkit;
export type PersonKit = typeof PersonToolkit;

/** The one-frame-of-reference every model is authored in: the person's hand socket (src/shared/person.ts), the barrel along +z, the top +y. */
export interface WeaponPerson {
  /** The upper-body stance the person takes holding it: its states, its shots by ability id, its charges by ability id, its hold. */
  stance: Stance;
  /** The person actions it adds (a self cast's gesture, a channel's legs): played by name, `moment` seconds in being the beat sound and effect land on. */
  actions?: Readonly<Record<string, Action & { moment: number }>>;
}

/**
 * What a model file exports, by name (not as one object, so a bundler drops what a consumer does not use: the client never
 * carries `geometry`, the build never loads `person`). Discovery (tools/lib/discovered.ts) generates one module per consumer,
 * each importing only its names from every model file; the exports a file has are read from its source.
 *  - `root`, `muzzle`: data (WeaponData, src/shared/weapon-models.ts).
 *  - `geometry(kit)`: the build's (WEAPON_GEOMETRIES, build/weapons/kit/geometries.ts).
 *  - `person(kit)`: the person's animation set's and the tools' (WEAPON_PEOPLE, src/client/anim/person/weapon-people.ts).
 */
export interface WeaponData {
  /** The model's root in the weapons pack (`weapon:<NAME>`); absent for bare hands. */
  root?: string;
  /** Where its bore ends, in the hand-socket frame (the geometry's `anchor:muzzle`, where the shots leave). */
  muzzle?: Readonly<Vec3>;
}
/** `export function geometry`: its geometry document (parts, paints, `anchor:grip` at the origin, `anchor:muzzle`); called at build time only. */
export type WeaponGeometry = (kit: GeometryKit) => AssetDocument;
/** `export function person`: its stance and gestures, authored with the person's toolkit. */
export type WeaponPersonFn = (kit: PersonKit) => WeaponPerson;
