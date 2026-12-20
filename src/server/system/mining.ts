// Mining on the system shard (Mine; shared/mining.ts the numbers): each mineable rock's health, the
// rocks broken now and when each comes back, and the pickups floating in space (entities of kind "SALVAGE") until a
// ship with room in its hold flies through them: a break's fragments, a kill's loot and a fallen captain's salvage
// all drift and are scooped the same way (`scatter`), the one fly-through pickup. The tap: the first pilot to hit a
// rock taps it, and lets go when none of their party flies within MINE.wingRange of it. Every pickup is owed at the
// fall to whoever it was owed then (shared/remains.ts): a full set of a break's fragments, and a roll of a kill's
// loot, to each pilot of the tapper's party within MINE.wingRange, that pilot's alone; a fallen captain's salvage
// to who their fall says. Nobody else is shown it, and it lasts REMAINS.ms. The shard owns the holds and who is
// paid; this owns the rocks, the pickups and their taps.
import { add, length, scale, type Vec3 } from "../../shared/flight";
import { fragmentDirections, MINE, SOL_MINEABLES, type Mineable } from "../../shared/mining";
import type { Entity } from "../../shared/protocol/entities";
import { inventoryRoom, stackLimit } from "../../shared/inventory";
import { REMAINS } from "../../shared/remains";
import { SPACE_RESPAWN, spaceRespawnRate } from "../../shared/space-respawn";
import { crossesBoundary, withinBoundary } from "../../shared/space-boundary";

/**
 * Salvage is found for its ships by where it lies: each ship's sweep this tick, grown by its reach, is entered in the
 * cubes SCOOP_CELL m wide that it touches, and a piece is tried only against the ships in its own cube. A ship whose
 * sweep touches more than SCOOP_CELLS cubes (placed far off within the tick) sends every piece back to trying them all.
 */
const SCOOP_CELL = 512, SCOOP_CELLS = 64;
const scoopCube = (metres: number): number => Math.floor(metres / SCOOP_CELL);
/** Each axis wraps at 2^17 cubes: far cubes may share a key (more ships tried, never fewer), neighbours never do. */
const scoopKey = (x: number, y: number, z: number): number => ((x & 0x1ffff) * 0x20000 + (y & 0x1ffff)) * 0x20000 + (z & 0x1ffff);
const NO_SHIPS: readonly MiningShip[] = [];

/**
 * A ship as mining sees it this tick: its pilot, swept position, scoop reach (metres: its captain's SCOOP) and that
 * captain's inventory, read only if it passes a pickup.
 */
interface MiningShip { id: string; pilotId: string; from: Vec3; to: Vec3; reach: number; inventory(): readonly ({ itemId: string; count: number } | null)[] }
/** A fragment taken: by which ship, what it was, and where it was collected. */
interface Scoop { shipId: string; itemId: string; fragmentId: string; position: Vec3; source: Mineable | null }

/**
 * How a scatter's pickups fly and who may take them: `shares`, whoever is owed them (null: anyone); a seam's glow; its
 * rock (whose XP it carries); the remains it lies round (a derelict's id: `remaining` counts what is left of it); how
 * long it lasts (REMAINS.ms unless `lifeMs`).
 */
interface Scatter { shares?: ReadonlySet<string> | null; seam?: boolean; source?: Mineable | null; remains?: string | null; lifeMs?: number }
interface Fragment {
  entity: Entity; itemId: string; velocity: Vec3; expiresAt: number; moving: boolean;
  shares: ReadonlySet<string> | null; source: Mineable | null; remains: string | null;
}

interface MiningHost {
  now(): number;
  /** Puts a fragment into open space or takes it out; its motion travels by replacement (interest.ts). */
  spawn(entity: Entity): void;
  despawn(id: string): void;
  /** The character's party, themselves included. */
  party(characterId: string): readonly string[];
  /** Those of `tapper`'s party piloting a ship within MINE.wingRange of `at`: each owed a set of a break's fragments. */
  pilots(tapper: string, at: Vec3): ReadonlySet<string>;
}

export class Mining {
  /** Rocks broken now. */
  readonly broken = new Set<string>();
  /** Whole rocks tapped: rock id → its tapper. */
  readonly taps = new Map<string, string>();
  /** Damaged rocks' health left (whole rocks are absent). */
  private readonly health = new Map<string, number>();
  /** Whole rocks shot: rock id → every pilot who has hit it, each owed its quest items when it breaks. */
  private readonly hitters = new Map<string, Set<string>>();
  /** Broken mineable → authored time remaining, weighted by its current nearby crowd. */
  private readonly returns = new Map<string, { remainingMs: number; checkedAt: number; rate: number }>();
  readonly fragments = new Map<string, Fragment>();
  private nextId = 1;

