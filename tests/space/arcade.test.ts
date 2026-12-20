// The cabin arcade: a captain's tries at a game each UTC day, the shard's own roll, prizes paid at the machine's level, a
// full bag refused before a try is spent, a guest playing a host's cabinet on their own tries, and prizes nothing else gives.
// A game of skill: every run begun at the shard, the try spent as a prize run starts, the prize from the table of the
// score the shard plays the keys back to, a best score kept, and a run for the score alone once the tries are spent.
import { afterEach, describe, expect, test } from "bun:test";
import { aboard, EARTH, startSystem } from "../harness/system";
import { type Harness, type ScriptedClient } from "../harness";
import { beamAboard } from "../harness/boarding";
import type { SystemShard } from "../../src/server/system/shard";
import { arcadePrize } from "../../src/server/system/arcade";
import { ARCADE_GAMES } from "../../content/arcade";
import { ARCADE, arcadeCredits, arcadeDay, arcadeResetAt, arcadeTier, type ArcadeView } from "../../src/shared/arcade";
import { digSalt, digSeed, KEY, newPayDirt, PD, recordKeys, stepPayDirt, type PayDirtKeys } from "../../src/shared/paydirt";
import { CONTENT, CONTENT_FILES } from "../../src/shared/content";
import { validateContent } from "../../src/shared/content/validate";
import { placementsWithRole, placementWorld } from "../../src/shared/interior";
import { cabinWalkable } from "../../src/shared/cabin-walk";
import { cabinOf, cabinRoamPoints } from "../../src/shared/space";
import { REACH } from "../../src/shared/reach";
import type { ArcadeFinished, ArcadePlayed } from "../../src/shared/protocol";

const GAME = ARCADE_GAMES.ROCK_CRACKER!;
let h: Harness;
afterEach(() => h?.stop());
const shard = () => h.shard<SystemShard>(EARTH);

/** The cabinet in `shipId`'s cabin, where it stands. */
function cabinet(shipId: string) {
  const interior = shard().ships.get(shipId)!.interior, [placement] = placementsWithRole(interior, "ARCADE");
  expect(placement && CONTENT.items[placement.item]).toMatchObject({ role: "ARCADE" });
  return { interior, at: placementWorld(interior, placement!)!.position };
}
/** Stands `client` on the clear deck nearest `shipId`'s cabinet, inside the client's own reach of it. */
function standAtCabinet(client: ScriptedClient, shipId: string) {
  const { interior, at } = cabinet(shipId), cabin = cabinOf(interior);
  let best: [number, number] | null = null, nearest = REACH.arcade.metres - REACH.arcade.slack;
  for (let dx = -2; dx <= 2; dx += 0.1) for (let dz = -2; dz <= 2; dz += 0.1) {
    const x = at[0] + dx, z = at[2] + dz, d = Math.hypot(dx, dz, cabin.floor - at[1]);
    if (d < nearest && cabinWalkable(cabin, x, z)) [best, nearest] = [[x, z], d];
  }
  expect(best).not.toBeNull();
  client.dev("system.stand", { at: best!, yaw: 0 });
}
const play = (client: ScriptedClient) => client.command("arcade_play", { game: GAME.id });
const opened = (client: ScriptedClient) => {
  const result = client.command("arcade_open", { game: GAME.id });
  expect(result.status).toBe("APPLIED");
  return result.arcade as ArcadeView;
};
const character = (client: ScriptedClient) => shard().players.get(client.id)!.character;

