import { CONTENT } from "../../shared/content";
import { FIGHT } from "../../shared/fight";
import {
  add, distance, forwardOf, lookRotation, normalize, restingState, scale, sub,
  type FlightState, type FlightStats, type Vec3,
} from "../../shared/flight";
import { isSalvage } from "../../shared/inventory";
import type { Mineable } from "../../shared/mining";
import { RACE_DEV_ARGS } from "../../shared/protocol/race";
import { PET_STATES, SPACE_DEV_ARGS, type PetState } from "../../shared/protocol/space";
import { RACE } from "../../shared/race-rules";
import { PROGRESSION, levelThreshold } from "../../shared/rules";
import { localPoseUp, type StarSystem } from "../../shared/space";
import { waypointProximityRadius } from "../../shared/waypoint";
import type { Character, Characters } from "../character";
import { addItems, slotsOf } from "../character/character";
import type { Arcade } from "./arcade";
import type { Enemies, Enemy } from "./enemies";
import type { Mining } from "./mining";
import type { Pet } from "./pet";
import type { Races } from "./race";
import type { SystemSandbox } from "./sandbox";
import type { ShipRecord } from "./ships";

interface DevPlayer { id: string; character: Character; shipId: string | null }
type DevShip = Readonly<Pick<ShipRecord, "id" | "state" | "defense"> & { stats: FlightStats }>;

/** Existing subsystem owners plus cohesive authority operations, never the shard itself. */
interface SystemDevOperations<P extends DevPlayer, S extends DevShip> {
  system: StarSystem;
  characters: Pick<Characters, "addCredits" | "give" | "derive" | "flush" | "awardXp" | "unlockAll" | "learnExpected">;
  mining: Pick<Mining, "rock">;
  arcade: Pick<Arcade, "rig">;
  /** The captains in this shard. */
  online(): Iterable<Character>;
  enemies: Pick<Enemies, "enemies" | "add" | "remove">;
  races: Pick<Races, "gatesOf" | "arm" | "races" | "setBest" | "bests">;
  sandbox: SystemSandbox;
  now(): number;
  ship(id: string | null): S | null;
  pilot(player: P): S;
  moveShip(ship: S, state: FlightState): void;
  stopShip(ship: S): void;
  homeShip(ship: S): void;
  takeHelm(player: P): void;
  forcePet(player: P, state: PetState, at: Vec3 | undefined): Pet;
  stand(player: P, at: [number, number], yaw: number): Vec3;
  refreshStats(): void;
  breakRock(player: P, rock: Mineable): void;
  setDefense(ship: S, shields: number): void;
  killEnemy(player: P, enemy: Enemy, loaded?: boolean): void;
}

