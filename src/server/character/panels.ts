import { CONTENT } from "../../shared/content";
import { unlockOfItem } from "../../shared/unlocks";
import type { Characters } from "./index";
import type { Character } from "./character";
import { equip, moveSlot, packed, unequip } from "../../shared/loadout";
import { abandon, acceptStarter, destroy } from "./quests";

const OPERATIONS: Readonly<Record<string, true>> = {
  equip: true, unequip: true, item_move: true, item_destroy: true, item_use: true, quest_abandon: true, quest_accept: true,
};
interface PanelHost<P> {
  characters: Characters;
  character(player: P): Character;
  beforeEquipment?(player: P): void;
  weaponChanged?(player: P): void;
  changed(player: P): void;
}

/** Inventory panels share one durable command path; worlds supply only their spatial and combat restrictions and use consumables. */
export class CharacterPanels<P> {
  constructor(private readonly host: PanelHost<P>) {}

  command(player: P, op: string, d: Record<string, unknown>): boolean {
    if (!OPERATIONS[op]) return false;
    const c = this.host.character(player), held = c.weapon?.instanceId;
    if (op === "quest_accept" && !CONTENT.quests[d.questId as string]?.starter) return false;
    if (op === "equip" || op === "unequip") this.host.beforeEquipment?.(player);
    if (op === "item_use") {
      const { stack } = packed(c, d.instanceId as string);
      if (!unlockOfItem(stack.itemId) && CONTENT.items[stack.itemId]!.kind !== "BAG") return false;
    }
    this.host.characters.transaction([c], ([staged], writer) => {
      const target = staged!;
      switch (op) {
        case "equip": equip(target, d.instanceId as string, d.slot as string | undefined); break;
        case "unequip": unequip(target, d.slot as string, d.to as number | undefined); break;
        case "item_move": moveSlot(target, d.from as number, d.to as number); break;
        case "item_destroy": destroy(target, d.instanceId as string); break;
        case "quest_abandon":
          abandon(target, d.questId as string);
          writer.record(target, "quest", { quest: d.questId as string, op: "ABANDON" });
          break;
        case "quest_accept":
          acceptStarter(target, d.questId as string);
          writer.record(target, "quest", { quest: d.questId as string, op: "ACCEPT" });
          break;
        case "item_use": {
          const { stack } = packed(target, d.instanceId as string);
          if (unlockOfItem(stack.itemId)) writer.useUnlock(target, stack.instanceId);
          else equip(target, stack.instanceId);
          break;
        }
      }
      writer.derive(target);
    });
    if (op === "equip" && c.weapon?.instanceId !== held) this.host.weaponChanged?.(player);
    this.host.changed(player);
    return true;
  }
}
