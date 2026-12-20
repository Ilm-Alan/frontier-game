// Pay Dirt, the arcade's digging game (content/arcade.ts PAY_DIRT): a prospector drills down through the Moon's dust to a
// buried strongbox and carries it back up to the lander, while feral diggers hunt along the tunnels. A digger is beaten by
// clipping the cable on and charging it until it bursts, or by a boulder dug loose over it. One run is three suits; each
// dig delivered starts a harder one, and the run's score picks how good a prize the shard rolls.
//
// The whole game is whole numbers stepped sixty times a second from a seed and the held keys, so the same keys always
// play the same run: the cabinet draws it (client/hud/paydirt.ts) and the shard plays the keys back to learn the score
// (server/system/arcade.ts), never taking the cabinet's word for it. Nothing here may use a fraction or a clock.

/** The field: tiles of 16 pixels, the top row the cabinet's readout, the next the Moon's surface, the rest ground. */
export const PD = {
  tile: 16, cols: 20, rows: 15, surface: 1, lander: 10,
  /** Ticks a second, and the most one run lasts (half an hour): the cabinet ends it there, and the shard plays back no more. */
  hz: 60, maxTicks: 108_000,
  suits: 3,
  /** A dig's air, in ticks: out of it, a suit is lost. */
  air: 90 * 60,
  cable: { reach: 48, speed: 4, pumps: 4, tap: 8, hold: 18, leak: 36 },
  boulder: { wobble: 50, crush: [1000, 2500, 4000, 6000] },
  box: { delivered: 2000, deeper: 500, clean: 3000 },
  /** Points a second of air left at the lander. */
  airBonus: 10,
  ready: 90, dying: 100, clear: 150,
} as const;

/** The keys a tick holds, as bits. */
export const KEY = { up: 1, down: 2, left: 4, right: 8, fire: 16 } as const;
export type Dir = 0 | 1 | 2 | 3 | 4;
const DX = [0, 0, 0, -1, 1] as const, DY = [0, -1, 1, 0, 0] as const, BACK = [0, 2, 1, 4, 3] as const;

/** What happened this tick, as bits: the cabinet's sounds and flashes. */
export const HAP = {
  dig: 1, ore: 2, cable: 4, pump: 8, pop: 16, wobble: 32, crush: 64, shatter: 128, lift: 256,
  deliver: 1024, lost: 2048, flame: 4096, ghost: 8192, over: 16384, ready: 32768, flee: 65536,
} as const;

export type EnemyKind = "MOLE" | "CUTTER";
export type EnemyState = "WALK" | "GHOST" | "FORM" | "CHARGED" | "AIM" | "FLAME" | "POP" | "CRUSHED" | "GONE";
export interface Enemy {
  kind: EnemyKind; state: EnemyState;
  x: number; y: number; dir: Dir; facing: 3 | 4;
  /** Where it began the dig: a lost suit sends it back. */
  homeX: number; homeY: number;
  /** Charge from the cable, 1 to the burst; ticks in its state; ticks it has had no way to the prospector. */
  charge: number; ticks: number; stuck: number; ghostAfter: number; cool: number;
  /** A flame's reach in tiles while it burns. */
  reach: number;
  fleeing: boolean;
}
export interface Boulder { x: number; y: number; state: "REST" | "WOBBLE" | "FALL" | "SHATTER" | "GONE"; ticks: number; fell: number; crushed: number }
export interface Prospector {
  x: number; y: number; dir: Dir; facing: Dir; digging: boolean; carrying: boolean;
  /** The cable out: how far, which way, and the digger it is clipped to (-1 none). */
  cable: { length: number; dir: Dir; on: number; wait: number } | null;
  fireHeld: boolean; cableCool: number;
}
export interface Strongbox { x: number; y: number; state: "BURIED" | "LOOSE" | "CARRIED" }

export interface PayDirt {
  seed: number; rng: number;
  tick: number; dig: number; score: number; suits: number; air: number;
  phase: "READY" | "PLAY" | "DYING" | "CLEAR" | "OVER"; phaseTicks: number;
  /** Per tile: dug open, which opens it to every dug tile beside it, as the drill clears its whole width; it holds ore. */
  dug: Uint8Array; ore: Uint8Array;
  prospector: Prospector; enemies: Enemy[]; boulders: Boulder[]; box: Strongbox;
  /** This tick's happenings (HAP), and the last points won with where, for the cabinet's floating number. */
  happened: number; won: { points: number; x: number; y: number; tick: number } | null;
}

