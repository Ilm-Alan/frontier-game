// Actors named in the DOM layer `#world-markers`: quiet outlined names with attached difficulty levels, and one
// fixed-width flat reaction shields bar, always on an enemy's, on anyone else's while hurt or fighting. Every plate has
// the one style; the target's grows whole (PLATE_SELECTED_SCALE), its bar and a contact's job tag with its name.
// Every name stays at its projected anchor; overlapping names never suppress or displace one another.
// Chat bubbles (view/speech.ts) stand above the speaker's head from 2.25 m of the eye out to the local range, in
// depth order, above the complete nameplate while the actor speaks. A plate and its bubble show while any of the
// actor's body does (picking.ts bodySeen), then hold and fade once it is out of sight. The target's plate ignores
// walls and distance.
import type { Vec3 } from "../../engine/math";
import { markElement, rankMark, type RankStar } from "../hud/marks";
import { CONTACT_MARK, contactMarkScale, nameplateChildren, nameplateClass, PLATE_SELECTED_SCALE, plateBar } from "../hud/plate";
import { questMarkSymbol } from "../hud/symbols";
import { cssZoom, screenRect } from "../hud/dom";
import { createSpeech, SPEECH_GAP, type BubbleLine } from "./speech";
import { levelTone, type LevelTone } from "../hud/units";
import { resourceAt } from "../../shared/abilities";
import { CONTENT } from "../../shared/content";
import type { Entity } from "../../shared/protocol";
import { REACH } from "../../shared/reach";
import { lineOfSight, type Sight } from "../../shared/rules";
import type { ActorAnchors, ViewContext } from "./context";
import { npcEntityId } from "../../shared/protocol/entities";
import type { ObjectiveMarker } from "../hud/objectives";
import { STACK_TIER, stackIndex } from "./markers";
import { bodySeen, EyeSight, type Capsule } from "./picking";
import { BUBBLE_RANGE, limit, measured, PLATE_RANGE } from "../visibility";

/** Bubbles keep clear of the eye; how far they reach is `BUBBLE_RANGE` (visibility.ts). */
const BUBBLE_NEAR = 2.25;
/** A wreck names itself only when selected or in reach to loot: a fight's wrecks would otherwise crowd the view. */
const WRECK_PLATE_METRES = REACH.loot.metres;

/** Where the stack order stops counting a thing: past the plate's hold (visibility.ts). */
const PLATE_LEAVE = PLATE_RANGE.enter + PLATE_RANGE.hold;

const OUT_OF_SIGHT_HOLD_MS = 500;
const OUT_OF_SIGHT_FADE_MS = 500;
/**
 * A plate's colour by what the actor is (players chalk), as CSS colours: an enemy by its stance toward you (the
 * server's `hostile`), red when it would attack you or is fighting your party, yellow when it attacks only if attacked.
 */
type PlateTone = "contact" | "hostile" | "neutral" | "down" | "player";
/** How a plate reads: its words and its colour, the enemy's rank star, and its tag (a contact's job, a captain's `<AFK>`). */
interface PlateLook {
  name: string; level: number | undefined; tone: PlateTone; star: RankStar | null; tag: string;
  difficulty?: LevelTone;
  selected: boolean;
}

interface Plate {
  element: HTMLSpanElement; key: string;
  x: number; bottom: number; seen: boolean; pickable: boolean;
  /** Whether a click may take it this frame: not a captain the transporter is taking away. */
  touchable: boolean;
  bodyX: number; bodyY: number;
  /** Its opacity as last written: how much of the figure under it stands (Actors.presence); "" whole. */
  opacity: string;
  /** The actor quest glyph's displayed scale, independent of selection growth. */
  contactScale: string;
  contact: HTMLElement | null; markId: string;
  /** Its z-index (markers.ts stackIndex), as last written. */
  stack: string;
  /** The shields bar under the name (nameplateShields), and the share it last drew. */
  shields: HTMLElement | null; share: string;
}

