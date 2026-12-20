import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cabinObjectiveMarkers, contactDrawnAt, eligibleObjectiveMarkers, helmConsole, objectiveMarkers } from "../../src/client/hud/objectives";
import { CONTENT, type Objective, type Quest } from "../../src/shared/content";
import { motionAt, npcEntityId, type Entity, type QuestProgress, type Vec3 } from "../../src/shared/protocol";
import { availableQuests, questComplete } from "../../src/shared/quests";
import { questDestination, questRoute } from "../../src/shared/quest-guidance";
import { cabinOf, SOL, stationOfZone } from "../../src/shared/space";
import { reseatFixtures, starterInterior } from "../../src/shared/interior";
import { setQuestWatched } from "../../src/client/hud/quest-watch";
import { installQuestWorld, QUEST_CONTAINER } from "../quest-world-fixture";
import { offers, worldTip, worldUse } from "../../src/client/hud/interaction";

const fixtures: string[] = [], quests = CONTENT.quests as Record<string, Quest>;
let restoreWorld: () => void;
beforeEach(() => { restoreWorld = installQuestWorld(); });
afterEach(() => {
  restoreWorld();
  for (const id of fixtures) delete quests[id];
  fixtures.length = 0;
});
function fixture(objectives: Objective[]): Quest {
  const id = `HUD_OBJECTIVES_${fixtures.length}`;
  const quest: Quest = {
    id, name: "Objectives fixture", level: 1, giver: "QUARTERMASTER", turnIn: "QUARTERMASTER", prerequisites: [],
    objectives, rewards: { xp: 0, credits: 0 }, text: { offer: "Work.", complete: "Done." },
  };
  quests[id] = quest;
  fixtures.push(id);
  return quest;
}

const ZONE = "FARADAY_STATION", YARD = "ELLIS_YARD";
const zone = CONTENT.zones[ZONE]!;
const progress = (questId: string, done: Record<string, number> = {}, ready = false): QuestProgress => ({
  questId, ready,
  objectives: CONTENT.quests[questId]!.objectives.map((o) => ({ id: o.id, current: done[o.id] ?? 0, required: o.count })),
});
const killQuest = CONTENT.questList.find((q) => q.objectives.length === 1 && q.objectives[0]!.kind === "DEFEAT"
  && zone.spawns.some((s) => s.enemy === q.objectives[0]!.target) && zone.npcs.some((n) => n.npc === q.turnIn))!;