const at = (col: number, row: number) => row * PD.cols + col;
const tileOf = (pixel: number) => (pixel + PD.tile / 2) >> 4;
const aligned = (thing: { x: number; y: number }) => (thing.x & 15) === 0 && (thing.y & 15) === 0;
const inField = (col: number, row: number) => col >= 0 && col < PD.cols && row >= PD.surface && row < PD.rows;

/** A whole-number generator (xorshift): the run's one source of chance, so the same seed digs the same ground. */
function roll(game: PayDirt, below: number): number {
  let x = game.rng | 0;
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  game.rng = x | 0;
  return (x >>> 0) % below;
}

/** A captain's own turn of the dice (`newPayDirt`'s `salt`), from their id. */
export const digSalt = (captain: string): number => digSeed(captain, 0);

/** The seed of `day`'s dig at a game: every captain digs the same ground that day, so a run teaches the next. */
export function digSeed(game: string, day: number): number {
  let h = 2166136261 ^ day;
  for (let i = 0; i < game.length; i++) h = Math.imul(h ^ game.charCodeAt(i), 16777619);
  return (h | 0) || 1;
}

/** Depth's worth: the band a row lies in, 0 the dust under the surface to 3 the ice at the bottom. */
export const stratum = (row: number): 0 | 1 | 2 | 3 => row <= 4 ? 0 : row <= 8 ? 1 : row <= 11 ? 2 : 3;
const ORE_POINTS = [50, 100, 150, 250] as const, POP_POINTS = [200, 300, 400, 500] as const;

/** Whether a tunnel runs between two neighbouring tiles: both are dug, since the drill leaves no wall between them. */
function joined(game: PayDirt, col: number, row: number, dir: Dir): boolean {
  const toCol = col + DX[dir], toRow = row + DY[dir];
  return inField(col, row) && inField(toCol, toRow) && game.dug[at(col, row)] === 1 && game.dug[at(toCol, toRow)] === 1;
}
const boulderAt = (game: PayDirt, col: number, row: number) =>
  game.boulders.some(b => (b.state === "REST" || b.state === "WOBBLE") && b.x === col * PD.tile && b.y === row * PD.tile);

/**
 * A new run from `seed`, standing ready at its first dig. The first dig's ground is the seed's alone; the dice after it
 * are turned by `salt`, a captain's own, so one captain's recording does not play back as another's run.
 */
export function newPayDirt(seed: number, salt = 0): PayDirt {
  const tiles = PD.cols * PD.rows;
  const game: PayDirt = {
    seed, rng: seed | 0 || 1, tick: 0, dig: 0, score: 0, suits: PD.suits, air: PD.air, phase: "READY", phaseTicks: 0,
    dug: new Uint8Array(tiles), ore: new Uint8Array(tiles),
    prospector: { x: 0, y: 0, dir: 0, facing: 2, digging: false, carrying: false, cable: null, fireHeld: false, cableCool: 0 },
    enemies: [], boulders: [], box: { x: 0, y: 0, state: "BURIED" }, happened: 0, won: null,
  };
  layDig(game);
  game.rng = (game.rng ^ salt) | 0 || 1;
  return game;
}