/** Eligible plates stay over their actors, even in crowds or beneath another UI element. */
function createNameplates(layer: HTMLElement) {
  const root = document.createElement("div");
  root.className = "nameplate-layer";
  layer.append(root);
  const plates = new Map<string, Plate>();
  const frame: Plate[] = [];
  let zoom = 1;
  function removeMark(plate: Plate) {
    if (!plate.contact) return;
    plate.contact.remove();
    plate.contact = null;
    plate.markId = "";
    plate.key = "";
  }
  return {
    begin() {
      frame.length = 0;
      zoom = cssZoom(root);
      return zoom;
    },
    /** `x`, `y`: projected CSS px; `shields`: the share left (0–1) or null for none; `presence`: its opacity, 0–1. */
    add(id: string, look: PlateLook, x: number, y: number, shields: number | null,
      contact: ObjectiveMarker | undefined, contactScale: string, bodyX: number, bodyY: number, stack: number,
      presence: number, touchable: boolean) {
      let plate = plates.get(id);
      if (!plate) {
        const element = document.createElement("span");
        // The tutorial pulses a contact's mark by its actor.
        element.dataset.actor = id;
        root.append(element);
        plate = {
          element, key: "", x: 0, bottom: 0, bodyX: 0, bodyY: 0, seen: false, pickable: false, touchable: true, opacity: "",
          contactScale: "", contact: null, markId: "", stack: "", shields: null, share: "",
        };
        plates.set(id, plate);
      }
      plate.markId = contact?.id ?? "";
      const key = `${look.tone}|${look.star}|${look.level ?? ""}|${look.difficulty ?? ""}|${look.name}|${look.tag}|${look.selected}|${contact ? `${contact.kind}|${contact.contactState}|${contact.work ?? "QUEST"}` : ""}`;
      if (plate.key !== key) {
        plate.key = key;
        plate.element.className = nameplateClass(look);
        plate.element.replaceChildren();
        plate.contact = null;
        plate.contactScale = "";
        let mark: HTMLElement | null = null;
        if (contact) {
          mark = document.createElement("span");
          mark.className = `world-marker world-marker-contact${contact.kind === "OBJECTIVE" ? " world-marker-objective" : contact.contactState === "INCOMPLETE" ? " incomplete" : contact.contactState === "READY" ? " ready" : ""}`;
          mark.dataset.work = contact.work ?? "QUEST";
          const symbol = questMarkSymbol(contact);
          mark.dataset.role = symbol.role;
          mark.append(markElement(symbol.mark));
          plate.contact = mark;
        }
        plate.element.append(...nameplateChildren(look, mark));
        plate.shields = null;
        plate.share = "";
      }
      if (plate.contact && plate.contactScale !== contactScale) {
        plate.contact.style.setProperty("--contact-scale", plate.contactScale = contactScale);
      }
      if (shields !== null && !plate.shields) {
        plate.shields = plateBar("span.nameplate-shields", "nameplate-fill").bar;
        plate.element.append(plate.shields);
      }
      if (shields === null && plate.shields) {
        plate.shields.remove();
        plate.shields = null;
        plate.share = "";
      }
      if (plate.shields && shields !== null) {
        const share = Math.max(0, Math.min(1, shields)).toFixed(3);
        if (share !== plate.share) plate.shields.style.setProperty("--fill", plate.share = share);
      }
      plate.x = x;
      plate.bottom = y;
      plate.bodyX = bodyX;
      plate.bodyY = bodyY;
      plate.seen = true;
      plate.touchable = touchable;
      const opacity = presence < 1 ? presence.toFixed(3) : "";
      if (plate.opacity !== opacity) plate.element.style.opacity = plate.opacity = opacity;
      const order = String(stack);
      if (plate.stack !== order) plate.element.style.zIndex = plate.stack = order;
      frame.push(plate);
      // Restore layout before speech measures its anchor above this complete plate.
      plate.element.hidden = false;
      return plate.element;
    },
    /** Hide plates not drawn this frame immediately, without changing distance eligibility. */
    end() {
      for (const plate of plates.values()) {
        plate.pickable = plate.seen && plate.touchable;
        if (plate.element.hidden === plate.seen) plate.element.hidden = !plate.seen;
        plate.seen = false;
      }
      for (const plate of frame) {
        if (!plate.element.hidden) plate.element.style.transform = `translate(${(plate.x / zoom).toFixed(1)}px, ${(plate.bottom / zoom).toFixed(1)}px)`;
      }
    },
    /** Pick the visible plate and its bridge down to the head, leaving mouse drags on the canvas. */
    pick(x: number, y: number): string | null {
      // Where plates overlap, the click belongs to the one drawn on top.
      let found: string | null = null, topmost = -Infinity;
      for (const [id, plate] of plates) {
        if (!plate.pickable || plate.element.hidden || Number(plate.stack) <= topmost) continue;
        const rect = screenRect(plate.element);
        if (y < rect.top || y > Math.max(rect.bottom, plate.bodyY)) continue;
        const shift = y > rect.bottom ? (plate.bodyX - plate.x) * (y - rect.bottom) / (plate.bodyY - rect.bottom) : 0;
        if (x >= rect.left + shift && x <= rect.right + shift) {
          found = id;
          topmost = Number(plate.stack);
        }
      }
      return found;
    },
    /** Removed objectives cannot leave their glyph behind on a hidden plate. */
    retainMarks(ids: ReadonlySet<string>) {
      for (const plate of plates.values()) if (!ids.has(plate.markId)) removeMark(plate);
    },
    removeMark(id: string) {
      const plate = plates.get(id);
      if (plate) removeMark(plate);
    },
    remove(id: string) {
      plates.get(id)?.element.remove();
      plates.delete(id);
    },
    /** The top centre of `id`'s plate as last placed, screen px; false when it has none showing. */
    top(id: string, out: { x: number; y: number }): boolean {
      const plate = plates.get(id);
      if (!plate || plate.element.hidden) return false;
      out.x = plate.x;
      out.y = screenRect(plate.element).top;
      return true;
    },
    /** Drops the plates of actors no longer here (a captain the transporter took, once gone). */
    sweep(present: ReadonlySet<string>) {
      for (const [id, plate] of plates) if (!present.has(id)) {
        plate.element.remove();
        plates.delete(id);
      }
    },
  };
}

