import { describe, expect, test } from "bun:test";
import { nextTarget, targetable, type Targeter } from "../../src/client/hud/targeting";
import { CONTENT } from "../../src/shared/content";
import { mainPad } from "../../src/shared/pads";
import type { ActionId, Cast, Entity, Vec3 } from "../../src/shared/protocol";

// The arrival pad's open floor, facing +z (heading 0): "ahead" is +z, "behind" is −z.
const pad = mainPad(CONTENT.zones.FARADAY_STATION!).position;
const at = (dx: number, dz: number): Vec3 => [pad[0] + dx, pad[1], pad[2] + dz];
const player = at(0, 0);
const motion = (position: Vec3) => ({
  position, velocity: [0, 0, 0] as Vec3, orientation: [0, 0, 0, 1] as [number, number, number, number],
  acceleration: [0, 0, 0] as Vec3, angularVelocity: [0, 0, 0] as Vec3, locomotion: "GROUNDED" as const,
});
/** Each enemy cast's own action number. */
let casts = 0;
function enemy(id: string, position: Vec3, cast: Partial<Cast> | null = null, extra: Partial<Entity> = {}): Entity {
  return {
    id, kind: "ENEMY", name: id, level: 1, motion: motion(position), asOf: 0, hostile: true, state: "ACTIVE",
    cast: cast ? { actionId: ++casts as ActionId, abilityId: "LUNGE", startAt: 0, endAt: 1000, mobile: false, ...cast } : null, ...extra,
  };
}
const targeter = (struckAt: Record<string, number> = {}, now = 10_000): Targeter => ({
  selfId: "me", position: player, cameraYaw: Math.PI, range: 20, now, struckAt: new Map(Object.entries(struckAt)), zoneId: "FARADAY_STATION",
});
const ids = (entities: Entity[], t: Targeter, fightOnly = false) => targetable(entities, t, fightOnly).map(({ id }) => id);
const behind = at(0, -3), ahead = at(1, 3), aheadCentre = at(0, 2.5);

describe("Tab and the auto-target", () => {
  test("an enemy behind the player is found only while it attacks them", () => {
    expect(ids([enemy("idle", behind)], targeter())).toEqual([]);
    expect(ids([enemy("elsewhere", behind, { targetId: "someone" })], targeter())).toEqual([]);
    expect(ids([enemy("winding", behind, { targetId: "me" })], targeter())).toEqual(["winding"]);
    expect(ids([enemy("struck", behind)], targeter({ struck: 9_000 }))).toEqual(["struck"]);
    expect(ids([enemy("struck", behind)], targeter({ struck: 1_000 }))).toEqual([]);
  });

  test("enemies in front come first, those attacking the player before the rest, then an attacker behind", () => {
    const entities = [enemy("attacker-behind", behind, { targetId: "me" }), enemy("idle-centre", aheadCentre), enemy("attacker-ahead", ahead)];
    expect(ids(entities, targeter({ "attacker-ahead": 9_900 }))).toEqual(["attacker-ahead", "idle-centre", "attacker-behind"]);
  });

  test("the defeated, the evading, NPCs and enemies out of range are never picked", () => {
    const entities = [
      enemy("down", ahead, null, { defeated: true }), enemy("leaving", ahead, null, { state: "EVADING" }),
      { ...enemy("npc", ahead), kind: "NPC" }, enemy("far", at(0, 40)),
    ];
    expect(ids(entities, targeter())).toEqual([]);
  });

  test("Tab acquires a large body at weapon reach and excludes it just beyond the same boundary", () => {
    const t = { ...targeter(), range: 2 };
    const target = enemy("large", at(0, 3.451), null, { enemyId: "INDUSTRIAL_CUTTER" });
    expect(ids([target], t)).toEqual([]);
    target.motion.position = at(0, 3.45);
    expect(ids([target], t)).toEqual(["large"]);
  });

  test("Tab cycles through the candidates in order and wraps", () => {
    const entities = targetable([enemy("a", aheadCentre), enemy("b", ahead)], targeter());
    const first = nextTarget(entities, null)!;
    const second = nextTarget(entities, first)!;
    expect(second).not.toBe(first);
    expect(nextTarget(entities, second)).toBe(first);
    expect(nextTarget([], "a")).toBeNull();
  });
});