/** Lays the next dig's ground: the surface, the lander's shaft, the diggers' pockets, boulders, ore and the strongbox. */
function layDig(game: PayDirt) {
  game.dig++;
  game.dug.fill(0); game.ore.fill(0);
  const taken = new Uint8Array(PD.cols * PD.rows);
  for (let col = 0; col < PD.cols; col++) game.dug[at(col, PD.surface)] = 1;
  // The lander's own shaft, three tiles down: the first seconds are a choice of which way, never a wait.
  for (let row = PD.surface + 1; row <= PD.surface + 3; row++) game.dug[at(PD.lander, row)] = 1;
  for (let row = PD.surface; row <= PD.surface + 4; row++) for (let col = PD.lander - 1; col <= PD.lander + 1; col++) taken[at(col, row)] = 1;

  // The strongbox lies in the bottom row, far out to one side.
  const boxCol = roll(game, 2) ? 1 + roll(game, 5) : PD.cols - 2 - roll(game, 5);
  game.box = { x: boxCol * PD.tile, y: (PD.rows - 1) * PD.tile, state: "BURIED" };
  taken[at(boxCol, PD.rows - 1)] = 1;

  const free = (col: number, row: number) => inField(col, row) && row > PD.surface && !taken[at(col, row)];
  const count = Math.min(3 + game.dig, 8), cutters = Math.min(1 + ((game.dig - 1) >> 1), 3);
  game.enemies = [];
  for (let i = 0; i < count; i++) {
    // A pocket is three tiles of tunnel, along or down, with clear ground round it.
    for (let attempt = 0; attempt < 200; attempt++) {
      const down = roll(game, 3) === 0, col = 1 + roll(game, PD.cols - (down ? 2 : 4)), row = 4 + roll(game, PD.rows - (down ? 7 : 5));
      const cells: [number, number][] = [0, 1, 2].map(k => down ? [col, row + k] : [col + k, row]);
      let clear = true;
      for (const [c, r] of cells) for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (!free(c + dc, r + dr) && inField(c + dc, r + dr)) clear = false;
      if (!clear || cells.some(([c, r]) => !inField(c, r))) continue;
      for (const [c, r] of cells) game.dug[at(c, r)] = 1;
      for (const [c, r] of cells) for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (inField(c + dc, r + dr)) taken[at(c + dc, r + dr)] = 1;
      const [c, r] = cells[1]!;
      game.enemies.push({
        kind: i < cutters ? "CUTTER" : "MOLE", state: "WALK", x: c * PD.tile, y: r * PD.tile, dir: 0, facing: 4,
        homeX: c * PD.tile, homeY: r * PD.tile, charge: 0, ticks: 0, stuck: 0, ghostAfter: 240 + roll(game, 240), cool: 120 + roll(game, 180), reach: 0, fleeing: false,
      });
      break;
    }
  }
  game.boulders = [];
  for (let i = 0; i < Math.min(3 + game.dig, 6); i++) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const col = 1 + roll(game, PD.cols - 2), row = 3 + roll(game, 8);
      if (!free(col, row) || !free(col, row + 1) || !free(col, row - 1)) continue;
      game.boulders.push({ x: col * PD.tile, y: row * PD.tile, state: "REST", ticks: 0, fell: 0, crushed: 0 });
      taken[at(col, row)] = 1; taken[at(col, row + 1)] = 1; taken[at(col, row - 1)] = 1;
      break;
    }
  }
  // Ore lies deeper more often than not: two rolls and the lower row wins.
  for (let i = 0; i < 14; i++) {
    for (let attempt = 0; attempt < 50; attempt++) {
      const col = roll(game, PD.cols), row = Math.max(2 + roll(game, PD.rows - 2), 2 + roll(game, PD.rows - 2));
      if (!free(col, row) || game.dug[at(col, row)] || game.ore[at(col, row)]) continue;
      game.ore[at(col, row)] = 1;
      break;
    }
  }
  const p = game.prospector;
  Object.assign(p, { x: PD.lander * PD.tile, y: PD.surface * PD.tile, dir: 0, facing: 2, digging: false, carrying: false, cable: null, cableCool: 0 });
  game.air = PD.air;
  game.phase = "READY";
  game.phaseTicks = 0;
  game.happened |= HAP.ready;
}

function win(game: PayDirt, points: number, x: number, y: number) {
  game.score += points;
  game.won = { points, x, y, tick: game.tick };
}

/** Whether two 16-pixel things overlap by more than `slack` pixels each way. */
const touching = (a: { x: number; y: number }, b: { x: number; y: number }, slack: number) => Math.abs(a.x - b.x) < PD.tile - slack && Math.abs(a.y - b.y) < PD.tile - slack;