/**
 * Which of the marks over one person their plate shows: a turn-in that is ready, over work to do there (someone to
 * talk to), over a quest on offer, over a job under way that is handed in to them.
 */
const PLATE_RANK = (mark: ObjectiveMarker) =>
  mark.kind === "OBJECTIVE" ? 2 : mark.contactState === "READY" ? 3 : mark.contactState === "OFFER" ? 1 : 0;

/** An actor as the labels read it. */
type LabelActor = Pick<Entity, "id" | "name" | "kind" | "level" | "hostile" | "rank" | "defeated" | "shields" | "inCombat" | "state" | "npcId" | "enemyId" | "afk">;

/** This frame's view of the local player: where they stand, whether the actors are drawn, who they are and select. */
interface LabelFrame {
  position: Vec3 | null;
  /** The actors are drawn (on foot: the zone or a ship's interior); false hides every bubble and plate. */
  visible: boolean;
  localId: string | null;
  localLevel: number;
  selectedId: string | null;
  /** Client clock (performance.now() ms): lines whose `until` has passed are dropped. */
  now: number;
  /** Server clock (ms): the shields bars read their regenerating meters at it. */
  serverNow: number;
  /** What hides an actor's plate and bubble from the eye: the walls of the place drawn, never the scenery inside a room. */
  occluders: Sight;
  /** Captains the transporter is taking away: their plates stay over the going figure, fading with it, never picked. */
  departing: Iterable<LabelActor>;
}

/**
 * The plate an actor gets at `range` metres (null: none): everyone in view within the plate range is named, enemies
 * included (no hover or fight needed), but a wreck only when selected or in reach. It reads as the actor is: an enemy
 * by its stance toward you (a training target as a neutral one), an elite or boss one starred, anyone down greyed.
 */
