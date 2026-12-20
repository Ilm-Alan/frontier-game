import { describe, expect, test } from "bun:test";
import { REACH } from "../../src/shared/reach";
import { clickAct, frameClicks, INTERACT_TIE, nearestInteractable, offers, worldUse } from "../../src/client/hud/interaction";
import type { ObjectiveMarker } from "../../src/client/hud/objectives";
import { motionAt, type ActionId, type Entity, type Vec3 } from "../../src/shared/protocol";
import { lineOfSight, sightOrigin, targetAnchor } from "../../src/shared/rules";
import { CONTENT } from "../../src/shared/content";
import { zoneGeometry } from "../../src/shared/world";

const at = (id: string, kind: string, position: Vec3): Entity => ({ id, kind, name: id, motion: motionAt(position), asOf: 0 });
/** What answers the key and how far it reaches, as the HUD words it, without quest or chest state. */
const label = (entity: Entity, reach: number) => entity.kind === "NPC" ? (reach <= REACH.talk.metres ? `Talk to ${entity.name}` : null)
  : reach <= REACH.talk.metres && ["OBJECT", "CORPSE", "CHEST"].includes(entity.kind) ? `Use ${entity.name}` : null;

describe("the interact key", () => {
  test("works the nearest thing in reach, never the target for being targeted", () => {
    // Mara Ellis (targeted, in talking reach) beside the registry table at hand.
    const mara = at("mara", "NPC", [3, 0, 0]), table = at("table", "OBJECT", [0, 0, 1.2]);
    expect(nearestInteractable([mara, table], [0, 0, 0], 0, label)?.entity.id).toBe("table");
    expect(nearestInteractable([mara, table], [2.5, 0, 0], 0, label)?.entity.id).toBe("mara");
  });

  test("reaches nothing past its reach, and nothing that doesn't answer it", () => {
    const drone = at("drone", "ENEMY", [0, 0, 1]), chest = at("chest", "CHEST", [0, 0, REACH.talk.metres + 0.5]);
    expect(nearestInteractable([drone, chest], [0, 0, 0], 0, label)).toBeNull();
  });

  test("of two as near, the one ahead wins; a clearly nearer one wins from anywhere", () => {
    const behind = at("behind", "CORPSE", [0, 0, -1.5]), ahead = at("ahead", "CHEST", [0.1, 0, 1.5 + INTERACT_TIE / 2]);
    expect(nearestInteractable([behind, ahead], [0, 0, 0], 0, label)?.label).toBe("Use ahead");
    expect(nearestInteractable([behind, ahead], [0, 0, 0], Math.PI, label)?.label).toBe("Use behind");
    const near = at("near", "CORPSE", [0, 0, -1]);
    expect(nearestInteractable([near, ahead], [0, 0, 0], 0, label)?.entity.id).toBe("near");
  });
});

describe("a click on the world", () => {
  test("right attacks enemies or opens player menus; left only selects them", () => {
    for (const interactOnTarget of [false, true]) {
      for (const kind of ["ENEMY", "TRAINING"]) {
        expect(clickAct(kind, "INTERACT", interactOnTarget)).toBe("ATTACK");
        expect(clickAct(kind, "TARGET", interactOnTarget)).toBe("SELECT");
      }
      expect(clickAct("PLAYER", "INTERACT", interactOnTarget)).toBe("MENU");
      expect(clickAct("PLAYER", "TARGET", interactOnTarget)).toBe("SELECT");
    }
  });

  test("on nothing, left clears the target and right leaves it", () => {
    for (const interactOnTarget of [false, true]) {
      expect(clickAct(null, "TARGET", interactOnTarget)).toBe("CLEAR");
      expect(clickAct(null, "INTERACT", interactOnTarget)).toBe("NONE");
    }
  });
});

describe("a click on a unit frame", () => {
  /** What the browser sends a frame (no DOM library here: a bare Event carries the button and where). */
  const send = (frame: EventTarget, type: string, button: number) =>
    frame.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { button, clientX: 40, clientY: 60 }));
  const click = (frame: EventTarget, button: number) => {
    send(frame, "pointerdown", button);
    send(frame, "pointerup", button);
  };
  /** A frame wired as the HUD wires your own and a party member's: what each click did, to whom, where. */
  const unitFrame = (id: string) => {
    const frame = new EventTarget(), done: string[] = [];
    frameClicks(frame, (act, at) => done.push(`${act} ${id} at ${at.x},${at.y}`));
    return { frame, done };
  };

  test("only a press let go on the frame counts, and the browser's menu never shows", () => {
    const { frame, done } = unitFrame("self");
    send(frame, "pointerup", 0);
    send(frame, "pointerdown", 0);
    send(frame, "pointerleave", 0);
    send(frame, "pointerup", 0);
    send(frame, "pointerdown", 0);
    send(frame, "pointerup", 2);
    click(frame, 1);
    expect(done).toEqual([]);
    expect(send(frame, "contextmenu", 2)).toBe(false);
  });
});

