// The zone's dev ops (`zone.<name>`, `--dev` only; ShardBase dispatches them): the combat sandbox's powers and the
// shortcuts tests and the review environment use. Each throws an Error whose message the caller reads.
import { CONTENT } from "../../shared/content";
import { MOD_SOCKETS } from "../../shared/gear";
import { resourceAt } from "../../shared/abilities";
import type { Vec3 } from "../../shared/protocol/envelope";
import { quatYaw } from "../../shared/protocol/entities";
import { PROGRESSION, levelThreshold } from "../../shared/rules";
import { addItems } from "../character/character";
import { equip } from "../../shared/loadout";
import type { DevOp } from "../shard/base";
import { spaceShard } from "../shard/addresses";
import { shipOf } from "../system/ships";
import type { ZonePlayer, ZoneShard } from "./shard";
import type { AbilityPatch, ZoneSandbox } from "./sandbox";

const level = (value: unknown) => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > PROGRESSION.levelCap) throw new Error(`level: 1–${PROGRESSION.levelCap}`);
  return value;
};
const known = (id: unknown, registry: Readonly<Record<string, unknown>>, what: string) => {
  if (typeof id !== "string" || !registry[id]) throw new Error(`no ${what} ${String(id)}`);
  return id;
};

export function devOps(zone: ZoneShard, sandbox: ZoneSandbox): Record<string, DevOp<ZonePlayer>> {
  const now = () => zone.env.now();
  const done = (p: ZonePlayer) => {
    zone.refresh(p, now());
    zone.sync(p, now());
    zone.characters.flush(p.c);
  };
  return {
    defeat: {
      args: "{} — defeat yourself through authoritative damage, leaving salvage on your body outside an instance",
      run: (p) => {
        zone.devDefeat(p);
        return { defeated: p.combat.defeated, dropped: p.dropped };
      },
    },
    state: {
      args: "{} — level, weapon, god mode, run-speed multiplier, ability overrides and current sandbox fight vitals",
      inert: true,
      run: (p) => ({
        level: p.c.level, weaponItemId: p.c.weapon?.itemId ?? null, god: sandbox.isInvulnerable(p), speed: p.combat.devSpeed ?? 1, overrides: Object.fromEntries(sandbox.overrides),
        shields: resourceAt(p.combat.shields, now()), maxShields: p.combat.shields.max, defeated: p.combat.defeated,
        enemies: [...zone.encounters.bots.values()].filter(bot => bot.spawn.spawner === p.id).map(bot => ({
          id: bot.entity.id, enemyId: bot.enemy.id, shields: bot.entity.shields?.value ?? 0, defeated: !!bot.entity.defeated,
        })),
      }),
    },
    level: {
      args: "{ level } — set your character level; shields refilled",
      run: (p, args) => {
        zone.characters.setLevel(p.c, level(args.level));
        zone.refresh(p, now());
        zone.refill(p, now());
        done(p);
        return { level: p.c.level };
      },
    },
    xp: {
      args: "{ amount? } — XP paid as a kill's (default: just enough for the next level), so a level it reaches is a real one",
      run: (p, args) => {
        if (args.amount === undefined && p.c.level >= PROGRESSION.levelCap) throw new Error("at the level cap");
        const amount = args.amount ?? levelThreshold(p.c.level + 1) - p.c.xp;
        if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 1) throw new Error("amount: whole XP, at least 1");
        const levels = zone.characters.awardXp(p.c, amount, "KILL", "DEV");
        done(p);
        return { level: p.c.level, levels };
      },
    },
    equip: {
      args: "{ itemId } — create and equip an authored weapon, part or mod; one already equipped stays",
      run: (p, args) => {
        const itemId = known(args.itemId, CONTENT.items, "item"), definition = CONTENT.items[itemId]!;
        if (definition.kind !== "WEAPON" && definition.kind !== "PART" && definition.kind !== "MOD") throw new Error(`${itemId} is not equipment`);
        const c = p.c;
        // Staged again and again (a shot scenario every run): the same piece already worn is kept, not stacked up in the bags.
        const worn = definition.kind === "WEAPON" ? c.weapon : definition.kind === "PART" ? c.equipment[definition.socket]
          : MOD_SOCKETS.map(socket => c.equipment[socket]).find(stack => stack?.itemId === itemId);
        if (worn?.itemId === itemId) return { instanceId: worn.instanceId };
        const [stack] = addItems(c, [{ item: itemId, quantity: 1 }]);
        // In hand or worn, whatever was there going to the bags (the sandbox ignores combat and level).
        equip(c, stack!.instanceId, undefined, { anyLevel: true });
        zone.characters.derive(c);
        done(p);
        return { instanceId: stack!.instanceId };
      },
    },
    give: {
      args: "{ itemId, count? } — put items in your bags; answers the bags' stacks of it",
      run: (p, args) => {
        const count = args.count === undefined ? 1 : args.count;
        if (typeof count !== "number" || !Number.isInteger(count) || count < 1) throw new Error("count: a positive integer");
        const item = known(args.itemId, CONTENT.items, "item");
        zone.characters.give(p.c, [{ item, quantity: count }], "DEV");
        done(p);
        return { instanceIds: p.c.containers.flat().flatMap(stack => stack?.itemId === item ? [stack.instanceId] : []) };
      },
    },
    ship: {
      args: "{} — your ship's id and its space shard (for dev.goto)",
      inert: true,
      run: (p) => {
        const ship = shipOf(zone.env.db, p.id)!;
        return { shipId: ship.id, address: spaceShard(ship.state.position) };
      },
    },
    credits: {
      args: "{ amount } — add (or take) credits",
      run: (p, args) => {
        if (typeof args.amount !== "number" || !Number.isInteger(args.amount)) throw new Error("amount: an integer");
        zone.characters.addCredits(p.c, args.amount, "DEV");
        done(p);
        return { credits: p.c.credits };
      },
    },
    "unlocks.all": {
      args: "{ captain? } — every painted ship, room design, upgrade tier, decor and lighting mood unlock, to you or the named captain (live if in this zone, else saved)",
      run: (p, args) => {
        const result = zone.characters.unlockAll(p.c, args, [...zone.players.values()].map(peer => peer.c));
        done(p);
        return result;
      },
    },
    spawn: {
      args: "{ enemyId, level, count?, position?: [x, y, z] } — enemies in front of you (or at position), never respawning; yours, gone when you clear or leave",
      run: (p, args) => {
        const enemyId = known(args.enemyId, CONTENT.enemies, "enemy"), count = args.count === undefined ? 1 : args.count;
        if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 20) throw new Error("count: 1–20");
        const position = args.position;
        if (position !== undefined && (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)))
          throw new Error("position: [x, y, z]");
        const motion = p.entity.motion, yaw = quatYaw(motion.orientation);
        const ids: string[] = [];
        for (let i = 0; i < count; i++) {
          const at: Vec3 = position ? [...position as Vec3] : [
            motion.position[0] + Math.sin(yaw) * 6 + Math.cos(yaw) * (i - (count - 1) / 2) * 1.5, motion.position[1],
            motion.position[2] + Math.cos(yaw) * 6 - Math.sin(yaw) * (i - (count - 1) / 2) * 1.5];
          ids.push(zone.encounters.spawnDev(p.id, enemyId, level(args.level), at, yaw + Math.PI, now()).entity.id);
        }
        return { ids };
      },
    },
    clear: {
      args: "{} — remove every enemy you spawned in the sandbox",
      run: (p) => {
        zone.encounters.clearDev(p.id);
        return null;
      },
    },
    reset: {
      args: "{} — shields, Focus and Energy full, cooldowns (abilities' and consumables') and casts cleared, your sandbox enemies removed",
      run: (p) => {
        zone.combat.reset(p, now());
        p.c.cooldowns = {};
        p.c.dirty.add("cooldowns");
        zone.refill(p, now());
        zone.encounters.clearDev(p.id);
        done(p);
        return null;
      },
    },
    god: {
      args: "{ on } — take no damage",
      run: (p, args) => {
        if (typeof args.on !== "boolean") throw new Error("on: boolean");
        sandbox.setInvulnerable(p, args.on);
        return { god: sandbox.isInvulnerable(p) };
      },
    },
    speed: {
      args: "{ multiplier } — run speed times 1–10, in and out of combat (1 restores)",
      run: (p, args) => {
        const multiplier = args.multiplier;
        if (typeof multiplier !== "number" || !(multiplier >= 1 && multiplier <= 10)) throw new Error("multiplier: 1–10");
        p.combat.devSpeed = multiplier;
        zone.sync(p, now());
        return { speed: multiplier };
      },
    },
    ability: {
      args: "{ abilityId, patch: { [dotted authored key]: number } | null } — live-override an ability's numbers in this zone (null restores)",
      run: (_p, args) => {
        const abilityId = known(args.abilityId, CONTENT.abilities, "ability");
        const patch = args.patch;
        if (patch !== null && (!patch || typeof patch !== "object" || Array.isArray(patch) ||
          !Object.values(patch).every((v) => typeof v === "number" && Number.isFinite(v))))
          throw new Error("patch: { key: number } or null");
        sandbox.patch(abilityId, patch as AbilityPatch | null);
        for (const player of zone.players.values()) {
          zone.refresh(player, now());
          zone.sync(player, now());
        }
        return { abilityId, overrides: sandbox.overrides.get(abilityId) ?? {} };
      },
    },
    quest: {
      args: "{ questId, state: NONE | ACTIVE | READY | DONE, progress?: { objectiveId: count } } — put a quest in a state (READY meets every objective; ACTIVE starts at `progress`)",
      run: (p, args) => {
        const questId = known(args.questId, CONTENT.quests, "quest"), quest = CONTENT.quests[questId]!, c = p.c;
        const state = args.state, progress = args.progress ?? {};
        if (state !== "NONE" && state !== "ACTIVE" && state !== "READY" && state !== "DONE") throw new Error("state: NONE | ACTIVE | READY | DONE");
        if (typeof progress !== "object" || Array.isArray(progress) || !Object.entries(progress).every(([id, count]) =>
          quest.objectives.some(objective => objective.id === id && typeof count === "number" && Number.isInteger(count) && count >= 0 && count <= objective.count)))
          throw new Error("progress: { objectiveId: count } of this quest's objectives, each within its count");
        c.quests.delete(questId);
        c.completed.delete(questId);
        if (state === "ACTIVE") c.quests.set(questId, { ...progress as Record<string, number> });
        if (state === "DONE") c.completed.add(questId);
        if (state === "READY") {
          const collect = quest.objectives.filter(({ kind }) => kind === "GET").map(({ target, count }) => ({ item: target, quantity: count }));
          if (collect.length) addItems(p.c, collect);
          c.quests.set(questId, Object.fromEntries(quest.objectives.map(({ id, count }) => [id, count])));
        }
        c.dirty.add("quests").add("completedQuestIds");
        zone.areaEvents(p);
        done(p);
        return null;
      },
    },
    chest: {
      args: "{ chestId, spot } — stand a treasure chest at once at its spot (0-based), its loot rolled afresh and unopened",
      run: (_p, args) => {
        const chestId = args.chestId, spot = args.spot;
        if (typeof chestId !== "string" || typeof spot !== "number" || !Number.isInteger(spot)) throw new Error("chestId: string, spot: integer");
        zone.treasures.restand(chestId, spot, now());
        return { entityId: zone.treasures.of(chestId)!.entity.id };
      },
    },
  };
}
