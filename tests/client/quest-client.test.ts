import { describe, expect, test } from "bun:test";
import { questGuides, questRings } from "../../src/client/space/quest-client";
import { CONTENT, type Quest } from "../../src/shared/content";
import type { QuestProgress } from "../../src/shared/protocol";
import { courseGates, SOL_COURSES, type Course } from "../../src/shared/race";
import { SOL, stationById } from "../../src/shared/space";
import type { CourseRings } from "../../src/client/space/race";
import { setQuestWatched } from "../../src/client/hud/quest-watch";

const progress = (questId: string, done: Record<string, number> = {}, ready = false): QuestProgress => ({
  questId, ready,
  objectives: CONTENT.quests[questId]!.objectives.map((o) => ({ id: o.id, current: done[o.id] ?? 0, required: o.count })),
});

describe("quest guide", () => {
  test("no character or no quest has no helm guide; ground work routes to its station", () => {
    expect(questGuides(null)).toEqual([]);
    expect(questGuides({ id: "quest-fixture", quests: [] })).toEqual([]);
    const station = stationById(SOL, "ELLIS_YARD")!;
    expect(questGuides({ id: "quest-fixture", quests: [progress("PAPERWORK")] })[0]?.marker).toEqual({ id: station.id, position: station.position, label: station.name, waypointId: station.id });
  });

  test("the tracked quest guides its open space step ring by ring, then home to its contact", () => {
    const guide = (done: Record<string, number>, ready = false) => questGuides({ id: "quest-fixture", quests: [progress("YOUR_SHIP", done, ready)] })[0]!;
    const gates = courseGates("ELLIS_RINGS")!;
    const objective = CONTENT.quests.YOUR_SHIP!.objectives.find(objective => objective.sequence)!;
    expect(guide({}).marker).toEqual({ id: "course:ELLIS_RINGS:0", position: gates[0]!.position, label: `Ring 1 of ${gates.length}`, objective });
    expect(guide({ RINGS: 1 }).marker).toEqual({ id: "course:ELLIS_RINGS:1", position: gates[1]!.position, label: `Ring 2 of ${gates.length}`, objective });
    const yard = stationById(SOL, "ELLIS_YARD")!;
    expect(guide({ RINGS: gates.length }, true).marker).toEqual({ id: yard.id, position: yard.position, label: yard.name, waypointId: yard.id });
  });

  test("every watched quest keeps its next destination regardless of log order", () => {
    const captain = { id: "All space guides fixture", name: "All space guides fixture", quests: [progress("KESTREL_SIGNAL"), progress("ROCK_HOUNDS"), progress("PAPERWORK", {}, true)] };
    const markers = () => questGuides(captain).map(guide => guide.marker?.id);
    expect(markers()).toEqual(["KESTREL_WRECK", "GANTRY_ROCKS", "ELLIS_YARD"]);
    captain.quests.reverse();
    expect(markers()).toEqual(["ELLIS_YARD", "GANTRY_ROCKS", "KESTREL_WRECK"]);
    setQuestWatched(captain.id, "ROCK_HOUNDS", false);
    try {
      expect(markers()).toEqual(["ELLIS_YARD", "KESTREL_WRECK"]);
    } finally {
      setQuestWatched(captain.id, "ROCK_HOUNDS", true);
    }
    captain.quests = [progress("ROCK_HOUNDS", { SAMPLES: 4 }, true), progress("KESTREL_SIGNAL")];
    expect(markers()).toEqual(["FARADAY", "KESTREL_WRECK"]);
  });
});

describe("quest rings", () => {
  test("rings appear once the quest is taken, advance in order, and disappear once all are met", () => {
    const gates = courseGates("ELLIS_RINGS")!;
    expect(questRings(null, gates[0]!.position)).toEqual([]);
    expect(questRings({ id: "quest-fixture", quests: [] }, gates[0]!.position)).toEqual([]);
    for (let next = 0; next < gates.length; next++)
      expect(questRings({ id: "quest-fixture", quests: [progress("YOUR_SHIP", { RINGS: next })] }, gates[0]!.position)).toEqual([{ course: "ELLIS_RINGS", gates, next }]);
    expect(questRings({ id: "quest-fixture", quests: [progress("YOUR_SHIP", { RINGS: gates.length })] }, gates[0]!.position)).toEqual([]);
    expect(questRings({ id: "quest-fixture", quests: [progress("YOUR_SHIP")] }, SOL.bodies.find(body => body.id === "MARS")!.position)).toEqual([]);
  });

  test("all watched courses survive reordering, retain prerequisites, and merge identical physical progress", () => {
    const source = CONTENT.quests.YOUR_SHIP!, ring = source.objectives.find(objective => objective.sequence)!;
    const courseId = "QUEST_RING_FIXTURE", questId = "QUEST_RING_WORK";
    const courses = SOL_COURSES as Map<string, Course>, quests = CONTENT.quests as Record<string, Quest>;
    courses.set(courseId, { ...SOL_COURSES.get("ELLIS_RINGS")!, id: courseId });
    quests[questId] = {
      ...source, id: questId,
      objectives: [
        { ...ring, place: { kind: "SPACE", target: courseId } },
        { ...ring, id: "LOCKED", after: ring.id },
      ],
    };
    const captain = { id: "All course rings fixture", name: "All course rings fixture", quests: [progress("YOUR_SHIP"), progress(questId, { [ring.id]: 1 })] };
    const gates = courseGates("ELLIS_RINGS")!, out: CourseRings[] = [];
    const rings = () => questRings(captain, gates[0]!.position, out);
    try {
      expect(rings().map(course => [course.course, course.next])).toEqual([["ELLIS_RINGS", 0], [courseId, 1]]);
      const stable = [...out];
      captain.quests.reverse();
      expect(rings()).toBe(out);
      expect(out).toEqual([stable[1]!, stable[0]!]);
      expect(out[1]).toBe(stable[0]);
      setQuestWatched(captain.id, "YOUR_SHIP", false);
      expect(rings().map(course => course.course)).toEqual([courseId]);
      setQuestWatched(captain.id, "YOUR_SHIP", true);
      captain.quests[0]!.objectives.find(objective => objective.id === ring.id)!.current = ring.count;
      expect(rings()).toEqual([{ course: "ELLIS_RINGS", gates, next: 0 }]);
      captain.quests[0]!.objectives.find(objective => objective.id === "LOCKED")!.current = ring.count;
      captain.quests[1]!.objectives.find(objective => objective.id === ring.id)!.current = ring.count;
      expect(rings()).toEqual([]);
    } finally {
      setQuestWatched(captain.id, "YOUR_SHIP", true);
      delete quests[questId];
      courses.delete(courseId);
    }
  });
});