/** One tick with `keys` held (KEY bits). */
export function stepPayDirt(game: PayDirt, keys: number) {
  game.happened = 0;
  if (game.phase === "OVER") return;
  if (game.tick >= PD.maxTicks) { game.phase = "OVER"; game.happened |= HAP.over; return; }
  game.tick++;
  game.phaseTicks++;
  if (game.phase === "READY") { if (game.phaseTicks >= PD.ready) { game.phase = "PLAY"; game.phaseTicks = 0; } return; }
  if (game.phase === "CLEAR") { if (game.phaseTicks >= PD.clear) layDig(game); return; }
  if (game.phase === "DYING") {
    if (game.phaseTicks < PD.dying) return;
    if (game.suits <= 0) { game.phase = "OVER"; game.happened |= HAP.over; return; }
    // The next suit steps out of the lander; the diggers go home, and the ground stays as it was dug.
    const p = game.prospector;
    Object.assign(p, { x: PD.lander * PD.tile, y: PD.surface * PD.tile, dir: 0, facing: 2, digging: false, cable: null, cableCool: 0 });
    for (const enemy of game.enemies) if (enemy.state !== "GONE" && enemy.state !== "POP" && enemy.state !== "CRUSHED")
      Object.assign(enemy, { state: "WALK", x: enemy.homeX, y: enemy.homeY, dir: 0, charge: 0, ticks: 0, stuck: 0, reach: 0 });
    game.air = PD.air;
    game.phase = "READY"; game.phaseTicks = 0; game.happened |= HAP.ready;
    return;
  }
  moveProspector(game, keys);
  workCable(game, keys);
  for (let i = 0; i < game.enemies.length; i++) moveEnemy(game, game.enemies[i]!, i);
  for (const boulder of game.boulders) moveBoulder(game, boulder);
  carryBox(game);
  if (game.phase !== "PLAY") return;
  if (--game.air <= 0) return lose(game);
  const p = game.prospector;
  for (const enemy of game.enemies) {
    if ((enemy.state === "WALK" || enemy.state === "AIM" || enemy.state === "FLAME") && touching(enemy, p, 6)) return lose(game);
    if (enemy.state === "FLAME") for (let k = 1; k <= enemy.reach; k++)
      if (touching({ x: enemy.x + (enemy.facing === 4 ? k : -k) * PD.tile, y: enemy.y }, p, 5)) return lose(game);
  }
}

function lose(game: PayDirt) {
  const p = game.prospector;
  if (p.carrying) { p.carrying = false; game.box = { x: tileOf(p.x) * PD.tile, y: tileOf(p.y) * PD.tile, state: "LOOSE" }; }
  p.cable = null;
  game.suits--;
  game.phase = "DYING"; game.phaseTicks = 0; game.happened |= HAP.lost;
}

function moveProspector(game: PayDirt, keys: number) {
  const p = game.prospector;
  let want: Dir = 0;
  const vertical: Dir = keys & KEY.up ? 1 : keys & KEY.down ? 2 : 0, level: Dir = keys & KEY.left ? 3 : keys & KEY.right ? 4 : 0;
  // Two keys held: the turn is the one across the way he is going, as a stick pushed into a corner turns at it.
  want = vertical && level ? (p.dir === 1 || p.dir === 2 ? level : vertical) : (vertical || level) as Dir;
  if (p.cable) {
    // The cable holds him where he stands; a step lets go of it.
    if (!want) return;
    if (p.cable.on >= 0) game.enemies[p.cable.on]!.ticks = 0;
    p.cable = null;
    p.cableCool = 6;
  }
  if (!want) { p.dir = 0; return; }
  // A suit drills slower than it walks, and slower again with the strongbox in its arms.
  const slow = p.digging ? (p.carrying ? 2 : 3) : p.carrying ? 4 : 0;
  if (slow && game.tick % slow === 0) return;
  if (aligned(p)) {
    const col = p.x >> 4, row = p.y >> 4, toCol = col + DX[want], toRow = row + DY[want];
    p.facing = want;
    if (!inField(toCol, toRow) || boulderAt(game, toCol, toRow)) { p.dir = 0; return; }
    p.digging = !game.dug[at(toCol, toRow)];
    if (p.digging) { game.dug[at(toCol, toRow)] = 1; game.happened |= HAP.dig; }
    p.dir = want;
  } else if ((p.x & 15) ? want === 3 || want === 4 : want === 1 || want === 2) {
    p.dir = want;
    p.facing = want;
  } else if (!p.dir) {
    // Stopped between two tiles with a key across the tunnel: on to the nearer tile, where the turn is.
    const along: Dir = (p.x & 15) ? ((p.x & 15) < 8 ? 3 : 4) : ((p.y & 15) < 8 ? 1 : 2);
    p.dir = along;
  }
  p.x += DX[p.dir];
  p.y += DY[p.dir];
  if (!aligned(p)) return;
  p.digging = false;
  const tile = at(p.x >> 4, p.y >> 4);
  if (game.ore[tile]) {
    game.ore[tile] = 0;
    win(game, ORE_POINTS[stratum(p.y >> 4)], p.x, p.y);
    game.happened |= HAP.ore;
  }
}

