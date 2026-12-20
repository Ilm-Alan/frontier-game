// Validates the content modules' data: each against its exact shape (schema.ts), then every cross-reference and rule
// that spans entries or files. Pure: it takes the data untyped, so a broken copy reports like broken content. The game
// assembles the same files without checking (assemble.ts); the tests, the build and `bun run check --content` run this.
import {
  arr, bool, colour, cue, id, int, Issues, num, obj, oneOf, record, shown, shownPercent, str, text, tuple, union, vec3,
  type Check, type ContentIssue,
} from "./schema";
import { groundAreaAt, outlinesMeet, simpleOutline } from "../ground-areas";
import { PET_ROOTS } from "../pet-rig";
import {
  abilityCarrier, AIR_MAX_OPACITY, airOpacity, ABILITY_TARGETS, CHEST_MODELS, CONTROL_CATEGORIES, ENEMY_FACTIONS, ENEMY_RANKS, LEVEL_MAX, LOOT_POOLS, UNARMED_WEAPON, FACINGS, FAMILIES, FREE_MOOD, FURNITURE_KINDS, KIT_MAX, MOODS, PET_SPECIES, DECOR_CATEGORIES, DECOR_LOOKS, DECOR_MOUNTS, DECOR_ROLES, HULL_ABILITY_SLOTS, MODULE_KINDS, QUEST_TAGS, UNLOCK_KINDS, UPGRADE_KINDS, VENDOR_ROLES, type Ability, type Content, type EnemyAttack, type Item, type LootPool, type LootTable,
  isFlatKind, SPACE_FACTIONS, type Objective, type Quest, type QuestReply, type ShipUpgrade, type Vendor, type WeaponItem,
  type ItemStat, type WeaponType, type Zone, type Patrol, type Vec3,
} from "./types";
import { contentFileKind, type ContentFileKind } from "./layout";
import { assembleParts, contentEntries, withDevHidden } from "./assemble";
import { objectiveTerms } from "./objective-terms";
import { AUTO_VERBS, TELEGRAPH_VERBS } from "../enemy-verbs";
import { EFFECTS } from "../combat/effects";
import { AREAS } from "../combat/areas";
import { AREA_SCHEMAS, checkArea, EFFECT_RULES, type EffectCheckContext, type EnemyEffectCheckContext } from "./validate-combat";
import { powerAt } from "../power";
import { lootPool } from "../loot-pools";
import { budgetLevel, CONSUMABLE_BUDGET, FOCUS_JOLTS, GEAR_BUDGET, GEAR_STATS, MOD_ONLY_STATS, MOD_PAIR_LEVEL, MOD_STATS, PART_SOCKETS, PART_FIRST_LEVEL, STAT_LINES_MAX, HELD, STAT_RATES, statValue, unevenRatings, valueBudget } from "../gear";
import type { ItemStats } from "../rules";
import { SUIT_SLOTS } from "../suit";
import { LOCAL_RANGE } from "../protocol/entities";
import { HELM_ABILITIES, MISSILE_VOLLEY, SHIP_STOCK, STARTER_HELM, STARTER_HULL, STARTER_ROOM } from "../../../content/ships";
import { PROP_KINDS } from "../prop-kinds";
import { EMPTY_STYLE_ID, PLACEMENT_ID, ROOM_ROLES, SCREEN_ROLES } from "../room-kit";
import { FIXTURE_KINDS, LIGHT_BAND_NAMES } from "../fixtures";
import { decorIcon } from "../decor";
import { ARCADE_GAMES, arcadePrizes as prizesOf, type ArcadePrize } from "../../../content/arcade";

/**
 * The respawn starting point in seconds for a treasure chest, each hand-tuned around it with small deliberate
 * variance; one past `spread` of it is a report warning.
 */
export const RESPAWN_BASELINE = { chest: 900, spread: 0.25 } as const;
const SECONDARIES = ["armor", "haste", "crit", "impact"] as const;
// Parts and mods are unseen devices, never garments; match whole words, including plurals.
const DEVICE_CLOTHING_WORD = /\b(?:helmets?|helms?|boots?|gloves?|trousers?|rigs?|jackets?|gauntlets?|cuirass(?:es)?|greaves?|leggings?|harness(?:es)?|vests?|headsets?)\b/i;
const RARITY = oneOf("COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY");
/** The longest reach RANGE may give a ship (m): a tenth short of the space presence range, so its targets are always shown. */
const UPGRADE_REACH_MAX = LOCAL_RANGE.space * 0.9;
const level = int(1, LEVEL_MAX);
const seconds = (max: number) => num(0, max);
const yaw = num(-Math.PI * 2, Math.PI * 2);

const resource = id;
/** Each effect kind's schema is its rules' (validate-combat.ts); a status effect's holds its status's. */
const effect = union("kind", Object.fromEntries(Object.entries(EFFECT_RULES).map(([kind, rules]) => [kind, rules.schema])));
/** A shape's schema (validate-combat.ts): an ability's area and an enemy attack's ground are alike. */
const shape = union("kind", AREA_SCHEMAS);
const yes: Check = (value, path, issues) => value === true ? true : (issues.add(path, "expected true"), false);
/** An effect, cue or palette name the client resolves; the integration gate (tools/lib/content-integration.ts) checks each exists. */
const effectName = cue;
const shotShape = {
  trail: (value: unknown, path: string, issues: Issues) => value === null ? true : effectName(value, path, issues),
  scale: num(0.1, 4), muzzle: num(0, 4), "lands?": yes, "strike?": effectName, "burns?": seconds(10),
  "palette?": cue, "burst?": obj({ count: int(2, 16), gap: num(0.02, 0.5) }), "travel?": cue, "landing?": yes,
};
const shotLook = obj(shotShape);
/** What an ability's shot changes from its weapon type's: every field of a shot, each optional. */
const shotChanges = obj(Object.fromEntries(Object.entries(shotShape).map(([key, check]) => [key.endsWith("?") ? key : `${key}?`, check])));
const presentation = obj({
  "shot?": shotChanges,
  "firstRound?": num(0, 2), "kick?": obj({ metres: num(0, 1), ms: int(10, 1000), "perSurge?": yes, "local?": yes }),
  "rear?": effectName, "power?": oneOf("SURGE"), "gesture?": cue,
  "release?": obj({ effect: effectName, on: oneOf("START", "END"), anchor: oneOf("feet", "muzzle"), "to?": oneOf("TARGET"), "palette?": cue }),
});
const ability = obj({
  id, name: str({ max: 40, prose: true }), icon: cue,
  kind: oneOf("INSTANT", "CHARGED", "AUTO"), target: oneOf(...Object.keys(ABILITY_TARGETS)),
  onCycle: bool, "charge?": seconds(10), "cooldown?": seconds(600), "interval?": num(0.05, 5),
  "costs?": arr(obj({ resource, "amount?": int(1, 1000) }), 0, 4), "tags?": arr(id, 0, 8),
  "range?": num(0.1, 3), "threat?": num(0, 10), "area?": shape, effects: arr(effect, 1, 12), "shotSpeed?": num(0, 200), "sound?": cue,
  "presentation?": presentation,
});
const resourceDef = obj({
  id, name: str({ max: 24, prose: true }), max: int(1, 1e6), regen: obj({ inCombat: num(-1000, 1000), outOfCombat: num(-1000, 1000) }),
  start: oneOf("FULL", "EMPTY"), scope: oneOf("CHARACTER", "KIT"), shownBy: oneOf("ANY", "COST"), display: oneOf("BAR", "PIPS"),
  "minimumSpend?": int(1, 1000), "drainSeconds?": num(0.5, 60), "perLevel?": num(0, 1e4),
});
const abilityPool = obj({ id, weaponType: id, abilities: arr(id, 1, KIT_MAX) });
const weaponType = obj({
  id, name: str({ max: 40, prose: true }), cycle: num(0.5, 3), range: num(1, 60), shot: shotLook,
  sounds: obj({ draw: cue, holster: cue, fire: cue, "autoHit?": cue, "charge?": cue, "channel?": cue }), plasma: bool, "healer?": bool, shotSpeed: num(1, 200), baselines: arr(id, 1),
});
const itemBase = { id, name: str({ max: 48, prose: true }), icon: cue, "flavor?": text };
const quantityOf = obj({ item: id, quantity: int(1, 1000) });
// Parts carry Shields, Power, Armour, Haste, Critical and Impact; mods carry mod stats; a weapon carries Power and the
// mod stats it can use (`weaponStatUse`), on top of the Power its kit's kill time sets.
const gearStats = obj({ "shields?": shown(0, 1e6), "power?": shown(0, 1e6), "armor?": shown(0, 1e6), "haste?": shown(0, 1e6), "crit?": shown(0, 1e6), "impact?": shown(0, 1e6) });
const modStats = obj(Object.fromEntries(MOD_STATS.map(stat => [`${stat}?`, shown(0, 1e6)])));
const weaponStats = obj(Object.fromEntries(["power", ...MOD_STATS.filter(stat => !MOD_ONLY_STATS[stat])].map(stat => [`${stat}?`, shown(0, 1e6)])));
/** A rectangle in an item's own frame (m). */
const itemRect = tuple(num(-6, 6), num(-6, 6), num(-6, 6), num(-6, 6));
const item = union("kind", {
  WEAPON: obj({ ...itemBase, kind: oneOf("WEAPON"), type: id, level, kitPower: shown(0, 1e6), rarity: RARITY,
    abilities: arr(id, 1, KIT_MAX), "price?": int(1, 1e7), stats: weaponStats, "colours?": tuple(colour, colour, colour), "maker?": id, "art?": id }),
  PART: obj({ ...itemBase, kind: oneOf("PART"), socket: oneOf(...PART_SOCKETS), level, rarity: RARITY,
    "price?": int(1, 1e7), stats: gearStats, "maker?": id }),
  MOD: obj({ ...itemBase, kind: oneOf("MOD"), level, rarity: RARITY, "price?": int(1, 1e7), stats: modStats, "maker?": id }),
  SALVAGE: obj({ ...itemBase, kind: oneOf("SALVAGE"), category: oneOf("SCRAP", "CURIO", "TROPHY", "ORE"), value: int(1, 1e6) }),
  // A Tonic lasts 20 s; food and drink last 30 min.
  CONSUMABLE: obj({ ...itemBase, kind: oneOf("CONSUMABLE"), level,
    effect: union("kind", {
      JOLT: obj({ kind: oneOf("JOLT"), restores: id, amount: int(1, 1e6) }),
      TONIC: obj({ kind: oneOf("TONIC"), stat: oneOf(...SECONDARIES), amount: shownPercent(0.01, 2), seconds: num(20, 20) }),
      FOOD: obj({ kind: oneOf("FOOD"), food: oneOf("TEA", "BAKE", "PRESERVE"), stats: gearStats, minutes: num(30, 30) }),
    }), "price?": int(1, 1e6) }),
  BAG: obj({ ...itemBase, kind: oneOf("BAG"), slots: int(1, 40), "price?": int(1, 1e7), "priceLevel?": level }),
  HULL: obj({ ...itemBase, kind: oneOf("HULL"), hull: id, "price?": int(1, 1e8), "priceLevel?": level }),
  BLUEPRINT: obj({ ...itemBase, kind: oneOf("BLUEPRINT"), upgrade: id, "price?": int(1, 1e7), "priceLevel?": level }),
  ROOM_BLUEPRINT: obj({ ...itemBase, kind: oneOf("ROOM_BLUEPRINT"), room: id, "price?": int(1, 1e7) }),
  MOOD: obj({ ...itemBase, kind: oneOf("MOOD"), mood: oneOf(...MOODS), "price?": int(1, 1e7) }),
  QUEST: obj({ ...itemBase, kind: oneOf("QUEST"), "price?": int(1, 1e6) }),
  DECOR: obj({ ...itemBase, kind: oneOf("DECOR"), model: cue, "price?": int(1, 1e7), "family?": oneOf(...FAMILIES),
    category: oneOf(...DECOR_CATEGORIES), mount: oneOf(...DECOR_MOUNTS), footprint: tuple(num(0.005, 12), num(0.005, 12)), "solid?": tuple(num(0.05, 12), num(0.05, 12)), "round?": bool, "backed?": bool, height: num(0.001, 5), blocks: bool,
    "top?": obj({ height: num(-1, 4), "size?": tuple(num(0.05, 12), num(0.05, 12)) }), "window?": bool, "role?": oneOf(...DECOR_ROLES), "game?": id,
    "helm?": obj({ console: itemRect, seats: arr(itemRect, 1, 4), stand: tuple(num(-6, 6), num(-6, 6)), reach: num(0.5, 5) }),
    "pet?": obj({ species: oneOf(...PET_SPECIES), name: str({ max: 24, prose: true }) }), "sleepHeight?": num(0, 1),
    "recipe?": obj({ source: oneOf("PIECE", "DRESS", "HOME", "FIXTURE"), kind: id, look: oneOf(...DECOR_LOOKS), "size?": tuple(num(0, 12), num(0, 12)),
      "height?": num(0, 8), "shows?": arr(oneOf(...SCREEN_ROLES), 1), "variant?": str({ max: 64, pattern: /^[A-Za-z0-9:_-]+$/ }), "scale?": num(0.01, 10) }) }),
});
const maker = obj({ id, name: str({ max: 32, prose: true }), lean: arr(oneOf(...GEAR_STATS), 1, 3), note: text });
const summon = obj({ enemy: id, count: int(1, 6), placement: oneOf("AROUND_SELF", "AROUND_TARGET"), radius: num(1, 15), "lifetime?": num(1, 600), "rewards?": bool });
const attack = obj({ verb: oneOf(...TELEGRAPH_VERBS), shape, "placed?": num(1, 40), interruptible: bool, "dash?": num(0.5, 20), "effects?": arr(effect, 1, 4),
  "castSeconds?": num(0.5, 20), "groundless?": bool, "self?": arr(effect, 1, 4), "summon?": summon, "pushback?": bool });
/** A loadout names the suit's colour in each slot (`#RRGGBB`), plus held tools. */
const loadout = obj({
  colours: obj(Object.fromEntries(SUIT_SLOTS.map(slot => [slot, colour]))),
  held: arr(oneOf(...HELD), 0, 2),
});
const enemy = obj({
  id, name: str({ max: 48, prose: true }), rig: oneOf("CART", "HOVER", "HEAVY", "WALKER", "CRANE", "PERSON"), faction: oneOf(...ENEMY_FACTIONS), levels: tuple(level, level),
  "model?": id, "person?": obj({ loadout, weapon: id, gestures: record(id, { key: id, min: 1 }) }),
  stats: arr(obj({ level, shields: shown(1, 1e7), xp: int(0, 1e7),
    damage: obj({ attack: shown(0, 1e7), auto: shown(0, 1e7) }) }), 1),
  rank: oneOf(...ENEMY_RANKS), disposition: oneOf("NEUTRAL", "HOSTILE"), "aggressive?": bool,
  "aggroRange?": num(Number.MIN_VALUE, Infinity),
  attacks: arr(attack, 1, 8),
  auto: obj({ verb: oneOf(...AUTO_VERBS), kind: oneOf("SWIPE", "SPRAY", "BOLT"), "reach?": int(5, Infinity) }),
  sounds: obj({ "idleRate?": num(0.1, 4), "defeat?": cue, "auto?": cue, "impact?": cue }),
  "front?": num(0, 5),
  "family?": id, loot: id,
  "controlImmunities?": arr(oneOf(...Object.keys(CONTROL_CATEGORIES)), 1, Object.keys(CONTROL_CATEGORIES).length),
  "pushback?": bool,
  "support?": arr(obj({ effect, range: num(1, 40), every: num(1, 60), "wounded?": num(0.05, 1) }), 1, 4),
  "phases?": arr(obj({ below: num(0.01, 0.99), attacks: arr(attack, 1, 8), "transition?": attack }), 1, 4),
});
const lootPick: Check = (value, path, issues) =>
  typeof value === "object" && value !== null && "table" in value ? obj({ table: id, "weight?": num(0.001, 1e6) })(value, path, issues)
    : typeof value === "object" && value !== null && "pool" in value ? obj({ pool: oneOf(...LOOT_POOLS), "weight?": num(0.001, 1e6) })(value, path, issues)
    : obj({ item: id, "weight?": num(0.001, 1e6), "min?": int(1, 100), "max?": int(1, 100) })(value, path, issues);
