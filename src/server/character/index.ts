// A character's game state, used by every shard: load on join, mutate through the operations
// in character.ts and quests.ts, then `flush` to persist and send the owner what changed. XP, levels, credits,
// discoveries, quest events, physical rewards and permanent unlocks go through here so every shard announces them alike,
// and records them alike for analytics (analytics/events.ts).
import type { SqlDatabase } from "../persistence/types";
import { CONTENT, UNLOCK_KINDS, UPGRADE_KINDS, type UnlockKind } from "../../shared/content";
import { BAG_SLOTS } from "../../shared/inventory";
import { EQUIPMENT_SLOTS } from "../../shared/gear";
import { isSuitColours } from "../../shared/suit";
import type { ServerEvents } from "../../shared/protocol";
import type { CharacterView, Equipment, Stack } from "../../shared/protocol/zone";
import { finite, isRecord } from "../../shared/protocol/envelope";
import { levelAt, levelProgress, levelThreshold, PROGRESSION } from "../../shared/rules";
import type { QuestEvent } from "../../shared/quests";
import { unlockedPads } from "../../shared/pads";
import { MUSIC_TRACKS, type MusicTrack } from "../../shared/audio-content";
import { captainNameKey } from "../../shared/captain-name";
import { learn, unlock, unlockRefusal } from "../../shared/unlocks";
import { upgradeLine } from "../../shared/ship-upgrades";
import { expectedUpgrades } from "../../../content/upgrades";
import { buffEffect, useUnlock } from "../../shared/item-use";
import { BUYBACK_SLOTS, recoverableSale } from "../../shared/vendors";
import { shipOf } from "../system/ships";
import type { Addition } from "../../shared/inventory";
import { addItems, addWhatFits, newCharacter, slotsOf, type Character, type ViewKey } from "./character";
import { complete, derive, progress, questView, type MetObjective } from "./quests";
import { completionSummary } from "./completion";
import type { AnalyticsData, AnalyticsEvent, AnalyticsKind, CreditReason } from "../analytics/events";

export { CHARACTER_SCHEMA } from "./schema";
export type { Character } from "./character";

/** A character's pads of `zoneId` as its zone shard saved them (any shard may ask: the system's navigation list). */
export function zonePads(db: SqlDatabase, characterId: string, zoneId: string): Set<string> {
  return new Set(db.query<{ key: string }, [string, string]>(
    "SELECT key FROM character_flags WHERE character_id = ? AND scope = ? AND kind = 'PAD'").all(characterId, `ZONE:${zoneId}`).map(row => row.key));
}

interface CharactersOptions {
  db: SqlDatabase;
  /** Local discovery and respawn ids live inside this shard; upgrades and combat timers stay global. */
  scope: string;
  send(characterId: string, op: string, d: unknown): void;
  now(): number;
  /** Restart-independent milliseconds since 1970, used only at persistence boundaries. */
  wallNow(): number;
  /**
 * A level reached, after its XP is announced. By default only its captain hears (`level_up`); a ground shard
 * refills them and shows it to everyone near.
 */
  levelled?(c: Character): void;
  /** An UPGRADE was newly saved: upgrades are derived from unlocks, so the captain's live ship refits. */
  upgradesLearned?(c: Character): void;
  /** The owner was just sent their quest log (a snapshot, or a flush that changed it): the gateway's party frame follows it. */
  questsSent?(c: Character): void;
  /** Gameplay analytics (ShardEnv `record`); none records nothing. */
  record?(event: AnalyticsEvent): void;
}
type XpSource = ServerEvents["xp_gain"]["source"];

interface ItemRow {
  instance_id: string; item_id: string; count: number; place: string; container: number; slot: number;
  price: number | null;
}
/** Offline-expiring deadlines are epoch milliseconds; runtime timestamps stay on the simulation clock. */
interface SavedDeadline { startedWallMs: number; expiresWallMs: number }
type SavedBuff = { itemId: string } & (
  | { kind: "TONIC"; startedWallMs: number; expiresWallMs: number }
  | { kind: "FOOD" | "BOON"; elapsedMs: number; remainingMs: number }
);
interface SavedTimers { cooldowns: Record<string, SavedDeadline>; buffs: SavedBuff[] }

