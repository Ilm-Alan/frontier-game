// Live objective feedback: the short outcome or counted subject a quest objective reports as it counts. Fights, items
// and space destinations derive it from their target's name and the verb their label commands (objectiveTerms);
// content authors it exactly where they can't.
import { CONTENT, objectiveTerms, type Objective } from "./content";
import { SOL } from "./space";

const NAMES = { items: CONTENT.items, enemies: CONTENT.enemies, spaceEnemies: CONTENT.spaceEnemies, waypoints: SOL.waypoints };

/** What `o` reports as it counts, without the count. */
export function objectiveFeedback(o: Objective): string {
  return objectiveTerms(o, NAMES)?.feedback ?? o.feedback!;
}
