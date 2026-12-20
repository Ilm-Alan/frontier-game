// What the HUD knows of its own player: the zone's private state (protocol/zone.ts `character`, `combat`) and the
// windows the server opened (loot, dialog, vendor), folded from server messages. `apply` reports which parts changed so
// the panels redraw only those; `overlay` lays the player's guesses over it. Pure: no DOM.
import type { CharacterView, CombatView, QuestShare, ServerEvents, SessionReady } from "../../shared/protocol";

export type LootWindow = ServerEvents["loot_window"];
/**
 * A conversation window: a person's (`dialog_open`), a found item's offer, a party member's shared quest, or what a
 * captain sees at a thing as their work there ends (`look`: a quest look, or a USE step's `line`), with its quest's
 * offer when the look starts it.
 */
export type DialogWindow = ServerEvents["dialog_open"] | {
  talk: string;
  npcId?: never;
  itemId: string;
  share?: never;
  step: { kind: "ITEM"; questId: string };
} | {
  talk: string;
  npcId?: never;
  itemId?: never;
  share: QuestShare;
  step: { kind: "SHARED"; questId: string };
} | {
  talk: string;
  npcId?: never;
  itemId?: never;
  share?: never;
  step: { kind: "LOOK" } & ServerEvents["look"];
};
export type VendorWindow = ServerEvents["vendor_open"];

export interface HudData {
  selfId: string | null;
  /** The zone the player stands in; null aboard a ship or at the helm (the ground HUD hides). */
  zoneId: string | null;
  character: CharacterView | null;
  combat: CombatView | null;
  loot: LootWindow | null;
  dialog: DialogWindow | null;
  vendor: VendorWindow | null;
}

/** The parts of the HUD a message touched. */
export type Part = "session" | "character" | "combat" | "loot" | "dialog" | "vendor";
const WINDOWS: Part[] = ["loot", "dialog", "vendor"];

/**
 * A local guess at what a sent command does, shown from the press: laid over the server's state until that command's
 * `command_result`. Shards send a command's state before its result, so a guess ends there whichever way it went.
 */
export interface Guess {
  /** The parts it changes, redrawn as it comes and as it goes. */
  parts: readonly Part[];
  /** Replaces what it changes in `view`; never mutates the objects it finds there. */
  apply(view: HudData): void;
}

export function emptyHud(): HudData {
  return {
    selfId: null, zoneId: null, character: null, combat: null, loot: null, dialog: null, vendor: null,
  };
}

/**
 * Folds one server message into `data`; returns the parts it changed (none for an op the HUD does not hold).
 * Inputs replace touched fields, including nested collections, rather than mutating live HUD data.
 * Panels retain those field references to skip unchanged rendering across the shallow character merge.
 */
export function apply(data: HudData, op: string, d: unknown): Part[] {
  switch (op) {
    case "session_ready": {
      const session = d as SessionReady;
      data.selfId = session.player.id;
      data.zoneId = session.zone?.zoneId ?? null;
      data.character = session.zone?.character ?? null;
      data.combat = session.zone?.combat ?? null;
      data.loot = data.dialog = data.vendor = null;
      return ["session", "character", "combat", ...WINDOWS];
    }
    case "shard_changed":
      data.zoneId = null;
      data.loot = data.dialog = data.vendor = null;
      return ["session", ...WINDOWS];
    case "character":
      data.character = d as ServerEvents["character"];
      return ["character"];
    case "character_update":
      if (!data.character) return [];
      data.character = { ...data.character, ...(d as ServerEvents["character_update"]) };
      return ["character"];
    case "combat":
      if (!data.combat) return [];
      data.combat = { ...data.combat, ...(d as ServerEvents["combat"]) };
      return ["combat"];
    case "loot_window":
      data.loot = d as LootWindow;
      return ["loot"];
    case "loot_closed":
      if (data.loot?.sourceId !== (d as ServerEvents["loot_closed"]).sourceId) return [];
      data.loot = null;
      return ["loot"];
    case "dialog_open":
      data.dialog = d as DialogWindow;
      data.vendor = null;
      return ["dialog", "vendor"];
    case "look":
      data.dialog = { talk: crypto.randomUUID(), step: { kind: "LOOK", ...(d as ServerEvents["look"]) } };
      data.vendor = null;
      return ["dialog", "vendor"];
    case "vendor_open":
      data.vendor = d as VendorWindow;
      data.dialog = null;
      return ["vendor", "dialog"];
    case "quest_shared": {
      // A shared offer opens as a conversation would; its end closes only that offer's window.
      const share = (d as ServerEvents["quest_shared"]).share;
      if (!share) {
        if (!data.dialog || !("share" in data.dialog) || !data.dialog.share) return [];
        data.dialog = null;
        return ["dialog"];
      }
      data.dialog = { talk: share.shareId, share, step: { kind: "SHARED", questId: share.questId } };
      data.vendor = null;
      return ["dialog", "vendor"];
    }
    default:
      return [];
  }
}

/** `view` becomes `truth` with each guess laid over it in the order they were made. */
export function overlay(view: HudData, truth: Readonly<HudData>, guesses: Iterable<Guess>) {
  Object.assign(view, truth);
  for (const guess of guesses) guess.apply(view);
}