const loot = obj({ id, rolls: arr(obj({ percent: num(0, 100), picks: arr(lootPick, 1) })) });
const npc = obj({
  id, name: str({ max: 48, prose: true }), "job?": str({ max: 24, prose: true }), zone: id, portrait: cue, greeting: text, loadout, "vendor?": id,
});
const crewMember = obj({ id: cue, loadout });
const vendor = obj({
  id, name: str({ max: 48, prose: true }), role: oneOf(...VENDOR_ROLES), stock: arr(id),
});
const vendorStockKinds: Record<Vendor["role"], readonly Item["kind"][]> = {
  SHIPWRIGHT: ["HULL", "BLUEPRINT", "ROOM_BLUEPRINT", "DECOR", "MOOD"],
  SUPPLIES: ["CONSUMABLE", "BAG"],
  EQUIPMENT: ["WEAPON", "PART", "MOD"],
};
const placeId = str({ max: 64, pattern: /^[A-Z][A-Z0-9_:]*$/ });
const objectiveAfterList = arr(id, 1);
const objectiveAfter: Check = (value, path, issues) =>
  (Array.isArray(value) ? objectiveAfterList : id)(value, path, issues);
const objective = obj({
  id, kind: oneOf("GO", "DEFEAT", "GET", "USE", "TALK", "HIT", "SCORE"), target: placeId,
  place: union("kind", {
    GROUND: obj({ kind: oneOf("GROUND"), zone: id, target: placeId }),
    SPACE: obj({ kind: oneOf("SPACE"), target: placeId }),
  }),
  "activity?": oneOf("RACE"), "sequence?": arr(placeId, 1),
  count: int(1, 50), label: str({ max: 120, prose: true }), "feedback?": str({ max: 48, prose: true }),
  "source?": union("kind", {
    DROP: obj({ kind: oneOf("DROP"), enemies: arr(id, 1), "percent?": int(1, 99) }),
    CONTAINER: obj({ kind: oneOf("CONTAINER"), container: id }),
    ROCK: obj({ kind: oneOf("ROCK"), ore: id }),
    VENDOR: obj({ kind: oneOf("VENDOR"), vendor: id }),
  }),
  "after?": objectiveAfter, "ask?": str({ max: 120, prose: true }), "line?": text, "learned?": str({ max: 160, prose: true }),
  "hidden?": bool, "revealedBy?": objectiveAfter, "verb?": str({ max: 32, prose: true }),
});
const questUnlock = obj({ kind: oneOf(...UNLOCK_KINDS), id });
/** A branch's follow-up: a TALK step placed there by id, or a line with its answer and follow-ups of its own. */
const questReply: Check = (value, path, issues) => (typeof value === "object" && value !== null && "step" in value
  ? obj({ step: id })
  : obj({ ask: str({ max: 120, prose: true }), line: text, "after?": objectiveAfter, "until?": objectiveAfter, "then?": arr(questReply, 1) }))(value, path, issues);
const questTopic = obj({ id, npc: id, ask: str({ max: 120, prose: true }), line: text, "after?": objectiveAfter, "until?": objectiveAfter, "done?": bool, "then?": arr(questReply, 1) });
const questLook = obj({ id, target: id, "before?": bool, "underway?": bool, "after?": objectiveAfter, line: text });
const quest = obj({
  id, name: str({ max: 48, prose: true }), level, "giver?": id, "starter?": obj({ item: id, enemies: arr(id, 1), "percent?": num(0, 100) }), turnIn: id, "optional?": bool,
  "tag?": oneOf(...QUEST_TAGS), prerequisites: arr(id),
  objectives: arr(objective), "cargo?": arr(quantityOf, 1),
  rewards: obj({ xp: int(0, 1e6), credits: int(0, 1e6), "items?": arr(quantityOf, 1), "unlocks?": arr(questUnlock, 1),
    "choice?": arr(id, 1), "choiceUnlocks?": arr(questUnlock, 1), "choiceCredits?": int(1, 1e6) }),
  text: obj({ offer: text, complete: text }), "topics?": arr(questTopic, 1), "looks?": arr(questLook, 1),
});
const deckRect = tuple(num(-50, 50), num(-50, 50), num(-50, 50), num(-50, 50));
const facing = oneOf(...FACINGS);
const ship = obj({
  id, name: str({ max: 48, prose: true }), flavor: text, tier: int(1, 8), family: oneOf(...FAMILIES),
  radius: num(0.5, 50), keel: num(0, 100),
  parts: obj({ hull: cue, cockpit: cue, engines: cue, wings: cue }), model: id, modelName: text, primary: colour, secondary: colour, accent: colour, mounts: arr(vec3, 1),
  abilities: arr(id, HULL_ABILITY_SLOTS, HULL_ABILITY_SLOTS),
});
const localId = str({ max: 96, pattern: /^[A-Za-z0-9:_-]+$/ });
const deckPoint = tuple(num(-50, 50), num(-50, 50));
/** One placed item of a style (room-kit.ts Placement), its room the style's design. */
const placement = obj({ id: str({ max: 24, pattern: PLACEMENT_ID }), item: id, at: deckPoint, "wall?": facing, "y?": num(0, 8), "on?": str({ max: 24, pattern: PLACEMENT_ID }), turn: int(0, 359) });
/** A room design as authored (content/rooms/*): the shape alone, its doorways and cabin derive at load (room-kit.ts defineRoom). */
const roomSource = obj({
  id, name: str({ max: 40, prose: true }), description: text, family: oneOf(...FAMILIES), role: oneOf(...ROOM_ROLES), look: oneOf(...FAMILIES),
  box: deckRect, ceiling: num(2, 8), "chamfer?": num(0.1, 5), "bowRadius?": num(0.1, 5), "glass?": bool,
  windows: arr(obj({ side: facing, from: num(-50, 50), to: num(-50, 50), sill: num(0, 4), head: num(0.2, 8), "round?": bool })),
  pieces: arr(obj({ kind: oneOf(...FURNITURE_KINDS), box: deckRect, height: num(0.05, 4), face: facing, "yaw?": num(-180, 180), "shows?": arr(oneOf(...SCREEN_ROLES), 1) })),
  styles: arr(obj({ id, name: str({ max: 32, prose: true }), placements: arr(placement, 0, 200) }), 1, 8),
  "source?": obj({ hull: id, room: id, offset: deckPoint }),
  "sourceRoom?": obj({ id: localId, name: str({ max: 40, prose: true }), box: deckRect, ceiling: num(2, 8), "chamfer?": num(0.1, 5), "bowRadius?": num(0.1, 5), "glass?": bool }),
});
const shipUpgrade = obj({
  id, name: str({ max: 48, prose: true }), kind: oneOf(...UPGRADE_KINDS), tier: int(1, 10),
  "gain?": num(1, 4), "amount?": num(Number.MIN_VALUE, 10_000), "armor?": num(0, 1), "text?": text, "capacity?": int(2, 12),
});
const spaceEnemy = obj({
  id, name: str({ max: 48, prose: true }), rank: oneOf(...ENEMY_RANKS), model: cue, hull: tuple(num(0.5, 100), num(0.5, 100), num(0.5, 100)),
  speed: num(1, 1000), turn: num(0.05, 10),
  disposition: oneOf("NEUTRAL", "HOSTILE"), faction: oneOf(...SPACE_FACTIONS),
  "aggroRange?": num(Number.MIN_VALUE, Infinity),
  guns: obj({ damage: shown(0, 10_000), interval: num(0.05, 10), speed: num(50, 5000), range: num(50, 5000) }),
  defense: obj({ shields: shown(1, 1e5) }),
  keepAt: num(5, 5000), loot: id,
  signatures: arr(obj({ kind: oneOf("LANCE", "BLAST", "PULSE", "BARRAGE", "SWEEP"), name: str({ max: 32, prose: true }), damage: shown(1, 10_000),
    windup: num(1, 10), range: num(50, 5000), radius: num(5, 1000),
    "count?": int(2, 8), "stagger?": num(0.1, 2), "below?": num(0.05, 0.95), "interruptible?": bool }), 1, 4),
  level, xp: int(0, 1e7), blueprintChance: num(0, 1),
});
const placed = { position: vec3, yaw };
// A zone's layout: rooms and links with their walls, windows, props, routes and review cameras (world.ts RoomLayout).
const metres = num(-1e4, 1e4), extent = num(0, 1e4);
const roomRef = str({ max: 48, pattern: /^[A-Za-z][A-Za-z0-9_-]*$/ });
const cupola = obj({ out: extent, inset: extent, top: metres, front: metres, drop: extent, mullion: extent });
const opening = obj({ along: metres, width: extent, height: extent, to: roomRef, "door?": oneOf("BERTH_BAY", "YARD_BAY"), "cupola?": cupola });
const windowSpan = obj({ from: metres, to: metres, sill: metres, head: metres, mullion: extent, "lean?": obj({ knee: extent, out: extent }) });
const wallSpec = obj({ kind: oneOf("solid", "shared"), openings: arr(opening), windows: arr(windowSpan) });
const propSlot = obj({ id: str({ max: 64, pattern: /^[a-z0-9][a-z0-9.-]*$/ }), kind: oneOf(...PROP_KINDS), at: vec3, yaw, footprint: vec3, collides: bool });
const routePoint: Check = (value, path, issues) => typeof value === "string" ? oneOf("north", "south", "east", "west")(value, path, issues) : tuple(metres, metres)(value, path, issues);
const rect = { minX: metres, maxX: metres, minZ: metres, maxZ: metres };
const roomLayout = obj({
  id: roomRef, name: str({ max: 48, prose: true }), place: str({ max: 64, prose: true }), kind: oneOf("room", "link"), boxPrefix: str({ max: 32, pattern: /^[a-z][a-z0-9-]*$/ }),
  floor: obj({ ...rect, y: metres }), ceiling: num(1, 100), walls: obj({ north: wallSpec, south: wallSpec, east: wallSpec, west: wallSpec }),
  "skylight?": obj(rect), props: arr(propSlot), "routes?": arr(arr(routePoint, 1)), "drawnWith?": roomRef,
  review: arr(obj({ at: vec3, yaw })), "establishing?": obj({ eye: vec3, target: vec3 }),
});
// A room's look is its accent alone: its light is the zone's lamps and bands, the sun the station's.
const roomLook = obj({ accent: colour });
const roomKey = { key: roomRef, min: 0 };
const band = oneOf(...LIGHT_BAND_NAMES);
const zonePresentation = obj({
  rooms: arr(roomRef), "bake?": cue, music: id, "sunTexel?": num(0.001, 1),
  looks: record(roomLook, roomKey), acoustics: record(obj({ seconds: num(0.1, 20), sendDb: num(-60, 0) }), roomKey),
  "grade?": obj({ contrast: num(0, 0.5), saturation: num(0.5, 1.5), shadows: colour, highlights: colour }),
  "ground?": obj({ key: num(0.01, 1), skyFill: num(0, 4), bounce: num(0, 1), exposure: num(1, 30) }),
  light: obj({
    palette: arr(oneOf(...FIXTURE_KINDS)), bands: arr(band, 1), band, "places?": record(band, { key: roomRef }),
    "air?": record(obj({ albedo: colour, density: num(0.0001, 1) }), roomKey),
  }),
});
const trafficLane = obj({
  id, dwellSeconds: num(0, 600), segments: arr(obj({ seconds: num(1, 600), points: tuple(vec3, vec3, vec3, vec3) }), 1), "aside?": vec3,
});
const trafficVehicle = obj({ id: str({ max: 64, pattern: /^[a-z0-9][a-z0-9:_-]*$/ }), lane: id, hull: id, cargo: oneOf(null), phaseSeconds: num(0, 1e5) });
const zoneWindows = obj({
  exterior: obj({ model: oneOf("STATION", "WORKS", "ICE", "FREEPORT", "YARD", "SUNDOWN"), at: vec3, yaw: num(-360, 360), "movers?": str({ max: 64 }) }),
  berths: arr(obj({ at: vec3, yaw: num(-360, 360) })),
  traffic: (value, path, issues) => value === null ? true : obj({ lanes: arr(trafficLane, 1), vehicles: arr(trafficVehicle, 1) })(value, path, issues),
});
const patrol = obj({ pause: seconds(600), stops: arr(obj({ position: vec3, "yaw?": yaw, "pause?": seconds(600) }), 1) });
const zone = obj({
  id, name: str({ max: 48, prose: true }), levels: tuple(level, level), "gravity?": num(0, 1),
  "surface?": obj({ body: id, latitude: num(-90, 90), longitude: num(-360, 360) }), "peaceful?": bool, "instance?": bool,
  areas: arr(obj({ id, name: str({ max: 48, prose: true }), anchor: vec3, "rooms?": arr(roomRef, 1), "outline?": arr(tuple(num(-1e4, 1e4), num(-1e4, 1e4)), 3), "levels?": tuple(level, level) }), 1),
  pads: arr(obj({ id, name: str({ max: 48, prose: true }), area: id, ...placed, "main?": bool }), 1),
  "returns?": arr(obj({ id, area: id, ...placed })),
  "start?": obj(placed),
  npcs: arr(obj({ npc: id, ...placed, "seat?": oneOf("CHAIR", "STOOL"), "walk?": patrol })),
  spawns: arr(obj({
    id, enemy: id, area: id,
    points: arr(obj({ id: str({ max: 64 }), position: vec3, approach: vec3, yaw, level,
      "patrol?": patrol }), 1),
  })),
  interactables: arr(obj({ id, name: str({ max: 48, prose: true }), verb: str({ max: 32, prose: true }), area: id, prop: str({ max: 64 }), position: vec3, height: num(0, 20),
    "extraReach?": num(0, Infinity) })),
  chests: arr(obj({ id, name: str({ max: 48, prose: true }), model: oneOf(...CHEST_MODELS), level, loot: id, respawn: num(1, 86400),
    spots: arr(obj({ area: id, ...placed }), 1) })),
  containers: arr(obj({ id, name: str({ max: 48, prose: true }), area: id, ...placed, "others?": arr(obj(placed), 1), model: oneOf(...CHEST_MODELS), items: arr(quantityOf, 1) })),
  "training?": arr(obj({ id, name: str({ max: 48, prose: true }), area: id, prop: str({ max: 64 }), ...placed })),
  "cabinets?": arr(obj({ id, game: id, area: id, ...placed })),
  "worldChanges?": arr(obj({ id, quest: id, "after?": objectiveAfter, model: str({ max: 64, pattern: /^decor:[a-z0-9-]+$/ }), ...placed })),
  "hub?": bool, layout: arr(roomLayout), presentation: zonePresentation, "windows?": zoneWindows,
  "roamer?": id,
});