describe("the cabin arcade", () => {
  test("a captain has three tries a game each UTC day, and they come back as the day turns", async () => {
    h = await startSystem();
    const ada = await aboard(h, "Ada");
    standAtCabinet(ada.client, ada.shipId);
    const day = arcadeDay(h.wallNow());
    expect(opened(ada.client)).toMatchObject({ game: GAME.id, triesLeft: ARCADE.triesPerDay });
    // A press that names its own prize is no command at all: nothing the client sends picks what a spin wins.
    expect(ada.client.command("arcade_play", { game: GAME.id, prize: GAME.prizes.length - 1 }).status).toBe("REJECTED");
    expect(opened(ada.client).triesLeft).toBe(ARCADE.triesPerDay);
    for (let index = 0; index < ARCADE.triesPerDay; index++) {
      const result = play(ada.client), played = result as unknown as ArcadePlayed & { status: string };
      expect(result.status).toBe("APPLIED");
      expect(played.arcade.triesLeft).toBe(ARCADE.triesPerDay - index - 1);
      // The shard's own roll, seeded by the captain, the day and the try: nothing the client sent chose it.
      const prize = arcadePrize(GAME, ada.client.id, day, index);
      expect(played.outcome.kind).toBe(prize.kind);
      // The answer names the rolled entry of the table, which the wheel lands on.
      expect(played.outcome.prize).toBe(GAME.prizes.indexOf(prize));
      if (prize.kind === "ITEM") expect(played.outcome).toEqual({ kind: "ITEM", itemId: prize.item, prize: GAME.prizes.indexOf(prize) });
    }
    expect(play(ada.client)).toMatchObject({ status: "REJECTED", reason: "NO_TRIES" });
    // Tomorrow, UTC: three again, the countdown pointing at the day after.
    h.jump(arcadeResetAt(h.wallNow()) - h.wallNow() + 100);
    const view = opened(ada.client);
    expect(view).toMatchObject({ triesLeft: ARCADE.triesPerDay });
    expect(view.resetsAt - h.now()).toBe(arcadeResetAt(h.wallNow()) - h.wallNow());
    expect(play(ada.client).status).toBe("APPLIED");
  });

  test("a guest plays the host's cabinet on their own tries, never the host's", async () => {
    h = await startSystem();
    const ada = await aboard(h, "Ada"), bo = await aboard(h, "Bo");
    for (const [from, to] of [[ada, bo], [bo, ada]] as const) h.db.query("INSERT INTO friends (character_id, friend_id) VALUES (?, ?)").run(from.client.id, to.client.id);
    expect(beamAboard(h, bo.client, ada.client).status).toBe("APPLIED");
    h.advance(100);
    expect(bo.client.session!.frameId).toBe(`cabin:${ada.shipId}`);
    standAtCabinet(ada.client, ada.shipId);
    for (let i = 0; i < ARCADE.triesPerDay; i++) expect(play(ada.client).status).toBe("APPLIED");
    expect(play(ada.client)).toMatchObject({ status: "REJECTED", reason: "NO_TRIES" });
    standAtCabinet(bo.client, ada.shipId);
    expect(opened(bo.client).triesLeft).toBe(ARCADE.triesPerDay);
    expect(play(bo.client)).toMatchObject({ status: "APPLIED", arcade: { triesLeft: ARCADE.triesPerDay - 1 } });
    expect(opened(ada.client).triesLeft).toBe(0);
  });

  test("a captain plays only at a cabinet in reach", async () => {
    h = await startSystem();
    const ada = await aboard(h, "Ada");
    const { interior, at } = cabinet(ada.shipId), cabin = cabinOf(interior);
    const far = cabinRoamPoints(cabin).find(([x, z]) => Math.hypot(x - at[0], z - at[2]) > REACH.arcade.metres + 1)!;
    ada.client.dev("system.stand", { at: far, yaw: 0 });
    expect(ada.client.command("arcade_open", { game: GAME.id })).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
    expect(play(ada.client)).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
    standAtCabinet(ada.client, ada.shipId);
    expect(ada.client.command("arcade_open", { game: "NO_SUCH_GAME" }).status).toBe("REJECTED");
  });

  test("a machine pays at its own level: a level 20 captain and a level 1 captain win the same credits from the same rock", async () => {
    h = await startSystem();
    const ada = await aboard(h, "Ada"), bo = await aboard(h, "Bo");
    character(bo.client).level = 20;
    const prize = GAME.prizes.findIndex(prize => prize.kind === "CREDITS"), entry = GAME.prizes[prize]!;
    const paid = entry.kind === "CREDITS" ? arcadeCredits(entry.minutes, GAME.level) : 0;
    expect(paid).toBeGreaterThan(1);
    for (const { client, shipId } of [ada, bo]) {
      standAtCabinet(client, shipId);
      // Every try of the day at the same rock pays alike: no cap, and no more for the higher captain.
      for (let i = 0; i < ARCADE.triesPerDay; i++) {
        const before = character(client).credits;
        client.dev("system.arcade", { prize });
        expect(play(client)).toMatchObject({ status: "APPLIED", outcome: { kind: "CREDITS", credits: paid, prize } });
        expect(character(client).credits).toBe(before + paid);
      }
    }
  });

  test("full bags refuse a try before it is spent, whatever the rock holds", async () => {
    h = await startSystem();
    const ada = await aboard(h, "Ada");
    standAtCabinet(ada.client, ada.shipId);
    const c = character(ada.client);
    c.containers = c.containers.map(slots => slots.map(() => ({ instanceId: crypto.randomUUID(), itemId: "IRON_ORE", count: 1 })));
    expect(play(ada.client)).toMatchObject({ status: "REJECTED", reason: "BAGS_FULL" });
    expect(opened(ada.client).triesLeft).toBe(ARCADE.triesPerDay);
    c.containers[0]![0] = null;
    expect(play(ada.client).status).toBe("APPLIED");
  });

  test("a prize not yet known is learned at once, never carried; won again, it goes into the bags", async () => {
    h = await startSystem();
    const ada = await aboard(h, "Ada"), lamp = "DECOR_GEODE_LAMP";
    standAtCabinet(ada.client, ada.shipId);
    const prize = GAME.prizes.findIndex(prize => prize.kind === "ITEM" && prize.item === lamp);
    const carried = () => character(ada.client).containers.flat().filter(stack => stack?.itemId === lamp).length;
    ada.client.dev("system.arcade", { prize });
    expect(play(ada.client)).toMatchObject({ status: "APPLIED", outcome: { kind: "ITEM", itemId: lamp } });
    expect(character(ada.client).unlocks.DECOR.has(lamp)).toBe(true);
    expect(carried()).toBe(0);
    expect(ada.client.take("unlock_earned")).toEqual({ kind: "DECOR", id: lamp });
    expect(ada.client.has("item_received")).toBe(false);
    ada.client.dev("system.arcade", { prize });
    expect(play(ada.client).status).toBe("APPLIED");
    expect(carried()).toBe(1);
  });
});

