// Pay Dirt's rules: the cable and the boulder beat a digger and pay for it, the strongbox carried home ends the dig, a
// run lasts three suits, and the same keys always play the same run, which is what lets the shard score it.
import { describe, expect, test } from "bun:test";
import { KEY, newPayDirt, PAYDIRT_CHANGES, PD, playBack, recordKeys, stepPayDirt, validKeys, type Enemy, type PayDirt } from "../../src/shared/paydirt";

const tile = (col: number, row: number) => row * PD.cols + col;
/** A dig under way with nothing in it but the surface, the lander's shaft and the prospector at the lander. */
function emptyDig(): PayDirt {
  const game = newPayDirt(1);
  game.enemies = [];
  game.boulders = [];
  game.ore.fill(0);
  game.phase = "PLAY";
  return game;
}
const mole = (col: number, row: number): Enemy => ({
  kind: "MOLE", state: "WALK", x: col * PD.tile, y: row * PD.tile, dir: 0, facing: 3, homeX: col * PD.tile, homeY: row * PD.tile,
  charge: 0, ticks: 0, stuck: 0, ghostAfter: 9999, cool: 0, reach: 0, fleeing: false,
});
const steps = (game: PayDirt, ticks: number, keys: number) => { for (let i = 0; i < ticks; i++) stepPayDirt(game, keys); };