/** The shape of what each kind of content file holds (layout.ts names the files): a list of entries (or, for a zone, one). */
const ENTRIES: Readonly<Record<ContentFileKind, Check>> = {
  abilities: ability, "weapon-types": weaponType, "ability-pools": abilityPool, resources: resourceDef, makers: maker, items: item,
  enemies: enemy, loot, npcs: npc, crew: crewMember, vendors: vendor, quests: quest, ships: ship, rooms: roomSource,
  upgrades: shipUpgrade, "space-enemies": spaceEnemy, zones: zone,
};

/** Whether no two of `list` share a key: the lists checked are a handful long, so no Set is built. */
function distinct<T>(list: readonly T[], key: (item: T) => unknown = item => item): boolean {
  for (let i = 1; i < list.length; i++) for (let j = 0; j < i; j++) if (key(list[j]!) === key(list[i]!)) return false;
  return true;
}

export interface ValidateOptions {
  /** External space-place registries, named; omitted registries are trusted by lightweight content consumers. */
  waypoints?: ReadonlyMap<string, { name: string }>;
  /** Stations, named race courses and marker courses with their gates. */
  stations?: ReadonlySet<string>;
  races?: ReadonlySet<string>;
  courses?: ReadonlyMap<string, { gates: readonly unknown[] }>;
  /** The worlds a zone's `surface` may stand on (content/systems/sol.ts bodies, the sun left out). */
  bodies?: ReadonlySet<string>;
}
/**
 * Checks `files` (paths relative to content/, their data) and returns every problem; an empty list means they load.
 * Shape errors stop the cross-reference pass (it would only repeat them).
 */
export function validateContent(files: Readonly<Record<string, unknown>>, options: ValidateOptions = {}): ContentIssue[] {
  return checkContent(files, options).issues;
}
export class ContentError extends Error {
  constructor(readonly issues: readonly ContentIssue[]) {
    super(`content is invalid:\n${issues.slice(0, 40).map(({ file, path, message }) => `  ${file} ${path}: ${message}`).join("\n")}` +
      (issues.length > 40 ? `\n  … ${issues.length - 40} more` : ""));
    this.name = "ContentError";
  }
}
/** The typed registries of `files`, or a ContentError listing every problem. */
export function loadContent(files: Readonly<Record<string, unknown>>, options: ValidateOptions = {}): Content {
  const { issues, content } = checkContent(files, options);
  if (issues.length || !content) throw new ContentError(issues);
  return content;
}
function checkContent(files: Readonly<Record<string, unknown>>, options: ValidateOptions): { issues: ContentIssue[]; content?: Content } {
  const issues = new Issues();
  for (const [file, value] of Object.entries(files)) {
    issues.file = file;
    const spec = contentFileKind(file);
    if (!spec) { issues.add("", "not a content file"); continue; }
    const entry = ENTRIES[spec.kind];
    if (spec.single) entry(value, "", issues); else arr(entry, 0, 5000)(value, "", issues);
  }
  for (const required of ["abilities.ts", "weapon-types.ts", "ability-pools.ts", "resources.ts", "makers.ts", "enemies.ts", "loot.ts", "npcs.ts",
    "crew.ts", "vendors.ts", "quests.ts", "ships.ts", "upgrades.ts", "space-enemies.ts"])
    if (!(required in files)) { issues.file = required; issues.add("", "missing file"); }
  if (issues.list.length) return { issues: issues.list };
  // What the assembly takes on trust (assemble.ts): an id once in each registry.
  const { live, dev: devEntries } = contentEntries(files);
  const unique = (file: string, entries: readonly { id: string }[], what: string) => {
    issues.file = file;
    const seen = new Set<string>();
    for (const { id: entryId } of entries) {
      if (seen.has(entryId)) issues.add(entryId, `duplicate ${what} id`);
      seen.add(entryId);
    }
  };
  unique("abilities.ts", live.abilities, "ability"); unique("items", live.items, "item"); unique("rooms", live.rooms, "room design");
  unique("weapon-types.ts", live.weaponTypes, "weapon type"); unique("resources.ts", live.resources, "resource");
  unique("ability-pools.ts", live.abilityPools, "ability pool"); unique("makers.ts", live.makers, "maker"); unique("enemies.ts", live.enemies, "enemy");
  unique("loot.ts", live.loot, "loot table"); unique("npcs.ts", live.npcs, "NPC"); unique("crew.ts", live.crew, "crew member");
  unique("vendors.ts", live.vendors, "vendor"); unique("quests.ts", live.quests, "quest"); unique("ships.ts", live.ships, "ship");
  unique("space-enemies.ts", live.spaceEnemies, "space enemy"); unique("upgrades.ts", live.upgrades, "upgrade"); unique("zones", live.zones, "zone");
  unique("dev/abilities.ts", devEntries.abilities, "ability"); unique("dev/ability-pools.ts", devEntries.abilityPools, "ability pool");
  unique("dev/items.ts", devEntries.items, "item"); unique("dev/enemies.ts", devEntries.enemies, "enemy");
  const parts = assembleParts(files), { content, dev } = parts;
  // A quest stands after its prerequisites; one on a cycle (or after one) can't, and the assembly left it at the end.
  issues.file = "quests.ts";
  const placed = new Set<string>();

  const placeOf = (npcId: string | undefined): string | null => {
    const zone = npcId === undefined ? undefined : content.zones[content.npcs[npcId]?.zone ?? ""];
    const at = zone?.npcs.find(({ npc }) => npc === npcId)?.position;
    if (!zone || !at) return null;
    if (!zone.surface) return zone.id;
    const area = groundAreaAt(zone.areas, at[0], at[2]);
    return area && `${zone.id}/${area.id}`;
  };
  for (const quest of content.questList) {
    if (quest.prerequisites.every(pre => !Object.hasOwn(content.quests, pre) || placed.has(pre))) placed.add(quest.id);
    else issues.add(quest.id, "prerequisites form a cycle, or lead into one");
    if (quest.giver) for (const pre of quest.prerequisites) {
      const turnIn = content.quests[pre]?.turnIn;
      if (!content.quests[pre] || turnIn === quest.giver) continue;
      const place = placeOf(quest.giver);
      if (place === null || place !== placeOf(turnIn))
        issues.add(quest.id, `${pre} is handed in to ${turnIn}, who stands in another place than this quest's giver ${quest.giver}`);
    }
  }
  issues.file = "rooms";
  for (const room of Object.values(content.rooms)) if (!room.ports.length) issues.add(room.id, `Room ${room.id} has no clear wall for a doorway`);
  // Dev content (content/dev/) is checked with everything else, as part of the whole; only live content is published
  // enumerably (DevContent).
  issues.file = "dev";
  for (const table of ["abilities", "abilityPools", "items", "enemies"] as const) for (const devId in dev[table]) {
    if (!devId.startsWith("DEV_")) issues.add(devId, "a dev entry's id starts with DEV_");
    if (Object.hasOwn(content[table], devId)) issues.add(devId, `a dev entry shares its id with live ${table}`);
  }
  crossCheck({ ...content, abilities: { ...content.abilities, ...dev.abilities }, abilityPools: { ...content.abilityPools, ...dev.abilityPools },
    items: { ...content.items, ...dev.items }, enemies: { ...content.enemies, ...dev.enemies } }, issues, options);
  return { issues: issues.list, content: withDevHidden(parts) };
}

