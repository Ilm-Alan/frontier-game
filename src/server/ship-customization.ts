// Ship record mutations. The shard holding the captain authorizes them (live own-cabin state in space, the record
// itself on the ground), checking combat and destruction before every call.
import type { SqlDatabase } from "./persistence/types";
import type { CommandResult } from "../shared/protocol";
import type { ShipCustomizationView } from "../shared/protocol/ship";
import { SHIP_CUSTOMIZATION_COMMANDS } from "../shared/protocol/ship";
import type { MusicTrack } from "../shared/audio-content";
import type { DecorOp, InteriorDraft, Placement } from "../shared/interior";
import { capacityOf } from "../shared/ship-stats";
import { exteriorRefusal, ownedDecor, ownedMoods } from "../shared/ship-refit";
import { activeUpgrades } from "../shared/ship-upgrades";
import type { Character } from "./character";
import { applyDecorOp, applyInterior, applyMusic, applyStyle, setExterior, shipOf, type ShipRecord } from "./system/ships";

export function shipCustomizationView(db: SqlDatabase, c: Character): ShipCustomizationView {
  const ship = shipOf(db, c.id)!;
  return { shipId: ship.id, hullId: ship.hull, upgrades: { ...ship.upgrades }, capacity: capacityOf(ship.upgrades), interior: ship.interior };
}

/** The ship's exterior: any unlocked (or current) painted ship. The interior is untouched. */
function applyExterior(db: SqlDatabase, c: Character, ship: ShipRecord, hullId: string): void {
  const refusal = exteriorRefusal(hullId, ship.hull, c.unlocks.HULL);
  if (refusal) throw new Error(refusal);
  setExterior(db, ship.id, hullId);
}

/** The piece op a command asks for. */
function decorOp(op: string, d: Record<string, unknown>): DecorOp {
  if (op === "interior_place") return { kind: "PLACE", placement: d.placement as Placement };
  if (op === "interior_remove") return { kind: "REMOVE", id: d.id as string };
  return { kind: "MOVE", ...(d as Omit<Extract<DecorOp, { kind: "MOVE" }>, "kind">) };
}

/** Only already unlocked options may be applied; physical inventory is never consumed here. */
export function customizeShip(db: SqlDatabase, c: Character, op: string, d: Record<string, unknown>): Partial<CommandResult> | void {
  if (!SHIP_CUSTOMIZATION_COMMANDS[op]?.(d)) throw new Error("INVALID_INPUT");
  const ship = shipOf(db, c.id)!;
  if (op === "exterior_apply") return applyExterior(db, c, ship, d.hullId as string);
  const owns = ownedDecor(c.unlocks);
  if (op === "interior_apply") {
    applyInterior(db, ship, d.interior as InteriorDraft, { rooms: c.unlocks.ROOM, decor: owns, moods: ownedMoods(c.unlocks), capacity: capacityOf(activeUpgrades(c.unlocks.UPGRADE)) });
    return;
  }
  if (op === "interior_music") return applyMusic(db, ship, d.trackId as MusicTrack | null, c.music.unlocked);
  if (op === "interior_style") { applyStyle(db, ship, d.room as string, d.style as string, owns); return; }
  if (op === "interior_place" || op === "interior_move" || op === "interior_remove") { applyDecorOp(db, ship, decorOp(op, d), owns); return; }
  throw new Error("INVALID_INPUT");
}