/** Parsing, command descriptions and response shapes live outside normal system authority. */
export function systemDevOps<P extends DevPlayer, S extends DevShip>(ops: SystemDevOperations<P, S>) {
  const { system, characters, mining, enemies, races, sandbox } = ops;
  const helm = (player: P) => ops.pilot(player);
  /** The named mineable rock, or the whole one nearest the player's ship. */
  const rockFor = (player: P, rockId: unknown) => {
    const ship = ops.ship(player.shipId);
    if (!ship) throw new Error("NOT_ABOARD");
    if (typeof rockId === "string") {
      const named = mining.rock(rockId);
      if (!named) throw new Error(`no whole mineable rock ${rockId}`);
      return { ship, rock: named };
    }
    let best: Mineable | null = null, gap = Infinity;
    const pieces = [...system.fields.flatMap(field => field.rocks), ...system.sites.flatMap(site => site.cache ? [site.cache.rock] : [])];
    for (const r of pieces) {
      const m = mining.rock(r.id), d = distance(r.position, ship.state.position);
      if (m && d < gap) { best = m; gap = d; }
    }
    if (!best) throw new Error("no mineable rock");
    return { ship, rock: best };
  };
  return {
    credits: {
      args: "{ amount } — add (or take) credits",
      run: (player: P, args: Record<string, unknown>) => {
        if (!SPACE_DEV_ARGS.credits(args)) throw new Error("args: { amount }");
        characters.addCredits(player.character, args.amount as number, "DEV");
        characters.flush(player.character);
        return { credits: player.character.credits };
      },
    },
    xp: {
      args: "{ amount? } — XP paid as a kill's (default: just enough for the next level), so a level it reaches is a real one",
      run: (player: P, args: Record<string, unknown>) => {
        const c = player.character;
        if (args.amount === undefined && c.level >= PROGRESSION.levelCap) throw new Error("at the level cap");
        const amount = args.amount ?? levelThreshold(c.level + 1) - c.xp;
        if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 1) throw new Error("amount: whole XP, at least 1");
        const levels = characters.awardXp(c, amount, "KILL", "DEV");
        characters.flush(c);
        return { level: c.level, levels };
      },
    },
    fit: {
      args: "{ level } — learn every upgrade tier a captain of that level is expected to have (the simulations' fit)",
      run: (player: P, args: Record<string, unknown>) => {
        if (typeof args.level !== "number" || !Number.isInteger(args.level) || args.level < 1) throw new Error("args: { level }");
        return { granted: characters.learnExpected(player.character, args.level) };
      },
    },
    unlock: {
      args: "{ itemId } — give a physical decor unlock item",
      run: (player: P, args: Record<string, unknown>) => {
        if (!SPACE_DEV_ARGS.unlock(args) || CONTENT.items[args.itemId as string]?.kind !== "DECOR") throw new Error("args: { itemId: a DECOR item }");
        characters.give(player.character, [{ item: args.itemId as string, quantity: 1 }], "DEV");
        characters.flush(player.character);
        return { itemId: args.itemId };
      },
    },
    "unlocks.all": {
      args: "{ captain? } — every painted ship, room design, upgrade tier, decor and lighting mood unlock, to you or the named captain (live if in this region, else saved)",
      run: (player: P, args: Record<string, unknown>) => characters.unlockAll(player.character, args, ops.online()),
    },
    hull: {
      args: "{ hullId } — give a physical hull certificate",
      run: (player: P, args: Record<string, unknown>) => {
        const hullId = args.hullId as string;
        if (!SPACE_DEV_ARGS.hull(args) || !CONTENT.ships[hullId]) throw new Error("args: { hullId: a hull }");
        characters.give(player.character, [{ item: `HULL_${hullId}`, quantity: 1 }], "DEV");
        characters.flush(player.character);
        return { itemId: `HULL_${hullId}` };
      },
    },
    inventory: {
      args: "{ items: { <salvage item id>: count } } — replace your captain inventory's salvage",
      run: (player: P, args: Record<string, unknown>) => {
        if (!SPACE_DEV_ARGS.inventory(args)) throw new Error("args: { items }");
        const c = player.character;
        const plan = { ...c, containers: c.containers.map(container => container.map(stack => stack && !isSalvage(stack.itemId) ? stack : null)), dirty: new Set(c.dirty) };
        addItems(plan, Object.entries(args.items as Record<string, number>).filter(([id, n]) => n > 0 && isSalvage(id)).map(([item, quantity]) => ({ item, quantity })));
        c.containers = plan.containers;
        c.dirty.add("slots");
        characters.derive(c);
        characters.flush(c);
        return { slots: slotsOf(c) };
      },
    },
    break: {
      args: "{ rockId? } — break a mineable rock (the nearest whole one by default), leaving its fragments",
      run: (player: P, args: Record<string, unknown>) => {
        if (!SPACE_DEV_ARGS.break(args)) throw new Error("args: { rockId? }");
        const { rock } = rockFor(player, args.rockId);
        ops.breakRock(player, rock);
        return { rockId: rock.rock.id, ore: rock.ore, fragments: rock.fragments };
      },
    },
    face: {
      args: "{ rockId? } — put your ship (at the helm) 90 m off a mineable rock (the nearest by default), facing it, still",
      inert: true,
      run: (player: P, args: Record<string, unknown>) => {
        if (!SPACE_DEV_ARGS.face(args)) throw new Error("args: { rockId? }");
        const ship = helm(player), { rock } = rockFor(player, args.rockId);
        const away = normalize(sub(ship.state.position, rock.rock.position));
        const position = add(rock.rock.position, scale(away, rock.rock.radius + 90));
        ops.moveShip(ship, restingState(position, lookRotation(scale(away, -1), localPoseUp(system, position))));
        return { rockId: rock.rock.id, position, health: rock.health };
      },
    },
    helm: {
      args: "{} — take your ship's helm from anywhere aboard",
      inert: true,
      run: (player: P) => {
        ops.takeHelm(player);
        return null;
      },
    },
    pet: {
      args: "{ state, at?: [x, y, z] } — your cabin's pet in that state now (moved to `at` first; SLEEP at home), attending to you",
      inert: true,
      run: (player: P, args: Record<string, unknown>) => {
        if (!SPACE_DEV_ARGS.pet(args)) throw new Error(`args: { state: ${PET_STATES.join("|")}, at?: [x, y, z] }`);
        const pet = ops.forcePet(player, args.state as PetState, args.at as Vec3 | undefined);
        return { state: pet.state, position: pet.entity.motion.position };
      },
    },
    arcade: {
      args: "{ prize: index } — your next arcade try pays that entry of its game's prize table",
      inert: true,
      run: (player: P, args: Record<string, unknown>) => {
        if (!Number.isInteger(args.prize)) throw new Error("args: { prize: index }");
        ops.arcade.rig(player.character.id, args.prize as number);
        return null;
      },
    },
    stand: {
      args: "{ at: [x, z], yaw } — stand aboard your own ship at that point of its deck (somewhere a walker may stand), facing yaw",
      inert: true,
      run: (player: P, args: Record<string, unknown>) => {
        if (!SPACE_DEV_ARGS.stand(args)) throw new Error("args: { at: [x, z], yaw }");
        const position = ops.stand(player, args.at as [number, number], args.yaw as number);
        return { position };
      },
    },
    tuning: {
      args: "{ patch?: { <FlightKey>: number }, reset?: boolean } — live flight tuning for every ship here",
      run: (player: P, args: Record<string, unknown>) => {
        if (!SPACE_DEV_ARGS.tuning(args)) throw new Error("args: { patch?, reset? }");
        sandbox.tune(args.patch as Record<string, unknown> | undefined, args.reset === true);
        ops.refreshStats();
        const ship = ops.ship(player.shipId);
        return { tuning: ship?.stats ?? null, overrides: sandbox.overrides };
      },
    },
    teleport: {
      args: "{ position?: [x, y, z], waypointId?: string, forward?: [x, y, z], up?: [x, y, z], speed?: m/s } — move your ship (at the helm); waypointId: just outside its discovery radius, facing it; forward/speed: its heading and speed along it; up: its roll with forward (the local up by default)",
      inert: true,
      run: (player: P, args: Record<string, unknown>) => {
        if (!SPACE_DEV_ARGS.teleport(args)) throw new Error("args: { position?: [x, y, z], waypointId?: string, forward?: [x, y, z], up?: [x, y, z], speed?: number }");
        const ship = helm(player);
        let position = args.position as Vec3 | undefined, orientation = ship.state.orientation;
        if (typeof args.waypointId === "string") {
          const target = system.waypoints.get(args.waypointId);
          if (!target) throw new Error(`no waypoint ${args.waypointId}`);
          const away = normalize(sub(ship.state.position, target.position));
          position = add(target.position, scale(away, waypointProximityRadius(target) + 300));
          orientation = lookRotation(scale(away, -1), localPoseUp(system, position));
        }
        if (!position) throw new Error("position or waypointId");
        if (args.forward) orientation = lookRotation(args.forward as Vec3, (args.up as Vec3 | undefined) ?? localPoseUp(system, position));
        const speed = typeof args.speed === "number" ? args.speed : 0;
        const state = restingState(position, orientation);
        state.velocity = scale(forwardOf(orientation), speed);
        ops.moveShip(ship, state);
        return { position };
      },
    },
    race: {
      args: "{ raceId, gate?, elapsed?: ms } — put your ship (at the helm) 150 m before a course's gate (0 by default), facing it at top speed, the race armed (from a later gate, its clock already reading `elapsed`, 0 by default)",
      run: (player: P, args: Record<string, unknown>) => {
        if (!RACE_DEV_ARGS.race(args)) throw new Error("args: { raceId, gate?, elapsed? }");
        if (args.elapsed && !args.gate) throw new Error("elapsed needs a gate past 0");
        const ship = helm(player), gates = races.gatesOf(args.raceId as string);
        if (!gates) throw new Error(`no race ${String(args.raceId)}`);
        const index = typeof args.gate === "number" ? args.gate : 0, gate = gates[index];
        if (!gate) throw new Error(`the course has ${gates.length} gates`);
        const position = sub(gate.position, scale(gate.normal, RACE.devLead));
        // Flying the course: off the orbital brake (the pilot's client lets go of it too).
        const state = { ...restingState(position, lookRotation(gate.normal, localPoseUp(system, position))), throttle: 1 };
        state.velocity = scale(gate.normal, ship.stats.maxSpeed);
        ops.moveShip(ship, state);
        races.arm(player.id, args.raceId as string, ops.now(), index, typeof args.elapsed === "number" ? args.elapsed : 0);
        return { position, gate: index };
      },
    },
    best: {
      args: "{ raceId, ms: number | null } — set your best on a course (null: clear it and the rewards it paid)",
      run: (player: P, args: Record<string, unknown>) => {
        if (!RACE_DEV_ARGS.best(args) || !races.races.has(args.raceId as string)) throw new Error("args: { raceId, ms: number | null }");
        races.setBest(player.id, args.raceId as string, args.ms as number | null);
        return { bests: races.bests(player.id) };
      },
    },
    stop: {
      args: "{} — stop your ship dead",
      inert: true,
      run: (player: P) => {
        ops.stopShip(helm(player));
        return null;
      },
    },
    home: {
      args: "{} — tow your ship to the nearest station, stopped, the helm still yours",
      inert: true,
      run: (player: P) => {
        const ship = helm(player);
        ops.homeShip(ship);
        return { position: ship.state.position };
      },
    },
    spawn: {
      args: "{ enemyId, distance? } — a space enemy `distance` m (400) ahead of your ship (at the helm), facing it, engaged; on its own (never back once dead)",
      run: (player: P, args: Record<string, unknown>) => {
        const def = CONTENT.spaceEnemies[args.enemyId as string];
        if (!SPACE_DEV_ARGS.spawn(args) || !def) throw new Error(`args: { enemyId: ${Object.keys(CONTENT.spaceEnemies).join("|")}, distance? }`);
        const ship = helm(player), forward = forwardOf(ship.state.orientation);
        const position = add(ship.state.position, scale(forward, (args.distance as number | undefined) ?? FIGHT.spawnAhead));
        const enemy = enemies.add(def, position, lookRotation(scale(forward, -1), localPoseUp(system, position)), null, ship.id);
        return { id: enemy.id, position };
      },
    },
    defense: {
      args: "{ shields } — set your ship's Shields (points, held to its maximum; recovered only out of combat); 0 destroys it",
      run: (player: P, args: Record<string, unknown>) => {
        const ship = ops.ship(player.shipId);
        if (!SPACE_DEV_ARGS.defense(args) || !ship) throw new Error("args: { shields }, aboard");
        ops.setDefense(ship, args.shields as number);
        return { shields: Math.ceil(ship.defense.shields) };
      },
    },
    invulnerable: {
      args: "{ on } — your ship invulnerable (on until turned off or it comes out again): space enemies leave it be and their bolts land nothing, to watch their patrols and fields",
      run: (player: P, args: Record<string, unknown>) => {
        const ship = ops.ship(player.shipId);
        if (!SPACE_DEV_ARGS.invulnerable(args) || !ship) throw new Error("args: { on: boolean }, aboard");
        sandbox.protect(ship, args.on as boolean);
        return { on: sandbox.invulnerable(ship) };
      },
    },
    enemies: {
      args: "{ spawnId? } — the space enemies, of that spawn if given: id, kind and position (to stage a patrol's shot)",
      inert: true,
      run: (_player: P, args: Record<string, unknown>) => {
        if (!SPACE_DEV_ARGS.enemies(args)) throw new Error("args: { spawnId? }");
        return [...enemies.enemies.values()].filter(e => args.spawnId === undefined || e.spawn?.id === args.spawnId)
          .map(e => ({ id: e.id, enemyId: e.def.id, position: e.position }));
      },
    },
    kill: {
      args: "{}: kill the space enemy nearest your ship (at the helm): it explodes, its loot floating where it was",
      run: (player: P) => {
        const ship = helm(player);
        let nearest: Enemy | null = null, gap = Infinity;
        for (const enemy of enemies.enemies.values()) {
          const d = distance(enemy.position, ship.state.position);
          if (d < gap) { nearest = enemy; gap = d; }
        }
        if (!nearest) throw new Error("no space enemy");
        ops.killEnemy(player, nearest);
        return { id: nearest.id, enemyId: nearest.def.id, position: nearest.position };
      },
    },
    despawn: {
      args: "{ ids } — remove those dev-spawned space enemies (system.spawn's), no loot or wreck; patrol members are refused, ids already gone ignored",
      run: (_player: P, args: Record<string, unknown>) => {
        if (!SPACE_DEV_ARGS.despawn(args)) throw new Error("args: { ids: string[] }");
        const removed: string[] = [];
        for (const id of args.ids as string[]) {
          const enemy = enemies.enemies.get(id);
          if (!enemy) continue;
          enemies.remove(enemy);
          removed.push(id);
        }
        return { removed };
      },
    },
    loot: {
      args: "{ enemyId?, loaded? } — the loot of a kill of that enemy (PIRATE_CUTTER) floating 80 m ahead of your ship (at the helm), yours; loaded: every roll hits",
      run: (player: P, args: Record<string, unknown>) => {
        const def = CONTENT.spaceEnemies[(args.enemyId as string | undefined) ?? "PIRATE_CUTTER"];
        if (!SPACE_DEV_ARGS.loot(args) || !def) throw new Error(`args: { enemyId?: ${Object.keys(CONTENT.spaceEnemies).join("|")}, loaded?: boolean }`);
        const ship = helm(player), forward = forwardOf(ship.state.orientation);
        const position = add(ship.state.position, scale(forward, FIGHT.lootAhead));
        const enemy = enemies.add(def, position, lookRotation(forward, localPoseUp(system, position)), null, null);
        ops.killEnemy(player, enemy, args.loaded === true);
        return { id: enemy.id, position };
      },
    },
  };
}