/** Every reference resolved and every rule that spans entries held. */
function crossCheck(c: Content, issues: Issues, options: ValidateOptions) {
  const at = (file: string) => { issues.file = file; };
  const need = (ok: boolean, path: string, message: string) => { if (!ok) issues.add(path, message); };
  const has = (table: Readonly<Record<string, unknown>>, key: string) => Object.hasOwn(table, key);
  at("abilities.ts");
  for (const a of Object.values(c.abilities)) {
    const p = a.id;
    const pools = Object.values(c.abilityPools).filter(pool => pool.abilities.includes(a.id)).length;
    need(pools > 0, p, "in no ability pool: no weapon type may carry it");
    need(pools < 2, p, "in more than one ability pool: an ability belongs to one weapon type");
    need((a.kind === "CHARGED") === (a.charge > 0), p, "a CHARGED ability has a charge, and only it");
    need((a.kind === "AUTO") === (a.interval !== undefined), p, "an AUTO ability has an interval, and only it");
    if (a.kind === "AUTO") {
      need(!a.onCycle, p, "an AUTO ability runs independently of Cycles (onCycle false)");
      need(a.target === "DIRECTED", `${p}.target`, "AUTO pulses require a DIRECTED target");
      need(a.cooldown === 0, `${p}.cooldown`, "AUTO pulses use interval, not cooldown; set cooldown to 0");
      need(a.costs.length === 0, `${p}.costs`, "AUTO pulses are free; they run on their interval");
    }
    need(a.sound !== undefined || a.effects.some(effect => effect.kind === "DAMAGE" || effect.kind === "DOT"), `${p}.sound`,
      "an ability that deals no damage has a sound of its own; only a weapon's shots share its report");
    const strikesTarget = a.effects.some(effect => EFFECTS[effect.kind].strikes);
    need(a.shotSpeed === undefined || strikesTarget, `${p}.shotSpeed`, "only an ability that strikes its target fires a shot");
    checkArea(a, need);
    need(!a.effects.some(effect => effect.kind === "INTERRUPT") || a.shotSpeed === 0, `${p}.shotSpeed`,
      "an interrupt lands as it is fired (shotSpeed 0): one that flies arrives too late to trust");
    const spender = a.costs.some(cost => cost.amount === undefined);
    const known = (resource: string) => has(c.resources, resource);
    // The effects that need enemies to reach: aimed at one, or over an area.
    const hostile = ABILITY_TARGETS[a.target].hostile || a.area !== undefined;
    for (const [i, cost] of a.costs.entries()) {
      need(a.costs.findIndex(other => other.resource === cost.resource) === i, `${p}.costs[${i}]`, "a resource is spent once");
      need(known(cost.resource), `${p}.costs[${i}]`, `unknown resource ${cost.resource}`);
      need(cost.amount === undefined || !known(cost.resource) || cost.amount <= c.resources[cost.resource]!.max, `${p}.costs[${i}]`,
        `a ${cost.resource} cost beyond the most there is can never be paid`);
    }
    let damaged = false;
    for (const [i, effect] of a.effects.entries()) {
      (EFFECT_RULES[effect.kind].check as ((effect: unknown, ctx: EffectCheckContext) => void) | undefined)?.(effect,
        { ability: a, at: `${p}.effects[${i}]`, hostile, friendly: ABILITY_TARGETS[a.target].friendly || (a.target === "SELF" && a.area === undefined), area: a.area !== undefined, spender, damaged, known, need });
      if (effect.kind === "DAMAGE") damaged = true;
      // Pips are whole (Surge's tiers index by them): a by-the-second restore or a fractional cost bonus would split one.
      if (effect.kind === "RESTORE") need(c.resources[effect.resource]?.display !== "PIPS", `${p}.effects[${i}]`, "a restore runs by the second, and pips are whole");
      if (effect.kind === "STATUS" && "costResource" in effect.status)
        need(c.resources[effect.status.costResource]?.display !== "PIPS", `${p}.effects[${i}]`, "a cost bonus scales a cost by a fraction, and pips are whole");
    }
  }

  at("resources.ts");
  for (const r of Object.values(c.resources)) need(r.minimumSpend === undefined || r.minimumSpend <= r.max, r.id, "a minimum spend beyond the most held can never be met");
  for (const r of Object.values(c.resources)) {
    need(r.display !== "PIPS" || (r.regen.inCombat === 0 && r.regen.outOfCombat === 0), r.id, "pips never regenerate; drainSeconds empties them a whole pip at a time");
    need(r.drainSeconds === undefined || r.display === "PIPS", r.id, "only pips drain by whole steps; a bar decays by a negative regen");
  }

  at("ability-pools.ts");
  for (const pool of Object.values(c.abilityPools)) {
    const p = pool.id;
    need(pool.weaponType === UNARMED_WEAPON.id || has(c.weaponTypes, pool.weaponType), `${p}.weaponType`, `unknown weapon type ${pool.weaponType}`);
    need(distinct(pool.abilities), `${p}.abilities`, "duplicate ability");
    for (const [i, id] of pool.abilities.entries()) need(has(c.abilities, id), `${p}.abilities[${i}]`, `unknown ability ${id}`);
  }

  at("weapon-types.ts");
  for (const type of Object.values(c.weaponTypes)) {
    need(type.id !== UNARMED_WEAPON.id, type.id, "reserved unarmed weapon type");
    checkBaselines(c, type, need);
    // The ground scene prewarms a player holding one weapon of every type.
    need(Object.values(c.items).some(it => it.kind === "WEAPON" && it.type === type.id), type.id, "no weapon item of this type");
  }
  checkBaselines(c, UNARMED_WEAPON, need);
  checkKit(c, { id: UNARMED_WEAPON.id, type: UNARMED_WEAPON.id, abilities: UNARMED_WEAPON.abilities }, UNARMED_WEAPON, need);

  at("items");
  for (const it of Object.values(c.items)) {
    const p = it.id;
    if (it.kind === "WEAPON") {
      checkKit(c, it, c.weaponTypes[it.type], need);
      const unused = weaponStatUse(c, it);
      need(!unused.length, p, `${unused.join(" and ")} on a weapon whose kit cannot use it`);
      if (it.art) {
        const donor = c.items[it.art];
        need(donor?.kind === "WEAPON" && donor.type === it.type && !donor.art, `${p}.art`, `art ${it.art} must be another weapon of the same type with a painting of its own`);
      }
    }
    if (it.kind === "WEAPON" || it.kind === "PART" || it.kind === "MOD") {
      const count = Object.keys(it.stats).length, most = STAT_LINES_MAX[it.kind][it.rarity];
      need(count <= most, p, `${it.rarity.toLowerCase()} ${it.kind.toLowerCase()}s give at most ${most} stat line${most === 1 ? "" : "s"}, not ${count}`);
      const uneven = unevenRatings(it.stats);
      need(!uneven.length, p, `${uneven.join(" and ")} worth under half the item's largest rating`);
    }
    if (it.kind === "PART" || it.kind === "MOD") {
      need(Object.keys(it.stats).length >= 1, p, "a part or mod gives at least one stat");
      need(!DEVICE_CLOTHING_WORD.test(it.name), `${p}.name`, `a ${it.kind === "PART" ? "part" : "mod"} name describes an unseen device, not clothing`);
    }
    if ((it.kind === "PART" || it.kind === "MOD" || it.kind === "WEAPON") && it.maker) need(has(c.makers, it.maker), p, `unknown maker ${it.maker}`);
    if (it.kind === "CONSUMABLE" && it.effect.kind === "JOLT") {
      need(it.effect.restores === "SHIELDS" || has(c.resources, it.effect.restores), p, `a Jolt restores Shields or a known resource, not ${it.effect.restores}`);
      need(it.effect.restores !== "FOCUS" || FOCUS_JOLTS.includes(it.effect.amount), p, `a Focus Jolt restores one of ${FOCUS_JOLTS.join(", ")} Focus`);
    }
    if (it.kind === "BLUEPRINT") need(has(c.upgrades, it.upgrade), p, `unknown upgrade ${it.upgrade}`);
    if (it.kind === "HULL") need(has(c.ships, it.hull), p, `unknown hull ${it.hull}`);
    if (it.kind === "ROOM_BLUEPRINT") need(has(c.rooms, it.room), p, `unknown room design ${it.room}`);
    if (it.kind === "MOOD") need(it.mood !== FREE_MOOD, p, `every captain has the ${FREE_MOOD} mood: no item teaches it`);
    if (it.kind === "DECOR") {
      need(!!it.pet === (it.role === "PET"), p, "a pet names its animal, and only a pet does");
      need((it.sleepHeight !== undefined) === (it.role === "PET_BED"), p, "a pet's bed names its cushion surface, and only a bed does");
      need(!!it.helm === (it.role === "HELM"), p, "a helm carries its console, seats and helm point, and only a helm does");
      need(!!it.game === (it.role === "ARCADE"), p, "an arcade cabinet names its game, and only a cabinet does");
      need(!it.role || it.mount === "FLOOR", p, "a fixture, cabinet, pet or bed stands on the deck");
      need(!it.blocks || it.mount === "FLOOR", p, "only a deck item blocks walkers");
      need(!it.window || it.mount === "WALL", p, "only a wall item hangs at a window");
      need(!it.top || it.mount === "FLOOR" || it.mount === "WALL" && !!it.top.size, p, "only a deck item or a sized wall shelf has a top to stand things on");
      need(!it.solid || it.mount === "FLOOR" && it.blocks && it.recipe?.source !== "PIECE" && it.solid[0] <= it.footprint[0] && it.solid[1] <= it.footprint[1], p,
        "only a blocking deck item that is no built piece names a solid part, within its footprint");
      need(!it.round || it.mount === "FLOOR" && it.blocks && !it.top && !it.helm, p, "only a blocking deck item with no top and no helm is round");
      need(!it.backed || it.mount === "FLOOR" && it.recipe?.source === "PIECE" && !it.round && !it.role, p, "only a built deck piece, square and no fixture, stands with its back to a wall");
      need(it.mount !== "FLOOR" && it.mount !== "CEILING" || it.footprint.every(n => Math.abs(n / 0.5 - Math.round(n / 0.5)) < 1e-6), p, "a deck or ceiling item's footprint is whole 0.5 m cells");
      need(it.model.startsWith("pet:") === (it.role === "PET") && (it.role === "PET" || it.model === `decor:${it.id.replace(/^DECOR_/, "").toLowerCase().replaceAll("_", "-")}`), p,
        "a pet's model is its pet root; any other item's is decor:<its id, lower case>");
      need(it.role !== "PET" || it.model in PET_ROOTS, p, "a pet's model is one of the pets pack's roots (shared/pet-rig.ts PET_ROOTS)");
      need(it.icon === decorIcon(it), p, `its icon is its painting's, ${decorIcon(it)}`);
    }
  }
  // The decor bar and its tooltips tell pieces apart by name alone.
  const decorNames = new Map<string, string>();
  for (const it of Object.values(c.items)) if (it.kind === "DECOR") {
    const other = decorNames.get(it.name);
    need(!other, `items.${it.id}`, `its name "${it.name}" is ${other}'s too: name it by its look, size or kind`);
    decorNames.set(it.name, it.id);
  }
  // A mood is learned from its one item.
  const moodItems = new Map<string, string>();
  for (const it of Object.values(c.items)) if (it.kind === "MOOD") {
    const other = moodItems.get(it.mood);
    need(!other, `items.${it.id}`, `${other} teaches the ${it.mood} mood already`);
    moodItems.set(it.mood, it.id);
  }

  at("upgrades.ts");
  // Each kind is a ladder: tiers 1, 2, 3… in order, each a straight gain over the one below. MISSILES' tier 1 learns its
  // volley and each Modules ladder's tier 1 opens its hull ability slot (gain exactly 1); only the tiers after them gain.
  for (const kind of UPGRADE_KINDS) {
    const line = Object.values(c.upgrades).filter(u => u.kind === kind).sort((a, b) => a.tier - b.tier);
    need(line.every((u, i) => u.tier === i + 1), kind, "a ladder's tiers run 1, 2, 3… with none missing or repeated");
    const amount = (u: ShipUpgrade) => kind === "CABIN" ? u.capacity : kind === "ARMOR" ? u.armor : isFlatKind(kind) ? u.amount : u.gain;
    const stock = kind === "CABIN" ? SHIP_STOCK.capacity : kind === "ARMOR" || isFlatKind(kind) ? 0 : 1;
    const learns = kind === "MISSILES" || (MODULE_KINDS as readonly string[]).includes(kind);
    if (learns) need(line[0]?.gain === 1, kind, "a tier 1 that learns an ability (Missiles, a Modules ladder) has a gain of exactly 1");
    need(line.every((u, i) => (learns && i === 0) || (amount(u) ?? -Infinity) > (i ? amount(line[i - 1]!) ?? Infinity : stock)), kind,
      "each tier gains more than the one below, the first more than stock");
  }
  for (const u of Object.values(c.upgrades)) {
    need((u.capacity !== undefined) === (u.kind === "CABIN"), u.id, "a CABIN tier, and only one, names its rooms");
    need((u.armor !== undefined) === (u.kind === "ARMOR"), u.id, "an ARMOR tier, and only one, names its share of a hit");
    need((u.amount !== undefined) === isFlatKind(u.kind), u.id, "a flat kind's tier (FLAT_UPGRADE_KINDS), and only one, names the amount it adds");
    need((u.gain !== undefined) === (u.kind !== "CABIN" && u.kind !== "ARMOR" && !isFlatKind(u.kind)), u.id, "every other tier, and only one, names its gain");
    const blueprints = Object.values(c.items).filter(it => it.kind === "BLUEPRINT" && it.upgrade === u.id);
    need(blueprints.length === 1 && blueprints[0]!.kind === "BLUEPRINT" && blueprints[0]!.priceLevel !== undefined, u.id, "a tier has one blueprint, priced at its level");
  }
  // RANGE never lengthens a ship's reach to the presence range: what it shoots at is always shown to it.
  const reachMax = Math.max(SHIP_STOCK.guns.range, ...Object.values(HELM_ABILITIES).map(ability => "range" in ability ? ability.range : 0));
  const longest = Math.max(0, ...Object.values(c.upgrades).filter(u => u.kind === "RANGE").map(u => u.amount ?? 0));
  need(reachMax + longest <= UPGRADE_REACH_MAX, "RANGE", `the top RANGE tier keeps every reach within ${UPGRADE_REACH_MAX} m, under the space presence range`);

  at("enemies.ts");
  for (const e of Object.values(c.enemies)) {
    need(e.levels[0] <= e.levels[1], e.id, "levels run low to high");
    need(e.auto.kind === "SWIPE" ? !("reach" in e.auto) : e.auto.reach !== undefined && e.auto.reach % 5 === 0, e.id,
      "melee autos take their reach from their body; other autos reach in 5 m increments");
    need(e.stats.length === e.levels[1] - e.levels[0] + 1 &&
      e.stats.every((row, i) => row.level === e.levels[0] + i), e.id, "stats have one ordered row for every spawn level");
    need(has(c.loot, e.loot), e.id, `unknown loot table ${e.loot}`);
    need(!e.model || (has(c.enemies, e.model) && c.enemies[e.model]!.rig === e.rig && !c.enemies[e.model]!.model),
      e.id, `model ${e.model} must reuse a generated enemy with the same rig`);
    // A person fights in a suit of its own colours with a weapon type's stance; a machine has a model and an idle hum.
    need(e.rig === "PERSON"
      ? !!e.person && !e.model && (e.person.weapon === UNARMED_WEAPON.id || has(c.weaponTypes, e.person.weapon)) && e.sounds.idleRate === undefined && !!e.sounds.defeat && !!e.sounds.impact
      : !e.person && e.sounds.idleRate !== undefined && !e.sounds.impact,
      e.id, "a PERSON has `person` (a loadout and a known weapon type), its own defeat and impact cues and no model or idle hum; a machine has an idle hum and neither `person` nor an impact cue");
    need(!e.person || [...e.attacks.map(attack => attack.verb), e.auto.verb].every(verb => has(c.abilities, e.person!.gestures[verb] ?? "")), e.id,
      "a PERSON's `gestures` name a known ability for each of its attacks' verbs and its auto's");
    need(!e.family || (has(c.enemies, e.family) && c.enemies[e.family]!.rank === "NORMAL"), e.id, `family ${e.family} is not an ordinary enemy`);
    need(!e.aggressive || e.disposition === "HOSTILE", e.id, "an aggressive enemy is a hostile one");
    need(distinct(e.attacks, ({ verb }) => verb), e.id, "each of its attacks has its own verb");
    const lists: { at: string; attacks: readonly EnemyAttack[] }[] = [{ at: `${e.id}.attacks`, attacks: e.attacks },
      ...(e.phases ?? []).map((phase, p) => ({ at: `${e.id}.phases[${p}].attacks`, attacks: phase.attacks })),
      ...(e.phases ?? []).flatMap((phase, p) => phase.transition ? [{ at: `${e.id}.phases[${p}].transition`, attacks: [phase.transition] }] : [])];
    let below = 1;
    for (const [p, phase] of (e.phases ?? []).entries()) {
      need(phase.below < below, `${e.id}.phases[${p}]`, "phases run from a higher threshold to a lower one");
      below = phase.below;
      need(distinct(phase.attacks, ({ verb }) => verb), `${e.id}.phases[${p}]`, "each of its attacks has its own verb");
    }
    for (const [s, support] of (e.support ?? []).entries()) {
      const at = `${e.id}.support[${s}]`, rule = EFFECT_RULES[support.effect.kind].support as ((effect: unknown, ctx: EnemyEffectCheckContext) => void) | undefined;
      need(!!rule, at, `an enemy's support cannot carry a ${support.effect.kind} effect`);
      rule?.(support.effect, { at, need });
      need(support.wounded === undefined || support.effect.kind === "HEAL_OTHER" || support.effect.kind === "ABSORB", at, "only a heal or an absorb waits for a wounded ally");
    }
    // A verb shared across its lists is one attack: it plays one clip and locks out as one.
    const byVerb = new Map<string, string>();
    for (const { at, attacks } of lists) for (const attack of attacks) {
      const known = byVerb.get(attack.verb), text = JSON.stringify(attack);
      need(known === undefined || known === text, at, `${attack.verb} is one attack: a verb in two lists has one definition`);
      byVerb.set(attack.verb, text);
    }
    for (const { at: listAt, attacks } of lists) for (const [a, attack] of attacks.entries()) {
      const place = listAt.endsWith("transition") ? listAt : `${listAt}[${a}]`;
      for (const [i, effect] of (attack.effects ?? []).entries()) {
        const at = `${place}.effects[${i}]`, rule = EFFECT_RULES[effect.kind].enemy as ((effect: unknown, ctx: EnemyEffectCheckContext) => void) | undefined;
        need(!!rule, at, `an enemy's attack cannot carry a ${effect.kind} effect`);
        rule?.(effect, { at, need });
      }
      for (const [i, effect] of (attack.self ?? []).entries()) {
        const at = `${place}.self[${i}]`, rule = EFFECT_RULES[effect.kind].support as ((effect: unknown, ctx: EnemyEffectCheckContext) => void) | undefined;
        need(!!rule, at, `an enemy cannot turn a ${effect.kind} effect on itself: only what its support may carry`);
        rule?.(effect, { at, need });
      }
      need(!attack.groundless || !!(attack.self?.length || attack.summon || attack.effects?.length), place, "a groundless cast does something: it carries self, summon or effects");
      need(!attack.groundless || (attack.dash === undefined && attack.placed === undefined), place, "a groundless cast lays no ground: it neither dashes nor is placed");
      if (attack.summon) {
        const adds = c.enemies[attack.summon.enemy];
        need(!!adds, place, `summons unknown enemy ${attack.summon.enemy}`);
        need(!adds || (!adds.attacks.some(other => other.summon) && !(adds.phases ?? []).some(phase => phase.attacks.some(other => other.summon))), place,
          "an add does not summon in turn");
      }
      if (attack.placed !== undefined) {
        need(AREAS[attack.shape.kind].from.includes("GROUND"), place, `a ${attack.shape.kind.toLowerCase()} cannot be placed on the ground: only a shape an ability may place`);
        need(attack.dash === undefined, place, "a lobbed attack lands where it is placed: it does not dash");
      }
    }
  }

  at("loot.ts");
  for (const table of Object.values(c.loot)) for (const [r, roll] of rollsOf(table)) for (const [i, pick] of roll.picks.entries()) {
    const p = `${table.id}.${r}.picks[${i}]`;
    if ("table" in pick) need(has(c.loot, pick.table) && pick.table !== table.id, p, `unknown or self table ${pick.table}`);
    else if ("item" in pick) {
      need(has(c.items, pick.item) && c.items[pick.item]!.kind !== "QUEST", p, `unknown or quest item ${pick.item}`);
      need((pick.min ?? 1) <= (pick.max ?? pick.min ?? 1), p, "min above max");
    }
  }
  for (const table of Object.values(c.loot)) need(!lootCycle(c, table.id, []), table.id, "loot tables nest in a cycle");

  at("npcs.ts");
  for (const n of Object.values(c.npcs)) {
    need(!!n.name.trim(), n.id, "an NPC's name is non-empty");
    need(has(c.zones, n.zone), n.id, `unknown zone ${n.zone}`);
    if (n.vendor !== undefined) need(has(c.vendors, n.vendor), n.id, `unknown vendor ${n.vendor}`);
    // A shop is found by its keeper's tag ("<Storekeeper>"), and the progress book names shelves by it.
    need(n.vendor === undefined || !!n.job, n.id, "a shopkeeper carries a job");
    const placements = Object.values(c.zones).flatMap(({ id: zoneId, npcs }) => npcs.filter(({ npc: who }) => who === n.id).map(() => zoneId));
    need(placements.length === 1 && placements[0] === n.zone, n.id, "placed exactly once, in its zone");
  }

  at("vendors.ts");
  // What a quest gives is only ever earned: never sold, never dropped (consumables and bags, commodities, aside). Unlocks count by the item
  // that carries them.
  const questRewards = new Map<string, string>();
  const unlockItem = (kind: string, id: string) => Object.values(c.items).find(it => kind === "HULL" ? it.kind === "HULL" && it.hull === id
    : kind === "UPGRADE" ? it.kind === "BLUEPRINT" && it.upgrade === id : kind === "ROOM" ? it.kind === "ROOM_BLUEPRINT" && it.room === id
    : kind === "MOOD" ? it.kind === "MOOD" && it.mood === id : it.id === id)?.id;
  for (const quest of c.questList) {
    for (const item of [...(quest.rewards.items ?? []).map(({ item }) => item), ...(quest.rewards.choice ?? [])])
      if (c.items[item]?.kind !== "CONSUMABLE" && c.items[item]?.kind !== "BAG") questRewards.set(item, quest.id);
    for (const { kind, id } of [...(quest.rewards.unlocks ?? []), ...(quest.rewards.choiceUnlocks ?? [])]) {
      // Tier-1 ship upgrades rewarded by quests stay on vendor shelves too, refunding their shelf price if already learned.
      if (kind === "UPGRADE") continue;
      const item = unlockItem(kind, id);
      if (item) questRewards.set(item, quest.id);
    }
  }
  at("loot.ts");
  const dropItems = new Map<string, string>();
  for (const table of Object.values(c.loot))
    for (const [r, roll] of rollsOf(table)) if (roll.percent > 0)
      for (const [i, pick] of roll.picks.entries()) if ("item" in pick) {
        dropItems.set(pick.item, table.id);
        need(!questRewards.has(pick.item), `${table.id}.${r}.picks[${i}]`, `${pick.item} is a reward of ${questRewards.get(pick.item)}, never a drop`);
      }
  at("vendors.ts");
  // A quest item stands on a shelf only where a quest's objective sends the captain to buy it.
  const boughtFor = new Set(c.questList.flatMap(quest => quest.objectives.flatMap(o =>
    o.kind === "GET" && o.source?.kind === "VENDOR" ? [`${o.source.vendor}:${o.target}`] : [])));
  for (const v of Object.values(c.vendors)) {
    need(Object.values(c.npcs).filter(npc => npc.vendor === v.id).length === 1, v.id, "a vendor has exactly one merchant");
    const stocked = new Set<string>();
    const checkStock = (itemId: string, path: string) => {
      const it = c.items[itemId];
      if (it?.kind === "QUEST") need(boughtFor.has(`${v.id}:${itemId}`), path, `${itemId} is a quest item no quest sends a captain here to buy`);
      else {
        need(!!it && it.kind !== "SALVAGE", path, `${itemId} is not a sellable good`);
        need(!it || vendorStockKinds[v.role].includes(it.kind), path, `${itemId} (${it?.kind}) is not stock for ${v.role}`);
      }
      need(!it || "price" in it && it.price !== undefined, path, `${itemId} has no shop price`);
      need(!questRewards.has(itemId), path, `${itemId} is a reward of ${questRewards.get(itemId)}, never shop stock`);
      need(!dropItems.has(itemId) || it?.kind === "CONSUMABLE", path, `${itemId} drops from ${dropItems.get(itemId)}; what a shelf sells never drops, consumables aside`);
      need(!stocked.has(itemId), path, `${itemId} is stocked twice`);
      stocked.add(itemId);
    };
    for (const [i, itemId] of v.stock.entries()) checkStock(itemId, `${v.id}.stock[${i}]`);
  }
  const vendorStock = new Set(Object.values(c.vendors).flatMap(v => v.stock));
  const arcadePrizes = new Set(Object.values(ARCADE_GAMES).flatMap(game => prizesOf(game).flatMap(prize => prize.kind === "ITEM" ? [prize.item] : [])));
  const questItems = new Set(c.questList.flatMap(quest => [...(quest.rewards.items ?? []).map(({ item }) => item), ...(quest.rewards.choice ?? [])]));
  for (const it of Object.values(c.items)) {
    // A good a captain can carry sells back a share of its shelf price, so it carries one even when no shelf sells it.
    // Gear needs none: its budget level prices it.
    const carried = vendorStock.has(it.id) || dropItems.has(it.id) || questItems.has(it.id) || arcadePrizes.has(it.id);
    if (carried && it.kind !== "SALVAGE" && it.kind !== "QUEST" && it.kind !== "WEAPON" && it.kind !== "PART" && it.kind !== "MOD")
      need(it.price !== undefined, it.id, "a good a captain can carry has a shelf price");
    if ((it.kind === "WEAPON" || it.kind === "PART" || it.kind === "MOD") && it.price !== undefined)
      need(vendorStock.has(it.id), it.id, "priced gear is sold by some vendor");
    if ((it.kind === "HULL" || it.kind === "DECOR") && it.price !== undefined)
      need(carried || questRewards.has(it.id), it.id, "a priced ship or furnishing has a shop, quest, drop or arcade source");
    if (it.kind === "QUEST" && it.price !== undefined) need(vendorStock.has(it.id), it.id, "a priced quest item is on a shelf");
  }
  const certificates = new Map<string, number>();
  for (const it of Object.values(c.items)) if (it.kind === "HULL") certificates.set(it.hull, (certificates.get(it.hull) ?? 0) + 1);
  for (const hull of Object.values(c.ships)) need(certificates.get(hull.id) === 1, hull.id, "each ship has exactly one certificate item");

  at("arcade.ts");
  // An arcade prize is a cosmetic only the arcade gives: never shelved, dropped or given by a quest.
  for (const game of Object.values(ARCADE_GAMES)) {
    const cabinet = c.items[game.cabinet];
    need(cabinet?.kind === "DECOR" && cabinet.role === "ARCADE" && cabinet.game === game.id, game.id, `its cabinet ${game.cabinet} is an ARCADE furnishing playing it`);
    // A game is one of chance, with a table, or one of skill, with a table for each band of scores from 0 up.
    need(game.skill ? game.prizes.length === 0 : game.prizes.length > 0, game.id, "a game of chance has a prize table, and a game of skill only its tiers");
    if (game.skill) {
      need(game.skill.tiers.length > 0 && game.skill.tiers[0]!.score === 0, game.id, "a game of skill's first tier starts at a score of 0");
      need(game.skill.tiers.every((tier, i, tiers) => i === 0 || tier.score > tiers[i - 1]!.score), game.id, "its tiers rise in score");
      need(Number.isInteger(game.skill.par) && game.skill.par >= 0 && game.skill.par < game.skill.tiers.length, game.id, "its par is one of its tiers");
    }
    const tables: [string, readonly ArcadePrize[]][] = game.skill ? game.skill.tiers.map(tier => [`${game.id}.${tier.name}`, tier.prizes]) : [[`${game.id}.prizes`, game.prizes]];
    for (const [table, prizes] of tables) {
      need(prizes.length > 0, table, "a prize table holds a prize");
      for (const [i, prize] of prizes.entries()) {
        const path = `${table}[${i}]`;
        need(prize.weight > 0, path, "a prize has a positive weight");
        if (prize.kind === "CREDITS") { need(prize.minutes > 0, path, "a credits prize pays some minutes of income"); continue; }
        const it = c.items[prize.item];
        need(it?.kind === "DECOR" || it?.kind === "HULL", path, `${prize.item} is not a cosmetic (a furnishing or a painted ship)`);
        need(!vendorStock.has(prize.item), path, `${prize.item} is an arcade prize, never shop stock`);
        need(!dropItems.has(prize.item), path, `${prize.item} is an arcade prize, never a drop of ${dropItems.get(prize.item)}`);
        need(!questRewards.has(prize.item), path, `${prize.item} is an arcade prize, never a reward of ${questRewards.get(prize.item)}`);
      }
    }
  }
  for (const it of Object.values(c.items))
    if (it.kind === "DECOR" && it.role === "ARCADE") need(!!it.game && Object.hasOwn(ARCADE_GAMES, it.game), it.id, `an arcade cabinet plays a game of arcade.ts, not ${it.game}`);

  at("space-enemies.ts");
  for (const e of Object.values(c.spaceEnemies)) {
    need(has(c.loot, e.loot), e.id, `unknown loot table ${e.loot}`);
    need(e.keepAt < e.guns.range, e.id, "it breaks off inside its guns' reach");
    need(e.turn >= SHIP_STOCK.flight.yawRate, e.id, "it turns at least as fast as a captain's ship (owner)");
    need(e.signatures.some(s => s.below === undefined), e.id, "it has a special it casts at full Shields");
    need(new Set(e.signatures.map(s => s.kind)).size === e.signatures.length, e.id, "its specials are told apart by kind");
    for (const s of e.signatures) {
      const many = s.kind === "BARRAGE" || s.kind === "SWEEP";
      need(many === (s.count !== undefined && s.stagger !== undefined), e.id, `${s.name}: a barrage or sweep, and only one, lays count volumes stagger seconds apart`);
    }
  }

  at("ships.ts");
  // A model is its tier: ships of one model share it and no two models do.
  const tiers = new Map<string, number>();
  for (const s of Object.values(c.ships)) {
    need((tiers.get(s.model) ?? s.tier) === s.tier, s.id, `its tier differs from other ${s.model} ships`);
    tiers.set(s.model, s.tier);
  }
  need(new Set(tiers.values()).size === tiers.size, "ships", "two hull models share a tier");
  need(has(c.ships, STARTER_HULL), STARTER_HULL, "the starter ship is not a ship");
  for (const s of Object.values(c.ships)) {
    for (const ability of s.abilities) need(Object.hasOwn(HELM_ABILITIES, ability) && ability !== MISSILE_VOLLEY, s.id, `it carries ${ability}, which is no hull's ability`);
    need(new Set(s.abilities).size === s.abilities.length, s.id, "it carries each ability once");
  }
  need(c.rooms[STARTER_HELM]?.role === "HELM", STARTER_HELM, "the starter helm is not a helm design");
  need(c.rooms[STARTER_ROOM]?.role === "ROOM", STARTER_ROOM, "the starter room is not an ordinary room design");

  at("rooms");
  const near = 0.3;
  const blueprints = new Map<string, number>();
  for (const it of Object.values(c.items)) if (it.kind === "ROOM_BLUEPRINT") blueprints.set(it.room, (blueprints.get(it.room) ?? 0) + 1);
  need(Object.values(c.rooms).some(d => d.role === "HELM"), "rooms", "there is no helm design");
  const taught = new Set(Object.values(c.rooms).flatMap(room => room.styles[0]?.placements.map(p => p.item) ?? []));
  for (const d of Object.values(c.rooms)) {
    need(blueprints.get(d.id) === 1, d.id, "each room design has exactly one blueprint item");
    need(d.ports.length > 0, d.id, "a room needs a doorway");
    const { cabin } = d;
    const inRoom = (x: number, z: number, slack = 0) => cabin.rooms.some(({ box: [x0, z0, x1, z1] }) => x >= x0 - slack && x <= x1 + slack && z >= z0 - slack && z <= z1 + slack);
    for (const { id: room, box: [x0, z0, x1, z1] } of cabin.rooms) need(x1 - x0 >= 1 && z1 - z0 >= 1, d.id, `${room} is not a room`);
    need((d.source === undefined) === (d.sourceRoom === undefined), d.id, "a source names its source room");
    need(distinct(d.styles, ({ id: style }) => style), d.id, "two styles share an id");
    need(d.styles.every(style => style.id !== EMPTY_STYLE_ID), d.id, `${EMPTY_STYLE_ID} is every room's own style, never authored`);
    for (const style of d.styles) {
      const seen = new Set<string>();
      for (const placed of style.placements) {
        const item = c.items[placed.item], where = `${d.id} ${style.id} ${placed.id}`;
        need(item?.kind === "DECOR", where, `${placed.item} is not a decor item`);
        need(!seen.has(placed.id), where, "two placements share an id");
        need(placed.on === undefined || seen.has(placed.on), where, "it stands on a piece placed before it in its style");
        need(placed.id === "helm" || placed.id === "transporter" || placed.id.startsWith(`${d.id.toLowerCase().replaceAll("_", "-")}-`), where, "a style's placement ids start with its design's");
        seen.add(placed.id);
        if (item?.kind !== "DECOR") continue;
        need((item.role === "HELM") === (placed.id === "helm") && (item.role === "TRANSPORTER") === (placed.id === "transporter"), where, "the fixtures' placements are `helm` and `transporter`");
        need(item.role !== "HELM" || d.role === "HELM", where, "a helm stands only in a helm design");
        // A room's default style is what its blueprint teaches: never a good a captain carries, so never priced. Another
        // style may ask for it.
        need(style !== d.styles[0] || item.price === undefined, where, `${item.id} is a room's furniture, learned with its blueprint, never priced`);
        // Another style asks only for what a captain can go and get: a priced good or another room's furniture.
        need(style === d.styles[0] || item.price !== undefined || taught.has(item.id), where, `${item.id} is neither a priced good nor any room's furniture`);
      }
      const fixtures = (role: string) => style.placements.filter(placed => (c.items[placed.item] as { role?: string } | undefined)?.role === role).length;
      need(style !== d.styles[0] || d.role !== "HELM" || fixtures("HELM") === 1 && fixtures("TRANSPORTER") === 1, `${d.id} ${style.id}`, "a helm design's default style places the helm and the transporter");
    }
    for (const v of cabin.viewports) {
      const along = v.side === "PORT" || v.side === "STARBOARD";
      need(v.from < v.to && v.sill < v.head && inRoom(along ? v.at : (v.from + v.to) / 2, along ? (v.from + v.to) / 2 : v.at, near), d.id, `its viewport at ${v.side} ${v.at} is on no wall`);
    }
    for (const f of cabin.furniture) {
      const [x0, z0, x1, z1] = f.box;
      need(x0 < x1 && z0 < z1 && inRoom((x0 + x1) / 2, (z0 + z1) / 2), d.id, `its ${f.kind} at ${x0}, ${z0} is in no room`);
    }
  }

  at("zones");
  const containerItems = new Map<string, string>();
  const zones = Object.values(c.zones);
  need(zones.filter(z => z.hub).length === 1, "zones", "exactly one hub zone");
  const rooms = new Map<string, string>(), bakes = new Map<string, string>();
  for (const z of zones) {
    for (const [what, owners, ids] of [["room or link", rooms, z.layout.map(l => l.id)], ["bake", bakes, z.presentation.bake ? [z.presentation.bake] : []]] as const)
      for (const value of ids) { need(!owners.has(value), z.id, `${what} id ${value} is already ${owners.get(value)}'s`); owners.set(value, z.id); }
  }
  for (const z of Object.values(c.zones)) {
    checkZone(c, z, need);
    // Rooms or open ground to stand on (the integration gate holds every zone to a station that carries it or a surface
    // on a world); ground lightens gravity and never makes it heavier.
    if (z.surface) need(options.bodies?.has(z.surface.body) ?? true, z.id, `surface.body ${z.surface.body} is no world of content/systems/sol.ts`);
    need(z.gravity === undefined || (z.gravity > 0 && z.layout.length === 0), z.id, "gravity is open ground's share of standard, more than none");
    checkLayout(c, z, need);
    for (const container of z.containers) for (const { item } of container.items) {
      const owner = `${z.id}.${container.id}`;
      const previous = containerItems.get(item);
      need(previous === undefined || previous === owner, owner, `container item ${item} is already allocated by ${previous}`);
      containerItems.set(item, owner);
    }
  }

  at("quests.ts");
  for (const q of c.questList) checkQuest(c, q, options, need);
}