function plateOf(actor: LabelActor, range: number, selectedId: string | null, playerLevel = 1): { look: PlateLook } | null {
  if (actor.kind === "PLAYER" && actor.defeated) return null;
  if (actor.kind === "CORPSE" && actor.id !== selectedId && range > WRECK_PLATE_METRES) return null;
  const tone: PlateTone = actor.kind === "CORPSE" || actor.defeated ? "down"
    : actor.kind === "ENEMY" ? actor.hostile ? "hostile" : "neutral"
    : actor.kind === "TRAINING" ? "neutral" : actor.kind === "NPC" ? "contact" : "player";
  const job = actor.kind === "NPC" ? CONTENT.npcs[actor.npcId ?? ""]?.job : undefined;
  return {
    look: {
      name: actor.name, level: actor.kind === "PLAYER" ? undefined : actor.level,
      tone, star: rankMark(actor.rank), tag: actor.kind === "PLAYER" && actor.afk ? "<AFK>" : job ? `<${job}>` : "",
      difficulty: actor.kind === "ENEMY" && actor.level !== undefined ? levelTone(playerLevel, actor.level) : undefined,
      selected: actor.id === selectedId,
    },
  };
}

/**
 * The share of shields a plate's bar draws, or null for none: an enemy's (a training target's too) always, so a plate
 * reads the same targeted or not; anyone else's while hurt or fighting. Defeated actors never carry a live bar.
 */
function nameplateShields(actor: LabelActor, serverNow: number): number | null {
  if (!actor.shields || actor.kind === "CORPSE" || actor.defeated) return null;
  const share = resourceAt(actor.shields, serverNow) / actor.shields.max;
  return actor.kind === "ENEMY" || actor.kind === "TRAINING" || share < 1 || actor.inCombat ? share : null;
}

/** Where the labels stand on an actor, and how much of its figure stands (Actors.presence), its plate's opacity. */
interface LabelAnchors extends ActorAnchors {
  presence(id: string): number;
  /** The actor's standing body as the pointer picks it, into `out`; false for one with none (a wreck), seen by where its name stands. */
  body(id: string, out: Capsule): boolean;
}

/**
 * The actors' names on screen: `sync` once per frame after the render, at their projected anchors;
 * `bubble` a chat line over an actor; `remove` when an actor leaves.
 * Contact and enemy quest glyphs live inside their plate, sharing its visibility.
 */