describe("a game of skill", () => {
  const DIG = ARCADE_GAMES.PAY_DIRT!;
  /** A captain aboard at a Pay Dirt cabinet: their cabin's own cabinet, made one. */
  async function atPayDirt(name: string) {
    const ada = await aboard(h, name), ship = shard().ships.get(ada.shipId)!;
    const [placement] = placementsWithRole(ship.interior, "ARCADE");
    ship.interior = { ...ship.interior, placements: ship.interior.placements.map(each => each.id === placement!.id ? { ...each, item: DIG.cabinet } : each) };
    standAtCabinet(ada.client, ada.shipId);
    return ada.client;
  }
  const view = (client: ScriptedClient) => client.command("arcade_open", { game: DIG.id }).arcade as ArcadeView;
  const start = (client: ScriptedClient) => client.command("arcade_start", { game: DIG.id });
  const finish = (client: ScriptedClient, keys: PayDirtKeys, seed = digSeed(DIG.id, arcadeDay(h.wallNow()))) =>
    client.command("arcade_finish", { game: DIG.id, seed, keys }) as unknown as ArcadeFinished & { status: string; reason?: string };
  /** A hand that never touches the stick for `ticks`: a run of no score. */
  const idle = (ticks: number): PayDirtKeys => ({ ticks, changes: [] });
  /**
   * The keys of a short run that scores on today's ground, as `captain`'s cabinet records them: a hand steering down
   * from the lander to a nugget's row and along to it, for whichever nugget that reaches before anything reaches him.
   */
  function scoring(captain: string): { keys: PayDirtKeys; score: number } {
    const seed = digSeed(DIG.id, arcadeDay(h.wallNow())), salt = digSalt(captain), ground = newPayDirt(seed, salt);
    for (let row = PD.surface + 1; row < PD.rows; row++) for (let col = 0; col < PD.cols; col++) {
      if (!ground.ore[row * PD.cols + col]) continue;
      const game = newPayDirt(seed, salt), record = recordKeys();
      for (let tick = 0; tick < 3000 && game.phase !== "OVER" && game.score === 0; tick++) {
        const p = game.prospector, held = game.phase !== "PLAY" ? 0 : p.y < row * PD.tile ? KEY.down : p.x > col * PD.tile ? KEY.left : p.x < col * PD.tile ? KEY.right : 0;
        stepPayDirt(game, record.tick(held));
      }
      if (game.score > 0) return { keys: record.keys(), score: game.score };
    }
    throw new Error("no nugget on today's ground is reached by a straight dig");
  }

  test("a prize run spends its try as it starts and pays as it ends, from the table its score reaches", async () => {
    h = await startSystem();
    const ada = await atPayDirt("Ada"), day = arcadeDay(h.wallNow());
    expect(view(ada)).toMatchObject({ triesLeft: ARCADE.triesPerDay, skill: { seed: digSeed(DIG.id, day), salt: digSalt(ada.id), best: 0 } });
    // A game of skill has no lever to pull, and a run not begun has nothing to end.
    expect(ada.command("arcade_play", { game: DIG.id }).status).toBe("REJECTED");
    expect(finish(ada, idle(120)).status).toBe("REJECTED");
    expect(start(ada)).toMatchObject({ status: "APPLIED", prize: true, arcade: { triesLeft: ARCADE.triesPerDay - 1 } });
    const { keys, score } = scoring(ada.id), before = character(ada).credits;
    h.jump(keys.ticks / PD.hz * 1000);
    const result = finish(ada, keys), tier = arcadeTier(DIG, score), prize = arcadePrize(DIG, ada.id, day, 0, DIG.skill!.tiers[tier]!.prizes);
    expect(result).toMatchObject({ status: "APPLIED", score, outcome: { kind: prize.kind, tier }, arcade: { triesLeft: ARCADE.triesPerDay - 1, skill: { best: score } } });
    if (prize.kind === "CREDITS") expect(character(ada).credits).toBe(before + arcadeCredits(prize.minutes, DIG.level));
    // The run is paid once: its keys sent again end no run.
    const paid = character(ada).credits;
    expect(finish(ada, keys).status).toBe("REJECTED");
    expect(character(ada).credits).toBe(paid);
  });

  test("the score is the shard's own, played back from the keys: a cabinet cannot name it", async () => {
    h = await startSystem();
    const ada = await atPayDirt("Ada");
    expect(start(ada).status).toBe("APPLIED");
    h.jump(5000);
    expect(ada.command("arcade_finish", { game: DIG.id, seed: digSeed(DIG.id, arcadeDay(h.wallNow())), keys: idle(120), score: 99_999 }).status).toBe("REJECTED");
    // A hand that never moved scored nothing, and is paid from the lowest table.
    const lowest = DIG.skill!.tiers[0]!.prizes[0]!;
    expect(finish(ada, idle(120))).toMatchObject({ status: "APPLIED", score: 0, outcome: { kind: "CREDITS", tier: 0, credits: lowest.kind === "CREDITS" ? arcadeCredits(lowest.minutes, DIG.level) : 0 } });
  });

  test("a recording longer than the time since the run began is refused, and its try stays spent", async () => {
    h = await startSystem();
    const ada = await atPayDirt("Ada"), before = character(ada).credits;
    expect(start(ada).status).toBe("APPLIED");
    h.jump(1000);
    expect(finish(ada, idle(PD.hz * 600))).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
    expect(character(ada).credits).toBe(before);
    expect(view(ada)).toMatchObject({ triesLeft: ARCADE.triesPerDay - 1 });
    // The refused run is over: a second recording, however honest, ends nothing.
    h.jump(60_000);
    expect(finish(ada, idle(120)).status).toBe("REJECTED");
  });

  test("a prize won again with the bags full pays the table's credits instead", async () => {
    h = await startSystem();
    // The lowest table that holds a keepsake, reached here by a hand that never moved: its score is lowered for this test alone.
    const tier = DIG.skill!.tiers.find(each => each.prizes.some(entry => entry.kind === "ITEM"))! as { score: number; prizes: (typeof DIG.prizes) }, bar = tier.score;
    const prize = tier.prizes.findIndex(entry => entry.kind === "ITEM"), entry = tier.prizes[prize]!, credits = tier.prizes.find(each => each.kind === "CREDITS")!;
    if (entry.kind !== "ITEM" || credits.kind !== "CREDITS") throw new Error("a keepsake's table holds credits too");
    tier.score = 0;
    try {
      const ada = await atPayDirt("Ada"), c = character(ada);
      c.unlocks.DECOR.add(entry.item);
      expect(start(ada).status).toBe("APPLIED");
      // The bags fill while the run is played.
      c.containers = c.containers.map(slots => slots.map(() => ({ instanceId: crypto.randomUUID(), itemId: "IRON_ORE", count: 1 })));
      ada.dev("system.arcade", { prize });
      h.jump(5000);
      expect(finish(ada, idle(120))).toMatchObject({ status: "APPLIED", outcome: { kind: "CREDITS", credits: arcadeCredits(credits.minutes, DIG.level) } });
    } finally {
      tier.score = bar;
    }
  });

  test("with the day's tries spent the cabinet still plays, for the score alone, and keeps the best", async () => {
    h = await startSystem();
    const ada = await atPayDirt("Ada");
    for (let i = 0; i < ARCADE.triesPerDay; i++) {
      expect(start(ada).status).toBe("APPLIED");
      h.jump(5000);
      expect(finish(ada, idle(120)).status).toBe("APPLIED");
    }
    // The shard begins the run and says it pays nothing; a prize run left unfinished before it would not make it pay.
    expect(start(ada)).toMatchObject({ status: "APPLIED", prize: false, arcade: { triesLeft: 0 } });
    const { keys, score } = scoring(ada.id), credits = character(ada).credits;
    // No sooner than a hand could have played it.
    expect(finish(ada, keys).status).toBe("REJECTED");
    expect(start(ada).status).toBe("APPLIED");
    h.jump(keys.ticks / PD.hz * 1000);
    expect(finish(ada, keys)).toMatchObject({ status: "APPLIED", score, outcome: null, arcade: { triesLeft: 0, skill: { best: score } } });
    // A worse run after it leaves the best where it was, and a seed of no day is no run at all.
    expect(start(ada).status).toBe("APPLIED");
    h.jump(5000);
    expect(finish(ada, idle(120))).toMatchObject({ status: "APPLIED", score: 0, arcade: { skill: { best: score } } });
    expect(start(ada).status).toBe("APPLIED");
    h.jump(5000);
    expect(finish(ada, keys, 12345).status).toBe("REJECTED");
    expect(character(ada).credits).toBe(credits);
  });
});

describe("arcade prizes", () => {
  test("validation refuses an arcade prize on a shelf", () => {
    const vendors = structuredClone(CONTENT_FILES["vendors.ts"]) as { role: string; stock: string[] }[];
    vendors.find(vendor => vendor.role === "SHIPWRIGHT")!.stock.push("DECOR_GEODE_LAMP");
    const issues = validateContent({ ...CONTENT_FILES, "vendors.ts": vendors });
    expect(issues.some(issue => issue.file === "arcade.ts" && /never shop stock/.test(issue.message))).toBe(true);
  });
});