type Need = (ok: boolean, path: string, message: string) => void;

/** Whether weapon type `typeId` may carry `abilityId`: its pool is that type's. */
function carries(c: Content, abilityId: string, typeId: string): boolean {
  return abilityCarrier(Object.values(c.abilityPools), abilityId) === typeId;
}

function checkBaselines(c: Content, type: Pick<WeaponType, "id" | "baselines">, need: Need) {
  need(type.baselines.length > 0, `${type.id}.baselines`, "a weapon type needs a baseline attack");
  need(distinct(type.baselines), `${type.id}.baselines`, "duplicate baseline ability");
  for (const [i, id] of type.baselines.entries()) {
    const ability = c.abilities[id], path = `${type.id}.baselines[${i}]`;
    need(!!ability, path, `unknown baseline ability ${id}`);
    if (!ability) continue;
    need(carries(c, id, type.id), path, `${id} is incompatible with weapon type ${type.id}`);

    need(ability.effects.some(effect => effect.kind === "BEAM" || effect.kind === "DAMAGE" && ((effect.coefficient ?? 0) > 0 || effect.tiers !== undefined)),
      path, `${id} deals no direct damage: a baseline is the weapon's attack, never a burn`);
  }
}

/**
 * A kit's abilities are its type's, it fires one of the type's baselines, and every ability finds what it acts on in
 * the kit itself: a resource that never regenerates needs an ability that gains it, a status that acts on tagged
 * abilities needs one with that tag, and a faster auto attack needs the auto.
 */