describe("objective markers", () => {
  test.each([YARD, ZONE])("a brand-new character sees only local quest offers in %s", (zoneId) => {
    const markers = objectiveMarkers({ id: "quest-fixture", quests: [], completedQuestIds: [] }, zoneId);
    const offered = availableQuests(new Set(), new Set()).map((id) => CONTENT.quests[id]!.giver)
      .filter((npc): npc is string => !!npc && CONTENT.npcs[npc]!.zone === zoneId);
    expect(markers.map((m) => [m.id, m.kind, m.contactState])).toEqual([...new Set(offered)].map((npc) => [npc, "CONTACT", "OFFER"]));
    expect(markers[0]!.position).toEqual([...CONTENT.zones[zoneId]!.npcs.find((n) => n.npc === markers[0]!.id)!.position]);
  });

  test("a quest not yet taken is never tracked: no guide or edge pointer to its giver, anywhere", () => {
    for (const zoneId of Object.keys(CONTENT.zones)) {
      const offers = objectiveMarkers({ id: "quest-fixture", quests: [], completedQuestIds: [] }, zoneId);
      expect(offers.filter((m) => m.tracked || m.kind === "OBJECTIVE")).toEqual([]);
    }
    // Alongside work under way, the offers stay untracked too.
    const busy = objectiveMarkers({ id: "quest-fixture", quests: [progress("PAPERWORK")], completedQuestIds: [] }, ZONE);
    expect(busy.filter((m) => m.contactState === "OFFER" && m.tracked)).toEqual([]);
  });

  test("an open DEFEAT objective marks its enemies' spawns, tracked; the turn-in is not yet a gold ?", () => {
    const quest = killQuest, objective = quest.objectives[0]!;
    const markers = objectiveMarkers({ id: "quest-fixture", quests: [progress(quest.id)], completedQuestIds: [] }, ZONE);
    const spawn = zone.spawns.find((s) => s.enemy === objective.target)!;
    const marker = markers.find((m) => m.kind === "OBJECTIVE")!;
    expect([marker.label, marker.tracked]).toEqual([objective.label, true]);
    expect(marker.targetIds).toContain(spawn.id);
    expect(markers.find((m) => m.id === quest.turnIn)?.contactState).not.toBe("READY");
  });

  test("an objective met at many spawns marks the one nearest the captain, wherever they stand", () => {
    const quest = CONTENT.quests.STOLEN_VALVES!, tycho = CONTENT.zones.TYCHO!;
    const captain = { id: "quest-fixture", quests: [progress(quest.id)], completedQuestIds: [] };
    const homes = tycho.spawns.filter(s => s.enemy === "STRAY_SCRAPPER" || CONTENT.enemies[s.enemy]!.family === "STRAY_SCRAPPER").flatMap(s => s.points.map(p => p.position));
    const gap = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
    // At the keeper who gives it, then out at the farm: each time the stray nearest them, never one across the floor.
    for (const at of [tycho.npcs.find(n => n.npc === quest.giver)!.position, tycho.returns![0]!.position]) {
      const marker = objectiveMarkers(captain, "TYCHO", at).find(m => m.id === `${quest.id}:VALVES`)!;
      expect(gap(marker.position, at)).toBeCloseTo(Math.min(...homes.map(home => gap(home, at))));
    }
  });

  test("once every objective is met the ground marker goes and the turn-in shows a gold ?", () => {
    const quest = killQuest, objective = quest.objectives[0]!;
    const markers = objectiveMarkers({ id: "quest-fixture", quests: [progress(quest.id, { [objective.id]: objective.count }, true)], completedQuestIds: [] }, ZONE);
    expect(markers.filter((m) => m.kind === "OBJECTIVE" && m.id.startsWith(`${quest.id}:`))).toEqual([]);
    expect(markers.find((m) => m.id === quest.turnIn)).toMatchObject({ contactState: "READY", tracked: true });
  });

  test("Mara's turn-in waits for the registry; the report to Rosa is ready to hand in the moment it is taken", () => {
    const quest = CONTENT.quests.PAPERWORK!;
    for (const done of [{}, { SIGN: 1 }] as Record<string, number>[]) {
      const ready = questComplete(quest.id, done);
      const markers = objectiveMarkers({ id: "quest-fixture", quests: [progress(quest.id, done, ready)], completedQuestIds: ["YARD_SPARRING", "YOUR_SHIP"] }, YARD);
      expect(markers.find((marker) => marker.id === quest.turnIn)?.contactState).toBe(done.SIGN ? "READY" : "INCOMPLETE");
      expect(markers.some((marker) => marker.id === `${quest.id}:SIGN`)).toBe(!done.SIGN);
    }
    const breadcrumb = CONTENT.quests.REPORT_TO_ROSA!;
    expect(questComplete(breadcrumb.id, {})).toBe(true);
    const markers = objectiveMarkers({ id: "quest-fixture", quests: [progress(breadcrumb.id, {}, true)], completedQuestIds: ["YARD_SPARRING", "YOUR_SHIP", "PAPERWORK"] }, ZONE);
    expect(markers.find((marker) => marker.id === breadcrumb.turnIn)).toMatchObject({ contactState: "READY", tracked: true });
    expect(markers.filter((marker) => marker.kind === "OBJECTIVE")).toEqual([]);
  });

  test("losing carried quest items restores guidance and interaction even when their container looks opened", () => {
    const container = zone.containers.find(container => container.id === QUEST_CONTAINER)!;
    zone.containers = zone.containers.map(source => source === container
      ? { ...source, items: [{ item: "ORDER_CHIP", quantity: 2 }] } : source);
    const quest = fixture([
      { id: "CARGO", kind: "GET", target: "ORDER_CHIP", count: 2, label: "Recover cargo",
        place: { kind: "GROUND", zone: ZONE, target: container.id },
        source: { kind: "CONTAINER", container: container.id } },
      { id: "CORE", kind: "USE", target: "REACTOR_CORE", count: 1, label: "Lift core", feedback: "Core lifted",
        place: { kind: "GROUND", zone: ZONE, target: "REACTOR_CORE" } },
    ]);
    const state = progress(quest.id);
    const captain = { id: "Personal container fixture", name: "Personal container fixture", quests: [state], completedQuestIds: [] };
    const chest: Entity = { id: `chest-${container.id}`, chestId: container.id, kind: "CHEST", name: container.name,
      motion: motionAt([...container.position]), asOf: 0, opened: false };
    expect(objectiveMarkers(captain, ZONE).filter(marker => marker.kind === "OBJECTIVE"))
      .toMatchObject([{ id: `${quest.id}:CARGO`, targetIds: [container.id] }]);
    expect(eligibleObjectiveMarkers(captain, ZONE).filter(marker => marker.kind === "OBJECTIVE" && marker.id.startsWith(`${quest.id}:`)).map(marker => marker.id))
      .toEqual([`${quest.id}:CARGO`, `${quest.id}:CORE`]);
    expect(offers(chest, eligibleObjectiveMarkers(captain, ZONE))).toBe(true);

    state.objectives[0]!.current = 2;
    chest.opened = true;
    expect(objectiveMarkers(captain, ZONE).find(marker => marker.kind === "OBJECTIVE")?.id).toBe(`${quest.id}:CORE`);
    expect(offers(chest, eligibleObjectiveMarkers(captain, ZONE))).toBe(false);
    // The authoritative GET count falls with inventory when one carried item is destroyed.
    state.objectives[0]!.current = 1;
    expect(objectiveMarkers(captain, ZONE).filter(marker => marker.kind === "OBJECTIVE"))
      .toMatchObject([{ id: `${quest.id}:CARGO`, targetIds: [container.id] }]);
    for (const watched of [true, false]) {
      setQuestWatched(captain.id, quest.id, watched);
      try {
        const eligible = eligibleObjectiveMarkers(captain, ZONE);
        expect(objectiveMarkers(captain, ZONE).filter(marker => marker.kind === "OBJECTIVE")).toHaveLength(watched ? 1 : 0);
        expect(offers(chest, eligible)).toBe(true);
        expect(worldUse(chest, { position: [...container.position], zoneId: ZONE, range: 1, markers: eligible, character: captain }))
          .toMatchObject({ role: "loot", near: true });
        expect(worldTip(chest, eligible, captain.quests).lines.some(line => line.text === "Recover cargo")).toBe(true);
      } finally {
        setQuestWatched(captain.id, quest.id, true);
      }
    }
    state.objectives[0]!.current = 2;
    expect(offers(chest, eligibleObjectiveMarkers(captain, ZONE))).toBe(false);
    expect(objectiveMarkers(captain, ZONE).find(marker => marker.kind === "OBJECTIVE")?.id).toBe(`${quest.id}:CORE`);
  });

  test("a walking contact's mark, on the map and in the world, stands where they are drawn, not at their post", () => {
    const captain = { id: "Walking contact", quests: [progress("PLUMS_FOR_NAN", {}, true)], completedQuestIds: [] };
    const post = CONTENT.zones.TYCHO!.npcs.find(({ npc }) => npc === "TYCHO_COOK")!;
    expect(post.walk).toBeDefined();
    const mark = () => objectiveMarkers(captain, "TYCHO").find(marker => marker.id === "TYCHO_COOK")!;
    const held = mark();
    expect(held.contactState).toBe("READY");
    const away: Vec3 = [post.position[0] - 1.5, post.position[1], post.position[2] + 20];
    contactDrawnAt(npcEntityId("TYCHO_COOK"), away);
    // The mark already handed out follows, as one made now stands there.
    expect(held.position).toEqual(away);
    expect(mark().position).toEqual(away);
    contactDrawnAt(npcEntityId("TYCHO_COOK"), post.position);
  });
});

