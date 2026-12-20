// Painted ships: their content, and its survival in the public ship representation and the station's docked-ship feed.
import { afterEach, describe, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shipLook } from "../../src/server/system/shard";
import { applyDecorOp, grantShip, saveShip, setExterior, shipById, shipOf } from "../../src/server/system/ships";
import { fixtureOf, snapPlacement } from "../../src/shared/interior";
import { CONTENT, SHIP_MODELS, STARTER_HULL } from "../../src/shared/content";
import type { DockedShip } from "../../src/shared/protocol/space";
import { type Harness } from "../harness";
import { type PlainShard } from "../harness/plain-shard";
import { ARCADE_GAMES, arcadePrizes } from "../../content/arcade";

const ZONE = { kind: "ZONE", id: "FARADAY_STATION" } as const;
const ships = Object.values(CONTENT.ships);
const variantsOf = (model: string) => ships.filter(ship => ship.model === model);
/** A painted ship of the same model as `hull`, not `hull` itself. */
const sibling = (hull: string) => variantsOf(CONTENT.ships[hull]!.model).find(ship => ship.id !== hull)!.id;
let h: Harness;
let dir: string | undefined;
afterEach(async () => {
  await h?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("painted ship content", () => {
  test("every ship has a certificate named for it", () => {
    expect(ships.length).toBeGreaterThan(0);
    for (const ship of ships) {
      expect(CONTENT.items[`HULL_${ship.id}`], ship.id).toMatchObject({ kind: "HULL", hull: ship.id, name: ship.name });
    }
  });

  test("no two ships share a paint", () => {
    const paints = ships.map(ship => [ship.primary, ship.secondary, ship.accent].join());
    expect(new Set(paints).size).toBe(ships.length);
  });

  test("every model has at least one ship besides the starter, and only the starter, quest hulls and arcade prizes are unsold", () => {
    for (const model of SHIP_MODELS) expect(variantsOf(model.id).length, model.id).toBeGreaterThan(0);
    const earned = CONTENT.questList.flatMap(quest => (quest.rewards.unlocks ?? []).filter(({ kind }) => kind === "HULL").map(({ id }) => id));
    const won = Object.values(ARCADE_GAMES).flatMap(game => arcadePrizes(game).flatMap(prize => { const item = prize.kind === "ITEM" ? CONTENT.items[prize.item] : undefined; return item?.kind === "HULL" ? [item.hull] : []; }));
    const shelved = new Set(Object.values(CONTENT.vendors).flatMap(vendor => vendor.stock));
    const unsold = ships.filter(ship => !shelved.has(`HULL_${ship.id}`));
    expect(unsold.map(ship => ship.id).sort()).toEqual([STARTER_HULL, ...earned, ...won].sort());
  });
});

describe("ship projections", () => {
  test("a station's window feed includes the ship's actual hull", async () => {
    h = await startSystem();
    const feeds: { zoneId: string; docked: DockedShip[] }[] = [];
    h.shard<PlainShard>(ZONE).feed = (topic, d) => { if (topic === "window") feeds.push(d as never); };
    const ada = await h.newPlayer("Ada");
    const shipId = grantShip(h.db, ada.id), hull = sibling(STARTER_HULL);
    setExterior(h.db, shipId, hull);
    // A ship is out only with its owner aboard: she beams up from Faraday.
    h.gateway.transfer(ada.id, EARTH, { kind: "RECALL", shipId, zoneId: "FARADAY_STATION" });
    h.advance(300);
    const docked = feeds.at(-1)!.docked.find(ship => ship.shipId === shipId)!;
    expect(docked).toMatchObject({ hull });
  });
});

test("ship look resolves the captain's canonical display name", async () => {
  h = await startSystem();
  const ada = await h.newPlayer("Ada"), shipId = grantShip(h.db, ada.id);
  h.db.query("UPDATE characters SET name = ? WHERE id = ?").run("Captain Ada", ada.id);
  expect(shipLook(shipOf(h.db, ada.id)!)).toMatchObject({ ownerId: ada.id, ownerName: "Captain Ada" });
  expect(shipLook(shipById(h.db, shipId)!)).toMatchObject({ ownerId: ada.id, ownerName: "Captain Ada" });
});

test("the ship worn, upgrades, damage and flight state survive disk restarts", async () => {
  dir = mkdtempSync(join(tmpdir(), "frontier-ship-customization-"));
  const database = join(dir, "frontier.db");
  h = await startSystem({ database });
  const PIONEER = variantsOf("PIONEER")[0]!.id, other = sibling(PIONEER);
  const ada = await h.newPlayer("Ada"), shipId = grantShip(h.db, ada.id, PIONEER);
  h.db.query("INSERT INTO character_flags (character_id, scope, kind, key) VALUES (?, '', 'UPGRADE', ?)").run(ada.id, "CABIN_EXTENSION");
  setExterior(h.db, shipId, other);
  const pad = fixtureOf(shipById(h.db, shipId)!.interior, "TRANSPORTER")!;
  const dog = snapPlacement(shipById(h.db, shipId)!.interior, { id: "p-dog", item: "DECOR_BISCUIT", room: pad.room, at: [pad.at[0] - 1.5, pad.at[1] + 1.5], turn: 0 });
  applyDecorOp(h.db, shipById(h.db, shipId)!, { kind: "PLACE", placement: dog }, new Set([dog.item]));
  const saved = shipById(h.db, shipId)!;
  expect(saved.interior.placements).toContainEqual(dog);
  saved.state.position = [12345, 23456, 34567];
  saved.defense.shields = 1;
  saveShip(h.db, saved);
  for (let restart = 0; restart < 2; restart++) {
    await h.stop();
    h = await startSystem({ database });
    expect(shipById(h.db, shipId)).toMatchObject({
      ownerId: ada.id, ownerName: "Ada", hull: other, interior: saved.interior,
      upgrades: { CABIN: "CABIN_EXTENSION" }, defense: saved.defense, state: saved.state,
    });
  }
});
