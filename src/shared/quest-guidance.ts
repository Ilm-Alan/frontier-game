// Each quest exposes its next travel leg without skipping work in another mode.
import { CONTENT, type Objective, type Quest } from "./content";
import type { QuestProgress } from "./protocol";
import { SOL, stationOfZone } from "./space";
import { copyTable, say, template } from "./copy";

/** The travel instructions a quest shows from where the captain stands. */
export const QUEST_GUIDANCE = copyTable("quest guidance", "control", {
  TURN_IN: template((returning: boolean, name: string) => `${returning ? "Return to" : "Report to"} ${name}`, [true, "Mara Ellis"], [false, "Mara Ellis"]),
  FLY_TO: template((place: string) => `Fly to ${place}`, ["Faraday Station"]),
  BOARD: "Board your ship",
  BEAM_DOWN: template((place: string) => `Beam down to ${place}`, ["Faraday Station"]),
});

export interface QuestPlaceContext {
  scene: "ZONE" | "INTERIOR" | "HELM";
  zoneId?: string | null;
  /** The station the ship is stopped at, not merely the nearest station. */
  dockedAt?: string | null;
}
export interface QuestDestination {
  quest: Quest;
  objective: Objective | null;
  place: Objective["place"];
  label: string;
}
export interface QuestRoute extends QuestDestination {
  step: "OBJECTIVE" | "DOCK" | "LEAVE_HELM" | "TRANSPORTER" | "HELM";
  instruction: string;
}
/** Whether a reported objective is complete, without building a second progress map for the HUD. */
export function objectiveProgressMet(progress: QuestProgress, objectiveId: string): boolean {
  for (const state of progress.objectives) {
    if (state.id === objectiveId) return state.current >= state.required;
  }
  return false;
}

/** The same ALL-prerequisites gate as objective credit, using the server's reported progress. */
export function objectiveProgressOpen(progress: QuestProgress, objective: Objective): boolean {
  if (!objective.after) return true;
  if (typeof objective.after === "string") return objectiveProgressMet(progress, objective.after);
  for (const before of objective.after) if (!objectiveProgressMet(progress, before)) return false;
  return true;
}

/**
 * Map/world selection only; all other open objectives remain eligible for interaction, credit and discovery. An
 * adventure guides to none: its work between giver and turn-in is found, never pointed to.
 */
export function guidedObjective(progress: QuestProgress): Objective | null {
  if (progress.ready) return null;
  const quest = CONTENT.quests[progress.questId];
  if (!quest || quest.tag === "ADVENTURE") return null;
  for (const objective of quest.objectives) {
    if (!objectiveProgressMet(progress, objective.id) && objectiveProgressOpen(progress, objective)) return objective;
  }
  return null;
}

/** The first open objective in content order, or the face-to-face turn-in. */
export function questDestination(progress: QuestProgress): QuestDestination | null {
  const quest = CONTENT.quests[progress.questId];
  if (!quest) return null;
  if (progress.ready) {
    const npc = CONTENT.npcs[quest.turnIn];
    if (!npc) return null;
    return { quest, objective: null, place: { kind: "GROUND", zone: npc.zone, target: quest.turnIn }, label: say(QUEST_GUIDANCE, "TURN_IN", quest.giver === quest.turnIn, npc.name) };
  }
  const objective = guidedObjective(progress);
  return objective ? { quest, objective, place: objective.place, label: objective.label } : null;
}

/**
 * The next physical leg, said simply: from the ground, work in space starts at the transporter ("Board your ship"),
 * flying to another place is its own instruction ("Fly to Faraday Station"), boarding and docking go without saying
 * once aboard, and a space objective is its own instruction from the cabin (its label).
 * Ground people are never reachable through a dock window.
 */
export function questRoute(progress: QuestProgress, context: QuestPlaceContext): QuestRoute | null {
  const destination = questDestination(progress);
  if (!destination) return null;
  const { place } = destination;
  const route = (step: QuestRoute["step"], instruction: string): QuestRoute => ({ ...destination, step, instruction });
  const station = place.kind === "GROUND" ? stationOfZone(SOL, place.zone) : null;
  const flyTo = place.kind === "GROUND" ? say(QUEST_GUIDANCE, "FLY_TO", station?.name ?? CONTENT.zones[place.zone]?.name ?? place.zone) : destination.label;
  if (context.scene === "ZONE") {
    if (place.kind === "GROUND" && place.zone === context.zoneId) return route("OBJECTIVE", destination.label);
    return route("TRANSPORTER", place.kind === "SPACE" ? QUEST_GUIDANCE.BOARD : flyTo);
  }
  if (place.kind === "GROUND") {
    const docked = !!station && context.dockedAt === station.id, beamDown = say(QUEST_GUIDANCE, "BEAM_DOWN", CONTENT.zones[place.zone]?.name ?? place.zone);
    if (context.scene === "HELM") return docked ? route("LEAVE_HELM", beamDown) : route("DOCK", flyTo);
    return docked ? route("TRANSPORTER", beamDown) : route("HELM", flyTo);
  }
  return context.scene === "INTERIOR" ? route("HELM", destination.label) : route("OBJECTIVE", destination.label);
}
