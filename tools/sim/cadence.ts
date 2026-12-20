// Designer report (Discovery and content): each clear lane flown at stock speed, sampled once a
// second, and what a pilot passes on it: a place, a field entered, a rock 25 m or more drifting by, a patrol, a body's
// limb. A route should offer something worth noticing every 20-40 s and a field worth a detour every minute or two;
// those are taste and only warn. A lane its collidable pieces block is a bug and fails.
import { SHIP_STOCK } from "../../content/ships";
import { CONTENT } from "../../src/shared/content";
import { SOL_SPAWNS } from "../../src/shared/fight";
import { add, contact, distance, scale, sub, type Vec3 } from "../../src/shared/flight";
import { areaGap, fieldCells, type Lane } from "../../src/shared/fields";
import { SOL, SOL_WORLD, type StarSystem } from "../../src/shared/space";

export const CADENCE = {
  /** Something worth noticing at least this often, s (and more often is fine). */
  notice: [20, 40] as const,
  /** A field worth a detour this often, s. */
  detour: [60, 120] as const,
  /** What counts as passing something: a place within this (m), a field's area within `field`, a rock of `rock` m or
 * more seen a degree across (`rockAngle`, its radius over its distance) no farther than `rockReach`, a patrol's
 * ground within `patrol`, a body's shell within `limb`. */
  place: 2500, field: 1000, rock: 25, rockAngle: 1 / 60, rockReach: 3000, patrol: 1500, limb: 2500,
  /** A named field is worth a detour when its area comes within this of the lane (m): under a minute's flight off it and back. */
  detourReach: 4500,
  /** The lane is sampled this often, s, at stock speed; its clear tube every `blockStep` m. */
  step: 1, blockStep: 5,
} as const;
const SPEED = SHIP_STOCK.flight.maxSpeed;

/** A point `metres` down the lane's line, and the whole line's length. */
function along(lane: Lane, metres: number): Vec3 {
  let left = metres;
  for (let i = 1; i < lane.points.length; i++) {
    const a = lane.points[i - 1]!, b = lane.points[i]!, d = distance(a, b);
    if (left <= d) return add(a, scale(sub(b, a), left / d));
    left -= d;
  }
  return lane.points[lane.points.length - 1]!;
}
const laneLength = (lane: Lane) => lane.points.slice(1).reduce((total, p, i) => total + distance(lane.points[i]!, p), 0);

export interface Passed { id: string; what: string; seconds: number; metres: number }
export interface LaneCadence {
  lane: Lane; seconds: number; passed: Passed[]; detours: Passed[];
  gaps: { from: number; to: number }[]; detourGaps: { from: number; to: number }[];
}
/** Everything a stock ship passes on `lane`, each at the second it comes closest, and the gaps between. */
export function laneCadence(system: StarSystem, lane: Lane): LaneCadence {
  const length = laneLength(lane), seconds = length / SPEED;
  const closest = new Map<string, Passed>();
  const pass = (id: string, what: string, t: number, metres: number) => {
    const known = closest.get(id);
    if (!known || metres < known.metres) closest.set(id, { id, what, seconds: t, metres });
  };
  const detour = new Map<string, Passed>();
  for (let t = 0; t <= seconds; t += CADENCE.step) {
    const p = along(lane, t * SPEED);
    for (const body of system.bodies) {
      const d = distance(p, body.position) - body.orbitalShell;
      if (d < CADENCE.limb) pass(body.id, `${body.name}'s limb`, t, d);
    }
    for (const site of system.sites) {
      if (!site.model || site.field) continue;
      const d = distance(p, site.position) - site.fieldRadius;
      if (d < CADENCE.place) pass(site.id, site.name, t, d);
    }
    for (const spawn of SOL_SPAWNS) {
      const d = distance(p, spawn.position) - spawn.radius;
      if (d < CADENCE.patrol) pass(spawn.id, `${CONTENT.spaceEnemies[spawn.enemyId]?.name ?? spawn.enemyId} patrol`, t, d);
    }
    for (const field of system.fields) {
      const gap = areaGap(field, p);
      if (field.siteId && gap < CADENCE.field) pass(field.id, field.name, t, gap);
      if (field.siteId && gap < CADENCE.detourReach) {
        const known = detour.get(field.id);
        if (!known || gap < known.metres) detour.set(field.id, { id: field.id, what: field.name, seconds: t, metres: gap });
      }
      for (const rock of field.rocks) if (rock.radius >= CADENCE.rock) {
        const d = distance(p, rock.position) - rock.radius;
        if (d < Math.min(CADENCE.rockReach, rock.radius / CADENCE.rockAngle)) pass(rock.id, `a ${Math.round(rock.radius)} m rock`, t, d);
      }
      for (const [i, layer] of field.layers.entries()) {
        if (layer.maxRadius < CADENCE.rock || field.kind === "DUST") continue;
        fieldCells(field, i, p, CADENCE.rockReach, pieces => {
          for (const piece of pieces) if (piece.radius >= CADENCE.rock) {
            const d = distance(p, piece.position) - piece.radius;
            if (d < Math.min(CADENCE.rockReach, piece.radius / CADENCE.rockAngle)) pass(piece.id, `a ${Math.round(piece.radius)} m ${piece.model.startsWith("ice-") ? "ice shard" : field.kind === "DEBRIS" ? "hulk" : "rock"}`, t, d);
          }
        });
      }
    }
  }
  const byTime = (a: Passed, b: Passed) => a.seconds - b.seconds;
  const passed = [...closest.values()].sort(byTime), detours = [...detour.values()].sort(byTime);
  const gapsOf = (times: number[], longest: number) => {
    const all = [0, ...times, seconds], out: { from: number; to: number }[] = [];
    for (let i = 1; i < all.length; i++) if (all[i]! - all[i - 1]! > longest) out.push({ from: all[i - 1]!, to: all[i]! });
    return out;
  };
  return {
    lane, seconds, passed, detours,
    gaps: gapsOf(passed.map(p => p.seconds), CADENCE.notice[1]), detourGaps: gapsOf(detours.map(p => p.seconds), CADENCE.detour[1]),
  };
}