function persistedJson(raw: string, context: string): unknown {
  try { return JSON.parse(raw); }
  catch (cause) { throw new Error(`Invalid persisted ${context}: malformed JSON`, { cause }); }
}
function isSavedDeadline(value: unknown): value is SavedDeadline {
  return isRecord(value) && finite(value.startedWallMs) && finite(value.expiresWallMs);
}
function isSavedBuff(value: unknown): value is SavedBuff {
  if (!isRecord(value) || typeof value.itemId !== "string") return false;
  if (value.kind === "TONIC") return isSavedDeadline(value);
  return (value.kind === "FOOD" || value.kind === "BOON") && finite(value.elapsedMs) && value.elapsedMs >= 0
    && finite(value.remainingMs) && value.remainingMs >= 0;
}
function isSavedTimers(value: unknown): value is SavedTimers {
  return isRecord(value) && isRecord(value.cooldowns) && Object.values(value.cooldowns).every(isSavedDeadline)
    && Array.isArray(value.buffs) && value.buffs.every(isSavedBuff);
}
const EVERY_KEY: readonly ViewKey[] = [
  "id", "name", "level", "xp", "xpToNext", "credits", "bags", "slots", "equipment", "weapon", "quests", "completedQuestIds",
  "buyback", "discoveries", "padIds", "cooldowns", "buffs", "shipId", "unlocks", "music",
];
/** View keys that follow from the core numbers. */
const XP_KEYS: readonly ViewKey[] = ["level", "xp", "xpToNext"];
/** What a save writes: the core record's level, XP and credits, or one of the character tables (schema.ts). */
type Part = "core" | "items" | "quests" | "flags" | "timers";
/** The part each mark saves (identity and `shipId` are saved elsewhere, if at all). */
const PART_OF: Readonly<Record<ViewKey, Part | null>> = {
  id: null, name: null, level: "core", xp: "core", xpToNext: "core", credits: "core", bags: "items", slots: "items",
  equipment: "items", weapon: "items", buyback: "items", quests: "quests",
  completedQuestIds: "quests", discoveries: "flags", padIds: "flags", unlocks: "flags", cooldowns: "timers",
  buffs: "timers", shipId: null, music: "flags",
};
const EVERY_PART: ReadonlySet<Part> = new Set(["core", "items", "quests", "flags", "timers"]);
type Cell = string | number | null;
/**
 * Brings the character's rows of `table` to `rows` (each its key columns' values, then the other columns'), writing
 * only the rows that differ from the table's and deleting the ones it should no longer hold: a change costs its own
 * rows, not the whole table. It compares with the table itself, in the save's transaction, never a remembered copy.
 */
function syncRows(db: SqlDatabase, characterId: string, table: string, keys: readonly string[], columns: readonly string[], rows: readonly Cell[][], scope?: string) {
  const id = (row: readonly Cell[]) => JSON.stringify(row.slice(0, keys.length));
  const wanted = new Map(rows.map((row) => [id(row), row]));
  const all = [...keys, ...columns].join(", ");
  const remove = db.query(`DELETE FROM ${table} WHERE character_id = ? AND ${keys.map((key) => `${key} = ?`).join(" AND ")}`);
  const heldRows = scope === undefined
    ? db.query(`SELECT ${all} FROM ${table} WHERE character_id = ?`).values(characterId)
    : db.query(`SELECT ${all} FROM ${table} WHERE character_id = ? AND (scope = ? OR scope = '')`).values(characterId, scope);
  for (const held of heldRows as Cell[][]) {
    const key = id(held), row = wanted.get(key);
    if (!row) remove.run(characterId, ...held.slice(0, keys.length));
    else if (row.every((cell, i) => cell === held[i])) wanted.delete(key);
  }
  const write = db.query(`INSERT OR REPLACE INTO ${table} (character_id, ${all}) VALUES (?${", ?".repeat(keys.length + columns.length)})`);
  for (const row of wanted.values()) write.run(characterId, ...row);
}

export class Characters {
  constructor(private readonly options: CharactersOptions) {}

  /** Opening completion flushes pending facts before reading every saved shard scope. */
  completion(c: Character): ServerEvents["completion"] {
    this.flush(c);
    return completionSummary(this.options.db, c.id);
  }