function workCable(game: PayDirt, keys: number) {
  const p = game.prospector, fire = (keys & KEY.fire) !== 0, pressed = fire && !p.fireHeld;
  p.fireHeld = fire;
  if (p.cableCool > 0) p.cableCool--;
  // The strongbox stays in his arms: the key works the cable as ever, and only a lost suit lets go of the box.
  const cable = p.cable;
  if (!cable) {
    if (pressed && p.cableCool === 0 && p.facing) { p.cable = { length: 0, dir: p.facing, on: -1, wait: 0 }; p.dir = 0; game.happened |= HAP.cable; }
    return;
  }
  if (cable.on >= 0) {
    const enemy = game.enemies[cable.on]!;
    if (enemy.state !== "CHARGED") { p.cable = null; return; }
    if (cable.wait > 0) cable.wait--;
    // A tap charges as fast as the thumb; a held key charges on its own, slower.
    if ((pressed && cable.wait <= PD.cable.hold - PD.cable.tap) || (fire && cable.wait === 0)) {
      cable.wait = PD.cable.hold;
      enemy.ticks = 0;
      game.happened |= HAP.pump;
      if (++enemy.charge >= PD.cable.pumps) {
        // A cutter burst from the side, along its own tunnel, pays double: it is the way its flame points.
        const points = POP_POINTS[stratum(tileOf(enemy.y))] * (enemy.kind === "CUTTER" && (cable.dir === 3 || cable.dir === 4) ? 2 : 1);
        win(game, points, enemy.x, enemy.y);
        enemy.state = "POP"; enemy.ticks = 0;
        game.happened |= HAP.pop;
        p.cable = null;
        p.cableCool = 10;
      }
    }
    return;
  }
  // The cable runs out along the tunnel and stops at the first ground or the first digger.
  for (let step = 0; step < PD.cable.speed; step++) {
    const fromX = p.x + 8 + DX[cable.dir] * cable.length, fromY = p.y + 8 + DY[cable.dir] * cable.length;
    const tipX = fromX + DX[cable.dir], tipY = fromY + DY[cable.dir];
    const col = fromX >> 4, row = fromY >> 4, toCol = tipX >> 4, toRow = tipY >> 4;
    if ((col !== toCol || row !== toRow) && !joined(game, col, row, cable.dir)) { p.cable = null; p.cableCool = 10; return; }
    cable.length++;
    // A digger still coming up out of the ground can be caught too: seeing it form and getting the cable on it is the answer to it.
    const hit = game.enemies.findIndex(enemy => (enemy.state === "WALK" || enemy.state === "FORM" || enemy.state === "AIM" || enemy.state === "FLAME" || enemy.state === "CHARGED")
      && tipX >= enemy.x + 1 && tipX < enemy.x + 15 && tipY >= enemy.y + 1 && tipY < enemy.y + 15);
    if (hit >= 0) {
      const enemy = game.enemies[hit]!;
      cable.on = hit;
      cable.wait = PD.cable.hold;
      enemy.state = "CHARGED"; enemy.charge = Math.max(1, enemy.charge); enemy.ticks = 0; enemy.dir = 0; enemy.reach = 0;
      game.happened |= HAP.pump;
      return;
    }
    if (cable.length >= PD.cable.reach) { p.cable = null; p.cableCool = 10; return; }
  }
}

