import { shipOf } from "../../src/server/system/ships";
import type { Harness, ScriptedClient } from ".";

export function beamAboard(h: Harness, guest: ScriptedClient, owner: ScriptedClient) {
  return guest.command("beam_ship", { shipId: shipOf(h.db, owner.id)!.id });
}