  /** Loads a character's whole game state (the core record's level, XP and credits included). */
  load(id: string): Character {
    const db = this.options.db;
    const core = db.query<{ name: string; colours: string; xp: number; credits: number }, [string]>(
      "SELECT name, colours, xp, credits FROM characters WHERE id = ?").get(id);
    if (!core) throw new Error(`no character ${id}`);
    const now = this.options.now(), wall = this.options.wallNow();
    const stack = (row: ItemRow): Stack =>
      ({ instanceId: row.instance_id, itemId: row.item_id, count: row.count });
    const rows = db.query<ItemRow, [string]>("SELECT * FROM character_items WHERE character_id = ? ORDER BY place, container, slot").all(id);
    // A save names only content this build has: an id it lacks is corruption, never quietly dropped.
    const invalid = (what: string) => new Error(`Invalid persisted character ${id} ${what}`);
    for (const row of rows) if (!CONTENT.items[row.item_id]) throw invalid(`item ${row.item_id}`);
    // Empty equipment and weapon sockets have no saved row.
    const hand = rows.find((row) => row.place === "WEAPON" && row.slot === 0);
    if (hand && CONTENT.items[hand.item_id]!.kind !== "WEAPON") throw invalid(`weapon ${hand.item_id}`);
    const equipment = {} as Equipment;
    for (const [index, socket] of EQUIPMENT_SLOTS.entries()) {
      const worn = rows.find((row) => row.place === "EQUIPMENT" && row.slot === index);
      equipment[socket] = worn ? stack(worn) : null;
    }
    const colours = persistedJson(core.colours, `character ${id} colours`);
    if (!isSuitColours(colours)) throw new Error(`Invalid persisted character ${id} colours`);
    const c = newCharacter(id, core.name, colours, hand ? stack(hand) : null, equipment);
    c.xp = core.xp;
    c.level = levelAt(core.xp);
    c.credits = core.credits;
    for (const row of rows.filter(({ place }) => place === "BAG")) {
      const bag = CONTENT.items[row.item_id]!;
      if (bag.kind !== "BAG" || row.slot >= BAG_SLOTS) throw invalid(`bag ${row.item_id} in slot ${row.slot}`);
      c.bags[row.slot] = stack(row);
      c.containers[row.slot + 1] = Array(bag.slots).fill(null);
    }
    let savedSales = 0;
    for (const row of rows) {
      if (row.place === "BUYBACK") savedSales++;
      if (row.place === "PACK" && c.containers[row.container] && row.slot < c.containers[row.container]!.length)
        c.containers[row.container]![row.slot] = stack(row);
      else if (row.place === "BUYBACK" && recoverableSale(row.item_id)) c.buyback.push({ stack: stack(row), price: row.price ?? 0 });
    }
    c.buyback.sort((a, b) => rows.find((r) => r.instance_id === b.stack.instanceId)!.slot - rows.find((r) => r.instance_id === a.stack.instanceId)!.slot);
    if (c.buyback.length > BUYBACK_SLOTS) c.buyback.length = BUYBACK_SLOTS;
    if (savedSales !== c.buyback.length) c.dirty.add("buyback");
    for (const row of db.query<{ quest_id: string; done: number; progress: string }, [string]>(
      "SELECT quest_id, done, progress FROM character_quests WHERE character_id = ? ORDER BY log_order").all(id)) {
      if (!CONTENT.quests[row.quest_id]) throw invalid(`quest ${row.quest_id}`);
      if (row.done) c.completed.add(row.quest_id);
      else {
        const progress = persistedJson(row.progress, `character ${id} quest ${row.quest_id} progress`);
        if (!isRecord(progress) || !Object.values(progress).every(value => finite(value) && value >= 0))
          throw new Error(`Invalid persisted character ${id} quest ${row.quest_id} progress`);
        c.quests.set(row.quest_id, progress as Record<string, number>);
      }
    }
    for (const row of db.query<{ scope: string; kind: string; key: string }, [string]>(
      "SELECT scope, kind, key FROM character_flags WHERE character_id = ?").all(id)) {
      if (row.scope !== this.options.scope && row.scope !== "") continue;
      if (row.kind === "DISCOVERY") c.discoveries.add(row.key);
      else if (row.kind === "MUSIC") {
        if (!Object.hasOwn(MUSIC_TRACKS, row.key)) throw invalid(`music ${row.key}`);
        c.music.unlocked.add(row.key as MusicTrack);
      } else if (row.kind === "PAD") c.pads.add(row.key);
      else if (row.scope === "" && UNLOCK_KINDS.includes(row.kind as UnlockKind)) c.unlocks[row.kind as UnlockKind].add(row.key);
    }
    const state = db.query<{ timers: string }, [string]>("SELECT timers FROM character_state WHERE character_id = ?").get(id);
    if (state) {
      const timers = persistedJson(state.timers, `character ${id} timers`);
      if (!isSavedTimers(timers)) throw new Error(`Invalid persisted character ${id} timers`);
      c.cooldowns = Object.fromEntries(Object.entries(timers.cooldowns).flatMap(([key, saved]) =>
        saved.expiresWallMs > wall ? [[key, { startAt: now + saved.startedWallMs - wall, endsAt: now + saved.expiresWallMs - wall }]] : []));
      // Food, drink and boons resume their saved online duration; only Tonics and cooldowns count downtime.
      c.buffs = timers.buffs.flatMap((saved) => {
        const effect = buffEffect(saved.itemId);
        if (effect?.kind !== saved.kind) return [];
        const startAt = saved.kind === "TONIC" ? now + saved.startedWallMs - wall : now - saved.elapsedMs;
        const endsAt = saved.kind === "TONIC" ? now + saved.expiresWallMs - wall : now + saved.remainingMs;
        return endsAt > now ? [{ itemId: saved.itemId, effect, startAt, endsAt }] : [];
      });
    }
    return c;
  }

