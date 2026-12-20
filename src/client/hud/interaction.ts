// What the interact key, a click on the world and a click on a unit frame work, and the
// one definition of what each thing in the world offers the pointer and the key: its cursor, its reach, its prompt and
// its tooltip (`worldUse`, `worldTip`). No DOM beyond EventTarget (tests/hud).
import { copyTable, say, template } from "../../shared/copy";
import { CONTENT } from "../../shared/content";
import { motionAt, type CharacterView, type Entity, type QuestProgress, type Vec3 } from "../../shared/protocol";
import { combatRadius, distance, inAbilityRange } from "../../shared/rules";
import { padReaches } from "../../shared/pads";
import { interactionDistance, PAD_REACH, REACH } from "../../shared/reach";
import { shopOnly, wantsEnemy } from "../../shared/quests";
import type { ObjectiveMarker } from "./objectives";
import { rankWord } from "./marks";
import { attackable } from "./targeting";
import { zoneGeometry } from "../../shared/world";
import type { Tip } from "./tooltip";

/** What a world thing with no name of its own is called, in the world's tooltip and on the map alike. */
export const WORLD_NAMES = copyTable("world thing names", "name", { PAD: "Transporter pad" });
const WORLD_TEXT = copyTable("world prompts", "control", {
  TALK: template((name: string) => `Talk to ${name}`, ["Mara Ellis"]),
  LOOT: template((name: string) => `Loot ${name}`, ["Wreck"]),
  OPEN: template((name: string) => `Open ${name}`, ["Locked Pistol Case"]),
});
const WORLD_TIP = copyTable("world tooltip lines", "tooltip", {
  LEVEL: template((level: number) => `Level ${level}`, [5]),
  DEFEATED: "Defeated",
});

/** Things within this many metres of the nearest count as tied for the interact key; the one most ahead wins. */
export const INTERACT_TIE = 0.25;

export function interactionPrompt(found: { label: string } | null, onPad: boolean, inCombat: boolean): { label: string; unavailable: boolean } | null {
  if (found) return { label: found.label, unavailable: false };
  return onPad ? { label: "Transporter", unavailable: inCombat } : null;
}

/**
 * Whether `position` is within interaction reach of `entity`: its centre, with an optional addition for machinery
 * in zone `zoneId`. Machinery's authored position is its physical centre at deck height.
 */
export function inReach(entity: Entity, position: Vec3, zoneId: string | null): boolean {
  if (entity.kind === "NPC") return distance(position, entity.motion.position) <= REACH.talk.metres;
  if (entity.kind === "OBJECT") {
    const object = CONTENT.zones[zoneId ?? ""]?.interactables.find(({ id }) => id === entity.objectId);
    return !!object && interactionDistance(position, object) <= REACH.work.metres;
  }
  return distance(position, entity.motion.position) <= REACH.loot.metres;
}

/**
 * Whether `entity` holds something for this player, wherever they stand: a wreck or body with loot or
 * quest credit for them; a treasure chest with loot left; or an interactable or quest container an eligible objective
 * among `markers` needs. These are all eligible work, never the filtered map guidance. The interact key offers these
 * in reach; the view's stardust marks them (view/stardust.ts).
 */
export function offers(entity: Entity, markers: readonly ObjectiveMarker[]): boolean {
  if (entity.kind === "CORPSE") return !!(entity.tag?.loot || entity.tag?.quest);
  // Treasure chests carry their remaining loot in the tag; quest containers have none.
  if (entity.kind === "CHEST" && entity.tag) return entity.tag.loot;
  const id = entity.kind === "CHEST" ? entity.chestId : entity.kind === "OBJECT" ? entity.objectId : undefined;
  if (!id) return false;
  // Indexed: the view asks every frame.
  for (let i = 0; i < markers.length; i++)
    if (markers[i]!.kind === "OBJECTIVE" && markers[i]!.targetIds.includes(id)) return true;
  return false;
}

/** What a thing in the world does under the cursor: the act a click works on it, or nothing to do. */
export type UseRole = "default" | "talk" | "vendor" | "attack" | "loot" | "use";
/** Where the player stands and what they hold, as every world thing is judged against. */
export interface WorldContext {
  position: Vec3;
  zoneId: string | null;
  /** The farthest the bar's hostile abilities reach, mods included: an attack's reach. */
  range: number;
  markers: readonly ObjectiveMarker[];
  /** What the captain has underway and done, which decides what a person offers them. */
  character: Pick<CharacterView, "quests" | "completedQuestIds"> | null;
}
/** One thing in the world as the pointer and the interact key meet it. */
export interface WorldUse {
  /** The cursor's role over it (ui/cursors.ts): what a click works on it, or `default` when it offers nothing. */
  role: UseRole;
  /** Within the role's reach: the kit's range for an attack, the interact key's for the rest. */
  near: boolean;
  /** What the interact key's prompt says while the key works it from here (in reach), else null. */
  prompt: string | null;
}
const NOTHING: WorldUse = { role: "default", near: false, prompt: null };

