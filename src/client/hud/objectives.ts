import { copyTable, say, template } from "../../shared/copy";
import { CHEST_TOPS, CONTENT, type CabinLayout, type Objective, type Zone } from "../../shared/content";
import { arcadeGame } from "../../shared/arcade";
import { interactableFocus, ZONE_LAYOUTS } from "../../shared/world";
import type { CharacterView, Vec3 } from "../../shared/protocol";
import { npcEntityId } from "../../shared/protocol/entities";
import { availableQuests, lookAt } from "../../shared/quests";
import { objectiveProgressMet, objectiveProgressOpen, questRoute, type QuestPlaceContext } from "../../shared/quest-guidance";
import { mainPad } from "../../shared/pads";
import { isQuestWatched, watchedQuests } from "./quest-watch";

const OBJECTIVE_TEXT = copyTable("objective marker labels", "control", {
  RETURN_TO: template((name: string) => `Return to ${name}`, ["Mara Ellis"]),
  HAS_QUESTS: template((name: string) => `${name} has quests`, ["Mara Ellis"]),
});

export interface ObjectiveMarker {
  /** `${questId}:${objectiveId}` for objective ground; the NPC id for contacts. */
  id: string;
  /** The objective's label, or a contact's call to action (the tracker and the map show it, never the world). */
  label: string;
  position: Vec3;
  /**
   * How far over `position` the gem stands (m): on the marked thing itself, never over it. An interactable's work
   * focus; half the height of a find, a cabinet, a console or a training target; omitted for what lies in the floor (a
   * pad, an area, a spawn point). Every height is the thing's own, read from what builds or places it: none is tuned here.
   */
  rise?: number;
  kind: "CONTACT" | "OBJECTIVE";
  /** Quest offers and objective ground are yellow; ready turn-ins are yellow. */
  work?: "QUEST";
  /** OFFER: work to take ("!"); INCOMPLETE: a job under way to turn in here (grey "?"); READY: turn it in (yellow "?"). */
  contactState?: "OFFER" | "INCOMPLETE" | "READY";
  /** The NPC, enemy spawns or interactables this marker stands for (every place the objective is met). */
  targetIds: string[];
  /**
   * The person whose nameplate carries this mark: every contact's, and an objective's met at a person (talking to them).
   * Such a mark rides their plate over their name, as a turn-in's does, rather than floating at a fixed height.
   */
  npc?: string;
  /** Live enemy types whose nameplates carry this objective; the position remains its map/edge guide. */
  enemyIds?: string[];
  /** Every place it stands for when there are several: it stands on the one nearest the captain (`objectiveMarkers`). */
  places?: readonly Vec3[];
  /** An eligible objective, route or turn-in of any watched quest (never an offer). */
  tracked: boolean;
}

const CONTACT_RANK = { INCOMPLETE: 0, OFFER: 1, READY: 2 } as const;
/** Half a thing's height: where the gem stands on something that stands on the floor. */
const middleOf = (height: number) => height / 2;
/**
 * Where each walking contact (content `Zone.npcs[].walk`) is drawn, one array per contact for good: the world view
 * writes it each frame (view/ground.ts, through `contactDrawnAt`), and their marks hold that array itself, so a mark,
 * its distance and its pin on the map walk with them. Their post until they are first drawn.
 */
const WALKING = new Map(Object.values(CONTENT.zones).flatMap(zone => zone.npcs.flatMap(post => post.walk ? [[post.npc, [...post.position] as Vec3] as const] : [])));
const WALKING_ENTITIES = new Map([...WALKING].map(([npc, place]) => [npcEntityId(npc), place]));
/** Sets where entity `id` is drawn now, when it is a walking contact; nothing for anyone else. */
export function contactDrawnAt(id: string, at: Readonly<Vec3>) {
  const place = WALKING_ENTITIES.get(id);
  if (!place) return;
  place[0] = at[0];
  place[1] = at[1];
  place[2] = at[2];
}
/** A contact's place for a mark: a walking one's live array (`WALKING`), else their post. */
const contactPlace = (post: Zone["npcs"][number]): Vec3 => WALKING.get(post.npc) ?? [...post.position];

const centroid = (points: readonly (readonly [number, number, number])[]): Vec3 => {
  const sum = points.reduce((acc, p) => [acc[0] + p[0], acc[1] + p[1], acc[2] + p[2]], [0, 0, 0]);
  return [sum[0] / points.length, sum[1] / points.length, sum[2] / points.length];
};

interface ObjectiveGround {
  position: Vec3; rise: number; ids: string[]; enemyIds?: string[]; npc?: string;
}

/**
 * The places an objective is met in `zone`: one per enemy spawn point, interactable, quest container, training target,
 * arcade cabinet or area.
 */