  /** Writes the character's whole game state in one transaction: a new character, or a caller with no marks to go by. */
  save(c: Character) {
    this.write(c, EVERY_PART);
  }
  /** Writes the parts the marks name (nothing when none do), then clears them; a save that throws keeps them. */
  saveChanges(c: Character) {
    const parts = new Set<Part>();
    for (const key of c.dirty) {
      const part = PART_OF[key];
      if (part) parts.add(part);
    }
    if (parts.size) this.write(c, parts);
    c.dirty.clear();
  }
  private write(c: Character, parts: ReadonlySet<Part>) {
    const db = this.options.db;
    const now = this.options.now(), wall = this.options.wallNow();
    const deadline = ({ startAt, endsAt }: { startAt: number; endsAt: number }): SavedDeadline =>
      ({ startedWallMs: wall + startAt - now, expiresWallMs: wall + endsAt - now });
    let learned = false;
    db.transaction(() => {
      if (parts.has("core")) db.query("UPDATE characters SET xp = ?, credits = ? WHERE id = ?").run(c.xp, c.credits, c.id);
      if (parts.has("items")) {
        const rows: Cell[][] = [];
        const put = (s: Stack, place: string, container: number, slot: number, price: number | null = null) => {
          rows.push([s.instanceId, s.itemId, s.count, place, container, slot, price]);
        };
        c.containers.forEach((slots, container) => slots.forEach((s, slot) => s && put(s, "PACK", container, slot)));
        c.bags.forEach((s, slot) => s && put(s, "BAG", 0, slot));
        EQUIPMENT_SLOTS.forEach((socket, index) => { const worn = c.equipment[socket]; if (worn) put(worn, "EQUIPMENT", 0, index); });
        if (c.weapon) put(c.weapon, "WEAPON", 0, 0);
        c.buyback.forEach(({ stack, price }, index) => put(stack, "BUYBACK", 0, c.buyback.length - index, price));
        syncRows(db, c.id, "character_items", ["instance_id"], ["item_id", "count", "place", "container", "slot", "price"], rows);
      }
      if (parts.has("quests")) {
        const acquire = db.query(`INSERT OR IGNORE INTO character_acquisitions (character_id, category, entry_id, earned_at) VALUES (?, 'quests', ?, ?)`);
        for (const id of c.completed) acquire.run(c.id, id, wall);
        syncRows(db, c.id, "character_quests", ["quest_id"], ["done", "progress", "log_order"],
          [...[...c.completed].map((id) => [id, 1, "{}", 0]),
            ...[...c.quests].map(([id, state], order) => [id, 0, JSON.stringify(state), order])]);
      }
      if (parts.has("flags")) {
        const previous = new Set(db.query<{ scope: string; kind: string; key: string }, [string]>(
          "SELECT scope, kind, key FROM character_flags WHERE character_id = ?").all(c.id)
          .map(row => JSON.stringify([row.scope, row.kind, row.key])));
        const acquire = db.query("INSERT OR IGNORE INTO character_acquisitions (character_id, category, entry_id, earned_at) VALUES (?, ?, ?, ?)");
        const remember = (scope: string, kind: string, key: string, category: string) =>
          acquire.run(c.id, category, kind === "DISCOVERY" ? `${scope}:${key}` : key, wall);
        for (const key of c.unlocks.HULL) remember("", "HULL", key, "ships");
        for (const key of c.unlocks.ROOM) remember("", "ROOM", key, "interiors");
        for (const key of c.unlocks.MOOD) remember("", "MOOD", key, "interiors");
        for (const key of c.unlocks.DECOR) {
          const item = CONTENT.items[key];
          if (item?.kind === "DECOR") remember("", "DECOR", key, item.pet ? "pets" : "interiors");
        }
        for (const key of c.unlocks.UPGRADE) {
          remember("", "UPGRADE", key, "upgrades");
          if (!previous.has(JSON.stringify(["", "UPGRADE", key]))) learned = true;
        }
        for (const key of c.music.unlocked) remember("", "MUSIC", key, "music");
        for (const key of c.discoveries) remember(this.options.scope, "DISCOVERY", key, "places");
        syncRows(db, c.id, "character_flags", ["scope", "kind", "key"], [], [
          ...[...c.discoveries].map((key) => [this.options.scope, "DISCOVERY", key]), ...[...c.pads].map((key) => [this.options.scope, "PAD", key]),
          ...UNLOCK_KINDS.flatMap((kind) => [...c.unlocks[kind]].map((key) => ["", kind, key])),
          ...[...c.music.unlocked].map((key) => ["", "MUSIC", key]),
        ], this.options.scope);
      }
      if (parts.has("timers")) {
        const timers: SavedTimers = {
          cooldowns: Object.fromEntries(Object.entries(c.cooldowns).filter(([, timer]) => timer.endsAt > now)
            .map(([key, timer]) => [key, deadline(timer)])),
          buffs: c.buffs.filter(({ endsAt }) => endsAt > now).map((buff): SavedBuff =>
            buff.effect.kind === "TONIC"
              ? { itemId: buff.itemId, kind: "TONIC", ...deadline(buff) }
              : { itemId: buff.itemId, kind: buff.effect.kind, elapsedMs: now - buff.startAt, remainingMs: buff.endsAt - now }),
        };
        db.query("INSERT OR REPLACE INTO character_state (character_id, timers) VALUES (?,?)").run(c.id, JSON.stringify(timers));
      }
    })();
    if (learned) this.options.upgradesLearned?.(c);
  }

