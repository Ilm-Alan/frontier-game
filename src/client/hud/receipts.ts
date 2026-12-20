// Chat receipts: everything the captain gains, one sentence a line. Items of every kind in their tone, credits from a
// trade, quests accepted and completed (a turn-in's one line with all it gave), options learned and sales, and a party
// member's Rare or better loot. XP is never its own line: it shows where it is earned (a race's on its finish line,
// race-client.ts). A run of one pickup (a mined field's ore, a stack looted twice) adds up on one line while it keeps coming.
import { CONTENT } from "../../shared/content";
import { copyTable, say, template } from "../../shared/copy";
import type { ServerEvents } from "../../shared/protocol";
import { itemOfUnlock, unlockName } from "../../shared/unlocks";
import { h } from "./dom";
import { itemTone } from "./tooltip";
import { amountWords } from "../../shared/format";

/** A repeat of one pickup within this long (ms) of the last adds to its line instead of starting another. */
export const RECEIPT_RUN_MS = 3000;

type Part = string | Node;
/** Stands where DOM parts go in a receipt line. */
const SLOT = "\u0000";
const RECEIPTS = copyTable("chat receipts", "chat", {
  RECEIVED: template((what: string) => `Received ${what}.`, ["Scrap Metal"]),
  PARTY_RECEIVED: template((name: string, what: string) => `${name} received ${what}.`, ["Ember", "Scrap Metal"]),
  CREDITS: template((amount: string) => `Received ${amount}.`, ["30 credits"]),
  SOLD: template((what: string, credits: string) => `Sold ${what} for ${credits}.`, ["Scrap Metal", "30 credits"]),
  ACCEPTED: template((quest: string) => `Accepted ${quest}.`, ["First Contact"]),
  COMPLETED: template((quest: string, rewards: string) => rewards ? `Completed ${quest}: ${rewards}.` : `Completed ${quest}.`,
    ["First Contact", "Longcoil Bolt Pistol, 16 credits, 150 XP"], ["First Contact", ""]),
  REFUNDED: template((what: string, credits: string) => `${what} already unlocked, refunded ${credits}.`, ["Missile Rack", "63 credits"]),
  UNLOCKED: template((name: string) => `Unlocked ${name}.`, ["Cruise Engine"]),
});
/** The noun phrases a sale line names its goods with. */
const RECEIPT_NOUNS = copyTable("receipt nouns", "control", {
  SALVAGE_PIECES: template((pieces: number) => `${pieces} pieces of salvage`, [3]),
  ITEMS: template((pieces: number) => `${pieces} items`, [3]),
});
/** `line` with each slot filled by its DOM parts, in order. */
const around = (line: string, ...fills: Part[][]): Part[] => line.split(SLOT).flatMap((text, i) => [text, ...(fills[i] ?? [])]);
export interface Receipts {
  /** Says what `op` gave, if it gave anything. */
  message(op: string, d: unknown): void;
  /** Says quest `questId` was accepted, once the shard has taken it. */
  accepted(questId: string): void;
}