export function createLabels(ctx: ViewContext, anchors: LabelAnchors, layer: HTMLElement) {
  const nameplates = createNameplates(layer);
  const speech = createSpeech(layer);
  /** Each person's plate mark (the best of `PLATE_RANK`), and the ids of every mark over them, which it stands in for. */
  const contacts = new Map<string, ObjectiveMarker>();
  const personMarks = new Map<string, string[]>();
  const enemyObjectives = new Map<string, ObjectiveMarker>();
  const nearbyActors = new Set<string>();
  /** The actors whose bubble was drawn last frame: `limit`'s `drawn` for a bubble. */
  const bubbling = new Set<string>();
  const shownContacts = new Set<string>();
  /** The actors of the last sync: a line for anyone else has nowhere to appear. */
  const present = new Set<string>();
  /** When each actor's body last showed (the frame's `now`, ms): what the out-of-sight hold runs from. */
  const seenAt = new Map<string, number>();
  const capsule: Capsule = { base: [0, 0, 0], height: 0, radius: 0 };
  const point: Vec3 = [0, 0, 0];
  const screen = { x: 0, y: 0 };
  const sight = new EyeSight();
  const raised: Vec3 = [0, 0, 0], raisedScreen = { x: 0, y: 0 };
  const body: Vec3 = [0, 0, 0], bodyScreen = { x: 0, y: 0 };
  const floatHead: Vec3 = [0, 0, 0];

  /** Where an actor's bubble and plate stand: its `overhead` anchor (over a machine's head, the person's crown). */
  function head(id: string, out: Vec3): boolean {
    return anchors.anchor(id, "overhead", out);
  }
  /** This sync's eye, its unit look, and the plates' CSS zoom. */
  let eye: Readonly<Vec3> = point, plateZoom = 1;
  const forward: Vec3 = [0, 0, 0];

  /** One actor's plate and bubble this frame; `departing`: the transporter is taking it, so a click never takes it. */
  function label(actor: LabelActor, frame: LabelFrame, departing: boolean) {
    present.add(actor.id);
    if (actor.defeated || actor.kind === "CORPSE") nameplates.removeMark(actor.id);
    // A figure the transporter is forming or taking carries its plate as much as it stands; none while it is all gone.
    const presence = anchors.presence(actor.id);
    const anchored = head(actor.id, point);
    const placed = frame.visible && anchored && presence > 0;
    const distance = anchored ? Math.hypot(point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]) : Infinity;
    const range = anchored && frame.position ? Math.hypot(point[0] - frame.position[0], point[2] - frame.position[2]) : distance;
    // A plate enters at its range and, once drawn, leaves at the hold's end: the held bound is exclusive, as the pre-policy rule was.
    // The target's stands at any distance, as it stands through walls.
    const away = measured(PLATE_RANGE, distance, range);
    if (actor.id === frame.selectedId || away <= limit(false, PLATE_RANGE) || nearbyActors.has(actor.id) && away < limit(true, PLATE_RANGE)) nearbyActors.add(actor.id);
    else nearbyActors.delete(actor.id);
    const plate = placed && actor.id !== frame.localId && nearbyActors.has(actor.id)
      ? plateOf(actor, range, frame.selectedId, frame.localLevel) : null;
    const speaking = speech.speaking(actor.id, frame.now) && placed && distance > BUBBLE_NEAR && measured(BUBBLE_RANGE, distance, range) <= limit(bubbling.has(actor.id), BUBBLE_RANGE);
    const projected = !!(plate || speaking) && ctx.project(point, screen);
    // One sight result owns every attached name, contact glyph and chat bubble: the body's, as the pointer's. The
    // target's stand through walls, as the target frame names it anyway.
    if (projected && (actor.id === frame.selectedId
      || (anchors.body(actor.id, capsule) ? bodySeen(eye, capsule, sight) : lineOfSight(eye, point, sight))))
      seenAt.set(actor.id, frame.now);
    const unseen = frame.now - (seenAt.get(actor.id) ?? -Infinity);
    const fade = Math.min(1, 1 - (unseen - OUT_OF_SIGHT_HOLD_MS) / OUT_OF_SIGHT_FADE_MS);
    const clear = projected && fade > 0;
    const contact = actor.kind === "ENEMY" && !actor.defeated ? enemyObjectives.get(actor.enemyId ?? "") : contacts.get(actor.id);
    // The target's name and speech read over quest work's, which reads over the rest; nearer over farther within each.
    const stack = stackIndex(actor.id === frame.selectedId ? STACK_TIER.target : contact ? STACK_TIER.quest : STACK_TIER.other, distance, PLATE_LEAVE);
    let shown = false;
    if (speaking && clear) {
      // Fixed screen size; draw order is the plate's.
      const depth = (point[0] - eye[0]) * forward[0] + (point[1] - eye[1]) * forward[1] + (point[2] - eye[2]) * forward[2];
      if (depth > 0) {
        speech.show(actor.id, actor.name, screen.x, screen.y, stack + 1, frame.now, 0, fade);
        shown = true;
      }
    }
    if (!shown) speech.hide(actor.id);
    if (shown) bubbling.add(actor.id); else bubbling.delete(actor.id);
    if (!plate || !projected || !clear) return;
    let contactScale = contact?.npc ? "1" : "0.5";
    if (contact?.npc) {
      raised[0] = point[0]; raised[1] = point[1] + CONTACT_MARK.rise; raised[2] = point[2];
      if (ctx.project(raised, raisedScreen)) contactScale = contactMarkScale((screen.y - raisedScreen.y) / plateZoom).toFixed(3);
    }
    const bodyProjected = anchors.anchor(actor.id, "head", body) && ctx.project(body, bodyScreen);
    const element = nameplates.add(actor.id, plate.look, screen.x, screen.y,
      nameplateShields(actor, frame.serverNow), contact, contactScale,
      bodyProjected ? bodyScreen.x : screen.x, bodyProjected ? bodyScreen.y : screen.y, stack, presence * fade, !departing);
    if (contact?.npc) {
      const size = CONTACT_MARK.size * Number(contactScale) * (plate.look.selected ? PLATE_SELECTED_SCALE : 1) * plateZoom;
      const top = screen.y - element.offsetHeight * plateZoom;
      if (screen.x - size / 2 >= 0 && screen.x + size / 2 <= innerWidth && top >= 0 && top + size <= innerHeight)
        for (const id of personMarks.get(actor.id) ?? []) shownContacts.add(id);
    }
    // Plate height is local to its layer; projected anchors remain viewport CSS pixels.
    if (shown && element) speech.show(actor.id, actor.name, screen.x, screen.y - element.offsetHeight * plateZoom, stack + 1, frame.now, SPEECH_GAP, fade);
  }

  return {
    pick: nameplates.pick,
    /** Where combat text over `id` stands, screen px: atop its plate, or at its plate's anchor while it shows none. */
    floatAnchor(id: string, out: { x: number; y: number }): boolean {
      return nameplates.top(id, out) || head(id, floatHead) && ctx.project(floatHead, out);
    },
    setObjectives(markers: readonly ObjectiveMarker[]) {
      contacts.clear();
      personMarks.clear();
      enemyObjectives.clear();
      for (const marker of markers) {
        if (marker.npc) {
          const id = npcEntityId(marker.npc), prior = contacts.get(id);
          if (!prior || PLATE_RANK(marker) > PLATE_RANK(prior)) contacts.set(id, marker);
          personMarks.set(id, [...personMarks.get(id) ?? [], marker.id]);
        } else for (const enemyId of marker.enemyIds ?? []) enemyObjectives.set(enemyId, marker);
      }
      nameplates.retainMarks(new Set(markers.map(marker => marker.id)));
    },
    /** Shows a chat line above an actor; the speaker's own actor carries the bubble. */
    bubble(actorId: string, line: BubbleLine) {
      if (present.has(actorId)) speech.say(actorId, line);
    },
    remove(id: string) {
      speech.drop(id);
      present.delete(id);
      seenAt.delete(id);
      nearbyActors.delete(id);
      bubbling.delete(id);
      nameplates.remove(id);
    },
    /** Places this frame's labels and returns the on-screen contact glyphs that replace navigation. */
    sync(actors: Iterable<LabelActor>, frame: LabelFrame): ReadonlySet<string> {
      plateZoom = nameplates.begin();
      speech.begin();
      const camera = ctx.camera();
      eye = camera.eye;
      sight.aim(frame.occluders, eye);
      forward[0] = camera.target[0] - eye[0]; forward[1] = camera.target[1] - eye[1]; forward[2] = camera.target[2] - eye[2];
      const length = Math.hypot(forward[0], forward[1], forward[2]) || 1;
      forward[0] /= length; forward[1] /= length; forward[2] /= length;
      present.clear();
      shownContacts.clear();
      for (const actor of actors) label(actor, frame, false);
      for (const actor of frame.departing) if (!present.has(actor.id)) label(actor, frame, true);
      // Bubbles and plates of actors no longer here, or bubbles with no lines left, go.
      speech.sweep(id => present.has(id));
      nameplates.sweep(present);
      for (const id of nearbyActors) if (!present.has(id)) nearbyActors.delete(id);
      for (const id of bubbling) if (!present.has(id)) bubbling.delete(id);
      for (const id of seenAt.keys()) if (!present.has(id)) seenAt.delete(id);
      nameplates.end();
      return shownContacts;
    },
  };
}