/** The first step of the shortest tunnel way from one tile to another, or 0 with none; boulders bar it. */
function wayTo(game: PayDirt, fromCol: number, fromRow: number, toCol: number, toRow: number): Dir {
  if (fromCol === toCol && fromRow === toRow) return 0;
  const first = new Uint8Array(PD.cols * PD.rows), queue = [at(fromCol, fromRow)];
  first[at(fromCol, fromRow)] = 9;
  for (let head = 0; head < queue.length; head++) {
    const tile = queue[head]!, col = tile % PD.cols, row = (tile / PD.cols) | 0;
    for (let dir = 1 as Dir; dir <= 4; dir++) {
      const nextCol = col + DX[dir], nextRow = row + DY[dir];
      if (!joined(game, col, row, dir) || first[at(nextCol, nextRow)] || boulderAt(game, nextCol, nextRow)) continue;
      first[at(nextCol, nextRow)] = head === 0 ? dir : first[tile]!;
      if (nextCol === toCol && nextRow === toRow) return first[at(nextCol, nextRow)] as Dir;
      queue.push(at(nextCol, nextRow));
    }
  }
  return 0;
}

/** Ticks out of every `of` a digger rests: they quicken dig by dig. */
const enemyRest = (game: PayDirt) => Math.min(3 + game.dig, 9);

function moveEnemy(game: PayDirt, enemy: Enemy, index: number) {
  const p = game.prospector;
  enemy.ticks++;
  if (enemy.cool > 0) enemy.cool--;
  switch (enemy.state) {
    case "GONE": return;
    case "POP": case "CRUSHED": if (enemy.ticks >= 30) enemy.state = "GONE"; return;
    case "CHARGED":

      if (p.cable?.on === index) return;
      if (enemy.ticks >= PD.cable.leak) { enemy.ticks = 0; if (--enemy.charge <= 0) { enemy.charge = 0; enemy.state = "WALK"; } }
      return;
    case "FORM": if (enemy.ticks >= 24) { enemy.state = "WALK"; enemy.ticks = 0; enemy.stuck = 0; } return;
    case "AIM":
      if (enemy.ticks >= 24) { enemy.state = "FLAME"; enemy.ticks = 0; enemy.reach = 0; game.happened |= HAP.flame; }
      return;
    case "FLAME": {
      // The flame runs out a tile at a time along the tunnel, then dies.
      const want = Math.min(3, 1 + ((enemy.ticks / 10) | 0)), col = enemy.x >> 4, row = enemy.y >> 4;
      let reach = 0;
      while (reach < want && joined(game, col + (enemy.facing === 4 ? reach : -reach), row, enemy.facing)) reach++;
      enemy.reach = reach;
      if (enemy.ticks >= 40) { enemy.state = "WALK"; enemy.ticks = 0; enemy.reach = 0; enemy.cool = 150 + roll(game, 210); }
      return;
    }
  }
  const alive = game.enemies.filter(other => other.state !== "GONE" && other.state !== "POP" && other.state !== "CRUSHED").length;
  // The last digger loses its nerve and runs for the surface and off the field's edge.
  if (alive === 1 && !enemy.fleeing && game.phaseTicks > 300 && game.enemies.length > 1) { enemy.fleeing = true; game.happened |= HAP.flee; }
  if (enemy.state === "GHOST") {
    if (game.tick % 2) return;
    if (aligned(enemy)) {
      const col = enemy.x >> 4, row = enemy.y >> 4;
      if (enemy.ticks >= 60 && game.dug[at(col, row)] && !boulderAt(game, col, row)) { enemy.state = "FORM"; enemy.ticks = 0; enemy.dir = 0; return; }
      const dx = tileOf(p.x) - col, dy = tileOf(p.y) - row;
      enemy.dir = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 4 : dx < 0 ? 3 : 0) : dy > 0 ? 2 : 1;
      if (!enemy.dir || !inField(col + DX[enemy.dir], row + DY[enemy.dir])) { enemy.dir = 0; return; }
    }
    enemy.x += DX[enemy.dir]; enemy.y += DY[enemy.dir];
    return;
  }
  // WALK.
  if (!enemy.fleeing && game.tick % enemyRest(game) === 0) return;
  if (aligned(enemy)) {
    const col = enemy.x >> 4, row = enemy.y >> 4;
    if (enemy.fleeing) {
      if (row === PD.surface) { if (col === 0) { enemy.state = "GONE"; return; } enemy.dir = 3; }
      else {
        let best: Dir = 0;
        for (let c = 0; c < PD.cols && !best; c++) best = wayTo(game, col, row, c, PD.surface);
        if (!best) { enemy.state = "GHOST"; enemy.ticks = 0; game.happened |= HAP.ghost; return; }
        enemy.dir = best;
      }
    } else {
      const playerCol = tileOf(p.x), playerRow = tileOf(p.y);
      // A cutter level with the prospector down a clear tunnel stops and lights its torch.
      if (enemy.kind === "CUTTER" && enemy.cool === 0 && row === playerRow && col !== playerCol && Math.abs(col - playerCol) <= 3) {
        const toward: 3 | 4 = playerCol > col ? 4 : 3;
        let clear = true;
        for (let c = col; c !== playerCol; c += DX[toward]) if (!joined(game, c, row, toward)) clear = false;
        if (clear) { enemy.state = "AIM"; enemy.ticks = 0; enemy.facing = toward; enemy.dir = 0; return; }
      }
      let way = wayTo(game, col, row, playerCol, playerRow);
      if (way) enemy.stuck = 0;
      else {
        // No tunnel reaches him: it paces its own, and after a while sinks into the ground to swim across.
        const open = ([1, 2, 3, 4] as Dir[]).filter(dir => joined(game, col, row, dir) && !boulderAt(game, col + DX[dir], row + DY[dir]));
        const onward = open.filter(dir => dir !== BACK[enemy.dir]);
        way = (onward.length ? onward[roll(game, onward.length)] : open[0]) ?? 0;
        if (enemy.stuck >= enemy.ghostAfter) { enemy.state = "GHOST"; enemy.ticks = 0; enemy.stuck = 0; enemy.ghostAfter = 240 + roll(game, 240); game.happened |= HAP.ghost; return; }
      }
      enemy.dir = way;
    }
    if (enemy.dir === 3 || enemy.dir === 4) enemy.facing = enemy.dir;
  }
  enemy.stuck++;
  enemy.x += DX[enemy.dir]; enemy.y += DY[enemy.dir];
}