/**
 * Whatever collidable stands in `lane`'s clear tube: none, or the bug. A lane starts and ends at its endpoint
 * structures, so the tube necessarily holds each one's own colliders from its radius plus the tube's own radius out
 * to the hub; those are the destination, not a block, while every other collider counts all the way in.
 */
export function laneBlocks(system: StarSystem, lane: Lane): string[] {
  const ends = [lane.from, lane.to].map(id => system.structures.find(s => s.id === id)!);
  const own = new Set(ends.flatMap(end => end.colliders));
  const length = laneLength(lane), blocks = new Set<string>();
  for (let m = 0; m <= length; m += CADENCE.blockStep) {
    const p = along(lane, m);
    const arriving = ends.some(end => distance(p, end.position) < end.radius + lane.clear);
    SOL_WORLD.colliders(p, lane.clear, c => {
      if (arriving && own.has(c)) return;
      if (contact(p, lane.clear, c)) blocks.add(`${Math.round(m)} m: ${c.kind} at ${c.center.map(Math.round).join(", ")}`);
    });
  }
  return [...blocks];
}

export function report(system: StarSystem = SOL): { lines: string[]; warnings: string[]; failures: string[] } {
  const lines: string[] = [], warnings: string[] = [], failures: string[] = [];
  const clock = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;
  for (const lane of system.lanes) {
    const c = laneCadence(system, lane);
    const times = [0, ...c.passed.map(p => p.seconds), c.seconds];
    const spans = times.slice(1).map((t, i) => t - times[i]!);
    lines.push("", `${lane.id}: ${lane.from} -> ${lane.to}, ${(laneLength(lane) / 1000).toFixed(1)} km, ${clock(c.seconds)} at ${SPEED} m/s, clear ${lane.clear} m`,
      `  ${c.passed.length} things passed, longest gap ${Math.max(...spans).toFixed(0)} s, mean ${(c.seconds / (c.passed.length + 1)).toFixed(0)} s`,
      ...c.passed.map(p => `  ${clock(p.seconds)}  ${p.what} (${p.id}), ${Math.round(Math.max(0, p.metres))} m off`),
      `  Fields worth a detour: ${c.detours.map(d => `${d.what} at ${clock(d.seconds)} (${Math.round(d.metres)} m off)`).join(", ") || "none"}`);
    for (const g of c.gaps) warnings.push(`${lane.id}: nothing worth noticing for ${(g.to - g.from).toFixed(0)} s (${clock(g.from)}-${clock(g.to)}; want one every ${CADENCE.notice.join("-")} s)`);
    for (const g of c.detourGaps) warnings.push(`${lane.id}: no field worth a detour for ${(g.to - g.from).toFixed(0)} s (${clock(g.from)}-${clock(g.to)}; want one every ${CADENCE.detour.join("-")} s)`);
    for (const block of laneBlocks(system, lane)) failures.push(`${lane.id} is blocked within its ${lane.clear} m clear tube at ${block}`);
  }
  return { lines: ["Lane cadence (DESIGN \"Exploration\": fields), stock speed", ...lines, "", `Design warnings (informational, never failures)${warnings.length ? "" : ": none"}`, ...warnings.map(w => `WARN ${w}`)], warnings, failures };
}

if (import.meta.main) {
  const { lines, failures } = report();
  console.log(lines.join("\n"));
  for (const message of failures) console.error(`FAIL ${message}`);
  if (failures.length) process.exit(1);
  console.log("\ncadence: every lane clear");
}
