// Every watched quest guides its next leg at the helm. Ground work routes to its station;
// offers and turn-ins are face-to-face only.
import { CONTENT, type Objective } from "../../shared/content";
import type { Vec3 } from "../../shared/flight";
import type { CharacterView } from "../../shared/protocol";
import { guidedObjective, questRoute } from "../../shared/quest-guidance";
import { courseGates } from "../../shared/race";
import { SOL, stationOfZone } from "../../shared/space";
import { regionOf } from "../../shared/deep-space";
import { isQuestWatched, watchedQuests, watchVersion } from "../hud/quest-watch";
import type { NavigationGuide } from "./markers";
import { SOL_RACE_GUIDES, type CourseRings } from "./race";
import { copyTable, say, template } from "../../shared/copy";

const RING_LABEL = copyTable("quest ring label", "control", { OF: template((ring: number, rings: number) => `Ring ${ring} of ${rings}`, [1, 3]) });

/** The tracked quest at the helm, and where its next space objective is met (null: anywhere). */
export interface QuestGuide {
  questId: string;
  name: string;
  marker: NavigationGuide | null;
}

const waypointGuides: ReadonlyMap<string, NavigationGuide> = new Map([...SOL.waypoints.values()].map(waypoint => [
  waypoint.id, { id: waypoint.id, position: waypoint.position, label: waypoint.name, waypointId: waypoint.id },
]));
const courseGuides = new WeakMap<Objective, NavigationGuide[]>();
const objectiveGuides = new WeakMap<Objective, NavigationGuide>();
for (const quest of Object.values(CONTENT.quests)) for (const objective of quest.objectives) {
  if (!objective.sequence || objective.place.kind !== "SPACE") continue;
  const gates = courseGates(objective.place.target);
  if (gates) courseGuides.set(objective, gates.map((gate, index) => ({
    id: `course:${objective.place.target}:${index}`, position: gate.position, label: say(RING_LABEL, "OF", index + 1, objective.count), objective,
  })));
}

/** Keep physical identities while carrying the selected objective's instructions and matching rules. */
function objectiveGuide(objective: Objective, done: number): NavigationGuide | null {
  if (objective.place.kind !== "SPACE") return null;
  if (objective.sequence && objective.activity !== "RACE") {
    const guides = courseGuides.get(objective);
    return guides?.[Math.min(done, guides.length - 1)] ?? null;
  }
  let guide = objectiveGuides.get(objective);
  if (!guide) {
    const anchor = objective.activity === "RACE"
      ? SOL_RACE_GUIDES.get(objective.place.target)?.beacon
      : waypointGuides.get(objective.place.target);
    if (!anchor) return null;
    guide = { ...anchor, label: objective.label, objective };
    objectiveGuides.set(objective, guide);
  }
  return guide;
}

/** Every watched quest guides its next leg, including travel to ground work. */
export function questGuides(character: Pick<CharacterView, "id" | "quests"> | null, dockedAt: string | null = null): QuestGuide[] {
  const guides: QuestGuide[] = [];
  for (const progress of character ? watchedQuests(character) : []) {
    const route = questRoute(progress, { scene: "HELM", dockedAt });
    if (!route) continue;
    const { quest, objective } = route;
    if (route.step !== "OBJECTIVE") {
      const station = route.place.kind === "GROUND" ? stationOfZone(SOL, route.place.zone) : null;
      guides.push({ questId: quest.id, name: quest.name, marker: station ? waypointGuides.get(station.id) ?? null : null });
      continue;
    }
    const done = objective ? progress.objectives.find(o => o.id === objective.id)?.current ?? 0 : 0;
    guides.push({
      questId: quest.id, name: quest.name,
      marker: objective ? objectiveGuide(objective, done) : null,
    });
  }
  return guides;
}

let marked: { character: Pick<CharacterView, "id" | "quests"> | null; dockedAt: string | null; watch: number; markers: readonly NavigationGuide[] } | null = null;

/**
 * The guides' markers each helm frame. They follow only the character (the shard replaces it on every change), the
 * dock and the watch set, so the list is kept until one of those changes; callers never mutate it.
 */
export function questMarkers(character: Pick<CharacterView, "id" | "quests"> | null, dockedAt: string | null): readonly NavigationGuide[] {
  if (marked && marked.character === character && marked.dockedAt === dockedAt && marked.watch === watchVersion) return marked.markers;
  const markers: NavigationGuide[] = [];
  for (const guide of questGuides(character, dockedAt)) if (guide.marker) markers.push(guide.marker);
  marked = { character, dockedAt, watch: watchVersion, markers };
  return markers;
}

const ringCourses = new WeakMap<Objective, CourseRings[]>();
const courseRegions = new WeakMap<CourseRings, string>();
const courseRegion = (course: CourseRings): string => {
  let id = courseRegions.get(course);
  if (id === undefined) courseRegions.set(course, id = regionOf(SOL, course.gates[0]!.position).id);
  return id;
};

/** Each watched quest's selected ordered GO course in this region, with independent next-gate progress. */
export function questRings(
  character: Pick<CharacterView, "id" | "quests"> | null,
  ship: Vec3, out: CourseRings[] = [],
): CourseRings[] {
  out.length = 0;
  if (!character) return out;
  const region = regionOf(SOL, ship).id;
  for (const progress of character.quests) {
    if (progress.ready || !isQuestWatched(character.id, progress.questId)) continue;
    const ring = guidedObjective(progress);
    if (!ring || ring.kind !== "GO" || ring.place.kind !== "SPACE" || !ring.sequence) continue;
    const next = progress.objectives.find(objective => objective.id === ring.id)?.current ?? 0;
    let courses = ringCourses.get(ring);
    if (!courses) {
      const all = courseGates(ring.place.target);
      if (!all) continue;
      const gates = ring.count < all.length ? all.slice(0, ring.count) : all;
      courses = gates.map((_, next) => ({ course: ring.place.target, gates, next }));
      ringCourses.set(ring, courses);
    }
    const course = courses[next];
    if (!course || courseRegion(course) !== region) continue;
    if (!out.some(other => other.course === course.course && other.next === next && other.gates.length === course.gates.length)) out.push(course);
  }
  return out;
}