function moveBoulder(game: PayDirt, boulder: Boulder) {
  const p = game.prospector, col = boulder.x >> 4, row = boulder.y >> 4;
  boulder.ticks++;
  switch (boulder.state) {
    case "GONE": return;
    case "SHATTER": if (boulder.ticks >= 24) boulder.state = "GONE"; return;
    case "REST":
      // Dug out from under, it waits for the prospector to step clear, then starts to go.
      if (row + 1 < PD.rows && game.dug[at(col, row + 1)] && !touching({ x: boulder.x, y: boulder.y + PD.tile }, p, 2)) {
        boulder.state = "WOBBLE"; boulder.ticks = 0; game.happened |= HAP.wobble;
      }
      return;
    case "WOBBLE":
      if (boulder.ticks < PD.boulder.wobble) return;
      boulder.state = "FALL"; boulder.ticks = 0; boulder.fell = 0; boulder.crushed = 0;
      game.dug[at(col, row)] = 1;
      return;
  }
  // FALL: the Moon lets it down slowly, two pixels in three ticks, so there is time to bait a digger under it.
  if (game.tick % 3 === 0) return;
  if (aligned(boulder) && (row + 1 >= PD.rows || !game.dug[at(col, row + 1)] || boulderAt(game, col, row + 1))) {
    if (boulder.crushed) win(game, PD.boulder.crush[Math.min(boulder.crushed, PD.boulder.crush.length) - 1]!, boulder.x, boulder.y);
    boulder.state = "SHATTER"; boulder.ticks = 0; game.happened |= HAP.shatter;
    return;
  }
  boulder.y++;
  boulder.fell++;
  for (const enemy of game.enemies) {
    if (enemy.state === "GONE" || enemy.state === "POP" || enemy.state === "CRUSHED" || enemy.state === "GHOST" || !touching(enemy, boulder, 4)) continue;
    if (p.cable && game.enemies[p.cable.on] === enemy) p.cable = null;
    enemy.state = "CRUSHED"; enemy.ticks = 0;
    boulder.crushed++;
    game.happened |= HAP.crush;
  }
  if (game.phase === "PLAY" && touching(p, boulder, 5)) lose(game);
}

