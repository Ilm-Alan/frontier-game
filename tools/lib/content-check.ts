// The content gate: `bun run check --content`, every build and every play server start run it, and the game runs none
// of it. It checks in the order the game resolves its registries, so each step reads only data already checked and a
// mistake is named before anything is built from it: the content files alone, then content/systems against them, then
// the civilian traffic (which content/traffic.ts lays off resolved Sol), then every registry as resolved, with the
// content's references into space and everything content needs of code, art and sound (content-integration.ts).
import { SOL_SOURCE } from "../../content/systems/sol";
import { CONTENT_FILES } from "../../src/shared/content/files";
import { loadContent } from "../../src/shared/content/validate";
import { checkSystem, checkTraffic, checkWindows } from "../../src/shared/content/validate-space";

export async function assertContentIntegration(): Promise<void> {
  const content = loadContent(CONTENT_FILES);
  checkSystem(SOL_SOURCE, content);
  checkWindows(content);
  // Imported here, not above: importing a registry resolves it, which must wait for the checks before it.
  const [{ SOL }, { SOL_TRAFFIC_SOURCE }] = await Promise.all([import("../../src/shared/space"), import("../../content/traffic")]);
  checkTraffic(SOL, SOL_TRAFFIC_SOURCE, content);
  const { SPACE_REFERENCES, validateContentIntegration } = await import("./content-integration");
  validateContentIntegration(loadContent(CONTENT_FILES, SPACE_REFERENCES));
}

if (import.meta.main) await assertContentIntegration();
