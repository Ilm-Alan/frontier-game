// A quest objective's derived terms: the command its label starts with and the live feedback it reports as it counts
// (objective-feedback.ts), shared by the game and the content check (validate.ts), which holds each label to them.
import type { Item, Objective } from "./types";

/** What a derivable objective's label tells the captain to do, and what its live feedback reports done. */
interface ObjectiveVerb { command: string; outcome: string }
/**
 * The verb pairing a label with its derived live feedback, or null where the outcome is the thing's own verb, which no
 * name supplies, and content authors the feedback: USE, TALK, HIT, SCORE, a ground GO, a dock and a race. A quest item
 * comes taken from its container, bought from its shelf, collected from rocks, or recovered from the enemies that drop it.
 */
function objectiveVerb(o: Objective): ObjectiveVerb | null {
  const space = o.place.kind === "SPACE";
  switch (o.kind) {
    case "DEFEAT": return space ? { command: "Destroy", outcome: "destroyed" } : { command: "Defeat", outcome: "defeated" };
    case "GET":
      if (o.source?.kind === "CONTAINER") return { command: "Take", outcome: "taken" };
      if (o.source?.kind === "ROCK") return { command: "Collect", outcome: "collected" };
      if (o.source?.kind === "VENDOR") return { command: "Buy", outcome: "bought" };
      return { command: "Recover", outcome: "recovered" };
    case "GO":
      return space && !o.activity && (o.sequence || o.target === o.place.target)
        ? { command: "Fly", outcome: o.sequence ? "passed" : "reached" } : null;
    default: return null;
  }
}

/** The names objective terms read: content's own, and space places when the caller has them. */
export interface ObjectiveNames {
  items: Readonly<Record<string, Item>>;
  enemies: Readonly<Record<string, { name: string }>>;
  spaceEnemies: Readonly<Record<string, { name: string }>>;
  waypoints?: ReadonlyMap<string, { name: string }>;
}
/**
 * A derivable objective's terms (objective-feedback.ts), or null where content authors its feedback: the command its
 * label starts with, the name of what it counts, which the label mentions (undefined where `names` lacks it), and its
 * live feedback. The tracker already says what to do, so a counted line is just its subject, plural ("Maintenance
 * Drones", "Rings"); a single one says it is done ("Magpie defeated").
 */
export function objectiveTerms(o: Objective, names: ObjectiveNames): { command: string; name: string | undefined; feedback: string } | null {
  const verb = objectiveVerb(o);
  if (!verb) return null;
  const name = o.kind === "DEFEAT" ? names.enemies[o.target]?.name ?? names.spaceEnemies[o.target]?.name
    : o.kind === "GO" ? o.sequence ? "Ring" : names.waypoints?.get(o.target)?.name
    : names.items[o.target]?.name;
  const subject = `${name ?? o.target}${o.count > 1 ? "s" : ""}`;
  return { command: verb.command, name, feedback: o.count > 1 ? subject : `${subject} ${verb.outcome}` };
}