  /** The character as its owner sees it. */
  view(c: Character): CharacterView {
    const { xpWithinLevel, xpToNext } = levelProgress(c.xp);
    return {
      id: c.id, name: c.name, level: c.level, xp: xpWithinLevel, xpToNext, credits: c.credits,
      bags: [...c.bags], slots: slotsOf(c), equipment: { ...c.equipment },
      weapon: c.weapon,
      ...questView(c),
      buyback: c.buyback.map(({ stack, price }) => ({ entryId: stack.instanceId, itemId: stack.itemId, count: stack.count, price })),
      discoveries: [...c.discoveries],
      padIds: (() => { const zone = this.options.scope.startsWith("ZONE:") ? CONTENT.zones[this.options.scope.slice(5)] : undefined;
        return zone ? unlockedPads(zone, c.pads).map(({ id }) => id) : []; })(),
      cooldowns: { ...c.cooldowns },
      buffs: c.buffs.map(({ itemId, startAt, endsAt }) => ({ itemId, startAt, endsAt })),
      shipId: shipOf(this.options.db, c.id)!.id,
      unlocks: { HULL: [...c.unlocks.HULL], UPGRADE: [...c.unlocks.UPGRADE], DECOR: [...c.unlocks.DECOR], ROOM: [...c.unlocks.ROOM], MOOD: [...c.unlocks.MOOD] },
      music: { unlocked: [...c.music.unlocked] },
    };
  }
  /** Sends the owner every part of the view (`character`). */
  snapshot(c: Character) {
    // Marks a failed flush left behind are saved before the full view stands in for their update.
    this.saveChanges(c);
    this.options.send(c.id, "character", this.view(c));
    this.options.questsSent?.(c);
  }
  /**
 * Saves the parts that changed and sends them to the owner (`character_update`); nothing when nothing did. A save
 * that throws keeps the marks, so the next flush tries again.
 */
  flush(c: Character) {
    if (!c.dirty.size) return;
    const view = this.view(c);
    const update: Partial<CharacterView> = {};
    for (const key of EVERY_KEY) if (c.dirty.has(key)) (update as Record<string, unknown>)[key] = view[key];
    this.saveChanges(c);
    if (Object.keys(update).length) this.options.send(c.id, "character_update", update);
    if (update.quests) this.options.questsSent?.(c);
  }