  constructor(private readonly host: MiningHost, private readonly rocks: ReadonlyMap<string, Mineable> = SOL_MINEABLES) {}

  rock(id: string): Mineable | null {
    return this.broken.has(id) ? null : this.rocks.get(id) ?? null;
  }
  /** Current partial damage, shared read-only with observers entering or returning to space interest. */
  damaged(): ReadonlyMap<string, number> {
    return this.health;
  }
  /** Whether `viewerId` may be shown pickup `id` at all (anything else: true). */
  shows(id: string, viewerId: string): boolean {
    const shares = this.fragments.get(id)?.shares;
    return !shares || shares.has(viewerId);
  }
  /** Pickups still floating round remains `remains` (a derelict's id). */
  remaining(remains: string): number {
    let n = 0;
    for (const f of this.fragments.values()) if (f.remains === remains) n++;
    return n;
  }
  /** What still floats round remains `remains`, and to whom it is owed (null: anyone), for a derelict that must outlast the shard. */
  salvageOf(remains: string): { items: string[]; shares: (string[] | null)[] } {
    const items: string[] = [], shares: (string[] | null)[] = [];
    for (const f of this.fragments.values()) if (f.remains === remains) {
      items.push(f.itemId);
      shares.push(f.shares ? [...f.shares] : null);
    }
    return { items, shares };
  }
  /**
 * Deals `amount` to rock `id` from pilot `by` (the first taps it): its health after, and whether it broke. A broken
 * rock's fragments spawn as a full set for each of `pilots` (the tapper's party's), owed to that pilot alone; untapped,
 * one set for anyone (`pilots` null). `hitters`: every pilot who hit it, owed its quest items as a kill's fighters
 * are. Null when it can't be hit.
 */
  damage(id: string, amount: number, by: string | null):
    { health: number; max: number; broke: boolean; pilots: ReadonlySet<string> | null; hitters: ReadonlySet<string> } | null {
    const rock = this.rock(id);
    if (!rock) return null;
    if (by !== null && !this.taps.has(id)) this.taps.set(id, by);
    const hitters = this.hitters.get(id) ?? new Set<string>();
    if (by !== null) this.hitters.set(id, hitters.add(by));
    const health = Math.max(0, (this.health.get(id) ?? rock.health) - amount);
    if (health > 0) {
      this.health.set(id, health);
      return { health, max: rock.health, broke: false, pilots: null, hitters };
    }
    const owner = this.taps.get(id) ?? null;
    this.taps.delete(id);
    this.health.delete(id);
    this.hitters.delete(id);
    this.broken.add(id);
    this.returns.set(id, { remainingMs: rock.respawnMs, checkedAt: this.host.now(), rate: 1 });
    const pilots = owner === null ? null : this.host.pilots(owner, rock.rock.position);
    const ore = Array<string>(rock.fragments).fill(rock.ore);
    for (const pilot of pilots ?? [null])
      this.scatter(rock.rock.position, rock.rock.radius * 0.5, ore, { seam: rock.seam, shares: pilot === null ? null : new Set([pilot]), source: rock });
    return { health: 0, max: rock.health, broke: true, pilots, hitters };
  }
  /**
   * Sets one pickup of each of `items` (item ids) drifting out from `center`, starting `offset` m out from it, taken as
   * `how` says (by default anyone's ore), lasting REMAINS.ms.
   */
  scatter(center: Vec3, offset: number, items: readonly string[], how: Scatter = {}) {
    const now = this.host.now(), count = items.length, seam = how.seam ?? false;
    const [low, high] = MINE.spread;
    const directions = fragmentDirections(count, (this.nextId * 0.618034) % 1);
    for (const [i, dir] of directions.entries()) {
      const id = `salvage-${this.nextId++}`, itemId = items[i]!;
      const speed = low + ((high - low) * ((i * 7) % count)) / Math.max(1, count - 1);
      const position = add(center, scale(dir, offset));
      const velocity = scale(dir, speed);
      const entity: Entity = {
        id, kind: "SALVAGE", name: itemId, asOf: now, salvage: { itemId, seam },
        motion: { position, velocity, orientation: [0, 0, 0, 1], acceleration: [0, 0, 0], angularVelocity: [...dir], locomotion: "AIRBORNE" },
      };
      this.fragments.set(id, { entity, itemId, velocity, expiresAt: now + (how.lifeMs ?? REMAINS.ms), moving: true,
        shares: how.shares ?? null, source: how.source ?? null, remains: how.remains ?? null });
      this.host.spawn(entity);
    }
  }

