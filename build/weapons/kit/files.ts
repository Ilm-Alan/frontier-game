// Where a weapon type's model file lives: build/weapons/<weapon type id, lower case, dashes for underscores>.ts. The discovery
// spec (tools/lib/discovered.ts) and the lookups read this one rule; it imports nothing, as the preload runs it before any module.
export const modelId = (file: string): string => file.replace(/\.ts$/, "").toUpperCase().replaceAll("-", "_");
export const modelFile = (id: string): string => `build/weapons/${id.toLowerCase().replaceAll("_", "-")}.ts`;
/** The files of build/weapons/ that are models: its own top level, a kebab-case name each (kit/ holds the rest). */
export const isModelFile = (path: string): boolean => /^[a-z][a-z0-9]*(-[a-z0-9]+)*\.ts$/.test(path);