  // ------------------------------------------------------------------------------------------------ progress

  /** Records a gameplay analytics event of `c`'s, at their level now (or `level`). */
  record<K extends AnalyticsKind>(c: Character, kind: K, data: AnalyticsData[K], level = c.level) {
    this.options.record?.({ character: c.id, level, kind, data } as AnalyticsEvent);
  }
  /** Adds XP (stopping at the level cap) and announces it; a level reached is announced too (`levelled`). Returns the levels gained. */
  awardXp(c: Character, amount: number, source: XpSource, sourceId: string): number {
    const cap = levelThreshold(PROGRESSION.levelCap);
    const gained = Math.max(0, Math.min(Math.round(amount), cap - c.xp));
    if (!gained) return 0;
    // Sandbox XP is never recorded.
    const measured = sourceId !== "DEV";
    if (measured) this.record(c, "xp", { source, amount: gained, id: sourceId });
    const before = c.level;
    c.xp += gained;
    c.level = levelAt(c.xp);
    if (measured) for (let level = before + 1; level <= c.level; level++) this.record(c, "level", {}, level);
    for (const key of XP_KEYS) c.dirty.add(key);
    this.options.send(c.id, "xp_gain", { amount: gained, source, sourceId });
    if (c.level > before) this.announceLevel(c);
    return c.level - before;
  }
  /** A level reached: the shard's `levelled`, else only its captain hears `level_up`. */
  private announceLevel(c: Character) {
    if (this.options.levelled) this.options.levelled(c);
    else this.options.send(c.id, "level_up", { sourceId: c.id, level: c.level });
  }
  /** Sets the level outright (the sandbox): XP at the level's start. */
  setLevel(c: Character, level: number) {
    c.xp = levelThreshold(Math.max(1, Math.min(PROGRESSION.levelCap, Math.floor(level))));
    c.level = levelAt(c.xp);
    for (const key of XP_KEYS) c.dirty.add(key);
  }
  /** Credits gained or (negative) spent, for `reason` (`id`: the item or race it was for). Unannounced: what paid them says so (`quest_completed`, `race_done`, `sold`). */
  addCredits(c: Character, amount: number, reason: CreditReason, id?: string) {
    if (c.credits + amount < 0) throw new Error("NOT_ENOUGH_CREDITS");
    c.credits += amount;
    c.dirty.add("credits");
    if (amount && reason !== "DEV") this.record(c, "credits", { amount, reason, balance: c.credits, ...(id === undefined ? {} : { id }) });
  }

  /** A first physical discovery of an area or waypoint: remembered and reported as a GO. */
  discover(c: Character, id: string, place?: QuestEvent["place"]): boolean {
    if (c.discoveries.has(id)) return false;
    c.discoveries.add(id);
    c.dirty.add("discoveries");
    this.record(c, "discover", { id });
    this.event(c, { kind: "GO", target: id, place });
    return true;
  }