/** `say` adds a system line to chat; `now` is a real clock in ms. */
export function createReceipts(post: (line: HTMLElement) => void, now: () => number = () => performance.now()): Receipts {
  const runs = new Map<string, { line: HTMLElement; amount: number; at: number }>();
  /** Says `draw(amount)`, or, while the run under `key` is still on screen and going, adds `amount` to its line. */
  function receipt(key: string | null, amount: number, draw: (amount: number) => Part[]) {
    const at = now(), run = key === null ? undefined : runs.get(key);
    if (run && at - run.at <= RECEIPT_RUN_MS && run.line.isConnected) {
      run.amount += amount;
      run.at = at;
      run.line.replaceChildren(...draw(run.amount));
      return;
    }
    for (const [stale, old] of runs) if (at - old.at > RECEIPT_RUN_MS) runs.delete(stale);
    const line = h("span", null, ...draw(amount));
    post(line);
    if (key !== null) runs.set(key, { line, amount, at });
  }
  const item = (itemId: string, count: number): Part[] => {
    const def = CONTENT.items[itemId];
    return [h("span.name", { "data-tone": def ? itemTone(def) : "common" }, def?.name ?? itemId), count > 1 ? ` ×${count}` : ""];
  };
  const quest = (questId: string) => h("span.name", { "data-tone": "quest" }, CONTENT.quests[questId]?.name ?? questId);
  return {
    accepted(questId) {
      receipt(null, 0, () => around(say(RECEIPTS, "ACCEPTED", SLOT), [quest(questId)]));
    },
    message(op, d) {
      switch (op) {
        case "item_received": case "salvage_scooped": {
          const { itemId, count } = d as ServerEvents["item_received" | "salvage_scooped"];
          receipt(`item:${itemId}`, count, total => around(say(RECEIPTS, "RECEIVED", SLOT), item(itemId, total)));
          return;
        }
        case "party_loot": {
          const { id, name, itemId, count } = d as ServerEvents["party_loot"];
          receipt(`party:${id}:${itemId}`, count, total => around(say(RECEIPTS, "PARTY_RECEIVED", name, SLOT), item(itemId, total)));
          return;
        }
        case "credits_received": {
          const { amount } = d as ServerEvents["credits_received"];
          receipt(null, amount, total => [say(RECEIPTS, "CREDITS", amountWords(total, "CREDITS"))]);
          return;
        }
        case "sold": {
          const { items, credits } = d as ServerEvents["sold"];
          const pieces = items.reduce((sum, { count }) => sum + count, 0);
          const salvage = items.every(({ itemId }) => CONTENT.items[itemId]?.kind === "SALVAGE");
          const what = items.length === 1 ? item(items[0]!.itemId, items[0]!.count)
            : [salvage ? say(RECEIPT_NOUNS, "SALVAGE_PIECES", pieces) : say(RECEIPT_NOUNS, "ITEMS", pieces)];
          receipt(null, credits, total => around(say(RECEIPTS, "SOLD", SLOT, amountWords(total, "CREDITS")), what));
          return;
        }
        case "quest_completed": {
          const { questId, unlocks, items, credits, xp, refunded } = d as ServerEvents["quest_completed"];
          const name = quest(questId);
          const rewards: Part[][] = [
            ...unlocks.map(({ kind, id }) => {
              const def = itemOfUnlock(kind, id);
              return [h("span.name", { "data-tone": def ? itemTone(def) : "common" }, unlockName(kind, id))];
            }),
            ...items.map(({ itemId, count }) => item(itemId, count)),
            ...(credits > 0 ? [[h("span.receipt-amount", null, amountWords(credits, "CREDITS"))]] : []),
            ...(xp > 0 ? [[h("span.receipt-amount", null, amountWords(xp, "XP"))]] : []),
          ];
          const list = rewards.flatMap((parts, i) => i ? [", ", ...parts] : parts);
          receipt(null, 0, () => around(say(RECEIPTS, "COMPLETED", SLOT, list.length ? SLOT : ""), [name], list));
          for (const { kind, id, credits: amount } of refunded ?? []) {
            const def = itemOfUnlock(kind, id);
            const what = [h("span.name", { "data-tone": def ? itemTone(def) : "common" }, unlockName(kind, id))];
            receipt(null, 0, () => around(say(RECEIPTS, "REFUNDED", SLOT, SLOT), what, [h("span.receipt-amount", null, amountWords(amount, "CREDITS"))]));
          }
          return;
        }
        case "unlock_earned": {
          const { kind, id } = d as ServerEvents["unlock_earned"];
          receipt(null, 0, () => [say(RECEIPTS, "UNLOCKED", unlockName(kind, id))]);
          return;
        }
      }
    },
  };
}