function checkKit(c: Content, kit: Pick<WeaponItem, "id" | "type" | "abilities">,
  type: Pick<WeaponType, "id" | "baselines"> | undefined, need: Need) {
  const p = kit.id;
  need(!!type, p, `unknown weapon type ${kit.type}`);
  need(distinct(kit.abilities), p, "an ability twice on one bar");
  const held = kit.abilities.flatMap(id => c.abilities[id] ?? []);
  for (const [i, id] of kit.abilities.entries()) {
    const ability = c.abilities[id], path = `${p}.abilities[${i}]`;
    need(!!ability, path, `unknown ability ${id}`);
    if (!ability) continue;
    need(carries(c, id, kit.type), path, `${id} is incompatible with weapon type ${kit.type}`);
    for (const { resource } of ability.costs) {
      const regen = c.resources[resource]?.regen;
      if (regen && regen.inCombat === 0 && regen.outOfCombat === 0)
        need(held.some(a => a.effects.some(effect => (effect.kind === "GAIN" || effect.kind === "RESTORE") && effect.resource === resource)),
          path, `${id} spends ${resource}, which no ability of the kit gains`);
    }
    for (const effect of ability.effects) {
      if (effect.kind !== "STATUS") continue;
      const { status } = effect;
      if ("affects" in status) {
        const tag = status.affects;
        need(held.some(a => a.tags?.includes(tag)), path, `${id} acts on ${tag} abilities, and the kit has none`);
      }
      if ("autoHaste" in status) need(held.some(a => a.kind === "AUTO"), path, `${id} speeds an auto attack, and the kit has none`);
    }
  }
  if (type) need(kit.abilities.some(id => type.baselines.includes(id)), `${p}.abilities`,
    `kit needs a baseline attack for ${type.id}: ${type.baselines.join(", ")}`);
  const autos = kit.abilities.filter(id => c.abilities[id]?.kind === "AUTO");
  need(autos.length <= 1, p, "at most one AUTO ability");
}

/** Two props sharing less than this on any axis only touch, m. */
const PROP_TOUCH = 0.01;

/** A zone's layout, rooms, looks and acoustics agree: every room has a pack, look and acoustic. */
function checkLayout(c: Content, z: Zone, need: Need) {
  const ids = new Set<string>(), props = new Set<string>(), prefixes = new Set<string>();
  for (const layout of z.layout) {
    need(!ids.has(layout.id), z.id, `duplicate layout id ${layout.id}`);
    ids.add(layout.id);
    need(!prefixes.has(layout.boxPrefix), layout.id, `box prefix ${layout.boxPrefix} is another layout's`);
    prefixes.add(layout.boxPrefix);
    need(layout.drawnWith === undefined || layout.kind === "link", layout.id, "only a link is drawn with a room");
    need(layout.floor.minX < layout.floor.maxX && layout.floor.minZ < layout.floor.maxZ, layout.id, "an empty floor");
    for (const slot of layout.props) { need(!props.has(slot.id), slot.id, "duplicate prop id"); props.add(slot.id); }
  }
  // No solid prop stands partly in another: two share floor only when one lies wholly within the other's plan (a tree
  // in its bed). Each box is the footprint turned by its yaw, as the world stands it; a prop that doesn't collide (a
  // hoist's monorail over its load) claims no floor.
  const stood = z.layout.flatMap(layout => layout.props.filter(slot => slot.collides).map(slot => {
    const cos = Math.abs(Math.cos(slot.yaw)), sin = Math.abs(Math.sin(slot.yaw)), [w, h, d] = slot.footprint;
    const x = (cos * w + sin * d) / 2, depth = (sin * w + cos * d) / 2;
    return { id: slot.id, min: [slot.at[0] - x, slot.at[1], slot.at[2] - depth], max: [slot.at[0] + x, slot.at[1] + h, slot.at[2] + depth] };
  }));
  for (const [i, a] of stood.entries()) for (const b of stood.slice(i + 1)) {
    const shared = a.min.map((low, k) => Math.min(a.max[k]!, b.max[k]!) - Math.max(low, b.min[k]!));
    if (shared.some(extent => extent < PROP_TOUCH)) continue;
    const within = (p: typeof a, q: typeof a) => [0, 2].every(k => p.min[k]! >= q.min[k]! - PROP_TOUCH && p.max[k]! <= q.max[k]! + PROP_TOUCH);
    need(within(a, b) || within(b, a), a.id, `stands partly in ${b.id}: they share ${shared[0]!.toFixed(2)} × ${shared[2]!.toFixed(2)} m of floor; move one clear of the other, or wholly within what holds it`);
  }
  for (const layout of z.layout) for (const wall of Object.values(layout.walls)) for (const o of wall.openings)
    need(o.to === "SPACE" || ids.has(o.to), layout.id, `an opening to ${o.to}, which is no room or link of ${z.id}`);
  for (const layout of z.layout)
    need(layout.drawnWith === undefined || z.layout.some(other => other.id === layout.drawnWith && other.kind === "room"), layout.id, `drawn with ${layout.drawnWith}, which is no room of ${z.id}`);
  const { presentation: p } = z, rooms = z.layout.filter(layout => layout.kind === "room").map(layout => layout.id);
  const same = (what: string, keys: readonly string[], want: readonly string[]) => {
    need(new Set(keys).size === keys.length && keys.length === want.length && want.every(id => keys.includes(id)), z.id, `${what} must name exactly the rooms ${want.join(", ")}`);
  };
  same("presentation.rooms", p.rooms, rooms);
  same("presentation.looks", Object.keys(p.looks), rooms);
  same("presentation.acoustics", Object.keys(p.acoustics), rooms);
  const { light } = p, roomed = rooms.length > 0;
  // Rooms bake their light, hang lamps and look out of windows; open ground has none of them.
  need((p.bake !== undefined) === roomed, z.id, roomed ? "a zone with rooms bakes its light (presentation.bake)" : "a zone without rooms has nothing to bake (presentation.bake)");
  need((light.palette.length > 0) === roomed, z.id, roomed ? "presentation.light.palette names the lamp kinds its rooms hang" : "a zone without rooms hangs no lamps (presentation.light.palette)");
  need((z.windows !== undefined) === roomed, z.id, roomed ? "a zone with rooms says what its windows look out on (windows)" : "a zone without rooms has no windows");
  need((p.ground !== undefined) === !roomed, z.id, roomed ? "a zone with rooms is lit by the station's rule (presentation.ground)" : "a zone without rooms says how its open ground is lit (presentation.ground)");
  need(new Set(light.palette).size === light.palette.length, z.id, "presentation.light.palette names a lamp kind twice");
  need(new Set(light.bands).size === light.bands.length && light.bands.includes(light.band), z.id, `presentation.light: band ${light.band} must be one of its bands, each named once`);
  for (const [place, placeBand] of Object.entries(light.places ?? {})) {
    need(ids.has(place), z.id, `presentation.light.places names ${place}, no room or link of ${z.id}`);
    need(light.bands.includes(placeBand), z.id, `presentation.light.places: ${place}'s band ${placeBand} is not one of the zone's bands`);
  }
  for (const [place, air] of Object.entries(light.air ?? {})) {
    const room = z.layout.find(layout => layout.id === place);
    need(room?.kind === "room", z.id, `presentation.light.air names ${place}, no room of ${z.id}`);
    if (room) {
      const { floor } = room, diagonal = Math.hypot(floor.maxX - floor.minX, floor.maxZ - floor.minZ);
      need(airOpacity(air.density, diagonal) <= AIR_MAX_OPACITY, z.id, `presentation.light.air: ${place}'s air hides ${(100 * airOpacity(air.density, diagonal)).toFixed(0)}% of the view over its ${diagonal.toFixed(1)} m diagonal; at most ${100 * AIR_MAX_OPACITY}%`);
    }
  }
  need(z.roamer === undefined || (Object.hasOwn(c.enemies, z.roamer) && !c.enemies[z.roamer]!.model), z.id, `roamer ${z.roamer} is not an enemy with a machine model of its own`);
  for (const vehicle of z.windows?.traffic?.vehicles ?? []) need(Object.hasOwn(c.ships, vehicle.hull), z.id, `window traffic flies unknown hull ${vehicle.hull}`);
  for (const vehicle of z.windows?.traffic?.vehicles ?? []) need(z.windows!.traffic!.lanes.some(lane => lane.id === vehicle.lane), vehicle.id, `unknown lane ${vehicle.lane}`);
}

/** The least floor a room gives each enemy in it, in m² (DESIGN "Economy and danger"). */
const CAMP_FLOOR = 100;

const NPC_WALK_REACH = 25;
/**
 * Each stop of a round (an enemy's patrol, a person's walk) moves it or turns it: the round runs home, stops, home
 * again. A stop it rests no time at is walked through, so it has no yaw to face.
 */
function roundsMove(path: string, home: Vec3, yaw: number, round: Patrol, kind: string, need: Need) {
  const stops = [{ position: home, yaw }, ...round.stops];
  stops.forEach((stop, i) => {
    const before = stops[(i + stops.length - 1) % stops.length]!;
    need(Math.hypot(stop.position[0] - before.position[0], stop.position[2] - before.position[2]) >= 0.1 ||
      (stop.yaw !== undefined && stop.yaw !== before.yaw), path, `${kind} stop ${i} neither moves nor turns it`);
  });
  round.stops.forEach((stop, i) => need(stop.yaw === undefined || (stop.pause ?? round.pause) > 0, path,
    `${kind} stop ${i + 1} rests no time, so it is walked through and its yaw is never faced`));
}
function checkZone(c: Content, z: Zone, need: Need) {
  const areas = new Set(z.areas.map(({ id: areaId }) => areaId));
  const ids = new Set<string>();
  const unique = (what: string, value: string) => { need(!ids.has(value), z.id, `duplicate ${what} id ${value}`); ids.add(value); };
  for (const a of z.areas) unique("area", a.id);
  for (const a of z.areas) {
    if (a.levels !== undefined) {
      const [low, high] = a.levels;
      need(Number.isInteger(low) && Number.isInteger(high) && low >= 1 && low <= high && high <= LEVEL_MAX, a.id, `levels must be a [low, high] integer range in [1, ${LEVEL_MAX}]`);
    }
    if (z.layout.length) {
      // A zone of rooms: the area is the rooms and links it names, its anchor standing on one of their floors.
      need(!a.outline, a.id, "an outline bounds an area of open ground; a zone of rooms names its rooms");
      const floors = (a.rooms ?? []).map(room => z.layout.find(layout => layout.id === room)?.floor);
      need(floors.length > 0 && floors.every(Boolean), a.id, "names no rooms, or one that is no room or link of the zone's layout");
      need(floors.some(f => f && a.anchor[0] >= f.minX && a.anchor[0] <= f.maxX && a.anchor[2] >= f.minZ && a.anchor[2] <= f.maxZ), a.id, "its anchor stands on none of its rooms' floors");
      continue;
    }
    need(!a.rooms, a.id, "rooms name a zone's layout; open ground has none");
    if (!a.outline) continue;
    need(simpleOutline(a.outline), a.id, "its outline crosses or touches itself");
    const holder = groundAreaAt(z.areas, a.anchor[0], a.anchor[2]);
    need(holder === a, a.id, `its anchor lies in ${holder?.id ?? "no area"}, not its own`);
  }
  // A zone's places tile it: every room and link lies in exactly one.
  for (const layout of z.layout) {
    const holders = z.areas.filter(a => a.rooms?.includes(layout.id)).map(a => a.id);
    need(holders.length === 1, layout.id, holders.length ? `lies in ${holders.join(" and ")}: one place holds it` : "lies in no place");
  }
  // On open ground two outlines share at most their edges, or one lies within the other.
  const outlined = z.areas.filter(a => a.outline);
  for (let i = 0; i < outlined.length; i++) for (let j = i + 1; j < outlined.length; j++)
    need(outlinesMeet(outlined[i]!.outline!, outlined[j]!.outline!) !== "OVERLAP", outlined[i]!.id, `its outline partly overlaps ${outlined[j]!.id}'s`);
  need(z.pads.filter((p) => p.main).length === 1, z.id, "exactly one main pad");
  for (const p of z.pads) {
    unique("pad", p.id);
    need(areas.has(p.area), p.id, `unknown area ${p.area}`);
  }
  for (const r of z.returns ?? []) {
    unique("return point", r.id);
    need(areas.has(r.area), r.id, `unknown area ${r.area}`);
  }
  for (const n of z.npcs) {
    need(Object.hasOwn(c.npcs, n.npc) && c.npcs[n.npc]!.zone === z.id, z.id, `NPC ${n.npc} is not of this zone`);
    if (!n.walk) continue;
    need(!n.seat, n.npc, "a seated person stays in their seat, so walks no round");
    n.walk.stops.forEach((stop, i) => need(Math.hypot(stop.position[0] - n.position[0], stop.position[2] - n.position[2]) <= NPC_WALK_REACH, n.npc,
      `walk stop ${i + 1} is beyond ${NPC_WALK_REACH} m of their post: a round about their work stays near it`));
    roundsMove(n.npc, n.position, n.yaw, n.walk, "walk", need);
  }
  for (const i of z.interactables) {
    unique("interactable", i.id);
    need(areas.has(i.area), i.id, `unknown area ${i.area}`);
    // Open ground has no rooms to hold props: what is worked there is part of the ground's own build, which `prop`
    // names, and stands where its solid does (tests/client/interact-anchor.test.ts).
    need(!z.layout.length || z.layout.some(({ props }) => props.some(({ id: propId }) => propId === i.prop)), z.id, `interactable ${i.id} is worked on prop ${i.prop}, which no room of the zone has (onProp)`);
  }
  for (const t of z.training ?? []) {
    unique("training target", t.id);
    need(areas.has(t.area), t.id, `unknown area ${t.area}`);
    const slot = z.layout.flatMap(({ props }) => props).find(({ id: propId }) => propId === t.prop);
    need(!!slot, z.id, `training target ${t.id} is drawn by prop ${t.prop}, which no room of the zone has (struckAs)`);
    need(!slot || t.position.every((v, k) => v === slot.at[k]) && t.yaw === slot.yaw, t.id, `not placed by its prop ${t.prop} (struckAs)`);
  }
  for (const cabinet of z.cabinets ?? []) {
    unique("cabinet", cabinet.id);
    need(areas.has(cabinet.area), cabinet.id, `unknown area ${cabinet.area}`);
    need(Object.hasOwn(ARCADE_GAMES, cabinet.game), cabinet.id, `unknown arcade game ${cabinet.game}`);
    // A wheel is drawn in open space over a ship (space/arcade-stage.ts): a zone's floor has none to hang it in.
    need(!!ARCADE_GAMES[cabinet.game]?.skill, cabinet.id, `${cabinet.game} is played on a wheel in space, which a zone cannot draw: a zone's cabinet plays a game of skill on its own screen`);
  }
  for (const change of z.worldChanges ?? []) {
    unique("world change", change.id);
    const quest = c.quests[change.quest];
    need(!!quest, change.id, `unknown quest ${change.quest}`);
    for (const step of change.after === undefined ? [] : typeof change.after === "string" ? [change.after] : change.after)
      need(!!quest?.objectives.some(({ id }) => id === step), change.id, `${change.quest} has no step ${step}`);
  }
  for (const chest of z.chests) {
    unique("chest", chest.id);
    for (const spot of chest.spots) need(areas.has(spot.area), chest.id, `unknown area ${spot.area}`);
    need(Object.hasOwn(c.loot, chest.loot), chest.id, `unknown loot table ${chest.loot}`);
    for (const pool of poolsOf(c, chest.loot)) need(finds(c, pool, chest.level), chest.id, `no ${pool} find at L${chest.level}`);
  }
  for (const container of z.containers) {
    unique("container", container.id);
    need(areas.has(container.area), container.id, `unknown area ${container.area}`);
    need(distinct(container.items, ({ item }) => item), container.id, "an item is allocated twice");
    for (const { item, quantity } of container.items) {
      need(c.items[item]?.kind === "QUEST", container.id, `container item ${item} must be a quest item`);
      need(!container.others || quantity <= 1 + container.others.length, container.id, `a scattered find gives one ${item} at each place: ${quantity} take more places than it stands in`);
    }
  }
  const points = new Set<string>();
  for (const s of z.spawns) {
    unique("spawn", s.id);
    const e = c.enemies[s.enemy];
    need(!!e, s.id, `unknown enemy ${s.enemy}`);
    need(areas.has(s.area), s.id, `unknown area ${s.area}`);
    for (const point of s.points) {
      need(!points.has(point.id), s.id, `duplicate spawn point ${point.id}`);
      points.add(point.id);
      need(!e || (point.level >= e.levels[0] && point.level <= e.levels[1]), `${s.id}.${point.id}`, "level outside the enemy's band");
      for (const pool of e ? poolsOf(c, e.loot) : [])
        need(finds(c, pool, point.level), `${s.id}.${point.id}`, `no ${pool} find at L${point.level} for ${e!.loot}`);
      if (point.patrol) roundsMove(`${s.id}.${point.id}`, point.position, point.yaw, point.patrol, "patrol", need);
    }
  }
  // DESIGN "Economy and danger": indoors, at least CAMP_FLOOR m² of a room's floor to each enemy in it.
  for (const room of z.layout) {
    const enemies = z.spawns.filter(s => s.area === room.id).reduce((n, s) => n + s.points.length, 0);
    const floor = (room.floor.maxX - room.floor.minX) * (room.floor.maxZ - room.floor.minZ);
    need(enemies === 0 || floor / enemies >= CAMP_FLOOR, room.id, `${enemies} enemies on ${Math.round(floor)} m² of floor, under ${CAMP_FLOOR} m² each`);
  }
}