function objectiveGround(objective: Objective, zone: Zone): ObjectiveGround[] {
  if (objective.place.kind !== "GROUND" || objective.place.zone !== zone.id) return [];
  const source = objective.kind === "GET" ? objective.source : undefined;
  if (source?.kind === "CONTAINER") {
    const container = zone.containers.find(container => container.id === source.container);
    return [...container ? [container, ...container.others ?? []] : []].map(place => ({ position: [...place.position], rise: middleOf(CHEST_TOPS[container!.model]), ids: [container!.id] }));
  }
  const target = objective.place.target;
  const npc = zone.npcs.find(n => n.npc === target);
  if (npc) return [{ position: contactPlace(npc), rise: 0, ids: [npc.npc], npc: npc.npc }];
  const thing = zone.interactables.find(i => i.id === target);
  if (thing) return [{ ...onObject(zone, thing), ids: [thing.id] }];
  const bag = zone.training?.find(t => t.id === target);
  if (bag) {
    const prop = ZONE_LAYOUTS[zone.id]?.flatMap(({ props }) => props).find(({ id }) => id === bag.prop);
    return [{ position: [...bag.position], rise: middleOf(prop?.footprint[1] ?? 0), ids: [bag.id] }];
  }
  const cabinet = zone.cabinets?.find(c => c.id === target);
  if (cabinet) {
    const item = CONTENT.items[arcadeGame(cabinet.game)?.cabinet ?? ""];
    return [{ position: [...cabinet.position], rise: middleOf(item?.kind === "DECOR" ? item.height : 0), ids: [cabinet.id] }];
  }
  const area = zone.areas.find(a => a.id === target);
  if (area) return [{ position: [...area.anchor], rise: 0, ids: [area.id] }];
  const pad = zone.pads.find(p => p.id === target);
  if (pad) return [{ position: [...pad.position], rise: 0, ids: [pad.id] }];
  const enemies = objective.kind === "GET" && objective.source?.kind === "DROP" ? objective.source.enemies : [target];
  return zone.spawns
    .filter(spawn => spawn.id === target || enemies.includes(spawn.enemy) || enemies.includes(CONTENT.enemies[spawn.enemy]?.family ?? ""))
    .flatMap(spawn => spawn.points.map(point => ({ position: [...point.position] as Vec3, rise: 0, ids: [spawn.id], enemyIds: [spawn.enemy] })));
}
/** An interactable's mark: its visual work point, pushed clear of the object's own solids. */
function onObject(zone: Zone, object: Zone["interactables"][number]): { position: Vec3; rise: number } {
  const focus = interactableFocus(zone.id, object);
  return { position: [focus[0], object.position[1], focus[2]], rise: focus[1] - object.position[1] };
}
/**
 * An objective's one marker, standing for all its places: on the place nearest `at` (where the captain stands), so it
 * guides to the nearest work; without one, on the place nearest the middle of them all (a real spawn point,
 * interactable or area, never an empty corridor between two).
 */
function objectiveSpot(objective: Objective, zone: Zone, at: Readonly<Vec3> | null): (ObjectiveGround & { places: Vec3[] }) | null {
  const places = objectiveGround(objective, zone);
  if (!places.length) return null;
  const spot = places.find(place => place.position === nearestPlace(places.map(p => p.position), at ?? centroid(places.map(p => p.position))))!;
  return {
    position: spot.position, rise: spot.rise, ids: [...new Set(places.flatMap((p) => p.ids))],
    ...(spot.enemyIds ? { enemyIds: [...new Set(places.flatMap(p => p.enemyIds ?? []))] } : {}),
    ...(spot.npc ? { npc: spot.npc } : {}),
    places: places.map(p => p.position),
  };
}
/** The one of `places` nearest `at`. */
export function nearestPlace(places: readonly Vec3[], at: Readonly<Vec3>): Vec3 {
  const gap = (p: Vec3) => Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]);
  return places.reduce((best, p) => (gap(p) < gap(best) ? p : best));
}

type MarkerCharacter = Pick<CharacterView, "id" | "quests" | "completedQuestIds"> | null;

/**
 * Visible guidance: one eligible unfinished objective per watched quest, each on its place nearest `at` (the
 * captain's feet), plus local contacts.
 */
export function objectiveMarkers(character: MarkerCharacter, zoneId: string | null, at: Readonly<Vec3> | null = null): ObjectiveMarker[] {
  return questMarkers(character, zoneId, true, at);
}

/** All eligible work, independent of map selection and watch state, for interactions, hover and sparkles. */
export function eligibleObjectiveMarkers(character: MarkerCharacter, zoneId: string | null): ObjectiveMarker[] {
  return questMarkers(character, zoneId, false, null);
}