describe("pay dirt", () => {
  test("the cable charges a digger until it bursts, and pays for it", () => {
    const game = emptyDig();
    game.prospector.facing = 4;
    game.enemies = [mole(PD.lander + 3, PD.surface), mole(0, PD.surface)];
    steps(game, 20, KEY.fire);
    expect(game.enemies[0]!.state).toBe("CHARGED");
    expect(game.score).toBe(0);
    steps(game, 80, KEY.fire);
    expect(game.enemies[0]!.state).not.toBe("CHARGED");
    expect(game.score).toBe(200);
    expect(game.phase).toBe("PLAY");
  });

  test("a charged digger let go leaks back onto its feet", () => {
    const game = emptyDig();
    game.prospector.facing = 4;
    game.enemies = [mole(PD.lander + 3, PD.surface), mole(0, PD.surface)];
    game.enemies[1]!.state = "GONE";
    steps(game, 20, KEY.fire);
    expect(game.enemies[0]!.state).toBe("CHARGED");
    // He walks off down the shaft: the cable lets go, and what charge it held runs out.
    steps(game, PD.cable.leak * PD.cable.pumps + 10, KEY.down);
    expect(game.enemies[0]!.state).not.toBe("CHARGED");
    expect(game.score).toBe(0);
  });

  test("a boulder dug out from under falls and flattens the digger below it", () => {
    const game = emptyDig(), col = 15;
    game.boulders = [{ x: col * PD.tile, y: 3 * PD.tile, state: "REST", ticks: 0, fell: 0, crushed: 0 }];
    game.dug[tile(col, 4)] = 1; game.dug[tile(col, 5)] = 1;
    game.enemies = [mole(col, 5), mole(0, PD.surface)];
    game.enemies[1]!.state = "GONE";
    steps(game, 20, 0);
    expect(game.boulders[0]!.state).toBe("WOBBLE");
    steps(game, 200, 0);
    expect(game.boulders[0]!.state).toBe("GONE");
    expect(game.enemies[0]!.state).toBe("GONE");
    expect(game.score).toBe(PD.boulder.crush[0]);
  });

  test("the strongbox carried to the lander ends the dig and lays a harder one", () => {
    const game = emptyDig();
    Object.assign(game.prospector, { y: (PD.surface + 1) * PD.tile, carrying: true });
    game.box.state = "CARRIED";
    // One tile up the shaft, at the slower walk of full arms.
    steps(game, PD.tile * 2, KEY.up);
    expect(game.phase).toBe("CLEAR");
    // The box, the air left and a dig with no digger left alive all pay.
    expect(game.score).toBeGreaterThanOrEqual(PD.box.delivered + PD.box.clean);
    steps(game, PD.clear + 1, 0);
    expect(game).toMatchObject({ dig: 2, phase: "READY", suits: PD.suits });
    expect(game.enemies.length).toBeGreaterThan(4);
  });

  test("the strongbox walked in along the surface is home under the lander, not only at its shaft", () => {
    const game = emptyDig();
    Object.assign(game.prospector, { x: (PD.lander + 4) * PD.tile, carrying: true });
    game.box.state = "CARRIED";
    steps(game, PD.tile * 2 * 4, KEY.left);
    expect(game.phase).toBe("CLEAR");
    expect(game.prospector.x).toBeGreaterThan(PD.lander * PD.tile);
  });

  test("with the strongbox in his arms the key fires the cable and the box stays held", () => {
    const game = emptyDig();
    // Out along the dust, clear of the lander, where the box would be home.
    Object.assign(game.prospector, { x: 3 * PD.tile, facing: 4, carrying: true });
    game.box.state = "CARRIED";
    game.enemies = [mole(6, PD.surface), mole(PD.cols - 1, PD.surface)];
    steps(game, 20, KEY.fire);
    expect(game.enemies[0]!.state).toBe("CHARGED");
    expect(game.prospector.carrying).toBe(true);
  });

  test("a digger's touch costs a suit, and the third ends the run", () => {
    const game = emptyDig();
    for (let suit = PD.suits; suit > 0; suit--) {
      game.enemies = [mole(PD.lander + 1, PD.surface)];
      // It walks into him where he stands.
      steps(game, PD.tile * 2 + PD.ready + 1, 0);
      expect(game.suits).toBe(suit - 1);
      steps(game, PD.dying + 1, 0);
    }
    expect(game.phase).toBe("OVER");
    const tick = game.tick;
    steps(game, 60, KEY.down);
    expect(game.tick).toBe(tick);
  });

  test("the same keys play the same run, whatever played them", () => {
    const game = newPayDirt(20_260), record = recordKeys();
    // A hand mashing the stick: a new set of keys every few ticks, by a generator of its own.
    let held = 0, x = 12345;
    for (let tick = 0; tick < 4000 && game.phase !== "OVER"; tick++) {
      if (tick % 23 === 0) { x = Math.imul(x, 1103515245) + 12345 | 0; held = (x >>> 16) & 31; }
      record.tick(held);
      stepPayDirt(game, held);
    }
    const keys = JSON.parse(JSON.stringify(record.keys()));
    expect(validKeys(keys)).toBe(true);
    const again = playBack(20_260, keys);
    expect({ score: again.score, tick: again.tick, phase: again.phase, suits: again.suits, at: [again.prospector.x, again.prospector.y] })
      .toEqual({ score: game.score, tick: game.tick, phase: game.phase, suits: game.suits, at: [game.prospector.x, game.prospector.y] });
    expect(game.tick).toBeGreaterThan(PD.ready);
  });

  test("a recording that is no recording is refused before it is played", () => {
    expect(validKeys({ ticks: 10, changes: [0, 16, 5, 1] })).toBe(true);
    for (const bad of [null, { ticks: -1, changes: [] }, { ticks: PD.maxTicks + 1, changes: [] }, { ticks: 10, changes: [0] }, { ticks: 10, changes: [0, 64] }, { ticks: 10, changes: [0.5, 1] }, { ticks: 10, changes: "x" }])
      expect(validKeys(bad)).toBe(false);
  });

  test("every captain digs the day's first ground, and the dice after it are each captain's own", () => {
    const ada = newPayDirt(20_260, 111), bo = newPayDirt(20_260, 222);
    expect([...ada.ore]).toEqual([...bo.ore]);
    expect(ada.boulders).toEqual(bo.boulders);
    expect(ada.box).toEqual(bo.box);
    expect(ada.rng).not.toBe(bo.rng);
  });

  test("a cabinet records no more changes than a message holds, and plays what it recorded", () => {
    const record = recordKeys();
    for (let tick = 0; tick < PAYDIRT_CHANGES + 10; tick++) expect(record.tick(tick % 2 ? KEY.left : KEY.right)).toBe(tick < PAYDIRT_CHANGES ? (tick % 2 ? KEY.left : KEY.right) : KEY.left);
    expect(validKeys(record.keys())).toBe(true);
  });

  test("a run ends at its longest, for the cabinet and the shard alike", () => {
    const game = newPayDirt(1);
    game.tick = PD.maxTicks;
    stepPayDirt(game, 0);
    expect(game.phase).toBe("OVER");
  });
});