const BRANCH_DEPTH = 8;
function checkQuest(c: Content, q: Quest, options: ValidateOptions, need: Need) {
  const p = q.id;
  need((q.giver !== undefined) !== (q.starter !== undefined), p, "exactly one of giver or starter is required");
  for (const who of [q.giver, q.turnIn]) if (who !== undefined) need(Object.hasOwn(c.npcs, who), p, `unknown NPC ${who}`);
  if (q.starter) {
    const starter = q.starter;
    need(c.items[starter.item]?.kind === "QUEST", p, "starter item must be a QUEST item");
    need(c.questList.filter(other => other.starter?.item === starter.item).length === 1, p, "starter item begins more than one quest");
    need(starter.percent === undefined || starter.percent > 0 && starter.percent <= 100, p, "starter percent must be in (0,100]");
    for (const enemy of starter.enemies) need(Object.hasOwn(c.enemies, enemy) || Object.values(c.enemies).some(candidate => candidate.family === enemy) || Object.hasOwn(c.spaceEnemies, enemy), p, `unknown starter enemy ${enemy}`);
  }
  for (const pre of q.prerequisites) {
    need(Object.hasOwn(c.quests, pre), p, `unknown prerequisite ${pre}`);
    need(q.optional === true || c.quests[pre]?.optional !== true, p, `the main route cannot depend on the optional quest ${pre}`);
  }
  const objectiveIds = q.objectives.map(({ id: objectiveId }) => objectiveId);
  need(distinct(objectiveIds), p, "duplicate objective id");
  for (const o of q.objectives) {
    const zone = o.place.kind === "GROUND" ? c.zones[o.place.zone] : undefined;
    if (o.place.kind === "GROUND") need(!!zone, p, `unknown objective zone ${o.place.zone}`);
    const areas = new Set(zone?.areas.map(({ id }) => id) ?? []);
    const interactables = new Set(zone?.interactables.map(({ id }) => id) ?? []);
    const training = new Set(zone?.training?.map(({ id }) => id) ?? []);
    const containers = new Set(zone?.containers.map(({ id }) => id) ?? []);
    checkObjective(c, q, o, objectiveIds, areas, interactables, training, containers, options, need);
  }
  // An adventure opens on its one question; every lead after it is heard from someone, found, or seen there.
  if (q.tag === "ADVENTURE") need(q.objectives.filter(o => !o.after && !o.hidden).length === 1, p, "an adventure opens on one note: every other step comes after or is hidden");
  const topicIds = (q.topics ?? []).map(({ id: topicId }) => topicId);
  need(distinct(topicIds) && !topicIds.some(topicId => objectiveIds.includes(topicId)), p, "a topic id repeats a topic or objective id");
  const placed = new Set<string>();
  for (const topic of q.topics ?? []) {
    const at = `${p}.${topic.id}`, npc = c.npcs[topic.npc];
    need(!!npc, at, `unknown NPC ${topic.npc}`);
    need(!(topic.done && (topic.after || topic.until)), at, "a topic after the turn-in waits on no objective");
    const afterNames = (after: string | readonly string[] | undefined, word = "after") => {
      for (const before of after === undefined ? [] : typeof after === "string" ? [after] : after)
        need(objectiveIds.includes(before), at, `${word} ${before} must name an objective`);
    };
    afterNames(topic.after);
    afterNames(topic.until, "until");
    // Its branch, as deep as it goes: each step a TALK step to the same person, placed once in the quest.
    const walk = (replies: readonly QuestReply[] | undefined, depth: number) => {
      need(depth <= BRANCH_DEPTH, at, `a branch goes ${BRANCH_DEPTH} levels deep at most`);
      const asks = (replies ?? []).flatMap(reply => "step" in reply ? [] : [reply.ask]);
      need(distinct(asks), at, "two follow-ups in one branch say the same");
      for (const reply of replies ?? []) {
        if ("step" in reply) {
          const step = q.objectives.find(o => o.id === reply.step);
          need(step?.kind === "TALK" && step.target === topic.npc, at, `step ${reply.step} must be a TALK step to ${topic.npc}`);
          need(!placed.has(reply.step), at, `step ${reply.step} is placed in more than one branch`);
          need(!topic.done, at, "a topic after the turn-in places no step");
          placed.add(reply.step);
        } else {
          afterNames(reply.after);
          afterNames(reply.until, "until");
          walk(reply.then, depth + 1);
        }
      }
    };
    walk(topic.then, 1);
  }
  const lookIds = (q.looks ?? []).map(({ id: lookId }) => lookId), allInteractables = new Set(Object.values(c.zones).flatMap(zone => zone.interactables.map(({ id: thing }) => thing)));
  need(distinct(lookIds), p, "a look id repeats");
  for (const look of q.looks ?? []) {
    const at = `${p}.${look.id}`;
    need(allInteractables.has(look.target), at, `unknown interactable ${look.target}`);
    need([!!look.before, !!look.underway, look.after !== undefined].filter(Boolean).length === 1, at, "a look is seen before the quest, once it is underway or after its objectives: one of them");
    need((q.looks ?? []).filter(other => other.target === look.target && (look.before ? other.before : look.underway ? other.underway : false)).length <= 1, at, "a thing has one look before and one underway");
    for (const before of look.after === undefined ? [] : typeof look.after === "string" ? [look.after] : look.after)
      need(objectiveIds.includes(before), at, `after ${before} must name an objective`);
  }
  const rewardItems = [...(q.rewards.items ?? []).map(({ item: rewarded }) => rewarded), ...(q.rewards.choice ?? [])];
  for (const rewarded of rewardItems) {
    const item = c.items[rewarded];
    need(!!item, p, `unknown reward item ${rewarded}`);
    need(!item || !(item.kind === "HULL" || item.kind === "BLUEPRINT" || item.kind === "ROOM_BLUEPRINT" || item.kind === "DECOR" || item.kind === "MOOD"), p, `reward ${rewarded} must grant its permanent unlock directly`);
  }
  const fixed = q.rewards.unlocks ?? [], choices = q.rewards.choiceUnlocks ?? [];
  for (const { kind, id: unlocked } of [...fixed, ...choices]) {
    const item = c.items[unlocked];
    const valid = kind === "HULL" ? !!c.ships[unlocked] : kind === "UPGRADE" ? !!c.upgrades[unlocked] :
      kind === "ROOM" ? !!c.rooms[unlocked] : kind === "MOOD" ? (MOODS as readonly string[]).includes(unlocked) && unlocked !== FREE_MOOD :
      item?.kind === "DECOR";
    need(valid, p, `unknown ${kind} unlock ${unlocked}`);
    if (kind === "ROOM" && valid)
      need(unlocked !== STARTER_HELM && unlocked !== STARTER_ROOM, p, `room reward ${unlocked} is already a starting room`);
  }
  // A quest may reward a tier-1 ship upgrade that is also stocked on a shelf (refunding its shelf price if already
  // unlocked); higher tiers are only bought or found in ladder order.
  const vendorStock = new Set(Object.values(c.vendors).flatMap(v => v.stock));
  for (const { kind, id: unlocked } of [...fixed, ...choices]) {
    if (kind !== "UPGRADE") continue;
    const upgrade = c.upgrades[unlocked];
    const blueprint = Object.values(c.items).find(it => it.kind === "BLUEPRINT" && it.upgrade === unlocked);
    need(!upgrade || upgrade.tier === 1, p, `${unlocked}: a quest only rewards a tier-1 ship upgrade; higher tiers are bought or found in order`);
    need(!upgrade || !!blueprint && vendorStock.has(blueprint.id), p, `${unlocked}: a quest-rewarded ship upgrade must also be stocked by a vendor so it has a refund price`);
  }
  need(distinct(q.rewards.choice ?? []), p, "a choice offers an item twice");
  const unlockKey = ({ kind, id: unlocked }: (typeof fixed)[number]) => `${kind}:${unlocked}`;
  need(new Set(fixed.map(unlockKey)).size === fixed.length, p, "a fixed reward offers an unlock twice");
  need(new Set(choices.map(unlockKey)).size === choices.length, p, "a choice offers an unlock twice");
  need(!choices.some(option => fixed.some(reward => unlockKey(option) === unlockKey(reward))), p, "a choice repeats a fixed unlock");
  const choiceCount = (q.rewards.choice?.length ?? 0) + choices.length;
  need(!choiceCount || choiceCount + (q.rewards.choiceCredits ? 1 : 0) === 2, p, "a choice offers exactly two options");
  need(!q.rewards.choiceCredits || !!choiceCount, p, "choiceCredits is an option of a choice");
  for (const { item: carried } of q.cargo ?? []) need(c.items[carried]?.kind === "QUEST", p, `cargo ${carried} is not a quest item`);
}

