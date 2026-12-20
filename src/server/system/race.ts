// Races on the system shard (Race; shared/race.ts): each pilot's armed race, its gates crossed in
// order by the ship's swept segment each tick (sub-tick timing), the finish against the character's best (their race
// records, character/race-records.ts), every completion's authored pay and once-only credit/XP medal milestones; a
// wingmate's finish told to the party in range. The shard checks where a race may start and calls `tick` with every
// piloted ship's segment this tick.
import type { SqlDatabase } from "../persistence/types";
import type { Vec3 } from "../../shared/flight";
import { add, distance, scale, sub } from "../../shared/flight";
import type { RaceEndReason, RaceRun } from "../../shared/protocol/race";
import { gateCrossing, medalOf, raceGates, SOL_RACES, type Gate, type Race } from "../../shared/race";
import { RACE, raceBeaconPosition } from "../../shared/race-rules";
import { SOL, type StarSystem } from "../../shared/space";
import { withinBoundary } from "../../shared/space-boundary";
import { clearRaceRecord, markRacePaid, raceRecord, raceRecords, setRaceBest, type RaceRecord } from "../character/race-records";

export interface RacesEnv {
  db: SqlDatabase;
  send(characterId: string, op: string, d: unknown): void;
  /** Awards `xp`; answers what it actually paid (none past the level cap). */
  xp(characterId: string, xp: number): number;
  credit(characterId: string, credits: number, raceId: string): void;
  /** The others who hear of the character's finish (their party within range of them). */
  witnesses(characterId: string): readonly string[];
  /** Quest credit and character flush after the race has paid XP and credits; `ms` the finish time. */
  finished(characterId: string, raceId: string, ms: number): void;
}
/**
 * A piloted ship this tick: its pilot, from where to where it flew between server ms `fromAt` and `toAt` (the times its
 * authoritative states describe), and whether it flew manually rather than travelling in Warp.
 */
export interface RaceMover { characterId: string; name: string; from: Vec3; to: Vec3; fromAt: number; toAt: number; flying: boolean }
interface Run { race: Race; gates: Gate[]; gate: number; startedAt: number | null; armedAt: number; splits: number[] }

export class Races {
  private readonly runs = new Map<string, Run>();
  private readonly gates = new Map<string, Gate[]>();
  private readonly beacons = new Map<string, Vec3>();

  constructor(private readonly env: RacesEnv, readonly races: ReadonlyMap<string, Race> = SOL_RACES, system: StarSystem = SOL) {
    for (const race of races.values()) {
      const gates = raceGates(race, system);
      this.gates.set(race.id, gates);
      this.beacons.set(race.id, raceBeaconPosition(gates[0]!.position, gates[1]!.position, race.level));
    }
  }
  gatesOf(raceId: string): Gate[] | null {
    return this.gates.get(raceId) ?? null;
  }
  beaconOf(raceId: string): Vec3 | null {
    return this.beacons.get(raceId) ?? null;
  }
  run(characterId: string): RaceRun | null {
    const run = this.runs.get(characterId);
    return run ? { raceId: run.race.id, gate: run.gate, startedAt: run.startedAt } : null;
  }
  /** The character's best time (ms) on every course they have finished. */
  bests(characterId: string): Record<string, number> {
    return Object.fromEntries(raceRecords(this.env.db, characterId).map(r => [r.race_id, r.ms]));
  }
  /**
 * Arms a race until the first ring crossing; the dev fixture can start at a later gate with `elapsed` ms on the clock.
 */
  arm(characterId: string, raceId: string, now: number, gate = 0, elapsed = 0) {
    const race = this.races.get(raceId)!;
    const run: Run = { race, gates: this.gates.get(raceId)!, gate, startedAt: gate > 0 ? now - elapsed : null, armedAt: now, splits: [] };
    this.runs.set(characterId, run);
    this.env.send(characterId, "race_armed", { raceId, gate, startedAt: run.startedAt, best: raceRecord(this.env.db, characterId, raceId)?.ms ?? null });
  }
  /** Ends the character's race unpaid, telling them why; false when they had none. */
  end(characterId: string, reason: RaceEndReason): boolean {
    const run = this.runs.get(characterId);
    if (!run) return false;
    this.runs.delete(characterId);
    this.env.send(characterId, "race_ended", { raceId: run.race.id, reason });
    return true;
  }
  /** Forgets the character's race without a word (they left the shard). */
  drop(characterId: string) {
    this.runs.delete(characterId);
  }
  /**
 * Sets (or clears, with every reward it paid) the character's best on a course: the dev op. Its splits are `ms` by
 * each gate's share of the course's length (gate to gate), so later runs get splits against it.
 */
  setBest(characterId: string, raceId: string, ms: number | null) {
    if (ms === null) return clearRaceRecord(this.env.db, characterId, raceId);
    const gates = this.gates.get(raceId)!, along = [0];
    for (let i = 1; i < gates.length; i++) along.push(along[i - 1]! + distance(gates[i - 1]!.position, gates[i]!.position));
    setRaceBest(this.env.db, characterId, raceId, Math.round(ms), along.map(d => Math.round(ms * d / along.at(-1)!)));
  }

