// The helm's targeting: what Tab cycles (and a hostile ability pressed without a target takes), and action refusal
// text. Flight-view picking lives in interaction.ts.
import type { Entity } from "../../shared/protocol";
import { dot, length, normalize, sub, type Vec3 } from "../../shared/flight";

/**
 * What Tab cycles, ordered as the ground's: living space enemies and whole rocks (`rocks`, at their positions) that are
 * `marked` (in marker proximity); those ahead of the view (`view`, unit) first, then enemies fighting your ship
 * (`shipId`), then the most centred, then the nearest. `at` is each enemy's position now, `from` the ship's.
 */
export function targetOrder(entities: Iterable<Entity>, rocks: Iterable<{ id: string; position: Vec3 }>, at: (e: Entity) => Vec3,
  from: Vec3, view: Vec3, shipId: string, marked: ReadonlySet<string>): { id: string }[] {
  const rows: { id: string; behind: number; idle: number; angle: number; distance: number }[] = [];
  const row = (id: string, position: Vec3, engaged: boolean) => {
    const to = sub(position, from), d = length(to);
    const along = d > 0 ? dot(normalize(to), view) : 1;
    rows.push({ id, behind: Number(along < 0), idle: Number(!engaged), angle: Math.acos(Math.max(-1, Math.min(1, along))), distance: d });
  };
  for (const e of entities) if (e.kind === "SPACE_ENEMY" && !e.derelict && marked.has(e.id)) row(e.id, at(e), e.spaceEnemy?.engaged === shipId);
  for (const rock of rocks) if (marked.has(rock.id)) row(rock.id, rock.position, false);
  return rows.sort((a, b) => a.behind - b.behind || a.idle - b.idle || a.angle - b.angle || a.distance - b.distance || a.id.localeCompare(b.id));
}