  /** Something the character did, for quest credit. */
  event(c: Character, event: QuestEvent, amount = 1): MetObjective[] {
    return progress(c, event, event.count ?? amount);
  }
  /** Reaching a ground destination counts its GO objectives. */
  arrive(c: Character, place: NonNullable<QuestEvent["place"]>) {
    this.event(c, { kind: "GO", target: place.target, place });
  }
  /** Re-reads the objectives that follow what the character holds (after an item or equipment change). */
  derive(c: Character): MetObjective[] {
    return derive(c);
  }
  /**
   * Turns a quest in atomically, including permanent options and creation of the captain's first ship. The captain hears
   * it once, with everything it gave: options newly learned, items, credits and the XP actually paid.
   */
  complete(c: Character, questId: string, choice: number | null) {
    this.transaction([c], ([staged], writer) => {
      const target = staged!, { credits, unlocks, refunded } = complete(target, questId, choice);
      const quest = CONTENT.quests[questId]!;
      const items = [...(quest.rewards.items ?? []), ...(choice !== null && quest.rewards.choice?.[choice]
        ? [{ item: quest.rewards.choice[choice]!, quantity: 1 }] : [])];
      const learned = unlocks.filter(({ kind, id }) => !target.unlocks[kind].has(id));
      for (const { kind, id } of learned) {
        unlock(target, kind, id);
        writer.record(target, "unlock", { kind, id });
      }
      for (const { item, quantity } of items) writer.record(target, "item", { item, count: quantity, source: "QUEST" });
      writer.record(target, "quest", { quest: questId, op: "COMPLETE" });
      const questCredits = quest.rewards.credits + credits;
      const refundCredits = refunded.reduce((sum, entry) => sum + entry.credits, 0);
      const xpBefore = target.xp;
      writer.addCredits(target, questCredits + refundCredits, "QUEST", questId);
      writer.awardXp(target, quest.rewards.xp, "QUEST", questId);
      writer.options.send(target.id, "quest_completed", {
        questId, unlocks: learned, items: items.map(({ item, quantity }) => ({ itemId: item, count: quantity })),
        credits: questCredits, xp: target.xp - xpBefore,
        ...(refunded.length ? { refunded: [...refunded] } : {}),
      });
      writer.derive(target);
    });
  }
  /** Items given straight into the bags (all or nothing), announced. */
  give(c: Character, items: readonly Addition[], source: ServerEvents["item_received"]["source"]) {
    addItems(c, items);
    this.received(c, items, source);
  }
  /** As much of each of `items` as the bags hold, given and announced. Returns how many of each went in, in their order. */
  giveWhatFits(c: Character, items: readonly Addition[], source: ServerEvents["item_received"]["source"]): number[] {
    const placed = addWhatFits(c, items);
    this.received(c, items.flatMap(({ item }, at) => placed[at] ? [{ item, quantity: placed[at]! }] : []), source);
    return placed;
  }
  /** Announces `items` now in the bags, and counts them for quests. */
  private received(c: Character, items: readonly Addition[], source: ServerEvents["item_received"]["source"]) {
    for (const { item, quantity } of items) {
      this.options.send(c.id, "item_received", { itemId: item, count: quantity, source });
      if (source !== "DEV") this.record(c, "item", { item, count: quantity, source });
      this.event(c, { kind: "GET", target: item }, quantity);
    }
    this.derive(c);
  }

