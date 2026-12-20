// The game's content: every module under content/ (except content/systems/), assembled once at load into typed,
// read-only registries. Client and server import the same modules through here. Nothing here checks them: the tests,
// the build and `bun run check --content` do (validate.ts), and the game trusts what passed.
import { CONTENT_FILES } from "./files";
import { assembleContent } from "./assemble";
import type { PartItem, ModItem, Item, ItemKind, WeaponItem } from "./types";

export * from "./types";
export { CONTENT_FILES } from "./files";
export { objectiveTerms } from "./objective-terms";
export type { ContentIssue } from "./schema";
/** How every ship flies, its helm abilities (the volley and those hulls carry), the hull models they are painted on (content/ships.ts), and the starter ship every new captain owns: typed data, not registries. */
export { HELM_ABILITIES, MISSILE_VOLLEY, SHIP_MODELS, SHIP_STOCK, STARTER_HELM, STARTER_HULL, STARTER_ROOM } from "../../../content/ships";

/** Everything authored, assembled. */
export const CONTENT = assembleContent(CONTENT_FILES);

/** The item `id`, or a RangeError naming it. */
export function item(id: string): Item {
  const found = CONTENT.items[id];
  if (!found) throw new RangeError(`unknown item ${id}`);
  return found;
}
/** The item `id` when it is of `kind`, else undefined. */
export function itemOf<K extends ItemKind>(id: string, kind: K): Extract<Item, { kind: K }> | undefined {
  const found = CONTENT.items[id];
  return found?.kind === kind ? found as Extract<Item, { kind: K }> : undefined;
}
export const weaponItem = (id: string): WeaponItem | undefined => itemOf(id, "WEAPON");
export const partItem = (id: string): PartItem | undefined => itemOf(id, "PART");
export const modItem = (id: string): ModItem | undefined => itemOf(id, "MOD");