  /**
   * One tick: fragments drift with drag; a ship whose swept path passes within its scoop reach takes what it may carry
   * (the earliest ship in `ships` first); fragments past their life go; rock taps
   * with none of their party within MINE.wingRange let go; broken mineables advance their return timers with the
   * eligible crowd nearby, without waiting for ships or loot to leave. Returns the scoops, the ships that flew through
   * a fragment they may take but had no room for (`full`: the fragment stays floating), the mineables restored, and
   * whether any rock's tap let go.
   */
  tick(dt: number, ships: readonly MiningShip[], crowd: readonly Vec3[]):
    { scoops: Scoop[]; full: Set<string>; restored: string[]; untapped: boolean } {
    const now = this.host.now(), scoops: Scoop[] = [], full = new Set<string>();
    // Reserve each scoop in a private slot plan so simultaneous fragments never overfill a captain's inventory. A plan is
    // copied only for a ship that passes a pickup it may take: most ticks no ship does.
    const inventories = new Map<string, ({ itemId: string; count: number } | null)[]>();
    const plan = (s: MiningShip) => inventories.get(s.id)
      ?? inventories.set(s.id, s.inventory().map(stack => stack && { ...stack })).get(s.id)!;
    const parties = new Map<string, ReadonlySet<string>>();
    const partyOf = (owner: string) => parties.get(owner) ?? parties.set(owner, new Set(this.host.party(owner))).get(owner)!;
    const mayHave = (s: MiningShip, f: Fragment) => !f.shares || f.shares.has(s.pilotId);
    const near = (owner: string, at: Vec3) => ships.some(s => partyOf(owner).has(s.pilotId) && withinBoundary(s.to, at, 0, MINE.wingRange));
    let untapped = false;
    for (const [id, owner] of this.taps)
      if (!near(owner, this.rocks.get(id)!.rock.position)) {
        this.taps.delete(id);
        untapped = true;
      }
    // The ships that could pass each cube of space this tick, in `ships`' order; null when one of them swept too far to enter.
    let passing: Map<number, MiningShip[]> | null = new Map();
    for (const s of ships) {
      const [x0, y0, z0] = [0, 1, 2].map(i => scoopCube(Math.min(s.from[i]!, s.to[i]!) - s.reach)) as [number, number, number];
      const [x1, y1, z1] = [0, 1, 2].map(i => scoopCube(Math.max(s.from[i]!, s.to[i]!) + s.reach)) as [number, number, number];
      if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > SCOOP_CELLS) {
        passing = null;
        break;
      }
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++)
          for (let z = z0; z <= z1; z++) {
            const key = scoopKey(x, y, z), there = passing.get(key);
            if (there) there.push(s);
            else passing.set(key, [s]);
          }
    }
    for (const [id, f] of this.fragments) {
      if (now >= f.expiresAt) {
        this.fragments.delete(id);
        this.host.despawn(id);
        continue;
      }
      const at = f.entity.motion.position;
      // The earliest passing ship with rights and room takes it; any passing before it with rights and no room is full.
      let taker: MiningShip | undefined;
      for (const s of passing ? passing.get(scoopKey(scoopCube(at[0]), scoopCube(at[1]), scoopCube(at[2]))) ?? NO_SHIPS : ships) {
        if (!crossesBoundary(s.from, s.to, at, 0, s.reach) || !mayHave(s, f)) continue;
        if (inventoryRoom(plan(s), f.itemId) > 0) {
          taker = s;
          break;
        }
        full.add(s.id);
      }
      if (taker) {
        const slots = plan(taker);
        const partial = slots.find(stack => stack?.itemId === f.itemId && stack.count < stackLimit(f.itemId));
        if (partial) partial.count++;
        else slots[slots.indexOf(null)] = { itemId: f.itemId, count: 1 };
        scoops.push({ shipId: taker.id, itemId: f.itemId, fragmentId: id, position: at, source: f.source });
        this.fragments.delete(id);
        this.host.despawn(id);
        continue;
      }
      f.velocity = scale(f.velocity, Math.exp(-MINE.drag * dt));
      const speed = length(f.velocity);
      if (speed < 0.05 && !f.moving) continue;
      f.moving = speed >= 0.05;
      const position = add(at, scale(f.velocity, dt));
      f.entity.motion = { ...f.entity.motion, position, velocity: f.moving ? [...f.velocity] : [0, 0, 0] };
      f.entity.asOf = now;
    }
    const restored: string[] = [];
    for (const [id, timer] of this.returns) {
      const elapsed = now - timer.checkedAt;
      if (elapsed < Math.min(SPACE_RESPAWN.evalMs, timer.remainingMs / timer.rate)) continue;
      timer.rate = spaceRespawnRate(this.rocks.get(id)!.rock.position, crowd);
      timer.remainingMs -= elapsed * timer.rate;
      timer.checkedAt = now;
      if (timer.remainingMs > 0) continue;
      this.returns.delete(id);
      this.broken.delete(id);
      restored.push(id);
    }
    return { scoops, full, restored, untapped };
  }
}