describe("the tracker", () => {
  test("each quest tracks one local objective alongside other quests and remote work", () => {
    const captain = { id: "Concurrent ground objectives", name: "Concurrent ground objectives", quests: [
      progress("CLEAR_THE_GARDEN_LINES", { SPRAYERS_DOWN: CONTENT.quests.CLEAR_THE_GARDEN_LINES!.objectives.find(({ id }) => id === "SPRAYERS_DOWN")!.count, VALVE_WEST: 1 }),
      progress("OPEN_THE_HOUSING"), progress("ROCK_HOUNDS"),
      progress("REPORT_TO_ROSA", {}, true),
    ], completedQuestIds: [] };
    const markers = objectiveMarkers(captain, ZONE);
    expect(markers.filter(marker => marker.tracked).map(marker => marker.id).sort()).toEqual([
      "CLEAR_THE_GARDEN_LINES:VALVE_SOUTH", "OPEN_THE_HOUSING:CUTTERS_DOWN",
      "ROCK_HOUNDS:ROUTE", "ROSA_ELLIS",
    ]);
    expect(markers.some(marker => marker.id === "CLEAR_THE_GARDEN_LINES:VALVE_WEST" || marker.id === "OPEN_THE_HOUSING:DESK")).toBe(false);
  });
});

describe("cross-mode quest routes", () => {
  test("flying to ground work routes through its dock and cabin transporter to the declared place", () => {
    const work = progress("PAPERWORK");
    const destination = questDestination(work)!;
    expect(destination.place.kind).toBe("GROUND");
    if (destination.place.kind !== "GROUND") throw new Error("ground fixture required");
    const station = stationOfZone(SOL, destination.place.zone)!;
    expect(questRoute(work, { scene: "HELM" })?.step).toBe("DOCK");
    expect(questRoute(work, { scene: "HELM", dockedAt: station.id })?.step).toBe("LEAVE_HELM");
    expect(questRoute(work, { scene: "INTERIOR", dockedAt: station.id })?.step).toBe("TRANSPORTER");
    expect(questRoute(work, { scene: "ZONE", zoneId: destination.place.zone })).toMatchObject({
      step: "OBJECTIVE", place: destination.place, objective: destination.objective,
    });
    const markers = cabinObjectiveMarkers({ id: "quest-fixture", quests: [work] }, cabinOf(starterInterior()), { scene: "INTERIOR", dockedAt: station.id });
    expect(markers[0]).toMatchObject({ position: cabinOf(starterInterior()).pad, targetIds: ["SHIP_TRANSPORTER"], tracked: true });
  });

  test("turn-ins always end at the NPC on the ground, and a wrong dock sends the captain back to the helm", () => {
    const work = progress("PAPERWORK", {}, true), quest = CONTENT.quests.PAPERWORK!;
    const npc = CONTENT.npcs[quest.turnIn]!;
    expect(questDestination(work)).toMatchObject({ objective: null, place: { kind: "GROUND", zone: npc.zone, target: quest.turnIn } });
    expect(questRoute(work, { scene: "INTERIOR", dockedAt: "FARADAY" })?.step).toBe("HELM");
    // Aboard every helm design, the helm's mark stands on its console, at its middle, within reach of taking the helm.
    for (const hull of Object.values(CONTENT.rooms).filter(design => design.role === "HELM").map(design => design.id)) {
      // The helm design alone at the origin, the starter's rooms stored: its fixtures reseat into it, as a helm swap does.
      const starter = starterInterior(), interior = reseatFixtures({ ...starter, rooms: [{ design: hull, placement: { position: [0, 0], rotation: 0 } },
        ...starter.rooms.filter(room => room.design !== hull).map(room => ({ ...room, placement: null }))] });
      const cabin = cabinOf(interior), [marker] = cabinObjectiveMarkers({ id: "quest-fixture", quests: [work] }, cabin, { scene: "INTERIOR", dockedAt: "FARADAY" });
      const helm = helmConsole(cabin)!, [minX, minZ, maxX, maxZ] = helm.box, [x, y, z] = marker!.position;
      expect([hull, x >= minX && x <= maxX && z >= minZ && z <= maxZ, y, marker!.rise, marker!.targetIds])
        .toEqual([hull, true, cabin.floor, helm.height / 2, ["SHIP_HELM"]]);
      expect(Math.hypot(x - cabin.helm[0], z - cabin.helm[2])).toBeLessThan(cabin.helmReach);
    }
  });
});