function checkObjective(c: Content, q: Quest, o: Objective, ids: readonly string[], areas: ReadonlySet<string>,
  interactables: ReadonlySet<string>, training: ReadonlySet<string>, containers: ReadonlySet<string>, options: ValidateOptions, need: Need) {
  const p = `${q.id}.${o.id}`;
  const enemy = Object.hasOwn(c.enemies, o.target);
  const destination = o.place.target;
  const groundPlace = areas.has(destination) || interactables.has(destination) || training.has(destination) || containers.has(destination)
    || !!c.npcs[destination] || !!c.enemies[destination] || (o.place.kind === "GROUND" && destination === o.place.zone)
    || (o.place.kind === "GROUND" && !!c.zones[o.place.zone]?.cabinets?.some(({ id }) => id === destination));
  const spacePlace = o.activity === "RACE" ? options.races?.has(destination) ?? true
    : o.sequence ? options.courses?.has(destination) ?? true
      : options.waypoints?.has(destination) ?? true;
  need(!!(o.place.kind === "GROUND" ? groundPlace : spacePlace), p, `unknown objective place ${destination}`);
  switch (o.kind) {
    case "TALK":
      need(Object.hasOwn(c.npcs, o.target), p, `unknown NPC ${o.target}`);
      need(o.place.kind === "GROUND" && c.npcs[o.target]?.zone === o.place.zone, p, "TALK happens at the person's ground location");
      need(o.count === 1, p, "TALK counts once");
      need(!!o.ask && !!o.line, p, "TALK says something (ask) and hears an answer (line)");
      break;
    case "USE":
      need(o.place.kind === "GROUND" ? interactables.has(o.target) : (options.waypoints?.has(o.target) ?? true), p, `unknown usable thing ${o.target}`);
      break;
    case "DEFEAT": need(enemy || Object.hasOwn(c.spaceEnemies, o.target), p, `unknown enemy ${o.target}`); break;
    case "HIT": need(o.place.kind === "GROUND" && training.has(o.target), p, `unknown training target ${o.target}`); break;
    case "SCORE":
      need(!!ARCADE_GAMES[o.target]?.skill, p, `${o.target} is no arcade game of skill`);
      // On the ground the mark stands on the machine itself, never the room's middle.
      need(o.place.kind !== "GROUND" || c.zones[o.place.zone]?.cabinets?.some(({ id, game }) => id === destination && game === o.target) === true,
        p, `a ground SCORE's place is a cabinet of its zone playing ${o.target}`);
      break;
    case "GET":

      need(c.items[o.target]?.kind === "QUEST", p, `${o.target} is no quest item`);
      need(!!o.source, p, "a quest item has a source");
      // A drop comes from enemies where the objective is: ground enemies on the ground, ship enemies in space.
      if (o.source?.kind === "DROP") for (const e of o.source.enemies)
        need(Object.hasOwn(o.place.kind === "SPACE" ? c.spaceEnemies : c.enemies, e), p, `unknown ${o.place.kind === "SPACE" ? "space " : ""}enemy ${e}`);
      if (o.source?.kind === "CONTAINER") {
        const id = o.source.container;
        need(containers.has(id), p, `unknown container ${id}`);
        const container = o.place.kind === "GROUND" ? c.zones[o.place.zone]?.containers.find(container => container.id === id) : undefined;
        const allocation = container?.items.find(({ item }) => item === o.target);
        need(!!allocation, p, `container ${id} does not allocate ${o.target}`);
        need((allocation?.quantity ?? 0) >= o.count, p, "container supply is less than the items wanted");
      }
      // Rocks are mined in space, an ore field's or a wreck's debris. `ore` names what the rocks themselves yield.
      if (o.source?.kind === "ROCK") {
        need(o.place.kind === "SPACE", p, "rocks give their items in space");
        need(c.items[o.source.ore]?.kind === "SALVAGE", p, `${o.source.ore} is not what rocks yield (ore or salvage)`);
      }
      // A bought quest item is on that shelf, where the objective points.
      if (o.source?.kind === "VENDOR") {
        const vendor = c.vendors[o.source.vendor];
        need(!!vendor?.stock.includes(o.target), p, `vendor ${o.source.vendor} does not stock ${o.target}`);
        need(c.npcs[o.place.target]?.vendor === o.source.vendor, p, "a bought item's place is the merchant who sells it");
      }
      break;
    case "GO":
      if (!o.activity && !o.sequence) need(!!(o.place.kind === "GROUND" ? groundPlace : spacePlace), p, `unknown destination ${destination}`);
      break;
  }
  if (o.activity === "RACE") need(o.kind === "GO" && (options.races?.has(destination) ?? true) && o.count === 1, p, `unknown race ${destination}, or not a single timed GO`);
  if (o.sequence) {
    need(o.kind === "GO" && o.sequence.length === o.count && !o.activity, p, "a place sequence is an untimed GO with one count per place");
    for (const step of o.sequence) {
      const ring = /^(.*):(\d+)$/.exec(step);
      const valid = ring ? !options.courses || Number(ring[2]) < (options.courses.get(ring[1]!)?.gates.length ?? 0)
        : o.place.kind === "GROUND" ? areas.has(step) || interactables.has(step) || !!c.npcs[step]
          : options.waypoints?.has(step) ?? true;
      need(!!valid, p, `unknown sequence destination ${step}`);
    }
  }
  need(o.kind === "GET" || !o.source, p, "only GET has a source");
  need(o.kind === "TALK" || o.kind === "USE" || !o.line, p, "only TALK and USE have a line");
  need(o.kind === "USE" || !o.verb, p, "only USE has a verb");
  need(!o.learned || q.tag === "ADVENTURE", p, "only an adventure keeps a journal (learned)");
  need(!o.hidden || (q.tag === "ADVENTURE" && !!o.learned), p, "only an adventure's step is hidden, and it keeps a journal line (learned)");
  need(!o.revealedBy || !!o.hidden, p, "only a hidden step is revealed by other steps");
  for (const by of o.revealedBy === undefined ? [] : typeof o.revealedBy === "string" ? [o.revealedBy] : o.revealedBy)
    need(ids.includes(by) && by !== o.id, p, `revealedBy ${by} must name another step`);
  need(o.kind === "TALK" || !o.ask, p, "only TALK has an ask");
  const terms = objectiveTerms(o, { items: c.items, enemies: c.enemies, spaceEnemies: c.spaceEnemies, waypoints: options.waypoints });
  need((terms === null) === (o.feedback !== undefined), p,
    terms ? "feedback derives from the objective: omit it" : `${o.kind} needs authored feedback`);
  // An adventure's label is a short note of what the captain has learned, never a command: the question they are
  // working on, then each lead, on one line of the quest log.
  need(q.tag !== "ADVENTURE" || o.label.length <= 48, p, "an adventure's note fits one line: 48 characters at most");
  const command = q.tag !== "ADVENTURE" && terms;
  if (command) need(o.label.startsWith(`${command.command} `), p, `label starts "${command.command}", the command its feedback pairs with`);
  if (command && command.name) need(o.label.toLowerCase().includes(command.name.toLowerCase()), p, `label names ${command.name}, what its feedback counts`);
  // The quest accents mark what carries a drop or a rock's item, so naming its carriers only lengthens the line.
  if (command && (o.source?.kind === "DROP" || o.source?.kind === "ROCK"))
    need(o.label === `${command.command} ${o.count > 1 ? command.feedback : command.name ?? o.target}`, p, "a drop's label is its command and item alone");
  if (o.after) {
    const prerequisites = typeof o.after === "string" ? [o.after] : o.after;
    need(distinct(prerequisites), p, "an objective prerequisite is listed twice");
    for (const before of prerequisites)
      need(ids.indexOf(before) >= 0 && ids.indexOf(before) < ids.indexOf(o.id), p, `after ${before} must name an earlier step`);
  }
}

/** A table's every roll, each with where it stands in the table. */
const rollsOf = (table: LootTable): [string, LootTable["rolls"][number]][] => table.rolls.map((roll, r) => [`rolls[${r}]`, roll]);
function lootCycle(c: Content, tableId: string, path: readonly string[]): boolean {
  if (path.includes(tableId)) return true;
  const table = c.loot[tableId];
  if (!table) return false;
  return rollsOf(table).some(([, { picks }]) => picks.some((pick) => "table" in pick && lootCycle(c, pick.table, [...path, tableId])));
}
const FINDS = new WeakMap<Content, Map<string, boolean>>();
/** Whether `pool` finds anything at `level`: every chest and spawn point asks, so each pair builds its pool once. */
function finds(c: Content, pool: LootPool, level: number): boolean {
  let known = FINDS.get(c);
  if (!known) FINDS.set(c, known = new Map());
  const key = `${pool}:${level}`;
  let found = known.get(key);
  if (found === undefined) known.set(key, found = lootPool(c, pool, level).length > 0);
  return found;
}
/** The level pools table `tableId` and the tables it nests can draw from. */
function poolsOf(c: Content, tableId: string, seen = new Set<string>()): Set<LootPool> {
  const out = new Set<LootPool>();
  if (seen.has(tableId) || !c.loot[tableId]) return out;
  seen.add(tableId);
  for (const [, { picks }] of rollsOf(c.loot[tableId]!)) for (const pick of picks) {
    if ("pool" in pick) out.add(pick.pool);
    else if ("table" in pick) for (const pool of poolsOf(c, pick.table, seen)) out.add(pool);
  }
  return out;
}

/**
 * Design warnings, never failures: rules of thumb a good design may break on purpose. The progression report prints
 * them; only genuine bugs fail validation.
 */
export function contentWarnings(c: Content): string[] {
  const out: string[] = [];
  for (const it of Object.values(c.items))
    if (it.kind === "PART" && it.level < PART_FIRST_LEVEL[it.socket])
      out.push(`${it.id}: L${it.level} below the ${it.socket} socket's first gear level ${PART_FIRST_LEVEL[it.socket]}`);
  // Rarity counts as levels and the budget is value: each item's stats, at their exchange rates, against its budget
  // level's (a weapon's stats `GEAR_BUDGET.weapon` times it), past `spread` unless no single whole point would come
  // nearer (`budgetWarnings`) without copying another item in its slot. How the budget is split is the item's own
  // business. A weapon's own Power is outside it: its kit's kill time sets that (the progression report's combat
  // check). Credits are the economy report's.
  //
  // Two items in one slot with the same stats: one of them is never the better pick, whatever their levels. A weapon's
  // stats are its kit Power, Power and mod stats; a part's its gear stats; a mod's its mod stats.
  const slotKey = (it: Item & { kind: "WEAPON" | "PART" | "MOD" }, ratings: ItemStats) => {
    const sorted = Object.entries(ratings).sort(([a], [b]) => a.localeCompare(b));
    return `${it.kind === "PART" ? it.socket : it.kind} ${JSON.stringify(it.kind === "WEAPON" ? [it.kitPower, sorted] : sorted)}`;
  };
  const bySlot = new Map<string, string[]>();
  for (const it of Object.values(c.items)) {
    if (it.kind !== "WEAPON" && it.kind !== "PART" && it.kind !== "MOD") continue;
    const key = slotKey(it, it.stats);
    bySlot.set(key, [...bySlot.get(key) ?? [], it.id]);
  }
  // Among parts, and among mods, a higher budget level with the same lines carries more of at least one of them: a
  // later find never reads the same as, or no better than, an earlier one. Whole points may round a higher item over
  // its budget to get there.
  const ladder = Object.values(c.items).filter((it): it is Item & { kind: "PART" | "MOD" } => it.kind === "PART" || it.kind === "MOD");
  const noBetter = (a: ItemStats, b: ItemStats) => Object.keys(a).length === Object.keys(b).length
    && (Object.entries(a) as [ItemStat, number][]).every(([stat, points]) => b[stat] !== undefined && points <= b[stat]!);
  const outranks = (it: Item & { kind: "PART" | "MOD" }, stats: ItemStats) => ladder.find(other => other.id !== it.id && other.kind === it.kind
    && (budgetLevel(other) < budgetLevel(it) ? noBetter(stats, other.stats) : budgetLevel(other) > budgetLevel(it) && noBetter(other.stats, stats)));
  for (const it of Object.values(c.items)) {
    if (it.kind !== "WEAPON" && it.kind !== "PART" && it.kind !== "MOD") continue;
    out.push(...budgetWarnings(it.id, it.stats, valueBudget(it) * (it.kind === "WEAPON" ? GEAR_BUDGET.weapon : it.kind === "MOD" ? GEAR_BUDGET.mod : 1), `budget level ${budgetLevel(it)} (L${it.level} ${it.rarity.toLowerCase()})`,
      stats => (bySlot.get(slotKey(it, stats)) ?? []).some(other => other !== it.id) || (it.kind !== "WEAPON" && !!outranks(it, stats))));
  }
  for (const ids of bySlot.values()) if (ids.length > 1) out.push(`${ids.join(", ")}: identical stats in the same slot`);
  for (const it of ladder) {
    const lower = ladder.find(other => other.kind === it.kind && budgetLevel(other) < budgetLevel(it) && noBetter(it.stats, other.stats));
    if (lower) out.push(`${it.id}: reads no better than ${lower.id}, a lower level with the same stats`);
  }
  // Below `MOD_PAIR_LEVEL` a mod carries one stat, and no two of those the same one: twelve at most, none a copy.
  const singles = new Map<string, string[]>();
  for (const it of ladder) if (it.kind === "MOD" && budgetLevel(it) < MOD_PAIR_LEVEL) {
    const lines = Object.keys(it.stats);
    if (lines.length > 1) out.push(`${it.id}: ${lines.length} stats below budget level ${MOD_PAIR_LEVEL}; a low mod carries one`);
    else singles.set(lines[0]!, [...singles.get(lines[0]!) ?? [], it.id]);
  }
  for (const [stat, ids] of singles) if (ids.length > 1) out.push(`${ids.join(", ")}: low mods sharing ${stat}`);
  for (const it of Object.values(c.items))
    if (it.kind === "CONSUMABLE" && it.effect.kind === "FOOD") out.push(...budgetWarnings(it.id, it.effect.stats, CONSUMABLE_BUDGET.food * GEAR_BUDGET.value * powerAt(it.level), `food or drink at level ${it.level}`));

  for (const it of Object.values(c.items))
    if (it.kind === "WEAPON" && it.level <= 3 && it.abilities.length > 3) out.push(`${it.id}: ${it.abilities.length} abilities on a level ${it.level} weapon, at most 3`);

  const kits = new Map<string, string>();
  for (const it of Object.values(c.items)) if (it.kind === "WEAPON") {
    const key = `${it.type} ${[...it.abilities].sort().join(" ")}`, same = kits.get(key);
    if (same) out.push(`${it.id}: the same kit as ${same}`);
    else kits.set(key, it.id);
  }

  for (const z of Object.values(c.zones)) for (const s of z.spawns) {
    const rank = c.enemies[s.enemy]?.rank;
    if ((rank === "PRIME" || rank === "BOSS") && s.points.length !== 1) out.push(`${z.id} ${s.id}: a ${rank} enemy on ${s.points.length} points`);
  }
  for (const z of Object.values(c.zones)) for (const s of z.spawns) for (const point of s.points)
    if (point.level < z.levels[0] || point.level > z.levels[1])
      out.push(`${z.id} ${point.id}: L${point.level} outside the zone's levels ${z.levels.join("-")}`);
  for (const z of Object.values(c.zones)) for (const chest of z.chests) {
    if (Math.abs(chest.respawn - RESPAWN_BASELINE.chest) > RESPAWN_BASELINE.chest * RESPAWN_BASELINE.spread)
      out.push(`${z.id} ${chest.id}: respawns after ${chest.respawn} s; DESIGN starts a treasure chest at ${RESPAWN_BASELINE.chest} s`);
    if (chest.spots.length < 2) out.push(`${z.id} ${chest.id}: ${chest.spots.length} spot; a chest needs another spot to move to`);
  }
  return out;
}
/**
 * One block of stats against its value budget: a warning past `GEAR_BUDGET.spread` when one point more or less of a
 * stat it carries, keeping its ratings even (`unevenRatings`) and not copying another item (`taken`), would bring it
 * nearer. A coarse stat (a point of Critical is about a third of a level-2 budget) can't always land within the
 * spread, so it is held to the nearest whole point.
 */
function budgetWarnings(id: string, stats: ItemStats, budget: number, where: string, taken: (stats: ItemStats) => boolean = () => false): string[] {
  const value = statValue(stats), off = Math.abs(value - budget);
  if (off <= budget * GEAR_BUDGET.spread) return [];
  const nearer = (Object.entries(stats) as [ItemStat, number][]).some(([stat, points]) => [-1, 1].some(step => {
    const moved = { ...stats, [stat]: points + step };
    return points + step > 0 && Math.abs(value + step / STAT_RATES[stat] - budget) < off - 1e-9 && !unevenRatings(moved).length && !taken(moved);
  }));
  return nearer ? [`${id}: worth ${value.toFixed(1)}, not ${budget.toFixed(1)}, at ${where}`] : [];
}
/**
 * A weapon's mod stats its kit cannot use: Erosion without a damage over time, Focus's without a Focus cost, Energy's
 * without an Energy cost. Siphon, Recharge, Feedback and Tenacity work with any kit.
 */
function weaponStatUse(c: Content, weapon: WeaponItem): ItemStat[] {
  const abilities = weapon.abilities.map(id => c.abilities[id]).filter((ability): ability is Ability => !!ability);
  const costs = (resource: string) => abilities.some(ability => ability.costs.some(cost => cost.resource === resource));
  const uses: Partial<Record<ItemStat, boolean>> = {
    erosion: abilities.some(ability => ability.effects.some(effect => effect.kind === "DOT")),
    maxFocus: costs("FOCUS"), focusRegen: costs("FOCUS"), maxEnergy: costs("ENERGY"), energyRegen: costs("ENERGY"),
  };
  return (Object.keys(weapon.stats) as ItemStat[]).filter(stat => uses[stat] === false);
}