function carryBox(game: PayDirt) {
  const p = game.prospector, box = game.box;
  if (game.phase !== "PLAY") return;
  if (p.carrying) {
    // Home anywhere on the surface under the lander, from its shaft at the left to its right leg, as the screen draws it
    // (shared/paydirt-screen.ts): walked in along the dust or come up the shaft, he is home as he reaches it.
    if (p.y === PD.surface * PD.tile && p.x >= PD.lander * PD.tile && p.x <= (PD.lander + 2) * PD.tile) {
      // Home: the dig is done. What air is left pays, and a dig with no digger left alive pays most.
      const clean = game.enemies.every(enemy => enemy.state === "POP" || enemy.state === "CRUSHED" || (enemy.state === "GONE" && !enemy.fleeing));
      win(game, PD.box.delivered + PD.box.deeper * (game.dig - 1) + ((game.air / PD.hz) | 0) * PD.airBonus + (clean ? PD.box.clean : 0), p.x, p.y);
      p.carrying = false;
      p.cable = null;
      game.phase = "CLEAR"; game.phaseTicks = 0; game.happened |= HAP.deliver;
    }
    return;
  }
  if (aligned(p) && p.x === box.x && p.y === box.y) {
    p.carrying = true;
    p.cable = null;
    box.state = "CARRIED";
    game.happened |= HAP.lift;
  }
}

/**
 * A run's keys as the cabinet records them: pairs of ticks since the last change and the keys then held (KEY bits),
 * and the ticks the run lasted. The shard plays them back (playBack) for the score.
 */
export interface PayDirtKeys { ticks: number; changes: readonly number[] }

/**
 * The most key changes a run may hold, which keeps a recording inside one message (64 KB): five a second for the
 * longest run. Past it the cabinet holds the last keys to the run's end.
 */
export const PAYDIRT_CHANGES = 8_000;

/** Whether `keys` is a recording the shard will play: whole numbers in range and no longer than a run may last. */
export function validKeys(keys: unknown): keys is PayDirtKeys {
  const k = keys as PayDirtKeys;
  if (!k || typeof k !== "object" || !Number.isInteger(k.ticks) || k.ticks < 0 || k.ticks > PD.maxTicks) return false;
  if (!Array.isArray(k.changes) || k.changes.length % 2 || k.changes.length > PAYDIRT_CHANGES * 2) return false;
  return k.changes.every((value, i) => Number.isInteger(value) && value >= 0 && (i % 2 ? value < 32 : value <= PD.maxTicks));
}

/** The strongboxes a run has brought home: the digs behind it, and this one once its box is in. */
export const boxesHome = (game: PayDirt): number => game.dig - 1 + (game.phase === "CLEAR" ? 1 : 0);

/** Plays `keys` from `seed` under `salt` and returns the run as it ended: its score and how far it got. */
export function playBack(seed: number, keys: PayDirtKeys, salt = 0): PayDirt {
  const game = newPayDirt(seed, salt);
  let held = 0, next = 0, due = keys.changes.length ? keys.changes[0]! : Infinity;
  for (let tick = 0; tick < keys.ticks && game.phase !== "OVER"; tick++) {
    while (tick >= due) {
      held = keys.changes[next + 1]!;
      next += 2;
      due = next < keys.changes.length ? due + keys.changes[next]! : Infinity;
    }
    stepPayDirt(game, held);
  }
  return game;
}

/** Records the keys of a run as it is played, for `playBack`. */
export function recordKeys() {
  const changes: number[] = [];
  let held = 0, last = 0, ticks = 0;
  return {
    /** Takes the keys held for the tick about to be stepped, and returns the keys to step it with: those recorded. */
    tick(keys: number): number {
      if (keys !== held && changes.length < PAYDIRT_CHANGES * 2) { changes.push(ticks - last, keys); held = keys; last = ticks; }
      ticks++;
      return held;
    },
    keys: (): PayDirtKeys => ({ ticks, changes }),
  };
}
