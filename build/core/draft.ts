export const DRAFT_BAKE_ENV = "FRONTIER_DRAFT_BAKE";

/** Whether this process's builds bake drafts. */
export const draftBake = (): boolean => process.env[DRAFT_BAKE_ENV] === "1";

/** This process's environment without the draft bake, for the builds of what is shared. */
export function fullBakeEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env[DRAFT_BAKE_ENV];
  return env;
}