function questMarkers(character: MarkerCharacter, zoneId: string | null, guidance: boolean, at: Readonly<Vec3> | null): ObjectiveMarker[] {
  const zone = zoneId ? CONTENT.zones[zoneId] : undefined;
  if (!character || !zone) return [];
  const markers: ObjectiveMarker[] = [];
  const contacts = new Map<string, ObjectiveMarker>();
  const contact = (npcId: string, state: "OFFER" | "INCOMPLETE" | "READY", label: string, tracked: boolean) => {
    const placement = zone.npcs.find((n) => n.npc === npcId);
    if (!placement) return;
    const id = npcId;
    const prior = contacts.get(id);
    if (prior && CONTACT_RANK[prior.contactState!] >= CONTACT_RANK[state]) {
      prior.tracked ||= tracked;
      return;
    }
    contacts.set(id, { id, label, position: contactPlace(placement), kind: "CONTACT", work: "QUEST", contactState: state, targetIds: [npcId], npc: npcId, tracked: tracked || !!prior?.tracked });
  };
  const active = new Set(character.quests.map((q) => q.questId));
  character.quests.forEach((progress) => {
    const quest = CONTENT.quests[progress.questId];
    if (!quest) return;
    const tracked = isQuestWatched(character.id, progress.questId);
    const route = tracked ? questRoute(progress, { scene: "ZONE", zoneId }) : null;
    if (guidance && route?.step === "TRANSPORTER") {
      const pad = mainPad(zone);
      markers.push({
        id: `${quest.id}:ROUTE`, label: route.instruction, position: [...pad.position], rise: 0, kind: "OBJECTIVE",
        work: "QUEST", targetIds: [pad.id], tracked: true,
      });
    }
    const turnIn = CONTENT.npcs[quest.turnIn]?.name ?? "them";
    if (progress.ready) {
      contact(quest.turnIn, "READY", say(OBJECTIVE_TEXT, "RETURN_TO", turnIn), tracked);
      return;
    }
    contact(quest.turnIn, "INCOMPLETE", quest.name, false);
    for (const objective of quest.objectives) {
      if (guidance && (!tracked || route?.step !== "OBJECTIVE" || route.objective?.id !== objective.id)) continue;
      if (objectiveProgressMet(progress, objective.id) || !objectiveProgressOpen(progress, objective)) continue;
      const spot = objectiveSpot(objective, zone, at);
      if (spot) markers.push({
        id: `${quest.id}:${objective.id}`, label: objective.label, position: spot.position, rise: spot.rise,
        kind: "OBJECTIVE", work: "QUEST", targetIds: spot.ids,
        ...(spot.enemyIds ? { enemyIds: spot.enemyIds } : {}),
        ...(spot.npc ? { npc: spot.npc } : {}),
        ...(spot.places.length > 1 ? { places: spot.places } : {}),
        tracked,
      });
    }
  });
  for (const questId of availableQuests(new Set(character.completedQuestIds), active)) {
    const quest = CONTENT.quests[questId]!;
    if (quest.giver) contact(quest.giver, "OFFER", say(OBJECTIVE_TEXT, "HAS_QUESTS", CONTENT.npcs[quest.giver]?.name ?? "Someone"), false);
  }
  // A thing with something for this captain to look at is work too, without a word of its own on hover (types.ts QuestLook).
  if (!guidance) for (const thing of zone.interactables) {
    const seen = lookAt(thing.id, character);
    if (seen) markers.push({ id: `${seen.quest.id}:${seen.look.id}`, label: "", ...onObject(zone, thing), kind: "OBJECTIVE", work: "QUEST", targetIds: [thing.id], tracked: false });
  }
  return [...contacts.values(), ...markers];
}

/** Aboard, every watched quest points to its cabin transporter or helm, never a person in space. */
export function cabinObjectiveMarkers(character: Pick<CharacterView, "id" | "quests"> | null, cabin: Pick<CabinLayout, "pad" | "floor" | "helm" | "furniture">, context: QuestPlaceContext): ObjectiveMarker[] {
  const markers: ObjectiveMarker[] = [];
  if (!character) return markers;
  const helm = helmConsole(cabin);
  for (const progress of watchedQuests(character)) {
    const route = questRoute(progress, context);
    if (!route) continue;
    const marker = { id: `${route.quest.id}:ROUTE`, label: route.instruction, kind: "OBJECTIVE", work: "QUEST", tracked: true } as const;
    if (route.step === "TRANSPORTER") {
      markers.push({ ...marker, position: [...cabin.pad], rise: 0, targetIds: ["SHIP_TRANSPORTER"] });
    } else if (helm) {
      const [minX, minZ, maxX, maxZ] = helm.box;
      markers.push({ ...marker, position: [(minX + maxX) / 2, cabin.floor, (minZ + maxZ) / 2], rise: middleOf(helm.height), targetIds: ["SHIP_HELM"] });
    }
  }
  return markers;
}
/** The console the helm is taken at: the console of the cabin's HELM fixture, wherever its captain placed it. */
export function helmConsole(cabin: Pick<CabinLayout, "furniture">): CabinLayout["furniture"][number] | undefined {
  return cabin.furniture.find(({ kind, role }) => role === "HELM" && kind === "HELM");
}