/**
 * A transporter pad as a world thing (it is no replicated entity): the shared work picker finds it and
 * worldUse and worldTip meet it like any other, as `pad-<id>`.
 */
export function padEntity(id: string, zoneId: string | null): Entity | undefined {
  const pad = id.startsWith("pad-") ? CONTENT.zones[zoneId ?? ""]?.pads.find(candidate => `pad-${candidate.id}` === id) : undefined;
  return pad && { id, kind: "PAD", name: WORLD_NAMES.PAD, motion: motionAt([...pad.position]), asOf: 0 };
}

export function worldUse(entity: Entity, context: WorldContext): WorldUse {
  if (entity.kind === "ENEMY" || entity.kind === "TRAINING") {
    if (!attackable(entity)) return NOTHING;
    const floors = context.zoneId ? zoneGeometry(context.zoneId).world : null;
    return { role: "attack", near: inAbilityRange(context, entity.motion, context.range, combatRadius(entity), floors), prompt: null };
  }
  if (entity.kind === "NPC") {
    const near = inReach(entity, context.position, context.zoneId);
    // The coin over a person whose shop is all they offer this captain, whose press opens it straight away.
    const vendor = !!CONTENT.npcs[entity.npcId ?? ""]?.vendor && !!context.character && shopOnly(entity.npcId!, context.character);
    return { role: vendor ? "vendor" : "talk", near, prompt: near ? say(WORLD_TEXT, "TALK", entity.name) : null };
  }
  if (entity.kind === "PAD") {
    const near = padReaches(entity.motion.position, context.position, PAD_REACH.CLIENT);
    return { role: "use", near, prompt: near ? "Transporter" : null };
  }
  if (entity.kind !== "CORPSE" && entity.kind !== "CHEST" && entity.kind !== "OBJECT") return NOTHING;
  if (!offers(entity, context.markers)) return NOTHING;
  const near = inReach(entity, context.position, context.zoneId);
  const role = entity.kind === "OBJECT" ? "use" : "loot";
  if (!near) return { role, near, prompt: null };
  if (entity.kind === "OBJECT") {
    if (entity.channel) return { role, near, prompt: null };
    return { role, near, prompt: entity.name };
  }
  return { role, near, prompt: entity.kind === "CORPSE" || entity.opened ? say(WORLD_TEXT, "LOOT", entity.name) : say(WORLD_TEXT, "OPEN", entity.name) };
}

/**
 * Whether open objective `marker` wants `entity`: the thing it names, an enemy it is to defeat or take a drop from, or a
 * wreck still holding loot for this viewer that the drop may be among.
 */
function wants(entity: Entity, marker: ObjectiveMarker): boolean {
  if (marker.kind !== "OBJECTIVE") return false;
  const id = entity.objectId ?? entity.chestId ?? entity.trainingId ?? entity.npcId;
  if (id && marker.targetIds.includes(id)) return true;
  if (!entity.enemyId || (entity.kind !== "ENEMY" && entity.kind !== "CORPSE")) return false;
  const wreck = entity.kind === "CORPSE" || !!entity.defeated;
  if (wreck && !entity.tag?.loot) return false;
  const split = marker.id.indexOf(":");
  const objective = CONTENT.quests[marker.id.slice(0, split)]?.objectives.find(({ id: objectiveId }) => objectiveId === marker.id.slice(split + 1));
  if (!objective || (wreck && objective.kind !== "GET")) return false;
  return wantsEnemy(objective, entity.enemyId);
}

/**
 * What hovering `entity` says (the world tooltip): its name in its nameplate's colour, a contact's
 * job, an enemy's or a player's level, and each open objective of `quests` that wants it, with its count. A wreck or
 * body reads as it did alive, with Defeated under its level; its objectives are the drops it may still hold.
 */
export function worldTip(entity: Entity, markers: readonly ObjectiveMarker[], quests: readonly QuestProgress[]): Tip {
  const tip: Tip = { art: null, title: entity.name, tone: "common", lines: [] };
  const level = (right?: string) => {
    if (entity.level !== undefined) tip.lines.push({ text: say(WORLD_TIP, "LEVEL", entity.level), right, tone: "muted" });
  };
  switch (entity.kind) {
    case "NPC": {
      tip.tone = "contact";
      const job = CONTENT.npcs[entity.npcId ?? ""]?.job;
      if (job) tip.lines.push({ text: job, tone: "muted" });
      break;
    }
    case "ENEMY":
    case "CORPSE": {
      const wreck = entity.kind === "CORPSE" || !!entity.defeated;
      // A wreck is hostile to nobody (Encounters.hostile), so it takes its kind's colour.
      if (!wreck || entity.enemyId)
        tip.tone = (wreck ? CONTENT.enemies[entity.enemyId!]?.disposition === "HOSTILE" : entity.hostile) ? "hostile" : "neutral";
      level(rankWord(entity.rank));
      if (wreck) tip.lines.push({ text: say(WORLD_TIP, "DEFEATED"), tone: "muted" });
      break;
    }
    case "TRAINING":
      tip.tone = "neutral";
      break;
    case "PLAYER":
      level();
      break;
  }
  for (const marker of markers) {
    if (!marker.label || !wants(entity, marker)) continue;
    const split = marker.id.indexOf(":"), questId = marker.id.slice(0, split), objectiveId = marker.id.slice(split + 1);
    const done = quests.find(progress => progress.questId === questId)?.objectives.find(({ id }) => id === objectiveId);
    tip.lines.push({ text: marker.label, right: done && done.required > 1 ? `${done.current}/${done.required}` : undefined, tone: "quest" });
  }
  return tip;
}

