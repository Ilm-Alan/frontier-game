import { afterEach, expect, test } from "bun:test";
import { EARTH } from "../harness/system";
import { Characters } from "../../src/server/character";
import { addItems, slotsOf } from "../../src/server/character/character";
import { countItem } from "../../src/shared/loadout";
import { grantShip } from "../../src/server/system/ships";
import type { SystemShard } from "../../src/server/system/shard";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { shardOf } from "../harness/zone";

let h: Harness;
afterEach(async () => { await h?.stop(); });

for (const scene of ["ground", "space"] as const) test(`${scene}: a failed inventory-panel write leaves live and saved holdings unchanged`, async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada");
  const zone = shardOf(h);
  let c = zone.players.get(ada.id)!.c;
  let characters = zone.characters;
  if (scene === "space") {
    grantShip(h.db, ada.id);
    ada.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
    ada.dev("system.helm");
    c = h.shard<SystemShard>(EARTH).players.get(ada.id)!.character;
    characters = new Characters({ db: h.db, scope: "SYSTEM:SOL", now: () => h.now(), wallNow: Date.now, send: () => {} });
  }
  const item = "BAYWARD_PULSE_GUN";
  addItems(c, [{ item, quantity: 1 }]);
  characters.flush(c);
  const before = structuredClone(c.containers);
  const saved = h.db.query("SELECT * FROM character_items WHERE character_id = ? ORDER BY instance_id").all(c.id);
  const from = slotsOf(c).findIndex(s => s?.itemId === item);
  const to = slotsOf(c).findIndex(s => s === null);
  h.db.exec(`CREATE TRIGGER refuse_panel BEFORE INSERT ON character_items WHEN NEW.character_id = '${c.id}' BEGIN SELECT RAISE(ABORT, 'PANEL_WRITE_FAILED'); END`);
  expect(ada.command("item_move", { from, to }).status).toBe("REJECTED");
  expect(c.containers).toEqual(before);
  expect(countItem(c, item)).toBe(1);
  expect(h.db.query("SELECT * FROM character_items WHERE character_id = ? ORDER BY instance_id").all(c.id)).toEqual(saved);
  h.db.exec("DROP TRIGGER refuse_panel");
  expect(ada.command("item_move", { from, to }).status).toBe("APPLIED");
  expect(slotsOf(c)[from]).toBeNull();
  expect(slotsOf(c)[to]?.itemId).toBe(item);
  expect(slotsOf(characters.load(c.id))[to]?.itemId).toBe(item);
});