describe("what holds something for the player (the prompt's and the stardust's check)", () => {
  test("a wreck with loot, a treasure chest with loot left, a dropped salvage and a needed interactable; never a looted one or one nobody needs", () => {
    const tag = (loot: boolean) => ({ loot, xp: false, quest: false });
    const wreck = { ...at("wreck", "CORPSE", [0, 0, 0]), tag: tag(true) }, looted = { ...wreck, tag: tag(false) };
    const salvage = { ...at("salvage-1", "CHEST", [0, 0, 0]), tag: tag(true) };
    const crane = { ...at("object-CONSOLE", "OBJECT", [0, 0, 0]), objectId: "CONSOLE" };
    const need: ObjectiveMarker = { id: "Q:USE", label: "Use it", position: [0, 0, 0], kind: "OBJECTIVE", targetIds: ["CONSOLE"], tracked: false };
    expect(offers(wreck, [])).toBe(true);
    expect(offers(looted, [])).toBe(false);
    expect(offers(salvage, [])).toBe(true);
    expect(offers(crane, [need])).toBe(true);
    expect(offers(crane, [])).toBe(false);
    expect(offers(crane, [{ ...need, kind: "CONTACT" }])).toBe(false);
    expect(offers(at("mara", "NPC", [0, 0, 0]), [need])).toBe(false);
  });
  test("a quest container and an interactable offer only while a quest needs them", () => {
    const tin = { ...at("chest-TIN", "CHEST", [0, 0, 0]), chestId: "TIN" };
    const crate = { ...at("object-CRATE", "OBJECT", [0, 0, 0]), objectId: "CRATE" };
    const marker = (...ids: string[]): ObjectiveMarker => ({ id: "Q:FIND", label: "Find it", position: [0, 0, 0], kind: "OBJECTIVE", targetIds: ids, tracked: false });
    expect(offers(tin, [marker("TIN")])).toBe(true);
    expect(offers({ ...tin, opened: true }, [marker("TIN")])).toBe(true);
    expect(offers(tin, [marker("CRATE")])).toBe(false);
    expect(offers(tin, [])).toBe(false);
    expect(offers(crate, [marker("CRATE", "OTHER")])).toBe(true);
    expect(offers(crate, [marker("OTHER")])).toBe(false);
  });
});

describe("one definition of a world thing: its cursor, reach, prompt and tooltip", () => {
  const yard = CONTENT.zones.ELLIS_YARD!, registry = yard.interactables.find(({ id }) => id === "HULL_REGISTRY")!;
  const context = (markers: ObjectiveMarker[]) => ({ position: [...registry.position] as Vec3, zoneId: yard.id, range: 2.5, markers, character: null });

  test("the attack cursor uses the same inclusive body boundary as the weapon", () => {
    const machine = { ...at("cutter", "ENEMY", [0, 0, 21.451]), enemyId: "INDUSTRIAL_CUTTER" };
    const c = { ...context([]), position: [0, 0, 0] as Vec3, range: 20 };
    expect(worldUse(machine, c).near).toBe(false);
    machine.motion.position[2] = 21.45;
    expect(worldUse(machine, c).near).toBe(true);
  });

  test("obstacles and facing never hide in-range work, crates, loot or contacts; reach and state still gate them", () => {
    const zone = CONTENT.zones.FARADAY_STATION!;
    const wall = zoneGeometry(zone.id).boxes.find(box => box.kind === "WALL" && box.size[1] > 2 && Math.min(box.size[0], box.size[2]) < 1)!;
    const axis = wall.size[0] < wall.size[2] ? 0 : 2;
    const position: Vec3 = [wall.center[0], wall.center[1] - wall.size[1] / 2, wall.center[2]];
    const target: Vec3 = [...position];
    position[axis] -= wall.size[axis] / 2 + 0.5;
    target[axis] += wall.size[axis] / 2 + 0.5;
    expect(lineOfSight(sightOrigin(position), targetAnchor(target), zoneGeometry(zone.id).world.index)).toBe(false);
    const object = zone.interactables.find(({ id }) => id === "GARDEN_VALVE_EAST")!;
    const original = object.position;
    object.position = target;
    try {
      const marker: ObjectiveMarker = { id: "Q:USE", label: "Work", position: target, kind: "OBJECTIVE", targetIds: [object.id, "TIN"], tracked: false };
      const context = { position, zoneId: zone.id, range: 2.5, markers: [marker], character: null };
      const entities: Entity[] = [
        { ...at("work", "OBJECT", target), objectId: object.id },
        { ...at("treasure", "CHEST", target), tag: { loot: true, quest: false, xp: false } },
        { ...at("container", "CHEST", target), chestId: "TIN" },
        { ...at("corpse", "CORPSE", target), tag: { loot: true, quest: false, xp: false } },
        { ...at("contact", "NPC", target), npcId: "MARA_ELLIS" },
        { ...at("vendor", "NPC", target), npcId: Object.values(CONTENT.npcs).find(npc => npc.vendor)!.id },
      ];
      for (const entity of entities) {
        expect(worldUse(entity, context).near).toBe(true);
        expect(worldUse(entity, context).prompt).not.toBeNull();
        for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2])
          expect(nearestInteractable([entity], position, heading, candidate => worldUse(candidate, context).prompt)?.entity.id).toBe(entity.id);
        expect(worldUse(entity, { ...context, position: [target[0] + 100, target[1], target[2]] })).toMatchObject({ near: false, prompt: null });
      }
      expect(worldUse({ ...entities[0]!, channel: { actionId: 1 as ActionId, kind: "INTERACT", objectId: object.id, startAt: 0, endAt: 1000 } }, context).prompt).toBeNull();
      expect(worldUse(entities[0]!, { ...context, markers: [] }).role).toBe("default");
      expect(worldUse({ ...entities[3]!, tag: { loot: false, quest: false, xp: false } }, context).role).toBe("default");
    } finally {
      object.position = original;
    }
  });

});
