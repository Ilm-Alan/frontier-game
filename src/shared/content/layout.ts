// Which files under content/ are content: the one list the loader (validate.ts) and the generated files.ts agree on. A
// file whose path matches a pattern here is a content file and is picked up by discovery; it exports its registry as
// its default export. A `dev` file is dev-only content (content/dev/): validated and loaded like the rest, but its entries
// stay out of every enumeration of the registries (types.ts DevContent).
export type ContentFileKind = "abilities" | "weapon-types" | "ability-pools" | "resources" | "makers" | "items" | "enemies" | "loot"
  | "npcs" | "crew" | "vendors" | "quests" | "ships" | "rooms" | "upgrades" | "space-enemies" | "zones";

/** A file holds a list of entries, or (`single`) exactly one, as a zone does. */
export const CONTENT_LAYOUT: readonly { kind: ContentFileKind; match: RegExp; single?: true; dev?: true }[] = [
  { kind: "abilities", match: /^abilities\.ts$/ },
  { kind: "weapon-types", match: /^weapon-types\.ts$/ },
  { kind: "ability-pools", match: /^ability-pools\.ts$/ },
  { kind: "resources", match: /^resources\.ts$/ },
  { kind: "makers", match: /^makers\.ts$/ },
  { kind: "items", match: /^items\/[a-z0-9-]+\.ts$/ },
  { kind: "enemies", match: /^enemies\.ts$/ },
  { kind: "loot", match: /^loot\.ts$/ },
  { kind: "npcs", match: /^npcs\.ts$/ },
  { kind: "crew", match: /^crew\.ts$/ },
  { kind: "vendors", match: /^vendors\.ts$/ },
  { kind: "quests", match: /^quests\.ts$/ },
  { kind: "ships", match: /^ships\.ts$/ },
  { kind: "rooms", match: /^rooms\/[a-z0-9-]+\.ts$/ },
  { kind: "upgrades", match: /^upgrades\.ts$/ },
  { kind: "space-enemies", match: /^space-enemies\.ts$/ },
  { kind: "zones", match: /^zones\/[a-z0-9-]+\.ts$/, single: true },
  { kind: "abilities", match: /^dev\/abilities\.ts$/, dev: true },
  { kind: "ability-pools", match: /^dev\/ability-pools\.ts$/, dev: true },
  { kind: "items", match: /^dev\/items\.ts$/, dev: true },
  { kind: "enemies", match: /^dev\/enemies\.ts$/, dev: true },
];

/** The layout row of `path` (relative to content/), or undefined when it is not a content file. */
export function contentFileKind(path: string): { kind: ContentFileKind; single?: true; dev?: true } | undefined {
  return CONTENT_LAYOUT.find(({ match }) => match.test(path));
}
