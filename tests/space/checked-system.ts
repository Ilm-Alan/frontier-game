// A star system checked as the content gate checks it (as authored, then as resolved) and resolved as the game resolves it.
import { CONTENT, type SystemSource } from "../../src/shared/content";
import { checkSystem } from "../../src/shared/content/validate-space";
import { systemCores } from "../../src/shared/deep-space";
import { resolveSpawns } from "../../src/shared/fight";
import { resolveSystem, type StarSystem } from "../../src/shared/space";
import { validateSpace } from "../../tools/lib/content-integration";

export function checkedSystem(source: object): StarSystem {
  checkSystem(source, CONTENT);
  const system = resolveSystem(source as SystemSource);
  validateSpace(system, resolveSpawns(system, (source as SystemSource).spawns), systemCores(system, []).regions, CONTENT);
  return system;
}