/**
 * The thing the interact key works: among entities `label` names (null for anything unavailable or unreachable), the
 * nearest physical position, and among those as near (within INTERACT_TIE) the one most nearly ahead along `heading`.
 * The callback receives that centre distance; machinery may have an authored addition to its reach.
 * Targeting never adds priority.
 */
export function nearestInteractable(entities: Iterable<Entity>, position: Vec3, heading: number,
  label: (entity: Entity, reach: number) => string | null): { entity: Entity; label: string } | null {
  const found: { entity: Entity; label: string; reach: number; ahead: number }[] = [];
  for (const entity of entities) {
    const reach = distance(position, entity.motion.position);
    const text = label(entity, reach);
    if (!text) continue;
    const dx = entity.motion.position[0] - position[0], dz = entity.motion.position[2] - position[2], flat = Math.hypot(dx, dz);
    found.push({ entity, label: text, reach, ahead: flat > 1e-3 ? (dx * Math.sin(heading) + dz * Math.cos(heading)) / flat : 1 });
  }
  if (!found.length) return null;
  const nearest = Math.min(...found.map(({ reach }) => reach));
  const best = found.filter(({ reach }) => reach <= nearest + INTERACT_TIE)
    .sort((a, b) => b.ahead - a.ahead || a.reach - b.reach || a.entity.id.localeCompare(b.entity.id))[0]!;
  return { entity: best.entity, label: best.label };
}

/** A click's fixed role, independent of camera drag controls. */
export type ClickRole = "TARGET" | "INTERACT";
/** PointerEvent.button: left targets, right interacts. Callers filter other buttons. */
export const clickRole = (button: number): ClickRole => button === 2 ? "INTERACT" : "TARGET";

/**
 * A click without a drag targets an NPC, optionally also talking to them. Right-click always talks, works
 * interactables, selects an enemy and does what the first ability's key does (whatever the slot holds, through the same
 * function the key uses), or opens a player's menu. Non-targetable work remains usable
 * with either button. Only a left-click on empty ground clears the target.
 */
export function clickAct(kind: string | null, role: ClickRole, interactOnTarget: boolean): "USE" | "SELECT" | "ATTACK" | "MENU" | "CLEAR" | "NONE" {
  if (kind === null) return role === "TARGET" ? "CLEAR" : "NONE";
  if (kind === "NPC") return role === "INTERACT" || interactOnTarget ? "USE" : "SELECT";
  if (kind === "CORPSE" || kind === "OBJECT" || kind === "CHEST" || kind === "PAD") return "USE";
  if (role === "TARGET") return "SELECT";
  return kind === "ENEMY" || kind === "TRAINING" ? "ATTACK" : kind === "PLAYER" ? "MENU" : "SELECT";
}

/**
 * Unit frames use fixed player click actions: left selects, right opens the menu at viewport coordinates `at`.
 * Leaving the frame before release cancels the click. The browser's own menu never shows over it. A finger held on the
 * frame (input/touch.ts) is the right button's click, and its lift is then no click.
 */
export function frameClicks(frame: EventTarget, act: (act: "SELECT" | "MENU", at: { x: number; y: number }) => void) {
  let pressed: number | null = null;
  frame.addEventListener("pointerdown", (event) => { pressed = (event as MouseEvent).button; });
  frame.addEventListener("pointerleave", () => { pressed = null; });
  frame.addEventListener("pointerup", (event) => {
    const { button, clientX: x, clientY: y } = event as MouseEvent;
    const was = pressed;
    pressed = null;
    if (button !== was || (button !== 0 && button !== 2)) return;
    act(clickAct("PLAYER", clickRole(button), false) === "MENU" ? "MENU" : "SELECT", { x, y });
  });
  frame.addEventListener("longpress", (event) => {
    const { x, y } = (event as CustomEvent<{ x: number; y: number }>).detail;
    pressed = null;
    act("MENU", { x, y });
  });
  frame.addEventListener("contextmenu", (event) => event.preventDefault());
}