  /**
   * Stages character mutations, announcements, analytics and the shard's hooks (`levelled`, `upgradesLearned`,
   * `questsSent`), publishing none until every write commits: a hook reads the committed character, never the one before.
   */
  transaction(originals: readonly Character[], mutate: (staged: Character[], writer: Characters) => void) {
    const staged = originals.map(c => structuredClone(c));
    const pending: { id: string; op: string; d: unknown }[] = [], recorded: AnalyticsEvent[] = [], hooks: (() => void)[] = [];
    const original = (c: Character) => originals[staged.indexOf(c)]!;
    const writer = new Characters({
      ...this.options, send: (id, op, d) => pending.push({ id, op, d }), record: event => recorded.push(event),
      levelled: c => hooks.push(() => this.announceLevel(original(c))),
      upgradesLearned: c => hooks.push(() => this.options.upgradesLearned?.(original(c))),
      questsSent: c => hooks.push(() => this.options.questsSent?.(original(c))),
    });
    let marks: Character["dirty"][] = [];
    this.options.db.transaction(() => {
      mutate(staged, writer);
      marks = staged.map(c => new Set(c.dirty));
      for (let index = staged.length - 1; index >= 0; index--) writer.saveChanges(staged[index]!);
    })();
    for (const [index, original] of originals.entries())
      Object.assign(original, staged[index], { dirty: marks[index] });
    for (const { id, op, d } of pending) this.options.send(id, op, d);
    for (const event of recorded) this.options.record?.(event);
    for (const hook of hooks) hook();
  }
  /** Uses a carried unlock item: the option is learned, one item leaves the bags and the owner is told (shared/item-use.ts). */
  useUnlock(c: Character, instanceId: string) {
    const option = useUnlock(c, instanceId);
    this.options.send(c.id, "unlock_earned", option);
    this.record(c, "unlock", option);
  }
  /** The one unlock path (shared/unlocks.ts `learn`): a throw leaves the item in the bag, still tradable. */
  private learn(c: Character, kind: UnlockKind, id: string) {
    learn(c, kind, id);
    this.options.send(c.id, "unlock_earned", { kind, id });
  }
  /**
   * An option won outright, with no item carried (an arcade prize): learned, announced and recorded as a used item's is.
   * False, with nothing done, when it is already known or can't be learned yet.
   */
  earnUnlock(c: Character, kind: UnlockKind, id: string): boolean {
    if (unlockRefusal(kind, id, c.unlocks)) return false;
    this.learn(c, kind, id);
    this.record(c, "unlock", { kind, id });
    return true;
  }
  /** Dev: every ship unlock `c` lacks (upgrade tiers in order), each announced; answers how many were new. Mark-only: the caller flushes. */
  private learnEverything(c: Character): number {
    const options: [UnlockKind, string][] = [
      ...Object.keys(CONTENT.ships).map((id): [UnlockKind, string] => ["HULL", id]),
      ...Object.values(CONTENT.items).flatMap((item): [UnlockKind, string][] =>
        item.kind === "DECOR" ? [["DECOR", item.id]] : item.kind === "MOOD" ? [["MOOD", item.mood]] : []),
      ...Object.keys(CONTENT.rooms).map((id): [UnlockKind, string] => ["ROOM", id]),
      ...UPGRADE_KINDS.flatMap(kind => upgradeLine(kind).map((upgrade): [UnlockKind, string] => ["UPGRADE", upgrade.id])),
    ];
    let granted = 0;
    for (const [kind, id] of options) {
      if (c.unlocks[kind].has(id)) continue;
      this.learn(c, kind, id);
      granted++;
    }
    return granted;
  }

  learnExpected(c: Character, level: number): number {
    let granted = 0;
    for (const upgrade of expectedUpgrades(level)) {
      if (c.unlocks.UPGRADE.has(upgrade.id)) continue;
      this.learn(c, "UPGRADE", upgrade.id);
      granted++;
    }
    this.flush(c);
    return granted;
  }
  /**
   * Dev (`unlocks.all`): grants every ship unlock to `captain` (default `self`). A captain among `online` (this shard's)
   * is changed live and flushed, so stats, capacity and Progress follow; any other is loaded, saved, and gets them
   * on next sign-in.
   */
  unlockAll(self: Character, args: Record<string, unknown>, online: Iterable<Character>): { captain: string; online: boolean; granted: number } {
    const { captain } = args;
    if (Object.keys(args).some(name => name !== "captain") || (captain !== undefined && typeof captain !== "string"))
      throw new Error("args: { captain? }");
    const key = captain === undefined ? null : captainNameKey(captain);
    const live = key === null ? self : [self, ...online].find(c => captainNameKey(c.name) === key);
    if (live) {
      const granted = this.learnEverything(live);
      this.flush(live);
      return { captain: live.name, online: true, granted };
    }
    const row = this.options.db.query<{ id: string }, [string]>("SELECT id FROM characters WHERE name_key = ?").get(key!);
    if (!row) throw new Error(this.noCaptain(captain!));
    const quiet = new Characters({ ...this.options, send: () => {}, upgradesLearned: undefined });
    const stored = quiet.load(row.id);
    const granted = quiet.learnEverything(stored);
    quiet.saveChanges(stored);
    return { captain: stored.name, online: false, granted };
  }

  /** Why a dev op found no captain called `name`: the captain of the account by that name, else the captains there are. */
  private noCaptain(name: string): string {
    const { db } = this.options;
    const owned = db.query<{ name: string }, [string]>(
      "SELECT c.name FROM characters c JOIN accounts a ON a.id = c.account_id WHERE a.username_key = ?").get(name.trim().toLowerCase());
    if (owned) return `no captain ${name}: that is an account's name, and its captain is ${owned.name}`;
    const names = db.query<{ name: string }, []>("SELECT name FROM characters ORDER BY name_key LIMIT 40").all().map(row => row.name);
    return `no captain ${name}; captains here: ${names.join(", ") || "none"}`;
  }
}