  /**
 * One tick ending at server ms `now`: each racer's gates crossed along their ship's segment (several in a tick when a
 * fast ship passes them all), timed along it; a race left for Warp, flown away from (beyond
 * RACE.leaveReach of every gate, armed or running) or timed out ended.
 */
  tick(now: number, movers: readonly RaceMover[]) {
    for (const mover of movers) {
      const run = this.runs.get(mover.characterId);
      if (!run) continue;
      if (!mover.flying) {
        this.end(mover.characterId, "FLIGHT_PATH");
        continue;
      }
      // Each crossing leaves the rest of the segment for the next gate.
      let from = mover.from, done = 0;
      while (run.gate < run.gates.length) {
        const f = gateCrossing(run.gates[run.gate]!, from, mover.to);
        if (f === null) break;
        done += (1 - done) * f;
        from = add(mover.from, scale(sub(mover.to, mover.from), done));
        const at = mover.fromAt + done * (mover.toAt - mover.fromAt);
        // Activation may arrive between ticks, after this sweep already passed the first ring.
        if (at < run.armedAt) break;
        if (this.cross(mover, run, at)) break;
      }
      if (this.runs.get(mover.characterId) === run && !run.gates.some(gate => withinBoundary(mover.to, gate.position, 0, RACE.leaveReach)))
        this.end(mover.characterId, "LEFT");
    }
    for (const [characterId, run] of this.runs) if (now - run.armedAt >= RACE.timeoutMs) this.end(characterId, "TIMEOUT");
  }
  /** The racer crossed their next gate at server ms `t`; true when it was the finish. */
  private cross(mover: RaceMover, run: Run, t: number): boolean {
    if (t - run.armedAt >= RACE.timeoutMs) {
      this.end(mover.characterId, "TIMEOUT");
      return true;
    }
    const index = run.gate++, raceId = run.race.id;
    if (run.startedAt === null) run.startedAt = t;
    const at = index === 0 ? null : Math.round(t - run.startedAt);
    run.splits[index] = at ?? 0;
    const row = raceRecord(this.env.db, mover.characterId, raceId);
    // A best flown from a later gate (the dev op) has no time at the gates before it (null in its JSON).
    const bestSplit = row ? (JSON.parse(row.splits) as (number | null)[])[index] ?? null : null;
    this.env.send(mover.characterId, "race_gate", { raceId, index, at, split: at === null || bestSplit === null ? null : at - bestSplit });
    if (run.gate < run.gates.length) return false;
    this.runs.delete(mover.characterId);
    this.finish(mover, run, at!, row);
    return true;
  }
  private finish(mover: RaceMover, run: Run, ms: number, row: RaceRecord | null) {
    const { db } = this.env, race = run.race, id = mover.characterId;
    if (!row || ms < row.ms) setRaceBest(db, id, race.id, ms, run.splits);
    const medal = medalOf(race, ms);
    let bonusCredits = 0, bonusXp = 0;
    for (const earned of ["bronze", "silver", "gold"] as const) {
      if (!medal || (earned === "silver" && medal === "BRONZE") || (earned === "gold" && medal !== "GOLD")) continue;
      const payment = `${earned}_paid` as const;
      if (row?.[payment]) continue;
      bonusCredits += race.bonuses[earned].credits;
      bonusXp += race.bonuses[earned].xp;
      markRacePaid(db, id, race.id, payment);
    }
    const credits = race.credits;
    // Paid before it is heard, so the finish says the XP actually paid (none past the level cap), base before bonus.
    this.env.credit(id, credits + bonusCredits, race.id);
    const paidXp = this.env.xp(id, race.xp + bonusXp), xp = Math.min(race.xp, paidXp);
    const done = { raceId: race.id, ms, best: row ? Math.min(row.ms, ms) : ms, medal, credits, xp, bonusCredits, bonusXp: paidXp - xp };
    this.env.send(id, "race_done", { ...done, byName: null });
    for (const other of this.env.witnesses(id)) this.env.send(other, "race_done", { ...done, byName: mover.name });
    this.env.finished(id, race.id, ms);
  }
}
